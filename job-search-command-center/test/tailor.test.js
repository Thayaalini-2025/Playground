import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import mammoth from 'mammoth';

process.env.JSC_STORE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'jsc-')), 'store.json');
const { tailorDeterministic, tailorResume, findInventions, diffWords, buildDiff } = await import('../server/tailor.js');
const { resumeToPdf, resumeToDocx } = await import('../server/export.js');
const { sample } = await import('../server/jobs/sources.js');
const { extractText, parseResume } = await import('../server/parse.js');
const { createApp } = await import('../server/app.js');
const { keywordsIn, profileText, skillsYouHave } = await import('../server/match.js');

const profile = parseResume(await extractText(fs.readFileSync('samples/sample_resume.pdf'), 'r.pdf'));
const jobs = await sample.fetch();
const job = id => jobs.find(j => j.id === `sample:${id}`);

test('tailoring never adds a skill the profile does not have', () => {
  for (const j of jobs) {
    const { resume } = tailorDeterministic(profile, j);
    const text = [resume.summary, ...resume.skills, ...resume.experience.flatMap(e => e.bullets)].join('\n');
    const have = skillsYouHave(profile);
    for (const k of keywordsIn(text)) assert.ok(have.has(k), `${j.title}: invented ${k}`);
    assert.deepEqual(findInventions(resume.summary, profile), [], j.title);
  }
});

test('dbt is skipped for the Northwind job and reported as skipped', () => {
  const { resume, notes } = tailorDeterministic(profile, job('nw-1'));
  assert.ok(!resume.skills.includes('dbt'));
  assert.deepEqual(notes.skipped, ['dbt']);
  assert.match(resume.summary, /Strengths include .*experimentation/);
});

test('experience facts are untouched: same roles, dates and bullet wording', () => {
  const { resume } = tailorDeterministic(profile, job('nw-1'));
  assert.equal(resume.experience.length, profile.experience.length);
  resume.experience.forEach((e, i) => {
    const o = profile.experience[i];
    assert.deepEqual([e.title, e.company, e.start, e.end], [o.title, o.company, o.start, o.end]);
    assert.deepEqual([...e.bullets].sort(), [...o.bullets].sort());
  });
  assert.deepEqual(resume.education, profile.education);
});

test('the most relevant bullet moves to the top', () => {
  const { resume } = tailorDeterministic(profile, job('nw-1'));
  assert.match(resume.experience[0].bullets[0], /A\/B tests/);
});

test('guard rejects invented skills, numbers and employers', () => {
  assert.equal(findInventions('Skilled in SQL and Python.', profile).length, 0);
  assert.match(findInventions('Expert in dbt and Snowflake.', profile)[0], /dbt/);
  assert.match(findInventions('Saved the company 500 hours.', profile).join(), /500/);
  assert.match(findInventions('Previously at Globex Labs.', profile).join(), /Globex Labs/);
});

test('a hallucinating LLM summary is discarded and the safe version is used', async () => {
  process.env.LLM_BASE_URL = 'http://llm.test';
  process.env.LLM_MODEL = 'm';
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: 'Analyst who built dbt pipelines at Globex Labs, saving 900 hours.' } }] }) });
  try {
    const out = await tailorResume(profile, job('nw-1'));
    assert.match(out.warnings[0], /discarded/);
    assert.match(out.resume.summary, /Strengths include/);
  } finally { globalThis.fetch = realFetch; delete process.env.LLM_BASE_URL; delete process.env.LLM_MODEL; }
});

test('a clean LLM summary is accepted', async () => {
  process.env.LLM_BASE_URL = 'http://llm.test';
  process.env.LLM_MODEL = 'm';
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: 'Product analyst with 6 years of experience in SQL and A/B testing.' } }] }) });
  try {
    const out = await tailorResume(profile, job('nw-1'));
    assert.deepEqual(out.warnings, []);
    assert.match(out.resume.summary, /^Product analyst with 6 years/);
  } finally { globalThis.fetch = realFetch; delete process.env.LLM_BASE_URL; delete process.env.LLM_MODEL; }
});

