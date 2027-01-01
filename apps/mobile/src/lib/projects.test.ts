import { onlineManager } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../i18n';
import { setAccount, setToken } from './auth';
import { book, type Booking, type Row } from './booking';
import { confirmServer, setServerUrl } from './config';
import { dropSpace, keepSpace, openCopy, writePages } from './copy';
import { lastProject, returnOf, rememberProject } from './projects';
import { enqueue, flush, queueState, retryAs } from './queue';
import { refusalOf } from './refusals';
import { stockOf } from './shownStock';
import { EMPTY_PAGE } from './test-data';

vi.mock('react-native', () => ({ AppState: {} }));

const cable = {
	id: 'p1',
	name: 'Kabel',
	baseUnit: 'm',
	tracking: 'batch' as const,
};
const shelf = { id: 'l1', name: 'Regal' };
const site = { id: 'j1', name: 'Neubau Lindenhof', number: 'P-118' };
const lot = { kind: 'batch' as const, code: 'A', expiresOn: '2031-01-10' };
const project = (id: string, status: 'planned' | 'running' | 'closed') => ({
	id,
	name: id,
	number: null,
	customer: null,
	note: null,
	status,
	revision: 1,
	createdAt: '2026-12-30T08:00:00.000Z',
});

/// What the server answers a booking: its refusal, or the rows.
let refuse: Record<string, unknown> | null;
let sent: Record<string, unknown>[];
/// What the server's StockService wants of a booking with a batch or project
/// (`bookStock`, `checked`).
function isAccepted(input: Record<string, unknown>) {
	const { type, projectId, lotId, lotCode, stockItemId, openedOn } = input;
	const serials = input.lotCodes as string[] | undefined;
	const receive = type === 'receive';
	const back = receive && !!projectId;
	return (
		(lotId == null || lotCode == null) &&
		(!serials ||
			(receive &&
				!back &&
				lotId == null &&
				Number(input.quantity) === serials.length)) &&
		(receive || lotCode == null) &&
		(!receive || stockItemId == null) &&
		(projectId == null ||
			(projectId && type === 'consume') ||
			(back && input.productId && lotCode == null)) &&
		(back || input.takenFromSpaceId == null) &&
		(openedOn == null || type === 'open' || back)
	);
}
const answer = async (_url: string, init: RequestInit) => {
	const { query, variables } = JSON.parse(init.body as string) as {
		query: string;
		variables: { input: Record<string, unknown> };
	};
	if (/AppBook|AppCheckShopping/.test(query)) {
		sent.push(variables.input);
		const booked: Record<string, unknown> = variables.input.receive
			? { type: 'receive', ...variables.input.receive }
			: variables.input;
		if (!refuse && isAccepted(booked))
			return Response.json({
				data: {
					book: { stockItems: [] },
					checkShoppingItem: { bookedStockItems: [] },
				},
			});
	}
	return Response.json({
		errors: [{ message: 'no', extensions: refuse ?? { code: 'INTERNAL' } }],
	});
};

beforeEach(async () => {
	setServerUrl('https://stock.example.com');
	confirmServer('https://stock.example.com');
	await setToken('t');
	setAccount('a');
	openCopy('a');
	keepSpace('s1');
	writePages('s1', [
		{
			...EMPTY_PAGE,
			lots: [{ id: 'a', productId: 'p1', ...lot }],
			stockItems: [],
			projects: [project('j1', 'running'), project('j2', 'closed')],
		},
	]);
	refuse = null;
	sent = [];
	onlineManager.setOnline(true);
	vi.stubGlobal('fetch', answer);
	return () => {
		dropSpace('s1', false);
		vi.unstubAllGlobals();
		vi.clearAllTimers();
	};
});

const booking = (more: Partial<Booking>): Booking => ({
	movementId: 'm1',
	spaceId: 's1',
	type: 'consume',
	product: cable,
	location: shelf,
	quantity: '5',
	...more,
});
/// Books, and lets the server refuse it.
async function refused(more: Partial<Booking>, extensions: object) {
	refuse = { code: 'VALIDATION', ...extensions };
	book(booking(more), 'de');
	await flush();
	refuse = null;
	return queueState().failed[0]!;
}
const part = {
	space: { id: 's2', name: 'Lager 2' },
	lot: { id: 'a', ...lot },
	expiresOn: null,
	openedOn: '2031-01-02',
	quantity: '12',
};

