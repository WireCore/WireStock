import {
	formatShortExpiry,
	inUnit,
	newMovementId,
	todayIso,
} from '@wirestock/client';
import {
	Alert,
	Button,
	Field,
	NumberInput,
	Text,
	TreeSelect,
} from '@wirecore/wirelayer-native';
import { useState } from 'react';
import { View } from 'react-native';
import { t, useLocale } from '../../i18n';
import { inBase, unitsOf, type Row } from '../../lib/booking';
import {
	countItem,
	readCount,
	rowKey,
	rowsToCount,
	type RowKey,
	type ShownCount,
	type ShownLine,
} from '../../lib/counts';
import { locationPath } from '../../lib/nav';
import { useProduct } from '../../lib/products';
import { loadedAt, locationTree } from '../../lib/stock';
import { AmountField, UnitField, useAmount } from '../booking/AmountField';
import { Segments } from '../ui/Segments';
import { Sheet } from '../ui/Sheet';
import { enteredText, personOf } from './CountRow';

/// What to count. `choose`: the place is a preset that can be changed, as the
/// product was scanned or searched and not tapped in the list.
export type CountTarget = {
	product: { id: string; name: string; baseUnit: string };
	placeId?: string;
	choose?: true;
	/// The unit of a scanned pack.
	unitId?: string;
};

