import { DOMWrapper, flushPromises, mount } from '@vue/test-utils';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { computed, type Component } from 'vue';
import { createMemoryHistory, createRouter, RouterView } from 'vue-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { confirm, toast } from '@wirecore/wirelayer-vue';
import { i18n } from '../../i18n';
import { operationName } from '../../lib/testGql';
import { labelsPdf } from '../../lib/labels';
import ProductDevices from '../../components/catalog/ProductDevices.vue';
import AddLineDialog from '../../components/counts/AddLineDialog.vue';
import PickList from '../../components/catalog/PickList.vue';
import BarcodeScanner from '../../components/scan/BarcodeScanner.vue';
import ShoppingList from '../../components/shopping/ShoppingList.vue';
import DeviceBookingDialog from '../../components/stock/DeviceBookingDialog.vue';
import ReceiveDialog from '../../components/stock/ReceiveDialog.vue';
import StockList from '../../components/stock/StockList.vue';
import CatalogView from '../CatalogView.vue';
import { spaceKey } from './context';
import CountView from './CountView.vue';
import DeviceView from './DeviceView.vue';

type Vars = Record<string, unknown>;
type State = {
	calls: { name: string; vars: Vars }[];
	answers: Record<string, (vars: Vars) => unknown>;
	/// Refuses the next mutation with this.
	error: object | null;
};
const state = vi.hoisted((): State => ({
	calls: [],
	answers: {},
	error: null,
}));
vi.mock('@wirecore/wirelayer-vue', async (importOriginal) => ({
	...(await importOriginal<object>()),
	toast: vi.fn(),
	confirm: vi.fn(() => Promise.resolve(false)),
}));
vi.mock('../../lib/labels', async (importOriginal) => ({
	...(await importOriginal<object>()),
	labelsPdf: vi.fn(() => Promise.resolve(new Blob())),
}));
vi.mock('../../lib/graphql', () => ({
	gql: vi.fn((document: TypedDocumentNode, vars: Vars = {}) => {
		const name = operationName(document);
		state.calls.push({ name, vars });
		const mutation = document.definitions.some(
			(d) => 'operation' in d && String(d.operation) === 'mutation'
		);
		if (mutation && state.error) {
			const failure = Object.assign(new Error('x'), state.error);
			state.error = null;
			return Promise.reject(failure);
		}
		const answer = Object.entries(state.answers).find(
			([key]) => key === name
		)?.[1];
		return answer
			? Promise.resolve(answer(vars)).then((data) => {
					if (data instanceof Error) throw data;
					return structuredClone(data);
				})
			: new Promise(() => undefined);
	}),
}));

const t = i18n.global.t;
const body = new DOMWrapper(document.body);
const all = (id: string) => body.findAll(`[data-testid="${id}"]`);
const get = (id: string) => body.get(`[data-testid="${id}"]`);
const has = (id: string) => all(id).length > 0;
const tidy = (text: string) => text.replace(/\s+/g, ' ').trim();
const text = (id: string) => tidy(get(id).text());
const sent = (name: string) =>
	state.calls.filter((c) => c.name === name).map((c) => c.vars.input as Vars);
async function click(id: string, i = 0) {
	await all(id).at(i)!.trigger('click');
	await flushPromises();
}

const shelf = { id: 'l1', name: 'Shelf 1', path: [{ id: 'l0', name: 'Hall' }] };
const box = { id: 'l2', name: 'Box', path: [] };
const places = [shelf, box].map((l) => ({
	...l,
	type: 'shelf',
	movable: false,
	revision: 1,
}));
const drill = {
	id: 'p1',
	name: 'Drill',
	category: null,
	baseUnit: 'pcs',
	tracking: 'serial' as const,
	shelfLifeDays: null,
	openedLifeDays: null,
	imageUrl: null,
	codes: [] as string[],
	units: [] as object[],
	revision: 1,
};
const lotOf = (code: string) => ({
	id: `lot-${code}`,
	code,
	kind: 'serial' as const,
	expiresOn: null,
});
const row = (
	code: string | null,
	quantity = '1',
	location: typeof shelf = shelf
) => ({
	id: `row-${code}`,
	spaceId: 's1',
	expiresOn: null,
	openedOn: null,
	quantity,
	needsReview: false,
	updatedAt: '2026-12-01T10:00:00Z',
	lot: code ? lotOf(code) : null,
	product: drill,
	location,
});
type Where = ReturnType<typeof row> | 'elsewhere' | 'gone' | 'issued';
const device = (code: string, where: Where) => ({
	lot: lotOf(code),
	product: { id: drill.id, name: drill.name },
	status: typeof where === 'string' ? where : 'available',
	stockItem: typeof where === 'string' ? null : where,
});
const list = (devices: object[], more: object = {}) => ({
	devices: {
		devices,
		hasMore: false,
		spaces: [
			{ id: 's1', name: 'Store' },
			{ id: 's2', name: 'Van' },
		],
		total: '0',
		available: '0',
		elsewhere: false,
		unnamed: [],
		...more,
	},
});
const booked = () => ({
	book: { movement: { id: 'm', parts: [] }, lotMissing: false },
});

const book = vi.fn();
const giveBack = vi.fn();
let queryClient: QueryClient;
let modules = ['serials', 'inventory'];
async function open(
	component: Component,
	props: object = {},
	role = 'manager',
	path = '/s/s1'
) {
	queryClient = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	const stub = { template: '<i />' };
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [
			['/s/:id', 'space'],
			['/s/:id/catalog', 'catalog'],
			['/s/:id/counts', 'space-counts'],
			['/s/:id/counts/:countId', 'space-count'],
			['/s/:id/devices/:lotId', 'space-device'],
			['/s/:id/batches/:lotId', 'space-batch'],
		].map(([path, name]) => ({
			path: path!,
			name: name!,
			// Only shown by a RouterView.
			component: name === 'space-count' ? CountView : stub,
		})),
	});
	await router.push(path);
	const wrapper = mount(component, {
		props: props as never,
		attachTo: document.body,
		global: {
			plugins: [[VueQueryPlugin, { queryClient }], i18n, router],
			stubs: { BarcodeScanner: true },
			provide: {
				[spaceKey as symbol]: {
					id: 's1',
					name: computed(() => 'Store'),
					role: computed(() => role),
					manager: computed(() => role === 'manager'),
					modules: computed(() => modules),
					prices: computed(() => false),
					locations: computed(() => places),
					book,
					giveBack,
					printLabels: vi.fn(),
				},
			},
		},
	});
	await flushPromises();
	return { wrapper, router };
}
type Page = Awaited<ReturnType<typeof open>>['wrapper'];

