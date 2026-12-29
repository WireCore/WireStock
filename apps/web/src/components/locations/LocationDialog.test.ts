import {
	DOMWrapper,
	flushPromises,
	mount,
	type VueWrapper,
} from '@vue/test-utils';
import type { Component } from 'vue';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FileUpload } from '@wirecore/wirelayer-vue';
import { i18n } from '../../i18n';
import { operationName } from '../../lib/testGql';
import type { LocationRow } from '../../lib/stock';
import LocationDialog from './LocationDialog.vue';

type Call = { name: string; vars: Record<string, unknown> };
const state = vi.hoisted(() => ({
	calls: [] as Call[],
	// Answers per operation; a function gets the call count of that operation.
	answers: new Map<string, (n: number) => unknown>(),
	confirmed: true,
}));
vi.mock('../../lib/graphql', () => ({
	gql: vi.fn((document: TypedDocumentNode, vars: Record<string, unknown>) => {
		const name = operationName(document);
		state.calls.push({ name, vars });
		const n = state.calls.filter((c) => c.name === name).length;
		try {
			return Promise.resolve(state.answers.get(name)?.(n) ?? {});
		} catch (e) {
			return Promise.reject(e as Error);
		}
	}),
}));
vi.mock('@wirecore/wirelayer-vue', async (importOriginal) => ({
	...(await importOriginal<typeof import('@wirecore/wirelayer-vue')>()),
	confirm: vi.fn(() => Promise.resolve(state.confirmed)),
}));

const loc = (
	id: string,
	name: string,
	path: { id: string; name: string }[],
	extra: Partial<LocationRow> = {}
): LocationRow => ({
	id,
	name,
	type: 'room',
	movable: false,
	revision: 1,
	parent: path.length ? { id: path[path.length - 1]!.id } : null,
	path,
	...extra,
});
const house = loc('h', 'House', []);
const kitchen = loc('k', 'Kitchen', [{ id: 'h', name: 'House' }]);
const box = loc(
	'b',
	'Box',
	[
		{ id: 'h', name: 'House' },
		{ id: 'k', name: 'Kitchen' },
	],
	{ movable: true, type: 'container' }
);
const inBox = loc('i', 'Pouch', [
	{ id: 'h', name: 'House' },
	{ id: 'k', name: 'Kitchen' },
	{ id: 'b', name: 'Box' },
]);
const garage = loc('g', 'Garage', []);
const locations = [house, kitchen, box, inBox, garage];

const body = new DOMWrapper(document.body);
const field = (testId: string) => body.get(`[data-testid="${testId}"]`);
const options = (testId: string) =>
	field(testId)
		.findAll('option')
		.map((o) => o.text());
const ops = (name: string) => state.calls.filter((c) => c.name === name);

async function open(location: LocationRow | null, parentId: string | null) {
	const wrapper = mount(LocationDialog, {
		props: {
			spaceId: 's',
			spaceName: 'Home',
			locations,
			location,
			parentId,
		},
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
			],
		},
		attachTo: document.body,
	});
	await flushPromises();
	return wrapper;
}
// A pick as FileUpload reports it (jsdom file inputs do not reach Ark).
async function pick(
	wrapper: Awaited<ReturnType<typeof open>>,
	event: 'filesChange' | 'filesReject',
	files: unknown[]
) {
	const upload = wrapper.findComponent(FileUpload as Component) as VueWrapper;
	upload.vm.$emit(event, files);
	await flushPromises();
}
async function save() {
	await field('location-save').trigger('click');
	await flushPromises();
}

beforeEach(() => {
	state.calls.length = 0;
	state.answers.clear();
	state.answers.set('UpdateLocation', () => ({
		updateLocation: { id: 'x', revision: 2 },
	}));
	state.confirmed = true;
});
afterEach(() => {
	document.body.innerHTML = '';
	vi.unstubAllGlobals();
});

it('create: titled with the space, the parent preset, no photo or delete', async () => {
	const wrapper = await open(null, 'k');
	const dialog = body.get('[role="dialog"]');
	expect(dialog.text()).toContain('New location in Home');
	expect(dialog.text()).toContain(
		'Can be moved to another place with its contents.'
	);
	expect(body.find('input[type="file"]').exists()).toBe(false);
	expect(body.find('[data-testid="location-delete"]').exists()).toBe(false);
	expect((field('location-parent').element as HTMLSelectElement).value).toBe(
		'k'
	);
	expect(options('location-parent')).toEqual([
		'Top level',
		'House',
		'House / Kitchen',
		'House / Kitchen / Box',
		'House / Kitchen / Box / Pouch',
		'Garage',
	]);
	await field('location-name').setValue('Shelf');
	await field('location-type').setValue('shelf');
	expect(field('location-save').text()).toBe('Create location');
	await save();
	expect(ops('CreateLocation')[0]!.vars.input).toEqual({
		spaceId: 's',
		parentId: 'k',
		name: 'Shelf',
		type: 'shelf',
		movable: false,
	});
	expect(wrapper.emitted('done')).toHaveLength(1);
});

