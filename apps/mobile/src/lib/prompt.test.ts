import { expect, it } from 'vitest';
import { answer, ask } from './prompt';

it('a question resolves with the answer, once', async () => {
	const reply = ask({ kind: 'unsent', count: 2 });
	answer(true);
	answer(false);
	expect(await reply).toBe(true);
});

it('a newer question closes the open one without an answer', async () => {
	const first = ask({ kind: 'reminders' });
	const second = ask({ kind: 'unsent', count: 1 });
	expect(await first).toBeNull();
	answer(true);
	expect(await second).toBe(true);
});
