import type { Changes } from './copySync';

/// A page of `changes` without anything, for tests.
export const EMPTY_PAGE: Changes = {
	cursor: 'c1',
	hasMore: false,
	reload: false,
	products: [],
	locations: [],
	stockItems: [],
	settings: [],
	deletedProductIds: [],
	deletedLocationIds: [],
	lots: [],
	customFields: [],
	deletedCustomFieldIds: [],
	projects: [],
	deletedProjectIds: [],
	assignments: [],
	returnedAssignmentIds: [],
	modules: ['expiry', 'shopping'],
};

/// The server's answer with a page.
export const changesAnswer = ({ modules, ...changes }: Changes) => ({
	data: { changes, space: { modules } },
});