it('edit: a container cannot go below itself; a new parent saves it, then moves it', async () => {
	state.answers.set('MoveLocation', () => ({
		moveLocation: { id: 'b', revision: 3 },
	}));
	const wrapper = await open(box, null);
	expect(body.get('[role="dialog"]').text()).toContain('Edit location');
	expect(options('location-parent')).toEqual([
		'Top level',
		'House',
		'House / Kitchen',
		'Garage',
	]);
	await field('location-parent').setValue('g');
	await field('location-name').setValue('Red box');
	await save();
	expect(ops('UpdateLocation')[0]!.vars).toMatchObject({
		id: 'b',
		input: { name: 'Red box', movable: true, revision: 1 },
	});
	expect(ops('MoveLocation')[0]!.vars.input).toMatchObject({
		id: 'b',
		toParentId: 'g',
	});
	expect(
		state.calls.findIndex((c) => c.name === 'UpdateLocation')
	).toBeLessThan(state.calls.findIndex((c) => c.name === 'MoveLocation'));
	expect(wrapper.emitted('done')).toHaveLength(1);
});

it('edit: a failed move after a good save says the other changes are saved', async () => {
	state.answers.set('MoveLocation', () => {
		throw Object.assign(new Error('x'), { code: 'INTERNAL' });
	});
	const wrapper = await open(box, null);
	await field('location-parent').setValue('g');
	await save();
	expect(ops('UpdateLocation')).toHaveLength(1);
	expect(body.text()).toContain('Moving failed');
	expect(body.text()).toContain('The other changes were saved.');
	expect(wrapper.emitted('done')).toBeUndefined();
});

it('edit: switching "movable" on unlocks the parent and moves in the same save', async () => {
	await open(kitchen, null);
	const parent = () => field('location-parent').element as HTMLSelectElement;
	expect(parent().disabled).toBe(true);
	await body.get('input[type="checkbox"]').trigger('click');
	await flushPromises();
	expect(parent().disabled).toBe(false);
	await field('location-parent').setValue('g');
	await save();
	expect(ops('UpdateLocation')[0]!.vars).toMatchObject({
		input: { movable: true },
	});
	expect(ops('MoveLocation')[0]!.vars.input).toMatchObject({
		id: 'k',
		toParentId: 'g',
	});
});

it('edit: switching "movable" off again locks the parent back to the saved one', async () => {
	await open(box, null);
	await field('location-parent').setValue('g');
	await body.get('input[type="checkbox"]').trigger('click');
	await flushPromises();
	const parent = field('location-parent').element as HTMLSelectElement;
	expect(parent.disabled).toBe(true);
	expect(parent.value).toBe('k');
	await save();
	expect(ops('MoveLocation')).toHaveLength(0);
});

it('edit: a fixed location keeps its parent', async () => {
	await open(kitchen, null);
	const parent = field('location-parent').element as HTMLSelectElement;
	expect(parent.disabled).toBe(true);
	expect(parent.value).toBe('h');
	expect(body.text()).toContain('Only movable containers can be moved.');
	await save();
	expect(ops('MoveLocation')).toHaveLength(0);
	expect(ops('UpdateLocation')).toHaveLength(1);
});

it('a CONFLICT shows a titled alert with the current values; the next save uses their revision', async () => {
	state.answers.set('UpdateLocation', (n) => {
		if (n > 1) return { updateLocation: { id: 'k' } };
		throw Object.assign(new Error('x'), {
			code: 'CONFLICT',
			current: {
				name: 'Server name',
				type: 'shelf',
				movable: true,
				revision: 5,
			},
		});
	});
	await open(kitchen, null);
	await save();
	expect((field('location-name').element as HTMLInputElement).value).toBe(
		'Server name'
	);
	expect(body.text()).toContain('Someone changed this location');
	expect(body.text()).toContain('(Server name)');
	await save();
	expect(ops('UpdateLocation')[1]!.vars).toMatchObject({
		input: { revision: 5 },
	});
});

it('photo: shows the current one and replaces it through the upload', async () => {
	const fetchMock = vi.fn(() =>
		Promise.resolve(
			new Response(JSON.stringify({ id: 'f1' }), { status: 200 })
		)
	);
	vi.stubGlobal('fetch', fetchMock);
	state.answers.set('SetLocationImage', () => ({
		setLocationImage: { id: 'k', imageUrl: '/new.png', revision: 2 },
	}));
	const wrapper = await open({ ...kitchen, imageUrl: '/old.png' }, null);
	expect(field('location-image').attributes('src')).toBe('/old.png');
	expect(body.text()).toContain('Replace photo');
	await pick(wrapper, 'filesChange', [
		new File(['x'], 'a.png', { type: 'image/png' }),
	]);
	expect(fetchMock).toHaveBeenCalledWith(
		'/api/v1/files?spaceId=s',
		expect.objectContaining({ method: 'POST' })
	);
	expect(ops('SetLocationImage')[0]!.vars).toEqual({
		id: 'k',
		fileId: 'f1',
	});
	expect(field('location-image').attributes('src')).toBe('/new.png');
	// The image step raised the revision; the save goes against it.
	await save();
	expect(ops('UpdateLocation')[0]!.vars).toMatchObject({
		input: { revision: 2 },
	});
});

