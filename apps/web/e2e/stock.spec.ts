import { expect, test, type Page } from '@playwright/test';

const PASSWORD = 'correct-horse-battery-staple';

// Local date `YYYY-MM-DD`, as the date input expects it.
function inDays(days: number): string {
	const d = new Date();
	d.setDate(d.getDate() + days);
	const p = (n: number) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

async function createLocation(
	page: Page,
	name: string,
	parent: string,
	movable = false
) {
	await page.getByTestId('new-location').click();
	const form = page.locator('form');
	await form.getByLabel('Name').fill(name);
	if (parent)
		await form.getByLabel('Innerhalb von').selectOption({ label: parent });
	if (movable) await form.getByText('Beweglicher Behälter').click();
	await form.getByRole('button', { name: 'Speichern' }).click();
	await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
}

test('household stock flow', async ({ page }) => {
	// The first run sets the admin up; after foundation.spec.ts the admin exists.
	await page.goto('/setup');
	const submit = page.getByRole('button', {
		name: /^(Konto anlegen|Anmelden)$/,
	});
	await submit.waitFor();
	await page.getByLabel('E-Mail').fill('admin@example.test');
	await page.getByLabel('Passwort').fill(PASSWORD);
	await submit.click();

	await page.getByRole('button', { name: 'Neuer Bereich' }).click();
	await page.getByLabel('Name').fill('Zuhause');
	await page.getByRole('button', { name: 'Bereich anlegen' }).click();
	await page.getByRole('link', { name: 'Öffnen' }).last().click();

	await createLocation(page, 'Küche', '');
	await createLocation(page, 'Kühlschrank', 'Küche');
	await createLocation(page, 'Kühltasche', 'Küche', true);

	// Receive 2 Milch into the fridge, best before in 3 days.
	await page.getByTestId('book-receive').click();
	await page.getByTestId('mode-name').click();
	await page.getByTestId('product-name').fill('Milch');
	await page
		.getByTestId('location')
		.selectOption({ label: 'Küche / Kühlschrank' });
	await page.getByTestId('quantity').fill('2');
	await page.getByTestId('expires-on').fill(inDays(3));
	await page.getByRole('button', { name: 'Buchen' }).click();
	const row = page.locator('li', { hasText: 'Milch' });
	await expect(row).toContainText('2 Stück');

	// Consume 1.
	await row.getByTestId('consume').click();
	await page.getByTestId('quantity').fill('1');
	await page.getByRole('button', { name: 'Buchen' }).click();
	await expect(row).toContainText('1 Stück');
	await expect(row).not.toContainText('2 Stück');

	// The expiring filter still shows it.
	await page.getByTestId('expiring').check();
	await expect(row).toBeVisible();
	await page.getByTestId('expiring').uncheck();

	// History lists both movements.
	await page.getByRole('button', { name: 'Verlauf' }).click();
	await expect(page.getByText('Eingelagert')).toBeVisible();
	await expect(page.getByText('Verbraucht')).toBeVisible();
	await page.getByRole('button', { name: 'Bestand' }).click();

	// Move 1 Milch into the bag.
	await row.getByTestId('move').click();
	await page
		.getByTestId('to-location')
		.selectOption({ label: 'Küche / Kühltasche' });
	await page.getByTestId('quantity').fill('1');
	await page.getByRole('button', { name: 'Buchen' }).click();
	await expect(row).toContainText('Kühltasche');

	// Move the bag to the top level; the milk stays in it.
	await page
		.locator('li', {
			has: page.getByRole('button', { name: 'Kühltasche', exact: true }),
		})
		.getByRole('button', { name: 'Verschieben' })
		.click();
	await page
		.getByTestId('move-target')
		.selectOption({ label: 'Oberste Ebene' });
	await page.getByTestId('move-confirm').click();
	await expect(page.getByTestId('move-target')).toHaveCount(0);
	await expect(row).toContainText('Kühltasche');
	await expect(row).toContainText('1 Stück');
	await expect(row).not.toContainText('2 Stück');
	await page.getByRole('button', { name: 'Verlauf' }).click();
	await expect(page.getByText('Behälter verschoben')).toBeVisible();
});
