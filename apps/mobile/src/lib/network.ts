import { onlineManager } from '@tanstack/react-query';
import * as Network from 'expo-network';
import { useEffect } from 'react';

/// Tells React Query when the device is offline, so it pauses requests and
/// keeps showing the cached data.
export function useOnline(): boolean {
	const state = Network.useNetworkState();
	const online =
		state.isInternetReachable !== false && state.isConnected !== false;
	useEffect(() => onlineManager.setOnline(online), [online]);
	return online;
}
