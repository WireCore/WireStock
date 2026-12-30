import vue from '@vitejs/plugin-vue';
import tailwindcss from '@tailwindcss/vite';
import { wirelayer } from '@wirecore/wirelayer-recipes/vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	// `wirelayer()` before Tailwind, so only the classes of the components in
	// use end up in the CSS.
	plugins: [vue(), wirelayer({ include: ['.'] }), tailwindcss()],
	server: {
		port: 8094,
		host: '0.0.0.0',
		proxy: {
			'/api': 'http://localhost:8090',
			'/health': 'http://localhost:8090',
			'/mcp': 'http://localhost:8090',
			'/.well-known': 'http://localhost:8090',
			// ws for the subscriptions of later releases.
			'/graphql': { target: 'http://localhost:8090', ws: true },
		},
	},
	test: {
		include: ['src/**/*.test.ts'],
		environment: 'jsdom',
		setupFiles: ['src/testSetup.ts'],
	},
});
