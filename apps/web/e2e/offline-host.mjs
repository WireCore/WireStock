import dns from 'node:dns/promises';
import { syncBuiltinESMExports } from 'node:module';

// Loaded into the e2e server: the host of the chat client in chat.spec.ts
// looks like an outage, so the server uses the description it has stored and
// the test needs no internet.
const { lookup } = dns;
dns.lookup = (host, ...rest) =>
	host === 'chat.example'
		? Promise.reject(
				Object.assign(new Error('offline'), { code: 'EAI_AGAIN' })
			)
		: lookup(host, ...rest);
syncBuiltinESMExports();