/// The server refuses the next booking: these are handed out, `A` to Jo-A.
function handedOut(...codes: string[]) {
	const out = codes.map((code) => ({
		...device(code, 'issued'),
		assignment: {
			id: `a-${code}`,
			spaceId: 's1',
			lot: lotOf(code),
			product: { id: drill.id, name: drill.name },
			person: { userId: null, name: `Jo-${code}` },
		},
	}));
	state.answers.Devices = (vars) =>
		list(out.filter((d) => (vars.codes as string[]).includes(d.lot.code)));
	state.error = { code: 'VALIDATION', reason: 'SERIAL_ISSUED', codes };
}
/// Books the offered return, which is of this device.
async function takeBack(code: string) {
	giveBack.mockClear();
	await click('return-issued');
	const [[assignment, options]] = giveBack.mock.calls as [
		[object, { locationId?: string; done: (to: string) => void }],
	];
	expect(assignment).toMatchObject({ lot: { code } });
	options.done('l1');
	await flushPromises();
	return options;
}
/// Both are named and offered, after the first return still the other one.
async function bothComeBack(changed: () => void = () => undefined) {
	expect(tidy(body.text())).toContain(
		'Handed out, not back yet: A (handed out to Jo-A), B (handed out to Jo-B).'
	);
	expect(text('return-issued')).toBe('Return of A');
	const options = await takeBack('A');
	expect(tidy(body.text())).toContain(
		'Handed out, not back yet: B (handed out to Jo-B).'
	);
	expect(text('return-issued')).toBe('Book return');
	changed();
	await takeBack('B');
	expect(body.text()).not.toContain('not back yet');
	expect(has('return-issued')).toBe(false);
	return options;
}
async function scan(wrapper: Page, code: string) {
	wrapper.findComponent(BarcodeScanner).vm.$emit('detected', code);
	await flushPromises();
}

beforeEach(() => {
	state.calls.length = 0;
	state.error = null;
	modules = ['serials', 'inventory'];
	book.mockClear();
	giveBack.mockClear();
	vi.mocked(toast).mockClear();
	vi.mocked(confirm).mockClear();
	state.answers = {
		Book: booked,
		Devices: () => list([]),
		Stock: () => ({ stock: [] }),
		Lots: () => ({ lots: [] }),
	};
});
afterEach(() => (document.body.innerHTML = ''));

/// The box of a device, by the text beside it.
const tickOf = (code: string) =>
	all('device-tick').find((d) =>
		d.element.closest('label')!.textContent.trim().startsWith(code)
	)!;
const values = (id: string) =>
	all(id).map((f) => (f.element as HTMLInputElement).value);
const serials = () => values('serial');
const submit = async (id = 'book-submit') => {
	await click(id);
};

