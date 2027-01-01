import { onlineManager } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setAccount, setToken } from './auth';
import { book, type Booking } from './booking';
import { confirmServer, setServerUrl } from './config';
import {
	copyAssignments,
	dropSpace,
	keepSpace,
	openCopy,
	writePages,
	writeRows,
	type CopyProduct,
} from './copy';
import type { Changes } from './copySync';
import { countItem } from './counts';
import {
	addSerials,
	assignmentsOf,
	deviceOf,
	dueOf,
	duePast,
	findDevice,
	issueDevice,
	overdueDays,
	personItems,
	returnDevice,
	sameMember,
	splitCodes,
	takenSerials,
} from './devices';
import { discard, flush, queueState, retry, retryAs } from './queue';
import { refusalOf, withPlace } from './refusals';
import { resolveCode } from './resolveCode';
import { stockOf } from './shownStock';
import { checkItem } from './shopping';
import { EMPTY_PAGE } from './test-data';

vi.mock('react-native', () => ({ AppState: {} }));

const drill: CopyProduct = {
	id: 'p1',
	name: 'Bohrmaschine',
	category: null,
	tags: [],
	baseUnit: 'Stück',
	manufacturer: null,
	manufacturerNumber: null,
	shelfLifeDays: null,
	openedLifeDays: null,
	codes: ['4000'],
	units: [],
	imageUrl: null,
	labelCode: null,
	wcpdProductId: null,
	tracking: 'serial',
	customFields: [],
	revision: 1,
};
const hall = { id: 'l1', name: 'Halle' };
const van = { id: 'l2', name: 'Bus' };
const at = '2031-01-10T08:00:00.000Z';
const lot = (n: number | string, productId = 'p1') => ({
	id: `d${n}`,
	productId,
	kind: 'serial' as const,
	code: `SN-${n}`,
	expiresOn: null,
});
const inStock = (n: number | string, place = hall) => ({
	id: `r${n}`,
	expiresOn: null,
	openedOn: null,
	quantity: '1',
	needsReview: false,
	updatedAt: at,
	lotId: `d${n}`,
	product: { id: 'p1' },
	location: { id: place.id },
});
const out = (id: string, n: number, more = {}) => ({
	id,
	lot: { id: `d${n}` },
	person: { userId: null, name: 'Kim' },
	dueOn: null,
	note: null,
	project: null,
	issuedAt: at,
	from: { id: 'l1' },
	updatedAt: at,
	...more,
});
const place = ({ id, name }: typeof hall) => ({
	id,
	name,
	type: 'shelf' as const,
	movable: false,
	imageUrl: null,
	labelCode: null,
	revision: 1,
	parent: null,
});
const page = (more: Partial<Changes> = {}): Changes => ({
	...EMPTY_PAGE,
	modules: ['serials', 'assignments'],
	products: [drill],
	locations: [place(hall), place(van)],
	lots: [lot(1), lot(2), lot(3)],
	stockItems: [inStock(1)],
	assignments: [out('a2', 2)],
	...more,
});

const anyText: unknown = expect.any(String);
const saying = (text: string): unknown => expect.stringContaining(text);

