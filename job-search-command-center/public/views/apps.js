import { $, $$, esc, toast, api, refreshSummary } from '../lib.js';

const fmt = iso => new Date(iso).toLocaleDateString('en-CA', { day: 'numeric', month: 'short' });
let mode = 'table';

const stageSelect = (a, stages) => `<select data-id="${esc(a.id)}" data-f="stage" aria-label="Stage for ${esc(a.company)}">${stages.map(s => `<option${s === a.stage ? ' selected' : ''}>${s}</option>`).join('')}</select>`;
const replyCell = a => `<label class="rp"><input type="checkbox" data-id="${esc(a.id)}" data-f="reply" ${a.reply ? 'checked' : ''}> ${a.reply ? 'Reply in' : 'No reply'}</label>`;

function table(apps, stages) {
  return `<div class="tbl"><table><thead><tr><th>Company</th><th>Role</th><th>Links</th><th>Applied</th><th>Stage</th><th>Reply</th><th>Days idle</th><th>Notes</th><th></th></tr></thead><tbody>
    ${apps.map(a => `<tr><td><b>${esc(a.company)}</b></td><td>${esc(a.role)}</td>
      <td><a href="${esc(a.postingUrl)}" target="_blank" rel="noopener noreferrer">Posting</a> · <a href="${esc(a.applicationUrl)}" target="_blank" rel="noopener noreferrer">Application</a></td>
      <td>${fmt(a.appliedAt)}</td><td>${stageSelect(a, stages)}</td><td>${replyCell(a)}</td>
      <td class="${a.daysIdle > 7 && !['Offer', 'Rejected'].includes(a.stage) ? 'amber' : ''}">${a.daysIdle}</td>
      <td><input class="note" data-id="${esc(a.id)}" data-f="notes" value="${esc(a.notes)}" placeholder="Add a note" aria-label="Notes for ${esc(a.company)}"></td>
      <td><button class="btn rmapp" data-id="${esc(a.id)}" aria-label="Remove ${esc(a.company)}">Remove</button></td></tr>`).join('')}
  </tbody></table></div>`;
}

function board(apps, stages) {
  return `<div class="board">${stages.map(s => `<div class="col"><h4>${s} · ${apps.filter(a => a.stage === s).length}</h4>
    ${apps.filter(a => a.stage === s).map(a => `<div class="pane mini"><b>${esc(a.company)}</b><div class="meta">${esc(a.role)}</div>${stageSelect(a, stages)}</div>`).join('')}</div>`).join('')}</div>`;
}

function stats(apps) {
  const replied = apps.filter(a => a.reply).length;
  return `<div class="stats"><div class="pane"><b>${apps.length}</b><span class="meta">applied</span></div>
    <div class="pane"><b>${apps.length ? Math.round(100 * replied / apps.length) : 0}%</b><span class="meta">got a reply</span></div>
    <div class="pane"><b>${apps.filter(a => /Interview|Final|Offer/.test(a.stage)).length}</b><span class="meta">in interviews or offer</span></div></div>`;
}

export async function apps(el) {
  const { applications, stages } = await api('/applications');
  if (!applications.length) {
    el.innerHTML = `<div class="pane"><b>No applications logged yet.</b><p class="meta" style="margin:4px 0 0">When you approve an application in the Review queue, it is logged here automatically.</p></div>`;
    return;
  }
  el.innerHTML = `${stats(applications)}
    <div class="filters"><a class="btn" href="/api/applications.csv">Export CSV</a>
      <button class="btn${mode === 'table' ? ' primary' : ''}" data-mode="table">Table</button><button class="btn${mode === 'board' ? ' primary' : ''}" data-mode="board">Board</button></div>
    ${mode === 'table' ? table(applications, stages) : board(applications, stages)}
    <p class="hint">Days idle counts from your last update. Replies are ticked by you; email matching is a future add-on.</p>`;

  $$('[data-mode]').forEach(b => b.onclick = () => { mode = b.dataset.mode; apps(el); });
  const save = async (id, body, msg) => {
    try { await api(`/applications/${id}`, { method: 'PUT', json: body }); if (msg) toast(msg); apps(el); refreshSummary(); }
    catch (e) { toast(e.message); }
  };
  $$('select[data-f=stage]').forEach(s => s.onchange = () => save(s.dataset.id, { stage: s.value }, `Stage: ${s.value}`));
  $$('input[data-f=reply]').forEach(c => c.onchange = () => save(c.dataset.id, { reply: c.checked }));
  $$('input[data-f=notes]').forEach(i => i.onchange = () => save(i.dataset.id, { notes: i.value }, 'Note saved.'));
  $$('.rmapp').forEach(b => b.onclick = async () => {
    if (!confirm('Remove this from the tracker?')) return;
    await api(`/applications/${b.dataset.id}`, { method: 'DELETE' });
    apps(el); refreshSummary();
  });
}
