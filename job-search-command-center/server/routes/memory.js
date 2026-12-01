// "What I've learned": everything the tool remembers, viewable, editable and deletable.
import { Router } from 'express';
import { get, save } from '../store.js';
import { distillRules } from '../memory.js';

export const memoryRouter = Router();
const KINDS = ['stories', 'qa', 'styleRules', 'notes'];

memoryRouter.get('/memory', (_req, res) => {
  const m = get().memory;
  res.json({ stories: m.stories, qa: m.qa, styleRules: m.styleRules, notes: m.notes, filters: get().filters });
});

memoryRouter.put('/memory/:kind/:id', (req, res) => {
  const { kind, id } = req.params;
  if (!KINDS.includes(kind) || kind === 'notes') return res.status(400).json({ error: 'That cannot be edited.' });
  const item = get().memory[kind].find(x => x.id === id);
  if (!item) return res.status(404).json({ error: 'Not found.' });
  const b = req.body || {};
  const str = (v, max) => String(v ?? '').trim().slice(0, max);
  if (kind === 'stories') { if (b.title) item.title = str(b.title, 120); if (b.text) item.text = str(b.text, 4000); }
  if (kind === 'qa') { if (b.q) item.q = str(b.q, 500); if (b.a) item.a = str(b.a, 4000); }
  if (kind === 'styleRules' && b.text) {
    item.text = str(b.text, 200);
    item.manual = true; // edited by the user: kept as written, no longer re-derived
    item.source = 'Edited by you';
  }
  save();
  res.json({ item });
});

memoryRouter.delete('/memory/:kind/:id', (req, res) => {
  const { kind, id } = req.params;
  if (!KINDS.includes(kind)) return res.status(400).json({ error: 'Unknown kind.' });
  const m = get().memory;
  const item = m[kind].find(x => x.id === id);
  if (!item) return res.status(404).json({ error: 'Not found.' });
  m[kind] = m[kind].filter(x => x.id !== id);
  if (kind === 'styleRules' && item.key) (m.dismissed ||= []).push(item.key); // don't re-learn a rule the user deleted
  save();
  if (kind === 'notes') distillRules(); // rules built on that note may no longer hold
  res.json({ ok: true });
});
