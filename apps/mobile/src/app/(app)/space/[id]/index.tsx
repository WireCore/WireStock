import {
	Alert,
	EmptyState,
	IconButton,
	SearchField,
	Spinner,
} from '@wirecore/wirelayer-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Plus } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { FlatList, RefreshControl, View } from 'react-native';
import { QueueStatus } from '../../../../components/booking/QueueStatus';
import { PlacePicker } from '../../../../components/nav/PlacePicker';
import { SpaceHeader } from '../../../../components/nav/SpaceHeader';
import { OfflineBanner } from '../../../../components/stock/OfflineBanner';
import { StockRow } from '../../../../components/stock/StockRow';
import { t, useLocale } from '../../../../i18n';
import { useSession } from '../../../../lib/auth';
import { saveLastSpace } from '../../../../lib/context';
import { locationPath } from '../../../../lib/nav';
import { useOnline } from '../../../../lib/network';
import { canCreate } from '../../../../lib/products';
import {
	useExpiryDays,
	useLocations,
	useSpace,
	useStock,
} from '../../../../lib/spaces';

export default function SpaceScreen() {
	useLocale();
	const { id } = useLocalSearchParams<{ id: string }>();
	const online = useOnline();
	const account = useSession()?.account;
	const space = useSpace(id).data;
	const [search, setSearch] = useState('');
	const [debounced, setDebounced] = useState('');
	const [locationId, setLocationId] = useState<string | null>(null);
	const [picking, setPicking] = useState(false);
	const locations = useLocations(id).data;
	const expiryDays = useExpiryDays().data ?? 7;
	const stock = useStock(id, {
		locationId,
		search: debounced.trim(),
		expiringWithinDays: null,
	});

	useEffect(() => {
		if (account) saveLastSpace(account, id);
	}, [account, id]);
	useEffect(() => {
		const timer = setTimeout(() => setDebounced(search), 300);
		return () => clearTimeout(timer);
	}, [search]);

	return (
		<View className="flex-1">
			<SpaceHeader
				title={space?.name ?? t('home.title')}
				subtitle={
					locationPath(locations ?? [], locationId) ??
					t('nav.allPlaces')
				}
				onPress={() => setPicking(true)}
			/>
			<FlatList
				data={stock.data ?? []}
				keyExtractor={(row) => row.id}
				renderItem={({ item }) => (
					<StockRow
						row={item}
						expiryDays={expiryDays}
						onPress={() =>
							router.push(
								`/space/${id}/product/${item.product.id}`
							)
						}
					/>
				)}
				refreshControl={
					<RefreshControl
						refreshing={stock.isRefetching}
						onRefresh={() => void stock.refetch()}
					/>
				}
				ListHeaderComponent={
					<View className="gap-3 p-4">
						{!online && (
							<OfflineBanner updatedAt={stock.dataUpdatedAt} />
						)}
						<QueueStatus spaceId={id} />
						{space?.readOnlyReason && (
							<Alert status="warn">
								{t(
									space.readOnlyReason === 'SUSPENDED'
										? 'spaces.readOnlySuspended'
										: 'spaces.readOnlyPrivate'
								)}
							</Alert>
						)}
						<View className="flex-row items-center gap-2">
							<View className="flex-1">
								<SearchField
									value={search}
									onValueChange={setSearch}
									label={t('stock.search')}
									placeholder={t('stock.search')}
								/>
							</View>
							{canCreate(space) && (
								<IconButton
									icon={Plus}
									label={t('product.new')}
									variant="outline"
									size="lg"
									onPress={() =>
										router.push({
											pathname: '/new-product',
											params: { spaceId: id },
										})
									}
								/>
							)}
						</View>
						{stock.isPending &&
							(online ? (
								<Spinner />
							) : (
								<Alert status="warn">{t('net.noData')}</Alert>
							))}
						{stock.isError && (
							<Alert status="danger">{t('stock.error')}</Alert>
						)}
					</View>
				}
				ListEmptyComponent={
					stock.data ? (
						<EmptyState
							title={t('stock.none')}
							description={t('stock.noneText')}
						/>
					) : undefined
				}
			/>
			{picking && (
				<PlacePicker
					spaceId={id}
					locationId={locationId}
					onLocation={(next) => {
						setLocationId(next);
						setPicking(false);
					}}
					onClose={() => setPicking(false)}
				/>
			)}
		</View>
	);
}
