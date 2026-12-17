import prisma from '../database.js';
import { ErrorCodes, HttpError } from '../utils/ErrorCodes.js';

const SETTING = 'require2fa';

/// Whether the instance admin demands a second factor from every account.
export async function isRequired(): Promise<boolean> {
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

/// True while `require2fa` is on and the account has neither TOTP nor a passkey.
export async function requiresTwoFactor(user: {
	id: string;
	twoFactorEnabled?: boolean | null;
}): Promise<boolean> {
	if (user.twoFactorEnabled || !(await isRequired())) return false;
	return (await prisma.passkey.count({ where: { userId: user.id } })) === 0;
}

/// Throws 403 A-2FA when `requiresTwoFactor`; shared by REST and GraphQL.
export async function assertTwoFactorSetUp(user: {
	id: string;
	twoFactorEnabled?: boolean | null;
}): Promise<void> {
	if (await requiresTwoFactor(user)) {
		throw new HttpError(403, ErrorCodes.TWO_FACTOR_REQUIRED);
	}
}
