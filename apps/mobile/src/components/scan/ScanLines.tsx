import { formatShortExpiry, todayIso } from '@wirestock/client';
import { Alert, Button, IconButton, Text } from '@wirecore/wirelayer-native';
import { Minus, Plus } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { t, useLocale } from '../../i18n';
import { unitsOf } from '../../lib/booking';
import { asksLot, asksSerials, lotText } from '../../lib/lots';
import { canEdit, UNITS, useCreateProduct } from '../../lib/products';
import {
	changeLine,
	nameIfKnown,
	nameLine,
	piecesOf,
	removeLine,
	step,
	wantsSerials,
	type ScanLine,
	type ScanProduct,
} from '../../lib/scanList';
import { AmountField, useAmount } from '../booking/AmountField';
import { LotFields, useLot } from '../booking/LotFields';
import { SerialFields, useSerials } from '../device/SerialFields';
import { Sheet } from '../ui/Sheet';
import { ProductForm } from './ProductForm';

const nameOf = ({ product, suggestion, code }: ScanLine) =>
	product?.name ?? suggestion?.name ?? code ?? '';

/// What a line needs before it can be booked, short enough for the list.
const todoOf = (line: ScanLine) => {
	const { product, gone, changedFrom, serials } = line;
	return !product
		? t('scanMode.needsName')
		: gone
			? t('scanMode.gone')
			: changedFrom
				? t('scanMode.changed', { unit: product.baseUnit })
				: wantsSerials(line)
					? t('serials.ofCount', {
							count: String(serials!.length),
							all: String(piecesOf(line)),
						})
					: null;
};

/// A line of the scan mode: its amount by one more or less, the rest behind the
/// name.
export function LineRow({
	spaceId,
	line,
	space,
	onPress,
}: {
	spaceId: string;
	line: ScanLine;
	space: Space | null | undefined;
	onPress: () => void;
}) {
	const locale = useLocale();
	const { id, product, unit, quantity, expiresOn, lotCode, serials } = line;
	const name = nameOf(line);
	const todo = todoOf(line);
	const detail =
		todo ??
		[
			unit?.name ?? product!.baseUnit,
			lotCode
				? lotText({ kind: 'batch', code: lotCode })
				: serials
					? serials.join(', ')
					: asksSerials(space, product!)
						? t('lot.without.serial')
						: asksLot(space, product!) && t('lot.without.batch'),
			(space?.modules.includes('expiry') || expiresOn) &&
				(expiresOn
					? t('stock.bestBefore', {
							date: formatShortExpiry(
								expiresOn,
								todayIso(new Date()),
								locale
							),
						})
					: t('scanMode.noDate')),
		]
			.filter(Boolean)
			.join(', ');
	const amount = new Intl.NumberFormat(locale, {
		maximumFractionDigits: 3,
	}).format(quantity);
	const by = (delta: 1 | -1) =>
		changeLine(spaceId, id, { quantity: step(quantity, delta) });
	return (
		<View className="min-h-16 flex-row items-center gap-3 border-b border-line py-1">
			<Pressable
				onPress={onPress}
				accessibilityRole="button"
				accessibilityLabel={`${name}, ${amount} ${detail}`}
				accessibilityHint={t(
					product ? 'scanMode.edit' : 'scanMode.name'
				)}
				className="min-h-14 min-w-0 flex-1 justify-center"
			>
				<Text className="font-sans-semibold" numberOfLines={1}>
					{name}
				</Text>
				<Text
					numberOfLines={todo ? 2 : 1}
					className={`text-[13px] ${todo ? 'text-danger' : 'text-muted'}`}
				>
					{detail}
				</Text>
			</Pressable>
			<IconButton
				icon={Minus}
				label={t('scanMode.less', { name })}
				variant="outline"
				size="lg"
				disabled={
					step(quantity, -1) === quantity ||
					// Else there would be more numbers than pieces.
					(!!serials?.length && piecesOf(line) <= serials.length)
				}
				onPress={() => by(-1)}
			/>
			<Text className="min-w-9 text-center font-sans-semibold text-[17px] tabular-nums">
				{amount}
			</Text>
			<IconButton
				icon={Plus}
				label={t('scanMode.more', { name })}
				variant="outline"
				size="lg"
				onPress={() => by(1)}
			/>
		</View>
	);
}

type Space = NonNullable<Parameters<typeof canEdit>[0]> & {
	modules: string[];
};

/// Changes a line, or gives an unknown code its product; either way it can be
/// removed.
export function LineSheet({
	spaceId,
	space,
	line,
	online,
	onRead,
	onClose,
}: {
	spaceId: string;
	space: Space;
	line: ScanLine;
	online: boolean;
	/// A code that the camera read for the sheet.
	onRead: (code: string) => void;
	onClose: () => void;
}) {
	const remove = () => {
		removeLine(spaceId, line.id);
		onClose();
	};
	return line.product ? (
		<EditLine
			spaceId={spaceId}
			space={space}
			line={line}
			product={line.product}
			onRead={onRead}
			onRemove={remove}
			onClose={onClose}
		/>
	) : (
		<NameLine
			spaceId={spaceId}
			space={space}
			line={line}
			online={online}
			onRemove={remove}
			onClose={onClose}
		/>
	);
}

