import { execFileSync } from 'node:child_process';

export default function setup(): void {
	const url =
		process.env.DATABASE_URL_TEST ??
		'mysql://wirestock:wirestock@wirestock_db:3306/wirestock_test';
	execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
		env: { ...process.env, DATABASE_URL: url },
		stdio: 'inherit',
	});
}
