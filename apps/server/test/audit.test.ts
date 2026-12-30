import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import prisma from '../src/database.js';
import type { SpaceRole } from '../src/generated/prisma/client.js';
import { env } from '../src/lib/env.js';
import {
	auditSince,
	forgetGoneAccounts,
	record,
	recordImport,
	spaceScope,
} from '../src/services/AuditService.js';
import { auditWords } from '../src/services/AuditWords.js';
import { buildServer } from '../src/server.js';
import { signUp, tokenOf } from './helpers/auth.js';
import { resetDb } from './helpers/db.js';
import { signUpAndSignIn } from './helpers/session.js';
import { uuidv7 } from './helpers/uuid.js';

const app = buildServer();
beforeEach(resetDb);

type Auth = { token: string; userId: string };
type Entry = {
	id: string;
	at: string;
	area: string;
	personId: string | null;
	person: string;
	changed: string;
	what: string[];
};
type Page = {
	entries: Entry[];
	cursor: string | null;
	since: string;
	people: { id: string; name: string }[];
};

const headers = (auth: Auth | null) =>
	auth ? { authorization: `Bearer ${auth.token}` } : {};

async function gql(auth: Auth | null, query: string, variables: object = {}) {
	const res = await app.inject({
		method: 'POST',
		url: '/graphql',
		headers: headers(auth),
		payload: { query, variables },
	});
	return res.json<{
		data?: Record<string, unknown> | null;
		errors?: { extensions: { code: string } }[];
	}>();
}
async function ok<T>(auth: Auth, query: string, variables: object = {}) {
	const res = await gql(auth, query, variables);
	expect(res.errors).toBeUndefined();
	return Object.values(res.data!)[0] as T;
}
const LOG = `query ($spaceId: ID!, $filter: AuditFilter, $cursor: String) {
	auditLog(spaceId: $spaceId, filter: $filter, cursor: $cursor) {
		cursor since people { id name }
		entries { id at area personId person changed what }
	}
}`;
const log = (auth: Auth, spaceId: string, variables: object = {}) =>
	ok<Page>(auth, LOG, { spaceId, ...variables });
const lines = async (auth: Auth, spaceId: string, filter: object = {}) =>
	(await log(auth, spaceId, { filter })).entries.map(
		(e) => `${e.person} | ${e.changed} | ${e.what.join('; ')}`
	);

const user = (name: string) =>
	signUpAndSignIn(app, { email: `${name}@example.com` });
const spaceOf = async (owner: object, name: string) =>
	(
		await prisma.space.create({
			data: {
				name,
				mode: 'business',
				modules: ['shopping', 'minStock', 'units', 'inventory'],
				...owner,
			},
		})
	).id;
const grant = (spaceId: string, userId: string, role: SpaceRole) =>
	prisma.spaceGrant.create({ data: { spaceId, userId, role } });

const org = async (id: string, members: Record<string, string>) => {
	await prisma.organization.create({
		data: { id, name: id, slug: id, createdAt: new Date() },
	});
	for (const [userId, role] of Object.entries(members)) {
		await prisma.member.create({
			data: {
				id: `${id}-${userId}`,
				organizationId: id,
				userId,
				role,
				createdAt: new Date(),
			},
		});
	}
};
const team = async (id: string, organizationId: string, userIds: string[]) => {
	await prisma.team.create({
		data: { id, name: id, organizationId, createdAt: new Date() },
	});
	for (const userId of userIds) {
		await prisma.teamMember.create({
			data: { id: `${id}-${userId}`, teamId: id, userId },
		});
	}
};

