import { expect, it } from 'vitest';
import { expiryBadge, locationTree } from './stock';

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

it('expiryBadge: short date, colour by state, none without a date', () => {
	const today = '2026-12-22';
	expect(expiryBadge('2026-12-20', today, 'de', 3)).toEqual({
		variant: 'danger',
		text: 'abgelaufen 20.12.',
	});
	expect(expiryBadge('2026-12-23', today, 'de', 3)).toEqual({
		variant: 'warn',
		text: 'MHD 23.12.',
	});
	expect(expiryBadge('2027-04-30', today, 'de', 3)).toEqual({
		variant: 'outline',
		text: 'MHD 30.04.27',
	});
	expect(expiryBadge(null, today, 'de', 3)).toBeNull();
});
