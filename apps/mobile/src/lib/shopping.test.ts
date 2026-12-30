import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setAccount, setToken } from './auth';
import { confirmServer, setServerUrl } from './config';
import { queryClient } from './queryClient';
import { queueState } from './queue';
import {
	addItem,
	checkItem,
	shoppingKey,
	splitItems,
	type ShoppingRow,
} from './shopping';

type Sent = { query: string; variables: { input: Record<string, unknown> } };
let sent: Sent[];
/// The server refuses every request with this code.
let refuse: string | undefined;

beforeEach(async () => {
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
	setServerUrl('https://stock.example.com');
	confirmServer('https://stock.example.com');
	await setToken('token');
	setAccount('a');
	sent = [];
	refuse = undefined;
	queryClient.clear();
	vi.stubGlobal(
		'fetch',
		vi.fn<typeof globalThis.fetch>(async (_url, init) => {
			sent.push(JSON.parse(init!.body as string) as Sent);
			return new Response(
				JSON.stringify(
					refuse
						? {
								errors: [
									{
										message: 'no',
										extensions: { code: refuse },
									},
								],
							}
						: {
								data: {
									addShoppingItem: { id: 'x' },
									checkShoppingItem: { id: 'x' },
								},
							}
				),
				{ status: 200, headers: { 'content-type': 'application/json' } }
			);
		})
	);
});

afterEach(() => {
	vi.clearAllTimers();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

const row = (id: string, checkedAt: string | null = null): ShoppingRow => ({
	id,
	name: id,
	quantity: null,
	note: null,
	checkedAt,
	revision: 1,
	product: null,
});

it('splits open and checked items', () => {
	const { open, done } = splitItems([row('a'), row('b', 'now'), row('c')]);
	expect(open.map((r) => r.id)).toEqual(['a', 'c']);
	expect(done.map((r) => r.id)).toEqual(['b']);
});

it('adding queues one entry with a client id and shows the item at once', async () => {
	queryClient.setQueryData(shoppingKey('s1'), []);
	const id = addItem('s1', { name: 'Milch', quantity: '2' });
	expect(queueState().pending).toMatchObject([
		{
			id,
			spaceId: 's1',
			mutation: 'addShopping',
			variables: {
				input: { id, spaceId: 's1', name: 'Milch', quantity: '2' },
			},
		},
	]);
	await vi.waitFor(() => expect(queueState().pending).toEqual([]));
	expect(sent[0]!.variables.input).toMatchObject({ id, name: 'Milch' });
	expect(
		queryClient.getQueryData<ShoppingRow[]>(shoppingKey('s1'))
	).toHaveLength(1);
});

it('a free-text unit goes into the queued variables, a product line sends none', async () => {
	queryClient.setQueryData(shoppingKey('s1'), []);
	const id = addItem('s1', {
		name: 'Mandarinen',
		quantity: '1.5',
		unit: 'kg',
	});
	expect(queueState().pending[0]!.variables).toMatchObject({
		input: { id, name: 'Mandarinen', quantity: '1.5', unit: 'kg' },
	});
	expect(
		queryClient.getQueryData<ShoppingRow[]>(shoppingKey('s1'))![0]
	).toMatchObject({ unit: 'kg' });
	await vi.waitFor(() => expect(queueState().pending).toEqual([]));
	addItem('s1', { productId: 'p1', productName: 'Milch', unit: 'kg' });
	await vi.waitFor(() => expect(queueState().pending).toEqual([]));
	expect(sent[1]!.variables.input).not.toHaveProperty('unit');
});

it('an item of the catalog is added by product id, without a name', () => {
	addItem('s1', { productId: 'p1', productName: 'Milch' });
	const { input } = queueState().pending[0]!.variables as {
		input: Record<string, unknown>;
	};
	expect(input.productId).toBe('p1');
	expect(input).not.toHaveProperty('name');
});

it('checking off with receive sends the movement id once per opening', async () => {
	queryClient.setQueryData(shoppingKey('s1'), [row('i1')]);
	const receive = { movementId: 'mv1', locationId: 'l1', quantity: '3' };
	expect(checkItem('s1', row('i1'), receive)).toBe(true);
	expect(checkItem('s1', row('i1'), receive)).toBe(false);
	await vi.waitFor(() => expect(queueState().pending).toEqual([]));
	expect(sent).toHaveLength(1);
	expect(sent[0]!.variables.input).toEqual({
		id: 'i1',
		receive: {
			...receive,
			occurredAt: expect.any(String) as string,
			sentAt: expect.any(String) as string,
		},
	});
	expect(
		queryClient.getQueryData<ShoppingRow[]>(shoppingKey('s1'))![0]!
			.checkedAt
	).toBeTruthy();
});

it('checking off without receive queues a plain check', async () => {
	checkItem('s1', row('i1'));
	await vi.waitFor(() => expect(sent).toHaveLength(1));
	expect(sent[0]!.variables.input).toEqual({ id: 'i1' });
});

it('adding twice with the same id queues and shows it once', () => {
	queryClient.setQueryData(shoppingKey('s1'), []);
	const item = { productId: 'p1', productName: 'Milch' };
	expect(addItem('s1', item, 'c1')).toBe('c1');
	addItem('s1', item, 'c1');
	expect(queueState().pending).toHaveLength(1);
	expect(
		queryClient.getQueryData<ShoppingRow[]>(shoppingKey('s1'))
	).toHaveLength(1);
});

it('a refused shopping change waits in „Prüfen“', async () => {
	refuse = 'VALIDATION';
	addItem('s1', { name: 'Milch' });
	checkItem('s1', row('i1'));
	await vi.waitFor(() => expect(queueState().failed).toHaveLength(2));
	expect(queueState().pending).toEqual([]);
	expect(queueState().failed).toMatchObject([
		{ mutation: 'addShopping', lastError: { code: 'VALIDATION' } },
		{ mutation: 'checkShopping', lastError: { code: 'VALIDATION' } },
	]);
});

it('a check-off with receive reloads the stock and the list', async () => {
	const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
	checkItem('s1', row('i1'), {
		movementId: 'mv1',
		locationId: 'l1',
		quantity: '1',
	});
	await vi.waitFor(() => expect(queueState().pending).toEqual([]));
	expect(invalidate).toHaveBeenCalledWith({ queryKey: ['stock', 's1'] });
	expect(invalidate).toHaveBeenCalledWith({ queryKey: ['shopping'] });
});
