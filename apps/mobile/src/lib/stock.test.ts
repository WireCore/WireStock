import { expect, it } from 'vitest';
import { setLocale } from '../i18n';
import {
	expiryBadge,
	locationTree,
	expiryOf,
	stockEmptyKind,
	stockSections,
} from './stock';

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

it('expiryBadge: day boundaries and English', () => {
	const today = '2026-12-22';
	expect(expiryBadge('2026-12-22', today, 'de', 3)?.variant).toBe('warn');
	expect(expiryBadge('2026-12-25', today, 'de', 3)?.variant).toBe('warn');
	expect(expiryBadge('2026-12-26', today, 'de', 3)?.variant).toBe('outline');
	expect(expiryBadge('2026-12-21', today, 'de', 3)?.variant).toBe('danger');
	setLocale('en');
	expect(expiryBadge('2026-12-23', today, 'en', 3)?.text).toBe(
		'Best before 12/23'
	);
	expect(expiryBadge('2026-12-20', today, 'en', 3)?.text).toBe(
		'expired 12/20'
	);
	setLocale('de');
});

it('stockSections: expired and soon first by date, the rest after', () => {
	const today = '2026-12-22';
	const rows = [
		{ id: 'later', expiresOn: '2027-04-30' },
		{ id: 'none', expiresOn: null },
		{ id: 'soon', expiresOn: '2026-12-25' },
		{ id: 'expired', expiresOn: '2026-12-20' },
		{ id: 'edge', expiresOn: '2026-12-26' },
	];
	const sections = stockSections(rows, today, 3);
	expect(sections.map((s) => [s.key, s.data.map((r) => r.id)])).toEqual([
		['soon', ['expired', 'soon']],
		['rest', ['later', 'none', 'edge']],
	]);
});

it('a row without a date counts by the one of its batch', () => {
	const rows = [
		{ id: 'later', expiresOn: '2031-04-30' },
		{ id: 'own', expiresOn: '2030-12-24' },
		{ id: 'batch', expiresOn: null, lot: { expiresOn: '2030-12-23' } },
		{ id: 'none', expiresOn: null, lot: { expiresOn: null } },
	];
	expect(rows.map(expiryOf)).toEqual([
		'2031-04-30',
		'2030-12-24',
		'2030-12-23',
		null,
	]);
	expect(
		stockSections(rows, '2030-12-22', 3).map((s) => s.data.map((r) => r.id))
	).toEqual([
		['batch', 'own'],
		['later', 'none'],
	]);
});

it('stockSections: one section without the module or anything soon', () => {
	const today = '2026-12-22';
	const rows = [
		{ id: 'a', expiresOn: '2026-12-20' },
		{ id: 'b', expiresOn: null },
	];
	expect(stockSections(rows, today, null)).toEqual([
		{ key: 'all', data: rows },
	]);
	expect(stockSections([rows[1]!], today, 3)).toEqual([
		{ key: 'all', data: [rows[1]] },
	]);
	expect(stockSections([rows[0]!], today, 3)).toEqual([
		{ key: 'soon', data: [rows[0]] },
	]);
	expect(stockSections([], today, 3)).toEqual([]);
});

it('stockEmptyKind tells an empty space from a miss and offline', () => {
	expect(stockEmptyKind(undefined, false, false)).toBe('offline');
	expect(stockEmptyKind(undefined, true, false)).toBeNull();
	expect(stockEmptyKind(undefined, false, true)).toBe('offlineMiss');
	expect(stockEmptyKind([{}], true, true)).toBeNull();
	expect(stockEmptyKind([], true, true)).toBe('noMatch');
	expect(stockEmptyKind([], false, false)).toBe('empty');
});

it('an opened amount says until when', () => {
	expect(expiryBadge('2026-12-24', '2026-12-22', 'de', 3, true)).toEqual({
		variant: 'warn',
		text: 'bis 24.12.',
	});
});
