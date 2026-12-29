import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import prisma from '../src/database.js';
import type { Prisma } from '../src/generated/prisma/client.js';
import { buildServer } from '../src/server.js';
import { lockSpace } from '../src/services/SpaceService.js';
import { resetDb } from './helpers/db.js';
import { signUpAndSignIn } from './helpers/session.js';

const app = buildServer();

type Res = {
	data?: {
		createLocation: {
			id: string;
			revision: number;
			path: { id: string }[];
		};
		moveLocation: { parent: { id: string }; revision: number };
		locations: { id: string; children: { id: string }[] }[];
		deleteLocation: boolean;
	};
	errors?: {
		extensions: { code: string; reason?: string; current?: unknown };
	}[];
};

async function gql(
	auth: { token: string },
	query: string,
	variables: Record<string, unknown> = {}
) {
	const res = await app.inject({
		method: 'POST',
		url: '/graphql',
		headers: { authorization: `Bearer ${auth.token}` },
		payload: { query, variables },
	});
	return res.json<Res>();
}

const codeOf = (res: Res) => res.errors?.[0]?.extensions.code;

const FIELDS = 'id spaceId name type movable revision parent { id }';
const CREATE = `mutation ($input: CreateLocationInput!) {
	createLocation(input: $input) { ${FIELDS} path { id } }
}`;
const UPDATE = `mutation ($id: ID!, $input: UpdateLocationInput!) {
	updateLocation(id: $id, input: $input) { ${FIELDS} }
}`;
const DELETE = `mutation ($id: ID!, $revision: Int!) {
	deleteLocation(id: $id, revision: $revision)
}`;
const MOVE = `mutation ($input: MoveLocationInput!) {
	moveLocation(input: $input) { ${FIELDS} }
}`;
const LIST = `query ($spaceId: ID!) {
	locations(spaceId: $spaceId) { id name children { id } path { id } }
}`;

async function setup() {
	const alice = await signUpAndSignIn(app, { email: 'alice@example.com' });
	const space = await prisma.space.create({
		data: {
			ownerUserId: alice.userId,
			name: 'Home',
			mode: 'household',
			modules: [],
		},
	});
	return { alice, spaceId: space.id };
}

async function loc(
	auth: { token: string },
	input: Record<string, unknown>
): Promise<{ id: string; revision: number }> {
	const res = await gql(auth, CREATE, { input });
	expect(res.errors).toBeUndefined();
	return res.data!.createLocation;
}

async function grant(
	spaceId: string,
	email: string,
	role: 'viewer' | 'member'
) {
	const user = await signUpAndSignIn(app, { email });
	await prisma.spaceGrant.create({
		data: { spaceId, userId: user.userId, role },
	});
	return user;
}

