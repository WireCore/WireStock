import { onlineManager } from '@tanstack/react-query';
import { openDatabaseSync } from 'expo-sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSession, setAccount, setToken } from './auth';
import { book, type Row } from './booking';
import { confirmServer, setServerUrl } from './config';
import {
	copyAssignments,
	copyCode,
	copyDb,
	copyFields,
	copyLocations,
	copyLots,
	copyProduct,
	copyProjects,
	copySize,
	copyStock,
	keepSpace,
	keptSpaces,
	openCopy,
	readableCopy,
	removedByHand,
	THUMBS,
	writePages,
	writeRows,
	type CopyProduct,
} from './copy';
import {
	keepAndSync,
	openedSpace,
	removeSpace,
	syncAll,
	syncSpace,
	type Changes,
} from './copySync';
import { queryClient } from './queryClient';
import {
	enqueue,
	flush,
	queueState,
	subscribeQueue,
	unsentCount,
} from './queue';
import { createPlace } from './places';
import { load } from './remindersSync';
import { resolveCode } from './resolveCode';
import { checkItem } from './shopping';
import { stockOf } from './shownStock';
import { expiryOf } from './stock';
import { fillThumbs, thumbUri } from './thumbs';
import { changesAnswer, EMPTY_PAGE } from './test-data';

// Only AppState is used, and only by hooks.
vi.mock('react-native', () => ({ AppState: {} }));

const files = (globalThis as unknown as { deviceFiles: Map<string, number> })
	.deviceFiles;

const product = (
	id: string,
	name: string,
	more: Partial<CopyProduct> = {}
): CopyProduct => ({
	id,
	name,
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
const place = (id: string, name: string, parent?: string) => ({
	id,
	name,
	type: 'room' as const,
	movable: false,
	imageUrl: null,
	labelCode: null,
	revision: 1,
	parent: parent ? { id: parent } : null,
});
const at = (n: number) => new Date(Date.UTC(2026, 11, 30, 10, n)).toISOString();
const row = (
	id: string,
	productId: string,
	quantity: string,
	more: Partial<Changes['stockItems'][number]> = {}
): Changes['stockItems'][number] => ({
	id,
	expiresOn: null,
	openedOn: null,
	quantity,
	needsReview: false,
	updatedAt: at(0),
	lotId: null,
	product: { id: productId },
	location: { id: 'l1' },
	...more,
});
const lot = (
	id: string,
	productId: string,
	code: string,
	more: Partial<Changes['lots'][number]> = {}
): Changes['lots'][number] => ({
	id,
	productId,
	kind: 'serial',
	code,
	expiresOn: null,
	...more,
});
const project = (
	id: string,
	name: string,
	more: Partial<Changes['projects'][number]> = {}
): Changes['projects'][number] => ({
	id,
	name,
	number: null,
	customer: null,
	note: null,
	status: 'running',
	revision: 1,
	createdAt: at(0),
	...more,
});
const assignment = (
	id: string,
	lotId: string,
	more: Partial<Changes['assignments'][number]> = {}
): Changes['assignments'][number] => ({
	id,
	lot: { id: lotId },
	person: { userId: null, name: 'Kim' },
	dueOn: null,
	note: null,
	project: null,
	issuedAt: at(0),
	from: { id: 'l1' },
	updatedAt: at(0),
	...more,
});
const field = (
	id: string,
	name: string,
	more: Partial<Changes['customFields'][number]> = {}
): Changes['customFields'][number] => ({
	id,
	name,
	type: 'text',
	choices: [],
	categories: [],
	required: false,
	position: 1,
	...more,
});
const page = (more: Partial<Changes> = {}): Changes => ({
	...EMPTY_PAGE,
	...more,
});
const first = (more: Partial<Changes> = {}) =>
	page({
		products: [product('p1', 'Milch', { baseUnit: 'l' })],
		locations: [place('l1', 'Küche'), place('l2', 'Regal', 'l1')],
		stockItems: [row('r1', 'p1', '2')],
		...more,
	});

type Request = {
	query: string;
	variables: { spaceId: string; since: string | null; input: never };
};
/// What the server answers, in order; the last one again and again.
let answers: (Changes | string | (() => Changes | string | Promise<Changes>))[];
/// The cursors the app sent.
let asked: (string | null)[];
/// Everything else than `changes`.
let other: (request: Request) => object | Promise<object>;

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), {
		status,
		headers: { 'content-type': 'application/json' },
	});

beforeEach(async () => {
	setServerUrl('https://stock.example.com');
	confirmServer('https://stock.example.com');
	onlineManager.setOnline(true);
	answers = [first(), page({ cursor: 'c2' })];
	asked = [];
	other = () => ({});
	vi.stubGlobal(
		'fetch',
		vi.fn<typeof globalThis.fetch>(async (_url, init) => {
			const request = JSON.parse(init!.body as string) as Request;
			if (request.query.includes('AppCounts'))
				return json({ data: { countSessions: [] } });
			if (!request.query.includes('AppChanges'))
				return json({ data: await other(request) });
			asked.push(request.variables.since);
			const next = answers.length > 1 ? answers.shift()! : answers[0]!;
			const answer = typeof next === 'function' ? await next() : next;
			if (answer === 'NETWORK') throw new TypeError('Network failed');
			if (answer === '502')
				return new Response('<html>', { status: 502 });
			if (typeof answer === 'string')
				return json({
					errors: [{ message: 'x', extensions: { code: answer } }],
				});
			return json(changesAnswer(answer));
		})
	);
	await setToken('t');
	setAccount('a');
	openCopy(null);
	openCopy('a');
});

afterEach(async () => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	queryClient.clear();
	onlineManager.setOnline(true);
});

const amounts = (spaceId = 's1') =>
	copyStock(spaceId).map((r) => [r.id, r.quantity]);