describe('projects', () => {
	it('the last one is offered while it is open, never set', () => {
		const open = [site, { ...site, id: 'j3', name: 'Praxis' }];
		expect(lastProject('s1', open)).toBeUndefined();
		rememberProject('s1', site);
		expect(lastProject('s1', open)).toEqual(site);
		expect(lastProject('s2', open)).toBeUndefined();
		expect(lastProject('s1', open.slice(1))).toBeUndefined();
	});

	it('what comes back names exactly the part it is of', async () => {
		onlineManager.setOnline(false);
		refuse = {};
		book(
			booking({
				type: 'receive',
				...returnOf(part),
				project: site,
			}),
			'de'
		);
		expect(stockOf('s1')).toMatchObject([
			{
				quantity: '5',
				lotId: 'a',
				expiresOn: null,
				openedOn: '2031-01-02',
				lot,
			},
		]);
		const { input } = queueState().pending[0]!.variables;
		expect(input).toMatchObject({
			type: 'receive',
			projectId: 'j1',
			takenFromSpaceId: 's2',
			lotId: 'a',
			openedOn: '2031-01-02',
		});
		expect(input).not.toHaveProperty('expiresOn');
		expect(input).not.toHaveProperty('lotCode');
	});
});

describe('what the server refused', () => {
	const ways = (e: Parameters<typeof refusalOf>[0]) =>
		refusalOf(e, 'de')!.ways.map((w) => w.label);

	it('a batch with another date: its date, or without the batch', async () => {
		const e = await refused(
			{ type: 'receive', lotCode: 'A', expiresOn: '2031-03-03' },
			{ reason: 'LOT_DATE', expiresOn: '2031-01-10' }
		);
		const refusal = refusalOf(e, 'de')!;
		expect(refusal.text).toContain('10.01.2031');
		expect(ways(e)).toEqual([
			'10.01.2031 übernehmen',
			'Ohne Charge senden',
		]);
		const { occurredAt } = e.variables.input as { occurredAt: string };
		retryAs(e.id, refusal.ways[0]!.change);
		await flush();
		// The same booking: its id, time and amount.
		expect(sent.at(-1)).toMatchObject({
			movementId: 'm1',
			occurredAt,
			quantity: '5',
			lotCode: 'A',
			expiresOn: '2031-01-10',
		});
		expect(queueState().failed).toEqual([]);
	});

	it.each(['NOT_TRACKED', 'MODULE_OFF'])(
		'%s for a batch: without it',
		async (reason) => {
			const e = await refused(
				{ type: 'receive', lotCode: 'NEU' },
				{ reason }
			);
			expect(ways(e)).toEqual(['Ohne Charge senden']);
			retryAs(e.id, refusalOf(e, 'de')!.ways[0]!.change);
			await flush();
			expect(queueState().failed).toEqual([]);
			expect(sent.at(-1)).toMatchObject({ quantity: '5' });
			expect(sent.at(-1)).not.toHaveProperty('lotCode');
		}
	);

	it.each(['PROJECT_CLOSED', 'PROJECT_GONE', 'MODULE_OFF'])(
		'%s for a withdrawal: without the project, the batch stays',
		async (reason) => {
			const e = await refused(
				{ project: site, lotId: 'a', lot },
				{ reason }
			);
			expect(ways(e)).toEqual(['Ohne Projekt senden']);
			expect(refusalOf(e, 'de')!.text).not.toBe(t('errors.validation'));
			retryAs(e.id, refusalOf(e, 'de')!.ways[0]!.change);
			expect(
				queueState().pending[0]?.names ?? { project: undefined }
			).not.toMatchObject({ project: site });
			await flush();
			expect(queueState().failed).toEqual([]);
			expect(sent.at(-1)).toMatchObject({ lotId: 'a', quantity: '5' });
			expect(sent.at(-1)).not.toHaveProperty('projectId');
		}
	);

	it.each(['NOT_ON_PROJECT', 'PROJECT_GONE', 'PROJECT_CLOSED', 'MODULE_OFF'])(
		'%s for a return: into the stock without the project',
		async (reason) => {
			const e = await refused(
				{ type: 'receive', ...returnOf(part), project: site },
				{ reason }
			);
			expect(ways(e)).toEqual(['Ohne Projekt einlagern']);
			// It is not on any other project.
			expect(refusalOf(e, 'de')!.edit).toBeUndefined();
			retryAs(e.id, refusalOf(e, 'de')!.ways[0]!.change);
			await flush();
			expect(queueState()).toMatchObject({ pending: [], failed: [] });
			const last = sent.at(-1)!;
			expect(last).toMatchObject({ lotCode: 'A', quantity: '5' });
			for (const key of [
				'projectId',
				'takenFromSpaceId',
				'openedOn',
				'lotId',
			])
				expect(last).not.toHaveProperty(key);
		}
	);

	it.each([
		['its own date', { ...part, expiresOn: '2031-01-05' }, '2031-01-05'],
		['the one of its batch', part, '2031-01-10'],
	])(
		'a return that loses its batch as well keeps %s',
		async (_, of, date) => {
			const e = await refused(
				{ type: 'receive', ...returnOf(of), project: site },
				{ reason: 'NOT_ON_PROJECT' }
			);
			refuse = { code: 'VALIDATION', reason: 'NOT_TRACKED' };
			retryAs(e.id, refusalOf(e, 'de')!.ways[0]!.change);
			await flush();
			// The batch brings it: another one would be refused.
			expect(sent.at(-1)).not.toHaveProperty('expiresOn');
			refuse = null;
			const again = queueState().failed[0]!;
			retryAs(again.id, refusalOf(again, 'de')!.ways[0]!.change);
			await flush();
			expect(queueState().failed).toEqual([]);
			expect(sent.at(-1)).toMatchObject({
				quantity: '5',
				expiresOn: date,
			});
			expect(sent.at(-1)).not.toHaveProperty('lotCode');
		}
	);

	it('a returned device keeps its number: one that is back is refused', async () => {
		const serial = {
			...part,
			quantity: '1',
			lot: { ...part.lot, kind: 'serial' as const },
		};
		const e = await refused(
			{
				type: 'receive',
				...returnOf(serial),
				quantity: '1',
				project: site,
			},
			{ reason: 'NOT_ON_PROJECT' }
		);
		refuse = {
			code: 'VALIDATION',
			reason: 'SERIAL_IN_STOCK',
			codes: ['A'],
		};
		retryAs(e.id, refusalOf(e, 'de')!.ways[0]!.change);
		await flush();
		expect(sent.at(-1)).toMatchObject({ lotCodes: ['A'], quantity: '1' });
		for (const key of ['lotId', 'projectId', 'takenFromSpaceId'])
			expect(sent.at(-1)).not.toHaveProperty(key);
		expect(refusalOf(queueState().failed[0]!, 'de')!.text).toContain(
			'Schon im Bestand: A'
		);
	});

	it('the return of a device that is in stock names it', async () => {
		const serial = {
			...part,
			lot: { ...part.lot, kind: 'serial' as const },
		};
		const e = await refused(
			{
				type: 'receive',
				...returnOf(serial),
				quantity: '1',
				project: site,
			},
			{ reason: 'SERIAL_ISSUED' }
		);
		expect(refusalOf(e, 'de')!.text).toContain('Ausgegeben: A');
	});

	it('a receipt from the shopping list too', async () => {
		refuse = { code: 'VALIDATION', reason: 'NOT_TRACKED' };
		enqueue({
			id: 'c1',
			spaceId: 's1',
			mutation: 'checkShopping',
			label: 'x',
			variables: {
				input: {
					id: 'i1',
					receive: { movementId: 'm7', lotCode: 'A', quantity: '2' },
				},
			},
		});
		await flush();
		refuse = null;
		const e = queueState().failed[0]!;
		retryAs(e.id, refusalOf(e, 'de')!.ways[0]!.change);
		await flush();
		const { receive } = sent.at(-1) as { receive: object };
		expect(receive).toMatchObject({ movementId: 'm7', quantity: '2' });
		expect(receive).not.toHaveProperty('lotCode');
	});

	it('another refusal has no such way', async () => {
		const e = await refused({}, { reason: 'NOT_ENOUGH' });
		expect(refusalOf(e, 'de')).toBeUndefined();
	});
});

