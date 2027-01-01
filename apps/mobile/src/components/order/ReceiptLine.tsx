import { formatQuantity, formatUnits } from '@wirestock/client';
import {
	Alert,
	Badge,
	Button,
	NumberInput,
	Text,
} from '@wirecore/wirelayer-native';
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { t, useLocale } from '../../i18n';
import type { GqlError } from '../../lib/api';
import { readAmount } from '../../lib/booking';
import { asksLot, asksSerials, lotText } from '../../lib/lots';
import type { OrderLine } from '../../lib/orders';
import {
	baseOf,
	lineUnit,
	newRow,
	openText,
	refusalOfRow,
	rowProblem,
	serialsOf,
	type ReceiptRow,
} from '../../lib/receipts';
import type { CopyLocation } from '../../lib/copy';
import type { useSpace } from '../../lib/spaces';
import { dateText } from '../../lib/stock';
import { AmountField, useAmount } from '../booking/AmountField';
import { LotFields, useLot } from '../booking/LotFields';
import { PlaceField } from '../booking/PlaceField';
import { SerialFields, useSerials } from '../device/SerialFields';
import { Sheet } from '../ui/Sheet';

type Space = ReturnType<typeof useSpace>['data'];
type Places = Pick<CopyLocation, 'id' | 'name' | 'parent'>[] | undefined;

/// A longer name leaves no room for the amount.
const MAX_SUFFIX = 8;

/// A line of an order: what is open and what came of it, the rest behind the
/// name. Without `onPress` it is only read.
export function LineRow({
	spaceId,
	space,
	line,
	row,
	places,
	others,
	refusal,
	checked,
	disabled,
	onChange,
	onPress,
}: {
	spaceId: string;
	space: Space;
	line: OrderLine;
	/// None for a line of which nothing is open.
	row: ReceiptRow | undefined;
	places: Places;
	/// The serial numbers in other lines of the article.
	others: string[];
	refusal: GqlError | undefined;
	/// What is missing was asked for: it is marked as an error.
	checked: boolean;
	disabled: boolean;
	onChange: (row: ReceiptRow) => void;
	onPress: (() => void) | undefined;
}) {
	const locale = useLocale();
	const open = Number(line.open) > 0;
	const base = row ? baseOf(row, line) : 0;
	const unit = row?.inUnit ? lineUnit(line) : undefined;
	const suffix = unit?.name ?? line.baseUnit;
	const place = places?.find((l) => l.id === row?.locationId)?.name;
	const codes = row && serialsOf(space, line, row);
	const problem =
		row && !line.gone
			? refusal
				? refusalOfRow(row, refusal, locale).text
				: rowProblem(spaceId, space, line, row, places, locale, others)
			: undefined;
	const facts = [
		open
			? t('receipt.open', { amount: openText(line, locale) })
			: line.closed && t('receipt.closed'),
		line.orderNumber &&
			t('receipt.orderNumber', { number: line.orderNumber }),
	];
	const detail =
		row && base
			? [
					unit &&
						t('booking.unitSum', {
							entered: formatUnits(
								row.quantity!,
								unit.name,
								locale
							),
							base: formatQuantity(base, line.baseUnit, locale),
						}),
					place && t('receipt.toPlace', { place }),
					row.lot.code.trim()
						? lotText({
								kind: 'batch',
								code: row.lot.code.trim(),
							})
						: asksLot(space, line) && t('receipt.noBatch'),
					row.lot.expiresOn &&
						t('stock.bestBefore', {
							date: dateText(row.lot.expiresOn, locale),
						}),
					row.serials === null &&
						asksSerials(space, line) &&
						t('receipt.noSerials'),
					codes?.length &&
						(codes.length === 1
							? t('serials.countOne')
							: t('serials.count', {
									count: String(codes.length),
								})),
				]
			: [];
	const unitChanged = line.stockUnit !== line.baseUnit &&
		!line.gone && [
			t('receipt.unitChanged', {
				ordered: line.baseUnit,
				stock: line.stockUnit,
			}),
		];
	const texts = [facts, detail, unitChanged || []].map((list) =>
		list.filter(Boolean).join(' · ')
	);
	const head = (
		<>
			<Text className="font-sans-semibold">{line.name}</Text>
			{texts.filter(Boolean).map((text) => (
				<Text key={text} className="text-[13px] text-muted">
					{text}
				</Text>
			))}
			{line.gone && (
				<Text className="text-[13px] text-muted">
					{t('receipt.gone')}
				</Text>
			)}
			{!open && !line.closed && (
				<Badge variant="success" className="self-start">
					{t('receipt.complete')}
				</Badge>
			)}
			{problem && (
				<Text
					className={`text-[13px] ${refusal || checked || base === null ? 'text-danger' : 'text-muted'}`}
				>
					{problem}
				</Text>
			)}
		</>
	);
	const label = [
		line.name,
		...texts,
		!open && !line.closed && t('receipt.complete'),
		line.gone && t('receipt.gone'),
		problem,
	]
		.filter(Boolean)
		.join(', ');
	return (
		<View className="min-h-[68px] flex-row items-center gap-3 border-b border-line py-2.5">
			{onPress && !line.gone ? (
				<Pressable
					onPress={onPress}
					disabled={disabled}
					accessibilityRole="button"
					accessibilityLabel={label}
					accessibilityHint={t('receipt.details', {
						name: line.name,
					})}
					className="min-h-11 flex-1 justify-center gap-1 active:opacity-60"
				>
					{head}
				</Pressable>
			) : (
				<View
					accessible
					accessibilityLabel={label}
					className="flex-1 gap-1"
				>
					{head}
				</View>
			)}
			{row && onPress && !line.gone && (
				<View className="w-[132px]">
					<NumberInput
						value={row.quantity}
						onValueChange={(quantity) =>
							onChange({ ...row, quantity })
						}
						aria-label={`${t('receipt.nowOf', { name: line.name })}, ${suffix}`}
						suffix={
							suffix.length <= MAX_SUFFIX ? suffix : undefined
						}
						size="lg"
						stepper={false}
						allowNegative={false}
						selectOnFocus
						disabled={disabled}
						invalid={base === null}
					/>
				</View>
			)}
		</View>
	);
}

