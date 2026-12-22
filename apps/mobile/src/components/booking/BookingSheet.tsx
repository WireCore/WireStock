import { newMovementId, parseQuantity } from '@wirestock/client';
import {
	Alert,
	Button,
	DatePicker,
	Drawer,
	Field,
	Input,
	Text,
	TreeSelect,
} from '@wirecore/wirelayer-native';
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { t, useLocale } from '../../i18n';
import { book, type BookingKind, type Row } from '../../lib/booking';
import { locationTree } from '../../lib/stock';

type Location = { id: string; name: string; parent: { id: string } | null };

/// The local date `days` from today, as `YYYY-MM-DD`.
function inDays(days: number): string {
	const d = new Date();
	d.setDate(d.getDate() + days);
	const p = (n: number) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/// Receive a product, or consume, move or empty one row. Mounted once per
/// opening: the movement id belongs to that one booking.
export function BookingSheet({
	spaceId,
	kind,
	product,
	row,
	locations,
	onClose,
}: {
	spaceId: string;
	kind: BookingKind;
	product: {
		id: string;
		name: string;
		baseUnit: string;
		shelfLifeDays?: number | null;
	};
	row?: Row;
	locations: Location[];
	onClose: () => void;
}) {
	const locale = useLocale();
	// One booking per opening: a second submit sends the same payload.
	const [{ movementId, occurredAt }] = useState(() => ({
		movementId: newMovementId(),
		occurredAt: new Date().toISOString(),
	}));
	const [quantity, setQuantity] = useState('1');
	const [locationId, setLocationId] = useState<string | null>(null);
	const [toLocationId, setToLocationId] = useState<string | null>(null);
	const [expiresOn, setExpiresOn] = useState<string | null>(
		product.shelfLifeDays != null ? inDays(product.shelfLifeDays) : null
	);
	const [touched, setTouched] = useState(false);
	const [failed, setFailed] = useState(false);
	const tree = useMemo(() => locationTree(locations), [locations]);

	const place = (id: string | null) => {
		const found = locations.find((l) => l.id === id);
		return found && { id: found.id, name: found.name };
	};
	const q = kind === 'empty' ? null : parseQuantity(quantity);
	const quantityBad = kind !== 'empty' && (q === null || Number(q) <= 0);
	const location = row?.location ?? place(locationId);
	const toLocation = place(toLocationId);
	const placeBad =
		!location ||
		(kind === 'move' && (!toLocation || toLocation.id === location.id));

	function submit() {
		setTouched(true);
		if (quantityBad || placeBad) return;
		try {
			book(
				{
					movementId,
					occurredAt,
					spaceId,
					type: kind,
					product,
					location,
					...(kind === 'move' && toLocation && { toLocation }),
					row,
					...(q && { quantity: q }),
					...(kind === 'receive' && { expiresOn }),
				},
				locale
			);
			onClose();
		} catch {
			setFailed(true);
		}
	}

	return (
		<Drawer
			open
			onOpenChange={(open) => !open && onClose()}
			title={`${t(`booking.${kind}`)} – ${product.name}`}
			description={row?.location.name}
			closeLabel={t('booking.close')}
			footer={
				<Button onPress={submit} accessibilityLabel={t('booking.book')}>
					{t('booking.book')}
				</Button>
			}
		>
			<View className="gap-4">
				{kind === 'receive' && (
					<Field
						label={t('booking.location')}
						error={
							touched && !location
								? t('booking.locationMissing')
								: undefined
						}
					>
						<TreeSelect
							items={tree}
							value={locationId}
							onValueChange={setLocationId}
							placeholder={t('booking.location')}
						/>
					</Field>
				)}
				{kind === 'move' && (
					<Field
						label={t('booking.toLocation')}
						error={
							touched && placeBad
								? t('booking.locationMissing')
								: undefined
						}
					>
						<TreeSelect
							items={tree}
							value={toLocationId}
							onValueChange={setToLocationId}
							placeholder={t('booking.toLocation')}
						/>
					</Field>
				)}
				{kind === 'empty' ? (
					<Text>{t('booking.emptyText')}</Text>
				) : (
					<Field
						label={t('booking.quantity', {
							unit: product.baseUnit,
						})}
						error={
							touched && quantityBad
								? t('booking.quantityInvalid')
								: undefined
						}
					>
						<Input
							value={quantity}
							onChangeText={setQuantity}
							keyboardType="decimal-pad"
							selectTextOnFocus
						/>
					</Field>
				)}
				{kind === 'receive' && (
					<Field label={t('booking.bestBefore')}>
						<DatePicker
							value={expiresOn}
							onValueChange={setExpiresOn}
							clearable
							closeLabel={t('booking.close')}
						/>
					</Field>
				)}
				{failed && <Alert status="danger">{t('errors.generic')}</Alert>}
			</View>
		</Drawer>
	);
}
