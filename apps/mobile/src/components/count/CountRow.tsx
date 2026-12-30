import { formatQuantity, formatUnits } from '@wirestock/client';
import { Badge, Text } from '@wirecore/wirelayer-native';
import { Check } from 'lucide-react-native';
import { Pressable, View } from 'react-native';
import { t, useLocale, type Locale } from '../../i18n';
import { getAccount } from '../../lib/auth';
import { differs, isCounted, type ShownLine } from '../../lib/counts';
import { loadedAt } from '../../lib/stock';

type Entry = ShownLine['entries'][number];

/// The amount of a count as it was entered: "3 Karton".
export const enteredText = (e: Entry, line: ShownLine, locale: Locale) =>
	e.unitName && e.unitQuantity
		? formatUnits(Number(e.unitQuantity), e.unitName, locale)
		: formatQuantity(Number(e.quantity), line.product.baseUnit, locale);

export const personOf = (e: Entry) =>
	e.user.id === getAccount() ? t('count.you') : e.user.name;

/// A line of a count: its state, who counted it and the amount. An open one does
/// not tell what is expected, so that nobody just copies it.
export function CountRow({
	line,
	onPress,
}: {
	line: ShownLine;
	/// Missing for those who only look.
	onPress?: () => void;
}) {
	const locale = useLocale();
	const { product, expected, counted, waiting } = line;
	const [entry, ...earlier] = line.entries;
	const amount = (n: string | null) =>
		formatQuantity(Number(n), product.baseUnit, locale);
	const state = !isCounted(line)
		? t('count.stateOpen')
		: differs(line)
			? t('count.expected', { amount: amount(expected) })
			: t('count.right');
	const detail = [
		waiting
			? t('count.waiting')
			: entry &&
				t('count.by', {
					name: personOf(entry),
					time: loadedAt(Date.parse(entry.countedAt), locale),
				}),
		earlier[0] &&
			t('count.before', {
				amount: enteredText(earlier[0], line, locale),
				name: personOf(earlier[0]),
			}),
	]
		.filter(Boolean)
		.join(' · ');
	const row = (
		<View className="min-h-16 flex-row items-center gap-3 py-2">
			<View className="min-w-0 flex-1 items-start gap-1">
				<Text className="font-sans-semibold" numberOfLines={2}>
					{product.name}
				</Text>
				<Badge
					variant={
						!isCounted(line)
							? 'outline'
							: differs(line)
								? 'warn'
								: 'success'
					}
					icon={isCounted(line) && !differs(line) ? Check : undefined}
				>
					{state}
				</Badge>
				{detail ? (
					<Text className="text-[13px] text-muted">{detail}</Text>
				) : null}
			</View>
			{(onPress || isCounted(line)) && (
				<View
					className={`h-12 w-28 items-end justify-center rounded-lg px-3 ${onPress ? 'border border-line-2' : ''}`}
				>
					<Text
						numberOfLines={1}
						className={
							isCounted(line)
								? 'font-sans-semibold tabular-nums'
								: 'text-muted'
						}
					>
						{isCounted(line) ? amount(counted) : t('count.amount')}
					</Text>
				</View>
			)}
		</View>
	);
	const label = [
		product.name,
		isCounted(line) && `${t('count.counted')}: ${amount(counted)}`,
		state,
		detail,
	]
		.filter(Boolean)
		.join(', ');
	return (
		<View className="border-b border-line">
			{onPress ? (
				<Pressable
					onPress={onPress}
					accessibilityRole="button"
					accessibilityLabel={label}
				>
					{row}
				</Pressable>
			) : (
				<View accessible accessibilityLabel={label}>
					{row}
				</View>
			)}
		</View>
	);
}
