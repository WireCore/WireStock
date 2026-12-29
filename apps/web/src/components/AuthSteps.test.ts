import { flushPromises, mount } from '@vue/test-utils';
import { h } from 'vue';
import { createPinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';
import { CopyButton } from '@wirecore/wirelayer-vue';
import { expect, it, vi } from 'vitest';
import { i18n } from '../i18n';
import ResetPasswordView from '../views/ResetPasswordView.vue';
import TwoFactorSetupView from '../views/TwoFactorSetupView.vue';
import AuthLayout from './AuthLayout.vue';
import TotpStep from './TotpStep.vue';

vi.mock('qrcode', () => ({
	default: { toDataURL: async () => 'data:image/png;base64,AA==' },
}));
const verifyBackupCode = vi.fn();
const enable = vi.fn();
vi.mock('../lib/authClient', () => ({
	authClient: {
		twoFactor: {
			enable: (...a: unknown[]) => enable(...a) as unknown,
			verifyBackupCode: (...a: unknown[]) =>
				verifyBackupCode(...a) as unknown,
		},
	},
}));

const t = (key: string) => i18n.global.t(key);

it('the backup-code step swaps the heading and shows the error under the field', async () => {
	verifyBackupCode.mockResolvedValue({ error: { status: 400 } });
	const wrapper = mount(AuthLayout, {
		props: { title: 'Sign in', subtitle: 'Welcome' },
		slots: { default: () => h(TotpStep) },
		global: { plugins: [i18n] },
	});
	await flushPromises();
	expect(wrapper.find('h1').text()).toBe(t('twoFactor.stepTitle'));
	await wrapper
		.findAll('button')
		.find((b) => b.text() === t('twoFactor.useBackup'))!
		.trigger('click');
	expect(wrapper.text()).toContain(t('twoFactor.backupSubtitle'));
	await wrapper.find('input').setValue('4kd2-9xqn');
	await wrapper.find('form').trigger('submit');
	await flushPromises();
	expect(wrapper.text()).toContain(t('twoFactor.invalidCode'));
	expect(wrapper.find('input').attributes('aria-invalid')).toBe('true');
});

it('the reset mismatch sits under the second password', async () => {
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [{ path: '/reset-password', component: ResetPasswordView }],
	});
	await router.push('/reset-password?token=x');
	const wrapper = mount(ResetPasswordView, {
		global: { plugins: [createPinia(), router, i18n] },
	});
	const inputs = wrapper.findAll('input[type="password"]');
	await inputs[0]!.setValue('one-password');
	await inputs[1]!.setValue('another-one');
	await wrapper.find('form').trigger('submit');
	expect(wrapper.text()).toContain(t('reset.mismatch'));
	expect(inputs[1]!.attributes('aria-invalid')).toBe('true');
});

it('2FA setup keeps the password step first', async () => {
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [{ path: '/', component: TwoFactorSetupView }],
	});
	await router.push('/');
	const wrapper = mount(TwoFactorSetupView, {
		global: { plugins: [createPinia(), router, i18n] },
	});
	expect(wrapper.text()).toContain(t('twoFactorSetup.password'));
	expect(
		wrapper.find('input[autocomplete="current-password"]').exists()
	).toBe(true);
});

it('2FA setup unlocks confirm once the codes are marked as saved', async () => {
	enable.mockResolvedValue({
		data: {
			totpURI: 'otpauth://totp/x?secret=ABC',
			backupCodes: ['aaaa-bbbb'],
		},
	});
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [{ path: '/', component: TwoFactorSetupView }],
	});
	await router.push('/');
	const wrapper = mount(TwoFactorSetupView, {
		global: { plugins: [createPinia(), router, i18n] },
	});
	await wrapper.find('input[type="password"]').setValue('pw-pw-pw-pw');
	await wrapper.find('form').trigger('submit');
	await flushPromises();
	const confirm = () => wrapper.find('button[type="submit"]');
	expect(wrapper.text()).toContain('aaaa-bbbb');
	expect(confirm().attributes('disabled')).toBeDefined();
	await wrapper.find('input[type="checkbox"]').trigger('click');
	expect(confirm().attributes('disabled')).toBeUndefined();
});

it('the backup codes can be copied and downloaded, one per line', async () => {
	enable.mockResolvedValue({
		data: {
			totpURI: 'otpauth://totp/x?secret=ABC',
			backupCodes: ['aaaa-bbbb', 'cccc-dddd'],
		},
	});
	let file: { name: string; href: string } | undefined;
	const click = vi
		.spyOn(HTMLAnchorElement.prototype, 'click')
		.mockImplementation(function (this: HTMLAnchorElement) {
			file = { name: this.download, href: this.href };
		});
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [{ path: '/', component: TwoFactorSetupView }],
	});
	await router.push('/');
	const wrapper = mount(TwoFactorSetupView, {
		global: { plugins: [createPinia(), router, i18n] },
	});
	await wrapper.find('input[type="password"]').setValue('pw-pw-pw-pw');
	await wrapper.find('form').trigger('submit');
	await flushPromises();
	expect(wrapper.findComponent(CopyButton).props('value')).toBe(
		'aaaa-bbbb\ncccc-dddd'
	);
	await wrapper
		.findAll('button')
		.find((b) => b.text() === t('twoFactorSetup.download'))!
		.trigger('click');
	expect(file!.name).toBe('wirestock-backup-codes.txt');
	expect(decodeURIComponent(file!.href.split(',')[1]!)).toBe(
		'aaaa-bbbb\ncccc-dddd\n'
	);
	click.mockRestore();
});
