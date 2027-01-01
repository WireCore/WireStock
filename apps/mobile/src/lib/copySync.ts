import type { ResultOf } from '@graphql-typed-document-node/core';
import { onlineManager } from '@tanstack/react-query';
import { graphql } from '@wirestock/api-types';
import { gql, GqlError } from './api';
import {
	answerCount,
	dropSpace,
	keepSpace,
	keptSpaces,
	markSpace,
	removedByHand,
	writeCounts,
	writePages,
} from './copy';
import { serverReady } from './config';
import { fetchCounts } from './countData';
import { assigneesQuery } from './deviceData';
import { queryClient } from './queryClient';
import { flush, mayBeBooked, onSent, refreshConflicts } from './queue';
import { fillThumbs } from './thumbs';

const DAY_MS = 24 * 3_600_000;
const WEEK_MS = 7 * DAY_MS;
/// The first answer of a large space takes a while on a slow network.
const TIMEOUT_MS = 120_000;
/// The space is gone or no longer the person's. Everything else (no network,
/// rate limit, 5xx, suspended) leaves the copy alone.
const LOST = new Set(['NOT_FOUND', 'A-FORBIDDEN']);
export const isLost = (error: unknown) =>
	error instanceof GqlError && LOST.has(error.code);

export const productFragment = graphql(`
	fragment CopyProduct on Product {
		id
		name
		category
		tags
		baseUnit
		manufacturer
		manufacturerNumber
		shelfLifeDays
		openedLifeDays
		codes
		units {
			id
			name
			factor
			codes
		}
		imageUrl
		wcpdProductId
		labelCode
		tracking
		customFields {
			fieldId
			value
		}
		revision
	}
`);

export const fieldFragment = graphql(`
	fragment CopyField on CustomFieldDefinition {
		id
		name
		type
		choices {
			id
			name
			removed
		}
		categories
		required
		position
	}
`);

export const projectFragment = graphql(`
	fragment CopyProject on Project {
		id
		name
		number
		customer
		note
		status
		revision
		createdAt
	}
`);

export const locationFragment = graphql(`
	fragment CopyLocation on Location {
		id
		name
		type
		movable
		imageUrl
		labelCode
		revision
		parent {
			id
		}
	}
`);

/// The modules come with every page, as they decide what the rest means.
export const changesDocument = graphql(`
	query AppChanges($spaceId: ID!, $since: String) {
		space(id: $spaceId) {
			modules
		}
		changes(spaceId: $spaceId, since: $since, movements: false) {
			cursor
			hasMore
			reload
			products {
				...CopyProduct
			}
			locations {
				...CopyLocation
			}
			stockItems {
				id
				expiresOn
				openedOn
				quantity
				needsReview
				updatedAt
				lotId
				product {
					id
				}
				location {
					id
				}
			}
			settings {
				productId
				minQuantity
				reorderQuantity
				reorderUnitId
				defaultLocationId
				revision
			}
			deletedProductIds
			deletedLocationIds
			lots {
				id
				productId
				kind
				code
				expiresOn
			}
			customFields {
				...CopyField
			}
			deletedCustomFieldIds
			projects {
				...CopyProject
			}
			deletedProjectIds
			assignments {
				id
				lot {
					id
				}
				person {
					userId
					name
				}
				dueOn
				note
				project {
					id
				}
				issuedAt
				from {
					id
				}
				updatedAt
			}
			returnedAssignmentIds
		}
	}
`);

type Answer = ResultOf<typeof changesDocument>;
/// One answer of the sync.
export type Changes = Answer['changes'] & { modules: string[] };

const running = new Map<string, Promise<void>>();
const again = new Set<string>();

/// Sends the queue, then brings the copy of a kept space up to date. One sync at a time per space; a
/// call during one runs it once more. Never throws: `failed` tells.
export function syncSpace(spaceId: string): Promise<void> {
	const now = running.get(spaceId);
	if (now) {
		again.add(spaceId);
		return now;
	}
	const work = (async () => {
		do {
			again.delete(spaceId);
			await load(spaceId);
		} while (again.has(spaceId));
	})().finally(() => {
		running.delete(spaceId);
		void fillThumbs();
	});
	running.set(spaceId, work);
	return work;
}

onSent((spaceId) => void syncSpace(spaceId));