describe('locations', () => {
	beforeEach(resetDb);

	it('create nested locations', async () => {
		const { alice, spaceId } = await setup();
		const kitchen = await loc(alice, {
			spaceId,
			name: 'Kitchen',
			type: 'room',
		});
		const fridge = await loc(alice, {
			spaceId,
			parentId: kitchen.id,
			name: 'Fridge',
			type: 'fridge',
		});
		const res = await gql(alice, CREATE, {
			input: {
				spaceId,
				parentId: fridge.id,
				name: 'Drawer',
				type: 'shelf',
			},
		});
		expect(res.data?.createLocation.path.map((p) => p.id)).toEqual([
			kitchen.id,
			fridge.id,
		]);
		const list = await gql(alice, LIST, { spaceId });
		expect(list.data?.locations).toHaveLength(3);
		const k = list.data?.locations.find((l) => l.id === kitchen.id);
		expect(k?.children).toEqual([{ id: fridge.id }]);
	});

	it('viewer can read but not create', async () => {
		const { alice, spaceId } = await setup();
		await loc(alice, { spaceId, name: 'Kitchen', type: 'room' });
		const bob = await grant(spaceId, 'bob@example.com', 'viewer');
		expect(
			(await gql(bob, LIST, { spaceId })).data?.locations
		).toHaveLength(1);
		const res = await gql(bob, CREATE, {
			input: { spaceId, name: 'X', type: 'room' },
		});
		expect(codeOf(res)).toBe('A-FORBIDDEN');
	});

	it('a stranger sees nothing', async () => {
		const { spaceId } = await setup();
		const eve = await signUpAndSignIn(app, { email: 'eve@example.com' });
		expect(codeOf(await gql(eve, LIST, { spaceId }))).toBe('NOT_FOUND');
	});

	it('member cannot rename but can move a movable container', async () => {
		const { alice, spaceId } = await setup();
		const room = await loc(alice, {
			spaceId,
			name: 'Garage',
			type: 'room',
		});
		const box = await loc(alice, {
			spaceId,
			name: 'Box',
			type: 'container',
			movable: true,
		});
		const bob = await grant(spaceId, 'bob@example.com', 'member');
		const rename = await gql(bob, UPDATE, {
			id: box.id,
			input: { name: 'Renamed', revision: 1 },
		});
		expect(codeOf(rename)).toBe('A-FORBIDDEN');
		const moved = await gql(bob, MOVE, {
			input: {
				id: box.id,
				movementId: randomUUID(),
				toParentId: room.id,
			},
		});
		expect(moved.errors).toBeUndefined();
		expect(moved.data?.moveLocation.parent.id).toBe(room.id);
		expect(moved.data?.moveLocation.revision).toBe(2);
	});

	it('moving a non-movable location is refused', async () => {
		const { alice, spaceId } = await setup();
		const a = await loc(alice, { spaceId, name: 'A', type: 'room' });
		const b = await loc(alice, { spaceId, name: 'B', type: 'room' });
		const res = await gql(alice, MOVE, {
			input: { id: a.id, movementId: randomUUID(), toParentId: b.id },
		});
		expect(codeOf(res)).toBe('VALIDATION');
	});

	it('moving a container into its own descendant is refused', async () => {
		const { alice, spaceId } = await setup();
		const outer = await loc(alice, {
			spaceId,
			name: 'Outer',
			type: 'container',
			movable: true,
		});
		const inner = await loc(alice, {
			spaceId,
			parentId: outer.id,
			name: 'Inner',
			type: 'container',
		});
		for (const to of [inner.id, outer.id]) {
			const res = await gql(alice, MOVE, {
				input: {
					id: outer.id,
					movementId: randomUUID(),
					toParentId: to,
				},
			});
			expect(codeOf(res)).toBe('VALIDATION');
		}
	});

	it('rejects a movementId that is no UUID', async () => {
		const { alice, spaceId } = await setup();
		const box = await loc(alice, {
			spaceId,
			name: 'Box',
			type: 'container',
			movable: true,
		});
		const res = await gql(alice, MOVE, {
			input: { id: box.id, movementId: 'nope' },
		});
		expect(codeOf(res)).toBe('VALIDATION');
	});

	it('stale revision gives CONFLICT with the current location', async () => {
		const { alice, spaceId } = await setup();
		const a = await loc(alice, { spaceId, name: 'A', type: 'room' });
		await gql(alice, UPDATE, {
			id: a.id,
			input: { name: 'B', revision: 1 },
		});
		const res = await gql(alice, UPDATE, {
			id: a.id,
			input: { name: 'C', revision: 1 },
		});
		expect(codeOf(res)).toBe('CONFLICT');
		expect(res.errors?.[0]?.extensions.current).toMatchObject({
			id: a.id,
			name: 'B',
			revision: 2,
		});
		const del = await gql(alice, DELETE, { id: a.id, revision: 1 });
		expect(codeOf(del)).toBe('CONFLICT');
	});

	it('parent from another space is refused', async () => {
		const { alice, spaceId } = await setup();
		const other = await prisma.space.create({
			data: {
				ownerUserId: (
					await prisma.user.findFirstOrThrow({
						where: { email: 'alice@example.com' },
					})
				).id,
				name: 'Other',
				mode: 'household',
				modules: [],
			},
		});
		const foreign = await loc(alice, {
			spaceId: other.id,
			name: 'F',
			type: 'room',
		});
		const res = await gql(alice, CREATE, {
			input: { spaceId, parentId: foreign.id, name: 'X', type: 'shelf' },
		});
		expect(codeOf(res)).toBe('VALIDATION');
	});

	it('delete soft-deletes the location and its descendants', async () => {
		const { alice, spaceId } = await setup();
		const a = await loc(alice, { spaceId, name: 'A', type: 'room' });
		await loc(alice, { spaceId, parentId: a.id, name: 'B', type: 'shelf' });
		const res = await gql(alice, DELETE, { id: a.id, revision: 1 });
		expect(res.data?.deleteLocation).toBe(true);
		expect((await gql(alice, LIST, { spaceId })).data?.locations).toEqual(
			[]
		);
		expect(
			await prisma.location.count({ where: { deletedAt: { not: null } } })
		).toBe(2);
	});

	it('delete refuses a location with stock in a descendant', async () => {
		const { alice, spaceId } = await setup();
		const a = await loc(alice, { spaceId, name: 'A', type: 'room' });
		const b = await loc(alice, {
			spaceId,
			parentId: a.id,
			name: 'B',
			type: 'shelf',
		});
		const book = async (type: string, quantity?: string) => {
			const res = await gql(
				alice,
				`mutation ($input: BookingInput!) {
					book(input: $input) { movement { product { id } } }
				}`,
				{
					input: {
						movementId: randomUUID(),
						spaceId,
						type,
						locationId: b.id,
						quantity,
						...(type === 'receive'
							? { productName: 'Milch' }
							: {
									productId: (
										await prisma.product.findFirstOrThrow()
									).id,
								}),
					},
				}
			);
			expect(res.errors).toBeUndefined();
		};
		await book('receive', '1');
		const refused = await gql(alice, DELETE, { id: a.id, revision: 1 });
		expect(codeOf(refused)).toBe('VALIDATION');
		expect(refused.errors?.[0]?.extensions.reason).toBe('HAS_STOCK');
		// An empty row is no stock.
		await book('empty');
		const res = await gql(alice, DELETE, { id: a.id, revision: 1 });
		expect(res.data?.deleteLocation).toBe(true);
	});

	/// Runs `start` while another transaction holds the space lock, which
	/// then calls `after` and commits.
	async function underLock<T>(
		spaceId: string,
		start: () => Promise<T>,
		after: (tx: Prisma.TransactionClient) => Promise<unknown>
	) {
		let started!: Promise<T>;
		await prisma.$transaction(async (tx) => {
			await lockSpace(tx, spaceId);
			started = start();
			await new Promise((r) => setTimeout(r, 300));
			await after(tx);
		});
		return started;
	}

	it('a location created while its parent is deleted is refused', async () => {
		const { alice, spaceId } = await setup();
		const a = await loc(alice, { spaceId, name: 'A', type: 'room' });
		const res = await underLock(
			spaceId,
			() =>
				gql(alice, CREATE, {
					input: {
						spaceId,
						parentId: a.id,
						name: 'B',
						type: 'shelf',
					},
				}),
			(tx) =>
				tx.location.update({
					where: { id: a.id },
					data: { deletedAt: new Date() },
				})
		);
		expect(codeOf(res)).toBe('VALIDATION');
		expect(
			await prisma.location.count({ where: { deletedAt: null } })
		).toBe(0);
	});

	it('deleting a space waits for the space lock', async () => {
		const { alice, spaceId } = await setup();
		const a = await loc(alice, { spaceId, name: 'A', type: 'room' });
		const b = await loc(alice, {
			spaceId,
			parentId: a.id,
			name: 'B',
			type: 'shelf',
		});
		const res = await underLock(
			spaceId,
			() =>
				gql(alice, 'mutation ($id: ID!) { deleteSpace(id: $id) }', {
					id: spaceId,
				}),
			// Like a booking: location rows after the space lock.
			(tx) =>
				tx.location.update({ where: { id: b.id }, data: { name: 'C' } })
		);
		expect(res.errors).toBeUndefined();
		expect(await prisma.space.count()).toBe(0);
	});

	it('a photo is removed with fileId null; viewers cannot', async () => {
		const { alice, spaceId } = await setup();
		const room = await loc(alice, { spaceId, name: 'Room', type: 'room' });
		await prisma.location.update({
			where: { id: room.id },
			data: { imageFileId: 'photo' },
		});
		const clear = `mutation ($id: ID!) {
			setLocationImage(id: $id, fileId: null) { imageUrl revision }
		}`;
		const bob = await grant(spaceId, 'bob@example.com', 'viewer');
		expect(codeOf(await gql(bob, clear, { id: room.id }))).toBe(
			'A-FORBIDDEN'
		);
		const carol = await grant(spaceId, 'carol@example.com', 'member');
		expect(codeOf(await gql(carol, clear, { id: room.id }))).toBe(
			'A-FORBIDDEN'
		);
		const eve = await signUpAndSignIn(app, { email: 'eve@example.com' });
		expect(codeOf(await gql(eve, clear, { id: room.id }))).toBe(
			'NOT_FOUND'
		);
		// An empty id is a file that does not exist, not "no photo".
		const empty = `mutation ($id: ID!) {
			setLocationImage(id: $id, fileId: "") { revision }
		}`;
		expect(codeOf(await gql(alice, empty, { id: room.id }))).toBe(
			'NOT_FOUND'
		);
		const res = await gql(alice, clear, { id: room.id });
		expect(res.errors).toBeUndefined();
		expect(res.data).toEqual({
			setLocationImage: { imageUrl: null, revision: room.revision + 1 },
		});
		const row = await prisma.location.findUniqueOrThrow({
			where: { id: room.id },
		});
		expect(row.imageFileId).toBeNull();
	});
});
