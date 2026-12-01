import { Router } from 'express';
import { get } from '../store.js';
import { buildDiff, diffWords } from '../tailor.js';
import { highlightTerms, draftSummary } from '../drafts.js';
import { resumeToPdf, resumeToDocx, textToPdf, textToDocx, CONTENT_TYPES, safeName } from '../export.js';
import { scoreJob } from '../match.js';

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
    version: { n: version.n, note: version.note, warnings: version.warnings, notes: version.notes },
    job: { ...job, match: scoreJob(job, db.profile) },
    highlights: highlightTerms(job, db.profile),
    resume: { diff: buildDiff(db.profile, version.resume), data: version.resume },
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
