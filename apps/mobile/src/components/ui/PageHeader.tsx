import { IconButton, Text } from '@wirecore/wirelayer-native';
import { router, Stack } from 'expo-router';
import { ChevronLeft } from 'lucide-react-native';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { t } from '../../i18n';

/// Back and the title, in the page instead of the stack's header: then the page
/// starts at the top and a KeyboardAvoidingView around it needs no offset.
export function PageHeader({ title }: { title: string }) {
	const top = useSafeAreaInsets().top;
	return (
		<View
			className="flex-row items-center gap-1 px-4 pb-1"
			style={{ paddingTop: top + 8 }}
		>
			<Stack.Screen options={{ headerShown: false }} />
			<IconButton
				icon={ChevronLeft}
				label={t('product.back')}
				variant="text"
				size="lg"
				className="-ml-3"
				onPress={() => router.back()}
			/>
			<Text
				variant="title"
				role="heading"
				numberOfLines={1}
				className="shrink text-xl leading-8"
			>
				{title}
			</Text>
		</View>
	);
}
