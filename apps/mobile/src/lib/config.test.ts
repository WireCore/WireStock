import { describe, expect, it } from 'vitest';
import { serverTooNew, validateServerUrl } from './config';

describe('server url validation', () => {
	it('accepts https and drops trailing slashes and paths', () => {
		expect(validateServerUrl(' https://stock.example.com/ ', false)).toBe(
			'https://stock.example.com'
		);
		expect(validateServerUrl('https://example.com:8443/x', false)).toBe(
			'https://example.com:8443'
		);
	});

	it('allows http only for local and private hosts in dev builds', () => {
		for (const url of [
			'http://localhost:8094',
			'http://127.0.0.1:8094',
			'http://10.0.2.2:8094',
			'http://192.168.1.20',
			'http://172.20.0.5',
		]) {
			expect(validateServerUrl(url, true)).toBe(url);
			expect(validateServerUrl(url, false)).toBeNull();
		}
		expect(validateServerUrl('http://example.com', true)).toBeNull();
		expect(validateServerUrl('http://172.32.0.1', true)).toBeNull();
	});

	it('refuses anything else', () => {
		for (const url of [
			'',
			'example.com',
			'ftp://example.com',
			'https://',
		]) {
			expect(validateServerUrl(url, true)).toBeNull();
		}
	});
});

it('the app asks for an update when the server speaks a newer api', () => {
	expect(serverTooNew(1)).toBe(false);
	expect(serverTooNew(2)).toBe(true);
	// An older server without apiVersion is not refused here.
	expect(serverTooNew(undefined)).toBe(false);
});
