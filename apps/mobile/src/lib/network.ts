import { onlineManager } from '@tanstack/react-query';
import * as Network from 'expo-network';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { confirmServer, serverUrl } from './config';
import { syncAll } from './copySync';

const SYNC_MS = 5 * 60_000;

/// Tells React Query when the device is offline, so it pauses requests and
/// keeps showing the cached data.
export function useOnline(): boolean {
	const state = Network.useNetworkState();
	const online =
		state.isInternetReachable !== false && state.isConnected !== false;
	useEffect(() => onlineManager.setOnline(online), [online]);
	return online;
}

/// Sends the queued bookings and syncs the kept spaces when the network is
/// back, the account signs in, the app comes to the foreground and every five
/// minutes while it stays there. `ready`: the server answered and is new
/// enough; until then nothing goes out.
export function useSync(
	online: boolean,
	account: string | null,
	ready: boolean
) {
	const server = serverUrl();
	useEffect(() => {
		confirmServer(ready ? server : undefined);
		if (ready && online && account) void syncAll();
	}, [online, account, ready, server]);
	useEffect(() => {
		const sub = AppState.addEventListener('change', (state) => {
			if (state === 'active') void syncAll();
		});
		const timer = setInterval(() => {
			if (AppState.currentState === 'active') void syncAll();
		}, SYNC_MS);
		return () => {
			sub.remove();
			clearInterval(timer);
		};
	}, []);
}
