import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';
import security from 'eslint-plugin-security';
import vue from 'eslint-plugin-vue';
import reactHooks from 'eslint-plugin-react-hooks';
import prettierRecommended from 'eslint-plugin-prettier/recommended';

export default defineConfig(
	globalIgnores([
		'**/dist/**',
		'**/coverage/**',
		'**/.output/**',
		'db-data/**',
		's3-data/**',
		'tmp/**',
		'apps/mobile/.expo/**',
		'apps/mobile/uniwind-types.d.ts',
		'apps/server/src/generated/**',
		'packages/api-types/src/**',
	]),
	js.configs.recommended,
	// Rules that know the types — they catch an un-awaited promise in a route,
	// which the untyped rules cannot see.
	tseslint.configs.recommendedTypeChecked,
	{
		languageOptions: {
			parserOptions: {
				projectService: true,
				tsconfigRootDir: import.meta.dirname,
			},
		},
	},
	{
		// `<script lang="ts">` in single-file components.
		files: ['**/*.vue'],
		languageOptions: {
			parserOptions: {
				parser: tseslint.parser,
				extraFileExtensions: ['.vue'],
			},
		},
		// TypeScript knows the browser globals.
		rules: { 'no-undef': 0 },
	},
	security.configs.recommended,
	vue.configs['flat/recommended'],
	{
		files: ['**/*.tsx'],
		extends: [reactHooks.configs.flat.recommended],
	},
	prettierRecommended,
	{
		// Plain JavaScript (this file, scripts/) has no types to check.
		files: ['**/*.js', '**/*.mjs'],
		extends: [tseslint.configs.disableTypeChecked],
	},
	{
		// Metro loads its config as CommonJS.
		files: ['apps/mobile/metro.config.js'],
		languageOptions: {
			sourceType: 'commonjs',
			globals: { __dirname: 'readonly' },
		},
		rules: { '@typescript-eslint/no-require-imports': 0 },
	},
	{
		rules: {
			'no-console': 2,
			'no-tabs': ['error', { allowIndentationTabs: true }],
			'@typescript-eslint/no-explicit-any': 1,
			// Handlers and hooks are async because Fastify expects a promise
			// there, not because they forgot an `await`.
			'@typescript-eslint/require-await': 0,
		},
	},
	{
		// Responses from `inject().json()` are untyped by design.
		files: ['**/test/**/*.ts'],
		rules: {
			'security/detect-object-injection': 0,
			'security/detect-non-literal-fs-filename': 0,
			'@typescript-eslint/no-unsafe-member-access': 0,
			'@typescript-eslint/no-unsafe-assignment': 0,
			'@typescript-eslint/no-unsafe-return': 0,
		},
	},
	{
		files: [
			'scripts/**/*.{ts,mjs}',
			'apps/web/e2e/*.mjs',
			'.docker/prod/*.mjs',
		],
		rules: {
			'no-console': 0,
			'no-undef': 0,
			'security/detect-non-literal-fs-filename': 0,
		},
	}
);
