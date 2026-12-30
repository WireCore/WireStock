import { Field, TreeSelect } from '@wirecore/wirelayer-native';
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { t } from '../../i18n';
import { locationPath } from '../../lib/nav';
import { useSetting } from '../../lib/products';
import { useSpace } from '../../lib/spaces';
import { locationTree } from '../../lib/stock';
import { NewPlace } from './NewPlace';

type Location = { id: string; name: string; parent: { id: string } | null };

/// The place of a receipt: the product's default one until another is chosen.
export function usePlace(
	spaceId: string,
	locations: Location[],
	productId: string | undefined
) {
	const [chosen, choose] = useState<string | null>(null);
	// Default places come with the module, as in the web app.
	const minStock = useSpace(spaceId).data?.modules.includes('minStock');
	const preset = useSetting(
		spaceId,
		productId ?? '',
		!!productId && !!minStock
	).data?.defaultLocationId;
	const place = (id: string | null | undefined) =>
		locations.find((l) => l.id === id);
	const suggested = minStock ? place(preset)?.id : undefined;
	return {
		place: place(chosen ?? suggested),
		choose,
		isDefault: !!suggested && (chosen ?? suggested) === suggested,
	};
}

export function PlaceField({
	spaceId,
	locations,
	entry: { place, choose, isDefault },
	missing,
	label = t('booking.location'),
	onCreating,
}: {
	spaceId: string;
	locations: Location[];
	entry: ReturnType<typeof usePlace>;
	/// Tried to book without a place.
	missing: boolean;
	label?: string;
	/// The sheet for a new place opened or closed.
	onCreating?: (open: boolean) => void;
}) {
	const tree = useMemo(() => locationTree(locations), [locations]);
	return (
		<View>
			<Field
				label={label}
				helperText={
					[
						// The field shows only the name.
						place?.parent && locationPath(locations, place.id),
						isDefault && t('booking.defaultLocation'),
					]
						.filter(Boolean)
						.join(' · ') || undefined
				}
				error={
					missing && !place ? t('booking.locationMissing') : undefined
				}
			>
				<TreeSelect
					items={tree}
					value={place?.id ?? null}
					onValueChange={choose}
					placeholder={t('booking.location')}
				/>
			</Field>
			<NewPlace
				spaceId={spaceId}
				onCreated={choose}
				onOpenChange={onCreating}
			/>
		</View>
	);
}
