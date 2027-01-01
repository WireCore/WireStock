import { expect, it } from 'vitest';
import {
	forgetSpace,
	groupSpaces,
	insteadOf,
	loadContext,
	loadLastSpace,
	saveContext,
	saveLastSpace,
	spacesKey,
	stockKey,
} from './context';

it('remembered space per account', () => {
	saveLastSpace('a', 's1');
	saveLastSpace('b', 's2');
	expect(loadLastSpace('a')).toBe('s1');
	expect(loadLastSpace('b')).toBe('s2');
	expect(loadLastSpace('c')).toBeNull();
});

it('a space that is gone is forgotten, another one stays', () => {
	saveLastSpace('a', 's1');
	saveLastSpace('b', 's2');
	forgetSpace('a', 's2');
	expect(loadLastSpace('a')).toBe('s1');
	forgetSpace('a', 's1');
	expect(loadLastSpace('a')).toBeNull();
	expect(loadLastSpace('b')).toBe('s2');
});

it('only the lists of the server tell that a space is gone', () => {
	const spaces = [{ id: 's2' }, { id: 's3' }];
	expect(insteadOf('s1', { fresh: true, spaces })).toBe('s2');
	expect(insteadOf('s1', { fresh: true, spaces: [] })).toBeNull();
	expect(insteadOf('s3', { fresh: true, spaces })).toBeUndefined();
	// Offline, still loading or failed: the kept lists may be older.
	expect(insteadOf('s1', { fresh: false, spaces })).toBeUndefined();
});

it('remembered context per account falls back to personal', () => {
	saveContext('a', { kind: 'organization', id: 'o1' });
	expect(loadContext('a', ['o1'])).toEqual({
		kind: 'organization',
		id: 'o1',
	});
	// No longer a member.
	expect(loadContext('a', ['o2'])).toEqual({ kind: 'personal' });
	expect(loadContext('b', ['o1'])).toEqual({ kind: 'personal' });
});

it('a damaged saved context counts as none', () => {
	saveContext('a', { kind: 'personal' });
	localStorageSet('wirestock.context.a', '{nope');
	expect(loadContext('a', [])).toEqual({ kind: 'personal' });
});

it('switching space keeps data apart', () => {
	const filter = { locationId: null, search: '', expiringWithinDays: null };
	expect(stockKey('s1', filter)).not.toEqual(stockKey('s2', filter));
	expect(stockKey('s1', filter)[0]).toBe('stock');
	expect(spacesKey({ kind: 'personal' })).not.toEqual(
		spacesKey({ kind: 'organization', id: 'o1' })
	);
});

it('groups spaces by owner, private first', () => {
	const space = (
		id: string,
		kind: 'user' | 'organization',
		name: string
	) => ({
		id,
		owner: { kind, id: name, name },
	});
	const groups = groupSpaces([
		space('1', 'organization', 'Acme'),
		space('2', 'user', 'Me'),
		space('3', 'organization', 'Acme'),
		space('4', 'user', 'Other'),
	]);
	expect(groups.map((g) => [g.owner, g.spaces.map((s) => s.id)])).toEqual([
		['Me', ['2']],
		['Other', ['4']],
		['Acme', ['1', '3']],
	]);
});

import { storage } from './storage';
function localStorageSet(key: string, value: string) {
	storage.setItemSync(key, value);
}