const M = {
	createProduct: `mutation ($spaceId: ID!, $input: CreateProductInput!) { createProduct(spaceId: $spaceId, input: $input) { id revision } }`,
	updateProduct: `mutation ($spaceId: ID!, $id: ID!, $input: UpdateProductInput!) { updateProduct(spaceId: $spaceId, id: $id, input: $input) { id revision } }`,
	updateProducts: `mutation ($spaceId: ID!, $ids: [ID!]!, $input: UpdateProductsInput!) { updateProducts(spaceId: $spaceId, ids: $ids, input: $input) { id } }`,
	mergeProducts: `mutation ($spaceId: ID!, $keepId: ID!, $dropId: ID!) { mergeProducts(spaceId: $spaceId, keepId: $keepId, dropId: $dropId) { id } }`,
	deleteProduct: `mutation ($spaceId: ID!, $id: ID!, $revision: Int!) { deleteProduct(spaceId: $spaceId, id: $id, revision: $revision) }`,
	setProductImage: `mutation ($spaceId: ID!, $id: ID!, $fileId: ID!) { setProductImage(spaceId: $spaceId, id: $id, fileId: $fileId) { id } }`,
	addProductCode: `mutation ($spaceId: ID!, $id: ID!, $code: String!, $unitId: ID) { addProductCode(spaceId: $spaceId, id: $id, code: $code, unitId: $unitId) { id } }`,
	removeProductCode: `mutation ($spaceId: ID!, $id: ID!, $code: String!) { removeProductCode(spaceId: $spaceId, id: $id, code: $code) { id } }`,
	addProductUnit: `mutation ($spaceId: ID!, $productId: ID!, $input: AddProductUnitInput!) { addProductUnit(spaceId: $spaceId, productId: $productId, input: $input) { units { id } } }`,
	updateProductUnit: `mutation ($spaceId: ID!, $productId: ID!, $unitId: ID!, $input: UpdateProductUnitInput!) { updateProductUnit(spaceId: $spaceId, productId: $productId, unitId: $unitId, input: $input) { id } }`,
	removeProductUnit: `mutation ($spaceId: ID!, $productId: ID!, $unitId: ID!) { removeProductUnit(spaceId: $spaceId, productId: $productId, unitId: $unitId) { id } }`,
	setProductSetting: `mutation ($spaceId: ID!, $productId: ID!, $input: ProductSettingInput!) { setProductSetting(spaceId: $spaceId, productId: $productId, input: $input) { revision } }`,
	createLocation: `mutation ($input: CreateLocationInput!) { createLocation(input: $input) { id revision } }`,
	updateLocation: `mutation ($id: ID!, $input: UpdateLocationInput!) { updateLocation(id: $id, input: $input) { id revision } }`,
	moveLocation: `mutation ($input: MoveLocationInput!) { moveLocation(input: $input) { id revision } }`,
	setLocationImage: `mutation ($id: ID!, $fileId: ID) { setLocationImage(id: $id, fileId: $fileId) { id revision } }`,
	deleteLocation: `mutation ($id: ID!, $revision: Int!) { deleteLocation(id: $id, revision: $revision) }`,
	createSpace: `mutation ($input: CreateSpaceInput!) { createSpace(input: $input) { id } }`,
	updateSpace: `mutation ($id: ID!, $input: UpdateSpaceInput!) { updateSpace(id: $id, input: $input) { id } }`,
	deleteSpace: `mutation ($id: ID!) { deleteSpace(id: $id) }`,
	shareSpace: `mutation ($spaceId: ID!, $input: ShareSpaceInput!) { shareSpace(spaceId: $spaceId, input: $input) { grant { id } invite { id link } } }`,
	updateSpaceGrant: `mutation ($id: ID!, $role: SpaceRole!) { updateSpaceGrant(id: $id, role: $role) { id } }`,
	revokeSpaceGrant: `mutation ($id: ID!) { revokeSpaceGrant(id: $id) }`,
	revokeSpaceInvite: `mutation ($id: ID!) { revokeSpaceInvite(id: $id) }`,
	startCount: `mutation ($id: ID!, $spaceId: ID!, $locationIds: [ID!]!) { startCount(id: $id, spaceId: $spaceId, locationIds: $locationIds) { id revision } }`,
	submitCount: `mutation ($id: ID!, $revision: Int!) { submitCount(id: $id, revision: $revision) { id revision } }`,
	reopenCount: `mutation ($id: ID!, $revision: Int!) { reopenCount(id: $id, revision: $revision) { id revision } }`,
	closeCount: `mutation ($id: ID!, $revision: Int!) { closeCount(id: $id, revision: $revision) { id revision } }`,
	cancelCount: `mutation ($id: ID!, $revision: Int!) { cancelCount(id: $id, revision: $revision) { id revision } }`,
	importRows: `mutation ($input: ImportRowsInput!) { importRows(input: $input) { line outcome } }`,
	book: `mutation ($input: BookingInput!) { book(input: $input) { movement { id } } }`,
};
type Made = { id: string; revision: number };

/// The owner of a private space, and what a test calls there.
async function setup() {
	const owner = await user('owner');
	const spaceId = await spaceOf({ ownerUserId: owner.userId }, 'Lager');
	const call = <T = Made>(name: keyof typeof M, variables: object = {}) =>
		ok<T>(owner, M[name], { spaceId, ...variables });
	const product = (name: string, input: object = {}) =>
		call('createProduct', { input: { name, ...input } });
	const place = (name: string, input: object = {}) =>
		call('createLocation', {
			input: { spaceId, name, type: 'shelf', ...input },
		});
	const file = async (id: string) => {
		await prisma.file.create({
			data: {
				id,
				ownerKey: `u:${owner.userId}`,
				key: id,
				thumbKey: id,
				mime: 'image/webp',
				size: 1,
				sha256: id,
				createdById: owner.userId,
			},
		});
		return id;
	};
	/// What `work` left in the log, oldest first.
	const recorded = async (work: () => Promise<unknown>) => {
		const seen = await prisma.auditEvent.count();
		await work();
		const events = await prisma.auditEvent.findMany({
			orderBy: { id: 'asc' },
			skip: seen,
		});
		return events.map((e) => {
			const { changed, what } = auditWords({ ...e, hidden: false }, 'de');
			return `${e.area} | ${changed} | ${what.join('; ')}`;
		});
	};
	return { owner, spaceId, call, product, place, file, recorded };
}

