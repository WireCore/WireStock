import { expect, test } from '@playwright/test';
import { ensureAdminSignedIn, PASSWORD } from './helpers';

test('setup, share a space and sign in as the invitee', async ({ page }) => {
	await ensureAdminSignedIn(page);

	await page.getByRole('button', { name: 'Neuer Bereich' }).click();
	await page.getByLabel('Name').fill('Zuhause');
	await page.getByRole('button', { name: 'Bereich anlegen' }).click();
	// Other specs may have created spaces; use the card of this one.
	const card = page
		.getByRole('main')
		.getByText('Zuhause')
		.locator('xpath=ancestor::*[.//a[normalize-space()="Mitglieder"]][1]');
	await expect(card).toContainText('Haushalt');
	await card.getByRole('link', { name: 'Mitglieder' }).click();
	await page.getByLabel('E-Mail').fill('anna@example.test');
	await page.getByLabel('Rolle').selectOption('member');
	await page.getByTestId('share').click();
	const link = await page.getByTestId('new-invite-link').inputValue();
	expect(link).toContain('/register?invite=');

	await page.getByRole('button', { name: 'Konto von' }).click();
	await page.getByRole('menuitem', { name: 'Abmelden' }).click();
	await page.goto(link);
	// Prefilled from the invitation and locked.
	await expect(page.getByLabel('E-Mail')).toHaveValue('anna@example.test');
	await expect(page.getByLabel('E-Mail')).toBeDisabled();
	await page.getByLabel('Passwort', { exact: true }).fill(PASSWORD);
	await page.getByRole('button', { name: 'Registrieren' }).click();

	await expect(page.getByRole('main').getByText('Zuhause')).toBeVisible();
	await expect(page.getByText('Mitglied', { exact: false })).toBeVisible();
	// The space settings; the sidebar has the account settings link.
	await expect(
		page.getByRole('main').getByRole('link', { name: 'Einstellungen' })
	).toHaveCount(0);
});
