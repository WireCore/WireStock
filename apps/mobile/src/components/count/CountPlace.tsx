import { Field, TreeSelect } from '@wirecore/wirelayer-native';
import { t } from '../../i18n';
import { locationPath } from '../../lib/nav';
import { locationTree } from '../../lib/stock';
import type { CountSheetProps } from './CountSheet';

/// Where a product is counted that was scanned or searched: one of the places of
/// the count.
export function CountPlace({
	locations,
	locationIds,
	placeId,
	missing,
	onChange,
}: {
	locations: CountSheetProps['locations'];
	locationIds: string[];
	placeId: string | undefined;
	/// Tried to save without a place.
	missing: boolean;
	onChange: (placeId: string | undefined) => void;
}) {
	return (
		<Field
			label={t('count.place')}
			helperText={locationPath(locations, placeId ?? null) ?? undefined}
			error={
				missing && !placeId ? t('booking.locationMissing') : undefined
			}
		>
			<TreeSelect
				items={locationTree(
					locations.filter((l) => locationIds.includes(l.id))
				)}
				value={placeId ?? null}
				onValueChange={(next) => onChange(next ?? undefined)}
				placeholder={t('booking.location')}
				size="lg"
			/>
		</Field>
	);
}
