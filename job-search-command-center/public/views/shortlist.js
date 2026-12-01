import { $, $$, esc, toast, api, refreshSummary } from '../lib.js';

const MODES = [['remote', 'Remote'], ['hybrid', 'Hybrid'], ['onsite', 'Onsite']];
const LEVELS = [['junior', 'Junior'], ['mid', 'Mid'], ['senior', 'Senior'], ['lead', 'Lead'], ['director', 'Director']];
const SRC = { remotive: 'Remotive', arbeitnow: 'Arbeitnow', themuse: 'The Muse', sample: 'Sample feed' };

const money = s => (s ? `$${Math.round(s.min / 1000)}–${Math.round(s.max / 1000)}k` : 'Salary not listed');

export function jobMeta(j) {
  const mode = { remote: 'Remote', hybrid: 'Hybrid', onsite: 'Onsite' }[j.workMode];
  return [j.company, j.location || mode, money(j.salary), SRC[j.source] || j.source].filter(Boolean).map(esc).join(' · ');
}

function filterPanel(f, query) {
  const chips = (name, opts, sel = []) => opts.map(([v, l]) =>
    `<button type="button" class="chip${sel.includes(v) ? ' on' : ''}" data-g="${name}" data-v="${v}" aria-pressed="${sel.includes(v)}">${l}</button>`).join('');
  return `<div class="pane fpanel">
    <h4>Search filters · looking for “${esc(query || 'your latest role')}” unless you set keywords</h4>
    <div class="filters">${chips('workModes', MODES, f.workModes)}</div>
    <div class="filters">${chips('seniority', LEVELS, f.seniority)}</div>
    <div class="grid3">
      <label>Keywords<input id="q-keywords" value="${esc(f.keywords)}" placeholder="e.g. product analyst"></label>
      <label>Location<input id="q-location" value="${esc(f.location)}" placeholder="e.g. Calgary"></label>
      <label>Industry<input id="q-industry" value="${esc(f.industry)}" placeholder="e.g. healthcare"></label>
      <label>Minimum salary ($/yr)<input id="q-salary" inputmode="numeric" value="${f.salaryMin || ''}" placeholder="e.g. 90000"></label>
      <label>Must mention skills (comma separated)<input id="q-skills" value="${esc((f.skills || []).join(', '))}" placeholder="e.g. SQL, dbt"></label>
    </div>
    <div class="row" style="margin-top:14px"><button class="btn primary" id="runsearch">Search jobs</button><span class="meta" id="sstat" style="align-self:center"></span></div>
  </div>`;
}

function readFilters() {
  const pick = g => $$(`.chip[data-g=${g}].on`).map(c => c.dataset.v);
  return {
    workModes: pick('workModes'), seniority: pick('seniority'),
    keywords: $('#q-keywords').value, location: $('#q-location').value, industry: $('#q-industry').value,
    salaryMin: $('#q-salary').value, skills: $('#q-skills').value.split(',').map(s => s.trim()).filter(Boolean),
  };
}

export function jobCard(j) {
  const m = j.match;
  const why = m ? [
    ...m.matched.slice(0, 4).map(k => `<span>${esc(k)}</span>`),
    ...m.missing.slice(0, 3).map(k => `<span class="miss">Missing: ${esc(k)}</span>`),
  ].join('') : '';
  return `<article class="job${j.decision === 'not_interested' ? ' dim' : ''}" data-id="${esc(j.id)}">
    <div class="score" data-s="${m ? m.score : '–'}" style="--s:${m ? m.score : 0}" title="Match score"></div>
    <div><h3>${esc(j.title)}</h3><div class="meta">${jobMeta(j)}</div>
      <p style="margin:6px 0 0">${esc(j.summary)}</p>
      <div class="why">${why}</div>
      ${m ? `<p class="meta" style="margin:10px 0 0">Why ${m.score}: ${esc(m.reason)}</p>` : ''}
      <p class="meta" style="margin:6px 0 0"><a href="${esc(j.url)}" target="_blank" rel="noopener noreferrer">View posting</a></p></div>
    <div class="act">
      <button class="btn yes" aria-pressed="${j.decision === 'interested'}">Interested</button>
      <button class="btn no" aria-pressed="${j.decision === 'not_interested'}">Not interested</button>
    </div>
  </article>`;
}

