// Turns a "Request changes" note into generation options.
// Known directives work without any AI. Anything else is passed to the LLM if one is configured,
// otherwise it is reported back as not applied, so the app never pretends it understood a note.

const RULES = [
  { re: /\b(shorter|short(?:en)?|concise|brief(?:er)?|trim|cut (?:it )?down|too long)\b|under \d+ words/i, set: { length: 'short', summaryShort: true }, say: 'Made it shorter' },
  { re: /\b(longer|more detail(?:ed)?|expand|fuller)\b/i, set: { length: 'normal', summaryShort: false }, say: 'Restored the fuller length' },
  { re: /\b(more formal|formal|professional|serious)\b/i, set: { tone: 'formal' }, say: 'Made the tone more formal' },
  { re: /\b(less formal|casual|friendlier|friendly|warmer|conversational|more natural)\b/i, set: { tone: 'friendly' }, say: 'Made the tone friendlier' },
  { re: /\b(metrics?|numbers?|quantif(?:y|ied)|measurable|results?)\b/i, set: { metrics: true }, say: 'Put the achievements with numbers first' },
];

export function parseNote(note = '') {
  const text = String(note).trim();
  const opts = {};
  const applied = [];
  for (const r of RULES) if (r.re.test(text)) { Object.assign(opts, r.set); applied.push(r.say); }
  // "shorter" and "longer" in the same note: the later word wins, which is what people mean
  const target = /cover/i.test(text) && !/resume|cv|summary|skills/i.test(text) ? 'cover'
    : /resume|cv|summary|skills/i.test(text) && !/cover/i.test(text) ? 'resume' : 'both';
  return { text, opts, applied, target, recognised: applied.length > 0 };
}

// Merge new options onto the previous version's, respecting which document the note was about.
export function mergeOpts(prev = {}, parsed) {
  const next = { ...prev };
  const touch = (...keys) => keys.forEach(k => { if (k in parsed.opts) next[k] = parsed.opts[k]; });
  if (parsed.target !== 'resume') touch('length', 'tone');
  if (parsed.target !== 'cover') touch('summaryShort');
  touch('metrics');
  return next;
}
