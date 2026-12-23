import { expect, it } from 'vitest';
import { readUserAgent } from './userAgent';

it.each([
	[
		'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
		{ browser: 'Firefox', system: 'Windows', phone: false },
	],
	[
		'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
		{ browser: 'Chrome', system: 'Android', phone: true },
	],
	[
		'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
		{ browser: 'Safari', system: 'macOS', phone: false },
	],
	[
		'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
		{ browser: 'Safari', system: 'iOS', phone: true },
	],
	[
		'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
		{ browser: 'Edge', system: 'Windows', phone: false },
	],
	[
		'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36',
		{ browser: 'Chrome', system: 'Linux', phone: false },
	],
])('reads %s', (userAgent, expected) => {
	expect(readUserAgent(userAgent)).toEqual(expected);
});

it('unknown agents stay unread', () => {
	expect(readUserAgent('curl/8.5.0')).toBeNull();
	expect(readUserAgent('Pixel 9 Pro')).toBeNull();
});
