import { expect, test, type Page } from '@playwright/test';
import { ensureAdminSignedIn } from './helpers';

const wide = (page: Page) =>
	page.evaluate(() => document.documentElement.scrollWidth);

test('import batches and devices, find them in the history, import the own export', async ({
	page,
}) => {
	await ensureAdminSignedIn(page);
	const stamp = Date.now();
	const space = `Nummern ${stamp}`;
	await page.getByTestId('new-space').click();
	await page.getByLabel('Name').fill(space);
	await page
		.getByTestId('space-form')
		.getByText('Betrieb', { exact: true })
		.click();
	await page.getByRole('button', { name: 'Bereich anlegen' }).click();
	await page.getByRole('main').getByRole('link', { name: space }).click();
	await expect(page.getByTestId('new-location')).toBeVisible();
	const id = page.url().split('/spaces/')[1]!.split(/[/?#]/)[0]!;
	const api = await page.request.post('/graphql', {
		headers: { origin: new URL(page.url()).origin },
		data: {
			query: 'mutation ($id: ID!, $input: UpdateSpaceInput!) { updateSpace(id: $id, input: $input) { id } }',
			variables: {
				id,
				input: {
					modules: ['expiry', 'batches', 'serials', 'valuation'],
				},
			},
		},
	});
	expect(await api.json()).not.toHaveProperty('errors');
	await page.reload();
	const tabs = page.getByRole('navigation', { name: `Bereich ${space}` });
	const line = (text: string) => page.locator('tbody tr', { hasText: text });
	const upload = async (name: string, csv: string | Buffer) => {
		await page.locator('input[type="file"]').setInputFiles({
			name,
			mimeType: 'text/csv',
			buffer: Buffer.from(csv),
		});
		await expect(page.getByTestId('import-next')).toBeVisible();
	};
	const glue = `Montagekleber ${stamp}`;
	const drill = `Bohrhammer ${stamp}`;

	await page.getByTestId('import').click();
	await upload(
		'zugang.csv',
		'Artikel;Menge;Lagerort;Charge;Seriennummern;Haltbar bis;Preis\n' +
			`${glue};4;Halle;LOT-${stamp};;31.03.2099;3,5\n` +
			`${drill};2;Halle;;"BH-1, BH-2";;120\n` +
			`${drill};1;Halle;;BH-2;;120\n`
	);
	// New products are not tracked behind anybody's back.
	await page.getByTestId('import-next').click();
	await expect(page.getByTestId('import-start')).toBeDisabled();
	await expect(line(glue)).toContainText('Neuer Artikel');
	await page.getByRole('button', { name: 'Zurück' }).click();
	await page
		.getByText('Neue Artikel nach Charge oder Seriennummer führen')
		.click();
	await page.getByTestId('import-next').click();
	await expect(line(glue).getByTestId('import-tracking')).toBeVisible();
	await expect(line('steht mehrfach in der Datei')).toHaveCount(1);
	await page.getByTestId('import-start').click();
	await expect(page.getByTestId('import-done')).toBeVisible();

	// The history finds the batch by its reference, and the address keeps it.
	await tabs.getByRole('link', { name: 'Verlauf' }).click();
	await expect(line(glue)).toHaveCount(1);
	await expect(line(drill)).toHaveCount(1);
	const field = page.getByTestId('filter-reference');
	await field.fill('bh-2');
	await expect(line(glue)).toHaveCount(0);
	await expect(line(drill)).toContainText('BH-2');
	await expect(page).toHaveURL(/reference=bh-2/);
	await page.reload();
	await expect(line(drill)).toHaveCount(1);
	await expect(line(glue)).toHaveCount(0);
	await expect(field).toHaveValue('bh-2');
	const saved = page.waitForEvent('download');
	await page.getByTestId('history-csv').click();
	const csv = await (await (await saved).createReadStream()).toArray();
	const text = Buffer.concat(csv as Buffer[]).toString();
	expect(text).toContain('BH-2');
	expect(text).not.toContain(glue);
	await line(drill)
		.getByTestId('history-lot')
		.filter({ hasText: 'BH-2' })
		.click();
	await expect(page.getByTestId('device-code')).toHaveText('BH-2');
	await page.goBack();
	await expect(field).toHaveValue('bh-2');
	await expect(line(glue)).toHaveCount(0);

	// Our own export set to what is there: nothing doubles. On a phone.
	const own = await page.request.get(
		`/api/v1/spaces/${id}/export/stock.csv?locale=de`
	);
	expect(await own.text()).toContain('Durchschnittspreis netto in EUR');
	await page.setViewportSize({ width: 390, height: 844 });
	await page.getByTestId('import').click();
	await upload('bestand.csv', await own.body());
	await page.getByTestId('import-next').click();
	await page.getByTestId('import-all').click();
	await page.getByRole('menuitem', { name: 'Auf Wert setzen' }).click();
	await expect(line(glue).getByTestId('import-change')).toHaveText(
		/4\s*→.*4 Stück/
	);
	await expect(page.getByTestId('import-leftover')).toHaveCount(0);
	expect(await wide(page)).toBe(390);
	await page.getByTestId('import-start').click();
	await expect(page.getByTestId('import-done')).toBeVisible();

	// One device is not in the file: named, and booked out as left chosen.
	await page.getByTestId('import-again').click();
	await upload(
		'inventur.csv',
		`Artikel;Menge;Lagerort;Seriennummer\n${drill};1;Halle;BH-1\n`
	);
	await page.getByTestId('import-next').click();
	await page.getByTestId('import-mode').selectOption('set');
	await expect(page.getByTestId('import-leftover')).toContainText('BH-2');
	expect(await wide(page)).toBe(390);
	await page.getByTestId('import-start').click();
	await expect(page.getByTestId('import-done')).toBeVisible();
	const after = await page.request.get(
		`/api/v1/spaces/${id}/export/stock.csv?locale=de`
	);
	const left = await after.text();
	expect(left).toMatch(/;1;Stück;.*;BH-1;/);
	expect(left).not.toMatch(/;1;Stück;.*;BH-2;/);
	expect(left).toContain(`LOT-${stamp}`);

	// The same batch twice, and goods without a number beside a device that no
	// line names: said for each line, and nothing of it is booked.
	await page.getByTestId('import-again').click();
	await upload(
		'fehler.csv',
		'Artikel;Menge;Lagerort;Charge;Seriennummer\n' +
			`${glue};3;Halle;LOT-${stamp};\n` +
			`${drill};1;Halle;;\n` +
			`${glue};1;Halle;LOT-${stamp};\n`
	);
	await page.getByTestId('import-next').click();
	await page.getByTestId('import-all').click();
	await page.getByRole('menuitem', { name: 'Auf Wert setzen' }).click();
	await expect(line('Die Zeilen 2 und 4 setzen')).toHaveCount(2);
	await expect(line(drill)).toContainText('Bestand mit Nummern');
	await expect(page.getByTestId('import-start')).toBeDisabled();
	expect(await wide(page)).toBe(390);
});
