import { CreateBucketCommand, HeadBucketCommand } from '@aws-sdk/client-s3';
import sharp from 'sharp';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import prisma from '../src/database.js';
import { s3Client } from '../src/lib/storage.js';
import { env } from '../src/lib/env.js';
import { buildServer } from '../src/server.js';
import { connectApp } from './helpers/auth.js';
import { resetDb } from './helpers/db.js';
import { signUpAndSignIn } from './helpers/session.js';

const app = buildServer();

type Auth = { token: string; userId: string };
type Res = {
	data?: Record<string, unknown>;
	errors?: { extensions: { code: string } }[];
};

const user = (email: string) => signUpAndSignIn(app, { email });
const bearer = (a: Auth) => ({ authorization: `Bearer ${a.token}` });

async function upload(
	a: Auth,
	spaceId: string,
	content: Buffer,
	name = 'a.jpg'
) {
	const boundary = 'xBOUNDARYx';
	const body = Buffer.concat([
		Buffer.from(
			`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: image/jpeg\r\n\r\n`
		),
		content,
		Buffer.from(`\r\n--${boundary}--\r\n`),
	]);
	return app.inject({
		method: 'POST',
		url: `/api/v1/files?spaceId=${spaceId}`,
		headers: {
			...bearer(a),
			'content-type': `multipart/form-data; boundary=${boundary}`,
		},
		payload: body,
	});
}

const jpeg = (w = 40, h = 20, orientation?: number) => {
	const img = sharp({
		create: { width: w, height: h, channels: 3, background: '#c00' },
	}).jpeg();
	return (orientation ? img.withMetadata({ orientation }) : img).toBuffer();
};

async function gql(a: Auth, query: string, variables: Record<string, unknown>) {
	const res = await app.inject({
		method: 'POST',
		url: '/graphql',
		headers: bearer(a),
		payload: { query, variables },
	});
	return res.json<Res>();
}

const SET = `mutation ($spaceId: ID!, $id: ID!, $fileId: ID!) {
	setProductImage(spaceId: $spaceId, id: $id, fileId: $fileId) { id imageUrl }
}`;

async function setup() {
	const owner = await user('owner@example.com');
	const viewer = await user('viewer@example.com');
	const stranger = await user('stranger@example.com');
	// An organization: its members see the whole catalog (a viewer alone would
	// see products only once stock exists, Task 5).
	await prisma.organization.create({
		data: { id: 'o1', name: 'Org', slug: 'o1', createdAt: new Date() },
	});
	for (const [u, role] of [
		[owner, 'owner'],
		[viewer, 'member'],
	] as const) {
		await prisma.member.create({
			data: {
				id: `o1-${u.userId}`,
				organizationId: 'o1',
				userId: u.userId,
				role,
				createdAt: new Date(),
			},
		});
	}
	const space = await prisma.space.create({
		data: {
			organizationId: 'o1',
			name: 'Home',
			mode: 'household',
			modules: [],
			grants: { create: { userId: viewer.userId, role: 'viewer' } },
		},
	});
	const product = await prisma.product.create({
		data: { organizationId: 'o1', name: 'Milk', searchText: 'milk' },
	});
	return { owner, viewer, stranger, space, product };
}

beforeAll(async () => {
	const client = s3Client();
	try {
		await client.send(new HeadBucketCommand({ Bucket: env.S3_BUCKET }));
	} catch {
		await client.send(new CreateBucketCommand({ Bucket: env.S3_BUCKET }));
	}
});
beforeEach(resetDb);

