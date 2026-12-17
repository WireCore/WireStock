import { startReminders } from './lib/scheduler.js';
import { buildServer } from './server.js';

const app = buildServer({ logger: true });
await app.listen({ port: Number(process.env.PORT ?? 8090), host: '0.0.0.0' });
startReminders();
