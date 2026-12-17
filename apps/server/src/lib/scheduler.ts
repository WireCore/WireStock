import { env } from './env.js';
import { runDigest } from '../services/ReminderService.js';

const HOUR = 3_600_000;

/// The hourly best-before digest, started by `index.ts` only (never in tests).
/// Restart-safe: `runDigest` skips users already mailed today.
export function startReminders() {
	if (!env.REMINDERS) return;
	const run = () =>
		void runDigest(new Date()).catch(() =>
			// eslint-disable-next-line no-console -- no request logger at hand here
			console.error('reminder run failed')
		);
	setTimeout(run, 30_000).unref();
	setInterval(run, HOUR).unref();
}