type Input = {
	id?: string;
	movementId?: string;
	assignmentId?: string;
	lotId?: string;
	productId?: string;
	lotIds?: string[];
	lotCodes?: string[];
	personName?: string;
	occurredAt?: string;
	rows?: unknown;
	receive?: unknown;
};
type Sent = { name: string; input: Input };
let sent: Sent[];
/// What the next requests get, in order; null: they pass.
let refusals: (Record<string, unknown> | 'no net' | null)[];
let asked: string[];
/// Where the server has device 2, null: nowhere; undefined: it cannot say.
let lies: typeof hall | 'no net' | null | undefined;
/// The id the server gives a received number.
const idOf = (code: string) => `real-${code.toLowerCase()}`;
const answer = async (_url: string, init: RequestInit) => {
	const { query, variables } = JSON.parse(init.body as string) as {
		query: string;
		variables: { input?: Input };
	};
	const name = /(?:mutation|query) (\w+)/.exec(query)![1]!;
	asked.push(name);
	const { input } = variables;
	if (name === 'AppDevice' && lies !== undefined) {
		if (lies === 'no net') throw new TypeError('Network failed');
		return Response.json({
			data: {
				device: {
					status: lies ? 'available' : 'gone',
					lot: { ...lot(2) },
					product: drill,
					stockItem: lies && {
						...inStock(2),
						id: 'new',
						spaceId: 's1',
						lotId: 'd2',
						lot: { kind: 'serial', code: 'SN-2', expiresOn: null },
						product: drill,
						location: lies,
						updatedAt: '2031-01-12T08:00:00.000Z',
					},
					assignment: null,
				},
				lotTrace: { steps: [] },
			},
		});
	}
	if (!input)
		return Response.json({
			errors: [{ message: 'no', extensions: { code: 'INTERNAL' } }],
		});
	sent.push({ name, input });
	const refusal = refusals.shift();
	if (refusal === 'no net') throw new TypeError('Network failed');
	if (refusal)
		return Response.json({
			errors: [{ message: 'no', extensions: refusal }],
		});
	const assignment = {
		id: input.id ?? input.assignmentId,
		spaceId: 's1',
		lot: {
			id: input.lotId ?? 'd2',
			code: `SN-${(input.lotId ?? 'd2').replace(/\D/g, '')}`,
			expiresOn: null,
		},
		product: drill,
		person: { userId: null, name: input.personName ?? 'Kim' },
		dueOn: null,
		note: null,
		project: null,
		issuedAt: at,
		returnedAt: name === 'AppReturnDevice' ? at : null,
		from: hall,
		updatedAt: '2031-01-11T08:00:00.000Z',
	};
	return Response.json({
		data: {
			issueDevice: assignment,
			returnDevice: assignment,
			countLine: { id: 'x' },
			book: {
				stockItems: (input.lotCodes ?? []).map((code) => ({
					...inStock(code),
					lotId: idOf(code),
					lot: { kind: 'serial', code, expiresOn: null },
					product: { ...drill, id: input.productId },
					location: hall,
				})),
			},
		},
	});
};

beforeEach(async () => {
	setServerUrl('https://stock.example.com');
	confirmServer('https://stock.example.com');
	await setToken('t');
	setAccount('me');
	openCopy('me');
	keepSpace('s1');
	writePages('s1', [page()]);
	sent = [];
	refusals = [];
	asked = [];
	lies = undefined;
	onlineManager.setOnline(true);
	vi.stubGlobal('fetch', answer);
	return () => {
		for (const e of [...queueState().failed]) discard(e.id);
		dropSpace('s1', false);
		vi.unstubAllGlobals();
		vi.clearAllTimers();
		vi.useRealTimers();
	};
});

const noNet = () =>
	vi.stubGlobal('fetch', async () => {
		throw new TypeError('Network failed');
	});
/// Sends what waited without a network.
const withNet = async () => {
	await flush();
	vi.stubGlobal('fetch', answer);
	await flush();
};

const sophie = { userId: 'u1', name: 'Sophie' };
const issue = (id = 'i1', lotId = 'd1', more = {}) =>
	issueDevice({
		id,
		spaceId: 's1',
		device: deviceOf('s1', lotId)!,
		person: sophie,
		...more,
	});
const giveBack = (id = 'b1', lotId = 'd1', location = hall) =>
	returnDevice({
		id,
		spaceId: 's1',
		assignment: deviceOf('s1', lotId)!.assignment!,
		location,
	});
const booking = (more: Partial<Booking>) =>
	book(
		{
			movementId: 'm1',
			spaceId: 's1',
			type: 'receive',
			product: drill,
			location: hall,
			quantity: '1',
			...more,
		},
		'de'
	);
const status = (lotId: string) => deviceOf('s1', lotId)?.status;
const failed = () => queueState().failed;
const pressed = (id: string, way: number) => {
	const entry = failed().find((e) => e.id === id)!;
	retryAs(id, refusalOf(entry, 'de')!.ways.at(way)!.change);
	return flush();
};

