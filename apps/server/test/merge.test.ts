import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import prisma from '../src/database.js';
import { exportCsv } from '../src/services/ExportService.js';
import { lockCatalog } from '../src/services/ProductService.js';
import { lockSpace } from '../src/services/SpaceService.js';
import { buildServer } from '../src/server.js';
import { resetDb } from './helpers/db.js';
import { signUpAndSignIn } from './helpers/session.js';
import { uuidv7 } from './helpers/uuid.js';

const app = buildServer();
beforeEach(resetDb);

type Auth = { token: string; userId: string };
type Res = {
	data?: Record<string, unknown> | null;
	errors?: {
		message: string;
		extensions: { code: string; reason?: string };
	}[];
};

async function gql(auth: Auth, query: string, variables: object = {}) {
	const res = await app.inject({
		method: 'POST',
		url: '/graphql',
		headers: { authorization: `Bearer ${auth.token}` },
		payload: { query, variables },
	});
	return res.json<Res>();
}
async function ok<T>(auth: Auth, query: string, variables: object = {}) {
	const res = await gql(auth, query, variables);
	expect(res.errors).toBeUndefined();
	return Object.values(res.data!)[0] as T;
}
const errorOf = (res: Res) => {
	const e = res.errors?.[0]?.extensions;
	return e && [e.code, ...(e.reason ? [e.reason] : [])].join(' ');
};

const MERGE = `mutation ($spaceId: ID!, $keepId: ID!, $dropId: ID!) {
	mergeProducts(spaceId: $spaceId, keepId: $keepId, dropId: $dropId) {
		id name codes openedLifeDays manufacturer revision units { id name factor codes }
	}
}`;
const USAGE = '{ product { id name } stock codes movements }';
const PREVIEW = `query ($spaceId: ID!, $keepId: ID!, $dropId: ID!) {
	mergePreview(spaceId: $spaceId, keepId: $keepId, dropId: $dropId) {
		keep ${USAGE} drop ${USAGE} result ${USAGE}
	}
}`;
const BOOK = `mutation ($input: BookingInput!) { book(input: $input) {
	movement { id quantity unitName unitQuantity product { id } }
	stockItems { id quantity needsReview }
} }`;
const ADD = `mutation ($input: AddShoppingItemInput!) { addShoppingItem(input: $input) { id name product { id } } }`;
const MARK = `mutation ($spaceId: ID!, $productId: ID!) { markAlmostEmpty(spaceId: $spaceId, productId: $productId) { id source product { id } } }`;
const CHECK = `mutation ($input: CheckShoppingItemInput!) { checkShoppingItem(input: $input) { id checkedAt } }`;
const REMOVE = `mutation ($id: ID!) { removeShoppingItem(id: $id) }`;
const LIST = `query ($spaceId: ID!) { shoppingList(spaceId: $spaceId) { id name quantity source product { id } } }`;
const SET = `mutation ($spaceId: ID!, $productId: ID!, $input: ProductSettingInput!) {
	setProductSetting(spaceId: $spaceId, productId: $productId, input: $input) { minQuantity }
}`;
const CHANGES = `query ($spaceId: ID!, $since: String) { changes(spaceId: $spaceId, since: $since) {
	cursor products { id } deletedProductIds movements { id product { id } }
	stockItems { id quantity product { id } } settings { productId minQuantity }
} }`;

type Booked = {
	movement: {
		id: string;
		quantity: string;
		unitName: string | null;
		unitQuantity: string | null;
		product: { id: string };
	};
	stockItems: { id: string; quantity: string; needsReview: boolean }[];
};
type Line = {
	id: string;
	name: string;
	quantity: string | null;
	source: string;
	product: { id: string };
};
type Merged = {
	id: string;
	codes: string[];
	openedLifeDays: number | null;
	manufacturer: string | null;
	revision: number;
	units: { id: string; name: string; factor: string; codes: string[] }[];
};

