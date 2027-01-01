import {
	DOMWrapper,
	flushPromises,
	mount,
	type VueWrapper,
} from '@vue/test-utils';
import type { Component } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { createMemoryHistory, createRouter, RouterView } from 'vue-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Combobox, confirm, NumberInput, toast } from '@wirecore/wirelayer-vue';
import IssueDialog from '../../components/assignments/IssueDialog.vue';
import HistoryList from '../../components/stock/HistoryList.vue';
import { i18n } from '../../i18n';
import { operationName } from '../../lib/testGql';
import BatchView from './BatchView.vue';
import ProjectsTab from './ProjectsTab.vue';
import ProjectView from './ProjectView.vue';
import SpaceLayout from './SpaceLayout.vue';

type Vars = Record<string, unknown>;
type State = {
	calls: { name: string; vars: Vars }[];
	answers: Record<string, (vars: Vars) => unknown>;
	errors: object[];
};
const state = vi.hoisted((): State => ({
	calls: [],
	answers: {},
	/// Refuse the next mutations with these.
	errors: [],
}));
vi.mock('@wirecore/wirelayer-vue', async (importOriginal) => ({
	...(await importOriginal<object>()),
	toast: vi.fn(),
	confirm: vi.fn(),
}));
vi.mock('../../lib/graphql', () => ({
	gql: vi.fn((document: TypedDocumentNode, vars: Vars = {}) => {
		const name = operationName(document);
		state.calls.push({ name, vars });
		const mutation = document.definitions.some(
			(d) => 'operation' in d && String(d.operation) === 'mutation'
		);
		const failure = mutation && state.errors.shift();
		if (failure)
			return Promise.reject(Object.assign(new Error('x'), failure));
		const answer = Object.entries(state.answers).find(
			([key]) => key === name
		)?.[1];
		return answer
			? Promise.resolve().then(() => structuredClone(answer(vars)))
			: new Promise(() => undefined);
	}),
}));

const t = i18n.global.t;
const body = new DOMWrapper(document.body);
const all = (id: string) => body.findAll(`[data-testid="${id}"]`);
const get = (id: string) => {
	const [found] = all(id);
	if (!found) throw new Error(`no ${id}`);
	return found;
};
const has = (id: string) => all(id).length > 0;
const tidy = (s: string) => s.replace(/\s+/g, ' ').trim();
const text = (id: string) => tidy(get(id).text());
const sent = (name: string) =>
	state.calls.filter((c) => c.name === name).map((c) => c.vars);
const inputs = (name: string) => sent(name).map((v) => v.input as Vars);
async function click(id: string, i = 0) {
	await all(id).at(i)!.trigger('click');
	await flushPromises();
}
async function set(id: string, value: string) {
	await get(id).setValue(value);
	await flushPromises();
}

const makeProject = (id: string, name: string, more: object = {}) => ({
	id,
	name,
	number: null as string | null,
	customer: null as string | null,
	note: null as string | null,
	status: 'running',
	revision: 3,
	lastWithdrawalAt: '2026-12-20T09:00:00Z' as string | null,
	...more,
});
const lime = makeProject('p1', 'Lime Court', { number: 'P-118' });
const clinic = makeProject('p2', 'Clinic', { status: 'planned' });
const cable = { id: 'c', name: 'Cable', baseUnit: 'm', tracking: 'none' };
const drill = { id: 'd', name: 'Drill', baseUnit: 'pcs', tracking: 'serial' };
const used = (product: object, quantity: string, gone = false) => ({
	product,
	gone,
	quantity,
	lastWithdrawal: {
		at: '2026-12-20T09:00:00Z',
		user: { id: 'u1', name: 'Kim' },
	},
});
const part = (more: object = {}) => ({
	space: { id: 's1', name: 'Store' },
	lot: null as object | null,
	expiresOn: null as string | null,
	openedOn: null as string | null,
	quantity: '18.5',
	...more,
});
const batch = (code: string) => ({
	id: `lot-${code}`,
	code,
	kind: 'batch',
	expiresOn: '2099-03-01',
});
const row = (product: object, more: object = {}) => ({
	id: 'r1',
	expiresOn: null,
	openedOn: null,
	quantity: '100',
	needsReview: false,
	updatedAt: '2026-12-20T09:00:00Z',
	lot: null,
	product: {
		category: null,
		shelfLifeDays: null,
		openedLifeDays: null,
		units: [],
		...product,
	},
	location: { id: 'h1', name: 'Hall' },
	...more,
});
const makeSpace = (id: string, name: string, more: object = {}) => ({
	id,
	name,
	mode: 'business',
	modules: ['projects'],
	timezone: 'Europe/Berlin',
	owner: { kind: 'user', id: 'u1', name: 'Kim' },
	myRole: 'member',
	readOnlyReason: null,
	...more,
});

