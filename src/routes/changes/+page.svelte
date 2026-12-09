<!--
	Recent changes — the catalog-wide feed (spec §6.8, §7.1). One of the
	cheap wiki defenses: every edit is public, attributed, and one tap from
	the tag's history where it can be reverted.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { fetchRecent, serviceUrl, type RecentChange } from '$lib/catalog';
	import { getTagById } from '$lib/data';

	const configured = serviceUrl() !== '';

	let online = $state(true);
	$effect(() => {
		online = navigator.onLine;
	});

	let changes = $state<RecentChange[]>([]);
	let loading = $state(true);
	let loadError = $state('');

	onMount(load);

	async function load() {
		if (!configured) {
			loading = false;
			return;
		}
		loading = true;
		loadError = '';
		try {
			changes = await fetchRecent();
		} catch (e) {
			loadError = e instanceof Error ? e.message : String(e);
		} finally {
			loading = false;
		}
	}

	/** Bundled-snapshot title when we have one; the commit message otherwise. */
	function titleFor(c: RecentChange): string | null {
		return c.tag_id === null ? null : (getTagById(c.tag_id)?.metadata.title ?? `Tag #${c.tag_id}`);
	}

	function when(date: string): string {
		return date
			? new Date(date).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
			: '';
	}
</script>

<svelte:head>
	<title>Recent changes - numtags</title>
</svelte:head>

<svelte:window ononline={() => (online = true)} onoffline={() => (online = false)} />

<div class="max-w-4xl space-y-4">
	<header class="space-y-1">
		<h1 class="text-2xl sm:text-3xl font-bold text-ink-bright">Recent changes</h1>
		<p class="text-ink-muted">
			Every edit to the public catalog, newest first. Anyone can edit any tag, and anyone can undo
			an edit from the tag's history.
		</p>
	</header>

	{#if !configured}
		<p class="py-6 text-ink-muted">
			The feed needs the catalog service, which isn't set up on this server.
		</p>
	{:else if loading}
		<p class="py-6 text-sm text-ink-muted">Loading changes…</p>
	{:else if loadError}
		<div class="py-6 space-y-3">
			<p class="text-ink">Couldn't load the feed ({loadError}).</p>
			{#if !online}
				<p class="text-sm text-ink-muted">You're offline, and the feed needs a connection.</p>
			{/if}
			<button class="btn-primary min-h-[44px]" onclick={load}>Retry</button>
		</div>
	{:else if changes.length === 0}
		<div class="py-6 space-y-3">
			<p class="text-ink">No changes yet. Publish a tag and it shows up here.</p>
			<a href="/import" class="btn-primary min-h-[44px] inline-flex items-center">
				Import or write a tag
			</a>
		</div>
	{:else}
		<!-- A log, not a stack of cards: rows on thin rules. -->
		<ol class="border-y border-paper-2 divide-y divide-paper-2">
			{#each changes as c (c.sha)}
				<li class="py-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
					{#if c.tag_id !== null}
						<span class="id-chip text-xs">#{c.tag_id}</span>
						<a
							href="/tag/id/{c.tag_id}"
							class="min-w-0 text-ink-bright underline-offset-2 hover:underline"
						>
							{titleFor(c)}
						</a>
					{/if}
					<span class="text-sm text-ink-muted">
						{c.editor}, {when(c.date)}{#if c.tag_id !== null}
							· <a
								href="/tag/id/{c.tag_id}/history"
								class="underline underline-offset-2 hover:text-ink">history</a
							>{/if}
					</span>
					<span class="w-full text-sm text-ink-muted font-mono truncate">{c.message}</span>
				</li>
			{/each}
		</ol>
	{/if}
</div>
