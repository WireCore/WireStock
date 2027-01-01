import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSession, scanKey, setAccount, setToken, signOut } from './auth';
import { inDays } from './booking';
import { setServerUrl } from './config';
import { keepSpace, openCopy, writePages, type CopyProduct } from './copy';
import type { Changes } from './copySync';
import { queueState } from './queue';
import {
	bookScanList,
	changeLine,
	checkLines,
	finishBookings,
	isReady,
	nameIfKnown,
	nameLine,
	removeLine,
	scanInto,
	scanList,
	scannedCount,
	setScanPlace,
	step,
} from './scanList';
import { storage } from './storage';
import { EMPTY_PAGE } from './test-data';

vi.mock('react-native', () => ({ AppState: {} }));

const OWN = 'https://stock.example.com';
const box = { id: 'u1', name: 'Karton', factor: '12', codes: ['99'] };
const milk: CopyProduct = {
	id: 'p1',
	name: 'Milch',
	category: null,
	tags: [],
	baseUnit: 'l',
	manufacturer: null,
	manufacturerNumber: null,
	shelfLifeDays: 7,
	openedLifeDays: null,
	codes: ['11', '99'],
	units: [box],
	imageUrl: null,
	labelCode: 'abcdefgh23',
	wcpdProductId: null,
	tracking: 'none',
	customFields: [],
	revision: 1,
};
const place = (id: string, labelCode: string) => ({
	id,
	name: id,
	type: 'shelf' as const,
	movable: false,
	imageUrl: null,
	labelCode,
	revision: 1,
	parent: null,
});
const bread = { id: 'p2', name: 'Brot', baseUnit: 'Stück' };
const space = { modules: ['units'], myRole: 'member', readOnlyReason: null };
const shelf = { id: 'l1', name: 'l1' };
/// What the server answers to `lookupCode`.
let lookup: () => Promise<object>;

const scan = (content: string, online = true) =>
	scanInto('s1', space, content, online, 'qr');
const book = (online = false) => bookScanList('s1', 'de', online);
const lines = () =>
	scanList('s1').lines.map((l) => [
		l.product?.name ?? l.code,
		l.unit?.name ?? null,
		l.quantity,
	]);

/// A page of changes for the copy.
const keep = (more: Partial<Changes>) =>
	writePages('s1', [
		{
			...EMPTY_PAGE,
			...more,
		},
	]);

beforeEach(async () => {
	setServerUrl(OWN);
	await setToken('t');
	setAccount('a');
	openCopy(null);
	openCopy('a');
	keepSpace('s1');
	keep({
		products: [milk],
		locations: [place('l1', 'aaaaaaaaaa'), place('l2', 'bbbbbbbbbb')],
	});
	lookup = async () => ({
		existsInCatalog: false,
		product: null,
		unit: null,
		suggestion: null,
	});
	vi.stubGlobal(
		'fetch',
		vi.fn(async () =>
			Response.json({ data: { lookupCode: await lookup() } })
		)
	);
});
afterEach(() => vi.unstubAllGlobals());

it('counts the same code up, a pack as one pack of its own line', async () => {
	await scan('11');
	await scan('11');
	await scan('99');
	await scan('99');
	await scan('11', false);
	expect(lines()).toEqual([
		['Milch', 'Karton', 2],
		['Milch', null, 3],
	]);
	expect(scanList('s1').lines[0]!.expiresOn).toBe(inDays(7));
	expect(fetch).not.toHaveBeenCalled();
	// The label of the product is one in the base unit.
	await scan(`${OWN}/q/p/abcdefgh23`);
	expect(lines()[1]).toEqual(['Milch', null, 4]);
});

it('without the module a pack counts in the base unit', async () => {
	await scanInto('s1', { ...space, modules: [] }, '99', true, 'qr');
	expect(lines()).toEqual([['Milch', null, 1]]);
});