describe('receiving', () => {
	const lookup = (more: object = {}) => ({
		lookupCode: {
			existsInCatalog: true,
			product: drill,
			unit: null,
			device: null,
			suggestion: null,
			...more,
		},
	});
	async function receive(props: object = {}, quantity = '3') {
		state.answers.LookupCode ??= () => lookup();
		const opened = await open(ReceiveDialog, {
			spaceId: 's1',
			locations: places,
			locationId: 'l1',
			initialMode: 'code',
			serials: true,
			...props,
		});
		await get('code').setValue('40001');
		await get('code-use').trigger('submit');
		await flushPromises();
		if (has('quantity')) await get('quantity').setValue(quantity);
		await flushPromises();
		return opened;
	}
	const fill = async (...codes: string[]) => {
		for (const [i, code] of codes.entries())
			await all('serial').at(i)!.setValue(code);
	};
	const paste = async (i: number, data: string) => {
		const event = new Event('paste', { bubbles: true, cancelable: true });
		Object.assign(event, { clipboardData: { getData: () => data } });
		all('serial').at(i)!.element.dispatchEvent(event);
		await flushPromises();
	};

	it('asks for one number for each piece and sends them', async () => {
		const { wrapper } = await receive();
		expect(serials()).toEqual(['', '', '']);
		await submit();
		expect(sent('Book')).toEqual([]);
		expect(text('serials-error')).toBe(t('devices.missing', 3));
		await fill('A', ' B ', 'C');
		await submit();
		expect(sent('Book')).toMatchObject([
			{ type: 'receive', quantity: '3', lotCodes: ['A', 'B', 'C'] },
		]);
		expect(wrapper.emitted('done')).toHaveLength(1);
	});

	it('several pasted numbers go into the free fields', async () => {
		await receive();
		await fill('A');
		await paste(1, 'B\r\nC, D\n');
		// More than pieces: shown, and the amount can follow.
		expect(serials()).toEqual(['A', 'B', 'C', 'D']);
		await submit();
		expect(sent('Book')).toEqual([]);
		await click('serials-fit');
		expect(values('quantity')).toEqual(['4']);
		await submit();
		expect(sent('Book')).toMatchObject([
			{ quantity: '4', lotCodes: ['A', 'B', 'C', 'D'] },
		]);
	});

	it('numbers typed into one field are split when it is left', async () => {
		await receive();
		await all('serial').at(0)!.setValue('A, B');
		await all('serial').at(0)!.trigger('blur');
		await flushPromises();
		expect(serials()).toEqual(['A', 'B', '']);
	});

	it('numbers typed into one field are never sent as one', async () => {
		await receive({}, '1');
		await all('serial').at(0)!.setValue('A; B');
		await submit();
		expect(sent('Book')).toEqual([]);
		expect(text('serials-error')).toBe(t('devices.more', { n: 2, all: 1 }));
	});

	it('Enter goes to the next free field and never books', async () => {
		await receive();
		await fill('', 'B');
		const first = all('serial').at(0)!;
		await first.setValue('A');
		await first.trigger('keydown', { key: 'Enter' });
		await flushPromises();
		expect(document.activeElement).toBe(all('serial').at(2)!.element);
		expect(sent('Book')).toEqual([]);
	});

	it('the camera stays open for one number after the other', async () => {
		const { wrapper } = await receive();
		await click('serials-scan');
		for (const code of ['A', 'B', 'a']) await scan(wrapper, code);
		expect(serials()).toEqual(['A', 'B', '']);
		expect(wrapper.findComponent(BarcodeScanner).exists()).toBe(true);
	});

	it('marks a number that is entered twice before it is sent', async () => {
		await receive();
		await fill('A', 'B', 'a');
		expect(tidy(get('serials').text())).toContain(t('devices.twice'));
		await submit();
		expect(sent('Book')).toEqual([]);
		expect(text('serials-error')).toBe(t('devices.twiceError'));
	});

	it('a box of 6 asks for 6 numbers', async () => {
		const box6 = {
			...drill,
			units: [{ id: 'u', name: 'Box', factor: '6' }],
		};
		state.answers.LookupCode = () => lookup({ product: box6 });
		await receive({ units: true }, '1');
		expect(serials()).toHaveLength(1);
		await get('quantity-unit').setValue('u');
		expect(serials()).toHaveLength(6);
		await fill('1', '2', '3', '4', '5', '6');
		await submit();
		expect(sent('Book')).toMatchObject([
			{ quantity: '1', unitId: 'u', unitFactor: '6' },
		]);
	});

	it('says the limit of 200 first, and shows no fields above it', async () => {
		await receive();
		expect(tidy(get('serials').text())).toContain('at most 200');
		await get('quantity').setValue('201');
		expect(has('serial')).toBe(false);
		expect(text('serials-limit')).toBe(t('devices.tooMany', { max: 200 }));
		await submit();
		expect(sent('Book')).toEqual([]);
	});

	it('names what is in stock and where, as far as the person may see', async () => {
		await receive();
		await fill('A', 'B', 'C');
		state.answers.Devices = () =>
			list([device('A', row('A', '1', box)), device('B', 'elsewhere')]);
		state.error = {
			code: 'VALIDATION',
			reason: 'SERIAL_IN_STOCK',
			codes: ['A', 'B'],
		};
		await submit();
		expect(tidy(body.text())).toContain(
			t('devices.inStock', { list: 'A (Box), B (in another space)' })
		);
		// Everything typed is still there; the two can be taken out.
		expect(serials()).toEqual(['A', 'B', 'C']);
		await click('drop-taken');
		expect(serials()).toEqual(['C']);
		expect(values('quantity')).toEqual(['1']);
		await submit();
		const [first, second] = sent('Book');
		expect(second).toMatchObject({ lotCodes: ['C'], quantity: '1' });
		expect(second!.movementId).toBe(first!.movementId);
	});

	it('those handed out: says so; with its return each leaves the receipt', async () => {
		await receive({}, '3');
		await fill('A', 'B', 'C');
		handedOut('A', 'B');
		await submit();
		expect(serials()).toEqual(['A', 'B', 'C']);
		await bothComeBack(() => {
			expect(serials()).toEqual(['B', 'C']);
			expect(has('drop-taken')).toBe(true);
		});
		expect(serials()).toEqual(['C']);
	});

	it.each(['MODULE_OFF', 'NOT_TRACKED'])(
		'%s meanwhile: keeps the numbers, books without on request',
		async (reason) => {
			const { wrapper } = await receive();
			await fill('A', 'B', 'C');
			state.error = { code: 'VALIDATION', reason };
			await submit();
			expect(serials()).toEqual(['A', 'B', 'C']);
			expect(text('book-without')).toBe(t('lots.bookWithout.serial'));
			await click('book-without');
			expect(sent('Book')).toHaveLength(2);
			expect(sent('Book')[1]).not.toHaveProperty('lotCodes');
			expect(wrapper.emitted('done')).toHaveLength(1);
		}
	);

	it('with the module off numbers are optional, but all or none', async () => {
		await receive({ serials: false });
		expect(has('serials-off')).toBe(true);
		await fill('A');
		await submit();
		expect(sent('Book')).toEqual([]);
		await fill('');
		await submit();
		expect(sent('Book')[0]).not.toHaveProperty('lotCodes');
	});

	it('a serial number opens its device', async () => {
		state.answers.LookupCode = () =>
			lookup({ device: device('X', 'gone') });
		const { wrapper } = await receive();
		expect(wrapper.emitted('device')).toEqual([['lot-X']]);
	});

	it('a product code wins, the device is offered', async () => {
		state.answers.LookupCode = () =>
			lookup({
				product: { ...drill, codes: ['0040001'] },
				device: device('40001', 'gone'),
			});
		const { wrapper } = await receive();
		expect(wrapper.emitted('device')).toBeUndefined();
		expect(text('also-device')).toContain('40001');
		await click('open-device');
		expect(wrapper.emitted('device')).toEqual([['lot-40001']]);
	});

	it('the search finds devices, also for a scanner that is faster', async () => {
		state.answers.Products = () => ({ products: [] });
		state.answers.StockTotals = () => ({ stockTotals: [] });
		state.answers.ProductDatabase = () => ({ searchProductDatabase: [] });
		state.answers.Devices = () => list([device('SN 7', 'gone')]);
		const { wrapper } = await open(ReceiveDialog, {
			spaceId: 's1',
			locations: places,
			serials: true,
		});
		await get('product-search').setValue('SN 7');
		await get('product-search').trigger('keydown', { key: 'Enter' });
		await flushPromises();
		expect(wrapper.emitted('device')).toEqual([['lot-SN 7']]);
		await vi.waitFor(() => expect(has('device-option')).toBe(true));
		expect(text('device-option')).toContain('Drill, not in stock');
	});
});

