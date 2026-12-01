import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.JSC_STORE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'jsc-')), 'store.json');
const { similarity, findAnswer, distillRules, ruleOptions } = await import('../server/memory.js');
const { get, reset } = await import('../server/store.js');
const { createApp } = await import('../server/app.js');

const STORY = 'During a quarter-end close our revenue report double-counted refunds. I traced it to a bad join, fixed the query and re-ran the report the same day.';

async function withServer(fn) {
  const s = createApp({ searchOptions: { sources: [] } }).listen(0);
  const base = `http://localhost:${s.address().port}/api`;
  const call = async (p, b, m = 'POST') => {
    const r = await fetch(base + p, { method: m, headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  try { await fn(call); } finally { s.close(); }
}
const interested = (call, id) => call(`/jobs/${encodeURIComponent(id)}/decision`, { decision: 'interested' }, 'PUT').then(r => r.body.draftId);

test('similar questions match, different ones do not', () => {
  assert.ok(similarity('Tell us about a time something went wrong.', 'Describe a mistake you made at work') >= 0.5);
  assert.ok(similarity('Tell us about a time something went wrong.', 'Describe a setback and how you handled it') >= 0.5);
  assert.ok(similarity('Tell us about a time something went wrong.', 'Why do you want to work here?') < 0.5);
  assert.ok(similarity('What are you most proud of?', 'Tell us about an achievement you are proud of') >= 0.5);
});

test('ask once: context becomes an answer and a story, then is reused on the next application', async () => {
  reset();
  await withServer(async call => {
    await call('/profile/sample');
    await call('/search');
    const d1 = await interested(call, 'sample:nw-1');
    const { body: draft } = await call(`/drafts/${d1}`, null, 'GET');
    const story = draft.answers.find(a => a.kind === 'story');
    assert.equal(story.a, '');
    assert.equal((await call(`/drafts/${d1}/answers/${story.id}/context`, { context: 'too short' })).status, 400);
    const r = await call(`/drafts/${d1}/answers/${story.id}/context`, { context: STORY });
    assert.equal(r.body.answer.a, STORY); // without an LLM the answer is exactly the user's words
    assert.match(r.body.story.title, /quarter-end close/);

    const mem = (await call('/memory', null, 'GET')).body;
    assert.equal(mem.stories.length, 1);
    assert.equal(mem.qa.length, 1);

    // next application: the same question is answered from memory, with its source
    const d2 = await interested(call, 'sample:orbit-1');
    const { body: second } = await call(`/drafts/${d2}`, null, 'GET');
    const again = second.answers.find(a => /went wrong/.test(a.q));
    assert.equal(again.kind, 'memory');
    assert.equal(again.a, STORY);
    assert.match(again.source, /Northwind Labs application/);

    // a differently worded question on a form also finds it
    const added = await call(`/drafts/${d2}/questions`, { q: 'Describe a mistake you made and what you learned.' });
    assert.equal(added.body.answer.a, STORY);

    // a question it has never seen still asks
    const fresh = await call(`/drafts/${d2}/questions`, { q: 'What is your favourite SQL window function?' });
    assert.equal(fresh.body.answer.a, '');
  });
});

test('edits to answers are learned', async () => {
  reset();
  await withServer(async call => {
    await call('/profile/sample');
    await call('/search');
    const id = await interested(call, 'sample:nw-1');
    const { body } = await call(`/drafts/${id}`, null, 'GET');
    const why = body.answers.find(a => /why/i.test(a.q));
    await call(`/drafts/${id}/answers/${why.id}`, { a: 'I like the growth team’s focus on experiments.' }, 'PUT');
    assert.equal(findAnswer('Why do you want to join us?').a, 'I like the growth team’s focus on experiments.');
  });
});

test('style rules need two requests, explicit ones need one; new drafts follow them', async () => {
  reset();
  await withServer(async call => {
    await call('/profile/sample');
    await call('/search');
    const id = await interested(call, 'sample:nw-1');
    await call(`/drafts/${id}/revise`, { note: 'make the cover letter shorter' });
    assert.equal(get().memory.styleRules.length, 0); // one-off: not a rule yet
    const r = await call(`/drafts/${id}/revise`, { note: 'shorter cover letter please' });
    assert.match(r.body.messages.join(' '), /Learned: keep cover letters short/);
    await call(`/drafts/${id}/revise`, { note: "don't use the word passionate" });
    const keys = get().memory.styleRules.map(x => x.key).sort();
    assert.deepEqual(keys, ['ban:passionate', 'length:short']);
    assert.deepEqual(ruleOptions().banned, ['passionate']);

    // a new application starts from the learned rules
    const id2 = await interested(call, 'sample:orbit-1');
    const { body } = await call(`/drafts/${id2}`, null, 'GET');
    assert.match(body.version.messages[0], /Applied what I've learned/);
    const v = get().drafts.find(d => d.id === id2).versions[0];
    assert.equal(v.opts.length, 'short');
  });
});

test('memory page: edit and delete; a deleted rule is not re-learned', async () => {
  reset();
  await withServer(async call => {
    await call('/profile/sample');
    await call('/search');
    const id = await interested(call, 'sample:nw-1');
    await call(`/drafts/${id}/revise`, { note: 'more formal' });
    await call(`/drafts/${id}/revise`, { note: 'more formal please' });
    let mem = (await call('/memory', null, 'GET')).body;
    const rule = mem.styleRules[0];
    assert.equal(rule.key, 'tone:formal');
    await call(`/memory/styleRules/${rule.id}`, null, 'DELETE');
    distillRules();
    assert.equal(get().memory.styleRules.length, 0);
    await call(`/drafts/${id}/revise`, { note: 'formal again' });
    assert.equal(get().memory.styleRules.length, 0);

    await call(`/drafts/${id}/revise`, { note: 'add more metrics' });
    await call(`/drafts/${id}/revise`, { note: 'more numbers' });
    mem = (await call('/memory', null, 'GET')).body;
    const m = mem.styleRules.find(x => x.key === 'metrics:true');
    const ed = await call(`/memory/styleRules/${m.id}`, { text: 'Start with my best numbers' }, 'PUT');
    assert.equal(ed.body.item.manual, true);
    distillRules();
    assert.equal(get().memory.styleRules.find(x => x.id === m.id).text, 'Start with my best numbers');

    assert.equal((await call('/memory/notes/nope', null, 'DELETE')).status, 404);
    assert.equal((await call('/memory/bogus/x', null, 'DELETE')).status, 400);
    const n = mem.notes.length;
    await call(`/memory/notes/${mem.notes[0].id}`, null, 'DELETE');
    assert.equal((await call('/memory', null, 'GET')).body.notes.length, n - 1);
  });
});
