import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { refreshCounts } from '../../lib/counts';

/// Others count at the same time.
const REFRESH_MS = 30_000;

/// Keeps the counts of a space up to date while the page is in front.
export const useCountRefresh = (spaceId: string) =>
	useFocusEffect(
		useCallback(() => {
			void refreshCounts(spaceId);
			const timer = setInterval(
				() => void refreshCounts(spaceId),
				REFRESH_MS
			);
			return () => clearInterval(timer);
		}, [spaceId])
	);
