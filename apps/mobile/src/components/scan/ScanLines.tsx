import { formatShortExpiry, todayIso } from '@wirestock/client';
import {
	Alert,
	Button,
	Field,
	IconButton,
	Text,
} from '@wirecore/wirelayer-native';
import { Minus, Plus } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { t, useLocale } from '../../i18n';
import { unitsOf } from '../../lib/booking';
import { UNITS, useCreateProduct } from '../../lib/products';
import {
	changeLine,
	nameLine,
	removeLine,
	step,
	type ScanLine,
	type ScanProduct,
} from '../../lib/scanList';
import { AmountField, useAmount } from '../booking/AmountField';
import { DateField } from '../booking/DateField';
import { Sheet } from '../ui/Sheet';
import { ProductForm } from './ProductForm';

const nameOf = ({ product, suggestion, code }: ScanLine) =>
	product?.name ?? suggestion?.name ?? code ?? '';

/// A line of the scan mode: its amount by one more or less, the rest behind the
/// name.
export function LineRow({
	spaceId,
	line,
	expiry,
	onPress,
}: {
	spaceId: string;
	line: ScanLine;
	/// The space has best-before dates.
	expiry: boolean;
	onPress: () => void;
}) {
	const locale = useLocale();
	const { id, product, unit, quantity, expiresOn } = line;
	const name = nameOf(line);
	const detail = !product
		? t('scanMode.needsName')
		: [
				unit?.name ?? product.baseUnit,
				(expiry || expiresOn) &&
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
					numberOfLines={1}
					className={`text-[13px] ${product ? 'text-muted' : 'text-danger'}`}
				>
					{detail}
				</Text>
			</Pressable>
			<IconButton
				icon={Minus}
				label={t('scanMode.less', { name })}
				variant="outline"
				size="lg"
				disabled={step(quantity, -1) === quantity}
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

type Space = { modules: string[] };

/// Changes a line, or gives an unknown code its product; either way it can be
/// removed.
export function LineSheet({
	spaceId,
	space,
	line,
	online,
	onClose,
}: {
	spaceId: string;
	space: Space;
	line: ScanLine;
	online: boolean;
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
			onRemove={remove}
			onClose={onClose}
		/>
	) : (
		<NameLine
			spaceId={spaceId}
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
	onRemove,
	onClose,
}: {
	spaceId: string;
	space: Space;
	line: ScanLine;
	product: ScanProduct;
	onRemove: () => void;
	onClose: () => void;
}) {
	const entry = useAmount(unitsOf(space, product), {
		unitId: line.unit?.id,
		initial: line.quantity,
	});
	const [expiresOn, setExpiresOn] = useState(line.expiresOn);
	const [touched, setTouched] = useState(false);
	return (
		<Sheet
			open
			onOpenChange={(open) => !open && onClose()}
			title={product.name}
			closeLabel={t('booking.close')}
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
					<Button
						size="lg"
						className="flex-1"
						onPress={() => {
							setTouched(true);
							if (!entry.amount) return;
							changeLine(spaceId, line.id, {
								quantity: Number(entry.amount.quantity),
								unit: entry.unit,
								expiresOn,
							});
							onClose();
						}}
					>
						{t('booking.apply')}
					</Button>
				</View>
			}
		>
			{/* Lines the fields up with the title, see BookingSheet. */}
			<View className="gap-4 px-3 py-2">
				<AmountField
					entry={entry}
					baseUnit={product.baseUnit}
					error={
						touched && !entry.amount
							? t('booking.quantityInvalid')
							: undefined
					}
				/>
				<Field label={t('booking.bestBefore')}>
					<DateField
						label={t('booking.bestBefore')}
						description={product.name}
						value={expiresOn}
						onChange={setExpiresOn}
					/>
				</Field>
			</View>
		</Sheet>
	);
}

function NameLine({
	spaceId,
	line,
	online,
	onRemove,
	onClose,
}: {
	spaceId: string;
	line: ScanLine;
	online: boolean;
	onRemove: () => void;
	onClose: () => void;
}) {
	const create = useCreateProduct(spaceId);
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
						initial={{
							name: line.suggestion?.name ?? '',
							baseUnit: UNITS[0],
							code: line.code ?? '',
						}}
						suggested={!!line.suggestion}
						busy={create.isPending}
						error={create.error}
						onSubmit={(draft) =>
							create.mutate(
								{
									...draft,
									wcpdProductId:
										line.suggestion?.wcpdProductId ?? null,
								},
								{
									onSuccess: (product) => {
										nameLine(spaceId, line.id, product);
										onClose();
									},
								}
							)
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