it('says since when a device is overdue, or until when it may stay', () => {
	const of = (dueOn: string | null) =>
		dueOf(dueOn, 'Europe/Berlin', 'de', new Date('2031-01-10T08:00:00Z'));
	expect(of('2031-01-08')).toEqual({
		late: true,
		text: 'seit 2 Tagen fällig',
	});
	expect(of('2031-01-09').text).toBe('seit 1 Tag fällig');
	expect(of('2031-01-10')).toEqual({ late: false, text: 'bis 10.01.2031' });
	expect(of(null)).toEqual({ late: false, text: 'ohne Datum' });
});

describe('a device with what waits', () => {
	it('is where the copy has it', () => {
		expect(deviceOf('s1', 'd1')).toMatchObject({
			status: 'available',
			row: { location: hall },
			lot: { code: 'SN-1' },
			product: { name: 'Bohrmaschine' },
		});
		expect(deviceOf('s1', 'd2')).toMatchObject({
			status: 'issued',
			assignment: { id: 'a2', person: { name: 'Kim' } },
		});
		expect(status('d3')).toBe('gone');
		expect(deviceOf('s1', 'nope')).toBeNull();
	});

	it('a hand-out that waits takes it out of the stock, a return brings it back', () => {
		noNet();
		issue('i1', 'd1', { dueOn: '2031-02-01' });
		expect(deviceOf('s1', 'd1')).toMatchObject({
			status: 'issued',
			waiting: true,
			assignment: { id: 'i1', person: sophie, dueOn: '2031-02-01' },
		});
		expect(stockOf('s1')).toEqual([]);
		giveBack('b1', 'd1', van);
		expect(deviceOf('s1', 'd1')).toMatchObject({
			status: 'available',
			waiting: true,
			row: { location: van },
		});
		expect(stockOf('s1')).toHaveLength(1);
		giveBack('b2', 'd2', van);
		expect(status('d2')).toBe('available');
		expect(assignmentsOf('s1', copyAssignments('s1'))).toEqual([]);
	});

	it('the earliest return date comes first, one without last', () => {
		noNet();
		issue('i1', 'd1', { dueOn: '2031-02-01' });
		expect(
			assignmentsOf('s1', copyAssignments('s1')).map((a) => a.id)
		).toEqual(['i1', 'a2']);
	});

	it('withdrawn and moved ones by device', () => {
		noNet();
		booking({
			type: 'move',
			toLocation: van,
			devices: [{ id: 'd1', code: 'SN-1' }],
		});
		expect(deviceOf('s1', 'd1')!.row!.location).toEqual(van);
		booking({
			movementId: 'm2',
			type: 'consume',
			location: van,
			devices: [{ id: 'd1', code: 'SN-1' }],
		});
		expect(status('d1')).toBe('gone');
		const [move, consume] = queueState().pending.map(
			(e) => e.variables.input
		);
		expect(move).toMatchObject({ lotIds: ['d1'], quantity: '1' });
		for (const input of [move, consume])
			expect(Object.keys(input as object)).not.toEqual(
				expect.arrayContaining(['stockItemId'])
			);
	});

	it('received ones are devices at once, each its own', () => {
		noNet();
		booking({ serials: ['SN-8', 'SN-9'], quantity: '2' });
		expect(stockOf('s1').map((r) => [r.lot?.code, r.quantity])).toEqual(
			expect.arrayContaining([
				['SN-8', '1'],
				['SN-9', '1'],
			])
		);
		const found = findDevice('s1', 'sn-9')!;
		expect(found.code).toBe('SN-9');
		expect(deviceOf('s1', found.id)).toMatchObject({
			status: 'available',
			waiting: true,
			lot: { code: 'SN-9' },
		});
	});

	it('refused bookings do not count', async () => {
		refusals = [{ code: 'VALIDATION', reason: 'SERIAL_ISSUED' }];
		issue();
		await flush();
		expect(status('d1')).toBe('available');
	});
});