let sel = 0;
const cards = () => $$('#joblist .job');
function select(i) {
  const c = cards();
  if (!c.length) return;
  sel = Math.max(0, Math.min(c.length - 1, i));
  c.forEach((e, k) => e.classList.toggle('sel', k === sel));
  c[sel].scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

async function decide(card, want) {
  const yes = card.querySelector('.yes'), no = card.querySelector('.no');
  const cur = yes.getAttribute('aria-pressed') === 'true' ? 'interested' : no.getAttribute('aria-pressed') === 'true' ? 'not_interested' : null;
  const next = cur === want ? null : want; // pressing the same button again clears the choice
  await api(`/jobs/${encodeURIComponent(card.dataset.id)}/decision`, { method: 'PUT', json: { decision: next } });
  yes.setAttribute('aria-pressed', next === 'interested');
  no.setAttribute('aria-pressed', next === 'not_interested');
  card.classList.toggle('dim', next === 'not_interested');
  if (next === 'interested') toast('Marked interested. Its application is in your Review queue.');
  refreshSummary();
}

function renderJobs(jobs) {
  $('#joblist').innerHTML = jobs.length ? jobs.map(jobCard).join('')
    : '<div class="pane"><b>No matches yet.</b><p class="meta" style="margin:4px 0 0">Press Search jobs, or try removing a filter.</p></div>';
  sel = 0;
  select(0);
}

export async function shortlist(el, ctx) {
  const [{ profile }, { filters, query }, { jobs }] = await Promise.all([api('/profile'), api('/filters'), api('/jobs')]);
  if (!profile) {
    el.innerHTML = '<div class="pane"><b>Upload your resume first.</b><p class="meta" style="margin:4px 0 0">The search is based on your profile.</p><button class="btn primary" id="gp" style="margin-top:12px">Go to Profile</button></div>';
    $('#gp').onclick = () => ctx.go('profile');
    return;
  }
  el.innerHTML = `<div class="cards">${filterPanel(filters, query)}<div id="joblist" class="cards" style="max-width:none"></div>
    <p class="hint">Keyboard: <kbd>I</kbd> interested · <kbd>N</kbd> not interested · <kbd>J</kbd>/<kbd>K</kbd> next / previous</p></div>`;
  renderJobs(jobs);
  $('#joblist').onclick = e => {
    const card = e.target.closest('.job');
    if (!card) return;
    select(cards().indexOf(card));
    if (e.target.closest('.yes')) decide(card, 'interested').catch(x => toast(x.message));
    if (e.target.closest('.no')) decide(card, 'not_interested').catch(x => toast(x.message));
  };
  $$('.chip[data-g]').forEach(c => c.onclick = () => {
    c.classList.toggle('on');
    c.setAttribute('aria-pressed', c.classList.contains('on'));
  });
  $('#runsearch').onclick = async () => {
    const btn = $('#runsearch');
    btn.disabled = true; btn.textContent = 'Searching…';
    try {
      await api('/filters', { method: 'PUT', json: readFilters() });
      const r = await api('/search', { method: 'POST' });
      renderJobs(r.jobs);
      $('#sstat').textContent = r.status.map(s => s.ok ? `${s.name}: ${s.count}` : `${s.name}: unavailable`).join(' · ');
      toast(`${r.jobs.length} job${r.jobs.length === 1 ? '' : 's'} found.`);
      refreshSummary();
    } catch (e) { toast(e.message); }
    btn.disabled = false; btn.textContent = 'Search jobs';
  };
}

// Keyboard shortcuts work only while the Shortlist is showing and no field has focus.
document.addEventListener('keydown', e => {
  if (!$('#shortlist').classList.contains('on') || e.metaKey || e.ctrlKey || e.altKey) return;
  if (/textarea|input|select/i.test(e.target.tagName)) return;
  const c = cards()[sel];
  if (!c) return;
  const k = e.key.toLowerCase();
  if (k === 'j') select(sel + 1);
  else if (k === 'k') select(sel - 1);
  else if (k === 'i') decide(c, 'interested').then(() => select(sel + 1)).catch(x => toast(x.message));
  else if (k === 'n') decide(c, 'not_interested').then(() => select(sel + 1)).catch(x => toast(x.message));
});
