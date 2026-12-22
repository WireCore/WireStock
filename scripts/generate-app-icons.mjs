// Draws the plain "WS" mark into apps/mobile/assets (run in the dev container:
// node scripts/generate-app-icons.mjs). Brand blue is the WireLayer primary.
import sharp from 'sharp';

const out = new URL('../apps/mobile/assets/', import.meta.url).pathname;
const BLUE = '#1D5BBF';

// A plain polyline "W" + "S" built from strokes, so no font is needed.
const mark = (stroke, size, scale) => {
	const s = scale;
	const w = `M${-0.46 * s} ${-0.26 * s} L${-0.36 * s} ${0.26 * s} L${-0.24 * s} ${-0.08 * s} L${-0.12 * s} ${0.26 * s} L${-0.02 * s} ${-0.26 * s}`;
	const sx = (x) => x * s;
	const sy = (y) => y * s;
	const sPath = `M${sx(0.46)} ${sy(-0.2)} C${sx(0.3)} ${sy(-0.32)} ${sx(0.14)} ${sy(-0.2)} ${sx(0.16)} ${sy(-0.1)} C${sx(0.18)} ${sy(0.02)} ${sx(0.46)} ${sy(0.0)} ${sx(0.46)} ${sy(0.14)} C${sx(0.46)} ${sy(0.3)} ${sx(0.26)} ${sy(0.34)} ${sx(0.12)} ${sy(0.22)}`;
	return `<g transform="translate(${size / 2} ${size / 2})" fill="none" stroke="${stroke}" stroke-width="${0.075 * s}" stroke-linecap="round" stroke-linejoin="round"><path d="${w}"/><path d="${sPath}"/></g>`;
};
const svg = (size, body) =>
	Buffer.from(
		`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${body}</svg>`
	);
const png = (name, buf) =>
	sharp(buf)
		.png()
		.toFile(out + name);

await png(
	'icon.png',
	svg(
		1024,
		`<rect width="1024" height="1024" fill="${BLUE}"/>${mark('#fff', 1024, 640)}`
	)
);
// Adaptive foreground: mark inside the central 66% safe zone, background colour set in app.json.
await png('adaptive-icon.png', svg(1024, mark('#fff', 1024, 560)));
await png('splash-icon.png', svg(1024, mark(BLUE, 1024, 800)));
// Android notification icon: white on transparent.
await png('notification-icon.png', svg(96, mark('#fff', 96, 72)));
