import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import prisma from '../src/database.js';
import {
	appliesTo,
	type Choice,
	normalValue,
} from '../src/services/customFieldValues.js';
import { buildServer } from '../src/server.js';
import { resetDb } from './helpers/db.js';
import { signUpAndSignIn } from './helpers/session.js';
import { uuidv7 } from './helpers/uuid.js';

vi.setConfig({ testTimeout: 30_000 });

const app = buildServer();
beforeEach(resetDb);

type Auth = { token: string; userId: string };
type Res = {
	data?: Record<string, unknown> | null;
	errors?: {
		extensions: {
			code: string;
			reason?: string;
			fieldId?: string;
			current?: object;
		};
	}[];
};
type Field = {
	id: string;
	name: string;
	type: string;
	choices: { id: string; name: string; removed: boolean }[];
	categories: string[];
	required: boolean;
	position: number;
	revision: number;
};
type Value = { fieldId: string; value: string };
type Product = {
	id: string;
	name: string;
	category: string | null;
	revision: number;
	customFields: Value[];
};

const gql = async (auth: Auth, query: string, variables: object = {}) =>
	(
		await app.inject({
			method: 'POST',
			url: '/graphql',
			headers: { authorization: `Bearer ${auth.token}` },
			payload: { query, variables },
		})
	).json<Res>();
async function ok<T>(auth: Auth, query: string, variables: object = {}) {
	const res = await gql(auth, query, variables);
	expect(res.errors).toBeUndefined();
	return Object.values(res.data!)[0] as T;
}
const reasonOf = (res: Res) => {
	const e = res.errors?.[0]?.extensions;
	return e && (e.reason ?? e.code);
};

const FIELD = `{ id name type choices { id name removed } categories required position revision }`;
const PRODUCT = `{ id name category revision customFields { fieldId value } }`;
const LIST = `query ($spaceId: ID!) { customFields(spaceId: $spaceId) ${FIELD} }`;
const USAGE = `query ($spaceId: ID!, $id: ID!) { customFieldUsage(spaceId: $spaceId, id: $id) { products choices { id products } } }`;
const CATEGORIES = `query ($spaceId: ID!) { productCategories(spaceId: $spaceId) }`;
const CREATE = `mutation ($spaceId: ID!, $input: CreateCustomFieldInput!) { createCustomField(spaceId: $spaceId, input: $input) ${FIELD} }`;
const UPDATE = `mutation ($spaceId: ID!, $id: ID!, $input: UpdateCustomFieldInput!) { updateCustomField(spaceId: $spaceId, id: $id, input: $input) ${FIELD} }`;
const DELETE = `mutation ($spaceId: ID!, $id: ID!, $revision: Int!) { deleteCustomField(spaceId: $spaceId, id: $id, revision: $revision) }`;
const MOVE = `mutation ($spaceId: ID!, $id: ID!, $down: Boolean!) { moveCustomField(spaceId: $spaceId, id: $id, down: $down) ${FIELD} }`;
const ONE = `query ($spaceId: ID!, $id: ID!) { product(spaceId: $spaceId, id: $id) ${PRODUCT} }`;
const FIND = `query ($spaceId: ID!, $customField: CustomFieldFilter, $search: String, $take: Int, $skip: Int) {
	products(spaceId: $spaceId, customField: $customField, search: $search, take: $take, skip: $skip) { name } }`;
const SAVE = `mutation ($spaceId: ID!, $id: ID!, $input: UpdateProductInput!) { updateProduct(spaceId: $spaceId, id: $id, input: $input) ${PRODUCT} }`;
const PREVIEW = `query ($spaceId: ID!, $rows: [ImportRowInput!]!, $numberFormat: ImportNumberFormat) {
	importPreview(spaceId: $spaceId, rows: $rows, numberFormat: $numberFormat) { rows { action reason field kept unchanged } } }`;
const IMPORT = `mutation ($input: ImportRowsInput!) { importRows(input: $input) { outcome reason field } }`;
const MERGE_PREVIEW = `query ($spaceId: ID!, $keepId: ID!, $dropId: ID!) { mergePreview(spaceId: $spaceId, keepId: $keepId, dropId: $dropId) {
	customFieldsFilled { fieldId value hidden } customFieldsKept { fieldId keep drop hidden } } }`;
const MERGE = `mutation ($spaceId: ID!, $keepId: ID!, $dropId: ID!) { mergeProducts(spaceId: $spaceId, keepId: $keepId, dropId: $dropId) ${PRODUCT} }`;
const CHANGES = `query ($spaceId: ID!, $since: String) { changes(spaceId: $spaceId, since: $since) {
	cursor customFields ${FIELD} deletedCustomFieldIds products ${PRODUCT} } }`;
const LOG = `query ($spaceId: ID!) { auditLog(spaceId: $spaceId) { entries { changed what } } }`;
const WHO = `query ($spaceId: ID!, $productId: ID!) { productChanges(spaceId: $spaceId, productId: $productId) { fields { field person } } }`;