describe('withdrawing and moving', () => {
	const openBooking = (type = 'consume', item = row('A')) =>
		open(DeviceBookingDialog, {
			spaceId: 's1',
			type,
			item,
			locations: places,
		});
	const tick = (code: string) => tickOf(code).trigger('click');

	beforeEach(() => {
		state.answers.Stock = () => ({
			stock: [row('A'), row('B'), row('C'), row(null, '4')],
		});
	});

	it('takes the ticked devices, as many as are ticked', async () => {
		const { wrapper } = await openBooking();
		expect(text('devices-chosen')).toBe('1 of 3 chosen');
		await tick('C');
		await submit();
		expect(sent('Book')).toMatchObject([
			{ type: 'consume', lotIds: ['lot-A', 'lot-C'], quantity: '2' },
		]);
		expect(sent('Book')[0]).not.toHaveProperty('stockItemId');
		expect(toast).toHaveBeenCalledWith(
			expect.objectContaining({ description: 'A, C' })
		);
		expect(wrapper.emitted('done')).toHaveLength(1);
	});

	it('takes none by itself', async () => {
		await openBooking();
		await tick('A');
		await submit();
		expect(sent('Book')).toEqual([]);
		expect(body.text()).toContain(t('devices.choose'));
	});

	it('a scanned or typed number ticks its device', async () => {
		const { wrapper } = await openBooking('move');
		await get('find-device').setValue('b');
		expect(all('device-tick')).toHaveLength(1);
		await get('find-device').trigger('keydown', { key: 'Enter' });
		await flushPromises();
		await click('find-scan');
		await scan(wrapper, 'C');
		expect(text('devices-chosen')).toBe('3 of 3 chosen');
		// Not without the place.
		await submit();
		expect(sent('Book')).toEqual([]);
		await get('to-location').setValue('l2');
		await submit();
		expect(sent('Book')).toMatchObject([
			{ type: 'move', toLocationId: 'l2', quantity: '3' },
		]);
	});

	it('says where a device is that does not lie here', async () => {
		await openBooking();
		state.answers.Devices = () => list([device('Z', row('Z', '1', box))]);
		await get('find-device').setValue('z');
		await get('find-device').trigger('keydown', { key: 'Enter' });
		await flushPromises();
		expect(text('device-other')).toContain('Z is in Box.');
		state.answers.Devices = () => list([]);
		await get('find-device').setValue('Q');
		await get('find-device').trigger('keydown', { key: 'Enter' });
		await flushPromises();
		expect(tidy(all('device-other').at(1)!.text())).toContain(
			t('devices.unknown', { code: 'Q' })
		);
	});

	it('one that went meanwhile is named and stops the booking', async () => {
		await openBooking();
		await tick('B');
		state.answers.Stock = () => ({ stock: [row('A'), row('C')] });
		await queryClient.invalidateQueries({ queryKey: ['stock'] });
		await flushPromises();
		expect(text('devices-gone')).toContain('Not here any more: B.');
		expect(get('book-submit').attributes('disabled')).toBeDefined();
		await click('untick-gone');
		await submit();
		expect(sent('Book')).toMatchObject([{ lotIds: ['lot-A'] }]);
	});

	it('names the devices the server refused, the ticks stay', async () => {
		await openBooking();
		await tick('B');
		state.error = {
			code: 'VALIDATION',
			reason: 'SERIAL_NOT_IN_STOCK',
			codes: ['B'],
		};
		await submit();
		expect(tidy(body.text())).toContain('Not here any more: B.');
		expect(text('devices-chosen')).toBe('2 of 3 chosen');
	});

	it.each(['consume', 'move'])(
		'%s: offers the return of those handed out meanwhile, here',
		async (type) => {
			await openBooking(type);
			if (type === 'move') await get('to-location').setValue('l2');
			await tick('B');
			handedOut('A', 'B');
			await submit();
			const { locationId } = await bothComeBack();
			expect(locationId).toBe('l1');
			// They lie here again and stay ticked.
			await submit();
			expect(sent('Book')[1]).toMatchObject({
				type,
				lotIds: ['lot-A', 'lot-B'],
			});
		}
	);

	it('goods without a number are taken as such', async () => {
		await openBooking('consume', row(null, '4'));
		expect(has('device-tick')).toBe(false);
		await get('quantity').setValue('1,5');
		await submit();
		expect(sent('Book')).toEqual([]);
		await get('quantity').setValue('2');
		await submit();
		expect(sent('Book')).toMatchObject([
			{ stockItemId: 'row-null', quantity: '2' },
		]);
		expect(sent('Book')[0]).not.toHaveProperty('lotIds');
	});
});

