// A draft is one application being prepared for one job. Each draft keeps every version it has produced.
import { get, save, uid } from './store.js';
import { tailorResume } from './tailor.js';
import { writeCover } from './cover.js';
import { parseNote, mergeOpts } from './revise.js';
import { configured } from './llm.js';
import { buildAnswers } from './answers.js';
import { ruleOptions, distillRules, findAnswer } from './memory.js';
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
  const { resume, notes, warnings } = await tailorResume(profile, job, opts);
  const cover = await writeCover(profile, job, opts);
  return {
    createdAt: new Date().toISOString(), note, opts, resume, notes,
    cover: { paragraphs: cover.paragraphs, text: cover.text },
    warnings: [...warnings, ...cover.warnings],
  };
}

// Request changes: record the note, build the next version from the latest version's options plus what the note asks.
export async function reviseDraft(draft, noteText) {
  const db = get();
  const job = db.jobs.find(j => j.id === draft.jobId);
  const parsed = parseNote(noteText);
  const prev = draft.versions.at(-1);
  const opts = mergeOpts(prev.opts, parsed);
  const learned = ruleOptions(db.memory);
  const v = await generateVersion(db.profile, job, { note: parsed.text, ...opts, banned: learned.banned, styleRules: learned.styleRules, instructions: [parsed.text] });
  const n = prev.n + 1;
  const messages = parsed.applied.slice();
  if (!parsed.recognised && !configured()) {
    messages.push('Saved your note, but without an AI model configured I can only apply: shorter, longer, more formal, friendlier and more metrics. Edit the text yourself or rephrase.');
  }
  // `instructions` is per-note, so keep only the lasting options on the version
  const { instructions, ...lasting } = { ...opts };
  draft.versions.push({ n, ...v, opts: lasting, messages });
  db.memory.notes.push({ id: uid('note'), text: parsed.text, jobId: draft.jobId, draftId: draft.id, version: n, at: v.createdAt, from: job.company });
  const before = new Set(db.memory.styleRules.map(r => r.key));
  const rules = distillRules();
  const fresh = rules.filter(r => !before.has(r.key));
  if (fresh.length) draft.versions.at(-1).messages.push(`Learned: ${fresh.map(r => r.text.toLowerCase()).join('; ')}. You can edit or delete this under What I've learned.`);
  save();
  return draft.versions.at(-1);
}

// Unanswered questions are filled from the Q&A bank or a saved story, with the source shown.
export function fillFromMemory(a, mem) {
  if (a.a || a.kind === 'you') return a;
  const hit = findAnswer(a.q, mem);
  if (hit) Object.assign(a, { a: hit.a, kind: 'memory', source: hit.source, memoryId: hit.memoryId });
  return a;
}

export async function ensureDraft(jobId) {
  const db = get();
  const existing = db.drafts.find(d => d.jobId === jobId && d.status !== 'cancelled');
  if (existing) return existing;
  db.drafts = db.drafts.filter(d => d.jobId !== jobId); // a cancelled draft is replaced by a fresh one
  const job = db.jobs.find(j => j.id === jobId);
  if (!job || !db.profile) return null;
  const learned = ruleOptions(db.memory);
  const v = await generateVersion(db.profile, job, learned);
  v.opts = Object.fromEntries(Object.entries(learned).filter(([k]) => !['styleRules', 'banned'].includes(k)));
  if (db.memory.styleRules.length) v.messages = [`Applied what I've learned: ${db.memory.styleRules.map(r => r.text.toLowerCase()).join('; ')}.`];
  const answers = await buildAnswers(db.profile, job); // form answers live on the draft, not per version
  for (const a of answers) fillFromMemory(a, db.memory);
  const draft = { id: uid('draft'), jobId, status: 'review', createdAt: v.createdAt, versions: [{ n: 1, ...v }], answers };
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