let modules: string[];
let role: string;
let project: ReturnType<typeof makeProject>;
let list: object[];
let lastUsed: object | null;
let material: ReturnType<typeof used>[];
let elsewhere: boolean;
let parts: ReturnType<typeof part>[];
let devices: object[];
let spaces: object[];
let wrapper: VueWrapper;
let client: QueryClient;
async function open(path: string) {
	setActivePinia(createPinia());
	const stub = { template: '<i data-testid="other" />' };
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [
			{
				path: '/s/:id',
				component: SpaceLayout,
				children: [
					...[
						['', 'space'],
						['history', 'space-history'],
						['catalog', 'catalog'],
						['members', 'space-members'],
						['settings', 'space-settings'],
						['labels', 'space-labels'],
						['import', 'space-import'],
						['batches', 'space-batches'],
						['devices', 'space-devices'],
						['devices/:lotId', 'space-device'],
						['assignments', 'space-assignments'],
						['orders/:orderId', 'space-order'],
						['location/:locationId', 'space-location'],
					].map(([path, name]) => ({
						path: path!,
						name: name!,
						component: stub,
					})),
					{
						path: 'batches/:lotId',
						name: 'space-batch',
						component: BatchView,
					},
					{
						path: 'projects',
						name: 'space-projects',
						component: ProjectsTab,
					},
					{
						path: 'projects/:projectId',
						name: 'space-project',
						component: ProjectView,
					},
				],
			},
		],
	});
	await router.push(path);
	client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	wrapper = mount(RouterView, {
		attachTo: document.body,
		global: {
			plugins: [
				[VueQueryPlugin, { queryClient: client }] as never,
				i18n,
				router,
			],
		},
	});
	await flushPromises();
	return router;
}
/// Ark's typing does not reach jsdom: the parts say what they would.
const field = () =>
	wrapper.findComponent(Combobox as Component) as VueWrapper<{
		modelValue: string | null;
	}>;
async function choose(id: string | null) {
	field().vm.$emit('update:modelValue', id);
	await flushPromises();
}
async function amount(n: number | null) {
	wrapper
		.findComponent(NumberInput as Component)
		.vm.$emit('update:modelValue', n);
	await flushPromises();
}
/// The withdrawal dialog of a product, from the page of the project.
async function takeOn(path = '/s/s1/projects/p1') {
	const router = await open(path);
	await click('project-take');
	await body
		.findAll('[role="dialog"] button')
		.find((b) => b.text().includes(product().name))!
		.trigger('click');
	await flushPromises();
	return router;
}
let stock: ReturnType<typeof row>[];
const product = () => stock[0]!.product as unknown as { name: string };