describe('counting', () => {
	const countRow = (
		code: string | null,
		expected = '1',
		counted: string | null = null
	) => ({
		expiresOn: code === 'B' ? '2027-01-01' : null,
		openedOn: null,
		lot: code ? lotOf(code) : null,
		expected,
		counted,
	});
	const session = (rows: object[]) => ({
		countSession: {
			id: 'c1',
			name: 'Shelf 1',
			status: 'running',
			revision: 1,
			locationIds: ['l1'],
			startedAt: '2026-12-01T09:00:00Z',
			submittedAt: null,
			closedAt: null,
			closedBy: null,
			countedBy: [],
			countedLines: 0,
			totalLines: 1,
			differences: 0,
			lines: [
				{
					id: 'x',
					product: drill,
					location: { id: 'l1', name: 'Shelf 1' },
					expected: '3',
					counted: null,
					difference: null,
					correction: null,
					skipped: null,
					rows,
					entries: [],
				},
			],
		},
	});
	const count = async (...rows: object[]) => {
		state.answers.CountSession = () => session(rows);
		state.answers.CountLine = () => ({ countLine: { id: 'x' } });
		return open(CountView, {}, 'manager', '/s/s1/counts/c1');
	};
	const tick = (code: string) => tickOf(code).trigger('click');
	const find = async (code: string) => {
		await get('find-device').setValue(code);
		await get('find-device').trigger('keydown', { key: 'Enter' });
		await flushPromises();
	};

	it('ticks devices, and names those not found before it is saved', async () => {
		await count(countRow('A'), countRow('B'), countRow('C'));
		await tick('A');
		await find('b');
		await click('count-save');
		expect(sent('CountLine')).toEqual([]);
		expect(text('count-missing')).toContain('1 not found: C.');
		await click('count-save');
		expect(sent('CountLine')).toMatchObject([
			{
				countId: 'c1',
				rows: [
					{ lotId: 'lot-A', expiresOn: null, quantity: '1' },
					{
						lotId: 'lot-B',
						expiresOn: '2027-01-01',
						openedOn: null,
						quantity: '1',
					},
					{ lotId: 'lot-C', quantity: '0' },
				],
			},
		]);
		expect(text('count-saved')).toBe(t('devices.countSaved'));
	});

	it('asks again when others are missing than were named', async () => {
		await count(countRow('A'), countRow('B'));
		await tick('A');
		await click('count-save');
		state.answers.CountSession = () =>
			session([countRow('A'), countRow('B'), countRow('D')]);
		await queryClient.invalidateQueries({ queryKey: ['counts'] });
		await flushPromises();
		await click('count-save');
		expect(sent('CountLine')).toEqual([]);
		expect(text('count-missing')).toContain('2 not found: B, D.');
	});

	it('is not handed in with ticks that were not saved', async () => {
		await count(countRow('A'), countRow('B'));
		state.answers.CountSession = () => {
			const s = session([countRow('A'), countRow('B')]);
			s.countSession.countedLines = 1;
			return s;
		};
		await queryClient.invalidateQueries({ queryKey: ['counts'] });
		await flushPromises();
		await tick('A');
		await click('count-submit');
		expect(text('count-unstored')).toContain('Drill');
		expect(text('count-missing')).toContain('B');
		expect(state.calls.some((c) => c.name === 'SubmitCount')).toBe(false);
	});

	it('goods without a number have to be counted too', async () => {
		await count(countRow('A'), countRow(null, '2'));
		await tick('A');
		await click('count-save');
		expect(sent('CountLine')).toEqual([]);
		expect(body.text()).toContain('without a serial number');
		await get('count-unnamed').setValue('3');
		await click('count-save');
		expect(sent('CountLine')).toMatchObject([
			{
				rows: [
					{ lotId: 'lot-A' },
					{ lotId: null, openedOn: null, quantity: '3' },
				],
			},
		]);
	});

	it('a device of another place can be moved here or counted here', async () => {
		await count(countRow('A'));
		await tick('A');
		state.answers.Devices = ({ codes }) =>
			list([
				(codes as string[])[0] === 'Y'
					? device('Y', row('Y', '1', box))
					: device('Z', 'elsewhere'),
			]);
		await find('Z');
		expect(text('device-other')).toContain(
			'Z is in a space you cannot see.'
		);
		expect(has('move-here')).toBe(false);
		await click('count-here');
		await find('Y');
		await click('move-here');
		expect(sent('Book')).toMatchObject([
			{
				type: 'move',
				lotIds: ['lot-Y'],
				locationId: 'l2',
				toLocationId: 'l1',
				quantity: '1',
			},
		]);
		expect(has('device-other')).toBe(false);
		await click('count-save');
		expect(sent('CountLine')).toMatchObject([
			{
				rows: [
					{ lotId: 'lot-A', quantity: '1' },
					{ lotId: 'lot-Z', quantity: '1' },
					{ lotId: 'lot-Y', quantity: '1' },
				],
			},
		]);
	});

	it('one that is handed out comes back here first, then it is ticked', async () => {
		await count(countRow('A'));
		const out = { id: 'a1', spaceId: 's1', person: { name: 'Jo' } };
		state.answers.Devices = () =>
			list([{ ...device('C', 'issued'), assignment: out }]);
		await find('C');
		expect(text('device-other')).toContain('C is handed out to Jo.');
		// Counted as it is, it would be left out.
		expect(has('count-here')).toBe(false);
		await click('return-issued');
		const [[, options]] = giveBack.mock.calls as [
			[object, { locationId: string; done: (to: string) => void }],
		];
		expect(options.locationId).toBe('l1');
		options.done('l1');
		await flushPromises();
		expect(has('device-other')).toBe(false);
		expect((tickOf('C').element as HTMLInputElement).checked).toBe(true);
	});

	it('one only an earlier count found is taken back when it is not ticked', async () => {
		await count(countRow('A', '1', '1'), countRow('Z', '0', '1'));
		await click('count-as-before');
		await tick('Z');
		await click('count-save');
		await click('count-save');
		expect(sent('CountLine')).toMatchObject([
			{
				rows: [
					{ lotId: 'lot-A', quantity: '1' },
					{ lotId: 'lot-Z', openedOn: null, quantity: '0' },
				],
			},
		]);
	});

	it('shows and asks for what came after the first count', async () => {
		await count(
			countRow('A', '1', '1'),
			countRow('B', '0'),
			{ ...countRow(null, '0'), expiresOn: '2027-03-01' },
			countRow(null, '2', '2')
		);
		await tick('A');
		const [first, second] = all('count-unnamed');
		await second!.setValue('2');
		await click('count-save');
		// The later goods first, then the later device.
		expect(sent('CountLine')).toEqual([]);
		expect(body.text()).toContain('03/01/2027');
		await first!.setValue('4');
		await click('count-save');
		expect(text('count-missing')).toContain('1 not found: B.');
		await click('count-save');
		expect(sent('CountLine')).toMatchObject([
			{
				rows: [
					{ lotId: 'lot-A', quantity: '1' },
					{
						lotId: 'lot-B',
						expiresOn: '2027-01-01',
						openedOn: null,
						quantity: '0',
					},
					{ lotId: null, expiresOn: '2027-03-01', quantity: '4' },
					{ lotId: null, expiresOn: null, quantity: '2' },
				],
			},
		]);
	});

	it('a device opened after the first count is listed once', async () => {
		const opened = { ...countRow('A', '0'), openedOn: '2026-12-02' };
		const rows = [countRow('A', '1', '1'), opened, countRow('C', '1', '1')];
		await count(...rows);
		expect(all('device-tick')).toHaveLength(2);
		await click('count-as-before');
		expect(body.text()).toContain(t('devices.ticked', { n: 2, all: 2 }));
		await click('count-save');
		const of = (openedOn: string | null, quantity: string) => ({
			lotId: 'lot-A',
			expiresOn: null,
			openedOn,
			quantity,
		});
		// Where it lies now, and no longer where it was counted.
		const c = { ...of(null, '1'), lotId: 'lot-C' };
		expect(sent('CountLine')).toMatchObject([
			{ rows: [of('2026-12-02', '1'), of(null, '0'), c] },
		]);
		await tick('C');
		await click('count-save');
		expect(text('count-missing')).toContain('1 not found: A.');
		await click('count-save');
		expect(sent('CountLine')[1]).toMatchObject({
			rows: [of('2026-12-02', '0'), of(null, '0'), c],
		});
	});

	it('asks before the page is left with ticks that are not saved', async () => {
		state.answers.CountSession = () => session([countRow('A')]);
		state.answers.CountLine = () => ({ countLine: { id: 'x' } });
		const { router } = await open(
			RouterView,
			{},
			'manager',
			'/s/s1/counts/c1'
		);
		const unload = () => {
			const event = new Event('beforeunload', { cancelable: true });
			window.dispatchEvent(event);
			return event.defaultPrevented;
		};
		expect(unload()).toBe(false);
		await tick('A');
		expect(unload()).toBe(true);
		await router.push('/s/s1');
		expect(confirm).toHaveBeenCalledOnce();
		expect(router.currentRoute.value.name).toBe('space-count');
		await click('count-save');
		expect(unload()).toBe(false);
		await router.push('/s/s1');
		expect(confirm).toHaveBeenCalledOnce();
		expect(router.currentRoute.value.name).toBe('space');
	});

	it('asks before going from one count straight to another', async () => {
		state.answers.CountSession = () => session([countRow('A')]);
		const { router } = await open(
			RouterView,
			{},
			'manager',
			'/s/s1/counts/c1'
		);
		await tick('A');
		// Another query is the same count.
		await router.push('/s/s1/counts/c1?x=1');
		expect(confirm).not.toHaveBeenCalled();
		await router.push('/s/s1/counts/c2');
		expect(confirm).toHaveBeenCalledOnce();
		expect(router.currentRoute.value.params.countId).toBe('c1');
	});

	it('a cancelled count does not ask for its ticks', async () => {
		state.answers.CountSession = () => session([countRow('A')]);
		state.answers.CancelCount = () => ({ cancelCount: { id: 'c1' } });
		const { router } = await open(
			RouterView,
			{},
			'manager',
			'/s/s1/counts/c1'
		);
		await tick('A');
		vi.mocked(confirm).mockResolvedValueOnce(true);
		await click('count-cancel');
		expect(confirm).toHaveBeenCalledOnce();
		expect(router.currentRoute.value.name).toBe('space-counts');
	});

	it('keeps the ticks when the stock changed meanwhile', async () => {
		await count(countRow('A'), countRow('B'));
		await tick('A');
		await tick('B');
		state.error = { code: 'VALIDATION', reason: 'LOT_ROWS' };
		await click('count-save');
		expect(body.text()).toContain(t('counts.changed'));
		await click('count-save');
		expect(sent('CountLine')).toHaveLength(2);
		expect(sent('CountLine')[1]).toMatchObject({
			rows: [{ quantity: '1' }, { quantity: '1' }],
		});
	});
});

