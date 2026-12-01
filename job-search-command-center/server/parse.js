// Resume text extraction and rule-based profile parsing.
// The parser only copies what is in the document. Anything uncertain is flagged for the user to check.
import mammoth from 'mammoth';

async function pdfText(buffer) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buffer), useSystemFonts: true, verbosity: 0 }).promise;
  const out = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const { items } = await (await doc.getPage(p)).getTextContent();
    let line = '', y = null;
    for (const it of items) {
      if (!('str' in it)) continue;
      const iy = it.transform[5];
      if (y !== null && Math.abs(iy - y) > 2) { out.push(line); line = ''; }
      line += it.str;
      y = iy;
    }
    out.push(line);
  }
  return out.join('\n');
}

export async function extractText(buffer, filename = '') {
  const name = filename.toLowerCase();
  if (name.endsWith('.pdf') || buffer.subarray(0, 4).toString() === '%PDF') return pdfText(buffer);
  if (name.endsWith('.docx')) return (await mammoth.extractRawText({ buffer })).value;
  throw Object.assign(new Error('Please upload a PDF or DOCX file.'), { status: 400 });
}

const SECTIONS = {
  summary: /^(professional\s+)?(summary|profile|objective|about)$/i,
  experience: /^(work\s+|professional\s+)?(experience|employment( history)?|work history)$/i,
  education: /^education( and training)?$/i,
  skills: /^((technical|key|core)\s+)?skills( and tools)?$|^technologies$/i,
};
const MONTH = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?';
const DATE = `(?:${MONTH}\\s+)?(?:19|20)\\d{2}`;
const RANGE = new RegExp(`(${DATE})\\s*(?:-|–|—|to)\\s*(${DATE}|present|current|now)`, 'i');
const BULLET = /^\s*[••\-*–▪◦·]\s*/;

export function splitSections(text) {
  const lines = text.replace(/\r/g, '').split('\n').map(l => l.trim());
  const out = { header: [] };
  let cur = 'header';
  for (const line of lines) {
    if (!line) continue;
    const key = Object.keys(SECTIONS).find(k => SECTIONS[k].test(line.replace(/:$/, '')));
    if (key) { cur = key; out[cur] ||= []; continue; }
    (out[cur] ||= []).push(line);
  }
  return out;
}

function splitTitleCompany(s) {
  s = s.replace(/[\s|,–—-]+$/, '').trim();
  for (const sep of [/\s+at\s+/i, /\s*\|\s*/, /\s+[–—-]\s+/, /\s*@\s*/, /,\s*/]) {
    const parts = s.split(sep);
    if (parts.length >= 2) return { title: parts[0].trim(), company: parts.slice(1).join(', ').trim() };
  }
  return { title: s, company: '' };
}

export function parseExperience(lines) {
  const jobs = [];
  let cur = null;
  let prev = '';
  for (const line of lines) {
    const m = line.match(RANGE);
    if (m && !BULLET.test(line)) {
      let head = line.replace(RANGE, '').replace(/[()]/g, '').trim();
      if (!head && prev) head = prev; // title/company on the line above the dates
      const { title, company } = splitTitleCompany(head);
      cur = { title, company, start: m[1], end: m[2], bullets: [], flags: [] };
      if (!company) cur.flags.push('company');
      if (!title) cur.flags.push('title');
      jobs.push(cur);
    } else if (BULLET.test(line) && cur) {
      cur.bullets.push(line.replace(BULLET, '').trim());
    } else if (cur && cur.bullets.length && !BULLET.test(line)) {
      cur.bullets[cur.bullets.length - 1] += ' ' + line; // wrapped bullet
    }
    prev = line;
  }
  return jobs;
}

export function parseSkills(lines) {
  return [...new Set(
    lines.join(', ').split(/[,;••|\n]|\s{2,}/).map(s => s.replace(BULLET, '').replace(/^[\w &/]+:\s*/, '').trim())
      .filter(s => s && s.length <= 40),
  )];
}

export function parseResume(text) {
  const sec = splitSections(text);
  const flat = text.replace(/\r/g, '');
  const email = flat.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/)?.[0] || '';
  const phone = flat.match(/(?:\+?\d[\d\s().-]{8,}\d)/)?.[0]?.trim() || '';
  const header = sec.header || [];
  const name = header.find(l => !/@|\d{3}/.test(l) && /^[A-Za-z][A-Za-z.' -]{2,}$/.test(l)) || '';
  const location = (header.join(' | ').match(/\b[A-Z][a-zA-Z]+(?: [A-Z][a-zA-Z]+)*,\s*[A-Z]{2}\b/) || [''])[0];

  const experience = parseExperience(sec.experience || []);
  const profile = {
    name, email, phone, location,
    summary: (sec.summary || []).join(' '),
    skills: parseSkills(sec.skills || []),
    experience,
    education: (sec.education || []).filter(l => !BULLET.test(l) || l.length > 3).map(l => l.replace(BULLET, '')),
    checks: [], // things the user should verify, shown in the UI
  };
  if (!name) profile.checks.push({ field: 'name', note: 'Could not find your name.' });
  if (!email) profile.checks.push({ field: 'email', note: 'Could not find an email address.' });
  if (!experience.length) profile.checks.push({ field: 'experience', note: 'No work experience found. Add it below.' });
  if (!profile.skills.length) profile.checks.push({ field: 'skills', note: 'No skills section found.' });
  experience.forEach((e, i) => {
    if (e.flags.length) profile.checks.push({ field: `experience.${i}`, note: `${e.title || 'Role ' + (i + 1)}: check ${e.flags.join(' and ')}.` });
    if (!e.bullets.length) profile.checks.push({ field: `experience.${i}`, note: `${e.title || 'Role ' + (i + 1)}: no bullet points found.` });
  });
  return profile;
}
