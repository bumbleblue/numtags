# numtags services

Two pieces, both optional for the app (it runs fully offline without them):

| | What | Where it runs |
|---|---|---|
| **Catalog service** (this directory) | Catalog bot (§6.8) + barbershoptags CORS proxy (§6.7) | Cloudflare Worker `numtags-services` at `api.numtags.app`, deployed by CI |
| **OMR** ([omr/](omr/)) | `POST /omr` — image/GIF/PDF → MusicXML via [homr](https://pypi.org/project/homr/) (§6.3) | Local only (FastAPI); the evaluation harness for homr |

The catalog service is nothing but GitHub and barbershoptags.com API calls, so it's a
plain Worker: no container, and it fits the **Workers Free plan** (100k requests/day,
10 ms CPU and 50 subrequests per request). It answers `POST /omr` with a `503` whose
detail tells the user to import MusicXML or MIDI instead.

## Catalog service (Worker)

| Area | Endpoints | Spec |
|---|---|---|
| **Catalog bot** | `GET/PUT/POST /catalog/tags…` — wiki-style edits committed to the GitHub catalog repo, history, revert | §6.8 |
| **bbstags proxy** | `GET /proxy/bbstags`, `GET /proxy/media` — CORS proxy for barbershoptags.com metadata + media | §6.7 |
| OMR | `POST /omr` — always `503` (not hosted, §14) | §6.3 |
| Health | `GET /healthz` — `{status, catalog_configured}` | — |

Code: `src/app.ts` (routing, CORS, rate limits), `src/catalog.ts`, `src/github.ts`,
`src/proxy.ts`. Tests: `services/test/` (run with the app's `npm test`; type-checked by
`npm run check`).

### Run locally

```sh
cd services
echo 'GITHUB_TOKEN=github_pat_…' > .dev.vars   # optional; catalog routes 503 without it
npx wrangler dev                                # http://localhost:8787
```

Point the app at it with `PUBLIC_SERVICE_URL=http://localhost:8787` in the root `.env`.

### Configuration

`wrangler.jsonc` vars: `GITHUB_REPO`, `CATALOG_BRANCH` (default `main`), `CATALOG_PATH`
(default `data/tags`), `ALLOWED_ORIGINS` (comma-separated, CORS). Secret:
`GITHUB_TOKEN` (`npx wrangler secret put GITHUB_TOKEN`, or the dashboard). Rate limits
are Workers Rate Limiting bindings: reads 60/min, writes 10/min per client IP (per
Cloudflare location — a loose abuse filter, not accounting).

### The tag_id index

A tag's `tag_id` lives in its frontmatter, so resolving `/catalog/tags/7` means knowing
every file's id. Listing the catalog directory is one GitHub call and returns each
file's **blob sha**; blobs are immutable, so an id learned for a sha never goes stale.
Wrangler's build step (`scripts/build-index.ts`) bundles `{blob sha → tag_id}` for the
checkout being deployed, so the Worker only reads files changed since its deploy (at
most 30 per index rebuild — a cold rebuild of 300+ files would blow the Free plan's 50
subrequests). CI redeploys the Worker whenever `data/tags/` changes, which keeps that
set small.

### Deploy

CI (`deploy-services` in `.github/workflows/deploy.yml`) runs `wrangler deploy` here on
pushes to `main` that touch the Worker, `data/tags/`, or the dependencies.

## Security model (spec §14 decisions)

- **Bot token scope:** a fine-grained GitHub PAT on a dedicated bot account with
  **Contents: read & write on the catalog repo only**. Nothing else — no admin, no
  workflows, no other repos.
- **The token never reaches the client.** It exists only as a Worker secret; GitHub
  error responses are re-phrased server-side, never forwarded. The SvelteKit app talks
  to this service, never to GitHub directly for writes.
- **Commit target:** default is **direct to `main`** (wiki-style, edits go live on next
  sync; Git history + one-tap revert is the moderation system, per §6.8). Set
  `CATALOG_BRANCH` to commit to a separate branch instead — no code change needed.
- **`tag_id` assignment on Publish:** server-side — next id = max(existing) + 1, unless
  the client proposes a free one (`proposed_tag_id`); a taken id is a `409`.
- **Abuse defenses (cheap, per §6.8/§14):** per-IP rate limits (separate read/write
  budgets), pre-commit sanity checks (< 64KB, YAML frontmatter parses, non-empty body →
  `422`), optimistic concurrency on the blob SHA (`409` on stale), and `/proxy/media` is
  host-locked to barbershoptags.com, re-checked on every redirect (no open proxy).

## API quick reference

| Method & path | Body | Returns |
|---|---|---|
| `GET /catalog/tags` | — | `[{name, path, sha}]` |
| `GET /catalog/tags/{tag_id}` | — | `{tag_id, path, sha, content, ref}` — without `?ref=`, `sha` is the `base_sha` for edits |
| `GET /catalog/tags/{tag_id}?ref={commit_sha}` | — | the version at that commit; its `sha` is a historical blob sha, **not** a valid `base_sha` · `422` malformed ref |
| `PUT /catalog/tags/{tag_id}` | `{content, base_sha, editor_name}` | `{tag_id, path, commit_sha, content_sha}` · `409` stale sha · `422` sanity check |
| `POST /catalog/tags` | `{content, editor_name, proposed_tag_id?}` | `201 {tag_id, path, commit_sha, content_sha}` |
| `GET /catalog/tags/{tag_id}/history` | — | `[{sha, date, message, editor}]` |
| `POST /catalog/tags/{tag_id}/revert` | `{to_sha, editor_name, base_sha?}` | `{tag_id, path, commit_sha, content_sha}` · `409` when `base_sha` (HEAD's blob sha as the client saw it) is stale — same no-silent-clobber contract as edits |
| `GET /catalog/recent` | — | `[{sha, date, message, editor, tag_id}]` — catalog-wide feed, newest first; `tag_id` is `null` for commits not made by the bot |
| `GET /proxy/bbstags?…` | — | barbershoptags API XML (params passed through) |
| `GET /proxy/media?url=…` | — | streamed GIF/MIDI/MP3 (barbershoptags.com hosts only) |
| `POST /omr` | — | `503` (OMR runs locally only, see below) |

Errors are `{"detail": "…"}` with a message safe to show the user.

Commit messages: `Edit tag {id}: {title} (by {editor_name})`,
`Add tag {id}: {title} (by {editor_name})`, `Revert tag {id} to {short_sha} (by {editor_name})`.

## OMR (local only)

`omr/` is a small FastAPI app serving `POST /omr` (multipart `file`: png/jpg/gif/pdf →
MusicXML, `X-Confidence` header when homr reports one, `X-Pdf-Pages` for PDFs — first
page only). It is the harness for converting tags with homr on your own machine:

```sh
cd services/omr
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
HOMR_CMD=~/.local/bin/homr RATE_LIMIT_WRITE_REQUESTS=100000 uvicorn app.main:app --port 8000
# then, from the repo root:
npm run bbstags -- 24 --omr http://localhost:8000
```

homr is *not* a Python dependency — it's run as a subprocess via `HOMR_CMD` (default
`uvx homr`, which downloads homr + model weights on first call). Without it, `POST /omr`
returns a clean `503`. Settings: [omr/.env.example](omr/.env.example). Tests (offline, no
homr needed): `pip install pytest httpx && python -m pytest tests/ -q`.

Hosting OMR for the in-app "snap a photo" flow is still open (§14: homr is AGPL-3.0, and
it needs ≥ 2GB RAM and long timeouts). `omr/Dockerfile` builds an image for any
scale-to-zero container host if that day comes; the Worker could then forward `/omr` to it.