it('a product added to a count asks for the device', async () => {
	state.answers.Products = () => ({ products: [drill] });
	state.answers.Devices = () =>
		list([device('A', row('A', '1', box)), device('G', 'gone')]);
	state.answers.CountLine = () => ({ countLine: { id: 'c1' } });
	const { wrapper } = await open(AddLineDialog, {
		spaceId: 's1',
		countId: 'c1',
		locations: [places[0]],
		listed: [],
		units: false,
	});
	await get('add-search').setValue('Dri');
	await vi.waitFor(() => expect(body.text()).toContain('Drill'));
	wrapper.findComponent(PickList).vm.$emit('pick', 'p1');
	await flushPromises();
	expect(tidy(get('add-device').text())).toContain('A, Box');
	expect(get('add-submit').attributes('disabled')).toBeDefined();
	await get('add-device').setValue('lot-A');
	expect(has('add-quantity')).toBe(false);
	await submit('add-submit');
	expect(sent('CountLine')[0]).toMatchObject({
		locationId: 'l1',
		rows: [{ lotId: 'lot-A', quantity: '1' }],
	});
	expect(wrapper.emitted('done')).toBeTruthy();
});

describe('the serial numbers of a product', () => {
	const unnamed = { ...row(null, '3'), product: undefined };
	const show = (role = 'manager', product: object = drill) =>
		open(ProductDevices, { product }, role);

	beforeEach(() => {
		state.answers.Devices = () =>
			list(
				[
					device('A', row('A')),
					device('V', { ...row('V'), spaceId: 's2', location: box }),
					device('H', 'elsewhere'),
					device('G', 'gone'),
				],
				{
					total: '6',
					available: '5',
					elsewhere: true,
					unnamed: [unnamed],
				}
			);
	});

	it('shows the figures and where each one is', async () => {
		const { wrapper } = await show('viewer');
		expect(text('figures')).toBe('Total6 pcsAvailable5 pcs');
		const rows = wrapper.findAll('tbody tr').map((r) => tidy(r.text()));
		expect(rows[0]).toMatch(/^A ?Hall \/ Shelf 1 ?available/);
		expect(rows[1]).toMatch(/^V ?Van \/ Box ?available/);
		expect(rows[2]).toMatch(/^H ?in another space ?elsewhere/);
		expect(rows[3]).toMatch(/^G ?– ?not in stock/);
		expect(has('devices-elsewhere')).toBe(true);
		expect(text('unnamed')).toContain('without a serial number: 3 pcs');
		// Viewers read.
		expect(has('name-devices')).toBe(false);
		expect(has('add-device-form')).toBe(false);
	});

	it('takes a new device in as a receipt of one', async () => {
		await show('member');
		await get('new-serial').setValue(' N1 ');
		await get('add-device-form').trigger('submit');
		expect(sent('Book')).toEqual([]);
		expect(text('add-error')).toBe(t('devices.chooseLocation'));
		await get('new-serial-location').setValue('l1');
		state.error = {
			code: 'VALIDATION',
			reason: 'SERIAL_IN_STOCK',
			codes: ['A'],
		};
		await get('add-device-form').trigger('submit');
		await flushPromises();
		expect(text('add-error')).toContain('A (Hall / Shelf 1)');
		expect(values('new-serial')).toEqual([' N1 ']);
		await get('add-device-form').trigger('submit');
		await flushPromises();
		expect(sent('Book')).toHaveLength(2);
		expect(sent('Book')[1]).toMatchObject({
			type: 'receive',
			quantity: '1',
			lotCode: 'N1',
			locationId: 'l1',
			movementId: sent('Book')[0]!.movementId,
		});
		expect(values('new-serial')).toEqual(['']);
	});

	it('takes several numbers in the field for one as an error', async () => {
		await show('member');
		await get('new-serial').setValue('N1, N2');
		await get('new-serial-location').setValue('l1');
		await get('add-device-form').trigger('submit');
		await flushPromises();
		expect(sent('Book')).toEqual([]);
		expect(text('add-error')).toBe(t('devices.more', { n: 2, all: 1 }));
	});

	it('gives at most 200 numbers at once, each of at most 64 signs', async () => {
		const devices = state.answers.Devices!;
		state.answers.Devices = (vars) => {
			const answer = devices(vars) as ReturnType<typeof list>;
			answer.devices.unnamed = [{ ...unnamed, quantity: '300' }] as never;
			return answer;
		};
		await show();
		await click('name-devices');
		const paste = async (codes: string[]) => {
			const event = new Event('paste', {
				cancelable: true,
				bubbles: true,
			});
			Object.assign(event, {
				clipboardData: { getData: () => codes.join('\n') },
			});
			all('serial').at(0)!.element.dispatchEvent(event);
			await flushPromises();
		};
		await paste(Array.from({ length: 201 }, (_, i) => `N${i}`));
		await submit('name-submit');
		expect(sent('Book')).toEqual([]);
		expect(body.text()).toContain(t('devices.tooMany', { max: 200 }));
	});

	it('gives no number of more than 64 signs', async () => {
		await show();
		await click('name-devices');
		await all('serial').at(0)!.setValue('N'.repeat(65));
		await submit('name-submit');
		expect(sent('Book')).toEqual([]);
	});

	it('gives numbers typed into one field one by one', async () => {
		await show();
		await click('name-devices');
		await all('serial').at(0)!.setValue('N1, N2');
		await submit('name-submit');
		expect(sent('Book')).toMatchObject([
			{ quantity: '2', lotCodes: ['N1', 'N2'] },
		]);
	});

	it('gives numbers to goods without one, as many as are entered', async () => {
		await show();
		await click('name-devices');
		await submit('name-submit');
		expect(sent('Book')).toEqual([]);
		expect(serials()).toHaveLength(3);
		await all('serial').at(0)!.setValue('N1');
		await all('serial').at(2)!.setValue('N2');
		state.error = { code: 'VALIDATION', reason: 'NOT_ENOUGH' };
		await submit('name-submit');
		expect(body.text()).toContain(t('devices.fewer'));
		expect(serials()).toEqual(['N1', '', 'N2']);
		await submit('name-submit');
		const [first, second] = sent('Book');
		expect(second).toEqual(first);
		expect(second).toMatchObject({
			type: 'identify',
			stockItemId: 'row-null',
			quantity: '2',
			lotCodes: ['N1', 'N2'],
		});
	});

	it('numbers that are handed out come back and are not given again', async () => {
		await show();
		await click('name-devices');
		for (const [i, code] of ['A', 'B', 'N'].entries())
			await all('serial').at(i)!.setValue(code);
		handedOut('A', 'B');
		await submit('name-submit');
		await bothComeBack(() =>
			expect(serials().filter(Boolean)).toEqual(['B', 'N'])
		);
		expect(serials().filter(Boolean)).toEqual(['N']);
	});

	it.each([
		[['serials'], 'serial', 0, true],
		[['serials'], 'none', 1, true],
		[['serials'], 'none', 0, false],
		[[], 'serial', 1, false],
	])(
		'modules %j, tracking %s and %i devices: tab %s',
		async (on, tracking, known, tab) => {
			modules = on;
			state.answers.Catalog = () => ({ products: [] });
			state.answers.CatalogProduct = () => ({
				product: { ...drill, tracking },
			});
			state.answers.Space = () => ({
				space: { owner: { kind: 'user', id: 'u' } },
			});
			state.answers.Devices = () =>
				list(known ? [device('A', row('A'))] : []);
			await open(CatalogView, { productId: 'p1', view: 'serials' });
			await flushPromises();
			expect(has('view-serials')).toBe(tab);
			expect(has('figures')).toBe(tab);
			// The form is out of sight beside the serial numbers.
			expect(
				(get('product-data').element as HTMLElement).style.display
			).toBe(tab ? 'none' : '');
		}
	);
});

