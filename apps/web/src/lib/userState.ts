import { useContextStore } from '../stores/context';
import { queryClient } from './queryClient';

/// Drops what belongs to the signed-in user (cached queries, chosen context),
/// so the next user on this tab never sees it.
export function resetUserState(): void {
	queryClient.clear();
	useContextStore().reset();
}
