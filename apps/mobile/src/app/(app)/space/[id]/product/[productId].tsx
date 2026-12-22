import {
	Alert,
	Button,
	Card,
	EmptyState,
	Spinner,
	Text,
} from '@wirecore/wirelayer-native';
import { newMovementId } from '@wirestock/client';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { BookingSheet } from '../../../../../components/booking/BookingSheet';
import { QueueStatus } from '../../../../../components/booking/QueueStatus';
import { StockRow } from '../../../../../components/stock/StockRow';
import { t, useLocale } from '../../../../../i18n';
import type { BookingKind, Row } from '../../../../../lib/booking';
import { addItem } from '../../../../../lib/shopping';
import { canCreate, useProduct } from '../../../../../lib/products';
import {
	useExpiryDays,
	useLocations,
	useSpace,
	useStock,
} from '../../../../../lib/spaces';

const ROW_ACTIONS = ['consume', 'move', 'empty'] as const;

/// A product with its stock rows: receive it, or consume, move or empty a row.
export default function ProductScreen() {
	useLocale();
	const { id, productId } = useLocalSearchParams<{
		id: string;
		productId: string;
	}>();
	const product = useProduct(id, productId);
	const space = useSpace(id).data;
	const locations = useLocations(id).data ?? [];
	const expiryDays = useExpiryDays().data ?? 7;
	// The unfiltered list of the space screen, shared through the cache.
	const stock = useStock(id, {
		locationId: null,
		search: '',
		expiringWithinDays: null,
	});
	const rows = (stock.data ?? []).filter((r) => r.product.id === productId);
	// Offline the product may not be loaded yet; its rows carry it too.
	const info = product.data ?? rows[0]?.product;
	const writable = canCreate(space);
	const shopping = space?.modules.includes('shopping');
	const [added, setAdded] = useState(false);
	const [failed, setFailed] = useState(false);
	// One shopping item per opening: a double tap adds it once.
	const [shoppingId] = useState(newMovementId);
	const [sheet, setSheet] = useState<{ kind: BookingKind; row?: Row }>();
	return (
		<ScrollView contentContainerClassName="gap-4 p-4">
			<Stack.Screen options={{ title: info?.name ?? '' }} />
			<QueueStatus spaceId={id} />
			{!info && product.isPending && <Spinner />}
			{!info && product.isError && (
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
			{info && writable && (
				<Button
					onPress={() => setSheet({ kind: 'receive' })}
					accessibilityLabel={`${t('booking.receive')}: ${info.name}`}
				>
					{t('booking.receive')}
				</Button>
			)}
			{info && writable && shopping && (
				<Button
					variant="outline"
					disabled={added}
					onPress={() => {
						try {
							addItem(
								id,
								{ productId, productName: info.name },
								shoppingId
							);
							setAdded(true);
						} catch {
							setFailed(true);
						}
					}}
					accessibilityLabel={`${t('shopping.addProduct')}: ${info.name}`}
				>
					{t('shopping.addProduct')}
				</Button>
			)}
			{added && info && (
				<Alert status="success">
					{t('shopping.added', { name: info.name })}
				</Alert>
			)}
			{failed && <Alert status="danger">{t('errors.generic')}</Alert>}
			<Text>{t('product.stock')}</Text>
			{rows.map((row) => (
				<StockRow key={row.id} row={row} expiryDays={expiryDays}>
					{writable && !row.id.startsWith('pending-') && (
						<View className="mt-3 flex-row flex-wrap gap-2">
							{ROW_ACTIONS.map((kind) => (
								<Button
									key={kind}
									size="sm"
									variant="outline"
									onPress={() => setSheet({ kind, row })}
									accessibilityLabel={`${t(`booking.${kind}`)}: ${row.product.name}, ${row.location.name}`}
								>
									{t(`booking.${kind}`)}
								</Button>
							))}
						</View>
					)}
				</StockRow>
			))}
			{stock.data && !rows.length && (
				<EmptyState title={t('product.noStock')} />
			)}
			{sheet && info && (
				<BookingSheet
					spaceId={id}
					kind={sheet.kind}
					product={info}
					row={sheet.row}
					locations={locations}
					onClose={() => setSheet(undefined)}
				/>
			)}
		</ScrollView>
	);
}
