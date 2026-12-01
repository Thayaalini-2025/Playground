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

// ---------- feature 6: review and revise loop ----------
const { parseNote, mergeOpts } = await import('../server/revise.js');
const { get: dbGet } = await import('../server/store.js');

test('notes map to options; the document a note names decides what changes', () => {
  assert.deepEqual(parseNote('make the cover letter shorter').opts.length, 'short');
  assert.equal(parseNote('make the cover letter shorter').target, 'cover');
  assert.equal(parseNote('make the summary shorter').target, 'resume');
  assert.equal(parseNote('more formal please').opts.tone, 'formal');
  assert.equal(parseNote('add more metrics').opts.metrics, true);
  assert.equal(parseNote('make it weirder').recognised, false);
  const a = mergeOpts({}, parseNote('make the cover letter shorter'));
  assert.deepEqual(a, { length: 'short' }); // the resume summary is left alone
  const b = mergeOpts(a, parseNote('make the summary shorter'));
  assert.deepEqual(b, { length: 'short', summaryShort: true });
});

test('a shorter summary keeps only the first sentence and drops the added line', () => {
  const { resume } = tailorDeterministic(profile, job('nw-1'), { summaryShort: true });
  assert.ok(!/Strengths include/.test(resume.summary));
  assert.equal(resume.summary, profile.summary.split(/(?<=[.!?])\s+/)[0]);
});

test('more metrics puts numbered bullets first', () => {
  const { resume } = tailorDeterministic(profile, job('orbit-1'), { metrics: true });
  assert.match(resume.experience[1].bullets[0], /10 hours/);
});

