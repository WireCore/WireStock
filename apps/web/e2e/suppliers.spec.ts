import { expect, test } from '@playwright/test';
import { ensureAdminSignedIn } from './helpers';

test('create a supplier, assign two articles, see them at the product', async ({
	page,
}) => {
	await ensureAdminSignedIn(page);
	const stamp = Date.now();
	const space = `Einkauf ${stamp}`;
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
	const api = async (query: string, variables: object) => {
		const res = await page.request.post('/graphql', {
			headers: { origin: new URL(page.url()).origin },
			data: { query, variables },
		});
		expect(await res.json()).not.toHaveProperty('errors');
	};
	await api(
		'mutation ($id: ID!, $input: UpdateSpaceInput!) { updateSpace(id: $id, input: $input) { id } }',
		{ id, input: { modules: ['orders'] } }
	);
	const breaker = `LS-Schalter ${stamp}`;
	const cable = `NYM-J ${stamp}`;
	for (const [name, baseUnit] of [
		[breaker, 'Stück'],
		[cable, 'm'],
	])
		await api(
			'mutation ($spaceId: ID!, $input: CreateProductInput!) { createProduct(spaceId: $spaceId, input: $input) { id } }',
			{ spaceId: id, input: { name, baseUnit } }
		);
	await page.reload();
	const tabs = page.getByRole('navigation', { name: `Bereich ${space}` });
	const dialog = page.getByRole('dialog');

	await tabs.getByRole('link', { name: 'Bestellungen' }).click();
	await page.getByRole('link', { name: 'Lieferanten' }).click();
	const supplier = `Großhandel ${stamp}`;
	await page.getByTestId('supplier-new').click();
	await page.getByTestId('supplier-name').fill(supplier);
	await page.getByTestId('supplier-customer-number').fill('K-48213');
	await page.getByLabel('Übliche Lieferzeit').fill('2');
	await page.getByTestId('supplier-save').click();
	await expect(page.getByTestId('assign')).toBeVisible();

	for (const [name, orderNumber, price] of [
		[breaker, 'EN-20416', '2,40'],
		[cable, 'EN-10315', '0.7425'],
	]) {
		await page.getByTestId('assign').click();
		await dialog.getByTestId('entry-search').fill(name!);
		await dialog
			.getByTestId('pick-option')
			.filter({ hasText: name! })
			.click();
		await dialog.getByTestId('order-number').fill(orderNumber!);
		await dialog.getByTestId('price').fill(price!);
		await page.keyboard.press('Enter');
		await expect(dialog).toHaveCount(0);
	}
	const table = page.getByTestId('supplier-products');
	await expect(table).toContainText('2,40 € / Stück');
	await expect(table).toContainText('0,7425 € / m');
	await expect(
		page.getByTestId('supplier-row').filter({ hasText: supplier })
	).toContainText('2 Artikel');

	// Typed and not saved: leaving asks.
	await page.getByTestId('supplier-name').fill('Vertippt');
	await tabs.getByRole('link', { name: 'Katalog' }).click();
	await page.getByRole('button', { name: 'Weiter bearbeiten' }).click();
	await expect(page.getByTestId('supplier-name')).toHaveValue('Vertippt');
	await tabs.getByRole('link', { name: 'Katalog' }).click();
	await page.getByRole('button', { name: 'Verwerfen' }).click();

	const purchase = page.getByTestId('product-purchase');
	for (const [name, price] of [
		[breaker, '2,40 € / Stück'],
		[cable, '0,7425 € / m'],
	]) {
		await page.getByRole('button', { name, exact: true }).click();
		await expect(purchase).toContainText(supplier);
		await expect(purchase).toContainText('Bevorzugt');
		await expect(purchase).toContainText(price!);
		await expect(purchase).toContainText('2 Tage');
	}

	// Neither the back button nor Escape drops what was typed.
	await purchase.getByTestId('entry-edit').click();
	await dialog.getByTestId('order-number').fill('EN-7');
	const stay = page.getByRole('button', { name: 'Weiter bearbeiten' });
	for (const leave of [
		() => page.goBack(),
		() => page.keyboard.press('Escape'),
	]) {
		await leave();
		await stay.click();
		await expect(stay).toHaveCount(0);
		await expect(dialog.getByTestId('order-number')).toHaveValue('EN-7');
	}
	await dialog.getByTestId('entry-save').click();
	await expect(dialog).toHaveCount(0);
	await expect(purchase).toContainText('EN-7');
	await expect(purchase).toContainText('0,7425 € / m');
});
