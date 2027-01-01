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
import { forgetSpace, insteadOf } from '../../../../lib/context';
import { openedSpace } from '../../../../lib/copySync';
import { useAllSpaces } from '../../../../lib/spaces';

// The stock is always below shopping and products, also after a direct link.
export const unstable_settings = { anchor: 'index' };

/// A space's stock, shopping list and products share the bottom bar; each
/// draws its own header. Opening a space keeps an offline copy of it; one that
/// is gone on the server makes room for another.
export default function SpaceLayout() {
	const { id } = useLocalSearchParams<{ id: string }>();
	const account = useSession()?.account ?? null;
	const instead = insteadOf(id, useAllSpaces(!!account));
	useEffect(() => openedSpace(id), [id]);
	useFocusEffect(
		useCallback(() => {
			if (!account || instead === undefined) return;
			forgetSpace(account, id);
			if (instead) router.replace(`/space/${instead}?gone=${id}`);
			else router.dismissTo('/');
		}, [account, id, instead])
	);
	return (
		<View className="flex-1 bg-bg">
			<Stack screenOptions={{ headerShown: false }} />
			<BottomBar spaceId={id} />
		</View>
	);
}