it('photo: the label names the upload; a successful upload clears an old conflict', async () => {
	vi.stubGlobal(
		'fetch',
		vi.fn(() =>
			Promise.resolve(
				new Response(JSON.stringify({ id: 'f1' }), { status: 200 })
			)
		)
	);
	state.answers.set('UpdateLocation', () => {
		throw Object.assign(new Error('x'), {
			code: 'CONFLICT',
			current: { name: 'Server name', revision: 5 },
		});
	});
	state.answers.set('SetLocationImage', () => ({
		setLocationImage: { id: 'k', imageUrl: '/new.png', revision: 6 },
	}));
	const wrapper = await open(kitchen, null);
	const group = body.get('[role="group"][aria-labelledby]');
	expect(body.get(`#${group.attributes('aria-labelledby')!}`).text()).toBe(
		'Photo'
	);
	expect(group.text()).toContain('Upload photo');
	await save();
	expect(body.text()).toContain('Someone changed this location');
	await pick(wrapper, 'filesChange', [
		new File(['x'], 'a.png', { type: 'image/png' }),
	]);
	expect(body.text()).not.toContain('Someone changed this location');
});

it('photo: "remove" clears it; without a photo there is no such button', async () => {
	state.answers.set('SetLocationImage', () => ({
		setLocationImage: { id: 'k', imageUrl: null, revision: 2 },
	}));
	await open({ ...kitchen, imageUrl: '/old.png' }, null);
	await field('location-image-remove').trigger('click');
	await flushPromises();
	expect(ops('SetLocationImage')[0]!.vars).toEqual({
		id: 'k',
		fileId: null,
	});
	expect(body.find('[data-testid="location-image"]').exists()).toBe(false);
	expect(body.find('[data-testid="location-image-remove"]').exists()).toBe(
		false
	);
	// The button is gone; the focus moves to the upload button beside it.
	expect(document.activeElement?.tagName).toBe('BUTTON');
	expect(document.activeElement?.textContent).toContain('Upload photo');
});

it('photo: a HEIC file is refused before uploading', async () => {
	const fetchMock = vi.fn();
	vi.stubGlobal('fetch', fetchMock);
	const wrapper = await open(kitchen, null);
	expect(body.text()).toContain('Upload photo');
	// FileUpload rejects it by its accept list; the dialog says why.
	await pick(wrapper, 'filesReject', [
		{
			file: new File(['x'], 'a.heic', { type: 'image/heic' }),
			errors: ['FILE_INVALID_TYPE'],
		},
	]);
	expect(fetchMock).not.toHaveBeenCalled();
	expect(body.text()).toContain('HEIC/HEIF');
});

it('delete is blocked while the location (or a sub-location) holds stock', async () => {
	state.answers.set('Stock', () => ({ stock: [{ id: 'row1' }] }));
	await open(kitchen, null);
	expect(ops('Stock')[0]!.vars).toEqual({ spaceId: 's', locationId: 'k' });
	await field('location-delete').trigger('click');
	await flushPromises();
	expect(ops('DeleteLocation')).toHaveLength(0);
	expect(field('location-has-stock').text()).toContain(
		'The location still holds stock'
	);
	expect(field('location-has-stock').text()).toContain(
		'This location or one of its sub-locations is not empty.'
	);
});

it('delete asks first, then deletes with the revision', async () => {
	state.answers.set('Stock', () => ({ stock: [] }));
	const { confirm } = await import('@wirecore/wirelayer-vue');
	state.confirmed = false;
	const wrapper = await open(kitchen, null);
	await field('location-delete').trigger('click');
	await flushPromises();
	expect(confirm).toHaveBeenCalledWith(
		expect.objectContaining({
			title: 'Delete Kitchen and all its sub-locations?',
			status: 'danger',
		})
	);
	expect(ops('DeleteLocation')).toHaveLength(0);
	state.confirmed = true;
	await field('location-delete').trigger('click');
	await flushPromises();
	expect(ops('DeleteLocation')[0]!.vars).toEqual({ id: 'k', revision: 1 });
	expect(wrapper.emitted('done')).toHaveLength(1);
});

it('a HAS_STOCK answer from the server shows the same alert', async () => {
	state.answers.set('Stock', () => ({ stock: [] }));
	state.answers.set('DeleteLocation', () => {
		throw Object.assign(new Error('x'), {
			code: 'VALIDATION',
			reason: 'HAS_STOCK',
		});
	});
	await open(kitchen, null);
	await field('location-delete').trigger('click');
	await flushPromises();
	expect(field('location-has-stock').text()).toContain(
		'The location still holds stock'
	);
});

it('a failed stock check says so instead of a silently disabled delete', async () => {
	state.answers.set('Stock', () => {
		throw Object.assign(new Error('x'), { code: 'INTERNAL' });
	});
	await open(kitchen, null);
	expect(field('location-stock-failed').text()).toContain(
		'The stock could not be checked'
	);
	expect(
		(field('location-delete').element as HTMLButtonElement).disabled
	).toBe(true);
});
