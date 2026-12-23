import { expect, it } from 'vitest';
import {
	locationPath,
	locationRows,
	openCountBadge,
	placeRows,
	spaceFlags,
} from './nav';

const locations = [
	{ id: 'k', name: 'Küche', parent: null },
	{ id: 'v', name: 'Vorratsschrank', parent: { id: 'k' } },
	{ id: 'f', name: 'Kühlschrank', parent: { id: 'k' } },
	{ id: 'c', name: 'Keller', parent: null },
];

it('the header path runs from the top down to the location', () => {
	expect(locationPath(locations, 'f')).toBe('Küche / Kühlschrank');
	expect(locationPath(locations, 'c')).toBe('Keller');
	expect(locationPath(locations, null)).toBeNull();
	expect(locationPath(locations, 'gone')).toBeNull();
	// A broken cycle does not hang.
	const loop = [
		{ id: 'a', name: 'A', parent: { id: 'b' } },
		{ id: 'b', name: 'B', parent: { id: 'a' } },
	];
	expect(locationPath(loop, 'a')).toBe('B / A');
});

it('the picker expands only the current space into its locations', () => {
	const spaces = [
		{ id: 's1', name: 'Zuhause' },
		{ id: 's2', name: 'Ferienhaus' },
	];
	expect(placeRows(spaces, 's1', locations)).toEqual([
		{ id: 's1', label: 'Zuhause', depth: 0, space: true },
		{ id: 'c', label: 'Keller', depth: 1, space: false },
		{ id: 'k', label: 'Küche', depth: 1, space: false },
		{ id: 'f', label: 'Kühlschrank', depth: 2, space: false },
		{ id: 'v', label: 'Vorratsschrank', depth: 2, space: false },
		{ id: 's2', label: 'Ferienhaus', depth: 0, space: true },
	]);
	// The current space is not in this context: spaces only.
	expect(placeRows(spaces, 'other', locations)).toHaveLength(2);
});

it('the shopping badge counts open lines', () => {
	expect(openCountBadge([])).toBeNull();
	expect(openCountBadge([{ checkedAt: '2026-12-22' }])).toBeNull();
	expect(
		openCountBadge([{ checkedAt: null }, {}, { checkedAt: '2026-12-22' }])
	).toBe('2');
	expect(openCountBadge(Array.from({ length: 100 }, () => ({})))).toBe('99+');
});

it('shared and read-only spaces', () => {
	const own = {
		myRole: 'manager',
		readOnlyReason: null,
		owner: { kind: 'user', id: 'me' },
	};
	expect(spaceFlags(own, 'me')).toEqual({ shared: false, readOnly: false });
	expect(
		spaceFlags(
			{ ...own, myRole: 'viewer', owner: { kind: 'user', id: 'mira' } },
			'me'
		)
	).toEqual({ shared: true, readOnly: true });
	expect(
		spaceFlags({ ...own, readOnlyReason: 'SUSPENDED' }, 'me').readOnly
	).toBe(true);
	// Organisation spaces are not "shared with you"; unknown account neither.
	expect(
		spaceFlags({ ...own, owner: { kind: 'organization', id: 'o' } }, 'me')
			.shared
	).toBe(false);
	expect(
		spaceFlags({ ...own, owner: { kind: 'user', id: 'x' } }, undefined)
	).toEqual({ shared: false, readOnly: false });
});

it('the location rows list the tree depth first', () => {
	expect(locationRows(locations).map((r) => [r.label, r.depth])).toEqual([
		['Keller', 0],
		['Küche', 0],
		['Kühlschrank', 1],
		['Vorratsschrank', 1],
	]);
});
