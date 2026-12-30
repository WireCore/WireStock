import * as Notifications from 'expo-notifications';
import { PUSH_DROP_KEY, storage } from './storage';

let last: Promise<unknown> = Promise.resolve();

/// Runs what registers or removes the push token of this phone one after the
/// other, so that a slow removal never hits a newer registration.
export function inTurn<T>(work: () => Promise<T>): Promise<T> {
	const next = last.then(work);
	last = next.catch(() => undefined);
	return next;
}

/// Invalidates the push token of this phone if a sign-out left that to do
/// (`PUSH_DROP_KEY`); it stays to do when it fails, until somebody registers
/// again. Never throws.
export const dropToken = (): Promise<void> =>
	inTurn(async () => {
		if (!storage.getItemSync(PUSH_DROP_KEY)) return;
		// Otherwise Expo's library registers the phone again at the next start.
		await Notifications.setAutoServerRegistrationEnabledAsync(false);
		await Notifications.unregisterForNotificationsAsync();
		storage.removeItemSync(PUSH_DROP_KEY);
	}).catch(() => undefined);
