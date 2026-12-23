import { Text } from '@wirecore/wirelayer-native';
import { router, usePathname } from 'expo-router';
import {
	Package,
	ScanBarcode,
	ShoppingCart,
	type LucideIcon,
} from 'lucide-react-native';
import { Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useResolveClassNames } from 'uniwind';
import { t, useLocale } from '../../i18n';
import { openCountBadge } from '../../lib/nav';
import { useShopping, useSpace } from '../../lib/spaces';

// Local instead of WireLayer BottomNavigation: it has no accent centre item
// (see WIRELAYER-LUECKEN.md).
/// The bar under a space's screens: Bestand · Scannen (accent) · Einkauf with
/// the count of open lines. Items sit at the bottom so the labels share one
/// line although the scan pill is taller.
export function BottomBar({ spaceId }: { spaceId: string }) {
	useLocale();
	const bottom = useSafeAreaInsets().bottom;
	const pathname = usePathname();
	const shopping = useSpace(spaceId).data?.modules.includes('shopping');
	const badge = openCountBadge(useShopping(spaceId, !!shopping).data ?? []);
	const onShopping = pathname.endsWith('/shopping');
	const fg = useResolveClassNames('text-fg').color as string;
	const muted = useResolveClassNames('text-muted').color as string;
	const line = useResolveClassNames('bg-line').backgroundColor as string;
	const onAccent = useResolveClassNames('text-on-accent').color as string;

	const item = (
		label: string,
		Icon: LucideIcon,
		current: boolean,
		onPress: () => void,
		count?: string | null
	) => (
		<Pressable
			role="tab"
			aria-selected={current}
			// Only the shopping item has a count.
			accessibilityLabel={
				count ? t('nav.shoppingOpen', { count }) : label
			}
			onPress={onPress}
			className="min-h-14 flex-1 items-center justify-end gap-1 py-1.5"
		>
			{/* Radius and colour as a style: the toggled class rendered square
			corners on Android. */}
			<View
				className="h-8 w-14 items-center justify-center"
				style={{
					borderRadius: 16,
					backgroundColor: current ? line : undefined,
				}}
			>
				<Icon size={22} color={current ? fg : muted} />
				{count ? (
					<View className="absolute -top-1 right-1 h-5 min-w-5 items-center justify-center rounded-full bg-fg px-1">
						<Text className="text-[11px] leading-4 text-bg tabular-nums">
							{count}
						</Text>
					</View>
				) : null}
			</View>
			<Text
				variant={current ? 'title' : 'muted'}
				className="text-xs leading-4"
			>
				{label}
			</Text>
		</Pressable>
	);

	return (
		<View
			role="tablist"
			aria-label={t('nav.bar')}
			className="flex-row border-t border-line bg-bg"
			style={{ paddingBottom: bottom }}
		>
			{item(
				t('nav.stock'),
				Package,
				!onShopping,
				() =>
					pathname === `/space/${spaceId}` ||
					router.dismissTo(`/space/${spaceId}`)
			)}
			<Pressable
				accessibilityRole="button"
				accessibilityLabel={t('nav.scan')}
				onPress={() =>
					router.push({ pathname: '/scan', params: { spaceId } })
				}
				className="min-h-14 flex-1 items-center justify-end gap-1 py-1.5"
			>
				<View className="h-10 w-[72px] items-center justify-center rounded-full bg-accent">
					<ScanBarcode size={22} color={onAccent} />
				</View>
				<Text variant="title" className="text-xs leading-4">
					{t('nav.scan')}
				</Text>
			</Pressable>
			{shopping &&
				item(
					t('nav.shopping'),
					ShoppingCart,
					onShopping,
					() =>
						onShopping ||
						router.navigate(`/space/${spaceId}/shopping`),
					badge
				)}
		</View>
	);
}
