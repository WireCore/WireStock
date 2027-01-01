import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setAccount, setToken } from './auth';
import { setServerUrl } from './config';
import { keepSpace, openCopy, writePages } from './copy';
import { isOff, MORE, moreEntries } from './more';
import { queryClient } from './queryClient';
import { queueState, enqueue } from './queue';
import { load } from './remindersSync';
import { activeModules, spacesQuery } from './spaces';
import { EMPTY_PAGE } from './test-data';

vi.mock('react-native', () => ({ AppState: {} }));
vi.mock('lucide-react-native', () => ({
	ClipboardList: 'icon',
	HandHelping: null,
	Hammer: 'icon',
	Truck: null,
}));

describe('which modules are on', () => {
	beforeEach(async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		setServerUrl('https://stock.example.com');
		await setToken('t');
		setAccount('a');
		openCopy(null);
		openCopy('a');
		queryClient.clear();
		return () => vi.useRealTimers();
	});
	const synced = (modules: string[]) =>
		writePages('s1', [{ ...EMPTY_PAGE, modules }]);

	it('the newer of the answer and the copy tells', () => {
		keepSpace('s1');
		const at = Date.now();
		const answer = { modules: ['inventory'], at };
		expect(activeModules('s1', undefined)).toBeUndefined();
		expect(activeModules('s1', answer)).toEqual(['inventory']);
		vi.advanceTimersByTime(1000);
		// A sync after it: the module went off while the app was open.
		synced([]);
		expect(activeModules('s1', answer)).toEqual([]);
		expect(activeModules('s1', undefined)).toEqual([]);
		expect(
			activeModules('s1', { modules: ['units'], at: at + 2000 })
		).toEqual(['units']);
	});

	it('a page of a module closes when it is off, not while nothing is known', () => {
		expect(isOff(undefined, 'inventory')).toBe(false);
		expect(isOff(null, 'inventory')).toBe(false);
		expect(isOff({ modules: ['expiry', 'inventory'] }, 'inventory')).toBe(
			false
		);
		expect(isOff({ modules: ['expiry'] }, 'inventory')).toBe(true);
	});

	it('a module that goes off leaves what waits alone', () => {
		keepSpace('s1');
		synced(['inventory']);
		enqueue({
			id: 'c1',
			spaceId: 's1',
			mutation: 'countLine',
			label: 'x',
			variables: { input: {} },
		});
		vi.advanceTimersByTime(1000);
		synced([]);
		expect(activeModules('s1', undefined)).toEqual([]);
		expect(queueState().pending.map((e) => e.id)).toEqual(['c1']);
	});

	it('reminders follow the copy too', async () => {
		queryClient.setQueryData(['me'], { organizations: [] });
		queryClient.setQueryData(['settings', 'expiry'], 3);
		queryClient.setQueryData(spacesQuery({ kind: 'personal' }).queryKey, [
			{
				id: 's1',
				name: 'Küche',
				mode: 'household',
				modules: ['expiry'],
				myRole: 'manager',
				readOnlyReason: null,
				owner: { kind: 'user', id: 'a', name: 'A' },
			},
		]);
		keepSpace('s1');
		synced(['expiry']);
		expect((await load()).spaces).toHaveLength(1);
		vi.advanceTimersByTime(1000);
		synced([]);
		expect((await load()).spaces).toEqual([]);
	});
});

describe('the tab "Mehr"', () => {
	const business = { mode: 'business', modules: [] as string[] };
	const shown = (space: typeof business | undefined) =>
		moreEntries(space).map((e) => e.module);

	it('lists what is switched on and has a page', () => {
		expect(shown(undefined)).toEqual([]);
		expect(shown(business)).toEqual([]);
		// No page yet: nothing that leads nowhere.
		expect(
			shown({ ...business, modules: ['shopping', 'valuation'] })
		).toEqual([]);
		expect(shown({ ...business, modules: ['inventory'] })).toEqual([
			'inventory',
		]);
		expect(shown({ ...business, modules: ['projects'] })).toEqual([
			'projects',
		]);
		// A private space too: nowhere else is a way to them.
		expect(shown({ mode: 'household', modules: ['projects'] })).toEqual([
			'projects',
		]);
	});

	it('devices that are out can come back when handing out was switched off', () => {
		const entries = (modules: string[], still: string[]) =>
			moreEntries({ ...business, modules }, still).map((e) => e.module);
		expect(entries(['assignments'], [])).toEqual(['assignments']);
		expect(entries([], ['assignments'])).toEqual(['assignments']);
		expect(entries([], [])).toEqual([]);
		// So do goods that are on their way.
		expect(entries([], ['orders'])).toEqual(['orders']);
		expect(entries(['orders'], [])).toEqual(['orders']);
	});

	it('a private space with counts only stays as it was', () => {
		expect(shown({ mode: 'household', modules: ['inventory'] })).toEqual(
			[]
		);
	});

	it('every entry is there once and in the same order', () => {
		const modules = MORE.map((e) => e.module);
		expect(new Set(modules).size).toBe(modules.length);
		expect(shown({ ...business, modules: [...modules].reverse() })).toEqual(
			modules
		);
	});
});
