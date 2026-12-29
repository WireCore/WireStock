import type { Directive } from 'vue';

const ROLES = {
	table: 'table',
	thead: 'rowgroup',
	tbody: 'rowgroup',
	tr: 'row',
	th: 'columnheader',
	td: 'cell',
};
function set(el: HTMLElement) {
	for (const [tag, role] of Object.entries(ROLES))
		for (const part of el.querySelectorAll(tag))
			part.setAttribute('role', role);
}

/// For the element around a DataTable whose rows stack as cards on phones: with
/// another `display` some browsers no longer tell a screen reader that it is a
/// table. (DataTable's root is a Teleport, which takes no directive.)
export const vTableRoles: Directive<HTMLElement> = {
	mounted: set,
	updated: set,
};
