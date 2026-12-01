import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.JSC_STORE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'jsc-')), 'store.json');
const { scoreJob, withMatch, keywordsIn, yearsOfExperience } = await import('../server/match.js');
const { sample } = await import('../server/jobs/sources.js');
const { extractText, parseResume } = await import('../server/parse.js');
const { createApp } = await import('../server/app.js');

const profile = parseResume(await extractText(fs.readFileSync('samples/sample_resume.pdf'), 'r.pdf'));
const jobs = await sample.fetch();
const job = id => jobs.find(j => j.id === `sample:${id}`);

test('keywords come from a vocabulary and only match whole words', () => {
  assert.deepEqual(keywordsIn('Strong SQL, and A/B testing'), ['SQL', 'A/B testing']);
  assert.deepEqual(keywordsIn('We love R&D and javascript'), ['JavaScript']);
});

test('years of experience are counted from resume dates without double counting', () => {
  assert.equal(yearsOfExperience({ experience: [{ start: '2019', end: '2022' }, { start: '2022', end: 'Present' }] }, 2026), 7);
  assert.equal(yearsOfExperience({ experience: [{ start: '2020', end: '2024' }, { start: '2021', end: '2023' }] }, 2026), 4);
});

test('the strongest sample match is explained honestly', () => {
  const m = scoreJob(job('nw-1'), profile, 2026);
  assert.ok(m.score >= 80, `score ${m.score}`);
  assert.ok(m.matched.includes('SQL') && m.matched.includes('A/B testing'));
  assert.deepEqual(m.missing, ['dbt']); // in the posting, not in the profile, so never claimed
  assert.match(m.reason, /keywords found in your profile/);
});

test('missing skills are surfaced, never assumed', () => {
  assert.ok(scoreJob(job('foothills-1'), profile, 2026).missing.includes('Power BI'));
  assert.ok(scoreJob(job('cedar-1'), profile, 2026).missing.includes('Healthcare domain'));
});

test('relevant roles outrank irrelevant ones and results are sorted', () => {
  const ranked = withMatch(jobs, profile, 2026);
  const scores = ranked.map(j => j.match.score);
  assert.deepEqual(scores, [...scores].sort((a, b) => b - a));
  const nurse = ranked.find(j => j.id === 'sample:maple-1');
  assert.ok(nurse.match.score < 40);
  assert.ok(ranked.find(j => j.id === 'sample:nw-1').match.score > nurse.match.score + 40);
});

test('decisions API: toggle, validate, summary counts', async () => {
  const s = createApp({ searchOptions: { sources: [] } }).listen(0);
  const base = `http://localhost:${s.address().port}/api`;
  const call = (p, b, m = 'POST') => fetch(base + p, { method: m, headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }).then(async r => ({ status: r.status, body: await r.json() }));
  try {
    await call('/profile/sample');
    const { body } = await call('/search');
    assert.ok(body.jobs[0].match.score >= body.jobs.at(-1).match.score);
    const id = body.jobs[0].id;
    assert.equal((await call(`/jobs/${encodeURIComponent(id)}/decision`, { decision: 'maybe' }, 'PUT')).status, 400);
    assert.equal((await call('/jobs/nope/decision', { decision: 'interested' }, 'PUT')).status, 404);
    await call(`/jobs/${encodeURIComponent(id)}/decision`, { decision: 'interested' }, 'PUT');
    let sum = (await call('/summary', null, 'GET')).body;
    assert.equal(sum.interested, 1);
    assert.equal(sum.shortlist, body.jobs.length - 1);
    // a new search keeps Interested jobs and forgets Not interested ones
    await call(`/jobs/${encodeURIComponent(body.jobs[1].id)}/decision`, { decision: 'not_interested' }, 'PUT');
    const again = (await call('/search')).body;
    assert.equal(again.jobs.find(j => j.id === id).decision, 'interested');
    assert.equal(again.jobs.find(j => j.id === body.jobs[1].id).decision, null);
    await call(`/jobs/${encodeURIComponent(id)}/decision`, { decision: null }, 'PUT');
    sum = (await call('/summary', null, 'GET')).body;
    assert.equal(sum.interested, 0);
  } finally { s.close(); }
});
