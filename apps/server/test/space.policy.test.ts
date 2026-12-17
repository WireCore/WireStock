import { beforeEach, describe, expect, it } from 'vitest';
import prisma from '../src/database.js';
import type { User } from '../src/graphql/context.js';
import { spaceRole } from '../src/graphql/policies/space.policy.js';
import { listSpaces } from '../src/services/SpaceService.js';
import { resetDb } from './helpers/db.js';

const ctxOf = (id: string) => ({ user: { id } as User, prisma });

async function user(id: string) {
	await prisma.user.create({
		data: { id, name: id, email: `${id}@example.com` },
	});
}

async function org(id: string, members: Record<string, string> = {}) {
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
}

async function team(id: string, organizationId: string, userIds: string[]) {
	await prisma.team.create({
		data: { id, name: id, organizationId, createdAt: new Date() },
	});
	for (const userId of userIds) {
		await prisma.teamMember.create({
			data: { id: `${id}-${userId}`, teamId: id, userId },
		});
	}
}

function space(id: string, owner: { user?: string; org?: string }) {
	return prisma.space.create({
		data: {
			id,
			name: id,
			mode: 'business',
			modules: [],
			ownerUserId: owner.user,
			organizationId: owner.org,
		},
	});
}

describe('space policy', () => {
	beforeEach(async () => {
		await resetDb();
		for (const id of ['alice', 'bob', 'carol']) await user(id);
	});

	it('owner of a private space is manager', async () => {
		await space('s1', { user: 'alice' });
		expect(await spaceRole(ctxOf('alice'), 's1')).toBe('manager');
		expect(await spaceRole(ctxOf('bob'), 's1')).toBeNull();
	});

	it('org admin is manager of org spaces', async () => {
		await org('o1', { alice: 'owner', bob: 'admin' });
		await space('s1', { org: 'o1' });
		expect(await spaceRole(ctxOf('alice'), 's1')).toBe('manager');
		expect(await spaceRole(ctxOf('bob'), 's1')).toBe('manager');
	});

	it('org member without grant has no role', async () => {
		await org('o1', { alice: 'member' });
		await space('s1', { org: 'o1' });
		expect(await spaceRole(ctxOf('alice'), 's1')).toBeNull();
	});

	it('direct grant gives its role', async () => {
		await space('s1', { user: 'alice' });
		await prisma.spaceGrant.create({
			data: { spaceId: 's1', userId: 'bob', role: 'viewer' },
		});
		expect(await spaceRole(ctxOf('bob'), 's1')).toBe('viewer');
	});

	it('team grant gives its role', async () => {
		await org('o1', { bob: 'member' });
		await team('t1', 'o1', ['bob']);
		await space('s1', { org: 'o1' });
		await prisma.spaceGrant.create({
			data: { spaceId: 's1', teamId: 't1', role: 'member' },
		});
		expect(await spaceRole(ctxOf('bob'), 's1')).toBe('member');
		expect(await spaceRole(ctxOf('carol'), 's1')).toBeNull();
	});

	it('highest role wins', async () => {
		await org('o1', { bob: 'member' });
		await team('t1', 'o1', ['bob']);
		await team('t2', 'o1', ['bob']);
		await space('s1', { org: 'o1' });
		await prisma.spaceGrant.createMany({
			data: [
				{ spaceId: 's1', userId: 'bob', role: 'viewer' },
				{ spaceId: 's1', teamId: 't1', role: 'manager' },
				{ spaceId: 's1', teamId: 't2', role: 'member' },
			],
		});
		expect(await spaceRole(ctxOf('bob'), 's1')).toBe('manager');
	});

	it('team removal ends access', async () => {
		await org('o1', { bob: 'member', carol: 'member' });
		await team('t1', 'o1', ['bob', 'carol']);
		await space('s1', { org: 'o1' });
		await prisma.spaceGrant.create({
			data: { spaceId: 's1', teamId: 't1', role: 'member' },
		});
		await prisma.teamMember.delete({ where: { id: 't1-carol' } });
		expect(await spaceRole(ctxOf('carol'), 's1')).toBeNull();
		await prisma.team.delete({ where: { id: 't1' } });
		expect(await spaceRole(ctxOf('bob'), 's1')).toBeNull();
	});

	it('org removal ends direct-grant access', async () => {
		await org('o1', { bob: 'member' });
		await space('s1', { org: 'o1' });
		await prisma.spaceGrant.create({
			data: { spaceId: 's1', userId: 'bob', role: 'member' },
		});
		expect(await spaceRole(ctxOf('bob'), 's1')).toBe('member');
		await prisma.member.delete({ where: { id: 'o1-bob' } });
		expect(await spaceRole(ctxOf('bob'), 's1')).toBeNull();
		expect(await listSpaces('bob')).toEqual([]);
		expect(await listSpaces('bob', 'o1')).toEqual([]);
	});

	it('unknown space gives null', async () => {
		expect(await spaceRole(ctxOf('alice'), 'nope')).toBeNull();
		expect(await spaceRole({ user: null, prisma }, 'nope')).toBeNull();
	});
});
