import { formatQuantity, todayIso } from '@wirestock/client';
import { Alert, Button, Field, Text } from '@wirecore/wirelayer-native';
import { Check } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { useResolveClassNames } from 'uniwind';
import { t, useLocale } from '../../i18n';
import {
	forecast,
	inTakingOrder,
	type Row,
	type StockChange,
} from '../../lib/booking';
import { firstTake, rowText, takes, type Take } from '../../lib/lots';
import { useOnline } from '../../lib/network';
import { useStock } from '../../lib/shownStock';

/// What a withdrawal takes from: the oldest first, or one batch. `on`: the
/// product is withdrawn by batch; else it is the tapped row, as ever.
export function useTake(spaceId: string, row: Row | undefined, on: boolean) {
	const stock = useStock(spaceId, {
		locationId: null,
		search: '',
		expiringWithinDays: null,
		productId: row?.product.id ?? '',
	}).data;
	const rows = row
		? inTakingOrder(
				(stock ?? [row]).filter(
					(r) =>
						r.product.id === row.product.id &&
						r.location.id === row.location.id
				)
			)
		: [];
	const [chosen, choose] = useState(() => row && on && firstTake(rows, row));
	// The module went on or off meanwhile: what was chosen stays.
	if (!row || !chosen) return null;
	const options = takes(rows, row, chosen);
	return {
		rows,
		options,
		chosen,
		choose,
		/// Undefined when it is gone: somebody has to choose again.
		take: options.find((o) => o.key === chosen),
	};
}

/// The source of a booking, with the name of the batch for the lists.
export const sourceOf = ({ source, rows }: Take) => ({
	...source,
	...(source.lotId && { lot: rows[0]!.lot }),
});

/// "Wird entnommen aus" with the rows and amounts, and the choice of another
/// batch. Offline it is a forecast; the server's answer counts.
export function TakeFields({
	take: { rows, options, chosen, choose, take },
	baseUnit,
	change,
}: {
	take: NonNullable<ReturnType<typeof useTake>>;
	baseUnit: string;
	/// The withdrawal without its source; null without a valid amount.
	change: StockChange | null;
}) {
	const locale = useLocale();
	const online = useOnline();
	const fg = useResolveClassNames('text-fg').color as string;
	const line = useResolveClassNames('bg-line').backgroundColor as string;
	const [choosing, setChoosing] = useState(false);
	const today = todayIso(new Date());
	const amount = (n: number) => formatQuantity(n, baseUnit, locale);
	const plan =
		change &&
		take &&
		forecast(rows, {
			...change,
			lotId: take.source.lotId,
			stockItemId: take.source.row?.id,
			row: take.source.row,
		});
	const text = (r: Row) => rowText(r, today, locale);
	const optionText = ({ key, rows }: Take) =>
		key === 'oldest'
			? { title: t('lot.oldest'), detail: t('lot.oldestHint') }
			: {
					title: text(rows[0]!),
					detail: [
						amount(
							rows.reduce((sum, r) => sum + Number(r.quantity), 0)
						),
						key.startsWith('row:') &&
							options.some(
								(o) =>
									o.key.startsWith('lot:') &&
									o.source.lotId === rows[0]!.lotId
							) &&
							t('lot.onlyRow'),
					]
						.filter(Boolean)
						.join(', '),
				};
	return (
		<>
			{!take && <Alert status="danger">{t('lot.gone')}</Alert>}
			{plan && plan.parts.length > 0 && (
				<View className="gap-1" accessibilityLiveRegion="polite">
					<Text variant="label" role="heading">
						{t('lot.takenFrom')}
					</Text>
					{plan.parts.map(({ row, quantity, left }) => (
						<View
							key={row.id}
							accessible
							className="min-h-11 flex-row items-center gap-3 border-b border-line py-1.5"
						>
							<View className="flex-1">
								<Text>{text(row)}</Text>
								<Text className="text-[13px] text-muted">
									{left > 0
										? t('lot.left', {
												amount: amount(left),
											})
										: left < 0
											? t('lot.below', {
													amount: amount(left),
												})
											: t('lot.empty')}
								</Text>
							</View>
							<Text className="font-sans-semibold tabular-nums">
								{amount(quantity)}
							</Text>
						</View>
					))}
					{!online && (
						<Text className="text-[13px] text-muted">
							{t('lot.forecast')}
						</Text>
					)}
				</View>
			)}
			{plan && plan.missing > 0 && (
				<Alert status="warn">
					{t('lot.tooLittle', { amount: amount(plan.missing) })}
				</Alert>
			)}
			{!choosing && take ? (
				options.length > 1 && (
					<Button
						variant="outline"
						className="min-h-11 self-start"
						onPress={() => setChoosing(true)}
					>
						{t('lot.chooseOther')}
					</Button>
				)
			) : (
				<Field label={t('lot.choose')}>
					<View
						accessibilityRole="radiogroup"
						accessibilityLabel={t('lot.choose')}
					>
						{options.map((option) => {
							const checked = option.key === chosen;
							const { title, detail } = optionText(option);
							return (
								<Pressable
									key={option.key}
									onPress={() => choose(option.key)}
									accessibilityRole="radio"
									accessibilityState={{ checked }}
									accessibilityLabel={`${title}, ${detail}`}
									className="min-h-12 flex-row items-center gap-3 rounded-lg px-3 py-1.5"
									// As a style, see BookingSheet.
									style={{
										backgroundColor: checked
											? line
											: undefined,
									}}
								>
									<View className="flex-1">
										<Text>{title}</Text>
										<Text className="text-[13px] text-muted">
											{detail}
										</Text>
									</View>
									{checked && <Check size={18} color={fg} />}
								</Pressable>
							);
						})}
					</View>
				</Field>
			)}
		</>
	);
}
