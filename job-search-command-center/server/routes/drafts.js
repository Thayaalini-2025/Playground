import { Router } from 'express';
import { get, save } from '../store.js';
import { buildDiff, diffWords } from '../tailor.js';
import { highlightTerms, draftSummary, reviseDraft } from '../drafts.js';
import { resumeToPdf, resumeToDocx, textToPdf, textToDocx, CONTENT_TYPES, safeName } from '../export.js';
import { scoreJob } from '../match.js';
import { factFields, customQuestion, SENSITIVE } from '../answers.js';
import { fillFromMemory } from '../drafts.js';
import { logApplication } from '../tracker.js';
import { rememberAnswer, rememberStory, draftFromContext } from '../memory.js';

export const draftsRouter = Router();

function load(req, res) {
  const db = get();
  const draft = db.drafts.find(d => d.id === req.params.id);
  if (!draft) { res.status(404).json({ error: 'Application not found.' }); return null; }
  const n = parseInt(req.query.v, 10) || draft.versions.at(-1).n;
  const version = draft.versions.find(v => v.n === n);
  if (!version) { res.status(404).json({ error: 'Version not found.' }); return null; }
  const job = db.jobs.find(j => j.id === draft.jobId);
  return { db, draft, version, job };
}

draftsRouter.get('/drafts', (_req, res) => {
  const db = get();
  res.json({ drafts: db.drafts.map(d => draftSummary(d, db)) });
});

draftsRouter.get('/drafts/:id', (req, res) => {
  const c = load(req, res);
  if (!c) return;
  const { db, draft, version, job } = c;
  res.json({
    draft: draftSummary(draft, db),
    versions: draft.versions.map(v => ({ n: v.n, createdAt: v.createdAt, note: v.note })),
    approvedVersion: draft.approvedVersion || null,
    version: { n: version.n, note: version.note, warnings: version.warnings, notes: version.notes, messages: version.messages || [] },
    job: { ...job, match: scoreJob(job, db.profile) },
    highlights: highlightTerms(job, db.profile),
    resume: { diff: buildDiff(db.profile, version.resume), data: version.resume },
    answers: draft.answers || [],
    facts: factFields(db.profile),
    cover: {
      paragraphs: version.cover.paragraphs,
      // from v2 on, show what changed since the previous version
      diff: version.n > 1 ? diffWords(draft.versions.find(v => v.n === version.n - 1)?.cover.text || '', version.cover.text) : null,
    },
  });
});

draftsRouter.get('/drafts/:id/resume.:ext', async (req, res) => {
  const ext = req.params.ext;
  if (!CONTENT_TYPES[ext]) return res.status(404).json({ error: 'Use .pdf or .docx' });
  const c = load(req, res);
  if (!c) return;
  const buf = await (ext === 'pdf' ? resumeToPdf : resumeToDocx)(c.version.resume);
  res.set({
    'Content-Type': CONTENT_TYPES[ext],
    'Content-Disposition': `attachment; filename="${safeName(c.version.resume.name)}_${safeName(c.job.company)}_resume.${ext}"`,
  }).send(buf);
});

draftsRouter.get('/drafts/:id/cover.:ext', async (req, res) => {
  const ext = req.params.ext;
  if (!CONTENT_TYPES[ext]) return res.status(404).json({ error: 'Use .pdf or .docx' });
  const c = load(req, res);
  if (!c) return;
  const buf = await (ext === 'pdf' ? textToPdf(c.version.cover.text, 'Cover letter') : textToDocx(c.version.cover.text));
  res.set({
    'Content-Type': CONTENT_TYPES[ext],
    'Content-Disposition': `attachment; filename="${safeName(c.version.resume.name)}_${safeName(c.job.company)}_cover_letter.${ext}"`,
  }).send(buf);
});

// ---- the review loop: Approve / Request changes / Cancel ----
const open = (draft, res) => {
  if (draft.status === 'review') return true;
  res.status(409).json({ error: `This application is already ${draft.status}.` });
  return false;
};