it('a pack code opens a new line once its own was changed to another unit', async () => {
	await scan('99');
	const [line] = scanList('s1').lines;
	changeLine('s1', line!.id, { unit: undefined, quantity: 5 });
	await scan('99');
	expect(lines()).toEqual([
		['Milch', 'Karton', 1],
		['Milch', null, 5],
	]);
});

it('keeps what a late scan counted while the sheet of the line was open', async () => {
	await scan('99');
	const [line] = scanList('s1').lines;
	await scan('99');
	await scan('99');
	// The sheet opened with 1, and 5 was entered.
	changeLine(
		's1',
		line!.id,
		{ unit: line!.unit, quantity: 5, expiresOn: null },
		1
	);
	expect(lines()).toEqual([['Milch', 'Karton', 7]]);
	// Nothing came meanwhile.
	changeLine('s1', line!.id, { unit: line!.unit, quantity: 4 }, 7);
	expect(lines()).toEqual([['Milch', 'Karton', 4]]);
	// Another unit was chosen: what was scanned stays in its own.
	await scan('99');
	changeLine('s1', line!.id, { unit: undefined, quantity: 6 }, 4);
	expect(lines()).toEqual([
		['Milch', 'Karton', 1],
		['Milch', null, 6],
	]);
	await scan('99');
	expect(lines()[0]).toEqual(['Milch', 'Karton', 2]);
	const ids = scanList('s1').lines.map((l) => l.id);
	expect(new Set(ids).size).toBe(2);
});

it('an unknown code waits for a name and counts meanwhile, also twice at once', async () => {
	setScanPlace('s1', shelf);
	await Promise.all([scan('77'), scan('77'), scan('77')]);
	expect(lines()).toEqual([['77', null, 3]]);
	expect(await book()).toBe(0);
	expect(queueState().pending).toEqual([]);
	const [line] = scanList('s1').lines;
	nameLine('s1', line!.id, bread);
	keep({ products: [milk, { ...milk, ...bread, codes: ['77'], units: [] }] });
	await scan('77');
	expect(lines()).toEqual([['Brot', null, 4]]);
	expect(await book()).toBe(1);
});

it('keeps the suggestion of the product database', async () => {
	lookup = async () => ({
		existsInCatalog: false,
		product: null,
		unit: null,
		suggestion: {
			name: 'Cola',
			manufacturer: null,
			gtin: '77',
			wcpdProductId: 'w1',
		},
	});
	await scan('77');
	expect(scanList('s1').lines[0]).toMatchObject({
		product: null,
		suggestion: { name: 'Cola', wcpdProductId: 'w1' },
	});
});

it('leaves out what is hidden, offline, a link or of another server', async () => {
	expect(await scan('77', false)).toMatchObject({
		kind: 'notice',
		notice: { title: 'net.offline' },
	});
	lookup = async () => ({
		existsInCatalog: true,
		product: null,
		unit: null,
		suggestion: null,
	});
	expect(await scan('77')).toMatchObject({
		notice: { title: 'scan.hiddenTitle' },
	});
	vi.mocked(fetch).mockClear();
	for (const content of [
		'https://example.com/x',
		'https://other.example.com/q/l/aaaaaaaaaa',
	])
		expect(await scan(content)).toMatchObject({ kind: 'notice' });
	expect(fetch).not.toHaveBeenCalled();
	expect(lines()).toEqual([]);
});

it('the label of a place sets it, but not under scanned lines', async () => {
	await scan(`${OWN}/q/l/aaaaaaaaaa`);
	expect(scanList('s1').place).toEqual(shelf);
	await scan('11');
	expect(await scan(`${OWN}/q/l/bbbbbbbbbb`)).toMatchObject({
		kind: 'notice',
	});
	expect(scanList('s1').place).toEqual(shelf);
});

