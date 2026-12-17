import prisma from '../database.js';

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
