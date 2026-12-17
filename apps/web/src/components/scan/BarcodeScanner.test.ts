import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { i18n } from '../../i18n';
import BarcodeScanner from './BarcodeScanner.vue';

const detect = vi.hoisted(() => vi.fn());
vi.mock('../../lib/barcode', () => ({ detectBarcode: detect }));

const stop = vi.fn();
beforeEach(() => {
	vi.useFakeTimers();
	stop.mockClear();
	detect.mockReset();
	Object.defineProperty(navigator, 'mediaDevices', {
		configurable: true,
		value: {
			getUserMedia: vi.fn(() =>
				Promise.resolve({ getTracks: () => [{ stop }] })
			),
		},
	});
});
afterEach(() => vi.useRealTimers());

it('scanner emits each code once and stops the camera on close', async () => {
	detect.mockResolvedValue('4006381333931');
	const wrapper = mount(BarcodeScanner, { global: { plugins: [i18n] } });
	await flushPromises();
	await vi.advanceTimersByTimeAsync(700);
	expect(wrapper.emitted('detected')).toEqual([['4006381333931']]);
	await wrapper.find('[data-testid="scan-close"]').trigger('click');
	expect(stop).toHaveBeenCalled();
	expect(wrapper.emitted('close')).toHaveLength(1);
});

it('falls back to a text input when the camera is denied', async () => {
	(
		navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>
	).mockRejectedValue(new Error('denied'));
	const wrapper = mount(BarcodeScanner, { global: { plugins: [i18n] } });
	await flushPromises();
	await wrapper.find('[data-testid="scan-manual"]').setValue('123');
	await wrapper.find('form').trigger('submit');
	expect(wrapper.emitted('detected')).toEqual([['123']]);
});

it('closing while the camera permission is pending stops the camera when it arrives', async () => {
	let grant!: (s: unknown) => void;
	(
		navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>
	).mockReturnValue(new Promise((resolve) => (grant = resolve)));
	const wrapper = mount(BarcodeScanner, { global: { plugins: [i18n] } });
	await wrapper.find('[data-testid="scan-close"]').trigger('click');
	grant({ getTracks: () => [{ stop }] });
	await flushPromises();
	await vi.advanceTimersByTimeAsync(700);
	expect(stop).toHaveBeenCalled();
	expect(detect).not.toHaveBeenCalled();
});
