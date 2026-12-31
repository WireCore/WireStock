import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import * as mupdf from 'mupdf';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';
import prisma from '../src/database.js';
import { env } from '../src/lib/env.js';
import { newPdf, textWidth, wrapText } from '../src/lib/pdf.js';
import { buildServer } from '../src/server.js';
import { labelsPdf } from '../src/services/LabelService.js';
import { resetDb } from './helpers/db.js';
import { signUpAndSignIn } from './helpers/session.js';

const app = buildServer();
beforeEach(resetDb);
beforeAll(() => {
	const wasm = createRequire(import.meta.url).resolve(
		'zxing-wasm/reader/zxing_reader.wasm'
	);
	prepareZXingModule({
		overrides: { wasmBinary: new Uint8Array(readFileSync(wasm)).buffer },
	});
});

type Auth = { token: string; userId: string };
type Label = { id: string; name: string; detail: string; url: string };
type Target = {
	kind: string;
	location: { id: string; name: string } | null;
	product: { id: string; name: string } | null;
	spaces: { id: string }[];
};
type Res = {
	data?: { labels?: Label[]; labelTarget?: Target } | null;
	errors?: {
		message: string;
		extensions: { code: string; reason?: string };
	}[];
};

async function gql(auth: Auth | null, query: string, variables: object) {
	const res = await app.inject({
		method: 'POST',
		url: '/graphql',
		headers: auth ? { authorization: `Bearer ${auth.token}` } : {},
		payload: { query, variables },
	});
	return res.json<Res>();
}
const LABELS = `mutation ($spaceId: ID!, $kind: LabelKind!, $ids: [ID!]!, $first: Int) {
	labels(spaceId: $spaceId, kind: $kind, ids: $ids, first: $first) { id name detail url }
}`;
const TARGET = `query ($kind: LabelKind!, $code: String!) { labelTarget(kind: $kind, code: $code) {
	kind location { id name } product { id name } spaces { id myRole }
} }`;
const labels = (auth: Auth | null, variables: object) =>
	gql(auth, LABELS, variables);
const target = (auth: Auth | null, kind: string, code: string) =>
	gql(auth, TARGET, { kind, code });
const codeOf = (label?: Label) => label!.url.split('/').at(-1)!;
const pdf = (auth: Auth | null, spaceId: string, payload: object) =>
	app.inject({
		method: 'POST',
		url: `/api/v1/spaces/${spaceId}/labels.pdf`,
		headers: auth ? { authorization: `Bearer ${auth.token}` } : {},
		payload,
	});
const openPdf = (data: Buffer) =>
	mupdf.Document.openDocument(data, 'application/pdf');
const textOf = (doc: mupdf.Document, page = 0) =>
	doc.loadPage(page).toStructuredText('').asText();
/// The QR codes of a page, rendered as a printer would and decoded.
async function decode(doc: mupdf.Document, page = 0) {
	const png = doc
		.loadPage(page)
		.toPixmap(
			mupdf.Matrix.scale(3, 3),
			mupdf.ColorSpace.DeviceRGB,
			false,
			true
		)
		.asPNG();
	const found = await readBarcodes(png, { formats: ['QRCode'] });
	return found.map((r) => r.text).sort();
}

/// The lines of a page as the eye sees them: letters from left to right.
function seen(doc: mupdf.Document, page = 0): string[] {
	const lines = new Map<number, { x: number; char: string }[]>();
	doc.loadPage(page)
		.toStructuredText('')
		.walk({
			onChar(char, [x, y]) {
				const line = lines.get(Math.round(y)) ?? [];
				lines.set(Math.round(y), [...line, { x, char }]);
			},
		});
	return [...lines]
		.sort(([a], [b]) => a - b)
		.map(([, line]) =>
			line
				.sort((a, b) => a.x - b.x)
				.map((l) => l.char)
				.join('')
				.replace(/ +/g, ' ')
		);
}

