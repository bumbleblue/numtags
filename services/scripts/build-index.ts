/**
 * Bundle the catalog's tag_ids, keyed by git blob sha, into the Worker
 * (src/catalog-index.generated.json). Runs as wrangler's build step, so every
 * deploy ships the ids of the catalog it was deployed from; the service only
 * fetches files that changed since (see tagIndex in src/catalog.ts).
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tagIdOf } from '../src/catalog';

const catalogDir = new URL('../../data/tags/', import.meta.url);
const out = new URL('../src/catalog-index.generated.json', import.meta.url);

/** git's blob id — what the Contents API reports as a file's `sha`. */
function blobSha(bytes: Buffer): string {
	return createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
}

const index: Record<string, number | null> = {};
for (const name of readdirSync(catalogDir).filter((n) => n.endsWith('.md')).sort()) {
	const bytes = readFileSync(new URL(name, catalogDir));
	index[blobSha(bytes)] = tagIdOf(bytes.toString('utf8'));
}
writeFileSync(out, JSON.stringify(index) + '\n');
console.log(`catalog index: ${Object.keys(index).length} files → ${fileURLToPath(out)}`);
