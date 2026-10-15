/** Catalog endpoint tests with a fake GitHub backend (no network). */
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp, type Env } from '../src/app';
import { MAX_INDEX_FETCHES, resetCatalogCaches, tagIndex } from '../src/catalog';
import { ConflictError, type Commit, type DirEntry, type GitHubAPI } from '../src/github';
import { HttpError } from '../src/http';

const TAG_DOC = `---
title: "Sleepy Time"
tag_id: 7
arranger: "unknown"
---

|  3  5  4  - |
|  1  1  1  - |
Sleep-y time now
`;

const PATH = 'data/tags/sleepy-time.md';

/** In-memory stand-in for the GitHub Contents API. */
class FakeGitHub implements GitHubAPI {
	files: Map<string, { text: string; sha: string }>;
	commits: { path: string; message: string; content: string }[] = []; // recorded putFile calls
	history = new Map<string, Commit[]>();
	atRef = new Map<string, string>(); // `${path}@${ref}` -> text
	gets: string[] = []; // getFile calls, for index tests

	constructor(files: Record<string, { text: string; sha: string }> = {}) {
		this.files = new Map(Object.entries(files));
	}

	async listDir(path: string): Promise<DirEntry[]> {
		return [...this.files]
			.filter(([p]) => p.startsWith(path + '/'))
			.map(([p, { sha }]) => ({ name: p.split('/').pop()!, path: p, sha }));
	}

	async getFile(path: string, ref?: string | null) {
		this.gets.push(path);
		const old = ref ? this.atRef.get(`${path}@${ref}`) : undefined;
		if (old !== undefined) return { text: old, sha: `blob-at-${ref}` };
		const f = this.files.get(path);
		if (!f) throw new HttpError(404, `File not found: ${path}`);
		return f;
	}

	async putFile(path: string, message: string, content: string, sha: string | null) {
		if (sha !== null && this.files.get(path)?.sha !== sha) throw new ConflictError(path);
		const newSha = `sha-${this.commits.length + 1}`;
		this.files.set(path, { text: content, sha: newSha });
		this.commits.push({ path, message, content });
		return { commit_sha: `commit-${this.commits.length}`, content_sha: newSha };
	}

	async listCommits(path: string): Promise<Commit[]> {
		return this.history.get(path) ?? [];
	}
}

const ENV: Env = { GITHUB_TOKEN: 'test-token', GITHUB_REPO: 'user/numtags' };

let gh: FakeGitHub;
let app: ReturnType<typeof createApp>;

function call(method: string, path: string, body?: unknown, env: Env = ENV) {
	const init: RequestInit = { method };
	if (body !== undefined) {
		init.body = JSON.stringify(body);
		init.headers = { 'Content-Type': 'application/json' };
	}
	return app.fetch(new Request(`https://api.numtags.app${path}`, init), env);
}

beforeEach(() => {
	resetCatalogCaches();
	gh = new FakeGitHub({ [PATH]: { text: TAG_DOC, sha: 'base-sha-1' } });
	app = createApp({ github: () => gh });
});

describe('reads', () => {
	it('lists tags', async () => {
		const res = await call('GET', '/catalog/tags');
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual([{ name: 'sleepy-time.md', path: PATH, sha: 'base-sha-1' }]);
	});

	it('gets a tag by tag_id', async () => {
		const res = await call('GET', '/catalog/tags/7');
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body.path).toBe(PATH);
		expect(body.sha).toBe('base-sha-1');
		expect(body.content).toContain('Sleep-y time');
	});

	it('404s an unknown tag', async () => {
		expect((await call('GET', '/catalog/tags/999')).status).toBe(404);
	});

	it('422s a non-integer tag_id', async () => {
		expect((await call('GET', '/catalog/tags/abc')).status).toBe(422);
		expect((await call('GET', '/catalog/tags/0x10')).status).toBe(422);
	});

	it('503s every catalog route when unconfigured', async () => {
		const res = await call('GET', '/catalog/tags/7', undefined, {});
		expect(res.status).toBe(503);
		expect((await res.json()).detail).toContain('GITHUB_TOKEN');
	});
});