async function setup({ org = false } = {}) {
	const owner = await signUpAndSignIn(app, { email: 'owner@example.com' });
	const organizationId = org ? randomUUID() : null;
	const join = (userId: string, role: string) =>
		prisma.member.create({
			data: {
				id: randomUUID(),
				organizationId: organizationId!,
				userId,
				role,
				createdAt: new Date(),
			},
		});
	if (organizationId) {
		await prisma.organization.create({
			data: {
				id: organizationId,
				name: 'Brandt',
				slug: organizationId,
				createdAt: new Date(),
			},
		});
		await join(owner.userId, 'owner');
	}
	const catalog = organizationId
		? { organizationId }
		: { ownerUserId: owner.userId };
	const spaceId = (
		await prisma.space.create({
			data: { ...catalog, name: 'Lager', mode: 'business', modules: [] },
		})
	).id;
	const field = (name: string, type: string, input: object = {}) =>
		ok<Field>(owner, CREATE, { spaceId, input: { name, type, ...input } });
	const product = async (
		name: string,
		customFields: Record<string, string> = {},
		category: string | null = null
	) =>
		(
			await prisma.product.create({
				data: {
					...catalog,
					name,
					category,
					searchText: name.toLowerCase(),
					customFields,
				},
			})
		).id;
	const one = (id: string, auth: Auth = owner) =>
		ok<Product>(auth, ONE, { spaceId, id });
	const save = async (id: string, input: object, auth: Auth = owner) =>
		gql(auth, SAVE, {
			spaceId,
			id,
			input: { revision: (await one(id)).revision, ...input },
		});
	const stored = async (id: string) =>
		(await prisma.product.findUniqueOrThrow({ where: { id } }))
			.customFields;
	const guest = async (role?: 'viewer' | 'member' | 'manager') => {
		const user = await signUpAndSignIn(app, {
			email: `${role ?? 'stranger'}@example.com`,
		});
		if (role && organizationId) await join(user.userId, 'member');
		if (role)
			await prisma.spaceGrant.create({
				data: { spaceId, userId: user.userId, role },
			});
		return user;
	};
	const csv = async (auth: Auth = owner, locale = 'de') => {
		const res = await app.inject({
			method: 'GET',
			url: `/api/v1/spaces/${spaceId}/export/products.csv?locale=${locale}`,
			headers: { authorization: `Bearer ${auth.token}` },
		});
		expect(res.statusCode).toBe(200);
		return res.body
			.replace(/^\uFEFF/, '')
			.trim()
			.split('\r\n');
	};
	const log = async () =>
		(
			await ok<{ entries: { changed: string; what: string[] }[] }>(
				owner,
				LOG,
				{ spaceId }
			)
		).entries;
	return {
		owner,
		spaceId,
		field,
		product,
		one,
		save,
		stored,
		guest,
		csv,
		log,
	};
}
const choice = (f: Field, name: string) =>
	f.choices.find((c) => c.name === name)!.id;
const names = (all: { name: string }[]) => all.map((x) => x.name);

describe('a value', () => {
	const choices: Choice[] = [
		{ id: 'a', name: 'IP20' },
		{ id: 'b', name: 'IP44', removed: true },
	];
	it.each([
		['text', ' DB-7741 ', 'DB-7741'],
		['text', 'u\u0308', '\u00fc'],
		['text', 'x'.repeat(1000), 'x'.repeat(1000)],
		['text', 'x'.repeat(1001), null],
		['text', '  ', null],
		['number', '16', '16'],
		['number', '-0016.500', '-16.5'],
		['number', '999999999999.999', '999999999999.999'],
		['number', '-0', '0'],
		['number', '1,5', null],
		['number', '1.2345', null],
		['number', '1000000000000', null],
		['number', '1e3', null],
		['number', 'abc', null],
		['date', '2028-02-29', '2028-02-29'],
		['date', '2027-02-29', null],
		['date', '29.02.2028', null],
		['date', '0999-01-01', null],
		['date', '1000-01-01', '1000-01-01'],
		['date', '9999-12-31', '9999-12-31'],
		['choice', 'a', 'a'],
		['choice', 'IP20', null],
		['choice', 'b', null],
		['boolean', 'true', 'true'],
		['boolean', 'false', 'false'],
		['boolean', 'yes', null],
	] as const)('of the type %s: %j is %j', (type, given, kept) => {
		expect(normalValue({ type, choices }, given)).toBe(kept);
	});

	it('of a removed choice stays where the product has it', () => {
		expect(normalValue({ type: 'choice', choices }, 'b', 'b')).toBe('b');
	});

	it('applies by category, whatever its case', () => {
		expect(appliesTo({ categories: [] }, null)).toBe(true);
		expect(appliesTo({ categories: ['Werkzeug'] }, 'WERKZEUG')).toBe(true);
		expect(appliesTo({ categories: ['Werkzeug'] }, 'Dosen')).toBe(false);
		expect(appliesTo({ categories: ['Werkzeug'] }, null)).toBe(false);
	});
});