async function setup() {
	const owner = await signUpAndSignIn(app, { email: 'owner@example.com' });
	const ownerKey = `u:${owner.userId}`;
	const space = async (name: string) => {
		const { id } = await prisma.space.create({
			data: {
				ownerUserId: owner.userId,
				name,
				mode: 'business',
				modules: ['minStock', 'shopping', 'units', 'expiry'],
			},
		});
		const { id: shelf } = await prisma.location.create({
			data: { spaceId: id, name: 'Shelf', type: 'shelf' },
		});
		return { id, shelf };
	};
	const s = await space('Home');
	const product = (name: string, codes: string[] = [], data: object = {}) =>
		prisma.product.create({
			data: {
				ownerUserId: owner.userId,
				name,
				searchText: name.toLowerCase(),
				codes: { create: codes.map((code) => ({ code, ownerKey })) },
				...data,
			},
		});
	const keep = await product('Haferdrink', ['111']);
	const drop = await product('Hafermilch', ['222'], {
		openedLifeDays: 4,
		manufacturer: 'Hof',
		imageFileId: 'picture',
	});
	const pair = { spaceId: s.id, keepId: keep.id, dropId: drop.id };
	const booking = (
		type: string,
		productId: string,
		quantity?: string,
		input: object = {}
	) => ({
		movementId: uuidv7(),
		spaceId: s.id,
		locationId: s.shelf,
		type,
		productId,
		quantity,
		...input,
	});
	const book = (...args: Parameters<typeof booking>) =>
		ok<Booked>(owner, BOOK, { input: booking(...args) });
	const merge = (vars: object = pair) => ok<Merged>(owner, MERGE, vars);
	const list = (spaceId = s.id) => ok<Line[]>(owner, LIST, { spaceId });
	const stockOf = async (productId: string) =>
		(
			await prisma.stockItem.aggregate({
				where: { productId },
				_sum: { quantity: true },
			})
		)._sum.quantity?.toString();
	const set = (productId: string, minQuantity: string, spaceId = s.id) =>
		ok(owner, SET, {
			spaceId,
			productId,
			input: { minQuantity, revision: 0 },
		});
	const guest = async (role: 'viewer' | 'member' | 'manager') => {
		const user = await signUpAndSignIn(app, {
			email: `${role}@example.com`,
		});
		await prisma.spaceGrant.create({
			data: { spaceId: s.id, userId: user.userId, role },
		});
		return user;
	};
	return {
		owner,
		ownerKey,
		s,
		space,
		product,
		keep,
		drop,
		pair,
		booking,
		book,
		merge,
		list,
		stockOf,
		set,
		guest,
	};
}

