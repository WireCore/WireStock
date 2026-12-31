import type { CodegenConfig } from '@graphql-codegen/cli';

// Typed document nodes for every `graphql()` call in the web and mobile
// apps, checked against the server schema. The output is committed
// (`npm run codegen`).
const config: CodegenConfig = {
	schema: '../../apps/server/src/graphql/schema/**/*.graphql',
	documents: [
		'../../apps/web/src/**/*.{ts,vue}',
		'../../apps/mobile/src/**/*.{ts,tsx}',
	],
	ignoreNoDocuments: true,
	generates: {
		'./src/': {
			preset: 'client',
			presetConfig: { fragmentMasking: false },
			config: {
				useTypeImports: true,
				scalars: {
					DateTime: 'string',
					JSON: 'unknown',
					Decimal: 'string',
					Date: 'string',
					Price: 'string',
				},
			},
		},
	},
};

export default config;
