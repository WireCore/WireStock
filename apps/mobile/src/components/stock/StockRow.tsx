import { formatQuantity, todayIso } from '@wirestock/client';
import { Badge, Text } from '@wirecore/wirelayer-native';
import { MapPin } from 'lucide-react-native';
import type { ReactNode } from 'react';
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

/// A stock row; `onPress` opens it, `children` are its actions. `expiryDays`
/// null hides the expiry (space without the expiry module); `place` titles it
/// by its location (on the product screen).
export function StockRow({
	row,
	expiryDays,
	place,
	onPress,
	children,
}: {
	row: Row;
	expiryDays: number | null;
	place?: boolean;
	onPress?: () => void;
	children?: ReactNode;
}) {
	const locale = useLocale();
	const badge =
		expiryDays === null
			? null
			: expiryBadge(
					row.expiresOn,
					todayIso(new Date()),
					locale,
					expiryDays
				);
	return (
		<ListRow
			title={place ? row.location.name : row.product.name}
			subtitle={place ? undefined : row.location.name}
			icon={place ? MapPin : undefined}
			imageUrl={place ? undefined : row.product.imageUrl}
			accessibilityLabel={`${row.product.name}, ${row.location.name}`}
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
		>
			{children}
		</ListRow>
	);
}
