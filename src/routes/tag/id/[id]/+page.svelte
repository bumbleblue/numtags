<script lang="ts">
	import { page } from '$app/stores';
	import { browser } from '$app/environment';
	import { goto } from '$app/navigation';
	import { toPng } from 'html-to-image';
	import { fetchTagFile, serviceUrl } from '$lib/catalog';
	import { getTagByIdAsync } from '$lib/data';
	import { isLocalId, deleteLocalTag } from '$lib/library/db';
	import { parseTagFile } from '$lib/tagfile';
	import { settings, recallLayout, rememberLayout, type LayoutMode } from '$lib/settings.svelte';
	import type { Tag } from '$lib/types';
	import { parse } from '$lib/notation/parse';
	import { player } from '$lib/audio/player.svelte';
	import NotationRenderer from '$lib/components/notation/NotationRenderer.svelte';
	import Icon from '$lib/components/Icon.svelte';
	import { arrangerName, dayLabel, hostLabel, keyLabel, originLabel } from '$lib/format';

	const id = $derived(parseInt($page.params.id ?? '', 10));
	const local = $derived(!isNaN(id) && isLocalId(id));

	let tag = $state<Tag | undefined>(undefined);
	let isLoading = $state(true);
	// True when the tag came live from the catalog service rather than the
	// bundled snapshot — i.e. published after this deploy's sync (§6.8).
	let liveFromCatalog = $state(false);
	let layout = $state<LayoutMode>('wrapped');
	let isSharing = $state(false);
	let isDeleting = $state(false);
	let notationEl: HTMLElement | undefined = $state();

	// Load the tag: catalog ids resolve instantly; local ids read IndexedDB.
	// $effect only runs in the browser, so SSR shows the loading state and
	// never touches IndexedDB (§7.1: brief loading, never a blank screen).
	// A catalog id missing from the bundled snapshot may be a freshly
	// published tag (the /changes feed links it right away) — try the
	// catalog service before declaring it gone.
	$effect(() => {
		const wanted = id;
		if (isNaN(wanted)) {
			tag = undefined;
			isLoading = false;
			return;
		}
		isLoading = true;
		liveFromCatalog = false;
		getTagByIdAsync(wanted)
			.then(async (t) => {
				if (t || isLocalId(wanted) || !serviceUrl()) return t;
				const file = await fetchTagFile(wanted).catch(() => undefined);
				if (!file) return undefined;
				try {
					const fresh = parseTagFile(file.content);
					liveFromCatalog = true;
					return fresh;
				} catch {
					return undefined; // unparseable document — treat as not found
				}
			})
			.then((t) => {
				if (wanted !== id) return; // navigated on while fetching
				tag = t;
				isLoading = false;
			});
	});

	$effect(() => {
		if (browser) layout = recallLayout();
	});

	function setLayout(mode: LayoutMode) {
		layout = mode;
		rememberLayout(mode);
	}

	/* ── Playback (§6.9): one parsed model shared by renderer + player ──── */
	const parsed = $derived(tag ? parse(tag.content) : null);
	const playingHere = $derived(parsed !== null && player.playing?.token === parsed);
	const playingAll = $derived(playingHere && player.playing?.mode === 'all');
	const playingVoice = $derived(
		playingHere && typeof player.playing?.mode === 'number' ? player.playing.mode : null,
	);

	function togglePlayAll() {
		if (parsed) player.toggle(parsed, tag?.metadata.original_key, 'all');
	}

	function togglePlayVoice(voice: number) {
		if (parsed) player.toggle(parsed, tag?.metadata.original_key, voice);
	}

	// Leaving the page stops the audio.
	$effect(() => () => player.stop());

	// Three notation sizes for the view-settings rail (persisted app-wide).
	const FONT_SIZES = [
		{ value: 0.85, label: 'Small', icon: 'size-s' },
		{ value: 1, label: 'Default', icon: 'size-m' },
		{ value: 1.15, label: 'Large', icon: 'size-l' },
	] as const;

	const unchecked = $derived(tag?.metadata.status === 'auto-generated');

	// What a lead sheet prints under its title: arranger, key, voicing.
	const meta = $derived.by(() => {
		if (!tag) return [];
		const m = tag.metadata;
		const arranger = arrangerName(m.arranger);
		return [
			local ? originLabel(m.origin) : null,
			arranger ? `arr. ${arranger}` : 'Arranger unknown',
			m.original_key && `Key of ${keyLabel(m.original_key)}`,
			`${m.parts} part${m.parts === 1 ? '' : 's'}`,
			m.difficulty,
		].filter(Boolean);
	});

	const editHref = $derived(local ? `/review?local=${id}` : `/review?catalog=${id}`);

	async function shareAsImage() {
		if (!tag || !notationEl) return;
		isSharing = true;
		try {
			// The notation sits flush on the page; the image gets a margin.
			const margin = 24;
			const dataUrl = await toPng(notationEl, {
				// page background — read live so palette swaps can't strand this hex
				backgroundColor:
					getComputedStyle(document.documentElement).getPropertyValue('--paper-0').trim() ||
					'#151515',
				pixelRatio: 2,
				width: notationEl.offsetWidth + margin * 2,
				height: notationEl.offsetHeight + margin * 2,
				style: { padding: `${margin}px` },
			});
			const link = document.createElement('a');
			link.download = `${tag.metadata.title.replace(/\s+/g, '-')}.png`;
			link.href = dataUrl;
			link.click();
		} catch (error) {
			console.error('Error generating image:', error);
		} finally {
			isSharing = false;
		}
	}

	// Copying is silent, so the button confirms it: a check for 1.5s.
	let copied = $state(false);
	let copiedTimer: ReturnType<typeof setTimeout> | undefined;

	async function shareUrl() {
		const url = window.location.href;
		if (navigator.share) {
			// Closing the share sheet rejects with AbortError; that's not a failure.
			await navigator.share({ url }).catch(() => {});
			return;
		}
		try {
			await navigator.clipboard.writeText(url);
		} catch {
			return;
		}
		copied = true;
		clearTimeout(copiedTimer);
		copiedTimer = setTimeout(() => (copied = false), 1500);
	}

	async function handleDelete() {
		if (!tag || !local) return;
		if (!confirm(`Delete “${tag.metadata.title}” from your library? This can't be undone.`)) return;
		isDeleting = true;
		try {
			await deleteLocalTag(id);
			goto('/');
		} catch (error) {
			console.error('Error deleting tag:', error);
			isDeleting = false;
		}
	}

	// "Search library" at the bottom doubles as the way back to the library.
	let searchInput = $state('');

	function searchLibrary(e: SubmitEvent) {
		e.preventDefault();
		const q = searchInput.trim();
		goto(q ? `/?q=${encodeURIComponent(q)}` : '/');
	}