it('books a line each with its own id, and twice books once', async () => {
	await scan('11');
	await scan('99');
	// Without a place nothing.
	expect(await book()).toBe(0);
	setScanPlace('s1', shelf);
	const before = scanList('s1');
	expect(await book()).toBe(2);
	expect(await book()).toBe(0);
	const { pending } = queueState();
	expect(pending.map((e) => e.id)).toEqual(before.lines.map((l) => l.id));
	expect(pending[0]!.variables.input).toMatchObject({
		type: 'receive',
		productId: 'p1',
		locationId: 'l1',
		quantity: '1',
		unitId: 'u1',
		unitFactor: '12',
	});
	expect(scanList('s1')).toEqual({ place: shelf, lines: [] });
});

it('all or none: a full disk leaves the list and the queue as they were', async () => {
	await scan('11');
	await scan('99');
	setScanPlace('s1', shelf);
	const full = vi.spyOn(storage, 'setItemSync').mockImplementation(() => {
		throw new Error('disk full');
	});
	await expect(book()).rejects.toThrow('disk full');
	full.mockRestore();
	expect(queueState().pending).toEqual([]);
	expect(lines()).toHaveLength(2);
	expect(await book()).toBe(2);
});

it('is on the device after a restart; a damaged one counts as none', async () => {
	await scan('11');
	const saved = storage.getItemSync(scanKey()!)!;
	vi.resetModules();
	const again = await import('./scanList');
	const auth = await import('./auth');
	await auth.loadSession();
	expect(again.scanList('s1').lines).toMatchObject([
		{ product: { name: 'Milch' }, quantity: 1 },
	]);
	for (const bad of ['{', '{"lists":1}', 'null']) {
		storage.setItemSync(auth.scanKey()!, bad);
		expect(again.scanList('s1').lines).toEqual([]);
	}
	expect(saved).toContain('Milch');
});

it('belongs to the account and the server, and goes with a sign-out by hand', async () => {
	await scan('11');
	expect(scannedCount()).toBe(1);
	setServerUrl('https://other.example.com');
	expect(scanList('s1').lines).toEqual([]);
	setServerUrl(OWN);
	setAccount('b');
	expect(scannedCount()).toBe(0);
	await scan('99');
	setAccount('a');
	expect(lines()).toEqual([['Milch', null, 1]]);
	await signOut();
	await setToken('t');
	setAccount('a');
	expect(scannedCount()).toBe(0);
	setAccount('b');
	expect(scannedCount()).toBe(1);
});

it('an expired session keeps it for the same account', async () => {
	await scan('11');
	await clearSession();
	expect(scanList('s1').lines).toEqual([]);
	await setToken('t2');
	expect(scanList('s1').lines).toEqual([]);
	setAccount('a');
	expect(lines()).toEqual([['Milch', null, 1]]);
});

it('a lookup that ends after a change of the account adds nothing', async () => {
	let done = () => {};
	const answer = lookup;
	lookup = async () => {
		await new Promise<void>((resolve) => (done = resolve));
		return answer();
	};
	const running = scan('77');
	await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
	setAccount('b');
	await new Promise((resolve) => setTimeout(resolve));
	done();
	expect(await running).toBeNull();
	expect(scannedCount()).toBe(0);
});

it('steps by one and never to nothing; lines can go', async () => {
	expect(step(1, -1)).toBe(1);
	expect(step(1.5, -1)).toBe(0.5);
	expect(step(0.1, 1)).toBe(1.1);
	await scan('11');
	removeLine('s1', scanList('s1').lines[0]!.id);
	expect(lines()).toEqual([]);
});

it('takes a barcode with a space for a code, a text of a QR code not', async () => {
	await scanInto('s1', space, 'ART 4711', true, 'barcode');
	await scanInto('s1', space, 'ART4711', true, 'typed');
	expect(lines()).toEqual([['ART4711', null, 2]]);
	expect(await scan('ART 4712')).toMatchObject({ kind: 'notice' });
});

it('a place that was deleted does not hold the list', async () => {
	await scan(`${OWN}/q/l/aaaaaaaaaa`);
	await scan('11');
	keep({ deletedLocationIds: ['l1'] });
	await scan(`${OWN}/q/l/bbbbbbbbbb`);
	expect(scanList('s1').place).toMatchObject({ id: 'l2' });
});

