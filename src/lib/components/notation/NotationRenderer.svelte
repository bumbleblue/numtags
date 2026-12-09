<!--
	NotationRenderer — renders a parsed tag (FABLE_SPEC §3/§4.4) in the two
	mobile layout modes of §8:

	  · wrapped (default): printed-choral-style systems. Whole measures are
	    greedy-fit into the available width (measured via ResizeObserver);
	    a measure is never split across systems. Scrolls down only.
	  · continuous: one horizontal strip per staff, overflow-x scroll with
	    momentum, voices + lyrics locked as one block, sticky voice labels.

	Both modes consume the same parsed model; only wrapping differs. All
	notation marks are CSS-drawn by BeatCell from semantic tokens (§9).
-->
<script lang="ts">
	import { parse } from '$lib/notation/parse';
	import { flatAsSharp } from '$lib/notation/transform';
	import {
		VOICE_ABBREV,
		VOICE_NAMES,
		type Beat,
		type ParsedTag,
	} from '$lib/notation/types';
	import type { Playhead } from '$lib/audio/player.svelte';
	import { settings } from '$lib/settings.svelte';
	import BeatCell from './BeatCell.svelte';
	import Icon from '../Icon.svelte';

	interface Props {
		/** Canonical ASCII notation body — parsed internally. */
		body?: string;
		/** Pre-parsed tag; takes precedence over `body` when given. */
		parsed?: ParsedTag;
		mode?: 'wrapped' | 'continuous';
		/**
		 * `full` (default): the whole tag. `preview`: just its first line (the
		 * first system of the first staff, always wrapped), voices only: no
		 * lyrics, no bar numbers. Card previews use it, so they never clip a
		 * line partway.
		 */
		variant?: 'full' | 'preview';
		fontScale?: number;
		/**
		 * Beat-anchored lyric editing (§6.5/§6.6): when set, lyric rows render
		 * as per-beat inputs fed from `lyricCells` ([staff][row][flatBeat])
		 * instead of the parsed lyric lines. Tab continues a word (appends a
		 * hyphen and moves on), Space starts the next word, Backspace on an
		 * empty cell steps back.
		 */
		editableLyrics?: boolean;
		lyricCells?: string[][][];
		onlyricinput?: (staff: number, row: number, flat: number, value: string) => void;
		/**
		 * Playback (spec §6.9): `onplayvoice` turns the voice labels into
		 * play/stop buttons (revealed on staff hover; always faintly visible on
		 * touch). `playhead` washes the sounding column — all voices for the
		 * full mix, one row when `playhead.voice` is set. `playingVoice` marks
		 * which solo voice is sounding so its label shows stop.
		 */
		playhead?: Playhead | null;
		playingVoice?: number | null;
		onplayvoice?: (voice: number) => void;
		/**
		 * The part the reader sings: its lane lights up across every system and
		 * the other voices step back (lyrics stay). null = no spotlight.
		 */
		followVoice?: number | null;
	}

	let {
		body,
		parsed,
		mode = 'wrapped',
		variant = 'full',
		fontScale = 1,
		editableLyrics = false,
		lyricCells,
		onlyricinput,
		playhead = null,
		playingVoice = null,
		onplayvoice,
		followVoice = null,
	}: Props = $props();

	const tag: ParsedTag = $derived(parsed ?? parse(body ?? ''));
	const preview = $derived(variant === 'preview');
	const showLyrics = $derived(!preview);
	const layout = $derived(preview ? 'wrapped' : mode);
	const staffs = $derived(preview ? tag.staffs.slice(0, 1) : tag.staffs);

	/* ── Layout constants (px — must mirror the CSS vars below) ─────────── */
	// Edit mode widens beat columns so syllables fit their inputs (inputs
	// can't overhang the way rendered spans do); wrapping refits automatically.
	const BEAT_PX = $derived(Math.round((editableLyrics ? 56 : 38) * fontScale));
	// Voice-label column; wider when labels double as play buttons.
	const LABEL_PX = $derived(Math.round((onplayvoice ? 42 : 26) * fontScale));
	const MEASURE_EXTRA = 4; // measure block inline padding
	const MEASURE_GAP = 6; // column-gap between blocks: breaks the lanes, so it marks the measure
	const FRAME_PAD = 8; // gap after the label column (6) + rounding slack

	/* ── Container width (wrapped mode greedy-fit input) ────────────────── */
	let container: HTMLDivElement | undefined = $state();
	let containerWidth = $state(0);

	$effect(() => {
		if (!container) return;
		const ro = new ResizeObserver((entries) => {
			containerWidth = entries[0].contentRect.width;
		});
		ro.observe(container);
		return () => ro.disconnect();
	});

	/** Width available for measure blocks inside a system. */
	const availWidth = $derived(
		Math.max((containerWidth || 360) - LABEL_PX - FRAME_PAD, BEAT_PX * 2),
	);

	/**
	 * Greedy-fit whole measures into systems (§8.1). Returns arrays of
	 * measure indices. The pickup occupies the start of system 1 and the
	 * first measure always joins it (a measure is never split; an oversize
	 * measure gets a system of its own and may overflow).
	 */
	function fitSystems(beatCounts: number[], pickupLen: number): number[][] {
		const systems: number[][] = [];
		let cur: number[] = [];
		let used = pickupLen > 0 ? pickupLen * BEAT_PX + MEASURE_EXTRA + MEASURE_GAP : 0;
		for (let mi = 0; mi < beatCounts.length; mi++) {
			const w = beatCounts[mi] * BEAT_PX + MEASURE_EXTRA;
			if (cur.length > 0 && used + MEASURE_GAP + w > availWidth) {
				systems.push(cur);
				cur = [];
				used = 0;
			}
			cur.push(mi);
			used += (used > 0 ? MEASURE_GAP : 0) + w;
		}
		if (cur.length > 0) systems.push(cur);
		return systems;
	}

	/** Pad/trim a lyric row's cells to exactly the measure's beat count. */
	function padCells(cells: (string | null)[] | undefined, len: number): (string | null)[] {
		const c = cells ?? [];
		return c.length === len
			? c
			: [...c.slice(0, len), ...Array(Math.max(0, len - c.length)).fill(null)];
	}

	/** Slice `len` cells out of a flat per-beat array starting at `off`. */
	function sliceFlat(row: string[], off: number, len: number): string[] {
		return Array.from({ length: len }, (_, i) => row[off + i] ?? '');
	}

	/** Flat-beat offset of each measure (pickup occupies 0..pickupLen-1). */
	function measureOffsets(beatCounts: number[], pickupLen: number): number[] {
		const out: number[] = [];
		let acc = pickupLen;
		for (const n of beatCounts) {
			out.push(acc);
			acc += n;
		}
		return out;
	}

	/* ── Lyric-input keyboard navigation (edit mode) ─────────────────────── */
	function focusLyric(si: number, ri: number, flat: number): boolean {
		const el = container?.querySelector<HTMLInputElement>(
			`input[data-lyric="${si}:${ri}:${flat}"]`,
		);
		if (!el) return false;
		el.focus();
		el.select();
		return true;
	}

	function lyricKeydown(e: KeyboardEvent, si: number, ri: number, flat: number) {
		const input = e.currentTarget as HTMLInputElement;
		if (e.key === 'Tab') {
			// Tab continues the word: hyphenate this syllable, move to the next
			// beat. At either end, fall through to natural tab order.
			if (!e.shiftKey && input.value.trim() && !input.value.endsWith('-')) {
				onlyricinput?.(si, ri, flat, input.value + '-');
			}
			if (focusLyric(si, ri, flat + (e.shiftKey ? -1 : 1))) e.preventDefault();
		} else if (e.key === ' ') {
			e.preventDefault(); // syllables never contain spaces — space = next word
			focusLyric(si, ri, flat + 1);
		} else if (e.key === 'Backspace' && input.value === '') {
			if (focusLyric(si, ri, flat - 1)) e.preventDefault();
		} else if (
			e.key === 'ArrowRight' &&
			input.selectionStart === input.value.length &&
			input.selectionEnd === input.selectionStart
		) {
			if (focusLyric(si, ri, flat + 1)) e.preventDefault();
		} else if (e.key === 'ArrowLeft' && input.selectionStart === 0 && input.selectionEnd === 0) {
			if (focusLyric(si, ri, flat - 1)) e.preventDefault();
		}
	}