describe('who sees what', () => {
	it('is for managers of the space only, the CSV too', async () => {
		const { owner, spaceId } = await setup();
		const people = {
			viewer: await user('viewer'),
			member: await user('member'),
			manager: await user('manager'),
		};
		for (const [role, who] of Object.entries(people))
			await grant(spaceId, who.userId, role as SpaceRole);
		const stranger = await user('stranger');
		for (const [who, code, status] of [
			[null, 'A-AUTH', 401],
			[stranger, 'NOT_FOUND', 404],
			[people.viewer, 'A-FORBIDDEN', 403],
			[people.member, 'A-FORBIDDEN', 403],
			[people.manager, undefined, 200],
			[owner, undefined, 200],
		] as const) {
			const res = await gql(who, LOG, { spaceId });
			expect(res.errors?.[0]?.extensions.code).toBe(code);
			const csv = await app.inject({
				url: `/api/v1/spaces/${spaceId}/changes.csv`,
				headers: headers(who),
			});
			expect(csv.statusCode).toBe(status);
		}
	});

	it('shows nothing of another owner', async () => {
		const { owner, spaceId, product, place } = await setup();
		await product('Geheim');
		await place('Tresor');
		const other = await user('other');
		const theirs = await spaceOf({ ownerUserId: other.userId }, 'Theirs');
		expect(await log(other, theirs)).toMatchObject({
			entries: [],
			people: [],
			cursor: null,
		});
		// Nor to somebody who manages a space of each.
		await grant(theirs, owner.userId, 'manager');
		expect((await log(owner, theirs)).entries).toEqual([]);
		expect((await log(owner, spaceId)).entries).toHaveLength(2);
	});

	it('a manager of one space sees the catalog, not the other spaces nor who works there', async () => {
		const { owner, spaceId: shop, call } = await setup();
		const flat = await spaceOf({ ownerUserId: owner.userId }, 'Wohnung');
		const [here, there] = [await user('here'), await user('there')];
		await grant(shop, here.userId, 'manager');
		await grant(flat, there.userId, 'manager');
		const milk = await ok<Made>(there, M.createProduct, {
			spaceId: flat,
			input: { name: 'Milch' },
		});
		const cellar = await ok<Made>(there, M.createLocation, {
			input: { spaceId: flat, name: 'Geheimer Keller', type: 'room' },
		});
		await ok(there, M.setProductSetting, {
			spaceId: flat,
			productId: milk.id,
			input: {
				minQuantity: '5',
				defaultLocationId: cellar.id,
				revision: 0,
			},
		});
		await ok(there, M.shareSpace, {
			spaceId: flat,
			input: { email: 'gast@example.com', role: 'viewer' },
		});
		await call('updateProduct', {
			id: milk.id,
			input: { name: 'Vollmilch', revision: 1 },
		});
		await ok(here, M.addProductCode, {
			spaceId: shop,
			id: milk.id,
			code: '1',
		});

		expect(await lines(here, shop)).toEqual([
			'here@example.com | Vollmilch | Code hinzugefügt: 1',
			'owner@example.com | Vollmilch | Name: „Milch“ → „Vollmilch“',
			'Andere Person | Milch | Produkt angelegt',
		]);
		const page = await log(here, shop);
		expect(page.entries.at(-1)!.personId).toBeNull();
		expect(page.people.map((p) => p.id).sort()).toEqual(
			[here.userId, owner.userId].sort()
		);
		// The filter does not tell either.
		expect(await lines(here, shop, { personId: there.userId })).toEqual([]);
		const csv = await app.inject({
			url: `/api/v1/spaces/${shop}/changes.csv`,
			headers: headers(here),
		});
		expect(csv.body).toContain('Andere Person');
		expect(csv.body).not.toMatch(/there@|Keller|gast@/);
		// The owner sees who it was, and each space its own.
		expect(await lines(owner, shop, { personId: there.userId })).toEqual([
			'there@example.com | Milch | Produkt angelegt',
		]);
		expect(await lines(there, flat)).toHaveLength(6);
	});

	it('in an organization: its people for admins, products only as far as visible', async () => {
		const boss = await user('boss');
		const plain = await user('plain');
		const outside = await user('outside');
		await org('o', { [boss.userId]: 'owner', [plain.userId]: 'member' });
		// In a team, but not a member of the organization.
		await team('t', 'o', [outside.userId]);
		const a = await spaceOf({ organizationId: 'o' }, 'A');
		const b = await spaceOf({ organizationId: 'o' }, 'B');
		await grant(a, plain.userId, 'manager');
		await prisma.spaceGrant.create({
			data: { spaceId: a, teamId: 't', role: 'manager' },
		});
		const make = (name: string) =>
			ok<Made>(boss, M.createProduct, { spaceId: b, input: { name } });
		const [seen, hidden, dropped] = [
			await make('Sichtbar'),
			await make('Verborgen'),
			await make('Weg'),
		];
		await prisma.productSpaceSetting.create({
			data: { spaceId: a, productId: seen.id },
		});
		await ok(boss, M.mergeProducts, {
			spaceId: b,
			keepId: seen.id,
			dropId: dropped.id,
		});
		await ok(boss, M.addProductCode, {
			spaceId: b,
			id: hidden.id,
			code: '1',
		});
		const res = await app.inject({
			method: 'POST',
			url: '/api/auth/organization/update-member-role',
			headers: { ...headers(boss), origin: env.PUBLIC_URL },
			payload: {
				memberId: `o-${plain.userId}`,
				role: 'admin',
				organizationId: 'o',
			},
		});
		expect(res.statusCode).toBe(200);
		await prisma.member.updateMany({
			where: { userId: plain.userId },
			data: { role: 'member' },
		});

		expect(await lines(outside, a)).toEqual([
			'Andere Person | Sichtbar | Produkt angelegt',
		]);
		expect(await lines(plain, a)).toEqual([
			'boss@example.com | Verborgen | Code hinzugefügt: 1',
			'boss@example.com | Sichtbar | Mit „Weg“ zusammengeführt',
			'boss@example.com | Weg | Produkt angelegt',
			'boss@example.com | Verborgen | Produkt angelegt',
			'boss@example.com | Sichtbar | Produkt angelegt',
		]);
		expect((await lines(boss, a))[0]).toBe(
			'boss@example.com | Zugriff | plain@example.com in der Organisation: Mitglied → Admin'
		);
	});
});

