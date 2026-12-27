import compression from 'compression';
import express from 'express';
import helmet from 'helmet';

import { UserStore } from './auth/users.js';
import type { Env } from './config/env.js';
import type { Database } from './db/database.js';
import { DocumentStore } from './documents/store.js';
import { requireUser } from './middleware/auth.js';
import { errorHandler } from './middleware/error-handler.js';
import { notFound } from './middleware/not-found.js';
import { createRateLimiter } from './middleware/rate-limit.js';
import { requestLogger } from './middleware/request-logger.js';
import { createAuthRouter } from './routes/auth.js';
import { createDocumentsRouter } from './routes/documents.js';
import { healthRouter } from './routes/health.js';

export interface AppServices {
  users: UserStore;
  documents: DocumentStore;
}

/** Accounts and documents, kept in one database. */
export function createServices(db: Database): AppServices {
  return { users: new UserStore(db), documents: new DocumentStore(db) };
}

export function createApp(config: Env, services: AppServices) {
  const app = express();

  app.set('env', config.NODE_ENV);
  app.set('trust proxy', config.TRUST_PROXY);

  app.use(requestLogger);
  app.use(helmet());
  app.use(compression());

  // Mounted before the rate limiter so load balancer probes are never throttled.
  app.use('/api/health', healthRouter);

  // Signing up and in (with its own, low limit on attempts).
  app.use('/api/auth', express.json({ limit: '10kb' }), createAuthRouter(services.users, config));

  // Everything else needs someone signed in.
  const signedIn = requireUser(services.users);

  // Documents save every 200 ms while someone types and take large snapshots, so they have their
  // own, higher limits.
  app.use(
    '/api/documents',
    createRateLimiter({ RATE_LIMIT_WINDOW_MS: 60_000, RATE_LIMIT_MAX: config.API_RATE_LIMIT_MAX }),
    signedIn,
    express.json({ limit: config.API_BODY_LIMIT }),
    createDocumentsRouter(services.documents, services.users),
  );

  app.use(createRateLimiter(config));
  app.use(express.json({ limit: config.BODY_LIMIT }));

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
