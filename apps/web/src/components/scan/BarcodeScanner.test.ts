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

it('scanner emits each code once and stops the camera when it goes away', async () => {
	detect.mockResolvedValue('4006381333931');
	const wrapper = mount(BarcodeScanner, { global: { plugins: [i18n] } });
	await flushPromises();
	await vi.advanceTimersByTimeAsync(700);
	expect(wrapper.emitted('detected')).toEqual([['4006381333931']]);
	expect(wrapper.find('video').attributes('aria-label')).toBe('Camera image');
	wrapper.unmount();
	expect(stop).toHaveBeenCalled();
});

it('without a camera it says so instead of the picture', async () => {
	(
		navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>
	).mockRejectedValue(new Error('denied'));
	const wrapper = mount(BarcodeScanner, { global: { plugins: [i18n] } });
	await flushPromises();
	expect(wrapper.find('video').exists()).toBe(false);
	expect(wrapper.get('[data-testid="scan-no-camera"]').text()).toBe(
		'Camera not availableType the code instead.'
	);
});

it('going away while the camera permission is pending stops the camera when it arrives', async () => {
	let grant!: (s: unknown) => void;
	(
		navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>
	).mockReturnValue(new Promise((resolve) => (grant = resolve)));
	const wrapper = mount(BarcodeScanner, { global: { plugins: [i18n] } });
	wrapper.unmount();
	grant({ getTracks: () => [{ stop }] });
	await flushPromises();
	await vi.advanceTimersByTimeAsync(700);
	expect(stop).toHaveBeenCalled();
	expect(detect).not.toHaveBeenCalled();
});
