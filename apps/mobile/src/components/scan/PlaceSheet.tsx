import { Alert, Button, Text } from '@wirecore/wirelayer-native';
import { router } from 'expo-router';
import { House, Move } from 'lucide-react-native';
import { View } from 'react-native';
import { t } from '../../i18n';
import {
	parentText,
	type LabelledPlace,
	type LabelTarget,
} from '../../lib/labels';
import { useOnline } from '../../lib/network';
import { canCreate } from '../../lib/products';
import { useStock } from '../../lib/shownStock';
import { useExpiryDays, useSpace } from '../../lib/spaces';
import { StockRow } from '../stock/StockRow';
import { ListRow } from '../ui/ListRow';
import { Sheet } from '../ui/Sheet';

/// More rows are in the stock list; a sheet draws all it has.
const MAX_ROWS = 20;

/// What a scanned place holds and what can be done there. `switched`: it is in
/// another space than the scanner was opened for.
export function PlaceSheet({
	place,
	switched,
	onMove,
	onClose,
}: {
	place: LabelledPlace;
	switched: boolean;
	onMove: () => void;
	onClose: () => void;
}) {
	const { spaceId, id } = place;
	const online = useOnline();
	const space = useSpace(spaceId).data;
	const settingsDays = useExpiryDays().data ?? 3;
	const stock = useStock(spaceId, {
		locationId: id,
		search: '',
		expiringWithinDays: null,
	});
	const rows = stock.data ?? [];
	const writable = canCreate(space);
	const description = [parentText(place), place.movable && t('label.movable')]
		.filter(Boolean)
		.join(', ');
	const openStock = () =>
		router.replace({
			pathname: '/space/[id]',
			params: { id: spaceId, placeId: id },
		});
	return (
		<Sheet
			open
			onOpenChange={(open) => !open && onClose()}
			title={place.name}
			description={description || undefined}
			closeLabel={t('booking.close')}
			footer={
				<View className="w-full gap-2">
					{place.movable && writable && (
						<Button
							size="lg"
							block
							leadingIcon={Move}
							disabled={!online}
							onPress={onMove}
						>
							{t('label.moveNamed', { name: place.name })}
						</Button>
					)}
					<View className="flex-row gap-2">
						<Button
							variant="outline"
							size="lg"
							className="flex-1"
							onPress={openStock}
						>
							{t('label.openStock')}
						</Button>
						{writable && (
							<Button
								variant="outline"
								size="lg"
								className="flex-1"
								onPress={() =>
									router.replace({
										pathname: '/scan-mode',
										params: {
											spaceId,
											placeId: id,
											placeName: place.name,
										},
									})
								}
							>
								{t('label.receiveHere')}
							</Button>
						)}
					</View>
				</View>
			}
		>
			<View className="gap-3 py-2">
				{switched && (
					<View className="px-3">
						<Alert status="info">
							{t('label.switched', { space: space?.name ?? '' })}
						</Alert>
					</View>
				)}
				{place.movable && writable && !online && (
					<View className="px-3">
						<Alert status="warn" title={t('net.offline')}>
							{t('label.moveOffline')}
						</Alert>
					</View>
				)}
				<View>
					{rows.slice(0, MAX_ROWS).map((row) => (
						<StockRow
							key={row.id}
							row={row}
							expiryDays={
								space && !space.modules.includes('expiry')
									? null
									: settingsDays
							}
							onPress={() =>
								router.replace(
									`/space/${spaceId}/product/${row.product.id}`
								)
							}
						/>
					))}
				</View>
				{!rows.length && (
					<Text variant="muted" className="px-3">
						{t(
							stock.data
								? 'label.empty'
								: stock.isError || !online
									? 'stock.error'
									: 'copy.loading'
						)}
					</Text>
				)}
				{rows.length > MAX_ROWS && (
					<Text variant="muted" className="px-3">
						{t('label.more', {
							count: String(rows.length - MAX_ROWS),
						})}
					</Text>
				)}
			</View>
		</Sheet>
	);
}

/// The spaces that have a scanned product, when the open one does not.
export function ProductSpaces({
	target,
	onClose,
}: {
	target: Extract<LabelTarget, { kind: 'product' }>;
	onClose: () => void;
}) {
	return (
		<Sheet
			open
			onOpenChange={(open) => !open && onClose()}
			title={target.product.name}
			description={t('label.chooseSpace')}
			closeLabel={t('booking.close')}
		>
			{target.spaces.map((space) => (
				<ListRow
					key={space.id}
					icon={House}
					title={space.name || t('nav.bar')}
					onPress={() =>
						router.replace(
							`/space/${space.id}/product/${target.product.id}`
						)
					}
				/>
			))}
		</Sheet>
	);
}
