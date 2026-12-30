import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { clearSession, setAccount, setToken } from './auth';
import { inDays } from './booking';
import { setServerUrl } from './config';
import { keepSpace, openCopy, writePages, type CopyProduct } from './copy';
import { queueState } from './queue';
import {
	bookScanList,
	changeLine,
	nameLine,
	removeLine,
	scanInto,
	scanList,
	scannedCount,
	setScanPlace,
	step,
} from './scanList';
import { SCAN_KEY, storage } from './storage';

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
const space = { modules: ['units'], myRole: 'member', readOnlyReason: null };
const shelf = { id: 'l1', name: 'l1' };
/// What the server answers to `lookupCode`.
let lookup: () => Promise<object>;

const scan = (content: string, online = true) =>
	scanInto('s1', space, content, online);
const lines = () =>
	scanList('s1').lines.map((l) => [
		l.product?.name ?? l.code,
		l.unit?.name ?? null,
		l.quantity,
	]);

beforeEach(async () => {
	setServerUrl(OWN);
	await setToken('t');
	setAccount('a');
	openCopy(null);
	openCopy('a');
	keepSpace('s1');
	writePages('s1', [
		{
			cursor: 'c',
			hasMore: false,
			reload: false,
			products: [milk],
			locations: [place('l1', 'aaaaaaaaaa'), place('l2', 'bbbbbbbbbb')],
			stockItems: [],
			settings: [],
			deletedProductIds: [],
			deletedLocationIds: [],
		},
	]);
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
	await scanInto('s1', { ...space, modules: [] }, '99', true);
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

it('an unknown code waits for a name and counts meanwhile, also twice at once', async () => {
	setScanPlace('s1', shelf);
	await Promise.all([scan('77'), scan('77'), scan('77')]);
	expect(lines()).toEqual([['77', null, 3]]);
	expect(bookScanList('s1', 'de')).toBe(0);
	expect(queueState().pending).toEqual([]);
	const [line] = scanList('s1').lines;
	nameLine('s1', line!.id, { id: 'p2', name: 'Brot', baseUnit: 'Stück' });
	await scan('77');
	expect(lines()).toEqual([['Brot', null, 4]]);
	expect(bookScanList('s1', 'de')).toBe(1);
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
	expect(bookScanList('s1', 'de')).toBe(0);
	setScanPlace('s1', shelf);
	const before = scanList('s1');
	expect(bookScanList('s1', 'de')).toBe(2);
	expect(bookScanList('s1', 'de')).toBe(0);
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
	// Killed between the queue and the list: the same ids book nothing more.
	storage.setItemSync(
		SCAN_KEY,
		JSON.stringify({ owner: `a|${OWN}`, lists: [['s1', before]] })
	);
	expect(bookScanList('s1', 'de')).toBe(2);
	expect(queueState().pending).toHaveLength(2);
});

it('all or none: a full disk leaves the list and the queue as they were', async () => {
	await scan('11');
	await scan('99');
	setScanPlace('s1', shelf);
	const full = vi.spyOn(storage, 'setItemSync').mockImplementation(() => {
		throw new Error('disk full');
	});
	expect(() => bookScanList('s1', 'de')).toThrow();
	full.mockRestore();
	expect(queueState().pending).toEqual([]);
	expect(lines()).toHaveLength(2);
	expect(bookScanList('s1', 'de')).toBe(2);
});

it('is on the device after a restart; a damaged one counts as none', async () => {
	await scan('11');
	const saved = storage.getItemSync(SCAN_KEY)!;
	vi.resetModules();
	const again = await import('./scanList');
	const auth = await import('./auth');
	await auth.loadSession();
	expect(again.scanList('s1').lines).toMatchObject([
		{ product: { name: 'Milch' }, quantity: 1 },
	]);
	for (const bad of ['{', '{"owner":1}', 'null']) {
		storage.setItemSync(SCAN_KEY, bad);
		expect(again.scanList('s1').lines).toEqual([]);
	}
	expect(saved).toContain('Milch');
});

it('belongs to the account and the server, and goes with a sign-out', async () => {
	await scan('11');
	expect(scannedCount()).toBe(1);
	setServerUrl('https://other.example.com');
	expect(scanList('s1').lines).toEqual([]);
	setServerUrl(OWN);
	expect(scannedCount()).toBe(1);
	setAccount('a');
	expect(scannedCount()).toBe(1);
	setAccount('b');
	expect(storage.getItemSync(SCAN_KEY)).toBeNull();
	setAccount('a');
	await scan('11');
	await clearSession();
	expect(storage.getItemSync(SCAN_KEY)).toBeNull();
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
