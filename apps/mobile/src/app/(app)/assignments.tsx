import {
	Alert,
	Badge,
	EmptyState,
	Spinner,
	Text,
} from '@wirecore/wirelayer-native';
import { router, useLocalSearchParams } from 'expo-router';
import { CloudOff, HandHelping, ScanBarcode } from 'lucide-react-native';
import { useState } from 'react';
import { FlatList, Pressable, RefreshControl, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useResolveClassNames } from 'uniwind';
import { QueueStatus } from '../../components/booking/QueueStatus';
import { ModulePage } from '../../components/nav/ModulePage';
import { ListRow } from '../../components/ui/ListRow';
import { PageHeader } from '../../components/ui/PageHeader';
import { Segments } from '../../components/ui/Segments';
import { t, useLocale } from '../../i18n';
import { useSession } from '../../lib/auth';
import { dueOf, useAssignments } from '../../lib/devices';
import { isOff } from '../../lib/more';
import { useOnline } from '../../lib/network';
import { useSpace } from '../../lib/spaces';

/// The devices that are out, the overdue ones first. With the module off they
/// can still come back.
export default function AssignmentsScreen() {
	const { spaceId } = useLocalSearchParams<{ spaceId: string }>();
	const out = useAssignments(spaceId).data;
	return (
		<ModulePage
			spaceId={spaceId}
			module="assignments"
			still={!!out?.length}
		>
			<Assignments />
		</ModulePage>
	);
}

function Assignments() {
	const locale = useLocale();
	const { spaceId } = useLocalSearchParams<{ spaceId: string }>();
	const online = useOnline();
	const { bottom } = useSafeAreaInsets();
	const account = useSession()?.account;
	const space = useSpace(spaceId).data;
	const [view, setView] = useState('all');
	const { data, isError, isRefetching, refetch } = useAssignments(spaceId);
	const mine = view === 'mine';
	const shown =
		data && mine ? data.filter((a) => a.person.userId === account) : data;
	const onAccent = useResolveClassNames('text-on-accent').color as string;
	return (
		<View className="flex-1">
			<PageHeader title={t('out.title')} subtitle={space?.name} />
			<View className="px-4 pb-2">
				<Segments
					items={[
						{ value: 'mine', label: t('out.mine') },
						{ value: 'all', label: t('out.all') },
					]}
					value={view}
					onChange={setView}
					label={t('out.view')}
				/>
			</View>
			<FlatList
				className="flex-1"
				data={shown ?? []}
				keyExtractor={(a) => a.id}
				contentContainerStyle={{ flexGrow: 1, paddingBottom: 16 }}
				refreshControl={
					<RefreshControl
						refreshing={isRefetching}
						onRefresh={refetch}
					/>
				}
				ListHeaderComponent={
					<View className="gap-4 px-4">
						{isOff(space, 'assignments') && (
							<Alert status="info">{t('out.off')}</Alert>
						)}
						<QueueStatus spaceId={spaceId} />
					</View>
				}
				renderItem={({ item: a }) => {
					const due = dueOf(a.dueOn, space?.timezone, locale);
					const number = t('device.serial', { code: a.lot.code });
					const waiting = a.waiting && t('shopping.waiting');
					return (
						<ListRow
							title={a.product.name}
							imageUrl={a.product.imageUrl}
							subtitle={
								<>
									<Text className="text-sm text-muted">
										{a.person.name}
									</Text>
									<Text
										numberOfLines={1}
										className="text-sm text-muted"
									>
										{[number, waiting]
											.filter(Boolean)
											.join(' · ')}
									</Text>
								</>
							}
							trailing={
								<Badge variant={due.late ? 'danger' : 'soft'}>
									{due.text}
								</Badge>
							}
							accessibilityLabel={[
								a.product.name,
								number,
								a.person.name,
								due.text,
								waiting,
							]
								.filter(Boolean)
								.join(', ')}
							onPress={() =>
								router.push({
									pathname: '/device',
									params: { spaceId, lotId: a.lot.id },
								})
							}
						/>
					);
				}}
				ListEmptyComponent={
					shown ? (
						<EmptyState
							className="flex-1 justify-center"
							icon={HandHelping}
							headingLevel={2}
							title={t(mine ? 'out.noneMine' : 'out.none')}
							description={t('out.noneText')}
						/>
					) : !online ? (
						<EmptyState
							className="flex-1 justify-center"
							icon={CloudOff}
							headingLevel={2}
							title={t('net.offline')}
							description={t('net.neverLoaded')}
						/>
					) : isError ? (
						<View className="p-4">
							<Alert status="danger">{t('out.error')}</Alert>
						</View>
					) : (
						<Spinner />
					)
				}
			/>
			<View
				className="border-t border-line px-4 pt-3"
				style={{ paddingBottom: bottom + 12 }}
			>
				{/* Local: WireLayer's Button has no accent colour. */}
				<Pressable
					accessibilityRole="button"
					onPress={() =>
						router.push({ pathname: '/scan', params: { spaceId } })
					}
					className="min-h-12 flex-row items-center justify-center gap-2 rounded-full bg-accent px-5 active:opacity-80"
				>
					<ScanBarcode size={20} color={onAccent} />
					<Text className="shrink text-center font-sans-semibold text-base text-on-accent">
						{t('out.scan')}
					</Text>
				</Pressable>
			</View>
		</View>
	);
}