describe('sync', () => {
	it('loads a space and goes on from its cursor', async () => {
		await keepAndSync('s1');
		expect(asked).toEqual([null]);
		expect(readableCopy('s1')).toMatchObject({
			complete: true,
			syncing: false,
			failed: false,
		});
		expect(amounts()).toEqual([['r1', '2']]);
		answers = [
			page({
				cursor: 'c2',
				stockItems: [
					row('r1', 'p1', '0', { updatedAt: at(1) }),
					row('r2', 'p1', '1.5', { updatedAt: at(1) }),
				],
			}),
		];
		await syncSpace('s1');
		expect(asked).toEqual([null, 'c1']);
		expect(amounts()).toEqual([['r2', '1.5']]);
		// The server sends rows again within its margin.
		await syncSpace('s1');
		expect(asked.at(-1)).toBe('c2');
		expect(amounts()).toEqual([['r2', '1.5']]);
	});

	it('a break between pages repeats a page and skips none', async () => {
		answers = [first({ hasMore: true }), 'NETWORK'];
		await keepAndSync('s1');
		expect(asked).toEqual([null, 'c1']);
		// Not read before everything is there.
		expect(readableCopy('s1')).toBeNull();
		expect(keptSpaces().get('s1')).toMatchObject({
			cursor: 'c1',
			failed: true,
		});
		answers = [page({ cursor: 'c2', stockItems: [row('r2', 'p1', '1')] })];
		await syncSpace('s1');
		expect(asked.at(-1)).toBe('c1');
		expect(amounts()).toEqual([
			['r1', '2'],
			['r2', '1'],
		]);
	});

	it('a page that cannot be written leaves neither rows nor cursor', async () => {
		await keepAndSync('s1');
		const broken = page({
			cursor: 'c2',
			stockItems: [row('r2', 'p1', '1')],
			// Fails late: every setting has a product.
			settings: [{}] as never,
		});
		expect(() => writePages('s1', [broken])).toThrow();
		expect(amounts()).toEqual([['r1', '2']]);
		expect(keptSpaces().get('s1')!.cursor).toBe('c1');
	});

	it('deleted products and places take everything along', async () => {
		answers = [
			first({
				products: [
					product('p1', 'Milch', {
						codes: ['123', '456'],
						units: [
							{
								id: 'u1',
								name: 'Karton',
								factor: '12',
								codes: ['456'],
							},
						],
					}),
					product('p2', 'Brot'),
				],
				stockItems: [
					row('r1', 'p1', '2'),
					row('r2', 'p2', '1'),
					row('r3', 'p2', '3', { location: { id: 'l2' } }),
				],
				settings: [
					{
						productId: 'p1',
						minQuantity: '1',
						reorderQuantity: null,
						reorderUnitId: null,
						defaultLocationId: 'l1',
						revision: 1,
					},
				],
			}),
			page({ deletedProductIds: ['p1'], deletedLocationIds: ['l2'] }),
		];
		await keepAndSync('s1');
		await syncSpace('s1');
		expect(amounts()).toEqual([['r2', '1']]);
		expect(copyProduct('s1', 'p1')).toBeNull();
		expect(copyCode('s1', '456')).toBeNull();
		expect(copyLocations('s1').map((l) => l.id)).toEqual(['l1']);
		const db = openDatabaseSync('wirestock-copy.db');
		for (const table of ['unit', 'code', 'setting'])
			expect(db.getAllSync(`SELECT * FROM ${table}`)).toEqual([]);
	});

	it('a merge moves codes and rows to the kept product', async () => {
		answers = [
			first({
				products: [
					product('p1', 'Milch', { codes: ['1'] }),
					product('p2', 'Milch 1 l', { codes: ['2'] }),
				],
				stockItems: [
					row('r1', 'p1', '2'),
					row('r2', 'p2', '3'),
					row('r3', 'p2', '4', { expiresOn: '2099-01-01' }),
				],
			}),
			page({
				products: [
					product('p1', 'Milch', { codes: ['1', '2'], revision: 2 }),
				],
				deletedProductIds: ['p2'],
				stockItems: [
					row('r1', 'p1', '5', { updatedAt: at(1) }),
					row('r2', 'p2', '0', { updatedAt: at(1) }),
					row('r3', 'p1', '4', {
						updatedAt: at(1),
						expiresOn: '2099-01-01',
					}),
				],
			}),
		];
		await keepAndSync('s1');
		await syncSpace('s1');
		expect(amounts()).toEqual([
			['r3', '4'],
			['r1', '5'],
		]);
		expect(copyCode('s1', '2')?.product.id).toBe('p1');
	});

	it('only lost access deletes the copy', async () => {
		await keepAndSync('s1');
		for (const error of [
			'NETWORK',
			'502',
			'RATE_LIMIT',
			'WC-SUS',
			'A-2FA',
		]) {
			answers = [error];
			await syncSpace('s1');
			expect(amounts()).toEqual([['r1', '2']]);
			expect(readableCopy('s1')?.failed).toBe(true);
		}
		for (const error of ['NOT_FOUND', 'A-FORBIDDEN']) {
			answers = [error];
			await keepAndSync('s1');
			expect(keptSpaces().has('s1')).toBe(false);
			expect(amounts()).toEqual([]);
			answers = [first()];
			// Access again: opening the space keeps it as before.
			openedSpace('s1');
			await vi.waitFor(() => expect(amounts()).toHaveLength(1));
			await syncSpace('s1');
		}
	});

	it('nothing is written after a sign-out during a sync', async () => {
		let release = () => {};
		answers = [
			() =>
				new Promise<Changes>((resolve) => {
					release = () => resolve(first());
				}),
		];
		const sync = keepAndSync('s1');
		await vi.waitFor(() => expect(asked).toHaveLength(1));
		await clearSession();
		expect([...files.keys()]).toEqual([]);
		await setToken('t2');
		setAccount('b');
		openCopy('b');
		keepSpace('s1');
		release();
		await sync;
		expect(amounts()).toEqual([]);
		expect(keptSpaces().get('s1')).toMatchObject({ cursor: null });
	});

	it('a space removed and asked for again during a sync starts anew', async () => {
		let release = () => {};
		await keepAndSync('s1');
		answers = [
			() =>
				new Promise<Changes>((resolve) => {
					release = () => resolve(page({ cursor: 'c9' }));
				}),
			first(),
		];
		const sync = syncSpace('s1');
		await vi.waitFor(() => expect(asked).toHaveLength(2));
		removeSpace('s1');
		const later = keepAndSync('s1');
		release();
		await Promise.all([sync, later]);
		expect(asked).toEqual([null, 'c1', null]);
		expect(amounts()).toEqual([['r1', '2']]);
	});

	it('loads everything again once a week and swaps in one step', async () => {
		await keepAndSync('s1');
		vi.useFakeTimers({
			toFake: ['Date'],
			now: Date.now() + 8 * 86_400_000,
		});
		answers = [
			page({ hasMore: true, products: [product('p2', 'Brot')] }),
			() => {
				// The old copy serves while the pages come.
				expect(amounts()).toEqual([['r1', '2']]);
				return page({
					cursor: 'c5',
					locations: [place('l1', 'Küche')],
					stockItems: [row('r9', 'p2', '7')],
				});
			},
			page({ cursor: 'c6' }),
		];
		await syncSpace('s1');
		expect(asked).toEqual([null, null, 'c1']);
		expect(amounts()).toEqual([['r9', '7']]);
		expect(copyProduct('s1', 'p1')).toBeNull();
		await syncSpace('s1');
		expect(asked.at(-1)).toBe('c5');
	});

	it('loads again when the server says the catalog looks different', async () => {
		await keepAndSync('s1');
		answers = [
			page({ reload: true }),
			first({ cursor: 'c7', products: [product('p1', 'H-Milch')] }),
		];
		await syncSpace('s1');
		expect(asked).toEqual([null, 'c1', null]);
		expect(copyProduct('s1', 'p1')?.name).toBe('H-Milch');
		expect(keptSpaces().get('s1')!.cursor).toBe('c7');
	});

	it('the weekly load does not undo a booking stored meanwhile', async () => {
		await keepAndSync('s1');
		vi.useFakeTimers({
			toFake: ['Date'],
			now: Date.now() + 8 * 86_400_000,
		});
		answers = [
			() => {
				// Another request's answer arrives while the pages come.
				writeRows('s1', {
					stockItems: [
						row('r1', 'p1', '0', { updatedAt: at(5) }),
						row('r2', 'p1', '1', { updatedAt: at(5) }),
					],
				});
				return first({ cursor: 'c5' });
			},
			first({
				cursor: 'c6',
				stockItems: [row('r2', 'p1', '1', { updatedAt: at(5) })],
			}),
		];
		await syncSpace('s1');
		expect(amounts()).toEqual([['r2', '1']]);
		expect(keptSpaces().get('s1')!.cursor).toBe('c1');
		// The next one tries again.
		await syncSpace('s1');
		expect(asked).toEqual([null, null, null]);
		expect(keptSpaces().get('s1')!.cursor).toBe('c6');
	});

	it('waits for a server that is new enough; the copy shows meanwhile', async () => {
		await keepAndSync('s1');
		confirmServer(undefined);
		await syncAll();
		await syncSpace('s1');
		expect(asked).toHaveLength(1);
		expect(amounts()).toEqual([['r1', '2']]);
		confirmServer('https://stock.example.com');
		await syncAll();
		expect(asked).toEqual([null, 'c1']);
	});

	it('a full disk does not keep the copy of a lost space readable', async () => {
		await keepAndSync('s1');
		const db = openDatabaseSync('wirestock-copy.db');
		db.execSync(
			`CREATE TRIGGER full BEFORE DELETE ON stock
			BEGIN SELECT RAISE(ABORT, 'disk full'); END`
		);
		answers = ['NOT_FOUND'];
		await expect(syncSpace('s1')).resolves.toBeUndefined();
		expect(readableCopy('s1')).toBeNull();
		expect(keptSpaces().has('s1')).toBe(false);
		expect(amounts()).toHaveLength(1);

		// With room again the next start deletes what is left.
		db.execSync('DROP TRIGGER full');
		vi.resetModules();
		const copy = await import('./copy');
		copy.openCopy('a');
		expect(copy.copyStock('s1')).toEqual([]);
	});

	it('one sync at a time per space, a call meanwhile runs it once more', async () => {
		const calls: Promise<void>[] = [];
		answers = [
			() => {
				calls.push(syncSpace('s1'), syncSpace('s1'));
				return first();
			},
			page({ cursor: 'c2' }),
		];
		await keepAndSync('s1');
		await Promise.all(calls);
		expect(asked).toEqual([null, 'c1']);
	});
});

