import { expect, test } from '@playwright/test';
import { ensureAdminSignedIn } from './helpers';

test('a starting price, an order, a project and the stock value', async ({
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
	// Other tests share the catalog.
	const cable = `Mantelleitung ${stamp}`;
	const project = `Neubau ${stamp}`;
	await page.getByTestId('new-space').waitFor();
	const spaceId = await api(
		'mutation ($input: CreateSpaceInput!) { createSpace(input: $input) { id } }',
		{ input: { name: `Lagerwert ${stamp}`, mode: 'business' } }
	);
	await api(
		'mutation ($id: ID!, $input: UpdateSpaceInput!) { updateSpace(id: $id, input: $input) { id } }',
		{
			id: spaceId,
			input: { modules: ['orders', 'projects', 'valuation'] },
		}
	);
	const hall = await api(
		'mutation ($input: CreateLocationInput!) { createLocation(input: $input) { id } }',
		{ input: { spaceId, name: 'Halle', type: 'room' } }
	);
	const productId = await api(
		'mutation ($spaceId: ID!, $input: CreateProductInput!) { createProduct(spaceId: $spaceId, input: $input) { id } }',
		{
			spaceId,
			input: {
				name: cable,
				baseUnit: 'm',
				category: 'Leitungen',
			},
		}
	);
	await api(
		'mutation ($input: BookingInput!) { book(input: $input) { movement { id } } }',
		{
			input: {
				movementId: crypto.randomUUID(),
				spaceId,
				type: 'receive',
				productId,
				locationId: hall,
				quantity: '60',
			},
		}
	);
	const supplierId = await api(
		'mutation ($spaceId: ID!, $input: CreateSupplierInput!) { createSupplier(spaceId: $spaceId, input: $input) { id } }',
		{ spaceId, input: { name: `Kabel Nord ${stamp}` } }
	);
	await api(
		'mutation ($spaceId: ID!, $input: SupplierProductInput!) { setSupplierProduct(spaceId: $spaceId, input: $input) { supplier { id } } }',
		{ spaceId, input: { supplierId, productId, price: '0.74' } }
	);
	const orderId = await api(
		'mutation ($spaceId: ID!, $input: CreateOrderInput!) { createOrder(spaceId: $spaceId, input: $input, place: true) { id } }',
		{
			spaceId,
			input: {
				id: crypto.randomUUID(),
				supplierId,
				locationId: hall,
				lines: [{ productId, quantity: '60' }],
			},
		}
	);
	await api(
		'mutation ($spaceId: ID!, $input: CreateProjectInput!) { createProject(spaceId: $spaceId, input: $input) { id } }',
		{
			spaceId,
			input: { id: crypto.randomUUID(), name: project },
		}
	);

	// What is there has no price: it is named, and gets one.
	const dialog = page.getByRole('dialog');
	const total = page.getByTestId('value-total');
	await page.goto(`/spaces/${spaceId}`);
	await page.getByRole('link', { name: 'Lagerwert', exact: true }).click();
	await expect(total).toHaveText(/^0,00\s€$/);
	await expect(page.getByTestId('value-unpriced')).toHaveText('1');
	await page.getByTestId('value-unpriced').click();
	await page.getByTestId('value-product').click();
	await dialog.getByTestId('price').fill('0,70');
	await dialog.getByTestId('price-save').click();
	await expect(dialog.getByTestId('average-price')).toHaveText(
		/^0,70\s€ \/ m$/
	);
	await dialog.getByTestId('price-close').click();
	await page.getByTestId('value-all').click();
	await expect(total).toHaveText(/^42,00\s€$/);

	await page.goto(`/spaces/${spaceId}/orders/${orderId}`);
	await page.getByTestId('order-receive').click();
	await page.getByTestId('receive-submit').click();
	await expect(page.getByTestId('order-state')).toHaveText('geliefert');

	await page.goto(`/spaces/${spaceId}/projects`);
	await page.getByRole('link', { name: project }).click();
	await page.getByTestId('project-take').click();
	await dialog.getByRole('button', { name: cable }).click();
	await dialog.getByTestId('quantity').fill('20');
	await dialog.getByTestId('book-submit').click();
	await expect(dialog).toHaveCount(0);
	await expect(page.getByTestId('project-value')).toContainText(/14,40\s€/);

	await page.getByRole('link', { name: 'Lagerwert', exact: true }).click();
	await expect(total).toHaveText(/^72,00\s€$/);
	await page.getByTestId('value-product').click();
	const steps = dialog.getByTestId('price-steps');
	await expect(steps).toContainText('Eingang B-');
	await expect(steps).toContainText(/0,74\s€/);
	await expect(dialog.getByTestId('average-price')).toHaveText(
		/^0,72\s€ \/ m$/
	);
	await dialog.getByTestId('price-close').click();

	const href = await page.getByTestId('value-csv').getAttribute('href');
	const csv = await (await page.request.get(href!)).text();
	expect(csv).toMatch(/Mantelleitung.*72/);
	const pdf = await page.request.get(href!.replace('.csv', '.pdf'));
	expect(pdf.headers()['content-type']).toContain('application/pdf');

	// An own price when receiving without an order, per base unit.
	await page.goto(`/spaces/${spaceId}`);
	await page.getByTestId('book-receive').click();
	await dialog.getByTestId('product-search').fill(cable);
	await dialog.getByTestId('product-option').click();
	await dialog.getByTestId('quantity').fill('100');
	await dialog.getByTestId('location').selectOption(hall);
	await dialog.getByTestId('price').fill('1,00');
	await dialog.getByTestId('book-submit').click();
	await expect(dialog).toHaveCount(0);
	await page.goto(`/spaces/${spaceId}/value`);
	await expect(total).toHaveText(/^172,00\s€$/);
});
