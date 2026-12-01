// Resume tailoring. The deterministic path only reorders and re-emphasises what the profile already says.
// An optional LLM may rewrite the summary, but its output must pass findInventions() or it is discarded.
import { VOCAB, IMPLIES, keywordsIn, profileText, skillsYouHave } from './match.js';
import { chat, GROUND_RULES } from './llm.js';

// ---------- truthfulness guard ----------
// Returns the problems found when `text` says something the profile does not support.
const ORG = 'Labs|Corp|Corporation|Inc|Ltd|Co|Systems|Technologies|Tech|Group|Health|Analytics|Energy|Retail|Software|Media|Studio|Clinic|Partners|Solutions|Bank|Holdings';
// `allowNames` lets a document mention things that come from the job (its company), never from the candidate's claims.
export function findInventions(text, profile, { allowNames = [], allowText = '' } = {}) {
  const issues = [];
  const have = skillsYouHave(profile);
  for (const k of keywordsIn(allowText)) have.add(k); // the user's own words count as evidence
  for (const k of keywordsIn(text)) if (!have.has(k)) issues.push(`mentions "${k}", which is not in the profile`);
  const known = `${profileText(profile)}\n${allowText}`;
  for (const n of text.match(/\d[\d,.]*%?/g) || []) {
    const clean = n.replace(/[,.]+$/, '');
    if (!known.includes(clean)) issues.push(`uses the number ${clean}, which is not in the profile`);
  }
  const knownNames = `${known}\n${allowNames.join('\n')}`;
  for (const m of text.matchAll(new RegExp(`\\b([A-Z][a-zA-Z&]+ (?:${ORG}))\\b`, 'g'))) {
    if (!knownNames.includes(m[1])) issues.push(`names "${m[1]}", which is not in the profile`);
  }
  return issues;
}

// ---------- word diff ----------
export function diffWords(a = '', b = '') {
  const A = a.split(/(\s+)/).filter(Boolean), B = b.split(/(\s+)/).filter(Boolean);
  const dp = Array.from({ length: A.length + 1 }, () => new Array(B.length + 1).fill(0));
  for (let i = A.length - 1; i >= 0; i--) for (let j = B.length - 1; j >= 0; j--)
    dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out = [];
  const push = (t, text) => { const last = out.at(-1); if (last && last.t === t) last.text += text; else out.push({ t, text }); };
  let i = 0, j = 0;
  while (i < A.length && j < B.length) {
    if (A[i] === B[j]) { push('same', A[i]); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) push('del', A[i++]);
    else push('add', B[j++]);
  }
  while (i < A.length) push('del', A[i++]);
  while (j < B.length) push('add', B[j++]);
  return out;
}

// ---------- tailoring ----------
const jobKeywords = job => {
  const text = `${job.title}\n${job.description}`;
  const inTitle = new Set(keywordsIn(job.title));
  // keywords in the title weigh most, then by how often they occur
  const freq = k => (text.match(new RegExp(VOCAB.find(([l]) => l === k)[1].source, 'gi')) || []).length;
  return keywordsIn(text).sort((a, b) => (inTitle.has(b) - inTitle.has(a)) || freq(b) - freq(a));
};

