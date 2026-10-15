/**
 * Git-backed wiki endpoints for the tag catalog (spec §6.8).
 *
 * GitHub IS the database: every edit is a commit made by the bot token on the
 * editor's behalf, history is the moderation system, revert is the safety net.
 * Optimistic concurrency rides on the Contents API blob SHA.
 */
import { load as loadYaml } from 'js-yaml';
import { ConflictError, type Commit, type GitHubAPI } from './github';
import {
	HttpError,
	json,
	optionalInteger,
	optionalString,
	readJsonObject,
	requiredString,
} from './http';

export const MAX_DOCUMENT_BYTES = 64 * 1024;

export interface CatalogConfig {
	repo: string;
	branch: string;
	/** Directory of the tag .md files inside the repo. */
	path: string;
}

// --------------------------------------------------------------------------- //
// Tag document helpers                                                         //
// --------------------------------------------------------------------------- //

const FRONTMATTER_RE = /^---\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/;

/** Split a tag .md document into (frontmatter mapping, body). Throws on malformed. */
export function splitFrontmatter(content: string): { meta: Record<string, unknown>; body: string } {
	const m = FRONTMATTER_RE.exec(content);
	if (!m) throw new Error('document must start with a `---` YAML frontmatter block');
	const meta = loadYaml(m[1]);
	if (typeof meta !== 'object' || meta === null || Array.isArray(meta)) {
		throw new Error('frontmatter must be a YAML mapping');
	}
	return { meta: meta as Record<string, unknown>, body: m[2] };
}

/** The document's integer `tag_id`, or null (missing, malformed, unparseable). */
export function tagIdOf(content: string): number | null {
	try {
		const tid = splitFrontmatter(content).meta.tag_id;
		return Number.isInteger(tid) ? (tid as number) : null;
	} catch {
		return null;
	}
}

/** Sanity checks before any commit (spec §6.8); 422 otherwise. */
export function validateTagDocument(content: string): Record<string, unknown> {
	if (new TextEncoder().encode(content).length > MAX_DOCUMENT_BYTES) {
		throw new HttpError(422, `Document exceeds ${MAX_DOCUMENT_BYTES / 1024}KB limit.`);
	}
	let parsed;
	try {
		parsed = splitFrontmatter(content);
	} catch (e) {
		throw new HttpError(422, `Invalid frontmatter: ${(e as Error).message}`);
	}
	if (!parsed.body.trim()) throw new HttpError(422, 'Notation body is empty.');
	return parsed.meta;
}

export function cleanEditorName(name: string): string {
	const collapsed = name.split(/\s+/).filter(Boolean).join(' ');
	if (!collapsed) throw new HttpError(422, 'editor_name must not be empty.');
	return Array.from(collapsed).slice(0, 80).join(''); // by code point, never splitting a pair
}

export function slugify(title: string): string {
	return title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'tag';
}

/** Force `tag_id:` in the frontmatter block to the assigned id. */
export function setFrontmatterTagId(content: string, tagId: number): string {
	const m = FRONTMATTER_RE.exec(content);
	if (!m) throw new Error('validated upstream');
	let block = m[1];
	if (/^tag_id\s*:/m.test(block)) block = block.replace(/^tag_id\s*:.*$/m, `tag_id: ${tagId}`);
	else block = `tag_id: ${tagId}\n${block}`;
	return `---\n${block}\n---\n${m[2]}`;
}

function titleOf(meta: Record<string, unknown>): string {
	return String(meta.title ?? 'untitled');
}

// --------------------------------------------------------------------------- //
// tag_id -> file path index                                                    //
// --------------------------------------------------------------------------- //
//
// A file's tag_id lives in its frontmatter, so resolving an id means knowing
// every file's id. Listing the directory is one GitHub call and returns each
// file's blob sha; blobs are immutable, so a tag_id learned for a sha is good
// forever. The deploy bundles the ids of every blob in the checkout
// (scripts/build-index.ts), leaving only files changed since then to fetch —
// a cold rebuild would otherwise read 300+ files, far past the Workers Free
// plan's 50 subrequests per request.

const INDEX_TTL_MS = 300_000;
/** Blob fetches one rebuild may make; files past the cap wait for the next one. */
export const MAX_INDEX_FETCHES = 30;

