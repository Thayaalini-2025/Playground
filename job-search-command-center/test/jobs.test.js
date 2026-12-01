import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.JSC_STORE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'jsc-')), 'store.json');
const { parseSalary, htmlToText, detectSeniority, detectWorkMode } = await import('../server/jobs/normalize.js');
const { remotive, arbeitnow, themuse, sample } = await import('../server/jobs/sources.js');
const { searchJobs, rejectReason, deriveQuery } = await import('../server/jobs/search.js');
const { createApp } = await import('../server/app.js');

// Fixtures follow each API's documented response shape.
const fakeFetch = map => async url => {
  const key = Object.keys(map).find(k => url.includes(k));
  if (!key) throw new Error('no network');
  const body = map[key];
  if (body instanceof Error) throw body;
  return { ok: true, json: async () => body };
};
const REMOTIVE = { jobs: [{ id: 7, url: 'https://remotive.com/j/7', title: 'Senior Data Analyst', company_name: 'Acme', category: 'Data', tags: ['sql'], publication_date: '2026-11-30T00:00:00', candidate_required_location: 'Canada', salary: '$90k - $110k', description: '<p>Own <b>SQL</b> reporting.</p><ul><li>Dashboards</li></ul>' }] };
const ARBEIT = { data: [{ slug: 'a-1', company_name: 'Beta GmbH', title: 'Data Analyst (m/w/d)', description: '<p>Analyse data.</p>', remote: true, url: 'https://arbeitnow.com/a-1', tags: ['analytics'], location: 'Berlin', created_at: 1764460800 }] };
const MUSE = { results: [{ id: 9, name: 'Business Analyst', contents: '<p>Hybrid role in Calgary.</p>', locations: [{ name: 'Calgary, Canada' }], company: { name: 'Gamma' }, refs: { landing_page: 'https://themuse.com/9' }, publication_date: '2026-11-29', categories: [{ name: 'Data' }] }] };

test('parseSalary handles common formats and ignores nonsense', () => {
  assert.deepEqual(parseSalary('$105–125k'), { min: 105000, max: 125000, text: '$105–125k' });
  assert.deepEqual(parseSalary('$90,000 - $110,000'), { min: 90000, max: 110000, text: '$90,000 - $110,000' });
  assert.equal(parseSalary('$40 - $55 per hour'), null);
  assert.equal(parseSalary(''), null);
});

test('html is converted to readable text', () => {
  assert.equal(htmlToText('<p>Own <b>SQL</b> &amp; Python.</p><ul><li>One</li></ul>'), 'Own SQL & Python.\n\n• One');
});

test('seniority and work mode detection', () => {
  assert.equal(detectSeniority('Senior Analyst'), 'senior');
  assert.equal(detectSeniority('Data Analyst'), 'mid');
  assert.equal(detectSeniority('Team Lead, Data'), 'lead');
  assert.equal(detectWorkMode('Calgary (Hybrid)'), 'hybrid');
  assert.equal(detectWorkMode('Remote, Canada'), 'remote');
  assert.equal(detectWorkMode('Calgary'), 'unknown');
});

test('each adapter maps its API shape to the common job shape', async () => {
  const [r] = await remotive.fetch({ query: 'analyst' }, fakeFetch({ 'remotive.com': REMOTIVE }));
  assert.equal(r.id, 'remotive:7');
  assert.equal(r.workMode, 'remote');
  assert.equal(r.salary.min, 90000);
  assert.match(r.description, /• Dashboards/);
  const [a] = await arbeitnow.fetch({}, fakeFetch({ arbeitnow: ARBEIT }));
  assert.equal(a.workMode, 'remote');
  assert.equal(a.postedAt.slice(0, 4), '2025');
  const [m] = await themuse.fetch({}, fakeFetch({ themuse: MUSE }));
  assert.equal(m.company, 'Gamma');
  assert.equal(m.workMode, 'hybrid');
  assert.ok((await sample.fetch()).length >= 8);
});

test('filters reject on the right grounds and keep unlisted salaries', async () => {
  const jobs = await sample.fetch();
  const by = id => jobs.find(j => j.id === `sample:${id}`);
  assert.equal(rejectReason(by('maple-1'), {}, ['analyst']), 'not relevant');
  assert.equal(rejectReason(by('nw-1'), { workModes: ['hybrid'] }), 'work mode');
  assert.equal(rejectReason(by('foothills-1'), { location: 'Vancouver' }), 'location');
  assert.equal(rejectReason(by('nw-1'), { location: 'Vancouver' }), null); // remote ignores location
  assert.equal(rejectReason(by('pine-1'), { salaryMin: 90000 }), 'salary');
  assert.equal(rejectReason(by('cedar-1'), { salaryMin: 90000 }), null); // salary not listed
  assert.equal(rejectReason(by('nw-1'), { seniority: ['junior'] }), 'seniority');
  assert.equal(rejectReason(by('cedar-1'), { industry: 'healthcare' }), null);
  assert.equal(rejectReason(by('nw-1'), { industry: 'healthcare' }), 'industry');
  assert.equal(rejectReason(by('nw-1'), { skills: ['dbt'] }), null);
  assert.equal(rejectReason(by('orbit-1'), { skills: ['dbt'] }), 'skills');
});

test('query is derived from the latest job title without seniority words', () => {
  assert.equal(deriveQuery({ experience: [{ title: 'Senior Product Analyst' }] }), 'Product Analyst');
  assert.equal(deriveQuery({ experience: [] }, { keywords: 'data' }), 'data');
});

test('one failing source does not break the search; duplicates are merged', async () => {
  const fetchFn = fakeFetch({ 'remotive.com': REMOTIVE, arbeitnow: new Error('HTTP 503'), themuse: MUSE });
  const out = await searchJobs({ experience: [{ title: 'Analyst' }] }, {}, { fetchFn, sources: [remotive, arbeitnow, themuse] });
  const st = Object.fromEntries(out.status.map(s => [s.name, s]));
  assert.equal(st.Arbeitnow.ok, false);
  assert.equal(st.Remotive.ok, true);
  assert.ok(out.jobs.some(j => j.source === 'remotive'));
  assert.ok(out.jobs.some(j => j.source === 'themuse'));
  assert.ok(out.jobs.every(j => j.url));
  assert.equal(new Set(out.jobs.map(j => `${j.company}${j.title}`)).size, out.jobs.length);
});

test('search API requires a profile, saves filters and keeps Interested jobs', async () => {
  const s = createApp({ searchOptions: { sources: [] } }).listen(0);
  const base = `http://localhost:${s.address().port}/api`;
  const post = (p, b, m = 'POST') => fetch(base + p, { method: m, headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
  try {
    assert.equal((await post('/search')).status, 409);
    await post('/profile/sample');
    const f = await (await post('/filters', { workModes: ['remote', 'bogus'], salaryMin: '90000', skills: ['SQL', ' '] }, 'PUT')).json();
    assert.deepEqual(f.filters.workModes, ['remote']);
    assert.equal(f.filters.salaryMin, 90000);
    const res = await (await post('/search')).json();
    assert.ok(res.jobs.length > 0);
    assert.ok(res.jobs.every(j => j.workMode === 'remote'));
    assert.equal(res.status[0].name, 'Sample feed');
  } finally { s.close(); }
});
