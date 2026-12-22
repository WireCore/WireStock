import { afterAll, describe, expect, it, vi } from 'vitest';
import { env } from '../src/lib/env.js';
import { logMailError } from '../src/lib/mails.js';
import { buildServer } from '../src/server.js';
import { resetDb } from './helpers/db.js';
import { signUp } from './helpers/auth.js';

// With SMTP (setup.ts switches it off); the send fails like nodemailer's.
vi.hoisted(() => {
	process.env.SMTP_HOST = 'smtp.invalid';
});
vi.mock('../src/lib/mailer.js', () => ({
	sendMail: () =>
		Promise.reject(
			Object.assign(new Error('550 a@x.com rejected'), {
				code: 'EENVELOPE',
				responseCode: 550,
				rejected: ['a@x.com'],
			})
		),
}));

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

	it('a failing reset mail logs no recipient', async () => {
		await resetDb();
		const res = await signUp(app, 'a@x.com');
		expect(res.statusCode).toBe(200);
		const spies = (['error', 'warn', 'log', 'info'] as const).map((m) =>
			vi.spyOn(console, m).mockImplementation(() => {})
		);
		lines.length = 0;
		const reset = await app.inject({
			method: 'POST',
			url: '/api/auth/request-password-reset',
			headers: { origin: env.PUBLIC_URL },
			payload: {
				email: 'a@x.com',
				redirectTo: `${env.PUBLIC_URL}/reset`,
			},
		});
		const logged =
			JSON.stringify(spies.map((s) => s.mock.calls)) + lines.join('');
		spies.forEach((s) => s.mockRestore());
		// better-auth answers 200 whatever happens (no account enumeration).
		expect(reset.statusCode).toBe(200);
		expect(reset.body).not.toContain('a@x.com');
		expect(logged).toContain('EENVELOPE');
		expect(logged).not.toContain('a@x.com');
	});
});