it('a late withdrawal for a project goes with the time it was made', async () => {
	onlineManager.setOnline(false);
	vi.stubGlobal('fetch', async () => {
		throw new TypeError('Network failed');
	});
	const before = new Date().toISOString();
	book(booking({ project: site }), 'de');
	await flush();
	expect(queueState().pending).toHaveLength(1);
	vi.stubGlobal('fetch', answer);
	onlineManager.setOnline(true);
	await flush();
	const [input] = sent;
	expect(input).toMatchObject({ projectId: 'j1', movementId: 'm1' });
	expect((input!.occurredAt as string) >= before).toBe(true);
	expect(input).toHaveProperty('sentAt');
});

it('a booking an app before 0.4 queued goes out as it is', async () => {
	const input = {
		movementId: 'm3',
		spaceId: 's1',
		type: 'consume',
		productId: 'p1',
		locationId: 'l1',
		stockItemId: 'r1',
		quantity: '1',
		occurredAt: '2026-12-30T08:00:00.000Z',
	};
	const row: Partial<Row> = { expiresOn: null, openedOn: null };
	enqueue({
		id: 'm3',
		spaceId: 's1',
		mutation: 'book',
		label: 'Verbrauch · Kabel · 1 m',
		variables: { input },
		names: {
			product: { id: 'p1', name: 'Kabel', baseUnit: 'm' },
			location: shelf,
			row: row as Row,
		},
	});
	expect(stockOf('s1')).toMatchObject([{ quantity: '-1' }]);
	await flush();
	const { sentAt, ...rest } = sent[0]!;
	expect(typeof sentAt).toBe('string');
	expect(rest).toEqual(input);
});
