import { fileURLToPath } from 'node:url';
import { GraphQLFileLoader } from '@graphql-tools/graphql-file-loader';
import { loadSchemaSync } from '@graphql-tools/load';

// Next to this file in dev (tsx) and in `dist` (the build copies the files).
export const schema = loadSchemaSync(
	fileURLToPath(new URL('./*.graphql', import.meta.url)),
	{ loaders: [new GraphQLFileLoader()] }
);
