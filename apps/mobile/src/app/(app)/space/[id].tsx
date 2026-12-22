import {
	Alert,
	Button,
	EmptyState,
	SearchField,
	Spinner,
	TreeSelect,
} from '@wirecore/wirelayer-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { FlatList, RefreshControl, View } from 'react-native';
import { QueueStatus } from '../../../components/booking/QueueStatus';
import { OfflineBanner } from '../../../components/stock/OfflineBanner';
import { StockRow } from '../../../components/stock/StockRow';
import { t, useLocale } from '../../../i18n';
import { useSession } from '../../../lib/auth';
import { saveLastSpace } from '../../../lib/context';
import { useOnline } from '../../../lib/network';
import { canCreate } from '../../../lib/products';
import {
	useExpiryDays,
	useLocations,
	useSpace,
	useStock,
} from '../../../lib/spaces';
import { locationTree } from '../../../lib/stock';

export default function SpaceScreen() {
	useLocale();
	const { id } = useLocalSearchParams<{ id: string }>();
	const online = useOnline();
	const account = useSession()?.account;
	const space = useSpace(id).data;
	const [search, setSearch] = useState('');
	const [debounced, setDebounced] = useState('');
	const [locationId, setLocationId] = useState<string | null>(null);
	const locations = useLocations(id).data;
	const expiryDays = useExpiryDays().data ?? 7;
	const stock = useStock(id, {
		locationId,
		search: debounced.trim(),
		expiringWithinDays: null,
	});
	const tree = useMemo(() => locationTree(locations ?? []), [locations]);

	useEffect(() => {
		if (account) saveLastSpace(account, id);
	}, [account, id]);
	useEffect(() => {
		const timer = setTimeout(() => setDebounced(search), 300);
		return () => clearTimeout(timer);
	}, [search]);

	return (
		<View className="flex-1">
			<Stack.Screen options={{ title: space?.name ?? t('home.title') }} />
			<FlatList
				contentContainerClassName="gap-3 p-4"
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
					<View className="gap-3">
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
						<View className="flex-row gap-3">
							<View className="flex-1">
								<Button
									onPress={() =>
										router.push({
											pathname: '/scan',
											params: { spaceId: id },
										})
									}
									accessibilityLabel={t('scan.open')}
								>
									{t('scan.open')}
								</Button>
							</View>
							{canCreate(space) && (
								<View className="flex-1">
									<Button
										variant="outline"
										onPress={() =>
											router.push({
												pathname: '/new-product',
												params: { spaceId: id },
											})
										}
										accessibilityLabel={t('product.new')}
									>
										{t('product.new')}
									</Button>
								</View>
							)}
						</View>
						{space?.modules.includes('shopping') && (
							<Button
								variant="outline"
								onPress={() =>
									router.push(`/space/${id}/shopping`)
								}
								accessibilityLabel={t('shopping.open')}
							>
								{t('shopping.title')}
							</Button>
						)}
						<SearchField
							value={search}
							onValueChange={setSearch}
							label={t('stock.search')}
							placeholder={t('stock.search')}
						/>
						<TreeSelect
							items={tree}
							value={locationId}
							onValueChange={setLocationId}
							placeholder={t('stock.location')}
							aria-label={t('stock.locationLabel')}
							clearable
							clearLabel={t('stock.clearLocation')}
						/>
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
		</View>
	);
}
