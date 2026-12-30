import { formatQuantity, newMovementId, type Unit } from '@wirestock/client';
import { Alert, Button, Field, Text } from '@wirecore/wirelayer-native';
import { Sheet } from '../ui/Sheet';
import { Check } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { useResolveClassNames } from 'uniwind';
import { t, useLocale } from '../../i18n';
import {
	book,
	inDays,
	unitsOf,
	type BookingKind,
	type Row,
} from '../../lib/booking';
import { locationRows } from '../../lib/nav';
import { useSpace } from '../../lib/spaces';
import { AmountField, useAmount } from './AmountField';
import { DateField } from './DateField';
import { NewPlace } from './NewPlace';
import { PlaceField, usePlace } from './PlaceField';

type Location = { id: string; name: string; parent: { id: string } | null };

/// Receive a product, or consume, move or empty one row. Mounted once per
/// opening: the movement id belongs to that one booking.
export function BookingSheet({
	spaceId,
	kind,
	product,
	row,
	unitId,
	locations,
	onClose,
}: {
	spaceId: string;
	kind: Exclude<BookingKind, 'open'>;
	product: {
		id: string;
		name: string;
		baseUnit: string;
		shelfLifeDays?: number | null;
		units?: Unit[];
	};
	row?: Row;
	/// The unit of a scanned pack.
	unitId?: string;
	locations: Location[];
	onClose: () => void;
}) {
	const locale = useLocale();
	const fg = useResolveClassNames('text-fg').color as string;
	// As a style: a toggled bg class lost the rounded corners on Android.
	const line = useResolveClassNames('bg-line').backgroundColor as string;
	// One booking per opening: a second submit sends the same payload.
	const [{ movementId, suggested }] = useState(() => ({
		movementId: newMovementId(),
		suggested:
			product.shelfLifeDays != null
				? inDays(product.shelfLifeDays)
				: null,
	}));
	const entry = useAmount(unitsOf(useSpace(spaceId).data, product), {
		unitId,
	});
	const receiving = usePlace(
		spaceId,
		locations,
		kind === 'receive' ? product.id : undefined
	);
	const [toLocationId, setToLocationId] = useState<string | null>(null);
	const [expiresOn, setExpiresOn] = useState<string | null>(suggested);
	const [touched, setTouched] = useState(false);
	const [failed, setFailed] = useState(false);
	const targets = useMemo(() => locationRows(locations), [locations]);

	const place = (id: string | null | undefined) => {
		const found = locations.find((l) => l.id === id);
		return found && { id: found.id, name: found.name };
	};
	const booked = kind === 'empty' ? null : entry.amount;
	const quantityBad = kind !== 'empty' && !booked;
	const location = row?.location ?? place(receiving.place?.id);
	const toLocation = place(toLocationId);
	const placeBad =
		!location ||
		(kind === 'move' && (!toLocation || toLocation.id === location.id));
	const amount =
		row && formatQuantity(Number(row.quantity), product.baseUnit, locale);

	function submit() {
		setTouched(true);
		if (quantityBad || placeBad) return;
		try {
			book(
				{
					movementId,
					spaceId,
					type: kind,
					product,
					location,
					...(kind === 'move' && toLocation && { toLocation }),
					row,
					...(booked && {
						quantity: booked.quantity,
						unit: entry.unit,
					}),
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
		<Sheet
			open
			onOpenChange={(open) => !open && onClose()}
			title={t(`booking.${kind}`)}
			description={
				row ? `${product.name}, ${row.location.name}` : product.name
			}
			closeLabel={t('booking.close')}
			footer={
				<Button size="lg" className="flex-1" onPress={submit}>
					{booked && entry.units.length
						? t('booking.bookAmount', {
								amount: formatQuantity(
									booked.base,
									product.baseUnit,
									locale
								),
							})
						: t('booking.book')}
				</Button>
			}
		>
			{/* The sheet body is padded for option lists (px-2); px-3 more lines
			the fields up with the description (px-5). */}
			<View className="gap-4 px-3 py-2">
				{kind === 'empty' ? (
					<Text className="text-base leading-6">
						{t('booking.emptyText', { amount: amount ?? '' })}
					</Text>
				) : (
					<AmountField
						entry={entry}
						baseUnit={product.baseUnit}
						helperText={
							amount
								? t('booking.available', { amount })
								: undefined
						}
						error={
							touched && quantityBad
								? t('booking.quantityInvalid')
								: undefined
						}
					/>
				)}
				{kind === 'receive' && (
					<PlaceField
						spaceId={spaceId}
						locations={locations}
						entry={receiving}
						missing={touched}
					/>
				)}
				{kind === 'move' && row && (
					<Field
						label={t('booking.toLocation')}
						error={
							touched && placeBad
								? t('booking.locationMissing')
								: undefined
						}
					>
						{/* A plain list, not a Tree: no list nested in the sheet's scroll view. */}
						<View
							accessibilityRole="radiogroup"
							accessibilityLabel={t('booking.toLocation')}
						>
							{targets.map((target) => {
								const current = target.id === row.location.id;
								const chosen = target.id === toLocationId;
								return (
									<Pressable
										key={target.id}
										onPress={() =>
											setToLocationId(target.id)
										}
										disabled={current}
										accessibilityRole="radio"
										accessibilityState={{
											checked: chosen,
											disabled: current,
										}}
										className="min-h-11 flex-row items-center gap-3 rounded-lg pr-3"
										style={{
											paddingLeft: 12 + target.depth * 18,
											backgroundColor: chosen
												? line
												: undefined,
										}}
									>
										<Text
											className={`flex-1 text-[15px] ${current ? 'text-muted' : ''}`}
										>
											{current
												? t('booking.current', {
														name: target.label,
													})
												: target.label}
										</Text>
										{chosen && (
											<Check size={18} color={fg} />
										)}
									</Pressable>
								);
							})}
						</View>
						<NewPlace
							spaceId={spaceId}
							onCreated={setToLocationId}
						/>
					</Field>
				)}
				{kind === 'receive' && (
					<Field
						label={t('booking.bestBefore')}
						helperText={
							suggested && expiresOn === suggested
								? t('booking.suggested')
								: undefined
						}
					>
						<DateField
							label={t('booking.bestBefore')}
							description={product.name}
							value={expiresOn}
							onChange={setExpiresOn}
						/>
					</Field>
				)}
				{failed && <Alert status="danger">{t('errors.generic')}</Alert>}
			</View>
		</Sheet>
	);
}
