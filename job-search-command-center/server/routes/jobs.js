import { Router } from 'express';
import { get, save } from '../store.js';
import { searchJobs, deriveQuery } from '../jobs/search.js';
import { withMatch } from '../match.js';
import { ensureDraft, dropDraft } from '../drafts.js';

// Jobs as the UI sees them: scored against the current profile, best first, with the user's decision.
export function view(db) {
  const scored = db.profile ? withMatch(db.jobs, db.profile) : db.jobs.map(j => ({ ...j, match: null }));
  return scored.map(j => ({ ...j, decision: db.decisions[j.id] || null }));
}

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

  r.get('/jobs', (_req, res) => res.json({ jobs: view(get()) }));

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
    res.json({ query: result.query, status: result.status, jobs: view(db) });
  });

  // One click: Interested / Not interested. Sending null clears the choice.
  r.put('/jobs/:id/decision', async (req, res) => {
    const db = get();
    const id = req.params.id;
    if (!db.jobs.some(j => j.id === id)) return res.status(404).json({ error: 'Job not found.' });
    const d = req.body?.decision;
    if (![null, 'interested', 'not_interested'].includes(d)) return res.status(400).json({ error: 'Invalid decision.' });
    if (d) db.decisions[id] = d; else delete db.decisions[id];
    save();
    // Interested starts preparing the application; anything else discards unfinished work.
    let draftId = null;
    if (d === 'interested') draftId = (await ensureDraft(id))?.id || null;
    else dropDraft(id);
    res.json({ id, decision: d, draftId });
  });

  // Numbers for the sidebar badges and the pipeline line in the header.
  r.get('/summary', (_req, res) => {
    const db = get();
    const undecided = db.jobs.filter(j => !db.decisions[j.id]).length;
    const interested = db.jobs.filter(j => db.decisions[j.id] === 'interested').length;
    const open = db.drafts.filter(d => d.status !== 'approved' && d.status !== 'cancelled');
    res.json({
      shortlist: undecided, interested,
      preparing: 0, awaitingReview: open.length,
      applied: db.applications.length,
    });
  });

  return r;
}
