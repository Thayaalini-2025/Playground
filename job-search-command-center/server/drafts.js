// A draft is one application being prepared for one job. Each draft keeps every version it has produced.
import { get, save, uid } from './store.js';
import { tailorResume } from './tailor.js';
import { writeCover } from './cover.js';
import { VOCAB, keywordsIn, skillsYouHave } from './match.js';

// Words in the posting worth highlighting next to the document: the ones the profile truthfully covers.
export function highlightTerms(job, profile) {
  const have = skillsYouHave(profile);
  const hits = new Set();
  for (const [label, re] of VOCAB) {
    if (!have.has(label)) continue;
    const g = new RegExp(re.source, re.flags.includes('i') ? 'gi' : 'g');
    for (const m of job.description.matchAll(g)) hits.add(m[0]);
  }
  return [...hits];
}

// Builds the next version of a draft. Later features add the cover letter and form answers here.
// opts carries the knobs the revise loop sets: { length, tone, metrics, instructions, styleRules }.
export async function generateVersion(profile, job, { note = null, ...opts } = {}) {
  const { resume, notes, warnings } = await tailorResume(profile, job);
  const cover = await writeCover(profile, job, opts);
  return {
    createdAt: new Date().toISOString(), note, resume, notes,
    cover: { paragraphs: cover.paragraphs, text: cover.text },
    warnings: [...warnings, ...cover.warnings],
  };
}

export async function ensureDraft(jobId) {
  const db = get();
  const existing = db.drafts.find(d => d.jobId === jobId);
  if (existing) return existing;
  const job = db.jobs.find(j => j.id === jobId);
  if (!job || !db.profile) return null;
  const v = await generateVersion(db.profile, job);
  const draft = { id: uid('draft'), jobId, status: 'review', createdAt: v.createdAt, versions: [{ n: 1, ...v }] };
  db.drafts.push(draft);
  save();
  return draft;
}

// Un-marking a job discards unfinished work, but never an application that was already approved.
export function dropDraft(jobId) {
  const db = get();
  const before = db.drafts.length;
  db.drafts = db.drafts.filter(d => d.jobId !== jobId || d.status === 'approved');
  if (db.drafts.length !== before) save();
}

export const draftSummary = (d, db = get()) => {
  const job = db.jobs.find(j => j.id === d.jobId);
  return { id: d.id, status: d.status, jobId: d.jobId, title: job?.title, company: job?.company, versions: d.versions.length, createdAt: d.createdAt };
};
