import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import { createUsersRouter } from './routes/users';
import type { DbQueryFn } from './routes/users';
import { createOrdersRouter } from './routes/orders';
import type { GenericDbQueryFn, OrderDbClient } from './routes/orders';
import type { OnChainTokenChecker } from './services/sepoliaTokenChecker';
import type { SettlementService } from './services/settlementRelayer';

export interface AppDependencies {
  query: DbQueryFn;
  checkConnection: () => Promise<unknown>;
  getClient?: () => Promise<OrderDbClient>;
  tokenChecker?: OnChainTokenChecker;
  settlementService?: SettlementService;
}

/**
 * Creates the Express application without binding a port or importing live DB config,
 * allowing offline HTTP route tests with a mock database, mock token checker, and mock relayer.
 * Routing under `/api` is compatible with Vite same-origin dev proxying without CORS.
 */
export function createApp({
  query,
  checkConnection,
  getClient,
  tokenChecker,
  settlementService,
}: AppDependencies) {
  const app = express();

  app.use(express.json());

  // Handle malformed JSON payloads cleanly without leaking stack details or secrets
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err instanceof SyntaxError && 'status' in err && (err as { status?: number }).status === 400) {
      res.status(400).json({ error: 'Invalid JSON request body.' });
      return;
    }
    next(err);
  });

  // Health check endpoint
  app.get('/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      service: 'cryptovault-api',
    });
  });

  // Database health check endpoint
  app.get('/health/db', async (_req: Request, res: Response) => {
    try {
      await checkConnection();
      res.json({
        status: 'ok',
        database: 'connected',
      });
    } catch {
      console.error('Database connection check failed.');
      res.status(503).json({
        status: 'error',
        database: 'disconnected',
        message: 'Failed to connect to the database',
      });
    }
  });

  // Unverified public wallet-address registration endpoint (not authentication)
  app.use('/api/users', createUsersRouter(query));

  // Off-chain limit order book, FIFO matching, gas relayer & on-chain settlement verification
  app.use(
    '/api/orders',
    createOrdersRouter(
      query as unknown as GenericDbQueryFn,
      getClient,
      tokenChecker,
      settlementService
    )
  );

  return app;
}
