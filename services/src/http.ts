/**
 * HTTP plumbing shared by the routes: user-safe errors, JSON in/out, CORS.
 *
 * Errors keep FastAPI's `{"detail": "…"}` shape (the service started as a
 * FastAPI app) — the SvelteKit client reads `detail` and shows it verbatim,
 * so every detail must be safe and useful to an end user (§7.1).
 */

export class HttpError extends Error {
	constructor(
		public status: number,
		public detail: string,
	) {
		super(detail);
	}
}

export function json(body: unknown, status = 200, headers?: HeadersInit): Response {
	const h = new Headers(headers);
	h.set('Content-Type', 'application/json');
	return new Response(JSON.stringify(body), { status, headers: h });
}

export function errorResponse(status: number, detail: string): Response {
	return json({ detail }, status);
}

/** The request body as a JSON object, or 422. */
export async function readJsonObject(request: Request): Promise<Record<string, unknown>> {
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		throw new HttpError(422, 'Request body must be JSON.');
	}
	if (typeof body !== 'object' || body === null || Array.isArray(body)) {
		throw new HttpError(422, 'Request body must be a JSON object.');
	}
	return body as Record<string, unknown>;
}

export function requiredString(body: Record<string, unknown>, key: string, minLength = 0): string {
	const v = body[key];
	if (typeof v !== 'string') throw new HttpError(422, `${key} must be a string.`);
	if (v.length < minLength) {
		throw new HttpError(422, `${key} must be at least ${minLength} character(s).`);
	}
	return v;
}

export function optionalString(body: Record<string, unknown>, key: string): string | null {
	const v = body[key];
	if (v === undefined || v === null) return null;
	if (typeof v !== 'string') throw new HttpError(422, `${key} must be a string.`);
	return v;
}

export function optionalInteger(body: Record<string, unknown>, key: string): number | null {
	const v = body[key];
	if (v === undefined || v === null) return null;
	if (!Number.isInteger(v)) throw new HttpError(422, `${key} must be an integer.`);
	return v as number;
}

// --------------------------------------------------------------------------- //
// CORS — the SvelteKit app calls this service cross-origin                     //
// --------------------------------------------------------------------------- //

const CORS_METHODS = ['GET', 'POST', 'PUT'];

export function isPreflight(request: Request): boolean {
	return request.method === 'OPTIONS' && request.headers.has('Access-Control-Request-Method');
}

export function preflight(request: Request, allowedOrigins: string[]): Response {
	const origin = request.headers.get('Origin');
	const method = request.headers.get('Access-Control-Request-Method') ?? '';
	if (!origin || !allowedOrigins.includes(origin) || !CORS_METHODS.includes(method)) {
		return new Response('Disallowed CORS request', { status: 400, headers: { Vary: 'Origin' } });
	}
	const headers = new Headers({
		'Access-Control-Allow-Origin': origin,
		'Access-Control-Allow-Methods': CORS_METHODS.join(', '),
		'Access-Control-Max-Age': '600',
		Vary: 'Origin',
	});
	const requested = request.headers.get('Access-Control-Request-Headers');
	if (requested) headers.set('Access-Control-Allow-Headers', requested);
	return new Response(null, { status: 204, headers });
}

export function withCors(response: Response, request: Request, allowedOrigins: string[]): Response {
	const origin = request.headers.get('Origin');
	if (!origin || !allowedOrigins.includes(origin)) return response;
	const res = new Response(response.body, response); // fetch() responses have immutable headers
	res.headers.set('Access-Control-Allow-Origin', origin);
	res.headers.append('Vary', 'Origin');
	return res;
}
