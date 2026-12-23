import { IconButton, Text } from '@wirecore/wirelayer-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Settings } from 'lucide-react-native';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Logo } from '../components/ui/Logo';
import { t, useLocale } from '../i18n';

/// Shown while the server speaks a newer API than this app, or an older one
/// (`?server=old`); the settings (other server, sign out) are the only way out.
export default function Update() {
	useLocale();
	const old = useLocalSearchParams<{ server?: string }>().server === 'old';
	const top = useSafeAreaInsets().top;
	return (
		<View className="flex-1 justify-center gap-4 px-6">
			<Logo size={72} />
			<Text
				role="heading"
				className="font-sans-semibold text-[28px] leading-8 tracking-[-1.1px]"
			>
				{t(old ? 'update.serverTitle' : 'update.title')}
			</Text>
			<Text variant="muted" className="text-base leading-6">
				{t(old ? 'update.serverText' : 'update.text')}
			</Text>
			{/* Last, so it stays above the content. */}
			<View className="absolute right-2" style={{ top: top + 4 }}>
				<IconButton
					icon={Settings}
					label={t('settings.open')}
					variant="text"
					size="lg"
					onPress={() => router.push('/settings')}
				/>
			</View>
		</View>
	);
}
