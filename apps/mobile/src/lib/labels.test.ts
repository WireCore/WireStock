import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setAccount, setToken } from './auth';
import { setServerUrl } from './config';
import {
	copyLocations,
	keepSpace,
	openCopy,
	writePages,
	type CopyProduct,
} from './copy';
import type { Changes } from './copySync';
import {
	readIn,
	readScan,
	readSerial,
	resolveLabel,
	typedSerials,
	type LabelledPlace,
} from './labels';
import { moveContainer, moveProblem } from './places';
import { EMPTY_PAGE } from './test-data';

vi.mock('react-native', () => ({ AppState: {} }));

const OWN = 'https://stock.example.com';
const CODE = 'abcdefgh23';

const product = (id: string, more: Partial<CopyProduct> = {}): CopyProduct => ({
	id,
	name: id,
	category: null,
	tags: [],
	baseUnit: 'Stück',
	manufacturer: null,
	manufacturerNumber: null,
	shelfLifeDays: null,
	openedLifeDays: null,
	codes: [],
	units: [],
	imageUrl: null,
	labelCode: null,
	wcpdProductId: null,
	tracking: 'none',
	customFields: [],
	revision: 1,
	...more,
});
const location = (id: string, parent: string | null, labelCode?: string) => ({
	id,
	name: id,
	type: 'bin' as const,
	movable: id === 'box',
	imageUrl: null,
	labelCode: labelCode ?? null,
	revision: 1,
	parent: parent ? { id: parent } : null,
});
const keep = (spaceId: string, more: Partial<Changes>) => {
	keepSpace(spaceId);
	writePages(spaceId, [
		{
			...EMPTY_PAGE,
			...more,
		},
	]);
};
const answer = (body: object) =>
	vi.stubGlobal(
		'fetch',
		vi.fn(async () => Response.json(body))
	);

beforeEach(async () => {
	setServerUrl(OWN);
	await setToken('t');
	setAccount('a');
	openCopy(null);
	openCopy('a');
	vi.stubGlobal(
		'fetch',
		vi.fn(async () => {
			throw new TypeError('Network failed');
		})
	);
});

describe('readScan', () => {
	it.each([
		[`${OWN}/q/l/${CODE}`, 'location'],
		[`${OWN}/q/p/${CODE}`, 'product'],
		[` HTTPS://Stock.Example.com/q/l/${CODE.toUpperCase()}\n`, 'location'],
		[`${OWN}:443/q/l/${CODE}`, 'location'],
	])('%s is a label of this server', (raw, kind) => {
		expect(readScan(raw, 'qr', OWN)).toEqual({
			kind: 'label',
			label: { kind, code: CODE },
		});
	});

	it.each([
		[`https://other.example.com/q/l/${CODE}`, 'https://other.example.com'],
		[`http://stock.example.com/q/l/${CODE}`, 'http://stock.example.com'],
		[`${OWN}:8443/q/p/${CODE}`, `${OWN}:8443`],
		[`${OWN}.evil.example/q/l/${CODE}`, `${OWN}.evil.example`],
	])('%s is a label of another server', (raw, server) => {
		expect(readScan(raw, 'qr', OWN)).toEqual({ kind: 'foreign', server });
	});

	it.each([
		`${OWN}/q/l/${CODE}/`,
		`${OWN}/q/l/${CODE}/more`,
		`${OWN}/q/l/${CODE}?x=1`,
		`${OWN}/q/l/${CODE}#x`,
		`${OWN}/q/l/short`,
		`${OWN}/q/x/${CODE}`,
		`${OWN}/Q/L/${CODE}`,
		`${OWN}/x/q/l/${CODE}`,
		`https://user@stock.example.com/q/l/${CODE}`,
		`https://evil.example\\@stock.example.com/q/l/${CODE}`,
		`wirestock://stock.example.com/q/l/${CODE}`,
		'https://example.com/menu',
		'www.example.com',
		'WIFI:S:home;T:WPA;P:secret;;',
		'BEGIN:VCARD\nN:Doe\nEND:VCARD',
		'Hello world',
		'x'.repeat(65),
	])('%s is neither', (raw) => {
		expect(readScan(raw, 'qr', OWN)).toEqual({ kind: 'other' });
	});

	it.each(['4006381333931', '4 006381 333931', 'REGAL-A1', 'LOT:12'])(
		'%s is a code',
		(raw) => {
			expect(readScan(raw, 'qr', OWN)).toEqual({
				kind: 'code',
				code: raw,
			});
		}
	);

	it('text with spaces is a code in a barcode and when typed', () => {
		const code = { kind: 'code', code: 'ART 4711' };
		expect(readScan('ART 4711', 'qr', OWN)).toEqual({ kind: 'other' });
		expect(readScan('ART 4711', 'barcode', OWN)).toEqual(code);
		expect(readScan('ART 4711', 'typed', OWN)).toEqual(code);
		// The entry takes what a QR code holds, so a link is none.
		expect(readScan('https://example.com/x', 'typed', OWN).kind).toBe(
			'other'
		);
		expect(readScan(`${OWN}/q/l/${CODE}`, 'typed', OWN).kind).toBe('label');
		expect(readScan('tel:12', 'barcode', OWN).kind).toBe('code');
	});

	it('a stored code stays one, whatever it looks like', () => {
		keep('s1', { products: [product('p1', { codes: ['ShelfA1'] })] });
		expect(readIn('s1', 'Shelf A1', 'qr').kind).toBe('code');
		expect(readIn('s1', 'Shelf A2', 'qr').kind).toBe('other');
	});

	it('the label of a device too, whose number may have spaces', () => {
		keep('s1', {
			products: [product('p1', { tracking: 'serial' })],
			lots: [
				{
					id: 'd1',
					productId: 'p1',
					kind: 'serial',
					code: 'SN 47 A',
					expiresOn: null,
				},
			],
		});
		expect(readIn('s1', 'SN 47 A', 'qr')).toEqual({
			kind: 'code',
			code: 'SN 47 A',
		});
	});
});

