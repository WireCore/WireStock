import { describe, expect, it } from 'vitest';
import { buildServer } from '../src/server.js';

describe('GET /health', () => {
	it('returns ok', async () => {
		const res = await buildServer().inject({
			method: 'GET',
			url: '/health',
		});
		expect(res.statusCode).toBe(200);
		expect(res.json()).toEqual({ status: 'ok' });
	});
});