describe('edit: optimistic concurrency + commit message', () => {
	it('409s a stale sha and commits nothing', async () => {
		const res = await call('PUT', '/catalog/tags/7', {
			content: TAG_DOC.replace('3  5  4', '3  5  5'),
			base_sha: 'STALE',
			editor_name: 'Casey',
		});
		expect(res.status).toBe(409);
		expect((await res.json()).detail.toLowerCase()).toContain('reload');
		expect(gh.commits).toEqual([]);
	});

	it('formats the commit message', async () => {
		const res = await call('PUT', '/catalog/tags/7', {
			content: TAG_DOC.replace('3  5  4', '3  5  5'),
			base_sha: 'base-sha-1',
			editor_name: 'Casey',
		});
		expect(res.status).toBe(200);
		expect(gh.commits[0].message).toBe('Edit tag 7: Sleepy Time (by Casey)');
		expect((await res.json()).commit_sha).toBe('commit-1');
	});

	it('collapses whitespace in the editor name', async () => {
		await call('PUT', '/catalog/tags/7', {
			content: TAG_DOC,
			base_sha: 'base-sha-1',
			editor_name: '  Casey \n  Jones ',
		});
		expect(gh.commits[0].message).toBe('Edit tag 7: Sleepy Time (by Casey Jones)');
	});

	it('422s a malformed body', async () => {
		expect((await call('PUT', '/catalog/tags/7', { content: TAG_DOC })).status).toBe(422);
		const res = await app.fetch(
			new Request('https://api.numtags.app/catalog/tags/7', { method: 'PUT', body: 'not json' }),
			ENV,
		);
		expect(res.status).toBe(422);
	});
});

describe('sanity checks (422)', () => {
	it.each([
		['missing frontmatter', 'no frontmatter at all\n| 1 2 3 |'],
		['invalid YAML', '---\ntitle: [unclosed\n---\n| 1 2 3 |'],
		['empty body', '---\ntitle: Empty\ntag_id: 7\n---\n\n   \n'],
		['> 64KB', TAG_DOC + 'x'.repeat(64 * 1024)],
	])('%s', async (_, content) => {
		const res = await call('PUT', '/catalog/tags/7', {
			content,
			base_sha: 'base-sha-1',
			editor_name: 'Casey',
		});
		expect(res.status).toBe(422);
		expect(gh.commits).toEqual([]);
	});
});

describe('create', () => {
	it('assigns the next tag_id and formats the message', async () => {
		const newDoc = '---\ntitle: "New Tag"\n---\n\n| 1 2 3 |\n';
		const res = await call('POST', '/catalog/tags', { content: newDoc, editor_name: 'Robin' });
		expect(res.status).toBe(201);
		const body = await res.json();
		expect(body.tag_id).toBe(8); // max existing (7) + 1
		expect(body.path).toBe('data/tags/new-tag.md');
		expect(gh.commits[0].message).toBe('Add tag 8: New Tag (by Robin)');
		expect(gh.commits[0].content).toContain('tag_id: 8');
	});

	it('409s a taken proposed id', async () => {
		const res = await call('POST', '/catalog/tags', {
			content: '---\ntitle: "Dup"\n---\n\n| 1 |\n',
			editor_name: 'Robin',
			proposed_tag_id: 7,
		});
		expect(res.status).toBe(409);
		expect(gh.commits).toEqual([]);
	});

	it('suffixes the filename with the id when the slug is taken', async () => {
		const res = await call('POST', '/catalog/tags', {
			content: '---\ntitle: "Sleepy Time"\n---\n\n| 1 |\n',
			editor_name: 'Robin',
		});
		expect((await res.json()).path).toBe('data/tags/sleepy-time-8.md');
	});

	it('makes a freshly created tag addressable', async () => {
		await call('POST', '/catalog/tags', {
			content: '---\ntitle: "New Tag"\n---\n\n| 1 2 3 |\n',
			editor_name: 'Robin',
		});
		expect((await call('GET', '/catalog/tags/8')).status).toBe(200);
	});
});

describe('history + revert', () => {
	it('extracts the editor from the bot message, else the author', async () => {
		gh.history.set(PATH, [
			{
				sha: 'abc1234def',
				date: '2026-06-01T10:00:00Z',
				message: 'Edit tag 7: Sleepy Time (by Casey)',
				author: 'numtags-bot',
			},
			{ sha: '0001111aaa', date: '2026-05-01T10:00:00Z', message: 'import catalog', author: 'Eileen' },
		]);
		const res = await call('GET', '/catalog/tags/7/history');
		expect(res.status).toBe(200);
		const entries = await res.json();
		expect(entries[0].editor).toBe('Casey');
		expect(entries[1].editor).toBe('Eileen');
	});

	it('reverts', async () => {
		const old = TAG_DOC.replace('3  5  4', '9  9  9');
		gh.atRef.set(`${PATH}@abc1234def`, old);
		const res = await call('POST', '/catalog/tags/7/revert', {
			to_sha: 'abc1234def',
			editor_name: 'Casey',
		});
		expect(res.status).toBe(200);
		expect(gh.commits[0].message).toBe('Revert tag 7 to abc1234 (by Casey)');
		expect(gh.commits[0].content).toBe(old);
		expect(gh.files.get(PATH)!.text).toBe(old);
	});

	it('409s a revert against a stale base sha, then succeeds with the right one', async () => {
		gh.atRef.set(`${PATH}@abc1234def`, TAG_DOC.replace('3  5  4', '9  9  9'));
		let res = await call('POST', '/catalog/tags/7/revert', {
			to_sha: 'abc1234def',
			editor_name: 'Casey',
			base_sha: 'STALE',
		});
		expect(res.status).toBe(409);
		expect(gh.commits).toEqual([]);
		res = await call('POST', '/catalog/tags/7/revert', {
			to_sha: 'abc1234def',
			editor_name: 'Casey',
			base_sha: 'base-sha-1',
		});
		expect(res.status).toBe(200);
		expect(gh.commits).toHaveLength(1);
	});
});

