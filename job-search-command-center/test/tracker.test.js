import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.JSC_STORE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'jsc-')), 'store.json');
const { toCsv, daysIdle, STAGES } = await import('../server/tracker.js');
const { get, reset } = await import('../server/store.js');
const { createApp } = await import('../server/app.js');

test('CSV escapes quotes and commas and neutralises spreadsheet formulas', () => {
  const csv = toCsv([{ company: '=HYPERLINK("x")', role: 'Analyst, Senior', postingUrl: 'u', applicationUrl: 'u', appliedAt: '2026-12-01T10:00:00Z', stage: 'Applied', reply: true, notes: 'said "hi"', lastActivity: '2026-12-01T10:00:00Z' }], Date.parse('2026-12-04T10:00:00Z'));
  const [head, row] = csv.trim().split('\r\n');
  assert.match(head, /^Company,Role,Posting link,Application link,Date applied,Stage,Reply received,Days since last activity,Notes$/);
  assert.match(row, /^"'=HYPERLINK\(""x""\)","Analyst, Senior",u,u,2026-12-01,Applied,Yes,3,"said ""hi"""$/);
});

test('days idle counts whole days', () => {
  assert.equal(daysIdle({ lastActivity: '2026-12-01T00:00:00Z' }, Date.parse('2026-12-09T12:00:00Z')), 8);
});

test('approving logs the application once; stage, reply, notes, export and remove work', async () => {
  reset();
  const s = createApp({ searchOptions: { sources: [] } }).listen(0);
  const base = `http://localhost:${s.address().port}/api`;
  const call = async (p, b, m = 'POST') => { const r = await fetch(base + p, { method: m, headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json().catch(() => ({})), r }; };
  try {
    await call('/profile/sample');
    await call('/search');
    const { body: { draftId } } = await call(`/jobs/${encodeURIComponent('sample:nw-1')}/decision`, { decision: 'interested' }, 'PUT');
    assert.equal((await call('/applications', null, 'GET')).body.applications.length, 0); // not logged before approval
    await call(`/drafts/${draftId}/approve`);
    await call(`/drafts/${draftId}/approve`); // second call is refused, so no duplicate
    const list = (await call('/applications', null, 'GET')).body;
    assert.equal(list.applications.length, 1);
    const a = list.applications[0];
    assert.deepEqual([a.company, a.role, a.stage, a.reply], ['Northwind Labs', 'Senior Product Analyst', 'Applied', false]);
    assert.equal(a.postingUrl, 'https://example.com/jobs/northwind-senior-product-analyst');
    assert.deepEqual(list.stages, STAGES);
    assert.equal((await call('/summary', null, 'GET')).body.applied, 1);

    assert.equal((await call(`/applications/${a.id}`, { stage: 'Nonsense' }, 'PUT')).status, 400);
    const up = (await call(`/applications/${a.id}`, { stage: 'Interview 1', reply: true, notes: 'Phone screen Tue' }, 'PUT')).body.application;
    assert.deepEqual([up.stage, up.reply, up.notes], ['Interview 1', true, 'Phone screen Tue']);

    const csv = await (await fetch(base + '/applications.csv')).text();
    assert.match(csv, /Northwind Labs,Senior Product Analyst,.*,Interview 1,Yes,0,Phone screen Tue/);
    assert.equal((await call('/applications/nope', {}, 'PUT')).status, 404);
    await call(`/applications/${a.id}`, null, 'DELETE');
    assert.equal(get().applications.length, 0);
  } finally { s.close(); }
});
