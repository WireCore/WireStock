import { expect, test } from '@playwright/test';
import { ensureAdminSignedIn } from './helpers';

test('a custom field: create, set, filter, export, import and delete', async ({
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
	// Other tests share the catalog: only articles of this category have it.
	const rating = `Schutzart ${stamp}`;
	const category = `Dosen ${stamp}`;
	const box = `Hohlwanddose ${stamp}`;
	const plain = `Verbindungsdose ${stamp}`;
	await page.getByTestId('new-space').waitFor();
	const spaceId = await api(
		'mutation ($input: CreateSpaceInput!) { createSpace(input: $input) { id } }',
		{ input: { name: `Felder ${stamp}`, mode: 'business' } }
	);
	const locationId = await api(
		'mutation ($input: CreateLocationInput!) { createLocation(input: $input) { id } }',
		{ input: { spaceId, name: 'Halle', type: 'room' } }
	);
	for (const name of [box, plain]) {
		const productId = await api(
			'mutation ($spaceId: ID!, $input: CreateProductInput!) { createProduct(spaceId: $spaceId, input: $input) { id } }',
			{ spaceId, input: { name, baseUnit: 'Stück', category } }
		);
		// The export lists the articles of the space.
		await api(
			'mutation ($input: BookingInput!) { book(input: $input) { movement { id } } }',
			{
				input: {
					movementId: crypto.randomUUID(),
					spaceId,
					type: 'receive',
					productId,
					locationId,
					quantity: '1',
				},
			}
		);
	}

	await page.goto('/settings');
	await page.getByTestId('custom-fields').click();
	await page.getByTestId('field-new').click();
	const dialog = page.getByRole('dialog');
	await dialog.getByTestId('field-name').fill(rating);
	const choices = dialog.getByTestId('field-choice');
	await choices.first().fill('IP20');
	await choices.first().press('Enter');
	await expect(choices.nth(1)).toBeFocused();
	await choices.nth(1).fill('IP44');
	await dialog.getByTestId('field-scope').selectOption('some');
	await dialog.getByText(category).click();
	await dialog.getByTestId('field-submit').click();
	await expect(dialog).toHaveCount(0);
	const row = page.locator('tbody tr', { hasText: rating });
	await expect(row).toContainText(category);

	// The article gets a value.
	await page.goto(`/spaces/${spaceId}/catalog`);
	const list = page.getByRole('main').getByRole('listitem');
	const search = page.getByTestId('catalog-search');
	await search.fill(box);
	await list.getByRole('button', { name: box }).click();
	await page.getByLabel(rating).selectOption('IP44');
	await page.getByTestId('save').click();
	await expect(page.getByTestId('save')).toHaveCount(0);

	// The filter finds it, and the one without.
	await search.fill('');
	await page.getByTestId('filter-field').selectOption(rating);
	await expect(list).toHaveCount(1);
	await expect(list).toContainText(box);
	await page.getByTestId('filter-value').selectOption('Ohne Wert');
	await expect(list).toContainText(plain);
	await expect(list).toHaveCount(1);
	await page.getByTestId('filter-value').selectOption('IP44');
	await expect(list).toContainText(box);

	const own = await page.request.get(
		`/api/v1/spaces/${spaceId}/export/products.csv?locale=de`
	);
	const csv = await own.text();
	expect(csv.split('\r\n')[0]).toContain(`;${rating}`);
	expect(csv.split('\r\n').find((l) => l.startsWith(box))).toMatch(/;IP44$/);

	// Its own file finds the column again; a wrong value is named.
	await page.goto(`/spaces/${spaceId}/import`);
	await page.locator('input[type="file"]').setInputFiles({
		name: 'artikel.csv',
		mimeType: 'text/csv',
		buffer: Buffer.from(
			`Name;${rating}\r\n${plain};IP20\r\n${box};IP99\r\n`
		),
	});
	await expect(page.getByTestId('import-field').nth(1)).toHaveValue(
		/^custom:/
	);
	await page.getByTestId('import-next').click();
	await expect(page.getByTestId('import-counts')).toHaveText(
		/ergänzt\s*1.*Fehler\s*1/
	);
	await expect(page.locator('tbody')).toContainText('IP99');
	await page.getByTestId('import-start').click();
	await expect(page.getByTestId('import-done')).toBeVisible();

	// Both have a value now; the field goes with a question that says so.
	await page.goto(`/spaces/${spaceId}/fields`);
	await row.getByRole('button', { name: `${rating} löschen` }).click();
	const question = page.getByRole('alertdialog');
	await expect(question).toContainText('2 Artikel haben einen Wert');
	await question.getByRole('button', { name: 'Löschen' }).click();
	await expect(row).toHaveCount(0);
});
