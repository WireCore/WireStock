import { formatQuantity, todayIso } from '@wirestock/client';
import { Badge, Text } from '@wirecore/wirelayer-native';
import type { ReactNode } from 'react';
import { View } from 'react-native';
import { t, useLocale } from '../../i18n';
import { expiryBadge } from '../../lib/stock';
import { ListRow } from '../ui/ListRow';

type Row = {
	expiresOn?: string | null;
	quantity: string;
	needsReview: boolean;
	product: { name: string; baseUnit: string; imageUrl?: string | null };
	location: { name: string };
};

/// A stock row; `onPress` opens it, `children` are its actions.
export function StockRow({
	row,
	expiryDays,
	onPress,
	children,
}: {
	row: Row;
	expiryDays: number;
	onPress?: () => void;
	children?: ReactNode;
}) {
	const locale = useLocale();
	const badge = expiryBadge(
		row.expiresOn,
		todayIso(new Date()),
		locale,
		expiryDays
	);
	const label = `${row.product.name}, ${row.location.name}`;
	return (
		<View>
			<ListRow
				title={row.product.name}
				subtitle={row.location.name}
				imageUrl={row.product.imageUrl}
				accessibilityLabel={label}
				onPress={onPress}
				trailing={
					<>
						<Text className="font-medium tabular-nums">
							{formatQuantity(
								Number(row.quantity),
								row.product.baseUnit,
								locale
							)}
						</Text>
						{badge && (
							<Badge variant={badge.variant}>{badge.text}</Badge>
						)}
						{row.needsReview && (
							<Badge variant="warn">{t('stock.review')}</Badge>
						)}
					</>
				}
			/>
			{children}
		</View>
	);
}