describe('readSerial', () => {
	it('the code of the article itself, also without a copy', () => {
		const own = { name: 'Bohrer', codes: ['4006381333931', '99'] };
		const read = (code: string) =>
			readSerial('s9', code, 'barcode', own).problem;
		expect(read('4006381333931')).toContain('Bohrer');
		expect(read('9 9')).toContain('Bohrer');
		expect(read('SN-1')).toBeUndefined();
	});

	it('takes what a device says, not the other codes on its box', () => {
		keep('s1', { products: [product('p1', { codes: ['4006381333931'] })] });
		expect(readSerial('s1', ' SN 47 A ', 'qr')).toEqual({
			code: 'SN 47 A',
		});
		expect(readSerial('s1', '4006381333931', 'barcode').problem).toContain(
			'4006381333931'
		);
		expect(
			readSerial('s1', `https://a.example/q/p/${CODE}`, 'qr').problem
		).toBeTruthy();
	});
});

describe('typedSerials', () => {
	it('refuses the code of the article like a scan, the others stay', () => {
		const own = { name: 'Bohrer', codes: ['4006381333931'] };
		const typed = typedSerials('s9', 'SN-1\n4006381333931, SN-2', own);
		expect(typed.codes).toEqual(['SN-1', 'SN-2']);
		expect(typed.problem).toContain('Bohrer');
		expect(typedSerials('s9', 'SN-1', own)).toEqual({ codes: ['SN-1'] });
	});

	it('the code of another article is a number, one of a pack is not', () => {
		keep('s1', {
			products: [
				product('p1', { codes: ['4711'] }),
				product('p2', { codes: ['99', '9912'] }),
			],
		});
		const typed = typedSerials('s1', '4711, 9912', { id: 'p2' });
		expect(typed.codes).toEqual(['4711']);
		expect(typed.problem).toContain('9912');
	});
});