describe('merge', () => {
	it('moves codes, stock, movements and fills only picture and opened days', async () => {
		const t = await setup();
		await t.book('receive', t.keep.id, '6');
		await t.book('receive', t.keep.id, '2', { expiresOn: '2099-01-05' });
		const joined = await t.book('receive', t.drop.id, '1');
		await t.book('receive', t.drop.id, '3', { expiresOn: '2099-02-01' });

		const preview = await ok(t.owner, PREVIEW, t.pair);
		expect(preview).toEqual({
			keep: {
				product: { id: t.keep.id, name: 'Haferdrink' },
				stock: '8',
				codes: 1,
				movements: 2,
			},
			drop: {
				product: { id: t.drop.id, name: 'Hafermilch' },
				stock: '4',
				codes: 1,
				movements: 2,
			},
			result: {
				product: { id: t.keep.id, name: 'Haferdrink' },
				stock: '12',
				codes: 2,
				movements: 4,
			},
		});

		const merged = await t.merge();
		expect(merged).toMatchObject({
			id: t.keep.id,
			name: 'Haferdrink',
			codes: ['111', '222'],
			openedLifeDays: 4,
			manufacturer: null,
		});
		expect(merged.revision).toBeGreaterThan(t.keep.revision);
		const rows = await prisma.stockItem.findMany({
			where: { productId: t.keep.id },
			orderBy: { expiresOn: 'asc' },
		});
		expect(rows.map((r) => r.quantity.toString())).toEqual(['7', '2', '3']);
		// The joined row stays with the dropped product, empty.
		expect(
			await prisma.stockItem.findMany({ where: { productId: t.drop.id } })
		).toMatchObject([{ id: joined.stockItems[0]!.id }]);
		expect(await t.stockOf(t.drop.id)).toBe('0');
		expect(
			await prisma.movement.count({ where: { productId: t.keep.id } })
		).toBe(4);
		const gone = await prisma.product.findUniqueOrThrow({
			where: { id: t.drop.id },
		});
		expect(gone.mergedIntoId).toBe(t.keep.id);
		expect(gone.deletedAt).not.toBeNull();
		const kept = await prisma.product.findUniqueOrThrow({
			where: { id: t.keep.id },
		});
		expect(kept.imageFileId).toBe('picture');

		// A retry changes nothing.
		expect(await t.merge()).toEqual(merged);
		expect(await t.stockOf(t.keep.id)).toBe('12');
	});

	it('keeps opened amounts and set opened days apart', async () => {
		const t = await setup();
		await prisma.product.update({
			where: { id: t.keep.id },
			data: { openedLifeDays: 9 },
		});
		const row = { spaceId: t.s.id, locationId: t.s.shelf, quantity: 1 };
		const openedOn = new Date('2026-12-01');
		await prisma.stockItem.createMany({
			data: [
				{ ...row, productId: t.keep.id, openedOn },
				{ ...row, productId: t.drop.id, openedOn, needsReview: true },
				{ ...row, productId: t.drop.id },
			],
		});
		expect(await t.merge()).toMatchObject({ openedLifeDays: 9 });
		const rows = await prisma.stockItem.findMany({
			where: { productId: t.keep.id },
			orderBy: { openedOn: 'desc' },
		});
		expect(
			rows.map((r) => [
				r.quantity.toString(),
				!!r.openedOn,
				r.needsReview,
			])
		).toEqual([
			['2', true, true],
			['1', false, false],
		]);
	});

	it('joins equal units and renames one with another factor', async () => {
		const t = await setup();
		const unit = (
			productId: string,
			name: string,
			factor: string,
			code?: string
		) =>
			prisma.productUnit.create({
				data: {
					productId,
					name,
					factor,
					...(code && {
						codes: {
							create: { code, ownerKey: t.ownerKey, productId },
						},
					}),
				},
			});
		const pack = await unit(t.keep.id, 'Packung', '6');
		const samePack = await unit(t.drop.id, 'packung', '6', 'P6');
		await unit(t.keep.id, 'Karton', '12');
		const box = await unit(t.drop.id, 'Karton', '24', 'K24');
		await ok(t.owner, SET, {
			spaceId: t.s.id,
			productId: t.drop.id,
			input: {
				minQuantity: '5',
				reorderQuantity: '2',
				reorderUnitId: samePack.id,
				revision: 0,
			},
		});
		const { units, codes } = await t.merge();
		expect(units).toEqual([
			{ id: pack.id, name: 'Packung', factor: '6', codes: ['P6'] },
			{ id: expect.any(String), name: 'Karton', factor: '12', codes: [] },
			{ id: box.id, name: 'Karton (2)', factor: '24', codes: ['K24'] },
		]);
		expect(codes).toEqual(['111', '222', 'K24', 'P6']);
		expect(await prisma.productSpaceSetting.findMany()).toMatchObject([
			{ productId: t.keep.id, reorderUnitId: pack.id },
		]);
		// Late bookings in the units of the dropped product, with and without
		// the factor the person saw.
		for (const unitFactor of [undefined, '6']) {
			const { movement } = await t.book('receive', t.drop.id, '1', {
				unitId: samePack.id,
				unitFactor,
			});
			expect(movement).toMatchObject({
				quantity: '6',
				unitName: 'packung',
				product: { id: t.keep.id },
			});
		}
		expect(
			(await t.book('receive', t.drop.id, '1', { unitId: box.id }))
				.movement
		).toMatchObject({ quantity: '24', unitName: 'Karton (2)' });
	});

	it('refuses the same product, another base unit, catalog or too many units', async () => {
		const t = await setup();
		const refused = async (vars: object, error: string) => {
			for (const query of [MERGE, PREVIEW]) {
				const res = await gql(t.owner, query, { ...t.pair, ...vars });
				expect(errorOf(res)).toBe(error);
			}
		};
		await refused({ dropId: t.keep.id }, 'VALIDATION SAME_PRODUCT');
		const kilo = await t.product('Mehl', [], { baseUnit: 'kg' });
		await refused({ dropId: kilo.id }, 'VALIDATION BASE_UNIT');
		const other = await signUpAndSignIn(app, { email: 'o@example.com' });
		const foreign = await prisma.product.create({
			data: { ownerUserId: other.userId, name: 'X', searchText: 'x' },
		});
		await refused({ dropId: foreign.id }, 'NOT_FOUND');
		await refused({ keepId: foreign.id }, 'NOT_FOUND');
		await refused({ dropId: randomUUID() }, 'NOT_FOUND');
		const units = (productId: string, prefix: string) =>
			prisma.productUnit.createMany({
				data: Array.from({ length: 11 }, (_, i) => ({
					productId,
					name: `${prefix}${i}`,
					factor: 2,
				})),
			});
		await units(t.keep.id, 'a');
		await units(t.drop.id, 'b');
		expect(errorOf(await gql(t.owner, MERGE, t.pair))).toBe(
			'VALIDATION TOO_MANY_UNITS'
		);
		// Nothing of the refused merges is left.
		const drop = await prisma.product.findUniqueOrThrow({
			where: { id: t.drop.id },
		});
		expect(drop).toMatchObject({ deletedAt: null, revision: 1 });
	});

	it('takes settings, snoozes and lines along; one automatic line stays', async () => {
		const t = await setup();
		const second = await t.space('Second');
		await t.set(t.keep.id, '5');
		await t.set(t.drop.id, '9');
		await t.set(t.drop.id, '3', second.id);
		expect(await t.list()).toHaveLength(2);
		// The dropped product's line was removed by hand in the second space.
		const [line] = await t.list(second.id);
		await ok(t.owner, REMOVE, { id: line!.id });

		await t.merge();
		expect(
			(
				await prisma.productSpaceSetting.findMany({
					orderBy: { minQuantity: 'desc' },
				})
			).map((s) => [s.spaceId, s.productId, s.minQuantity?.toString()])
		).toEqual([
			[t.s.id, t.keep.id, '5'],
			[second.id, t.keep.id, '3'],
		]);
		expect(await t.list()).toEqual([
			expect.objectContaining({
				name: 'Haferdrink',
				source: 'minStock',
				quantity: '5',
				product: { id: t.keep.id },
			}),
		]);
		expect(await t.list(second.id)).toEqual([]);
		expect(await prisma.shoppingSnooze.findMany()).toEqual([
			{ spaceId: second.id, productId: t.keep.id },
		]);
	});

	it('adds the stock up for the minimum', async () => {
		const t = await setup();
		await t.book('receive', t.drop.id, '4');
		await t.book('receive', t.keep.id, '3');
		await t.set(t.keep.id, '5');
		expect(await t.list()).toHaveLength(1);
		await t.merge();
		expect(await t.list()).toEqual([]);
	});

	it('syncs a space that starts using the product while it waits', async () => {
		const t = await setup();
		const second = await t.space('Second');
		await t.book('receive', t.drop.id, '1');
		let merging: Promise<Merged> | undefined;
		await prisma.$transaction(async (tx) => {
			await lockCatalog(tx, t.ownerKey);
			merging = t.merge();
			// The merge has chosen its spaces and waits for the catalog.
			await new Promise((resolve) => setTimeout(resolve, 500));
			await tx.productSpaceSetting.create({
				data: {
					spaceId: second.id,
					productId: t.drop.id,
					minQuantity: 2,
				},
			});
		});
		await merging;
		expect(await t.list(second.id)).toMatchObject([
			{ source: 'minStock', quantity: '2', product: { id: t.keep.id } },
		]);
	});

	it('locks a space that starts using the product while it waits', async () => {
		const t = await setup();
		const second = await t.space('Second');
		await t.book('receive', t.drop.id, '1');
		const pause = () => new Promise((resolve) => setTimeout(resolve, 500));
		const merged = async () =>
			!!(
				await prisma.product.findUniqueOrThrow({
					where: { id: t.drop.id },
				})
			).deletedAt;
		let merging: Promise<Merged> | undefined;
		await prisma.$transaction(async (holder) => {
			await lockSpace(holder, second.id);
			await prisma.$transaction(async (tx) => {
				await lockCatalog(tx, t.ownerKey);
				merging = t.merge();
				await pause();
				// Without the check of the space, whose row is locked.
				await tx.$executeRaw`SET foreign_key_checks = 0`;
				await tx.productSpaceSetting.create({
					data: { spaceId: second.id, productId: t.drop.id },
				});
				await tx.$executeRaw`SET foreign_key_checks = 1`;
			});
			await pause();
			// The order of a booking: a merge that held the catalog while it
			// waits for the space would end in a deadlock here.
			await lockCatalog(holder, t.ownerKey);
			expect(await merged()).toBe(false);
		});
		await merging;
		expect(await merged()).toBe(true);
	});

	it('works with all modules off', async () => {
		const t = await setup();
		await t.book('receive', t.keep.id, '1');
		await t.book('receive', t.drop.id, '2');
		await t.set(t.drop.id, '9');
		await prisma.space.update({
			where: { id: t.s.id },
			data: { modules: [] },
		});
		await t.merge();
		expect(await t.stockOf(t.keep.id)).toBe('3');
		// The setting waits for the module to come back.
		expect(await prisma.productSpaceSetting.findMany()).toMatchObject([
			{ productId: t.keep.id },
		]);
	});

	it('does not deadlock with bookings and merges in parallel', async () => {
		const t = await setup();
		const second = await t.space('Second');
		const there = { spaceId: second.id, locationId: second.shelf };
		await t.set(t.drop.id, '100');
		await t.set(t.keep.id, '100', second.id);
		await t.book('receive', t.drop.id, '1', there);
		const work: Promise<Res>[] = [];
		for (let i = 0; i < 6; i++) {
			for (const id of [t.keep.id, t.drop.id]) {
				work.push(
					gql(t.owner, BOOK, {
						input: t.booking('receive', id, '1'),
					}),
					gql(t.owner, BOOK, {
						input: t.booking('receive', id, '1', there),
					}),
					gql(t.owner, ADD, {
						input: {
							id: uuidv7(),
							spaceId: i % 2 ? t.s.id : second.id,
							productId: id,
						},
					})
				);
			}
			if (i === 2) {
				work.push(
					gql(t.owner, MERGE, t.pair),
					gql(t.owner, MERGE, {
						...t.pair,
						keepId: t.drop.id,
						dropId: t.keep.id,
					})
				);
			}
		}
		const results = await Promise.all(work);
		// Of the two opposite merges one finds its product gone.
		expect(results.map(errorOf).filter(Boolean)).toEqual(['NOT_FOUND']);
		const live = await prisma.product.findMany({
			where: { deletedAt: null },
		});
		expect(live).toHaveLength(1);
		const dead = live[0]!.id === t.keep.id ? t.drop.id : t.keep.id;
		expect(await t.stockOf(live[0]!.id)).toBe('25');
		const left = { where: { productId: dead } };
		expect(await prisma.movement.count(left)).toBe(0);
		expect(await prisma.shoppingItem.count(left)).toBe(0);
		expect(await prisma.productSpaceSetting.count(left)).toBe(0);
	});
});