/// Sends the queue, then syncs all kept spaces, one after the other.
export async function syncAll(): Promise<void> {
	await flush();
	for (const spaceId of keptSpaces().keys()) await syncSpace(spaceId);
}

/// Opening a space keeps it, unless the person removed it by hand.
export function openedSpace(spaceId: string): void {
	if (!removedByHand(spaceId)) void keepAndSync(spaceId);
}

export function keepAndSync(spaceId: string): Promise<void> {
	keepSpace(spaceId);
	return syncSpace(spaceId);
}

/// Deletes the copy because the person asked for it.
export function removeSpace(spaceId: string): void {
	dropSpace(spaceId, true);
	void fillThumbs();
}

async function fetchPage(
	spaceId: string,
	since: string | null
): Promise<Changes> {
	// No AbortSignal.timeout in Hermes.
	const abort = new AbortController();
	const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
	try {
		const { changes, space } = await gql(
			changesDocument,
			{ spaceId, since },
			abort.signal
		);
		// Null only where `changes` is refused.
		return { ...changes, modules: space!.modules };
	} finally {
		clearTimeout(timer);
	}
}

/// What the server's queries loaded of the space: the copy replaces it.
function dropQueries(spaceId: string, ...more: string[]) {
	for (const key of [
		'stock',
		'locations',
		'product',
		'counts',
		'customFields',
		'assignments',
		...more,
	])
		queryClient.removeQueries({ queryKey: [key, spaceId] });
}

async function load(spaceId: string): Promise<void> {
	const copy = keptSpaces().get(spaceId);
	if (!copy || !onlineManager.isOnline()) return;
	if (!serverReady()) return markSpace(spaceId, { failed: true });
	// False after a sign-out, another account or a removal, also when the
	// space was asked for again since: then nothing may be written.
	const valid = () => keptSpaces().get(spaceId)?.born === copy.born;
	markSpace(spaceId, { syncing: true });
	try {
		await flush();
		if (!valid()) return;
		// The flush asked for the sync that starts now.
		again.delete(spaceId);
		// The safety net for changes no cursor finds; a clock set back counts.
		let replace =
			copy.complete &&
			Math.abs(Date.now() - (copy.fullAt ?? 0)) > WEEK_MS;
		let cursor = replace ? null : copy.cursor;
		let pages: Changes[] = [];
		let answers = answerCount();
		for (;;) {
			const page = mayBeBooked(spaceId)
				? null
				: await fetchPage(spaceId, cursor);
			if (!valid()) return;
			// The page may contain a booking that still waits here, and it would
			// count twice. The sync after that booking's answer goes on.
			if (!page || mayBeBooked(spaceId)) {
				markSpace(spaceId, { failed: true });
				return;
			}
			if (page.reload && cursor) {
				replace = true;
				cursor = null;
				pages = [];
				answers = answerCount();
				continue;
			}
			cursor = page.cursor;
			if (!replace) writePages(spaceId, [page]);
			else pages.push(page);
			if (!page.hasMore) break;
		}
		// The old copy serves until all pages are there. With a booking stored
		// meanwhile they may be older than that: the next sync tries again.
		if (replace && answers === answerCount())
			writePages(spaceId, pages, true);
		if (!copy.complete) dropQueries(spaceId);
		refreshConflicts(spaceId);
		const counts = await fetchCounts(spaceId).catch((error: unknown) => {
			if (isLost(error)) throw error;
			// The stock is up to date all the same; the known counts stay.
			return null;
		});
		if (!valid()) return;
		if (counts) writeCounts(spaceId, counts);
		// Never throws; a viewer gets none.
		if (keptSpaces().get(spaceId)?.modules?.includes('assignments'))
			void queryClient.prefetchQuery({
				...assigneesQuery(spaceId),
				staleTime: DAY_MS,
			});
		markSpace(spaceId, { failed: false });
	} catch (error) {
		if (!valid()) return;
		if (isLost(error)) {
			dropSpace(spaceId, false);
			dropQueries(spaceId, 'space', 'shopping', 'assignees');
			void queryClient.invalidateQueries({ queryKey: ['spaces'] });
			return;
		}
		markSpace(spaceId, { failed: true });
	} finally {
		if (valid()) markSpace(spaceId, { syncing: false });
	}
}
