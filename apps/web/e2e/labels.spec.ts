import { expect, test, type Page } from '@playwright/test';
import { ADMIN_EMAIL, ensureAdminSignedIn, PASSWORD } from './helpers';

const wide = (page: Page) =>
	page.evaluate(() => document.documentElement.scrollWidth);
const height = async (page: Page, id: string) =>
	(await page.getByTestId(id).boundingBox())!.height;

test('print labels, and open one signed out', async ({ page, browser }) => {
	await ensureAdminSignedIn(page);
	const space = `Etiketten ${Date.now()}`;
	await page.getByTestId('new-space').click();
	await page.getByLabel('Name').fill(space);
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
	const place = (name: string, parentId?: string) =>
		api<{ id: string }>(
			'mutation ($input: CreateLocationInput!) { createLocation(input: $input) { id } }',
			{ input: { spaceId: id, name, parentId, type: 'shelf' } }
		);
	const hall = await place('Halle');
	const shelf = await place('Regal 1', hall.id);
	await place('Regal 2', hall.id);
	await place('Transporter HH-EB 204');
	for (const name of ['Dübel', 'Nägel'])
		await api(
			'mutation ($input: BookingInput!) { book(input: $input) { movement { id } } }',
			{
				input: {
					movementId: crypto.randomUUID(),
					spaceId: id,
					type: 'receive',
					locationId: shelf.id,
					productName: `${name} ${space}`,
					quantity: '3',
				},
			}
		);
	await page.reload();

	// Locations, a parent with what is in it.
	await page.getByTestId('labels').click();
	const list = page.getByTestId('labels-list');
	await list.getByText('Halle', { exact: true }).click();
	const count = page.getByTestId('labels-count');
	await expect(count).toHaveText('3 Etiketten auf 1 Bogen');
	const preview = page.getByTestId('labels-preview');
	await expect(preview.getByRole('img')).toHaveCount(3);
	const saved = page.waitForEvent('download');
	await page.getByTestId('labels-print').click();
	expect((await saved).suggestedFilename()).toBe(`Etiketten ${space}.pdf`);

	// On a phone, from the page of a location.
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto(`/spaces/${id}/locations/${shelf.id}`);
	await expect(page.getByTestId('label-location')).toBeVisible();
	expect(await wide(page)).toBe(390);
	for (const control of ['label-location', 'labels'])
		expect(await height(page, control)).toBeGreaterThanOrEqual(44);
	await page.getByTestId('label-location').click();
	await expect(count).toHaveText('1 Etikett auf 1 Bogen');
	await expect(preview).toContainText('Regal 1');
	expect(await wide(page)).toBe(390);
	for (const control of ['labels-format', 'labels-print', 'labels-locations'])
		expect(await height(page, control)).toBeGreaterThanOrEqual(44);
	for (const row of await list.locator('label').all())
		expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
	await page.getByTestId('labels-format').selectOption('roll62');
	await expect(count).toHaveText('1 Etikett');

	// Products from the selection of the stock list; it survives a reload.
	await page.setViewportSize({ width: 1280, height: 720 });
	await page.goto(`/spaces/${id}`);
	await page.locator('thead label').click();
	await page.getByTestId('bulk-labels').click();
	await expect(count).toHaveText('2 Etiketten auf 1 Bogen');
	await page.reload();
	await expect(preview).toContainText('Nägel');

	// The link in the code, on a device that is not signed in.
	const [label] = await api<{ url: string }[]>(
		'mutation ($spaceId: ID!, $ids: [ID!]!) { labels(spaceId: $spaceId, kind: location, ids: $ids) { url } }',
		{ spaceId: id, ids: [shelf.id] }
	);
	expect(label!.url).toMatch(/\/q\/l\/[2-9a-z]{10}$/);
	const context = await browser.newContext({
		viewport: { width: 390, height: 844 },
	});
	const phone = await context.newPage();
	await phone.goto(label!.url);
	await expect(phone).toHaveURL(/\/login\?to=/);
	await signIn(phone);
	await expect(phone).toHaveURL(`/spaces/${id}/locations/${shelf.id}`);
	await expect(phone.getByRole('main')).toContainText('Regal 1');
	await phone.goto('/q/p/zzzzzzzzzz');
	await expect(phone.getByTestId('label-unknown')).toBeVisible();
	expect(await wide(phone)).toBe(390);
	await phone.getByRole('link', { name: 'Zu den Bereichen' }).click();
	await expect(phone).toHaveURL(/\/$/);
	await context.close();
});

async function signIn(page: Page) {
	await page.getByLabel('E-Mail').fill(ADMIN_EMAIL);
	await page.getByLabel('Passwort', { exact: true }).fill(PASSWORD);
	await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
}
