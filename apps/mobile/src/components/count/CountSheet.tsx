import {
	formatQuantity,
	formatShortExpiry,
	formatUnits,
	todayIso,
} from '@wirestock/client';
import {
	Alert,
	Button,
	Field,
	NumberInput,
	Text,
} from '@wirecore/wirelayer-native';
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { t, useLocale } from '../../i18n';
import { unitsOf, type Device, type Row } from '../../lib/booking';
import { copyLots, useCopy } from '../../lib/copy';
import {
	countItem,
	countsByLot,
	countsDevices,
	fieldKey,
	inPlace,
	lastCounted,
	readCount,
	rowKey,
	rowsToCount,
	seenRows,
	typedRows,
	withKnownLots,
	type RowKey,
	type ShownCount,
	type ShownLine,
} from '../../lib/counts';
import { findItems, lotLabel, lotText } from '../../lib/lots';
import { locationPath } from '../../lib/nav';
import { useProduct } from '../../lib/products';
import { expiryOf, loadedAt } from '../../lib/stock';
import { AmountField, UnitField, useAmount } from '../booking/AmountField';
import { DateField } from '../booking/DateField';
import { Picker } from '../ui/Picker';
import { Segments } from '../ui/Segments';
import { Sheet } from '../ui/Sheet';
import { enteredText, personOf } from './CountRow';
import { CountPlace } from './CountPlace';
import { DeviceCountSheet } from './DeviceCountSheet';

/// What to count. `choose`: the place is a preset that can be changed, as the
/// product was scanned or searched and not tapped in the list.
export type CountTarget = {
	/// The id of the count that comes out of it, new with every opening.
	id: string;
	product: { id: string; name: string; baseUnit: string };
	placeId?: string;
	choose?: true;
	/// The unit of a scanned pack.
	unitId?: string;
	/// The one whose number was scanned.
	device?: Device;
};

export type CountSheetProps = {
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
	/// Devices are counted, which has a camera of its own: there is one at a time.
	onDevices: () => void;
	/// A code that one read.
	onRead: (code: string) => void;
};
/// The place, which the sheet may change.
export type AtPlace = {
	placeId: string | undefined;
	setPlaceId: (id: string | undefined) => void;
};

/// Counts a product at a place, devices one by one. Mounted once per opening
/// (`key`).
export function CountSheet(props: CountSheetProps) {
	const { spaceId, count, stock, target } = props;
	const [placeId, setPlaceId] = useState(target.placeId);
	const loaded = useProduct(spaceId, target.product.id).data;
	const productId = loaded?.id ?? target.product.id;
	const devices =
		!!target.device ||
		countsDevices(
			{ tracking: loaded?.tracking },
			stock,
			{ productId, locationId: placeId ?? '' },
			count.lines.find(
				(l) => l.product.id === productId && l.location.id === placeId
			)
		);
	const Kind = devices ? DeviceCountSheet : AmountCountSheet;
	return <Kind {...props} placeId={placeId} setPlaceId={setPlaceId} />;
}

