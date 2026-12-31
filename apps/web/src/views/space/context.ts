import type { ComputedRef, InjectionKey } from 'vue';
import type {
	BookingKind,
	StockRow,
	TakeFrom,
} from '../../components/stock/types';
import type { AssignmentRow } from '../../lib/assignments';
import type { DeviceRow } from '../../lib/devices';
import type { LabelKind } from '../../lib/labels';
import type { ProjectName } from '../../lib/projects';
import type { LocationRow } from '../../lib/stock';

/// A device in stock, to hand it out.
export type IssueTarget = Pick<DeviceRow, 'lot' | 'product' | 'stockItem'>;
/// What is known of a return beforehand; `done` gets where it went.
export type ReturnOptions = {
	locationId?: string;
	occurredAt?: string;
	done?: (locationId: string) => void;
};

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
	/// The person sees and sets prices; for the others they are null.
	prices: ComputedRef<boolean>;
	locations: ComputedRef<LocationRow[]>;
	/// Something was booked on a project, or could be.
	projects: ComputedRef<boolean>;
	/// `project`: chosen in the dialog at first.
	book: (
		type: BookingKind,
		item?: StockRow,
		take?: TakeFrom,
		project?: ProjectName
	) => void;
	/// Opens the dialog to hand a device out, or to take it back.
	issue: (device?: IssueTarget) => void;
	giveBack: (assignment: AssignmentRow, options?: ReturnOptions) => void;
	/// Opens the page to print labels with these ticked.
	printLabels: (kind: LabelKind, ids: string[]) => void;
}

export const spaceKey: InjectionKey<SpaceContext> = Symbol('space');
