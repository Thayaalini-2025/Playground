import { $, $$, esc, toast, api } from '../lib.js';

let tab = 'stories';
const TABS = [['stories', 'Stories'], ['styleRules', 'Tone and style'], ['qa', 'Q&A bank'], ['notes', 'Feedback notes'], ['prefs', 'Preferences']];
const when = iso => (iso ? new Date(iso).toLocaleDateString('en-CA', { day: 'numeric', month: 'short' }) : '');

function item(kind, x) {
  const body = {
    stories: () => `<b>${esc(x.title)}</b><p style="margin:6px 0">${esc(x.text)}</p><p class="meta" style="margin:0 0 8px">Learned from your answer${x.from ? ` on the ${esc(x.from)} application` : ''}, ${when(x.at)}</p>`,
    styleRules: () => `<b>${esc(x.text)}</b><p class="meta" style="margin:4px 0 8px">${esc(x.source || '')}</p>`,
    qa: () => `<b>${esc(x.q)}</b><p style="margin:6px 0">${esc(x.a)}</p><p class="meta" style="margin:0 0 8px">${x.from ? `From the ${esc(x.from)} application, ` : ''}${when(x.at)}</p>`,
    notes: () => `<b>“${esc(x.text)}”</b><p class="meta" style="margin:4px 0 8px">${x.from ? `${esc(x.from)}, ` : ''}v${x.version}, ${when(x.at)}</p>`,
  }[kind]();
  return `<div class="pane mem" data-kind="${kind}" data-id="${esc(x.id)}">${body}
    ${kind === 'notes' ? '' : '<button class="btn edit">Edit</button> '}<button class="btn del">Delete</button></div>`;
}

function editor(kind, x) {
  const fields = {
    stories: [['title', 'Title', x.title, 1], ['text', 'What happened', x.text, 4]],
    styleRules: [['text', 'Rule', x.text, 1]],
    qa: [['q', 'Question', x.q, 1], ['a', 'Answer', x.a, 4]],
  }[kind];
  return fields.map(([k, l, v, rows]) => `<label>${l}<textarea data-f="${k}" rows="${rows}">${esc(v)}</textarea></label>`).join('')
    + '<div class="row" style="margin-top:8px"><button class="btn primary save">Save</button><button class="btn cancel-edit">Cancel</button></div>';
}

const EMPTY = {
  stories: 'No stories yet. When a form asks something your resume can’t answer, describe what happened once and it is saved here.',
  styleRules: 'No style rules yet. When you ask for the same change twice (for example “shorter”), or say “never use …”, it becomes a rule here.',
  qa: 'No saved answers yet. Answers you write or edit are saved here and reused for similar questions.',
  notes: 'No feedback notes yet. Every “Request changes” note is kept here.',
};

export async function learned(el) {
  const mem = await api('/memory');
  const f = mem.filters || {};
  const prefs = `<div class="pane"><b>What you’re looking for</b>
    <p class="meta" style="margin:6px 0 0">${[
      f.workModes?.length ? `Work mode: ${f.workModes.join(', ')}` : '', f.location ? `Location: ${esc(f.location)}` : '',
      f.salaryMin ? `Minimum salary: $${Number(f.salaryMin).toLocaleString()}` : '', f.seniority?.length ? `Seniority: ${f.seniority.join(', ')}` : '',
      f.industry ? `Industry: ${esc(f.industry)}` : '', f.skills?.length ? `Must mention: ${esc(f.skills.join(', '))}` : '',
    ].filter(Boolean).join(' · ') || 'No preferences set yet. Set them with the filters on the Shortlist.'}</p></div>`;
  const items = tab === 'prefs' ? prefs
    : mem[tab].length ? mem[tab].slice().reverse().map(x => item(tab, x)).join('')
      : `<div class="pane"><p class="meta" style="margin:0">${EMPTY[tab]}</p></div>`;
  el.innerHTML = `<p class="meta" style="margin:0 0 16px;max-width:720px">Everything the tool has learned about you, beyond your resume. It only ever uses your own words, never made-up experiences. Edit or delete anything that is wrong or was a one-off.</p>
    <div class="filters">${TABS.map(([k, l]) => `<button class="chip${tab === k ? ' on' : ''}" data-tab="${k}">${l}${k !== 'prefs' ? ` · ${mem[k].length}` : ''}</button>`).join('')}</div>
    <div class="cards">${items}</div>`;

  $$('[data-tab]').forEach(b => b.onclick = () => { tab = b.dataset.tab; learned(el); });
  el.querySelectorAll('.mem').forEach(card => {
    const { kind, id } = card.dataset;
    const x = mem[kind].find(i => i.id === id);
    card.querySelector('.del').onclick = async () => {
      if (!confirm('Delete this? The tool will stop using it.')) return;
      await api(`/memory/${kind}/${id}`, { method: 'DELETE' });
      toast('Deleted.');
      learned(el);
    };
    const edit = card.querySelector('.edit');
    if (edit) edit.onclick = () => {
      card.innerHTML = editor(kind, x);
      card.querySelector('.cancel-edit').onclick = () => learned(el);
      card.querySelector('.save').onclick = async () => {
        const body = Object.fromEntries([...card.querySelectorAll('[data-f]')].map(t => [t.dataset.f, t.value]));
        try { await api(`/memory/${kind}/${id}`, { method: 'PUT', json: body }); toast('Saved.'); learned(el); }
        catch (e) { toast(e.message); }
      };
    };
  });
}
