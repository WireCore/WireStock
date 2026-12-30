import type { Unit } from '@wirestock/client';
import type { LotRow, Tracking } from '../../lib/lots';

export type StockRow = {
	id: string;
	expiresOn?: string | null;
	/// Set: this amount was opened on that day.
	openedOn?: string | null;
	lot?: LotRow | null;
	quantity: string;
	needsReview: boolean;
	updatedAt: string;
	product: {
		id: string;
		name: string;
		category?: string | null;
		baseUnit: string;
		tracking?: Tracking;
		shelfLifeDays?: number | null;
		openedLifeDays?: number | null;
		units?: Unit[];
	};
	location: { id: string; name: string };
};

export type BookingKind =
	'receive' | 'consume' | 'move' | 'adjust' | 'empty' | 'open';

/// What a booking from a row takes from: that row, its whole lot at the place,
/// or the oldest of the product there.
export type TakeFrom = 'row' | 'lot' | 'oldest';
