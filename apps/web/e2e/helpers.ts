import type { Page } from '@playwright/test';

export const ADMIN_EMAIL = 'admin@example.test';
export const PASSWORD = 'correct-horse-battery-staple';

// Sets the admin up on a fresh database, otherwise signs the existing admin in.
export async function ensureAdminSignedIn(page: Page) {
	await page.goto('/setup');
	const submit = page.getByRole('button', {
		name: /^(Konto anlegen|Anmelden)$/,
	});
	await submit.waitFor();
	await page.getByLabel('E-Mail').fill(ADMIN_EMAIL);
	await page.getByLabel('Passwort', { exact: true }).fill(PASSWORD);
	await submit.click();
}
