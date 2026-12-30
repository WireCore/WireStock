import { createServer, type AddressInfo } from 'node:net';
import dns from 'node:dns';
import { syncBuiltinESMExports } from 'node:module';
import { afterAll, beforeAll, expect, it } from 'vitest';
import prisma from '../src/database.js';
import { buildServer } from '../src/server.js';
import { authorize, pkce, resetMcp, target } from './helpers/mcp.js';
import { signUpAndSignIn } from './helpers/session.js';

// The real transport, unlike in the other files. Names resolve to local
// addresses here, so nothing leaves the machine; a listener notices whoever
// connects all the same.
const app = buildServer();
let connections = 0;
const listener = createServer((socket) => {
	connections++;
	socket.destroy();
});
const ADDRESSES: Record<string, string[]> = {
	'loopback.example': ['127.0.0.1'],
	'lan.example': ['192.168.1.10'],
	'link.example': ['169.254.169.254'],
	'v6.example': ['::1'],
	'mapped.example': ['::ffff:127.0.0.1'],
	// One public address does not excuse the other.
	'mixed.example': ['127.0.0.1', '192.0.2.1'],
};
const { lookup } = dns;
const { lookup: lookupPromise } = dns.promises;

beforeAll(async () => {
	await resetMcp();
	await new Promise<void>((done) => listener.listen(0, '127.0.0.1', done));
	const answers = (host: string) =>
		ADDRESSES[host]?.map((address) => ({
			address,
			family: address.includes(':') ? 6 : 4,
		}));
	dns.lookup = ((host: string, options: unknown, done: unknown) => {
		const found = answers(host);
		const callback = (done ?? options) as (...args: unknown[]) => void;
		if (!found) return lookup(host, options as never, done as never);
		if ((options as { all?: boolean }).all) return callback(null, found);
		return callback(null, found[0]!.address, found[0]!.family);
	}) as typeof lookup;
	dns.promises.lookup = ((host: string, options: never) => {
		const found = answers(host);
		return found ? Promise.resolve(found) : lookupPromise(host, options);
	}) as unknown as typeof lookupPromise;
	syncBuiltinESMExports();
});
afterAll(async () => {
	dns.lookup = lookup;
	dns.promises.lookup = lookupPromise;
	syncBuiltinESMExports();
	listener.close();
	await app.close();
});

it('never fetches a description from a local address', async () => {
	const { cookie } = await signUpAndSignIn(app, {
		email: 'jana@example.com',
	});
	const { port } = listener.address() as AddressInfo;
	for (const host of [
		...Object.keys(ADDRESSES),
		'127.0.0.1',
		'[::1]',
		'localhost',
	]) {
		const page = target(
			await authorize(app, cookie, pkce().challenge, {
				client_id: `https://${host}:${port}/client.json`,
				redirect_uri: `https://${host}:${port}/callback`,
			})
		);
		expect([host, page.searchParams.get('error')]).toEqual([
			host,
			'invalid_client',
		]);
	}
	expect(connections).toBe(0);
	expect(await prisma.oauthClient.count()).toBe(0);
});
