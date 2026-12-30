import { onlineManager } from '@tanstack/react-query';
import * as Network from 'expo-network';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { syncAll } from './copySync';
import { flush } from './queue';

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

/// The queue first, so the copy comes with what it changed.
const sendAndSync = () => void flush().finally(syncAll);

/// Sends the queued bookings and syncs the kept spaces when the network is
/// back, the account signs in and the app comes to the foreground; the sync
/// also every five minutes while it stays there.
export function useSync(online: boolean, account: string | null) {
	useEffect(() => {
		if (online && account) sendAndSync();
	}, [online, account]);
	useEffect(() => {
		const sub = AppState.addEventListener('change', (state) => {
			if (state === 'active') sendAndSync();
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
