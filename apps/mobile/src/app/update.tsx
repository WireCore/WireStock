import { Button, Card, Text } from '@wirecore/wirelayer-native';
import { router } from 'expo-router';
import { View } from 'react-native';
import { t, useLocale } from '../i18n';

/// Shown while the server speaks a newer API than this app.
export default function Update() {
	useLocale();
	return (
		<View className="flex-1 justify-center p-6">
			<Card title={t('update.title')}>
				<View className="gap-4">
					<Text>{t('update.text')}</Text>
					<Button
						variant="outline"
						onPress={() => router.push('/settings')}
					>
						{t('settings.open')}
					</Button>
				</View>
			</Card>
		</View>
	);
}
