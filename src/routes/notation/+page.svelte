<script lang="ts">
	import NotationRenderer from '$lib/components/notation/NotationRenderer.svelte';

	const SECTIONS = [
		{ id: 'why-numeric', label: 'Why numbers?' },
		{ id: 'how-it-works', label: 'How it works' },
		{ id: 'which-note', label: 'Which note is it?' },
		{ id: 'rhythm', label: 'Rhythm' },
		{ id: 'typing', label: 'Typing a tag' },
		{ id: 'layout', label: 'Layout' },
		{ id: 'example', label: 'Example' },
		{ id: 'glossary', label: 'Glossary' },
	];

	const DEGREES = ['Do', 'Re', 'Mi', 'Fa', 'So', 'La', 'Ti'];

	// The spec's worked example (§3.4), exactly as it would be typed and stored.
	const EXAMPLE = `3 - 3 - | 4 ~4 3 - |
1 - 1 - | 1 ~7, 1 - |
5, - b7, - | 6, ~5, 5, - |
1, - 5, - | 4, ~2, 1, - |
My _ town, _ my _ town.`;

	// …and realized as letter names. Presentation only, so real glyphs.
	const IN_C = `E - E - | F ~F E - |
C - C - | C ~B C - |
G - ♭B - | A ~G G - |
C - G - | F ~D C - |`;

	const IN_F = `A - A - | ♭B ~♭B A - |
F - F - | F ~E F - |
C - ♭E - | D ~C C - |
F - C - | ♭B ~G F - |`;
</script>

<svelte:head>
	<title>Notation guide - numtags</title>
	<meta name="description" content="How to read and write barbershop tags in numeric notation" />
</svelte:head>

