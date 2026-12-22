import { Stack, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import { BottomBar } from '../../../../components/nav/BottomBar';

// The stock is always below shopping and products, also after a direct link.
export const unstable_settings = { anchor: 'index' };

/// A space's stock, shopping list and products share the bottom bar; each
/// draws its own header.
export default function SpaceLayout() {
	const { id } = useLocalSearchParams<{ id: string }>();
	return (
		<View className="flex-1 bg-bg">
			<Stack screenOptions={{ headerShown: false }} />
			<BottomBar spaceId={id} />
		</View>
	);
}