describe('what is recorded', () => {
	it('products, their units, codes, picture and settings', async () => {
		const { spaceId, call, product, place, file, recorded } = await setup();
		let id = '';
		expect(
			await recorded(async () => ({ id } = await product('Dosen HW')))
		).toEqual(['catalog | Dosen HW | Produkt angelegt']);
		const { id: shelf } = await place('Regal 3');
		const edit = (input: object) => () =>
			prisma.product
				.findUniqueOrThrow({ where: { id } })
				.then(({ revision }) =>
					call('updateProduct', { id, input: { ...input, revision } })
				);
		const setting = (input: object) => async () => {
			const now = await prisma.productSpaceSetting.findFirst();
			await call('setProductSetting', {
				productId: id,
				input: { ...input, revision: now?.revision ?? 0 },
			});
		};
		const unit = async () =>
			(await prisma.productUnit.findFirstOrThrow()).id;
		const code = (code: string, unitId?: string) =>
			call('addProductCode', { id, code, unitId });
		const picture = async (fileId: string) =>
			call('setProductImage', { id, fileId: await file(fileId) });
		const steps: [string, () => Promise<unknown>][] = [
			[
				'Name: „Dosen HW“ → „Hohlwanddosen“',
				edit({ name: 'Hohlwanddosen' }),
			],
			[
				'Tags: – → „a“, „b“; Kategorie: – → „Dosen“; Haltbarkeit: – → 1 Tag',
				edit({ category: 'Dosen', tags: ['a', 'b'], shelfLifeDays: 1 }),
			],
			[
				'Hersteller: – → „Kaiser“; Herstellernummer: – → „9063“; Haltbarkeit nach dem Öffnen: – → 3 Tage',
				edit({
					manufacturer: 'Kaiser',
					manufacturerNumber: '9063',
					openedLifeDays: 3,
				}),
			],
			['Basiseinheit: „Stück“ → „Dose“', edit({ baseUnit: 'Dose' })],
			[
				'Mit der Produktdatenbank verknüpft',
				edit({ wcpdProductId: 'w' }),
			],
			['Code hinzugefügt: 4711', () => code('4711')],
			[
				'Einheit hinzugefügt: Karton = 12 Dose; Code hinzugefügt: 99',
				() =>
					call('addProductUnit', {
						productId: id,
						input: { name: 'Karton', factor: '12', code: '99' },
					}),
			],
			[
				'Einheit des Codes 4711: – → „Karton“',
				async () => code('4711', await unit()),
			],
			[
				'Einheit: Karton = 12 Dose → Karton = 10,5 Dose',
				async () =>
					call('updateProductUnit', {
						productId: id,
						unitId: await unit(),
						input: { factor: '10.5' },
					}),
			],
			['Mindestbestand: – → 20 Dose', setting({ minQuantity: '20' })],
			['Mindestbestand: 20 → 30 Dose', setting({ minQuantity: '30' })],
			[
				'Bestellmenge: – → 2 Karton; Standard-Ort: – → „Regal 3“',
				async () =>
					setting({
						reorderQuantity: '2',
						reorderUnitId: await unit(),
						defaultLocationId: shelf,
					})(),
			],
			[
				'Einheit entfernt: Karton = 10,5 Dose',
				async () =>
					call('removeProductUnit', {
						productId: id,
						unitId: await unit(),
					}),
			],
			['Bild hinzugefügt', () => picture('f1')],
			['Bild ersetzt', () => picture('f2')],
		];
		for (const [words, work] of steps)
			expect(await recorded(work)).toEqual([
				`catalog | Hohlwanddosen | ${words}`,
			]);
		// Nothing changed: nothing to record.
		for (const work of [
			edit({ name: 'Hohlwanddosen', category: 'Dosen' }),
			setting({ minQuantity: '30.000' }),
			() => call('setProductImage', { id, fileId: 'f2' }),
			() => call('removeProductCode', { id, code: 'nope' }),
		])
			expect(await recorded(work)).toEqual([]);

		const other = await product('Andere', { codes: ['1'] });
		expect(
			await recorded(() =>
				call('updateProducts', {
					ids: [id, other.id],
					input: { category: 'Dosen' },
				})
			)
		).toEqual(['catalog | Andere | Kategorie: – → „Dosen“']);
		await prisma.product.updateMany({ data: { baseUnit: 'Stück' } });
		const merge = () =>
			call('mergeProducts', { keepId: id, dropId: other.id });
		expect(await recorded(merge)).toEqual([
			'catalog | Hohlwanddosen | Mit „Andere“ zusammengeführt',
		]);
		expect(await recorded(merge)).toEqual([]);
		expect(
			await recorded(() => call('removeProductCode', { id, code: '1' }))
		).toEqual(['catalog | Hohlwanddosen | Code entfernt: 1']);
		const { revision } = await prisma.product.findUniqueOrThrow({
			where: { id },
		});
		expect(
			await recorded(() => call('deleteProduct', { id, revision }))
		).toEqual(['catalog | Hohlwanddosen | Produkt gelöscht']);
		// A booking that names a new product creates it, once.
		const input = {
			movementId: uuidv7(),
			spaceId,
			type: 'receive',
			productName: 'Neu',
			locationId: shelf,
			quantity: '1',
		};
		const book = () => call('book', { input });
		expect(await recorded(book)).toEqual([
			'catalog | Neu | Produkt angelegt',
		]);
		expect(await recorded(book)).toEqual([]);
	});

	it('locations and stock counts', async () => {
		const { spaceId, call, place, file, recorded } = await setup();
		let hall = { id: '', revision: 0 };
		expect(
			await recorded(async () => (hall = await place('Halle')))
		).toEqual(['locations | Halle | Ort angelegt']);
		let box = await place('Kiste', { movable: true });
		expect(
			await recorded(
				async () =>
					(box = await call('updateLocation', {
						id: box.id,
						input: {
							name: 'Koffer',
							type: 'container',
							movable: true,
							revision: 1,
						},
					}))
			)
		).toEqual([
			'locations | Koffer | Name: „Kiste“ → „Koffer“; Art: Regal → Behälter',
		]);
		const input = {
			id: box.id,
			movementId: uuidv7(),
			toParentId: hall.id,
		};
		const move = () => call('moveLocation', { input });
		expect(await recorded(move)).toEqual([
			'locations | Koffer | Liegt in: oberste Ebene → „Halle“',
		]);
		expect(await recorded(move)).toEqual([]);
		const photo = (fileId: string | null) => () =>
			call('setLocationImage', { id: box.id, fileId });
		await file('f');
		expect(await recorded(photo('f'))).toEqual([
			'locations | Koffer | Bild hinzugefügt',
		]);
		expect(await recorded(photo(null))).toEqual([
			'locations | Koffer | Bild entfernt',
		]);

		const id = randomUUID();
		const start = () => call('startCount', { id, locationIds: [box.id] });
		expect(await recorded(start)).toEqual([
			'locations | Halle / Koffer | Inventur gestartet',
		]);
		expect(await recorded(start)).toEqual([]);
		const step = (
			name: 'submitCount' | 'reopenCount' | 'closeCount' | 'cancelCount',
			revision: number
		) => recorded(() => call(name, { id, revision }));
		expect(await step('submitCount', 1)).toEqual([]);
		expect(await step('reopenCount', 2)).toEqual([
			'locations | Halle / Koffer | Inventur wieder geöffnet',
		]);
		await step('submitCount', 3);
		expect(await step('closeCount', 4)).toEqual([
			'locations | Halle / Koffer | Inventur abgeschlossen',
		]);
		expect(await step('closeCount', 4)).toEqual([]);
		const all = randomUUID();
		await call('startCount', { id: all, locationIds: [hall.id] });
		expect(
			await recorded(() => call('cancelCount', { id: all, revision: 1 }))
		).toEqual(['locations | Lager | Inventur abgebrochen']);

		expect(
			await recorded(() => call('deleteLocation', { ...hall, spaceId }))
		).toEqual(['locations | Halle | Ort gelöscht, mit 1 Unterort']);
	});

	it('access and invitations, without the link', async () => {
		const { spaceId, call, recorded } = await setup();
		await user('tarek');
		type Shared = {
			grant: { id: string };
			invite: { id: string; link: string };
		};
		const share = (email: string, role: string) => () =>
			call<Shared>('shareSpace', { input: { email, role } });
		const tarek = 'tarek@example.com';
		expect(await recorded(share(tarek, 'viewer'))).toEqual([
			`access | Zugriff | ${tarek} als Betrachter hinzugefügt`,
		]);
		expect(await recorded(share(tarek, 'viewer'))).toEqual([]);
		expect(await recorded(share(tarek, 'member'))).toEqual([
			`access | Zugriff | ${tarek}: Betrachter → Mitglied`,
		]);
		const { id } = await prisma.spaceGrant.findFirstOrThrow();
		expect(
			await recorded(() =>
				call('updateSpaceGrant', { id, role: 'manager' })
			)
		).toEqual([`access | Zugriff | ${tarek}: Mitglied → Verwalter`]);
		expect(await recorded(() => call('revokeSpaceGrant', { id }))).toEqual([
			`access | Zugriff | ${tarek}: Zugriff entzogen`,
		]);

		let invite = { id: '', link: '' };
		expect(
			await recorded(
				async () =>
					({ invite } = await share('anja@example.com', 'viewer')())
			)
		).toEqual([
			'access | Zugriff | anja@example.com als Betrachter eingeladen',
		]);
		const token = tokenOf(invite.link, 'invite');
		const stored = JSON.stringify(
			await prisma.auditEvent.findMany(),
			(_, v: unknown) => (typeof v === 'bigint' ? String(v) : v)
		);
		expect(stored).not.toContain(token);
		expect(
			await recorded(() => call('revokeSpaceInvite', { id: invite.id }))
		).toEqual([
			'access | Zugriff | Einladung für anja@example.com zurückgezogen',
		]);
		({ invite } = await share('anja@example.com', 'member')());
		// A refused sign-up leaves nothing.
		const register = (email: string) =>
			signUp(app, email, {
				inviteToken: tokenOf(invite.link, 'invite'),
			});
		expect(await recorded(() => register('eve@example.com'))).toEqual([]);
		expect(await recorded(() => register('anja@example.com'))).toEqual([
			'access | Zugriff | anja@example.com hat die Einladung als Mitglied angenommen',
		]);
		expect(await prisma.spaceGrant.count({ where: { spaceId } })).toBe(1);
	});

	it('the space, and nothing of a deleted one', async () => {
		const { owner, spaceId, call, place, recorded } = await setup();
		const update = (input: object) => () =>
			call('updateSpace', { id: spaceId, input });
		expect(
			await recorded(
				update({ modules: ['shopping', 'minStock', 'units', 'expiry'] })
			)
		).toEqual([
			'settings | Module | MHD und Erinnerungen eingeschaltet; Inventur ausgeschaltet',
		]);
		// The same ones in another order.
		expect(
			await recorded(
				update({ modules: ['expiry', 'units', 'minStock', 'shopping'] })
			)
		).toEqual([]);
		expect(
			await recorded(
				update({ name: 'Nord', mode: 'household', timezone: 'UTC' })
			)
		).toEqual([
			'settings | Einstellungen | Name: „Lager“ → „Nord“; Modus: Betrieb → Haushalt; Zeitzone: „Europe/Berlin“ → „UTC“',
		]);
		expect(await recorded(update({ name: 'Nord' }))).toEqual([]);
		expect(
			await recorded(() =>
				ok(owner, M.createSpace, {
					input: { name: 'Neu', mode: 'household' },
				})
			)
		).toEqual(['settings | Einstellungen | Bereich angelegt']);
		await place('Halle');
		await call('deleteSpace', { id: spaceId });
		expect(
			await prisma.auditEvent.count({
				where: { scope: spaceScope(spaceId) },
			})
		).toBe(0);
	});

	it('one event per import, right after retries and when it is never finished', async () => {
		const { owner, spaceId, call, product, place, recorded } =
			await setup();
		await place('Halle');
		await product('Alt');
		const importId = randomUUID();
		const batch = (rows: object[]) => () =>
			call('importRows', {
				input: { importId, spaceId, createLocations: true, rows },
			});
		const row = (line: number, name: string, more: object = {}) => ({
			line,
			name,
			quantity: '1',
			location: 'Halle',
			...more,
		});
		const first = batch([
			row(1, 'A', { location: 'Halle / Fach' }),
			row(2, 'Alt'),
			row(3, 'Alt', { quantity: 'x' }),
			row(4, 'Alt', { mode: 'skip' }),
		]);
		const one =
			'catalog | CSV-Import | 1 Produkt angelegt; 1 Zeile hinzugefügt; 1 Ort angelegt';
		expect(await recorded(first)).toEqual([one]);
		expect(await recorded(first)).toEqual([]);
		expect(await lines(owner, spaceId, { area: 'catalog' })).toEqual([
			'owner@example.com | CSV-Import | 1 Produkt angelegt; 1 Zeile hinzugefügt; 1 Ort angelegt',
			'owner@example.com | Alt | Produkt angelegt',
		]);
		// The next batch, sent twice at once, belongs to the same event.
		const second = batch([
			row(5, 'B'),
			row(6, 'Alt', { mode: 'set', quantity: '9' }),
			row(3, 'Alt'),
		]);
		expect(await recorded(() => Promise.all([second(), second()]))).toEqual(
			[]
		);
		const sum =
			'2 Produkte angelegt; 2 Zeilen hinzugefügt; 1 Bestand gesetzt; 1 Ort angelegt';
		expect((await lines(owner, spaceId))[0]).toContain(sum);
		// One that is rolled back adds nothing, a new import has its own.
		await expect(
			prisma.$transaction(async (tx) => {
				await recordImport(
					tx,
					{ userId: owner.userId, spaceId },
					importId,
					{ created: 5, added: 0, set: 0, locations: 0 }
				);
				throw new Error('gone');
			})
		).rejects.toThrow('gone');
		expect((await lines(owner, spaceId))[0]).toContain(sum);
		expect(
			await recorded(() =>
				call('importRows', {
					input: {
						importId: randomUUID(),
						spaceId,
						rows: [row(1, 'Alt')],
					},
				})
			)
		).toEqual(['catalog | CSV-Import | 1 Zeile hinzugefügt']);
	});

	it('who joins and leaves an organization and its teams', async () => {
		const { recorded } = await setup();
		const [boss, kim] = [await user('boss'), await user('kim')];
		await org('o', { [boss.userId]: 'owner' });
		await team('Monteure', 'o', []);
		await team('Büro', 'o', []);
		const space = await spaceOf({ organizationId: 'o' }, 'A');
		await prisma.spaceGrant.create({
			data: { spaceId: space, teamId: 'Monteure', role: 'member' },
		});
		await prisma.invitation.create({
			data: {
				id: 'inv',
				organizationId: 'o',
				email: 'kim@example.com',
				role: 'member',
				status: 'pending',
				expiresAt: new Date(Date.now() + 60_000),
				inviterId: boss.userId,
			},
		});
		const post =
			(who: Auth, path: string, payload: object, status = 200) =>
			async () => {
				const res = await app.inject({
					method: 'POST',
					url: `/api/auth/organization/${path}`,
					headers: { ...headers(who), origin: env.PUBLIC_URL },
					payload,
				});
				expect(res.statusCode, res.body).toBe(status);
			};
		const accept = { invitationId: 'inv' };
		const name = 'kim@example.com';
		expect(await recorded(post(kim, 'accept-invitation', accept))).toEqual([
			`access | Zugriff | ${name} als Mitglied in die Organisation aufgenommen`,
		]);
		const inTeam = { teamId: 'Monteure', userId: kim.userId };
		await prisma.session.updateMany({
			data: { activeOrganizationId: 'o' },
		});
		expect(await recorded(post(boss, 'add-team-member', inTeam))).toEqual([
			`access | Zugriff | ${name} in das Team Monteure aufgenommen`,
		]);
		// Not allowed: nothing happens and nothing is recorded.
		const refused = {
			memberIdOrEmail: 'boss@example.com',
			organizationId: 'o',
		};
		await recorded(async () => {
			const res = await app.inject({
				method: 'POST',
				url: '/api/auth/organization/remove-member',
				headers: { ...headers(kim), origin: env.PUBLIC_URL },
				payload: refused,
			});
			expect(res.statusCode).toBeGreaterThanOrEqual(400);
		}).then((events) => expect(events).toEqual([]));
		expect(
			await recorded(
				post(boss, 'remove-team', {
					teamId: 'Monteure',
					organizationId: 'o',
				})
			)
		).toEqual([
			`access | Zugriff | ${name} aus dem Team Monteure entfernt`,
			'access | Zugriff | Team Monteure: Zugriff entzogen',
		]);
		expect(
			await recorded(post(kim, 'leave', { organizationId: 'o' }))
		).toEqual([`access | Zugriff | ${name} aus der Organisation entfernt`]);
		expect(await lines(boss, space)).toHaveLength(5);
	});
});

