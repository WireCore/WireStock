import * as Notifications from 'expo-notifications';
import { beforeEach, expect, it } from 'vitest';
import {
	cancelReminders,
	planReminders,
	reminderGranted,
	remindersEnabled,
	requestReminderPermission,
	scheduleReminders,
	setRemindersEnabled,
	type ReminderSpace,
} from './reminders';

const setPermission = (
	globalThis as unknown as { setNotificationPermission: (s: string) => void }
).setNotificationPermission;

const item = (name: string, expiresOn: string | null, quantity = 1) => ({
	name,
	expiresOn,
	quantity,
});
const space = (items: ReminderSpace['items'], modules = ['expiry']) => ({
	modules,
	items,
});
// 2026-12-22 06:00 in Berlin (UTC+1).
const now = new Date('2026-12-22T05:00:00Z');
const berlin = 'Europe/Berlin';

it('plans one reminder per day at 08:00 local for seven days', () => {
	const plan = planReminders(
		[space([item('Milk', '2026-12-23')])],
		{ expiryDays: 3 },
		now,
		berlin
	);
	expect(plan).toHaveLength(7);
	expect(plan[0]?.at.toISOString()).toBe('2026-12-22T07:00:00.000Z');
	expect(plan[6]?.day).toBe('2026-12-28');
	expect(new Set(plan.map((p) => p.day)).size).toBe(7);
});

it('counts a row on the days when it is expired or within the days', () => {
	const plan = planReminders(
		[space([item('Milk', '2026-12-25')])],
		{ expiryDays: 1 },
		now,
		berlin
	);
	// 25th is within 1 day on the 24th and stays listed (expired) after.
	expect(plan.map((p) => p.day)).toEqual([
		'2026-12-24',
		'2026-12-25',
		'2026-12-26',
		'2026-12-27',
		'2026-12-28',
	]);
});

it('lists the count and the first three names, earliest first', () => {
	const plan = planReminders(
		[
			space([
				item('D', '2026-12-22'),
				item('A', '2026-12-20'),
				item('C', '2026-12-21'),
				item('B', '2026-12-19'),
			]),
		],
		{ expiryDays: 0 },
		now,
		berlin
	);
	expect(plan[0]).toMatchObject({ count: 4, names: ['B', 'A', 'C'] });
});

it('ignores spaces without the expiry module', () => {
	const plan = planReminders(
		[space([item('Milk', '2026-12-22')], ['shopping'])],
		{ expiryDays: 3 },
		now,
		berlin
	);
	expect(plan).toEqual([]);
});

it('ignores zero and negative rows and rows without a date', () => {
	const plan = planReminders(
		[
			space([
				item('Zero', '2026-12-22', 0),
				item('Negative', '2026-12-22', -2),
				item('Undated', null),
			]),
		],
		{ expiryDays: 3 },
		now,
		berlin
	);
	expect(plan).toEqual([]);
});

it('skips today when 08:00 has passed', () => {
	const late = new Date('2026-12-22T09:00:00Z');
	const plan = planReminders(
		[space([item('Milk', '2026-12-22')])],
		{ expiryDays: 0 },
		late,
		berlin
	);
	expect(plan[0]?.day).toBe('2026-12-23');
});

it('takes the day boundary from the time zone, not UTC', () => {
	// 12:00 UTC on the 21st is already the 22nd, 01:00 in Auckland (UTC+13).
	const instant = new Date('2026-12-21T12:00:00Z');
	const plan = planReminders(
		[space([item('Milk', '2026-12-22')])],
		{ expiryDays: 0 },
		instant,
		'Pacific/Auckland'
	);
	expect(plan[0]?.day).toBe('2026-12-22');
	expect(plan[0]?.at.toISOString()).toBe('2026-12-21T19:00:00.000Z');
});

it('schedules only ours: replaces our notifications, keeps foreign ones', async () => {
	await Notifications.scheduleNotificationAsync({
		identifier: 'foreign',
		content: { title: 'x' },
		trigger: null,
	});
	const text = (count: number, names: string[]) => ({
		title: `${count}`,
		body: names.join(','),
	});
	const plan = planReminders(
		[space([item('Milk', '2026-12-22')])],
		{ expiryDays: 0 },
		now,
		berlin
	);
	await scheduleReminders(plan, text);
	await scheduleReminders(plan.slice(0, 2), text);
	const ids = (await Notifications.getAllScheduledNotificationsAsync())
		.map((n) => n.identifier)
		.sort();
	expect(ids).toEqual([
		'foreign',
		'wirestock-expiry-2026-12-22',
		'wirestock-expiry-2026-12-23',
	]);
	await cancelReminders();
	expect(
		(await Notifications.getAllScheduledNotificationsAsync()).map(
			(n) => n.identifier
		)
	).toEqual(['foreign']);
});

it('asks for the permission once and reports a refusal', async () => {
	expect(await reminderGranted()).toBe(false);
	expect(await requestReminderPermission()).toBe(true);
	setPermission('denied');
	expect(await requestReminderPermission()).toBe(false);
});

it('is on by default until switched off', () => {
	expect(remindersEnabled()).toBe(true);
	setRemindersEnabled(false);
	expect(remindersEnabled()).toBe(false);
});

beforeEach(() => setPermission('undetermined'));