draftsRouter.post('/drafts/:id/revise', async (req, res) => {
  const draft = get().drafts.find(d => d.id === req.params.id);
  if (!draft) return res.status(404).json({ error: 'Application not found.' });
  if (!open(draft, res)) return;
  const note = String(req.body?.note || '').trim();
  if (!note) return res.status(400).json({ error: 'Write a short note about what to change.' });
  if (note.length > 1000) return res.status(400).json({ error: 'Keep the note under 1000 characters.' });
  const v = await reviseDraft(draft, note);
  res.json({ version: v.n, messages: v.messages });
});

draftsRouter.post('/drafts/:id/approve', (req, res) => {
  const db = get();
  const draft = db.drafts.find(d => d.id === req.params.id);
  if (!draft) return res.status(404).json({ error: 'Application not found.' });
  if (!open(draft, res)) return;
  const n = parseInt(req.body?.version, 10) || draft.versions.at(-1).n;
  if (!draft.versions.some(v => v.n === n)) return res.status(404).json({ error: 'Version not found.' });
  draft.status = 'approved';
  draft.approvedVersion = n;
  draft.approvedAt = new Date().toISOString();
  save();
  logApplication(draft); // every approved application is logged automatically
  res.json({ status: 'approved', version: n });
});

draftsRouter.post('/drafts/:id/cancel', (req, res) => {
  const db = get();
  const draft = db.drafts.find(d => d.id === req.params.id);
  if (!draft) return res.status(404).json({ error: 'Application not found.' });
  if (!open(draft, res)) return;
  draft.status = 'cancelled';
  delete db.decisions[draft.jobId]; // back on the shortlist, undecided
  save();
  res.json({ status: 'cancelled' });
});

// ---- form answers (editable until the application is approved or cancelled) ----
draftsRouter.put('/drafts/:id/answers/:qid', (req, res) => {
  const draft = get().drafts.find(d => d.id === req.params.id);
  if (!draft) return res.status(404).json({ error: 'Application not found.' });
  const a = (draft.answers || []).find(x => x.id === req.params.qid);
  if (!a) return res.status(404).json({ error: 'Question not found.' });
  if (SENSITIVE.test(a.q)) return res.status(400).json({ error: 'Sensitive questions are not stored. Answer it on the form itself.' });
  const text = String(req.body?.a ?? '').slice(0, 4000);
  if (text !== a.a) {
    a.a = text; a.edited = true; a.source = 'Your words';
    const job = get().jobs.find(j => j.id === draft.jobId);
    rememberAnswer({ q: a.q, a: text, from: job?.company }); // learn from edits
  }
  save();
  res.json({ answer: a });
});

draftsRouter.post('/drafts/:id/questions', (req, res) => {
  const draft = get().drafts.find(d => d.id === req.params.id);
  if (!draft) return res.status(404).json({ error: 'Application not found.' });
  const q = String(req.body?.q || '').trim();
  if (q.length < 5) return res.status(400).json({ error: 'Type the question as it appears on the form.' });
  const item = fillFromMemory(customQuestion(q.slice(0, 500)), get().memory);
  (draft.answers ||= []).push(item);
  save();
  res.json({ answer: item });
});

// Ask once: the user gives a little context, the answer is drafted from it, and both are remembered.
draftsRouter.post('/drafts/:id/answers/:qid/context', async (req, res) => {
  const db = get();
  const draft = db.drafts.find(d => d.id === req.params.id);
  if (!draft) return res.status(404).json({ error: 'Application not found.' });
  const a = (draft.answers || []).find(x => x.id === req.params.qid);
  if (!a) return res.status(404).json({ error: 'Question not found.' });
  if (SENSITIVE.test(a.q)) return res.status(400).json({ error: 'Sensitive questions are not stored.' });
  const context = String(req.body?.context || '').trim();
  if (context.length < 20) return res.status(400).json({ error: 'Add a sentence or two about what happened and what you did.' });
  const job = db.jobs.find(j => j.id === draft.jobId);
  const d = await draftFromContext(a.q, context.slice(0, 2000), db.profile, { company: job?.company, title: job?.title });
  Object.assign(a, { a: d.answer, kind: 'memory', source: d.source, edited: true });
  const story = rememberStory({ title: d.title, text: context.slice(0, 2000), q: a.q, from: job?.company });
  rememberAnswer({ q: a.q, a: d.answer, from: job?.company });
  save();
  res.json({ answer: a, story });
});
