import { flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { createMemoryHistory } from 'vue-router';
import { expect, it, vi } from 'vitest';
import { i18n } from '../i18n';
import { createAppRouter } from '../router';
import LoginView from './LoginView.vue';

const signInEmail = vi.fn();
const verifyTotp = vi.fn();
vi.mock('../lib/authClient', () => ({
	authClient: {
		getSession: vi.fn(async () => ({ data: null })),
		signIn: { email: (...a: unknown[]) => signInEmail(...a) as unknown },
		twoFactor: {
			verifyTotp: (...a: unknown[]) => verifyTotp(...a) as unknown,
			verifyBackupCode: vi.fn(),
		},
	},
}));

it('asks for the TOTP code when the server requires it', async () => {
	signInEmail.mockResolvedValue({ data: { twoFactorRedirect: true } });
	const router = createAppRouter(createMemoryHistory());
	const wrapper = mount(LoginView, {
		global: { plugins: [createPinia(), router, i18n] },
	});
	await wrapper.find('input[type="email"]').setValue('a@example.org');
	await wrapper.find('input[type="password"]').setValue('secret-password');
	await wrapper.find('form').trigger('submit');
	await flushPromises();

	expect(signInEmail).toHaveBeenCalledWith({
		email: 'a@example.org',
		password: 'secret-password',
	});
	expect(wrapper.find('[data-testid="totp-form"]').exists()).toBe(true);
	expect(wrapper.text()).toContain('Authentication code');
});
