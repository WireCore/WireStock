import { beforeEach, describe, expect, it } from 'vitest';
import prisma from '../src/database.js';
import { buildServer } from '../src/server.js';
import { resetDb } from './helpers/db.js';
import { signUpAndSignIn } from './helpers/session.js';

const app = buildServer();
beforeEach(resetDb);

async function setup(spaceName = 'Home') {
	const owner = await signUpAndSignIn(app, { email: 'owner@example.com' });
	const stranger = await signUpAndSignIn(app, { email: 'x@example.com' });
	await prisma.user.update({
		where: { id: owner.userId },
		data: { name: 'Alice Tester' },
	});
	const space = await prisma.space.create({
		data: {
			ownerUserId: owner.userId,
			name: spaceName,
			mode: 'household',
			modules: [],
		},
	});
	const root = await prisma.location.create({
		data: { spaceId: space.id, name: 'Kitchen', type: 'room' },
	});
	const shelf = await prisma.location.create({
		data: {
			spaceId: space.id,
			parentId: root.id,
			name: 'Shelf',
			type: 'shelf',
		},
	});
	return { owner, stranger, space, shelf };
}

const get = (a: { token: string }, url: string) =>
	app.inject({
		method: 'GET',
		url,
		headers: { authorization: `Bearer ${a.token}` },
	});

describe('csv export', () => {
	it('German export uses semicolon, decimal comma and BOM', async () => {
		const { owner, space, shelf } = await setup();
		const product = await prisma.product.create({
			data: {
				ownerUserId: owner.userId,
				name: 'Milk; fresh',
				searchText: 'milk',
			},
		});
		await prisma.stockItem.create({
			data: {
				spaceId: space.id,
				productId: product.id,
				locationId: shelf.id,
				quantity: '1.5',
				expiresOn: new Date('2099-03-04'),
			},
		});
		const res = await get(
			owner,
			`/api/v1/spaces/${space.id}/export/stock.csv?locale=de`
		);
		expect(res.statusCode).toBe(200);
		expect(res.headers['content-type']).toContain('text/csv');
		const body = res.body;
		expect(body.startsWith('﻿')).toBe(true);
		const [head = '', row] = body.slice(1).split('\r\n');
		expect(head.split(';')).toHaveLength(7);
		expect(row).toBe(
			'"Milk; fresh";Kitchen / Shelf;1,5;Stück;04.03.2099;;'
		);
		const en = await get(
			owner,
			`/api/v1/spaces/${space.id}/export/stock.csv?locale=en`
		);
		expect(en.body.split('\r\n')[1]).toBe(
			'Milk; fresh,Kitchen / Shelf,1.5,Stück,2099-03-04,,'
		);
	});

	it('formula cells are neutralised', async () => {
		const { owner, space } = await setup();
		await prisma.product.create({
			data: {
				ownerUserId: owner.userId,
				name: '=SUM(A1)',
				category: '@cmd',
				manufacturer: '-1+1 "x"',
				searchText: 'x',
			},
		});
		const res = await get(
			owner,
			`/api/v1/spaces/${space.id}/export/products.csv?locale=en`
		);
		for (const [n, re] of [
			['\tx', /^"?'\tx/],
			['\rx', /^"'\rx/],
		] as const) {
			await prisma.product.create({
				data: { ownerUserId: owner.userId, name: n, searchText: 'x' },
			});
			expect(
				(
					await get(
						owner,
						`/api/v1/spaces/${space.id}/export/products.csv?locale=en`
					)
				).body
			).toMatch(new RegExp(`\\r\\n${re.source.slice(1)}`));
		}
		expect(res.body.split('\r\n')[1]).toMatch(
			/^'=SUM\(A1\),'@cmd,,,[^,]*,"'-1\+1 ""x"""/
		);
	});

	it('stranger gets NOT_FOUND', async () => {
		const { owner, stranger, space } = await setup();
		const res = await get(
			stranger,
			`/api/v1/spaces/${space.id}/export/products.csv`
		);
		expect(res.statusCode).toBe(404);
		expect(res.json()).toEqual({ code: 'NOT_FOUND' });
		expect(
			(await get(owner, `/api/v1/spaces/${space.id}/export/products.csv`))
				.statusCode
		).toBe(200);
	});

	it('a viewer grant is enough to export', async () => {
		const { stranger, space } = await setup();
		await prisma.spaceGrant.create({
			data: {
				spaceId: space.id,
				userId: stranger.userId,
				role: 'viewer',
			},
		});
		const res = await get(
			stranger,
			`/api/v1/spaces/${space.id}/export/stock.csv`
		);
		expect(res.statusCode).toBe(200);
	});

	it('negative quantities stay numbers', async () => {
		const { owner, space, shelf } = await setup();
		const product = await prisma.product.create({
			data: { ownerUserId: owner.userId, name: '-1+1', searchText: 'x' },
		});
		for (const q of ['-2', '-2.5']) {
			await prisma.stockItem.create({
				data: {
					spaceId: space.id,
					productId: product.id,
					locationId: shelf.id,
					quantity: q,
					expiresOn: new Date(
						q === '-2' ? '2099-01-01' : '2099-01-02'
					),
				},
			});
		}
		const stock = (
			await get(
				owner,
				`/api/v1/spaces/${space.id}/export/stock.csv?locale=de`
			)
		).body.split('\r\n');
		expect(
			stock.some((r) => r.startsWith("'-1+1;Kitchen / Shelf;-2;"))
		).toBe(true);
		expect(stock.some((r) => r.includes(';-2,5;'))).toBe(true);
		const products = (
			await get(owner, `/api/v1/spaces/${space.id}/export/products.csv`)
		).body;
		expect(products).toContain("'-1+1");
	});

	it('movements export lists person names, not e-mails', async () => {
		const { owner, space, shelf } = await setup();
		const product = await prisma.product.create({
			data: { ownerUserId: owner.userId, name: 'Tea', searchText: 'tea' },
		});
		await prisma.movement.create({
			data: {
				id: '0190aaaa-0000-7000-8000-000000000001',
				spaceId: space.id,
				type: 'receive',
				productId: product.id,
				quantity: '2',
				toLocationId: shelf.id,
				userId: owner.userId,
				occurredAt: new Date('2026-01-02T10:30:00Z'),
				payloadHash: 'h',
			},
		});
		const res = await get(
			owner,
			`/api/v1/spaces/${space.id}/export/movements.csv?locale=en`
		);
		expect(res.body).toContain('Alice Tester');
		expect(res.body).not.toContain('owner@example.com');
		expect(res.body.split('\r\n')[1]).toBe(
			'2026-01-02 11:30,Receipt,Tea,2,,Kitchen / Shelf,,Alice Tester,,,'
		);
	});

	it('filename is sanitised', async () => {
		const { owner, space } = await setup('../Küche "A"/b');
		const res = await get(
			owner,
			`/api/v1/spaces/${space.id}/export/products.csv`
		);
		const disposition = String(res.headers['content-disposition']);
		expect(disposition).toMatch(
			/^attachment; filename="K_che-A-b-products-\d{4}-\d\d-\d\d\.csv"; filename\*=UTF-8''K%C3%BCche-A-b-products-/
		);
	});
});