describe('lines against the product as it is now', () => {
	/// What the server has of `p1`: its own row, or the one it was merged into.
	const answers = (kept: CopyProduct | null) =>
		vi.stubGlobal(
			'fetch',
			vi.fn(async (_url: string, init: RequestInit) => {
				const { query, variables } = JSON.parse(
					init.body as string
				) as { query: string; variables: { id: string } };
				if (query.includes('productChanges'))
					return Response.json({
						data: { productChanges: { product: kept } },
					});
				return Response.json(
					variables.id === kept?.id
						? { data: { product: kept } }
						: {
								errors: [
									{
										message: 'x',
										extensions: { code: 'NOT_FOUND' },
									},
								],
							}
				);
			})
		);

	it('takes over the name and the factor of a pack', async () => {
		await scan('99');
		keep({
			products: [
				{
					...milk,
					name: 'Vollmilch',
					units: [{ ...box, factor: '10' }],
				},
			],
		});
		setScanPlace('s1', shelf);
		expect(await book()).toBe(1);
		expect(queueState().pending.at(-1)!.variables.input).toMatchObject({
			unitFactor: '10',
		});
		expect(queueState().pending.at(-1)!.label).toContain('Vollmilch');
	});

	it('another base unit stops the booking until the amount was looked at', async () => {
		await scan('11');
		setScanPlace('s1', shelf);
		keep({ products: [{ ...milk, baseUnit: 'ml' }] });
		expect(await book()).toBe(0);
		const [line] = scanList('s1').lines;
		expect(line).toMatchObject({
			changedFrom: 'l',
			product: { baseUnit: 'ml' },
		});
		// Neither counting nor a second press is a look at it.
		await scan('11');
		changeLine('s1', line!.id, { quantity: 3 });
		expect(await book()).toBe(0);
		changeLine('s1', line!.id, {
			quantity: 3000,
			unit: undefined,
			expiresOn: null,
		});
		expect(await book()).toBe(1);
	});

	it('a unit changed back needs no look', async () => {
		await scan('11');
		keep({ products: [{ ...milk, baseUnit: 'ml' }] });
		await checkLines('s1', false);
		keep({ products: [milk] });
		await checkLines('s1', false);
		expect(scanList('s1').lines[0]!.changedFrom).toBeUndefined();
	});

	it('a pack that is gone needs a look as well', async () => {
		await scan('99');
		keep({ products: [{ ...milk, codes: ['11'], units: [] }] });
		await checkLines('s1', false);
		expect(scanList('s1').lines[0]).toMatchObject({
			changedFrom: 'Karton',
			code: null,
		});
		expect(scanList('s1').lines[0]!.unit).toBeUndefined();
	});

	it('a deleted product stops the booking until its line is removed', async () => {
		await scan('11');
		setScanPlace('s1', shelf);
		keep({ deletedProductIds: ['p1'] });
		answers(null);
		for (const online of [false, true]) {
			expect(await book(online)).toBe(0);
			expect(scanList('s1').lines[0]).toMatchObject({ gone: true });
		}
	});

	it('a merged one goes to the kept product, with another unit after a look', async () => {
		await scan('11');
		setScanPlace('s1', shelf);
		keep({ deletedProductIds: ['p1'] });
		const kept = { ...milk, id: 'p9', name: 'Milch 3,5 %' };
		answers({ ...kept, baseUnit: 'ml' });
		expect(await book(true)).toBe(0);
		expect(scanList('s1').lines[0]).toMatchObject({ changedFrom: 'l' });
		removeLine('s1', scanList('s1').lines[0]!.id);
		keep({ products: [milk] });
		await scan('11');
		keep({ deletedProductIds: ['p1'] });
		answers(kept);
		await checkLines('s1', true);
		expect(scanList('s1').lines[0]).toMatchObject({
			product: { id: 'p9' },
		});
		expect(scanList('s1').lines[0]!.changedFrom).toBeUndefined();
	});

	it('without a copy asks the server; without an answer the line stays', async () => {
		await scan('11');
		setScanPlace('s1', shelf);
		openCopy(null);
		answers({ ...milk, baseUnit: 'ml' });
		await checkLines('s1', true);
		expect(scanList('s1').lines[0]!.changedFrom).toBe('l');
		removeLine('s1', scanList('s1').lines[0]!.id);
		openCopy('a');
		keepSpace('s1');
		keep({ products: [milk] });
		await scan('11');
		openCopy(null);
		vi.stubGlobal('fetch', async () => {
			throw new TypeError('Network failed');
		});
		expect(await book(true)).toBe(1);
	});
});