test('word diff marks additions and deletions', () => {
  assert.deepEqual(diffWords('a b c', 'a c d'), [
    { t: 'same', text: 'a ' }, { t: 'del', text: 'b ' }, { t: 'same', text: 'c' }, { t: 'add', text: ' d' },
  ]);
  const { resume } = tailorDeterministic(profile, job('nw-1'));
  const d = buildDiff(profile, resume);
  assert.ok(d.summary.some(s => s.t === 'add'));
  assert.ok(d.skills.some(s => s.status === 'added' && s.source));
  assert.equal(d.experience[0].bullets[0].moved, true);
});

test('PDF and DOCX exports contain the resume text', async () => {
  const { resume } = tailorDeterministic(profile, job('nw-1'));
  const pdf = await resumeToPdf(resume);
  assert.equal(pdf.subarray(0, 4).toString(), '%PDF');
  const text = await extractText(pdf, 'x.pdf');
  assert.match(text, /Alex Sample/);
  assert.match(text, /Strengths include/);
  const docx = await resumeToDocx(resume);
  const { value } = await mammoth.extractRawText({ buffer: docx });
  assert.match(value, /Senior Analyst, Ledgerline/);
  assert.match(value, /Designed and analysed 30\+ A\/B tests/);
});

test('Interested creates a draft; exports download; un-marking discards it', async () => {
  const s = createApp({ searchOptions: { sources: [] } }).listen(0);
  const base = `http://localhost:${s.address().port}/api`;
  const call = (p, b, m = 'POST') => fetch(base + p, { method: m, headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
  try {
    await call('/profile/sample');
    const { jobs: found } = await (await call('/search')).json();
    const id = found.find(j => j.id === 'sample:nw-1').id;
    const r = await (await call(`/jobs/${encodeURIComponent(id)}/decision`, { decision: 'interested' }, 'PUT')).json();
    assert.ok(r.draftId);
    const again = await (await call(`/jobs/${encodeURIComponent(id)}/decision`, { decision: 'interested' }, 'PUT')).json();
    assert.equal(again.draftId, r.draftId); // no duplicate drafts
    const d = await (await call(`/drafts/${r.draftId}`, null, 'GET')).json();
    assert.equal(d.versions.length, 1);
    assert.ok(d.highlights.includes('SQL'));
    assert.ok(!d.highlights.some(h => /dbt/i.test(h))); // not claimed, so not highlighted as a match
    const pdf = await call(`/drafts/${r.draftId}/resume.pdf`, null, 'GET');
    assert.equal(pdf.headers.get('content-type'), 'application/pdf');
    assert.match(pdf.headers.get('content-disposition'), /Northwind_Labs_resume\.pdf/);
    assert.equal((await call(`/drafts/${r.draftId}/resume.txt`, null, 'GET')).status, 404);
    assert.equal((await (await call('/summary', null, 'GET')).json()).awaitingReview, 1);
    await call(`/jobs/${encodeURIComponent(id)}/decision`, { decision: null }, 'PUT');
    assert.equal((await (await call('/drafts', null, 'GET')).json()).drafts.length, 0);
  } finally { s.close(); }
});

// ---------- feature 5: cover letter ----------
const { coverDeterministic, coverText, writeCover, wordCount } = await import('../server/cover.js');
const { generateVersion } = await import('../server/drafts.js');

test('cover letter quotes real bullets, names only skills you have, and stays short', () => {
  const t = coverText(coverDeterministic(profile, job('nw-1')));
  assert.match(t, /^Dear Northwind Labs hiring team,/);
  assert.match(t, /At Ledgerline, I designed and analysed 30\+ A\/B tests/);
  assert.ok(!/dbt/i.test(t));
  assert.deepEqual(findInventions(t, profile, { allowNames: ['Northwind Labs'] }), []);
  assert.ok(wordCount(t) < 220);
  assert.equal((t.match(/At Ledgerline/g) || []).length, 1);
});

test('cover letter for every sample job passes the truthfulness guard', () => {
  for (const j of jobs) {
    const t = coverText(coverDeterministic(profile, j));
    assert.deepEqual(findInventions(t, profile, { allowNames: [j.company, j.title] }), [], j.title);
  }
});

test('length, tone and metrics knobs change the letter', () => {
  const normal = coverText(coverDeterministic(profile, job('nw-1')));
  const short = coverText(coverDeterministic(profile, job('nw-1'), { length: 'short' }));
  const formal = coverText(coverDeterministic(profile, job('nw-1'), { tone: 'formal' }));
  assert.ok(wordCount(short) < wordCount(normal));
  assert.match(formal, /^Dear Hiring Manager,/);
  assert.match(formal, /Sincerely,\nAlex Sample$/);
  const metric = coverText(coverDeterministic(profile, job('orbit-1'), { length: 'short', metrics: true }));
  assert.match(metric, /\d/);
});

test('an LLM letter that invents facts is discarded', async () => {
  process.env.LLM_BASE_URL = 'http://llm.test';
  process.env.LLM_MODEL = 'm';
  const real = globalThis.fetch;
  const bad = 'Dear Northwind Labs hiring team, ' + 'I built dbt models at Globex Labs and saved 900 hours. '.repeat(8) + 'Best regards, Alex';
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: bad } }] }) });
  try {
    const r = await writeCover(profile, job('nw-1'));
    assert.match(r.warnings[0], /discarded/);
    assert.match(r.text, /At Ledgerline/);
  } finally { globalThis.fetch = real; delete process.env.LLM_BASE_URL; delete process.env.LLM_MODEL; }
});

