import { defineConfig } from '@playwright/test';

export default defineConfig({
	testDir: 'e2e',
	// Needs a local WireCloud (internal tooling, not in this repository).
	testIgnore: 'wirecloud.spec.ts',
	// One browser at a time: the machine has little RAM.
	workers: 1,
	reporter: 'list',
	use: { baseURL: 'http://localhost:8094' },
	projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
	// Server and Vite on the e2e database; /health is proxied to the server.
	webServer: {
		command: 'node e2e/server.mjs',
		url: 'http://localhost:8094/health',
		timeout: 120_000,
	},
});
