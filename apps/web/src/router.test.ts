import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory } from 'vue-router';
import { beforeEach, expect, it, vi } from 'vitest';
import { createAppRouter } from './router';
import { GqlError } from './lib/graphql';

const gql = vi.fn();
vi.mock('./lib/graphql', async (original) => ({
	...(await original<typeof import('./lib/graphql')>()),
	gql: (...args: unknown[]) => gql(...args) as unknown,
}));

function instance(registration: 'first' | 'invite' | 'open') {
	vi.stubGlobal(
		'fetch',
		vi.fn(async () =>
			Response.json({
				registration,
				smtp: false,
				require2fa: false,
				locale: 'de',
			})
		)
	);
}

beforeEach(() => {
	setActivePinia(createPinia());
	gql.mockReset();
});

it('unauthenticated user is sent to login with return path', async () => {
	instance('invite');
	gql.mockRejectedValue(new GqlError('A-AUTH', 'not signed in'));
	const router = createAppRouter(createMemoryHistory());
	await router.push('/?x=1');
	expect(router.currentRoute.value.name).toBe('login');
	expect(router.currentRoute.value.query.to).toBe('/?x=1');
});

it('setup route only while registration is first', async () => {
	instance('first');
	gql.mockRejectedValue(new GqlError('A-AUTH', 'not signed in'));
	let router = createAppRouter(createMemoryHistory());
	await router.push('/login');
	expect(router.currentRoute.value.name).toBe('setup');

	setActivePinia(createPinia());
	instance('invite');
	router = createAppRouter(createMemoryHistory());
	await router.push('/setup');
	expect(router.currentRoute.value.name).toBe('login');
});

it('admin route redirects non-admins home', async () => {
	instance('invite');
	const me = (isInstanceAdmin: boolean) => ({
		me: { id: 'u1', isInstanceAdmin },
	});
	gql.mockResolvedValue(me(false));
	let router = createAppRouter(createMemoryHistory());
	await router.push('/admin');
	expect(router.currentRoute.value.name).toBe('home');

	setActivePinia(createPinia());
	gql.mockResolvedValue(me(true));
	router = createAppRouter(createMemoryHistory());
	await router.push('/admin');
	expect(router.currentRoute.value.name).toBe('admin');
});

it('an org invitation link sends a signed-out person to register', async () => {
	instance('invite');
	gql.mockRejectedValue(new GqlError('A-AUTH', 'not signed in'));
	const router = createAppRouter(createMemoryHistory());
	await router.push('/org-invite/inv1');
	expect(router.currentRoute.value.name).toBe('register');
	expect(router.currentRoute.value.query).toEqual({ invite: 'inv1' });
});

it('wirecloud mode sends setup to login, even on an empty instance', async () => {
	gql.mockRejectedValue(new GqlError('A-AUTH', 'not signed in'));
	for (const registration of ['first', 'invite']) {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () =>
				Response.json({
					registration,
					smtp: false,
					require2fa: false,
					locale: 'de',
					authMode: 'wirecloud',
					wirecloudUrl: 'https://wirecloud.test',
				})
			)
		);
		for (const path of ['/setup', '/login']) {
			setActivePinia(createPinia());
			const router = createAppRouter(createMemoryHistory());
			await router.push(path);
			expect(router.currentRoute.value.name, path).toBe('login');
		}
	}
});

it('wirecloud mode sends register, reset and 2FA setup to login', async () => {
	vi.stubGlobal(
		'fetch',
		vi.fn(async () =>
			Response.json({
				registration: 'invite',
				smtp: false,
				require2fa: false,
				locale: 'de',
				authMode: 'wirecloud',
				wirecloudUrl: 'https://wirecloud.test',
			})
		)
	);
	gql.mockRejectedValue(new GqlError('A-AUTH', 'not signed in'));
	for (const path of ['/register', '/reset-password', '/two-factor-setup']) {
		setActivePinia(createPinia());
		const router = createAppRouter(createMemoryHistory());
		await router.push(path);
		expect(router.currentRoute.value.name, path).toBe('login');
	}
});

it('space tabs and the location page are child routes', async () => {
	instance('invite');
	gql.mockResolvedValue({ me: { id: 'u1', isInstanceAdmin: false } });
	const router = createAppRouter(createMemoryHistory());
	const names = {
		'/spaces/s1': 'space',
		'/spaces/s1/shopping': 'space-shopping',
		'/spaces/s1/history': 'space-history',
		'/spaces/s1/catalog': 'catalog',
		'/spaces/s1/members': 'space-members',
		'/spaces/s1/settings': 'space-settings',
		'/spaces/s1/locations/l1': 'space-location',
	};
	for (const [path, name] of Object.entries(names)) {
		await router.push(path);
		expect(router.currentRoute.value.name, path).toBe(name);
		expect(router.currentRoute.value.params.id).toBe('s1');
	}
	expect(router.currentRoute.value.params.locationId).toBe('l1');
});

it('the old location link redirects to the location page', async () => {
	instance('invite');
	gql.mockResolvedValue({ me: { id: 'u1', isInstanceAdmin: false } });
	const router = createAppRouter(createMemoryHistory());
	await router.push('/spaces/s1?location=l1');
	expect(router.currentRoute.value.fullPath).toBe('/spaces/s1/locations/l1');
	await router.push('/spaces/s2?location=');
	expect(router.currentRoute.value.name).toBe('space');
	expect(router.currentRoute.value.params.id).toBe('s2');
});

it('the link of a label comes back after the sign-in', async () => {
	instance('invite');
	gql.mockRejectedValue(new GqlError('A-AUTH', 'not signed in'));
	const router = createAppRouter(createMemoryHistory());
	for (const path of ['/q/l/abcdefghjk', '/q/p/abcdefghjk']) {
		await router.push(path);
		expect(router.currentRoute.value.name).toBe('login');
		expect(router.currentRoute.value.query.to).toBe(path);
	}
});
