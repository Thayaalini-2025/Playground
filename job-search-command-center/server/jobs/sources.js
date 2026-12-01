// Job sources. Public APIs only, no scraping. Check each source's terms before shipping:
//  - Remotive:  https://github.com/remotive-com/remote-jobs-api  (attribute + link back; data is delayed, don't poll often)
//  - Arbeitnow: https://www.arbeitnow.com/api/job-board-api       (free, no key, link back to the posting)
//  - The Muse:  https://www.themuse.com/developers/api/v2         (free public tier, link back)
// Every adapter takes an injected `fetch` so it can be tested without a network.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeJob } from './normalize.js';

const TIMEOUT = 8000;
async function getJson(fetchFn, url) {
  const r = await fetchFn(url, { signal: AbortSignal.timeout(TIMEOUT), headers: { Accept: 'application/json', 'User-Agent': 'job-search-command-center' } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

export const remotive = {
  name: 'Remotive',
  async fetch(q, fetchFn) {
    const url = `https://remotive.com/api/remote-jobs?limit=50${q.query ? `&search=${encodeURIComponent(q.query)}` : ''}`;
    const d = await getJson(fetchFn, url);
    return (d.jobs || []).map(j => makeJob({
      source: 'remotive', sourceId: j.id, title: j.title, company: j.company_name,
      location: j.candidate_required_location ? `Remote, ${j.candidate_required_location}` : 'Remote',
      workMode: 'remote', salaryText: j.salary, description: j.description, url: j.url,
      postedAt: j.publication_date, tags: [j.category, ...(j.tags || [])].filter(Boolean),
    }));
  },
};

export const arbeitnow = {
  name: 'Arbeitnow',
  async fetch(_q, fetchFn) {
    const d = await getJson(fetchFn, 'https://www.arbeitnow.com/api/job-board-api');
    return (d.data || []).map(j => makeJob({
      source: 'arbeitnow', sourceId: j.slug, title: j.title, company: j.company_name,
      location: j.remote ? `Remote, ${j.location || ''}`.replace(/, $/, '') : j.location,
      workMode: j.remote ? 'remote' : undefined, description: j.description, url: j.url,
      postedAt: j.created_at ? new Date(j.created_at * 1000).toISOString() : null, tags: j.tags || [],
    }));
  },
};

export const themuse = {
  name: 'The Muse',
  async fetch(_q, fetchFn) {
    const d = await getJson(fetchFn, 'https://www.themuse.com/api/public/jobs?page=1');
    return (d.results || []).map(j => makeJob({
      source: 'themuse', sourceId: j.id, title: j.name, company: j.company?.name,
      location: (j.locations || []).map(l => l.name).join('; '),
      description: j.contents, url: j.refs?.landing_page, postedAt: j.publication_date,
      tags: (j.categories || []).map(c => c.name),
    }));
  },
};

// Bundled offline feed: fictional postings so the app is fully demoable without a network.
export const sample = {
  name: 'Sample feed',
  async fetch() {
    const f = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'samples', 'sample_jobs.json');
    return JSON.parse(fs.readFileSync(f, 'utf8')).map(j => makeJob({ source: 'sample', sourceId: j.id, ...j }));
  },
};

export const LIVE = [remotive, arbeitnow, themuse];
export const ALL = { remotive, arbeitnow, themuse, sample };
