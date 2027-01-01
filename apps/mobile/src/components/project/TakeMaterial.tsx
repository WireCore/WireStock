import { Button, SearchField, Text } from '@wirecore/wirelayer-native';
import { useState } from 'react';
import { View } from 'react-native';
import { t } from '../../i18n';
import type { ProjectName, Row } from '../../lib/booking';
import { useProduct } from '../../lib/products';
import { projectText } from '../../lib/projects';
import { isNew, useStock } from '../../lib/shownStock';
import { useExpiryDays, useLocations, useSpace } from '../../lib/spaces';
import { useDebounced } from '../../lib/useDebounced';
import { BookingSheet } from '../booking/BookingSheet';
import { StockRow } from '../stock/StockRow';
import { Sheet } from '../ui/Sheet';

/// More are found by a search.
const MAX_ROWS = 30;

/// Takes material for a project: first what, then how much of it.
export function TakeMaterial({
	spaceId,
	project,
	onClose,
}: {
	spaceId: string;
	project: ProjectName;
	onClose: () => void;
}) {
	const [search, setSearch] = useState('');
	const [row, setRow] = useState<Row>();
	const space = useSpace(spaceId).data;
	const days = useExpiryDays().data ?? 3;
	const rows = (
		useStock(spaceId, {
			locationId: null,
			search: useDebounced(search).trim(),
			expiringWithinDays: null,
		}).data ?? []
	).filter((r) => !isNew(r) && Number(r.quantity) > 0);
	if (row)
		return (
			<TakeRow
				spaceId={spaceId}
				project={project}
				row={row}
				onClose={onClose}
			/>
		);
	return (
		<Sheet
			open
			onOpenChange={(open) => !open && onClose()}
			title={t('project.take')}
			description={projectText(project)}
			closeLabel={t('booking.close')}
			footer={
				<Button
					variant="outline"
					size="lg"
					className="flex-1"
					onPress={onClose}
				>
					{t('booking.close')}
				</Button>
			}
		>
			<View className="gap-3 py-2">
				<View className="px-3">
					<SearchField
						value={search}
						onValueChange={setSearch}
						label={t('stock.search')}
						placeholder={t('stock.search')}
					/>
				</View>
				<View>
					{rows.slice(0, MAX_ROWS).map((r) => (
						<StockRow
							key={r.id}
							row={r}
							expiryDays={
								space?.modules.includes('expiry') ? days : null
							}
							onPress={() => setRow(r)}
						/>
					))}
				</View>
				{(!rows.length || rows.length > MAX_ROWS) && (
					<Text variant="muted" className="px-3">
						{rows.length
							? t('project.takeFirst', {
									count: String(MAX_ROWS),
								})
							: t('project.takeNone')}
					</Text>
				)}
			</View>
		</Sheet>
	);
}

function TakeRow({
	spaceId,
	project,
	row,
	onClose,
}: {
	spaceId: string;
	project: ProjectName;
	row: Row;
	onClose: () => void;
}) {
	const product = useProduct(spaceId, row.product.id).data;
	const locations = useLocations(spaceId).data ?? [];
	return (
		<BookingSheet
			spaceId={spaceId}
			kind="consume"
			product={product ?? row.product}
			row={row}
			project={project}
			locations={locations}
			onClose={onClose}
		/>
	);
}