describe('which spaces and whose', () => {
	it('opened ones, but not one removed by hand', async () => {
		openedSpace('s1');
		await syncSpace('s1');
		expect(amounts()).toHaveLength(1);
		removeSpace('s1');
		expect(amounts()).toEqual([]);
		expect(removedByHand('s1')).toBe(true);
		openedSpace('s1');
		expect(keptSpaces().has('s1')).toBe(false);
		answers = [first()];
		await keepAndSync('s1');
		expect(amounts()).toHaveLength(1);
		expect(removedByHand('s1')).toBe(false);
	});

	it('spaces never mix', async () => {
		await keepAndSync('s1');
		answers = [first({ stockItems: [row('r1', 'p1', '9')] })];
		await keepAndSync('s2');
		expect(amounts('s1')).toEqual([['r1', '2']]);
		expect(amounts('s2')).toEqual([['r1', '9']]);
		removeSpace('s2');
		expect(amounts('s1')).toEqual([['r1', '2']]);
	});

	it('survives a restart, not another account, server or version', async () => {
		const reopen = async (account: string) => {
			vi.resetModules();
			const copy = await import('./copy');
			copy.openCopy(account);
			return copy;
		};
		await keepAndSync('s1');
		expect((await reopen('a')).copyStock('s1')).toHaveLength(1);

		openDatabaseSync('wirestock-copy.db').execSync(
			'PRAGMA user_version = 99'
		);
		const newer = await reopen('a');
		expect(newer.copyStock('s1')).toEqual([]);
		// Still kept: it loads again.
		expect(newer.keptSpaces().get('s1')).toMatchObject({
			cursor: null,
			complete: false,
		});

		answers = [first()];
		openCopy(null);
		openCopy('a');
		await syncSpace('s1');
		expect((await reopen('b')).copyStock('s1')).toEqual([]);

		answers = [first()];
		openCopy(null);
		openCopy('a');
		await syncSpace('s1');
		setServerUrl('https://other.example.com');
		expect((await reopen('a')).copyStock('s1')).toEqual([]);
	});

	it('sign-out leaves no file behind', async () => {
		await keepAndSync('s1');
		expect(files.size).toBeGreaterThan(0);
		await clearSession();
		expect([...files.keys()]).toEqual([]);
		expect(amounts()).toEqual([]);
	});
});

