import { expect, test } from '@playwright/test';
import { ensureAdminSignedIn } from './helpers';

test('shopping list and export', async ({ page }) => {
	await ensureAdminSignedIn(page);

	// Unique, so the spec does not depend on the other specs or earlier runs.
	const space = `Alltag ${Date.now()}`;
	await page.getByTestId('new-space').click();
	await page.getByLabel('Name').fill(space);
	await page.getByRole('button', { name: 'Bereich anlegen' }).click();
	// The card of this space is a link.
	await page.getByRole('main').getByRole('link', { name: space }).click();

	await page.getByTestId('new-location').click();
	const dialog = page.getByRole('dialog');
	await dialog.getByLabel('Name').fill('Regal');
	await dialog.getByRole('button', { name: 'Ort anlegen' }).click();
	await expect(
		page.getByRole('link', { name: 'Regal', exact: true })
	).toBeVisible();

	// Book Milch, mark it empty and put it on the shopping list.
	await page.getByTestId('book-receive').click();
	await page.getByTestId('product-search').fill('Milch');
	await page.getByTestId('receive-new').click();
	await expect(page.getByTestId('product-name')).toHaveValue('Milch');
	await expect(page.getByTestId('quantity')).toBeFocused();
	await page.getByTestId('location').selectOption({ label: 'Regal' });
	await page.getByTestId('quantity').fill('1');
	await page.getByTestId('book-submit').click();
	const row = page.locator('tbody tr', { hasText: 'Milch' });
	await expect(row).toContainText('1 Stück');
	await row.getByTestId('more').click();
	await page.getByRole('menuitem', { name: 'Als leer markieren' }).click();
	await expect(page.getByTestId('empty-explain')).toContainText(
		'Der Bestand von 1 Stück wird auf 0 gesetzt.'
	);
	await page.getByTestId('book-submit').click();
	// The toast offers the shopping list.
	await expect(page.getByText('Milch ist leer')).toBeVisible();
	await page.getByRole('button', { name: 'Auf die Einkaufsliste' }).click();
	await expect(
		page.getByText('Auf die Einkaufsliste gesetzt.')
	).toBeVisible();
	await page.getByTestId('tab-shopping').click();

	// Check it off with "einbuchen": 2 Stück land in the stock.
	const item = page.getByTestId('shopping-item').filter({ hasText: 'Milch' });
	await item.getByTestId('check-off').click();
	await page.getByTestId('check-location').selectOption({ label: 'Regal' });
	await page.getByTestId('check-quantity').fill('2');
	await page
		.getByTestId('check-form')
		.getByRole('button', {
			name: 'Abhaken',
		})
		.click();
	await expect(page.getByTestId('check-form')).toHaveCount(0);
	await page.getByRole('link', { name: 'Bestand', exact: true }).click();
	await expect(page.locator('tbody tr', { hasText: 'Milch' })).toContainText(
		'2 Stück'
	);

	// German stock CSV: `;` separator, a BOM, the Milch row.
	const spaceId = page.url().split('/spaces/')[1]!.split(/[/?#]/)[0];
	const res = await page.request.get(
		`/api/v1/spaces/${spaceId}/export/stock.csv?locale=de`
	);
	expect(res.ok()).toBe(true);
	const bom = String.fromCharCode(0xfeff);
	const body = await res.text();
	expect(body.startsWith(bom)).toBe(true);
	const csv = body.slice(1);
	const [header, ...lines] = csv.trim().split(/\r?\n/);
	const columns = header!.split(';');
	const milch = lines.find((l) => l.includes('Milch'))!.split(';');
	expect(milch[columns.indexOf('Menge')]).toBe('2');
});
