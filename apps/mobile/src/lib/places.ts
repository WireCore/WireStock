import type { VariablesOf } from '@graphql-typed-document-node/core';
import { useMutation } from '@tanstack/react-query';
import { gql, GqlError } from './api';
import { locationsKey } from './context';
import {
	copyDb,
	copyLocations,
	readableCopy,
	writeRows,
	type CopyLocation,
} from './copy';
import { syncSpace } from './copySync';
import { queryClient } from './queryClient';
import type { LabelledPlace } from './labels';
import { createLocationDocument, moveLocationDocument } from './spaces';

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

/// The places of a space as they are known at this moment, also right after one
/// was created; undefined when none were loaded.
export const placesNow = (spaceId: string): CopyLocation[] | undefined =>
	readableCopy(spaceId)
		? copyLocations(spaceId)
		: queryClient.getQueryData<CopyLocation[]>(locationsKey(spaceId));

/// Sends a change of a place and puts the answer where the screens read it.
async function send(
	spaceId: string,
	request: (signal: AbortSignal) => Promise<CopyLocation>
): Promise<CopyLocation> {
	const file = copyDb();
	// No AbortSignal.timeout in Hermes.
	const abort = new AbortController();
	const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
	try {
		const place = await request(abort.signal);
		// Not into the copy of another account.
		if (copyDb() === file) {
			try {
				writeRows(spaceId, { locations: [place] });
			} catch {
				// E.g. a full disk: the next sync brings it.
			}
			// Without a copy the screens read this.
			queryClient.setQueryData<CopyLocation[]>(
				locationsKey(spaceId),
				(rows) =>
					rows && [...rows.filter((r) => r.id !== place.id), place]
			);
		}
		return place;
	} catch (error) {
		// It may have arrived all the same: show what is there.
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

/// Creates a place, online only: nothing makes a repeated request harmless, so
/// it does not wait in the queue. The new place is known here at once.
export const createPlace = (input: PlaceInput) =>
	send(
		input.spaceId,
		async (signal) =>
			(await gql(createLocationDocument, { input }, signal))
				.createLocation
	);

/// Why a container can never go to a target, however old the places here are. The
/// rest is up to the server (`moveContainer` in LocationService.ts).
export function moveProblem(
	container: LabelledPlace,
	target: LabelledPlace
): 'otherSpace' | 'self' | null {
	if (target.spaceId !== container.spaceId) return 'otherSpace';
	return target.id === container.id ? 'self' : null;
}

/// Moves a container with its content, online only. The server does it once per
/// `movementId`, so the same call may be repeated.
export async function moveContainer({
	spaceId,
	...input
}: {
	spaceId: string;
	id: string;
	movementId: string;
	toParentId: string;
}): Promise<CopyLocation> {
	try {
		return await send(
			spaceId,
			async (signal) =>
				(await gql(moveLocationDocument, { input }, signal))
					.moveLocation
		);
	} catch (error) {
		// Refused: the places here are older than the server's.
		if (error instanceof GqlError) void syncSpace(spaceId);
		throw error;
	}
}

/// `onMoved` also runs when the sheet was closed meanwhile.
export const useMoveContainer = (onMoved: () => void) =>
	useMutation({
		mutationFn: moveContainer,
		networkMode: 'always',
		onSuccess: onMoved,
	});

/// Offline it fails at once instead of waiting for the network.
export const useCreatePlace = () =>
	useMutation({ mutationFn: createPlace, networkMode: 'always' });
