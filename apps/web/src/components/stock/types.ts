import type { Unit } from '@wirestock/client';

export type StockRow = {
	id: string;
	expiresOn?: string | null;
	/// Set: this amount was opened on that day.
	openedOn?: string | null;
	quantity: string;
	needsReview: boolean;
	updatedAt: string;
	product: {
		id: string;
		name: string;
		category?: string | null;
		baseUnit: string;
		shelfLifeDays?: number | null;
		openedLifeDays?: number | null;
		units?: Unit[];
	};
	location: { id: string; name: string };
};

export type BookingKind =
	'receive' | 'consume' | 'move' | 'adjust' | 'empty' | 'open';
