import { expect, it } from 'vitest';
import { locationTree } from './stock';

it('builds the location tree from the flat list', () => {
	const tree = locationTree([
		{ id: 'c', name: 'Shelf', parent: { id: 'a' } },
		{ id: 'a', name: 'Kitchen', parent: null },
		{ id: 'b', name: 'Cellar', parent: null },
		{ id: 'd', name: 'Orphan', parent: { id: 'gone' } },
	]);
	expect(tree.map((n) => n.label)).toEqual(['Cellar', 'Kitchen', 'Orphan']);
	expect(tree[1]?.children?.map((n) => n.id)).toEqual(['c']);
});