describe('definitions', () => {
	it('are kept in their order, with checked names and a revision', async () => {
		const t = await setup();
		const ip = await t.field(' Schutzart ', 'choice', {
			choices: [{ name: 'IP20' }, { name: ' IP44 ' }],
			categories: ['Dosen', 'DOSEN', 'Schalter'],
			required: true,
		});
		expect(ip).toMatchObject({
			name: 'Schutzart',
			choices: [
				{ name: 'IP20', removed: false },
				{ name: 'IP44', removed: false },
			],
			categories: ['Dosen', 'Schalter'],
			required: true,
			revision: 1,
		});
		const amps = await t.field('Nennstrom', 'number');
		const list = () => ok<Field[]>(t.owner, LIST, { spaceId: t.spaceId });
		expect(names(await list())).toEqual(['Schutzart', 'Nennstrom']);
		const move = (id: string, down: boolean) =>
			ok<Field[]>(t.owner, MOVE, { spaceId: t.spaceId, id, down });
		expect(names(await move(amps.id, false))).toEqual([
			'Nennstrom',
			'Schutzart',
		]);
		// At the end already.
		expect(names(await move(ip.id, true))).toEqual([
			'Nennstrom',
			'Schutzart',
		]);
		const edit = (input: object) =>
			gql(t.owner, UPDATE, { spaceId: t.spaceId, id: amps.id, input });
		// Moving did not make an open form stale.
		expect(
			(await edit({ name: 'Strom', revision: 1 })).data?.updateCustomField
		).toMatchObject({ name: 'Strom', categories: [], revision: 2 });
		const stale = await edit({ name: 'X', revision: 1 });
		expect(reasonOf(stale)).toBe('CONFLICT');
		expect(stale.errors![0]!.extensions.current).toMatchObject({
			name: 'Strom',
			revision: 2,
		});
	});

	it.each([
		[{ name: ' ', type: 'text' }, 'VALIDATION'],
		[{ name: 'x'.repeat(65), type: 'text' }, 'VALIDATION'],
		[{ name: 'A', type: 'choice' }, 'FIELD_CHOICES'],
		[
			{
				name: 'A',
				type: 'choice',
				choices: [{ name: 'a' }, { name: 'A' }],
			},
			'FIELD_CHOICES',
		],
		[
			{
				name: 'A',
				type: 'choice',
				choices: Array.from({ length: 101 }, (_, i) => ({
					name: `c${i}`,
				})),
			},
			'FIELD_CHOICES',
		],
		[
			{ name: 'A', type: 'choice', choices: [{ name: 'x'.repeat(65) }] },
			'VALIDATION',
		],
		[
			{ name: 'A', type: 'text', choices: [{ name: 'a' }] },
			'FIELD_CHOICES',
		],
		[{ name: 'schutzart', type: 'text' }, 'FIELD_TAKEN'],
	])('refuse %j', async (input, reason) => {
		const t = await setup();
		await t.field('Schutzart', 'text');
		expect(
			reasonOf(await gql(t.owner, CREATE, { spaceId: t.spaceId, input }))
		).toBe(reason);
		expect(await prisma.customFieldDefinition.count()).toBe(1);
	});

	it('are at most 50, and a deleted one frees its name', async () => {
		const t = await setup();
		const first = await t.field('F0', 'text');
		await prisma.customFieldDefinition.createMany({
			data: Array.from({ length: 49 }, (_, i) => ({
				ownerUserId: t.owner.userId,
				name: `F${i + 1}`,
				type: 'text' as const,
				position: i + 2,
			})),
		});
		const more = () =>
			gql(t.owner, CREATE, {
				spaceId: t.spaceId,
				input: { name: 'f0', type: 'text' },
			});
		expect(reasonOf(await more())).toBe('FIELD_LIMIT');
		await ok(t.owner, DELETE, {
			spaceId: t.spaceId,
			id: first.id,
			revision: 1,
		});
		expect(reasonOf(await more())).toBeUndefined();
	});

	it('rename a choice at the products, and keep a removed one there', async () => {
		const t = await setup();
		const ip = await t.field('Schutzart', 'choice', {
			choices: [{ name: 'IP20' }, { name: 'IP44' }, { name: 'IP54' }],
		});
		const [a, b, c] = ['IP20', 'IP44', 'IP54'].map((n) => choice(ip, n));
		const box = await t.product('Dose', { [ip.id]: b! });
		expect(
			await ok(t.owner, USAGE, { spaceId: t.spaceId, id: ip.id })
		).toEqual({
			products: 1,
			choices: [
				{ id: a, products: 0 },
				{ id: b, products: 1 },
				{ id: c, products: 0 },
			],
		});
		const edit = (choices: object[], revision: number) =>
			ok<Field>(t.owner, UPDATE, {
				spaceId: t.spaceId,
				id: ip.id,
				input: { choices, revision },
			});
		// IP20 is renamed, the other two go: only the one in use is kept.
		const now = await edit([{ id: a, name: 'IP 20' }], 1);
		expect(now.choices).toEqual([
			{ id: a, name: 'IP 20', removed: false },
			{ id: b, name: 'IP44', removed: true },
		]);
		// The product keeps it through other edits, no other one can take it.
		const field = (value: string) => ({
			customFields: [{ fieldId: ip.id, value }],
		});
		expect(
			reasonOf(await t.save(box, { name: 'Dose 2', ...field(b!) }))
		).toBeUndefined();
		const other = await t.product('Schalter');
		expect(reasonOf(await t.save(other, field(b!)))).toBe('FIELD_VALUE');
		// The same name again is the old choice.
		const back = await edit(
			[{ id: a, name: 'IP 20' }, { name: 'ip44' }],
			2
		);
		expect(back.choices[1]).toEqual({
			id: b,
			name: 'ip44',
			removed: false,
		});
	});

	it('keep a choice that is removed and typed again in one edit', async () => {
		const t = await setup();
		const ip = await t.field('Schutzart', 'choice', {
			choices: [{ name: 'IP20' }, { name: 'IP44' }],
		});
		const [a, b] = [choice(ip, 'IP20'), choice(ip, 'IP44')];
		const box = await t.product('Dose', { [ip.id]: a });
		const now = await ok<Field>(t.owner, UPDATE, {
			spaceId: t.spaceId,
			id: ip.id,
			input: {
				choices: [{ id: b, name: 'IP44' }, { name: 'ip20' }],
				revision: 1,
			},
		});
		expect(now.choices).toEqual([
			{ id: b, name: 'IP44', removed: false },
			{ id: a, name: 'ip20', removed: false },
		]);
		expect(await t.stored(box)).toEqual({ [ip.id]: a });
		// The name of one that stays under another name is free for a new one.
		const swapped = await ok<Field>(t.owner, UPDATE, {
			spaceId: t.spaceId,
			id: ip.id,
			input: {
				choices: [{ id: a, name: 'IP44' }, { name: 'IP20' }],
				revision: 2,
			},
		});
		expect(swapped.choices[0]).toMatchObject({ id: a, name: 'IP44' });
		expect([a, b]).not.toContain(swapped.choices[1]!.id);
	});

	it('have names without line breaks and control characters', async () => {
		const t = await setup();
		const f = await t.field(' Schutz\r\nart\u0000 ', 'choice', {
			choices: [{ name: 'IP\t20' }, { name: 'IP\u202844' }],
		});
		expect(f.name).toBe('Schutz art');
		expect(names(f.choices)).toEqual(['IP 20', 'IP 44']);
		const only = await gql(t.owner, CREATE, {
			spaceId: t.spaceId,
			input: { name: '\n\u0007', type: 'text' },
		});
		expect(reasonOf(only)).toBe('VALIDATION');
	});

	it('are created once by two at the same time', async () => {
		const t = await setup();
		const all = await Promise.all(
			['Prüfung', 'PRÜFUNG'].map((name) =>
				gql(t.owner, CREATE, {
					spaceId: t.spaceId,
					input: { name, type: 'date' },
				})
			)
		);
		expect(all.map(reasonOf).filter(Boolean)).toEqual(['FIELD_TAKEN']);
	});
});

