import { defineConfig } from 'vitest/config';

// Only the pure modules: nothing here may import react-native. The native
// storages are replaced by in-memory maps (src/lib/test-setup.ts).
export default defineConfig({
	test: {
		environment: 'node',
		include: ['src/lib/**/*.test.ts', 'src/i18n/**/*.test.ts'],
		setupFiles: ['src/lib/test-setup.ts'],
	},
});