/// As a sum or row by row. All fields start empty: what was counted before is
/// only a hint, as it may be wrong by now.
function AmountCountSheet({
	spaceId,
	space,
	count,
	stock,
	locations,
	target,
	placeId,
	setPlaceId,
	onClose,
	onSaved,
}: CountSheetProps & AtPlace) {
	const locale = useLocale();
	const { id, choose } = target;
	const loaded = useProduct(spaceId, target.product.id).data;
	const { id: productId, name, baseUnit } = loaded ?? target.product;
	const units = unitsOf(space, loaded);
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
	const byLotAt = (locationId = '') =>
		countsByLot(
			{ tracking: loaded?.tracking },
			stock,
			{ productId, locationId },
			lineAt(locationId)
		);
	const { byLot, must } = byLotAt(placeId);
	const [rowwise, setByRow] = useState<boolean>();
	// Decided once the product is known: how it is tracked decides it.
	if (loaded && rowwise === undefined) setByRow(wasByRow || byLot);
	// A sum would not say which batch was counted.
	const byRow = must || (rowwise ?? (wasByRow || byLot));
	const copied = useCopy(spaceId)?.version;
	const lots = useMemo(
		() =>
			copied === undefined
				? []
				: copyLots(spaceId, { productId }).filter(
						(l) => l.kind === 'batch'
					),
		[copied, spaceId, productId]
	);
	/// By `rowKey`; also the rows added for a date that is not in stock.
	const [entries, setEntries] = useState<ReadonlyMap<string, number | null>>(
		new Map()
	);
	// The receipt of a batch may be sent while the sheet is open.
	const typed = withKnownLots(entries, lots);
	const type = (key: string, value: number | null) =>
		setEntries((now) => new Map(withKnownLots(now, lots)).set(key, value));
	// The unit of the last count, if the product still has it.
	const [unitId] = useState(
		() => target.unitId ?? units.find((u) => u.name === last?.unitName)?.id
	);
	const entry = useAmount(units, {
		// Units that load late: not under an amount typed for a row.
		unitId: typed.size ? undefined : unitId,
		initial: null,
		read: readCount,
	});
	const { unit } = entry;
	const [touched, setTouched] = useState(false);
	const [failed, setFailed] = useState(false);
	const [adding, setAdding] = useState<'open' | 'there'>();
	/// The rows in the order they first had here.
	const [seen, setSeen] = useState<ReturnType<typeof seenRows>>([]);
	/// Asked whether batches may stay uncounted.
	const [asking, setAsking] = useState(false);
	// Handed in meanwhile: the server would refuse it.
	const off = count.status !== 'running';

	const counting = rowsToCount(
		stock,
		{ productId, locationId: placeId ?? '' },
		line,
		[...typed.keys()],
		byLot ? lots : undefined
	);
	const shown = seenRows(counting, seen);
	if (shown !== seen) setSeen(shown);
	const rows = inPlace(counting, shown);
	/// What can be counted although it does not lie here by the stock.
	const others = byLot
		? [
				...lots.map((l) => ({
					value: rowKey({ lotId: l.id, pile: true }),
					label: lotText(l),
				})),
				{
					value: rowKey({ lotId: null }),
					label: t('lot.without.batch'),
				},
			].filter(({ value }) => !rows.some((r) => rowKey(r) === value))
		: [];
	const entered = typedRows(rows, typed, unit);
	const hintOf = (counted: string | null) =>
		counted !== null && lastCounted(counted, baseUnit, locale, unit);
	const today = todayIso(new Date());
	const rowText = ({
		lot,
		lotId,
		openedOn,
		lotDates = [null],
		...r
	}: RowKey & { lotDates?: (string | null)[] }) => {
		// Of a batch the date it has, a pile has no other.
		const expiresOn = expiryOf({ ...r, lot });
		return [
			lotId !== undefined &&
				lotLabel({ lot, product: { tracking: 'batch' } }),
			expiresOn
				? t('stock.bestBefore', {
						date: formatShortExpiry(expiresOn, today, locale),
					})
				: lotDates
						.map((date) =>
							date
								? t('count.lotDate', {
										date: formatShortExpiry(
											date,
											today,
											locale
										),
									})
								: t('count.noDate')
						)
						.join(' / '),
			openedOn &&
				t('stock.opened', {
					date: formatShortExpiry(openedOn, today, locale),
				}),
			// Else it reads like another pack opened on that day.
			openedOn && lot?.expiresOn && !r.expiresOn && t('count.undated'),
		]
			.filter(Boolean)
			.join(', ');
	};

	const missing = (
		[
			['count.rowsMissing', entered.missing.filter((r) => !r.added)],
			[
				byLot ? 'count.lotMissing' : 'count.addedMissing',
				entered.missing.filter((r) => r.added),
			],
		] as const
	)
		.filter(([, of]) => of.length)
		.map(([key, of]) => t(key, { rows: of.map(rowText).join('; ') }))
		.join('. ');

	/// Some batches were not counted: may they stay as they are?
	const unsure =
		asking && byRow && byLot && entered.valid && entered.left.length > 0;
	const problem = failed
		? t('errors.generic')
		: !touched
			? undefined
			: !place
				? t('booking.locationMissing')
				: byRow
					? entered.valid
						? undefined
						: missing || t('count.rowsInvalid')
					: entry.amount
						? undefined
						: t('count.invalid');

	/// What is under the field of a row: the last count, and what a typed amount
	/// in a unit makes.
	function rowHelp(key: string, counted: string | null) {
		const amount = readCount(typed.get(key) ?? null, unit);
		return [
			unit &&
				amount &&
				t('booking.unitSum', {
					entered: formatUnits(
						Number(amount.quantity),
						unit.name,
						locale
					),
					base: formatQuantity(amount.base, baseUnit, locale),
				}),
			hintOf(counted),
		]
			.filter(Boolean)
			.join(' ');
	}

	function addRow(expiresOn: string | null) {
		if (!expiresOn) return;
		const key = rowKey({ expiresOn });
		if (
			rows.some(
				(r) =>
					rowKey(r) === key ||
					(!r.openedOn && r.lotDates?.includes(expiresOn))
			)
		)
			return setAdding('there');
		type(key, null);
		setAdding(undefined);
	}

	function save(without = false) {
		setTouched(true);
		if (off || !place || (byRow ? !entered.valid : !entry.amount)) return;
		if (byRow && byLot && entered.left.length && !without)
			return setAsking(true);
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
					? { ...counted, rows: entered.rows }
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
			notice={
				problem
					? { status: 'danger', text: problem }
					: unsure
						? {
								status: 'warn',
								text: t('count.lotsLeft', {
									rows: entered.left.map(rowText).join('; '),
								}),
							}
						: undefined
			}
			footer={
				<View className="flex-1 gap-2">
					{unsure && (
						<Button
							variant="outline"
							size="lg"
							block
							className="h-auto min-h-12 py-2"
							disabled={off}
							onPress={() => save(true)}
						>
							{t('count.without')}
						</Button>
					)}
					<Button
						size="lg"
						block
						className="h-auto min-h-12 py-2"
						disabled={off}
						onPress={() => save()}
					>
						{t('count.save')}
					</Button>
				</View>
			}
		>
			{/* Lines the fields up with the title, see BookingSheet. */}
			<View className="gap-4 px-3 py-2">
				{off && <Alert status="warn">{t('count.saveOff')}</Alert>}
				{choose && (
					<CountPlace
						locations={locations}
						locationIds={count.locationIds}
						placeId={place?.id}
						missing={touched}
						onChange={(next) => {
							setPlaceId(next);
							// Other rows are there.
							setEntries(new Map());
							setSeen([]);
							setByRow(loaded && byLotAt(next).byLot);
							setAsking(false);
							setAdding(undefined);
						}}
					/>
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
				{!must &&
					(rows.length > 1 ||
						byRow ||
						(place && space.modules.includes('expiry'))) && (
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
						{rows.map((r) => {
							const key = rowKey(r);
							return (
								<Field
									// The same field when its batch gets its own
									// id: nobody is stopped while typing.
									key={fieldKey(r)}
									label={rowText(r)}
									helperText={
										rowHelp(key, r.counted) || undefined
									}
								>
									<NumberInput
										value={typed.get(key) ?? null}
										onValueChange={(value) =>
											type(key, value)
										}
										size="lg"
										allowNegative={false}
										selectOnFocus
									/>
								</Field>
							);
						})}
						{byLot && place && others.length > 0 && (
							<Picker
								label={t('count.addLot')}
								helperText={t('count.addLotHint')}
								items={(search) => findItems(others, search)}
								value={null}
								placeholder={t('lot.code')}
								emptyText={t('count.lotUnknown')}
								onChange={(key) => type(key, null)}
							/>
						)}
						{!byLot &&
							space.modules.includes('expiry') &&
							(adding ? (
								<Field
									label={t('count.otherDate')}
									error={
										adding === 'there'
											? t('count.dateThere')
											: undefined
									}
								>
									<DateField
										label={t('count.otherDate')}
										description={name}
										value={null}
										onChange={addRow}
										required
									/>
								</Field>
							) : (
								<Button
									variant="outline"
									className="min-h-11 self-start"
									onPress={() => setAdding('open')}
								>
									{t('count.otherDate')}
								</Button>
							))}
						<Text variant="muted">
							{t(byLot ? 'count.lotsHelp' : 'count.rowsHelp')}
						</Text>
					</>
				) : (
					<AmountField
						entry={entry}
						baseUnit={baseUnit}
						helperText={[
							hintOf(line?.counted ?? null),
							t('count.zero'),
						]
							.filter(Boolean)
							.join('. ')}
						error={
							touched && !entry.amount
								? t('count.invalid')
								: undefined
						}
					/>
				)}
			</View>
		</Sheet>
	);
}