describe('the data of the modules', () => {
	const hammer = product('p2', 'Bohrhammer', { tracking: 'serial' });

	it('a new kind comes with its page and goes again', async () => {
		answers = [
			first({
				hasMore: true,
				products: [
					hammer,
					product('p3', 'Kabel', {
						tracking: 'batch',
						customFields: [{ fieldId: 'f1', value: 'rot' }],
					}),
				],
				stockItems: [row('r2', 'p2', '1', { lotId: 'n1' })],
				lots: [lot('n1', 'p2', 'SN-1'), lot('n2', 'p2', 'SN-2')],
				customFields: [
					field('f2', 'Prüfung', { type: 'date', position: 2 }),
				],
			}),
			page({
				cursor: 'c2',
				lots: [
					lot('n3', 'p2', 'SN-3'),
					lot('b1', 'p3', 'L-7', {
						kind: 'batch',
						expiresOn: '2031-05-01',
					}),
				],
				customFields: [
					field('f1', 'Farbe', {
						type: 'choice',
						choices: [{ id: 'rot', name: 'Rot', removed: false }],
						categories: ['Kabel'],
						required: true,
					}),
				],
				projects: [
					project('j1', 'Umbau Süd', { customer: 'Müller' }),
					project('j2', 'Altbau', { status: 'closed' }),
				],
				assignments: [
					assignment('a1', 'n2', {
						project: { id: 'j2' },
						dueOn: '2031-01-15',
					}),
				],
			}),
		];
		await keepAndSync('s1');
		expect(asked).toEqual([null, 'c1']);
		expect(copyProduct('s1', 'p3')).toMatchObject({
			tracking: 'batch',
			customFields: [{ fieldId: 'f1', value: 'rot' }],
		});
		expect(copyStock('s1')[0]!.lotId).toBe('n1');
		expect(copyFields('s1')).toEqual([
			field('f1', 'Farbe', {
				type: 'choice',
				choices: [{ id: 'rot', name: 'Rot', removed: false }],
				categories: ['Kabel'],
				required: true,
			}),
			field('f2', 'Prüfung', { type: 'date', position: 2 }),
		]);
		expect(
			copyLots('s1', { productId: 'p2' }).map((l) => [l.code, l.status])
		).toEqual([
			['SN-1', 'available'],
			['SN-2', 'issued'],
			['SN-3', 'gone'],
		]);
		// Whatever the case, as the server compares codes.
		expect(copyLots('s1', { code: 'l-7' })).toEqual([
			{
				...lot('b1', 'p3', 'L-7', {
					kind: 'batch',
					expiresOn: '2031-05-01',
				}),
				status: 'gone',
			},
		]);
		expect(copyProjects('s1', 'muller').map((p) => p.id)).toEqual(['j1']);
		expect(copyAssignments('s1')).toMatchObject([
			{
				id: 'a1',
				lot: { id: 'n2', code: 'SN-2' },
				product: { id: 'p2' },
				person: { userId: null, name: 'Kim' },
				project: { id: 'j2' },
				dueOn: '2031-01-15',
				from: { id: 'l1', name: expect.any(String) as string },
			},
		]);

		answers = [
			page({
				cursor: 'c3',
				returnedAssignmentIds: ['a1'],
				deletedCustomFieldIds: ['f2'],
				deletedProductIds: ['p3'],
				stockItems: [
					row('r3', 'p2', '1', { lotId: 'n2', updatedAt: at(1) }),
				],
			}),
			page({ cursor: 'c4', deletedProjectIds: ['j1'] }),
		];
		await syncSpace('s1');
		expect(copyAssignments('s1')).toEqual([]);
		// Closed, and nothing that is shown names it any more.
		expect(copyProjects('s1').map((p) => p.id)).toEqual(['j1']);
		expect(copyFields('s1').map((f) => f.id)).toEqual(['f1']);
		expect(copyLots('s1').map((l) => [l.id, l.status])).toEqual([
			['n1', 'available'],
			['n2', 'available'],
			['n3', 'gone'],
		]);
		await syncSpace('s1');
		expect(copyProjects('s1')).toEqual([]);
	});

	it('a page asked for before a return does not hand the device out again', async () => {
		const out = first({
			lots: [lot('n1', 'p1', 'SN-1')],
			assignments: [assignment('a1', 'n1', { updatedAt: at(1) })],
		});
		answers = [out];
		await keepAndSync('s1');
		writeRows('s1', { returnedAssignmentIds: ['a1'] });
		expect(copyAssignments('s1')).toEqual([]);
		expect(copyLots('s1')[0]!.status).not.toBe('issued');
		writePages('s1', [out]);
		expect(copyAssignments('s1')).toEqual([]);
	});

	it('an older answer about a device that is out does not undo a newer one', async () => {
		answers = [
			first({
				lots: [lot('n1', 'p1', 'SN-1')],
				assignments: [
					assignment('a1', 'n1', {
						dueOn: '2031-02-01',
						updatedAt: at(5),
					}),
				],
			}),
		];
		await keepAndSync('s1');
		writePages('s1', [
			page({
				assignments: [
					assignment('a1', 'n1', {
						dueOn: '2031-01-01',
						updatedAt: at(1),
					}),
				],
			}),
		]);
		expect(copyAssignments('s1')[0]!.dueOn).toBe('2031-02-01');
	});

	it('goes with the space', async () => {
		answers = [
			first({
				lots: [lot('n1', 'p1', 'SN-1')],
				customFields: [field('f1', 'Farbe')],
				projects: [project('j1', 'Umbau')],
				assignments: [assignment('a1', 'n1')],
			}),
		];
		await keepAndSync('s1');
		removeSpace('s1');
		for (const table of ['lot', 'field', 'project', 'assignment'])
			expect(copyDb()!.getAllSync(`SELECT * FROM ${table}`)).toEqual([]);
	});

	it('knows which modules are on, and no list is read anew for that', async () => {
		await keepAndSync('s1');
		const { version } = readableCopy('s1')!;
		expect(readableCopy('s1')!.modules).toEqual(['expiry', 'shopping']);
		await syncSpace('s1');
		expect(readableCopy('s1')!.version).toBe(version);
		answers = [page({ modules: ['expiry', 'inventory'] })];
		await syncSpace('s1');
		vi.resetModules();
		const copy = await import('./copy');
		copy.openCopy('a');
		expect(copy.readableCopy('s1')!.modules).toEqual([
			'expiry',
			'inventory',
		]);
	});

	it('a copy of 0.3.0 loads again, and its waiting bookings go out', async () => {
		await keepAndSync('s1');
		onlineManager.setOnline(false);
		confirmServer(undefined);
		enqueue({
			id: 'm1',
			spaceId: 's1',
			mutation: 'book',
			label: 'Milch',
			variables: {
				input: {
					movementId: 'm1',
					spaceId: 's1',
					type: 'consume',
					productId: 'p1',
					locationId: 'l1',
					stockItemId: 'r1',
					quantity: '1',
					occurredAt: at(5),
				},
			},
			names: {
				product: { id: 'p1', name: 'Milch', baseUnit: 'l' },
				location: { id: 'l1', name: 'Küche' },
				// As 0.3.0 stored it: without a lot.
				row: { expiresOn: null, openedOn: null },
			},
		});
		const old = openDatabaseSync('wirestock-copy.db');
		old.execSync(
			'DROP TABLE lot; DROP TABLE field; DROP TABLE project; DROP TABLE assignment; PRAGMA user_version = 3'
		);

		vi.resetModules();
		const auth = await import('./auth');
		await auth.setToken('t');
		auth.setAccount('a');
		const copy = await import('./copy');
		const queue = await import('./queue');
		const sync = await import('./copySync');
		const { stockOf: shown } = await import('./shownStock');
		copy.openCopy('a');
		expect(copy.keptSpaces().get('s1')).toMatchObject({
			cursor: null,
			complete: false,
		});
		expect(queue.unsentCount('s1')).toBe(1);

		const sent: unknown[] = [];
		other = (request) => {
			sent.push(request.variables.input);
			return {
				book: {
					stockItems: [
						{
							...row('r1', 'p1', '1', { updatedAt: at(1) }),
							product: { id: 'p1' },
						},
					],
				},
			};
		};
		answers = [
			first({ stockItems: [row('r1', 'p1', '1', { updatedAt: at(1) })] }),
			page({ cursor: 'c2' }),
		];
		(await import('./config')).confirmServer('https://stock.example.com');
		(await import('@tanstack/react-query')).onlineManager.setOnline(true);
		await sync.syncSpace('s1');
		expect(sent).toEqual([
			expect.objectContaining({ movementId: 'm1', quantity: '1' }),
		]);
		expect(queue.unsentCount('s1')).toBe(0);
		expect(shown('s1').map((r) => r.quantity)).toEqual(['1']);
	});
});

