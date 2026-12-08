/** Express application factory (kept separate from server.js so tests can import it). */
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import compression from 'compression';
import rateLimit from 'express-rate-limit';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { env } from './config/env.js';
import { connectDB } from './config/db.js';
import routes from './routes/index.js';
import { sanitizeRequest } from './utils/sanitize.js';
import { notFound, errorHandler } from './middleware/error.js';
import { UPLOAD_DIR } from './services/storage.js';
import { closeExpiredTasks } from './services/domain.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function createApp() {
  const app = express();
  app.set('trust proxy', 1); // behind Render/Vercel/Nginx proxies (HTTPS termination)

  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' }, contentSecurityPolicy: false }));
  app.use(
    cors({
      origin: (origin, cb) => {
        if (!origin || env.clientUrls.includes('*') || env.clientUrls.includes(origin)) return cb(null, true);
        cb(null, false);
      },
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    })
  );
  app.use(compression());
  if (!env.isTest) app.use(morgan(env.isProd ? 'combined' : 'dev'));
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false, limit: '1mb' }));
  app.use(sanitizeRequest);
  app.use(
    '/api',
    rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 1000,
      standardHeaders: true,
      legacyHeaders: false,
      skip: () => !env.rateLimitEnabled,
      message: { success: false, message: 'Too many requests. Please slow down.' },
    })
  );

  // Connect to MongoDB on request (needed on Vercel)
  let lastSweep = 0;
  app.use('/api', async (_req, _res, next) => {
    try {
      await connectDB();
      // timers don't run reliably on Vercel, so close expired tasks during requests
      if (!env.isTest && Date.now() - lastSweep > 10 * 60 * 1000) {
        lastSweep = Date.now();
        await closeExpiredTasks().catch(() => {});
      }
      next();
    } catch (err) {
      next(err);
    }
  });

  app.use('/uploads', express.static(UPLOAD_DIR)); // local-disk fallback when Cloudinary is not configured
  app.use('/api', routes);
  app.use('/api', notFound);

  // Optional: serve the built React app from the same server (single-service deployment)
  const clientDist = path.resolve(__dirname, '../../dist');
  if (env.serveClient && fs.existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.get(/^(?!\/api|\/uploads).*/, (_req, res) => res.sendFile(path.join(clientDist, 'index.html')));
  } else {
    app.get('/', (_req, res) => res.json({ success: true, message: 'Smart Micro-Internship Platform API', data: { docs: '/api/health' } }));
  }

  app.use(notFound);
  app.use(errorHandler);
  return app;
}

export default createApp(); // Vercel uses this