const space = (ownerUserId: string, name: string) =>
	prisma.space.create({
		data: { ownerUserId, name, mode: 'household', modules: [] },
	});
const place = (spaceId: string, name: string, parentId?: string) =>
	prisma.location.create({
		data: { spaceId, name, parentId, type: 'shelf' },
	});
const product = (ownerUserId: string, name: string, data: object = {}) =>
	prisma.product.create({
		data: { ownerUserId, name, searchText: name, ...data },
	});
const grant = (spaceId: string, userId: string, role: 'viewer' | 'member') =>
	prisma.spaceGrant.create({ data: { spaceId, userId, role } });

async function setup() {
	const owner = await signUpAndSignIn(app, { email: 'owner@example.com' });
	const other = await signUpAndSignIn(app, { email: 'other@example.com' });
	const home = await space(owner.userId, 'Home');
	const hall = await place(home.id, 'Hall');
	const shelf2 = await place(home.id, 'Shelf 2', hall.id);
	const shelf1 = await place(home.id, 'Shelf 1', hall.id);
	const attic = await place(home.id, 'Attic');
	return { owner, other, home, hall, shelf1, shelf2, attic };
}

describe('codes', () => {
	it('are made once, in tree order, and never change', async () => {
		const s = await setup();
		const args = {
			spaceId: s.home.id,
			kind: 'location',
			ids: [s.shelf2.id, s.attic.id, s.shelf1.id, s.hall.id, s.hall.id],
		};
		const first = (await labels(s.owner, args)).data!.labels!;
		expect(first.map((l) => [l.name, l.detail])).toEqual([
			['Attic', 'Home'],
			['Hall', 'Home'],
			['Shelf 1', 'Hall'],
			['Shelf 2', 'Hall'],
		]);
		for (const label of first)
			expect(label.url.replace(env.PUBLIC_URL, '')).toMatch(
				/^\/q\/l\/[2-9a-hjkmnp-z]{10}$/
			);
		expect(new Set(first.map(codeOf)).size).toBe(4);
		expect((await labels(s.owner, args)).data!.labels).toEqual(first);
		// Nobody's open form conflicts with it.
		const after = await prisma.location.findMany();
		expect(after.map((l) => l.revision)).toEqual([1, 1, 1, 1]);
	});

	it('first limits the answer and what gets a code', async () => {
		const s = await setup();
		const ids = [s.hall.id, s.shelf1.id, s.shelf2.id];
		const args = { spaceId: s.home.id, kind: 'location', ids, first: 1 };
		const { data } = await labels(s.owner, args);
		expect(data!.labels!.map((l) => l.name)).toEqual(['Hall']);
		expect(
			await prisma.location.count({ where: { code: { not: null } } })
		).toBe(1);
	});

	it('two first prints at once give the same codes', async () => {
		const s = await setup();
		const cellar = await space(s.owner.userId, 'Cellar');
		const milk = await product(s.owner.userId, 'Milk');
		const at = (spaceId: string, kind: string, ids: string[]) =>
			labels(s.owner, { spaceId, kind, ids });
		const places = [s.hall.id, s.shelf1.id, s.shelf2.id, s.attic.id];
		const all = await Promise.all([
			...Array.from({ length: 5 }, () =>
				at(s.home.id, 'location', places)
			),
			// A product is shared by the spaces of its owner.
			...[s.home.id, cellar.id, s.home.id, cellar.id].map((id) =>
				at(id, 'product', [milk.id])
			),
		]);
		const texts = all.map((r) => JSON.stringify(r.data?.labels));
		expect(texts[0]).toContain('/q/l/');
		expect(new Set(texts.slice(0, 5)).size).toBe(1);
		expect(texts[5]).toContain('/q/p/');
		expect(new Set(texts.slice(5)).size).toBe(1);
	});
});

