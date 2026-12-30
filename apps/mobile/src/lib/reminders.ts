import * as Notifications from 'expo-notifications';
import { t } from '../i18n';
import { storage } from './storage';

const HOUR = 8;
export const DAYS = 7;
const NAMES = 3;
const NAME_MAX = 40;
/// Roles that count, as in the server's digest mail (not viewers).
const ROLES = ['member', 'manager'];
/// Marks our notifications; foreign ones are never touched.
const PREFIX = 'wirestock-expiry-';
const CHANNEL = 'expiry';
/// The server names no channel, so Android takes this one of expo-notifications;
/// made here first, it gets our name instead of "Miscellaneous".
export const SERVER_CHANNEL =
	'expo_notifications_fallback_notification_channel';
const ENABLED_KEY = 'wirestock.reminders';
const ASKED_KEY = 'wirestock.reminders.asked';

export type ReminderSpace = {
	modules: string[];
	items: { name: string; expiresOn: string | null; quantity: number }[];
};
export type Reminder = {
	/// Local calendar day, YYYY-MM-DD.
	day: string;
	at: Date;
	count: number;
	names: string[];
};

const wall = (date: Date, timeZone: string) => {
	const p = Object.fromEntries(
		new Intl.DateTimeFormat('en-US', {
			timeZone,
			hourCycle: 'h23',
			year: 'numeric',
			month: 'numeric',
			day: 'numeric',
			hour: 'numeric',
			minute: 'numeric',
		})
			.formatToParts(date)
			.map((x) => [x.type, Number(x.value)])
	) as Record<'year' | 'month' | 'day' | 'hour' | 'minute', number>;
	return {
		y: p.year,
		m: p.month,
		d: p.day,
		asUtc: Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute),
	};
};

/// The instant at which the clock in `timeZone` shows `HOUR`:00 on y-m-d.
function at(y: number, m: number, d: number, timeZone: string): Date {
	const guess = Date.UTC(y, m - 1, d, HOUR);
	// Twice, so a UTC offset change between guess and result (DST) is covered.
	let result = guess - (wall(new Date(guess), timeZone).asUtc - guess);
	result = guess - (wall(new Date(result), timeZone).asUtc - result);
	return new Date(result);
}

/// At most one notification per local day at 08:00 for the next seven days:
/// the rows with quantity > 0 of spaces with the expiry module whose
/// best-before is expired or within `expiryDays` of that day.
export function planReminders(
	spaces: ReminderSpace[],
	settings: { expiryDays: number },
	now: Date,
	timeZone: string
): Reminder[] {
	const rows = spaces
		.filter((s) => s.modules.includes('expiry'))
		.flatMap((s) => s.items)
		.flatMap((i) =>
			i.quantity > 0 && i.expiresOn
				? [{ name: i.name, on: i.expiresOn.slice(0, 10) }]
				: []
		)
		.sort(
			(a, b) => a.on.localeCompare(b.on) || a.name.localeCompare(b.name)
		);
	const today = wall(now, timeZone);
	const plan: Reminder[] = [];
	for (let k = 0; k < DAYS; k++) {
		const date = new Date(Date.UTC(today.y, today.m - 1, today.d + k));
		const when = at(
			date.getUTCFullYear(),
			date.getUTCMonth() + 1,
			date.getUTCDate(),
			timeZone
		);
		if (when <= now) continue;
		const limit = new Date(
			date.getTime() + settings.expiryDays * 86_400_000
		)
			.toISOString()
			.slice(0, 10);
		const due = rows.filter((r) => r.on <= limit);
		if (due.length)
			plan.push({
				day: date.toISOString().slice(0, 10),
				at: when,
				count: due.length,
				names: due.slice(0, NAMES).map((r) => r.name),
			});
	}
	return plan;
}

/// The device setting; on until switched off.
export const remindersEnabled = () =>
	storage.getItemSync(ENABLED_KEY) !== 'off';
export const setRemindersEnabled = (on: boolean) =>
	storage.setItemSync(ENABLED_KEY, on ? 'on' : 'off');
/// Whether the explanation and the system prompt were shown once.
export const reminderAsked = () => storage.getItemSync(ASKED_KEY) === '1';

export async function reminderGranted(): Promise<boolean> {
	const { status } = await Notifications.getPermissionsAsync();
	return status === Notifications.PermissionStatus.GRANTED;
}

/// The Android channels, named in the language of the app. Server messages make no
/// sound, as on iOS, where the server asks for none.
export async function setChannels(): Promise<void> {
	const importance = Notifications.AndroidImportance.DEFAULT;
	await Promise.all([
		Notifications.setNotificationChannelAsync(CHANNEL, {
			name: t('reminders.channel'),
			importance,
		}),
		Notifications.setNotificationChannelAsync(SERVER_CHANNEL, {
			name: t('push.channel'),
			importance,
			sound: null,
		}),
	]).catch(() => undefined); // shortcut: Expo Go may refuse channels; drop when dev builds are the only target
}

/// Android 13+ needs the runtime permission and a channel first.
export async function requestReminderPermission(): Promise<boolean> {
	storage.setItemSync(ASKED_KEY, '1');
	await setChannels();
	const { status } = await Notifications.requestPermissionsAsync();
	return status === Notifications.PermissionStatus.GRANTED;
}

/// Everything else the app shows comes from the server.
export const isReminder = (identifier: string) => identifier.startsWith(PREFIX);

/// Cancels all notifications of ours.
export async function cancelReminders(): Promise<void> {
	const all = await Notifications.getAllScheduledNotificationsAsync();
	await Promise.all(
		all
			.filter((n) => isReminder(n.identifier))
			.map((n) =>
				Notifications.cancelScheduledNotificationAsync(n.identifier)
			)
	);
}

/// Replaces ours by the plan.
export async function scheduleReminders(
	plan: Reminder[],
	text: (count: number, names: string[]) => { title: string; body: string }
): Promise<void> {
	await cancelReminders();
	for (const r of plan)
		await Notifications.scheduleNotificationAsync({
			identifier: PREFIX + r.day,
			content: text(r.count, r.names),
			trigger: {
				type: Notifications.SchedulableTriggerInputTypes.DATE,
				date: r.at,
				channelId: CHANNEL,
			},
		});
}

/// How many days ahead stock must be fetched: the last planned day looks
/// `expiryDays` beyond itself.
export const stockWindow = (expiryDays: number) => expiryDays + DAYS - 1;

/// Spaces with the expiry module where the role is member or manager.
export const reminderSpaces = <S extends { modules: string[]; myRole: string }>(
	spaces: S[]
): S[] =>
	spaces.filter(
		(s) => s.modules.includes('expiry') && ROLES.includes(s.myRole)
	);

/// Whether a plan is made at all; otherwise all of ours are cancelled.
export const canPlan = (
	signedIn: boolean,
	enabled: boolean,
	granted: boolean
) => signedIn && enabled && granted;

/// The notification body: names bounded to 40 characters, "…" when more rows.
export function reminderBody(count: number, names: string[]): string {
	const short = names.map((n) =>
		n.length > NAME_MAX ? `${n.slice(0, NAME_MAX - 1)}…` : n
	);
	return short.join(', ') + (count > names.length ? ' …' : '');
}