<div class="lg:grid lg:grid-cols-[11rem_minmax(0,1fr)] lg:gap-12">
	<!-- On desktop the contents stay in view beside the text. -->
	<nav aria-label="On this page" class="mb-10 lg:mb-0 lg:sticky lg:top-8 lg:self-start lg:pt-2">
		<p class="text-sm text-ink-muted">On this page</p>
		<ol class="mt-2 grid grid-cols-2 gap-x-4 lg:grid-cols-1 text-sm">
			{#each SECTIONS as s (s.id)}
				<li>
					<a
						href="#{s.id}"
						class="inline-flex min-h-[36px] items-center text-ink-muted hover:text-ink underline-offset-2 hover:underline"
						>{s.label}</a
					>
				</li>
			{/each}
		</ol>
	</nav>

	<article class="prose-page">
		<h1>Reading numeric notation</h1>
		<p class="lead">How to read a barbershop tag written in numbers, and how to type one.</p>
		<p class="text-sm text-ink-muted">Notation version 2.0.0</p>

		<h2 id="why-numeric">Why numbers?</h2>
		<p>
			Numeric notation is an attempt to make music notation simpler. Barbershop is hard enough to
			sing; if we can take some of the notation away and save mental load while reading, maybe we
			can spend more time singing.
		</p>
		<p>Where clarity and musical tradition disagree, this notation picks clarity.</p>

		<h2 id="how-it-works">How it works</h2>
		<p>
			numtags uses movable Do. Each number is a scale degree counted from the tonic, so the same page
			works in any key.
		</p>
		<!-- Laid out like the notation itself: a row of degrees over a lyric line. -->
		<div
			class="grid grid-cols-7 max-w-sm font-mono text-center"
			role="img"
			aria-label="Scale degrees 1 to 7: Do, Re, Mi, Fa, So, La, Ti"
		>
			{#each DEGREES as name, i (name)}
				<div>
					<div class="text-xl font-bold text-ink-bright">{i + 1}</div>
					<div class="text-sm font-bold text-lyric">{name}</div>
				</div>
			{/each}
		</div>
		<p>
			1 is the root of the key, 5 is its fifth, and so on. Pick a pitch for 1 that suits the group
			and the rest follows.
		</p>

		<h2 id="which-note">Which note is it?</h2>
		<p>
			For a higher or lower octave, add <code>'</code> (up) or <code>,</code> (down) after the
			number, once per octave. Stack them for two octaves: <code>5''</code> or <code>5,,</code>.
			numtags draws them as dots above or below the digit.
		</p>
		<p>
			Octaves count from the key, not from the previous note. In the key of C4,
			<code>5, 5'</code> means <code>G3 G5</code>, not <code>G3 G4</code>.
		</p>
		<p>
			Sharps and flats go in front of the number, as <code>#2</code> or <code>b3</code>, and show up
			as ♯2 and ♭3. Those two are the same note. If the previous note was <code>#2</code>, the next
			one stays <code>#2</code>; otherwise we spell it whichever way makes more sense against the
			chord or the key.
		</p>
		<p>
			Every note carries its own sharp or flat, every time. Three sharp twos are
			<code>#2 #2 #2</code>, not <code>#2 2 2</code>. That makes the natural sign (♮) unnecessary,
			so there isn't one.
		</p>

		<h2 id="rhythm">Rhythm</h2>
		<p>
			The notation is a beat grid, not an engraving. Each symbol is one cell, roughly one beat (a
			quarter note). It's loose on purpose, a memory aid for singers who half-know the tune
			already, so a measure's beats don't have to add up to the time signature. The pitches and the
			shape of the line have to be right. The exact rhythm is the singer's job.
		</p>
		<p>
			A <code>|</code> marks a measure boundary. A <code>-</code> holds the previous note for one
			more beat, so <code>3 - -</code> is three beats. It's the only hold symbol. Earlier versions
			had a longer dash for a half-note hold, and that's gone.
		</p>
		<p>
			Faster notes get a slash: <code>3/</code> is an eighth, <code>3//</code> a sixteenth. Two fast
			notes are two cells (<code>6/ 5/</code>), never one. <code>3.</code> is dotted, half as long
			again, and <code>0</code> is a rest.
		</p>
		<p>
			<code>~4</code> ties the note to the beat before it. Same pitch, same syllable, no new attack,
			drawn with a tie arc. <code>X</code> is a posted note: hold it until the director cuts you
			off, and stop counting.
		</p>

		<h2 id="typing">Typing a tag</h2>
		<p>
			What you type is what's stored. The notation is plain ASCII, so any keyboard and any text
			editor will do. numtags draws the ♯ and ♭ signs, octave dots and tie arcs when it shows a tag,
			so there are no special characters to hunt for.
		</p>
		<p>
			In the voice lines, spacing is cosmetic. One space or five, the beats come out the same, and
			the editor's preview lines them up as you type.
		</p>

		<h2 id="layout">Layout</h2>
		<p>
			As in all barbershop music, the voices run top to bottom: tenor, lead, baritone, bass. The
			lyrics go on a line below them.
		</p>
		<p>
			In the lyric line, a space moves to the next beat and <code>_</code> marks a beat with no new
			syllable, a held note or a rest. A hyphen splits a word across beats, so
			<code>slee-py</code> is two.
		</p>
		<p>
			Four voice lines and their lyrics make a staff. Long tags use several staffs with a blank line
			between them. Beats before the first <code>|</code> are a pickup and sit just before the first
			full measure.
		</p>
		<p>
			On a tag's page you can switch between wrapped systems, which scroll down like printed choral
			music, and one long line that you swipe sideways.
		</p>

		<h2 id="example">Example</h2>
		<p>Typed, as four voice lines and a lyric line:</p>
		<pre>{EXAMPLE}</pre>
		<p>As numtags shows it:</p>
		<div class="surface px-4 pt-1 pb-5">
			<NotationRenderer body={EXAMPLE} mode="wrapped" />
		</div>
		<p>With letter names, in C and in F:</p>
		<div class="grid gap-4 sm:grid-cols-2">
			<div>
				<p class="text-sm text-ink-muted">In C</p>
				<pre class="mt-1">{IN_C}</pre>
			</div>
			<div>
				<p class="text-sm text-ink-muted">In F</p>
				<pre class="mt-1">{IN_F}</pre>
			</div>
		</div>

		<h2 id="glossary">Glossary</h2>
		<div class="overflow-x-auto">
			<table class="glossary">
				<thead>
					<tr>
						<th>You type</th>
						<th>Shown as</th>
						<th>Meaning</th>
					</tr>
				</thead>
				<tbody>
					<tr>
						<td><code>4</code></td>
						<td>4</td>
						<td>the fourth scale degree (fa), one beat</td>
					</tr>
					<tr>
						<td><code>b3</code> / <code>#5</code></td>
						<td>♭3 / ♯5</td>
						<td>flat three / sharp five</td>
					</tr>
					<tr>
						<td><code>5'</code> / <code>5,</code></td>
						<td>dot above / below the 5</td>
						<td>octave up / down (stack for two: <code>5''</code>, <code>5,,</code>)</td>
					</tr>
					<tr>
						<td><code>3/</code> / <code>3//</code></td>
						<td>tick(s) under the 3</td>
						<td>eighth / sixteenth note</td>
					</tr>
					<tr>
						<td><code>3.</code></td>
						<td>3·</td>
						<td>dotted, half as long again</td>
					</tr>
					<tr>
						<td><code>-</code></td>
						<td>-</td>
						<td>hold the previous note one more beat; repeat for longer</td>
					</tr>
					<tr>
						<td><code>0</code></td>
						<td>0</td>
						<td>a beat of rest</td>
					</tr>
					<tr>
						<td><code>~4</code></td>
						<td>⁀4</td>
						<td>tie, carrying the previous note into this beat, across a barline if need be</td>
					</tr>
					<tr>
						<td><code>X</code></td>
						<td>X</td>
						<td>posted, held until the director cuts</td>
					</tr>
					<tr>
						<td><code>|</code></td>
						<td>|</td>
						<td>barline</td>
					</tr>
					<tr>
						<td><code>_</code></td>
						<td>(blank)</td>
						<td>in the lyric line, a beat with no new syllable</td>
					</tr>
				</tbody>
			</table>
		</div>
</article>
</div>

<style>
	.glossary {
		width: 100%;
		border-collapse: collapse;
		font-size: 0.9375rem;
	}

	.glossary :global(th) {
		text-align: left;
		font-weight: 400;
		color: var(--ink-muted);
		padding: 0 1rem 0.5rem 0;
		border-bottom: 1px solid var(--paper-3);
	}

	.glossary :global(td) {
		padding: 0.5rem 1rem 0.5rem 0;
		border-bottom: 1px solid var(--paper-2);
		vertical-align: top;
	}

	.glossary :global(tr:last-child td) {
		border-bottom: none;
	}
</style>