describe('late requests on a merged product', () => {
	it('book on the kept one, also through a chain, and once', async () => {
		const t = await setup();
		await t.book('receive', t.keep.id, '5');
		const { stockItems } = await t.book('receive', t.drop.id, '4');
		const row = stockItems[0]!.id;
		const early = t.booking('consume', t.drop.id, '1', {
			stockItemId: row,
		});
		await ok(t.owner, BOOK, { input: early });
		await t.merge(); // 5 + 3
		const last = await t.product('Hafer');
		await t.book('receive', last.id, '10');
		await t.merge({ ...t.pair, keepId: last.id, dropId: t.keep.id }); // 18

		// The retry of a booking from before both merges.
		const again = await ok<Booked>(t.owner, BOOK, { input: early });
		expect(again.movement.product.id).toBe(last.id);
		expect(await t.stockOf(last.id)).toBe('18');

		// Without and with its old row, which is part of the kept one now.
		const late = t.booking('consume', t.drop.id, '2', { stockItemId: row });
		for (let i = 0; i < 2; i++) await ok(t.owner, BOOK, { input: late });
		await t.book('consume', t.drop.id, '1');
		expect(await t.stockOf(last.id)).toBe('15');
		expect(
			errorOf(
				await gql(t.owner, BOOK, { input: { ...late, quantity: '3' } })
			)
		).toBe('VALIDATION');

		// 3 - 2 = 1 is left of the old row: counting 2 there adds one, marking
		// it empty takes only its share.
		const count = await t.book('adjust', t.drop.id, '2', {
			stockItemId: row,
		});
		expect(count.movement.quantity).toBe('1');
		expect(await t.stockOf(last.id)).toBe('16');
		await t.book('empty', t.drop.id, undefined, { stockItemId: row });
		expect(await t.stockOf(last.id)).toBe('14');
	});

	it.each(['empty', 'adjust'])(
		'%s takes no more than the kept row still has, once',
		async (type) => {
			const t = await setup();
			for (const [left, taken] of [
				['0', '0'],
				['1', '-1'],
			] as const) {
				const old = await t.product(`Old ${left}`);
				const { stockItems } = await t.book('receive', t.keep.id, '5');
				const joined = await t.book('receive', old.id, '3');
				await t.merge({ ...t.pair, dropId: old.id });
				// Someone counts the kept row before the phone is back online.
				await t.book('adjust', t.keep.id, left, {
					stockItemId: stockItems[0]!.id,
				});
				const input = t.booking(
					type,
					old.id,
					type === 'adjust' ? '0' : undefined,
					{ stockItemId: joined.stockItems[0]!.id }
				);
				for (let i = 0; i < 2; i++) {
					const { movement } = await ok<Booked>(t.owner, BOOK, {
						input,
					});
					expect(movement.quantity).toBe(taken);
				}
				expect(
					await prisma.stockItem.findMany({
						where: { productId: t.keep.id },
					})
				).toMatchObject([{ needsReview: false }]);
				expect(await t.stockOf(t.keep.id)).toBe('0');
			}
		}
	);

	it('book for a guest too', async () => {
		const t = await setup();
		const member = await t.guest('member');
		const { stockItems } = await t.book('receive', t.drop.id, '4');
		await t.merge();
		const { movement } = await ok<Booked>(member, BOOK, {
			input: t.booking('consume', t.drop.id, '1', {
				stockItemId: stockItems[0]!.id,
			}),
		});
		expect(movement.product.id).toBe(t.keep.id);
		expect(await t.stockOf(t.keep.id)).toBe('3');
	});

	it('reach the shopping list, almost empty and check-offs', async () => {
		const t = await setup();
		const key = { spaceId: t.s.id, productId: t.drop.id };
		const before = await ok<Line>(t.owner, ADD, {
			input: { id: uuidv7(), ...key },
		});
		const receive = {
			movementId: uuidv7(),
			locationId: t.s.shelf,
			quantity: '2',
		};
		const checked = { input: { id: before.id, receive } };
		await ok(t.owner, CHECK, checked);
		// An automatic line that went by itself.
		await t.set(t.drop.id, '5');
		const [auto] = await t.list();
		await t.book('receive', t.drop.id, '10');
		expect(await t.list()).toEqual([]);

		await t.merge();
		// The retry of the check-off from before the merge books once.
		await ok(t.owner, CHECK, checked);
		expect(await t.stockOf(t.keep.id)).toBe('12');
		await ok(t.owner, CHECK, {
			input: {
				id: auto!.id,
				receive: { ...receive, movementId: uuidv7(), quantity: '3' },
			},
		});
		expect(await t.stockOf(t.keep.id)).toBe('15');

		const input = { id: uuidv7(), ...key };
		for (let i = 0; i < 2; i++) {
			expect(await ok(t.owner, ADD, { input })).toEqual({
				id: input.id,
				name: 'Haferdrink',
				product: { id: t.keep.id },
			});
		}
		await ok(t.owner, REMOVE, { id: input.id });
		expect(await ok(t.owner, MARK, key)).toMatchObject({
			source: 'almostEmpty',
			product: { id: t.keep.id },
		});
	});

	it('wait for a running merge, then follow it', async () => {
		const t = await setup();
		await t.book('receive', t.drop.id, '1');
		const id = uuidv7();
		const results: Promise<Res>[] = [];
		await prisma.$transaction(async (tx) => {
			await lockCatalog(tx, t.ownerKey);
			// First in line for the space and the catalog.
			results.push(gql(t.owner, MERGE, t.pair));
			await new Promise((resolve) => setTimeout(resolve, 300));
			results.push(
				gql(t.owner, ADD, {
					input: { id, spaceId: t.s.id, productId: t.drop.id },
				}),
				gql(t.owner, BOOK, {
					input: t.booking('receive', t.drop.id, '1'),
				})
			);
			await new Promise((resolve) => setTimeout(resolve, 300));
		});
		const done = await Promise.all(results);
		expect(done.map(errorOf)).toEqual([undefined, undefined, undefined]);
		expect(await t.stockOf(t.keep.id)).toBe('2');
		expect(await t.list()).toMatchObject([
			{ id, product: { id: t.keep.id } },
		]);
	});

	it('do not edit or delete the kept product', async () => {
		const t = await setup();
		await t.merge();
		const vars = { spaceId: t.s.id, id: t.drop.id, revision: 1 };
		const edit = `mutation ($spaceId: ID!, $id: ID!, $revision: Int!) {
			updateProduct(spaceId: $spaceId, id: $id, input: { name: "Old", revision: $revision }) { id }
		}`;
		const del = `mutation ($spaceId: ID!, $id: ID!, $revision: Int!) {
			deleteProduct(spaceId: $spaceId, id: $id, revision: $revision)
		}`;
		for (const query of [edit, del]) {
			expect(errorOf(await gql(t.owner, query, vars))).toBe('NOT_FOUND');
		}
	});
});

