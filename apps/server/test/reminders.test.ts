import { beforeEach, describe, expect, it, vi } from 'vitest';
import prisma from '../src/database.js';
import { env } from '../src/lib/env.js';
import { runDigest } from '../src/services/ReminderService.js';
import { buildServer } from '../src/server.js';
import { uuidv7 } from '../src/utils/uuid.js';
import { resetDb } from './helpers/db.js';
import { signUpAndSignIn } from './helpers/session.js';

// The mails are caught, not sent.
const mails = vi.hoisted(
	() => [] as { to: string; subject: string; html: string }[]
);
const failing = vi.hoisted(() => ({ on: false }));
vi.mock('../src/lib/mailer.js', () => ({
	sendMail: (to: string, subject: string, html: string) => {
		if (failing.on) return Promise.reject(new Error('smtp down'));
		mails.push({ to, subject, html });
		return Promise.resolve();
	},
}));

const app = buildServer();
// 13:00 in Berlin, so past the 7 o'clock gate.
const NOON = new Date('2026-12-17T12:00:00Z');

async function user(email: string) {
	return (await signUpAndSignIn(app, { email })).userId;
}

async function space(
	ownerUserId: string,
	timezone = 'Europe/Berlin',
	modules: string[] = ['expiry']
) {
	return prisma.space.create({
		data: {
			ownerUserId,
			name: 'Home',
			mode: 'household',
			modules,
			timezone,
		},
	});
}

async function stock(
	spaceId: string,
	name: string,
	expiresOn: string | null,
	quantity = 2
) {
	const owner = await prisma.space.findUniqueOrThrow({
		where: { id: spaceId },
	});
	const root =
		(await prisma.location.findFirst({ where: { spaceId } })) ??
		(await prisma.location.create({
			data: { spaceId, name: 'Pantry', type: 'room' },
		}));
	const shelf = await prisma.location.create({
		data: { spaceId, name: 'Shelf', type: 'shelf', parentId: root.id },
	});
	const product = await prisma.product.create({
		data: {
			ownerUserId: owner.ownerUserId,
			name,
			searchText: name.toLowerCase(),
		},
	});
	await prisma.stockItem.create({
		data: {
			spaceId,
			productId: product.id,
			locationId: shelf.id,
			expiresOn: expiresOn ? new Date(`${expiresOn}T00:00:00Z`) : null,
			quantity,
		},
	});
}

