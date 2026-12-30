import { formatQuantity } from '@wirestock/client';
import { Alert, EmptyState, Spinner, Text } from '@wirecore/wirelayer-native';
import { router, useLocalSearchParams } from 'expo-router';
import { CloudOff, Package } from 'lucide-react-native';
import { RefreshControl, ScrollView, View } from 'react-native';
import { OfflineBanner } from '../../../../components/stock/OfflineBanner';
import { ListRow } from '../../../../components/ui/ListRow';
import { PageHeader } from '../../../../components/ui/PageHeader';
import { t, useLocale } from '../../../../i18n';
import { useOnline } from '../../../../lib/network';
import { useLowStock, useSpace } from '../../../../lib/spaces';

/// The products of a space below their minimum, where a message about it leads.
export default function LowStockScreen() {
	const locale = useLocale();
	const { id } = useLocalSearchParams<{ id: string }>();
	const online = useOnline();
	const space = useSpace(id).data;
	const low = useLowStock(id);
	return (
		<View className="flex-1">
			<PageHeader title={t('lowStock.title')} subtitle={space?.name} />
			<ScrollView
				contentContainerClassName="grow gap-3 py-2"
				refreshControl={
					<RefreshControl
						refreshing={low.isRefetching}
						onRefresh={() => void low.refetch()}
					/>
				}
			>
				{!online && low.data && (
					<View className="px-4">
						<OfflineBanner updatedAt={low.dataUpdatedAt} />
					</View>
				)}
				{!!low.data?.length && (
					<View>
						{low.data.map(({ product, onHand, minQuantity }) => {
							const amount = (quantity: string) =>
								formatQuantity(
									Number(quantity),
									product.baseUnit,
									locale
								);
							const min = t('lowStock.of', {
								min: amount(minQuantity),
							});
							return (
								<ListRow
									key={product.id}
									title={product.name}
									subtitle={min}
									imageUrl={product.imageUrl}
									accessibilityLabel={[
										product.name,
										amount(onHand),
										min,
									].join(', ')}
									trailing={
										<Text className="font-medium tabular-nums">
											{amount(onHand)}
										</Text>
									}
									onPress={() =>
										router.push(
											`/space/${id}/product/${product.id}`
										)
									}
								/>
							);
						})}
					</View>
				)}
				{low.data?.length === 0 && !space && online && <Spinner />}
				{low.data?.length === 0 && space && (
					<EmptyState
						className="flex-1 justify-center"
						icon={Package}
						headingLevel={2}
						{...(space.modules.includes('minStock')
							? {
									title: t('lowStock.none'),
									description: t('lowStock.noneText'),
								}
							: {
									title: t('lowStock.off'),
									description: t('lowStock.offText'),
								})}
					/>
				)}
				{!low.data &&
					(!online ? (
						<EmptyState
							className="flex-1 justify-center"
							icon={CloudOff}
							headingLevel={2}
							title={t('net.offline')}
							description={t('net.neverLoaded')}
						/>
					) : low.isError ? (
						<View className="px-4">
							<Alert status="danger">{t('lowStock.error')}</Alert>
						</View>
					) : (
						<Spinner />
					))}
			</ScrollView>
		</View>
	);
}