it('changes tell a guest what was merged', async () => {
	const t = await setup();
	const viewer = await t.guest('viewer');
	await t.book('receive', t.keep.id, '1');
	const joined = await t.book('receive', t.drop.id, '1');
	const moved = await t.book('receive', t.drop.id, '2', {
		expiresOn: '2099-02-01',
	});
	await t.set(t.drop.id, '2');
	type Changes = {
		cursor: string;
		products: { id: string }[];
		deletedProductIds: string[];
		movements: { id: string; product: { id: string } }[];
		stockItems: { id: string; quantity: string; product: object }[];
		settings: { productId: string }[];
	};
	const { cursor } = await ok<Changes>(viewer, CHANGES, { spaceId: t.s.id });
	// Only what comes through the merge, not the margin of the cursor.
	const since = Buffer.from(
		JSON.stringify({
			...(JSON.parse(
				Buffer.from(cursor, 'base64url').toString()
			) as object),
			t: new Date().toISOString(),
		})
	).toString('base64url');
	await t.merge();
	const after = await ok<Changes>(viewer, CHANGES, {
		spaceId: t.s.id,
		since,
	});
	expect(after.deletedProductIds).toEqual([t.drop.id]);
	expect(after.products).toEqual([{ id: t.keep.id }]);
	expect(after.movements).toEqual(
		[joined, moved].map((b) => ({
			id: b.movement.id,
			product: { id: t.keep.id },
		}))
	);
	expect(after.settings).toMatchObject([{ productId: t.keep.id }]);
	expect(after.stockItems).toHaveLength(3);
	expect(after.stockItems).toEqual(
		expect.arrayContaining([
			expect.objectContaining({
				id: joined.stockItems[0]!.id,
				quantity: '0',
			}),
			expect.objectContaining({
				quantity: '2',
				product: { id: t.keep.id },
			}),
		])
	);
});

