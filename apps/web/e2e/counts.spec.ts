import { expect, test, type Page } from '@playwright/test';
import { ensureAdminSignedIn } from './helpers';

const wide = (page: Page) =>
	page.evaluate(() => document.documentElement.scrollWidth);
const height = async (page: Page, id: string) =>
	(await page.getByTestId(id).first().boundingBox())!.height;

test('count a location while the stock goes on, and close it', async ({
	page,
}) => {
	await ensureAdminSignedIn(page);
	const space = `Inventur ${Date.now()}`;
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
		{ id, input: { modules: ['expiry', 'units', 'inventory'] } }
	);
	const place = (name: string, parentId?: string) =>
		api<{ id: string }>(
			'mutation ($input: CreateLocationInput!) { createLocation(input: $input) { id } }',
			{ input: { spaceId: id, name, parentId, type: 'shelf' } }
		);
	const hall = await place('Halle');
	const shelf = await place('Regal 1', hall.id);
	await place('Keller');
	const book = (type: string, quantity: string, product: object) =>
		api<{ movement: { product: { id: string } } }>(
			'mutation ($input: BookingInput!) { book(input: $input) { movement { product { id } } } }',
			{
				input: {
					movementId: crypto.randomUUID(),
					spaceId: id,
					type,
					locationId: shelf.id,
					quantity,
					...product,
				},
			}
		);
	const { movement } = await book('receive', '10', { productName: 'Dübel' });
	await book('receive', '5', { productName: 'Kreppband' });
	await page.reload();

	// Start one for the hall, its shelf comes along.
	await page.getByRole('link', { name: 'Inventur', exact: true }).click();
	await page.getByTestId('new-count').click();
	await page
		.getByTestId('count-places')
		.getByText('Halle', { exact: true })
		.click();
	await page.getByTestId('count-start').click();
	await page.getByTestId('counts').getByRole('link').click();
	await expect(page.getByTestId('count-progress')).toHaveText(
		'0 von 2 gezählt'
	);

	// On a phone: 8 of 10 are there.
	await page.setViewportSize({ width: 390, height: 844 });
	const row = (name: string) =>
		page.getByRole('row').filter({ hasText: name });
	const amount = row('Dübel').getByTestId('count-quantity');
	await expect(amount).toBeVisible();
	expect(await wide(page)).toBe(390);
	for (const control of ['count-submit', 'count-add', 'count-pdf'])
		expect(await height(page, control)).toBeGreaterThanOrEqual(44);
	expect((await amount.boundingBox())!.height).toBeGreaterThanOrEqual(40);
	await amount.fill('9');
	await amount.blur();
	await expect(row('Dübel')).toContainText('Soll 10');
	await expect(page.getByTestId('count-progress')).toHaveText(
		'1 von 2 gezählt'
	);

	// A date that is not in stock, typed and taken away again.
	const tape = row('Kreppband');
	await tape.getByTestId('count-single').click();
	const otherDate = tape.getByTestId('count-other-date');
	await otherDate.getByRole('spinbutton').first().click();
	await page.keyboard.type('01022031');
	await tape.getByTestId('count-add-date').click();
	await expect(tape.getByTestId('count-row')).toHaveCount(2);
	await expect(tape).toContainText('01.02.2031');
	expect(await wide(page)).toBe(390);
	for (const control of ['count-remove-date', 'count-add-date'])
		expect(await height(page, control)).toBeGreaterThanOrEqual(44);
	// Chosen in the calendar, which does not leave the line.
	await otherDate.getByRole('button', { name: 'Kalender öffnen' }).click();
	await page
		.locator('[data-scope="date-picker"][data-part="table-cell-trigger"]')
		.filter({ hasText: /^15$/ })
		.first()
		.click();
	await expect(tape.getByTestId('count-row')).toHaveCount(2);
	await tape.getByTestId('count-add-date').click();
	await expect(tape.getByTestId('count-row')).toHaveCount(3);
	await tape.getByTestId('count-remove-date').first().click();
	await tape.getByTestId('count-remove-date').click();
	await tape.getByTestId('count-single').click();
	await expect(tape.getByTestId('count-quantity')).toBeVisible();

	// Counted again: not submitted with an invalid amount, then without leaving
	// the field first.
	await amount.fill('8x');
	await amount.blur();
	await expect(row('Dübel').getByTestId('count-retry')).toBeVisible();
	await page.getByTestId('count-submit').click();
	await expect(page.getByTestId('count-unstored')).toContainText('Dübel');
	expect(await wide(page)).toBe(390);
	await amount.fill('8');
	await page.getByTestId('count-submit').click();
	await expect(page.getByRole('alertdialog')).toContainText(
		'1 Artikel ist nicht gezählt'
	);
	const submit = page
		.getByRole('alertdialog')
		.getByRole('button', { name: 'Zur Prüfung geben' });
	// It grows while it opens.
	await expect
		.poll(async () => (await submit.boundingBox())!.height)
		.toBeGreaterThanOrEqual(44);
	await submit.click();
	await expect(page.getByTestId('count-differences')).toContainText(
		'1 Differenz'
	);
	expect(await wide(page)).toBe(390);
	// Three are taken after the count: the difference stays 2.
	await book('consume', '3', { productId: movement.product.id });
	await page.reload();
	await page.setViewportSize({ width: 1280, height: 720 });
	await expect(row('Dübel')).toContainText('\u22122');
	await expect(row('Kreppband')).toContainText('nicht gezählt');
	await page.getByTestId('count-close').click();
	await page
		.getByRole('alertdialog')
		.getByRole('button', { name: 'Abschließen' })
		.click();
	await expect(page.getByTestId('count-name')).toBeVisible();
	await expect(
		page.getByText('abgeschlossen', { exact: true })
	).toBeVisible();
	const saved = page.waitForEvent('download');
	await page.getByTestId('count-pdf').click();
	expect((await saved).suggestedFilename()).toMatch(/\.pdf$/);

	// 10 - 3 taken - 2 missing; the uncounted one stays.
	const stock = await api<{ product: { name: string }; quantity: string }[]>(
		'query ($id: ID!) { stock(spaceId: $id) { product { name } quantity } }',
		{ id }
	);
	expect(
		Object.fromEntries(stock.map((s) => [s.product.name, s.quantity]))
	).toEqual({ Dübel: '5', Kreppband: '5' });
	await page.getByRole('link', { name: 'Verlauf' }).click();
	await page.getByTestId('history-count').click();
	await expect(page.getByTestId('count-name')).toHaveText('Halle');
});
