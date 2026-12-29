import type { Unit } from '@wirestock/client';

export type StockRow = {
	id: string;
	expiresOn?: string | null;
	quantity: string;
	needsReview: boolean;
	updatedAt: string;
	product: {
		id: string;
		name: string;
		baseUnit: string;
		shelfLifeDays?: number | null;
		units?: Unit[];
	};
	location: { id: string; name: string };
};

export type BookingKind = 'receive' | 'consume' | 'move' | 'adjust' | 'empty';
