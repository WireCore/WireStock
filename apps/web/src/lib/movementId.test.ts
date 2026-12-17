import { expect, it } from 'vitest';
import { newMovementId } from './movementId';

it('newMovementId is a UUIDv7 with the RFC 9562 variant', () => {
	const id = newMovementId();
	expect(id).toMatch(
		/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
	);
	expect(newMovementId()).not.toBe(id);
});

it('newMovementId carries the current time in its first 48 bits', () => {
	const before = Date.now();
	const hex = newMovementId().replace(/-/g, '').slice(0, 12);
	expect(parseInt(hex, 16)).toBeGreaterThanOrEqual(before);
	expect(parseInt(hex, 16)).toBeLessThanOrEqual(Date.now());
});
