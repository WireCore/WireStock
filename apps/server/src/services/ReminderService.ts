import prisma from '../database.js';
import { roleOf, roleSelect } from '../graphql/policies/space.policy.js';
import { env } from '../lib/env.js';
import { sendTemplatedMail, toLocale, type Locale } from '../lib/mails.js';
import { overdueDays } from './AssignmentService.js';
import { withModules } from './modules.js';
import { dayIn, expiring, expiryOf } from './StockService.js';

const SEND_FROM_HOUR = 7;

const localHour = (timezone: string, now: Date) =>
	Number(
		new Intl.DateTimeFormat('en-GB', {
			timeZone: timezone,
			hour: '2-digit',
			hourCycle: 'h23',
		}).format(now)
	);

/// Digests: one mail per user and local day with the rows that expire within the
/// user's days, for spaces with the expiry module where they are member or manager
/// now, and the devices overdue: all of the spaces they manage, and their own.
/// Those also with the module off, as somebody still has them.
/// Sent from 7 o'clock in the time zone of the user's first space. The day is
/// logged before sending: a crash afterwards skips that day instead of
/// double-sending; a failed send deletes the log row so the next run retries.
/// No SMTP: nothing happens.
export async function runDigest(now: Date): Promise<void> {
	if (!env.SMTP_HOST) return;
	const users = await prisma.user.findMany({
		where: {
			OR: [{ setting: null }, { setting: { expiryDigest: true } }],
		},
		select: {
			id: true,
			email: true,
			locale: true,
			setting: { select: { expiryDays: true } },
		},
	});
	for (const user of users) {
		try {
			await digestFor(user, now);
		} catch {
			// no error object: it may carry the address
			// eslint-disable-next-line no-console -- no request logger at hand here
			console.error('reminder digest failed');
		}
	}
}

async function digestFor(
	user: {
		id: string;
		email: string;
		locale: string;
		setting: { expiryDays: number } | null;
	},
	now: Date
) {
	const found = await prisma.space.findMany({
		where: {
			OR: [
				{ ownerUserId: user.id },
				{
					organization: {
						members: { some: { userId: user.id } },
					},
				},
				{
					grants: {
						some: {
							OR: [
								{ userId: user.id },
								{
									team: {
										members: {
											some: { userId: user.id },
										},
									},
								},
							],
						},
					},
				},
			],
		},
		select: {
			id: true,
			name: true,
			timezone: true,
			modules: true,
			...roleSelect(user.id),
		},
		orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
	});
	const roles = new Map(found.map((s) => [s.id, roleOf(s, user.id)]));
	const spaces = (await withModules(prisma, found)).filter((s) => {
		const role = roles.get(s.id);
		return (
			s.modules.includes('expiry') &&
			(role === 'member' || role === 'manager')
		);
	});
	const overdue = (
		await prisma.assignment.findMany({
			where: {
				returnedAt: null,
				dueOn: { lte: now },
				OR: [
					{ userId: user.id },
					{
						spaceId: {
							in: found.flatMap((s) =>
								roles.get(s.id) === 'manager' ? [s.id] : []
							),
						},
					},
				],
			},
			include: {
				space: true,
				lot: { include: { product: true } },
			},
			orderBy: [{ dueOn: 'asc' }, { issuedAt: 'asc' }, { id: 'asc' }],
		})
	).filter((a) => overdueDays(a, now) > 0);
	const first = spaces[0] ?? found[0] ?? overdue[0]?.space;
	if (!first || localHour(first.timezone, now) < SEND_FROM_HOUR) return;

	// One mail per local calendar day of the first space, the day the gate uses.
	const day = dayIn(first.timezone, now, 0);
	const sent = await prisma.reminderLog.findUnique({
		where: { userId_day: { userId: user.id, day } },
	});
	if (sent) return;

	const locale = toLocale(user.locale);
	const days = user.setting?.expiryDays ?? 3;
	const groups = [];
	for (const space of spaces) {
		const [items, locations] = await Promise.all([
			prisma.stockItem.findMany({
				where: {
					spaceId: space.id,
					quantity: { gt: 0 },
					...expiring({ lte: dayIn(space.timezone, now, days) }),
				},
				include: { product: true, lot: true },
				orderBy: { id: 'asc' },
			}),
			prisma.location.findMany({ where: { spaceId: space.id } }),
		]);
		if (!items.length) continue;
		items.sort((a, b) => +expiryOf(a)! - +expiryOf(b)!);
		const byId = new Map(locations.map((l) => [l.id, l]));
		const pathOf = (id: string) => {
			const names: string[] = [];
			for (let l = byId.get(id); l; l = byId.get(l.parentId ?? ''))
				names.unshift(l.name);
			return names.join(' / ');
		};
		groups.push({
			name: space.name,
			link: `${env.PUBLIC_URL}/spaces/${space.id}`,
			rows: items.map((i) => ({
				product: i.product.name,
				quantity: `${Number(i.quantity).toLocaleString(locale)} ${i.product.baseUnit}`,
				location: pathOf(i.locationId),
				expiresOn: formatDay(expiryOf(i)!, locale),
			})),
		});
	}
	const devices = [...new Set(overdue.map((a) => a.spaceId))].map((id) => {
		const own = overdue.filter((a) => a.spaceId === id);
		return {
			name: own[0]!.space.name,
			// Who left the space cannot open it.
			link: roles.get(id) && `${env.PUBLIC_URL}/spaces/${id}/assignments`,
			rows: own.map((a) => ({
				product: a.lot.product.name,
				code: a.lot.code,
				person: a.userId === user.id ? '' : a.personName,
				dueOn: formatDay(a.dueOn!, locale),
			})),
		};
	});
	if (!groups.length && !devices.length) return;

	const { count } = await prisma.reminderLog.createMany({
		data: [{ userId: user.id, day }],
		skipDuplicates: true,
	});
	if (!count) return;
	try {
		await sendTemplatedMail(
			!devices.length
				? 'expiry-digest'
				: groups.length
					? 'expiry-overdue-digest'
					: 'overdue-digest',
			user.email,
			locale,
			{
				link: `${env.PUBLIC_URL}/settings`,
				spaces: groups,
				devices,
			}
		);
	} catch (error) {
		await prisma.reminderLog.deleteMany({
			where: { userId: user.id, day },
		});
		throw error;
	}
}

/// German users read DD.MM.YYYY, everyone else the ISO date.
const formatDay = (date: Date, locale: Locale) =>
	locale === 'de'
		? new Intl.DateTimeFormat('de-DE', {
				timeZone: 'UTC',
				day: '2-digit',
				month: '2-digit',
				year: 'numeric',
			}).format(date)
		: date.toISOString().slice(0, 10);
