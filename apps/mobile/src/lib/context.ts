import { storage } from './storage';

/// Whose spaces are shown: the person's own or those of one organisation.
export type Choice =
	{ kind: 'personal' } | { kind: 'organization'; id: string };

const contextKey = (account: string) => `wirestock.context.${account}`;
const spaceKey = (account: string) => `wirestock.space.${account}`;

/// The saved choice of this account, personal when it is gone, damaged or the
/// person left the organisation.
export function loadContext(
	account: string,
	organizationIds: string[]
): Choice {
	try {
		const saved = JSON.parse(
			storage.getItemSync(contextKey(account)) ?? 'null'
		) as Choice | null;
		if (
			saved?.kind === 'organization' &&
			organizationIds.includes(saved.id)
		)
			return { kind: 'organization', id: saved.id };
	} catch {
		// A damaged entry counts as none.
	}
	return { kind: 'personal' };
}

export function saveContext(account: string, choice: Choice): void {
	storage.setItemSync(contextKey(account), JSON.stringify(choice));
}

export function loadLastSpace(account: string): string | null {
	return storage.getItemSync(spaceKey(account));
}

export function saveLastSpace(account: string, spaceId: string): void {
	storage.setItemSync(spaceKey(account), spaceId);
}

/// For a space that is gone; what waits for it in the queue stays.
export function forgetSpace(account: string, spaceId: string): void {
	if (loadLastSpace(account) === spaceId)
		storage.removeItemSync(spaceKey(account));
}

/// Which space to open instead of one that the lists of the server do not have
/// any more, null when there is none. Undefined: it is there, or nobody knows
/// (`fresh` of `useAllSpaces`).
export function insteadOf(
	spaceId: string,
	{ fresh, spaces }: { fresh: boolean; spaces: { id: string }[] }
): string | null | undefined {
	return fresh && !spaces.some((s) => s.id === spaceId)
		? (spaces[0]?.id ?? null)
		: undefined;
}

export const spacesKey = (choice: Choice) => [
	'spaces',
	choice.kind === 'organization' ? choice.id : null,
];

export type StockFilter = {
	locationId: string | null;
	search: string;
	expiringWithinDays: number | null;
};

/// Every key carries the space, so data of two spaces never mixes.
export const stockKey = (spaceId: string, filter: StockFilter) => [
	'stock',
	spaceId,
	filter.locationId,
	filter.search,
	filter.expiringWithinDays,
];

export const shoppingKey = (spaceId: string) => ['shopping', spaceId];

export const countsKey = (spaceId: string) => ['counts', spaceId];

/// The custom fields of the space's catalog.
export const fieldsKey = (spaceId: string) => ['customFields', spaceId];

export const locationsKey = (spaceId: string) => ['locations', spaceId];

/// Keyed by space: the product of another space never shows here.
export const productKey = (spaceId: string, id: string) => [
	'product',
	spaceId,
	id,
];

/// Goes with the products of the space.
export const settingKey = (spaceId: string, id: string) => [
	...productKey(spaceId, id),
	'setting',
];

/// Spaces grouped by owner: the person's own first, then organisations in the
/// order they come.
export function groupSpaces<
	S extends { owner: { kind: 'user' | 'organization'; name: string } },
>(spaces: S[]): { owner: string; spaces: S[] }[] {
	const groups = new Map<string, { owner: string; spaces: S[] }>();
	const ordered = [
		...spaces.filter((s) => s.owner.kind === 'user'),
		...spaces.filter((s) => s.owner.kind !== 'user'),
	];
	for (const space of ordered) {
		const group = groups.get(space.owner.name) ?? {
			owner: space.owner.name,
			spaces: [],
		};
		group.spaces.push(space);
		groups.set(space.owner.name, group);
	}
	return [...groups.values()];
}
