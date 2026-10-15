// Written by scripts/build-index.ts as wrangler's build step (gitignored).
declare module '*/catalog-index.generated.json' {
	const index: Record<string, number | null>;
	export default index;
}
