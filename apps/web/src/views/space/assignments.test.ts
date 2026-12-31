import { DOMWrapper, flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { createMemoryHistory, createRouter, RouterView } from 'vue-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '../../i18n';
import { operationName } from '../../lib/testGql';
import ProductDevices from '../../components/catalog/ProductDevices.vue';
import CountIssued from '../../components/counts/CountIssued.vue';
import HistoryList from '../../components/stock/HistoryList.vue';
import AssignmentsTab from './AssignmentsTab.vue';
import DeviceView from './DeviceView.vue';
import SpaceLayout from './SpaceLayout.vue';

type Vars = Record<string, unknown>;
type State = {
	calls: { name: string; vars: Vars }[];
	answers: Record<string, (vars: Vars) => unknown>;
	error: object | null;
};
const state = vi.hoisted((): State => ({
	calls: [],
	answers: {},
	/// Refuses the next mutation with this.
	error: null,
}));
vi.mock('@wirecore/wirelayer-vue', async (importOriginal) => ({
	...(await importOriginal<object>()),
	toast: vi.fn(),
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
			? Promise.resolve(structuredClone(answer(vars)))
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
const value = (id: string) =>
	(get(id).element as HTMLInputElement | HTMLSelectElement).value;
const sent = (name: string) =>
	state.calls.filter((c) => c.name === name).map((c) => c.vars.input as Vars);
async function click(id: string, i = 0) {
	await all(id).at(i)!.trigger('click');
	await flushPromises();
}

const lot = (code: string) => ({
	id: `lot-${code}`,
	code,
	kind: 'serial',
	expiresOn: null,
});
const drill = { id: 'p1', name: 'Drill' };
const assignment = (code: string, more: object = {}) => ({
	id: `a-${code}`,
	spaceId: 's1',
	lot: lot(code),
	product: drill,
	person: { userId: 'u2', name: 'Sophie Lange' },
	dueOn: '2026-12-21',
	overdueDays: 0,
	note: null,
	issuedAt: '2026-12-14T10:00:00Z',
	from: { id: 'l1' },
	...more,
});
const shelf = { id: 'l1', name: 'Shelf 1', path: [{ id: 'l0', name: 'Hall' }] };
const device = (code: string, more: object = {}) => ({
	lot: lot(code),
	product: { ...drill, tracking: 'serial', imageUrl: null },
	status: 'available',
	assignment: null,
	stockItem: {
		id: `row-${code}`,
		spaceId: 's1',
		expiresOn: null,
		openedOn: null,
		quantity: '1',
		needsReview: false,
		updatedAt: '2026-12-01T10:00:00Z',
		lot: lot(code),
		product: { ...drill, baseUnit: 'pcs', tracking: 'serial', units: [] },
		location: shelf,
	},
	...more,
});
const out = (code: string, more: object = {}) =>
	device(code, {
		status: 'issued',
		stockItem: null,
		assignment: assignment(code, more),
	});
const devices = (list: object[]) => ({
	devices: {
		devices: list,
		hasMore: false,
		spaces: [
			{ id: 's1', name: 'Store' },
			{ id: 's2', name: 'Van' },
		],
		total: '1',
		available: '0',
		elsewhere: false,
		unnamed: [],
	},
});

let modules: string[];
let role: string;
let counts: { open: number; overdue: number };
async function open(path = '/s/s1/assignments', page: object = AssignmentsTab) {
	setActivePinia(createPinia());
	const stub = { template: '<i />' };
	const children = [
		['', 'space'],
		['shopping', 'space-shopping'],
		['batches', 'space-batches'],
		['counts', 'space-counts'],
		['history', 'space-history'],
		['catalog', 'catalog'],
		['members', 'space-members'],
		['settings', 'space-settings'],
		['labels', 'space-labels'],
		['import', 'space-import'],
	].map(([path, name]) => ({ path: path!, name: name!, component: stub }));
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [
			{
				path: '/s/:id',
				component: SpaceLayout,
				children: [
					...children,
					{
						path: 'assignments',
						name: 'space-assignments',
						component: page,
					},
					{
						path: 'devices/:lotId',
						name: 'space-device',
						component: DeviceView,
					},
				],
			},
		],
	});
	await router.push(path);
	mount(RouterView, {
		attachTo: document.body,
		global: {
			plugins: [
				[
					VueQueryPlugin,
					{
						queryClient: new QueryClient({
							defaultOptions: { queries: { retry: false } },
						}),
					},
				],
				i18n,
				router,
			],
			stubs: { BarcodeScanner: true },
		},
	});
	await flushPromises();
	return router;
}

beforeEach(() => {
	state.calls.length = 0;
	state.error = null;
	modules = ['serials', 'assignments', 'inventory'];
	role = 'member';
	counts = { open: 2, overdue: 1 };
	state.answers = {
		Space: () => ({
			space: {
				id: 's1',
				name: 'Store',
				mode: 'business',
				myRole: role,
				modules,
				readOnlyReason: null,
			},
		}),
		Locations: () => ({
			locations: [shelf, { id: 'l2', name: 'Box', path: [] }],
		}),
		AssignmentCounts: () => ({ assignments: counts }),
		Assignments: () => ({
			assignments: {
				assignments: [
					assignment('SN-1', { overdueDays: 1 }),
					assignment('SN-2', {
						dueOn: null,
						person: { userId: null, name: 'Jo Free' },
					}),
				],
				hasMore: false,
			},
		}),
		Assignees: () => ({
			assignees: [
				{ userId: 'u1', name: 'Ada' },
				{ userId: 'u2', name: 'Sophie Lange' },
			],
		}),
		Stock: () => ({
			stock: [{ ...device('SN-5').stockItem }],
		}),
		Devices: () => devices([]),
		IssueDevice: () => ({ issueDevice: assignment('SN-5') }),
		ReturnDevice: () => ({ returnDevice: { id: 'a' } }),
	};
});
afterEach(() => (document.body.innerHTML = ''));

describe('the lists', () => {
	it('devices: who has it, since when, and until when', async () => {
		await open();
		const rows = body.findAll('tbody tr').map((r) => tidy(r.text()));
		expect(rows[0]).toContain('Drill');
		expect(rows[0]).toContain('SN-1');
		expect(rows[0]).toContain('Sophie Lange');
		expect(rows[0]).toContain('12/14/2026');
		expect(rows[0]).toContain(t('assignments.overdue', 1));
		expect(rows[1]).toContain(t('assignments.noDate'));
		expect(text('tab-overdue')).toContain(t('assignments.overdueCount', 1));
	});

	it('persons: what each has, and who has no account', async () => {
		state.answers.AssignmentPersons = () => ({
			assignmentPersons: {
				persons: [
					{
						key: 'u:u2',
						person: { userId: 'u2', name: 'Sophie Lange' },
						assignments: [
							assignment('SN-1', { overdueDays: 3 }),
							assignment('SN-3'),
						],
					},
					{
						key: 'n:jo free',
						person: { userId: null, name: 'Jo Free' },
						assignments: [assignment('SN-2', { dueOn: null })],
					},
				],
				hasMore: false,
			},
		});
		await open('/s/s1/assignments?view=persons');
		const [first, second] = all('assignment-person').map((p) =>
			tidy(p.text())
		);
		expect(first).toContain(t('assignments.deviceCount', 2));
		expect(first).toContain(t('assignments.overdue', 3));
		expect(first).toContain('12/21/2026');
		expect(first).not.toContain(t('assignments.noAccount'));
		expect(second).toContain(t('assignments.noAccount'));
	});

	it('pages, and searches on the server', async () => {
		state.answers.Assignments = () => ({
			assignments: { assignments: [assignment('SN-1')], hasMore: true },
		});
		await open();
		await click('assignments-more');
		const last = () =>
			state.calls.filter((c) => c.name === 'Assignments').at(-1)!.vars;
		expect(last().take).toBe(200);
		vi.useFakeTimers();
		await get('assignment-search').setValue('sophie');
		await vi.runAllTimersAsync();
		vi.useRealTimers();
		await flushPromises();
		expect(last()).toMatchObject({ search: 'sophie', take: 50 });
	});

	it('viewers only read', async () => {
		role = 'viewer';
		await open();
		expect(has('assignment-device')).toBe(true);
		expect(has('assignment-return')).toBe(false);
		expect(has('issue-device')).toBe(false);
	});

	it('with the module off it stays while something is out: return, no issue', async () => {
		modules = [];
		await open();
		expect(body.text()).toContain(t('assignments.tab'));
		expect(has('issue-device')).toBe(false);
		await click('assignment-return');
		expect(has('return-form')).toBe(true);
	});

	it('with the module off and nothing out there is no tab', async () => {
		modules = [];
		counts = { open: 0, overdue: 0 };
		await open('/s/s1');
		expect(body.get('nav').text()).not.toContain('Handed out');
	});

	it('with something out, or with the module on, there is one', async () => {
		modules = [];
		await open('/s/s1');
		expect(body.get('nav').text()).toContain('Handed out');
		document.body.innerHTML = '';
		modules = ['serials', 'assignments'];
		counts = { open: 0, overdue: 0 };
		await open('/s/s1');
		expect(body.get('nav').text()).toContain('Handed out');
	});
});

describe('handing out', () => {
	async function choose(code = 'SN-5') {
		await get('issue-search').setValue(code);
		state.answers.Devices = () => devices([device(code)]);
		await get('issue-search').trigger('keydown', { key: 'Enter' });
		await flushPromises();
	}

	it('by number, to a member, with note', async () => {
		await open();
		await click('issue-device');
		await choose();
		expect(text('issue-chosen')).toContain(
			t('assignments.lies', { code: 'SN-5', place: 'Hall / Shelf 1' })
		);
		await get('issue-person').setValue('u2');
		await get('issue-note').setValue('with case');
		await get('issue-form').trigger('submit');
		await flushPromises();
		expect(sent('IssueDevice')).toMatchObject([
			{
				spaceId: 's1',
				lotId: 'lot-SN-5',
				userId: 'u2',
				note: 'with case',
			},
		]);
		expect(sent('IssueDevice')[0]).not.toHaveProperty('personName');
		expect(has('issue-form')).toBe(false);
	});

	it('Enter finds and never books; what is missing is said', async () => {
		await open();
		await click('issue-device');
		await get('issue-form').trigger('submit');
		expect(tidy(get('issue-form').text())).toContain(
			t('assignments.chooseDevice')
		);
		await choose();
		await get('issue-form').trigger('submit');
		expect(tidy(get('issue-form').text())).toContain(
			t('assignments.choosePerson')
		);
		await get('issue-person').setValue('free');
		await get('issue-form').trigger('submit');
		expect(tidy(get('issue-form').text())).toContain(
			t('assignments.enterName')
		);
		expect(sent('IssueDevice')).toEqual([]);
	});

	it('a free name like a member is offered the member and stays free until then', async () => {
		await open();
		await click('issue-device');
		await choose();
		await get('issue-person').setValue('free');
		await get('issue-name').setValue('  sophie  LANGE ');
		expect(text('issue-twin')).toContain('Sophie Lange');
		state.error = { code: 'INTERNAL' };
		await get('issue-form').trigger('submit');
		await flushPromises();
		expect(sent('IssueDevice')[0]).toMatchObject({
			personName: '  sophie  LANGE ',
		});
		await click('issue-take-member');
		expect(value('issue-person')).toBe('u2');
		await get('issue-form').trigger('submit');
		await flushPromises();
		expect(sent('IssueDevice')[1]).toMatchObject({ userId: 'u2' });
		expect(sent('IssueDevice')[1]!.id).toBe(sent('IssueDevice')[0]!.id);
	});

	it('a number that is out says who has it; after its return it is chosen', async () => {
		await open();
		await click('issue-device');
		await get('issue-search').setValue('SN-1');
		state.answers.Devices = () => devices([out('SN-1')]);
		state.answers.Stock = () => ({ stock: [] });
		await get('issue-search').trigger('keydown', { key: 'Enter' });
		await flushPromises();
		expect(text('issue-refused')).toContain(
			'SN-1 is handed out to Sophie Lange.'
		);
		await click('return-issued');
		expect(value('return-location')).toBe('l1');
		await get('return-form').trigger('submit');
		await flushPromises();
		expect(has('return-form')).toBe(false);
		expect(tidy(get('issue-form').text())).toContain('Hall / Shelf 1');
		expect(has('issue-refused')).toBe(false);
	});

	it('refused as somebody was faster: says who, keeps the input', async () => {
		await open();
		await click('issue-device');
		await choose();
		await get('issue-person').setValue('u1');
		await get('issue-note').setValue('mine');
		state.answers.Devices = () => devices([out('SN-5')]);
		state.error = {
			code: 'VALIDATION',
			reason: 'SERIAL_ISSUED',
			codes: ['SN-5'],
		};
		await get('issue-form').trigger('submit');
		await flushPromises();
		expect(text('issue-refused')).toContain('Sophie Lange');
		expect(has('return-issued')).toBe(true);
		expect(value('issue-person')).toBe('u1');
		expect(value('issue-note')).toBe('mine');
	});

	it('a scanned number in another space says so and stays in the field', async () => {
		await open();
		await click('issue-device');
		await get('issue-search').setValue('SN-9');
		state.answers.Stock = () => ({ stock: [] });
		state.answers.Devices = () =>
			devices([
				device('SN-9', {
					stockItem: { ...device('SN-9').stockItem, spaceId: 's2' },
				}),
			]);
		await get('issue-search').trigger('keydown', { key: 'Enter' });
		await flushPromises();
		expect(text('issue-refused')).toContain('Van / Hall / Shelf 1');
		expect(has('return-issued')).toBe(false);
		expect(value('issue-search')).toBe('SN-9');
	});

	it('somebody who left: another one or the free name', async () => {
		await open();
		await click('issue-device');
		await choose();
		await get('issue-person').setValue('u2');
		state.error = { code: 'VALIDATION', reason: 'NOT_A_MEMBER' };
		state.answers.Assignees = () => ({ assignees: [] });
		await get('issue-form').trigger('submit');
		await flushPromises();
		// Not replaced silently.
		expect(value('issue-person')).toBe('u2');
		await click('issue-as-free');
		expect(value('issue-name')).toBe('Sophie Lange');
		await get('issue-form').trigger('submit');
		await flushPromises();
		expect(sent('IssueDevice')[1]).toMatchObject({
			personName: 'Sophie Lange',
		});
	});

	it('a date before today is said at the field', async () => {
		await open();
		await click('issue-device');
		await choose();
		await get('issue-person').setValue('u2');
		state.error = { code: 'VALIDATION', reason: 'DUE_PAST' };
		await get('issue-form').trigger('submit');
		await flushPromises();
		const error = 'The return cannot be before today.';
		expect(text('issue-due')).toContain(error);
		// Nowhere else.
		expect(tidy(get('issue-form').text()).split(error)).toHaveLength(2);
	});
});

describe('taking back', () => {
	it('to where it came from, or where the person says', async () => {
		await open();
		await click('assignment-return');
		expect(text('return-due')).toBe(
			t('assignments.wasDue', { date: '12/21/2026' })
		);
		expect(value('return-location')).toBe('l1');
		await get('return-location').setValue('l2');
		await get('return-note').setValue('charges slowly');
		await get('return-form').trigger('submit');
		await flushPromises();
		expect(sent('ReturnDevice')).toMatchObject([
			{
				spaceId: 's1',
				assignmentId: 'a-SN-1',
				locationId: 'l2',
				note: 'charges slowly',
			},
		]);
		expect(sent('ReturnDevice')[0]).not.toHaveProperty('occurredAt');
		expect(has('return-form')).toBe(false);
	});

	it('its place is gone: asks for another, keeps the note', async () => {
		state.answers.Assignments = () => ({
			assignments: {
				assignments: [assignment('SN-1', { from: null })],
				hasMore: false,
			},
		});
		await open();
		await click('assignment-return');
		await get('return-note').setValue('x');
		await get('return-form').trigger('submit');
		expect(sent('ReturnDevice')).toEqual([]);
		await get('return-location').setValue('l2');
		state.error = { code: 'VALIDATION', reason: 'LOCATION_GONE' };
		await get('return-form').trigger('submit');
		await flushPromises();
		expect(text('return-error')).toContain(
			t('errors.reasons.LOCATION_GONE')
		);
		expect(value('return-location')).toBe('');
		expect(value('return-note')).toBe('x');
	});

	it('somebody else was faster: says so, nothing more to book', async () => {
		await open();
		await click('assignment-return');
		state.error = { code: 'VALIDATION', reason: 'ALREADY_RETURNED' };
		await get('return-form').trigger('submit');
		await flushPromises();
		expect(text('return-error')).toContain(
			t('errors.reasons.ALREADY_RETURNED')
		);
		expect(has('return-submit')).toBe(false);
	});
});

describe('where a device shows', () => {
	it('its page: person, dates, return; the history names the person', async () => {
		state.answers.Device = () => ({
			device: out('SN-1', { overdueDays: 2, note: 'with case' }),
		});
		const step = (type: string, quantity: string, name: string) => ({
			quantity,
			movement: {
				id: type,
				spaceId: 's1',
				type,
				quantity,
				note: null,
				occurredAt: '2026-12-14T10:00:00Z',
				countSessionId: null,
				assignment: { person: { name }, dueOn: '2026-12-21' },
				user: { id: 'u1', name: 'Ada' },
				fromLocation: type === 'issue' ? shelf : null,
				toLocation: type === 'return' ? shelf : null,
			},
		});
		state.answers.LotTrace = () => ({
			lotTrace: {
				lot: lot('SN-1'),
				product: { ...drill, baseUnit: 'pcs' },
				spaces: [{ id: 's1', name: 'Store' }],
				elsewhere: false,
				steps: [
					step('issue', '-1', 'Milan Ott'),
					step('return', '1', 'Milan Ott'),
					// Deleted account.
					step('return', '1', ''),
				],
			},
		});
		await open('/s/s1/devices/lot-SN-1');
		expect(text('device-person')).toContain('Sophie Lange');
		expect(text('device-issued')).toContain('12/14/2026');
		expect(text('device-due')).toContain('12/21/2026');
		expect(text('device-note')).toContain('with case');
		expect(text('device-overdue')).toBe(t('assignments.overdue', 2));
		expect(has('device-issue')).toBe(false);
		const way = text('way');
		expect(way).toContain('Handed out to Milan Ott');
		expect(way).toContain(t('assignments.until', { date: '12/21/2026' }));
		expect(way).toContain('Returned by Milan Ott');
		expect(way).toContain(t('devices.steps.return'));
		await click('device-return');
		expect(has('return-form')).toBe(true);
	});

	it('its page in stock: hands out this one', async () => {
		state.answers.Device = () => ({ device: device('SN-5') });
		await open('/s/s1/devices/lot-SN-5');
		await click('device-issue');
		expect(has('issue-search')).toBe(false);
		expect(tidy(get('issue-form').text())).toContain('SN-5');
	});

	it('handed out in a space the person may not see: no name, no return', async () => {
		state.answers.Device = () => ({
			device: device('SN-1', { status: 'issued', stockItem: null }),
		});
		await open('/s/s1/devices/lot-SN-1');
		expect(text('device-not-here')).toBe('This device is handed out.');
		expect(has('device-person')).toBe(false);
		expect(has('device-return')).toBe(false);
		document.body.innerHTML = '';
		state.answers.Device = () => ({ device: out('SN-1') });
		await open('/s/s1/devices/lot-SN-1');
		expect(has('device-not-here')).toBe(false);
		expect(text('device-person')).toContain('Sophie Lange');
		expect(has('device-return')).toBe(true);
	});

	const product = {
		...drill,
		baseUnit: 'pcs',
		tracking: 'serial',
		units: [],
		codes: [],
	};
	const tab = {
		components: { ProductDevices },
		data: () => ({ product }),
		template: '<ProductDevices :product="product" />',
	};
	it('the tab of the product: hands out and takes back', async () => {
		state.answers.Devices = () =>
			devices([
				device('SN-5'),
				out('SN-1'),
				out('SN-8', { spaceId: 's2' }),
			]);
		await open(undefined, tab);
		expect(all('device-issue')).toHaveLength(1);
		// One of another space comes back there.
		expect(all('device-return')).toHaveLength(1);
		expect(tidy(body.text())).toContain('handed out to Sophie Lange (Van)');
		await click('device-return');
		expect(has('return-form')).toBe(true);
	});

	it('adding a number that is out: who has it, and the return instead', async () => {
		state.answers.Devices = () => devices([out('SN-1')]);
		await open(undefined, tab);
		await get('new-serial').setValue('SN-1');
		await get('new-serial-location').setValue('l2');
		state.error = {
			code: 'VALIDATION',
			reason: 'SERIAL_ISSUED',
			codes: ['SN-1'],
		};
		await get('add-device-form').trigger('submit');
		await flushPromises();
		expect(text('add-error')).toContain('Sophie Lange');
		expect(value('new-serial')).toBe('SN-1');
		await click('return-issued');
		await get('return-form').trigger('submit');
		await flushPromises();
		expect(value('new-serial')).toBe('');
		expect(has('add-error')).toBe(false);
	});

	it('a counted line: the return, at the place and time of the count', async () => {
		state.answers.Devices = () => devices([out('SN-1')]);
		const line = {
			product,
			location: { id: 'l2', name: 'Box' },
			rows: [
				{ lot: lot('SN-1'), counted: '1', expected: '0' },
				{ lot: lot('SN-2'), counted: '0', expected: '1' },
			],
			entries: [{ countedAt: '2026-12-20T09:00:00Z' }],
		};
		await open(undefined, {
			components: { CountIssued },
			data: () => ({ line }),
			template: '<CountIssued space-id="s1" :line="line" open />',
		});
		expect(
			state.calls.find((c) => c.name === 'Devices')!.vars.codes
		).toEqual(['SN-1']);
		await click('return-issued');
		expect(value('return-location')).toBe('l2');
		await get('return-form').trigger('submit');
		await flushPromises();
		expect(sent('ReturnDevice')).toMatchObject([
			{ locationId: 'l2', occurredAt: '2026-12-20T09:00:00Z' },
		]);
	});

	it('the history: from the place to the person, and back', async () => {
		const movement = (type: string, more: object) => ({
			id: type,
			type,
			quantity: type === 'issue' ? '-1' : '1',
			note: null,
			user: { id: 'u1', name: 'Ada' },
			occurredAt: '2026-12-14T10:00:00Z',
			countSessionId: null,
			assignment: { person: { name: 'Sophie Lange' } },
			product,
			parts: [{ lot: lot('SN-1'), quantity: '1' }],
			fromLocation: null,
			toLocation: null,
			movedLocation: null,
			...more,
		});
		state.answers.Movements = () => ({
			movements: [
				movement('return', { toLocation: shelf }),
				movement('issue', { fromLocation: shelf }),
			],
		});
		await open(undefined, {
			components: { HistoryList },
			template: '<HistoryList space-id="s1" :locations="[]" />',
		});
		const rows = body.findAll('tbody tr').map((r) => tidy(r.text()));
		const person = (key: string) => t(key, { name: 'Sophie Lange' });
		expect(rows[0]).toContain('Shelf 1');
		expect(rows[0]).toContain(person('history.fromPerson'));
		expect(rows[1]).toContain(person('history.toPerson'));
		expect(rows[1]).toContain(t('history.types.issue'));
	});
});
