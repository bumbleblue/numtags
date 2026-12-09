<!--
	Icon — the one icon set. Every glyph is drawn on a 24px grid with a
	1.8 stroke, round caps and round joins, so nothing looks borrowed.
	Transport glyphs (play, stop) are solid, as in any player, and stay
	legible down to the ~10px voice-label buttons.
-->
<script lang="ts" module>
	export type IconName =
		| 'play'
		| 'stop'
		| 'wrap'
		| 'scroll'
		| 'image-down'
		| 'link'
		| 'check'
		| 'sharp'
		| 'size-s'
		| 'size-m'
		| 'size-l';
</script>

<script lang="ts">
	interface Props {
		name: IconName;
		/** Rendered size: px number, or any CSS length ("100%", "0.7em"). */
		size?: number | string;
	}

	let { name, size = 20 }: Props = $props();

	const solid = $derived(name === 'play' || name === 'stop');
</script>

<svg
	width={size}
	height={size}
	viewBox="0 0 24 24"
	fill={solid ? 'currentColor' : 'none'}
	stroke="currentColor"
	stroke-width="1.8"
	stroke-linecap="round"
	stroke-linejoin="round"
	aria-hidden="true"
	focusable="false"
>
	{#if name === 'play'}
		<!-- Rounded corners, and its mass sits ~1px right of centre so it
		     reads as centred (a centred triangle looks left-heavy). -->
		<path d="M8 7.2V16.8Q8 19 9.86 17.82L16.81 13.4Q19 12 16.81 10.6L9.86 6.18Q8 5 8 7.2Z" />
	{:else if name === 'stop'}
		<rect x="7" y="7" width="10" height="10" rx="2" />
	{:else if name === 'wrap'}
		<path d="M3 6h18M3 12h15a3 3 0 1 1 0 6h-4M16 16l-2 2 2 2M3 18h7" />
	{:else if name === 'scroll'}
		<path d="M18 8l4 4-4 4M6 8l-4 4 4 4M2 12h20" />
	{:else if name === 'image-down'}
		<!-- A picture with a download arrow: the button saves a PNG. -->
		<path d="M21 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8" />
		<circle cx="9" cy="9" r="2" />
		<path d="m21 17-3.09-3.09a2 2 0 0 0-2.82 0L6 21M18 2.5v7M15 6.5l3 3 3-3" />
	{:else if name === 'link'}
		<path
			d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"
		/>
	{:else if name === 'check'}
		<path d="M20 6 9 17l-5-5" />
	{:else if name === 'sharp'}
		<!-- A music sharp, not a hash: the bars rise to the right. -->
		<path d="M10 4.5v15M14.5 3.5v15M5.5 10.5l13-3M5.5 16.5l13-3" />
	{:else if name === 'size-s'}
		<path d="M8.5 16.5 12 8.5l3.5 8M9.9 13.3h4.2" />
	{:else if name === 'size-m'}
		<path d="M7 18.25 12 6.75l5 11.5M9 13.65h6" />
	{:else if name === 'size-l'}
		<path d="M5.5 20 12 5l6.5 15M8.1 14h7.8" />
	{/if}
</svg>
