import { beforeEach, describe, expect, it } from 'vitest';
import prisma from '../src/database.js';
import type { Prisma } from '../src/generated/prisma/client.js';
import { buildServer } from '../src/server.js';
import { lockSpace } from '../src/services/SpaceService.js';
import { signUp, tokenOf } from './helpers/auth.js';
import { resetDb } from './helpers/db.js';
import { signUpAndSignIn } from './helpers/session.js';

const app = buildServer();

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
	return res.json<{
		data?: Record<string, unknown>;
		errors?: { extensions: { code: string } }[];
	}>();
}

const codeOf = (res: { errors?: { extensions: { code: string } }[] }) =>
	res.errors?.[0]?.extensions.code;

const SPACE_FIELDS =
	'id name mode modules timezone myRole owner { kind id name }';

const CREATE = `mutation ($input: CreateSpaceInput!) {
	createSpace(input: $input) { ${SPACE_FIELDS} }
}`;

const SHARE = `mutation ($spaceId: ID!, $input: ShareSpaceInput!) {
	shareSpace(spaceId: $spaceId, input: $input) {
		grant { id role user { id email } team { id } }
		invite { id email role link }
	}
}`;

async function createSpace(
	auth: { token: string },
	input: Record<string, unknown>
) {
	const res = await gql(auth, CREATE, { input });
	expect(res.errors).toBeUndefined();
	return res.data?.createSpace as { id: string };
}