beforeEach(() => {
	state.calls.length = 0;
	state.errors = [];
	modules = ['projects'];
	role = 'member';
	project = lime;
	list = [lime, clinic];
	lastUsed = null;
	material = [used(cable, '18.5')];
	elsewhere = false;
	parts = [part()];
	devices = [];
	spaces = [makeSpace('s1', 'Store')];
	stock = [row(cable)];
	vi.mocked(confirm).mockReset().mockResolvedValue(true);
	vi.mocked(toast).mockReset();
	state.answers = {
		Space: () => ({
			space: {
				...makeSpace('s1', 'Store'),
				myRole: role,
				modules,
				canSeePrices: false,
				hasSuppliers: false,
				hasOrders: false,
				hasProjects: false,
			},
		}),
		Spaces: () => ({ spaces }),
		Locations: ({ spaceId }) => ({
			locations: [
				spaceId === 's1'
					? { id: 'h1', name: 'Hall', path: [] }
					: { id: 'v1', name: 'Van shelf', path: [] },
			],
		}),
		Stock: () => ({ stock }),
		AssignmentCounts: () => ({ assignments: { open: 0, overdue: 0 } }),
		Assignees: () => ({ assignees: [{ userId: 'u1', name: 'Kim' }] }),
		IssueDevice: () => ({
			issueDevice: { person: { userId: 'u1', name: 'Kim' } },
		}),
		StockTotals: () => ({ stockTotals: [] }),
		Projects: () => ({
			projects: { projects: list, hasMore: false, lastUsed },
		}),
		Project: () => ({ project }),
		ProjectMaterial: () => ({
			projectMaterial: { material, hasMore: false, elsewhere },
		}),
		ProjectParts: () => ({ projectParts: parts }),
		ProjectDevices: () => ({
			projectDevices: {
				assignments: devices,
				hasMore: false,
				elsewhere: false,
			},
		}),
		Book: () => ({
			book: {
				movement: { id: 'm', parts: [] },
				lotMissing: false,
				keptSuppliers: [],
			},
		}),
		CreateProject: ({ input }) => ({
			createProject: { ...clinic, ...(input as object) },
		}),
		UpdateProject: () => ({ updateProject: project }),
		SetProjectClosed: () => ({ setProjectClosed: project }),
		DeleteProject: () => ({ deleteProject: true }),
	};
});
afterEach(() => {
	wrapper.unmount();
	document.body.innerHTML = '';
});