describe('killed between the queue and the list', () => {
	it('finishes with the same requests, and new scans are on their own', async () => {
		await scan('11');
		setScanPlace('s1', shelf);
		const write = storage.setItemSync.bind(storage);
		let writes = 0;
		// The list with what goes out, the queue, then nothing more.
		const killed = vi
			.spyOn(storage, 'setItemSync')
			.mockImplementation((key, value) => {
				if (key === scanKey() && ++writes > 1)
					throw new Error('killed');
				write(key, value);
			});
		expect(await book()).toBe(1);
		killed.mockRestore();
		const [sent] = queueState().pending;
		expect(lines()).toEqual([]);
		await scan('11');
		// Sent meanwhile: the same request again is a replay for the server.
		storage.removeItemSync('wirestock.queue');
		vi.useFakeTimers({ now: Date.now() + 60_000, toFake: ['Date'] });
		finishBookings('de');
		finishBookings('de');
		vi.useRealTimers();
		expect(queueState().pending.map((e) => [e.id, e.variables])).toEqual([
			[sent!.id, sent!.variables],
		]);
		expect(lines()).toEqual([['Milch', null, 1]]);
	});

	it('a queue that cannot be written gives the list back', async () => {
		await scan('11');
		setScanPlace('s1', shelf);
		const write = storage.setItemSync.bind(storage);
		const full = vi
			.spyOn(storage, 'setItemSync')
			.mockImplementation((key, value) => {
				if (key === 'wirestock.queue') throw new Error('disk full');
				write(key, value);
			});
		await expect(book()).rejects.toThrow('disk full');
		full.mockRestore();
		expect(lines()).toEqual([['Milch', null, 1]]);
		expect(await book()).toBe(1);
	});
});

describe('naming a line', () => {
	it('takes the product that has the code by now, without counting', async () => {
		await scan('77');
		await nameIfKnown('s1', space, scanList('s1').lines[0]!, true);
		expect(lines()).toEqual([['77', null, 1]]);
		keep({ products: [{ ...milk, codes: ['11', '99', '77'] }] });
		await nameIfKnown('s1', space, scanList('s1').lines[0]!, true);
		expect(lines()).toEqual([['Milch', null, 1]]);
		await scan('77');
		expect(lines()).toEqual([['Milch', null, 2]]);
	});

	it('a code left out of the new product stands for it no longer', async () => {
		await scan('77');
		nameLine('s1', scanList('s1').lines[0]!.id, {
			...bread,
			codes: ['78'],
		});
		await scan('77');
		expect(lines()).toEqual([
			['77', null, 1],
			['Brot', null, 1],
		]);
	});
});

it('a line with a batch takes no further scans, the next pack may be of another', async () => {
	setScanPlace('s1', shelf);
	await scan('99');
	const [first] = scanList('s1').lines;
	await scan('99');
	// The sheet opened with 1; what came since is of no known batch.
	changeLine(
		's1',
		first!.id,
		{ quantity: 1, expiresOn: '2031-01-10', lotCode: 'L1' },
		1
	);
	expect(
		scanList('s1').lines.map((l) => [l.lotCode, l.quantity, l.expiresOn])
	).toEqual([
		[undefined, 1, inDays(7)],
		['L1', 1, '2031-01-10'],
	]);
	await scan('99');
	expect(lines().map(([, , n]) => n)).toEqual([2, 1]);
	changeLine('s1', scanList('s1').lines[0]!.id, { lotCode: 'L2' });
	// All have one now, also without a network.
	await scan('99', false);
	expect(scanList('s1').lines).toMatchObject([
		{ quantity: 1, code: '99', unit: box, expiresOn: inDays(7) },
		{ quantity: 2, lotCode: 'L2' },
		{ quantity: 1, lotCode: 'L1' },
	]);
	expect(scanList('s1').lines[0]!.lotCode).toBeUndefined();
	expect(await book()).toBe(3);
	const sent = [...queueState().pending, ...queueState().failed]
		.slice(-3)
		.map((e) => (e.variables.input as { lotCode?: string }).lotCode);
	expect(sent).toEqual([undefined, 'L2', 'L1']);
});

