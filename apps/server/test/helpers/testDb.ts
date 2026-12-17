/// The test database (`DATABASE_URL_TEST`, empty counts as missing). Its name
/// must end with `_test`: the tests empty every table.
export function testDatabaseUrl(): string {
	const url =
		process.env.DATABASE_URL_TEST ||
		'mysql://wirestock:wirestock@wirestock_db:3306/wirestock_test';
	if (!new URL(url).pathname.endsWith('_test')) {
		throw new Error(
			'DATABASE_URL_TEST must name a database ending in _test'
		);
	}
	return url;
}
