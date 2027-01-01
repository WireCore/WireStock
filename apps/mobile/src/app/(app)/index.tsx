import {
	Alert,
	Badge,
	EmptyState,
	Spinner,
	Text,
} from '@wirecore/wirelayer-native';
import { router, useNavigation } from 'expo-router';
import { ChevronRight, House } from 'lucide-react-native';
import { useEffect, useRef } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useResolveClassNames } from 'uniwind';
import { ContextSwitch, useChoice } from '../../components/nav/ContextSwitch';
import { SpaceHeader } from '../../components/nav/SpaceHeader';
import { OfflineBanner } from '../../components/stock/OfflineBanner';
import { ListRow } from '../../components/ui/ListRow';
import { t, useLocale } from '../../i18n';
import { useSession } from '../../lib/auth';
import { groupSpaces, loadLastSpace } from '../../lib/context';
import { watchSpace } from '../../lib/lostSpace';
import { useMe } from '../../lib/me';
import { spaceFlags } from '../../lib/nav';
import { useOnline } from '../../lib/network';
import { openedByTap } from '../../lib/push';
import { useSpaces } from '../../lib/spaces';

/// Per launch: the remembered space opens once, or another one when it is gone;
/// going back shows the list.
let reopened = false;

export default function Home() {
	// Edge to edge: room for the Android navigation bar.
	const bottom = useSafeAreaInsets().bottom;
	useLocale();
	const online = useOnline();
	const account = useSession()?.account ?? null;
	const meId = useMe().data?.id;
	const context = useChoice();
	const spaces = useSpaces(context.choice);
	const muted = useResolveClassNames('text-muted').color as string;

	const navigation = useNavigation();
	const opened = useRef(false);
	useEffect(() => {
		const last = account && loadLastSpace(account);
		if (reopened || openedByTap() || opened.current || !last) return;
		if (!spaces.data) return;
		const open = (path: `/space/${string}`) => {
			opened.current = reopened = true;
			router.push(path);
		};
		if (spaces.data.some((s) => s.id === last))
			return open(`/space/${last}`);
		return watchSpace(account, last, (instead) => {
			if (instead && navigation.isFocused())
				open(`/space/${instead}?gone=${last}`);
		});
	}, [account, navigation, spaces.data]);

	return (
		<View className="flex-1">
			<SpaceHeader title={t('home.title')} />
			<ScrollView
				contentContainerClassName="grow gap-6 px-4 pt-2"
				contentContainerStyle={{ paddingBottom: 16 + bottom }}
				refreshControl={
					<RefreshControl
						refreshing={spaces.isRefetching}
						onRefresh={() => void spaces.refetch()}
					/>
				}
			>
				{!online && <OfflineBanner updatedAt={spaces.dataUpdatedAt} />}
				<ContextSwitch {...context} />
				{spaces.isPending && online && <Spinner />}
				{spaces.isError && (
					<Alert status="danger">{t('spaces.error')}</Alert>
				)}
				{spaces.data?.length === 0 && (
					<EmptyState
						icon={House}
						title={t('spaces.none')}
						description={t('spaces.noneText')}
						headingLevel={2}
						className="flex-1 justify-center"
					/>
				)}
				{groupSpaces(spaces.data ?? []).map((group) => (
					<View key={group.owner} className="gap-1">
						<Text variant="label" role="heading">
							{group.owner}
						</Text>
						<View className="-mx-4">
							{group.spaces.map((space) => {
								const { shared, readOnly } = spaceFlags(
									space,
									meId
								);
								return (
									<ListRow
										key={space.id}
										icon={House}
										title={space.name}
										// Unknown until me loads: neither, not a flash of the mode.
										subtitle={
											!meId
												? undefined
												: shared
													? t('spaces.shared')
													: t(
															`spaces.mode.${space.mode}`
														)
										}
										accessibilityLabel={
											readOnly
												? `${space.name}, ${t('spaces.readOnly')}`
												: space.name
										}
										trailing={
											<View className="flex-row items-center gap-2">
												{readOnly && (
													<Badge variant="outline">
														{t('spaces.readOnly')}
													</Badge>
												)}
												<ChevronRight
													size={18}
													color={muted}
												/>
											</View>
										}
										onPress={() =>
											router.push(`/space/${space.id}`)
										}
									/>
								);
							})}
						</View>
					</View>
				))}
			</ScrollView>
		</View>
	);
}