describe('devices', () => {
	const drill = {
		...milk,
		id: 'p3',
		name: 'Bohrmaschine',
		baseUnit: 'Stück',
		codes: ['33'],
		units: [],
		labelCode: null,
		shelfLifeDays: null,
		tracking: 'serial' as const,
	};
	const serial = { ...space, modules: ['serials'] };
	const number = (id: string, code: string) => ({
		id,
		productId: 'p3',
		kind: 'serial' as const,
		code,
		expiresOn: null,
	});
	const scan = (content: string, online = false) =>
		scanInto('s1', serial, content, online, 'qr');
	const [line] = [() => scanList('s1').lines[0]!];
	beforeEach(() => {
		keep({
			products: [drill],
			lots: [number('d1', 'SN 1'), number('d2', 'SN-2')],
			stockItems: [
				{
					id: 'r1',
					expiresOn: null,
					openedOn: null,
					quantity: '1',
					needsReview: false,
					updatedAt: '2031-01-10T08:00:00.000Z',
					lotId: 'd1',
					product: { id: 'p3' },
					location: { id: 'l1' },
				},
			],
		});
		setScanPlace('s1', shelf);
	});

	it('wants a number for each scanned piece before it is booked', async () => {
		await scan('33');
		await scan('33');
		expect(line()).toMatchObject({ quantity: 2, serials: [] });
		expect(await book()).toBe(0);
		changeLine('s1', line().id, { serials: ['A'] }, 2);
		expect(isReady(line())).toBe(false);
		changeLine('s1', line().id, { serials: ['A', 'B'] }, 2);
		expect(await book()).toBe(1);
		expect(queueState().pending.at(-1)!.variables.input).toMatchObject({
			lotCodes: ['A', 'B'],
			quantity: '2',
		});
	});

	it('or goes without numbers when somebody says so', async () => {
		await scan('33');
		changeLine('s1', line().id, { serials: undefined }, 1);
		expect(await book()).toBe(1);
		expect(queueState().pending.at(-1)!.variables.input).not.toHaveProperty(
			'lotCodes'
		);
	});

	it('with the module off it is an amount as before', async () => {
		await scanInto('s1', space, '33', false, 'qr');
		expect(line().serials).toBeUndefined();
		expect(isReady(line())).toBe(true);
	});

	it('the number of a device that is here is no receipt, it leads to the device', async () => {
		expect(await scan('SN 1')).toMatchObject({
			kind: 'notice',
			notice: {
				device: 'd1',
				text: expect.stringContaining('SN 1') as string,
			},
		});
		expect(scanList('s1').lines).toEqual([]);
	});

	it('that of one that is gone comes in again under its number, once', async () => {
		await scan('sn-2');
		expect(line()).toMatchObject({
			product: { id: 'p3' },
			quantity: 1,
			serials: ['SN-2'],
		});
		expect(await scan('SN-2')).toMatchObject({ kind: 'notice' });
		expect(line().serials).toEqual(['SN-2']);
		// It fills a piece that was scanned by the code of the product.
		keep({ lots: [number('d4', 'SN-4')] });
		await scan('33');
		await scan('SN-4');
		expect(line()).toMatchObject({
			quantity: 2,
			serials: ['SN-2', 'SN-4'],
		});
	});
});