describe('who may print', () => {
	it('viewer, member and manager may; strangers and signed out may not', async () => {
		const s = await setup();
		const viewer = await signUpAndSignIn(app, { email: 'v@example.com' });
		const member = await signUpAndSignIn(app, { email: 'm@example.com' });
		await grant(s.home.id, viewer.userId, 'viewer');
		await grant(s.home.id, member.userId, 'member');
		const args = { kind: 'location', ids: [s.hall.id] };
		for (const [auth, status, code] of [
			[viewer, 200, undefined],
			[member, 200, undefined],
			[s.owner, 200, undefined],
			[s.other, 404, 'NOT_FOUND'],
			[null, 401, 'A-AUTH'],
		] as const) {
			const res = await pdf(auth, s.home.id, { ...args, format: 'a4' });
			expect(res.statusCode).toBe(status);
			const { errors } = await labels(auth, {
				...args,
				spaceId: s.home.id,
			});
			expect(errors?.[0]?.extensions.code).toBe(code);
		}
	});

	it('ids of other spaces and catalogs, hidden and deleted ones are unknown', async () => {
		const s = await setup();
		const cellar = await space(s.owner.userId, 'Cellar');
		const box = await place(cellar.id, 'Box');
		const foreign = await product(s.other.userId, 'Foreign');
		const own = await product(s.owner.userId, 'Own');
		const gone = await product(s.owner.userId, 'Gone', {
			deletedAt: new Date(),
		});
		const viewer = await signUpAndSignIn(app, { email: 'v@example.com' });
		await grant(s.home.id, viewer.userId, 'viewer');
		for (const [auth, kind, id] of [
			[s.owner, 'location', box.id],
			[s.owner, 'product', foreign.id],
			[s.owner, 'product', gone.id],
			// Not in any space the viewer sees.
			[viewer, 'product', own.id],
		] as const) {
			const ids = kind === 'location' ? [s.hall.id, id] : [id];
			const res = await pdf(auth, s.home.id, { kind, ids, format: 'a4' });
			expect(res.statusCode).toBe(404);
			expect(res.json()).toEqual({ code: 'NOT_FOUND' });
		}
		expect(
			await prisma.product.count({ where: { labelCode: { not: null } } })
		).toBe(0);
	});

	it('refuses more than 500, none, and unknown formats', async () => {
		const s = await setup();
		const many = Array.from({ length: 501 }, (_, i) => `id-${i}`);
		const send = (payload: object) =>
			pdf(s.owner, s.home.id, {
				kind: 'location',
				ids: [s.hall.id],
				format: 'a4',
				...payload,
			});
		const tooMany = await send({ ids: many });
		expect(tooMany.statusCode).toBe(400);
		expect(tooMany.json()).toEqual({
			code: 'VALIDATION',
			reason: 'TOO_MANY_LABELS',
		});
		for (const bad of [{ ids: [] }, { format: 'a5' }, { kind: 'space' }])
			expect((await send(bad)).statusCode).toBe(400);
	});
});