describe('transactions', () => {
	it('a change that fails after its event leaves none', async () => {
		const { owner, spaceId, product, recorded } = await setup();
		const a = await product('A');
		const tags = Array.from({ length: 100 }, (_, i) => `t${i}`);
		const b = await product('B', { tags });
		// One of them is recorded before the other one refuses.
		expect(
			await recorded(async () => {
				const res = await gql(owner, M.updateProducts, {
					spaceId,
					ids: [a.id, b.id],
					input: { addTags: ['one more'] },
				});
				expect(res.errors?.[0]?.extensions.code).toBe('VALIDATION');
			})
		).toEqual([]);
		await expect(
			prisma.$transaction(async (tx) => {
				await record(
					tx,
					spaceScope(spaceId),
					{ userId: owner.userId },
					{
						area: 'settings',
						kind: 'space',
						id: spaceId,
						name: 'x',
						action: 'create',
					}
				);
				throw new Error('gone');
			})
		).rejects.toThrow('gone');
		expect(await prisma.auditEvent.count()).toBe(2);
	});

	it('of parallel edits each records what it replaced', async () => {
		const { owner, spaceId, call, product, place } = await setup();
		const { id } = await product('0');
		const shelf = await place('0');
		// Same revision: one wins, the others record nothing.
		await Promise.all(
			['1', '2', '3', '4'].flatMap((name) => [
				gql(owner, M.updateProduct, {
					spaceId,
					id,
					input: { name, revision: 1 },
				}),
				gql(owner, M.updateLocation, {
					id: shelf.id,
					input: { name, revision: 1 },
				}),
			])
		);
		const updates = await prisma.auditEvent.findMany({
			where: { action: 'update' },
			orderBy: { area: 'asc' },
		});
		expect(updates.map((e) => [e.area, e.before])).toEqual([
			['catalog', { name: '0' }],
			['locations', { name: '0' }],
		]);
		// Without a revision each one follows the one before.
		await Promise.all(
			['a', 'b', 'c', 'd'].map((name) =>
				call('updateSpace', { id: spaceId, input: { name } })
			)
		);
		const names = (
			await prisma.auditEvent.findMany({
				where: { targetKind: 'space' },
				orderBy: { id: 'asc' },
			})
		).map((e) => [
			(e.before as { name: string }).name,
			(e.after as { name: string }).name,
		]);
		expect(names[0]![0]).toBe('Lager');
		for (const [i, [before]] of names.slice(1).entries())
			expect(before).toBe(names.at(i)![1]);
	});
});

