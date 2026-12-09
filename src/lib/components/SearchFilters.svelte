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

	<!-- Part counts as a toggle group: the same boxed, ink-filled-when-on
	     control as the view settings on the tag page. -->
	<div>
		<div id="parts-label" class="text-sm text-ink-muted">Parts</div>
		<div
			class="mt-1 inline-flex border border-paper-3 rounded overflow-hidden divide-x divide-paper-3"
			role="group"
			aria-labelledby="parts-label"
		>
			{#each parts as part (part)}
				<button
					type="button"
					onclick={() => togglePart(part)}
					aria-pressed={selectedParts.includes(part)}
					class="min-w-[44px] min-h-[44px] px-2 text-sm tabular-nums text-ink-muted hover:text-ink hover:bg-paper-1 aria-pressed:bg-ink aria-pressed:text-paper-0 transition-colors"
				>
					{part}
				</button>
			{/each}
		</div>
	</div>

	<!-- Same boxed toggle as a part count. Most of the catalog is unchecked
	     machine output (dashed numbers); this hides it. -->
	<div>
		<div id="status-label" class="text-sm text-ink-muted">Status</div>
		<button
			type="button"
			onclick={() => {
				checkedOnly = !checkedOnly;
				onchange?.();
			}}
			aria-pressed={checkedOnly}
			title="Only tags a person has checked or written"
			class="mt-1 min-h-[44px] px-3 border border-paper-3 rounded text-sm text-ink-muted hover:text-ink hover:bg-paper-1 aria-pressed:bg-ink aria-pressed:text-paper-0 transition-colors"
		>
			Checked only
		</button>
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
