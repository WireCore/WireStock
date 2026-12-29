import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory } from 'vue-router';
import { beforeEach, expect, it, vi } from 'vitest';
import { i18n } from '../i18n';
import { createAppRouter } from '../router';
import { useSessionStore } from '../stores/session';
import ForgotPasswordView from './ForgotPasswordView.vue';
import LoginView from './LoginView.vue';

const requestPasswordReset = vi.fn();
vi.mock('../lib/authClient', () => ({
	authClient: {
		getSession: vi.fn(async () => ({ data: null })),
		requestPasswordReset: (...a: unknown[]) =>
			requestPasswordReset(...a) as unknown,
	},
}));

const t = (key: string) => i18n.global.t(key);

beforeEach(() => requestPasswordReset.mockReset());

async function mountView(
	view: typeof ForgotPasswordView,
	smtp: boolean,
	wirecloud = false
) {
	const pinia = createPinia();
	setActivePinia(pinia);
	const session = useSessionStore();
	session.instance = {
		registration: 'invite',
		smtp,
		require2fa: false,
		locale: 'en',
		...(wirecloud && { authMode: 'wirecloud' as const }),
	};
	session.loaded = true;
	const router = createAppRouter(createMemoryHistory());
	await router.push('/forgot-password');
	const wrapper = mount(view, {
		global: { plugins: [pinia, router, i18n] },
	});
	await flushPromises();
	return { wrapper, router };
}

async function ask(wrapper: Awaited<ReturnType<typeof mountView>>['wrapper']) {
	await wrapper.find('input[type="email"]').setValue('a@example.org');
	await wrapper.find('form').trigger('submit');
	await flushPromises();
}

it('asks for the link; a refusal reads the same as success', async () => {
	for (const answer of [
		{ data: { status: true }, error: null },
		{ data: null, error: { status: 400 } },
	]) {
		requestPasswordReset.mockResolvedValueOnce(answer);
		const { wrapper } = await mountView(ForgotPasswordView, true);
		await ask(wrapper);
		expect(wrapper.text()).toContain(t('forgot.sent'));
		expect(wrapper.find('form').exists()).toBe(false);
	}
	expect(requestPasswordReset).toHaveBeenCalledWith({
		email: 'a@example.org',
	});
});

it('says when there were too many attempts', async () => {
	requestPasswordReset.mockResolvedValue({ error: { status: 429 } });
	const { wrapper } = await mountView(ForgotPasswordView, true);
	await ask(wrapper);
	expect(wrapper.text()).toContain(t('errors.RATE_LIMIT'));
	expect(wrapper.text()).not.toContain(t('forgot.sent'));
});

it('without SMTP it says to ask the administrator, and login has no link', async () => {
	const { wrapper } = await mountView(ForgotPasswordView, false);
	expect(wrapper.text()).toContain(t('forgot.noMail'));
	expect(wrapper.find('form').exists()).toBe(false);
	const login = await mountView(LoginView, false);
	expect(login.wrapper.text()).not.toContain(t('auth.forgotPassword'));
});

it('the login links to it with SMTP', async () => {
	const { wrapper } = await mountView(LoginView, true);
	const link = wrapper
		.findAll('a')
		.find((a) => a.text() === t('auth.forgotPassword'));
	expect(link!.attributes('href')).toBe('/forgot-password');
});

it('WireCloud: the page leads to the login', async () => {
	const { router } = await mountView(ForgotPasswordView, true, true);
	expect(router.currentRoute.value.name).toBe('login');
});

it('a server error is not reported as sent, and success takes the focus', async () => {
	requestPasswordReset.mockResolvedValueOnce({ error: { status: 500 } });
	const failed = await mountView(ForgotPasswordView, true);
	await ask(failed.wrapper);
	expect(failed.wrapper.text()).toContain(t('errors.generic'));
	expect(failed.wrapper.text()).not.toContain(t('forgot.sent'));

	requestPasswordReset.mockResolvedValueOnce({ error: null });
	const { wrapper } = await mountView(ForgotPasswordView, true);
	const element = wrapper.element as HTMLElement;
	document.body.appendChild(element);
	await ask(wrapper);
	expect(document.activeElement?.textContent).toContain(t('forgot.sent'));
	element.remove();
});