describe('the field of a withdrawal', () => {
	it('takes the project it was opened for along', async () => {
		await takeOn();
		expect(field().vm.modelValue).toBe('p1');
		await click('book-submit');
		expect(inputs('Book')).toMatchObject([
			{ type: 'consume', productId: 'c', projectId: 'p1' },
		]);
	});

	it('asks for planned and running ones and offers the last without setting it', async () => {
		lastUsed = clinic;
		await takeOn();
		expect(sent('Projects').at(-1)).toMatchObject({
			status: ['planned', 'running'],
		});
		await choose(null);
		expect(field().vm.modelValue).toBeNull();
		expect(text('project-last')).toBe(
			t('projects.lastUsed', { name: 'Clinic' })
		);
		await click('project-last');
		expect(has('project-last')).toBe(false);
		await click('book-submit');
		expect(inputs('Book')).toMatchObject([{ projectId: 'p2' }]);
	});

	it('books without one when none is chosen', async () => {
		lastUsed = clinic;
		await takeOn();
		await choose(null);
		await click('book-submit');
		expect(inputs('Book')).toHaveLength(1);
		expect(inputs('Book')[0]).not.toHaveProperty('projectId');
	});

	it('refuses a typed text that is no chosen project until it is gone', async () => {
		await takeOn();
		await choose('Lime');
		expect(field().vm.modelValue).toBe('Lime');
		for (let i = 0; i < 3; i++) await click('book-submit');
		expect(inputs('Book')).toHaveLength(0);
		expect(body.text()).toContain(
			t('projects.notChosen', { text: 'Lime' })
		);
		await choose(null);
		expect(body.text()).not.toContain('Lime”');
		await click('book-submit');
		expect(inputs('Book')).toHaveLength(1);
		expect(inputs('Book')[0]).not.toHaveProperty('projectId');
	});

	it.each(['list', 'last'])(
		'a text is settled by a choice from the %s',
		async (from) => {
			lastUsed = clinic;
			await takeOn();
			await choose('Cli');
			await click('book-submit');
			if (from === 'list') await choose('p2');
			else await click('project-last');
			await click('book-submit');
			expect(inputs('Book')).toMatchObject([{ projectId: 'p2' }]);
		}
	);

	// What the combobox tells in a browser: every new text, first as the one
	// shown, a typed one also as the search. A value only when it changes.
	describe('on every way through the field', () => {
		const LIME = 'Lime Court, P-118';
		async function shows(value: string) {
			field().vm.$emit('inputValueChange', value);
			await flushPromises();
		}
		async function type(value: string) {
			await shows(value);
			field().vm.$emit('filterChange', value);
			await flushPromises();
		}
		const refuse = async () => {
			await click('book-submit');
			expect(inputs('Book')).toHaveLength(0);
		};
		const last = () => click('project-last');

		it.each<[string, string | undefined, () => Promise<unknown>]>([
			['set by the page', 'p1', async () => {}],
			[
				'typed, another one chosen',
				'p2',
				async () => {
					await type('Clin');
					await choose('p2');
					await shows('Clinic');
				},
			],
			[
				'typed, the same one chosen',
				'p1',
				async () => {
					await type('Lim');
					await shows(LIME);
				},
			],
			[
				'typed, refused, the same one chosen',
				'p1',
				async () => {
					await type('Lim');
					await refuse();
					await shows(LIME);
					expect(body.text()).not.toContain('Lim”');
				},
			],
			[
				'typed, refused, another one chosen',
				'p2',
				async () => {
					await type('Clin');
					await refuse();
					await choose('p2');
				},
			],
			[
				'chosen, then the same once more',
				'p2',
				async () => {
					await choose('p2');
					await shows('Clinic');
					await type('Cl');
					await shows('Clinic');
				},
			],
			['the whole name typed', 'p1', () => type('lime court, P-118')],
			['emptied', undefined, () => type('')],
			[
				'typed, then emptied',
				undefined,
				async () => {
					await type('Lim');
					await refuse();
					await type('');
				},
			],
			[
				'left with a text, then cleared',
				undefined,
				async () => {
					await type('Lim');
					await choose('Lim');
					await refuse();
					await choose(null);
				},
			],
			[
				'left with a text, then the last one',
				'p2',
				async () => {
					await type('Lim');
					await choose('Lim');
					await refuse();
					await last();
				},
			],
			[
				'cleared, typed, then the last one',
				'p2',
				async () => {
					await choose(null);
					await type('Lim');
					await last();
				},
			],
		])('%s', async (_, projectId, way) => {
			lastUsed = clinic;
			await takeOn();
			await way();
			await click('book-submit');
			expect(inputs('Book')).toHaveLength(1);
			expect(inputs('Book')[0]!.projectId).toBe(projectId);
		});

		it.each<[string, () => Promise<unknown>]>([
			// Escape only closes the list.
			['in place of the chosen one', () => type('Lim')],
			[
				'after it was cleared',
				async () => {
					await choose(null);
					await type('Lim');
				},
			],
			[
				'after another one was chosen',
				async () => {
					await choose('p2');
					await type('Lim');
				},
			],
			[
				'left with it',
				async () => {
					await type('Lim');
					await choose('Lim');
					await shows('Lim');
				},
			],
		])('a text typed %s is refused every time', async (_, way) => {
			await takeOn();
			await way();
			await refuse();
			await refuse();
			expect(body.text()).toContain(
				t('projects.notChosen', { text: 'Lim' })
			);
		});

		it('offers what was found before the one chosen already', async () => {
			await takeOn();
			list = [clinic];
			await type('Clin');
			await vi.waitFor(() =>
				expect(
					(
						field().props() as { items: { value: string }[] }
					).items.map((i) => i.value)
				).toEqual(['p2', 'p1'])
			);
		});
	});

	it('sends the same content again after a lost answer', async () => {
		state.errors = [{}];
		await takeOn();
		await click('book-submit');
		await click('book-submit');
		const [first, second] = inputs('Book');
		expect(second).toEqual(first);
	});

	it('takes devices on the project, too', async () => {
		stock = [
			row(drill, {
				quantity: '1',
				lot: {
					id: 'lot-1',
					code: 'SN-1',
					kind: 'serial',
					expiresOn: null,
					supplier: null,
				},
			}),
		];
		await takeOn();
		expect(field().vm.modelValue).toBe('p1');
	});
});

