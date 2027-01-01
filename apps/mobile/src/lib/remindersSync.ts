import { AppState } from 'react-native';
import { useEffect } from 'react';
import { t } from '../i18n';
import { getToken } from './auth';
import { keptSpaces, readableCopy, subscribeCopy } from './copy';
import type { Choice } from './context';
import { queryClient } from './queryClient';
import { meQuery } from './me';
import { ask } from './prompt';
import { subscribeQueue } from './queue';
import {
	cancelReminders,
	canPlan,
	planReminders,
	reminderAsked,
	reminderBody,
	reminderGranted,
	reminderSpaces,
	remindersEnabled,
	requestReminderPermission,
	scheduleReminders,
	setRemindersEnabled,
	stockWindow,
	type ReminderSpace,
} from './reminders';
import { stockOf } from './shownStock';
import { expiryOf } from './stock';
import {
	activeModules,
	expiryDaysQuery,
	spacesQuery,
	stockQuery,
} from './spaces';

/// The stock of a space without a copy is fetched at most once an hour, and
/// again when a booking invalidated it.
const STALE = 3_600_000;

/// Plans from the spaces of the account (own, shared and every organisation)
/// that have the expiry module: from the copy, else with
/// `stock(expiringWithinDays)`, so only the relevant rows travel.
/// Exported for the test.
export async function load(): Promise<{
	days: number;
	spaces: ReminderSpace[];
}> {
	const fresh = { staleTime: STALE };
	const me = await queryClient.fetchQuery({ ...meQuery, ...fresh });
	const days = await queryClient.fetchQuery({ ...expiryDaysQuery, ...fresh });
	const choices: Choice[] = [
		{ kind: 'personal' },
		...me.organizations.map((o) => ({
			kind: 'organization' as const,
			id: o.organization.id,
		})),
	];
	const lists = await Promise.all(
		choices.map(async (choice) => {
			const query = { ...spacesQuery(choice), ...fresh };
			const list = await queryClient.fetchQuery(query);
			const at = queryClient.getQueryState(query.queryKey)!.dataUpdatedAt;
			return list.map((s) => ({
				...s,
				modules: activeModules(s.id, { modules: s.modules, at })!,
			}));
		})
	);
	const spaces: ReminderSpace[] = [];
	for (const space of reminderSpaces(lists.flat())) {
		const stock = readableCopy(space.id)
			? stockOf(space.id)
			: await queryClient.fetchQuery({
					...stockQuery(space.id, {
						locationId: null,
						search: '',
						expiringWithinDays: stockWindow(days),
					}),
					...fresh,
				});
		spaces.push({
			modules: space.modules,
			items: stock.map((s) => ({
				name: s.product.name,
				expiresOn: expiryOf(s),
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
		if (
			!canPlan(
				Boolean(getToken()),
				remindersEnabled(),
				await reminderGranted()
			)
		)
			return await cancelReminders();
		const { days, spaces } = await load();
		if (!getToken()) return await cancelReminders();
		const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
		await scheduleReminders(
			planReminders(spaces, { expiryDays: days }, new Date(), zone),
			(count, names) => ({
				title: t('reminders.title', { count: String(count) }),
				body: reminderBody(count, names),
			})
		);
	} catch {
		// Offline or server error: the notifications of the last plan stay.
	}
}

/// Asks once, after an explanation (a drawer); a "no" is also remembered,
/// a drawer closed without an answer asks again next time. Settings can
/// switch it on later. Exported for the test.
export function askOnce(): Promise<void> | undefined {
	if (reminderAsked() || !getToken()) return;
	return ask({ kind: 'reminders' }).then((allow) => {
		if (allow === null) return;
		if (!allow) return setRemindersEnabled(false);
		return requestReminderPermission().then((granted) => {
			setRemindersEnabled(granted);
			return syncReminders();
		});
	});
}

/// Plans after sign-in, when the app comes to the foreground and whenever
/// stock data changed (debounced).
export function useReminders(account: string | null) {
	useEffect(() => {
		if (!account) return;
		void askOnce();
		void syncReminders();
		const sub = AppState.addEventListener('change', (state) => {
			if (state === 'active') void syncReminders();
		});
		let timer: ReturnType<typeof setTimeout> | undefined;
		const soon = () => {
			clearTimeout(timer);
			timer = setTimeout(() => void syncReminders(), 2000);
		};
		const versions = () =>
			[...keptSpaces().values()]
				.map((c) => (c.complete ? c.version : 0))
				.join();
		let seen = versions();
		const offCopy = subscribeCopy(() => {
			// Not for every start and end of a sync.
			const now = versions();
			if (now !== seen) soon();
			seen = now;
		});
		const offQueue = subscribeQueue(soon);
		const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
			if (
				event.type === 'updated' &&
				event.action.type === 'success' &&
				(event.query.queryKey as unknown[])[0] === 'stock'
			)
				soon();
		});
		return () => {
			sub.remove();
			offCopy();
			offQueue();
			unsubscribe();
			clearTimeout(timer);
		};
	}, [account]);
}
