import type { VariablesOf } from '@graphql-typed-document-node/core';
import { useMutation } from '@tanstack/react-query';
import { gql, GqlError } from './api';
import { locationsKey } from './context';
import { copyDb, writeRows, type CopyLocation } from './copy';
import { syncSpace } from './copySync';
import { queryClient } from './queryClient';
import { createLocationDocument } from './spaces';

type PlaceInput = VariablesOf<typeof createLocationDocument>['input'] & {
	spaceId: string;
};
/// Without an answer for this long the sheet says so.
const TIMEOUT_MS = 20_000;
export type PlaceType = PlaceInput['type'];

/// The types of a place, in the order of the web app.
export const PLACE_TYPES = [
	'room',
	'fridge',
	'freezer',
	'shelf',
	'bin',
	'vehicle',
	'warehouse',
	'container',
	'other',
] as const satisfies readonly PlaceType[];

/// Creates a place, online only: nothing makes a repeated request harmless, so
/// it does not wait in the queue. The new place is known here at once.
export async function createPlace(input: PlaceInput): Promise<CopyLocation> {
	const { spaceId } = input;
	const file = copyDb();
	// No AbortSignal.timeout in Hermes.
	const abort = new AbortController();
	const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
	try {
		const { createLocation } = await gql(
			createLocationDocument,
			{ input },
			abort.signal
		);
		// Not into the copy of another account.
		if (copyDb() === file) {
			try {
				writeRows(spaceId, { locations: [createLocation] });
			} catch {
				// E.g. a full disk: the next sync brings it.
			}
			// Without a copy the screens read this.
			queryClient.setQueryData<CopyLocation[]>(
				locationsKey(spaceId),
				(rows) => rows && [...rows, createLocation]
			);
		}
		return createLocation;
	} catch (error) {
		// It may have been created all the same: show what is there.
		if (!(error instanceof GqlError)) {
			void syncSpace(spaceId);
			void queryClient.invalidateQueries({
				queryKey: locationsKey(spaceId),
			});
		}
		throw error;
	} finally {
		clearTimeout(timer);
	}
}

/// Offline it fails at once instead of waiting for the network.
export const useCreatePlace = () =>
	useMutation({ mutationFn: createPlace, networkMode: 'always' });