const BULK = `mutation ($spaceId: ID!, $ids: [ID!]!, $input: UpdateProductsInput!) {
	updateProducts(spaceId: $spaceId, ids: $ids, input: $input) { id category tags manufacturer revision }
}`;

describe('bulk edit', () => {
	it('sets what is filled in, for all or none', async () => {
		const t = await setup();
		await prisma.product.update({
			where: { id: t.keep.id },
			data: { tags: ['Bio'], category: 'Alt' },
		});
		const ids = [t.keep.id, t.drop.id];
		const run = (input: object, list = ids) =>
			gql(t.owner, BULK, { spaceId: t.s.id, ids: list, input });
		const res = await run({
			category: ' Getränke ',
			addTags: ['Bio', 'Neu', ' '],
			manufacturer: '',
		});
		expect(res.data!.updateProducts).toEqual([
			{
				id: t.keep.id,
				category: 'Getränke',
				tags: ['Bio', 'Neu'],
				manufacturer: null,
				revision: 2,
			},
			{
				id: t.drop.id,
				category: 'Getränke',
				tags: ['Bio', 'Neu'],
				manufacturer: 'Hof',
				revision: 2,
			},
		]);
		const found = await prisma.product.findMany({
			where: { searchText: { contains: 'getränke\nhof\nbio\nneu' } },
		});
		expect(found.map((p) => p.id)).toEqual([t.drop.id]);

		// A retry adds nothing twice.
		const again = await run({ category: 'Getränke', addTags: ['Neu'] });
		expect(again.data!.updateProducts).toMatchObject([
			{ tags: ['Bio', 'Neu'] },
			{ tags: ['Bio', 'Neu'] },
		]);
		const many = Array.from({ length: 99 }, (_, i) => `t${i}`);
		expect(errorOf(await run({ addTags: many }))).toBe('VALIDATION');

		expect(errorOf(await run({ category: ' ', addTags: [] }))).toBe(
			'VALIDATION'
		);
		expect(errorOf(await run({ category: 'x' }, []))).toBe('VALIDATION');
		expect(
			errorOf(
				await run(
					{ category: 'x' },
					Array.from({ length: 201 }, () => randomUUID())
				)
			)
		).toBe('VALIDATION');
		const other = await signUpAndSignIn(app, { email: 'o@example.com' });
		const foreign = await prisma.product.create({
			data: { ownerUserId: other.userId, name: 'X', searchText: 'x' },
		});
		expect(
			errorOf(await run({ category: 'x' }, [...ids, foreign.id]))
		).toBe('VALIDATION PRODUCT_GONE');
		expect(await prisma.product.count({ where: { category: 'x' } })).toBe(
			0
		);
	});

	it('loses no tag when two run at once', async () => {
		const t = await setup();
		const res = await Promise.all(
			['a', 'b', 'c', 'd'].map((tag) =>
				gql(t.owner, BULK, {
					spaceId: t.s.id,
					ids: [t.keep.id, t.drop.id],
					input: { addTags: [tag] },
				})
			)
		);
		expect(res.map(errorOf).filter(Boolean)).toEqual([]);
		for (const p of await prisma.product.findMany())
			expect([...(p.tags as string[])].sort()).toEqual([
				'a',
				'b',
				'c',
				'd',
			]);
	});
});

