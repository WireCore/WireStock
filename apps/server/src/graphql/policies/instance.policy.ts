import { ErrorCodes, HttpError } from '../../utils/ErrorCodes.js';

/// Instance administration (invitations, accounts, settings) is for the
/// instance admin only.
export function assertInstanceAdmin(user: { role?: string | null }): void {
	if (user.role !== 'admin') {
		throw new HttpError(403, ErrorCodes.FORBIDDEN);
	}
}
