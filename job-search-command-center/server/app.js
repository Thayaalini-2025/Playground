import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { profileRouter } from './routes/profile.js';
import { jobsRouter } from './routes/jobs.js';
import { draftsRouter } from './routes/drafts.js';
import { memoryRouter } from './routes/memory.js';
import { applicationsRouter } from './routes/applications.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

export function createApp({ searchOptions } = {}) {
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  // feature routers are mounted here, one per commit
  app.use('/api', profileRouter);
  app.use('/api', jobsRouter(searchOptions));
  app.use('/api', draftsRouter);
  app.use('/api', memoryRouter);
  app.use('/api', applicationsRouter);
  app.use(express.static(path.join(root, 'public')));
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));
  app.use((err, _req, res, _next) => {
    if (!err.status || err.status >= 500) console.error(err);
    res.status(err.status || 500).json({ error: err.message || 'Server error' });
  });
  return app;
}
