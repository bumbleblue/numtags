<script lang="ts">
	import { browser } from '$app/environment';
	import { page } from '$app/state';
	import {
		searchTags,
		getUniqueDifficulties,
		getUniqueParts,
		refreshLocalLibrary,
		getCachedLocalTags,
	} from '$lib/data';
	import { isLocalId } from '$lib/library/db';
	import { allTags } from '$lib/generated-tags';
	import type { SearchResult } from '$lib/types';
	import TagGrid from '$lib/components/TagGrid.svelte';
	import SearchFiltersComponent from '$lib/components/SearchFilters.svelte';

	let searchQuery = $state('');
	let arranger = $state('');

	// Arriving with ?q= (e.g. the tag page's "Search library" bar) lands with
	// the query already applied.
	$effect(() => {
		if (!browser) return;
		const q = page.url.searchParams.get('q');
		if (q !== null) searchQuery = q;
	});
	let difficulty = $state('');
	let selectedParts = $state<number[]>([]);
	let checkedOnly = $state(false);

	/** Bumped whenever the local library refreshes so the search re-runs. */
	let libraryVersion = $state(0);
	let libraryError = $state(false);

	// Library refresh (§7.1: catalog renders instantly from the bundle; the
	// local library joins quietly once IndexedDB answers — never an error page).
	$effect(() => {
		if (!browser) return;
		refreshLocalLibrary().then(({ ok }) => {
			libraryError = !ok;
			libraryVersion++;
		});
	});

	const difficulties = $derived.by(() => {
		void libraryVersion;
		return getUniqueDifficulties();
	});
	const parts = $derived.by(() => {
		void libraryVersion;
		return getUniqueParts();
	});

	const results: SearchResult[] = $derived.by(() => {
		void libraryVersion;
		return searchTags({
			query: searchQuery,
			arranger: arranger || undefined,
			difficulty: difficulty || undefined,
			parts: selectedParts.length > 0 ? selectedParts : undefined,
			checkedOnly,
		});
	});

	const catalogSize = allTags.length;

	const localResults = $derived(results.filter((r) => isLocalId(r.item.metadata.tag_id)));
	const catalogResults = $derived(results.filter((r) => !isLocalId(r.item.metadata.tag_id)));

	const anyUnchecked = $derived(catalogResults.some((r) => r.item.metadata.status === 'auto-generated'));

	const hasFilters = $derived(
		searchQuery.trim() !== '' ||
			arranger !== '' ||
			difficulty !== '' ||
			selectedParts.length > 0 ||
			checkedOnly,
	);

	// Distinguish "nothing imported ever" from "filtered out by the search".
	const anyLocalAtAll = $derived.by(() => {
		void libraryVersion;
		return getCachedLocalTags().length > 0;
	});

	function clearAll() {
		searchQuery = '';
		arranger = '';
		difficulty = '';
		selectedParts = [];
		checkedOnly = false;
	}
</script>

<svelte:head>
	<title>Library - numtags</title>
</svelte:head>

<div class="space-y-8">
	<header class="max-w-2xl">
		<h1 class="text-2xl sm:text-3xl font-bold text-ink-bright tracking-[-0.02em] text-balance">
			Barbershop tags, written in numbers
		</h1>
		<p class="mt-2 text-ink-muted">
			Each voice is a row of scale degrees, 1 being the root, so a tag reads the same in any key and
			all four parts fit on a phone. There are {catalogSize} here, all from barbershoptags.com, and
			anyone can fix a wrong note.
		</p>
	</header>

	<div class="space-y-3">
		<input
			type="search"
			bind:value={searchQuery}
			placeholder="Title, lyrics, arranger or #"
			class="search-input min-h-[44px]"
			aria-label="Search tags"
		/>
		<SearchFiltersComponent
			{difficulties}
			{parts}
			bind:arranger
			bind:difficulty
			bind:selectedParts
			bind:checkedOnly
		/>
	</div>

	{#if libraryError}
		<p class="text-sm text-note">Couldn't open the tags saved on this device. Showing the catalog only.</p>
	{/if}

	<!-- Your tags (local imports & drafts) -->
	<section class="space-y-4 border-t border-paper-2 pt-6">
		<div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
			<h2 class="text-xl font-semibold text-ink-bright">Your tags</h2>
			<a href="/import" class="btn-primary text-sm min-h-[44px] inline-flex items-center">
				Import or write a tag
			</a>
		</div>
		{#if localResults.length > 0}
			<TagGrid results={localResults} />
		{:else if anyLocalAtAll}
			<p class="text-sm text-ink-muted">None of your tags match the search.</p>
		{:else}
			<p class="text-sm text-ink-muted max-w-prose">
				Nothing of your own yet. Tags you import or write stay private on this device until you
				publish them.
			</p>
		{/if}
	</section>

	<!-- Catalog -->
	<section class="space-y-4 border-t border-paper-2 pt-6">
		<div>
			<h2 class="text-xl font-semibold text-ink-bright">
				Catalog
				<span class="ml-1 text-base font-normal text-ink-muted tabular-nums">
					{catalogResults.length}{catalogResults.length === catalogSize ? '' : ` of ${catalogSize}`}
				</span>
			</h2>
			{#if anyUnchecked}
				<p class="mt-1 text-sm text-ink-muted">
					A <span class="id-chip unchecked text-xs">dashed</span> number means a script converted the
					tag and nobody has checked it against the original yet.
				</p>
			{/if}
		</div>

		{#if catalogResults.length > 0}
			<!-- Paged + lazy previews: the full catalog at once crashed iOS Safari (memory). -->
			<TagGrid results={catalogResults} />
		{:else if hasFilters}
			<div class="flex flex-wrap items-center gap-x-4 gap-y-2 py-6">
				<p class="text-ink">No tags match.</p>
				<button onclick={clearAll} class="btn-secondary min-h-[44px]">Clear filters</button>
			</div>
		{:else}
			<p class="text-ink-muted py-6">The catalog is empty.</p>
		{/if}
	</section>
</div>
