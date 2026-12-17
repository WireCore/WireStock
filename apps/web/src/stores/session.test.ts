import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory } from 'vue-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { meDocument } from '../lib/me';
import { queryClient } from '../lib/queryClient';
import { i18n } from '../i18n';
import { createAppRouter } from '../router';
import { useContextStore } from './context';
import { useSessionStore } from './session';

const gql = vi.fn();
const { gql: realGql } =
	await vi.importActual<typeof import('../lib/graphql')>('../lib/graphql');
vi.mock('../lib/graphql', async (original) => ({
	...(await original<typeof import('../lib/graphql')>()),
	gql: (...args: unknown[]) => gql(...args) as unknown,
}));
const getSession = vi.fn(async () => ({ data: null, error: null }));
vi.mock('../lib/authClient', () => ({
	authClient: {
		signOut: vi.fn(async () => ({})),
		getSession: () => getSession(),
	},
}));

const org = {
	kind: 'organization',
	id: 'o1',
	name: 'Acme',
	role: 'admin',
} as const;

beforeEach(() => {
	setActivePinia(createPinia());
	gql.mockReset();
	queryClient.setQueryData(['me'], { me: { id: 'u1' } });
	useContextStore().select(org);
});

afterEach(() => {
	vi.useRealTimers();
});

it('sign-out clears the query cache and resets the context', async () => {
	await useSessionStore().signOut();
	expect(queryClient.getQueryData(['me'])).toBeUndefined();
	expect(useContextStore().current).toEqual({ kind: 'personal' });
});

it('an expired session clears the query cache and resets the context', async () => {
	vi.stubGlobal(
		'fetch',
		vi.fn(async () =>
			Response.json({
				registration: 'invite',
				smtp: false,
				require2fa: false,
				locale: 'de',
			})
		)
	);
	gql.mockResolvedValue({}); // session.load: signed in
	const router = createAppRouter(createMemoryHistory());
	await router.push('/');
	useContextStore().select(org);

	// The real request helper reports A-AUTH to the handler the router set.
	vi.stubGlobal(
		'fetch',
		vi.fn(async () =>
			Response.json({
				errors: [{ message: 'x', extensions: { code: 'A-AUTH' } }],
			})
		)
	);
	await realGql(meDocument).catch(() => undefined);

	expect(queryClient.getQueryData(['me'])).toBeUndefined();
	expect(useContextStore().current).toEqual({ kind: 'personal' });
});

it("the UI switches to the user's language after sign-in", async () => {
	vi.stubGlobal(
		'fetch',
		vi.fn(async () =>
			Response.json({
				registration: 'invite',
				smtp: false,
				require2fa: false,
				locale: 'en',
			})
		)
	);
	gql.mockResolvedValue({ me: { id: 'u1', locale: 'de' } });
	await useSessionStore().load();
	expect(i18n.global.locale.value).toBe('de');
	i18n.global.locale.value = 'en';
});

it('session is refreshed on load', async () => {
	vi.useFakeTimers();
	vi.stubGlobal(
		'fetch',
		vi.fn(async () =>
			Response.json({
				registration: 'invite',
				smtp: false,
				require2fa: false,
				locale: 'de',
			})
		)
	);
	gql.mockResolvedValue({ me: { id: 'u1' } });
	getSession.mockClear();
	const session = useSessionStore();
	await session.load();
	// get-session extends the session (and its cookie) past `updateAge`.
	expect(getSession).toHaveBeenCalledTimes(1);

	await vi.advanceTimersByTimeAsync(6 * 3_600_000);
	expect(getSession).toHaveBeenCalledTimes(2);

	await session.signOut();
	await vi.advanceTimersByTimeAsync(12 * 3_600_000);
	expect(getSession).toHaveBeenCalledTimes(2);

	// A session the API refused stops the refresh too.
	await session.load();
	session.expire('A-AUTH');
	await vi.advanceTimersByTimeAsync(12 * 3_600_000);
	expect(getSession).toHaveBeenCalledTimes(3);
});
