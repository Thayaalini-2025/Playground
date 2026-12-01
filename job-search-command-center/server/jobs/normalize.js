// Helpers that turn messy posting data into one consistent job shape.
const ENT = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ', '&rsquo;': '’', '&ndash;': '–', '&mdash;': '—' };

export function htmlToText(html = '') {
  return String(html)
    .replace(/<\s*(script|style)[^>]*>[\s\S]*?<\/\s*\1\s*>/gi, '')
    .replace(/<li[^>]*>/gi, '\n• ')
    .replace(/<\/(p|div|h[1-6]|ul|ol|tr)>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(?:amp|lt|gt|quot|#39|nbsp|rsquo|ndash|mdash);/g, m => ENT[m])
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
    .replace(/[ \t]+/g, ' ').replace(/\n\s*\n\s*\n+/g, '\n\n').trim();
}

export function detectWorkMode(...texts) {
  const t = texts.join(' ').toLowerCase();
  if (/\bhybrid\b/.test(t)) return 'hybrid';
  if (/\bremote\b|work from home|anywhere/.test(t)) return 'remote';
  if (/\bon-?site\b|in[- ]office|in[- ]person/.test(t)) return 'onsite';
  return 'unknown';
}

export function detectSeniority(title = '') {
  const t = title.toLowerCase();
  if (/\b(intern|junior|jr|entry|graduate|associate)\b/.test(t)) return 'junior';
  if (/\b(director|head of|vp|vice president|principal)\b/.test(t)) return 'director';
  if (/\b(lead|manager|staff)\b/.test(t)) return 'lead';
  if (/\b(senior|sr)\b/.test(t)) return 'senior';
  return 'mid';
}

// "$105–125k", "$90,000 - $110,000", "CAD 100k" -> annual numbers. Returns null if nothing credible.
export function parseSalary(text = '') {
  const s = String(text).replace(/,/g, '');
  const m = s.match(/(\d+(?:\.\d+)?)\s*(k)?\s*(?:-|–|—|to)\s*\$?\s*(\d+(?:\.\d+)?)\s*(k)?/i)
    || s.match(/()()(\d+(?:\.\d+)?)\s*(k)\b/i);
  if (!m) return null;
  const k = x => (x && x.toLowerCase() === 'k');
  let lo = m[1] ? +m[1] : null, hi = +m[3];
  const mult = k(m[4]) || k(m[2]) ? 1000 : 1;
  if (lo !== null) lo = lo * (k(m[2]) ? 1000 : k(m[4]) ? 1000 : 1);
  hi *= mult;
  if (lo !== null && lo < 1000 && hi >= 1000) lo *= 1000;
  const vals = [lo, hi].filter(v => v !== null);
  if (vals.some(v => v < 10000 || v > 1000000)) return null; // hourly rates, years, etc. are ignored
  return { min: lo ?? hi, max: hi, text: String(text).trim() };
}

function summarize(desc) {
  const para = desc.split(/\n\s*\n/).find(p => p.trim() && !p.trim().startsWith('•')) || '';
  const sentences = para.replace(/\n/g, ' ').split(/(?<=[.!?])\s+/);
  let out = '';
  for (const s of sentences) { if ((out + ' ' + s).trim().length > 240) break; out = (out + ' ' + s).trim(); }
  return out || para.slice(0, 240).trim();
}

export function makeJob({ source, sourceId, title, company, location, workMode, salaryText, description, url, postedAt, tags }) {
  const desc = htmlToText(description);
  const sal = parseSalary(salaryText || '') || parseSalary((desc.match(/\$[\d,.]+\s*k?\s*(?:-|–|—|to)\s*\$?[\d,.]+\s*k?/i) || [''])[0]);
  return {
    id: `${source}:${sourceId}`,
    source, title: title?.trim() || '', company: company?.trim() || '',
    location: location?.trim() || '',
    workMode: workMode || detectWorkMode(location, title, desc.slice(0, 600)),
    salary: sal ? { min: sal.min, max: sal.max, text: sal.text } : null,
    seniority: detectSeniority(title),
    description: desc,
    summary: summarize(desc),
    url, postedAt: postedAt || null, tags: tags || [],
  };
}
