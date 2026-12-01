import { Router } from 'express';
import { get, save } from '../store.js';
import { STAGES, daysIdle, updateApplication, toCsv } from '../tracker.js';

export const applicationsRouter = Router();

applicationsRouter.get('/applications', (_req, res) => {
  const apps = get().applications.slice().sort((a, b) => b.appliedAt.localeCompare(a.appliedAt));
  res.json({ stages: STAGES, applications: apps.map(a => ({ ...a, daysIdle: daysIdle(a) })) });
});

applicationsRouter.get('/applications.csv', (_req, res) => {
  res.set({
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="applications_${new Date().toISOString().slice(0, 10)}.csv"`,
  }).send(toCsv(get().applications));
});

applicationsRouter.put('/applications/:id', (req, res) => {
  const a = updateApplication(req.params.id, req.body || {});
  if (!a) return res.status(404).json({ error: 'Application not found.' });
  res.json({ application: { ...a, daysIdle: daysIdle(a) } });
});

applicationsRouter.delete('/applications/:id', (req, res) => {
  const db = get();
  const before = db.applications.length;
  db.applications = db.applications.filter(a => a.id !== req.params.id);
  if (db.applications.length === before) return res.status(404).json({ error: 'Application not found.' });
  save();
  res.json({ ok: true });
});
