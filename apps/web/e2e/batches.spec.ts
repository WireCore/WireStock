import { expect, test, type Locator, type Page } from '@playwright/test';
import { ensureAdminSignedIn } from './helpers';

const wide = (page: Page) =>
	page.evaluate(() => document.documentElement.scrollWidth);

test('receive two batches, withdraw across both and trace one', async ({
	page,
}) => {
	await ensureAdminSignedIn(page);
	const space = `Chargen ${Date.now()}`;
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
	const api = async <T>(query: string, variables: object) => {
		const res = await page.request.post('/graphql', {
			headers: { origin: new URL(page.url()).origin },
			data: { query, variables },
		});
		const { data } = (await res.json()) as { data: Record<string, T> };
		return Object.values(data)[0]!;
	};
	const place = await api<{ id: string }>(
		'mutation ($input: CreateLocationInput!) { createLocation(input: $input) { id } }',
		{ input: { spaceId: id, name: 'Kühlhaus', type: 'fridge' } }
	);
	const product = `Lachs ${Date.now()}`;
	await api(
		'mutation ($spaceId: ID!, $input: CreateProductInput!) { createProduct(spaceId: $spaceId, input: $input) { id } }',
		{ spaceId: id, input: { name: product, baseUnit: 'kg' } }
	);
	const tabs = page.getByRole('navigation', { name: `Bereich ${space}` });
	await page.reload();
	await expect(tabs).toBeVisible();
	await expect(tabs.getByText('Chargen', { exact: true })).toHaveCount(0);

	// The module on, then the product by batch.
	await tabs.getByRole('link', { name: 'Einstellungen' }).click();
	for (const name of ['MHD und Erinnerungen', 'Chargen'])
		await page.getByRole('switch', { name }).check({ force: true });
	await page.getByRole('button', { name: 'Speichern' }).click();
	await expect(tabs.getByText('Chargen', { exact: true })).toBeVisible();
	await tabs.getByRole('link', { name: 'Katalog' }).click();
	await page.getByRole('button', { name: product }).click();
	await page.getByTestId('tracking').selectOption('batch');
	await page.getByTestId('save').click();
	await expect(page.getByTestId('save')).toHaveCount(0);

	// Two receipts through the dialog.
	await tabs.getByRole('link', { name: 'Bestand' }).click();
	const dialog = page.getByRole('dialog');
	const receive = async (code: string, amount: string, date: string) => {
		await page.getByTestId('book-receive').click();
		await page.getByTestId('product-search').fill(product);
		await page.getByTestId('product-option').first().click();
		await page.getByTestId('quantity').fill(amount);
		await page.getByTestId('location').selectOption(place.id);
		await page.getByTestId('book-submit').click();
		await expect(dialog).toContainText('Bitte die Charge eingeben.');
		await page.getByTestId('lot-code').fill(code);
		if (date) {
			await dialog.getByRole('spinbutton').first().click();
			await page.keyboard.type(date);
		}
		await page.getByTestId('book-submit').click();
		await expect(dialog).toHaveCount(0);
	};
	await receive('L26-1207', '4,2', '27122030');
	await receive('L26-1214', '6', '04012031');
	const row = (text: string): Locator =>
		page.getByRole('row').filter({ hasText: text });
	await expect(row('L26-1207')).toContainText('4,2 kg');
	await expect(row('L26-1207')).toContainText('27.12.2030');

	// A known one brings its date.
	await page.getByTestId('book-receive').click();
	await page.getByTestId('product-search').fill(product);
	await page.getByTestId('product-option').first().click();
	await page.getByTestId('lot-code').fill('l26-1214');
	await expect(dialog).toContainText('Das Datum der Charge L26-1214.');
	await page.keyboard.press('Escape');
	await dialog.getByRole('button', { name: 'Abbrechen' }).click();
	await expect(dialog).toHaveCount(0);

	// Oldest first, across both.
	await row('L26-1214').getByTestId('more').click();
	await page.getByRole('menuitem', { name: 'Älteste zuerst' }).click();
	await dialog.getByTestId('quantity').fill('5');
	await expect(dialog).toContainText(
		'L26-1207: 4,2 kg, dann L26-1214: 0,8 kg'
	);
	await expect(dialog).toContainText(
		'L26-1207 läuft am 27.12.2030 ab und ist danach hier aufgebraucht.'
	);
	await dialog.getByTestId('note').fill('Mittagsbuffet');
	await page.getByTestId('book-submit').click();
	await expect(dialog).toHaveCount(0);
	await expect(page.getByText('Entnommen', { exact: true })).toBeVisible();

	// The list of batches, on a phone too.
	await tabs.getByRole('link', { name: 'Chargen' }).click();
	await expect(row('L26-1207')).toHaveCount(0);
	await expect(row('L26-1214')).toContainText('5,2 kg');
	await page.setViewportSize({ width: 390, height: 844 });
	expect(await wide(page)).toBe(390);
	await page.getByTestId('batch-take').click();
	await dialog.getByTestId('quantity').fill('0,2');
	await page.getByTestId('book-submit').click();
	await expect(dialog).toHaveCount(0);
	await expect(row('L26-1214')).toContainText('5 kg');

	// The history leads to the batch that is used up.
	await tabs.getByRole('link', { name: 'Verlauf' }).click();
	await page
		.getByTestId('history-lot')
		.filter({ hasText: 'L26-1207: 4,2 kg' })
		.click();
	const figures = page.getByTestId('figures');
	await expect(figures).toContainText('Eingegangen4,2 kg');
	await expect(figures).toContainText('Verbraucht4,2 kg');
	await expect(figures).toContainText('Noch vorhanden0 kg');
	await expect(page.getByTestId('uses')).toContainText('Mittagsbuffet');
	await expect(page.getByTestId('way').getByRole('listitem')).toHaveCount(2);
	expect(await wide(page)).toBe(390);
	for (const type of ['csv', 'pdf']) {
		const download = page.waitForEvent('download');
		await page.getByTestId(`trace-${type}`).click();
		const name = (await download).suggestedFilename();
		expect(name).toContain('L26-1207-trace-');
		expect(name.endsWith(`.${type}`)).toBe(true);
	}
});
