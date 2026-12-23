import { locationTree, type TreeItem } from './stock';

type Location = { id: string; name: string; parent: { id: string } | null };

/// "Küche / Kühlschrank": the names from the top down to the location; null
/// when it is not in the list.
export function locationPath(
	locations: Location[],
	id: string | null
): string | null {
	const byId = new Map(locations.map((l) => [l.id, l]));
	const names: string[] = [];
	// The length check stops at a (broken) cycle.
	for (
		let l = id ? byId.get(id) : undefined;
		l && names.length < locations.length;
		l = l.parent ? byId.get(l.parent.id) : undefined
	)
		names.unshift(l.name);
	return names.length ? names.join(' / ') : null;
}

export type PlaceRow = {
	id: string;
	label: string;
	depth: number;
	space: boolean;
};

/// The locations as one flat list for a sheet (no nested scrolling): depth
/// first, siblings by name, starting at `depth`.
export function locationRows(locations: Location[], depth = 0): PlaceRow[] {
	const walk = (nodes: TreeItem[], depth: number): PlaceRow[] =>
		nodes.flatMap((n) => [
			{ id: n.id, label: n.label, depth, space: false },
			...walk(n.children ?? [], depth + 1),
		]);
	return walk(locationTree(locations), depth);
}

/// The rows of the place picker: every space, the current one followed by its
/// locations.
export function placeRows(
	spaces: { id: string; name: string }[],
	currentId: string,
	locations: Location[]
): PlaceRow[] {
	return spaces.flatMap((s) => [
		{ id: s.id, label: s.name, depth: 0, space: true },
		...(s.id === currentId ? locationRows(locations, 1) : []),
	]);
}

/// The count on the shopping item of the bottom bar: the open lines, "99+"
/// above 99, null without any.
export function openCountBadge(
	rows: { checkedAt?: string | null }[]
): string | null {
	const open = rows.filter((r) => !r.checkedAt).length;
	return open === 0 ? null : open > 99 ? '99+' : String(open);
}

/// A space of another person is shared with the signed-in one; viewers and
/// read-only spaces (suspended, no private access) count as read-only.
export function spaceFlags(
	space: {
		myRole: string;
		readOnlyReason: string | null;
		owner: { kind: string; id: string };
	},
	meId: string | undefined
): { shared: boolean; readOnly: boolean } {
	return {
		shared:
			space.owner.kind === 'user' && !!meId && space.owner.id !== meId,
		readOnly: !!space.readOnlyReason || space.myRole === 'viewer',
	};
}
