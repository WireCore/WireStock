/// Best-before state of a row: past (red), within `days` (amber), later or none.
export function expiryState(
	expiresOn: string | null,
	now: Date,
	days: number
): 'expired' | 'soon' | 'ok' | 'none' {
	if (!expiresOn) return 'none';
	// Calendar dates as UTC days; "today" is the device's local date.
	const day = Date.parse(expiresOn.slice(0, 10));
	const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
	if (day < today) return 'expired';
	return day - today <= days * 86_400_000 ? 'soon' : 'ok';
}

export type TreeItem = { id: string; label: string; children?: TreeItem[] };

/// The flat location list as a tree, siblings by name; a location whose parent
/// is not in the list becomes a top-level one.
export function locationTree(
	locations: { id: string; name: string; parent: { id: string } | null }[]
): TreeItem[] {
	const nodes = new Map<string, TreeItem>(
		locations.map((l) => [l.id, { id: l.id, label: l.name }])
	);
	const roots: TreeItem[] = [];
	for (const l of locations) {
		const node = nodes.get(l.id)!;
		const parent = l.parent && nodes.get(l.parent.id);
		if (parent) (parent.children ??= []).push(node);
		else roots.push(node);
	}
	const sort = (list: TreeItem[]) => {
		list.sort((a, b) => a.label.localeCompare(b.label));
		list.forEach((n) => n.children && sort(n.children));
	};
	sort(roots);
	return roots;
}