/// 0 and an empty field: it did not come.
const readCame = ((value, unit) =>
	value
		? readAmount(value, unit)
		: { quantity: '0', base: 0 }) as typeof readAmount;

/// All about a line: amount and unit, place, batch and date, serial numbers.
/// Mounted once per opening.
export function LineSheet({
	spaceId,
	line,
	row: shownRow,
	places,
	refusal,
	onRead,
	onSerials,
	onApply,
	onClose,
}: {
	spaceId: string;
	line: OrderLine;
	row: ReceiptRow;
	places: Places;
	/// Why the server refused this line.
	refusal: GqlError | undefined;
	/// A code that the camera read for the sheet.
	onRead: (code: string) => void;
	/// The serial numbers so far, to be kept if the app is killed.
	onSerials: (serials: string[] | null) => void;
	onApply: (row: ReceiptRow) => void;
	onClose: () => void;
}) {
	const locale = useLocale();
	// As it was at the opening: what is kept meanwhile is not applied yet.
	const [row] = useState(shownRow);
	const unit = lineUnit(line);
	const [before] = useState(() => baseOf(row, line) ?? row.quantity);
	const entry = useAmount(unit ? [unit] : [], {
		unitId: row.inUnit ? unit?.id : undefined,
		initial: before,
		follows: true,
		read: readCame,
	});
	const [locationId, setLocationId] = useState(row.locationId);
	const place = places?.find((l) => l.id === locationId);
	const product = {
		id: line.productId,
		name: line.name,
		tracking: line.tracking,
		codes: line.product?.codes,
	};
	const lot = useLot(spaceId, product, row.lot);
	const serials = useSerials(spaceId, product, row.serials);
	const [touched, setTouched] = useState(false);
	/// Fewer pieces were entered than there are numbers.
	const [tooFew, setTooFew] = useState(false);

	const { amount } = entry;
	const whole = line.tracking !== 'serial' || Number.isInteger(amount?.base);
	// Without the list of places the server says so.
	const noPlace = !!amount?.base && !!places && !place;
	const now: ReceiptRow = {
		...row,
		quantity: entry.value || null,
		inUnit: !!entry.unit,
		locationId,
		lot: lot.entry,
		serials: serials.asked
			? serials.without
				? null
				: serials.codes
			: row.serials,
	};
	const dirty =
		serials.changed ||
		JSON.stringify(now) !==
			JSON.stringify({ ...row, quantity: row.quantity || null });
	useEffect(
		() => onSerials(now.serials),
		// eslint-disable-next-line react-hooks/exhaustive-deps -- only when they change: closing puts the old ones back
		[serials.codes, serials.without]
	);
	const shown = refusal && refusalOfRow(now, refusal, locale);
	const problem = !touched
		? undefined
		: !amount
			? t('count.invalid')
			: !whole
				? t('receipt.whole')
				: noPlace
					? t('booking.locationMissing')
					: (lot.conflictText ??
						// Those that are missing can be entered later.
						(serials.active &&
						(serials.codes.length || serials.note)
							? serials.problem
							: undefined) ??
						(tooFew
							? t('receipt.serialsMore', {
									count: String(serials.codes.length),
								})
							: undefined));

	/// `only`: no more pieces than there are numbers.
	function apply(only = false) {
		setTouched(true);
		setTooFew(false);
		if (!amount || !whole || noPlace || lot.conflict) return;
		const codes = serials.active ? serials.take(true) : undefined;
		if (serials.active && !codes) return;
		const more = !!codes && codes.length > amount.base;
		// An amount that was entered is not changed without a word.
		if (more && !only && amount.base !== before) return setTooFew(true);
		onApply({
			...now,
			...(codes && { serials: codes }),
			...(codes &&
				(only || more) && { quantity: codes.length, inUnit: false }),
		});
	}

	return (
		<Sheet
			open
			onOpenChange={(open) => !open && onClose()}
			title={line.name}
			description={t('receipt.open', { amount: openText(line, locale) })}
			closeLabel={t('booking.close')}
			notice={problem ? { status: 'danger', text: problem } : undefined}
			unsaved={dirty ? t('receipt.unsaved') : undefined}
			footer={
				<Button size="lg" className="flex-1" onPress={() => apply()}>
					{t('booking.apply')}
				</Button>
			}
		>
			{/* Lines the fields up with the title, see BookingSheet. */}
			<View className="gap-4 px-3 py-2">
				{shown && (
					<Alert
						status="danger"
						actions={
							shown.ways.length > 0 && (
								<View className="gap-2">
									{shown.ways.map((way) => (
										<Button
											key={way.label}
											variant="outline"
											className="h-auto min-h-11 self-start py-2"
											onPress={() => onApply(way.row)}
										>
											{way.label}
										</Button>
									))}
								</View>
							)
						}
					>
						{shown.text}
					</Alert>
				)}
				{line.stockUnit !== line.baseUnit && (
					<Alert status="info">
						{t('receipt.unitChanged', {
							ordered: line.baseUnit,
							stock: line.stockUnit,
						})}
					</Alert>
				)}
				<AmountField
					entry={entry}
					baseUnit={line.baseUnit}
					error={touched && !amount ? t('count.invalid') : undefined}
				/>
				{serials.active &&
					!!amount &&
					serials.codes.length < amount.base && (
						<View className="gap-2">
							<Text>
								{t('serials.ofCount', {
									count: String(serials.codes.length),
									all: String(amount.base),
								})}
							</Text>
							{serials.codes.length > 0 && (
								<Button
									variant="outline"
									className="min-h-11 self-start"
									onPress={() => apply(true)}
								>
									{t('serials.onlyThese', {
										count: String(serials.codes.length),
									})}
								</Button>
							)}
						</View>
					)}
				{serials.asked && (
					<SerialFields serials={serials} onRead={onRead} />
				)}
				<PlaceField
					spaceId={spaceId}
					locations={places ?? []}
					entry={{
						place,
						choose: setLocationId,
						isDefault: false,
					}}
					missing={touched && noPlace}
					label={t('receipt.to')}
				/>
				<LotFields
					lot={lot}
					suggested={newRow(line).lot.expiresOn}
					description={line.name}
				/>
			</View>
		</Sheet>
	);
}
