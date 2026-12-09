import { describe, expect, it } from 'vitest';
import { isChecked, searchTags } from './data';
import { allTags } from './generated-tags';
import type { TagMetadata } from './types';

const meta = (status?: TagMetadata['status']): TagMetadata => ({
	title: 't',
	tag_id: 1,
	arranger: 'a',
	difficulty: 'Easy',
	date_added: '2026-01-01',
	parts: 4,
	...(status ? { status } : {}),
});

const ids = (results: ReturnType<typeof searchTags>) => results.map((r) => r.item.metadata.tag_id);

describe('isChecked', () => {
	it('is false only for machine conversions nobody has checked', () => {
		expect(isChecked(meta('auto-generated'))).toBe(false);
		expect(isChecked(meta('checked'))).toBe(true);
		expect(isChecked(meta())).toBe(true); // hand-made: no status
	});
});

describe('searchTags checkedOnly', () => {
	const checkedIds = allTags.filter((t) => isChecked(t.metadata)).map((t) => t.metadata.tag_id);

	it('keeps exactly the checked and hand-made catalog tags', () => {
		expect(checkedIds.length).toBeGreaterThan(0); // the hand-transcribed golden set
		expect(ids(searchTags({ query: '', checkedOnly: true })).sort()).toEqual([...checkedIds].sort());
	});

	it('leaves the full catalog when off', () => {
		expect(searchTags({ query: '' })).toHaveLength(allTags.length);
		expect(searchTags({ query: '', checkedOnly: false })).toHaveLength(allTags.length);
	});

	it('combines with the text search', () => {
		// #7 is hand-transcribed; #5615 is an unchecked machine conversion.
		expect(ids(searchTags({ query: 'sleepy time', checkedOnly: true }))).toContain(7);
		expect(ids(searchTags({ query: 'journey to a star' }))).toContain(5615);
		expect(ids(searchTags({ query: 'journey to a star', checkedOnly: true }))).not.toContain(5615);
	});
});
