import { expect, test } from '@playwright/test';
import { ensureAdminSignedIn } from './helpers';

test('managers see who changed what, filter it and save it as CSV', async ({
	page,
}) => {
	await ensureAdminSignedIn(page);
	const space = `Protokoll ${Date.now()}`;
	await page.getByTestId('new-space').click();
	await page.getByLabel('Name').fill(space);
	await page.getByRole('button', { name: 'Bereich anlegen' }).click();
	await page.getByRole('main').getByRole('link', { name: space }).click();
	await expect(page.getByTestId('new-location')).toBeVisible();
	const id = page.url().split('/spaces/')[1]!.split(/[/?#]/)[0]!;
	const api = async (query: string, variables: object) => {
		const res = await page.request.post('/graphql', {
			headers: { origin: new URL(page.url()).origin },
			data: { query, variables },
		});
		expect(await res.json()).not.toHaveProperty('errors');
	};
	await api(
		'mutation ($input: CreateLocationInput!) { createLocation(input: $input) { id } }',
		{ input: { spaceId: id, name: 'Halle 7', type: 'room' } }
	);
	await api(
		'mutation ($id: ID!, $input: UpdateSpaceInput!) { updateSpace(id: $id, input: $input) { id } }',
		{ id, input: { name: `${space} neu` } }
	);

	await page.getByRole('link', { name: 'Verlauf', exact: true }).click();
	await page.getByTestId('view-changes').click();
	const row = (text: string) =>
		page.getByRole('row').filter({ hasText: text });
	await expect(row('Halle 7')).toBeVisible();
	await expect(row(`${space} neu`).first()).toContainText('→');

	await page.setViewportSize({ width: 390, height: 844 });
	await page.getByTestId('audit-area').selectOption('locations');
	await expect(row(`${space} neu`)).toHaveCount(0);
	await expect(row('Halle 7')).toBeVisible();
	expect(
		await page.evaluate(() => document.documentElement.scrollWidth)
	).toBe(390);
	for (const control of ['view-changes', 'audit-area', 'audit-csv'])
		expect(
			(await page.getByTestId(control).boundingBox())!.height
		).toBeGreaterThanOrEqual(44);

	const saved = page.waitForEvent('download');
	await page.getByTestId('audit-csv').click();
	const file = await saved;
	expect(file.suggestedFilename()).toMatch(/\.csv$/);
	const chunks: Buffer[] = [];
	for await (const chunk of await file.createReadStream())
		chunks.push(chunk as Buffer);
	const csv = Buffer.concat(chunks).toString();
	expect(csv).toContain('Halle 7');
	expect(csv).not.toContain(`${space} neu`);
});
