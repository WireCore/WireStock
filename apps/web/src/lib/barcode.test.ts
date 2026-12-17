import { afterEach, expect, it, vi } from 'vitest';
import { detectBarcode, resetBarcodeCache } from './barcode';

const readBarcodes = vi.hoisted(() =>
	vi.fn(() => Promise.resolve([{ text: '4006381333931' }]))
);
vi.mock('zxing-wasm/reader', () => ({
	readBarcodes,
	prepareZXingModule: prepare,
}));
vi.mock('zxing-wasm/reader/zxing_reader.wasm?url', () => ({
	default: '/x.wasm',
}));

const prepare = vi.hoisted(() => vi.fn());
afterEach(() => {
	vi.unstubAllGlobals();
	resetBarcodeCache();
});

function stubCanvas() {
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
}

it('detectBarcode falls back to zxing when BarcodeDetector is missing', async () => {
	stubCanvas();
	expect(await detectBarcode(new Blob())).toBe('4006381333931');
	expect(await detectBarcode(new Blob())).toBe('4006381333931');
	expect(readBarcodes).toHaveBeenCalled();
	expect(prepare).toHaveBeenCalledTimes(1);
});

it('falls back to zxing when the native detector supports none of the formats', async () => {
	stubCanvas();
	vi.stubGlobal(
		'BarcodeDetector',
		class {
			static getSupportedFormats() {
				return Promise.resolve(['aztec']);
			}
			detect() {
				return Promise.resolve([{ rawValue: 'native' }]);
			}
		}
	);
	expect(await detectBarcode(new Blob())).toBe('4006381333931');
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
	expect(await detectBarcode(new Blob())).toBe('123');
	expect(readBarcodes).not.toHaveBeenCalled();
});
