// The catalog is bundled at build time, so the server render of / never varies
// per request: prerender it into a static asset. That keeps the heaviest page
// (every catalog tag) off the Worker and its Free-plan 10 ms CPU budget.
export const prerender = true;
