import { computed, ref } from 'vue';
import {
	formatQuantity,
	formatUnits,
	inUnit,
	toBaseQuantity,
	type Unit,
} from '@wirestock/client';
import type { QueryClient } from '@tanstack/vue-query';
import { i18n } from '../i18n';
import { productSettingQuery } from './catalog';
import { gql } from './graphql';
import type { LocationRow } from './stock';

/// The unit a quantity is entered in. `product` is what is booked, `enabled`
/// whether the space has the module `units`.
export function useEntryUnit(
	product: () => { baseUnit?: string; units?: Unit[] } | null | undefined,
	enabled: () => boolean | undefined
) {
	const { t, locale } = i18n.global;
	/// Empty: the base unit.
	const unitId = ref('');
	const units = computed(() =>
		enabled() ? (product()?.units ?? []) : ([] as Unit[])
	);
	const unit = computed(() => units.value.find((u) => u.id === unitId.value));
	return {
		unitId,
		units,
		/// For the select beside the quantity.
		items: computed(() => [
			{ value: '', label: product()?.baseUnit ?? '' },
			...units.value.map((u) => ({ value: u.id, label: u.name })),
		]),
		/// The factor goes along: it is the one the person saw.
		input: computed(() =>
			unit.value
				? { unitId: unit.value.id, unitFactor: unit.value.factor }
				: {}
		),
		toBase: (q: number) =>
			unit.value ? toBaseQuantity(q, unit.value.factor) : q,
		/// A base amount in the chosen unit; null when it does not fit evenly.
		fromBase: (base: number) =>
			unit.value ? inUnit(base, unit.value.factor) : base,
		/// "2 Karton sind 240 Stück.", nothing in the base unit.
		sum: (q: number | null) =>
			unit.value && q
				? t('stock.unitSum', {
						entered: formatUnits(q, unit.value.name, locale.value),
						base: formatQuantity(
							toBaseQuantity(q, unit.value.factor),
							product()?.baseUnit ?? '',
							locale.value
						),
					})
				: '',
	};
}

/// The product's default location in the space, '' without one. Only a
/// suggestion, so a failed request counts as none.
export async function defaultLocation(
	queryClient: QueryClient,
	spaceId: string,
	productId: string,
	locations: LocationRow[]
): Promise<string> {
	try {
		const { productSetting } = await queryClient.fetchQuery({
			queryKey: ['productSetting', spaceId, productId],
			queryFn: () => gql(productSettingQuery, { spaceId, productId }),
		});
		const id = productSetting.defaultLocationId;
		return locations.some((l) => l.id === id) ? id! : '';
	} catch {
		return '';
	}
}