/// Counts a product at a place, as a sum or row by row. Mounted once per opening:
/// the id belongs to that one count.
export function CountSheet({
	spaceId,
	space,
	count,
	stock,
	locations,
	target,
	onClose,
	onSaved,
}: {
	spaceId: string;
	space: { modules: string[] };
	count: ShownCount;
	stock: Row[];
	locations: {
		id: string;
		name: string;
		parent: { id: string } | null;
	}[];
	target: CountTarget;
	onClose: () => void;
	onSaved: (line: { name: string; placeId: string }) => void;
}) {
	const locale = useLocale();
	const { choose } = target;
	const loaded = useProduct(spaceId, target.product.id).data;
	const { id: productId, name, baseUnit } = loaded ?? target.product;
	const units = unitsOf(space, loaded);
	const [id] = useState(newMovementId);
	const [placeId, setPlaceId] = useState(target.placeId);
	const lineAt = (locationId?: string): ShownLine | undefined =>
		count.lines.find(
			(l) => l.product.id === productId && l.location.id === locationId
		);
	const line = lineAt(placeId);
	const place =
		line?.location ??
		locations.find((l) => l.id === placeId) ??
		stock.find((r) => r.location.id === placeId)?.location;
	const [last] = line?.entries ?? [];
	const wasByRow = !!line?.rows.some((r) => r.counted != null);
	const [byRow, setByRow] = useState(wasByRow);
	/// By `rowKey`; the others show what was counted before.
	const [typed, setTyped] = useState<ReadonlyMap<string, number | null>>(
		new Map()
	);
	const [preset] = useState(() => {
		// The last count as it was entered, if that is still the same amount.
		const unit = units.find(
			(u) =>
				u.name === last?.unitName &&
				inBase(last.unitQuantity ?? '0', u.factor) ===
					Number(last.quantity)
		);
		const unitId = target.unitId ?? unit?.id;
		const again = last && (wasByRow || unitId === unit?.id);
		return {
			unitId,
			initial:
				again && !choose && !wasByRow
					? Number(unit ? last.unitQuantity : last.quantity)
					: null,
		};
	});
	const entry = useAmount(units, { ...preset, read: readCount });
	const { unit } = entry;
	const [touched, setTouched] = useState(false);
	const [failed, setFailed] = useState(false);

	const rows = rowsToCount(
		stock,
		{ productId, locationId: placeId ?? '' },
		line,
		[...typed.keys()]
	).map((r) => {
		const key = rowKey(r);
		const before =
			r.counted === null
				? null
				: unit
					? inUnit(r.counted, unit.factor)
					: Number(r.counted);
		return { ...r, key, value: typed.has(key) ? typed.get(key)! : before };
	});
	const filled = rows.filter((r) => r.value !== null);
	const amounts = filled.map((r) => readCount(r.value, unit));
	const rowsValid = filled.length > 0 && !amounts.includes(null);
	const today = todayIso(new Date());
	const rowText = ({ expiresOn, openedOn }: RowKey) =>
		[
			expiresOn
				? t('stock.bestBefore', {
						date: formatShortExpiry(expiresOn, today, locale),
					})
				: t('count.noDate'),
			openedOn &&
				t('stock.opened', {
					date: formatShortExpiry(openedOn, today, locale),
				}),
		]
			.filter(Boolean)
			.join(', ');

	function save() {
		setTouched(true);
		if (!place || (byRow ? !rowsValid : !entry.amount)) return;
		const counted = {
			id,
			spaceId,
			countId: count.id,
			product: { id: productId, name, baseUnit },
			location: { id: place.id, name: place.name },
			unit,
		};
		try {
			countItem(
				byRow
					? {
							...counted,
							rows: filled.map(({ expiresOn, openedOn }, i) => ({
								expiresOn,
								openedOn,
								quantity: amounts.at(i)!.quantity,
							})),
						}
					: { ...counted, quantity: entry.amount!.quantity },
				stock,
				locale
			);
			onSaved({ name, placeId: place.id });
		} catch {
			setFailed(true);
		}
	}

	return (
		<Sheet
			open
			onOpenChange={(open) => !open && onClose()}
			title={name}
			description={
				choose
					? undefined
					: (locationPath(locations, placeId ?? null) ?? place?.name)
			}
			closeLabel={t('booking.close')}
			footer={
				<Button size="lg" className="flex-1" onPress={save}>
					{t('count.save')}
				</Button>
			}
		>
			{/* Lines the fields up with the title, see BookingSheet. */}
			<View className="gap-4 px-3 py-2">
				{choose && (
					<Field
						label={t('count.place')}
						helperText={
							place
								? (locationPath(locations, place.id) ??
									undefined)
								: undefined
						}
						error={
							touched && !place
								? t('booking.locationMissing')
								: undefined
						}
					>
						<TreeSelect
							items={locationTree(
								locations.filter((l) =>
									count.locationIds.includes(l.id)
								)
							)}
							value={placeId ?? null}
							onValueChange={(next) => {
								setPlaceId(next ?? undefined);
								// Other rows are there.
								setTyped(new Map());
								setByRow(false);
							}}
							placeholder={t('booking.location')}
							size="lg"
						/>
					</Field>
				)}
				{line && last && (
					<Alert status="info">
						{t('count.already', {
							amount: enteredText(last, line, locale),
							name: personOf(last),
							time: loadedAt(Date.parse(last.countedAt), locale),
						})}
					</Alert>
				)}
				{(rows.length > 1 || byRow) && (
					<Segments
						items={[
							{ value: '', label: t('count.asSum') },
							{ value: 'rows', label: t('count.byRow') },
						]}
						value={byRow ? 'rows' : ''}
						onChange={(value) => setByRow(!!value)}
						label={t('count.mode')}
					/>
				)}
				{byRow ? (
					<>
						<UnitField entry={entry} baseUnit={baseUnit} />
						{rows.map((r) => (
							<Field key={r.key} label={rowText(r)}>
								<NumberInput
									value={r.value}
									onValueChange={(value) =>
										setTyped((now) =>
											new Map(now).set(r.key, value)
										)
									}
									size="lg"
									allowNegative={false}
									selectOnFocus
								/>
							</Field>
						))}
						<Text variant="muted">{t('count.rowsHelp')}</Text>
						{touched && !rowsValid && (
							<Alert status="danger" variant="simple">
								{t('count.rowsInvalid')}
							</Alert>
						)}
					</>
				) : (
					<AmountField
						entry={entry}
						baseUnit={baseUnit}
						helperText={t('count.zero')}
						error={
							touched && !entry.amount
								? t('count.invalid')
								: undefined
						}
					/>
				)}
				{failed && <Alert status="danger">{t('errors.generic')}</Alert>}
			</View>
		</Sheet>
	);
}
