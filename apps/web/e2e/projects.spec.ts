import { expect, test } from '@playwright/test';
import { ensureAdminSignedIn } from './helpers';

test('material goes on a project, a part comes back', async ({ page }) => {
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
		{ input: { name: `Werkstatt ${stamp}`, mode: 'business' } }
	);
	await api(
		'mutation ($id: ID!, $input: UpdateSpaceInput!) { updateSpace(id: $id, input: $input) { id } }',
		{ id: spaceId, input: { modules: ['projects', 'batches'] } }
	);
	const locationId = await api(
		'mutation ($input: CreateLocationInput!) { createLocation(input: $input) { id } }',
		{ input: { spaceId, name: 'Halle', type: 'room' } }
	);
	const stock = async (input: object, quantity: string, lot?: string) => {
		const productId = await api(
			'mutation ($spaceId: ID!, $input: CreateProductInput!) { createProduct(spaceId: $spaceId, input: $input) { id } }',
			{ spaceId, input }
		);
		const res = await page.request.post('/graphql', {
			headers: { origin: new URL(page.url()).origin },
			data: {
				query: 'mutation ($input: BookingInput!) { book(input: $input) { movement { id } } }',
				variables: {
					input: {
						movementId: crypto.randomUUID(),
						spaceId,
						type: 'receive',
						productId,
						locationId,
						quantity,
						...(lot && { lotCode: lot }),
					},
				},
			},
		});
		expect(await res.json()).not.toHaveProperty('errors');
	};
	await stock({ name: 'Mantelleitung', baseUnit: 'm' }, '100');
	await stock(
		{ name: 'Montagekleber', baseUnit: 'Stück', tracking: 'batch' },
		'6',
		'K-1'
	);

	await page.goto(`/spaces/${spaceId}/projects`);
	await page.getByTestId('project-new').click();
	const name = `Neubau Lindenhof ${stamp}`;
	await page.getByTestId('project-name').fill(name);
	await page.getByTestId('project-number').fill(`P-${stamp}`);
	await page.getByTestId('project-customer').fill('Petersen Bau');
	await page.getByTestId('project-submit').click();
	await expect(page.getByTestId('project-title')).toHaveText(name);
	const status = page.getByTestId('project-status');
	await expect(status).toHaveText('geplant');

	const dialog = page.getByRole('dialog');
	const take = async (what: string, quantity: string) => {
		await page.getByTestId('project-take').click();
		await dialog.getByTestId('take-search').fill(what);
		await dialog.getByRole('button', { name: what }).click();
		await expect(dialog.getByTestId('project')).toHaveValue(
			`${name}, P-${stamp}`
		);
		await dialog.getByTestId('quantity').fill(quantity);
		await dialog.getByTestId('book-submit').click();
		await expect(dialog).toHaveCount(0);
	};
	await take('Mantelleitung', '18,5');
	await expect(status).toHaveText('läuft');
	await take('Montagekleber', '4');

	const material = page.getByTestId('project-material');
	const cable = material.getByRole('row').filter({ hasText: 'Mantell' });
	const glue = material.getByRole('row').filter({ hasText: 'kleber' });
	await expect(cable).toContainText('18,5 m');
	await expect(glue).toContainText('4 Stück');

	await glue.getByTestId('project-back').click();
	await expect(dialog).toContainText('K-1');
	await dialog.getByTestId('back-quantity').fill('5');
	await dialog.getByTestId('back-location').selectOption(locationId);
	await dialog.getByTestId('back-submit').click();
	await expect(dialog).toContainText('Höchstens 4 Stück');
	await dialog.getByTestId('back-quantity').fill('1');
	await dialog.getByTestId('back-submit').click();
	await expect(dialog).toHaveCount(0);
	await expect(glue).toContainText('3 Stück');

	const href = await page.getByTestId('project-csv').getAttribute('href');
	const csv = await (await page.request.get(href!)).text();
	expect(csv).toContain('Mantelleitung');
	expect(csv).toMatch(/Montagekleber.*3/);

	// Elsewhere the last project is offered and set only when it is taken; a
	// text that chose none is refused until it is gone.
	await page.goto(`/spaces/${spaceId}`);
	await page
		.getByRole('row')
		.filter({ hasText: 'Mantell' })
		.getByTestId('consume')
		.click();
	const field = dialog.getByTestId('project');
	await expect(field).toHaveValue('');
	await field.pressSequentially('Linden');
	// A click by a script or a screen reader leaves the focus in the field.
	await dialog
		.getByTestId('book-submit')
		.evaluate((button: HTMLElement) => button.click());
	await expect(field).toBeFocused();
	await expect(dialog).toContainText('ist kein gewähltes Projekt');
	await dialog.getByTestId('book-submit').click();
	await expect(dialog).toContainText('ist kein gewähltes Projekt');
	await expect(field).toHaveValue('Linden');
	await dialog.getByTestId('book-submit').click();
	await expect(dialog).toContainText('ist kein gewähltes Projekt');
	await field.fill('');
	await field.blur();
	await expect(dialog).not.toContainText('ist kein gewähltes Projekt');
	await field.fill('Linden');
	await page.getByRole('option', { name }).click();
	await expect(field).toHaveValue(`${name}, P-${stamp}`);
	// Typed over, and the same one chosen again: by keyboard, then by mouse.
	for (const again of [
		async () => {
			await field.press('ArrowDown');
			await field.press('Enter');
		},
		() => page.getByRole('option', { name }).click(),
	]) {
		await field.fill('Linden');
		await dialog
			.getByTestId('book-submit')
			.evaluate((button: HTMLElement) => button.click());
		await expect(dialog).toContainText('ist kein gewähltes Projekt');
		await expect(page.getByRole('option', { name })).toBeVisible();
		await again();
		await expect(field).toHaveValue(`${name}, P-${stamp}`);
		await expect(dialog).not.toContainText('ist kein gewähltes Projekt');
	}
	await dialog.getByTestId('book-submit').click();
	await expect(dialog).toHaveCount(0);

	await page.goto(`/spaces/${spaceId}/history`);
	await expect(page.getByTestId('history-project')).toHaveCount(4);
	await page.getByTestId('history-project').first().click();
	await expect(cable).toContainText('19,5 m');
	await page.getByTestId('project-toggle').click();
	await page.getByRole('button', { name: 'Abschließen' }).last().click();
	await expect(status).toHaveText('abgeschlossen');
	await expect(page.getByTestId('project-take')).toHaveCount(0);
	await page.getByTestId('project-all').click();
	await page.getByTestId('project-search').fill(name);
	await expect(page.getByTestId('projects-none')).toBeVisible();
	await page.getByTestId('projects-closed').click();
	await expect(page.getByTestId('project-link')).toHaveText(name);
});
