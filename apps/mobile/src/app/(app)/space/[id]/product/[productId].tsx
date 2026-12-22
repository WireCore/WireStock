import {
	Alert,
	Card,
	EmptyState,
	Spinner,
	Text,
} from '@wirecore/wirelayer-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { ScrollView, View } from 'react-native';
import { StockRow } from '../../../../../components/stock/StockRow';
import { t, useLocale } from '../../../../../i18n';
import { useProduct } from '../../../../../lib/products';
import { useExpiryDays, useStock } from '../../../../../lib/spaces';

// Task 4 adds booking here; for now the product and its stock rows.
export default function ProductScreen() {
	useLocale();
	const { id, productId } = useLocalSearchParams<{
		id: string;
		productId: string;
	}>();
	const product = useProduct(id, productId);
	const expiryDays = useExpiryDays().data ?? 7;
	// The unfiltered list of the space screen, shared through the cache.
	const stock = useStock(id, {
		locationId: null,
		search: '',
		expiringWithinDays: null,
	});
	const rows = (stock.data ?? []).filter((r) => r.product.id === productId);
	return (
		<ScrollView contentContainerClassName="gap-4 p-4">
			<Stack.Screen options={{ title: product.data?.name ?? '' }} />
			{product.isPending && <Spinner />}
			{product.isError && (
				<Alert status="danger">{t('product.error')}</Alert>
			)}
			{product.data && (
				<Card
					title={product.data.name}
					subtitle={product.data.baseUnit}
				>
					<View className="gap-1">
						<Text>{t('product.codes')}</Text>
						{product.data.codes.length ? (
							product.data.codes.map((c) => (
								<Text key={c}>{c}</Text>
							))
						) : (
							<Text>{t('product.noCodes')}</Text>
						)}
					</View>
				</Card>
			)}
			<Text>{t('product.stock')}</Text>
			{rows.map((row) => (
				<StockRow key={row.id} row={row} expiryDays={expiryDays} />
			))}
			{stock.data && !rows.length && (
				<EmptyState title={t('product.noStock')} />
			)}
		</ScrollView>
	);
}
