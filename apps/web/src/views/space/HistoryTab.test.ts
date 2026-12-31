import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { createMemoryHistory, createRouter, RouterView } from 'vue-router';
import { beforeEach, expect, it, vi } from 'vitest';
import { i18n } from '../../i18n';
import { operationName } from '../../lib/testGql';
import HistoryTab from './HistoryTab.vue';
import SpaceLayout from './SpaceLayout.vue';

type Vars = Record<string, unknown>;
const logs = vi.hoisted(() => [] as Vars[]);
let role = 'manager';
let readOnlyReason: string | null = null;
const entry = (id: string, personId: string | null, what: string[]) => ({
	id,
	at: '2026-12-20T10:00:00Z',
	personId,
	person: personId === 'u1' ? 'Ann' : personId ? 'Bob' : 'Someone else',
	changed: `Thing ${id}`,
	what,
});
vi.mock('../../lib/graphql', () => ({
	gql: vi.fn((document: TypedDocumentNode, vars: Vars) => {
		const name = operationName(document);
		if (name === 'Space')
			return Promise.resolve({
				space: {
					id: 's1',
					name: 'Kitchen',
					mode: 'household',
					myRole: role,
					modules: [],
					readOnlyReason,
				},
			});
		if (name === 'Me') return Promise.resolve({ me: { id: 'u1' } });
		if (name === 'AuditLog') {
			logs.push(vars);
			const area = (vars.filter as Vars).area;
			return Promise.resolve({
				auditLog: {
					cursor: vars.cursor || area ? null : 'next',
					since: '2026-12-01T10:00:00Z',
					people: [
						{ id: 'u1', name: 'Ann' },
						{ id: 'u2', name: 'Bob' },
					],
					entries:
						area === 'access'
							? []
							: vars.cursor
								? [entry('3', null, ['Created'])]
								: [
										entry('1', 'u1', ['A: 1 → 2', 'B: x']),
										entry('2', 'u2', ['Deleted']),
									],
				},
			});
		}
		return Promise.resolve({
			locations: [],
			movements: [],
			movementUsers: [],
			spaceMembers: [],
		});
	}),
}));

beforeEach(() => {
	role = 'manager';
	readOnlyReason = null;
	logs.length = 0;
});

const stub = { template: '<i />' };
async function open(path = '/spaces/s1/history?view=changes') {
	const pinia = createPinia();
	setActivePinia(pinia);
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [
			{
				path: '/spaces/:id',
				component: SpaceLayout,
				children: [
					{ path: '', name: 'space', component: stub },
					{
						path: 'history',
						name: 'space-history',
						component: HistoryTab,
					},
					...[
						'space-shopping',
						'space-import',
						'space-labels',
						'space-counts',
						'catalog',
						'space-members',
						'space-settings',
					].map((name) => ({ path: name, name, component: stub })),
				],
			},
		],
	});
	await router.push(path);
	const queryClient = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	const wrapper = mount(RouterView, {
		attachTo: document.body,
		global: {
			plugins: [pinia, router, [VueQueryPlugin, { queryClient }], i18n],
		},
	});
	await flushPromises();
	return { wrapper, router };
}
const id = (name: string) => `[data-testid="${name}"]`;

it.each(['viewer', 'member'])(
	'a %s has no switch and asks for no changes, whatever the address says',
	async (who) => {
		role = who;
		const { wrapper } = await open();
		expect(wrapper.find(id('view-changes')).exists()).toBe(false);
		expect(wrapper.find(id('audit-csv')).exists()).toBe(false);
		expect(logs).toEqual([]);
	}
);

it('a manager switches to the changes, also in a read-only space', async () => {
	readOnlyReason = 'SUSPENDED';
	const { wrapper, router } = await open('/spaces/s1/history?person=u1');
	expect(logs).toEqual([]);
	await wrapper.get(id('view-changes')).trigger('click');
	await flushPromises();
	expect(router.currentRoute.value.query).toEqual({
		view: 'changes',
		person: 'u1',
	});
	const rows = wrapper.findAll('tbody tr').map((r) => r.text());
	expect(rows).toHaveLength(2);
	expect(rows[0]).toContain('You');
	expect(rows[0]).toContain('A: 1 → 2');
	expect(rows[0]).toContain('B: x');
	expect(rows[1]).toContain('Bob');
	expect(wrapper.get(id('audit-since')).text()).toContain('12/01/2026');
	// The export takes the place of the booking actions.
	expect(wrapper.find(id('export')).exists()).toBe(false);
	await wrapper.get(id('view-bookings')).trigger('click');
	await flushPromises();
	expect(wrapper.find(id('audit-csv')).exists()).toBe(false);
	expect(wrapper.find(id('export')).exists()).toBe(true);
	// With the filters they had.
	expect(router.currentRoute.value.query).toEqual({ person: 'u1' });
});

it('starts with 30 days, filters, and exports what it shows', async () => {
	const { wrapper } = await open();
	const from = Date.parse((logs[0]!.filter as { from: string }).from);
	expect(Math.round((Date.now() - from) / 86_400_000)).toBe(30);
	await wrapper.get(id('audit-person')).setValue('u2');
	await wrapper.get(id('audit-period')).setValue('');
	await flushPromises();
	expect(logs.at(-1)!.filter).toEqual({ personId: 'u2' });
	await wrapper.get(id('audit-area')).setValue('access');
	await flushPromises();
	expect(logs.at(-1)!.filter).toEqual({ area: 'access', personId: 'u2' });
	expect(wrapper.text()).toContain('No changes in this selection.');
	const url = new URL(
		wrapper.get(id('audit-csv')).attributes('href')!,
		'http://x'
	);
	expect(url.pathname).toBe('/api/v1/spaces/s1/changes.csv');
	expect(Object.fromEntries(url.searchParams)).toEqual({
		locale: 'en',
		area: 'access',
		personId: 'u2',
	});
});

it('shows more with the cursor of the last page', async () => {
	const { wrapper } = await open();
	await wrapper.get(id('audit-more')).trigger('click');
	await flushPromises();
	expect(logs.at(-1)!.cursor).toBe('next');
	expect(wrapper.findAll('tbody tr')).toHaveLength(3);
	expect(wrapper.text()).toContain('Someone else');
	expect(wrapper.find(id('audit-more')).exists()).toBe(false);
});
