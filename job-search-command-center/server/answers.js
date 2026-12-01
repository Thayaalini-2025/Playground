// Application form answers (feature 7, Basic level): facts copied from the profile, drafted answers for
// common questions, and fields deliberately left for the user. Nothing sensitive is ever filled or stored.
import { skillsYouHave, keywordsIn, yearsOfExperience } from './match.js';
import { findInventions, phrase } from './tailor.js';
import { chat, GROUND_RULES } from './llm.js';
import { uid } from './store.js';

// Questions the tool must never answer for the user (brief: leave sensitive fields to me).
// Whole words on the left, word stems (e.g. disabilit -> disability) on the right.
export const SENSITIVE = /\b(?:sin|ssn|social (?:insurance|security)|passport|driver'?s? licen[cs]e|id (?:card|number)|date of birth|birth ?date|gender|sex|race|veteran|health|medical|bank|account number|credit card|marital|sexual orientation)\b|\b(?:ethnic|disabilit|religio|pregnan)/i;

const list = a => (a.length <= 1 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a.at(-1)}`);

export function factFields(profile) {
  const cur = profile.experience?.[0] || {};
  const years = yearsOfExperience(profile);
  return [
    { id: 'name', label: 'Full name', value: profile.name },
    { id: 'email', label: 'Email', value: profile.email },
    { id: 'phone', label: 'Phone', value: profile.phone },
    { id: 'location', label: 'Location', value: profile.location },
    { id: 'title', label: 'Current or most recent title', value: cur.title || '' },
    { id: 'company', label: 'Current or most recent employer', value: cur.company || '' },
    { id: 'years', label: 'Years of experience', value: years ? String(years) : '' },
    { id: 'linkedin', label: 'LinkedIn / portfolio URL', value: '', note: 'Not in your resume. Fill in yourself.' },
  ].map(f => ({ ...f, note: f.note || (f.value ? '' : 'Not found in your profile. Fill in yourself.') }));
}

function whyHere(profile, job) {
  const have = skillsYouHave(profile);
  const usable = keywordsIn(`${job.title}\n${job.description}`).filter(k => have.has(k)).slice(0, 3);
  const cur = profile.experience?.[0];
  const parts = [`The ${job.title} role at ${job.company} lines up closely with the work I do now${usable.length ? `: ${list(usable.map(phrase))}` : ''}.`];
  if (cur?.title) parts.push(`As ${/^[aeiou]/i.test(cur.title) ? 'an' : 'a'} ${cur.title}${cur.company ? ` at ${cur.company}` : ''}, I would bring that experience from day one.`);
  return parts.join(' ');
}

function aboutMe(profile) {
  const first = (profile.summary || '').split(/(?<=[.!?])\s+/)[0];
  const cur = profile.experience?.[0];
  return [first, cur?.title ? `Most recently I have worked as ${/^[aeiou]/i.test(cur.title) ? 'an' : 'a'} ${cur.title}${cur.company ? ` at ${cur.company}` : ''}.` : ''].filter(Boolean).join(' ');
}

// kind: 'drafted' (written from the profile), 'you' (left to the user), 'story' (needs a real experience)
export function commonQuestions(profile, job) {
  const salary = job.salary ? ` The posting lists ${job.salary.text || `$${job.salary.min}–${job.salary.max}`}.` : '';
  return [
    { q: 'Why do you want to work here?', a: whyHere(profile, job), kind: 'drafted', source: 'Drafted from your profile and the job description' },
    { q: 'Tell us about yourself.', a: aboutMe(profile), kind: 'drafted', source: 'Drafted from your summary and latest role' },
    { q: 'Tell us about a time something went wrong.', a: '', kind: 'story', source: null },
    { q: 'What are your salary expectations?', a: '', kind: 'you', source: null, note: `Your call.${salary}` },
    { q: 'Are you legally authorized to work in this location?', a: '', kind: 'you', source: null, note: 'Answer this yourself.' },
  ].map(x => ({ id: uid('q'), edited: false, ...x }));
}

// A question added from the real form. Sensitive ones are refused; the rest start empty (feature 8 fills from memory).
export function customQuestion(q) {
  const text = String(q || '').trim();
  if (SENSITIVE.test(text)) {
    return { id: uid('q'), q: text, a: '', kind: 'you', source: null, edited: false, note: 'Sensitive question. The tool will not answer or store this; fill it in yourself on the form.' };
  }
  return { id: uid('q'), q: text, a: '', kind: 'story', source: null, edited: false };
}

// Optional: let the LLM polish the "why" answer, inside the same guard as everything else.
export async function polishWhy(profile, job, answer) {
  try {
    const raw = await chat([
      { role: 'system', content: `${GROUND_RULES}\nWrite a 2-3 sentence answer to "Why do you want to work here?" for this job. Reply with the answer only.` },
      { role: 'user', content: `PROFILE:\n${profile.summary}\n${(profile.experience || []).map(e => `${e.title}, ${e.company}: ${e.bullets.join(' ')}`).join('\n')}\nSkills: ${(profile.skills || []).join(', ')}\n\nJOB: ${job.title} at ${job.company}\n${job.description.slice(0, 2000)}` },
    ]);
    if (!raw) return answer;
    const text = raw.trim();
    return findInventions(text, profile, { allowNames: [job.company, job.title] }).length ? answer : { ...answer, a: text, source: 'Written by the AI from your profile, checked against it' };
  } catch { return answer; }
}

export async function buildAnswers(profile, job) {
  const qs = commonQuestions(profile, job);
  qs[0] = await polishWhy(profile, job, qs[0]);
  return qs;
}
