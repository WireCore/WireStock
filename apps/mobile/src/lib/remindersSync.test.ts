import { expect, it, vi } from 'vitest';
import { setToken } from './auth';
import { answer, ask } from './prompt';
import { remindersEnabled } from './reminders';
import { askOnce } from './remindersSync';

// Only AppState is used, and only by the hook.
vi.mock('react-native', () => ({ AppState: {} }));

it('only "Nicht jetzt" switches reminders off; closing asks again', async () => {
	await setToken('t1');
	const closed = askOnce();
	answer(null);
	await closed;
	expect(remindersEnabled()).toBe(true);

	// Replaced by another question: no answer either.
	const replaced = askOnce();
	void ask({ kind: 'unsent', count: 1 });
	await replaced;
	answer(null);
	expect(remindersEnabled()).toBe(true);

	const later = askOnce();
	answer(false);
	await later;
	expect(remindersEnabled()).toBe(false);
});
