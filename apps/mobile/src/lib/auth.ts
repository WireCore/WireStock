import * as SecureStore from 'expo-secure-store';
import { useSyncExternalStore } from 'react';
import { serverUrl } from './config';
import { clearCache } from './queryClient';
import { ACCOUNT_KEY, storage } from './storage';

const TOKEN_KEY = 'wirestock.token';

type Session = { token: string | null; account: string | null };

/// undefined until loadSession() read the device.
let session: Session | undefined;
const listeners = new Set<() => void>();

function update(next: Session) {
	session = next;
	listeners.forEach((listener) => listener());
}

export async function loadSession(): Promise<void> {
	update({
		token: await SecureStore.getItemAsync(TOKEN_KEY),
		account: storage.getItemSync(ACCOUNT_KEY),
	});
}

export function getToken(): string | null {
	return session?.token ?? null;
}

export async function setToken(token: string): Promise<void> {
	await SecureStore.setItemAsync(TOKEN_KEY, token);
	update({ token, account: null });
}

/// Remembers the account of the token (cache buster) once `me` answered.
export function setAccount(account: string): void {
	storage.setItemSync(ACCOUNT_KEY, account);
	update({ token: getToken(), account });
}

/// Forgets the token and the cached data on this device.
export async function clearSession(): Promise<void> {
	await SecureStore.deleteItemAsync(TOKEN_KEY);
	storage.removeItemSync(ACCOUNT_KEY);
	update({ token: null, account: null });
	await clearCache();
}

/// Ends the app session on the server (best effort, also offline) and on
/// the device.
export async function signOut(): Promise<void> {
	const token = getToken();
	const server = serverUrl();
	if (token && server) {
		try {
			const init: RequestInit = {
				credentials: 'omit',
				headers: { authorization: `Bearer ${token}` },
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
			// Offline: the session expires on the server.
		}
	}
	await clearSession();
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

/// The session for screens; undefined while loading.
export function useSession(): Session | undefined {
	return useSyncExternalStore(subscribe, () => session);
}
