import { expect, test } from '@playwright/test';
import { ensureAdminSignedIn } from './helpers';

test('hand a device out by its number, see who has it, take it back', async ({
	page,
}) => {
	await ensureAdminSignedIn(page);
	const space = `Ausgabe ${Date.now()}`;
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
		{ id, input: { modules: ['serials', 'assignments'] } }
	);
	const shelf = await api<{ id: string }>(
		'mutation ($input: CreateLocationInput!) { createLocation(input: $input) { id } }',
		{ input: { spaceId: id, name: 'Regal 1', type: 'shelf' } }
	);
	const name = `Akkuschrauber ${Date.now()}`;
	const product = await api<{ id: string }>(
		'mutation ($spaceId: ID!, $input: CreateProductInput!) { createProduct(spaceId: $spaceId, input: $input) { id } }',
		{
			spaceId: id,
			input: { name, baseUnit: 'Stück', tracking: 'serial' },
		}
	);
	await api(
		'mutation ($input: BookingInput!) { book(input: $input) { lotMissing } }',
		{
			input: {
				movementId: crypto.randomUUID(),
				spaceId: id,
				type: 'receive',
				productId: product.id,
				locationId: shelf.id,
				quantity: '2',
				lotCodes: ['AG-1', 'AG-2'],
			},
		}
	);
	await page.reload();
	const tabs = page.getByRole('navigation', { name: `Bereich ${space}` });
	const dialog = page.getByRole('dialog');

	// Enter finds the device, the button books.
	await tabs.getByRole('link', { name: 'Ausgabe' }).click();
	await page.getByTestId('issue-device').click();
	await dialog.getByTestId('issue-search').fill('AG-1');
	await page.keyboard.press('Enter');
	await expect(dialog.getByTestId('issue-chosen')).toContainText(
		'AG-1, liegt in Regal 1'
	);
	await dialog.getByTestId('issue-person').selectOption('free');
	await dialog.getByTestId('issue-name').fill('Anton Weiß');
	await dialog.getByTestId('issue-submit').click();
	await expect(dialog).toHaveCount(0);
	await expect(
		page.getByRole('row').filter({ hasText: 'AG-1' })
	).toContainText('Anton Weiß');
	await page.getByText('Personen', { exact: true }).click();
	const person = page.getByTestId('assignment-person');
	await expect(person).toContainText('Ohne WireStock-Konto');
	await expect(person).toContainText('AG-1');

	// Received again: refused with who has it; the return opens on top and the
	// receipt stays as it was typed.
	await tabs.getByRole('link', { name: 'Bestand' }).click();
	await page.getByTestId('book-receive').click();
	await page.getByTestId('product-search').fill(name);
	await page.getByTestId('product-option').first().click();
	await page.getByTestId('quantity').fill('2');
	await page.getByTestId('location').selectOption(shelf.id);
	await dialog.getByTestId('serial').nth(0).fill('AG-1');
	await dialog.getByTestId('serial').nth(1).fill('AG-3');
	await page.getByTestId('book-submit').click();
	await expect(dialog).toContainText('AG-1 (ausgegeben an Anton Weiß)');
	await page.getByTestId('return-issued').click();
	const back = page.getByTestId('return-form');
	await expect(back.getByTestId('return-location')).toHaveValue(shelf.id);
	await back.getByTestId('return-note').fill('Akku lädt langsam');
	await page.getByTestId('return-submit').click();
	await expect(back).toHaveCount(0);
	await expect(dialog.getByTestId('serial')).toHaveCount(1);
	await expect(dialog.getByTestId('serial')).toHaveValue('AG-3');
	await page.getByTestId('book-submit').click();
	await expect(dialog).toHaveCount(0);

	// The device tells it all.
	await tabs.getByRole('link', { name: 'Katalog' }).click();
	await page.getByRole('button', { name, exact: true }).click();
	await page.getByText('Seriennummern', { exact: true }).click();
	await expect(page.getByTestId('figures')).toContainText('Verfügbar3 Stück');
	await page.getByTestId('device-row').filter({ hasText: 'AG-1' }).click();
	const steps = page.getByTestId('way').getByRole('listitem');
	await expect(steps).toHaveCount(3);
	await expect(steps.nth(1)).toContainText('An Anton Weiß ausgegeben');
	await expect(steps.nth(2)).toContainText('Rückgabe von Anton Weiß');
	await expect(steps.nth(2)).toContainText('Akku lädt langsam');
	await tabs.getByRole('link', { name: 'Ausgabe' }).click();
	await expect(page.getByText('Kein Gerät ausgegeben')).toBeVisible();
});
