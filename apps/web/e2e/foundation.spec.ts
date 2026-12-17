import { expect, test } from '@playwright/test';

const PASSWORD = 'correct-horse-battery-staple';

test('setup, share a space and sign in as the invitee', async ({ page }) => {
	await page.goto('/setup');
	await page.getByLabel('E-Mail').fill('admin@example.test');
	await page.getByLabel('Passwort').fill(PASSWORD);
	await page.getByRole('button', { name: 'Konto anlegen' }).click();

	await page.getByRole('button', { name: 'Neuer Bereich' }).click();
	await page.getByLabel('Name').fill('Zuhause');
	await page.getByRole('button', { name: 'Bereich anlegen' }).click();
	await expect(page.getByText('Haushalt')).toBeVisible();

	await page.getByRole('link', { name: 'Mitglieder' }).click();
	await page.getByLabel('E-Mail').fill('anna@example.test');
	await page.getByLabel('Rolle').selectOption('member');
	await page.getByTestId('share').click();
	const link = await page.getByTestId('new-invite-link').inputValue();
	expect(link).toContain('/register?invite=');

	await page.getByRole('button', { name: 'Abmelden' }).click();
	await page.goto(link);
	await page.getByLabel('E-Mail').fill('anna@example.test');
	await page.getByLabel('Passwort').fill(PASSWORD);
	await page.getByRole('button', { name: 'Registrieren' }).click();

	await expect(page.getByText('Zuhause')).toBeVisible();
	await expect(page.getByText('Mitglied', { exact: false })).toBeVisible();
	await expect(page.getByRole('link', { name: 'Einstellungen' })).toHaveCount(
		0
	);
});
