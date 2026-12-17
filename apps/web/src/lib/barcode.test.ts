import { afterEach, expect, it, vi } from 'vitest';

const readBarcodes = vi.hoisted(() =>
	vi.fn(() => Promise.resolve([{ text: '4006381333931' }]))
);
vi.mock('zxing-wasm/reader', () => ({
	readBarcodes,
	prepareZXingModule: vi.fn(),
}));
vi.mock('zxing-wasm/reader/zxing_reader.wasm?url', () => ({
	default: '/x.wasm',
}));

afterEach(() => vi.unstubAllGlobals());

it('detectBarcode falls back to zxing when BarcodeDetector is missing', async () => {
	const context = {
		drawImage: vi.fn(),
		getImageData: vi.fn(() => ({ width: 1, height: 1 })),
	};
	vi.stubGlobal('createImageBitmap', () =>
		Promise.resolve({ width: 1, height: 1, close: vi.fn() })
	);
	vi.stubGlobal(
		'OffscreenCanvas',
		class {
			getContext() {
				return context;
			}
		}
	);
	const { detectBarcode } = await import('./barcode');
	expect(await detectBarcode(new Blob())).toBe('4006381333931');
	expect(readBarcodes).toHaveBeenCalled();
});

it('detectBarcode prefers the native BarcodeDetector', async () => {
	vi.stubGlobal(
		'BarcodeDetector',
		class {
			detect() {
				return Promise.resolve([{ rawValue: '123' }]);
			}
		}
	);
	readBarcodes.mockClear();
	const { detectBarcode } = await import('./barcode');
	expect(await detectBarcode(new Blob())).toBe('123');
	expect(readBarcodes).not.toHaveBeenCalled();
});
