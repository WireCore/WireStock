import { computed, reactive, ref, watch, type Ref } from 'vue';
import { useQuery, useQueryClient } from '@tanstack/vue-query';
import { i18n } from '../i18n';
import {
	codesProblem,
	MAX_SERIALS,
	sameCode,
	splitCodes,
	refusedText,
	stillRefused,
} from './devices';
import type { AssignmentRow } from './assignments';
import { errorText } from './errorText';
import { gql, type GqlError } from './graphql';
import { dayText, lotsQuery, type Tracking } from './lots';
import { suppliersQuery } from './suppliers';

/// What a receipt says about the batch or the serial numbers of the goods.
/// `expiresOn` is the date of the form: a known batch brings its own.
export function useLotEntry(options: {
	spaceId: string;
	product: () => { id?: string; tracking?: Tracking } | null | undefined;
	/// The modules of the space: new batches and serial numbers can come in.
	batches: () => boolean | undefined;
	serials: () => boolean | undefined;
	/// Its module `orders`: a batch can say who it came from.
	orders: () => boolean | undefined;
	expiresOn: Ref<string | null>;
	/// The date is only a suggestion.
	suggested?: Ref<boolean>;
	/// The amount in base units; null while it is no number.
	count: () => number | null;
	/// Sets the amount to so many base units.
	setCount: (count: number) => void;
}) {
	const { t } = i18n.global;
	const queryClient = useQueryClient();
	const { expiresOn, suggested = ref(false) } = options;

	const lotCode = ref('');
	/// '' says nothing.
	const supplierId = ref('');
	const serials = ref<string[]>([]);
	/// The person books them in without.
	const without = ref(false);
	const lotError = ref('');
	/// The date a batch brought, and what the field had before.
	const brought = ref<{ date: string | null; suggested: boolean }>();
	/// The known date of a batch that was refused with another one.
	const knownDate = ref('');
	/// Its tracking or the module was switched off meanwhile.
	const refused = ref<'' | 'NOT_TRACKED' | 'MODULE_OFF'>('');
	/// Serial numbers that are in stock already, or handed out.
	const taken = ref<string[]>([]);
	const issued = ref<AssignmentRow[]>([]);
	const untracked = ref(false);
	/// Until the space is loaded again.
	const moduleOff = ref(false);

	const tracking = computed<Tracking>(() =>
		untracked.value ? 'none' : (options.product()?.tracking ?? 'none')
	);
	watch(
		() => [options.batches(), options.serials(), options.orders()],
		() => (moduleOff.value = false)
	);
	/// The space takes new ones.
	const newOnes = computed(
		() =>
			!moduleOff.value &&
			!!(tracking.value === 'serial'
				? options.serials()
				: options.batches())
	);

	/// shortcut: the 200 newest batches; the date of an older one is told when
	/// the receipt is refused (LOT_DATE), a search once products have more.
	const { data } = useQuery({
		queryKey: computed(() => [
			'lots',
			options.spaceId,
			options.product()?.id,
		]),
		queryFn: () =>
			gql(lotsQuery, {
				spaceId: options.spaceId,
				productId: options.product()!.id!,
			}),
		enabled: () => tracking.value === 'batch' && !!options.product()?.id,
	});
	const lots = computed(() =>
		(data.value?.lots ?? []).filter((l) => l.kind === 'batch')
	);
	const knownLot = computed(() =>
		lotCode.value.trim()
			? lots.value.find((l) => sameCode(l.code, lotCode.value))
			: undefined
	);

	/// shortcut: the first 200 by name, a search once catalogs have more.
	const { data: supplierData } = useQuery({
		queryKey: ['suppliers', options.spaceId, 'choose'],
		queryFn: () =>
			gql(suppliersQuery, { spaceId: options.spaceId, take: 200 }),
		enabled: () => !!options.orders() && tracking.value === 'batch',
	});
	/// A batch comes from one supplier: a known one brings its own.
	const supplier = computed(() => {
		const of = knownLot.value?.supplier;
		const items = (supplierData.value?.suppliers.suppliers ?? []).map(
			(s) => ({ value: s.id, label: s.name })
		);
		return {
			ask:
				!!options.orders() &&
				(newOnes.value || !!knownLot.value) &&
				(!!of || !!items.length),
			known: !!of,
			value: of?.id ?? supplierId.value,
			items: of
				? [{ value: of.id, label: of.name }]
				: [{ value: '', label: t('suppliers.none') }, ...items],
		};
	});

	function setExpiresOn(value: string | null) {
		expiresOn.value = value;
		suggested.value = false;
		brought.value = undefined;
	}
	// A batch has one date: a known one brings it, another code gives back what
	// was there before.
	watch(knownLot, (lot) => {
		if (brought.value) {
			const { date, suggested: before } = brought.value;
			setExpiresOn(date);
			suggested.value = before;
		}
		if (!lot?.expiresOn) return;
		const before = { date: expiresOn.value, suggested: suggested.value };
		setExpiresOn(lot.expiresOn.slice(0, 10));
		brought.value = before;
	});
	watch(lotCode, () => {
		knownDate.value = '';
		lotError.value = '';
	});
	watch([serials, without], () => (lotError.value = ''));

	/// Another product: what was said about the last one goes.
	function reset() {
		if (brought.value) setExpiresOn(null);
		lotCode.value = supplierId.value = '';
		serials.value = [];
		without.value = untracked.value = false;
		refused.value = '';
		taken.value = [];
		issued.value = [];
		lotError.value = '';
	}

	/// Several typed into one field are several, never one with a comma.
	const codes = () => serials.value.flatMap(splitCodes);
	/// With the module off numbers are optional, but all or none.
	function serialProblem(): string {
		const list = codes();
		const count = options.count();
		if (count === null || (!newOnes.value && !list.length)) return '';
		if (!Number.isInteger(count)) return t('errors.reasons.WHOLE_NUMBER');
		if (count > MAX_SERIALS)
			return t('devices.tooMany', { max: MAX_SERIALS });
		const problem = codesProblem(list);
		if (problem) return problem;
		if (list.length < count)
			return t('devices.missing', count - list.length);
		return list.length > count
			? t('devices.more', { n: list.length, all: count })
			: '';
	}
	/// Whether the receipt can be sent; says what is missing.
	function check(): boolean {
		lotError.value = '';
		if (!without.value && tracking.value === 'serial')
			lotError.value = serialProblem();
		if (
			!without.value &&
			tracking.value === 'batch' &&
			newOnes.value &&
			!lotCode.value.trim()
		)
			lotError.value = t('lots.codeMissing');
		return !lotError.value;
	}
	/// Never a new code the form does not show any more.
	function input(): {
		lotCode?: string;
		lotCodes?: string[];
		supplierId?: string;
	} {
		if (without.value) return {};
		if (tracking.value === 'serial')
			return codes().length ? { lotCodes: codes() } : {};
		if (tracking.value !== 'batch') return {};
		const code = newOnes.value
			? lotCode.value.trim()
			: knownLot.value?.code;
		if (!code) return {};
		const { ask, known, value } = supplier.value;
		return {
			lotCode: code,
			...(ask && !known && value && { supplierId: value }),
		};
	}

	/// What to say about a refused receipt. Everything typed stays.
	async function refuse(e: unknown): Promise<string> {
		const { reason, expiresOn: known, codes: inStock } = e as GqlError;
		refused.value =
			reason === 'NOT_TRACKED' || reason === 'MODULE_OFF' ? reason : '';
		if (reason === 'MODULE_OFF') {
			moduleOff.value = true;
			void queryClient.invalidateQueries({
				queryKey: ['space', options.spaceId],
			});
		}
		if (reason === 'SUPPLIER_GONE') {
			supplierId.value = '';
			void queryClient.invalidateQueries({ queryKey: ['suppliers'] });
		}
		knownDate.value = (reason === 'LOT_DATE' && known) || '';
		if (knownDate.value)
			return t('lots.dateDiffers', {
				code: lotCode.value.trim(),
				date: dayText(knownDate.value),
			});
		taken.value =
			((reason === 'SERIAL_IN_STOCK' || reason === 'SERIAL_ISSUED') &&
				inStock) ||
			[];
		issued.value = [];
		if (!taken.value.length) return errorText(e);
		const refusal = await refusedText(
			reason,
			options.spaceId,
			options.product()?.id,
			taken.value
		);
		issued.value = refusal.issued;
		return refusal.text;
	}
	function takeKnownDate() {
		setExpiresOn(knownDate.value);
		knownDate.value = '';
	}
	/// Takes the refused numbers out, and their pieces with them.
	function dropTaken(list = taken.value) {
		serials.value = codes().filter(
			(c) => !list.some((o) => sameCode(o, c))
		);
		taken.value = [];
		issued.value = [];
		if (serials.value.length) options.setCount(serials.value.length);
	}
	/// One came back with its return, so it is not received as well. What is still
	/// to say about the others.
	async function cameBack(back: AssignmentRow): Promise<string> {
		const rest = await stillRefused(
			back,
			taken.value,
			issued.value,
			options.spaceId,
			options.product()?.id
		);
		dropTaken([back.lot.code]);
		taken.value = rest.codes;
		issued.value = rest.issued;
		return rest.text;
	}
	/// After a refusal: the goods come in without a batch or number.
	function goWithout() {
		if (refused.value === 'NOT_TRACKED') untracked.value = true;
		else without.value = true;
		// The date on the screen stays, whatever the batch had replaced.
		brought.value = undefined;
		refused.value = '';
	}

	return reactive({
		lotCode,
		supplierId,
		supplier,
		serials,
		without,
		lotError,
		knownDate,
		refused,
		taken,
		issued,
		tracking,
		newOnes,
		lots,
		knownLot,
		/// The batch whose date the form shows.
		dateOf: computed(() => brought.value && knownLot.value?.code),
		/// How many fields for numbers there are.
		pieces: computed(() => Math.floor(options.count() ?? 0)),
		fit: options.setCount,
		setExpiresOn,
		reset,
		check,
		input,
		refuse,
		takeKnownDate,
		dropTaken,
		cameBack,
		goWithout,
	});
}
export type LotEntry = ReturnType<typeof useLotEntry>;