it.each([true, false])(
	'handing a device out asks for a project with the module: %s',
	async (projects) => {
		const { product, lot, ...stockItem } = row(drill, {
			quantity: '1',
			lot: { id: 'sn', code: 'SN-1', kind: 'serial', expiresOn: null },
		});
		wrapper = mount(IssueDialog, {
			props: {
				spaceId: 's1',
				locations: [],
				projects,
				device: { product, lot, stockItem },
			} as never,
			attachTo: document.body,
			global: { plugins: [VueQueryPlugin, i18n] },
		}) as VueWrapper;
		await flushPromises();
		expect(has('project')).toBe(projects);
		await set('issue-person', 'u1');
		if (projects) await choose('p2');
		await get('issue-form').trigger('submit');
		await flushPromises();
		const [input] = inputs('IssueDevice');
		expect(input).toMatchObject({ lotId: 'sn', userId: 'u1' });
		expect(input!.projectId).toBe(projects ? 'p2' : undefined);
	}
);

describe('the return', () => {
	async function back() {
		await open('/s/s1/projects/p1');
		await click('project-back');
	}
	it('books what is left over into the place chosen', async () => {
		await back();
		expect(body.get('[role="dialog"]').text()).toContain(
			t('projects.onProject', { quantity: '18.5 m' })
		);
		expect(has('back-space')).toBe(false);
		await click('back-submit');
		expect(inputs('Book')).toHaveLength(0);
		await amount(8.5);
		await click('back-submit');
		expect(body.text()).toContain(t('devices.chooseLocation'));
		await set('back-location', 'h1');
		await click('back-submit');
		expect(inputs('Book')).toEqual([
			{
				movementId: expect.any(String) as string,
				spaceId: 's1',
				type: 'receive',
				productId: 'c',
				locationId: 'h1',
				quantity: '8.5',
				projectId: 'p1',
				takenFromSpaceId: 's1',
			},
		]);
		await vi.waitFor(() => expect(has('back-form')).toBe(false));
	});

	it('takes no more than is out', async () => {
		await back();
		await amount(18.501);
		await set('back-location', 'h1');
		await click('back-submit');
		expect(body.text()).toContain(
			t('projects.backTooMuch', { quantity: '18.5 m' })
		);
		expect(inputs('Book')).toHaveLength(0);
	});

	it('offers the batches known, none chosen, and keeps their dates', async () => {
		parts = [
			part({ lot: batch('L1'), expiresOn: '2099-03-01', quantity: '3' }),
			part({
				lot: batch('L2'),
				expiresOn: '2099-03-01',
				openedOn: '2026-12-01',
				quantity: '2',
			}),
		];
		await back();
		expect((get('back-part').element as HTMLSelectElement).value).toBe('');
		await click('back-submit');
		expect(body.text()).toContain(t('projects.backChoose'));
		const [, , second] = get('back-part').findAll('option');
		expect(second!.text()).toContain('L2');
		await set('back-part', (second!.element as HTMLOptionElement).value);
		await amount(2);
		await set('back-location', 'h1');
		await click('back-submit');
		expect(inputs('Book')).toMatchObject([
			{
				lotId: 'lot-L2',
				expiresOn: '2099-03-01',
				openedOn: '2026-12-01',
				quantity: '2',
			},
		]);
	});

	it('of a device needs no amount', async () => {
		material = [used(drill, '1')];
		parts = [
			part({
				quantity: '1',
				lot: {
					id: 'sn',
					code: 'SN-1',
					kind: 'serial',
					expiresOn: null,
				},
			}),
		];
		await back();
		expect(has('back-quantity')).toBe(false);
		expect(text('back-form')).toContain('SN-1');
		await set('back-location', 'h1');
		await click('back-submit');
		expect(inputs('Book')).toMatchObject([{ lotId: 'sn', quantity: '1' }]);
	});

	it('goes into the spaces of the catalog the person books in', async () => {
		spaces = [
			makeSpace('s1', 'Store'),
			makeSpace('s2', 'Van'),
			makeSpace('s3', 'Archive', { myRole: 'viewer' }),
			makeSpace('s4', 'Other', {
				owner: { kind: 'user', id: 'u9', name: 'Lee' },
			}),
		];
		await back();
		expect(
			get('back-space')
				.findAll('option')
				.map((o) => tidy(o.text()))
		).toEqual(['Store', 'Van']);
		await set('back-location', 'h1');
		await set('back-space', 's2');
		// A place of the other space does not stay chosen.
		expect((get('back-location').element as HTMLSelectElement).value).toBe(
			''
		);
		await set('back-location', 'v1');
		await amount(1);
		await click('back-submit');
		expect(inputs('Book')).toMatchObject([
			{ spaceId: 's2', locationId: 'v1', takenFromSpaceId: 's1' },
		]);
	});

	it('starts with the space the chosen part came from', async () => {
		spaces = [
			makeSpace('s1', 'Store'),
			makeSpace('s2', 'Van'),
			makeSpace('s3', 'Archive', { myRole: 'viewer' }),
		];
		parts = ['s1', 's2', 's3'].map((id) =>
			part({ space: { id, name: id } })
		);
		await back();
		const space = () =>
			(get('back-space').element as HTMLSelectElement).value;
		const pick = (i: number) =>
			set(
				'back-part',
				(
					get('back-part').findAll('option').at(i)!
						.element as HTMLOptionElement
				).value
			);
		const options = () => get('back-part').findAll('option').length;
		await pick(options() - 2);
		expect(space()).toBe('s2');
		// Nobody books in the archive: the space one is in.
		await pick(options() - 1);
		expect(space()).toBe('s1');
		// What a person chose stays.
		await set('back-space', 's2');
		await pick(0);
		expect(space()).toBe('s2');
	});

	it('says what to do with a device that is in stock already', async () => {
		material = [used(drill, '1')];
		parts = [
			part({
				quantity: '1',
				lot: {
					id: 'sn',
					code: 'SN-1',
					kind: 'serial',
					expiresOn: null,
				},
			}),
		];
		await back();
		await set('back-location', 'h1');
		state.errors = [{ code: 'VALIDATION', reason: 'SERIAL_IN_STOCK' }];
		await click('back-submit');
		expect(text('back-error')).toContain(t('projects.backInStock'));
	});

	it('keeps the form after a lost answer and sends the same again', async () => {
		state.errors = [{}];
		await back();
		await amount(4);
		await set('back-location', 'h1');
		await click('back-submit');
		expect(has('back-error')).toBe(true);
		expect((get('back-location').element as HTMLSelectElement).value).toBe(
			'h1'
		);
		await click('back-submit');
		const [first, second] = inputs('Book');
		expect(second).toEqual(first);
	});

	it('can be sent again when only the answer of the first try was lost', async () => {
		await back();
		await amount(18.5);
		await set('back-location', 'h1');
		state.errors = [{}];
		// Booked: nothing is out any more, which a reload shows.
		parts = [];
		await click('back-submit');
		await client.invalidateQueries();
		await flushPromises();
		await click('back-submit');
		const [first, second] = inputs('Book');
		expect(second).toEqual(first);
		await vi.waitFor(() => expect(has('back-form')).toBe(false));
	});

	it('says when it is gone meanwhile and does not take another part', async () => {
		parts = [
			part({ lot: batch('L1'), quantity: '3' }),
			part({ lot: batch('L2'), quantity: '2' }),
		];
		await back();
		await set(
			'back-part',
			(
				get('back-part').findAll('option')[1]!
					.element as HTMLOptionElement
			).value
		);
		await amount(1);
		await set('back-location', 'h1');
		state.errors = [{ code: 'BAD_USER_INPUT', reason: 'NOT_ON_PROJECT' }];
		parts = parts.slice(1);
		await click('back-submit');
		expect(has('back-gone')).toBe(true);
		await click('back-submit');
		expect(inputs('Book')).toHaveLength(1);
	});
});

