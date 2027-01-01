import { formatQuantity, formatShortExpiry, todayIso } from '@wirestock/client';
import { Badge, Text } from '@wirecore/wirelayer-native';
import { MapPin } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { t, useLocale } from '../../i18n';
import type { LotName } from '../../lib/booking';
import type { CopyProduct } from '../../lib/copy';
import { lotLabel } from '../../lib/lots';
import { expiryBadge, expiryOf } from '../../lib/stock';
import { ListRow } from '../ui/ListRow';

type Row = {
	expiresOn?: string | null;
	lot?: LotName | null;
	openedOn?: string | null;
	quantity: string;
	needsReview: boolean;
	product: {
		name: string;
		baseUnit: string;
		imageUrl?: string | null;
		tracking?: CopyProduct['tracking'];
	};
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
	const today = todayIso(new Date());
	const opened =
		row.openedOn &&
		t('stock.opened', {
			date: formatShortExpiry(row.openedOn, today, locale),
		});
	const lot = lotLabel(row);
	const badge =
		expiryDays === null
			? null
			: expiryBadge(expiryOf(row), today, locale, expiryDays, !!opened);
	const quantity = formatQuantity(
		Number(row.quantity),
		row.product.baseUnit,
		locale
	);
	// The label replaces the row's texts for screen readers, so it carries all.
	const label = [
		row.product.name,
		row.location.name,
		lot,
		quantity,
		opened,
		badge?.text,
		row.needsReview ? t('stock.review') : undefined,
	]
		.filter(Boolean)
		.join(', ');
	return (
		<ListRow
			title={place ? row.location.name : row.product.name}
			subtitle={
				!place ? (
					lot ? (
						// On a line of its own: a long place must not cut it off.
						<>
							<Text
								numberOfLines={1}
								className="text-sm text-muted"
							>
								{row.location.name}
							</Text>
							<Text className="text-sm text-muted">
								{[lot, opened].filter(Boolean).join(' · ')}
							</Text>
						</>
					) : (
						[row.location.name, opened].filter(Boolean).join(' · ')
					)
				) : (
					<>
						{!!lot && (
							<Text className="text-sm text-muted">{lot}</Text>
						)}
						{opened && (
							<Badge variant="info" className="mt-1 self-start">
								{opened}
							</Badge>
						)}
					</>
				)
			}
			icon={place ? MapPin : undefined}
			imageUrl={place ? undefined : row.product.imageUrl}
			accessibilityLabel={label}
			onPress={onPress}
			trailing={
				<>
					<Text className="font-medium tabular-nums">{quantity}</Text>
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