/** tag_id per blob sha (null: no usable tag_id). Seeded from the bundle. */
const blobTagIds = new Map<string, number | null>();
let indexCache: { key: string; at: number; index: Map<number, string> } | null = null;

export function seedBlobTagIds(bundled: Record<string, number | null>): void {
	for (const [sha, tid] of Object.entries(bundled)) blobTagIds.set(sha, tid);
}

export function resetCatalogCaches(): void {
	blobTagIds.clear();
	indexCache = null;
}

export function clearIndexCache(): void {
	indexCache = null;
}

export async function tagIndex(
	gh: GitHubAPI,
	cfg: CatalogConfig,
	fresh = false,
): Promise<Map<number, string>> {
	const key = `${cfg.repo}@${cfg.branch}/${cfg.path}`;
	if (!fresh && indexCache?.key === key && Date.now() - indexCache.at < INDEX_TTL_MS) {
		return indexCache.index;
	}
	const index = new Map<number, string>();
	let fetches = 0;
	for (const entry of await gh.listDir(cfg.path)) {
		if (!entry.name.endsWith('.md')) continue;
		let tid = blobTagIds.get(entry.sha);
		if (tid === undefined) {
			if (fetches >= MAX_INDEX_FETCHES) continue;
			fetches++;
			try {
				const { text, sha } = await gh.getFile(entry.path);
				tid = tagIdOf(text);
				blobTagIds.set(sha, tid);
			} catch {
				continue; // unreadable right now; not addressable until a later rebuild
			}
		}
		if (tid !== null) index.set(tid, entry.path);
	}
	indexCache = { key, at: Date.now(), index };
	return index;
}

async function resolveTagPath(gh: GitHubAPI, cfg: CatalogConfig, tagId: number): Promise<string> {
	let index = await tagIndex(gh, cfg);
	if (!index.has(tagId)) index = await tagIndex(gh, cfg, true); // cache may be stale
	const path = index.get(tagId);
	if (path === undefined) throw new HttpError(404, `No tag with tag_id ${tagId}.`);
	return path;
}

// --------------------------------------------------------------------------- //
// Endpoints                                                                    //
// --------------------------------------------------------------------------- //

const REF_RE = /^[0-9a-f]{7,40}$/;
const STALE_EDIT = 'This tag changed since you loaded it — reload and re-apply your edit.';

export async function listTags(gh: GitHubAPI, cfg: CatalogConfig): Promise<Response> {
	const entries = await gh.listDir(cfg.path);
	return json(entries.filter((e) => e.name.endsWith('.md')));
}

/**
 * Current document, or (with ?ref=<commit sha>) a historical version. With a
 * ref the returned `sha` is that version's blob sha — fine for display, never
 * valid as a `base_sha` for edits (only HEAD's sha is).
 */
export async function getTag(
	gh: GitHubAPI,
	cfg: CatalogConfig,
	tagId: number,
	ref: string | null,
): Promise<Response> {
	if (ref !== null && !REF_RE.test(ref)) {
		throw new HttpError(422, 'ref must be a commit sha (7-40 hex chars).');
	}
	const path = await resolveTagPath(gh, cfg, tagId);
	const { text, sha } = await gh.getFile(path, ref);
	return json({ tag_id: tagId, path, sha, content: text, ref });
}

export async function editTag(
	gh: GitHubAPI,
	cfg: CatalogConfig,
	tagId: number,
	request: Request,
): Promise<Response> {
	const body = await readJsonObject(request);
	const content = requiredString(body, 'content');
	const baseSha = requiredString(body, 'base_sha', 1);
	const editor = cleanEditorName(requiredString(body, 'editor_name'));
	const meta = validateTagDocument(content);
	const path = await resolveTagPath(gh, cfg, tagId);

	const { sha: currentSha } = await gh.getFile(path);
	if (currentSha !== baseSha) throw new HttpError(409, STALE_EDIT);
	const message = `Edit tag ${tagId}: ${titleOf(meta)} (by ${editor})`;
	let result;
	try {
		result = await gh.putFile(path, message, content, baseSha);
	} catch (e) {
		if (e instanceof ConflictError) throw new HttpError(409, STALE_EDIT);
		throw e;
	}
	clearIndexCache();
	return json({ tag_id: tagId, path, ...result });
}

