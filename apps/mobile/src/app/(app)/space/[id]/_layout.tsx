import {
	router,
	Stack,
	useFocusEffect,
	useLocalSearchParams,
} from 'expo-router';
import { useCallback, useEffect } from 'react';
import { View } from 'react-native';
import { BottomBar } from '../../../../components/nav/BottomBar';
import { useSession } from '../../../../lib/auth';
import { useCopy } from '../../../../lib/copy';
import { openedSpace } from '../../../../lib/copySync';
import { watchSpace } from '../../../../lib/lostSpace';
import { useOnline } from '../../../../lib/network';

// The stock is always below shopping and products, also after a direct link.
export const unstable_settings = { anchor: 'index' };

/// A space's stock, shopping list and products share the bottom bar; each
/// draws its own header. Opening a space keeps an offline copy of it; one that
/// is gone on the server makes room for another.
export default function SpaceLayout() {
	const { id } = useLocalSearchParams<{ id: string }>();
	const account = useSession()?.account ?? null;
	const online = useOnline();
	// A sync drops the copy of a space that is gone: ask then, too.
	const kept = !!useCopy(id);
	useEffect(() => openedSpace(id), [id]);
	useFocusEffect(
		useCallback(() => {
			if (!account || !online) return;
			return watchSpace(account, id, (instead) =>
				instead
					? router.replace(`/space/${instead}?gone=${id}`)
					: router.dismissTo('/')
			);
			// eslint-disable-next-line react-hooks/exhaustive-deps -- see `kept`
		}, [account, id, online, kept])
	);
	return (
		<View className="flex-1 bg-bg">
			<Stack screenOptions={{ headerShown: false }} />
			<BottomBar spaceId={id} />
		</View>
	);
}
