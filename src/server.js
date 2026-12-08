/** Process entry point: connect to MongoDB, start HTTP server, schedule housekeeping. */
import { env } from './config/env.js';
import { connectDB } from './config/db.js';
import { createApp } from './app.js';
import { closeExpiredTasks } from './services/domain.js';
import { Task, User } from './models/index.js';

async function main() {
  await connectDB();
  console.log('[db] connected to MongoDB');
  // make sure indexes (unique email, unique application per task, ...) exist
  await Promise.all([Task.init(), User.init()]);

  const app = createApp();
  const server = app.listen(env.port, () => console.log(`[server] listening on port ${env.port} (${env.nodeEnv})`));

  // SRS 4.3.1: tasks whose deadline passed become Closed - sweep every 10 minutes
  closeExpiredTasks().catch(() => {});
  const timer = setInterval(() => closeExpiredTasks().catch(() => {}), 10 * 60 * 1000);
  timer.unref();

  const shutdown = (sig) => {
    console.log(`[server] ${sig} received, shutting down`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('[server] failed to start:', err.message);
  process.exit(1);
});
