import { Text } from '@wirecore/wirelayer-native';
import { Package, type LucideIcon } from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { Image, Pressable, View } from 'react-native';
import { useResolveClassNames } from 'uniwind';
import { getToken } from '../../lib/auth';
import { serverUrl } from '../../lib/config';
import { thumbUri } from '../../lib/thumbs';

/// A list row of at least 64 px (more with large text): 40 px tile (image, else an icon), title, muted second
/// line and a trailing slot; the whole row is the (>= 44 px) touch target.
/// `children` (e.g. actions) go below it, outside the touch target.
export function ListRow({
	title,
	subtitle,
	icon,
	imageUrl,
	trailing,
	onPress,
	accessibilityLabel,
	children,
}: {
	title: string;
	/// A text or, e.g., a badge.
	subtitle?: ReactNode;
	/// The tile without an image.
	icon?: LucideIcon;
	/// Relative to the server; the files route needs the bearer token.
	imageUrl?: string | null;
	trailing?: ReactNode;
	onPress?: () => void;
	accessibilityLabel?: string;
	children?: ReactNode;
}) {
	const row = (
		<View className="min-h-16 flex-row items-center gap-3 px-4">
			<ImageTile imageUrl={imageUrl} icon={icon} />
			<View className="flex-1">
				<Text numberOfLines={2} className="font-medium">
					{title}
				</Text>
				{typeof subtitle !== 'string' ? (
					subtitle
				) : subtitle ? (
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
	return (
		<View className="border-b border-line">
			{onPress ? (
				<Pressable
					onPress={onPress}
					accessibilityRole="button"
					accessibilityLabel={accessibilityLabel ?? title}
				>
					{row}
				</Pressable>
			) : (
				<View
					accessible
					accessibilityLabel={accessibilityLabel ?? title}
				>
					{row}
				</View>
			)}
			{children}
		</View>
	);
}

/// The product tile: the image (on the device, else from the server), else the
/// muted icon; 40 px, `large` 96 px.
export function ImageTile({
	imageUrl,
	icon: Icon = Package,
	large,
}: {
	/// Relative to the server; the files route needs the bearer token.
	imageUrl?: string | null;
	icon?: LucideIcon;
	large?: boolean;
}) {
	const token = getToken();
	const server = serverUrl();
	const [failed, setFailed] = useState(false);
	const local = imageUrl ? thumbUri(imageUrl) : null;
	const muted = useResolveClassNames('text-muted').color as string;
	return (
		<View
			className={
				large
					? 'size-24 items-center justify-center overflow-hidden rounded-[14px] border border-line bg-bg-2'
					: 'size-10 items-center justify-center overflow-hidden rounded-lg bg-bg-2'
			}
		>
			{imageUrl && server && !failed ? (
				<Image
					source={
						local
							? { uri: local }
							: {
									uri: `${server}${imageUrl}`,
									headers: token
										? { authorization: `Bearer ${token}` }
										: undefined,
								}
					}
					className={large ? 'size-24' : 'size-10'}
					onError={() => setFailed(true)}
					accessibilityIgnoresInvertColors
				/>
			) : (
				<Icon size={large ? 32 : 20} color={muted} />
			)}
		</View>
	);
}
