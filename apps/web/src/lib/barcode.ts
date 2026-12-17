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
type DetectorClass = new (options: { formats: readonly string[] }) => Detector;

/// The text of the first barcode in `source`, or null. The native
/// `BarcodeDetector` is preferred; `zxing-wasm` is loaded lazily as fallback.
export async function detectBarcode(
	source: ImageBitmapSource
): Promise<string | null> {
	const Native = (globalThis as { BarcodeDetector?: DetectorClass })
		.BarcodeDetector;
	if (Native) {
		const [hit] = await new Native({ formats: FORMATS }).detect(source);
		return hit?.rawValue ?? null;
	}
	const [{ readBarcodes, prepareZXingModule }, wasm] = await Promise.all([
		import('zxing-wasm/reader'),
		import('zxing-wasm/reader/zxing_reader.wasm?url'),
	]);
	// Serve the wasm file ourselves instead of the CDN default.
	prepareZXingModule({
		overrides: { locateFile: () => wasm.default },
		fireImmediately: false,
	});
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