</script>

<svelte:head>
	<title>{tag?.metadata.title || 'Tag'} - numtags</title>
</svelte:head>

{#if isLoading}
	<p class="py-12 text-sm text-ink-muted">Loading tag…</p>
{:else if !tag}
	<div class="max-w-4xl py-12">
		<h1 class="text-2xl font-bold text-ink-bright">This tag doesn't exist</h1>
		<p class="mt-2 text-ink-muted">It may have been removed, or the link is wrong.</p>
		<a href="/" class="btn-primary mt-6 inline-flex items-center min-h-[44px]">Back to the library</a>
	</div>
{:else}
	<div class="max-w-4xl">
		<header class="mb-6">
			<h1
				class="flex items-baseline gap-3 text-2xl sm:text-3xl font-bold leading-tight text-ink-bright tracking-[-0.02em]"
			>
				<span class="id-chip text-sm sm:text-base" class:unchecked>
					{local ? 'yours' : `#${tag.metadata.tag_id}`}
				</span>
				<span class="min-w-0 text-balance">{tag.metadata.title}</span>
			</h1>
			<p class="mt-2 text-ink-muted">
				{#each meta as item, i (i)}{#if i > 0}{' · '}{/if}<span class="whitespace-nowrap">{item}</span>{/each}
			</p>
			{#if unchecked}
				<p class="mt-1 text-sm text-warning">
					A script converted this tag, and nobody has checked it yet. If a note sounds wrong,
					<a href={editHref} class="underline underline-offset-2 hover:text-ink-bright">fix it</a>.
				</p>
			{/if}
			{#if liveFromCatalog}
				<p class="mt-1 text-sm text-ink-muted">
					Just published, so this copy comes live from the catalog. It will work offline after
					the site's next update.
				</p>
			{/if}
		</header>

		<!-- Notation with the action rail beside it (icons; below on mobile).
		     No frame of its own: each staff already draws one. -->
		<div class="flex flex-col sm:flex-row sm:items-start gap-3">
			<div bind:this={notationEl} class="flex-1 min-w-0">
				<NotationRenderer
					parsed={parsed ?? undefined}
					mode={layout}
					fontScale={settings.fontScale}
					playhead={playingHere ? player.playhead : null}
					{playingVoice}
					onplayvoice={togglePlayVoice}
				/>
			</div>

			<!-- Wraps on phones: in one row the view settings ran off a 375px screen. -->
			<div
				class="flex flex-wrap sm:flex-col sm:flex-nowrap gap-2 justify-center"
				role="toolbar"
				aria-label="Tag actions"
			>
				<!-- playback first (§6.9): the full mix; voice labels solo -->
				<button
					onclick={togglePlayAll}
					class="icon-btn solo"
					aria-pressed={playingAll}
					title={playingAll ? 'Stop' : 'Play all voices'}
					aria-label={playingAll ? 'Stop playback' : 'Play all voices'}
				>
					<Icon name={playingAll ? 'stop' : 'play'} />
				</button>
				<button
					onclick={shareAsImage}
					disabled={isSharing}
					class="icon-btn solo {isSharing ? 'animate-pulse' : ''}"
					title="Download as image"
					aria-label="Download the notation as an image"
				>
					<Icon name="image-down" />
				</button>
				<button
					onclick={shareUrl}
					class="icon-btn solo"
					title={copied ? 'Link copied' : 'Share link'}
					aria-label={copied ? 'Link copied' : 'Share or copy the link to this tag'}
				>
					<Icon name={copied ? 'check' : 'link'} />
				</button>
				<span class="sr-only" role="status">{copied ? 'Link copied' : ''}</span>

				<!-- view settings: layout (§8.3) · size · sharps-only -->
				<div
					class="flex sm:flex-col rounded border border-paper-3 overflow-hidden"
					role="group"
					aria-label="View settings"
				>
					<button
						onclick={() => setLayout('wrapped')}
						class="icon-btn !border-0 !rounded-none"
						aria-pressed={layout === 'wrapped'}
						title="Wrapped systems"
						aria-label="Wrapped layout"
					>
						<Icon name="wrap" />
					</button>
					<button
						onclick={() => setLayout('continuous')}
						class="icon-btn !border-0 !rounded-none"
						aria-pressed={layout === 'continuous'}
						title="Horizontal scroll"
						aria-label="Scrolling layout"
					>
						<Icon name="scroll" />
					</button>

					<div class="rail-divider" aria-hidden="true"></div>

					{#each FONT_SIZES as size (size.value)}
						<button
							onclick={() => (settings.fontScale = size.value)}
							class="icon-btn !border-0 !rounded-none"
							aria-pressed={settings.fontScale === size.value}
							title="{size.label} notation"
							aria-label="{size.label} notation size"
						>
							<Icon name={size.icon} />
						</button>
					{/each}

					<div class="rail-divider" aria-hidden="true"></div>

					<button
						onclick={() => (settings.sharpsOnly = !settings.sharpsOnly)}
						class="icon-btn !border-0 !rounded-none"
						aria-pressed={settings.sharpsOnly}
						title="Show every accidental as a sharp (♯4 instead of ♭5)"
						aria-label="Show every accidental as a sharp"
					>
						<Icon name="sharp" />
					</button>
				</div>
			</div>
		</div>

		<div class="mt-8 max-w-2xl space-y-5">
			{#if tag.metadata.lyrics}
				<section>
					<h2 class="text-sm text-ink-muted">Lyrics</h2>
					<p class="mt-1 italic text-lyric">{tag.metadata.lyrics}</p>
				</section>
			{/if}

			{#if tag.metadata.comments}
				<section>
					<h2 class="text-sm text-ink-muted">Notes</h2>
					<p class="mt-1 text-ink">{tag.metadata.comments}</p>
				</section>
			{/if}

			<p class="text-sm text-ink-muted">
				Added {dayLabel(tag.metadata.date_added)}{#if tag.metadata.source_url}{' · '}<a
						href={tag.metadata.source_url}
						target="_blank"
						rel="noopener"
						class="underline underline-offset-2 hover:text-ink"
						>original on {hostLabel(tag.metadata.source_url)}</a
					>{/if}
			</p>

			<div class="flex flex-wrap gap-3">
				<a href={editHref} class="btn-secondary min-h-[44px] inline-flex items-center px-5">Edit</a>
				{#if !local}
					<a
						href="/tag/id/{id}/history"
						class="btn-secondary min-h-[44px] inline-flex items-center px-5"
					>
						History
					</a>
				{/if}
				{#if local}
					<button
						onclick={handleDelete}
						disabled={isDeleting}
						class="min-h-[44px] px-5 rounded font-medium border border-danger text-danger hover:bg-danger/10 transition-colors"
					>
						{isDeleting ? 'Deleting…' : 'Delete'}
					</button>
				{/if}
			</div>
		</div>

		<!-- On to the next tag — the way back to the library is a search -->
		<form class="mt-12 max-w-md" onsubmit={searchLibrary}>
			<input
				type="search"
				bind:value={searchInput}
				placeholder="Search the library"
				aria-label="Search library"
				class="search-input min-h-[44px]"
			/>
		</form>
	</div>
{/if}

<style>
	.icon-btn {
		width: 2.75rem; /* 44px touch target */
		height: 2.75rem;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex-shrink: 0;
		border: 1px solid var(--paper-3);
		border-radius: 2px;
		color: var(--ink-muted);
		transition:
			color 150ms ease-out,
			background-color 150ms ease-out,
			transform 150ms ease-out;
	}

	/* Standalone buttons give under the finger; grouped segments don't,
	   a shrinking segment would pull away from its neighbours. */
	.icon-btn.solo:active:not(:disabled) {
		transform: scale(0.97);
	}

	.icon-btn:focus-visible {
		outline: 2px solid var(--ink);
		outline-offset: 2px;
	}

	/* The view-settings group clips its overflow, so its focus ring goes
	   inside, in the opposite ink when the segment is filled. */
	[role='group'] .icon-btn:focus-visible {
		outline-offset: -4px;
	}

	.icon-btn[aria-pressed='true']:focus-visible {
		outline-color: var(--paper-0);
	}

	.icon-btn:hover {
		color: var(--ink);
		background: var(--paper-1);
	}

	.icon-btn:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	.icon-btn[aria-pressed='true'] {
		background: var(--ink);
		color: var(--paper-0);
	}

	/* 1px separator inside the view-settings group; works in both the
	   vertical (sm+) and horizontal (mobile) rail orientations. */
	.rail-divider {
		flex: 0 0 1px;
		align-self: stretch;
		background: var(--paper-3);
	}
</style>
