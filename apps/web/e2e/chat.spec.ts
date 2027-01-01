import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { ADMIN_EMAIL, PASSWORD, ensureAdminSignedIn } from './helpers';

// A client WireStock already knows; its host looks offline (offline-host.mjs),
// so the stored description is used.
const HOST = 'https://chat.example';
const CLIENT = `${HOST}/client.json`;
const CALLBACK = `${HOST}/callback`;
const wide = (page: Page) =>
	page.evaluate(() => document.documentElement.scrollWidth);

test('a chat client asks, reads, books once it may, and is revoked', async ({
	page,
	context,
	request,
}) => {
	await ensureAdminSignedIn(page);
	await expect(page.getByTestId('new-space')).toBeVisible();
	const origin = new URL(page.url()).origin;
	execFileSync('npx', ['prisma', 'db', 'execute', '--stdin'], {
		cwd: new URL('../../server', import.meta.url).pathname,
		input: `INSERT INTO OauthClient (id, clientId, name, redirectUris, tokenEndpointAuthMethod, grantTypes, responseTypes, clientDiscoveryId, createdAt, updatedAt)
			VALUES ('chat-e2e', '${CLIENT}', 'Claude', '["${CALLBACK}"]', 'none', '["authorization_code","refresh_token"]', '["code"]', 'cimd', NOW(3), NOW(3));
			INSERT INTO OauthClientResource (id, clientId, resourceId) VALUES ('chat-e2e', '${CLIENT}', '${origin}/mcp');`,
	});
	await context.route(`${HOST}/**`, (route) =>
		route.fulfill({ contentType: 'text/html', body: 'back' })
	);
	await context.clearCookies();

	const verifier = randomBytes(32).toString('base64url');
	const authorize = `/api/auth/oauth2/authorize?${new URLSearchParams({
		response_type: 'code',
		client_id: CLIENT,
		redirect_uri: CALLBACK,
		scope: 'stock:read stock:write offline_access',
		state: 'a b+c/ü',
		code_challenge: createHash('sha256')
			.update(verifier)
			.digest('base64url'),
		code_challenge_method: 'S256',
		resource: `${origin}/mcp`,
	})}`;

	// Signed out: the login first, then the question.
	await page.goto(authorize);
	await page.getByLabel('E-Mail').fill(ADMIN_EMAIL);
	await page.getByLabel('Passwort', { exact: true }).fill(PASSWORD);
	await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
	await expect(
		page.getByRole('heading', {
			name: 'Claude möchte auf WireStock zugreifen',
		})
	).toBeVisible();
	await expect(page.getByText(`Angemeldet als ${ADMIN_EMAIL}`)).toBeVisible();
	await expect(page.getByTestId('chat-hosts')).toContainText('chat.example');
	await page.setViewportSize({ width: 390, height: 844 });
	expect(await wide(page)).toBe(390);
	await page.setViewportSize({ width: 1440, height: 900 });

	// Refused: the client learns it, and gets nothing.
	await page.getByTestId('chat-deny').click();
	await page.waitForURL(`${CALLBACK}?**`);
	const refused = new URL(page.url()).searchParams;
	expect(refused.get('error')).toBe('access_denied');
	expect(refused.get('code')).toBeNull();

	// Asked again, signed in: straight to the question. Booking is not ticked.
	await page.goto(authorize);
	await expect(page.getByTestId('chat-write')).not.toBeChecked();
	await page.getByTestId('chat-allow').click();
	await page.waitForURL(`${CALLBACK}?**`);
	const allowed = new URL(page.url()).searchParams;
	expect(allowed.get('state')).toBe('a b+c/ü');
	const tokens = await request.post('/api/auth/oauth2/token', {
		form: {
			grant_type: 'authorization_code',
			client_id: CLIENT,
			redirect_uri: CALLBACK,
			resource: `${origin}/mcp`,
			code: allowed.get('code')!,
			code_verifier: verifier,
		},
	});
	const { access_token } = (await tokens.json()) as { access_token: string };
	const ask = (name = 'list_spaces', args = {}) =>
		request.post('/mcp', {
			headers: {
				accept: 'application/json, text/event-stream',
				authorization: `Bearer ${access_token}`,
			},
			data: {
				jsonrpc: '2.0',
				id: 1,
				method: 'tools/call',
				params: { name, arguments: args },
			},
		});
	expect((await ask()).status()).toBe(200);

	// Something to book.
	const api = async (query: string, variables: object) => {
		const res = await page.request.post('/graphql', {
			headers: { origin },
			data: { query, variables },
		});
		const { data } = (await res.json()) as {
			data: Record<string, { id: string }>;
		};
		return Object.values(data)[0]!.id;
	};
	const spaceId = await api(
		'mutation ($input: CreateSpaceInput!) { createSpace(input: $input) { id } }',
		{ input: { name: 'Chatküche', mode: 'household' } }
	);
	const locationId = await api(
		'mutation ($input: CreateLocationInput!) { createLocation(input: $input) { id } }',
		{ input: { spaceId, name: 'Kühlschrank', type: 'fridge' } }
	);
	const product = `Vollmilch ${Date.now()}`;
	const productId = await api(
		'mutation ($spaceId: ID!, $input: CreateProductInput!) { createProduct(spaceId: $spaceId, input: $input) { id } }',
		{ spaceId, input: { name: product, baseUnit: 'Liter' } }
	);
	const book = (type: string, quantity: number) =>
		ask('book_movement', {
			type,
			spaceId,
			productId,
			locationId,
			quantity,
			unit: 'Liter',
			idempotencyKey: randomUUID(),
		});
	expect(await (await book('receive', 5)).text()).toContain('may only read');

	await page.goto('/settings');
	const client = page.getByTestId('chat-client');
	await expect(client).toContainText('Zuletzt genutzt heute');
	await expect(page.getByTestId('mcp-url')).toHaveValue(`${origin}/mcp`);
	const calls = page.getByTestId('chat-calls');
	await expect(calls).toContainText('list_spaces');
	await expect(calls).toContainText('Abgelehnt, darf nur lesen');

	// Switched on here, the token the client has books.
	const right = client.getByRole('combobox', { name: 'Rechte von Claude' });
	await expect(right).toHaveValue('read');
	await right.selectOption('Lesen und buchen');
	const question = page.getByRole('alertdialog');
	await expect(question).toContainText('Claude buchen lassen?');
	await question.getByRole('button', { name: 'Abbrechen' }).click();
	await expect(right).toHaveValue('read');
	await right.selectOption('Lesen und buchen');
	await question.getByRole('button', { name: 'Buchen erlauben' }).click();
	await expect(question).toHaveCount(0);
	expect(await (await book('receive', 5)).text()).toContain('bookedAt');
	expect(await (await book('consume', 2)).text()).toContain('bookedAt');
	expect(await (await book('consume', 99)).text()).toContain('not that much');
	const entry = {
		spaceId,
		productId,
		quantity: 4,
		unit: 'Liter',
		idempotencyKey: randomUUID(),
	};
	expect(await (await ask('add_to_shopping_list', entry)).text()).toContain(
		'automatic'
	);
	await page.reload();
	await expect(right).toHaveValue('write');
	await expect(calls).toContainText(
		`2 Liter ${product} verbraucht, Kühlschrank`
	);

	// The person booked it, and it says through whom.
	await page.goto(`/spaces/${spaceId}/history`);
	const booked = page.getByRole('row').filter({ hasText: '−2 Liter' });
	await expect(booked).toContainText('über Claude');
	await expect(booked).toContainText('Du');
	await page.goto(`/spaces/${spaceId}/shopping`);
	await expect(page.getByTestId('shopping-about')).toHaveText('über Claude');

	await page.goto('/settings');
	await right.selectOption('Nur lesen');
	await expect(right).toBeEnabled();
	await expect(right).toHaveValue('read');
	expect(await (await book('consume', 1)).text()).toContain('may only read');

	await page.setViewportSize({ width: 390, height: 844 });
	expect(await wide(page)).toBe(390);
	await client.getByRole('button', { name: /widerrufen/ }).click();
	await page
		.getByRole('alertdialog')
		.getByRole('button', { name: 'Widerrufen' })
		.click();
	await expect(client).toHaveCount(0);
	expect((await ask()).status()).toBe(401);
});