describe('a read-only space', () => {
	const mode = (value: string) =>
		((env as { AUTH_MODE: string }).AUTH_MODE = value);
	afterEach(() => {
		mode('local');
	});

	it('prints and opens the codes it has, but gets no new ones', async () => {
		const s = await setup();
		const milk = await product(s.owner.userId, 'Milk');
		const tea = await product(s.owner.userId, 'Tea');
		const viewer = await signUpAndSignIn(app, { email: 'v@example.com' });
		await grant(s.home.id, viewer.userId, 'viewer');
		await prisma.stockItem.createMany({
			data: [milk, tea].map((p) => ({
				spaceId: s.home.id,
				locationId: s.hall.id,
				productId: p.id,
				quantity: '1',
			})),
		});
		await prisma.user.update({
			where: { id: s.owner.userId },
			data: { privateAccess: true },
		});
		mode('wirecloud');
		const ask = (kind: string, ids: string[]) =>
			labels(viewer, { spaceId: s.home.id, kind, ids });
		// Writable: a viewer's print makes the codes.
		const has = (
			await Promise.all([
				ask('location', [s.hall.id]),
				ask('product', [milk.id]),
			])
		).map((r) => r.data!.labels![0]!);
		await prisma.suspension.create({
			data: { ownerKey: `u:${s.owner.userId}` },
		});
		for (const [kind, old, fresh] of [
			['location', has[0]!, s.attic.id],
			['product', has[1]!, tea.id],
		] as const) {
			expect((await ask(kind, [old.id])).data!.labels).toEqual([old]);
			expect(
				(await target(viewer, kind, codeOf(old))).errors
			).toBeUndefined();
			const print = (ids: string[]) =>
				pdf(viewer, s.home.id, { kind, ids, format: 'a4' });
			expect((await print([old.id])).statusCode).toBe(200);
			expect(
				(await ask(kind, [old.id, fresh])).errors?.[0]?.extensions
			).toMatchObject({ code: 'WC-SUS', reason: 'SUSPENDED' });
			const refused = await print([old.id, fresh]);
			expect(refused.statusCode).toBe(409);
			expect(refused.json()).toEqual({
				code: 'WC-SUS',
				reason: 'SUSPENDED',
			});
		}
		expect(
			await prisma.location.count({ where: { code: { not: null } } })
		).toBe(1);
		expect(
			await prisma.product.count({ where: { labelCode: { not: null } } })
		).toBe(1);
	});
});

describe('rate limits', () => {
	afterEach(() => {
		env.RATE_LIMITS = false;
	});

	it('count opened labels and previews together, and PDFs, per user', async () => {
		const s = await setup();
		const args = { kind: 'location', ids: [s.hall.id] };
		const preview = (auth: Auth) =>
			labels(auth, { ...args, spaceId: s.home.id });
		env.RATE_LIMITS = true;
		await preview(s.owner);
		for (let i = 0; i < 119; i++)
			await target(s.owner, 'location', 'zzzzzzzzzz');
		for (const res of [
			await target(s.owner, 'location', 'zzzzzzzzzz'),
			await preview(s.owner),
		])
			expect(res.errors?.[0]?.extensions.code).toBe('RATE_LIMIT');
		for (const res of [
			await target(s.other, 'location', 'zzzzzzzzzz'),
			await preview(s.other),
		])
			expect(res.errors?.[0]?.extensions.code).toBe('NOT_FOUND');
		const print = () => pdf(s.owner, s.home.id, { ...args, format: 'a4' });
		for (let i = 0; i < 20; i++)
			expect((await print()).statusCode).toBe(200);
		expect((await print()).statusCode).toBe(429);
	});
});