test('revise -> new version keeps history and notes; approve and cancel are final', async () => {
  const s = createApp({ searchOptions: { sources: [] } }).listen(0);
  const base = `http://localhost:${s.address().port}/api`;
  const call = async (p, b, m = 'POST') => { const r = await fetch(base + p, { method: m, headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
  try {
    await call('/profile/sample');
    await call('/search');
    const { body: { draftId } } = await call(`/jobs/${encodeURIComponent('sample:nw-1')}/decision`, { decision: 'interested' }, 'PUT');

    assert.equal((await call(`/drafts/${draftId}/revise`, { note: '  ' })).status, 400);
    const r2 = await call(`/drafts/${draftId}/revise`, { note: 'make the cover letter shorter' });
    assert.equal(r2.body.version, 2);
    assert.deepEqual(r2.body.messages, ['Made it shorter']);
    const odd = await call(`/drafts/${draftId}/revise`, { note: 'mention my love of sailing' });
    assert.equal(odd.body.version, 3);
    assert.match(odd.body.messages[0], /without an AI model/); // honest about what it could not do

    const v1 = (await call(`/drafts/${draftId}?v=1`, null, 'GET')).body;
    const v2 = (await call(`/drafts/${draftId}?v=2`, null, 'GET')).body;
    assert.equal(v1.versions.length, 3);
    assert.equal(v2.version.note, 'make the cover letter shorter');
    assert.ok(v2.cover.diff.some(s => s.t === 'del')); // shows what changed vs v1
    assert.ok(v2.cover.paragraphs.map(p => p.text).join(' ').length < v1.cover.paragraphs.map(p => p.text).join(' ').length);
    assert.equal(v1.cover.diff, null);
    assert.equal(dbGet().memory.notes.length, 2); // every note is kept for learning

    assert.equal((await call(`/drafts/${draftId}/approve`, { version: 9 })).status, 404);
    const ok = await call(`/drafts/${draftId}/approve`, { version: 2 });
    assert.equal(ok.body.version, 2);
    assert.equal((await call(`/drafts/${draftId}/approve`)).status, 409);
    assert.equal((await call(`/drafts/${draftId}/revise`, { note: 'shorter' })).status, 409);
    assert.equal((await call(`/drafts/${draftId}/cancel`)).status, 409);
    assert.equal((await call('/summary', null, 'GET')).body.awaitingReview, 0);
  } finally { s.close(); }
});

test('cancel returns the job to the shortlist, undecided', async () => {
  const s = createApp({ searchOptions: { sources: [] } }).listen(0);
  const base = `http://localhost:${s.address().port}/api`;
  const call = async (p, b, m = 'POST') => { const r = await fetch(base + p, { method: m, headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); return r.json(); };
  try {
    await call('/profile/sample');
    await call('/search');
    const { draftId } = await call(`/jobs/${encodeURIComponent('sample:orbit-1')}/decision`, { decision: 'interested' }, 'PUT');
    await call(`/drafts/${draftId}/cancel`);
    const { jobs: list } = await call('/jobs', null, 'GET');
    assert.equal(list.find(j => j.id === 'sample:orbit-1').decision, null);
    const again = await call(`/jobs/${encodeURIComponent('sample:orbit-1')}/decision`, { decision: 'interested' }, 'PUT');
    assert.notEqual(again.draftId, draftId); // changing your mind starts a fresh draft
    assert.equal((await call(`/drafts/${again.draftId}`, null, 'GET')).draft.status, 'review');
  } finally { s.close(); }
});

// ---------- feature 7: application form assistance (Basic) ----------
const { factFields, commonQuestions, customQuestion } = await import('../server/answers.js');

test('fact fields come from the profile; unknowns are left for the user', () => {
  const f = Object.fromEntries(factFields(profile).map(x => [x.id, x]));
  assert.equal(f.name.value, 'Alex Sample');
  assert.equal(f.company.value, 'Ledgerline');
  assert.ok(+f.years.value >= 6);
  assert.equal(f.linkedin.value, '');
  assert.match(f.linkedin.note, /yourself/);
});

test('drafted answers are truthful; salary and work authorization are left to the user', () => {
  const qs = commonQuestions(profile, job('nw-1'));
  const why = qs.find(q => /why/i.test(q.q));
  assert.match(why.a, /Senior Product Analyst role at Northwind Labs/);
  assert.deepEqual(findInventions(why.a, profile, { allowNames: ['Northwind Labs'] }), []);
  const salary = qs.find(q => /salary/i.test(q.q));
  assert.equal(salary.a, '');
  assert.match(salary.note, /\$105–125k/);
  assert.equal(qs.find(q => /went wrong/.test(q.q)).kind, 'story');
});

test('sensitive questions are never answered', () => {
  for (const q of ['What is your SIN?', 'Date of birth', 'Do you have a disability?', 'Gender identity']) {
    const c = customQuestion(q);
    assert.equal(c.kind, 'you', q);
    assert.match(c.note, /Sensitive/);
  }
  assert.equal(customQuestion('Describe a project you are proud of').kind, 'story');
});

test('answers API: edit, add question, refuse sensitive storage', async () => {
  const s = createApp({ searchOptions: { sources: [] } }).listen(0);
  const base = `http://localhost:${s.address().port}/api`;
  const call = async (p, b, m = 'POST') => { const r = await fetch(base + p, { method: m, headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json() }; };
  try {
    await call('/profile/sample');
    await call('/search');
    const { body: { draftId } } = await call(`/jobs/${encodeURIComponent('sample:nw-1')}/decision`, { decision: 'interested' }, 'PUT');
    const d = (await call(`/drafts/${draftId}`, null, 'GET')).body;
    assert.equal(d.answers.length, 5);
    assert.equal(d.facts.find(f => f.id === 'email').value, 'alex@example.com');
    const qid = d.answers[0].id;
    const ed = await call(`/drafts/${draftId}/answers/${qid}`, { a: 'My own words.' }, 'PUT');
    assert.equal(ed.body.answer.edited, true);
    assert.equal((await call(`/drafts/${draftId}/questions`, { q: 'hi' })).status, 400);
    const added = await call(`/drafts/${draftId}/questions`, { q: 'What is your SIN number?' });
    assert.equal(added.body.answer.kind, 'you');
    assert.equal((await call(`/drafts/${draftId}/answers/${added.body.answer.id}`, { a: '123' }, 'PUT')).status, 400);
  } finally { s.close(); }
});
