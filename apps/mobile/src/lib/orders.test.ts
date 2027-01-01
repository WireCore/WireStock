import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setAccount, setToken } from './auth';
import { confirmServer, setServerUrl } from './config';
import {
	fetchOrders,
	nextText,
	openOrders,
	waitingFor,
	type OpenOrder,
} from './orders';

vi.mock('react-native', () => ({ AppState: {} }));

const order = (
	number: string,
	deliveryOn: string | null,
	more: Partial<OpenOrder> = {}
): OpenOrder => ({
	id: number,
	number,
	status: 'ordered',
	supplier: { name: 'Nord' },
	deliveryOn,
	overdue: false,
	lineCount: 1,
	receivedCount: 0,
	lines: [{ productId: 'p1', open: '5' }],
	...more,
});
const now = new Date('2026-12-30T10:00:00Z');
const numbers = (list: OpenOrder[]) => list.map((o) => o.number);

describe('the orders that are on their way', () => {
	it('the overdue ones and the next day first, those without a date last', () => {
		const { next, later } = openOrders([
			order('5', null),
			order('4', '2027-01-05'),
			order('3', '2026-12-31'),
			order('2', '2026-12-31'),
			order('1', '2026-12-28', { overdue: true }),
		]);
		expect(numbers(next)).toEqual(['1', '2', '3']);
		expect(numbers(later)).toEqual(['4', '5']);
		expect(openOrders([order('1', null)])).toMatchObject({ next: [] });
	});

	it('"Mehr" names the next delivery', () => {
		const text = (...list: OpenOrder[]) =>
			nextText(list, 'Europe/Berlin', 'de', now);
		expect(text()).toBe('Keine offene Bestellung');
		expect(text(order('1', null))).toBe('1 offen');
		expect(text(order('1', '2026-12-30'))).toBe(
			'1 Lieferung heute erwartet'
		);
		expect(text(order('1', '2026-12-31'), order('2', '2026-12-31'))).toBe(
			'2 Lieferungen morgen erwartet'
		);
		expect(text(order('1', '2027-01-05'), order('2', null))).toBe(
			'1 Lieferung am 05.01.2027 erwartet'
		);
		expect(
			text(
				order('1', '2026-12-28', { overdue: true }),
				order('2', '2026-12-31')
			)
		).toBe('1 überfällig');
	});

	it('the day is the one of the space', () => {
		const late = new Date('2026-12-30T23:30:00Z');
		expect(
			nextText([order('1', '2026-12-31')], 'Europe/Berlin', 'de', late)
		).toContain('heute');
	});

	it('an article is waited for while something of it is open', () => {
		const list = [
			order('1', null),
			order('2', null, { lines: [{ productId: 'p1', open: '0' }] }),
			order('3', null, { lines: [{ productId: 'p2', open: '1' }] }),
		];
		expect(numbers(waitingFor(list, 'p1'))).toEqual(['1']);
		expect(waitingFor(list, 'p9')).toEqual([]);
	});

	it('all of them are asked for, also more than one page', async () => {
		setServerUrl('https://stock.example.com');
		confirmServer('https://stock.example.com');
		await setToken('t');
		setAccount('a');
		const skips: number[] = [];
		vi.stubGlobal('fetch', async (_url: unknown, init: RequestInit) => {
			const { skip } = (
				JSON.parse(init.body as string) as {
					variables: { skip: number };
				}
			).variables;
			skips.push(skip);
			return Response.json({
				data: {
					orders: {
						// One came in meanwhile, which moves the others.
						orders: skip
							? [order('1', null), order('2', null)]
							: [order('3', null), order('2', null)],
						hasMore: !skip,
					},
				},
			});
		});
		expect(numbers(await fetchOrders('s1'))).toEqual(['3', '2', '1']);
		expect(skips).toEqual([0, 100]);
		vi.unstubAllGlobals();
	});
});

beforeEach(() => void vi.unstubAllGlobals());
