import { afterAll, describe, expect, it, vi } from 'vitest';
import { logMailError } from '../src/lib/mails.js';
import { buildServer } from '../src/server.js';

describe('request log', () => {
	const lines: string[] = [];
	const app = buildServer({
		logger: true,
		logStream: { write: (line: string) => lines.push(line) },
	});
	afterAll(() => app.close());

	it('logs method and path without query or invitation id', async () => {
		const id = 'a'.repeat(32);
		await app.inject('/reset-password?token=abc');
		await app.inject(`/org-invite/${id}`);
		await app.inject('/api/auth/verify-email?token=eyJ.a@x.com.sig');
		const log = lines.join('');
		expect(log).toContain('"url":"/reset-password"');
		expect(log).toContain('"url":"/org-invite/***"');
		expect(log).not.toContain('token=');
		expect(log).not.toContain(id);
		expect(log).not.toContain('@');
	});

	it('a failed mail logs its code, not the recipients', () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		const failure = Object.assign(new Error('550 a@x.com rejected'), {
			code: 'EENVELOPE',
			responseCode: 550,
			rejected: ['a@x.com'],
		});
		logMailError(failure);
		const logged = JSON.stringify(error.mock.calls);
		error.mockRestore();
		expect(logged).toContain('EENVELOPE');
		expect(logged).toContain('550');
		expect(logged).not.toContain('@');
	});
});
