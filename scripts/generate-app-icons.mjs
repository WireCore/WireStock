// Renders the app icons in apps/mobile/assets from the logo in
// assets/wirestock.svg (run in the dev container:
// node scripts/generate-app-icons.mjs).
import { readFileSync } from 'node:fs';
import sharp from 'sharp';

const root = new URL('../', import.meta.url).pathname;
const out = `${root}apps/mobile/assets/`;
const logo = readFileSync(`${root}assets/wirestock.svg`, 'utf8');
// The dark fill of the logo's hexagon; also the adaptive icon's background in app.json.
const DARK = '#0B0E14';

// The logo at `size` px, centred on a transparent square of `canvas` px.
const centred = async (svg, canvas, size) =>
	sharp({
		create: {
			width: canvas,
			height: canvas,
			channels: 4,
			background: { r: 0, g: 0, b: 0, alpha: 0 },
		},
	}).composite([
		{
			input: await sharp(Buffer.from(svg))
				.resize(size, size)
				.png()
				.toBuffer(),
			gravity: 'centre',
		},
	]);

// iOS wants an opaque square: the logo on its own dark colour.
await (
	await centred(logo, 1024, 1024)
)
	.flatten({ background: DARK })
	.png()
	.toFile(`${out}icon.png`);
// Android adaptive foreground: inside the central 66 % safe zone.
await (await centred(logo, 1024, 640)).png().toFile(`${out}adaptive-icon.png`);
await (await centred(logo, 1024, 1024)).png().toFile(`${out}splash-icon.png`);
// Android notification icon: only the orange lines, white on transparent.
const lines = logo
	.replace(/<polygon[^>]*fill="#0B0E14"[^>]*><\/polygon>/, '')
	.replace(' filter="url(#g)"', '')
	.replace('stroke="#FF6B3D"', 'stroke="#FFFFFF"');
await (
	await centred(lines, 96, 96)
)
	.png()
	.toFile(`${out}notification-icon.png`);
