import { IconButton, Text } from '@wirecore/wirelayer-native';
import { router } from 'expo-router';
import { ChevronDown, Settings } from 'lucide-react-native';
import { Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useResolveClassNames } from 'uniwind';
import { t } from '../../i18n';

/// The screen header instead of the stack header: a large title, with
/// `onPress` a chevron and a muted subtitle (the space and its place), and the
/// settings button.
export function SpaceHeader({
	title,
	subtitle,
	onPress,
}: {
	title: string;
	subtitle?: string;
	onPress?: () => void;
}) {
	const top = useSafeAreaInsets().top;
	const muted = useResolveClassNames('text-muted').color as string;
	const heading = (
		<Text
			variant="title"
			role="heading"
			numberOfLines={1}
			className="shrink text-[26px] leading-8"
		>
			{title}
		</Text>
	);
	return (
		<View
			className="flex-row items-center gap-1 px-4 pb-1"
			style={{ paddingTop: top + 8 }}
		>
			{onPress ? (
				<Pressable
					onPress={onPress}
					accessibilityRole="button"
					accessibilityLabel={t('nav.switch', {
						space: title,
						place: subtitle ?? '',
					})}
					className="min-h-11 flex-1 justify-center"
				>
					<View className="flex-row items-center gap-1.5">
						{heading}
						<ChevronDown size={20} color={muted} />
					</View>
					{subtitle ? (
						<Text variant="muted" numberOfLines={1}>
							{subtitle}
						</Text>
					) : null}
				</Pressable>
			) : (
				<View className="flex-1">{heading}</View>
			)}
			<IconButton
				icon={Settings}
				label={t('settings.open')}
				variant="text"
				size="lg"
				className="-mr-2"
				onPress={() => router.push('/settings')}
			/>
		</View>
	);
}
