import * as SecureStore from 'expo-secure-store';
import { useSyncExternalStore } from 'react';
import { serverUrl } from './config';
import { openCopy } from './copy';
import { clearCache } from './queryClient';
import { dropToken } from './pushToken';
import { cancelReminders } from './reminders';
import {
	ACCOUNT_KEY,
	PUSH_DROP_KEY,
	PUSH_KEY,
	PUSH_SESSION_KEY,
	RECEIPT_KEY,
	SCAN_KEY,
	storage,
} from './storage';

const TOKEN_KEY = 'wirestock.token';
/// How long sign-out waits for the server before signing out locally.
const REVOKE_TIMEOUT_MS = 5000;

type Session = { token: string | null; account: string | null };

/// undefined until loadSession() read the device.
let session: Session | undefined;
const listeners = new Set<() => void>();

function update(next: Session) {
	session = next;
	listeners.forEach((listener) => listener());
}

export async function loadSession(): Promise<void> {
	// An unreadable keystore counts as signed out.
	const token = await SecureStore.getItemAsync(TOKEN_KEY).catch(() => null);
	update({ token, account: storage.getItemSync(ACCOUNT_KEY) });
}

export function getToken(): string | null {
	return session?.token ?? null;
}

/// The signed-in account, once `me` confirmed it; null without a token.
export function getAccount(): string | null {
	return session?.token ? session.account : null;
}

/// Where something of the signed-in account on this server is; null without one.
/// Like the queue it outlives an expired session.
function ownKey(key: string): string | null {
	const account = getAccount();
	const server = serverUrl();
	return account && server ? `${key}|${account}|${server}` : null;
}
/// The lists of the scan mode.
export const scanKey = () => ownKey(SCAN_KEY);
/// The goods receipts that are not booked yet.
export const receiptKey = () => ownKey(RECEIPT_KEY);

export async function setToken(token: string): Promise<void> {
	await SecureStore.setItemAsync(TOKEN_KEY, token);
	storage.removeItemSync(PUSH_SESSION_KEY);
	update({ token, account: null });
}

/// Remembers the account of the token (cache buster) once `me` answered. Nothing
/// without a token: after a sign-out a screen may still have the last answer.
export function setAccount(account: string): void {
	if (!getToken()) return;
	storage.setItemSync(ACCOUNT_KEY, account);
	update({ token: getToken(), account });
}

/// Forgets the token and the cached data on this device.
export async function clearSession(): Promise<void> {
	await SecureStore.deleteItemAsync(TOKEN_KEY);
	storage.removeItemSync(ACCOUNT_KEY);
	update({ token: null, account: null });
	openCopy(null);
	await clearCache();
	// Best effort: a notification must not block signing out.
	await cancelReminders().catch(() => undefined);
}

/// Ends the app session on the server (best effort, also offline) and on
/// the device. The lists of the scan mode and the goods receipts go with it.
export async function signOut(): Promise<void> {
	const lists = [scanKey(), receiptKey()];
	const token = getToken();
	const server = serverUrl();
	if (token && server) {
		// No AbortSignal.timeout in Hermes.
		const abort = new AbortController();
		const timer = setTimeout(() => abort.abort(), REVOKE_TIMEOUT_MS);
		try {
			const init: RequestInit = {
				credentials: 'omit',
				headers: { authorization: `Bearer ${token}` },
				signal: abort.signal,
			};
			const res = await fetch(`${server}/api/v1/sessions`, init);
			const rows = res.ok
				? ((await res.json()) as { id: string; current: boolean }[])
				: [];
			const current = rows.find((row) => row.current);
			if (current) {
				await fetch(`${server}/api/v1/sessions/${current.id}`, {
					...init,
					method: 'DELETE',
				});
			}
		} catch {
			// Offline or no answer: the session expires on the server.
		} finally {
			clearTimeout(timer);
		}
	}
	// The push token went with the session. When the server was not reached, this
	// stops its messages; not waited for, and tried again later when it fails.
	if (storage.getItemSync(PUSH_KEY)) {
		storage.setItemSync(PUSH_DROP_KEY, '1');
		void dropToken();
	}
	for (const key of lists) if (key) storage.removeItemSync(key);
	await clearSession();
}

/// The text of a failed token exchange: a 5xx is an error of the server (or
/// its proxy), anything else a refusal.
export const tokenFailure = (status: number) =>
	status >= 500 ? 'connect.serverError' : 'connect.failed';

function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

/// The session for screens; undefined while loading.
export function useSession(): Session | undefined {
	return useSyncExternalStore(subscribe, () => session);
}