describe('sending', () => {
	it('both say when it happened and when they were sent', async () => {
		issue();
		await flush();
		giveBack('b2', 'd2', van);
		await flush();
		expect(sent.map((s) => s.name)).toEqual([
			'AppIssueDevice',
			'AppReturnDevice',
		]);
		const [out, back] = sent.map((s) => s.input);
		expect(out).toEqual({
			id: 'i1',
			spaceId: 's1',
			lotId: 'd1',
			userId: 'u1',
			occurredAt: anyText,
			sentAt: anyText,
		});
		expect(back).toEqual({
			movementId: 'b2',
			spaceId: 's1',
			assignmentId: 'a2',
			locationId: 'l2',
			occurredAt: anyText,
			sentAt: anyText,
		});
	});

	it('the answer is in the copy before the next sync', async () => {
		issue('i1', 'd1', { person: { userId: null, name: 'Sophie' } });
		await flush();
		expect(deviceOf('s1', 'd1')).toMatchObject({
			status: 'issued',
			assignment: { id: 'i1', person: { name: 'Sophie' } },
		});
		expect(stockOf('s1')).toEqual([]);
	});

	it('a lost answer: the same id and time again', async () => {
		noNet();
		issue();
		await flush();
		await withNet();
		expect(sent).toHaveLength(1);
		expect(queueState().pending).toEqual([]);
	});

	it('a device received offline goes out under its own id, never the one it waited with', async () => {
		noNet();
		booking({ serials: ['SN-8'] });
		const waiting = findDevice('s1', 'SN-8')!.id;
		booking({
			movementId: 'm2',
			type: 'move',
			toLocation: van,
			devices: [{ id: waiting, code: 'SN-8' }],
		});
		issue('i1', waiting);
		expect(status(waiting)).toBe('issued');
		await withNet();
		expect(sent.map((s) => s.input.lotIds ?? s.input.lotId)).toEqual([
			undefined,
			['real-sn-8'],
			'real-sn-8',
		]);
		// The page that was opened with the waiting id still shows it.
		expect(deviceOf('s1', waiting)!.lot.id).toBe('real-sn-8');
		expect(JSON.stringify(sent)).not.toContain('pending-');
	});

	it('so does one that is counted', async () => {
		noNet();
		booking({ serials: ['SN-8'] });
		const row = stockOf('s1').find((r) => r.lot?.code === 'SN-8')!;
		countItem(
			{
				id: 'c1',
				spaceId: 's1',
				countId: 'k1',
				product: drill,
				location: hall,
				rows: [{ ...row, quantity: '1' }],
			},
			stockOf('s1'),
			'de'
		);
		await withNet();
		expect(sent[1]!.input.rows).toEqual([
			{
				lotId: 'real-sn-8',
				expiresOn: null,
				openedOn: null,
				quantity: '1',
			},
		]);
	});

	it('with its receipt refused nothing else of it is sent', async () => {
		noNet();
		booking({ serials: ['SN-8'] });
		issue('i1', findDevice('s1', 'SN-8')!.id);
		refusals = [
			{
				code: 'VALIDATION',
				reason: 'SERIAL_IN_STOCK',
				codes: ['SN-8'],
			},
		];
		await withNet();
		expect(sent).toHaveLength(1);
		expect(failed().map((e) => e.id)).toEqual(['m1', 'i1']);
		expect(refusalOf(failed()[1]!, 'de')).toMatchObject({
			text: saying('SN-8'),
			again: true,
		});
	});
});

