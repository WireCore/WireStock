import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { ensureAdminSignedIn } from './helpers';

test('low stock, proposal, another amount, order, file, list', async ({
	page,
}) => {
	await ensureAdminSignedIn(page);
	const stamp = Date.now();
	const api = async (query: string, variables: object) => {
		const res = await page.request.post('/graphql', {
			headers: { origin: new URL(page.url()).origin },
			data: { query, variables },
		});
		const answer = (await res.json()) as {
			data: Record<string, { id: string }>;
		};
		expect(answer).not.toHaveProperty('errors');
		return Object.values(answer.data)[0]!.id;
	};
	await page.getByTestId('new-space').waitFor();
	const spaceId = await api(
		'mutation ($input: CreateSpaceInput!) { createSpace(input: $input) { id } }',
		{ input: { name: `Bestellen ${stamp}`, mode: 'business' } }
	);
	await api(
		'mutation ($id: ID!, $input: UpdateSpaceInput!) { updateSpace(id: $id, input: $input) { id } }',
		{
			id: spaceId,
			input: { modules: ['orders', 'minStock', 'shopping'] },
		}
	);
	const supplier = `Großhandel ${stamp}`;
	const supplierId = await api(
		'mutation ($spaceId: ID!, $input: CreateSupplierInput!) { createSupplier(spaceId: $spaceId, input: $input) { id } }',
		{ spaceId, input: { name: supplier, leadTimeDays: 2 } }
	);
	const breaker = `LS-Schalter ${stamp}`;
	const tape = `Isolierband ${stamp}`;
	for (const name of [breaker, tape]) {
		const productId = await api(
			'mutation ($spaceId: ID!, $input: CreateProductInput!) { createProduct(spaceId: $spaceId, input: $input) { id } }',
			{ spaceId, input: { name, baseUnit: 'Stück' } }
		);
		await api(
			'mutation ($spaceId: ID!, $productId: ID!, $input: ProductSettingInput!) { setProductSetting(spaceId: $spaceId, productId: $productId, input: $input) { minQuantity } }',
			{
				spaceId,
				productId,
				input: { minQuantity: '30', revision: 0 },
			}
		);
		if (name === breaker)
			await api(
				'mutation ($spaceId: ID!, $input: SupplierProductInput!) { setSupplierProduct(spaceId: $spaceId, input: $input) { preferred } }',
				{
					spaceId,
					input: {
						supplierId,
						productId,
						orderNumber: 'EN-20416',
						price: '2.4',
					},
				}
			);
	}

	await page.goto(`/spaces/${spaceId}/shopping`);
	const listed = page.getByTestId('shopping-item');
	await expect(listed).toHaveCount(2);
	await page
		.getByRole('navigation', { name: 'Bereich Bestellen' })
		.getByRole('link', { name: 'Bestellungen' })
		.click();
	await page.getByTestId('order-new').click();
	const group = page.getByTestId('order-group');
	await expect(group).toContainText('Lieferzeit 2 Tage');
	await expect(group.getByTestId('line-amount')).toHaveValue('30');
	await expect(group.getByTestId('order-total')).toHaveText('72,00 €');
	await expect(page.getByTestId('order-loose')).toContainText(tape);
	await group.getByTestId('line-amount').fill('24');
	await expect(group.getByTestId('order-total')).toHaveText('57,60 €');
	await group.getByTestId('order-place').click();
	const question = page.getByRole('alertdialog');
	await expect(question).toContainText('schickt nichts an den Lieferanten');
	await question.getByRole('button', { name: 'Bestellen' }).click();
	const done = page.getByTestId('order-done');
	// The year is the one of the space's time zone.
	const number = /B-\d{4}-\d{3}/;
	await expect(done).toContainText(number);

	await done.getByTestId('order-open').click();
	await expect(page.getByTestId('order-state')).toHaveText('bestellt');
	await expect(page.getByTestId('order-course')).toContainText('Bestellt');
	const download = page.waitForEvent('download');
	await page.getByTestId('order-pdf').click();
	const file = await download;
	expect(file.suggestedFilename()).toMatch(
		/^B-\d{4}-\d{3}-Großhandel-\d+-Bestellung-.+\.pdf$/
	);
	// eslint-disable-next-line security/detect-non-literal-fs-filename -- the browser's own download
	expect((await readFile(await file.path())).subarray(0, 5).toString()).toBe(
		'%PDF-'
	);

	// 24 of 30 are on their way: six are still proposed.
	await page.goto(`/spaces/${spaceId}/orders/new`);
	await expect(group.getByTestId('line-amount')).toHaveValue('6');
	await expect(group.getByTestId('line-on-order')).toHaveText('24 bestellt');
	await page.goto(`/spaces/${spaceId}/shopping`);
	await expect(listed.filter({ hasText: breaker })).toContainText(
		'24 Stück bestellt'
	);

	await page.goto(`/spaces/${spaceId}/orders`);
	await page.getByTestId('order-search').fill(breaker);
	const row = page.getByRole('row').filter({ hasText: number });
	await expect(row).toContainText(supplier);
	await expect(row).toContainText('0 von 1 Position');
	await expect(row).toContainText('57,60 €');
});
