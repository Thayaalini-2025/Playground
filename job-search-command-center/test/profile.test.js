import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Document, Packer, Paragraph, TextRun } from 'docx';

process.env.JSC_STORE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'jsc-')), 'store.json');
const { createApp } = await import('../server/app.js');
const { extractText, parseResume } = await import('../server/parse.js');

const sampleText = () => extractText(fs.readFileSync('samples/sample_resume.pdf'), 'sample_resume.pdf');

test('parses the sample PDF into a profile', async () => {
  const p = parseResume(await sampleText());
  assert.equal(p.name, 'Alex Sample');
  assert.equal(p.email, 'alex@example.com');
  assert.equal(p.location, 'Calgary, AB');
  assert.equal(p.experience.length, 2);
  assert.equal(p.experience[0].title, 'Senior Analyst');
  assert.equal(p.experience[0].company, 'Ledgerline');
  assert.equal(p.experience[0].bullets.length, 3);
  assert.ok(p.skills.includes('A/B testing'));
  assert.deepEqual(p.checks, []);
});

test('parses a DOCX with dates on their own line', async () => {
  const para = (t, bold) => new Paragraph({ children: [new TextRun({ text: t, bold })] });
  const doc = new Document({ sections: [{ children: [
    para('Sam Example', true), para('sam@example.com'),
    para('Experience', true), para('Data Analyst | Acme Corp'), para('Jan 2020 – Mar 2023'),
    para('• Built weekly reports for the finance team.'),
    para('Skills', true), para('SQL; Excel; Python'),
  ] }] });
  const text = await extractText(await Packer.toBuffer(doc), 'cv.docx');
  const p = parseResume(text);
  assert.equal(p.experience[0].title, 'Data Analyst');
  assert.equal(p.experience[0].company, 'Acme Corp');
  assert.equal(p.experience[0].end, 'Mar 2023');
  assert.deepEqual(p.skills, ['SQL', 'Excel', 'Python']);
});

test('flags what it could not find instead of guessing', () => {
  const p = parseResume('Some random text without any structure at all, just a sentence or two of prose here.');
  assert.ok(p.checks.some(c => c.field === 'email'));
  assert.ok(p.checks.some(c => c.field === 'experience'));
  assert.deepEqual(p.experience, []);
});

test('profile API: sample, edit, upload rejection, delete data', async () => {
  const s = createApp().listen(0);
  const base = `http://localhost:${s.address().port}/api`;
  const j = (r) => r.json();
  try {
    const { profile } = await j(await fetch(base + '/profile/sample', { method: 'POST' }));
    assert.equal(profile.name, 'Alex Sample');

    profile.skills.push('dbt');
    const edited = await j(await fetch(base + '/profile', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...profile, evil: 1 }),
    }));
    assert.ok(edited.profile.skills.includes('dbt'));
    assert.equal(edited.profile.evil, undefined);
    assert.equal((await j(await fetch(base + '/profile'))).profile.skills.includes('dbt'), true);

    const form = new FormData();
    form.append('resume', new Blob(['not a resume'], { type: 'text/plain' }), 'notes.txt');
    const bad = await fetch(base + '/profile/upload', { method: 'POST', body: form });
    assert.equal(bad.status, 400);

    await fetch(base + '/data', { method: 'DELETE' });
    assert.equal((await j(await fetch(base + '/profile'))).profile, null);
  } finally { s.close(); }
});