describe('reading', () => {
	it('searches like the server, umlauts included', async () => {
		answers = [
			first({
				products: [
					product('p1', 'Äpfel', {
						category: 'Obst',
						tags: ['Bio', 'Süß'],
						codes: ['4006381333931', 'AB-1'],
					}),
					product('p2', 'Schraube 100%', {
						manufacturer: 'Würth',
						manufacturerNumber: 'WN_77',
					}),
				],
				stockItems: [row('r1', 'p1', '2'), row('r2', 'p2', '5')],
			}),
		];
		await keepAndSync('s1');
		const found = (search: string) =>
			copyStock('s1', { search }).map((r) => r.id);
		for (const word of [
			'äpfel',
			'ÄPF',
			'apfel',
			' obst ',
			'bio',
			'süss',
			'4006381 3339',
			'ab-1',
		])
			expect(found(word), word).toEqual(['r1']);
		for (const word of ['würth', 'WURTH', 'wn_77', '100%'])
			expect(found(word), word).toEqual(['r2']);
		// No wildcards, no match across fields or in parts of codes and names.
		for (const word of ['%', '_']) expect(found(word)).toEqual(['r2']);
		expect(found('birne')).toEqual([]);
		expect(found('')).toEqual(['r1', 'r2']);
	});

	it('finds codes, also those of a unit; an unknown one stays offline', async () => {
		const box = { id: 'u1', name: 'Karton', factor: '12', codes: ['99'] };
		answers = [
			first({
				products: [
					product('p1', 'Milch', {
						codes: ['12', '99'],
						units: [box],
					}),
				],
			}),
		];
		await keepAndSync('s1');
		const lookup = vi.fn();
		expect(await resolveCode('s1', '1 2', false, lookup)).toMatchObject({
			kind: 'product',
			product: { id: 'p1' },
			unit: null,
		});
		expect(await resolveCode('s1', '99', true, lookup)).toMatchObject({
			product: { id: 'p1', units: [box] },
			unit: { id: 'u1', factor: '12' },
		});
		expect(await resolveCode('s1', '77', false, lookup)).toEqual({
			kind: 'offline',
		});
		expect(lookup).not.toHaveBeenCalled();
		// Another space's codes do not count.
		expect(await resolveCode('s2', '12', false, lookup)).toEqual({
			kind: 'offline',
		});
	});

	it('a code asked for online brings its product into the copy', async () => {
		await keepAndSync('s1');
		const box = { id: 'u1', name: 'Karton', factor: '12', codes: ['99'] };
		const found = product('p1', 'Milch', {
			revision: 2,
			codes: ['99'],
			units: [box],
		});
		other = () => ({
			lookupCode: { product: found, unit: box, existsInCatalog: true },
		});
		expect(await resolveCode('s1', '99', true)).toMatchObject({
			unit: { id: 'u1' },
		});
		expect(copyProduct('s1', 'p1')?.units).toEqual([box]);
	});

	it('a new place is there at once; without a network nothing waits', async () => {
		await keepAndSync('s1');
		const input = {
			spaceId: 's1',
			name: 'Keller',
			type: 'room' as const,
			parentId: null,
			movable: false,
		};
		other = () => ({ createLocation: place('l9', 'Keller') });
		expect((await createPlace(input)).id).toBe('l9');
		expect(copyLocations('s1').map((l) => l.name)).toContain('Keller');
		other = () => {
			throw new TypeError('Network failed');
		};
		await expect(createPlace(input)).rejects.toThrow();
		expect(queueState().pending).toEqual([]);
	});

	it('amounts stay text', async () => {
		answers = [
			first({ stockItems: [row('r1', 'p1', '123456789012345.678')] }),
		];
		await keepAndSync('s1');
		expect(amounts()).toEqual([['r1', '123456789012345.678']]);
	});

	it('an older answer does not undo a newer one', async () => {
		await keepAndSync('s1');
		writeRows('s1', {
			products: [product('p1', 'Neu', { revision: 3 })],
			stockItems: [
				row('r1', 'p1', '0', { updatedAt: at(5) }),
				row('r2', 'p1', '4', { updatedAt: at(5) }),
			],
		});
		expect(amounts()).toEqual([['r2', '4']]);
		// Asked for before the booking.
		writePages('s1', [
			page({
				products: [product('p1', 'Alt', { revision: 2 })],
				stockItems: [row('r1', 'p1', '2'), row('r2', 'p1', '1')],
			}),
		]);
		expect(amounts()).toEqual([['r2', '4']]);
		expect(copyProduct('s1', 'p1')?.name).toBe('Neu');
	});
});

