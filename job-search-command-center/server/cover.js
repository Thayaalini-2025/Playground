// Cover letter generation. The deterministic letter is assembled from the user's own words:
// it quotes real resume bullets (converted to first person) and names only skills the profile has.
// An optional LLM can write the letter instead, but it must pass the same truthfulness guard.
import { keywordsIn, skillsYouHave, IMPLIES } from './match.js';
import { findInventions, sourceFor, phrase } from './tailor.js';
import { profileText } from './match.js';
import { chat, GROUND_RULES } from './llm.js';

const IRREGULAR = new Set(['built', 'led', 'ran', 'wrote', 'drove', 'grew', 'won', 'made', 'taught', 'spoke', 'cut', 'set', 'sold', 'brought']);
const looksPastTense = w => /ed$/i.test(w) || IRREGULAR.has(w.toLowerCase());

// "Designed and analysed 30+ tests." -> "At Ledgerline, I designed and analysed 30+ tests."
function firstPerson(bullet, company, repeat = false) {
  const clean = bullet.replace(/\.$/, '');
  const first = clean.split(/\s+/)[0] || '';
  const at = company && !repeat ? `At ${company}, ` : '';
  if (looksPastTense(first)) return `${at}I ${first[0].toLowerCase()}${clean.slice(1)}.`;
  return `${at ? `${at}my work included: ` : 'My work also included: '}${clean[0].toLowerCase()}${clean.slice(1)}.`;
}

const hasNumber = s => /\d/.test(s);
const nameOf = p => p.name || '';
const firstName = p => (p.name || '').split(/\s+/)[0] || '';

function pickEvidence(profile, usable, { metrics, count }) {
  const have = new Set(usable);
  const items = [];
  (profile.experience || []).forEach((e, ei) => (e.bullets || []).forEach((b, bi) => {
    const found = new Set(keywordsIn(b));
    for (const k of [...found]) (IMPLIES[k] || []).forEach(x => found.add(x));
    const hits = [...found].filter(k => have.has(k)).length;
    items.push({ e, b, ei, bi, score: hits * 2 + (metrics && hasNumber(b) ? 3 : 0) + (ei === 0 ? 0.5 : 0) });
  }));
  return items.filter(i => i.score > 0).sort((a, z) => z.score - a.score).slice(0, count);
}

const list = a => (a.length <= 1 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a.at(-1)}`);

export function coverDeterministic(profile, job, { length = 'normal', tone = 'friendly', metrics = false } = {}) {
  const have = skillsYouHave(profile);
  const wanted = keywordsIn(`${job.title}\n${job.description}`);
  const usable = wanted.filter(k => have.has(k));
  const formal = tone === 'formal';
  const short = length === 'short';
  const paras = [];

  paras.push({ text: formal ? `Dear Hiring Manager,` : `Dear ${job.company} hiring team,` });

  const asks = usable.slice(0, 3);
  paras.push({
    text: asks.length
      ? `I am writing to apply for the ${job.title} role at ${job.company}. The posting asks for ${list(asks.map(phrase))}, all of which appear in my recent work.`
      : `I am writing to apply for the ${job.title} role at ${job.company}.`,
  });

  const ev = pickEvidence(profile, usable, { metrics, count: short ? 1 : 2 });
  if (ev.length) {
    paras.push({
      text: ev.map((x, i) => firstPerson(x.b, x.e.company, i > 0 && ev[i - 1].e === x.e)).join(' '),
      source: ev.map(x => `Source: ${x.e.company || x.e.title} role, bullet ${x.bi + 1}`).join(' · '),
    });
  }

  if (!short && profile.summary) {
    const first = profile.summary.split(/(?<=[.!?])\s+/)[0];
    paras.push({ text: `Background in brief: ${first}`, source: 'Source: your summary' });
  }

  paras.push({ text: formal ? `I would welcome the opportunity to discuss how my experience could support ${job.company}. Thank you for your consideration.` : `I would welcome the chance to bring this experience to ${job.company}. Thank you for your time.` });
  paras.push({ text: formal ? `Sincerely,\n${nameOf(profile)}` : `Best regards,\n${firstName(profile) || nameOf(profile)}` });
  return paras;
}

export const coverText = paras => paras.map(p => p.text).join('\n\n');
export const wordCount = t => (t.match(/\S+/g) || []).length;

async function coverLlm(profile, job, opts) {
  const { length, tone, instructions = [], styleRules = [], stories = [] } = opts;
  const target = length === 'short' ? '110-150' : '150-220';
  const raw = await chat([
    { role: 'system', content: `${GROUND_RULES}\nWrite a cover letter of ${target} words in a ${tone} tone. Open with "Dear ${job.company} hiring team," (or "Dear Hiring Manager," if formal) and end with a sign-off and the candidate's name. Reply with the letter only.${styleRules.length ? `\nStyle rules the candidate wants:\n- ${styleRules.join('\n- ')}` : ''}${instructions.length ? `\nChange requests to apply:\n- ${instructions.join('\n- ')}` : ''}` },
    { role: 'user', content: `PROFILE:\n${profileText(profile)}${stories.length ? `\n\nREAL EXPERIENCES THE CANDIDATE TOLD US ABOUT:\n${stories.join('\n')}` : ''}\n\nJOB: ${job.title} at ${job.company}\n${job.description.slice(0, 2500)}` },
  ]);
  if (!raw) return null;
  const text = raw.trim();
  const issues = findInventions(text, profile, { allowNames: [job.company, job.title] });
  const n = wordCount(text);
  if (issues.length) return { rejected: `it ${issues[0]}` };
  const bad = (opts.banned || []).find(w => new RegExp(`\\b${w}\\b`, 'i').test(text));
  if (bad) return { rejected: `it used “${bad}”, which you asked me not to use` };
  if (n < 60 || n > 320) return { rejected: `its length (${n} words) was off` };
  return { text };
}

// opts: { length, tone, metrics, instructions, styleRules, stories }
export async function writeCover(profile, job, opts = {}) {
  let paragraphs = coverDeterministic(profile, job, opts);
  const warnings = [];
  try {
    const r = await coverLlm(profile, job, { length: 'normal', tone: 'friendly', ...opts });
    if (r?.text) paragraphs = r.text.split(/\n\s*\n/).map(t => ({ text: t.trim(), source: 'Written by the AI from your profile, checked against it' }));
    if (r?.rejected) warnings.push(`AI cover letter discarded because ${r.rejected}. Used the safe version.`);
  } catch (e) { warnings.push(`AI unavailable (${e.message}). Used the safe version.`); }
  return { paragraphs, text: coverText(paragraphs), warnings };
}

export { sourceFor };
