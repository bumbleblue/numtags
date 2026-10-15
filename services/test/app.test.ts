/** Routing, CORS, rate limiting, OMR, the bbstags proxy and the real GitHub client (fetch mocked). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, type Env, type RateLimiter } from '../src/app';
import { GitHubClient, ConflictError, encodeBase64Utf8 } from '../src/github';

const ORIGIN = 'https://numtags.app';
const ENV: Env = { ALLOWED_ORIGINS: `${ORIGIN},http://localhost:5173` };
const app = createApp();

function call(path: string, init: RequestInit = {}, env: Env = ENV) {
	return app.fetch(new Request(`https://api.numtags.app${path}`, init), env);
}

afterEach(() => vi.unstubAllGlobals());

describe('routing', () => {
	it('answers healthz', async () => {
		const res = await call('/healthz', {}, { ...ENV, GITHUB_TOKEN: 't', GITHUB_REPO: 'o/r' });
		expect(await res.json()).toEqual({ status: 'ok', catalog_configured: true });
	});

	it('404s unknown paths and 405s wrong methods', async () => {
		expect((await call('/wp-login.php')).status).toBe(404);
		expect((await call('/catalog/tags', { method: 'DELETE' })).status).toBe(405);
	});

	it('503s OMR with a user-facing way out', async () => {
		const res = await call('/omr', { method: 'POST', body: new FormData() });
		expect(res.status).toBe(503);
		expect((await res.json()).detail).toMatch(/MusicXML|MIDI/);
	});
});

describe('CORS', () => {
	it('answers an allowed preflight', async () => {
		const res = await call('/catalog/tags/7', {
			method: 'OPTIONS',
			headers: {
				Origin: ORIGIN,
				'Access-Control-Request-Method': 'PUT',
				'Access-Control-Request-Headers': 'content-type',
			},
		});
		expect(res.status).toBe(204);
		expect(res.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
		expect(res.headers.get('Access-Control-Allow-Methods')).toContain('PUT');
		expect(res.headers.get('Access-Control-Allow-Headers')).toBe('content-type');
	});

	it('rejects a preflight from another origin', async () => {
		const res = await call('/catalog/tags', {
			method: 'OPTIONS',
			headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' },
		});
		expect(res.status).toBe(400);
		expect(res.headers.has('Access-Control-Allow-Origin')).toBe(false);
	});

	it('tags responses (errors included) for allowed origins only', async () => {
		const ok = await call('/catalog/recent', { headers: { Origin: ORIGIN } });
		expect(ok.status).toBe(503); // unconfigured — the app must still be able to read the detail
		expect(ok.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
		const other = await call('/healthz', { headers: { Origin: 'https://evil.example' } });
		expect(other.headers.has('Access-Control-Allow-Origin')).toBe(false);
	});
});

describe('rate limiting', () => {
	const deny: RateLimiter = { limit: async () => ({ success: false }) };
	const allow: RateLimiter = { limit: async () => ({ success: true }) };

	it('429s reads and writes on their own budgets', async () => {
		const env = { ...ENV, READ_LIMITER: deny, WRITE_LIMITER: allow };
		expect((await call('/proxy/bbstags', {}, env)).status).toBe(429);
		const write = await call('/catalog/tags', { method: 'POST', body: '{}' }, env);
		expect(write.status).toBe(503); // passed the write limiter, then unconfigured
	});

	it('keys on the client IP', async () => {
		const limit = vi.fn(async () => ({ success: true }));
		await call('/proxy/media?url=x', { headers: { 'CF-Connecting-IP': '203.0.113.9' } }, {
			...ENV,
			READ_LIMITER: { limit },
		});
		expect(limit).toHaveBeenCalledWith({ key: '203.0.113.9' });
	});
});

describe('bbstags proxy', () => {
	it('passes the query through and caches the XML', async () => {
		const fetchMock = vi.fn(
			async (_url: string) => new Response('<tags/>', { headers: { 'Content-Type': 'text/xml' } }),
		);
		vi.stubGlobal('fetch', fetchMock);
		const res = await call('/proxy/bbstags?id=24&fldlist=Title');
		expect(String(fetchMock.mock.calls[0][0])).toBe(
			'https://www.barbershoptags.com/api.php?id=24&fldlist=Title',
		);
		expect(await res.text()).toBe('<tags/>');
		expect(res.headers.get('Cache-Control')).toBe('public, max-age=3600');
	});

	it('502s an upstream error', async () => {
		vi.stubGlobal('fetch', async () => new Response('', { status: 500 }));
		expect((await call('/proxy/bbstags?id=24')).status).toBe(502);
	});
});

describe('media proxy', () => {
	it('only fetches barbershoptags.com', async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal('fetch', fetchMock);
		expect((await call('/proxy/media?url=https://evil.example/x.gif')).status).toBe(403);
		expect((await call('/proxy/media?url=ftp://barbershoptags.com/x')).status).toBe(422);
		expect((await call('/proxy/media')).status).toBe(422);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('re-validates every redirect hop', async () => {
		vi.stubGlobal('fetch', async () =>
			new Response(null, { status: 302, headers: { Location: 'https://evil.example/x.gif' } }),
		);
		expect((await call('/proxy/media?url=https://www.barbershoptags.com/x.gif')).status).toBe(403);
	});

	it('follows an allowed redirect and streams the body', async () => {
		vi.stubGlobal('fetch', async (url: string) =>
			url.startsWith('http://')
				? new Response(null, { status: 301, headers: { Location: 'https://www.barbershoptags.com/x.gif' } })
				: new Response('GIF89a', { headers: { 'Content-Type': 'image/gif' } }),
		);
		const res = await call('/proxy/media?url=http://barbershoptags.com/x.gif');
		expect(res.status).toBe(200);
		expect(res.headers.get('Content-Type')).toBe('image/gif');
		expect(await res.text()).toBe('GIF89a');
	});
});

describe('GitHubClient', () => {
	const client = () => new GitHubClient('tok', 'o/r', 'main');

	it('sends auth and a User-Agent (GitHub rejects requests without one)', async () => {
		const fetchMock = vi.fn(async () => Response.json([]));
		vi.stubGlobal('fetch', fetchMock);
		await client().listDir('data/tags');
		const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
		expect(url).toBe('https://api.github.com/repos/o/r/contents/data/tags?ref=main');
		const headers = init.headers as Record<string, string>;
		expect(headers.Authorization).toBe('Bearer tok');
		expect(headers['User-Agent']).toBeTruthy();
	});

	it('decodes line-wrapped base64 as UTF-8', async () => {
		const text = '---\ntitle: "Café ♭"\n---\n| 1 |\n';
		const wrapped = encodeBase64Utf8(text).replace(/(.{20})/g, '$1\n');
		vi.stubGlobal('fetch', async () => Response.json({ content: wrapped, sha: 'abc' }));
		expect(await client().getFile('data/tags/x.md')).toEqual({ text, sha: 'abc' });
	});

	it('maps a stale-sha 409/422 to ConflictError and hides other GitHub errors', async () => {
		vi.stubGlobal('fetch', async () => new Response('{"message":"sha does not match"}', { status: 422 }));
		await expect(client().putFile('p.md', 'm', 'c', 'old')).rejects.toBeInstanceOf(ConflictError);
		vi.stubGlobal('fetch', async () => new Response('{"message":"Bad credentials"}', { status: 401 }));
		await expect(client().putFile('p.md', 'm', 'c', 'old')).rejects.toMatchObject({
			status: 502,
			detail: 'GitHub API error (status 401)',
		});
	});

	it('treats a missing directory as empty', async () => {
		vi.stubGlobal('fetch', async () => new Response('', { status: 404 }));
		expect(await client().listDir('nope')).toEqual([]);
	});
});