describe('refused, each with a way on', () => {
	const no = (reason: string, more = {}) => ({
		code: 'VALIDATION',
		reason,
		...more,
	});

	it('a return behind a refused hand-out goes again together with it', async () => {
		noNet();
		issue();
		giveBack();
		refusals = [no('NOT_A_MEMBER'), { code: 'NOT_FOUND' }];
		await withNet();
		expect(failed().map((e) => e.id)).toEqual(['i1', 'b1']);
		expect(refusalOf(failed()[1]!, 'de')).toMatchObject({
			text: saying('Ausgabe'),
			again: true,
			device: 'd1',
		});
		sent = [];
		await pressed('i1', 0);
		// Said by the person, never turned into a name by itself.
		expect(sent.map((s) => [s.name, s.input.personName])).toEqual([
			['AppIssueDevice', 'Sophie'],
			['AppReturnDevice', undefined],
		]);
		expect(sent[0]!.input).not.toHaveProperty('userId');
		expect(failed()).toEqual([]);
	});

	it('the return that still waits goes behind its hand-out as well', async () => {
		noNet();
		issue();
		giveBack();
		refusals = [no('NOT_A_MEMBER'), 'no net'];
		await withNet();
		expect(failed().map((e) => e.id)).toEqual(['i1']);
		retry('i1');
		expect(queueState().pending.map((e) => e.id)).toEqual(['i1', 'b1']);
	});

	it('somebody else handed it out meanwhile', async () => {
		refusals = [no('SERIAL_ISSUED', { codes: ['SN-1'] })];
		issue();
		await flush();
		expect(refusalOf(failed()[0]!, 'de')).toMatchObject({
			text: saying('SN-1'),
			device: 'd1',
			again: true,
		});
	});

	it('it is back already', async () => {
		refusals = [no('ALREADY_RETURNED')];
		giveBack('b2', 'd2');
		await flush();
		expect(refusalOf(failed()[0]!, 'de')).toMatchObject({
			ways: [],
			device: 'd2',
			// It never passes.
			again: false,
		});
	});

	it('the place is gone: another one, with the same id and time', async () => {
		refusals = [no('LOCATION_GONE')];
		giveBack('b2', 'd2');
		await flush();
		const entry = failed()[0]!;
		expect(refusalOf(entry, 'de')).toMatchObject({ edit: 'place' });
		retryAs('b2', (e) => withPlace(e, van));
		expect(deviceOf('s1', 'd2')!.row!.location).toEqual(van);
		await flush();
		const [first, second] = sent.map((s) => s.input);
		expect(second).toMatchObject({
			movementId: first!.movementId,
			occurredAt: first!.occurredAt,
			locationId: 'l2',
		});
	});

	it('in another space, or not in stock', async () => {
		for (const reason of ['SERIAL_IN_OTHER_SPACE', 'SERIAL_NOT_IN_STOCK']) {
			refusals = [no(reason, { codes: ['SN-1'] })];
			issue(reason);
			await flush();
			expect(refusalOf(failed().at(-1)!, 'de')).toMatchObject({
				text: saying('SN-1'),
				device: 'd1',
				again: true,
			});
		}
	});

	it('the module, the project or the date', async () => {
		const project = { id: 'j1', name: 'Umbau', number: null };
		refusals = [no('PROJECT_CLOSED')];
		issue('i1', 'd1', { project });
		await flush();
		await pressed('i1', 0);
		expect(sent.at(-1)!.input).not.toHaveProperty('projectId');

		const back = (id: string) =>
			writePages('s1', [page({ returnedAssignmentIds: [id] })]);
		back('i1');
		refusals = [no('DUE_PAST')];
		issue('i2', 'd1', { dueOn: '2031-02-01' });
		await flush();
		await pressed('i2', 0);
		expect(sent.at(-1)!.input).not.toHaveProperty('dueOn');

		back('i2');
		refusals = [no('MODULE_OFF')];
		issue('i3');
		await flush();
		expect(refusalOf(failed()[0]!, 'de')).toMatchObject({ again: true });
	});

	it('numbers that are in stock already: the others without them', async () => {
		refusals = [no('SERIAL_IN_STOCK', { codes: ['sn-8'] })];
		booking({ serials: ['SN-8', 'SN-9'], quantity: '2' });
		await flush();
		const refusal = refusalOf(failed()[0]!, 'de')!;
		expect(refusal.text).toContain('sn-8');
		await pressed('m1', 0);
		expect(sent.at(-1)!.input).toMatchObject({
			movementId: 'm1',
			lotCodes: ['SN-9'],
			quantity: '1',
		});
	});

	it('none is left then: nothing to send', async () => {
		refusals = [no('SERIAL_IN_STOCK', { codes: ['SN-8'] })];
		booking({ serials: ['SN-8'] });
		await flush();
		expect(refusalOf(failed()[0]!, 'de')!.ways).toEqual([]);
	});

	it('a withdrawal without the one somebody has', async () => {
		writePages('s1', [page({ stockItems: [inStock(1), inStock(3)] })]);
		refusals = [no('SERIAL_ISSUED', { codes: ['SN-3'] })];
		booking({
			type: 'consume',
			quantity: '2',
			devices: [
				{ id: 'd1', code: 'SN-1' },
				{ id: 'd3', code: 'SN-3' },
			],
		});
		await flush();
		await pressed('m1', 0);
		expect(sent.at(-1)!.input).toMatchObject({
			lotIds: ['d1'],
			quantity: '1',
		});
	});

	it('the module went off: without the numbers, the amount stays', async () => {
		refusals = [no('MODULE_OFF')];
		booking({ serials: ['SN-8', 'SN-9'], quantity: '2' });
		await flush();
		await pressed('m1', 0);
		expect(sent.at(-1)!.input).toMatchObject({ quantity: '2' });
		expect(sent.at(-1)!.input).not.toHaveProperty('lotCodes');
	});

	it('a shopping item received by number too', async () => {
		refusals = [no('SERIAL_ISSUED', { codes: ['SN-8'] })];
		checkItem(
			's1',
			{ id: 'x1', name: drill.name, revision: 1, product: drill },
			{
				movementId: 'm1',
				locationId: 'l1',
				quantity: '2',
				lotCodes: ['SN-8', 'SN-9'],
			},
			hall
		);
		expect(findDevice('s1', 'SN-9')).toBeTruthy();
		await flush();
		await pressed('m1', 0);
		expect(sent.at(-1)!.input.receive).toMatchObject({
			lotCodes: ['SN-9'],
			quantity: '1',
		});
	});
});

