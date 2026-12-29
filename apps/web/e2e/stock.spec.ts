import { expect, test, type Page } from '@playwright/test';
import { ensureAdminSignedIn } from './helpers';

// Local date `YYYY-MM-DD`.
function inDays(days: number): string {
	const d = new Date();
	d.setDate(d.getDate() + days);
	const p = (n: number) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// A `YYYY-MM-DD` date as the German UI shows it (dd.mm.yyyy).
const german = (iso: string) =>
	new Intl.DateTimeFormat('de', {
		day: '2-digit',
		month: '2-digit',
		year: 'numeric',
		timeZone: 'UTC',
	}).format(new Date(iso));

async function createLocation(
	page: Page,
	name: string,
	parent: string,
	movable = false
) {
	await page.getByTestId('new-location').click();
	const dialog = page.getByRole('dialog');
	await dialog.getByLabel('Name').fill(name);
	if (parent)
		await dialog
			.getByLabel('Innerhalb von')
			.selectOption({ label: parent });
	if (movable)
		await dialog.getByText('Beweglicher Behälter', { exact: true }).click();
	await dialog.getByRole('button', { name: 'Ort anlegen' }).click();
	await expect(dialog).toHaveCount(0);
	await expect(page.getByRole('link', { name, exact: true })).toBeVisible();
}

test('household stock flow', async ({ page }) => {
	await ensureAdminSignedIn(page);

	// Unique, so reruns on the same database open this run's space.
	const space = `Zuhause ${Date.now()}`;
	await page.getByTestId('new-space').click();
	await page.getByLabel('Name').fill(space);
	await page.getByRole('button', { name: 'Bereich anlegen' }).click();
	// The card of this space is a link.
	await page.getByRole('main').getByRole('link', { name: space }).click();

	await createLocation(page, 'Küche', '');
	await createLocation(page, 'Kühlschrank', 'Küche');
	await createLocation(page, 'Kühltasche', 'Küche', true);

	// Receive 2 Milch into the fridge, best before in 2 days (inside the
	// default 3 days of "Läuft bald ab").
	await page.getByTestId('book-receive').click();
	await expect(page.getByTestId('product-search')).toBeFocused();
	await page.getByTestId('product-search').fill('Milch');
	await page.getByTestId('receive-new').click();
	await expect(page.getByTestId('product-name')).toHaveValue('Milch');
	await expect(page.getByTestId('quantity')).toBeFocused();
	await page
		.getByTestId('location')
		.selectOption({ label: 'Küche / Kühlschrank' });
	await page.getByTestId('quantity').fill('2');
	// The date field is one spin button per part; typing moves on by itself.
	await page
		.getByRole('group', { name: 'Haltbar bis' })
		.getByRole('spinbutton')
		.first()
		.click();
	await page.keyboard.type(german(inDays(2)).replace(/\D/g, ''));
	await page.getByTestId('book-submit').click();
	const row = page.locator('tbody tr', { hasText: 'Milch' });
	await expect(row).toContainText('2 Stück');
	await expect(row).toContainText(german(inDays(2)));
	// The timeline lists the milk.
	await expect(
		page.getByRole('region', { name: 'Läuft bald ab' })
	).toContainText('Milch');

	// Rice without a best-before date, for the expiring filter.
	await page.getByTestId('book-receive').click();
	await page.getByTestId('product-search').fill('Reis');
	await page.getByTestId('receive-new').click();
	await expect(page.getByTestId('product-name')).toHaveValue('Reis');
	await expect(page.getByTestId('quantity')).toBeFocused();
	await page
		.getByTestId('location')
		.selectOption({ label: 'Küche / Kühlschrank' });
	await page.getByTestId('quantity').fill('5');
	await page.getByTestId('book-submit').click();
	const rice = page.locator('tbody tr', { hasText: 'Reis' });
	await expect(rice).toContainText('5 Stück');

	// Consume 1 (the dialog starts at 1); Escape closes without booking.
	await row.getByRole('button', { name: 'Milch verbrauchen' }).click();
	const dialog = page.getByRole('dialog', { name: 'Verbrauchen' });
	await expect(dialog).toContainText('Vorhanden: 2 Stück');
	await page.keyboard.press('Escape');
	await expect(dialog).toHaveCount(0);
	await expect(row.getByTestId('consume')).toBeFocused();
	await row.getByTestId('consume').click();
	await expect(page.getByTestId('quantity')).toBeFocused();
	await expect(page.getByTestId('quantity')).toHaveValue('1');
	await page.getByTestId('book-submit').click();
	await expect(row).toContainText('1 Stück');
	await expect(row).not.toContainText('2 Stück');

	// The expiring filter keeps the milk and hides the rice.
	// The checkbox label takes the click (the input is visually hidden).
	const expiring = page.locator('label', {
		has: page.getByTestId('expiring'),
	});
	await expiring.click();
	await expect(page.getByTestId('expiring')).toBeChecked();
	await expect(row).toBeVisible();
	await expect(rice).toHaveCount(0);
	await expiring.click();
	await expect(rice).toBeVisible();

	// History lists both movements.
	await page.getByRole('link', { name: 'Verlauf', exact: true }).click();
	const history = page.locator('tbody tr');
	await expect(
		history.filter({ hasText: 'Eingelagert' }).filter({ hasText: 'Milch' })
	).toContainText('2 Stück');
	await expect(
		history.filter({ hasText: 'Verbraucht' }).filter({ hasText: 'Milch' })
	).toContainText('\u22121 Stück');
	await page.getByRole('link', { name: 'Bestand', exact: true }).click();

	// Move 1 Milch into the bag.
	await row.getByTestId('more').click();
	await page.getByRole('menuitem', { name: 'Verschieben' }).click();
	await page
		.getByTestId('to-location')
		.selectOption({ label: 'Küche / Kühltasche' });
	await page.getByTestId('quantity').fill('1');
	await page.getByTestId('book-submit').click();
	await expect(row).toContainText('Kühltasche');

	// Move the bag to the top level; the milk stays in it.
	const bag = page.getByRole('link', { name: 'Kühltasche', exact: true });
	await expect(bag).toHaveCSS('padding-left', '52px'); // below Küche
	await page
		.getByRole('button', { name: 'Kühltasche samt Inhalt verschieben' })
		.click();
	await page
		.getByTestId('move-target')
		.selectOption({ label: 'Oberste Ebene' });
	await page.getByTestId('move-confirm').click();
	await expect(page.getByTestId('move-target')).toHaveCount(0);
	await expect(bag).toHaveCSS('padding-left', '36px'); // top level now
	await expect(row).toContainText('Kühltasche');
	await expect(row).toContainText('1 Stück');
	await expect(row).not.toContainText('2 Stück');
	await page.getByRole('link', { name: 'Verlauf', exact: true }).click();
	await expect(page.getByText('Behälter verschoben')).toBeVisible();

	// The location page: path, only the stock below this place.
	await page.getByRole('link', { name: 'Kühlschrank', exact: true }).click();
	await expect(page).toHaveURL(/\/locations\//);
	const path = page.getByRole('navigation', { name: 'Pfad' });
	await expect(path.getByRole('link', { name: space })).toBeVisible();
	await expect(path.getByRole('link', { name: 'Küche' })).toBeVisible();
	await expect(rice).toBeVisible();
	// The bag is no longer below the kitchen.
	const inBag = row.filter({ hasText: 'Kühltasche' });
	await expect(inBag).toHaveCount(0);
	// A place with stock cannot be deleted.
	await page.getByTestId('edit-location').click();
	const edit = page.getByRole('dialog');
	await edit.getByRole('button', { name: 'Löschen' }).click();
	await expect(edit.getByText('Der Ort hat noch Bestand')).toBeVisible();
	await edit.getByRole('button', { name: 'Abbrechen' }).click();
	await page.getByRole('link', { name: 'Alle Orte' }).click();
	await expect(inBag).toBeVisible();

	// An empty one is deleted after a confirmation.
	await createLocation(page, 'Abstellraum', '');
	await page.getByRole('link', { name: 'Abstellraum', exact: true }).click();
	await page.getByTestId('edit-location').click();
	await page.getByRole('button', { name: 'Löschen' }).click();
	const confirm = page.getByRole('alertdialog');
	await expect(confirm).toContainText(
		'Abstellraum mit allen Unterorten löschen?'
	);
	await confirm.getByRole('button', { name: 'Löschen' }).click();
	await expect(
		page.getByRole('link', { name: 'Abstellraum', exact: true })
	).toHaveCount(0);
});