describe('values of a product', () => {
	it('change field by field, checked, and leave the others alone', async () => {
		const t = await setup();
		const amps = await t.field('Nennstrom', 'number');
		const sheet = await t.field('Datenblatt', 'text');
		const id = await t.product('LS-Schalter');
		const set = (...customFields: object[]) => t.save(id, { customFields });
		await set(
			{ fieldId: sheet.id, value: 'DB-7741' },
			{ fieldId: amps.id, value: '16.50' }
		);
		// In the order of the fields.
		expect((await t.one(id)).customFields).toEqual([
			{ fieldId: amps.id, value: '16.5' },
			{ fieldId: sheet.id, value: 'DB-7741' },
		]);
		const wrong = await set({ fieldId: amps.id, value: 'viel' });
		expect(reasonOf(wrong)).toBe('FIELD_VALUE');
		expect(wrong.errors![0]!.extensions.fieldId).toBe(amps.id);
		expect(reasonOf(await set({ fieldId: 'nope', value: '1' }))).toBe(
			'FIELD_GONE'
		);
		await set({ fieldId: amps.id, value: null });
		expect((await t.one(id)).customFields).toEqual([
			{ fieldId: sheet.id, value: 'DB-7741' },
		]);
		const stale = await gql(t.owner, SAVE, {
			spaceId: t.spaceId,
			id,
			input: { name: 'X', revision: 1 },
		});
		expect(stale.errors![0]!.extensions.current).toMatchObject({
			customFields: [{ fieldId: sheet.id, value: 'DB-7741' }],
		});
	});

	it('survive an older app, a missing required one, another category and a deleted field', async () => {
		const t = await setup();
		const ip = await t.field('Schutzart', 'text', {
			categories: ['Dosen'],
			required: true,
		});
		const old = await t.field('Alt', 'text');
		const id = await t.product('Dose', { [old.id]: 'x' }, 'Dosen');
		// An older app names no fields; the required one is empty.
		expect(reasonOf(await t.save(id, { name: 'Dose 2' }))).toBeUndefined();
		await t.save(id, { customFields: [{ fieldId: ip.id, value: 'IP20' }] });
		await t.save(id, { name: 'Dose 3', category: 'Werkzeug' });
		expect(await t.stored(id)).toEqual({ [ip.id]: 'IP20', [old.id]: 'x' });
		await ok(t.owner, DELETE, {
			spaceId: t.spaceId,
			id: old.id,
			revision: 1,
		});
		expect((await t.one(id)).customFields).toEqual([
			{ fieldId: ip.id, value: 'IP20' },
		]);
		expect(
			reasonOf(
				await t.save(id, {
					customFields: [{ fieldId: old.id, value: 'y' }],
				})
			)
		).toBe('FIELD_GONE');
		await t.save(id, { customFields: [{ fieldId: ip.id, value: 'IP44' }] });
		expect(await t.stored(id)).toEqual({ [ip.id]: 'IP44', [old.id]: 'x' });
	});

	it('are in the change log, with who gave them', async () => {
		const t = await setup();
		const ip = await t.field('Schutzart', 'choice', {
			choices: [{ name: 'IP20' }, { name: 'IP44' }],
		});
		const day = await t.field('Prüfung', 'date');
		const lent = await t.field('Leihgerät', 'boolean');
		const id = await t.product('Dose');
		const set = (field: Field, value: string | null) =>
			t.save(id, { customFields: [{ fieldId: field.id, value }] });
		await set(ip, choice(ip, 'IP20'));
		await set(ip, choice(ip, 'IP44'));
		await set(day, '2026-12-03');
		await set(lent, 'true');
		await set(lent, null);
		await ok(t.owner, UPDATE, {
			spaceId: t.spaceId,
			id: ip.id,
			input: {
				choices: [{ id: choice(ip, 'IP44'), name: 'IP 44' }],
				categories: ['Dosen'],
				required: true,
				revision: 1,
			},
		});
		const said = (await t.log()).map((e) => [e.changed, ...e.what]);
		expect(said.slice(0, 6)).toEqual([
			[
				'Schutzart',
				'Auswahlwerte: „IP20“, „IP44“ → „IP 44“',
				'Gilt für: alle Kategorien → „Dosen“',
				'Pflichtfeld: nein → ja',
			],
			['Dose', 'Leihgerät: ja → –'],
			['Dose', 'Leihgerät: – → ja'],
			['Dose', 'Prüfung: – → 03.12.2026'],
			['Dose', 'Schutzart: „IP20“ → „IP44“'],
			['Dose', 'Schutzart: – → „IP20“'],
		]);
		const { fields } = await ok<{ fields: { field: string }[] }>(
			t.owner,
			WHO,
			{ spaceId: t.spaceId, productId: id }
		);
		expect(fields.map((f) => f.field)).toContain(`custom:${day.id}`);
	});

	it('are still known by who gave them after a renaming', async () => {
		const t = await setup();
		const ip = await t.field('Schutzart', 'choice', {
			choices: [{ name: 'IP20' }, { name: 'IP44' }],
		});
		const sheet = await t.field('Datenblatt', 'text');
		const a = choice(ip, 'IP20');
		const id = await t.product('Dose');
		await t.save(id, {
			customFields: [
				{ fieldId: ip.id, value: a },
				{ fieldId: sheet.id, value: 'DB-1' },
			],
		});
		const who = async () =>
			(
				await ok<{ fields: { field: string }[] }>(t.owner, WHO, {
					spaceId: t.spaceId,
					productId: id,
				})
			).fields
				.map((f) => f.field)
				.sort();
		const given = [`custom:${ip.id}`, `custom:${sheet.id}`].sort();
		expect(await who()).toEqual(given);
		for (const [field, more] of [
			[ip, { choices: [{ id: a, name: 'IP 20' }] }],
			[sheet, {}],
		] as const)
			await ok(t.owner, UPDATE, {
				spaceId: t.spaceId,
				id: field.id,
				input: { name: `${field.name} neu`, revision: 1, ...more },
			});
		expect(await who()).toEqual(given);
		// A value that came another way is nobody's.
		await prisma.product.update({
			where: { id },
			data: { customFields: { [ip.id]: a, [sheet.id]: 'DB-2' } },
		});
		expect(await who()).toEqual([`custom:${ip.id}`]);
	});
});