test('an honest LLM letter is accepted, and a draft version carries resume and cover', async () => {
  process.env.LLM_BASE_URL = 'http://llm.test';
  process.env.LLM_MODEL = 'm';
  const real = globalThis.fetch;
  const good = 'Dear Northwind Labs hiring team,\n\nI am applying for the Senior Product Analyst role. ' + 'At Ledgerline I designed and analysed 30+ A/B tests and wrote SQL reports for product teams. '.repeat(3) + '\n\nBest regards,\nAlex';
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: good } }] }) });
  try {
    const v = await generateVersion(profile, job('nw-1'));
    assert.deepEqual(v.warnings.filter(w => /cover/i.test(w)), []);
    assert.match(v.cover.text, /30\+ A\/B tests/);
    assert.ok(v.resume.summary);
  } finally { globalThis.fetch = real; delete process.env.LLM_BASE_URL; delete process.env.LLM_MODEL; }
});

test('cover letter API: downloads work and v1 has no diff', async () => {
  const s = createApp({ searchOptions: { sources: [] } }).listen(0);
  const base = `http://localhost:${s.address().port}/api`;
  const call = (p, b, m = 'POST') => fetch(base + p, { method: m, headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
  try {
    await call('/profile/sample');
    await call('/search');
    const { draftId } = await (await call(`/jobs/${encodeURIComponent('sample:nw-1')}/decision`, { decision: 'interested' }, 'PUT')).json();
    const d = await (await call(`/drafts/${draftId}`, null, 'GET')).json();
    assert.equal(d.cover.diff, null);
    assert.match(d.cover.paragraphs[0].text, /^Dear/);
    const pdf = Buffer.from(await (await call(`/drafts/${draftId}/cover.pdf`, null, 'GET')).arrayBuffer());
    assert.match(await extractText(pdf, 'c.pdf'), /Northwind Labs/);
    const docx = Buffer.from(await (await call(`/drafts/${draftId}/cover.docx`, null, 'GET')).arrayBuffer());
    assert.match((await mammoth.extractRawText({ buffer: docx })).value, /Best regards/);
  } finally { s.close(); }
});