function EditLine({
	spaceId,
	space,
	line,
	product,
	onRead,
	onRemove,
	onClose,
}: {
	spaceId: string;
	space: Space;
	line: ScanLine;
	product: ScanProduct;
	onRead: (code: string) => void;
	onRemove: () => void;
	onClose: () => void;
}) {
	const entry = useAmount(unitsOf(space, product), {
		unitId: line.unit?.id,
		initial: line.quantity,
	});
	const lot = useLot(spaceId, product, {
		code: line.lotCode ?? '',
		expiresOn: line.expiresOn,
	});
	const serials = useSerials(spaceId, product, line.serials ?? null);
	const amount =
		// The server takes only whole devices.
		product.tracking === 'serial' && !Number.isInteger(entry.amount?.base)
			? null
			: entry.amount;
	const [touched, setTouched] = useState(false);
	// The answer to a scan may still count while the sheet is open.
	const [seen] = useState(line.quantity);
	const problem = !touched
		? undefined
		: !amount && !serials.active
			? t('booking.quantityInvalid')
			: (lot.conflictText ??
				// Those that are missing can be entered later.
				(serials.active && (serials.codes.length || serials.note)
					? serials.problem
					: undefined));
	/// `only`: no more pieces than there are numbers, e.g. of a pack in which some
	/// are missing.
	function apply(only = false) {
		setTouched(true);
		if (lot.conflict) return;
		const codes = serials.active ? serials.take(true) : undefined;
		if (serials.active ? !codes : !amount) return;
		// The pieces that were scanned stay, more numbers make more.
		const more = codes && (only || codes.length > piecesOf(line));
		changeLine(
			spaceId,
			line.id,
			{
				...(!codes
					? {
							quantity: Number(amount!.quantity),
							unit: entry.unit,
						}
					: more
						? { quantity: codes.length, unit: undefined }
						: { quantity: line.quantity, unit: line.unit }),
				expiresOn: lot.entry.expiresOn,
				lotCode: lot.input.lotCode,
				serials: codes,
			},
			seen
		);
		onClose();
	}
	return (
		<Sheet
			open
			onOpenChange={(open) => !open && onClose()}
			title={product.name}
			closeLabel={t('booking.close')}
			notice={problem ? { status: 'danger', text: problem } : undefined}
			unsaved={serials.changed ? t('serials.unsaved') : undefined}
			footer={
				<View className="w-full flex-row gap-2">
					<Button
						variant="outline"
						size="lg"
						className="flex-1"
						onPress={onRemove}
					>
						{t('scanMode.remove')}
					</Button>
					{!line.gone && (
						<Button
							size="lg"
							className="flex-1"
							onPress={() => apply()}
						>
							{t('booking.apply')}
						</Button>
					)}
				</View>
			}
		>
			{/* Lines the fields up with the title, see BookingSheet. */}
			<View className="gap-4 px-3 py-2">
				{line.gone ? (
					<Alert status="warn">{t('scanMode.goneText')}</Alert>
				) : (
					line.changedFrom && (
						<Alert status="warn">
							{t('scanMode.changedText', {
								before: line.changedFrom,
								unit: product.baseUnit,
							})}
						</Alert>
					)
				)}
				{!serials.active && (
					<AmountField
						entry={entry}
						baseUnit={product.baseUnit}
						error={
							touched && !amount
								? t('booking.quantityInvalid')
								: undefined
						}
					/>
				)}
				{serials.active && serials.codes.length < piecesOf(line) && (
					<View className="gap-2">
						<Text>
							{t('serials.ofCount', {
								count: String(serials.codes.length),
								all: String(piecesOf(line)),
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
				<LotFields lot={lot} description={product.name} />
			</View>
		</Sheet>
	);
}

function NameLine({
	spaceId,
	space,
	line,
	online,
	onRemove,
	onClose,
}: {
	spaceId: string;
	space: Space;
	line: ScanLine;
	online: boolean;
	onRemove: () => void;
	onClose: () => void;
}) {
	const create = useCreateProduct(spaceId, (product) => {
		nameLine(spaceId, line.id, product, undefined, space);
		onClose();
	});
	// Once on opening: with a product the sheet shows its amount instead.
	useEffect(() => {
		void nameIfKnown(spaceId, space, line, online).catch(() => undefined);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);
	return (
		<Sheet
			open
			onOpenChange={(open) => !open && onClose()}
			title={t('product.newTitle')}
			description={line.code ?? undefined}
			closeLabel={t('booking.close')}
			footer={
				<Button
					variant="outline"
					size="lg"
					className="flex-1"
					onPress={onRemove}
				>
					{t('scanMode.remove')}
				</Button>
			}
		>
			<View className="gap-4 px-3 py-2">
				{online ? (
					<ProductForm
						space={space}
						initial={{
							name: line.suggestion?.name ?? '',
							baseUnit: UNITS[0],
							code: line.code ?? '',
						}}
						suggested={!!line.suggestion}
						busy={create.isPending}
						error={create.error}
						onSubmit={(draft) =>
							create.mutate({
								...draft,
								wcpdProductId:
									line.suggestion?.wcpdProductId ?? null,
							})
						}
					/>
				) : (
					<Alert status="warn" title={t('net.offline')}>
						{t('scanMode.nameOffline')}
					</Alert>
				)}
			</View>
		</Sheet>
	);
}