describe('after the answer to a return, without a sync', () => {
	it('the device lies where the server put it', async () => {
		lies = van;
		giveBack('b2', 'd2');
		await flush();
		expect(queueState().pending).toEqual([]);
		expect(deviceOf('s1', 'd2')).toMatchObject({
			status: 'available',
			row: { location: van },
			waiting: false,
		});
		expect(takenSerials('s1', 'p1', ['SN-2']).inStock).toEqual(['SN-2']);
	});

	it('or nowhere, when the server says so', async () => {
		lies = null;
		giveBack('b2', 'd2');
		await flush();
		expect(queueState().pending).toEqual([]);
		expect(status('d2')).toBe('gone');
	});

	it('the network drops right then: it waits on, and is booked once', async () => {
		lies = 'no net';
		giveBack('b2', 'd2');
		await flush();
		expect(deviceOf('s1', 'd2')).toMatchObject({
			status: 'available',
			waiting: true,
		});
		lies = hall;
		await flush();
		const ids = sent
			.filter((s) => s.name === 'AppReturnDevice')
			.map((s) => s.input.movementId);
		expect(ids).toEqual(['b2', 'b2']);
		expect(queueState()).toMatchObject({ pending: [], failed: [] });
		expect(deviceOf('s1', 'd2')).toMatchObject({
			status: 'available',
			waiting: false,
		});
	});
});