describe('the filter', () => {
	it('asks by type, only where the field applies', async () => {
		const t = await setup();
		const ip = await t.field('Schutzart', 'choice', {
			choices: [{ name: 'IP20' }, { name: 'IP44' }],
			categories: ['Dosen'],
		});
		const amps = await t.field('Nennstrom', 'number');
		const day = await t.field('Prüfung', 'date');
		const lent = await t.field('Leihgerät', 'boolean');
		const sheet = await t.field('Datenblatt', 'text');
		const [ip20, ip44] = [choice(ip, 'IP20'), choice(ip, 'IP44')];
		await t.product(
			'A',
			{
				[ip.id]: ip20,
				[amps.id]: '9',
				[day.id]: '2026-01-31',
				[lent.id]: 'true',
				[sheet.id]: 'Größe 100% "x"',
			},
			'DOSEN'
		);
		await t.product(
			'B',
			{ [ip.id]: ip44, [amps.id]: '16.5', [lent.id]: 'false' },
			'Dosen'
		);
		await t.product(
			'C',
			{ [amps.id]: '-2', [day.id]: '2026-02-01' },
			'Dosen'
		);
		// Has a hidden value: neither with nor without one.
		await t.product('D', { [ip.id]: ip20 }, 'Werkzeug');
		const find = async (customField: object, more: object = {}) =>
			names(
				await ok<{ name: string }[]>(t.owner, FIND, {
					spaceId: t.spaceId,
					customField,
					...more,
				})
			).join('');
		const by = (field: Field, more: object = {}, page: object = {}) =>
			find({ fieldId: field.id, ...more }, page);
		expect(await by(ip, { equals: ip20 })).toBe('A');
		expect(await by(ip)).toBe('AB');
		expect(await by(ip, { empty: true })).toBe('C');
		expect(await by(amps, { from: '9' })).toBe('AB');
		expect(await by(amps, { to: '9' })).toBe('AC');
		expect(await by(amps, { from: '-2', to: '10.5' })).toBe('AC');
		expect(await by(day, { from: '2026-02-01' })).toBe('C');
		expect(await by(day, { to: '2026-01-31' })).toBe('A');
		expect(await by(lent, { equals: 'false' })).toBe('B');
		expect(await by(lent, { empty: true })).toBe('CD');
		expect(await by(sheet, { contains: 'grosse 100% "' })).toBe('');
		expect(await by(sheet, { contains: 'GRÖßE 100% "' })).toBe('A');
		expect(await by(sheet, { contains: '1_0' })).toBe('');
		// With the search and by page, still by name.
		expect(await by(amps, {}, { search: 'b' })).toBe('B');
		expect(await by(amps, {}, { take: 2, skip: 1 })).toBe('BC');
		for (const wrong of [
			{ fieldId: amps.id, contains: '1' },
			{ fieldId: amps.id, from: 'x' },
			{ fieldId: amps.id, empty: true, from: '1' },
			{ fieldId: ip.id, from: '1' },
		])
			expect(
				reasonOf(
					await gql(t.owner, FIND, {
						spaceId: t.spaceId,
						customField: wrong,
					})
				)
			).toBe('FIELD_VALUE');
	});
});

