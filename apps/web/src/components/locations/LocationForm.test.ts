import { flushPromises, mount } from '@vue/test-utils';
import { VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { expect, it, vi } from 'vitest';
import { i18n } from '../../i18n';
import { operationName } from '../../lib/testGql';
import LocationForm from './LocationForm.vue';

const calls = vi.hoisted(() => ({
	updates: [] as Record<string, unknown>[],
	deletes: 0,
}));
vi.mock('../../lib/graphql', () => ({
	gql: vi.fn(
		(
			document: TypedDocumentNode,
			vars: { input: Record<string, unknown> }
		) => {
			if (operationName(document) === 'DeleteLocation') {
				calls.deletes += 1;
				return Promise.reject(
					Object.assign(new Error('x'), {
						code: 'VALIDATION',
						reason: 'HAS_STOCK',
					})
				);
			}
			if (operationName(document) !== 'UpdateLocation')
				return Promise.resolve({});
			calls.updates.push(vars.input);
			return calls.updates.length === 1
				? Promise.reject(
						Object.assign(new Error('x'), {
							code: 'CONFLICT',
							current: {
								name: 'Server name',
								type: 'shelf',
								movable: true,
								revision: 5,
							},
						})
					)
				: Promise.resolve({ updateLocation: { id: 'a' } });
		}
	),
}));

it('a CONFLICT on save shows the current values and the next save uses the new revision', async () => {
	const wrapper = mount(LocationForm, {
		props: {
			spaceId: 's',
			locations: [],
			parentId: null,
			location: {
				id: 'a',
				name: 'Mine',
				type: 'room',
				movable: false,
				revision: 1,
			},
		},
		global: { plugins: [VueQueryPlugin, i18n] },
	});
	await wrapper.find('form').trigger('submit');
	await flushPromises();
	expect(wrapper.text()).toContain('Server name');
	expect(wrapper.text()).toContain(i18n.global.t('errors.CONFLICT'));
	await wrapper.find('form').trigger('submit');
	await flushPromises();
	expect(calls.updates[1]).toMatchObject({ revision: 5 });
});

it('delete asks first and explains a location with stock', async () => {
	const wrapper = mount(LocationForm, {
		props: {
			spaceId: 's',
			locations: [],
			parentId: null,
			location: {
				id: 'a',
				name: 'Mine',
				type: 'room',
				movable: false,
				revision: 1,
			},
		},
		global: { plugins: [VueQueryPlugin, i18n] },
	});
	await wrapper.find('[data-testid="delete"]').trigger('click');
	await flushPromises();
	expect(calls.deletes).toBe(0);
	expect(wrapper.text()).toContain(
		i18n.global.t('locations.deleteConfirm', { name: 'Mine' })
	);
	await wrapper.find('[data-testid="delete-confirm"]').trigger('click');
	await flushPromises();
	expect(calls.deletes).toBe(1);
	expect(wrapper.text()).toContain(i18n.global.t('locations.hasStock'));
});
