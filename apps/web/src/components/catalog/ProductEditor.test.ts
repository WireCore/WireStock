import { flushPromises, mount } from '@vue/test-utils';
import { VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { beforeEach, expect, it, vi } from 'vitest';
import { i18n } from '../../i18n';
import { operationName } from '../../lib/testGql';
import BarcodeScanner from '../scan/BarcodeScanner.vue';
import ProductEditor from './ProductEditor.vue';

const calls = vi.hoisted(() => ({
	ops: [] as { name: string; vars: Record<string, unknown> }[],
	confirmed: true,
}));
vi.mock('@wirecore/wirelayer-vue', async (importOriginal) => ({
	...(await importOriginal<typeof import('@wirecore/wirelayer-vue')>()),
	confirm: vi.fn(() => Promise.resolve(calls.confirmed)),
}));
vi.mock('../../lib/graphql', () => ({
	gql: vi.fn((document: TypedDocumentNode, vars: Record<string, unknown>) => {
		const name = operationName(document);
		if (name === 'CustomFields')
			return Promise.resolve({ customFields: [] });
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
		if (name === 'AddProductCode' && vars.code === 'dup')
			return Promise.reject(
				Object.assign(new Error('Code already in this catalog'), {
					code: 'VALIDATION',
				})
			);
		if (name === 'AddProductCode' || name === 'RemoveProductCode')
			return Promise.resolve({
				[name === 'AddProductCode'
					? 'addProductCode'
					: 'removeProductCode']: {
					codes: name === 'AddProductCode' ? ['111', '222'] : [],
					revision: 2,
				},
			});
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
	codes: ['111'],
	revision: 1,
};
const mountEditor = (canEdit = true) =>
	mount(ProductEditor, {
		props: { spaceId: 's', product, canEdit },
		global: { plugins: [VueQueryPlugin, i18n] },
	});

beforeEach(() => {
	calls.ops.length = 0;
	calls.confirmed = true;
});

it('a CONFLICT on save shows the current values', async () => {
	const wrapper = mountEditor();
	await wrapper.find('form').trigger('submit');
	await flushPromises();
	expect(
		(wrapper.find('input[required]').element as HTMLInputElement).value
	).toBe('Server name');
	expect(wrapper.text()).toContain(i18n.global.t('catalog.conflictTitle'));
	expect(wrapper.text()).toContain(i18n.global.t('catalog.conflict'));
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

it('deleting asks in a danger dialog', async () => {
	const { confirm } = await import('@wirecore/wirelayer-vue');
	calls.confirmed = false;
	const wrapper = mountEditor();
	await wrapper.find('[data-testid="delete"]').trigger('click');
	await flushPromises();
	expect(confirm).toHaveBeenCalledWith(
		expect.objectContaining({
			title: i18n.global.t('catalog.deleteTitle', { name: 'Mine' }),
			description: i18n.global.t('catalog.deleteText'),
			status: 'danger',
		})
	);
	expect(calls.ops).toHaveLength(0);
	calls.confirmed = true;
	await wrapper.find('[data-testid="delete"]').trigger('click');
	await flushPromises();
	expect(calls.ops[0]).toMatchObject({
		name: 'DeleteProduct',
		vars: { id: 'p', revision: 1 },
	});
});

it('a product with stock shows why it cannot be deleted', async () => {
	const wrapper = mountEditor();
	await wrapper.find('[data-testid="delete"]').trigger('click');
	await flushPromises();
	expect(wrapper.text()).toContain('still has stock');
});

it('codes are chips: typed or scanned codes are added, chips removed', async () => {
	const wrapper = mountEditor();
	expect(wrapper.text()).toContain('111');
	await wrapper.find('[data-testid="new-code"]').setValue('222');
	await wrapper.find('[data-testid="add-code"]').trigger('click');
	await flushPromises();
	expect(calls.ops[0]).toMatchObject({
		name: 'AddProductCode',
		vars: { code: '222' },
	});
	expect(wrapper.text()).toContain('222');

	await wrapper.find('[data-testid="scan-code"]').trigger('click');
	const scanner = wrapper.findComponent(BarcodeScanner);
	expect(scanner.exists()).toBe(true);
	scanner.vm.$emit('detected', '333');
	await flushPromises();
	expect(calls.ops[1]).toMatchObject({
		name: 'AddProductCode',
		vars: { code: '333' },
	});
	expect(wrapper.findComponent(BarcodeScanner).exists()).toBe(false);

	await wrapper
		.find(
			`button[aria-label="${i18n.global.t('catalog.removeCode', { code: '111' })}"]`
		)
		.trigger('click');
	await flushPromises();
	expect(calls.ops[2]).toMatchObject({
		name: 'RemoveProductCode',
		vars: { code: '111' },
	});
});

it('read-only: no upload, scan, code, save or delete controls', async () => {
	const wrapper = mountEditor(false);
	expect(wrapper.text()).toContain('111');
	for (const id of [
		'image-file',
		'image-upload',
		'new-code',
		'add-code',
		'scan-code',
		'delete',
		'save',
	])
		expect(wrapper.find(`[data-testid="${id}"]`).exists()).toBe(false);
	expect(
		wrapper
			.find(
				`button[aria-label="${i18n.global.t('catalog.removeCode', { code: '111' })}"]`
			)
			.exists()
	).toBe(false);
	expect(wrapper.find('form input').attributes('disabled')).toBeDefined();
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

it('read-only has a close button', async () => {
	const wrapper = mountEditor(false);
	await wrapper.get('[data-testid="close"]').trigger('click');
	expect(wrapper.emitted('done')).toHaveLength(1);
	expect(mountEditor(true).find('[data-testid="close"]').exists()).toBe(
		false
	);
});

it('the delete question names the saved product, not the edited name', async () => {
	const { confirm } = await import('@wirecore/wirelayer-vue');
	calls.confirmed = false;
	const wrapper = mountEditor();
	await wrapper.find('input[required]').setValue('Typed but unsaved');
	await wrapper.find('[data-testid="delete"]').trigger('click');
	await flushPromises();
	expect(confirm).toHaveBeenLastCalledWith(
		expect.objectContaining({
			title: i18n.global.t('catalog.deleteTitle', { name: 'Mine' }),
		})
	);
});

it('a taken scanned code shows its error at the codes and keeps the code', async () => {
	const wrapper = mountEditor();
	await wrapper.find('[data-testid="scan-code"]').trigger('click');
	wrapper.findComponent(BarcodeScanner).vm.$emit('detected', 'dup');
	await flushPromises();
	const field = wrapper.get('[data-testid="new-code-field"]');
	expect(field.text()).toContain(i18n.global.t('errors.VALIDATION'));
	expect(
		(wrapper.get('[data-testid="new-code"]').element as HTMLInputElement)
			.value
	).toBe('dup');
	// The next add clears it.
	await wrapper.get('[data-testid="new-code"]').setValue('222');
	await wrapper.get('[data-testid="add-code"]').trigger('click');
	await flushPromises();
	expect(wrapper.get('[data-testid="new-code-field"]').text()).not.toContain(
		i18n.global.t('errors.VALIDATION')
	);
});

it('the conflict note goes away with the next success or error', async () => {
	const wrapper = mountEditor();
	await wrapper.find('form').trigger('submit');
	await flushPromises();
	const title = i18n.global.t('catalog.conflictTitle');
	expect(wrapper.text()).toContain(title);
	await wrapper.get('[data-testid="new-code"]').setValue('222');
	await wrapper.get('[data-testid="add-code"]').trigger('click');
	await flushPromises();
	expect(wrapper.text()).not.toContain(title);
});

it('the days after opening belong to the expiry module', async () => {
	const mountWith = (modules: string[], canEdit = true) =>
		mount(ProductEditor, {
			props: {
				spaceId: 's',
				product: { ...product, openedLifeDays: 3 },
				canEdit,
				modules,
			},
			global: { plugins: [VueQueryPlugin, i18n] },
		});
	const inputOf = async (modules: string[]) => {
		calls.ops.length = 0;
		// The first update of a test is a conflict.
		calls.ops.push({ name: 'x', vars: {} });
		const wrapper = mountWith(modules);
		const shown = wrapper.find('[data-testid="opened-life-days"]').exists();
		await wrapper.find('form').trigger('submit');
		await flushPromises();
		return { shown, input: calls.ops[1]!.vars.input };
	};
	const on = await inputOf(['expiry']);
	expect(on.shown).toBe(true);
	expect(on.input).toMatchObject({ openedLifeDays: 3 });
	const off = await inputOf([]);
	expect(off.shown).toBe(false);
	expect(off.input).not.toHaveProperty('openedLifeDays');
});

const mountTracked = (trackings: string[], tracking = 'none', canEdit = true) =>
	mount(ProductEditor, {
		props: {
			spaceId: 's',
			product: { ...product, tracking } as never,
			canEdit,
			trackings: trackings as never,
		},
		global: { plugins: [VueQueryPlugin, i18n] },
	});
const trackingOf = (w: ReturnType<typeof mountTracked>) =>
	w.find<HTMLSelectElement>('[data-testid="tracking"]');

it('offers the ways of tracking there are, and the present one', () => {
	const choices = (w: ReturnType<typeof mountTracked>) =>
		trackingOf(w)
			.findAll('option')
			.map((o) => o.text());
	expect(choices(mountTracked(['none', 'batch']))).toEqual([
		'None',
		'By batch',
	]);
	expect(choices(mountTracked(['none'], 'serial'))).toEqual([
		'None',
		'By serial number',
	]);
	// Nothing to choose: nothing new.
	expect(trackingOf(mountTracked(['none'])).exists()).toBe(false);
	expect(trackingOf(mountEditor()).exists()).toBe(false);
	const viewer = trackingOf(mountTracked([], 'batch', false));
	expect(viewer.element.disabled).toBe(true);
	expect(viewer.element.value).toBe('batch');
});

it('saves the tracking and says what becomes of the present stock', async () => {
	// Not the first save, which the mock refuses.
	calls.ops.push({ name: 'x', vars: {} });
	const wrapper = mountTracked(['none', 'batch']);
	const hint = i18n.global.t('catalog.trackingStock.batch');
	expect(wrapper.text()).not.toContain(hint);
	await trackingOf(wrapper).setValue('batch');
	expect(wrapper.text()).toContain(hint);
	await wrapper.find('form').trigger('submit');
	await flushPromises();
	expect(calls.ops.at(-1)!.vars.input).toMatchObject({ tracking: 'batch' });
});

it('leaves the tracking out where there is nothing to choose', async () => {
	calls.ops.push({ name: 'x', vars: {} });
	const wrapper = mountEditor();
	await wrapper.find('form').trigger('submit');
	await flushPromises();
	expect(calls.ops.at(-1)!.vars.input).not.toHaveProperty('tracking');
});
