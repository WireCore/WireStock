import type { TypedDocumentNode } from '@graphql-typed-document-node/core';
import { ClientError, GraphQLClient } from 'graphql-request';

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
		/// `extensions.count` of COUNT_OVERLAP and IN_COUNT: the count that is in
		/// the way.
		readonly count?: { id: string; name: string },
		/// `extensions.expiresOn` of LOT_DATE: the date the batch has.
		readonly expiresOn?: string,
		/// `extensions.codes`: the serial numbers a booking was refused for.
		readonly codes?: string[],
		/// `extensions.order` of ORDER_STORED and ORDER_NOT_DRAFT: the order that
		/// is there already.
		readonly order?: {
			id: string;
			number: string | null;
			status: string;
			revision: number;
		},
		/// `extensions.lineId`: the line of an order a receipt was refused for.
		readonly lineId?: string,
		/// `extensions.receipt` of RECEIPT_STORED: what is booked already.
		readonly receipt?: {
			deliveryNote: string | null;
			receivedOn: string;
		},
		/// `extensions.fieldId`: the custom field FIELD_VALUE and FIELD_GONE are about.
		readonly fieldId?: string
	) {
		super(message);
	}
}

export type AuthErrorCode = 'A-AUTH' | 'A-2FA';

let onAuthError: ((code: AuthErrorCode) => void) | undefined;

/// The router registers where `A-AUTH` (sign in) and `A-2FA` (set up 2FA) lead.
export function setAuthErrorHandler(handler: typeof onAuthError): void {
	onAuthError = handler;
}

let client: GraphQLClient | undefined;

/// Typed request: the document comes from `graphql()` of `@wirestock/api-types`.
/// `silent` skips the redirect (the session store asks without leaving the page).
export async function gql<TData, TVars extends Record<string, unknown>>(
	document: TypedDocumentNode<TData, TVars>,
	variables?: TVars,
	options: { silent?: boolean } = {}
): Promise<TData> {
	client ??= new GraphQLClient(new URL('/graphql', location.origin).href, {
		credentials: 'include',
	});
	try {
		return await client.request<TData>({
			document,
			variables,
		});
	} catch (error) {
		if (!(error instanceof ClientError)) throw error;
		const first = error.response.errors?.[0];
		const raw = first?.extensions?.code;
		const code = typeof raw === 'string' ? raw : 'INTERNAL';
		if (!options.silent && (code === 'A-AUTH' || code === 'A-2FA'))
			onAuthError?.(code);
		throw new GqlError(
			code,
			first?.message ?? error.message,
			first?.extensions?.current,
			typeof first?.extensions?.reason === 'string'
				? first.extensions.reason
				: undefined,
			typeof first?.extensions?.limit === 'string'
				? first.extensions.limit
				: undefined,
			typeof first?.extensions?.max === 'number'
				? first.extensions.max
				: undefined,
			first?.extensions?.count as GqlError['count'],
			typeof first?.extensions?.expiresOn === 'string'
				? first.extensions.expiresOn
				: undefined,
			first?.extensions?.codes as GqlError['codes'],
			first?.extensions?.order as GqlError['order'],
			first?.extensions?.lineId as GqlError['lineId'],
			first?.extensions?.receipt as GqlError['receipt'],
			first?.extensions?.fieldId as GqlError['fieldId']
		);
	}
}
