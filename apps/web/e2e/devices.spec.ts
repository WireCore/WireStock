import { expect, test, type Page } from '@playwright/test';
import { ensureAdminSignedIn } from './helpers';

const wide = (page: Page) =>
	page.evaluate(() => document.documentElement.scrollWidth);

test('receive three devices, find one, move it, count with one missing', async ({
	page,
}) => {
	await ensureAdminSignedIn(page);
	const space = `Geräte ${Date.now()}`;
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
	await api(
		'mutation ($id: ID!, $input: UpdateSpaceInput!) { updateSpace(id: $id, input: $input) { id } }',
		{ id, input: { modules: ['inventory', 'serials'] } }
	);
	const place = (name: string) =>
		api<{ id: string }>(
			'mutation ($input: CreateLocationInput!) { createLocation(input: $input) { id } }',
			{ input: { spaceId: id, name, type: 'shelf' } }
		);
	const shelf = await place('Regal 1');
	const box = await place('Werkzeugkoffer');
	const product = `Akkuschrauber ${Date.now()}`;
	await api(
		'mutation ($spaceId: ID!, $input: CreateProductInput!) { createProduct(spaceId: $spaceId, input: $input) { id } }',
		{
			spaceId: id,
			input: { name: product, baseUnit: 'Stück', tracking: 'serial' },
		}
	);
	await page.reload();
	const tabs = page.getByRole('navigation', { name: `Bereich ${space}` });
	const dialog = page.getByRole('dialog');
	const row = (text: string) =>
		page.getByRole('row').filter({ hasText: text });

	// Three pieces, three numbers; Enter goes on and never books.
	await page.getByTestId('book-receive').click();
	await page.getByTestId('product-search').fill(product);
	await page.getByTestId('product-option').first().click();
	await page.getByTestId('quantity').fill('3');
	await page.getByTestId('location').selectOption(shelf.id);
	const serial = dialog.getByTestId('serial');
	await expect(serial).toHaveCount(3);
	await serial.first().click();
	await page.keyboard.type('SN-1');
	await page.keyboard.press('Enter');
	await expect(serial.nth(1)).toBeFocused();
	await page.keyboard.type('SN-2');
	await page.keyboard.press('Enter');
	await page.getByTestId('book-submit').click();
	await expect(dialog.getByTestId('serials-error')).toBeVisible();
	await serial.nth(2).fill('SN-3');
	await page.getByTestId('book-submit').click();
	await expect(dialog).toHaveCount(0);
	for (const code of ['SN-1', 'SN-2', 'SN-3'])
		await expect(row(code)).toContainText('Regal 1');

	// Found by its number, moved on its page.
	await page.getByTestId('book-receive').click();
	await page.getByTestId('product-search').fill('sn-2');
	await page.getByTestId('device-option').click();
	await expect(page.getByTestId('device-code')).toHaveText('SN-2');
	await expect(dialog).toHaveCount(0);
	await page.setViewportSize({ width: 390, height: 844 });
	expect(await wide(page)).toBe(390);
	await page.getByTestId('device-move').click();
	await expect(dialog.getByTestId('devices-chosen')).toContainText('1 von 3');
	await dialog.getByTestId('to-location').selectOption(box.id);
	await page.getByTestId('book-submit').click();
	await expect(dialog).toHaveCount(0);
	await expect(page.getByTestId('device-place')).toContainText(
		'Werkzeugkoffer'
	);

	// Counted on the phone: SN-3 is not on the shelf.
	await tabs.getByRole('link', { name: 'Inventur' }).click();
	await page.getByTestId('new-count').click();
	await page
		.getByTestId('count-places')
		.getByText('Regal 1', { exact: true })
		.click();
	await page.getByTestId('count-start').click();
	await page.getByTestId('counts').getByRole('link').click();
	const devices = page.getByTestId('count-devices');
	await devices.getByText('SN-1', { exact: true }).click();
	expect(await wide(page)).toBe(390);
	await devices.getByTestId('count-save').click();
	await expect(devices.getByTestId('count-missing')).toContainText(
		'1 nicht gefunden: SN-3'
	);
	await devices.getByTestId('count-save').click();
	await expect(devices.getByTestId('count-saved')).toContainText(
		'Gespeichert'
	);
	await page.getByTestId('count-submit').click();
	await expect(page.getByTestId('count-differences')).toContainText(
		'1 Differenz'
	);
	await page.getByTestId('count-close').click();
	await page
		.getByRole('alertdialog')
		.getByRole('button', { name: 'Abschließen' })
		.click();
	await expect(
		page.getByText('abgeschlossen', { exact: true })
	).toBeVisible();

	// The product shows where each one is, the device what happened to it.
	await page.setViewportSize({ width: 1280, height: 800 });
	await tabs.getByRole('link', { name: 'Katalog' }).click();
	await page.getByRole('button', { name: product }).click();
	await page.getByText('Seriennummern', { exact: true }).click();
	await expect(page.getByTestId('figures')).toContainText('Verfügbar2 Stück');
	await expect(page.getByTestId('product-data')).toBeHidden();
	await expect(row('SN-2')).toContainText('Werkzeugkoffer');
	await expect(row('SN-3')).toContainText('nicht im Bestand');
	await row('SN-2').getByRole('link').first().click();
	const steps = page.getByTestId('way').getByRole('listitem');
	await expect(steps).toHaveCount(2);
	await expect(steps.nth(0)).toContainText('Eingelagert');
	await expect(steps.nth(1)).toContainText('Verschoben');
	await page.getByTestId('device-back').click();
	await row('SN-3').getByRole('link').first().click();
	await expect(page.getByTestId('device-not-here')).toBeVisible();
	await expect(steps.last()).toContainText('Beim Zählen nicht gefunden');
});