describe('waiting bookings', () => {
	const milk = { id: 'p1', name: 'Milch', baseUnit: 'l' };
	const kitchen = { id: 'l1', name: 'Küche' };
	const consume = (movementId: string, quantity: string) =>
		book(
			{
				movementId,
				spaceId: 's1',
				type: 'consume',
				product: milk,
				location: kitchen,
				row: copyStock('s1')[0],
				quantity,
			},
			'de'
		);
	const shown = (filter = {}) =>
		stockOf('s1', filter).map((r) => [r.product.name, r.quantity]);
	const answered = (rows: Partial<Row>[]) => ({
		book: {
			stockItems: rows.map((r) => ({ ...copyStock('s1')[0], ...r })),
		},
	});

	it('the shown stock never jumps back when a booking was sent', async () => {
		await keepAndSync('s1');
		answers = ['NETWORK'];
		onlineManager.setOnline(false);
		other = () => {
			throw new TypeError('Network failed');
		};
		consume('m1', '0.5');
		await flush();
		consume('m2', '1');
		await flush();
		expect(amounts()).toEqual([['r1', '2']]);
		expect(shown()).toEqual([['Milch', '0.5']]);

		const seen: string[][] = [];
		const stop = subscribeQueue(() => seen.push(...shown()));
		const left = ['1.5', '0.5'];
		const sent: { sentAt: string; occurredAt: string }[] = [];
		onlineManager.setOnline(true);
		other = ({ variables }) => {
			sent.push(variables.input);
			return answered([
				{ quantity: left.shift(), updatedAt: at(sent.length) },
			]);
		};
		await flush();
		stop();
		expect(queueState().pending).toEqual([]);
		expect(seen.length).toBeGreaterThan(1);
		for (const now of seen) expect(now).toEqual(['Milch', '0.5']);
		expect(amounts()).toEqual([['r1', '0.5']]);
		expect(sent[0]!.sentAt >= sent[0]!.occurredAt).toBe(true);
	});

	it('a booking whose answer was lost does not count twice', async () => {
		await keepAndSync('s1');
		const server = { quantity: '2', updatedAt: at(0) };
		let lost = true;
		other = () => {
			// Booked once; the answer gets lost.
			server.quantity = '1';
			server.updatedAt = at(1);
			if (lost) throw new TypeError('Network failed');
			return answered([server]);
		};
		answers = [
			() =>
				page({
					cursor: 'c2',
					stockItems: [
						row('r1', 'p1', server.quantity, {
							updatedAt: server.updatedAt,
						}),
					],
				}),
		];
		consume('m1', '1');
		await flush();
		// Opening the space, the timer, pull to refresh.
		openedSpace('s1');
		await syncAll();
		await syncSpace('s1');
		expect(shown()).toEqual([['Milch', '1']]);
		expect(asked).toEqual([null]);
		// A page on its way when the booking goes out is not stored either.
		lost = false;
		await syncAll();
		expect(queueState().pending).toEqual([]);
		expect(shown()).toEqual([['Milch', '1']]);
		expect(asked).toEqual([null, 'c1']);
		expect(readableCopy('s1')).toMatchObject({
			cursor: 'c2',
			failed: false,
		});
	});

	it('a page asked for before a booking went out is not stored', async () => {
		await keepAndSync('s1');
		let fail = () => {};
		other = () =>
			new Promise((_resolve, reject) => {
				fail = () => reject(new TypeError('Network failed'));
			});
		answers = [
			() => {
				consume('m1', '1');
				return page({
					cursor: 'c2',
					stockItems: [row('r1', 'p1', '1', { updatedAt: at(1) })],
				});
			},
		];
		await syncSpace('s1');
		expect(shown()).toEqual([['Milch', '1']]);
		expect(keptSpaces().get('s1')!.cursor).toBe('c1');
		fail();
		await flush();
	});

	it('an entry that never gets an answer does not block the sync for ever', async () => {
		await keepAndSync('s1');
		other = () => {
			throw new TypeError('Network failed');
		};
		consume('m1', '1');
		await flush();
		answers = [page({ cursor: 'c2' })];
		await syncSpace('s1');
		expect(keptSpaces().get('s1')!.cursor).toBe('c1');
		vi.useFakeTimers({
			toFake: ['Date'],
			now: Date.now() + 25 * 3_600_000,
		});
		await syncSpace('s1');
		expect(keptSpaces().get('s1')!.cursor).toBe('c2');
	});

	it('a crash between the copy and the queue ends in the right amount', async () => {
		await keepAndSync('s1');
		other = () => {
			throw new TypeError('Network failed');
		};
		consume('m1', '1');
		await flush();
		// The rows of the answer were stored, the entry not yet removed.
		const rows = [
			row('r1', 'p1', '1', { updatedAt: at(1) }),
		] as Changes['stockItems'];
		writeRows('s1', { stockItems: rows });
		other = () => answered([{ quantity: '1', updatedAt: at(1) }]);
		await syncAll();
		expect(queueState().pending).toEqual([]);
		expect(shown()).toEqual([['Milch', '1']]);
	});

	it('a booking finds its row by place and dates once that was used up', async () => {
		await keepAndSync('s1');
		onlineManager.setOnline(false);
		const offline = () => {
			throw new TypeError('Network failed');
		};
		other = offline;
		const [milkRow] = copyStock('s1');
		const use = (movementId: string, quantity: string) =>
			book(
				{
					movementId,
					spaceId: 's1',
					type: 'consume',
					product: milk,
					location: kitchen,
					row: milkRow,
					quantity,
				},
				'de'
			);
		use('m1', '2');
		book(
			{
				movementId: 'm2',
				spaceId: 's1',
				type: 'receive',
				product: milk,
				location: kitchen,
				quantity: '1',
			},
			'de'
		);
		use('m3', '1');
		await flush();
		expect(shown()).toEqual([]);
		const seen: number[] = [];
		const stop = subscribeQueue(() => seen.push(shown().length));
		let sent = 0;
		// Only the first gets through.
		other = () =>
			sent++
				? offline()
				: answered([{ quantity: '0', updatedAt: at(1) }]);
		await flush();
		stop();
		expect(queueState().pending.map((e) => e.id)).toEqual(['m2', 'm3']);
		expect(shown()).toEqual([]);
		expect(seen.every((n) => n === 0)).toBe(true);
		// Without the receipt the row goes below zero, as on the server.
		const { pending } = queueState();
		expect(
			stockOf('s1', {}, { pending: pending.slice(1), failed: [] })
		).toMatchObject([{ quantity: '-1', needsReview: true }]);
	});

	it('the shown rows are in the order of the server', async () => {
		answers = [
			first({
				products: [product('p1', 'Milch'), product('p2', 'Zucker')],
				stockItems: [
					row('r1', 'p1', '2', { expiresOn: '2099-01-05' }),
					row('r2', 'p1', '2'),
					row('r3', 'p2', '1'),
				],
			}),
		];
		await keepAndSync('s1');
		other = () => {
			throw new TypeError('Network failed');
		};
		book(
			{
				movementId: 'm1',
				spaceId: 's1',
				type: 'open',
				product: milk,
				location: kitchen,
				row: copyStock('s1')[0],
				quantity: '1',
				openedOn: '2026-12-30',
				expiresOn: '2099-01-02',
			},
			'de'
		);
		expect(
			stockOf('s1').map((r) => [r.product.name, r.expiresOn, r.quantity])
		).toEqual([
			['Milch', '2099-01-02', '1'],
			['Milch', '2099-01-05', '1'],
			['Milch', null, '2'],
			['Zucker', null, '1'],
		]);
	});

	it('sentAt is new with every attempt and not stored', async () => {
		await keepAndSync('s1');
		vi.useFakeTimers({ now: new Date('2026-12-30T10:00:00Z') });
		const sent: { sentAt: string; occurredAt: string }[] = [];
		other = ({ variables }) => {
			sent.push(variables.input);
			throw new TypeError('Network failed');
		};
		consume('m1', '1');
		await flush();
		vi.setSystemTime(new Date('2026-12-30T12:00:00Z'));
		await flush();
		expect(sent.map((s) => [s.occurredAt, s.sentAt])).toEqual([
			['2026-12-30T10:00:00.000Z', '2026-12-30T10:00:00.000Z'],
			['2026-12-30T10:00:00.000Z', '2026-12-30T12:00:00.000Z'],
		]);
		expect(queueState().pending[0]!.variables.input).not.toHaveProperty(
			'sentAt'
		);
	});

	it('refused ones and those of others do not count', async () => {
		await keepAndSync('s1');
		other = () => {
			throw new TypeError('Network failed');
		};
		consume('m1', '1');
		await flush();
		const [entry] = queueState().pending;
		expect(shown()).toEqual([['Milch', '1']]);
		for (const state of [
			{ pending: [], failed: [entry!] },
			{ pending: [{ ...entry!, accountId: 'b' }], failed: [] },
			{ pending: [{ ...entry!, spaceId: 's2' }], failed: [] },
		])
			expect(stockOf('s1', {}, state)).toMatchObject([{ quantity: '2' }]);
	});

	it('count for the place and the search they lead to', async () => {
		answers = [
			first({
				products: [product('p1', 'Milch'), product('p2', 'Äpfel')],
			}),
		];
		await keepAndSync('s1');
		other = () => {
			throw new TypeError('Network failed');
		};
		// As an app before 0.3 stored it: without names.
		const old = (id: string, input: object) =>
			enqueue({
				id,
				spaceId: 's1',
				mutation: 'book',
				variables: {
					input: { movementId: id, spaceId: 's1', ...input },
				},
				label: id,
			});
		old('m1', {
			type: 'move',
			productId: 'p1',
			locationId: 'l1',
			toLocationId: 'l2',
			stockItemId: 'r1',
			quantity: '1',
		});
		old('m2', {
			type: 'receive',
			productId: 'p2',
			locationId: 'l2',
			quantity: '3',
		});
		expect(shown()).toEqual([
			['Äpfel', '3'],
			['Milch', '1'],
			['Milch', '1'],
		]);
		expect(shown({ locationId: 'l2' })).toEqual([
			['Äpfel', '3'],
			['Milch', '1'],
		]);
		expect(shown({ locationId: 'l1' })).toHaveLength(3);
		expect(shown({ search: 'äpfel' })).toEqual([['Äpfel', '3']]);
		expect(shown({ search: 'milch' })).toHaveLength(2);
		expect(shown({ productId: 'p2' })).toEqual([['Äpfel', '3']]);
	});

	it('a row without a date has the one of its batch, for the order and the reminders', async () => {
		answers = [
			first({
				products: [product('p1', 'Lack', { tracking: 'batch' })],
				stockItems: [
					row('r1', 'p1', '1'),
					row('r2', 'p1', '1', { expiresOn: '2031-06-01' }),
					row('r3', 'p1', '1', { lotId: 'b1' }),
				],
				lots: [
					lot('b1', 'p1', 'L-1', {
						kind: 'batch',
						expiresOn: '2031-01-01',
					}),
				],
			}),
			// Only the batch changes.
			page({
				lots: [
					lot('b1', 'p1', 'L-1', {
						kind: 'batch',
						expiresOn: '2031-08-01',
					}),
				],
			}),
		];
		await keepAndSync('s1');
		const shown = () =>
			stockOf('s1').map((r) => [r.id, r.expiresOn, expiryOf(r)]);
		expect(shown()).toEqual([
			['r3', null, '2031-01-01'],
			['r2', '2031-06-01', '2031-06-01'],
			['r1', null, null],
		]);
		expect(copyStock('s1')[0]!.lot).toEqual({
			kind: 'batch',
			code: 'L-1',
			expiresOn: '2031-01-01',
		});
		await syncSpace('s1');
		expect(shown().map(([id]) => id)).toEqual(['r2', 'r3', 'r1']);
		other = ({ query }) => {
			if (query.includes('AppMe')) return { me: { organizations: [] } };
			if (query.includes('AppSpaces'))
				return {
					spaces: [
						{
							id: 's1',
							modules: ['expiry'],
							myRole: 'manager',
							kind: 'personal',
						},
					],
				};
			if (query.includes('AppSettings'))
				return { mySettings: { expiryDays: 7 } };
			throw new Error(query);
		};
		expect((await load()).spaces[0]!.items.map((i) => i.expiresOn)).toEqual(
			['2031-06-01', '2031-08-01', null]
		);
	});

	it('reminders come from the copy, without what waits to be used up', async () => {
		answers = [
			first({
				products: [product('p1', 'Milch'), product('p2', 'Zucker')],
				stockItems: [
					row('r1', 'p1', '2', { expiresOn: '2099-01-01' }),
					row('r2', 'p2', '1', { expiresOn: '2099-01-02' }),
				],
			}),
		];
		await keepAndSync('s1');
		const ownSpaces = {
			spaces: [
				{
					id: 's1',
					modules: ['expiry'],
					myRole: 'manager',
					kind: 'personal',
				},
			],
		};
		other = ({ query }) => {
			if (query.includes('AppBook'))
				throw new TypeError('Network failed');
			if (query.includes('AppMe')) return { me: { organizations: [] } };
			if (query.includes('AppSpaces')) return ownSpaces;
			if (query.includes('AppSettings'))
				return { mySettings: { expiryDays: 7 } };
			throw new Error(query);
		};
		consume('m1', '2');
		await flush();
		const { spaces } = await load();
		expect(spaces.map((s) => s.items)).toEqual([
			[{ name: 'Zucker', expiresOn: '2099-01-02', quantity: 1 }],
		]);
	});

	it('a receipt with a check-off counts too, and stays once sent', async () => {
		await keepAndSync('s1');
		const line = {
			id: 'i1',
			name: 'Milch',
			revision: 1,
			product: milk,
		};
		onlineManager.setOnline(false);
		other = () => {
			throw new TypeError('Network failed');
		};
		checkItem(
			's1',
			line,
			{ movementId: 'm1', locationId: 'l1', quantity: '3' },
			kitchen
		);
		await flush();
		expect(shown()).toEqual([['Milch', '5']]);
		other = () => ({
			checkShoppingItem: {
				id: 'i1',
				bookedStockItems: [
					{
						...copyStock('s1')[0],
						quantity: '5',
						updatedAt: at(3),
					},
				],
			},
		});
		await flush();
		expect(queueState().pending).toEqual([]);
		expect(shown()).toEqual([['Milch', '5']]);
	});

	it('without a copy the answer goes into the loaded lists', async () => {
		await keepAndSync('s1');
		const [milkRow] = copyStock('s1');
		removeSpace('s1');
		const whole = ['stock', 's1', null, '', null];
		const filtered = ['stock', 's1', 'l1', '', null];
		queryClient.setQueryData(whole, [milkRow]);
		queryClient.setQueryData(filtered, [milkRow]);
		other = () => ({
			book: {
				stockItems: [
					{ ...milkRow, quantity: '0' },
					{ ...milkRow, id: 'r2', quantity: '4' },
				],
			},
		});
		consume('m1', '1');
		await flush();
		expect(queryClient.getQueryData(whole)).toMatchObject([{ id: 'r2' }]);
		expect(queryClient.getQueryData(filtered)).toEqual([]);
	});

	it('count in the factor that was shown, whatever the server has now', async () => {
		const box = (factor: string) =>
			product('p1', 'Milch', {
				revision: Number(factor),
				units: [{ id: 'u1', name: 'Karton', factor, codes: [] }],
			});
		answers = [first({ products: [box('12')] })];
		await keepAndSync('s1');
		const sent: object[] = [];
		other = ({ variables }) => {
			sent.push(variables.input);
			throw new TypeError('Network failed');
		};
		book(
			{
				movementId: 'm1',
				spaceId: 's1',
				type: 'receive',
				product: milk,
				location: kitchen,
				quantity: '2',
				unit: { id: 'u1', name: 'Karton', factor: '12' },
			},
			'de'
		);
		await flush();
		expect(shown()).toEqual([['Milch', '26']]);
		writeRows('s1', { products: [box('20')] });
		expect(shown()).toEqual([['Milch', '26']]);
		expect(queueState().pending[0]!.label).toBe(
			'Zugang · Milch · 2 Karton (24 l)'
		);
		await flush();
		expect(sent).toHaveLength(2);
		for (const input of sent)
			expect(input).toMatchObject({
				quantity: '2',
				unitId: 'u1',
				unitFactor: '12',
			});
	});

	it('opening the last one: the opened row stays when the answer comes', async () => {
		answers = [
			first({
				stockItems: [row('r1', 'p1', '1', { expiresOn: '2099-01-20' })],
			}),
			page({ cursor: 'c2' }),
		];
		await keepAndSync('s1');
		const [last] = copyStock('s1');
		other = () => {
			throw new TypeError('Network failed');
		};
		book(
			{
				movementId: 'm1',
				spaceId: 's1',
				type: 'open',
				product: milk,
				location: kitchen,
				row: last,
				quantity: '1',
				openedOn: '2026-12-30',
				expiresOn: '2099-01-02',
			},
			'de'
		);
		await flush();
		const rows = () =>
			stockOf('s1').map((r) => [r.openedOn, r.expiresOn, r.quantity]);
		const after = [['2026-12-30', '2099-01-02', '1']];
		expect(rows()).toEqual(after);
		const seen: unknown[] = [];
		const stop = subscribeQueue(() => seen.push(rows()));
		other = () => ({
			book: {
				stockItems: [
					{ ...last, quantity: '0', updatedAt: at(1) },
					{
						...last,
						id: 'r2',
						openedOn: '2026-12-30',
						expiresOn: '2099-01-02',
						updatedAt: at(1),
					},
				],
			},
		});
		await flush();
		stop();
		expect(queueState().pending).toEqual([]);
		for (const now of seen) expect(now).toEqual(after);
		expect(stockOf('s1')[0]!.id).toBe('r2');
	});

	it('removing the space keeps them in the queue', async () => {
		await keepAndSync('s1');
		other = () => {
			throw new TypeError('Network failed');
		};
		consume('m1', '1');
		await flush();
		expect([unsentCount('s1'), unsentCount('s2')]).toEqual([1, 0]);
		removeSpace('s1');
		expect(queueState().pending).toHaveLength(1);
	});
});