const MOVE = `mutation ($input: MoveStockInput!) { moveStock(input: $input) {
	movements { id type quantity expiresOn fromLocation { id } toLocation { id } } skippedStockItemIds
} }`;

describe('moving several rows', () => {
	it('moves whole rows once and reports what it skipped', async () => {
		const t = await setup();
		const { id: cellar } = await prisma.location.create({
			data: { spaceId: t.s.id, name: 'Cellar', type: 'shelf' },
		});
		const row = async (...args: Parameters<typeof t.booking>) =>
			(await t.book(...args)).stockItems[0]!.id;
		const a = await row('receive', t.keep.id, '4');
		const negative = await row('consume', t.drop.id, '1');
		const there = await row('receive', t.drop.id, '7', {
			locationId: cellar,
		});
		const opened = await prisma.stockItem.create({
			data: {
				spaceId: t.s.id,
				productId: t.keep.id,
				locationId: t.s.shelf,
				quantity: 2,
				expiresOn: new Date('2099-01-05'),
				openedOn: new Date('2026-12-20'),
			},
		});
		const item = (stockItemId: string) => ({
			movementId: uuidv7(),
			stockItemId,
		});
		const items = [a, negative, there, opened.id].map(item);
		const input = { spaceId: t.s.id, toLocationId: cellar, items };
		const first = await ok<{ movements: object[] }>(t.owner, MOVE, {
			input,
		});
		expect(first).toEqual({
			movements: [
				expect.objectContaining({
					id: items[0]!.movementId,
					type: 'move',
					quantity: '4',
				}),
				expect.objectContaining({
					id: items[3]!.movementId,
					quantity: '2',
					expiresOn: '2099-01-05',
					fromLocation: { id: t.s.shelf },
					toLocation: { id: cellar },
				}),
			],
			skippedStockItemIds: [negative, there],
		});
		expect(
			await prisma.stockItem.findFirst({
				where: { locationId: cellar, openedOn: opened.openedOn },
			})
		).toMatchObject({ productId: t.keep.id });
		// The retry answers the same although the rows have stock again.
		await t.book('receive', t.keep.id, '9');
		await t.book('receive', t.drop.id, '5');
		expect(await ok(t.owner, MOVE, { input })).toEqual(first);
		expect(await prisma.movement.count({ where: { type: 'move' } })).toBe(
			2
		);

		// All or none; another payload for a known id is refused.
		const bad = async (change: object) =>
			expect(
				errorOf(
					await gql(t.owner, MOVE, { input: { ...input, ...change } })
				)
			).toBe('VALIDATION');
		await bad({ items: [item(a), item(randomUUID())] });
		const second = await t.space('Second');
		const foreign = await t.book('receive', t.keep.id, '1', {
			spaceId: second.id,
			locationId: second.shelf,
		});
		await bad({ items: [item(a), item(foreign.stockItems[0]!.id)] });
		await bad({ items: [] });
		await bad({ items: [item(a), item(a)] });
		await bad({ toLocationId: t.s.shelf });
		await bad({ items: [item(a)], toLocationId: randomUUID() });
		expect(await prisma.movement.count({ where: { type: 'move' } })).toBe(
			2
		);
	});

	it('leaves the automatic shopping line alone', async () => {
		const t = await setup();
		const { id: cellar } = await prisma.location.create({
			data: { spaceId: t.s.id, name: 'Cellar', type: 'shelf' },
		});
		const { stockItems } = await t.book('receive', t.keep.id, '2');
		await t.set(t.keep.id, '5');
		const before = await t.list();
		expect(before).toHaveLength(1);
		await ok(t.owner, MOVE, {
			input: {
				spaceId: t.s.id,
				toLocationId: cellar,
				items: [
					{ movementId: uuidv7(), stockItemId: stockItems[0]!.id },
				],
			},
		});
		expect(await t.list()).toEqual(before);
	});

	it('moves only the share of a row that a merge joined', async () => {
		const t = await setup();
		const { id: cellar } = await prisma.location.create({
			data: { spaceId: t.s.id, name: 'Cellar', type: 'shelf' },
		});
		await t.book('receive', t.keep.id, '5');
		const { stockItems } = await t.book('receive', t.drop.id, '3');
		await t.merge();
		await ok(t.owner, MOVE, {
			input: {
				spaceId: t.s.id,
				toLocationId: cellar,
				items: [
					{ movementId: uuidv7(), stockItemId: stockItems[0]!.id },
				],
			},
		});
		expect(
			await prisma.stockItem.findFirst({ where: { locationId: cellar } })
		).toMatchObject({ productId: t.keep.id });
		expect(await t.stockOf(t.keep.id)).toBe('8');
		const left = await prisma.stockItem.findFirstOrThrow({
			where: { locationId: t.s.shelf, productId: t.keep.id },
		});
		expect(left.quantity.toString()).toBe('5');
	});
});

