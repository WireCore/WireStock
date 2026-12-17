import { flushPromises, mount } from '@vue/test-utils';
import { VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { expect, it, vi } from 'vitest';
import { formatQuantity } from '@wirestock/client';
import { i18n } from '../../i18n';
import { operationName } from '../../lib/testGql';
import HistoryList from './HistoryList.vue';

vi.mock('../../lib/graphql', () => ({
	gql: vi.fn((document: TypedDocumentNode) =>
		Promise.resolve(
			operationName(document) === 'MovementUsers'
				? {
						movementUsers: [
							{ id: 'u1', name: 'Ada' },
							{ id: 'u2', name: 'Bob' },
						],
					}
				: {
						movements: [
							{
								id: 'm1',
								type: 'consume',
								quantity: '-1',
								userId: 'u2',
								user: { id: 'u2', name: 'Bob' },
								occurredAt: '2026-12-17T10:00:00Z',
								product: {
									id: 'p',
									name: 'Milk',
									baseUnit: 'l',
								},
							},
						],
					}
		)
	),
}));

it('history shows user names and offers every booking user as filter', async () => {
	const wrapper = mount(HistoryList, {
		props: { spaceId: 's', locations: [] },
		global: { plugins: [VueQueryPlugin, i18n] },
	});
	await flushPromises();
	expect(wrapper.text()).toContain('Bob');
	const options = wrapper.find('[data-testid="filter-user"]').text();
	expect(options).toContain('Ada');
	expect(options).toContain('Bob');
});

it('a consume shows the amount without a minus', async () => {
	const wrapper = mount(HistoryList, {
		props: { spaceId: 's', locations: [] },
		global: { plugins: [VueQueryPlugin, i18n] },
	});
	await flushPromises();
	expect(wrapper.text()).toContain(
		`${i18n.global.t('history.types.consume')} · Milk · ${formatQuantity(1, 'l', 'en')}`
	);
	expect(wrapper.text()).not.toContain('-1');
});
