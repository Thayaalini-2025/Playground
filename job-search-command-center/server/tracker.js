// Application tracking (feature 9). Every approved application is logged automatically.
import { get, save, uid } from './store.js';

export const STAGES = ['Applied', 'Screening', 'Interview 1', 'Interview 2', 'Final', 'Offer', 'Rejected'];
const DAY = 86400000;

export function logApplication(draft) {
  const db = get();
  if (db.applications.some(a => a.draftId === draft.id)) return null; // never log twice
  const job = db.jobs.find(j => j.id === draft.jobId) || {};
  const now = new Date().toISOString();
  const app = {
    id: uid('app'), draftId: draft.id, jobId: draft.jobId,
    company: job.company || '', role: job.title || '',
    postingUrl: job.url || '', applicationUrl: job.url || '',
    appliedAt: now, stage: 'Applied', reply: false, notes: '', lastActivity: now,
    version: draft.approvedVersion,
  };
  db.applications.push(app);
  save();
  return app;
}

export const daysIdle = (a, now = Date.now()) => Math.max(0, Math.floor((now - new Date(a.lastActivity).getTime()) / DAY));

export function updateApplication(id, { stage, reply, notes }) {
  const a = get().applications.find(x => x.id === id);
  if (!a) return null;
  if (stage !== undefined) {
    if (!STAGES.includes(stage)) throw Object.assign(new Error('Unknown stage.'), { status: 400 });
    if (stage !== a.stage) { a.stage = stage; a.lastActivity = new Date().toISOString(); }
  }
  if (reply !== undefined && Boolean(reply) !== a.reply) { a.reply = Boolean(reply); a.lastActivity = new Date().toISOString(); }
  if (notes !== undefined) a.notes = String(notes).slice(0, 2000);
  save();
  return a;
}

// CSV with spreadsheet formula injection guarded: postings come from the open web.
const cell = v => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export function toCsv(apps, now = Date.now()) {
  const head = ['Company', 'Role', 'Posting link', 'Application link', 'Date applied', 'Stage', 'Reply received', 'Days since last activity', 'Notes'];
  const rows = apps.map(a => [a.company, a.role, a.postingUrl, a.applicationUrl, a.appliedAt.slice(0, 10), a.stage, a.reply ? 'Yes' : 'No', daysIdle(a, now), a.notes]);
  return [head, ...rows].map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