describe('two articles with the same number', () => {
	const saw = { ...drill, id: 'p2', name: 'Säge', codes: [] };
	const both = (serial: string) => {
		writePages('s1', [page({ products: [drill, saw] })]);
		noNet();
		booking({ product: saw, serials: [serial] });
		return stockOf('s1').find((r) => r.product.id === 'p2')!.lotId!;
	};

	it('the one that waits has its own page, and its own id when it is sent', async () => {
		const waiting = both('SN-1');
		expect(deviceOf('s1', waiting)).toMatchObject({
			product: { name: 'Säge' },
			waiting: true,
		});
		issue('i1', waiting);
		expect(status('d1')).toBe('available');
		await withNet();
		expect(sent.at(-1)!.input.lotId).toBe('real-sn-1');
	});

	it('one that is gone does not lie where the other came in', () => {
		const waiting = both('SN-3');
		expect(status('d3')).toBe('gone');
		// The one that is here comes first.
		expect(findDevice('s1', 'SN-3')!.id).toBe(waiting);
	});
});

it('after a late return the device is what the server says, also not in stock', async () => {
	giveBack('b2', 'd2');
	await flush();
	// A count did not find it: the next page has no row of it.
	writePages('s1', [
		page({ products: [], assignments: [], returnedAssignmentIds: ['a2'] }),
	]);
	expect(deviceOf('s1', 'd2')).toMatchObject({
		status: 'gone',
		waiting: false,
	});
});

describe('a scanned number', () => {
	const never = async () => {
		throw new Error('asked');
	};

	it('is found in the copy, also without a network', async () => {
		for (const online of [true, false])
			expect(
				await resolveCode('s1', ' sn-2 ', online, never)
			).toMatchObject({
				kind: 'device',
				device: { id: 'd2', code: 'SN-2' },
			});
	});

	it('a code of a product comes first', async () => {
		writePages('s1', [
			page({ lots: [{ ...lot(1), code: '4000' }], stockItems: [] }),
		]);
		expect(await resolveCode('s1', '4000', false, never)).toMatchObject({
			kind: 'product',
			product: { id: 'p1' },
		});
	});

	it('the one in stock comes before one that is gone', () => {
		writePages('s1', [
			page({
				products: [drill, { ...drill, id: 'p0', codes: [] }],
				lots: [{ ...lot(7, 'p0'), code: 'SN-1' }, lot(1)],
			}),
		]);
		expect(findDevice('s1', 'SN-1')!.id).toBe('d1');
	});

	it('a copy that is still loading says nothing about it', async () => {
		dropSpace('s1', false);
		keepSpace('s1');
		writeRows('s1', { products: [drill], lots: [lot(1)] });
		expect(await resolveCode('s1', 'SN-1', false, never)).toEqual({
			kind: 'offline',
		});
	});

	it('unknown here is asked for, and offline it is not called unknown', async () => {
		expect(await resolveCode('s1', 'SN-77', false, never)).toEqual({
			kind: 'offline',
		});
		const device = {
			status: 'elsewhere' as const,
			lot: { id: 'd77', code: 'SN-77' },
			product: drill,
		};
		expect(
			await resolveCode('s1', 'SN-77', true, async () => ({
				lookupCode: {
					existsInCatalog: false,
					product: null,
					unit: null,
					suggestion: null,
					device,
				},
			}))
		).toMatchObject({ kind: 'device', device: { id: 'd77' } });
	});
});

describe('the list of a receipt', () => {
	it('takes one number after the other and names one that is there', () => {
		const first = addSerials([], [' SN-8 ']);
		expect(first).toEqual({ list: ['SN-8'] });
		const twice = addSerials(first.list, ['sn-8']);
		expect(twice.list).toEqual(['SN-8']);
		expect(twice.problem).toContain('sn-8');
		expect(
			addSerials(['SN-8'], splitCodes('SN-9\nSN-10, SN-8')).list
		).toEqual(['SN-8', 'SN-9', 'SN-10']);
	});

	it('what the camera read is one number, whatever is in it', () => {
		expect(addSerials([], ['X200;4711,B']).list).toEqual(['X200;4711,B']);
	});

	it('no more and no longer ones than the server takes', () => {
		const many = Array.from({ length: 200 }, (_, i) => `N${i}`);
		expect(addSerials(many, ['X']).list).toBe(many);
		expect(addSerials(many, ['X']).problem).toContain('200');
		// What was pasted stays in the field then.
		expect(addSerials(many, ['X']).full).toBe(true);
		expect(addSerials(many, ['N1']).full).toBeUndefined();
		expect(addSerials([], ['x'.repeat(65)])).toMatchObject({
			list: [],
			problem: anyText,
		});
	});

	it('names what is in stock or out, also what waits', () => {
		noNet();
		booking({ serials: ['SN-8'] });
		expect(
			takenSerials('s1', 'p1', ['sn-1', 'SN-2', 'SN-3', 'SN-8', 'SN-9'])
		).toEqual({ inStock: ['sn-1', 'SN-8'], issued: ['SN-2'] });
	});
});