describe('the page of a project', () => {
	it('lists the material with its last withdrawal', async () => {
		material = [used(cable, '18.5'), used(drill, '1', true)];
		elsewhere = true;
		await open('/s/s1/projects/p1');
		expect(text('project-title')).toBe('Lime Court');
		expect(text('project-material')).toContain('18.5 m');
		expect(text('project-material')).toContain('12/20/2026, Kim');
		expect(has('project-elsewhere')).toBe(true);
		// What left the catalog cannot come back.
		expect(all('project-back')).toHaveLength(1);
		expect(get('project-csv').attributes('href')).toBe(
			'/api/v1/spaces/s1/projects/p1/material.csv?locale=en'
		);
		expect(has('project-devices')).toBe(false);
	});

	it('shows devices handed out apart from the material', async () => {
		devices = [
			{
				id: 'a1',
				spaceId: 's1',
				lot: { id: 'sn', code: 'SN-1', kind: 'serial' },
				product: { id: 'd', name: 'Drill' },
				person: { userId: null, name: 'Tarek' },
				dueOn: null,
				overdueDays: null,
				note: null,
				project: { id: 'p1', name: 'Lime Court', number: null },
				issuedAt: '2026-12-20T09:00:00Z',
				from: { id: 'h1' },
			},
		];
		await open('/s/s1/projects/p1');
		expect(text('project-devices')).toContain('SN-1');
		expect(text('project-devices')).toContain('Tarek');
		expect(text('project-material')).not.toContain('Drill');
	});

	it('is closed after a question and opened again without one', async () => {
		await open('/s/s1/projects/p1');
		vi.mocked(confirm).mockResolvedValueOnce(false);
		await click('project-toggle');
		expect(sent('SetProjectClosed')).toHaveLength(0);
		project = { ...lime, status: 'closed', revision: 4 };
		await click('project-toggle');
		expect(sent('SetProjectClosed')).toEqual([
			{ spaceId: 's1', id: 'p1', closed: true, revision: 3 },
		]);
		expect(text('project-status')).toBe(t('projects.statuses.closed'));
		expect(has('project-take')).toBe(false);
		expect(has('project-back')).toBe(true);
		await click('project-toggle');
		expect(sent('SetProjectClosed').at(-1)).toMatchObject({
			closed: false,
			revision: 4,
		});
		expect(confirm).toHaveBeenCalledTimes(2);
	});

	it('shows a refusal above the page and keeps it', async () => {
		state.errors = [{ code: 'CONFLICT' }];
		await open('/s/s1/projects/p1');
		await click('project-toggle');
		expect(has('project-failure')).toBe(true);
		expect(has('project-material')).toBe(true);
	});

	it('is edited against its revision, a change of someone else is shown', async () => {
		await open('/s/s1/projects/p1');
		await click('project-edit');
		await set('project-name', 'Lime Yard');
		state.errors = [
			{
				code: 'CONFLICT',
				current: { ...lime, name: 'Lime House', revision: 5 },
			},
		];
		await click('project-submit');
		expect(has('project-conflict')).toBe(true);
		expect((get('project-name').element as HTMLInputElement).value).toBe(
			'Lime House'
		);
		await click('project-submit');
		expect(inputs('UpdateProject').map((i) => i.revision)).toEqual([3, 5]);
	});

	it('is deleted by a manager, only with nothing on it', async () => {
		role = 'manager';
		await open('/s/s1/projects/p1');
		expect(has('project-delete')).toBe(false);
		wrapper.unmount();
		project = { ...clinic, lastWithdrawalAt: null };
		material = [];
		const router = await open('/s/s1/projects/p2');
		await click('project-delete');
		expect(sent('DeleteProject')).toEqual([
			{ spaceId: 's1', id: 'p2', revision: 3 },
		]);
		expect(router.currentRoute.value.name).toBe('space-projects');
		wrapper.unmount();
		role = 'member';
		await open('/s/s1/projects/p2');
		expect(has('project-delete')).toBe(false);
	});

	it('only shows to someone who reads', async () => {
		role = 'viewer';
		await open('/s/s1/projects/p1');
		expect(has('project-material')).toBe(true);
		for (const id of ['take', 'toggle', 'edit', 'back'])
			expect(has(`project-${id}`)).toBe(false);
	});
});