it('decides by role', async () => {
	const t = await setup();
	const { stockItems } = await t.book('receive', t.keep.id, '1');
	const users = {
		viewer: await t.guest('viewer'),
		member: await t.guest('member'),
		stranger: await signUpAndSignIn(app, { email: 's@example.com' }),
		manager: await t.guest('manager'),
	};
	const { id: cellar } = await prisma.location.create({
		data: { spaceId: t.s.id, name: 'Cellar', type: 'shelf' },
	});
	const LINK = `mutation ($spaceId: ID!, $id: ID!, $input: LinkProductInput!) {
		linkProductToWcpd(spaceId: $spaceId, id: $id, input: $input) { id }
	}`;
	const link = {
		spaceId: t.s.id,
		id: t.keep.id,
		input: { gtin: '4006381333931', wcpdProductId: 'w' },
	};
	const bulk = {
		spaceId: t.s.id,
		ids: [t.keep.id],
		input: { category: 'A' },
	};
	const move = () => ({
		input: {
			spaceId: t.s.id,
			toLocationId: cellar,
			items: [{ movementId: uuidv7(), stockItemId: stockItems[0]!.id }],
		},
	});
	const seen: Record<string, unknown[]> = {};
	for (const [role, user] of Object.entries(users)) {
		seen[role] = [];
		for (const [query, vars] of [
			[MOVE, move()],
			[BULK, bulk],
			[PREVIEW, t.pair],
			[LINK, link],
			[MERGE, t.pair],
		] as const) {
			seen[role].push(errorOf(await gql(user, query, vars)));
		}
	}
	const no = 'A-FORBIDDEN';
	expect(seen).toEqual({
		viewer: [no, no, no, no, no],
		member: [undefined, no, no, no, no],
		stranger: Array(5).fill('NOT_FOUND'),
		// Without a WCPD there is nothing to link to.
		manager: [
			undefined,
			undefined,
			undefined,
			'VALIDATION WCPD_GONE',
			undefined,
		],
	});
});

it('exports do not name a merged product', async () => {
	const t = await setup();
	await t.book('receive', t.keep.id, '1');
	await t.book('receive', t.drop.id, '2');
	await t.merge();
	for (const kind of ['products', 'stock', 'movements'] as const) {
		const csv = await exportCsv({
			spaceId: t.s.id,
			kind,
			locale: 'en',
			productWhere: { ownerUserId: t.owner.userId },
			spaceIds: [t.s.id],
			prices: false,
			values: false,
		});
		const text = (await csv.toArray()).join('');
		expect(text).toContain('Haferdrink');
		expect(text).not.toContain('Hafermilch');
	}
});
