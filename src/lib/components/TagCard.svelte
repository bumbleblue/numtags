<script lang="ts">
	import type { Tag } from '$lib/types';
	import { isLocalId } from '$lib/library/db';
	import { arrangerName, keyLabel, originLabel } from '$lib/format';
	import { settings } from '$lib/settings.svelte';
	import NotationRenderer from '$lib/components/notation/NotationRenderer.svelte';

	interface Props {
		tag: Tag;
		/** Render the notation preview at once (server included) instead of when the card scrolls near the viewport. */
		eager?: boolean;
	}

	let { tag, eager = false }: Props = $props();

	const PREVIEW_SCALE = 0.7; // keep in step with .preview's font-size

	const local = $derived(isLocalId(tag.metadata.tag_id));
	const unchecked = $derived(tag.metadata.status === 'auto-generated');

	// The preview is one line of voices; size its box from the first staff's
	// voice count before it renders, so mounting it never shifts the grid.
	const rows = $derived(
		tag.content
			.trim()
			.split(/\n\s*\n/)[0]
			.split('\n')
			.filter((line) => line.includes('|')).length || 4,
	);

	// One quiet line instead of "Label: value" rows. Four parts is the
	// barbershop default, so only the exceptions say how many.
	const meta = $derived(
		[
			local ? originLabel(tag.metadata.origin) : null,
			arrangerName(tag.metadata.arranger) && `arr. ${arrangerName(tag.metadata.arranger)}`,
			tag.metadata.original_key && keyLabel(tag.metadata.original_key),
			tag.metadata.parts !== 4 && `${tag.metadata.parts} parts`,
		].filter(Boolean),
	);

	// The preview is the expensive part of a card (a few hundred DOM nodes, a
	// parsed tag, a ResizeObserver). Off-screen cards keep a same-sized
	// placeholder until they come within a screen of the viewport.
	let previewHost: HTMLDivElement | undefined = $state();
	let revealed = $state(false);
	const showPreview = $derived(eager || revealed);

	$effect(() => {
		if (showPreview || !previewHost) return;
		if (typeof IntersectionObserver === 'undefined') {
			revealed = true;
			return;
		}
		const io = new IntersectionObserver(
			(entries) => {
				if (entries.some((e) => e.isIntersecting)) {
					revealed = true;
					io.disconnect();
				}
			},
			{ rootMargin: '100% 0px' },
		);
		io.observe(previewHost);
		return () => io.disconnect();
	});
</script>

<!-- A card is a surface, like the tag page's notation, and one link: the
     title's ::after stretches over it, so the accessible name stays the
     title rather than the card's contents. -->
<article class="surface surface-link relative isolate flex flex-col p-4 sm:p-5">
	<h3 class="flex items-baseline gap-2 text-lg font-semibold leading-snug text-ink-bright">
		<span
			class="id-chip text-xs"
			class:unchecked
			title={unchecked ? 'Converted by a script, not yet checked by a person' : undefined}
		>
			{local ? 'yours' : `#${tag.metadata.tag_id}`}{#if unchecked}<span class="sr-only">, auto-generated</span>{/if}
		</span>
		<a href="/tag/id/{tag.metadata.tag_id}" class="card-link min-w-0 text-balance"
			>{tag.metadata.title}</a
		>
	</h3>

	{#if meta.length > 0}
		<p class="mt-1.5 text-sm text-ink-muted">
			{#each meta as item, i (i)}{#if i > 0}{' · '}{/if}<span class="whitespace-nowrap">{item}</span>{/each}
		</p>
	{/if}

	{#if tag.metadata.lyrics}
		<p class="mt-1 text-sm italic text-lyric/80 truncate">{tag.metadata.lyrics}</p>
	{/if}

	<!-- Preview: the tag's first line, voices only, lanes and all. If the
	     reader follows a part, its lane is lit here too. -->
	<div bind:this={previewHost} class="preview mt-auto pt-4" style:--rows={rows} aria-hidden="true">
		{#if showPreview}
			<NotationRenderer
				body={tag.content}
				variant="preview"
				fontScale={PREVIEW_SCALE}
				followVoice={settings.followVoice}
			/>
		{/if}
	</div>
</article>

<style>
	/* Exactly one line: --rows voice rows (2.6em each) plus the measure's
	   0.15rem top and bottom padding, at the renderer's preview size. */
	.preview {
		font-size: calc(1.05rem * 0.7);
		box-sizing: content-box; /* the pt-4 spacer sits outside this height */
		height: calc(var(--rows) * 2.6em + 0.3rem);
		overflow: hidden;
	}

	/* Above the preview's positioned cells; `isolate` on the card keeps
	   this z-index from competing with anything outside it. */
	.card-link::after {
		content: '';
		position: absolute;
		inset: 0;
		z-index: 10;
		border-radius: 2px;
	}

	.card-link:focus-visible {
		outline: none;
	}

	.card-link:focus-visible::after {
		outline: 2px solid var(--ink);
		outline-offset: 2px;
	}
</style>
