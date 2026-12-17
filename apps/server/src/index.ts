import { env } from './lib/env.js';
import { startReminders } from './lib/scheduler.js';
import { buildServer } from './server.js';

const app = buildServer({ logger: true });
await app.listen({ port: Number(process.env.PORT ?? 8090), host: '0.0.0.0' });
if (env.ALLOW_EXPO_REDIRECT) {
	app.log.warn(
		'ALLOW_EXPO_REDIRECT=1 sends connect codes to Expo Go (exp://); development only, never set it in production'
	);
}
startReminders();