describe('labels.pdf', () => {
	it("is in the account's language unless another is asked for", async () => {
		const s = await setup();
		await prisma.user.update({
			where: { id: s.owner.userId },
			data: { locale: 'en' },
		});
		for (const [locale, name] of [
			[undefined, 'Labels'],
			['de', 'Etiketten'],
		]) {
			const res = await pdf(s.owner, s.home.id, {
				kind: 'location',
				ids: [s.hall.id],
				format: 'a4',
				locale,
			});
			expect(res.headers['content-disposition']).toBe(
				`attachment; filename="${name}.pdf"`
			);
		}
	});

	it('sets right-to-left names from the right, on every line', async () => {
		const label = (name: string) => ({
			id: '',
			name,
			detail: '',
			url: 'https://stock.example.com/q/l/abcdefghjk',
		});
		const doc = openPdf(
			await labelsPdf(
				[
					'חלב טרי (3%)',
					// The second line starts with the brand and still
					// runs from the right.
					'חלב טרי מהמשק Milka שוקולד',
					'حليب طازج كامل Milka شوكولاتة',
					// A Latin name stays from the left.
					'Milka שוקולד',
				].map(label),
				'roll62',
				'Labels',
				'en'
			)
		);
		expect(seen(doc, 0)).toEqual(['(3%) ירט בלח']);
		expect(seen(doc, 1)).toEqual(['קשמהמ ירט בלח', 'דלוקוש Milka']);
		expect(seen(doc, 2).find((l) => l.includes('Milka'))).toMatch(
			/كوش Milka$/
		);
		expect(seen(doc, 3)).toEqual(['Milka דלוקוש']);
	});

	it('has 14 labels per A4 page or one per page of the roll, and its codes open them', async () => {
		const s = await setup();
		await prisma.location.createMany({
			data: Array.from({ length: 11 }, (_, i) => ({
				spaceId: s.home.id,
				parentId: s.hall.id,
				name: `Bin ${String(i).padStart(2, '0')}`,
				type: 'bin' as const,
			})),
		});
		const ids = (await prisma.location.findMany()).map((l) => l.id);
		expect(ids).toHaveLength(15);
		const args = { kind: 'location', ids };
		const res = await pdf(s.owner, s.home.id, { ...args, format: 'a4' });
		expect(res.headers['content-type']).toBe('application/pdf');
		expect(res.headers['content-disposition']).toBe(
			'attachment; filename="Etiketten.pdf"'
		);
		const a4 = openPdf(res.rawPayload);
		expect(a4.countPages()).toBe(2);
		expect(a4.loadPage(0).getBounds().map(Math.round)).toEqual([
			0, 0, 595, 842,
		]);
		const { data } = await labels(s.owner, { ...args, spaceId: s.home.id });
		const urls = data!.labels!.map((l) => l.url);
		expect(await decode(a4)).toEqual(urls.slice(0, 14).sort());
		expect(await decode(a4, 1)).toEqual(urls.slice(14));
		expect(textOf(a4, 1)).toMatch(/Shelf 2\s+Hall/);

		const roll = openPdf(
			(
				await pdf(s.owner, s.home.id, {
					...args,
					format: 'roll62',
					locale: 'en',
				})
			).rawPayload
		);
		expect(roll.countPages()).toBe(15);
		expect(roll.loadPage(0).getBounds()[2]).toBeCloseTo(175.7, 0);
		expect(await decode(roll, 14)).toEqual(urls.slice(14));
	});

	it('prints products by name with category and manufacturer', async () => {
		const s = await setup();
		const tea = await product(s.owner.userId, 'Tea', {
			category: 'Drinks',
			manufacturer: 'Hof',
		});
		const bread = await product(s.owner.userId, 'Bread');
		const res = await pdf(s.owner, s.home.id, {
			kind: 'product',
			ids: [tea.id, bread.id],
			format: 'a4',
		});
		expect(textOf(openPdf(res.rawPayload)).split(/\n+/)).toEqual([
			'Bread',
			'Tea',
			'Drinks · Hof',
			'',
		]);
	});

	it('a device carries its serial number, for those who may see it', async () => {
		const s = await setup();
		const drill = await product(s.owner.userId, 'Akkuschrauber', {
			tracking: 'serial',
		});
		const car = await space(s.owner.userId, 'Car');
		const box = await place(car.id, 'Box');
		const device = (code: string, locationId: string, spaceId: string) =>
			prisma.lot.create({
				data: {
					productId: drill.id,
					code,
					kind: 'serial',
					stockItems: {
						create: {
							spaceId,
							locationId,
							productId: drill.id,
							quantity: 1,
						},
					},
				},
			});
		const here = await device('SN 2291/044 ä', s.shelf1.id, s.home.id);
		const there = await device('SN 5', box.id, car.id);
		const batch = await prisma.lot.create({
			data: { productId: drill.id, code: 'L1', kind: 'batch' },
		});
		const ask = (ids: string[]) => ({
			spaceId: s.home.id,
			kind: 'device',
			ids,
		});
		const viewer = await signUpAndSignIn(app, { email: 'v@example.com' });
		await grant(s.home.id, viewer.userId, 'viewer');
		expect((await labels(viewer, ask([here.id]))).data?.labels).toEqual([
			{
				id: here.id,
				name: 'SN 2291/044 ä',
				detail: 'Akkuschrauber',
				url: 'SN 2291/044 ä',
			},
		]);
		for (const [auth, id] of [
			[viewer, there.id],
			[s.other, here.id],
			[s.owner, batch.id],
		] as const) {
			const res = await labels(auth, ask([id]));
			expect(res.errors?.[0]?.extensions.code).toBe('NOT_FOUND');
			expect(
				(
					await pdf(auth, s.home.id, {
						kind: 'device',
						ids: [id],
						format: 'a4',
					})
				).statusCode
			).toBe(404);
		}
		const res = await pdf(s.owner, s.home.id, {
			kind: 'device',
			ids: [here.id, there.id],
			format: 'a4',
		});
		const doc = openPdf(res.rawPayload);
		expect(await decode(doc)).toEqual(['SN 2291/044 ä', 'SN 5']);
		expect(textOf(doc)).toContain('Akkuschrauber');
		expect(
			(await target(s.owner, 'device', 'SN 5')).errors?.[0]?.extensions
				.code
		).toBe('NOT_FOUND');
	});

	const NAMES = [
		'Donaudampfschifffahrtsgesellschaftskapitänsmützenabzeichen '.repeat(4),
		'W'.repeat(255),
		'Werkzeugkoffer für die Elektroinstallation im Außendienst Nummer 3',
		'Полка для инструментов',
		'ชั้นวางของในครัว',
		'दूध का पैकेट',
		'牛奶巧克力饼干家庭装超值大包装特别版本限量发售中',
		'冷蔵庫の棚',
		'냉장고 선반',
		'حليب طازج 500 مل (كامل)',
		'חלב טרי 3% (1 ליטר)',
		// In no font, a lone surrogate, control and invisible characters.
		'\u{1F95B}\u{13000}\uD800\u200D\uFE0F\u0000\n\t',
		'\u200D',
		' ',
	];

	it('keeps every name inside its label, in any script', async () => {
		const doc = newPdf({ size: [100, 100], title: '', lang: 'de' });
		const style = { size: 15, bold: true };
		for (const name of NAMES) {
			const lines = wrapText(doc, name, 150, 2, style);
			expect(lines.length).toBeLessThanOrEqual(2);
			for (const line of lines)
				expect(textWidth(doc, line, style)).toBeLessThanOrEqual(150);
		}
		expect(wrapText(doc, NAMES[2]!, 150, 2, style)).toEqual([
			'Werkzeugkoffer für',
			expect.stringMatching(/^die Elektro.*…$/),
		]);
		for (const format of ['a4', 'roll62'] as const) {
			const pages = openPdf(
				await labelsPdf(
					NAMES.map((name) => ({
						id: '',
						name,
						detail: name,
						url: 'https://stock.example.com/q/l/abcdefghjk',
					})),
					format,
					'Labels',
					'en'
				)
			);
			const text = Array.from({ length: pages.countPages() }, (_, i) =>
				textOf(pages, i)
			).join('\n');
			for (const part of ['Полка', '牛奶巧克力', '冷蔵庫', '냉장고'])
				expect(text).toContain(part);
		}
	});

	it('has a font for the letters of the scripts it promises', async () => {
		const doc = newPdf({ size: [100, 100], title: '', lang: 'de' });
		// The box of a missing character is as wide for all of them.
		const missing = textWidth(doc, '\u{13000}', { size: 100 });
		for (const letter of 'ßŁşЖΩעعขहবதతకമગਕକගຂខမአკհ中の한')
			expect(textWidth(doc, letter, { size: 100 })).not.toBe(missing);
	});
});

