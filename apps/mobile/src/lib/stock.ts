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
