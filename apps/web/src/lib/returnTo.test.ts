import { expect, it } from 'vitest';
import { returnTo } from './returnTo';

it('keeps local paths only', () => {
	expect(returnTo({ to: '/spaces/a?x=1' })).toBe('/spaces/a?x=1');
	for (const to of ['//evil.com', '/\\evil.com', 'https://evil.com', 'x']) {
		expect(returnTo({ to }), to).toBeUndefined();
	}
	expect(returnTo({ to: ['/a'] })).toBeUndefined();
	expect(returnTo({})).toBeUndefined();
});
