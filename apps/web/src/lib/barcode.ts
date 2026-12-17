const FORMATS = [
	'ean_13',
	'ean_8',
	'upc_a',
	'upc_e',
	'code_128',
	'qr_code',
] as const;

type Detector = {
	detect(source: ImageBitmapSource): Promise<{ rawValue: string }[]>;
};
type DetectorClass = {
	new (options: { formats: string[] }): Detector;
	getSupportedFormats?(): Promise<string[]>;
};

// The native detector for the supported wanted formats; null when there is
// none (missing, no wanted format, or construction fails): zxing takes over.
let native: Promise<Detector | null> | undefined;
function nativeDetector(): Promise<Detector | null> {
	native ??= (async () => {
		const Native = (globalThis as { BarcodeDetector?: DetectorClass })
			.BarcodeDetector;
		if (!Native) return null;
		try {
			const supported = (await Native.getSupportedFormats?.()) ?? [
				...FORMATS,
			];
			const formats = FORMATS.filter((f) => supported.includes(f));
			return formats.length ? new Native({ formats }) : null;
		} catch {
			return null;
		}
	})();
	return native;
}

// Loads zxing-wasm once, lazily.
let zxing: Promise<typeof import('zxing-wasm/reader')> | undefined;
function loadZxing() {
	zxing ??= (async () => {
		const [reader, wasm] = await Promise.all([
			import('zxing-wasm/reader'),
			import('zxing-wasm/reader/zxing_reader.wasm?url'),
		]);
		// Serve the wasm file ourselves instead of the CDN default.
		reader.prepareZXingModule({
			overrides: { locateFile: () => wasm.default },
			fireImmediately: false,
		});
		return reader;
	})();
	return zxing;
}

/// Forgets the cached detectors (tests).
export function resetBarcodeCache(): void {
	native = undefined;
	zxing = undefined;
}

/// The text of the first barcode in `source`, or null. The native
/// `BarcodeDetector` is preferred; `zxing-wasm` is loaded lazily as fallback.
export async function detectBarcode(
	source: ImageBitmapSource
): Promise<string | null> {
	const detector = await nativeDetector();
	if (detector) {
		const [hit] = await detector.detect(source);
		return hit?.rawValue ?? null;
	}
	const { readBarcodes } = await loadZxing();
	const bitmap = await createImageBitmap(source);
	const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
	const context = canvas.getContext('2d')!;
	context.drawImage(bitmap, 0, 0);
	bitmap.close();
	const [hit] = await readBarcodes(
		context.getImageData(0, 0, canvas.width, canvas.height),
		{
			formats: ['EAN-13', 'EAN-8', 'UPC-A', 'UPC-E', 'Code128', 'QRCode'],
			maxNumberOfSymbols: 1,
		}
	);
	return hit?.text ?? null;
}
