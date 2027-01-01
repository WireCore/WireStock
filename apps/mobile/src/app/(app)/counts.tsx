import {
	Alert,
	Badge,
	EmptyState,
	Progress,
	Spinner,
	Text,
} from '@wirecore/wirelayer-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { ClipboardList, CloudOff } from 'lucide-react-native';
import { useCallback } from 'react';
import { Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { QueueStatus } from '../../components/booking/QueueStatus';
import { OfflineBanner } from '../../components/stock/OfflineBanner';
import { ModulePage } from '../../components/nav/ModulePage';
import { PageHeader } from '../../components/ui/PageHeader';
import { t, useLocale } from '../../i18n';
import {
	countersOf,
	progressOf,
	refreshCounts,
	useCounts,
	type ShownCount,
} from '../../lib/counts';
import { useOnline } from '../../lib/network';
import { useSpace } from '../../lib/spaces';

/// The open stock counts of a space. They are started and closed in the web app.
export default function CountsScreen() {
	const { spaceId } = useLocalSearchParams<{ spaceId: string }>();
	return (
		<ModulePage spaceId={spaceId} module="inventory">
			<Counts />
		</ModulePage>
	);
}

function Counts() {
	useLocale();
	const { spaceId } = useLocalSearchParams<{ spaceId: string }>();
	const online = useOnline();
	const { bottom } = useSafeAreaInsets();
	const space = useSpace(spaceId).data;
	const counts = useCounts(spaceId);
	useFocusEffect(useCallback(() => void refreshCounts(spaceId), [spaceId]));
	return (
		<View className="flex-1">
			<PageHeader title={t('count.title')} subtitle={space?.name} />
			<ScrollView
				contentContainerClassName="grow gap-4 px-4 pt-2"
				contentContainerStyle={{ paddingBottom: bottom + 16 }}
				refreshControl={
					<RefreshControl
						refreshing={counts.isRefetching}
						onRefresh={() => void refreshCounts(spaceId)}
					/>
				}
			>
				{!online && counts.data && (
					<OfflineBanner updatedAt={counts.updatedAt} />
				)}
				<QueueStatus spaceId={spaceId} />
				{counts.data?.map((count) => (
					<CountCard
						key={count.id}
						count={count}
						onPress={() =>
							router.push({
								pathname: '/count',
								params: { spaceId, id: count.id },
							})
						}
					/>
				))}
				{counts.data?.length === 0 && (
					<EmptyState
						className="flex-1 justify-center"
						icon={ClipboardList}
						headingLevel={2}
						title={t('count.none')}
						description={t('count.noneText')}
					/>
				)}
				{!counts.data &&
					(!online ? (
						<EmptyState
							className="flex-1 justify-center"
							icon={CloudOff}
							headingLevel={2}
							title={t('net.offline')}
							description={t('net.neverLoaded')}
						/>
					) : counts.isError ? (
						<Alert status="danger">{t('count.error')}</Alert>
					) : (
						<Spinner />
					))}
			</ScrollView>
		</View>
	);
}

function CountCard({
	count,
	onPress,
}: {
	count: ShownCount;
	onPress: () => void;
}) {
	const { counted, total } = progressOf(count);
	const { mine, others } = countersOf(count);
	const state =
		count.status === 'submitted'
			? { variant: 'warn' as const, text: t('count.submitted') }
			: counted === 0
				? { variant: 'outline' as const, text: t('count.notStarted') }
				: { variant: 'info' as const, text: t('count.running') };
	const progress = counted
		? t('count.progress', {
				counted: String(counted),
				total: String(total),
			})
		: t('count.notBegun');
	const people = [...(mine ? [t('count.you')] : []), ...others].join(', ');
	return (
		<Pressable
			onPress={onPress}
			accessibilityRole="button"
			accessibilityLabel={[count.name, state.text, progress, people]
				.filter(Boolean)
				.join(', ')}
			className="gap-3 rounded-2xl border border-line bg-card p-4 active:opacity-80"
		>
			<View className="flex-row items-center justify-between gap-2">
				<Text className="min-w-0 flex-1 font-sans-semibold text-base">
					{count.name}
				</Text>
				<Badge variant={state.variant}>{state.text}</Badge>
			</View>
			<Text className="text-[13px] text-muted">
				{[progress, people].filter(Boolean).join(' · ')}
			</Text>
			<Progress
				value={counted}
				max={Math.max(total, 1)}
				label={progress}
				hideLabel
				showValue={false}
				size="xs"
			/>
		</Pressable>
	);
}