describe('versions (?ref=) + recent changes', () => {
	it('gets a tag at a ref', async () => {
		gh.atRef.set(`${PATH}@abc1234def`, TAG_DOC.replace('3  5  4', '9  9  9'));
		const res = await call('GET', '/catalog/tags/7?ref=abc1234def');
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body.content).toContain('9  9  9');
		expect(body.ref).toBe('abc1234def');
		expect(body.sha).not.toBe('base-sha-1'); // a historical blob sha, not HEAD's
	});

	it('422s a malformed ref', async () => {
		expect((await call('GET', '/catalog/tags/7?ref=main')).status).toBe(422);
		expect((await call('GET', `/catalog/tags/7?ref=${'x'.repeat(41)}`)).status).toBe(422);
	});

	it('parses editor and tag_id in the recent feed', async () => {
		gh.history.set('data/tags', [
			{ sha: 'ccc', date: '2026-06-03T10:00:00Z', message: 'Revert tag 7 to abc1234 (by Robin)', author: 'numtags-bot' },
			{ sha: 'bbb', date: '2026-06-02T10:00:00Z', message: 'Add tag 8: New Tag (by Casey)', author: 'numtags-bot' },
			{ sha: 'aaa', date: '2026-05-01T10:00:00Z', message: 'import catalog', author: 'Eileen' },
		]);
		const res = await call('GET', '/catalog/recent');
		expect(res.status).toBe(200);
		const entries = await res.json();
		expect(entries.map((e: { tag_id: number | null }) => e.tag_id)).toEqual([7, 8, null]);
		expect(entries.map((e: { editor: string }) => e.editor)).toEqual(['Robin', 'Casey', 'Eileen']);
	});
});

describe('tag index', () => {
	const CFG = { repo: 'user/numtags', branch: 'main', path: 'data/tags' };
	const doc = (id: number) => `---\ntitle: "T${id}"\ntag_id: ${id}\n---\n| 1 |\n`;

	it('reads nothing for blobs in the bundled index', async () => {
		createApp({ bundledIndex: { 'base-sha-1': 7 } });
		const index = await tagIndex(gh, CFG);
		expect(index.get(7)).toBe(PATH);
		expect(gh.gets).toEqual([]);
	});

	it('reads only files whose blob changed since the bundle', async () => {
		gh.files.set('data/tags/other.md', { text: doc(9), sha: 'new-sha' });
		createApp({ bundledIndex: { 'base-sha-1': 7, 'gone-sha': 3 } });
		const index = await tagIndex(gh, CFG);
		expect(gh.gets).toEqual(['data/tags/other.md']);
		expect(index.get(9)).toBe('data/tags/other.md');
		expect(index.has(3)).toBe(false); // bundled blob no longer in the listing
	});

	it('follows a rename without a read (same blob, new path)', async () => {
		gh.files.delete(PATH);
		gh.files.set('data/tags/renamed.md', { text: TAG_DOC, sha: 'base-sha-1' });
		createApp({ bundledIndex: { 'base-sha-1': 7 } });
		expect((await tagIndex(gh, CFG)).get(7)).toBe('data/tags/renamed.md');
		expect(gh.gets).toEqual([]);
	});

	it('caps reads per rebuild and picks up the rest on the next', async () => {
		const extra = MAX_INDEX_FETCHES + 5;
		for (let i = 0; i < extra; i++) {
			gh.files.set(`data/tags/t${i}.md`, { text: doc(100 + i), sha: `s${i}` });
		}
		let index = await tagIndex(gh, CFG, true);
		expect(gh.gets).toHaveLength(MAX_INDEX_FETCHES);
		index = await tagIndex(gh, CFG, true);
		expect(index.size).toBe(extra + 1);
	});
});
