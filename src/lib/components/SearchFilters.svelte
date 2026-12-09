<script lang="ts">
	interface Props {
		difficulties?: string[];
		parts?: number[];
		arranger?: string;
		difficulty?: string;
		selectedParts?: number[];
		/** Only tags a person has checked or written. */
		checkedOnly?: boolean;
		onchange?: () => void;
	}

	let {
		difficulties = [],
		parts = [],
		arranger = $bindable(''),
		difficulty = $bindable(''),
		selectedParts = $bindable([]),
		checkedOnly = $bindable(false),
		onchange,
	}: Props = $props();

	const hasActive = $derived(
		arranger !== '' || difficulty !== '' || selectedParts.length > 0 || checkedOnly,
	);

	function togglePart(part: number) {
		selectedParts = selectedParts.includes(part)
			? selectedParts.filter((p) => p !== part)
			: [...selectedParts, part];
		onchange?.();
	}

	export function clear() {
		arranger = '';
		difficulty = '';
		selectedParts = [];
		checkedOnly = false;
		onchange?.();
	}

	const field =
		'w-full px-3 py-2.5 min-h-[44px] border border-paper-3 rounded bg-transparent text-ink placeholder-ink-muted focus:outline-none focus:border-ink-muted';
</script>

<div class="flex flex-wrap items-end gap-x-4 gap-y-3">
	<label class="block flex-1 min-w-[9rem] sm:flex-none sm:w-56 text-sm text-ink-muted">
		Arranger
		<input
			type="text"
			bind:value={arranger}
			oninput={() => onchange?.()}
			class="{field} mt-1"
		/>
	</label>

	<label class="block flex-1 min-w-[9rem] sm:flex-none sm:w-44 text-sm text-ink-muted">
		Difficulty
		<select bind:value={difficulty} onchange={() => onchange?.()} class="{field} mt-1">
			<option value="">Any</option>
			{#each difficulties as d (d)}
				<option value={d}>{d}</option>
			{/each}
		</select>
	</label>

	<!-- Part counts as a toggle group: the same .tool toggles as the tag
	     page's rail and "Follow a part". -->
	<div>
		<div id="parts-label" class="text-sm text-ink-muted">Parts</div>
		<div class="toggle-group mt-1" role="group" aria-labelledby="parts-label">
			{#each parts as part (part)}
				<button
					type="button"
					class="tool tabular-nums"
					onclick={() => togglePart(part)}
					aria-pressed={selectedParts.includes(part)}
				>
					{part}
				</button>
			{/each}
		</div>
	</div>

	<!-- One toggle on the same soft track as the part counts. Most of the
	     catalog is unchecked machine output (dashed numbers); this hides it. -->
	<div>
		<div id="status-label" class="text-sm text-ink-muted">Status</div>
		<div class="toggle-group mt-1" role="group" aria-labelledby="status-label">
			<button
				type="button"
				class="tool px-3"
				onclick={() => {
					checkedOnly = !checkedOnly;
					onchange?.();
				}}
				aria-pressed={checkedOnly}
				title="Only tags a person has checked or written"
			>
				Checked only
			</button>
		</div>
	</div>

	{#if hasActive}
		<button
			type="button"
			onclick={clear}
			class="min-h-[44px] px-1 text-sm text-ink-muted underline underline-offset-2 hover:text-ink"
		>
			Clear filters
		</button>
	{/if}
</div>