// How many of the wanted keywords a piece of text evidences, counting implied ones (A/B testing covers experimentation).
const rel = (text, wanted) => {
  const found = new Set(keywordsIn(text));
  for (const k of [...found]) (IMPLIES[k] || []).forEach(x => found.add(x));
  return wanted.filter(k => found.has(k)).length;
};
// Common nouns read better in lower case mid-sentence; tool names keep their spelling.
const COMMON = new Set(['Experimentation', 'Stakeholder reporting', 'Dashboards', 'Data modeling', 'Statistics', 'Forecasting', 'Data visualization', 'Team leadership', 'Project management', 'Product management']);
export const phrase = k => (COMMON.has(k) ? k.toLowerCase() : k);
const sentenceList = a => (a.length <= 1 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a.at(-1)}`);

// Where in the profile a skill is evidenced, for the "why was this added" tooltip.
export function sourceFor(skill, profile) {
  const re = VOCAB.find(([l]) => l === skill)?.[1];
  if (!re) return 'Your profile';
  if ((profile.skills || []).some(s => re.test(s))) return 'Source: your Skills section';
  for (const e of profile.experience || []) {
    const i = (e.bullets || []).findIndex(b => re.test(b));
    if (i >= 0) return `Source: ${e.company || e.title} role, bullet ${i + 1}`;
  }
  return 'Source: your summary';
}

export function tailorDeterministic(profile, job, opts = {}) {
  const wanted = jobKeywords(job);
  const have = skillsYouHave(profile);
  const usable = wanted.filter(k => have.has(k)); // never anything the profile lacks
  const literal = new Set(keywordsIn(profileText(profile)));

  const impliedBy = k => Object.entries(IMPLIES).find(([a, list]) => list.includes(k) && literal.has(a))?.[0];
  const why = k => (literal.has(k) ? sourceFor(k, profile) : `Implied by ${impliedBy(k)} in your profile`);

  // skills: job-relevant first, then the rest in original order; implied skills (e.g. A/B testing -> Experimentation) added with a source
  const skills = [...(profile.skills || [])];
  const implied = usable.filter(k => !literal.has(k) && !skills.some(s => s.toLowerCase() === k.toLowerCase()));
  const relevant = s => usable.some(k => k.toLowerCase() === s.toLowerCase() || keywordsIn(s).includes(k));
  const ordered = [...skills.filter(relevant), ...implied, ...skills.filter(s => !relevant(s))];

  // bullets: most relevant first within each role. Wording is untouched.
  const experience = (profile.experience || []).map(e => ({
    ...e,
    bullets: [...(e.bullets || [])].map((b, i) => ({ b, i, r: rel(b, usable) + (opts.metrics && /\d/.test(b) ? 3 : 0) })).sort((x, y) => y.r - x.r || x.i - y.i).map(x => x.b),
  }));

  // summary: keep the user's sentence, add one line naming strengths the job asks for that the profile supports
  const inSummary = keywordsIn(profile.summary || '');
  const add = usable.filter(k => !inSummary.includes(k) && !/domain$/i.test(k)).slice(0, 3);
  let summary = profile.summary || '';
  const sources = { skills: {} };
  if (opts.summaryShort) {
    summary = summary.split(/(?<=[.!?])\s+/)[0] || summary; // shorter: keep the user's first sentence only
    sources.summary = 'Shortened to your first sentence at your request';
  } else if (add.length) {
    summary = `${summary.trim()}${summary && !/[.!?]$/.test(summary.trim()) ? '.' : ''} Strengths include ${sentenceList(add.map(phrase))}.`.trim();
    sources.summary = add.map(k => `${k}: ${why(k).replace(/^Source: /, '')}`).join(' · ');
  }
  for (const k of implied) sources.skills[k] = why(k);
  for (const k of ordered) if (!sources.skills[k] && !profile.skills.includes(k)) sources.skills[k] = sourceFor(k, profile);

  const resume = {
    name: profile.name, email: profile.email, phone: profile.phone, location: profile.location,
    summary, skills: ordered, experience, education: profile.education || [], sources,
  };
  return { resume, notes: { wanted, usable, skipped: wanted.filter(k => !have.has(k)) } };
}

async function llmSummary(profile, job, opts = {}) {
  const raw = await chat([
    { role: 'system', content: `${GROUND_RULES}\nRewrite the candidate's resume summary in ${opts.summaryShort ? '1 short sentence' : '2 sentences'}, emphasising what the job asks for ONLY where the profile supports it. Reply with the summary text only.${(opts.instructions || []).length ? `\nChange requests to apply:\n- ${opts.instructions.join('\n- ')}` : ''}${(opts.styleRules || []).length ? `\nStyle rules:\n- ${opts.styleRules.join('\n- ')}` : ''}` },
    { role: 'user', content: `PROFILE:\n${profileText(profile)}\n\nJOB: ${job.title} at ${job.company}\n${job.description.slice(0, 2500)}` },
  ]);
  if (!raw) return null;
  const text = raw.trim().replace(/^["']|["']$/g, '');
  const issues = findInventions(text, profile);
  return issues.length ? { rejected: issues } : { text };
}

export async function tailorResume(profile, job, opts = {}) {
  const out = tailorDeterministic(profile, job, opts);
  out.warnings = [];
  try {
    const r = await llmSummary(profile, job, opts);
    if (r?.text) { out.resume.summary = r.text; out.resume.sources.summary = 'Rewritten by the AI from your profile, checked against it'; }
    if (r?.rejected) out.warnings.push(`AI summary discarded because it ${r.rejected[0]}. Used the safe version.`);
  } catch (e) { out.warnings.push(`AI unavailable (${e.message}). Used the safe version.`); }
  return out;
}

// What the user sees: before/after for every part of the resume, with sources for additions.
export function buildDiff(profile, resume) {
  const origBullets = new Map();
  (profile.experience || []).forEach((e, k) => (e.bullets || []).forEach((b, i) => origBullets.set(`${k}:${b}`, i)));
  const skillSet = new Set((profile.skills || []).map(s => s.toLowerCase()));
  return {
    summary: diffWords(profile.summary || '', resume.summary || ''),
    summarySource: resume.sources?.summary || null,
    skills: resume.skills.map((s, i) => ({
      text: s,
      status: skillSet.has(s.toLowerCase()) ? (profile.skills.findIndex(x => x.toLowerCase() === s.toLowerCase()) > i ? 'moved' : 'same') : 'added',
      source: resume.sources?.skills?.[s] || null,
    })),
    experience: resume.experience.map((e, k) => ({
      title: e.title, company: e.company, start: e.start, end: e.end,
      bullets: e.bullets.map((b, i) => ({ text: b, moved: origBullets.get(`${k}:${b}`) > i })), // only items that moved UP are flagged
    })),
  };
}
