import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import { type ApiRouterDeps, createApiRouter } from '../backend/src/api/routes.ts';
import { SocioDatabase } from '../backend/src/memory/database.ts';

export const SUPABASE_REHYDRATE_INTERVAL_MS = 8_000;
export const SUPABASE_FAILURE_BACKOFF_MS = 60_000;

export function createCloudHydrator(
  getDb: () => Pick<SocioDatabase, 'initCloudSync'>,
  nowFn: () => number = () => Date.now()
) {
  let inFlight: Promise<void> | null = null;
  let lastHydratedAtMs = 0;
  let nextRetryAtMs = 0;

  return async function ensureHydrated(): Promise<void> {
    const now = nowFn();
    if (inFlight) {
      await inFlight;
      return;
    }
    if (nextRetryAtMs > 0 && now < nextRetryAtMs) {
      return;
    }
    if (lastHydratedAtMs > 0 && now - lastHydratedAtMs < SUPABASE_REHYDRATE_INTERVAL_MS) {
      return;
    }

    const db = getDb();
    inFlight = db
      .initCloudSync()
      .then((res) => {
        if (res.warning) {
          console.warn('[SOCIO Vercel] Supabase hydration warning:', res.warning);
          nextRetryAtMs = nowFn() + SUPABASE_FAILURE_BACKOFF_MS;
        } else {
          lastHydratedAtMs = nowFn();
          nextRetryAtMs = 0;
        }
      })
      .catch((err) => {
        console.warn('[SOCIO Vercel] Supabase init error:', err);
        nextRetryAtMs = nowFn() + SUPABASE_FAILURE_BACKOFF_MS;
      })
      .finally(() => {
        inFlight = null;
      });

    await inFlight;
  };
}

let cachedDb: SocioDatabase | null = null;
let cachedRouter: express.Router | null = null;

function ensureDb(): SocioDatabase {
  if (!cachedDb) {
    cachedDb = new SocioDatabase();
  }
  return cachedDb;
}

const ensureCloudReady = createCloudHydrator(ensureDb);

export function createVercelApp(dbOverride?: SocioDatabase, deps?: ApiRouterDeps) {
  const vercelApp = express();
  vercelApp.use(express.json({ limit: '12mb' }));

  const overrideRouter = dbOverride ? createApiRouter(dbOverride, deps) : null;

  vercelApp.use('/api', async (_req: Request, _res: Response, next: NextFunction) => {
    try {
      if (!dbOverride) {
        await ensureCloudReady();
      }
      next();
    } catch (err) {
      next(err);
    }
  });

  vercelApp.use('/api', (req: Request, res: Response, next: NextFunction) => {
    if (overrideRouter) {
      return overrideRouter(req, res, next);
    }
    if (!cachedRouter) {
      cachedRouter = createApiRouter(ensureDb(), deps);
    }
    return cachedRouter(req, res, next);
  });

  return vercelApp;
}

const app = createVercelApp();
export default app;
