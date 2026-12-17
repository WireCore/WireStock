import { testDatabaseUrl } from './helpers/testDb.js';

// Every test file talks to the test database, never to `wirestock`.
process.env.DATABASE_URL = testDatabaseUrl();
// The tests run without SMTP (BAUPLAN D40): no verification, links in responses.
process.env.SMTP_HOST = '';
// Many sign-ins from one address; the rate limit tests switch it on.
process.env.RATE_LIMITS = 'off';
