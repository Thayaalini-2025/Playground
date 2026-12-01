// Learning memory (feature 8, Basic level, plus a page to view, edit and delete what was learned).
// - Q&A bank: the user's own answers, reused when a similar question comes up.
// - Stories: real experiences the user described once; never invented, only the user's words.
// - Style rules: distilled from change-request notes. A one-off note is not enough; a rule needs
//   the same request twice, unless the note is an explicit "never/always" instruction.
import { get, save, uid } from './store.js';
import { parseNote, mergeOpts } from './revise.js';
import { findInventions } from './tailor.js';
import { chat, GROUND_RULES } from './llm.js';

// ---------- question similarity ----------
const STOP = new Set('a an the to of in on at for and or you your us we me my i is are was were be been do did does have has had with about this that what when where which who how tell describe give example time please would could can will'.split(' '));
const CONCEPTS = [
  ['failure', /went wrong|mistake|fail|setback|problem|error|issue/],
  ['pressure', /stress|pressure|deadline|tight|urgent|difficult situation/],
  ['conflict', /conflict|disagree|difficult (?:colleague|coworker|stakeholder)|push ?back/],
  ['achievement', /proud|achievement|accomplish|success|impact/],
  ['motivation', /why .*(?:work|join|apply|interest)|motivat|interest(?:ed)? in (?:this|the|our)/],
  ['intro', /about yourself|introduce yourself|walk us through|your background/],
  ['leadership', /\blead|leader|mentor|manag(?:e|ed|ing) (?:a |the )?team/],
  ['learning', /learn(?:ed|t)? (?:a|something) new|new skill|quickly learn/],
  ['data', /data|analys|sql|report/],
];
const stem = w => w.replace(/(?:ing|ed|es|s)$/, '');

export function concepts(text) {
  const t = String(text).toLowerCase();
  return new Set(CONCEPTS.filter(([, re]) => re.test(t)).map(([c]) => c));
}
const words = t => new Set(String(t).toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 2 && !STOP.has(w)).map(stem));

// 0..1: shared concepts count most, then shared words.
export function similarity(a, b) {
  const ca = concepts(a), cb = concepts(b);
  const wa = words(a), wb = words(b);
  const jac = (x, y) => (x.size + y.size ? [...x].filter(v => y.has(v)).length / new Set([...x, ...y]).size : 0);
  return ca.size || cb.size ? 0.7 * jac(ca, cb) + 0.3 * jac(wa, wb) : jac(wa, wb);
}

const THRESHOLD = 0.5;
const fmtDate = iso => new Date(iso).toLocaleDateString('en-CA', { day: 'numeric', month: 'short' });

// ---------- Q&A bank and stories ----------
export function findAnswer(q, mem = get().memory) {
  let best = null;
  for (const item of mem.qa) {
    const s = similarity(q, item.q);
    if (s >= THRESHOLD && (!best || s > best.score)) best = { item, score: s };
  }
  if (best) return { a: best.item.a, source: `From your answer${best.item.from ? ` on the ${best.item.from} application` : ''}, ${fmtDate(best.item.at)}`, memoryId: best.item.id };
  // no saved answer: a saved story about the same kind of situation is the next best thing
  const qc = concepts(q);
  const story = mem.stories.find(st => [...concepts(`${st.title} ${st.q || ''} ${st.text}`)].some(c => qc.has(c) && c !== 'data'));
  if (story) return { a: story.text, source: `From your story “${story.title}”`, memoryId: story.id };
  return null;
}

export function rememberAnswer({ q, a, from }) {
  const mem = get().memory;
  const text = String(a || '').trim();
  if (!text) return null;
  const same = mem.qa.find(x => x.q.trim().toLowerCase() === q.trim().toLowerCase());
  if (same) Object.assign(same, { a: text, from, at: new Date().toISOString() });
  else mem.qa.push({ id: uid('qa'), q, a: text, from, at: new Date().toISOString() });
  save();
  return same || mem.qa.at(-1);
}

// Short title from the user's own words: first clause, trimmed.
const titleFrom = text => {
  const first = text.split(/(?<=[.!?])\s+/)[0].replace(/[.!?]$/, '');
  return first.length > 70 ? `${first.slice(0, 67).trim()}…` : first;
};