describe('best-before digest', () => {
	beforeEach(async () => {
		await resetDb();
		mails.length = 0;
		failing.on = false;
		env.SMTP_HOST = 'smtp.invalid';
	});

	it("digest lists rows expiring within the user's days", async () => {
		const id = await user('ada@example.com');
		const s = await space(id);
		await stock(s.id, 'Milk', '2026-12-19');
		await stock(s.id, 'Rice', '2026-12-31');
		await runDigest(NOON);
		expect(mails).toHaveLength(1);
		expect(mails[0]!.to).toBe('ada@example.com');
		expect(mails[0]!.html).toContain('Milk');
		expect(mails[0]!.html).toContain('19.12.2026');
		expect(mails[0]!.html).toContain('Pantry / Shelf');
		expect(mails[0]!.html).toContain(`/spaces/${s.id}`);
		expect(mails[0]!.html).not.toContain('Rice');
	});

	it('an undated row of a batch goes by the date of the batch', async () => {
		const id = await user('ada@example.com');
		const s = await space(id);
		await stock(s.id, 'Milk', null);
		await stock(s.id, 'Rice', '2026-12-18');
		const row = await prisma.stockItem.findFirstOrThrow({
			where: { product: { name: 'Milk' } },
		});
		const lot = await prisma.lot.create({
			data: {
				productId: row.productId,
				kind: 'batch',
				code: 'A',
				expiresOn: new Date('2026-12-17'),
			},
		});
		await prisma.stockItem.updateMany({
			where: { id: row.id },
			data: { lotId: lot.id },
		});
		await runDigest(NOON);
		const { html } = mails[0]!;
		expect(html).toContain('17.12.2026');
		expect(html.indexOf('Milk')).toBeLessThan(html.indexOf('Rice'));
	});

	it('no digest twice on the same day', async () => {
		const id = await user('ada@example.com');
		await stock((await space(id)).id, 'Milk', '2026-12-18');
		await runDigest(NOON);
		await runDigest(new Date('2026-12-17T18:00:00Z'));
		expect(mails).toHaveLength(1);
		await runDigest(new Date('2026-12-18T12:00:00Z'));
		expect(mails).toHaveLength(2);
	});

	it('a space whose plan lost the module gets no digest', async () => {
		const id = await user('ada@example.com');
		await stock((await space(id)).id, 'Milk', '2026-12-18');
		const mutable = env as {
			AUTH_MODE: string;
			WIRECLOUD_PLAN_LIMITS: boolean;
		};
		const before = { ...mutable };
		const ownerKey = `u:${id}`;
		await prisma.planLimit.create({
			data: { ownerKey, planKey: 'p', limits: { modules: [] } },
		});
		mutable.AUTH_MODE = 'wirecloud';
		mutable.WIRECLOUD_PLAN_LIMITS = true;
		try {
			await runDigest(NOON);
			expect(mails).toEqual([]);
			await prisma.planLimit.delete({ where: { ownerKey } });
			await runDigest(NOON);
			expect(mails).toHaveLength(1);
		} finally {
			mutable.AUTH_MODE = before.AUTH_MODE;
			mutable.WIRECLOUD_PLAN_LIMITS = before.WIRECLOUD_PLAN_LIMITS;
		}
	});

	it('a failed send is retried by the next run', async () => {
		const id = await user('ada@example.com');
		await stock((await space(id)).id, 'Milk', '2026-12-18');
		failing.on = true;
		await runDigest(NOON);
		failing.on = false;
		await runDigest(NOON);
		expect(mails).toHaveLength(1);
	});

	it('a user removed from the space gets no rows from it', async () => {
		const owner = await user('ada@example.com');
		const bob = await user('bob@example.com');
		const s = await space(owner);
		await stock(s.id, 'Milk', '2026-12-18');
		const grant = await prisma.spaceGrant.create({
			data: { spaceId: s.id, userId: bob, role: 'member' },
		});
		await prisma.spaceGrant.delete({ where: { id: grant.id } });
		await runDigest(NOON);
		expect(mails.map((m) => m.to)).toEqual(['ada@example.com']);
	});

	it('viewer-only access gets no digest', async () => {
		const owner = await user('ada@example.com');
		const bob = await user('bob@example.com');
		const s = await space(owner);
		await stock(s.id, 'Milk', '2026-12-18');
		await prisma.spaceGrant.create({
			data: { spaceId: s.id, userId: bob, role: 'viewer' },
		});
		await runDigest(NOON);
		expect(mails.map((m) => m.to)).toEqual(['ada@example.com']);
	});

	it('rows with quantity 0 are ignored', async () => {
		const id = await user('ada@example.com');
		await stock((await space(id)).id, 'Milk', '2026-12-18', 0);
		await runDigest(NOON);
		expect(mails).toHaveLength(0);
	});

	it('space time zone decides today', async () => {
		// 20:00 UTC: Dec 18 in Kiritimati, Dec 17 in Pago Pago; both past 7 o'clock.
		const now = new Date('2026-12-17T20:00:00Z');
		const id = await user('ada@example.com');
		await prisma.userSetting.create({
			data: { userId: id, expiryDays: 1 },
		});
		const ahead = await space(id, 'Pacific/Kiritimati');
		await stock(ahead.id, 'Milk', '2026-12-19');
		await runDigest(now);
		expect(mails).toHaveLength(1);

		// Pago Pago is still Dec 17 there: the row is not yet in range.
		const bob = await user('bob@example.com');
		await prisma.userSetting.create({
			data: { userId: bob, expiryDays: 1 },
		});
		const behind = await space(bob, 'Pacific/Pago_Pago');
		await stock(behind.id, 'Milk', '2026-12-19');
		await runDigest(now);
		expect(mails).toHaveLength(1);
	}, 20_000);

	it('the digest waits for 7 o clock in the first space', async () => {
		const id = await user('ada@example.com');
		await stock((await space(id)).id, 'Milk', '2026-12-18');
		await runDigest(new Date('2026-12-17T05:00:00Z')); // 06:00 Berlin
		expect(mails).toHaveLength(0);
	});

	it('negative rows are not in the digest', async () => {
		const id = await user('ada@example.com');
		await stock((await space(id)).id, 'Milk', '2026-12-18', -1);
		await runDigest(NOON);
		expect(mails).toHaveLength(0);
	});

	it('spaces without the expiry module are skipped', async () => {
		const id = await user('ada@example.com');
		await stock(
			(await space(id, 'Europe/Berlin', [])).id,
			'Milk',
			'2026-12-18'
		);
		await runDigest(NOON);
		expect(mails).toHaveLength(0);
	});

	it('the log day is the local day of the first space', async () => {
		// Kiritimati (UTC+14) and Pago Pago (UTC-11), each with 07:00 passed.
		const ahead = await user('ada@example.com');
		const behind = await user('bob@example.com');
		await stock(
			(await space(ahead, 'Pacific/Kiritimati')).id,
			'Milk',
			'2026-12-19'
		);
		await stock(
			(await space(behind, 'Pacific/Pago_Pago')).id,
			'Milk',
			'2026-12-18'
		);
		await runDigest(new Date('2026-12-17T20:00:00Z'));
		await runDigest(new Date('2026-12-17T22:00:00Z'));
		expect(mails.map((m) => m.to).sort()).toEqual([
			'ada@example.com',
			'bob@example.com',
		]);
		// Dec 18 18:00Z is a new local day in both zones.
		await runDigest(new Date('2026-12-18T18:00:00Z'));
		expect(mails.map((m) => m.to).sort()).toEqual([
			'ada@example.com',
			'ada@example.com',
			'bob@example.com',
			'bob@example.com',
		]);
	});

	it('one UTC day can hold two local days', async () => {
		// Kiritimati: 09:00Z is Dec 17 23:00 local, 18:00Z is Dec 18 08:00 local.
		const id = await user('ada@example.com');
		await stock(
			(await space(id, 'Pacific/Kiritimati')).id,
			'Milk',
			'2026-12-19'
		);
		await runDigest(new Date('2026-12-17T09:00:00Z'));
		await runDigest(new Date('2026-12-17T18:00:00Z'));
		expect(mails).toHaveLength(2);
	});

	it('an org member with access through the organisation gets the digest; after leaving the org not', async () => {
		const bob = await user('bob@example.com');
		const org = await prisma.organization.create({
			data: { id: 'o1', name: 'Acme', slug: 'acme', createdAt: NOON },
		});
		const s = await prisma.space.create({
			data: {
				organizationId: org.id,
				name: 'Shop',
				mode: 'business',
				modules: ['expiry'],
			},
		});
		await stock(s.id, 'Milk', '2026-12-18');
		await prisma.member.create({
			data: {
				id: 'm1',
				organizationId: org.id,
				userId: bob,
				role: 'admin',
				createdAt: NOON,
			},
		});
		await runDigest(NOON);
		expect(mails.map((m) => m.to)).toEqual(['bob@example.com']);
		await prisma.member.deleteMany();
		await runDigest(new Date('2026-12-18T12:00:00Z'));
		expect(mails).toHaveLength(1);
	});

	it('users who switched the digest off get none', async () => {
		const id = await user('ada@example.com');
		await prisma.userSetting.create({
			data: { userId: id, expiryDigest: false },
		});
		await stock((await space(id)).id, 'Milk', '2026-12-18');
		await runDigest(NOON);
		expect(mails).toHaveLength(0);
	});

	it('without SMTP nothing is sent', async () => {
		const id = await user('ada@example.com');
		await stock((await space(id)).id, 'Milk', '2026-12-18');
		env.SMTP_HOST = undefined;
		await runDigest(NOON);
		expect(mails).toHaveLength(0);
		expect(await prisma.reminderLog.count()).toBe(0);
	});
});