describe('labelTarget', () => {
	async function codes(
		auth: Auth,
		spaceId: string,
		kind: string,
		id: string
	) {
		const { data } = await labels(auth, { spaceId, kind, ids: [id] });
		return codeOf(data!.labels![0]);
	}

	it('opens a location for those who see its space; else as unknown', async () => {
		const s = await setup();
		const code = await codes(s.owner, s.home.id, 'location', s.shelf1.id);
		const viewer = await signUpAndSignIn(app, { email: 'v@example.com' });
		await grant(s.home.id, viewer.userId, 'viewer');
		const found = (await target(viewer, 'location', code)).data!
			.labelTarget;
		expect(found).toEqual({
			kind: 'location',
			location: { id: s.shelf1.id, name: 'Shelf 1' },
			product: null,
			spaces: [{ id: s.home.id, myRole: 'viewer' }],
		});
		const forbidden = await target(s.other, 'location', code);
		const unknown = await target(s.other, 'location', 'zzzzzzzzzz');
		expect(forbidden.errors?.[0]?.extensions.code).toBe('NOT_FOUND');
		expect(forbidden).toEqual(unknown);
		// The other kind does not know it, signed out nobody learns anything.
		expect(await target(s.owner, 'product', code)).toEqual(unknown);
		expect(
			(await target(null, 'location', code)).errors?.[0]?.extensions.code
		).toBe('A-AUTH');
		await prisma.location.update({
			where: { id: s.shelf1.id },
			data: { deletedAt: new Date() },
		});
		expect(await target(s.owner, 'location', code)).toEqual(unknown);
	});

	it('names the spaces of the caller that hold a product', async () => {
		const s = await setup();
		const cellar = await space(s.owner.userId, 'Cellar');
		const milk = await product(s.owner.userId, 'Milk');
		const code = await codes(s.owner, s.home.id, 'product', milk.id);
		const spaces = async (auth: Auth) =>
			(await target(auth, 'product', code)).data?.labelTarget?.spaces
				.map((x) => x.id)
				.sort();
		// Nowhere in stock: every space of the catalog can show it.
		expect(await spaces(s.owner)).toEqual([s.home.id, cellar.id].sort());
		const box = await place(cellar.id, 'Box');
		for (const [spaceId, locationId, quantity] of [
			[s.home.id, s.hall.id, '0'],
			[cellar.id, box.id, '2'],
		] as const)
			await prisma.stockItem.create({
				data: { spaceId, locationId, productId: milk.id, quantity },
			});
		expect(await spaces(s.owner)).toEqual([cellar.id]);
		// A guest of the other space sees it there only.
		await grant(s.home.id, s.other.userId, 'viewer');
		expect(await spaces(s.other)).toEqual([s.home.id]);
		await prisma.spaceGrant.deleteMany();
		expect(await target(s.other, 'product', code)).toEqual(
			await target(s.other, 'product', 'zzzzzzzzzz')
		);
	});

	it('the label of a merged product opens the kept one', async () => {
		const s = await setup();
		const names = ['Oat drink', 'Oat milk', 'Oat'];
		const [keep, drop, older] = await Promise.all(
			names.map((name) => product(s.owner.userId, name))
		);
		const at = (id: string) => codes(s.owner, s.home.id, 'product', id);
		const [kept, dropped, oldest] = [
			await at(keep!.id),
			await at(drop!.id),
			await at(older!.id),
		];
		for (const [keepId, dropId] of [
			[drop!.id, older!.id],
			[keep!.id, drop!.id],
		]) {
			const { errors } = await gql(
				s.owner,
				'mutation ($spaceId: ID!, $keepId: ID!, $dropId: ID!) { mergeProducts(spaceId: $spaceId, keepId: $keepId, dropId: $dropId) { id } }',
				{ spaceId: s.home.id, keepId, dropId }
			);
			expect(errors).toBeUndefined();
		}
		for (const code of [kept, dropped, oldest])
			expect(
				(await target(s.owner, 'product', code)).data!.labelTarget!
					.product
			).toEqual({ id: keep!.id, name: 'Oat drink' });
		// The kept product keeps its own code.
		expect(await at(keep!.id)).toBe(kept);
		// None of them opens a kept product that is deleted.
		await prisma.product.update({
			where: { id: keep!.id },
			data: { deletedAt: new Date() },
		});
		for (const code of [kept, dropped, oldest])
			expect(
				(await target(s.owner, 'product', code)).errors?.[0]?.extensions
					.code
			).toBe('NOT_FOUND');
	});
});
