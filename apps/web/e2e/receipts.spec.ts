import { expect, test } from '@playwright/test';
import { ensureAdminSignedIn } from './helpers';

test('an order arrives in part with a batch, then the rest', async ({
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
		{ input: { name: `Eingang ${stamp}`, mode: 'business' } }
	);
	await api(
		'mutation ($id: ID!, $input: UpdateSpaceInput!) { updateSpace(id: $id, input: $input) { id } }',
		{ id: spaceId, input: { modules: ['orders', 'batches'] } }
	);
	const hall = await api(
		'mutation ($input: CreateLocationInput!) { createLocation(input: $input) { id } }',
		{ input: { spaceId, name: 'Kühlhaus', type: 'room' } }
	);
	const supplierId = await api(
		'mutation ($spaceId: ID!, $input: CreateSupplierInput!) { createSupplier(spaceId: $spaceId, input: $input) { id } }',
		{ spaceId, input: { name: `Nordfisch ${stamp}` } }
	);
	const create = (input: object) =>
		api(
			'mutation ($spaceId: ID!, $input: CreateProductInput!) { createProduct(spaceId: $spaceId, input: $input) { id } }',
			{ spaceId, input }
		);
	const salmon = await create({
		name: 'Lachsfilet',
		baseUnit: 'kg',
		tracking: 'batch',
	});
	const ice = await create({ name: 'Scherbeneis', baseUnit: 'Sack' });
	const orderId = await api(
		'mutation ($spaceId: ID!, $input: CreateOrderInput!) { createOrder(spaceId: $spaceId, input: $input, place: true) { id } }',
		{
			spaceId,
			input: {
				id: crypto.randomUUID(),
				supplierId,
				locationId: hall,
				lines: [
					{ productId: salmon, quantity: '12' },
					{ productId: ice, quantity: '4' },
				],
			},
		}
	);

	await page.goto(`/spaces/${spaceId}/orders/${orderId}`);
	await expect(page.getByTestId('order-state')).toHaveText('bestellt');
	await page.getByTestId('order-receive').click();
	const line = page.getByTestId('receive-line');
	await expect(line).toHaveCount(2);
	const fish = line.filter({ hasText: 'Lachsfilet' });
	await expect(fish.getByTestId('receive-amount')).toHaveValue('12');
	await expect(fish.getByTestId('receive-location')).toHaveValue(hall);
	await fish.getByTestId('receive-amount').fill('7,5');
	await expect(page.getByTestId('receive-remains')).toContainText(
		'4,5 kg Lachsfilet bleiben offen'
	);
	const send = page.getByTestId('receive-submit');
	await expect(send).toHaveText('2 Positionen einbuchen');
	await send.click();
	await expect(fish).toContainText('Bitte die Charge eingeben.');
	await fish.getByTestId('lot-code').fill('L26-1');
	await page.getByTestId('receive-note').fill('88213');
	await send.click();

	const state = page.getByTestId('order-state');
	await expect(state).toHaveText('teilweise da');
	const row = page.getByRole('row').filter({ hasText: 'Lachsfilet' });
	await expect(row).toContainText('7,5 von 12 kg');
	const receipts = page.getByTestId('order-receipt');
	await expect(receipts).toHaveCount(1);
	await expect(receipts).toContainText('Lieferschein 88213');
	await expect(receipts).toContainText('Lachsfilet: 7,5 kg, Kühlhaus, L26-1');

	// The rest: only what is open, a code that is not in the order changes nothing.
	await page.getByTestId('order-receive').click();
	await expect(line).toHaveCount(1);
	await expect(fish.getByTestId('receive-amount')).toHaveValue('4,5');
	await page.getByTestId('receive-find').fill('4006381333931');
	await page.getByTestId('receive-find').press('Enter');
	await expect(page.getByTestId('receive-heard')).toContainText(
		'gehört zu keiner Position'
	);
	await fish.getByTestId('lot-code').fill('L26-2');
	await send.click();
	await expect(state).toHaveText('geliefert');
	await expect(receipts).toHaveCount(2);

	await page.goto(`/spaces/${spaceId}/history`);
	const receipt = page.getByTestId('history-receipt').last();
	await expect(receipt).toContainText(`Nordfisch ${stamp}, Bestellung B-`);
	await expect(receipt).toContainText(', Lieferschein 88213');
});
