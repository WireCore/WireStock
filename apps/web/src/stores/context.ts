import { defineStore } from 'pinia';
import { ref } from 'vue';

export type Context =
	| { kind: 'personal' }
	| {
			kind: 'organization';
			id: string;
			name: string;
			role: string;
	  };

type Organizations = { id: string; name: string; role: string }[];

const key = (userId: string) => `wirestock.context.${userId}`;

/// Whose spaces are shown: the user's own or those of one organisation.
/// Remembered per user in localStorage.
export const useContextStore = defineStore('context', () => {
	const current = ref<Context>({ kind: 'personal' });
	let userId: string | undefined;

	/// After `me` is known: restore the saved choice if the user still is a member.
	function restore(id: string, organizations: Organizations) {
		userId = id;
		let saved: Context | undefined;
		try {
			saved = JSON.parse(localStorage.getItem(key(id)) ?? 'null') as
				Context | undefined;
		} catch {
			// A damaged entry counts as none.
		}
		const org =
			saved?.kind === 'organization'
				? organizations.find((o) => o.id === saved.id)
				: undefined;
		current.value = org
			? { kind: 'organization', ...org }
			: { kind: 'personal' };
	}

	function select(context: Context) {
		current.value = context;
		if (userId) localStorage.setItem(key(userId), JSON.stringify(context));
	}

	/// Back to personal in memory; the saved choice per user stays.
	function reset() {
		current.value = { kind: 'personal' };
		userId = undefined;
	}

	return { current, restore, select, reset };
});