describe('reading', () => {
	it('pages through entries of equal times without a gap or a double', async () => {
		const { owner, spaceId } = await setup();
		const at = new Date('2026-12-20T10:00:00.123Z');
		const event = (scope: string, i: number, when = at) => ({
			scope,
			at: when,
			personId: owner.userId,
			personName: 'o',
			area: 'catalog' as const,
			targetKind: 'product',
			targetId: `${i}`,
			targetName: `${i}`,
			action: 'create',
		});
		for (let i = 0; i < 120; i++) {
			await prisma.auditEvent.create({
				data: event(
					i % 3 ? spaceScope(spaceId) : `u:${owner.userId}`,
					i
				),
			});
		}
		const later = new Date(at.getTime() + 1);
		await prisma.auditEvent.create({
			data: event(spaceScope(spaceId), 120, later),
		});
		const seen: string[] = [];
		let cursor: string | null = null;
		const sizes: number[] = [];
		do {
			const page: Page = await log(owner, spaceId, { cursor });
			sizes.push(page.entries.length);
			seen.push(...page.entries.map((e) => e.changed));
			cursor = page.cursor;
		} while (cursor);
		expect(sizes).toEqual([50, 50, 21]);
		expect(seen).toEqual(
			Array.from({ length: 121 }, (_, i) => `${120 - i}`)
		);
		const count = async (filter: object) =>
			(await log(owner, spaceId, { filter })).entries.length;
		expect(await count({ from: later.toISOString() })).toBe(1);
		expect(await count({ to: at.toISOString() })).toBe(0);
		expect(await count({ area: 'access' })).toBe(0);
		expect(await count({ personId: 'nobody' })).toBe(0);
		for (const bad of ['x', '1', '1.x', '']) {
			const res = await gql(owner, LOG, { spaceId, cursor: bad });
			expect(res.errors?.[0]?.extensions.code).toBe(
				bad ? 'VALIDATION' : undefined
			);
		}
	});

	it('says since when it records', async () => {
		const { owner, spaceId } = await setup();
		const { createdAt } = await prisma.space.findFirstOrThrow();
		expect((await log(owner, spaceId)).since).toBe(createdAt.toISOString());
		const update = new Date(createdAt.getTime() + 5000).toISOString();
		await prisma.instanceSetting.create({
			data: { key: 'auditSince', value: update },
		});
		expect((await auditSince(spaceId)).toISOString()).toBe(update);
	});

	it('a deleted account is nameless at once, and soon in the table too', async () => {
		const { owner, spaceId, call } = await setup();
		const { invite } = await call<{ invite: { link: string } }>(
			'shareSpace',
			{ input: { email: 'anja@example.com', role: 'manager' } }
		);
		await signUp(app, 'anja@example.com', {
			inviteToken: tokenOf(invite.link, 'invite'),
		});
		const anja = await prisma.user.findUniqueOrThrow({
			where: { email: 'anja@example.com' },
		});
		await prisma.$transaction((tx) =>
			record(
				tx,
				`u:${owner.userId}`,
				{ userId: anja.id, viaSpaceId: spaceId },
				{
					area: 'catalog',
					kind: 'product',
					id: 'p',
					name: 'Milch',
					action: 'create',
				}
			)
		);
		await prisma.user.delete({ where: { id: anja.id } });
		const expected = [
			'Gelöschtes Konto | Milch | Produkt angelegt',
			'Gelöschtes Konto | Zugriff | Gelöschtes Konto hat die Einladung als Verwalter angenommen',
			'owner@example.com | Zugriff | Gelöschtes Konto als Verwalter eingeladen',
		];
		expect(await lines(owner, spaceId)).toEqual(expected);
		expect((await log(owner, spaceId)).people).toEqual([
			{ id: owner.userId, name: 'owner@example.com' },
		]);
		await forgetGoneAccounts();
		const stored = await prisma.auditEvent.findMany();
		expect(
			stored.map((e) => [e.personName, e.targetName]).flat()
		).not.toContain('anja@example.com');
		expect(await lines(owner, spaceId)).toEqual(expected);
	});

	it('exports the filtered changes, safe for spreadsheets', async () => {
		const { owner, spaceId, product, place } = await setup();
		await product('=1+1');
		await place('Halle; Nord');
		const get = async (query: string) => {
			const res = await app.inject({
				url: `/api/v1/spaces/${spaceId}/changes.csv?${query}`,
				headers: headers(owner),
			});
			return [res.statusCode, res.body.replace(/\d\d:\d\d/, 'TIME')];
		};
		const day = new Intl.DateTimeFormat('de', {
			dateStyle: 'medium',
			timeZone: 'Europe/Berlin',
		}).format(new Date());
		expect(await get('area=catalog')).toEqual([
			200,
			'\ufeffZeit;Person;Bereich der Änderung;Geändert;Was\r\n' +
				`${day} TIME;owner@example.com;Stammdaten;'=1+1;Produkt angelegt\r\n`,
		]);
		expect((await get('area=locations'))[1]).toContain('"Halle; Nord"');
		expect((await get('locale=en&area=locations'))[1]).toContain(
			',Locations,Halle; Nord,Location created'
		);
		const future = new Date(Date.now() + 60_000).toISOString();
		expect((await get(`from=${future}`))[1]).toBe(
			'\ufeffZeit;Person;Bereich der Änderung;Geändert;Was\r\n'
		);
		expect((await get('area=nope'))[0]).toBe(400);
		expect((await get('from=yesterday'))[0]).toBe(400);
	});

	it('has words in both languages, and shows what it has none for', () => {
		const say = (
			targetKind: string,
			action: string,
			before: object | null,
			after: object | null
		) =>
			(['de', 'en'] as const).map((locale) =>
				auditWords(
					{
						personId: 'p',
						personName: 'P',
						hidden: false,
						targetKind,
						targetName: 'X',
						action,
						before: before,
						after: after,
					},
					locale
				).what.join('; ')
			);
		const amount = (n: string) => ({ amount: n, unit: 'Stück' });
		for (const [before, after, de, en] of [
			[
				{ name: 'a' },
				{ name: 'b' },
				'Name: „a“ → „b“',
				'Name: “a” → “b”',
			],
			[
				{ category: null },
				{ category: 'c' },
				'Kategorie: – → „c“',
				'Category: – → “c”',
			],
			[{ tags: ['a'] }, { tags: [] }, 'Tags: „a“ → –', 'Tags: “a” → –'],
			[
				{ shelfLifeDays: 1 },
				{ shelfLifeDays: 1000 },
				'Haltbarkeit: 1 Tag → 1.000 Tage',
				'Shelf life: 1 day → 1,000 days',
			],
			[
				{ minQuantity: amount('20') },
				{ minQuantity: amount('1500.5') },
				'Mindestbestand: 20 → 1.500,5 Stück',
				'Minimum stock: 20 → 1,500.5 Stück',
			],
			[
				{ reorderQuantity: amount('2') },
				{ reorderQuantity: { amount: '1', unit: 'Karton' } },
				'Bestellmenge: 2 Stück → 1 Karton',
				'Reorder quantity: 2 Stück → 1 Karton',
			],
			[
				{ movable: false },
				{ movable: true },
				'Beweglich: nein → ja',
				'Movable: no → yes',
			],
			[
				{ type: 'room' },
				{ type: 'shelf' },
				'Art: Raum → Regal',
				'Type: Room → Shelf',
			],
			[
				{ wcpdProductId: 'a' },
				{ wcpdProductId: null },
				'Verknüpfung mit der Produktdatenbank entfernt',
				'Link to the product database removed',
			],
			[
				{ image: true },
				{ image: false },
				'Bild entfernt',
				'Picture removed',
			],
			// Of a newer version, or like something every object has.
			[
				{ colour: 'red' },
				{ colour: { r: 1 } },
				'colour: „red“ → {"r":1}',
				'colour: “red” → {"r":1}',
			],
			[
				null,
				{ constructor: 3 },
				'constructor: – → 3',
				'constructor: – → 3',
			],
			[
				{ type: 'moon' },
				{ type: 'toString' },
				'Art: moon → toString',
				'Type: moon → toString',
			],
			[
				{ modules: ['a'] },
				{ modules: ['units'] },
				'Einheiten mit Umrechnung eingeschaltet; a ausgeschaltet',
				'Units with conversion switched on; a switched off',
			],
		] as const)
			expect(say('product', 'update', before, after)).toEqual([de, en]);
		expect(say('product', 'freeze', null, { until: 'x' })).toEqual([
			'freeze; until: – → „x“',
			'freeze; until: – → “x”',
		]);
		expect(say('teamMember', 'add', null, { team: 'T' })).toEqual([
			'X in das Team T aufgenommen',
			'X added to the team T',
		]);
	});
});
