import { execFileSync, spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

// Starts the server and Vite against the e2e database (DATABASE_URL comes from
// Compose). The database is emptied first so every run starts with /setup.
const root = new URL('../../..', import.meta.url).pathname;
const env = {
	...process.env,
	// Test-only value, not a secret.
	BETTER_AUTH_SECRET: 'e2e-test-only-secret-0123456789abcdefghij',
	// The origin the browser uses, so invite links work.
	PUBLIC_URL: 'http://localhost:8094',
	SMTP_HOST: '',
	// Every spec signs in, together more often than a minute allows.
	RATE_LIMITS: 'off',
	// WireCloud mode (E2E_WIRECLOUD=1, internal tooling not in this
	// repository): the instance's values, including the OIDC secret.
	...(process.env.E2E_WIRECLOUD === '1'
		? parseEnv(readFileSync(`${root}tmp/wirecloud-e2e.env`, 'utf8'))
		: {}),
};

// The reset wipes the database: never one but the e2e database.
if (!URL.parse(env.DATABASE_URL ?? '')?.pathname.endsWith('_e2e')) {
	console.error('DATABASE_URL must name a database ending in _e2e');
	process.exit(1);
}
execFileSync('npx', ['prisma', 'migrate', 'reset', '--force'], {
	cwd: `${root}apps/server`,
	env,
	stdio: 'inherit',
});

const offlineHost = new URL('offline-host.mjs', import.meta.url).href;
const children = [
	spawn('npx', ['tsx', '--import', offlineHost, 'src/index.ts'], {
		cwd: `${root}apps/server`,
		env,
		stdio: 'inherit',
	}),
	spawn('npx', ['vite'], {
		cwd: `${root}apps/web`,
		env,
		stdio: 'inherit',
	}),
	// WireCloud under the browser's addresses (localhost:8200 and :5173).
	...(process.env.E2E_WIRECLOUD === '1'
		? [
				spawn('node', ['scripts/dev-forward.mjs'], {
					cwd: root,
					stdio: 'inherit',
				}),
			]
		: []),
];
const stop = (signal) => children.forEach((c) => c.kill(signal));
for (const signal of ['SIGINT', 'SIGTERM'])
	process.on(signal, () => stop(signal));
// One of them dying ends the run.
for (const child of children)
	child.on('exit', (code) => {
		stop('SIGTERM');
		process.exit(code ?? 1);
	});
