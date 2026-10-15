/**
 * The minimal GitHub REST surface the catalog bot needs: Contents API reads
 * and writes, plus commit listings for history.
 *
 * The bot token never leaves this module — GitHub's error bodies are
 * re-phrased, never forwarded (they could echo auth detail).
 */
import { HttpError } from './http';

const GITHUB_API = 'https://api.github.com';
const TIMEOUT_MS = 30_000;

/** The blob SHA we were given no longer matches HEAD. */
export class ConflictError extends Error {}

export interface DirEntry {
	name: string;
	path: string;
	sha: string;
}

export interface Commit {
	sha: string;
	date: string;
	message: string;
	author: string;
}

export interface GitHubAPI {
	listDir(path: string): Promise<DirEntry[]>;
	/** `path` at `ref` (default: the catalog branch); 404 HttpError if missing. */
	getFile(path: string, ref?: string | null): Promise<{ text: string; sha: string }>;
	/** Create (`sha` null) or update; ConflictError if `sha` is stale. */
	putFile(
		path: string,
		message: string,
		content: string,
		sha: string | null,
	): Promise<{ commit_sha: string; content_sha: string }>;
	listCommits(path: string): Promise<Commit[]>;
}

export class GitHubClient implements GitHubAPI {
	private headers: Record<string, string>;

	constructor(
		token: string,
		private repo: string,
		private branch: string,
		private baseUrl = GITHUB_API,
	) {
		this.headers = {
			Authorization: `Bearer ${token}`,
			Accept: 'application/vnd.github+json',
			'X-GitHub-Api-Version': '2022-11-28',
			// GitHub rejects requests without one, and Workers' fetch sends none.
			'User-Agent': 'numtags-catalog-service',
		};
	}

	private async request(method: string, url: string, body?: unknown): Promise<Response> {
		const headers =
			body === undefined ? this.headers : { ...this.headers, 'Content-Type': 'application/json' };
		try {
			return await fetch(url, {
				method,
				headers,
				body: body === undefined ? undefined : JSON.stringify(body),
				signal: AbortSignal.timeout(TIMEOUT_MS),
			});
		} catch {
			throw new HttpError(502, 'GitHub API unreachable — try again in a moment.');
		}
	}

	private contentsUrl(path: string, params?: Record<string, string>): string {
		const encoded = path.split('/').map(encodeURIComponent).join('/');
		const url = `${this.baseUrl}/repos/${this.repo}/contents/${encoded}`;
		return params ? `${url}?${new URLSearchParams(params)}` : url;
	}

	private static upstreamError(res: Response): HttpError {
		return new HttpError(502, `GitHub API error (status ${res.status})`);
	}

	async listDir(path: string): Promise<DirEntry[]> {
		const res = await this.request('GET', this.contentsUrl(path, { ref: this.branch }));
		if (res.status === 404) return [];
		if (res.status !== 200) throw GitHubClient.upstreamError(res);
		const entries = (await res.json()) as { type: string; name: string; path: string; sha: string }[];
		return entries
			.filter((e) => e.type === 'file')
			.map((e) => ({ name: e.name, path: e.path, sha: e.sha }));
	}

	async getFile(path: string, ref?: string | null): Promise<{ text: string; sha: string }> {
		const res = await this.request('GET', this.contentsUrl(path, { ref: ref || this.branch }));
		if (res.status === 404) throw new HttpError(404, `File not found: ${path}`);
		if (res.status !== 200) throw GitHubClient.upstreamError(res);
		const data = (await res.json()) as { content: string; sha: string };
		return { text: decodeBase64Utf8(data.content), sha: data.sha };
	}

	async putFile(
		path: string,
		message: string,
		content: string,
		sha: string | null,
	): Promise<{ commit_sha: string; content_sha: string }> {
		const body: Record<string, string> = {
			message,
			content: encodeBase64Utf8(content),
			branch: this.branch,
		};
		if (sha !== null) body.sha = sha;
		const res = await this.request('PUT', this.contentsUrl(path), body);
		if (res.status === 409) throw new ConflictError(path);
		if (res.status === 422 && (await res.text()).toLowerCase().includes('sha')) {
			throw new ConflictError(path);
		}
		if (res.status !== 200 && res.status !== 201) throw GitHubClient.upstreamError(res);
		const data = (await res.json()) as { commit: { sha: string }; content: { sha: string } };
		return { commit_sha: data.commit.sha, content_sha: data.content.sha };
	}

	async listCommits(path: string): Promise<Commit[]> {
		const params = new URLSearchParams({ sha: this.branch, path, per_page: '100' });
		const res = await this.request('GET', `${this.baseUrl}/repos/${this.repo}/commits?${params}`);
		if (res.status !== 200) throw GitHubClient.upstreamError(res);
		const commits = (await res.json()) as {
			sha: string;
			commit: { message: string; author: { name: string; date: string } };
		}[];
		return commits.map((c) => ({
			sha: c.sha,
			date: c.commit.author.date,
			message: c.commit.message,
			author: c.commit.author.name,
		}));
	}
}

// The Contents API speaks base64 (line-wrapped on the way out); tag documents are UTF-8.

export function decodeBase64Utf8(b64: string): string {
	const binary = atob(b64.replace(/\s/g, ''));
	return new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
}

export function encodeBase64Utf8(text: string): string {
	const bytes = new TextEncoder().encode(text);
	let binary = '';
	for (let i = 0; i < bytes.length; i += 0x8000) {
		binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	}
	return btoa(binary);
}