describe('the list', () => {
	it('starts with those that are not closed and filters', async () => {
		await open('/s/s1/projects');
		expect(sent('Projects').at(-1)).toMatchObject({
			status: ['planned', 'running'],
		});
		expect(all('project-link').map((l) => l.text())).toEqual([
			'Lime Court',
			'Clinic',
		]);
		await click('projects-closed');
		expect(sent('Projects').at(-1)).toMatchObject({ status: ['closed'] });
		await click('projects-all');
		expect(sent('Projects').at(-1)).toMatchObject({ status: null });
	});

	it('creates one, with the same id after a lost answer, and opens it', async () => {
		const router = await open('/s/s1/projects');
		await click('project-new');
		await click('project-submit');
		expect(body.text()).toContain(t('stock.nameMissing'));
		await set('project-name', ' Clinic ');
		await set('project-number', 'P-121');
		state.errors = [
			{},
			{ code: 'CONFLICT', reason: 'PROJECT_NUMBER_TAKEN' },
		];
		await click('project-submit');
		expect(has('project-error')).toBe(true);
		await click('project-submit');
		// The number says it itself.
		expect(has('project-error')).toBe(false);
		await click('project-submit');
		const made = inputs('CreateProject');
		expect(made[0]).toMatchObject({
			name: 'Clinic',
			number: 'P-121',
			customer: null,
		});
		expect(made[1]).toEqual(made[0]);
		expect(router.currentRoute.value.params.projectId).toBe(made[2]!.id);
	});

	it('is not there without the module, a project booked stays readable', async () => {
		modules = [];
		await open('/s/s1/projects/p1');
		expect(body.text()).not.toContain(t('projects.tab') + ' (');
		expect(
			body.findAll('a').some((a) => a.text() === t('projects.tab'))
		).toBe(false);
		expect(body.text()).toContain(t('projects.moduleOff'));
		expect(has('project-material')).toBe(true);
		for (const id of ['take', 'toggle', 'edit'])
			expect(has(`project-${id}`)).toBe(false);
	});
});