// Ask-once flow: the user gives a little context; the answer is drafted from those words only.
export async function draftFromContext(q, context, profile, { company, title } = {}) {
  const ctx = String(context).trim().replace(/\s+/g, ' ');
  let answer = /[.!?]$/.test(ctx) ? ctx : `${ctx}.`;
  answer = answer[0].toUpperCase() + answer.slice(1);
  let source = 'Your words';
  try {
    const raw = await chat([
      { role: 'system', content: `${GROUND_RULES}\nAlso use the CONTEXT the candidate wrote. Write a 3-5 sentence answer to the question in first person (situation, what I did, result). Do not add any detail, number or outcome that is not in PROFILE or CONTEXT. Reply with the answer only.` },
      { role: 'user', content: `QUESTION: ${q}\n\nCONTEXT FROM THE CANDIDATE:\n${ctx}\n\nPROFILE SUMMARY:\n${profile.summary}` },
    ]);
    if (raw && !findInventions(raw, profile, { allowText: ctx, allowNames: [company, title].filter(Boolean) }).length) {
      answer = raw.trim();
      source = 'Drafted by the AI from your words, checked against them';
    }
  } catch { /* keep the user's own words */ }
  return { answer, source, title: titleFrom(ctx) };
}

export function rememberStory({ title, text, q, from }) {
  const mem = get().memory;
  const story = { id: uid('story'), title, text, q, from, at: new Date().toISOString() };
  mem.stories.push(story);
  save();
  return story;
}

// ---------- style rules ----------
const BAN = /(?:don'?t|do not|never|avoid|stop|no more)\s+(?:use|using|say|saying|writing)?\s*(?:the word\s+)?["“'‘]?([a-z][a-z'-]{2,})["”'’]?/i;
const ALWAYS = /\b(always|never|from now on|every time|in future)\b/i;

const RULE_TEXT = {
  'length:short': 'Keep cover letters short',
  'summaryShort:true': 'Keep the resume summary to one sentence',
  'tone:formal': 'Use a formal tone',
  'tone:friendly': 'Use a friendly, natural tone',
  'metrics:true': 'Lead with achievements that have numbers',
};

// Re-derive rules from all notes. Manual edits and deletions by the user are respected.
export function distillRules() {
  const mem = get().memory;
  mem.dismissed ||= [];
  const counts = new Map();
  const bump = (key, opts, note) => {
    const c = counts.get(key) || { key, opts, count: 0, explicit: false };
    c.count++;
    c.explicit ||= ALWAYS.test(note);
    counts.set(key, c);
  };
  for (const n of mem.notes) {
    const p = parseNote(n.text);
    for (const [k, v] of Object.entries(mergeOpts({}, p))) { // respects which document the note was about
      if (k === 'length' && v === 'normal') continue;
      if (k === 'summaryShort' && !v) continue;
      if (RULE_TEXT[`${k}:${v}`]) bump(`${k}:${v}`, { [k]: v }, n.text);
    }
    const ban = n.text.match(BAN);
    if (ban) { const w = ban[1].toLowerCase(); bump(`ban:${w}`, { banned: [w] }, n.text); counts.get(`ban:${w}`).explicit = true; }
  }
  const manual = mem.styleRules.filter(r => r.manual);
  const derived = [...counts.values()]
    .filter(c => (c.count >= 2 || c.explicit) && !mem.dismissed.includes(c.key) && !manual.some(m => m.key === c.key))
    .map(c => {
      const prev = mem.styleRules.find(r => r.key === c.key);
      return {
        id: prev?.id || uid('rule'), key: c.key, opts: c.opts, count: c.count,
        text: c.key.startsWith('ban:') ? `Never use the word “${c.key.slice(4)}”` : RULE_TEXT[c.key],
        source: `Learned from ${c.count} change request${c.count === 1 ? '' : 's'}`,
      };
    });
  // opposite tones: the more frequent one wins
  const tones = derived.filter(r => r.key.startsWith('tone:')).sort((a, b) => b.count - a.count);
  const keep = derived.filter(r => !r.key.startsWith('tone:') || r === tones[0]);
  mem.styleRules = [...manual, ...keep];
  save();
  return mem.styleRules;
}

// What new drafts start from: options plus plain-language rules for the LLM.
export function ruleOptions(mem = get().memory) {
  const opts = {};
  const banned = [];
  for (const r of mem.styleRules) {
    for (const [k, v] of Object.entries(r.opts || {})) {
      if (k === 'banned') banned.push(...v); else opts[k] = v;
    }
  }
  return { ...opts, banned, styleRules: mem.styleRules.map(r => r.text) };
}
