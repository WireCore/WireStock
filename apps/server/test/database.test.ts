import { beforeEach, describe, expect, it } from 'vitest';
import prisma from '../src/database.js';
import { resetDb } from './helpers/db.js';

describe('database', () => {
	beforeEach(resetDb);

	it('connects to the test database', async () => {
		const rows = await prisma.$queryRaw<{ one: number }[]>`SELECT 1 AS one`;
		expect(Number(rows[0]?.one)).toBe(1);
	});

	it('has applied all migrations', async () => {
		const [total] = await prisma.$queryRaw<{ n: bigint }[]>`
			SELECT COUNT(*) AS n FROM _prisma_migrations`;
		const [open] = await prisma.$queryRaw<{ n: bigint }[]>`
			SELECT COUNT(*) AS n FROM _prisma_migrations WHERE finished_at IS NULL`;
		expect(Number(total?.n)).toBeGreaterThan(0);
		expect(Number(open?.n)).toBe(0);
	});

	it('resetDb empties tables', async () => {
		await prisma.instanceSetting.create({
			data: { key: 'probe', value: { a: 1 } },
		});
		await resetDb();
		expect(await prisma.instanceSetting.count()).toBe(0);
	});
});