describe('files', () => {
	it('upload a JPEG gives an id and a thumbnail', async () => {
		const { owner, space } = await setup();
		const res = await upload(owner, space.id, await jpeg(1200, 800));
		expect(res.statusCode).toBe(200);
		const { id } = res.json<{ id: string }>();
		const thumb = await app.inject({
			method: 'GET',
			url: `/api/v1/files/${id}/thumb`,
			headers: bearer(owner),
		});
		expect(thumb.statusCode).toBe(200);
		expect(thumb.headers['cache-control']).toBe('private, max-age=3600');
		const meta = await sharp(thumb.rawPayload).metadata();
		expect(meta.format).toBe('webp');
		expect(meta.width).toBe(512);
	});

	it('bearer token can download a file', async () => {
		const { owner, space } = await setup();
		const content = await jpeg();
		const { id } = (await upload(owner, space.id, content)).json<{
			id: string;
		}>();
		// The app's token from the connect flow, no cookie.
		const res = await app.inject({
			method: 'GET',
			url: `/api/v1/files/${id}`,
			headers: await connectApp(app, owner.cookie),
		});
		expect(res.statusCode).toBe(200);
		expect(res.headers['content-type']).toBe('image/jpeg');
		const meta = await sharp(res.rawPayload).metadata();
		expect(meta.format).toBe('jpeg');
	});

	it('a text file renamed to .jpg is refused', async () => {
		const { owner, space } = await setup();
		const res = await upload(owner, space.id, Buffer.from('hello world'));
		expect(res.statusCode).toBe(400);
		expect(res.json()).toEqual({ code: 'VALIDATION', reason: 'TYPE' });
	});

	it('files over 10 MB are refused', async () => {
		const { owner, space } = await setup();
		const res = await upload(
			owner,
			space.id,
			Buffer.alloc(10 * 1024 * 1024 + 1)
		);
		expect(res.statusCode).toBe(413);
		expect(res.json()).toEqual({ code: 'VALIDATION', reason: 'SIZE' });
	});

	it('a viewer cannot upload, a stranger sees NOT_FOUND', async () => {
		const { viewer, stranger, space } = await setup();
		const img = await jpeg();
		expect((await upload(viewer, space.id, img)).json()).toEqual({
			code: 'A-FORBIDDEN',
		});
		expect((await upload(stranger, space.id, img)).json()).toEqual({
			code: 'NOT_FOUND',
		});
	});

	it('viewer of the space can load the product image', async () => {
		const { owner, viewer, space, product } = await setup();
		const { id } = (await upload(owner, space.id, await jpeg())).json<{
			id: string;
		}>();
		const set = await gql(owner, SET, {
			spaceId: space.id,
			id: product.id,
			fileId: id,
		});
		expect(set.data?.setProductImage).toEqual({
			id: product.id,
			imageUrl: `/api/v1/files/${id}/thumb`,
		});
		for (const path of ['', '/thumb']) {
			const res = await app.inject({
				method: 'GET',
				url: `/api/v1/files/${id}${path}`,
				headers: bearer(viewer),
			});
			expect(res.statusCode).toBe(200);
		}
	});

	it('stranger gets NOT_FOUND for the same file id', async () => {
		const { owner, stranger, space, product } = await setup();
		const { id } = (await upload(owner, space.id, await jpeg())).json<{
			id: string;
		}>();
		await gql(owner, SET, {
			spaceId: space.id,
			id: product.id,
			fileId: id,
		});
		const res = await app.inject({
			method: 'GET',
			url: `/api/v1/files/${id}/thumb`,
			headers: bearer(stranger),
		});
		expect(res.statusCode).toBe(404);
		expect(res.json()).toEqual({ code: 'NOT_FOUND' });
	});

	it('an unattached file is only for its creator', async () => {
		const { owner, viewer, space } = await setup();
		const { id } = (await upload(owner, space.id, await jpeg())).json<{
			id: string;
		}>();
		const get = (a: Auth) =>
			app.inject({
				method: 'GET',
				url: `/api/v1/files/${id}`,
				headers: bearer(a),
			});
		expect((await get(owner)).statusCode).toBe(200);
		expect((await get(viewer)).statusCode).toBe(404);
	});

	it('setProductImage refuses a file of another owner', async () => {
		const { owner, stranger, space, product } = await setup();
		const other = await prisma.space.create({
			data: {
				ownerUserId: stranger.userId,
				name: 'Theirs',
				mode: 'household',
				modules: [],
			},
		});
		const { id } = (await upload(stranger, other.id, await jpeg())).json<{
			id: string;
		}>();
		const res = await gql(owner, SET, {
			spaceId: space.id,
			id: product.id,
			fileId: id,
		});
		expect(res.errors?.[0]?.extensions.code).toBe('NOT_FOUND');
	});

	it('an image over 40 megapixels is refused', async () => {
		const { owner, space } = await setup();
		const huge = await sharp({
			create: {
				width: 8000,
				height: 8000,
				channels: 3,
				background: '#fff',
			},
		})
			.png()
			.toBuffer();
		const res = await upload(owner, space.id, huge);
		expect(res.statusCode).toBe(400);
		expect(res.json()).toEqual({ code: 'VALIDATION' });
	});

	it('the stored original has no EXIF metadata', async () => {
		const { owner, space } = await setup();
		const { id } = (
			await upload(owner, space.id, await jpeg(40, 20, 6))
		).json<{
			id: string;
		}>();
		const res = await app.inject({
			method: 'GET',
			url: `/api/v1/files/${id}`,
			headers: bearer(owner),
		});
		expect(res.headers['x-content-type-options']).toBe('nosniff');
		const meta = await sharp(res.rawPayload).metadata();
		expect(meta.exif).toBeUndefined();
		expect(meta.orientation).toBeUndefined();
		expect([meta.width, meta.height]).toEqual([20, 40]);
	});

	it('thumbnail has no EXIF metadata', async () => {
		const { owner, space } = await setup();
		const original = await jpeg(40, 20, 6);
		expect((await sharp(original).metadata()).orientation).toBe(6);
		const { id } = (await upload(owner, space.id, original)).json<{
			id: string;
		}>();
		const thumb = await app.inject({
			method: 'GET',
			url: `/api/v1/files/${id}/thumb`,
			headers: bearer(owner),
		});
		const meta = await sharp(thumb.rawPayload).metadata();
		expect(meta.exif).toBeUndefined();
		expect(meta.orientation).toBeUndefined();
		// orientation 6 turned the 40x20 picture upright
		expect([meta.width, meta.height]).toEqual([20, 40]);
	});
});
