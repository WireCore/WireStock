import { flushPromises, mount } from '@vue/test-utils';
import { VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { beforeEach, expect, it, vi } from 'vitest';
import { i18n } from '../../i18n';
import { operationName } from '../../lib/testGql';
import ProductEditor from './ProductEditor.vue';

const calls = vi.hoisted(() => ({
	ops: [] as { name: string; vars: Record<string, unknown> }[],
}));
vi.mock('../../lib/graphql', () => ({
	gql: vi.fn((document: TypedDocumentNode, vars: Record<string, unknown>) => {
		const name = operationName(document);
		calls.ops.push({ name, vars });
		if (name === 'UpdateProduct' && calls.ops.length === 1)
			return Promise.reject(
				Object.assign(new Error('x'), {
					code: 'CONFLICT',
					current: {
						name: 'Server name',
						baseUnit: 'kg',
						codes: [],
						revision: 5,
					},
				})
			);
		if (name === 'DeleteProduct')
			return Promise.reject(
				Object.assign(new Error('x'), {
					code: 'VALIDATION',
					reason: 'HAS_STOCK',
				})
			);
		if (name === 'SetProductImage')
			return Promise.resolve({
				setProductImage: { revision: 3, imageUrl: '/i/thumb' },
			});
		return Promise.resolve({ updateProduct: { id: 'p' } });
	}),
}));

const product = {
	id: 'p',
	name: 'Mine',
	baseUnit: 'Stück',
	codes: [],
	revision: 1,
};
const mountEditor = () =>
	mount(ProductEditor, {
		props: { spaceId: 's', product, canEdit: true },
		global: { plugins: [VueQueryPlugin, i18n] },
	});

beforeEach(() => {
	calls.ops.length = 0;
});

it('a CONFLICT on save shows the current values', async () => {
	const wrapper = mountEditor();
	await wrapper.find('form').trigger('submit');
	await flushPromises();
	expect(wrapper.text()).toContain('Server name');
	expect(wrapper.text()).toContain(i18n.global.t('errors.CONFLICT'));
	await wrapper.find('form').trigger('submit');
	await flushPromises();
	expect(calls.ops[1]!.vars.input).toMatchObject({
		name: 'Server name',
		revision: 5,
	});
});

it('upload sends the file and then sets the image', async () => {
	const fetchMock = vi.fn(() =>
		Promise.resolve(
			new Response(JSON.stringify({ id: 'f1' }), { status: 200 })
		)
	);
	vi.stubGlobal('fetch', fetchMock);
	const wrapper = mountEditor();
	const file = new File(['x'], 'a.png', { type: 'image/png' });
	const input = wrapper.find('[data-testid="image-file"]');
	Object.defineProperty(input.element, 'files', { value: [file] });
	await input.trigger('change');
	await flushPromises();
	expect(fetchMock).toHaveBeenCalledWith(
		'/api/v1/files?spaceId=s',
		expect.objectContaining({ method: 'POST' })
	);
	expect(calls.ops[0]).toMatchObject({
		name: 'SetProductImage',
		vars: { id: 'p', fileId: 'f1' },
	});
	expect(wrapper.find('[data-testid="product-image"]').exists()).toBe(true);
	vi.unstubAllGlobals();
});

it('refuses a HEIC file before uploading', async () => {
	const fetchMock = vi.fn();
	vi.stubGlobal('fetch', fetchMock);
	const wrapper = mountEditor();
	const input = wrapper.find('[data-testid="image-file"]');
	Object.defineProperty(input.element, 'files', {
		value: [new File(['x'], 'a.heic', { type: 'image/heic' })],
	});
	await input.trigger('change');
	await flushPromises();
	expect(fetchMock).not.toHaveBeenCalled();
	expect(wrapper.text()).toContain('HEIC/HEIF');
	expect(wrapper.text()).toContain('JPEG, PNG or WebP');
	vi.unstubAllGlobals();
});

it('deleting asks for confirmation', async () => {
	const wrapper = mountEditor();
	await wrapper.find('[data-testid="delete"]').trigger('click');
	expect(calls.ops).toHaveLength(0);
	await wrapper.find('[data-testid="delete-confirm"]').trigger('click');
	await flushPromises();
	expect(calls.ops[0]).toMatchObject({
		name: 'DeleteProduct',
		vars: { id: 'p', revision: 1 },
	});
});

it('a product with stock shows why it cannot be deleted', async () => {
	const wrapper = mountEditor();
	await wrapper.find('[data-testid="delete"]').trigger('click');
	await wrapper.find('[data-testid="delete-confirm"]').trigger('click');
	await flushPromises();
	expect(wrapper.text()).toContain('still has stock');
});

it('refuses a too large image with the limit', async () => {
	const fetchMock = vi.fn();
	vi.stubGlobal('fetch', fetchMock);
	const wrapper = mountEditor();
	const big = new File(['x'], 'a.png', { type: 'image/png' });
	Object.defineProperty(big, 'size', { value: 11 * 1024 * 1024 });
	const input = wrapper.find('[data-testid="image-file"]');
	Object.defineProperty(input.element, 'files', { value: [big] });
	await input.trigger('change');
	await flushPromises();
	expect(fetchMock).not.toHaveBeenCalled();
	expect(wrapper.text()).toContain('10 MB');
	vi.unstubAllGlobals();
});

it('the editor scrolls into view and focuses the name', async () => {
	const scroll = vi.spyOn(Element.prototype, 'scrollIntoView');
	const wrapper = mount(ProductEditor, {
		props: { spaceId: 's', product, canEdit: true },
		global: { plugins: [VueQueryPlugin, i18n] },
		attachTo: document.body,
	});
	expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
	expect((document.activeElement as HTMLInputElement).value).toBe('Mine');
	wrapper.unmount();
	scroll.mockRestore();
});
