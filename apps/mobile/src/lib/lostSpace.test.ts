import { onlineManager } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setToken } from './auth';
import { setServerUrl } from './config';
import { loadLastSpace, saveLastSpace, spacesKey } from './context';
import { watchSpace } from './lostSpace';
import { queryClient } from './queryClient';
import { spaceKey } from './spaces';

vi.mock('react-native', () => ({ AppState: {} }));

/// The ids the server lists, private and of the organization.
let own: string[];
let org: string[];
/// Deleted a moment ago: a list asked for before still has it.
let deleted: string | undefined;
let broken: string | undefined;
/// Questions for a space that are not answered yet, by id.
let held: Map<string, () => void> | undefined;
const asked: string[] = [];
const leave = vi.fn<(instead: string | null) => void>();

beforeEach(async () => {
	setServerUrl('https://stock.example.com');
	await setToken('t');
	queryClient.clear();
	leave.mockClear();
	asked.length = 0;
	own = ['A'];
	org = [];
	broken = held = deleted = undefined;
	vi.stubGlobal(
		'fetch',
		vi.fn<typeof globalThis.fetch>(async (_url, init) => {
			const { query, variables } = JSON.parse(init!.body as string) as {
				query: string;
				variables?: { id?: string; organizationId?: string };
			};
			if (broken && query.includes(broken))
				return Response.json(
					{ errors: [{ message: 'x' }] },
					{ status: 500 }
				);
			if (query.includes('AppMe'))
				return Response.json({
					data: {
						me: { organizations: [{ organization: { id: 'o' } }] },
					},
				});
			if (query.includes('AppSpaces'))
				return Response.json({
					data: {
						spaces: (variables?.organizationId ? org : own).map(
							(id) => ({ id })
						),
					},
				});
			const id = variables!.id!;
			asked.push(id);
			const space =
				id !== deleted && [...own, ...org].includes(id) ? { id } : null;
			if (held)
				await new Promise<void>((done) => void held!.set(id, done));
			return Response.json({ data: { space } });
		})
	);
});
afterEach(() => {
	onlineManager.setOnline(true);
	vi.unstubAllGlobals();
});

/// Opens the page of a space and waits until its question is settled.
async function open(id: string) {
	saveLastSpace('a', id);
	const stop = watchSpace('a', id, leave);
	await vi.waitFor(() => expect(asked).toContain(id));
	await new Promise((done) => setTimeout(done, 20));
	return stop;
}

it('a space shared a moment ago stays, though the lists do not have it', async () => {
	const stop = await open('A');
	queryClient.setQueryData(spacesKey({ kind: 'personal' }), [{ id: 'A' }]);
	own = ['A', 'B'];
	stop();
	await open('B');
	expect(leave).not.toHaveBeenCalled();
	expect(loadLastSpace('a')).toBe('B');
});

it('a deleted one is forgotten, and another one or none opens', async () => {
	// Kept from before, so the old lists and answers say it is there.
	queryClient.setQueryData(spacesKey({ kind: 'personal' }), [{ id: 'A' }]);
	queryClient.setQueryData(spaceKey('A'), { id: 'A' });
	own = [];
	org = ['C'];
	await open('A');
	expect(leave.mock.calls).toEqual([['C']]);
	expect(loadLastSpace('a')).toBeNull();
	org = [];
	await open('C');
	expect(leave.mock.calls).toEqual([['C'], [null]]);
});

it('an answer from before the page was opened does not count', async () => {
	queryClient.setQueryData(spaceKey('A'), null);
	await open('A');
	expect(leave).not.toHaveBeenCalled();
});

it('an answer for the space that was left changes nothing', async () => {
	own = ['B'];
	held = new Map();
	const stop = watchSpace('a', 'A', leave);
	await vi.waitFor(() => expect(held!.has('A')).toBe(true));
	stop();
	saveLastSpace('a', 'B');
	watchSpace('a', 'B', leave);
	await vi.waitFor(() => expect(held!.has('B')).toBe(true));
	// The older question is answered last.
	held.get('B')!();
	held.get('A')!();
	await new Promise((done) => setTimeout(done, 20));
	expect(leave).not.toHaveBeenCalled();
	expect(loadLastSpace('a')).toBe('B');
});

it('offline nobody is asked', async () => {
	own = [];
	saveLastSpace('a', 'A');
	onlineManager.setOnline(false);
	watchSpace('a', 'A', leave);
	await new Promise((done) => setTimeout(done, 20));
	expect(asked).toEqual([]);
	expect(leave).not.toHaveBeenCalled();
	expect(loadLastSpace('a')).toBe('A');
});

it('an error says nothing; without the lists the start page opens', async () => {
	own = [];
	broken = 'AppSpace(';
	saveLastSpace('a', 'A');
	watchSpace('a', 'A', leave);
	await new Promise((done) => setTimeout(done, 20));
	expect(fetch).toHaveBeenCalledTimes(1);
	expect(leave).not.toHaveBeenCalled();
	expect(loadLastSpace('a')).toBe('A');
	broken = 'AppSpaces(';
	await open('A');
	expect(leave.mock.calls).toEqual([[null]]);
	expect(loadLastSpace('a')).toBeNull();
});

it('never opens the lost space again because a list still has it', async () => {
	own = ['A', 'B'];
	deleted = 'A';
	await open('A');
	expect(leave.mock.calls).toEqual([['B']]);
});
