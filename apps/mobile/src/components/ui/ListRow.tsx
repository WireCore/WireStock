import { Text } from '@wirecore/wirelayer-native';
import { Package, type LucideIcon } from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { Image, Pressable, View } from 'react-native';
import { useResolveClassNames } from 'uniwind';
import { getToken } from '../../lib/auth';
import { serverUrl } from '../../lib/config';

/// A 64 px list row: 40 px tile (image, else an icon), title, muted second
/// line and a trailing slot; the whole row is the (>= 44 px) touch target.
export function ListRow({
	title,
	subtitle,
	icon: Icon = Package,
	imageUrl,
	trailing,
	onPress,
	accessibilityLabel,
}: {
	title: string;
	subtitle?: string;
	/// The tile without an image.
	icon?: LucideIcon;
	/// Relative to the server; the files route needs the bearer token.
	imageUrl?: string | null;
	trailing?: ReactNode;
	onPress?: () => void;
	accessibilityLabel?: string;
}) {
	const token = getToken();
	const server = serverUrl();
	const [failed, setFailed] = useState(false);
	const muted = useResolveClassNames('text-muted').color as string;
	const row = (
		<View className="h-16 flex-row items-center gap-3 border-b border-line px-4">
			<View className="size-10 items-center justify-center overflow-hidden rounded-lg bg-bg-2">
				{imageUrl && server && !failed ? (
					<Image
						source={{
							uri: `${server}${imageUrl}`,
							headers: token
								? { authorization: `Bearer ${token}` }
								: undefined,
						}}
						className="size-10"
						onError={() => setFailed(true)}
						accessibilityIgnoresInvertColors
					/>
				) : (
					<Icon size={20} color={muted} />
				)}
			</View>
			<View className="flex-1">
				<Text numberOfLines={1} className="font-medium">
					{title}
				</Text>
				{subtitle ? (
					<Text numberOfLines={1} className="text-sm text-muted">
						{subtitle}
					</Text>
				) : null}
			</View>
			{trailing ? (
				<View className="items-end gap-1">{trailing}</View>
			) : null}
		</View>
	);
	return onPress ? (
		<Pressable
			onPress={onPress}
			accessibilityRole="button"
			accessibilityLabel={accessibilityLabel ?? title}
		>
			{row}
		</Pressable>
	) : (
		<View accessible accessibilityLabel={accessibilityLabel ?? title}>
			{row}
		</View>
	);
}
