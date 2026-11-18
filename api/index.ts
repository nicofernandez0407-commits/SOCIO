import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import { type ApiRouterDeps, createApiRouter } from '../backend/src/api/routes.ts';
import { SocioDatabase } from '../backend/src/memory/database.ts';

let cachedDb: SocioDatabase | null = null;
let cachedRouter: express.Router | null = null;
let cloudInitPromise: Promise<void> | null = null;

function ensureDb(): SocioDatabase {
  if (!cachedDb) {
    cachedDb = new SocioDatabase();
  }
  return cachedDb;
}

async function ensureCloudReady(): Promise<SocioDatabase> {
  const db = ensureDb();
  if (!cloudInitPromise) {
    cloudInitPromise = db
      .initCloudSync()
      .then((res) => {
        if (res.warning) {
          console.warn('[SOCIO Vercel] Supabase hydration warning:', res.warning);
          cloudInitPromise = null;
        }
      })
      .catch((err) => {
        console.warn('[SOCIO Vercel] Supabase init error:', err);
        cloudInitPromise = null;
      });
  }
  await cloudInitPromise;
  return db;
}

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
