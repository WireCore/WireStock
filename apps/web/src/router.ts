import {
	createRouter,
	createWebHistory,
	type RouteLocationNormalized,
	type RouterHistory,
} from 'vue-router';
import { gql, setAuthErrorHandler } from './lib/graphql';
import { meDocument } from './lib/me';
import { resetUserState } from './lib/userState';
import { useSessionStore } from './stores/session';

export function createAppRouter(history: RouterHistory = createWebHistory()) {
	const router = createRouter({
		history,
		routes: [
			{
				path: '/setup',
				name: 'setup',
				meta: { guest: true },
				component: () => import('./views/SetupView.vue'),
			},
			{
				path: '/login',
				name: 'login',
				meta: { guest: true },
				component: () => import('./views/LoginView.vue'),
			},
			{
				path: '/register',
				name: 'register',
				meta: { guest: true },
				component: () => import('./views/RegisterView.vue'),
			},
			{
				// Reachable signed in or out, the link comes by mail.
				path: '/reset-password',
				name: 'reset-password',
				meta: { public: true },
				component: () => import('./views/ResetPasswordView.vue'),
			},
			{
				path: '/forgot-password',
				name: 'forgot-password',
				meta: { public: true },
				component: () => import('./views/ForgotPasswordView.vue'),
			},
			{
				path: '/two-factor-setup',
				name: 'two-factor-setup',
				component: () => import('./views/TwoFactorSetupView.vue'),
			},
			{
				// A chat client asks for access; signed out it comes back after
				// the login.
				path: '/connect-chat',
				name: 'connect-chat',
				component: () => import('./views/ConnectChatView.vue'),
			},
			{
				path: '/',
				component: () => import('./components/AppShell.vue'),
				children: [
					{
						path: '',
						name: 'home',
						component: () => import('./views/SpacesView.vue'),
					},
					{
						path: 'spaces/:id',
						component: () =>
							import('./views/space/SpaceLayout.vue'),
						children: [
							{
								path: '',
								name: 'space',
								component: () =>
									import('./views/space/StockTab.vue'),
								// Links before the location page used `?location=`; an empty one means all.
								beforeEnter: (to) =>
									typeof to.query.location === 'string' &&
									to.query.location
										? {
												name: 'space-location',
												params: {
													id: to.params.id,
													locationId:
														to.query.location,
												},
											}
										: true,
							},
							{
								path: 'shopping',
								name: 'space-shopping',
								component: () =>
									import('./views/space/ShoppingTab.vue'),
							},
							{
								path: 'orders',
								name: 'space-orders',
								component: () =>
									import('./views/space/OrdersTab.vue'),
							},
							{
								path: 'orders/new',
								name: 'space-order-new',
								component: () =>
									import('./views/space/NewOrderView.vue'),
							},
							{
								path: 'orders/suppliers',
								name: 'space-suppliers',
								component: () =>
									import('./views/space/SuppliersTab.vue'),
							},
							{
								path: 'orders/:orderId',
								name: 'space-order',
								component: () =>
									import('./views/space/OrderView.vue'),
							},
							{
								path: 'projects',
								name: 'space-projects',
								component: () =>
									import('./views/space/ProjectsTab.vue'),
							},
							{
								path: 'projects/:projectId',
								name: 'space-project',
								component: () =>
									import('./views/space/ProjectView.vue'),
							},
							{
								path: 'value',
								name: 'space-value',
								component: () =>
									import('./views/space/ValueTab.vue'),
							},
							{
								path: 'orders/:orderId/receive',
								name: 'space-receive',
								component: () =>
									import('./views/space/ReceiveView.vue'),
							},
							{
								path: 'history',
								name: 'space-history',
								component: () =>
									import('./views/space/HistoryTab.vue'),
							},
							{
								path: 'counts',
								name: 'space-counts',
								component: () =>
									import('./views/space/CountsTab.vue'),
							},
							{
								path: 'counts/:countId',
								name: 'space-count',
								component: () =>
									import('./views/space/CountView.vue'),
							},
							{
								path: 'batches',
								name: 'space-batches',
								component: () =>
									import('./views/space/BatchesTab.vue'),
							},
							{
								path: 'batches/:lotId',
								name: 'space-batch',
								component: () =>
									import('./views/space/BatchView.vue'),
							},
							{
								// `?view=persons`: by who has them.
								path: 'assignments',
								name: 'space-assignments',
								component: () =>
									import('./views/space/AssignmentsTab.vue'),
							},
							{
								path: 'devices/:lotId',
								name: 'space-device',
								component: () =>
									import('./views/space/DeviceView.vue'),
							},
							{
								path: 'import',
								name: 'space-import',
								component: () =>
									import('./views/space/ImportTab.vue'),
							},
							{
								path: 'labels',
								name: 'space-labels',
								component: () =>
									import('./views/space/LabelsTab.vue'),
							},
							{
								path: 'catalog',
								name: 'catalog',
								// `?product=` opens one, e.g. from its label,
								// `&view=serials` with its serial numbers.
								props: (to) => ({
									productId: to.query.product,
									view: to.query.view,
								}),
								component: () =>
									import('./views/CatalogView.vue'),
							},
							{
								path: 'members',
								name: 'space-members',
								component: () =>
									import('./views/SpaceMembersView.vue'),
							},
							{
								path: 'settings',
								name: 'space-settings',
								component: () =>
									import('./views/SpaceSettingsView.vue'),
							},
							{
								path: 'locations/:locationId',
								name: 'space-location',
								component: () =>
									import('./views/space/LocationView.vue'),
							},
						],
					},
					{
						// Of the catalog, so without the tabs of the space.
						path: 'spaces/:id/fields',
						name: 'space-fields',
						component: () => import('./views/FieldsView.vue'),
					},
					{
						path: 'settings',
						name: 'settings',
						component: () => import('./views/SettingsView.vue'),
					},
					{
						path: 'orgs',
						name: 'orgs',
						component: () => import('./views/OrgsView.vue'),
					},
					{
						path: 'orgs/:id',
						name: 'org',
						component: () => import('./views/OrgView.vue'),
					},
					{
						// The app's connect link; signed out it comes back after the login.
						path: 'connect-mobile',
						name: 'connect-mobile',
						component: () =>
							import('./views/ConnectMobileView.vue'),
					},
					{
						// The QR code of a printed label.
						path: 'q/:kind(l|p)/:code',
						name: 'label',
						component: () => import('./views/LabelView.vue'),
					},
					{
						path: 'org-invite/:id',
						name: 'org-invite',
						component: () => import('./views/OrgInviteView.vue'),
					},
					{
						// Guarded on `me.isInstanceAdmin` below.
						path: 'admin',
						name: 'admin',
						meta: { admin: true },
						component: () => import('./views/AdminView.vue'),
					},
				],
			},
			{ path: '/:rest(.*)*', redirect: '/' },
		],
	});

	// `A-AUTH` and `A-2FA` from the GraphQL API mid-use.
	setAuthErrorHandler((code) => {
		useSessionStore().expire(code);
		if (code === 'A-AUTH') resetUserState();
		void router.push(
			code === 'A-AUTH'
				? {
						name: 'login',
						query: { to: router.currentRoute.value.fullPath },
					}
				: { name: 'two-factor-setup' }
		);
	});

	router.beforeEach(async (to) => check(to));

	async function check(to: RouteLocationNormalized) {
		const session = useSessionStore();
		if (!session.loaded) await session.load();

		// WireCloud owns accounts: no setup, sign-up, reset or 2FA here.
		if (
			session.wirecloud &&
			[
				'setup',
				'register',
				'reset-password',
				'forgot-password',
				'two-factor-setup',
			].includes(String(to.name))
		)
			return { name: 'login' };
		if (session.instance?.registration === 'first' && !session.wirecloud)
			return to.name === 'setup' ? true : { name: 'setup' };
		if (to.name === 'setup') return { name: 'login' };
		if (to.meta.public) return true;
		// The org invitation link: register, or sign in from there to accept.
		if (session.status === 'anonymous' && to.name === 'org-invite')
			return {
				name: 'register',
				query: { invite: String(to.params.id) },
			};
		if (session.status === 'anonymous')
			return to.meta.guest
				? true
				: { name: 'login', query: { to: to.fullPath } };
		// Signed in, but the instance requires a second factor.
		if (session.status === 'needs2fa' && !session.wirecloud)
			return to.name === 'two-factor-setup'
				? true
				: {
						name: 'two-factor-setup',
						query: to.name === 'login' ? {} : { to: to.fullPath },
					};
		if (to.meta.admin) {
			const { me } = await gql(meDocument, undefined, { silent: true });
			if (!me.isInstanceAdmin) return { name: 'home' };
		}
		return to.meta.guest ? { name: 'home' } : true;
	}

	return router;
}
