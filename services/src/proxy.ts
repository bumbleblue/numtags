/**
 * CORS proxy for barbershoptags.com (spec §6.7).
 *
 * - GET /proxy/bbstags?{params} -> forwards to the official API (api.php), XML out.
 * - GET /proxy/media?url=...    -> streams a barbershoptags.com-hosted GIF/MIDI/MP3.
 *
 * NOT an open proxy: /proxy/media only fetches from barbershoptags.com hosts,
 * re-validated on every redirect hop.
 */
import { HttpError } from './http';

const BBSTAGS_API_URL = 'https://www.barbershoptags.com/api.php';
const ALLOWED_MEDIA_HOSTS = new Set(['barbershoptags.com', 'www.barbershoptags.com']);
const MAX_REDIRECTS = 3;
const API_CACHE = 'public, max-age=3600';
const MEDIA_CACHE = 'public, max-age=86400';

async function upstreamFetch(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
	try {
		return await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
	} catch (e) {
		throw new HttpError(502, `barbershoptags.com unreachable: ${(e as Error).name}`);
	}
}

/** Pass query params through to the barbershoptags API; return its XML. */
export async function bbstags(url: URL): Promise<Response> {
	const upstream = await upstreamFetch(`${BBSTAGS_API_URL}${url.search}`, {}, 20_000);
	if (upstream.status !== 200) {
		throw new HttpError(502, `barbershoptags.com returned ${upstream.status}`);
	}
	return new Response(upstream.body, {
		headers: {
			'Content-Type': upstream.headers.get('Content-Type') ?? 'text/xml',
			'Cache-Control': API_CACHE,
		},
	});
}

export function validateMediaUrl(raw: string): string {
	let parsed: URL;
	try {
		parsed = new URL(raw);
	} catch {
		throw new HttpError(422, 'url must be an absolute http(s) URL.');
	}
	if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
		throw new HttpError(422, 'url must be http(s).');
	}
	if (!ALLOWED_MEDIA_HOSTS.has(parsed.hostname)) {
		throw new HttpError(403, 'Only barbershoptags.com media can be proxied.');
	}
	return parsed.toString();
}

/** Stream a barbershoptags-hosted binary (GIF sheet music, MIDI, MP3). */
export async function media(url: URL): Promise<Response> {
	const raw = url.searchParams.get('url');
	if (raw === null) throw new HttpError(422, 'url query parameter is required.');
	let target = validateMediaUrl(raw);
	for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
		const upstream = await upstreamFetch(target, { redirect: 'manual' }, 60_000);
		if ([301, 302, 303, 307, 308].includes(upstream.status)) {
			await upstream.body?.cancel();
			target = validateMediaUrl(new URL(upstream.headers.get('Location') ?? '', target).toString());
			continue;
		}
		if (upstream.status !== 200) {
			await upstream.body?.cancel();
			throw new HttpError(502, `barbershoptags.com returned ${upstream.status}`);
		}
		return new Response(upstream.body, {
			headers: {
				'Content-Type': upstream.headers.get('Content-Type') ?? 'application/octet-stream',
				'Cache-Control': MEDIA_CACHE,
			},
		});
	}
	throw new HttpError(502, 'Too many redirects from barbershoptags.com.');
}
