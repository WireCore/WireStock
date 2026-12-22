import { formatQuantity } from '@wirestock/client';
import { Badge, Card, Text } from '@wirecore/wirelayer-native';
import { View } from 'react-native';
import { t, useLocale } from '../../i18n';
import { expiryState } from '../../lib/stock';

type Row = {
	expiresOn?: string | null;
	quantity: string;
	needsReview: boolean;
	product: { name: string; baseUnit: string };
	location: { name: string };
};

// A calendar date: UTC, so it never shifts a day.
const dateText = (iso: string, locale: string) =>
	new Intl.DateTimeFormat(locale, { timeZone: 'UTC' }).format(new Date(iso));

export function StockRow({
	row,
	expiryDays,
}: {
	row: Row;
	expiryDays: number;
}) {
	const locale = useLocale();
	const state = expiryState(row.expiresOn ?? null, new Date(), expiryDays);
	const date = row.expiresOn ? dateText(row.expiresOn, locale) : '';
	return (
		<Card
			title={row.product.name}
			subtitle={row.location.name}
			accessibilityLabel={`${row.product.name}, ${row.location.name}`}
		>
			<View className="flex-row flex-wrap items-center gap-2">
				<Text>
					{formatQuantity(
						Number(row.quantity),
						row.product.baseUnit,
						locale
					)}
				</Text>
				{state === 'expired' && (
					<Badge variant="danger">
						{t('stock.expired', { date })}
					</Badge>
				)}
				{(state === 'soon' || state === 'ok') && (
					<Badge variant={state === 'soon' ? 'warn' : 'outline'}>
						{t('stock.bestBefore', { date })}
					</Badge>
				)}
				{row.needsReview && (
					<Badge variant="warn">{t('stock.review')}</Badge>
				)}
			</View>
		</Card>
	);
}
