// Every test file talks to the test database, never to `wirestock`.
process.env.DATABASE_URL =
	process.env.DATABASE_URL_TEST ??
	'mysql://wirestock:wirestock@wirestock_db:3306/wirestock_test';
// The tests run without SMTP (BAUPLAN D40): no verification, links in responses.
process.env.SMTP_HOST = '';
