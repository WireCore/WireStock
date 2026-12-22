import { IconButton, Text } from '@wirecore/wirelayer-native';
import { router, Stack } from 'expo-router';
import { Settings } from 'lucide-react-native';
import { View } from 'react-native';
import { t, useLocale } from '../../i18n';
import { useMe } from '../../lib/me';

// shortcut: home without content, the spaces list comes in Task 2 of Release 1c.
export default function Home() {
	useLocale();
	const me = useMe().data;
	return (
		<View className="flex-1 p-4">
			<Stack.Screen
				options={{
					title: t('home.title'),
					headerRight: () => (
						<IconButton
							icon={Settings}
							label={t('settings.open')}
							variant="text"
							onPress={() => router.push('/settings')}
						/>
					),
				}}
			/>
			<Text>{me?.name}</Text>
		</View>
	);
}
