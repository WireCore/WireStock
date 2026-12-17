/// The stable error codes of the API: `{ code }` in REST, `extensions.code`
/// in GraphQL.
export enum ErrorCodes {
	/// Not signed in.
	AUTH = 'A-AUTH',
	/// A second factor is required but not set up.
	TWO_FACTOR_REQUIRED = 'A-2FA',
	FORBIDDEN = 'A-FORBIDDEN',
	/// Registration is closed: no valid invitation.
	REGISTRATION_CLOSED = 'A-REG',
	NOT_FOUND = 'NOT_FOUND',
	VALIDATION = 'VALIDATION',
	/// A stale revision; `extensions.current` carries the current object.
	CONFLICT = 'CONFLICT',
	/// Too many requests; try again later.
	RATE_LIMIT = 'RATE_LIMIT',
	/// Anything unexpected; the details stay in the log.
	INTERNAL = 'INTERNAL',
	/// Reserved for the WireCloud limits (release 1b).
	WIRECLOUD_LIMIT = 'WC-LIM',
}

/// An error that reaches the client as `status` and `{ code }`.
export class HttpError extends Error {
	constructor(
		readonly status: number,
		readonly code: ErrorCodes,
		/// A stable detail inside the code, e.g. HAS_STOCK.
		readonly reason?: string
	) {
		super(code);
	}
}
