/**
 * numtags backend (spec §5): the Git-backed catalog bot (§6.8) and the
 * barbershoptags.com CORS proxy (§6.7), as a plain Worker at api.numtags.app.
 *
 * Everything here is GitHub/barbershoptags API calls, so it needs no container
 * and fits the Workers Free plan. OMR (§6.3) is not served: POST /omr answers
 * 503 until homr's licensing and accuracy are settled (§14) — services/omr is
 * the local harness for that evaluation.
 */
import * as catalog from './catalog';
import { GitHubClient, type GitHubAPI } from './github';
import { HttpError, errorResponse, isPreflight, json, preflight, withCors } from './http';
import * as proxy from './proxy';

/** Workers Rate Limiting binding (per Cloudflare location; a loose filter, not accounting). */
export interface RateLimiter {
	limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface Env {
	/** Secret: fine-grained PAT, Contents read/write on the catalog repo only. */
	GITHUB_TOKEN?: string;
	GITHUB_REPO?: string;
	CATALOG_BRANCH?: string;
	CATALOG_PATH?: string;
	/** Comma-separated origins allowed by CORS (the SvelteKit app). */
	ALLOWED_ORIGINS?: string;
	READ_LIMITER?: RateLimiter;
	WRITE_LIMITER?: RateLimiter;
}

export interface AppOptions {
	/** tag_id per git blob sha of the deployed checkout (scripts/build-index.ts). */
	bundledIndex?: Record<string, number | null>;
	/** Tests swap in a fake. */
	github?: (env: Env, cfg: catalog.CatalogConfig) => GitHubAPI;
}

const OMR_UNAVAILABLE =
	"Image import isn't available yet — import a MusicXML (.xml/.mxl) or MIDI file instead.";

type Limit = 'read' | 'write';
type Handler = (ctx: {
	request: Request;
	url: URL;
	env: Env;
	params: string[];
	github: () => { gh: GitHubAPI; cfg: catalog.CatalogConfig };
}) => Promise<Response>;

interface Route {
	method: string;
	pattern: RegExp;
	limit?: Limit;
	handler: Handler;
}

function tagIdParam(raw: string): number {
	const id = Number(raw);
	if (!/^-?\d+$/.test(raw) || !Number.isSafeInteger(id)) {
		throw new HttpError(422, 'tag_id must be an integer.');
	}
	return id;
}

const ROUTES: Route[] = [
	{
		method: 'GET',
		pattern: /^\/healthz$/,
		handler: async ({ env }) =>
			json({ status: 'ok', catalog_configured: Boolean(env.GITHUB_TOKEN && env.GITHUB_REPO) }),
	},
	{
		method: 'GET',
		pattern: /^\/catalog\/tags$/,
		limit: 'read',
		handler: async ({ github }) => {
			const { gh, cfg } = github();
			return catalog.listTags(gh, cfg);
		},
	},
	{
		method: 'POST',
		pattern: /^\/catalog\/tags$/,
		limit: 'write',
		handler: async ({ github, request }) => {
			const { gh, cfg } = github();
			return catalog.createTag(gh, cfg, request);
		},
	},
	{
		method: 'GET',
		pattern: /^\/catalog\/tags\/([^/]+)$/,
		limit: 'read',
		handler: async ({ github, params, url }) => {
			const { gh, cfg } = github();
			return catalog.getTag(gh, cfg, tagIdParam(params[0]), url.searchParams.get('ref'));
		},
	},
	{
		method: 'PUT',
		pattern: /^\/catalog\/tags\/([^/]+)$/,
		limit: 'write',
		handler: async ({ github, params, request }) => {
			const { gh, cfg } = github();
			return catalog.editTag(gh, cfg, tagIdParam(params[0]), request);
		},
	},
	{
		method: 'GET',
		pattern: /^\/catalog\/tags\/([^/]+)\/history$/,
		limit: 'read',
		handler: async ({ github, params }) => {
			const { gh, cfg } = github();
			return catalog.tagHistory(gh, cfg, tagIdParam(params[0]));
		},
	},
	{
		method: 'POST',
		pattern: /^\/catalog\/tags\/([^/]+)\/revert$/,
		limit: 'write',
		handler: async ({ github, params, request }) => {
			const { gh, cfg } = github();
			return catalog.revertTag(gh, cfg, tagIdParam(params[0]), request);
		},
	},
	{
		method: 'GET',
		pattern: /^\/catalog\/recent$/,
		limit: 'read',
		handler: async ({ github }) => {
			const { gh, cfg } = github();
			return catalog.recentChanges(gh, cfg);
		},
	},
	{
		method: 'GET',
		pattern: /^\/proxy\/bbstags$/,
		limit: 'read',
		handler: async ({ url }) => proxy.bbstags(url),
	},
	{
		method: 'GET',
		pattern: /^\/proxy\/media$/,
		limit: 'read',
		handler: async ({ url }) => proxy.media(url),
	},
	{
		method: 'POST',
		pattern: /^\/omr$/,
		handler: async () => {
			throw new HttpError(503, OMR_UNAVAILABLE);
		},
	},
];

async function enforceLimit(env: Env, limit: Limit, request: Request): Promise<void> {
	const limiter = limit === 'read' ? env.READ_LIMITER : env.WRITE_LIMITER;
	if (!limiter) return;
	const { success } = await limiter.limit({
		key: request.headers.get('CF-Connecting-IP') ?? 'unknown',
	});
	if (!success) {
		throw new HttpError(
			429,
			limit === 'read' ? 'Rate limit exceeded; slow down.' : 'Write rate limit exceeded; slow down.',
		);
	}
}

function catalogConfig(env: Env): catalog.CatalogConfig {
	return {
		repo: env.GITHUB_REPO ?? '',
		branch: env.CATALOG_BRANCH || 'main',
		path: (env.CATALOG_PATH || 'data/tags').replace(/^\/+|\/+$/g, ''),
	};
}

export function createApp(options: AppOptions = {}) {
	if (options.bundledIndex) catalog.seedBlobTagIds(options.bundledIndex);
	const makeGitHub =
		options.github ??
		((env: Env, cfg: catalog.CatalogConfig) =>
			new GitHubClient(env.GITHUB_TOKEN ?? '', cfg.repo, cfg.branch));

	async function route(request: Request, env: Env): Promise<Response> {
		const url = new URL(request.url);
		const matching = ROUTES.filter((r) => r.pattern.test(url.pathname));
		if (matching.length === 0) return errorResponse(404, 'Not Found');
		const r = matching.find((r) => r.method === request.method);
		if (!r) return errorResponse(405, 'Method Not Allowed');
		try {
			if (r.limit) await enforceLimit(env, r.limit, request);
			return await r.handler({
				request,
				url,
				env,
				params: (r.pattern.exec(url.pathname) ?? []).slice(1),
				github: () => {
					if (!env.GITHUB_TOKEN || !env.GITHUB_REPO) {
						throw new HttpError(
							503,
							'Catalog service not configured: set GITHUB_TOKEN and GITHUB_REPO.',
						);
					}
					const cfg = catalogConfig(env);
					return { gh: makeGitHub(env, cfg), cfg };
				},
			});
		} catch (e) {
			if (e instanceof HttpError) return errorResponse(e.status, e.detail);
			console.error('unhandled error', e);
			return errorResponse(500, 'Internal error in the catalog service.');
		}
	}

	return {
		async fetch(request: Request, env: Env): Promise<Response> {
			const origins = (env.ALLOWED_ORIGINS ?? 'http://localhost:5173')
				.split(',')
				.map((o) => o.trim())
				.filter(Boolean);
			if (isPreflight(request)) return preflight(request, origins);
			return withCors(await route(request, env), request, origins);
		},
	};
}