describe('the page of a device', () => {
	const step = (
		quantity: string,
		type: string,
		more: object = {}
	): object => ({
		quantity,
		movement: {
			id: `m${type}${quantity}`,
			spaceId: 's1',
			type,
			quantity,
			note: null,
			occurredAt: '2026-12-01T10:00:00Z',
			countSessionId: null,
			user: { id: 'u', name: 'Ann' },
			fromLocation: null,
			toLocation: shelf,
			...more,
		},
	});
	const show = (
		where: Where,
		role = 'manager',
		steps: object[] = [],
		supplier: object | null = null
	) => {
		state.answers.Device = () => ({
			device: { ...device('A', where), product: drill },
		});
		state.answers.LotTrace = () => ({
			lotTrace: {
				lot: { ...lotOf('A'), supplier },
				product: drill,
				spaces: [{ id: 's1', name: 'Store' }],
				elsewhere: false,
				received: '1',
				corrected: '0',
				used: '0',
				inStock: '1',
				steps,
				places: [],
				uses: [],
			},
		});
		return open(DeviceView, {}, role, '/s/s1/devices/lot-A');
	};

	it('tells what happened to it', async () => {
		const { wrapper } = await show(row('A'), 'member', [
			step('1', 'receive'),
			step('0', 'move', {
				fromLocation: shelf,
				toLocation: box,
				note: 'For the site',
			}),
			step('-1', 'consume', { fromLocation: box, toLocation: null }),
			step('1', 'receive'),
			step('-1', 'adjust', { countSessionId: 'c' }),
			step('1', 'adjust', { quantity: '0' }),
			// Counted by hand, and it was there.
			step('0', 'adjust'),
			step('1', 'open'),
		]);
		const way = tidy(get('way').text());
		const titles = [
			'in',
			'move',
			'out',
			'back',
			'missing',
			'identify',
			'counted',
			'open',
		].map((k) => t(`devices.steps.${k}`));
		let from = 0;
		for (const title of titles) {
			from = way.indexOf(title, from);
			expect(from, title).toBeGreaterThan(-1);
			from += title.length;
		}
		expect(way).toContain('Shelf 1 to Box, Ann, „For the site“');
		expect(text('device-place')).toContain('Hall / Shelf 1');
		expect(text('device-first')).toContain('12/01/2026');
		await click('device-consume');
		expect(book).toHaveBeenCalledWith(
			'consume',
			expect.objectContaining({ id: 'row-A' })
		);
		// Numbers are corrected by managers.
		expect(has('device-rename')).toBe(false);
		expect(
			wrapper.find('[data-testid="device-back"]').attributes('href')
		).toBe('/s/s1/catalog?product=p1&view=serials');
	});

	it('says the day of the first receipt as it was here', async () => {
		vi.stubEnv('TZ', 'Europe/Berlin');
		try {
			await show(row('A'), 'viewer', [
				step('1', 'receive', { occurredAt: '2026-11-30T23:30:00Z' }),
			]);
			expect(text('device-first')).toContain('12/01/2026');
		} finally {
			vi.unstubAllEnvs();
		}
	});

	it('a number is corrected to one number', async () => {
		await show(row('A'));
		await click('device-rename');
		await get('rename-code').setValue('A2, A3');
		await submit('rename-submit');
		expect(state.calls.some((c) => c.name === 'RenameDevice')).toBe(false);
		expect(body.text()).toContain(t('devices.more', { n: 2, all: 1 }));
	});

	it.each(['gone', 'elsewhere'] as const)(
		'%s: says so and books nothing',
		async (where) => {
			await show(where);
			expect(text('device-not-here')).toBe(
				t(`devices.statusText.${where}`)
			);
			expect(has('device-consume')).toBe(false);
		}
	);

	it('prints its label', async () => {
		URL.createObjectURL = vi.fn(() => 'blob:x');
		URL.revokeObjectURL = vi.fn();
		await show(row('A'));
		await click('device-label');
		await vi.waitFor(() =>
			expect(body.findAll('[role="menuitem"]')).toHaveLength(2)
		);
		(body.find('[role="menuitem"]').element as HTMLElement).click();
		await flushPromises();
		expect(vi.mocked(labelsPdf)).toHaveBeenCalledWith(
			's1',
			expect.objectContaining({ kind: 'device', format: 'a4' })
		);
	});

	it('viewers only read', async () => {
		await show(row('A'), 'viewer');
		expect(has('device-consume')).toBe(false);
		expect(has('device-rename')).toBe(false);
	});

	it.each([
		['manager', ['orders'], null, 'No supplier', true],
		['manager', ['orders'], 'Nord', 'Nord', true],
		['manager', [], 'Nord', 'Nord', false],
		['member', ['orders'], 'Nord', 'Nord', false],
		['member', ['orders'], null, null, false],
	] as const)(
		'%s, modules %j, supplier %s: shows %s, to correct: %s',
		async (role, on, name, shown, edit) => {
			modules = [...on];
			await show(row('A'), role, [], name && { id: 'n', name });
			expect(has('device-supplier')).toBe(!!shown);
			if (shown) expect(text('device-supplier')).toContain(shown);
			expect(has('lot-supplier-edit')).toBe(edit);
		}
	);

	it('one the person may not see tells nothing', async () => {
		state.answers.Device = () =>
			Object.assign(new Error('x'), { code: 'NOT_FOUND' });
		await open(DeviceView, {}, 'viewer', '/s/s1/devices/lot-A');
		expect(text('device-error')).toBe(t('devices.hidden'));
	});

	it('a manager corrects the number', async () => {
		await show(row('A'));
		state.answers.RenameDevice = () => ({
			renameDevice: { lot: { id: 'lot-A', code: 'A2' } },
		});
		await click('device-rename');
		await get('rename-code').setValue('A2');
		state.error = { code: 'VALIDATION', reason: 'SERIAL_TAKEN' };
		await submit('rename-submit');
		expect(body.text()).toContain(t('errors.reasons.SERIAL_TAKEN'));
		expect(values('rename-code')).toEqual(['A2']);
		await submit('rename-submit');
		expect(state.calls.at(-1)).toBeDefined();
		expect(
			state.calls.filter((c) => c.name === 'RenameDevice').at(-1)!.vars
		).toEqual({ spaceId: 's1', lotId: 'lot-A', code: 'A2' });
	});
});

