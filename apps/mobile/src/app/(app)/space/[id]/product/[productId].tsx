import {
	Alert,
	Button,
	EmptyState,
	IconButton,
	Spinner,
	Text,
} from '@wirecore/wirelayer-native';
import { todayIso, unitContent } from '@wirestock/client';
import { router, useLocalSearchParams } from 'expo-router';
import { ChevronLeft, Pencil, Plus, ShoppingCart } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BookingSheet } from '../../../../../components/booking/BookingSheet';
import { OpenSheet } from '../../../../../components/booking/OpenSheet';
import { QueueStatus } from '../../../../../components/booking/QueueStatus';
import { StockRow } from '../../../../../components/stock/StockRow';
import { ImageTile } from '../../../../../components/ui/ListRow';
import { t, useLocale } from '../../../../../i18n';
import {
	customText,
	shownFields,
	useFields,
} from '../../../../../lib/customFields';
import type { BookingKind, Row } from '../../../../../lib/booking';
import {
	canUndo,
	markState,
	undoMark,
	useQueue,
} from '../../../../../lib/queue';
import { isNew, useStock } from '../../../../../lib/shownStock';
import { rowText } from '../../../../../lib/lots';
import { markAlmostEmpty } from '../../../../../lib/shopping';
import { canCreate, canEdit, useProduct } from '../../../../../lib/products';
import {
	useExpiryDays,
	useLocations,
	useSpace,
} from '../../../../../lib/spaces';

const ROW_ACTIONS = ['consume', 'open', 'move', 'empty'] as const;
/// A device is one piece: it is not opened, and empty is a withdrawal.
const DEVICE_ACTIONS = ['consume', 'move'] as const;
const isDevice = (row: Row) => row.lot?.kind === 'serial';
/// How long a mark as almost empty can be taken back.
const UNDO_MS = 8000;
/// The same with a screen reader, which has to get there first.
const UNDO_READER_MS = 60_000;

/// A product with its stock rows: receive it, or consume, open, move or empty a
/// row. `unitId`: it was opened by the code of a pack.
export default function ProductScreen() {
	const locale = useLocale();
	const top = useSafeAreaInsets().top;
	const { id, productId, unitId } = useLocalSearchParams<{
		id: string;
		productId: string;
		unitId?: string;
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
	const today = todayIso(new Date());
	const units = product.data?.units ?? [];
	const fields = useFields(id).data;
	const custom =
		fields && product.data ? shownFields(fields, product.data) : [];
	const scanned = units.find((u) => u.id === unitId);
	/// The mark that can be taken back for a few seconds.
	const [mark, setMark] = useState<string>();
	useEffect(() => {
		if (!mark) return;
		const end = (ms: number) => setTimeout(() => setMark(undefined), ms);
		let timer = end(UNDO_MS);
		let over = false;
		void AccessibilityInfo.isScreenReaderEnabled().then((on) => {
			if (!on || over) return;
			clearTimeout(timer);
			timer = end(UNDO_READER_MS);
		});
		return () => {
			over = true;
			clearTimeout(timer);
		};
	}, [mark]);
	const queue = useQueue();
	// Refused it is in „Prüfen“ and not on the list.
	const marked = mark && markState(mark, queue);
	const [failed, setFailed] = useState(false);
	const [sheet, setSheet] = useState<{ kind: BookingKind; row?: Row }>();
	const canOpen = (row: Row) =>
		expiryDays !== null &&
		!row.openedOn &&
		!isDevice(row) &&
		Number(row.quantity) > 0;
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
								{scanned && (
									<Text variant="muted">
										{t('product.scanned', {
											unit: scanned.name,
											content: unitContent(
												scanned,
												units,
												info.baseUnit,
												locale
											),
										})}
									</Text>
								)}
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
									// A double tap marks it once.
									disabled={!!mark}
									onPress={() => {
										try {
											setMark(markAlmostEmpty(id, info));
											setFailed(false);
										} catch {
											setFailed(true);
										}
									}}
									accessibilityLabel={`${t('shopping.almostEmpty')}: ${info.name}`}
								>
									{t('shopping.almostEmpty')}
								</Button>
							)}
						</View>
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
							onPress={
								isDevice(row) && row.lotId
									? () =>
											router.push({
												pathname: '/device',
												params: {
													spaceId: id,
													lotId: row.lotId,
												},
											})
									: undefined
							}
						>
							{writable && !isNew(row) && (
								<View className="flex-row flex-wrap gap-2 px-4 pb-3">
									{(isDevice(row)
										? DEVICE_ACTIONS
										: ROW_ACTIONS
									)
										.filter(
											(kind) =>
												kind !== 'open' || canOpen(row)
										)
										.map((kind) => (
											<Button
												key={kind}
												variant="outline"
												// Four of them stand in two lines.
												className={`h-11 grow px-2 ${canOpen(row) ? 'basis-[45%]' : 'basis-0'}`}
												onPress={() =>
													setSheet({ kind, row })
												}
												accessibilityLabel={`${t(`booking.${kind}`)}: ${[
													row.product.name,
													row.location.name,
													rowText(row, today, locale),
												].join(', ')}`}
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
				{custom.length > 0 && (
					<View className="gap-3 px-4">
						<Text variant="label" role="heading">
							{t('fields.title')}
						</Text>
						{custom.map(({ field, value }) => (
							<View key={field.id} accessible className="gap-0.5">
								<Text variant="muted" className="text-sm">
									{field.name}
								</Text>
								{value === null ? (
									<Text className="text-sm text-warn">
										{t('fields.missing')}
									</Text>
								) : (
									<Text>
										{customText(field, value, locale)}
									</Text>
								)}
							</View>
						))}
					</View>
				)}
			</ScrollView>
			{mark && marked && (
				<View className="absolute inset-x-4 bottom-4">
					<Alert
						status={marked === 'sent' ? 'success' : 'info'}
						title={
							marked === 'sent'
								? t('shopping.marked')
								: `${t('shopping.almostEmpty')}: ${t('shopping.waiting')}`
						}
						actions={
							// Not when the product was on the list before.
							canUndo(mark) && (
								<Button
									variant="outline"
									className="min-h-11 self-start"
									onPress={() => {
										undoMark(mark);
										setMark(undefined);
									}}
								>
									{t('shopping.undo')}
								</Button>
							)
						}
					/>
				</View>
			)}
			{sheet?.kind === 'open' && sheet.row && info && (
				<OpenSheet
					spaceId={id}
					product={info}
					row={sheet.row}
					onClose={() => setSheet(undefined)}
				/>
			)}
			{sheet && sheet.kind !== 'open' && info && (
				<BookingSheet
					spaceId={id}
					kind={sheet.kind}
					product={info}
					row={sheet.row}
					unitId={unitId}
					locations={locations}
					onClose={() => setSheet(undefined)}
				/>
			)}
		</View>
	);
}