</script>

{#snippet measureBlock(
	measure: Beat[][],
	lyricSlices: (string | null)[][],
	isPickup: boolean,
	si: number,
	flatOffset: number,
)}
	<div class="measure" class:pickup={isPickup} style="--cols: {measure[0]?.length ?? 1}">
		{#each measure as voiceBeats, vi}
			{#each voiceBeats as beat, ci}
				<!-- "sharps only" is a view setting: flats display enharmonically (§3 data unchanged) -->
				<BeatCell
					beat={settings.sharpsOnly ? flatAsSharp(beat) : beat}
					active={playhead !== null &&
						playhead.staff === si &&
						playhead.col === flatOffset + ci &&
						(playhead.voice === null || playhead.voice === vi)}
				/>
			{/each}
		{/each}
		{#each lyricSlices as row, li}
			{#each row as syllable, ci}
				<div class="lyric-cell">
					{#if editableLyrics}
						<input
							class="lyric-input"
							type="text"
							value={syllable ?? ''}
							data-lyric="{si}:{li}:{flatOffset + ci}"
							spellcheck="false"
							autocapitalize="off"
							autocomplete="off"
							aria-label="Syllable for beat {flatOffset + ci + 1}, row {li + 1}"
							oninput={(e) => onlyricinput?.(si, li, flatOffset + ci, e.currentTarget.value)}
							onkeydown={(e) => lyricKeydown(e, si, li, flatOffset + ci)}
						/>
					{:else}
						<span class="lyric-text">{syllable ?? ' '}</span>
					{/if}
				</div>
			{/each}
		{/each}
	</div>
{/snippet}

{#snippet labelCol(voiceCount: number, lyricRowCount: number, sticky: boolean)}
	<div class="labels" class:sticky>
		{#each { length: voiceCount } as _, vi}
			{#if onplayvoice && vi < VOICE_NAMES.length}
				<button
					class="label-cell play-btn"
					onclick={() => onplayvoice(vi)}
					aria-label="{playingVoice === vi ? 'Stop' : 'Play'} {VOICE_NAMES[vi]}"
					aria-pressed={playingVoice === vi}
				>
					<span class="label-text">{VOICE_ABBREV[vi] ?? '·'}</span>
					<span class="play-glyph" class:on={playingVoice === vi} aria-hidden="true">
						<Icon name={playingVoice === vi ? 'stop' : 'play'} size="100%" />
					</span>
				</button>
			{:else}
				<div class="label-cell"><span class="label-text">{VOICE_ABBREV[vi] ?? '·'}</span></div>
			{/if}
		{/each}
		{#each { length: lyricRowCount } as _, li}
			<div class="label-cell lyric-row"></div>
		{/each}
	</div>
{/snippet}

<div
	class="renderer font-mono"
	class:preview
	data-follow={followVoice ?? undefined}
	bind:this={container}
	style="--beat-w: {BEAT_PX}px; --label-w: {LABEL_PX}px; --follow: {followVoice ??
		0}; font-size: calc(1.05rem * {fontScale});"
>
	{#each staffs as staff, si}
		{@const measures = staff.measures}
		{@const pickupLen = staff.pickup[0]?.length ?? 0}
		{@const voiceCount = (measures[0] ?? staff.pickup).length}
		{@const beatCounts = measures.map((m) => m[0]?.length ?? 1)}
		{@const lyricRows = showLyrics ? staff.lyricRows : []}
		{@const editRows = editableLyrics ? (lyricCells?.[si] ?? []) : null}
		{@const offsets = measureOffsets(beatCounts, pickupLen)}
		{@const rowCount = editRows ? editRows.length : lyricRows.length}
		{@const pickupSlices = editRows
			? editRows.map((r) => sliceFlat(r, 0, pickupLen))
			: lyricRows.map((r) => padCells(r.pickup, pickupLen))}

		{#if measures.length > 0 || pickupLen > 0}
			{#if layout === 'wrapped'}
				{@const systems = fitSystems(beatCounts, pickupLen)}
				<div class="staff-frame" class:staff-gap={si > 0}>
					{#each preview ? systems.slice(0, 1) : systems as system, sysIdx}
						<div class="system">
							{@render labelCol(voiceCount, rowCount, false)}
							{#if sysIdx === 0 && pickupLen > 0}
								{@render measureBlock(staff.pickup, pickupSlices, true, si, 0)}
							{/if}
							{#each system as mi}
								{@render measureBlock(
									measures[mi],
									editRows
										? editRows.map((r) => sliceFlat(r, offsets[mi], beatCounts[mi]))
										: lyricRows.map((r) => padCells(r.measures[mi], beatCounts[mi])),
									false,
									si,
									offsets[mi],
								)}
							{/each}
						</div>
					{/each}
				</div>
			{:else}
				<div class="staff-frame scroll" class:staff-gap={si > 0}>
					<div class="strip">
						{@render labelCol(voiceCount, rowCount, true)}
						{#if pickupLen > 0}
							{@render measureBlock(staff.pickup, pickupSlices, true, si, 0)}
						{/if}
						{#each measures as measure, mi}
							{@render measureBlock(
								measure,
								editRows
									? editRows.map((r) => sliceFlat(r, offsets[mi], beatCounts[mi]))
									: lyricRows.map((r) => padCells(r.measures[mi], beatCounts[mi])),
								false,
								si,
								offsets[mi],
							)}
						{/each}
					</div>
				</div>
			{/if}
		{/if}
	{/each}
</div>

<style>
	.renderer {
		/* Geometry shared with BeatCell via CSS custom properties.
		   --beat-w / --label-w are set inline (px) so the JS greedy-fit
		   arithmetic and the CSS agree exactly. */
		--row-h: 2.6em; /* room for octave dots above + tick/dot bands below */
		--lyric-h: 1.5em;
		/* Row geometry for lanes and the part spotlight: rows start 0.15rem
		   below a measure's top (its padding) and are one --row-h each. */
		--row-o: 0.15rem;
		--follow-a: calc(var(--row-o) + var(--follow) * var(--row-h));
		--follow-b: calc(var(--follow-a) + var(--row-h));
		--voices-end: calc(var(--row-o) + 4 * var(--row-h));
		--lane: color-mix(in oklch, var(--ink) 3.5%, transparent);
		--lane-on: color-mix(in oklch, var(--ink) 8.5%, transparent);
		/* the surface the notation sits on (the tag page sets it) */
		--bg: var(--notation-bg, var(--paper-0));
		color: var(--ink);
		min-width: 0;
		counter-reset: bar;
	}

	.staff-gap {
		margin-top: 2rem;
	}

	/* One staff. No frame of its own: the page's surface holds the tag.
	   The top padding is room for the bar numbers, which would otherwise be
	   clipped (the frame scrolls sideways, and that clips vertically too). */
	.staff-frame {
		padding-top: 1rem;
	}

	.preview .staff-frame {
		padding-top: 0;
	}

	/* more specific than the wrapped rule below, so it beats overflow-x: auto */
	.preview .staff-frame:not(.scroll) {
		overflow: hidden; /* a lone oversize measure is cut, not scrolled */
	}

	/* ── Wrapped mode (§8.1) ───────────────────────────────────────────── */
	.staff-frame:not(.scroll) {
		display: flex;
		flex-direction: column;
		row-gap: 2.1rem; /* generous gap between systems, room for bar numbers */
		overflow-x: auto; /* safety net for a single oversize measure */
	}

	.system {
		position: relative;
		display: flex;
		align-items: flex-start;
		column-gap: 6px; /* = MEASURE_GAP */
	}

	/* ── Continuous mode (§8.2) ────────────────────────────────────────── */
	.staff-frame.scroll {
		overflow-x: auto;
		-webkit-overflow-scrolling: touch; /* momentum scrolling */
	}

	.strip {
		position: relative;
		display: inline-flex;
		align-items: flex-start;
		column-gap: 6px;
		min-width: max-content; /* voices + lyrics locked as one block */
	}

	/* ── Voice-label column ────────────────────────────────────────────── */
	.labels {
		display: grid;
		grid-template-columns: var(--label-w);
		padding: 0.15rem 0;
		flex-shrink: 0;
	}

	.labels.sticky {
		position: sticky;
		left: 0;
		z-index: 2;
		background-color: var(--bg); /* covers content scrolling beneath */
	}

	/* NOTE: cells that size themselves with var(--row-h)/var(--lyric-h) must
	   keep font-size: 1em (em-based vars resolve at the use site) — smaller
	   text goes on inner spans so every block's rows stay the same height. */
	.label-cell {
		height: var(--row-h);
		display: flex;
		align-items: center;
		justify-content: flex-end;
		padding-right: 0.45em;
	}

	.label-text {
		font-size: 0.6em;
		font-weight: 400;
		color: color-mix(in srgb, var(--ink) 45%, transparent);
	}

	.label-cell.lyric-row {
		height: var(--lyric-h);
	}

	/* ── Voice play buttons (labels double as play/stop) ──────────────────
	   Desktop: glyphs appear when hovering the staff. Touch (no hover):
	   always faintly visible. The playing voice's stop glyph always shows. */
	button.play-btn {
		background: none;
		border: none;
		font: inherit;
		color: inherit;
		cursor: pointer;
		gap: 0.3em;
		padding-left: 0.2em;
	}

	.play-btn:hover .label-text,
	.play-btn[aria-pressed='true'] .label-text {
		color: var(--ink);
	}

	/* Same rounded play/stop glyphs as the tag page's play button. */
	.play-glyph {
		flex-shrink: 0;
		display: inline-flex;
		width: 0.8em;
		height: 0.8em;
		color: var(--ink-muted);
		opacity: 0;
		transition: opacity 120ms ease-out;
	}

	.play-glyph.on {
		color: var(--ink);
	}

	.staff-frame:hover .play-glyph,
	.play-btn:focus-visible .play-glyph,
	.play-glyph.on {
		opacity: 1;
	}

	@media (hover: none) {
		.play-glyph {
			opacity: 0.45;
		}
		.play-glyph.on {
			opacity: 1;
		}
	}

	/* ── Measure blocks: beats as grid columns, voices then lyrics as rows ─ */
	.measure {
		position: relative;
		display: grid;
		grid-template-columns: repeat(var(--cols), var(--beat-w));
		border-radius: 3px;
		padding: var(--row-o) 2px; /* inline padding = MEASURE_EXTRA */
		overflow: visible;
		flex-shrink: 0;
		counter-increment: bar;
	}

	.measure.pickup {
		counter-increment: none;
	}

	/* Lanes: a singer reads one row, so the structure runs with the voices.
	   Tenor (row 0) and baritone (row 2) carry a faint band. It's drawn per
	   measure, so the gap between measures breaks every lane: no barlines. */
	.measure,
	.labels {
		background-image: linear-gradient(
			to bottom,
			transparent 0 var(--row-o),
			var(--lane) var(--row-o) calc(var(--row-o) + var(--row-h)),
			transparent calc(var(--row-o) + var(--row-h)) calc(var(--row-o) + 2 * var(--row-h)),
			var(--lane) calc(var(--row-o) + 2 * var(--row-h)) calc(var(--row-o) + 3 * var(--row-h)),
			transparent calc(var(--row-o) + 3 * var(--row-h))
		);
	}

	/* Bar number above every full measure */
	.measure:not(.pickup)::before {
		content: counter(bar);
		position: absolute;
		left: 4px;
		bottom: 100%;
		padding-bottom: 0.35em;
		font-size: 0.55em;
		line-height: 1;
		font-variant-numeric: tabular-nums;
		color: color-mix(in oklch, var(--ink) 42%, transparent);
	}

	.preview .measure::before {
		content: none;
	}

	/* ── Following a part: its lane lights up, the other voices step back ── */
	.renderer[data-follow] .measure,
	.renderer[data-follow] .labels {
		background-image: linear-gradient(
			to bottom,
			transparent 0 var(--follow-a),
			var(--lane-on) var(--follow-a) var(--follow-b),
			transparent var(--follow-b)
		);
	}

	/* A scrim in the surface colour over the other voices; lyrics stay. */
	.renderer[data-follow] .system::after,
	.renderer[data-follow] .strip::after {
		content: '';
		position: absolute;
		inset: 0;
		pointer-events: none;
		background-image: linear-gradient(
			to bottom,
			color-mix(in oklch, var(--bg) 68%, transparent) 0 var(--follow-a),
			transparent var(--follow-a) var(--follow-b),
			color-mix(in oklch, var(--bg) 68%, transparent) var(--follow-b) var(--voices-end),
			transparent var(--voices-end)
		);
	}

	.renderer[data-follow='0'] .labels > :nth-child(1) .label-text,
	.renderer[data-follow='1'] .labels > :nth-child(2) .label-text,
	.renderer[data-follow='2'] .labels > :nth-child(3) .label-text,
	.renderer[data-follow='3'] .labels > :nth-child(4) .label-text {
		color: var(--ink-bright);
	}

	/* ── Lyric cells ───────────────────────────────────────────────────────
	   Right-aligned to the same anchor as the note cells: digits end 0.45em
	   from the column's right edge (modifiers extend left), so syllables do
	   too — each syllable lines up under its note. Long syllables overhang
	   leftward, like accidentals. */
	.lyric-cell {
		height: var(--lyric-h);
		display: flex;
		align-items: flex-end;
		justify-content: flex-end;
		padding-bottom: 0.15em;
		padding-right: 0.45em;
		overflow: visible;
	}

	.lyric-text {
		font-size: 0.7em;
		font-weight: 700;
		white-space: nowrap;
		color: var(--lyric);
	}


	/* ── Lyric inputs (edit mode): same anchor + type as .lyric-text ────── */
	.lyric-input {
		width: 100%;
		min-width: 0;
		background: transparent;
		border: none;
		border-bottom: 1px dashed color-mix(in srgb, var(--lyric) 35%, transparent);
		border-radius: 0;
		padding: 0 0 0.05em;
		text-align: right;
		font: inherit;
		font-size: 0.7em;
		font-weight: 700;
		color: var(--lyric);
	}

	.lyric-input:focus {
		outline: none;
		border-bottom: 1px solid var(--lyric);
		background: color-mix(in srgb, var(--lyric) 10%, transparent);
	}
</style>
