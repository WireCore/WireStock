import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { i18n } from '../i18n';
import { authClient } from '../lib/authClient';
import { dropDrafts } from '../lib/importDraft';
import { GqlError, gql, type AuthErrorCode } from '../lib/graphql';
import { meDocument } from '../lib/me';
import { resetUserState } from '../lib/userState';

export type Instance = {
	registration: 'first' | 'invite' | 'open';
	smtp: boolean;
	require2fa: boolean;
	locale: string;
	/// The address for chat clients; missing while the access is off.
	mcpUrl?: string;
	/// Only sent in wirecloud mode.
	authMode?: 'wirecloud';
	wirecloudUrl?: string | null;
};

/// better-auth extends a session (7 days) on get-session once it is a day
/// old (`updateAge`); asking every 6 h keeps an open app signed in.
const REFRESH_MS = 6 * 3_600_000;

export const useSessionStore = defineStore('session', () => {
	const instance = ref<Instance>();
	// `needs2fa`: signed in, but the instance requires a second factor.
	const status = ref<'anonymous' | 'needs2fa' | 'ready'>('anonymous');
	const loaded = ref(false);
	const wirecloud = computed(() => instance.value?.authMode === 'wirecloud');
	let refresh: ReturnType<typeof setInterval> | undefined;

	/// Also sets the extended cookie; a failure only skips this round.
	function refreshSession() {
		void authClient.getSession().catch(() => undefined);
	}

	function stopRefresh() {
		clearInterval(refresh);
		refresh = undefined;
	}

	async function load() {
		refreshSession();
		refresh ??= setInterval(refreshSession, REFRESH_MS);
		const response = await fetch('/api/v1/instance');
		if (!response.ok) throw new Error('instance unavailable');
		instance.value = (await response.json()) as Instance;
		try {
			const { me } = await gql(meDocument, undefined, { silent: true });
			// The account's language wins over the instance default.
			if (me?.locale === 'de' || me?.locale === 'en') {
				i18n.global.locale.value = me.locale;
				document.documentElement.lang = me.locale;
			}
			status.value = 'ready';
		} catch (error) {
			if (!(error instanceof GqlError)) throw error;
			if (error.code === 'A-AUTH') status.value = 'anonymous';
			else if (error.code === 'A-2FA') status.value = 'needs2fa';
			else throw error;
		}
		loaded.value = true;
	}

	/// The API refused the session mid-use.
	function expire(code: AuthErrorCode) {
		stopRefresh();
		status.value = code === 'A-AUTH' ? 'anonymous' : 'needs2fa';
	}

	async function signOut() {
		stopRefresh();
		await authClient.signOut();
		resetUserState();
		void dropDrafts().catch(() => undefined);
		status.value = 'anonymous';
	}

	return { instance, wirecloud, status, loaded, load, expire, signOut };
});
