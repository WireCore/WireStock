import { onlineManager } from '@tanstack/react-query';
import { gql } from './api';
import { forgetSpace, type Choice } from './context';
import { meQuery } from './me';
import { queryClient } from './queryClient';
import { spaceDocument, spacesQuery } from './spaces';

/// A space the person has other than `lost`, which a list asked for earlier may
/// still name; its own ones first. null: none, or nobody can say.
async function anotherSpace(lost: string): Promise<string | null> {
	try {
		const { organizations } = await queryClient.fetchQuery(meQuery);
		const choices: Choice[] = [
			{ kind: 'personal' },
			...organizations.map((o) => ({
				kind: 'organization' as const,
				id: o.organization.id,
			})),
		];
		const lists = await Promise.all(
			choices.map((c) => queryClient.fetchQuery(spacesQuery(c)))
		);
		return lists.flat().find((s) => s.id !== lost)?.id ?? null;
	} catch {
		return null;
	}
}

/// Asks the server whether an opened space is gone. Only its "no" to this very
/// question counts, no list, no kept answer and no error. Then the space is
/// forgotten (what waits for it in the queue stays), and `leave` gets another
/// one, or null for the list of spaces. Returns what ends the question, for when
/// the page is left.
export function watchSpace(
	account: string,
	spaceId: string,
	leave: (instead: string | null) => void
): () => void {
	let open = true;
	void (async () => {
		if (!onlineManager.isOnline()) return;
		// Not over the query client: it would join a question asked earlier.
		const { space } = await gql(spaceDocument, { id: spaceId });
		if (space !== null || !open) return;
		const instead = await anotherSpace(spaceId);
		if (!open) return;
		forgetSpace(account, spaceId);
		leave(instead);
	})().catch(() => undefined);
	return () => void (open = false);
}
