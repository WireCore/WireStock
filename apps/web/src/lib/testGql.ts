import type { TypedDocumentNode } from '@graphql-typed-document-node/core';

/// Test helper: the operation name of a document, to answer mocked requests.
export function operationName(document: TypedDocumentNode): string {
	const def = document.definitions[0];
	return def && 'name' in def ? (def.name?.value ?? '') : '';
}
