import type { ComputedRef, InjectionKey } from 'vue';
import type {
	BookingKind,
	StockRow,
	TakeFrom,
} from '../../components/stock/types';
import type { LabelKind } from '../../lib/labels';
import type { LocationRow } from '../../lib/stock';

/// What SpaceLayout hands its tabs: the space, its places and the booking dialog.
export interface SpaceContext {
	id: string;
	name: ComputedRef<string>;
	/// The role for controls; a read-only space counts as viewer.
	role: ComputedRef<string>;
	/// The person manages the space, also while it is read-only.
	manager: ComputedRef<boolean>;
	/// The space's modules, e.g. 'expiry'.
	modules: ComputedRef<string[]>;
	locations: ComputedRef<LocationRow[]>;
	book: (type: BookingKind, item?: StockRow, take?: TakeFrom) => void;
	/// Opens the page to print labels with these ticked.
	printLabels: (kind: LabelKind, ids: string[]) => void;
}

export const spaceKey: InjectionKey<SpaceContext> = Symbol('space');
