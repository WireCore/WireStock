import { AppState } from 'react-native';
import { useEffect } from 'react';
import { Alert } from 'react-native';
import { t } from '../i18n';
import { getToken } from './auth';
import { queryClient } from './queryClient';
import { meQuery } from './me';
import {
	cancelReminders,
	planReminders,
	reminderAsked,
	reminderGranted,
	remindersEnabled,
	requestReminderPermission,
	scheduleReminders,
	setRemindersEnabled,
	type ReminderSpace,
} from './reminders';
import { expiryDaysQuery, spacesQuery, stockQuery } from './spaces';

/// Stock is fetched at most once an hour per space, and again when a booking
/// invalidated it; in between the plan comes from the (persisted) cache.
const STALE = 3_600_000;
/// Roles that count, as in the server's digest mail (not viewers).
const ROLES = ['member', 'manager'];

/// Plans from the spaces of the account (own, shared and every organisation)
/// that have the expiry module, using `stock(expiringWithinDays)` so only the
/// relevant rows travel.
async function load(): Promise<{ days: number; spaces: ReminderSpace[] }> {
	const fresh = { staleTime: STALE };
	const me = await queryClient.fetchQuery({ ...meQuery, ...fresh });
	const days = await queryClient.fetchQuery({ ...expiryDaysQuery, ...fresh });
	const lists = await Promise.all([
		queryClient.fetchQuery({
			...spacesQuery({ kind: 'personal' }),
			...fresh,
		}),
		...me.organizations.map((o) =>
			queryClient.fetchQuery({
				...spacesQuery({ kind: 'organization', id: o.organization.id }),
				...fresh,
			})
		),
	]);
	const spaces: ReminderSpace[] = [];
	for (const space of lists.flat()) {
		if (!space.modules.includes('expiry') || !ROLES.includes(space.myRole))
			continue;
		const stock = await queryClient.fetchQuery({
			...stockQuery(space.id, {
				locationId: null,
				search: '',
				expiringWithinDays: days,
			}),
			...fresh,
		});
		spaces.push({
			modules: space.modules,
			items: stock.map((s) => ({
				name: s.product.name,
				expiresOn: s.expiresOn ?? null,
				quantity: Number(s.quantity),
			})),
		});
	}
	return { days, spaces };
}

let running: Promise<void> = Promise.resolve();

/// Replaces the device's best-before notifications by the current plan; all
/// of ours are cancelled when signed out, off or without permission. Runs one
/// at a time so a sign-out cannot be overtaken by a plan in flight.
export function syncReminders(): Promise<void> {
	running = running.then(run, run);
	return running;
}

async function run(): Promise<void> {
	try {
		if (!getToken() || !remindersEnabled() || !(await reminderGranted()))
			return await cancelReminders();
		const { days, spaces } = await load();
		if (!getToken()) return await cancelReminders();
		const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
		await scheduleReminders(
			planReminders(spaces, { expiryDays: days }, new Date(), zone),
			(count, names) => ({
				title: t('reminders.title', { count: String(count) }),
				body: names.join(', ') + (count > names.length ? ' …' : ''),
			})
		);
	} catch {
		// Offline or server error: the notifications of the last plan stay.
	}
}

/// Asks once, after an explanation; a "no" is also remembered. Settings can
/// switch it on later.
function askOnce(): void {
	if (reminderAsked() || !getToken()) return;
	Alert.alert(t('reminders.askTitle'), t('reminders.askText'), [
		{
			text: t('reminders.later'),
			style: 'cancel',
			onPress: () => setRemindersEnabled(false),
		},
		{
			text: t('reminders.allow'),
			onPress: () =>
				void requestReminderPermission().then((granted) => {
					setRemindersEnabled(granted);
					return syncReminders();
				}),
		},
	]);
}

/// Plans after sign-in, when the app comes to the foreground and whenever
/// stock data changed (debounced).
export function useReminders(account: string | null) {
	useEffect(() => {
		if (!account) return;
		askOnce();
		void syncReminders();
		const sub = AppState.addEventListener('change', (state) => {
			if (state === 'active') void syncReminders();
		});
		let timer: ReturnType<typeof setTimeout> | undefined;
		const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
			if (
				event.type === 'updated' &&
				event.action.type === 'success' &&
				(event.query.queryKey as unknown[])[0] === 'stock'
			) {
				clearTimeout(timer);
				timer = setTimeout(() => void syncReminders(), 2000);
			}
		});
		return () => {
			sub.remove();
			unsubscribe();
			clearTimeout(timer);
		};
	}, [account]);
}
