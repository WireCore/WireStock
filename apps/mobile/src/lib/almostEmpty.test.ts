import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { setAccount, setToken } from './auth';
import { confirmServer, setServerUrl } from './config';
import { queryClient } from './queryClient';
import {
	canUndo,
	flush,
	mayBeBooked,
	queueState,
	retry,
	undoMark,
} from './queue';
import { markAlmostEmpty, markedLines } from './shopping';

const milk = { id: 'p1', name: 'Milch' };
type Line = {
	id: string;
	productId: string;
	source: string;
	createdById: string;
};
/// The server's open lines.
let lines: Line[];
/// The operations it got.
let got: string[];
/// Runs before the server handles an operation; throws without an answer, a
/// code is a refusal.
let before: (operation: string) => string | void | Promise<void>;
/// Runs after it did; may lose the answer.
let after: (operation: string) => void;

const line = (id: string, more: Partial<Line> = {}): Line => ({
	id,
	productId: 'p1',
	source: 'almostEmpty',
	createdById: 'a',
	...more,
});
const lost = () => {
	throw new TypeError('Network failed');
};

function handle(operation: string, variables: Record<string, string>) {
	if (operation === 'AppOpenLines') return { shoppingList: [...lines] };
	if (operation === 'AppAlmostEmpty') {
		const open = lines.find((l) => l.productId === variables.productId);
		if (!open) lines.push(line(`new${got.length}`));
		return { markAlmostEmpty: open ?? lines.at(-1) };
	}
	if (operation !== 'AppRemoveShopping') throw new Error(operation);
	const found = lines.some((l) => l.id === variables.id);
	lines = lines.filter((l) => l.id !== variables.id);
	return found ? { removeShoppingItem: true } : 'NOT_FOUND';
}

beforeEach(async () => {
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
	setServerUrl('https://stock.example.com');
	confirmServer('https://stock.example.com');
	await setToken('token');
	setAccount('a');
	queryClient.clear();
	lines = [];
	got = [];
	before = () => {};
	after = () => {};
	vi.stubGlobal(
		'fetch',
		vi.fn<typeof globalThis.fetch>(async (_url, init) => {
			const { query, variables } = JSON.parse(init!.body as string) as {
				query: string;
				variables: Record<string, string>;
			};
			const operation = /(?:query|mutation) (\w+)/.exec(query)![1]!;
			const refused = await before(operation);
			got.push(operation);
			const answer = refused ?? handle(operation, variables);
			after(operation);
			return new Response(
				JSON.stringify(
					typeof answer === 'string'
						? {
								errors: [
									{
										message: 'x',
										extensions: { code: answer },
									},
								],
							}
						: { data: answer }
				),
				{ headers: { 'content-type': 'application/json' } }
			);
		})
	);
});

afterEach(() => {
	vi.clearAllTimers();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

const ids = () => lines.map((l) => l.id);

it('undo before sending drops the entry, nothing reaches the server', async () => {
	before = lost;
	const id = markAlmostEmpty('s1', milk);
	await flush();
	expect(markedLines('s1', queueState(), [])).toEqual([
		{ id, name: 'Milch' },
	]);
	expect(canUndo(id)).toBe(true);
	undoMark(id);
	expect(queueState()).toEqual({ pending: [], failed: [] });
	before = () => {};
	await flush();
	expect(got).toEqual([]);
});

it('undo while the app still asks for the open lines drops it too', async () => {
	let answer = () => {};
	before = () => new Promise<void>((resolve) => (answer = resolve));
	const id = markAlmostEmpty('s1', milk);
	await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
	undoMark(id);
	answer();
	await flush();
	expect(got).toEqual(['AppOpenLines']);
	expect(queueState()).toEqual({ pending: [], failed: [] });
});

it('undo after sending removes the line of the answer', async () => {
	const id = markAlmostEmpty('s1', milk);
	await flush();
	expect(lines).toHaveLength(1);
	expect(canUndo(id)).toBe(true);
	undoMark(id);
	await flush();
	expect(lines).toEqual([]);
	expect(canUndo(id)).toBe(false);
	undoMark(id);
	expect(queueState()).toEqual({ pending: [], failed: [] });
});

it('a line that was there before stays', async () => {
	// Also an own one of the same kind, e.g. from another phone.
	lines = [line('old')];
	const id = markAlmostEmpty('s1', milk);
	await flush();
	expect(canUndo(id)).toBe(false);
	undoMark(id);
	await flush();
	expect(ids()).toEqual(['old']);
	expect(got).not.toContain('AppRemoveShopping');
});

it('a line that somebody adds between the two requests stays', async () => {
	before = (operation) => {
		if (operation === 'AppAlmostEmpty')
			lines = [line('theirs', { source: 'manual', createdById: 'b' })];
	};
	const id = markAlmostEmpty('s1', milk);
	await flush();
	expect(canUndo(id)).toBe(false);
	undoMark(id);
	await flush();
	expect(ids()).toEqual(['theirs']);
});

it('undo after a lost answer removes the line once it is known', async () => {
	after = (operation) => operation === 'AppAlmostEmpty' && lost();
	const id = markAlmostEmpty('s1', milk);
	await flush();
	expect(lines).toHaveLength(1);
	undoMark(id);
	await flush();
	expect(canUndo(id)).toBe(false);
	expect(markedLines('s1', queueState(), [])).toEqual([]);
	after = () => {};
	await flush();
	expect(lines).toEqual([]);
	expect(queueState()).toEqual({ pending: [], failed: [] });
});

it('a repeated mark keeps its own line when nobody takes it back', async () => {
	after = (operation) => operation === 'AppAlmostEmpty' && lost();
	const id = markAlmostEmpty('s1', milk);
	await flush();
	after = () => {};
	await flush();
	expect(lines).toHaveLength(1);
	// Made by the first attempt, so it is not an older one.
	expect(canUndo(id)).toBe(true);
});

it('a removal whose answer was lost, or of a line that is gone, is done', async () => {
	const id = markAlmostEmpty('s1', milk);
	await flush();
	after = lost;
	undoMark(id);
	await flush();
	expect(queueState().pending).toHaveLength(1);
	after = () => {};
	await flush();
	expect(queueState()).toEqual({ pending: [], failed: [] });
});

it('a refused mark waits in „Prüfen“ and can be sent again', async () => {
	before = (operation) =>
		operation === 'AppAlmostEmpty' ? 'VALIDATION' : undefined;
	markAlmostEmpty('s1', milk);
	await flush();
	const [entry] = queueState().failed;
	expect(entry).toMatchObject({
		label: 'Fast leer · Milch',
		lastError: { code: 'VALIDATION' },
	});
	before = () => {};
	retry(entry!.id);
	await flush();
	expect(lines).toHaveLength(1);
});

it('does not hold up the sync of the stock', async () => {
	before = lost;
	markAlmostEmpty('s1', milk);
	await flush();
	expect(queueState().pending[0]!.unanswered).toBeDefined();
	expect(mayBeBooked('s1')).toBe(false);
});

it('a waiting mark shows until the list has the product', () => {
	before = lost;
	markAlmostEmpty('s1', milk);
	markAlmostEmpty('s1', milk);
	expect(markedLines('s1', queueState(), [])).toHaveLength(1);
	expect(markedLines('s2', queueState(), [])).toEqual([]);
	const listed = {
		id: 'i1',
		name: 'Milch',
		revision: 0,
		product: { ...milk, baseUnit: 'l' },
	};
	expect(markedLines('s1', queueState(), [listed])).toEqual([]);
});
