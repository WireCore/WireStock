import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

// `env.ts` reads the environment on import.
vi.hoisted(() => {
	process.env.AUTH_MODE = 'wirecloud';
	process.env.WIRECLOUD_ISSUER = 'https://wirecloud.test/api/auth';
	process.env.WIRECLOUD_CLIENT_ID = 'client-1';
	process.env.WIRECLOUD_CLIENT_SECRET = 'client-secret-1';
	process.env.WIRECLOUD_AUDIENCE = 'https://wirestock.test';
	process.env.WIRECLOUD_TOOL_ISSUER = 'https://wirecloud.test';
	process.env.WIRECLOUD_JWKS_URL =
		'https://wirecloud.test/.well-known/jwks.json';
	process.env.WIRECLOUD_PUBLIC_URL = 'https://wirecloud.test/';
});

import { env } from '../src/lib/env.js';
import { buildServer } from '../src/server.js';

const app = buildServer();
const mutable = env as { AUTH_MODE: string; WIRECLOUD_PLAN_LIMITS: boolean };

afterAll(() => app.close());
beforeEach(() => {
	mutable.AUTH_MODE = 'wirecloud';
	mutable.WIRECLOUD_PLAN_LIMITS = true;
});

const describeTool = () =>
	app.inject({ method: 'GET', url: '/.well-known/wirecloud-tool.json' });

describe('tool descriptor', () => {
	it('describes the tool in wirecloud mode', async () => {
		const res = await describeTool();
		expect(res.statusCode).toBe(200);
		expect(res.json()).toEqual({
			contract_version: 1,
			tool: 'wirestock',
			audience: 'https://wirestock.test',
			role_keys: ['owner', 'admin', 'member'],
			capabilities: { teams: true, events: true, limits: true },
			project_shares: 'tool',
			admin_api: '/wc/v1',
			events: [
				'membership.revoked',
				'membership.role_changed',
				'org.deleted',
				'account.suspended',
				'account.deleted',
				'membership.snapshot',
				'team.deleted',
				'team.member_added',
				'team.member_removed',
				'org.suspended',
				'org.resumed',
			],
			wirecloud_url: 'https://wirecloud.test',
		});
	});

	it('limits follow the plan limits switch', async () => {
		mutable.WIRECLOUD_PLAN_LIMITS = false;
		const res = await describeTool();
		expect(res.json()).toMatchObject({
			capabilities: { teams: true, events: true, limits: false },
		});
	});

	it('local mode: no descriptor and no events endpoint', async () => {
		mutable.AUTH_MODE = 'local';
		expect((await describeTool()).statusCode).toBe(404);
		const events = await app.inject({
			method: 'POST',
			url: '/wc/v1/events',
			headers: { authorization: 'Bearer x' },
			payload: { events: [] },
		});
		expect(events.statusCode).toBe(404);
	});
});