export async function createTag(
	gh: GitHubAPI,
	cfg: CatalogConfig,
	request: Request,
): Promise<Response> {
	const body = await readJsonObject(request);
	const content = requiredString(body, 'content');
	const editor = cleanEditorName(requiredString(body, 'editor_name'));
	const proposedTagId = optionalInteger(body, 'proposed_tag_id');
	const meta = validateTagDocument(content);

	const index = await tagIndex(gh, cfg, true);
	const proposed = proposedTagId || meta.tag_id;
	let tagId: number;
	if (Number.isInteger(proposed) && (proposed as number) > 0) {
		tagId = proposed as number;
		if (index.has(tagId)) throw new HttpError(409, `tag_id ${tagId} already exists.`);
	} else {
		tagId = Math.max(0, ...index.keys()) + 1;
	}

	const withId = setFrontmatterTagId(content, tagId);
	const title = titleOf(meta);
	const existing = new Set((await gh.listDir(cfg.path)).map((e) => e.name));
	let name = `${slugify(title)}.md`;
	if (existing.has(name)) name = `${slugify(title)}-${tagId}.md`;
	const path = `${cfg.path}/${name}`;

	const message = `Add tag ${tagId}: ${title} (by ${editor})`;
	let result;
	try {
		result = await gh.putFile(path, message, withId, null);
	} catch (e) {
		if (e instanceof ConflictError) throw new HttpError(409, `A file named ${name} already exists.`);
		throw e;
	}
	clearIndexCache();
	return json({ tag_id: tagId, path, ...result }, 201);
}

const BY_RE = /\(by (.+)\)\s*$/;
// The bot's own commit-message formats (editTag / createTag / revertTag);
// commits made outside the service (e.g. the initial catalog import) won't
// match and simply carry no tag_id in the feed.
const TAG_ID_RE = /^(?:Add|Edit|Revert) tag (\d+)\b/;

function commitEntry(c: Commit) {
	const m = BY_RE.exec(c.message);
	return { sha: c.sha, date: c.date, message: c.message, editor: m ? m[1] : c.author };
}

/**
 * The catalog-wide recent-changes feed (spec §6.8): commits touching the
 * catalog directory, newest first, with the editor and tag_id parsed out of
 * the bot's commit-message format where possible.
 */
export async function recentChanges(gh: GitHubAPI, cfg: CatalogConfig): Promise<Response> {
	const commits = await gh.listCommits(cfg.path);
	return json(
		commits.map((c) => {
			const tid = TAG_ID_RE.exec(c.message);
			return { ...commitEntry(c), tag_id: tid ? Number(tid[1]) : null };
		}),
	);
}

export async function tagHistory(
	gh: GitHubAPI,
	cfg: CatalogConfig,
	tagId: number,
): Promise<Response> {
	const path = await resolveTagPath(gh, cfg, tagId);
	return json((await gh.listCommits(path)).map(commitEntry));
}

export async function revertTag(
	gh: GitHubAPI,
	cfg: CatalogConfig,
	tagId: number,
	request: Request,
): Promise<Response> {
	const body = await readJsonObject(request);
	const toSha = requiredString(body, 'to_sha', 7);
	const editor = cleanEditorName(requiredString(body, 'editor_name'));
	// Blob sha of HEAD as the client saw it when it rendered the revert diff.
	// Same optimistic-concurrency contract as edits (§6.8): if HEAD moved, 409
	// rather than silently clobbering an edit the user's diff never showed.
	const baseSha = optionalString(body, 'base_sha');

	const path = await resolveTagPath(gh, cfg, tagId);
	const { text: oldText } = await gh.getFile(path, toSha);
	validateTagDocument(oldText); // never commit something that fails sanity, even via revert
	const { sha: currentSha } = await gh.getFile(path);
	if (baseSha !== null && currentSha !== baseSha) {
		throw new HttpError(
			409,
			'This tag changed since you loaded its history — reload and review the diff again.',
		);
	}
	const message = `Revert tag ${tagId} to ${toSha.slice(0, 7)} (by ${editor})`;
	let result;
	try {
		result = await gh.putFile(path, message, oldText, currentSha);
	} catch (e) {
		if (e instanceof ConflictError) {
			throw new HttpError(409, 'This tag changed while reverting — reload history and try again.');
		}
		throw e;
	}
	clearIndexCache();
	return json({ tag_id: tagId, path, ...result });
}
