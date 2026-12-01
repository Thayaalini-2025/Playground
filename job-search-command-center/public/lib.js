export const $ = s => document.querySelector(s);
export const $$ = s => [...document.querySelectorAll(s)];
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Sidebar badges and the pipeline line in the header.
export async function refreshSummary() {
  try {
    const s = await api('/summary');
    const set = (id, n) => { const b = $(id); b.textContent = n; b.hidden = !n; };
    set('#b-shortlist', s.shortlist);
    set('#b-review', s.awaitingReview);
    $('#pipe').innerHTML = [`<b>${s.interested}</b> interested`, `<b>${s.awaitingReview}</b> awaiting review`, `<b>${s.applied}</b> applied`]
      .map(t => `<span>${t}</span>`).join('<span>·</span>');
  } catch { /* the sidebar is a convenience; never block the page */ }
}

let timer;
export function toast(msg) {
  $('#tmsg').textContent = msg;
  $('#toast').classList.add('on');
  clearTimeout(timer);
  timer = setTimeout(() => $('#toast').classList.remove('on'), 3500);
}

export async function api(path, opts = {}) {
  const init = { ...opts };
  if (opts.json !== undefined) {
    init.method = init.method || 'POST';
    init.headers = { 'Content-Type': 'application/json' };
    init.body = JSON.stringify(opts.json);
    delete init.json;
  }
  const r = await fetch('/api' + path, init);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || r.statusText);
  return data;
}