describe('thumbnails', () => {
	const url = (id: string) => `/api/v1/files/${id}/thumb`;
	const pictures = (...ids: string[]) =>
		page({
			products: ids.map((id) => product(id, id, { imageUrl: url(id) })),
		});
	const serve = (broken: string[] = []) => {
		const asked: string[] = [];
		vi.stubGlobal(
			'fetch',
			vi.fn(async (to: string, init: RequestInit) => {
				const id = to.split('/').at(-2)!;
				asked.push(id);
				expect(init.headers).toEqual({ authorization: 'Bearer t' });
				return broken.includes(id)
					? new Response(null, { status: 404 })
					: new Response('x'.repeat(10));
			})
		);
		return asked;
	};

	it('come once, the oldest go over the limit and stay away', async () => {
		keepSpace('s1');
		writePages('s1', [pictures('a', 'b', 'c')]);
		const asked = serve();
		await fillThumbs(25);
		expect(asked).toEqual(['a', 'b', 'c']);
		expect(thumbUri(url('a'))).toBeNull();
		expect(thumbUri(url('c'))).toBe(`${THUMBS.uri}/c.webp`);
		expect(copySize().thumbs).toBe(20);
		await fillThumbs(25);
		expect(asked).toHaveLength(3);
	});

	it('a list asks neither the database nor the files for each row', async () => {
		keepSpace('s1');
		writePages('s1', [pictures('g')]);
		serve();
		await fillThumbs();
		const query = vi.spyOn(copyDb()!, 'getFirstSync');
		const all = vi.spyOn(copyDb()!, 'getAllSync');
		for (let i = 0; i < 100; i++)
			expect(thumbUri(url('g'))).toBe(`${THUMBS.uri}/g.webp`);
		expect(query).not.toHaveBeenCalled();
		expect(all).not.toHaveBeenCalled();
	});

	it('a space removed while its pictures load leaves none', async () => {
		keepSpace('s1');
		writePages('s1', [pictures('h', 'i', 'j')]);
		const asked = serve();
		const run = fillThumbs();
		await vi.waitFor(() => expect(asked).toHaveLength(1));
		removeSpace('s1');
		await run;
		expect(asked).toHaveLength(1);
		expect(THUMBS.list()).toEqual([]);
		expect(thumbUri(url('h'))).toBeNull();
		expect(copySize().thumbs).toBe(0);
	});

	it('nothing keeps those of a removed space or after a sign-out', async () => {
		keepSpace('s1');
		writePages('s1', [pictures('d', 'x', 'e')]);
		serve(['x']);
		await fillThumbs();
		// A missing one does not hold up the rest.
		expect(files.has(`${THUMBS.uri}/x.webp`)).toBe(false);
		expect(files.has(`${THUMBS.uri}/e.webp`)).toBe(true);
		removeSpace('s1');
		await fillThumbs();
		expect(THUMBS.list()).toEqual([]);

		keepSpace('s1');
		writePages('s1', [pictures('f')]);
		const run = fillThumbs();
		openCopy(null);
		await run;
		expect([...files.keys()]).toEqual([]);
	});
});

