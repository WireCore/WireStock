import { execFileSync } from 'node:child_process';
import { testDatabaseUrl } from './helpers/testDb.js';

export default function setup(): void {
	execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
		env: { ...process.env, DATABASE_URL: testDatabaseUrl() },
		stdio: 'inherit',
	});
}
