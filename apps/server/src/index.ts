import { env } from './lib/env.js';
import { startReminders } from './lib/scheduler.js';
import { buildServer } from './server.js';
import { purgeTokens } from './services/PushService.js';

const app = buildServer({ logger: true });
await app.listen({ port: Number(process.env.PORT ?? 8090), host: '0.0.0.0' });
if (env.ALLOW_EXPO_REDIRECT) {
	app.log.warn(
		'ALLOW_EXPO_REDIRECT=1 sends connect codes to Expo Go (exp://); development only, never set it in production'
	);
}
const stopReminders = startReminders();
// Here too: `REMINDERS=off` stops the hourly clean-up.
purgeTokens(new Date()).catch(() => app.log.error('push clean-up failed'));

// `docker stop` sends SIGTERM to node (PID 1): finish open requests, then exit
// before Docker's 10 s SIGKILL. A second signal or a hanging close exits at once.
let closing = false;
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
	process.on(signal, () => {
		if (closing) process.exit(1);
		closing = true;
		stopReminders();
		setTimeout(() => process.exit(1), 9_000).unref();
		app.close().then(
			() => process.exit(0),
			() => process.exit(1)
		);
	});
}
