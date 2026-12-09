import type { TagOrigin } from './types';

/**
 * Presentation helpers for tag metadata. Stored values stay ASCII
 * (`Bb`, `C#m`); glyphs are drawn only on screen, like the notation.
 */

/** "Bb" → "B♭", "C#m" → "C♯ minor". Unrecognized keys pass through. */
export function keyLabel(key: string): string {
	const m = /^([A-G])([#b]?)(m?)$/.exec(key.trim());
	if (!m) return key;
	const [, letter, acc, minor] = m;
	return `${letter}${acc === '#' ? '♯' : acc === 'b' ? '♭' : ''}${minor ? ' minor' : ''}`;
}

/** The arranger's name, or null when the catalog doesn't know it. */
export function arrangerName(arranger: string | undefined): string | null {
	const name = arranger?.trim();
	return name && name.toLowerCase() !== 'unknown' ? name : null;
}

/** "2012-09-19" → "19 Sep 2012" in the reader's locale (dates are calendar days, not instants). */
export function dayLabel(date: string): string {
	const d = new Date(date);
	return isNaN(d.getTime())
		? date
		: d.toLocaleDateString(undefined, { dateStyle: 'medium', timeZone: 'UTC' });
}

const ORIGINS: Record<TagOrigin, string | null> = {
	catalog: null,
	authored: 'Written by you',
	'imported-musicxml': 'From MusicXML',
	'imported-midi': 'From MIDI',
	'imported-image': 'From an image',
};

/** Where a tag in your private library came from (spec §7 Library), or null for catalog tags. */
export function originLabel(origin: TagOrigin | undefined): string | null {
	return ORIGINS[origin ?? 'authored'];
}

/** "https://www.barbershoptags.com/tag-7" → "barbershoptags.com" (the raw value if it isn't a URL). */
export function hostLabel(url: string): string {
	try {
		return new URL(url).hostname.replace(/^www\./, '');
	} catch {
		return url;
	}
}