it('5,000 products with 10,000 rows of a batch each', async () => {
	const words = ['Schraube', 'Dübel', 'Äpfel', 'Kabel', 'Lüsterklemme'];
	const products = Array.from({ length: 5000 }, (_, i) =>
		product(`p${i}`, `${words[i % 5]} ${i}`, {
			manufacturer: 'Würth',
			category: 'Lager',
			codes: [String(4_000_000_000_000 + i)],
			tracking: 'batch',
			customFields: [{ fieldId: 'f1', value: String(i) }],
		})
	);
	const stockItems = products.flatMap((p, i) =>
		['l1', 'l2'].map((id) =>
			row(`r${i}${id}`, p.id, '5', {
				location: { id },
				lotId: `b${i}${id}`,
			})
		)
	);
	const lots = stockItems.map((r, i) =>
		lot(r.lotId!, r.product.id, `L-${i}`, {
			kind: 'batch',
			expiresOn: '2031-05-01',
		})
	);
	const times = new Map<string, number>();
	const time = <T>(name: string, work: () => T): T => {
		const start = performance.now();
		const result = work();
		times.set(name, performance.now() - start);
		return result;
	};
	keepSpace('s1');
	time('write', () =>
		writePages('s1', [first({ products, stockItems, lots })])
	);
	time('write again', () =>
		writePages('s1', [first({ products, stockItems, lots })])
	);
	expect(time('read', () => stockOf('s1'))).toHaveLength(10_000);
	expect(
		time('search', () => stockOf('s1', { search: 'äpfel 12' }))
	).toHaveLength(46);
	expect(
		time('place', () => stockOf('s1', { locationId: 'l2' }))
	).toHaveLength(5000);
	expect(
		time('code', () => copyCode('s1', '4000000004999'))?.product.id
	).toBe('p4999');
	expect(time('lot', () => copyLots('s1', { code: 'l-9999' }))).toMatchObject(
		[{ productId: 'p4999', status: 'available' }]
	);
	expect(
		time('lots of a product', () => copyLots('s1', { productId: 'p4999' }))
	).toHaveLength(2);
	expect(time('all lots', () => copyLots('s1'))).toHaveLength(10_000);
	onlineManager.setOnline(false);
	products.slice(0, 50).forEach((product, i) =>
		book(
			{
				movementId: `w${i}`,
				spaceId: 's1',
				type: 'receive',
				product,
				location: { id: 'l1', name: 'l1' },
				quantity: '1',
				lotCode: i % 2 ? `l-${2 * i}` : `NEU-${i}`,
			},
			'de'
		)
	);
	expect(
		time('waiting', () => stockOf('s1', { productId: 'p1' }))
	).toHaveLength(3);
	expect(times.get('write')).toBeLessThan(5000);
	expect(times.get('search')).toBeLessThan(1000);
	// Waiting receipts must not each go through all batches.
	expect(times.get('waiting')).toBeLessThan(100);
	// Reading them must not go through the stock once per batch.
	expect(times.get('all lots')).toBeLessThan(1000);
});
