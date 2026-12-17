import { flushPromises, mount } from '@vue/test-utils';
import { VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { expect, it, vi } from 'vitest';
import { i18n } from '../../i18n';
import { operationName } from '../../lib/testGql';
import StockList from './StockList.vue';

const calls = vi.hoisted(() => ({ stock: [] as Record<string, unknown>[] }));
vi.mock('../../lib/graphql', () => ({
	gql: vi.fn((document: TypedDocumentNode, vars: Record<string, unknown>) => {
		if (operationName(document) === 'Stock') calls.stock.push(vars);
		return Promise.resolve({
			stock: [
				{
					id: 'i1',
					product: {
						id: 'p1',
						name: 'Milk',
						baseUnit: 'l',
						shelfLifeDays: 5,
					},
					location: { id: 'l1', name: 'Fridge' },
					expiresOn: '2026-12-20',
					quantity: '2',
					needsReview: false,
					updatedAt: '2026-12-17T10:00:00Z',
				},
			],
		});
	}),
}));

function mountList(role: string) {
	return mount(StockList, {
		props: { spaceId: 's1', locationId: null, role },
		global: { plugins: [VueQueryPlugin, i18n] },
	});
}

it('stock list filters expiring within 7 days', async () => {
	const wrapper = mountList('member');
	await flushPromises();
	expect(calls.stock.at(-1)!.expiringWithinDays).toBeUndefined();
	await wrapper.find('[data-testid="expiring"]').setValue(true);
	await flushPromises();
	expect(calls.stock.at(-1)).toMatchObject({ expiringWithinDays: 7 });
});

it('viewer sees no booking buttons', async () => {
	const wrapper = mountList('viewer');
	await flushPromises();
	expect(wrapper.text()).toContain('Milk');
	expect(wrapper.find('[data-testid="consume"]').exists()).toBe(false);
	expect(wrapper.find('[data-testid="empty"]').exists()).toBe(false);
	const member = mountList('member');
	await flushPromises();
	expect(member.find('[data-testid="consume"]').exists()).toBe(true);
});

it('the best-before date is shown in the locale format', async () => {
	const wrapper = mountList('viewer');
	await flushPromises();
	expect(wrapper.text()).toContain('Best before 12/20/2026');
	expect(wrapper.text()).not.toContain('2026-12-20');
});