it('the history names the project of a withdrawal and of a return', async () => {
	const movement = (id: string, type: string) => ({
		id,
		type,
		quantity: '2',
		unitName: null,
		unitQuantity: null,
		expiresOn: null,
		note: null,
		userId: 'u1',
		user: { id: 'u1', name: 'Kim' },
		occurredAt: '2026-12-20T09:00:00Z',
		product: { id: 'c', name: 'Cable', baseUnit: 'm' },
		fromLocation: { id: 'h1', name: 'Hall' },
		toLocation: { id: 'h1', name: 'Hall' },
		project: { id: 'p1', name: 'Lime Court', number: 'P-118' },
		receipt: null,
		assignment: null,
		parts: [],
		changes: [],
	});
	state.answers.Movements = () => ({
		movements: [movement('1', 'consume'), movement('2', 'receive')],
	});
	const router = createRouter({
		history: createMemoryHistory(),
		routes: ['space-project', 'space-order', 'space-batch', 'x'].map(
			(name) => ({
				path: `/${name}/:id?/:projectId?/:lotId?`,
				name,
				component: { template: '<i/>' },
			})
		),
	});
	wrapper = mount(HistoryList, {
		props: { spaceId: 's1', locations: [] },
		attachTo: document.body,
		global: { plugins: [VueQueryPlugin, i18n, router] },
	}) as VueWrapper;
	await flushPromises();
	expect(all('history-project').map((e) => tidy(e.text()))).toEqual([
		t('projects.named', { name: 'Lime Court, P-118' }),
		t('projects.returnedFrom', { name: 'Lime Court, P-118' }),
	]);
	expect(get('history-project').attributes('href')).toContain('/s1/p1');
});
