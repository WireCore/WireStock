import { onlineManager } from '@tanstack/react-query';
import * as Network from 'expo-network';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { flush } from './queue';

/// Tells React Query when the device is offline, so it pauses requests and
/// keeps showing the cached data.
export function useOnline(): boolean {
	const state = Network.useNetworkState();
	const online =
		state.isInternetReachable !== false && state.isConnected !== false;
	useEffect(() => onlineManager.setOnline(online), [online]);
	return online;
}

/// Sends the queued bookings when the network is back, the account signs in
/// and the app comes to the foreground.
export function useQueueFlush(online: boolean, account: string | null) {
	useEffect(() => {
		if (online && account) void flush();
	}, [online, account]);
	useEffect(() => {
		const sub = AppState.addEventListener('change', (state) => {
			if (state === 'active') void flush();
		});
		return () => sub.remove();
	}, []);
}
