import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { ensureAdminSignedIn } from './helpers';

const upload = (page: Page, name: string, csv: string | Buffer) =>
	page.locator('input[type="file"]').setInputFiles({
		name,
		mimeType: 'text/csv',
		buffer: Buffer.from(csv),
	});
const counts = (page: Page) => page.getByTestId('import-counts');
const line = (page: Page, text: string) =>
	page.locator('tbody tr', { hasText: text });

test('import a file, its own export and one that was interrupted', async ({
	page,
}) => {
	await ensureAdminSignedIn(page);
	// The catalog is shared by all specs: these names appear in no other one.
	const space = `Import ${Date.now()}`;
	await page.getByTestId('new-space').click();
	await page.getByLabel('Name').fill(space);
	await page.getByRole('button', { name: 'Bereich anlegen' }).click();
	await page.getByRole('main').getByRole('link', { name: space }).click();
	await expect(page.getByTestId('new-location')).toBeVisible();
	const spaceUrl = page.url();

	// As Excel saves it: Windows-1252, `;`, an error in the third line.
	await page.getByTestId('import').click();
	await upload(
		page,
		'umzug.csv',
		Buffer.from(
			'Bezeichnung;EAN;Menge;ME;Lagerplatz;Lieferant\r\n' +
				'Gem\xfcse;4099999000024;12;Dose;K\xfcche/Regal 1;X\r\n' +
				'Linsen;;2,5;kg;K\xfcche/Regal 1;X\r\n' +
				'Klebeband;;ca. 12;;Keller;X\r\n',
			'latin1'
		)
	);
	const fields = page.getByTestId('import-field');
	await expect(fields).toHaveCount(6);
	await expect(fields.nth(4)).toHaveValue('location');
	await expect(fields.nth(5)).toHaveValue('');
	await page.getByTestId('import-next').click();
	await expect(counts(page)).toHaveText(
		/angelegt\s*2.*ergänzt\s*0.*Fehler\s*1/
	);
	await expect(line(page, 'Klebeband')).toContainText('ca. 12');
	const download = page.waitForEvent('download');
	await page.getByTestId('import-errors').click();
	expect((await download).suggestedFilename()).toBe('umzug-Fehler.csv');
	await page.getByTestId('import-start').click();
	await expect(page.getByTestId('import-done')).toBeVisible();
	await expect(counts(page)).toHaveText(/Angelegt\s*2/);
	await page.getByRole('link', { name: 'Zum Bestand' }).click();
	await expect(line(page, 'Gemüse')).toContainText('12 Dose');
	await expect(line(page, 'Linsen')).toContainText('2,5 kg');
	await expect(
		page.getByRole('link', { name: 'Regal 1', exact: true })
	).toHaveCount(1);

	// Our own stock export, on a phone: "set" to what is there books nothing.
	const id = spaceUrl.split('/spaces/')[1]!.split(/[/?#]/)[0];
	const own = await page.request.get(
		`/api/v1/spaces/${id}/export/stock.csv?locale=de`
	);
	await page.setViewportSize({ width: 390, height: 844 });
	const wide = () =>
		page.evaluate(() => document.documentElement.scrollWidth);
	await page.getByTestId('import').click();
	await expect(page.locator('input[type="file"]')).toBeAttached();
	expect(await wide()).toBe(390);
	await upload(page, 'bestand.csv', await own.body());
	await expect(fields.first()).toHaveValue('name');
	expect(await wide()).toBe(390);
	await page.getByTestId('import-next').click();
	await expect(counts(page)).toHaveText(
		/angelegt\s*0.*ergänzt\s*2.*Fehler\s*0/
	);
	await expect(
		line(page, 'Gemüse').getByTestId('import-change')
	).toContainText('24 Dose');
	expect(await wide()).toBe(390);
	for (const id of ['import-start', 'import-all', 'import-filter'])
		expect(
			(await page.getByTestId(id).boundingBox())!.height
		).toBeGreaterThanOrEqual(44);
	await page.getByTestId('import-all').click();
	await page.getByRole('menuitem', { name: 'Auf Wert setzen' }).click();
	await expect(
		line(page, 'Gemüse').getByTestId('import-change')
	).toContainText('12 Dose');
	await page.getByTestId('import-start').click();
	await expect(page.getByTestId('import-done')).toBeVisible();
	await expect(counts(page)).toHaveText(/Gesetzt\s*2/);
	expect(await wide()).toBe(390);
	await page.setViewportSize({ width: 1280, height: 720 });

	// The answer to the second batch gets lost; after a reload it goes on and
	// books nothing twice.
	await page.getByTestId('import-again').click();
	await upload(
		page,
		'viele.csv',
		'Name;Menge;Ort\n' + 'Schraube;1;Keller\n'.repeat(120)
	);
	await page.getByTestId('import-next').click();
	await expect(counts(page)).toHaveText(/angelegt\s*1.*ergänzt\s*119/);
	// Somebody books meanwhile: the start stops, and the warning above the
	// lines comes into view.
	const meanwhile = await page.request.post('/graphql', {
		headers: { origin: new URL(page.url()).origin },
		data: {
			query: 'mutation ($input: ImportRowsInput!) { importRows(input: $input) { outcome } }',
			variables: {
				input: {
					importId: randomUUID(),
					spaceId: id,
					rows: [
						{
							line: 2,
							name: 'Schraube',
							quantity: '1',
							location: 'Keller',
						},
					],
					createLocations: true,
				},
			},
		},
	});
	expect(await meanwhile.text()).toContain('created');
	await page.getByTestId('import-start').click();
	await expect(page.getByTestId('import-changed')).toBeInViewport();
	await expect(page.getByTestId('import-start')).toHaveText(
		'120 Zeilen mit neuem Stand importieren'
	);
	let batches = 0;
	await page.route('**/graphql', async (route) => {
		if (!route.request().postData()?.includes('importId'))
			return route.fallback();
		if (++batches < 2) return route.fallback();
		await route.fetch();
		return route.abort();
	});
	await page.getByTestId('import-start').click();
	// It repeats the batch by itself first.
	await expect(page.getByTestId('import-resume')).toBeVisible({
		timeout: 20_000,
	});
	await expect(page.getByTestId('import-progress')).toContainText(
		'50 von 120'
	);
	await page.unroute('**/graphql');
	await page.reload();
	await expect(page.getByTestId('import-draft')).toContainText('viele.csv');
	await page.getByTestId('import-continue').click();
	await expect(page.getByTestId('import-done')).toBeVisible();
	await expect(counts(page)).toHaveText(/Angelegt\s*0.*Ergänzt\s*120/);
	await page.getByRole('link', { name: 'Zum Bestand' }).click();
	await expect(page.getByTestId('import')).toBeVisible();
	await expect(line(page, 'Schraube')).toContainText('121 Stück');
});
