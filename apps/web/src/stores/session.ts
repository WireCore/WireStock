import { defineStore } from 'pinia';
import { ref } from 'vue';
import { i18n } from '../i18n';
import { authClient } from '../lib/authClient';
import { GqlError, gql, type AuthErrorCode } from '../lib/graphql';
import { meDocument } from '../lib/me';
import { resetUserState } from '../lib/userState';

export type Instance = {
	registration: 'first' | 'invite' | 'open';
	smtp: boolean;
	require2fa: boolean;
	locale: string;
};

export const useSessionStore = defineStore('session', () => {
	const instance = ref<Instance>();
	// `needs2fa`: signed in, but the instance requires a second factor.
	const status = ref<'anonymous' | 'needs2fa' | 'ready'>('anonymous');
	const loaded = ref(false);

	async function load() {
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
		status.value = code === 'A-AUTH' ? 'anonymous' : 'needs2fa';
	}

	async function signOut() {
		await authClient.signOut();
		resetUserState();
		status.value = 'anonymous';
	}

	return { instance, status, loaded, load, expire, signOut };
});
