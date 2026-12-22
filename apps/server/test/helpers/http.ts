import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { FastifyInstance } from 'fastify';

/// A POST over a real socket with the path exactly as given: `app.inject`
/// and `fetch` resolve `..` and `./` before the server sees them.
export async function rawPost(
	app: FastifyInstance,
	path: string,
	headers: Record<string, string>,
	body: unknown
): Promise<number> {
	if (!app.server.listening) await app.listen({ host: '127.0.0.1', port: 0 });
	const { port } = app.server.address() as AddressInfo;
	const payload = JSON.stringify(body);
	return new Promise((resolve, reject) => {
		const req = request(
			{
				host: '127.0.0.1',
				port,
				path,
				method: 'POST',
				headers: {
					...headers,
					'content-type': 'application/json',
					'content-length': Buffer.byteLength(payload),
				},
			},
			(res) => {
				res.resume();
				res.on('end', () => resolve(res.statusCode ?? 0));
			}
		);
		req.on('error', reject);
		req.end(payload);
	});
}
