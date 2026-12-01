import { Router } from 'express';
import { get, save } from '../store.js';
import { searchJobs, deriveQuery } from '../jobs/search.js';

export function jobsRouter(searchOptions = {}) {
  const r = Router();

  r.get('/filters', (_req, res) => res.json({ filters: get().filters, query: deriveQuery(get().profile, get().filters) }));

  r.put('/filters', (req, res) => {
    const b = req.body || {};
    const list = v => (Array.isArray(v) ? v.map(s => String(s).trim()).filter(Boolean) : []);
    get().filters = {
      keywords: String(b.keywords || '').trim(),
      location: String(b.location || '').trim(),
      industry: String(b.industry || '').trim(),
      workModes: list(b.workModes).filter(m => ['remote', 'hybrid', 'onsite'].includes(m)),
      seniority: list(b.seniority).filter(m => ['junior', 'mid', 'senior', 'lead', 'director'].includes(m)),
      skills: list(b.skills),
      salaryMin: Math.max(0, parseInt(b.salaryMin, 10) || 0),
    };
    save();
    res.json({ filters: get().filters });
  });

  r.get('/jobs', (_req, res) => {
    const db = get();
    res.json({ jobs: db.jobs.map(j => ({ ...j, decision: db.decisions[j.id] || null })) });
  });

  r.post('/search', async (_req, res) => {
    const db = get();
    if (!db.profile) return res.status(409).json({ error: 'Upload your resume first so the search knows what to look for.' });
    const result = await searchJobs(db.profile, db.filters, searchOptions);
    // Jobs already marked Interested stay on the list so work in progress is never lost.
    const keep = db.jobs.filter(j => db.decisions[j.id] === 'interested' && !result.jobs.some(n => n.id === j.id));
    db.jobs = [...result.jobs, ...keep];
    // "Not interested" is deliberately not remembered across searches (out of scope per the brief).
    for (const id of Object.keys(db.decisions)) if (db.decisions[id] === 'not_interested') delete db.decisions[id];
    save();
    res.json({ query: result.query, status: result.status, count: db.jobs.length, jobs: db.jobs.map(j => ({ ...j, decision: db.decisions[j.id] || null })) });
  });

  return r;
}