describe('devices overdue in the digest', () => {
	beforeEach(async () => {
		await resetDb();
		mails.length = 0;
		failing.on = false;
		env.SMTP_HOST = 'smtp.invalid';
	});

	/// A device handed out of the space, due on the day.
	async function out(
		spaceId: string,
		code: string,
		dueOn: string | null,
		holder: { userId?: string; personName: string }
	) {
		const { ownerUserId } = await prisma.space.findUniqueOrThrow({
			where: { id: spaceId },
		});
		const product =
			(await prisma.product.findFirst({ where: { name: 'Drill' } })) ??
			(await prisma.product.create({
				data: { ownerUserId, name: 'Drill', searchText: 'drill' },
			}));
		const lot = await prisma.lot.create({
			data: { productId: product.id, kind: 'serial', code },
		});
		const place = await prisma.location.create({
			data: { spaceId, name: `Secret ${code}`, type: 'room' },
		});
		const id = uuidv7();
		await prisma.movement.create({
			data: {
				id,
				spaceId,
				productId: product.id,
				lotId: lot.id,
				type: 'issue',
				quantity: 1,
				fromLocationId: place.id,
				userId: ownerUserId!,
				payloadHash: id,
				occurredAt: NOON,
			},
		});
		return prisma.assignment.create({
			data: {
				id,
				spaceId,
				lotId: lot.id,
				openLotId: lot.id,
				...holder,
				note: 'Secret note',
				dueOn: dueOn ? new Date(dueOn) : null,
				issuedAt: NOON,
			},
		});
	}
	const grant = (
		spaceId: string,
		userId: string,
		role: 'member' | 'viewer'
	) => prisma.spaceGrant.create({ data: { spaceId, userId, role } });
	const to = (email: string) => mails.filter((m) => m.to === email);

	it('managers get those of their space, a holder with an account their own, nobody anything else', async () => {
		const ada = await user('ada@example.com');
		const bob = await user('bob@example.com');
		const eve = await user('eve@example.com');
		await user('zoe@example.com');
		const s = await space(ada, 'Europe/Berlin', ['assignments']);
		await grant(s.id, bob, 'viewer');
		await grant(s.id, eve, 'member');
		await out(s.id, 'SN-1', '2026-12-16', {
			userId: bob,
			personName: 'Bob',
		});
		await out(s.id, 'SN-2', '2026-12-10', { personName: 'Jo Free' });
		await runDigest(NOON);
		expect(mails.map((m) => m.to).sort()).toEqual([
			'ada@example.com',
			'bob@example.com',
		]);
		const manager = to('ada@example.com')[0]!;
		expect(manager.subject).toBe('Überfällige Geräte auf WireStock');
		for (const text of ['SN-1', 'Bob', '16.12.2026', 'SN-2', 'Jo Free'])
			expect(manager.html).toContain(text);
		expect(manager.html.indexOf('SN-2')).toBeLessThan(
			manager.html.indexOf('SN-1')
		);
		expect(manager.html).not.toContain('Secret');
		const holder = to('bob@example.com')[0]!;
		expect(holder.html).toContain('SN-1');
		expect(holder.html).not.toContain('SN-2');
		expect(holder.html).not.toContain('Jo Free');
	});

	it('a manager who has the device themselves reads it once', async () => {
		const ada = await user('ada@example.com');
		const s = await space(ada);
		await out(s.id, 'SN-1', '2026-12-16', {
			userId: ada,
			personName: 'Ada',
		});
		await runDigest(NOON);
		expect(mails).toHaveLength(1);
		expect(mails[0]!.html.split('SN-1')).toHaveLength(2);
	});

	it('due today, later, without a date or returned is not overdue', async () => {
		const ada = await user('ada@example.com');
		const s = await space(ada);
		const free = { personName: 'Jo' };
		await out(s.id, 'SN-1', '2026-12-17', free);
		await out(s.id, 'SN-2', '2026-12-18', free);
		await out(s.id, 'SN-3', null, free);
		const { id } = await out(s.id, 'SN-4', '2026-12-01', free);
		await prisma.assignment.update({
			where: { id },
			data: { returnedAt: NOON, openLotId: null },
		});
		await runDigest(NOON);
		expect(mails).toHaveLength(0);
	});

	it('comes in one mail with what expires, once a day, and not when switched off', async () => {
		const ada = await user('ada@example.com');
		const s = await space(ada);
		await stock(s.id, 'Milk', '2026-12-18');
		await out(s.id, 'SN-1', '2026-12-16', { personName: 'Jo' });
		await runDigest(NOON);
		await runDigest(new Date('2026-12-17T18:00:00Z'));
		expect(mails).toHaveLength(1);
		expect(mails[0]!.html).toContain('Milk');
		expect(mails[0]!.html).toContain('SN-1');
		expect(mails[0]!.subject).toBe(
			'Bald ablaufende Artikel und überfällige Geräte auf WireStock'
		);
		await prisma.userSetting.create({
			data: { userId: ada, expiryDigest: false },
		});
		await runDigest(new Date('2026-12-18T12:00:00Z'));
		expect(mails).toHaveLength(1);
	});

	it('waits for 7 o clock too, and the time zone of the space decides the day', async () => {
		const ada = await user('ada@example.com');
		const s = await space(ada, 'Europe/Berlin', []);
		await out(s.id, 'SN-1', '2026-12-16', { personName: 'Jo' });
		await runDigest(new Date('2026-12-17T05:00:00Z')); // 06:00 Berlin
		expect(mails).toHaveLength(0);

		// 20:00 UTC: Dec 18 in Kiritimati, Dec 17 in Pago Pago.
		const now = new Date('2026-12-17T20:00:00Z');
		const bob = await user('bob@example.com');
		const ahead = await space(bob, 'Pacific/Kiritimati', []);
		await out(ahead.id, 'SN-2', '2026-12-17', { personName: 'Jo' });
		const eve = await user('eve@example.com');
		const behind = await space(eve, 'Pacific/Pago_Pago', []);
		await out(behind.id, 'SN-3', '2026-12-17', { personName: 'Jo' });
		await runDigest(now);
		expect(to('bob@example.com')).toHaveLength(1);
		expect(to('eve@example.com')).toHaveLength(0);
	}, 20_000);

	it('a holder who left the space still hears of their device, without a link into it', async () => {
		const ada = await user('ada@example.com');
		const bob = await user('bob@example.com');
		await prisma.user.update({
			where: { id: bob },
			data: { locale: 'en' },
		});
		const s = await space(ada);
		await out(s.id, 'SN-1', '2026-12-16', {
			userId: bob,
			personName: 'Bob',
		});
		await runDigest(NOON);
		const mail = to('bob@example.com')[0]!;
		expect(mail.subject).toBe('Overdue devices on WireStock');
		expect(mail.html).toContain('2026-12-16');
		expect(mail.html).not.toContain(`/spaces/${s.id}`);
	});
});

