import { env } from './env.js';
import { forgetGoneAccounts } from '../services/AuditService.js';
import { purgeChatClients } from '../services/ChatClientService.js';
import { purgeTokens } from '../services/PushService.js';
import { runDigest } from '../services/ReminderService.js';
import { purgeImportLines } from '../services/ImportService.js';
import { purgeRemoved } from '../services/ShoppingService.js';

const HOUR = 3_600_000;

/// The hourly best-before digest and clean-up, started by `index.ts` only (never in tests).
/// Restart-safe: `runDigest` skips users already mailed today. Returns the stop.
export function startReminders(): () => void {
	if (!env.REMINDERS) return () => {};
	const run = () => {
		void runDigest(new Date()).catch(() =>
			// eslint-disable-next-line no-console -- no request logger at hand here
			console.error('reminder run failed')
		);
		void purgeRemoved(new Date()).catch(() =>
			// eslint-disable-next-line no-console -- no request logger at hand here
			console.error('shopping clean-up failed')
		);
		void purgeImportLines(new Date()).catch(() =>
			// eslint-disable-next-line no-console -- no request logger at hand here
			console.error('import clean-up failed')
		);
		void forgetGoneAccounts().catch(() =>
			// eslint-disable-next-line no-console -- no request logger at hand here
			console.error('change log clean-up failed')
		);
		void purgeChatClients(new Date()).catch(() =>
			// eslint-disable-next-line no-console -- no request logger at hand here
			console.error('chat client clean-up failed')
		);
		void purgeTokens(new Date()).catch(() =>
			// eslint-disable-next-line no-console -- no request logger at hand here
			console.error('push clean-up failed')
		);
	};
	const first = setTimeout(run, 30_000).unref();
	const hourly = setInterval(run, HOUR).unref();
	return () => {
		clearTimeout(first);
		clearInterval(hourly);
	};
}
