// Focused 2-column workspace: Applications Queue on the left, Review panel on the right.
// Runs on mock data so the layout can be evaluated without a configured profile.
import { esc, toast } from '../lib.js';

const FILTERS = [
  { key: 'all', label: 'All', cls: 'all' },
  { key: 'Ready to Submit', label: 'Ready to Submit', cls: 'ready' },
  { key: 'Drafting', label: 'Drafting', cls: 'draft' },
  { key: 'Follow-Up', label: 'Follow-Up', cls: 'follow' },
];

// Realistic mock applications. stage maps to a queue filter.
const MOCK = [
  {
    id: 'mock-1', role: 'Senior Frontend Engineer', company: 'Northwind Health',
    stage: 'Ready to Submit', location: 'Remote · US', updated: 'Ready 2 days ago',
    resumeReady: 100, coverReady: 92, answers: 'All 6 form answers drafted',
    checks: [
      [true, 'Resume tailored to posting keywords'],
      [true, 'Cover letter approved (v3)'],
      [true, 'Salary expectations answer saved'],
    ],
    note: 'Posting closes Friday. Referral from Priya — mention her name in the opening line.',
  },
  {
    id: 'mock-2', role: 'Product Engineer, Platform', company: 'Cobalt Systems',
    stage: 'Ready to Submit', location: 'Hybrid · Boston, MA', updated: 'Ready yesterday',
    resumeReady: 96, coverReady: 88, answers: '5 of 7 answers drafted',
    checks: [
      [true, 'Resume tailored to posting keywords'],
      [true, 'Cover letter approved (v2)'],
      [false, 'Add portfolio link to the form before submitting'],
    ],
    note: 'Two voluntary self-identification questions left blank on purpose.',
  },
  {
    id: 'mock-3', role: 'Full-Stack Developer', company: 'Lumen Analytics',
    stage: 'Drafting', location: 'Remote · EU-friendly', updated: 'Drafted 4 hours ago',
    resumeReady: 84, coverReady: 45, answers: '3 of 5 answers drafted',
    checks: [
      [true, 'Resume tailored to posting keywords'],
      [false, 'Cover letter still in first draft — make it shorter'],
      [false, 'Story for “tell me about a conflict” not saved yet'],
    ],
    note: 'Asked for a version that leans more on the metrics from the Freska project.',
  },
  {
    id: 'mock-4', role: 'Engineering Manager, Web', company: 'Harborline Logistics',
    stage: 'Drafting', location: 'On-site · Seattle, WA', updated: 'Drafted 2 days ago',
    resumeReady: 78, coverReady: 60, answers: '4 of 6 answers drafted',
    checks: [
      [false, 'Move the team-lead bullets up in the resume'],
      [true, 'Cover letter approved (v1)'],
      [false, 'Add the certification dates to your details'],
    ],
    note: 'Hiring manager posted on LinkedIn last week — warm intro possible via Ali.',
  },
  {
    id: 'mock-5', role: 'Senior Software Engineer', company: 'Vela Financial',
    stage: 'Follow-Up', location: 'Hybrid · Austin, TX', updated: 'Applied 9 days ago',
    resumeReady: 100, coverReady: 100, answers: 'Submitted',
    checks: [
      [true, 'Application submitted (v4)'],
      [false, 'No reply yet — send a short follow-up email'],
      [true, 'Thank-you note sent after the recruiter screen'],
    ],
    note: 'Recruiter said decisions land mid-month. Keep the follow-up to three sentences.',
  },
];

const state = { filter: 'all', selected: 'mock-1' };

const pillCls = s => ({ 'Ready to Submit': 'ready', Drafting: 'draft', 'Follow-Up': 'follow' }[s] || 'all');

function queueList() {
  const apps = state.filter === 'all' ? MOCK : MOCK.filter(a => a.stage === state.filter);
  if (!apps.length) return `<p class="ws-empty">Nothing in this queue right now.</p>`;
  return `<div class="ws-list">${apps.map(a => `
    <button class="ws-item" data-id="${esc(a.id)}" aria-current="${a.id === state.selected}">
      <span class="t">${esc(a.role)}</span>
      <span class="m">${esc(a.company)} · ${esc(a.location)}</span>
      <span class="fr"><span class="pill ${pillCls(a.stage)}">${esc(a.stage)}</span><span class="m">${esc(a.updated)}</span></span>
    </button>`).join('')}</div>`;
}