describe('files', () => {
	it('export a column per field with a title of its own', async () => {
		const t = await setup();
		await t.field('Menge', 'number');
		await t.field('best before', 'date');
		await t.field('Problem', 'text');
		await t.field('Marke', 'text', { categories: ['Dosen'] });
		const [first] = await t.csv();
		expect(first).toMatch(
			/;Menge \(eigenes Feld\);best before \(eigenes Feld\);Problem \(eigenes Feld\);Marke$/
		);
		expect((await t.csv(t.owner, 'en'))[0]).toMatch(
			/,Menge \(custom field\),/
		);
	});

	it.each([[false], [true]])(
		'have titles that no two columns share (turned: %s)',
		async (turned) => {
			const t = await setup();
			const all = [
				'Menge',
				'Menge (eigenes Feld)',
				'menge (Eigenes Feld 2)',
				'Gewicht',
				'Gewicht (custom field)',
			];
			for (const name of turned ? all.reverse() : all)
				await t.field(name, 'text');
			const titles = (await t.csv())[0]!.split(';').slice(-5);
			// Its own name stays with each; "Menge" is a title of ours.
			expect(turned ? titles.reverse() : titles).toEqual([
				'Menge (eigenes Feld 3)',
				'Menge (eigenes Feld)',
				'menge (Eigenes Feld 2)',
				'Gewicht',
				'Gewicht (custom field)',
			]);
		}
	);

	it('take any day a custom date can have', async () => {
		const t = await setup();
		const end = await t.field('Ende', 'date');
		const id = await t.product('Dose');
		const input = (value: string) => ({
			spaceId: t.spaceId,
			numberFormat: 'comma',
			rows: [
				{
					line: 2,
					name: 'Dose',
					customFields: [{ fieldId: end.id, value }],
				},
			],
		});
		const { rows } = await ok<{ rows: { reason: string }[] }>(
			t.owner,
			PREVIEW,
			input('31.12.0999')
		);
		expect(rows[0]!.reason).toBe('DATE');
		await ok(t.owner, IMPORT, {
			input: { ...input('31.12.9999'), importId: uuidv7() },
		});
		expect(await t.stored(id)).toEqual({ [end.id]: '9999-12-31' });
	});

	it('come back with the same values', async () => {
		const t = await setup();
		const fields = {
			ip: await t.field('Schutzart', 'choice', {
				choices: [{ name: 'IP20' }, { name: 'IP44' }],
			}),
			amps: await t.field('Nennstrom', 'number'),
			day: await t.field('Prüfung', 'date'),
			lent: await t.field('Leihgerät', 'boolean'),
			sheet: await t.field('Datenblatt', 'text'),
			tool: await t.field('Nur Werkzeug', 'text', {
				categories: ['Werkzeug'],
			}),
		};
		const { ip, amps, day, lent, sheet, tool } = fields;
		const shown = {
			[ip.id]: choice(ip, 'IP44'),
			[amps.id]: '-1234.567',
			[day.id]: '2026-12-03',
			[lent.id]: 'false',
			[sheet.id]: '=DB "7741"',
		};
		const id = await t.product(
			'Dose',
			{ ...shown, [tool.id]: 'hidden' },
			'Dosen'
		);
		for (const [locale, numberFormat, sep] of [
			['de', 'comma', ';'],
			['en', 'point', ','],
		] as const) {
			await prisma.product.update({
				where: { id },
				data: {
					name: 'Dose',
					customFields: { ...shown, [tool.id]: 'hidden' },
				},
			});
			const [, line] = await t.csv(t.owner, locale);
			const cells = line!.split(sep).slice(-6);
			expect(cells.at(-1)).toBe('');
			const row = {
				line: 2,
				name: 'Dose',
				category: 'Dosen',
				// As the web app reads the quotes and the guard of formulas.
				customFields: Object.values(fields).map((f, i) => ({
					fieldId: f.id,
					value: cells
						.at(i)!
						.replace(/^"(.*)"$/, '$1')
						.replaceAll('""', '"')
						.replace(/^'(?==)/, ''),
				})),
			};
			const input = { spaceId: t.spaceId, rows: [row], numberFormat };
			const preview = async () =>
				(await ok<{ rows: object[] }>(t.owner, PREVIEW, input)).rows[0];
			expect(await preview()).toMatchObject({
				action: 'update',
				kept: [],
				unchanged: true,
			});
			await prisma.product.update({
				where: { id },
				data: { customFields: {} },
			});
			expect(await preview()).toMatchObject({ unchanged: false });
			await ok(t.owner, IMPORT, {
				input: { ...input, importId: uuidv7() },
			});
			expect(await t.stored(id)).toEqual(shown);
			// And as a new product.
			await prisma.product.update({
				where: { id },
				data: { name: `Alt ${locale}` },
			});
			await ok(t.owner, IMPORT, {
				input: { ...input, importId: uuidv7() },
			});
			const made = await prisma.product.findFirstOrThrow({
				where: { name: 'Dose' },
			});
			expect(made.customFields).toEqual(shown);
			await prisma.product.delete({ where: { id: made.id } });
		}
	});

	it('are checked line by line, and never overwrite', async () => {
		const t = await setup();
		const ip = await t.field('Schutzart', 'choice', {
			choices: [{ name: 'IP20' }, { name: 'IP44' }],
			required: true,
		});
		const amps = await t.field('Nennstrom', 'number');
		const day = await t.field('Prüfung', 'date');
		const lent = await t.field('Leihgerät', 'boolean');
		const sheet = await t.field('Datenblatt', 'text');
		const tool = await t.field('Nur Werkzeug', 'text', {
			categories: ['Werkzeug'],
		});
		const has = await t.product('Hat', { [amps.id]: '16' });
		const cells: [string, string, string, string | null][] = [
			['Neu 1', ip.id, 'IP99', 'FIELD_CHOICE'],
			['Neu 2', amps.id, 'viel', 'FIELD_NUMBER'],
			['Neu 3', day.id, '31.02.2026', 'DATE'],
			['Neu 4', lent.id, 'vielleicht', 'FIELD_BOOLEAN'],
			['Neu 5', sheet.id, 'x'.repeat(1001), 'TOO_LONG'],
			['Neu 6', 'nope', 'x', 'FIELD_GONE'],
			// The required one is missing: no matter here.
			['Neu 7', ip.id, '', null],
			['Neu 8', ip.id, 'ip20', null],
			['Hat', amps.id, '10', null],
			['Neu 9', tool.id, 'x', null],
		];
		const rows = cells.map(([name, fieldId, value], i) => ({
			line: i + 2,
			name,
			customFields: [{ fieldId, value }],
		}));
		const seen = await ok<{
			rows: { reason: string | null; field: string; kept: string[] }[];
		}>(t.owner, PREVIEW, { spaceId: t.spaceId, rows });
		expect(seen.rows.map((r) => r.reason)).toEqual(cells.map((c) => c[3]));
		expect(seen.rows[0]!.field).toBe(`custom:${ip.id}`);
		expect(seen.rows.slice(-2).map((r) => r.kept)).toEqual([
			[`custom:${amps.id}`],
			[`custom:${tool.id}`],
		]);
		await ok(t.owner, IMPORT, {
			input: { spaceId: t.spaceId, importId: uuidv7(), rows },
		});
		expect(await t.stored(has)).toEqual({ [amps.id]: '16' });
		expect(await prisma.product.count()).toBe(4);
	});

	it('of a member only book: their values are named as kept', async () => {
		const t = await setup();
		const sheet = await t.field('Datenblatt', 'text');
		const id = await t.product('Dose');
		const shelf = await prisma.location.create({
			data: { spaceId: t.spaceId, name: 'Regal', type: 'shelf' },
		});
		const member = await t.guest('member');
		const input = {
			spaceId: t.spaceId,
			rows: [
				{
					line: 2,
					name: 'Dose',
					quantity: '1',
					location: 'Regal',
					customFields: [{ fieldId: sheet.id, value: 'x' }],
				},
			],
		};
		await prisma.stockItem.create({
			data: {
				spaceId: t.spaceId,
				productId: id,
				locationId: shelf.id,
				quantity: 1,
			},
		});
		const { rows } = await ok<{ rows: object[] }>(member, PREVIEW, input);
		expect(rows[0]).toMatchObject({ kept: [`custom:${sheet.id}`] });
		await ok(member, IMPORT, { input: { ...input, importId: uuidv7() } });
		expect(await t.stored(id)).toEqual({});
	});
});

it('a merge fills what is empty, keeps the rest, and says so before', async () => {
	const t = await setup();
	const a = await t.field('A', 'text');
	const b = await t.field('B', 'text');
	const same = await t.field('C', 'text');
	const tool = await t.field('Nur Werkzeug', 'text', {
		categories: ['Werkzeug'],
	});
	const gone = await t.field('Weg', 'text');
	const keepId = await t.product('Dose', { [a.id]: 'ours', [same.id]: 'c' });
	const dropId = await t.product('Dose alt', {
		[a.id]: 'theirs',
		[b.id]: 'filled',
		[same.id]: 'c',
		[tool.id]: 'hidden',
		[gone.id]: 'old',
	});
	await ok(t.owner, DELETE, { spaceId: t.spaceId, id: gone.id, revision: 1 });
	const pair = { spaceId: t.spaceId, keepId, dropId };
	expect(await ok(t.owner, MERGE_PREVIEW, pair)).toEqual({
		customFieldsFilled: [{ fieldId: b.id, value: 'filled', hidden: false }],
		// "Nur Werkzeug" was hidden at both: nobody misses it.
		customFieldsKept: [
			{ fieldId: a.id, keep: 'ours', drop: 'theirs', hidden: false },
		],
	});
	await ok(t.owner, MERGE, pair);
	expect(await t.stored(keepId)).toEqual({
		[a.id]: 'ours',
		[b.id]: 'filled',
		[same.id]: 'c',
		[tool.id]: 'hidden',
		[gone.id]: 'old',
	});
	expect((await t.log()).flatMap((e) => e.what)).toContain('B: – → „filled“');
});

it('a merge says what the category of the kept product hides', async () => {
	const t = await setup();
	const tool = (name: string) =>
		t.field(name, 'text', { categories: ['Werkzeug'] });
	const [only, both, same, mine] = [
		await tool('Nur dort'),
		await tool('Beide'),
		await tool('Gleich'),
		await tool('Nur hier'),
	];
	const plain = await t.product('Bohrer', {
		[both.id]: 'k',
		[same.id]: 's',
		[mine.id]: 'm',
	});
	const drill = await t.product(
		'Bohrer alt',
		{ [only.id]: 'd', [both.id]: 'd', [same.id]: 's' },
		'werkzeug'
	);
	const preview = (keepId: string, dropId: string) =>
		ok(t.owner, MERGE_PREVIEW, { spaceId: t.spaceId, keepId, dropId });
	expect(await preview(plain, drill)).toEqual({
		customFieldsFilled: [{ fieldId: only.id, value: 'd', hidden: true }],
		customFieldsKept: [
			{ fieldId: both.id, keep: 'k', drop: 'd', hidden: true },
			{ fieldId: same.id, keep: 's', drop: 's', hidden: true },
		],
	});
	// The other way round everything shows.
	expect(await preview(drill, plain)).toEqual({
		customFieldsFilled: [{ fieldId: mine.id, value: 'm', hidden: false }],
		customFieldsKept: [
			{ fieldId: both.id, keep: 'd', drop: 'k', hidden: false },
		],
	});
	await ok(t.owner, MERGE, {
		spaceId: t.spaceId,
		keepId: plain,
		dropId: drill,
	});
	expect(await t.stored(plain)).toEqual({
		[only.id]: 'd',
		[both.id]: 'k',
		[same.id]: 's',
		[mine.id]: 'm',
	});
	expect((await t.one(plain)).category).toBeNull();
});

it('changes bring definitions and what became of them', async () => {
	const t = await setup();
	type Changes = {
		cursor: string;
		customFields: Field[];
		deletedCustomFieldIds: string[];
		products: Product[];
	};
	const a = await t.field('A', 'text');
	const b = await t.field('B', 'text');
	await t.product('Dose', { [a.id]: 'x' });
	const load = (since?: string) =>
		ok<Changes>(t.owner, CHANGES, { spaceId: t.spaceId, since });
	const first = await load();
	expect(first.customFields).toEqual([a, b]);
	expect(first.products[0]!.customFields).toEqual([
		{ fieldId: a.id, value: 'x' },
	]);
	// Older than the margin of the cursor.
	await prisma.customFieldDefinition.updateMany({
		data: { updatedAt: new Date(0) },
	});
	expect((await load(first.cursor)).customFields).toEqual([]);
	await ok(t.owner, MOVE, { spaceId: t.spaceId, id: b.id, down: false });
	const moved = await load(first.cursor);
	expect(moved.customFields.map((f) => [f.name, f.position])).toEqual([
		['B', 1],
		['A', 2],
	]);
	await ok(t.owner, DELETE, { spaceId: t.spaceId, id: a.id, revision: 1 });
	const then = await load(first.cursor);
	expect(then.deletedCustomFieldIds).toEqual([a.id]);
	expect(names(then.customFields)).toEqual(['B']);
});

describe.each([true, false])('who may what (organization: %s)', (org) => {
	it('managers define and fill, all others only read', async () => {
		const t = await setup({ org });
		const f = await t.field('Datenblatt', 'text');
		const id = await t.product('Dose', { [f.id]: 'x' }, 'Dosen');
		const shelf = await prisma.location.create({
			data: { spaceId: t.spaceId, name: 'Regal', type: 'shelf' },
		});
		await prisma.stockItem.create({
			data: {
				spaceId: t.spaceId,
				productId: id,
				locationId: shelf.id,
				quantity: 1,
			},
		});
		const { spaceId } = t;
		const reads: [string, object][] = [
			[LIST, {}],
			[CATEGORIES, {}],
			[ONE, { id }],
			[CHANGES, {}],
			[FIND, { customField: { fieldId: f.id } }],
		];
		const manages: [string, object][] = [
			[USAGE, { id: f.id }],
			[CREATE, { input: { name: 'Neu', type: 'text' } }],
			[UPDATE, { id: f.id, input: { name: 'Blatt', revision: 1 } }],
			[MOVE, { id: f.id, down: true }],
			[
				SAVE,
				{
					id,
					input: {
						revision: 1,
						customFields: [{ fieldId: f.id, value: 'y' }],
					},
				},
			],
			[DELETE, { id: f.id, revision: 2 }],
		];
		const codes = async (auth: Auth, all: [string, object][]) => {
			const found = [];
			for (const [query, vars] of all)
				found.push(
					reasonOf(await gql(auth, query, { spaceId, ...vars }))
				);
			return new Set(found);
		};
		const stranger = await t.guest();
		expect(await codes(stranger, [...reads, ...manages])).toEqual(
			new Set(['NOT_FOUND'])
		);
		for (const role of ['viewer', 'member'] as const) {
			const user = await t.guest(role);
			expect(await codes(user, reads)).toEqual(new Set([undefined]));
			expect(await codes(user, manages)).toEqual(
				new Set(['A-FORBIDDEN'])
			);
			expect((await t.csv(user))[1]).toMatch(/;x$/);
		}
		const manager = await t.guest('manager');
		expect(await codes(manager, [...reads, ...manages])).toEqual(
			new Set([undefined])
		);
	});

	it('a field of another catalog is unknown', async () => {
		const t = await setup({ org });
		const f = await t.field('Datenblatt', 'text');
		const id = await t.product('Dose');
		const other = await signUpAndSignIn(app, {
			email: 'other@example.com',
		});
		const space = await prisma.space.create({
			data: {
				ownerUserId: other.userId,
				name: 'Fremd',
				mode: 'household',
				modules: [],
			},
		});
		const spaceId = space.id;
		for (const [query, vars] of [
			[USAGE, {}],
			[UPDATE, { input: { name: 'X', revision: 1 } }],
			[MOVE, { down: true }],
			[DELETE, { revision: 1 }],
		] as const)
			expect(
				reasonOf(
					await gql(other, query, { spaceId, id: f.id, ...vars })
				)
			).toBe('FIELD_GONE');
		expect(
			reasonOf(
				await gql(other, FIND, {
					spaceId,
					customField: { fieldId: f.id },
				})
			)
		).toBe('FIELD_GONE');
		expect(await t.stored(id)).toEqual({});
	});
});

it('categories are those of the products the caller sees, each once', async () => {
	const t = await setup();
	await t.product('A', {}, 'Dosen');
	await t.product('B', {}, 'DOSEN');
	await t.product('C', {}, 'Äpfel');
	await t.product('D', {}, 'Apfel');
	await t.product('E');
	const all = await ok<string[]>(t.owner, CATEGORIES, { spaceId: t.spaceId });
	expect(all.map((c) => c.toLowerCase()).sort()).toEqual(
		['apfel', 'dosen', 'äpfel'].sort()
	);
	const viewer = await t.guest('viewer');
	expect(await ok(viewer, CATEGORIES, { spaceId: t.spaceId })).toEqual([]);
});
