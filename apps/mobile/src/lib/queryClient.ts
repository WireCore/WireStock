import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import {
	persistQueryClientRestore,
	persistQueryClientSubscribe,
	type PersistQueryClientOptions,
} from '@tanstack/query-persist-client-core';
import { QueryClient } from '@tanstack/react-query';
import { API_VERSION } from './config';
import { storage } from './storage';

/// How long the last loaded data stays readable offline.
const MAX_AGE = 7 * 24 * 3_600_000;

export const queryClient = new QueryClient({
	defaultOptions: { queries: { gcTime: MAX_AGE } },
});

/// The buster being saved; null while signed out.
let saving: string | null = null;

const persister = createAsyncStoragePersister({
	storage,
	key: 'wirestock.cache',
	// A throttled write scheduled before sign-out or an account switch is
	// dropped: its buster is no longer the one being saved.
	serialize: (client) => {
		if (client.buster !== saving) throw new Error('stale cache write');
		return JSON.stringify(client);
	},
});

/// First query-key parts kept on the device. Stock, places and products are
/// in the offline copy (`copy.ts`).
export const PERSISTED = new Set([
	'me',
	'spaces',
	'space',
	'shopping',
	'settings',
	'assignees',
]);

/// Whether a query is kept on the device.
export const shouldPersist = (queryKey: readonly unknown[]): boolean =>
	PERSISTED.has(String(queryKey[0]));

/// Another account or API version discards the persisted cache.
export function cacheBuster(accountId: string, apiVersion = API_VERSION) {
	return `${accountId}:${apiVersion}`;
}

let unsubscribe: (() => void) | undefined;

/// Restores the cache persisted for this account and keeps saving it; null
/// stops saving.
export async function persistFor(accountId: string | null): Promise<void> {
	unsubscribe?.();
	unsubscribe = undefined;
	saving = accountId && cacheBuster(accountId);
	if (!accountId) return;
	const options: PersistQueryClientOptions = {
		queryClient,
		persister,
		maxAge: MAX_AGE,
		buster: cacheBuster(accountId),
		dehydrateOptions: {
			shouldDehydrateQuery: (query) =>
				query.state.status === 'success' &&
				shouldPersist(query.queryKey),
		},
	};
	await persistQueryClientRestore(options);
	unsubscribe = persistQueryClientSubscribe(options);
}

/// Empties the cache in memory and on the device.
export async function clearCache(): Promise<void> {
	await persistFor(null);
	queryClient.clear();
	await persister.removeClient();
}
