// Deterministic, explainable match scoring. No AI involved, so a score can always be justified.
// A skill counts as "yours" only if it appears somewhere in the profile (skills, titles, bullets, summary).
import { detectSeniority } from './jobs/normalize.js';

// [label, regex]. Labels are what the user sees and what tailoring (feature 4) may insert.
export const VOCAB = [
  ['SQL', /\bsql\b/i], ['Python', /\bpython\b/i], ['R', /\bR\b(?!&)(?=[ ,.;)/]|$)/], ['Tableau', /\btableau\b/i],
  ['Power BI', /\bpower\s?bi\b/i], ['DAX', /\bdax\b/i], ['Excel', /\bexcel\b/i], ['Looker', /\blooker\b/i],
  ['dbt', /\bdbt\b/i], ['Airflow', /\bairflow\b/i], ['Snowflake', /\bsnowflake\b/i], ['BigQuery', /\bbigquery\b/i],
  ['Redshift', /\bredshift\b/i], ['Spark', /\bspark\b/i], ['ETL', /\betl\b|\belt\b/i],
  ['A/B testing', /\ba\/b\s*test(?:s|ing)?\b/i], ['Experimentation', /\bexperiment(?:s|ation|ing)?\b/i],
  ['Stakeholder reporting', /\bstakeholder(?:s)?\b/i], ['Dashboards', /\bdashboard(?:s|ing)?\b/i],
  ['KPI design', /\bkpis?\b/i], ['Data modeling', /\bdata model(?:l)?ing\b|\bdata models\b/i],
  ['Statistics', /\bstatistic(?:s|al)\b/i], ['Machine learning', /\bmachine learning\b|\bml\b/i],
  ['Google Analytics', /\bgoogle analytics\b/i], ['JavaScript', /\bjavascript\b/i], ['TypeScript', /\btypescript\b/i],
  ['React', /\breact\b/i], ['Node.js', /\bnode(?:\.js)?\b/i], ['Java', /\bjava\b(?!script)/i], ['AWS', /\baws\b/i],
  ['Azure', /\bazure\b/i], ['GCP', /\bgcp\b|\bgoogle cloud\b/i], ['Docker', /\bdocker\b/i], ['Git', /\bgit\b/i],
  ['Agile', /\bagile\b|\bscrum\b/i], ['Project management', /\bproject management\b/i],
  ['Product management', /\bproduct management\b/i], ['Team leadership', /\b(?:team )?leadership\b|\blead(?:ing)? a team\b|\bmentor(?:ing)?\b|\bmanag(?:e|ed|ing) (?:a )?(?:team|analysts)\b/i],
  ['Salesforce', /\bsalesforce\b/i], ['HubSpot', /\bhubspot\b/i], ['Jira', /\bjira\b/i],
  ['Forecasting', /\bforecast(?:s|ing)?\b/i], ['Data visualization', /\bdata visuali[sz]ation\b/i],
  ['Healthcare domain', /\bhealthcare\b|\bhealth care\b|\bclinical\b/i]
];

export const profileText = p =>
  [p.summary, ...(p.skills || []), ...(p.education || []),
    ...(p.experience || []).flatMap(e => [e.title, e.company, ...(e.bullets || [])])].join('\n');

export function keywordsIn(text) {
  return VOCAB.filter(([, re]) => re.test(text)).map(([label]) => label);
}

// Having the first skill truthfully covers the second (A/B testing is experimentation).
export const IMPLIES = { 'A/B testing': ['Experimentation'], 'Power BI': ['Data visualization'], Tableau: ['Data visualization'] };
export function skillsYouHave(p) {
  const have = new Set(keywordsIn(profileText(p)));
  for (const k of [...have]) (IMPLIES[k] || []).forEach(x => have.add(x));
  return have;
}

// Total full years of experience from the dates the resume gave. Gaps and overlaps are ignored.
export function yearsOfExperience(p, now = new Date().getFullYear()) {
  const spans = (p.experience || []).map(e => {
    const s = +String(e.start).match(/(?:19|20)\d{2}/)?.[0];
    const en = /present|current|now/i.test(e.end) ? now : +String(e.end).match(/(?:19|20)\d{2}/)?.[0];
    return s && en && en >= s ? [s, en] : null;
  }).filter(Boolean).sort((a, b) => a[0] - b[0]);
  let total = 0, end = -Infinity;
  for (const [s, e] of spans) { total += Math.max(0, e - Math.max(s, end)); end = Math.max(end, e); }
  return total;
}

const LEVELS = ['junior', 'mid', 'senior', 'lead', 'director'];
const stem = w => (w.length > 5 ? w.slice(0, Math.max(5, w.length - 3)) : w);
const titleWords = t => t.toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 2 && !['senior', 'lead', 'junior', 'the', 'and', 'for'].includes(w));

export function scoreJob(job, profile, now) {
  const jobText = `${job.title}\n${job.description}`;
  const have = skillsYouHave(profile);
  const wanted = keywordsIn(jobText);
  const matched = wanted.filter(k => have.has(k));
  const missing = wanted.filter(k => !have.has(k));

  // +0.5 smoothing so a posting with only one or two keywords can't look like a perfect fit
  const skillFit = matched.length / (wanted.length + 0.5);

  const intro = (profile.summary || '').split(/(?<=[.!?])\s+/)[0] || '';
  const mine = new Set([...(profile.experience || []).map(e => e.title || ''), intro].flatMap(titleWords).map(stem));
  const jt = titleWords(job.title).map(stem);
  const titleFit = jt.length ? jt.filter(w => mine.has(w)).length / jt.length : 0;

  const myLevel = detectSeniority(profile.experience?.[0]?.title || '');
  const gap = Math.abs(LEVELS.indexOf(myLevel) - LEVELS.indexOf(job.seniority));
  // applying down a level costs less than stretching up one
  const diff = LEVELS.indexOf(job.seniority) - LEVELS.indexOf(myLevel);
  const levelFit = gap === 0 ? 1 : gap === 1 ? (diff < 0 ? 0.8 : 0.6) : 0.2;

  const req = +(job.description.match(/(\d+)\s*\+?\s*(?:years|yrs)/i)?.[1] || 0);
  const mineYears = yearsOfExperience(profile, now);
  const yearsFit = !req ? 0.7 : mineYears >= req ? 1 : Math.max(0.2, mineYears / req);

  const score = Math.round(100 * (0.45 * skillFit + 0.25 * titleFit + 0.2 * levelFit + 0.1 * yearsFit));

  const bits = [];
  if (wanted.length) bits.push(`${matched.length} of ${wanted.length} keywords found in your profile`);
  if (titleFit >= 0.5) bits.push(`title fits your ${profile.experience?.[0]?.title || 'background'} experience`);
  else if (titleFit === 0) bits.push('title differs from your past roles');
  if (gap === 0) bits.push('seniority matches');
  else if (gap >= 2) bits.push(`seniority differs (${job.seniority})`);
  if (req) bits.push(`asks ${req}+ years, your dates add up to about ${mineYears}`);

  return { score, matched, missing, reason: bits.join('; ') + '.' };
}

export function withMatch(jobs, profile, now) {
  return jobs.map(j => ({ ...j, match: scoreJob(j, profile, now) })).sort((a, b) => b.match.score - a.match.score);
}