describe('whom it goes to', () => {
	const members = [sophie, { userId: 'u2', name: 'Jonas' }];

	it('a member, or what was typed as a free name, told apart', () => {
		expect(personItems(members, '').map((i) => i.value)).toEqual([
			'u1',
			'u2',
		]);
		const items = personItems(members, 'sophie');
		expect(items[0]!.value).toBe('u1');
		expect(items[1]!.label).not.toBe(items[0]!.label);
		expect(sameMember(members, { userId: null, name: ' sophie ' })).toBe(
			sophie
		);
		expect(sameMember(members, sophie)).toBeUndefined();
		expect(
			sameMember(members, { userId: null, name: 'Aushilfe' })
		).toBeUndefined();
	});
});

describe('due', () => {
	const berlin = 'Europe/Berlin';
	it('changes at midnight in the time zone of the space', () => {
		const before = new Date('2031-01-15T22:59:00Z');
		const after = new Date('2031-01-15T23:01:00Z');
		expect(overdueDays('2031-01-15', berlin, before)).toBe(0);
		expect(overdueDays('2031-01-15', berlin, after)).toBe(1);
		expect(overdueDays('2031-01-15', 'America/New_York', after)).toBe(0);
		expect(overdueDays(null, berlin, after)).toBe(0);
		expect(overdueDays('2031-01-15T00:00:00.000Z', berlin, after)).toBe(1);
		expect(duePast('2031-01-15', berlin, before)).toBe(false);
		expect(duePast('2031-01-15', berlin, after)).toBe(true);
	});

	it('counts calendar days, also over a change of the clock', () => {
		const after = new Date('2031-03-31T10:00:00Z');
		expect(overdueDays('2031-03-29', berlin, after)).toBe(2);
	});
});

it('2,000 devices and 50 waiting entries', () => {
	const many = Array.from({ length: 2000 }, (_, i) => i + 10);
	writePages('s1', [
		page({
			lots: many.map((n) => lot(n)),
			stockItems: many.map((n) => inStock(n)),
		}),
	]);
	noNet();
	many.slice(0, 50).forEach((n, i) => {
		const device = { id: `d${n}`, code: `SN-${n}` };
		if (i % 5 === 0)
			return issueDevice({
				id: `i${n}`,
				spaceId: 's1',
				device: {
					lot: { ...device, expiresOn: null },
					product: drill,
					row: {
						...inStock(n),
						product: drill,
						location: hall,
					},
				},
				person: sophie,
			});
		booking({
			movementId: `m${n}`,
			...(i % 5 === 1
				? { serials: [`NEU-${n}`, `NEU-${n}b`], quantity: '2' }
				: {
						type: 'move' as const,
						toLocation: van,
						devices: [device, { id: `d${n + 900}`, code: '' }],
						quantity: '2',
					}),
		});
	});
	const time = (work: () => unknown) => {
		const start = performance.now();
		work();
		return performance.now() - start;
	};
	const times = {
		plain: time(() => stockOf('s1', {}, { pending: [], failed: [] })),
		stock: time(() => stockOf('s1')),
		device: time(() => deviceOf('s1', 'd100')),
		scan: time(() => findDevice('s1', 'sn-1500')),
		out: time(() => assignmentsOf('s1', copyAssignments('s1'))),
	};
	for (const ms of Object.values(times)) expect(ms).toBeLessThan(150);
});
