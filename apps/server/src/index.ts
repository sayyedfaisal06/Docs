import { createApp, createServices } from './app.js';
import { env } from './config/env.js';
import { connectPostgres, embeddedPostgres } from './db/database.js';
import { logger } from './lib/logger.js';

if (!env.DATABASE_URL && env.NODE_ENV === 'production') {
  logger.fatal('DATABASE_URL is required in production');
  process.exit(1);
}
if (!env.DATABASE_URL) logger.info('No DATABASE_URL: using the embedded Postgres');
const db = env.DATABASE_URL
  ? connectPostgres(env.DATABASE_URL, env.DATABASE_POOL_SIZE)
  : embeddedPostgres(env.EMBEDDED_DATABASE_PATH);
const app = createApp(env, createServices(db));

const server = app.listen(env.API_PORT, env.HOST, (err) => {
  if (err) {
    logger.fatal({ err }, 'Failed to start server');
    process.exit(1);
  }
  logger.info(`Server listening on http://${env.HOST}:${env.API_PORT}`);
});

// Keep idle connections open longer than a typical load balancer idle timeout (60s),
// otherwise the LB may reuse a socket the server already closed and return a 502.
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;

let shuttingDown = false;

function shutdown(signal: NodeJS.Signals) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'Shutting down');

  const forceExit = setTimeout(() => {
    logger.error('Shutdown timed out, forcing exit');
    process.exit(1);
  }, env.SHUTDOWN_TIMEOUT_MS);
  forceExit.unref();

  server.close((err) => {
    if (err) {
      logger.error({ err }, 'Error while closing server');
      process.exit(1);
    }
    void db.close().finally(() => {
      logger.info('Server closed');
      process.exit(0);
    });
  });
  server.closeIdleConnections();
}

process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);

process.on('uncaughtException', (err) => {
  logger.fatal({ err }, 'Uncaught exception');
  process.exit(1);
});

process.on('unhandledRejection', (reason) => {
  logger.fatal({ err: reason }, 'Unhandled promise rejection');
  process.exit(1);
});
