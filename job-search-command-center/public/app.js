import { $, $$, refreshSummary } from './lib.js';
import * as views from './views.js';

const titles = { workspace: 'Workspace', profile: 'Profile', shortlist: 'Shortlist', review: 'Review queue', apps: 'Applications', learned: 'What I’ve learned' };

export async function go(v) {
  $$('.view').forEach(e => e.classList.toggle('on', e.id === v));
  $$('.nav').forEach(b => b.setAttribute('aria-current', b.dataset.v === v));
  $('#title').textContent = titles[v];
  history.replaceState(null, '', '#' + v);
  await views[v]($('#' + v), { go });
  refreshSummary();
}
$$('.nav').forEach(b => b.onclick = () => go(b.dataset.v));

$('#theme').onclick = () => {
  const r = document.documentElement;
  const dark = r.dataset.theme === 'dark' || (!r.dataset.theme && matchMedia('(prefers-color-scheme:dark)').matches);
  r.dataset.theme = dark ? 'light' : 'dark';
  $('#theme').textContent = dark ? 'Dark mode' : 'Light mode';
};

const start = location.hash.slice(1);
go(start in titles ? start : 'workspace');