/// An organization with the given members (`userId → role`).
async function orgWith(id: string, members: Record<string, string>) {
	await prisma.organization.create({
		data: { id, name: `Org ${id}`, slug: id, createdAt: new Date() },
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
}

describe('spaces', () => {
	beforeEach(resetDb);

	it('create private space with default modules', async () => {
		const alice = await signUpAndSignIn(app, {
			email: 'alice@example.com',
		});
		const res = await gql(alice, CREATE, {
			input: { name: 'Home', mode: 'household' },
		});
		expect(res.data?.createSpace).toMatchObject({
			name: 'Home',
			mode: 'household',
			modules: ['expiry', 'shopping'],
			timezone: 'Europe/Berlin',
			myRole: 'manager',
			owner: {
				kind: 'user',
				id: alice.userId,
				name: 'alice@example.com',
			},
		});
		const shop = await gql(alice, CREATE, {
			input: { name: 'Shop', mode: 'business' },
		});
		expect(
			(shop.data?.createSpace as { modules: string[] }).modules
		).toEqual(['shopping', 'minStock', 'units', 'inventory']);
	});

	it('create org space requires org admin', async () => {
		const alice = await signUpAndSignIn(app, {
			email: 'alice@example.com',
		});
		const bob = await signUpAndSignIn(app, { email: 'bob@example.com' });
		await orgWith('o1', {
			[alice.userId]: 'admin',
			[bob.userId]: 'member',
		});
		const refused = await gql(bob, CREATE, {
			input: { name: 'Store', mode: 'business', organizationId: 'o1' },
		});
		expect(codeOf(refused)).toBe('A-FORBIDDEN');
		const created = await gql(alice, CREATE, {
			input: { name: 'Store', mode: 'business', organizationId: 'o1' },
		});
		expect(created.data?.createSpace).toMatchObject({
			myRole: 'manager',
			owner: { kind: 'organization', id: 'o1', name: 'Org o1' },
		});
	});

	it('spaces lists own and shared, not foreign', async () => {
		const alice = await signUpAndSignIn(app, {
			email: 'alice@example.com',
		});
		const bob = await signUpAndSignIn(app, { email: 'bob@example.com' });
		const own = await createSpace(alice, {
			name: 'Alice home',
			mode: 'household',
		});
		const shared = await createSpace(bob, {
			name: 'Bob home',
			mode: 'household',
		});
		await createSpace(bob, { name: 'Bob cellar', mode: 'household' });
		await gql(bob, SHARE, {
			spaceId: shared.id,
			input: { email: 'alice@example.com', role: 'viewer' },
		});
		const res = await gql(alice, '{ spaces { id name myRole } }');
		expect(res.data?.spaces).toEqual([
			{ id: own.id, name: 'Alice home', myRole: 'manager' },
			{ id: shared.id, name: 'Bob home', myRole: 'viewer' },
		]);
	});

	it('org member without grant does not see the org space in spaces nor via space(id)', async () => {
		const alice = await signUpAndSignIn(app, {
			email: 'alice@example.com',
		});
		const bob = await signUpAndSignIn(app, { email: 'bob@example.com' });
		await orgWith('o1', {
			[alice.userId]: 'owner',
			[bob.userId]: 'member',
		});
		const store = await createSpace(alice, {
			name: 'Store',
			mode: 'business',
			organizationId: 'o1',
		});
		const ofOrg = await gql(
			alice,
			'{ spaces(organizationId: "o1") { id } }'
		);
		expect(ofOrg.data?.spaces).toEqual([{ id: store.id }]);
		const list = await gql(bob, '{ spaces(organizationId: "o1") { id } }');
		expect(list.data?.spaces).toEqual([]);
		const mine = await gql(bob, '{ spaces { id } }');
		expect(mine.data?.spaces).toEqual([]);
		const one = await gql(
			bob,
			'query ($id: ID!) { space(id: $id) { id } }',
			{
				id: store.id,
			}
		);
		expect(one.errors).toBeUndefined();
		expect(one.data?.space).toBeNull();
		const grants = await gql(
			bob,
			'query ($id: ID!) { spaceGrants(spaceId: $id) { id } }',
			{ id: store.id }
		);
		expect(codeOf(grants)).toBe('NOT_FOUND');
	});

	it('viewer cannot update', async () => {
		const alice = await signUpAndSignIn(app, {
			email: 'alice@example.com',
		});
		const bob = await signUpAndSignIn(app, { email: 'bob@example.com' });
		const home = await createSpace(alice, {
			name: 'Home',
			mode: 'household',
		});
		await gql(alice, SHARE, {
			spaceId: home.id,
			input: { email: 'bob@example.com', role: 'viewer' },
		});
		const update = `mutation ($id: ID!, $input: UpdateSpaceInput!) {
			updateSpace(id: $id, input: $input) { name modules timezone }
		}`;
		const refused = await gql(bob, update, {
			id: home.id,
			input: { name: 'Mine' },
		});
		expect(codeOf(refused)).toBe('A-FORBIDDEN');
		const ok = await gql(alice, update, {
			id: home.id,
			input: { name: 'Flat', modules: ['shopping'], timezone: 'UTC' },
		});
		expect(ok.data?.updateSpace).toEqual({
			name: 'Flat',
			modules: ['shopping'],
			timezone: 'UTC',
		});
	});

	it('share with existing user creates a grant', async () => {
		const alice = await signUpAndSignIn(app, {
			email: 'alice@example.com',
		});
		const bob = await signUpAndSignIn(app, { email: 'bob@example.com' });
		const home = await createSpace(alice, {
			name: 'Home',
			mode: 'household',
		});
		const res = await gql(alice, SHARE, {
			spaceId: home.id,
			input: { email: 'Bob@Example.com', role: 'member' },
		});
		expect(res.data?.shareSpace).toMatchObject({
			grant: {
				role: 'member',
				user: { id: bob.userId, email: 'bob@example.com' },
				team: null,
			},
			invite: null,
		});
		const role = await gql(
			bob,
			'query ($id: ID!) { space(id: $id) { myRole } }',
			{ id: home.id }
		);
		expect(role.data?.space).toEqual({ myRole: 'member' });
		const grants = await gql(
			bob,
			'query ($id: ID!) { spaceGrants(spaceId: $id) { role user { email } } }',
			{ id: home.id }
		);
		expect(grants.data?.spaceGrants).toEqual([
			{ role: 'member', user: { email: 'bob@example.com' } },
		]);
	});

	it('share with unknown email creates an invite whose token allows sign-up and becomes a grant', async () => {
		const alice = await signUpAndSignIn(app, {
			email: 'alice@example.com',
		});
		const home = await createSpace(alice, {
			name: 'Home',
			mode: 'household',
		});
		const res = await gql(alice, SHARE, {
			spaceId: home.id,
			input: { email: 'dave@example.com', role: 'member' },
		});
		const invite = (
			res.data?.shareSpace as {
				invite: { email: string; role: string; link: string };
			}
		).invite;
		expect(invite).toMatchObject({
			email: 'dave@example.com',
			role: 'member',
		});
		const listed = await gql(
			alice,
			'query ($id: ID!) { spaceInvites(spaceId: $id) { email role link } }',
			{ id: home.id }
		);
		expect(listed.data?.spaceInvites).toEqual([
			{ email: 'dave@example.com', role: 'member', link: null },
		]);

		const token = tokenOf(invite.link, 'invite');
		const created = await signUp(app, 'dave@example.com', {
			inviteToken: token,
		});
		expect(created.statusCode).toBe(200);
		const daveId = created.json<{ user: { id: string } }>().user.id;
		const grant = await prisma.spaceGrant.findFirstOrThrow({
			where: { spaceId: home.id, userId: daveId },
		});
		expect(grant.role).toBe('member');
		const used = await prisma.spaceInvite.findFirstOrThrow({});
		expect(used.usedAt).not.toBeNull();
		// Single use.
		const again = await signUp(app, 'eve@example.com', {
			inviteToken: token,
		});
		expect(again.statusCode).toBe(403);
	});

	it('space invite cannot be used with another e-mail', async () => {
		const alice = await signUpAndSignIn(app, {
			email: 'alice@example.com',
		});
		const home = await createSpace(alice, {
			name: 'Home',
			mode: 'household',
		});
		const res = await gql(alice, SHARE, {
			spaceId: home.id,
			input: { email: 'dave@example.com', role: 'manager' },
		});
		const inviteToken = tokenOf(
			(res.data?.shareSpace as { invite: { link: string } }).invite.link,
			'invite'
		);
		const other = await signUp(app, 'mallory@example.com', { inviteToken });
		expect(other.statusCode).toBe(403);
		expect(other.json()).toMatchObject({ code: 'A-REG' });
		expect(await prisma.spaceGrant.count()).toBe(0);
		expect(
			(await prisma.spaceInvite.findFirstOrThrow({})).usedAt
		).toBeNull();
		const right = await signUp(app, 'Dave@Example.com', { inviteToken });
		expect(right.statusCode).toBe(200);
		expect(await prisma.spaceGrant.count()).toBe(1);
	});

	it('share with a team of another org is refused', async () => {
		const alice = await signUpAndSignIn(app, {
			email: 'alice@example.com',
		});
		await orgWith('o1', { [alice.userId]: 'owner' });
		await orgWith('o2', { [alice.userId]: 'owner' });
		for (const [id, organizationId] of [
			['t1', 'o1'],
			['t2', 'o2'],
		] as const) {
			await prisma.team.create({
				data: { id, name: id, organizationId, createdAt: new Date() },
			});
		}
		const store = await createSpace(alice, {
			name: 'Store',
			mode: 'business',
			organizationId: 'o1',
		});
		const refused = await gql(alice, SHARE, {
			spaceId: store.id,
			input: { teamId: 't2', role: 'member' },
		});
		expect(codeOf(refused)).toBe('VALIDATION');
		const home = await createSpace(alice, {
			name: 'Home',
			mode: 'household',
		});
		const privateRefused = await gql(alice, SHARE, {
			spaceId: home.id,
			input: { teamId: 't1', role: 'member' },
		});
		expect(codeOf(privateRefused)).toBe('VALIDATION');
		const ok = await gql(alice, SHARE, {
			spaceId: store.id,
			input: { teamId: 't1', role: 'member' },
		});
		expect(ok.data?.shareSpace).toMatchObject({
			grant: { role: 'member', team: { id: 't1' }, user: null },
		});
	});

	it('org space cannot be shared with a non-member', async () => {
		const alice = await signUpAndSignIn(app, {
			email: 'alice@example.com',
		});
		const bob = await signUpAndSignIn(app, { email: 'bob@example.com' });
		await orgWith('o1', { [alice.userId]: 'owner' });
		const store = await createSpace(alice, {
			name: 'Store',
			mode: 'business',
			organizationId: 'o1',
		});
		for (const email of ['bob@example.com', 'nobody@example.com']) {
			const refused = await gql(alice, SHARE, {
				spaceId: store.id,
				input: { email, role: 'member' },
			});
			expect(codeOf(refused), email).toBe('VALIDATION');
		}
		expect(await prisma.spaceGrant.count()).toBe(0);
		expect(await prisma.spaceInvite.count()).toBe(0);
		await prisma.member.create({
			data: {
				id: 'o1-bob',
				organizationId: 'o1',
				userId: bob.userId,
				role: 'member',
				createdAt: new Date(),
			},
		});
		const ok = await gql(alice, SHARE, {
			spaceId: store.id,
			input: { email: 'bob@example.com', role: 'member' },
		});
		expect(ok.data?.shareSpace).toMatchObject({
			grant: { role: 'member', user: { id: bob.userId } },
		});
	});

	it('delete space removes grants and invites and old invite token grants nothing', async () => {
		const alice = await signUpAndSignIn(app, {
			email: 'alice@example.com',
		});
		const bob = await signUpAndSignIn(app, { email: 'bob@example.com' });
		const home = await createSpace(alice, {
			name: 'Home',
			mode: 'household',
		});
		await gql(alice, SHARE, {
			spaceId: home.id,
			input: { email: 'bob@example.com', role: 'manager' },
		});
		const shared = await gql(alice, SHARE, {
			spaceId: home.id,
			input: { email: 'dave@example.com', role: 'member' },
		});
		const link = (shared.data?.shareSpace as { invite: { link: string } })
			.invite.link;
		const deleteSpace = 'mutation ($id: ID!) { deleteSpace(id: $id) }';
		// A manager by grant may not delete the owner's private space.
		const refused = await gql(bob, deleteSpace, { id: home.id });
		expect(codeOf(refused)).toBe('A-FORBIDDEN');
		const res = await gql(alice, deleteSpace, { id: home.id });
		expect(res.data?.deleteSpace).toBe(true);
		expect(await prisma.spaceGrant.count()).toBe(0);
		expect(await prisma.spaceInvite.count()).toBe(0);
		const signUpRes = await signUp(app, 'dave@example.com', {
			inviteToken: tokenOf(link, 'invite'),
		});
		expect(signUpRes.statusCode).toBe(403);
		expect(await prisma.spaceGrant.count()).toBe(0);
	});

	it('manager changes and revokes grants and invites, others cannot', async () => {
		const alice = await signUpAndSignIn(app, {
			email: 'alice@example.com',
		});
		const bob = await signUpAndSignIn(app, { email: 'bob@example.com' });
		const home = await createSpace(alice, {
			name: 'Home',
			mode: 'household',
		});
		const shared = await gql(alice, SHARE, {
			spaceId: home.id,
			input: { email: 'bob@example.com', role: 'viewer' },
		});
		const grantId = (shared.data?.shareSpace as { grant: { id: string } })
			.grant.id;
		const invited = await gql(alice, SHARE, {
			spaceId: home.id,
			input: { email: 'dave@example.com', role: 'viewer' },
		});
		const inviteId = (
			invited.data?.shareSpace as { invite: { id: string } }
		).invite.id;
		const UPDATE =
			'mutation ($id: ID!, $role: SpaceRole!) { updateSpaceGrant(id: $id, role: $role) { role } }';
		const REVOKE = 'mutation ($id: ID!) { revokeSpaceGrant(id: $id) }';
		const REVOKE_INVITE =
			'mutation ($id: ID!) { revokeSpaceInvite(id: $id) }';
		const INVITES =
			'query ($id: ID!) { spaceInvites(spaceId: $id) { id } }';

		expect(
			codeOf(await gql(bob, UPDATE, { id: grantId, role: 'manager' }))
		).toBe('A-FORBIDDEN');
		expect(codeOf(await gql(bob, INVITES, { id: home.id }))).toBe(
			'A-FORBIDDEN'
		);
		expect(codeOf(await gql(bob, REVOKE_INVITE, { id: inviteId }))).toBe(
			'A-FORBIDDEN'
		);

		const updated = await gql(alice, UPDATE, {
			id: grantId,
			role: 'member',
		});
		expect(updated.data?.updateSpaceGrant).toEqual({ role: 'member' });
		expect(
			(await gql(alice, REVOKE_INVITE, { id: inviteId })).data
		).toEqual({ revokeSpaceInvite: true });
		expect((await gql(alice, INVITES, { id: home.id })).data).toEqual({
			spaceInvites: [],
		});
		expect((await gql(alice, REVOKE, { id: grantId })).data).toEqual({
			revokeSpaceGrant: true,
		});
		const gone = await gql(
			bob,
			'query ($id: ID!) { space(id: $id) { id } }',
			{ id: home.id }
		);
		expect(gone.data?.space).toBeNull();
		expect(codeOf(await gql(bob, REVOKE, { id: grantId }))).toBe(
			'NOT_FOUND'
		);
	});
});

describe('the last manager grant', () => {
	beforeEach(resetDb);

	const UPDATE = `mutation ($id: ID!, $role: SpaceRole!) {
		updateSpaceGrant(id: $id, role: $role) { id }
	}`;
	const REVOKE = `mutation ($id: ID!) { revokeSpaceGrant(id: $id) }`;

	const reasonOf = (res: {
		errors?: { extensions: { code: string; reason?: string } }[];
	}) => res.errors?.[0]?.extensions;

	const LAST = { code: 'VALIDATION', reason: 'LAST_MANAGER' };

	async function setup(role = 'manager') {
		const owner = await signUpAndSignIn(app, {
			email: 'owner@example.com',
		});
		const bob = await signUpAndSignIn(app, { email: 'bob@example.com' });
		const home = await createSpace(owner, {
			name: 'Home',
			mode: 'household',
		});
		const bobs = await share(owner, home.id, 'bob@example.com', role);
		return { owner, bob, spaceId: home.id, bobs };
	}

	async function share(
		auth: { token: string },
		spaceId: string,
		email: string,
		role: string
	) {
		const res = await gql(auth, SHARE, {
			spaceId,
			input: { email, role },
		});
		expect(res.errors).toBeUndefined();
		return (res.data?.shareSpace as { grant: { id: string } }).grant.id;
	}

	const managers = (spaceId: string) =>
		prisma.spaceGrant.count({ where: { spaceId, role: 'manager' } });

	it('cannot be revoked, downgraded or re-shared away by its holder', async () => {
		const { bob, spaceId, bobs } = await setup();
		expect(reasonOf(await gql(bob, REVOKE, { id: bobs }))).toMatchObject(
			LAST
		);
		expect(
			reasonOf(await gql(bob, UPDATE, { id: bobs, role: 'member' }))
		).toMatchObject(LAST);
		const shared = await gql(bob, SHARE, {
			spaceId,
			input: { email: 'bob@example.com', role: 'viewer' },
		});
		expect(reasonOf(shared)).toMatchObject(LAST);
		expect(await managers(spaceId)).toBe(1);
		// Keeping the role is no downgrade.
		const same = await gql(bob, UPDATE, { id: bobs, role: 'manager' });
		expect(same.errors).toBeUndefined();
	});

	it('the owner is not held back', async () => {
		const { owner, spaceId, bobs } = await setup();
		const down = await gql(owner, UPDATE, { id: bobs, role: 'member' });
		expect(down.errors).toBeUndefined();
		await gql(owner, UPDATE, { id: bobs, role: 'manager' });
		const gone = await gql(owner, REVOKE, { id: bobs });
		expect(gone.errors).toBeUndefined();
		expect(await managers(spaceId)).toBe(0);
	});

	it('with a second manager it can go', async () => {
		const { owner, bob, spaceId, bobs } = await setup();
		await signUpAndSignIn(app, { email: 'carol@example.com' });
		await share(owner, spaceId, 'carol@example.com', 'manager');
		const res = await gql(bob, REVOKE, { id: bobs });
		expect(res.errors).toBeUndefined();
		expect(await managers(spaceId)).toBe(1);
	});

	it('two parallel requests do not both succeed', async () => {
		const { owner, bob, spaceId, bobs } = await setup();
		const carol = await signUpAndSignIn(app, {
			email: 'carol@example.com',
		});
		const carols = await share(
			owner,
			spaceId,
			'carol@example.com',
			'manager'
		);
		const results = await Promise.all([
			gql(bob, REVOKE, { id: bobs }),
			gql(carol, UPDATE, { id: carols, role: 'viewer' }),
		]);
		expect(results.filter((r) => !r.errors)).toHaveLength(1);
		expect(results.flatMap((r) => reasonOf(r) ?? [])).toMatchObject([LAST]);
		expect(await managers(spaceId)).toBe(1);
	});

	it('a team grant counts, and the last one stays too', async () => {
		const alice = await signUpAndSignIn(app, {
			email: 'alice@example.com',
		});
		const bob = await signUpAndSignIn(app, { email: 'bob@example.com' });
		await orgWith('o1', {
			[alice.userId]: 'owner',
			[bob.userId]: 'member',
		});
		await prisma.team.create({
			data: {
				id: 't1',
				name: 'Crew',
				organizationId: 'o1',
				createdAt: new Date(),
				members: { create: { id: 'tm1', userId: bob.userId } },
			},
		});
		const store = await createSpace(alice, {
			name: 'Store',
			mode: 'business',
			organizationId: 'o1',
		});
		const team = await gql(alice, SHARE, {
			spaceId: store.id,
			input: { teamId: 't1', role: 'manager' },
		});
		const teamGrant = (team.data?.shareSpace as { grant: { id: string } })
			.grant.id;
		// The team is the only manager grant: a member of it cannot drop it.
		expect(
			reasonOf(await gql(bob, REVOKE, { id: teamGrant }))
		).toMatchObject(LAST);
		const own = await share(alice, store.id, 'bob@example.com', 'manager');
		const revoked = await gql(bob, REVOKE, { id: own });
		expect(revoked.errors).toBeUndefined();
		expect(await managers(store.id)).toBe(1);
	});
});

describe('something that changes while the request waits', () => {
	beforeEach(resetDb);

	/// The answer to `request`, which starts before `change` is committed.
	async function during<T>(
		change: (tx: Prisma.TransactionClient) => Promise<unknown>,
		request: () => Promise<T>
	): Promise<T> {
		let answer: Promise<T> | undefined;
		await prisma.$transaction(async (tx) => {
			await change(tx);
			answer = request();
			await new Promise((r) => setTimeout(r, 400));
		});
		return answer!;
	}

	async function setup() {
		const owner = await signUpAndSignIn(app, {
			email: 'owner@example.com',
		});
		await signUpAndSignIn(app, { email: 'bob@example.com' });
		const { id } = await createSpace(owner, {
			name: 'Home',
			mode: 'household',
		});
		const share = async (email: string) =>
			(
				await gql(owner, SHARE, {
					spaceId: id,
					input: { email, role: 'member' },
				})
			).data?.shareSpace as {
				grant: { id: string } | null;
				invite: { id: string } | null;
			};
		return {
			owner,
			spaceId: id,
			grantId: (await share('bob@example.com')).grant!.id,
			inviteId: (await share('dave@example.com')).invite!.id,
		};
	}

	it.each([
		'updateSpaceGrant(id: $id, role: viewer) { id }',
		'revokeSpaceGrant(id: $id)',
	])('%s answers NOT_FOUND when the grant is gone', async (field) => {
		const { owner, spaceId, grantId } = await setup();
		const res = await during(
			async (tx) => {
				await lockSpace(tx, spaceId);
				await tx.spaceGrant.deleteMany({ where: { id: grantId } });
			},
			() =>
				gql(owner, `mutation ($id: ID!) { ${field} }`, { id: grantId })
		);
		expect(codeOf(res)).toBe('NOT_FOUND');
	});

	it.each([
		'updateSpace(id: $id, input: { name: "Flat" }) { id }',
		'updateSpace(id: $id, input: { modules: ["units"] }) { id }',
		'deleteSpace(id: $id)',
	])('%s answers NOT_FOUND when the space is gone', async (field) => {
		const { owner, spaceId } = await setup();
		const res = await during(
			async (tx) => {
				await lockSpace(tx, spaceId);
				await tx.space.deleteMany({ where: { id: spaceId } });
			},
			() =>
				gql(owner, `mutation ($id: ID!) { ${field} }`, { id: spaceId })
		);
		expect(codeOf(res)).toBe('NOT_FOUND');
	});

	it('withdrawing an invitation says that it was withdrawn or accepted', async () => {
		const { owner, inviteId } = await setup();
		const REVOKE = 'mutation ($id: ID!) { revokeSpaceInvite(id: $id) }';
		const where = { id: inviteId };
		const used = await during(
			(tx) =>
				tx.spaceInvite.updateMany({
					where,
					data: { usedAt: new Date() },
				}),
			() => gql(owner, REVOKE, where)
		);
		expect(codeOf(used)).toBe('CONFLICT');
		const gone = await during(
			(tx) => tx.spaceInvite.deleteMany({ where }),
			() => gql(owner, REVOKE, where)
		);
		expect(codeOf(gone)).toMatch(/^(CONFLICT|NOT_FOUND)$/);
	});
});
