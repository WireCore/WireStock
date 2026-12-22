import { expect, it } from 'vitest';
import { expiryState, locationTree } from './stock';

const today = new Date('2026-12-22T10:00:00Z');

it('expiry is red when expired, amber within the days, else none', () => {
	expect(expiryState('2026-12-21', today, 7)).toBe('expired');
	expect(expiryState('2026-12-22', today, 7)).toBe('soon');
	expect(expiryState('2026-12-29', today, 7)).toBe('soon');
	expect(expiryState('2026-12-30', today, 7)).toBe('ok');
	expect(expiryState(null, today, 7)).toBe('none');
});

it('builds the location tree from the flat list', () => {
	const tree = locationTree([
		{ id: 'c', name: 'Shelf', parent: { id: 'a' } },
		{ id: 'a', name: 'Kitchen', parent: null },
		{ id: 'b', name: 'Cellar', parent: null },
		{ id: 'd', name: 'Orphan', parent: { id: 'gone' } },
	]);
	expect(tree.map((n) => n.label)).toEqual(['Cellar', 'Kitchen', 'Orphan']);
	expect(tree[1]?.children?.map((n) => n.id)).toEqual(['c']);
});
