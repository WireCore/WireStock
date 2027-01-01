import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parse, print, type DocumentNode, type GraphQLError } from 'graphql';
import prisma from '../src/database.js';
import { env } from '../src/lib/env.js';
import { MAX_QUERY_TOKENS } from '../src/graphql/plugin.js';
import { DateTime, DateScalar, Decimal } from '../src/graphql/scalars.js';
import { buildServer } from '../src/server.js';
import { resetDb } from './helpers/db.js';
import { signUpAndSignIn } from './helpers/session.js';

const app = buildServer();

function post(token: string, url: string, payload: Record<string, unknown>) {
	return app.inject({
		method: 'POST',
		url,
		headers: { authorization: `Bearer ${token}`, origin: env.PUBLIC_URL },
		payload,
	});
}

async function createOrg(token: string, slug: string) {
	const res = await post(token, '/api/auth/organization/create', {
		name: slug,
		slug,
	});
	expect(res.statusCode).toBe(200);
	return res.json<{ id: string }>().id;
}

const codeOfThrown = (fn: () => unknown) => {
	try {
		fn();
	} catch (e) {
		return (e as GraphQLError).extensions.code;
	}
	return undefined;
};

describe('hardening', () => {
	beforeEach(resetDb);

	it('deleting an organisation with spaces is refused', async () => {
		const alice = await signUpAndSignIn(app, { email: 'a@example.com' });
		const orgId = await createOrg(alice.token, 'o1');
		await prisma.space.create({
			data: {
				organizationId: orgId,
				name: 'S',
				mode: 'business',
				modules: [],
			},
		});
		const res = await post(alice.token, '/api/auth/organization/delete', {
			organizationId: orgId,
		});
		expect(res.statusCode).toBe(403);
		expect(res.json<{ code: string }>().code).toBe('A-FORBIDDEN');
		expect(await prisma.organization.count()).toBe(1);
	});

	it('deleting an organisation without spaces works', async () => {
		const alice = await signUpAndSignIn(app, { email: 'a@example.com' });
		const orgId = await createOrg(alice.token, 'o1');
		const res = await post(alice.token, '/api/auth/organization/delete', {
			organizationId: orgId,
		});
		expect(res.statusCode).toBe(200);
		expect(await prisma.organization.count()).toBe(0);
	});

	it('deleting an organisation whose catalog remains works', async () => {
		const alice = await signUpAndSignIn(app, { email: 'a@example.com' });
		const orgId = await createOrg(alice.token, 'o1');
		const product = (name: string, deletedAt: Date | null) =>
			prisma.product.create({
				data: {
					organizationId: orgId,
					name,
					searchText: name,
					deletedAt,
					codes: { create: { code: name, ownerKey: `o:${orgId}` } },
				},
			});
		await product('a', null);
		await product('b', new Date());
		// Merged into another one, which may be deleted first or last.
		const kept = await product('c', null);
		for (const name of ['d', 'e']) {
			const { id } = await product(name, new Date());
			await prisma.product.update({
				where: { id },
				data: { mergedIntoId: kept.id },
			});
		}
		await prisma.file.create({
			data: {
				ownerKey: `o:${orgId}`,
				key: 'k',
				thumbKey: 't',
				mime: 'image/webp',
				size: 1,
				sha256: 'x',
				createdById: alice.userId,
			},
		});
		const res = await post(alice.token, '/api/auth/organization/delete', {
			organizationId: orgId,
		});
		expect(res.statusCode).toBe(200);
		expect(await prisma.organization.count()).toBe(0);
		expect(await prisma.member.count()).toBe(0);
		expect(await prisma.product.count()).toBe(0);
		expect(await prisma.productCode.count()).toBe(0);
		expect(await prisma.file.count()).toBe(0);
	});

	it('account deletion endpoint is not available', async () => {
		const alice = await signUpAndSignIn(app, { email: 'a@example.com' });
		const res = await post(alice.token, '/api/auth/delete-user', {});
		expect(res.statusCode).toBe(404);
		expect(await prisma.user.count()).toBeGreaterThan(0);
	});

	it('invalid DateTime input gives VALIDATION', () => {
		expect(codeOfThrown(() => DateTime.parseValue('nope'))).toBe(
			'VALIDATION'
		);
		expect(DateTime.parseValue('2027-02-28T10:00:00Z')).toBeInstanceOf(
			Date
		);
	});

	it('Date scalar accepts 2027-02-28 and rejects 2027-02-30', () => {
		expect(DateScalar.parseValue('2027-02-28')).toBeInstanceOf(Date);
		expect(codeOfThrown(() => DateScalar.parseValue('2027-02-30'))).toBe(
			'VALIDATION'
		);
		expect(DateScalar.serialize(new Date('2027-02-28'))).toBe('2027-02-28');
	});

	it('Decimal scalar accepts "1.5" and rejects "1e3"', () => {
		expect(Decimal.parseValue('1.5')).toBe('1.5');
		expect(Decimal.parseValue('-0.001')).toBe('-0.001');
		expect(codeOfThrown(() => Decimal.parseValue('1e3'))).toBe(
			'VALIDATION'
		);
		expect(codeOfThrown(() => Decimal.parseValue('1.2345'))).toBe(
			'VALIDATION'
		);
		expect(codeOfThrown(() => Decimal.parseValue(1.5))).toBe('VALIDATION');
	});

	it('me with several organisations runs one team query', async () => {
		const alice = await signUpAndSignIn(app, { email: 'a@example.com' });
		for (const slug of ['o1', 'o2', 'o3'])
			await createOrg(alice.token, slug);
		const spy = vi.spyOn(prisma.team, 'findMany');
		const teamMember = vi.spyOn(prisma.teamMember, 'findMany');
		const res = await app.inject({
			method: 'POST',
			url: '/graphql',
			headers: { authorization: `Bearer ${alice.token}` },
			payload: {
				query: '{ me { organizations { role teams { id } } } }',
			},
		});
		expect(res.json().errors).toBeUndefined();
		expect(res.json().data.me.organizations).toHaveLength(3);
		expect(spy.mock.calls.length + teamMember.mock.calls.length).toBe(1);
		vi.restoreAllMocks();
	});
});

it('takes every document of the app and the web', async () => {
	// By a variable: the types of all documents are not wanted here.
	const generated = new URL(
		'../../../packages/api-types/src/graphql.ts',
		import.meta.url
	).pathname;
	const documents = Object.entries(
		(await import(generated)) as Record<string, DocumentNode>
	).filter(([name]) => name.endsWith('Document'));
	expect(documents.length).toBeGreaterThan(100);
	const refused = documents.filter(([, document]) => {
		try {
			parse(print(document), { maxTokens: MAX_QUERY_TOKENS });
			return false;
		} catch {
			return true;
		}
	});
	expect(refused.map(([name]) => name)).toEqual([]);
});
