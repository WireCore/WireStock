import {
	Alert,
	Button,
	EmptyState,
	IconButton,
	Spinner,
	Text,
} from '@wirecore/wirelayer-native';
import { newMovementId } from '@wirestock/client';
import { router, useLocalSearchParams } from 'expo-router';
import { ChevronLeft, Pencil, Plus, ShoppingCart } from 'lucide-react-native';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BookingSheet } from '../../../../../components/booking/BookingSheet';
import { QueueStatus } from '../../../../../components/booking/QueueStatus';
import { StockRow } from '../../../../../components/stock/StockRow';
import { ImageTile } from '../../../../../components/ui/ListRow';
import { t, useLocale } from '../../../../../i18n';
import type { BookingKind, Row } from '../../../../../lib/booking';
import { isNew, useStock } from '../../../../../lib/shownStock';
import { addItem } from '../../../../../lib/shopping';
import { canCreate, canEdit, useProduct } from '../../../../../lib/products';
import {
	useExpiryDays,
	useLocations,
	useSpace,
} from '../../../../../lib/spaces';

const ROW_ACTIONS = ['consume', 'move', 'empty'] as const;

/// A product with its stock rows: receive it, or consume, move or empty a row.
export default function ProductScreen() {
	useLocale();
	const top = useSafeAreaInsets().top;
	const { id, productId } = useLocalSearchParams<{
		id: string;
		productId: string;
	}>();
	const product = useProduct(id, productId);
	const space = useSpace(id).data;
	const locations = useLocations(id).data ?? [];
	const settingsDays = useExpiryDays().data ?? 3;
	const expiryDays =
		space && !space.modules.includes('expiry') ? null : settingsDays;
	const stock = useStock(id, {
		locationId: null,
		search: '',
		expiringWithinDays: null,
		productId,
	});
	const rows = stock.data ?? [];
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
		<View className="flex-1">
			<View
				className="flex-row justify-between px-4 pb-1"
				style={{ paddingTop: top + 8 }}
			>
				<IconButton
					icon={ChevronLeft}
					label={t('product.back')}
					variant="text"
					size="lg"
					className="-ml-3"
					onPress={() => router.back()}
				/>
				{product.data && canEdit(space) && (
					<IconButton
						icon={Pencil}
						label={`${t('product.edit')}: ${product.data.name}`}
						variant="text"
						size="lg"
						className="-mr-3"
						onPress={() =>
							router.push({
								pathname: '/edit-product',
								params: { spaceId: id, productId },
							})
						}
					/>
				)}
			</View>
			<ScrollView contentContainerClassName="gap-5 pb-4 pt-2">
				<View className="gap-5 px-4">
					{!info && product.isPending && <Spinner />}
					{!info && product.isError && (
						<Alert status="danger">{t('product.error')}</Alert>
					)}
					{info && (
						<View className="flex-row items-center gap-4">
							<ImageTile imageUrl={info.imageUrl} large />
							<View className="flex-1 gap-1.5">
								<Text
									variant="title"
									role="heading"
									className="text-[22px] leading-[26px]"
								>
									{info.name}
								</Text>
								<Text variant="muted">
									{t('product.unitLine', {
										unit: info.baseUnit,
									})}
								</Text>
								{product.data?.codes.length ? (
									<Text className="font-mono text-sm">
										{product.data.codes.join(', ')}
									</Text>
								) : null}
							</View>
						</View>
					)}
					{info && writable && (
						<View className="flex-row gap-2">
							<Button
								size="lg"
								className="flex-1"
								leadingIcon={Plus}
								onPress={() => setSheet({ kind: 'receive' })}
								accessibilityLabel={`${t('booking.receive')}: ${info.name}`}
							>
								{t('booking.receive')}
							</Button>
							{shopping && (
								<Button
									variant="outline"
									size="lg"
									className="flex-1"
									leadingIcon={ShoppingCart}
									disabled={added}
									onPress={() => {
										try {
											addItem(
												id,
												{
													productId,
													productName: info.name,
												},
												shoppingId
											);
											setAdded(true);
										} catch {
											setFailed(true);
										}
									}}
									accessibilityLabel={`${t('shopping.addProduct')}: ${info.name}`}
								>
									{t('shopping.title')}
								</Button>
							)}
						</View>
					)}
					{added && info && (
						<Alert status="success">
							{t('shopping.added', { name: info.name })}
						</Alert>
					)}
					{failed && (
						<Alert status="danger">{t('errors.generic')}</Alert>
					)}
					<QueueStatus spaceId={id} />
				</View>
				<View>
					<Text variant="label" role="heading" className="px-4 pb-1">
						{t('product.stock')}
					</Text>
					{rows.map((row) => (
						<StockRow
							key={row.id}
							row={row}
							expiryDays={expiryDays}
							place
						>
							{writable && !isNew(row) && (
								<View className="flex-row gap-2 px-4 pb-3">
									{ROW_ACTIONS.map((kind) => (
										<Button
											key={kind}
											variant="outline"
											className="h-11 flex-1 px-2"
											onPress={() =>
												setSheet({ kind, row })
											}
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
						<EmptyState size="sm" title={t('product.noStock')} />
					)}
				</View>
			</ScrollView>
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
		</View>
	);
}