describe('user settings', () => {
	beforeEach(resetDb);

	async function gql(token: string, query: string, input?: object) {
		const res = await app.inject({
			method: 'POST',
			url: '/graphql',
			headers: { authorization: `Bearer ${token}` },
			payload: { query, variables: { input } },
		});
		return res.json<{
			data?: Record<
				string,
				{ expiryDigest: boolean; expiryDays: number }
			>;
			errors?: { extensions: { code: string } }[];
		}>();
	}

	it('defaults, saves and validates the days', async () => {
		const { token } = await signUpAndSignIn(app, {
			email: 'ada@example.com',
		});
		const get = 'query { mySettings { expiryDigest expiryDays } }';
		const set = `mutation ($input: UpdateMySettingsInput!) {
			updateMySettings(input: $input) { expiryDigest expiryDays } }`;
		expect((await gql(token, get)).data!.mySettings).toEqual({
			expiryDigest: true,
			expiryDays: 3,
		});
		const saved = await gql(token, set, {
			expiryDigest: false,
			expiryDays: 30,
		});
		expect(saved.data!.updateMySettings).toEqual({
			expiryDigest: false,
			expiryDays: 30,
		});
		expect((await gql(token, get)).data!.mySettings?.expiryDays).toBe(30);
		for (const expiryDays of [0, 31]) {
			const bad = await gql(token, set, {
				expiryDigest: true,
				expiryDays,
			});
			expect(bad.errors?.[0]?.extensions.code).toBe('VALIDATION');
		}
	});

	it('two changes at the same time both succeed, for the first time and later', async () => {
		const { token } = await signUpAndSignIn(app, {
			email: 'ada@example.com',
		});
		const set = `mutation ($input: UpdateMySettingsInput!) {
			updateMySettings(input: $input) { expiryDigest expiryDays } }`;
		for (let i = 0; i < 20; i++) {
			if (i < 10) await prisma.userSetting.deleteMany();
			const inputs = [5, 6].map((days) => ({
				expiryDigest: i % 2 === 0,
				expiryDays: days + i,
			}));
			const answers = await Promise.all(
				inputs.map((input) => gql(token, set, input))
			);
			expect(answers.map((a) => a.data?.updateMySettings)).toEqual(
				inputs
			);
		}
	});
});
