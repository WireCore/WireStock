import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { ClientError, GraphQLClient } from 'graphql-request';
import { clearSession, getToken } from './auth';
import { serverUrl } from './config';

/// An error of the GraphQL API with its stable `extensions.code`.
export class GqlError extends Error {
	constructor(
		readonly code: string,
		message: string,
		/// `extensions.current` of a CONFLICT: the object as it is now.
		readonly current?: unknown,
		/// `extensions.reason`: a stable detail inside the code, e.g. HAS_STOCK.
		readonly reason?: string,
		/// `extensions.limit` and `extensions.max` of a WC-LIM.
		readonly limit?: string,
		readonly max?: number,
		/// `extensions.fieldId` of a FIELD_GONE or FIELD_VALUE.
		readonly fieldId?: string,
		/// `extensions.expiresOn` of a LOT_DATE: the date the batch has.
		readonly expiresOn?: string,
		/// `extensions.codes` of a SERIAL_…: the numbers it is about.
		readonly codes?: string[],
		/// `extensions.lineId`: the line of the order that was refused.
		readonly lineId?: string,
		/// `extensions.lines` of a RECEIPT_OPEN_CHANGED or RECEIPT_OVER: what is
		/// open of each line now.
		readonly lines?: { lineId: string; open: string }[]
	) {
		super(message);
	}
}

/// `gql` that gives up after `ms`; that is no `GqlError`. For lookups a person
/// waits for.
export async function gqlWithin<TData, TVars extends Record<string, unknown>>(
	ms: number,
	document: TypedDocumentNode<TData, TVars>,
	variables: TVars
): Promise<TData> {
	// No AbortSignal.timeout in Hermes.
	const abort = new AbortController();
	const timer = setTimeout(() => abort.abort(), ms);
	try {
		return await gql(document, variables, abort.signal);
	} finally {
		clearTimeout(timer);
	}
}

/// Typed request with the app's bearer token. `A-AUTH` forgets the token, which
/// sends the app to the connect screen.
export async function gql<TData, TVars extends Record<string, unknown>>(
	document: TypedDocumentNode<TData, TVars>,
	variables?: TVars,
	signal?: AbortSignal
): Promise<TData> {
	const token = getToken();
	const client = new GraphQLClient(`${serverUrl()}/graphql`, {
		credentials: 'omit',
		headers: token ? { authorization: `Bearer ${token}` } : {},
	});
	try {
		return await client.request<TData>({ document, variables, signal });
	} catch (error) {
		if (!(error instanceof ClientError)) throw error;
		const first = error.response.errors?.[0];
		// Not error.message: graphql-request puts the variables into it.
		const ext = first?.extensions ?? {};
		// A 401 without our own code is a proxy's or a hotspot's: the request did
		// not get through, the token may be fine.
		const code =
			typeof ext.code === 'string'
				? ext.code
				: error.response.status === 401
					? 'NETWORK'
					: 'INTERNAL';
		// Only the token that was refused: a newer connect stays.
		if (code === 'A-AUTH' && token && getToken() === token)
			await clearSession();
		throw new GqlError(
			code,
			first?.message ??
				`GraphQL request failed (${error.response.status})`,
			ext.current,
			typeof ext.reason === 'string' ? ext.reason : undefined,
			typeof ext.limit === 'string' ? ext.limit : undefined,
			typeof ext.max === 'number' ? ext.max : undefined,
			typeof ext.fieldId === 'string' ? ext.fieldId : undefined,
			typeof ext.expiresOn === 'string' ? ext.expiresOn : undefined,
			Array.isArray(ext.codes) ? ext.codes.map(String) : undefined,
			typeof ext.lineId === 'string' ? ext.lineId : undefined,
			Array.isArray(ext.lines)
				? (ext.lines as GqlError['lines'])
				: undefined
		);
	}
}