describe('resolveLabel', () => {
	const label = { kind: 'location', code: CODE } as const;
	const ofProduct = { kind: 'product', code: CODE } as const;

	it('finds a place in any copy without asking', async () => {
		keep('s1', {});
		keep('s2', {
			locations: [location('hall', null), location('box', 'hall', CODE)],
		});
		expect(await resolveLabel('s1', label, true)).toEqual({
			kind: 'place',
			place: {
				id: 'box',
				spaceId: 's2',
				name: 'box',
				movable: true,
				path: [{ id: 'hall', name: 'hall' }],
			},
		});
		expect(fetch).not.toHaveBeenCalled();
	});

	it('a product opens here when the space has it, else offers the holders', async () => {
		const products = [product('p1', { labelCode: CODE })];
		keep('s2', { products });
		keep('s3', {
			products,
			locations: [location('hall', null)],
			stockItems: [
				{
					id: 'r1',
					expiresOn: null,
					openedOn: null,
					quantity: '1',
					needsReview: false,
					updatedAt: '2026-12-30T10:00:00.000Z',
					lotId: null,
					product: { id: 'p1' },
					location: { id: 'hall' },
				},
			],
		});
		const ids = async (spaceId: string) => {
			const found = await resolveLabel(spaceId, ofProduct, false);
			return found.kind === 'product' && found.spaces.map((s) => s.id);
		};
		expect(await ids('s2')).toEqual(['s2']);
		expect(await ids('s1')).toEqual(['s3']);
	});

	it('asks the server, which may not know it', async () => {
		answer({
			data: {
				labelTarget: {
					location: { id: 'l', name: 'L', movable: false, path: [] },
					product: null,
					spaces: [{ id: 's9', name: 'Nine' }],
				},
			},
		});
		expect(await resolveLabel('s1', label, true)).toMatchObject({
			kind: 'place',
			place: { id: 'l', spaceId: 's9' },
		});
		answer({
			errors: [{ message: 'x', extensions: { code: 'NOT_FOUND' } }],
		});
		expect(await resolveLabel('s1', label, true)).toEqual({
			kind: 'unknown',
		});
	});

	it('for a move the server is asked although the copy knows the place', async () => {
		keep('s1', { locations: [location('box', null, CODE)] });
		answer({
			data: {
				labelTarget: {
					location: {
						id: 'box',
						name: 'box',
						movable: true,
						path: [{ id: 'hall', name: 'hall' }],
					},
					product: null,
					spaces: [{ id: 's1', name: 'One' }],
				},
			},
		});
		expect(await resolveLabel('s1', label, true, true)).toMatchObject({
			place: { path: [{ id: 'hall' }] },
		});
		vi.stubGlobal('fetch', async () => {
			throw new TypeError('Network failed');
		});
		expect(await resolveLabel('s1', label, true, true)).toMatchObject({
			place: { path: [] },
		});
	});

	it('says offline, not unknown, without a network', async () => {
		expect(await resolveLabel('s1', label, false)).toEqual({
			kind: 'offline',
		});
		expect(fetch).not.toHaveBeenCalled();
		expect(await resolveLabel('s1', label, true)).toEqual({
			kind: 'offline',
		});
	});
});

it('refuses a move only into itself and to another space, the rest is up to the server', () => {
	const place = (
		id: string,
		path: string[] = [],
		spaceId = 's1'
	): LabelledPlace => ({
		id,
		spaceId,
		name: id,
		movable: true,
		path: path.map((id) => ({ id, name: id })),
	});
	const box = place('box', ['hall']);
	expect(moveProblem(box, box)).toBe('self');
	expect(moveProblem(box, place('shelf', [], 's2'))).toBe('otherSpace');
	for (const target of [
		place('shelf', ['hall']),
		place('hall'),
		place('tray', ['hall', 'box']),
	])
		expect(moveProblem(box, target)).toBeNull();
});

it('a move is known at once with its label, and is sent again with its id', async () => {
	keep('s1', {
		locations: [
			location('hall', null),
			location('shelf', null),
			location('box', 'hall', CODE),
		],
	});
	const move = {
		spaceId: 's1',
		id: 'box',
		movementId: 'm1',
		toParentId: 'shelf',
	};
	await expect(moveContainer(move)).rejects.toThrow('Network failed');
	answer({
		data: {
			moveLocation: { ...location('box', 'shelf', CODE), revision: 2 },
		},
	});
	await moveContainer(move);
	const [, init] = vi.mocked(fetch).mock.calls[0]!;
	expect(
		(JSON.parse(init!.body as string) as { variables: object }).variables
	).toEqual({ input: { id: 'box', movementId: 'm1', toParentId: 'shelf' } });
	expect(copyLocations('s1').find((l) => l.id === 'box')).toMatchObject({
		parent: { id: 'shelf' },
		labelCode: CODE,
		revision: 2,
	});
	expect(
		await resolveLabel('s1', { kind: 'location', code: CODE }, false)
	).toMatchObject({ place: { path: [{ id: 'shelf' }] } });
});
