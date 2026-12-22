import prisma from '../database.js';
import { env } from '../lib/env.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';

const SETTING = 'require2fa';

/// Whether the instance admin demands a second factor from every account. In
/// `wirecloud` mode WireCloud asks for it (`mfa_required`), never WireStock.
export async function isRequired(): Promise<boolean> {
	if (env.AUTH_MODE === 'wirecloud') return false;
	const row = await prisma.instanceSetting.findUnique({
		where: { key: SETTING },
	});
	return row?.value === true;
}

export async function setRequired(enabled: boolean): Promise<void> {
	await prisma.instanceSetting.upsert({
		where: { key: SETTING },
		create: { key: SETTING, value: enabled },
		update: { value: enabled },
	});
}

/// True when the account has TOTP. A passkey does not count: the password
/// sign-in stays single-factor.
const hasSecondFactor = (user: { twoFactorEnabled?: boolean | null }) =>
	Boolean(user.twoFactorEnabled);

/// Throws 403 A-2FA while the account has no second factor, whatever the setting.
export function assertHasSecondFactor(user: {
	twoFactorEnabled?: boolean | null;
}): void {
	if (!hasSecondFactor(user)) {
		throw new HttpError(403, ErrorCodes.TWO_FACTOR_REQUIRED);
	}
}

/// True while `require2fa` is on and the account has no TOTP.
export async function requiresTwoFactor(user: {
	twoFactorEnabled?: boolean | null;
}): Promise<boolean> {
	return (await isRequired()) && !hasSecondFactor(user);
}

/// Throws 403 A-2FA when `requiresTwoFactor`; shared by REST and GraphQL.
export async function assertTwoFactorSetUp(user: {
	twoFactorEnabled?: boolean | null;
}): Promise<void> {
	if (await requiresTwoFactor(user)) {
		throw new HttpError(403, ErrorCodes.TWO_FACTOR_REQUIRED);
	}
}
