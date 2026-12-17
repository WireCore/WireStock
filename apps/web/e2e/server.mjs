import { execFileSync, spawn } from 'node:child_process';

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

const children = [
	spawn('npx', ['tsx', 'src/index.ts'], {
		cwd: `${root}apps/server`,
		env,
		stdio: 'inherit',
	}),
	spawn('npx', ['vite'], {
		cwd: `${root}apps/web`,
		env,
		stdio: 'inherit',
	}),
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