function reviewPanel() {
  const a = MOCK.find(x => x.id === state.selected);
  if (!a) return `<div class="ws-panel"><p class="ws-empty">Select an application to review it.</p></div>`;
  const overall = Math.round((a.resumeReady * 2 + a.coverReady) / 3);
  const ready = a.stage === 'Ready to Submit';
  const row = (label, v) => `
    <div class="r"><span class="rl"><b>${esc(label)}</b><span class="m">${v}%</span></span>
      <span class="track"><span class="fill ${v >= 90 ? 'good' : v >= 70 ? 'mid' : ''}" style="width:${v}%"></span></span></div>`;
  return `<div class="ws-panel">
    <div class="ws-head">
      <div><h3>${esc(a.role)}</h3><p class="sub">${esc(a.company)} · ${esc(a.location)}</p></div>
      <span class="pill ${pillCls(a.stage)}">${esc(a.stage)}</span>
    </div>
    <div class="readiness">
      ${row('Tailored resume', a.resumeReady)}
      ${row('Cover letter', a.coverReady)}
      ${row('Form answers', a.answers.startsWith('Submitted') ? 100 : /All /.test(a.answers) ? 90 : 60)}
    </div>
    <p class="m" style="margin:0 0 14px;font-size:13px">${esc(a.answers)}</p>
    <div class="checks-ws">${a.checks.map(([ok, t]) =>
      `<span><span class="ck${ok ? '' : ' no'}">${ok ? '✓' : '!'}</span>${esc(t)}</span>`).join('')}</div>
    ${a.note ? `<p class="ws-note">${esc(a.note)}</p>` : ''}
    <div class="ws-actions">
      ${ready
        ? `<button class="btn primary" data-act="submit">Mark Ready &amp; Submit</button>`
        : `<button class="btn primary" data-act="ready">Mark Ready</button>`}
      <button class="btn" data-act="docs">Open documents</button>
    </div>
    <p class="ws-note">Nothing is sent automatically — Submit always asks you to confirm first.</p>
  </div>`;
}

export async function workspace(el) {
  const counts = f => f === 'all' ? MOCK.length : MOCK.filter(a => a.stage === f).length;
  el.innerHTML = `<div class="ws">
    <div class="ws-queue">
      <div class="filters" style="margin-bottom:16px">${FILTERS.map(f =>
        `<button class="chip${state.filter === f.key ? ' on' : ''}" data-f="${esc(f.key)}">
          ${esc(f.label)} · ${counts(f.key)}</button>`).join('')}</div>
      ${queueList()}
    </div>
    <div class="ws-detail">${reviewPanel()}</div>
  </div>`;

  const q = sel => [...el.querySelectorAll(sel)];
  q('[data-f]').forEach(b => b.onclick = () => {
    state.filter = b.dataset.f;
    const stillVisible = state.filter === 'all' || MOCK.some(a => a.id === state.selected && a.stage === state.filter);
    if (!stillVisible) state.selected = (MOCK.find(a => a.stage === state.filter) || MOCK[0]).id;
    workspace(el);
  });
  q('.ws-item').forEach(b => b.onclick = () => { state.selected = b.dataset.id; workspace(el); });
  q('[data-act]').forEach(b => b.onclick = () => {
    const a = MOCK.find(x => x.id === state.selected);
    if (b.dataset.act === 'ready') {
      a.stage = 'Ready to Submit';
      toast(`${a.role} marked ready to submit.`);
      workspace(el);
    } else if (b.dataset.act === 'submit') {
      if (confirm(`Submit the application for ${a.role} at ${a.company}?`)) {
        a.stage = 'Follow-Up';
        toast(`Submitted. ${a.company} application moved to Follow-Up.`);
        workspace(el);
      }
    } else {
      toast('Mock data — the full document viewer lives in the Review queue.');
    }
  });
}