describe('checking off a tracked product of the shopping list', () => {
	const check = async (tracking: string, props: object = {}) => {
		state.answers.ShoppingList = () => ({
			shoppingList: [
				{
					id: 'i1',
					name: 'Drill',
					quantity: '2',
					note: null,
					unit: null,
					source: 'manual',
					onHand: null,
					minQuantity: null,
					checkedAt: null,
					revision: 1,
					product: { ...drill, tracking },
				},
			],
		});
		state.answers.CheckShoppingItem = () => ({
			checkShoppingItem: { id: 'i1' },
		});
		await open(ShoppingList, {
			spaceId: 's1',
			role: 'member',
			locations: places,
			serials: true,
			batches: true,
			...props,
		});
		await click('check-off');
		await get('check-location').setValue('l1');
	};
	const finish = async () => {
		await get('check-form').trigger('submit');
		await flushPromises();
	};
	const receipts = () =>
		sent('CheckShoppingItem').map((i) => i.receive as Vars);

	it('asks for the serial numbers', async () => {
		await check('serial');
		await finish();
		expect(receipts()).toEqual([]);
		expect(text('serials-error')).toBe(t('devices.missing', 2));
		await all('serial').at(0)!.setValue('A');
		await all('serial').at(1)!.setValue('B');
		state.error = {
			code: 'VALIDATION',
			reason: 'SERIAL_IN_STOCK',
			codes: ['A'],
		};
		await finish();
		expect(serials()).toEqual(['A', 'B']);
		expect(has('drop-taken')).toBe(true);
		await finish();
		expect(receipts()[1]).toEqual(receipts()[0]);
		expect(receipts()[1]).toMatchObject({
			quantity: '2',
			lotCodes: ['A', 'B'],
		});
	});

	it('numbers that are handed out come back and leave the receipt', async () => {
		await check('serial');
		await all('serial').at(0)!.setValue('A');
		await all('serial').at(1)!.setValue('B');
		handedOut('A', 'B');
		await finish();
		await bothComeBack(() => expect(serials()).toEqual(['B']));
	});

	it('asks for the batch', async () => {
		await check('batch');
		await finish();
		expect(receipts()).toEqual([]);
		expect(body.text()).toContain(t('lots.codeMissing'));
	});

	it.each(['batch', 'serial'])('or takes it without (%s)', async (kind) => {
		await check(kind);
		await get('leave-out').trigger('click');
		await flushPromises();
		await finish();
		expect(receipts()).toHaveLength(1);
		expect(receipts()[0]).not.toHaveProperty('lotCode');
		expect(receipts()[0]).not.toHaveProperty('lotCodes');
	});

	it('an untracked product is not asked anything', async () => {
		await check('none');
		expect(has('leave-out')).toBe(false);
		await finish();
		expect(receipts()).toHaveLength(1);
	});
});

it('the stock search also finds devices that are not in the list', async () => {
	state.answers.Stock = () => ({ stock: [row('SN 1')] });
	state.answers.Devices = () =>
		list([device('SN 1', row('SN 1')), device('SN 12', 'gone')]);
	await open(StockList, {
		spaceId: 's1',
		locationId: null,
		role: 'member',
		expiry: false,
		serials: true,
		spaceName: 'Store',
		locations: places,
	});
	await get('search').setValue('SN 1');
	await vi.waitFor(() => expect(has('other-devices')).toBe(true));
	expect(text('other-devices')).toContain('SN 12Drill, not in stock');
	expect(text('other-devices')).not.toContain('Shelf');
	expect(get('row-lot').attributes('href')).toBe('/s/s1/devices/lot-SN%201');
});
