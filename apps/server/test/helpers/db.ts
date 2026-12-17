import prisma from '../../src/database.js';

/// Empties every table except Prisma's own migration table.
export async function resetDb(): Promise<void> {
	const tables = await prisma.$queryRaw<{ name: string }[]>`
		SELECT TABLE_NAME AS name FROM information_schema.TABLES
		WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'
		AND TABLE_NAME <> '_prisma_migrations'`;
	// One transaction = one connection, so the setting applies to the deletes.
	await prisma.$transaction(async (tx) => {
		await tx.$executeRawUnsafe('SET FOREIGN_KEY_CHECKS = 0');
		for (const { name } of tables) {
			await tx.$executeRawUnsafe(`DELETE FROM \`${name}\``);
		}
		await tx.$executeRawUnsafe('SET FOREIGN_KEY_CHECKS = 1');
	});
}
