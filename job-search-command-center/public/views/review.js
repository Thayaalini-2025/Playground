import { $, $$, esc, toast, api, refreshSummary } from '../lib.js';

let current = null; // draft id being reviewed
let ver = null; // version number being shown
let tab = 'res';
let showDiff = true;

const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Job description with the keywords you genuinely have highlighted.
function highlighted(text, terms) {
  const safe = esc(text);
  if (!terms.length) return safe;
  const re = new RegExp(`(?<![\\w])(${terms.map(t => escRe(esc(t))).sort((a, b) => b.length - a.length).join('|')})(?![\\w])`, 'gi');
  return safe.replace(re, '<mark>$1</mark>');
}

const seg = (segs, src) => segs.map(s =>
  s.t === 'add' ? `<span class="a" title="${esc(src || 'Added from your profile')}">${esc(s.text)}</span>`
    : s.t === 'del' ? (s.text.trim() ? `<span class="d">${esc(s.text)}</span>` : '') : esc(s.text)).join('');

function resumeHtml(d) {
  const r = d.resume.data, df = d.resume.diff;
  const contact = [r.location, r.email, r.phone].filter(Boolean).join(' · ');
  const skills = df.skills.map(s =>
    s.status === 'added' ? `<span class="a" title="${esc(s.source || '')}">${esc(s.text)}</span>`
      : `${esc(s.text)}${s.status === 'moved' ? '<span class="mv" title="Moved up because the job asks for it">↑</span>' : ''}`).join(', ');
  const exp = df.experience.map(e => `<b>${esc(e.title)}${e.company ? `, ${esc(e.company)}` : ''}</b> <span class="meta">${esc([e.start, e.end].filter(Boolean).join(' – '))}</span>
    <ul>${e.bullets.map(b => `<li>${esc(b.text)}${b.moved ? '<span class="mv" title="Moved up because it matches the job">↑</span>' : ''}</li>`).join('')}</ul>`).join('');
  return `<h2>${esc(r.name)}</h2><div class="meta">${esc(contact)}</div>
    <h5>Summary</h5><p>${seg(df.summary, df.summarySource)}</p>
    <h5>Skills</h5><p>${skills}</p>
    <h5>Experience</h5>${exp}
    ${r.education.length ? `<h5>Education</h5>${r.education.map(l => `<p style="margin:2px 0">${esc(l)}</p>`).join('')}` : ''}`;
}

function coverHtml(d) {
  const c = d.cover;
  // from v2 on, the diff against the previous version; otherwise paragraphs with their sources on hover
  if (showDiff && c.diff) return `<div style="white-space:pre-wrap">${seg(c.diff)}</div>`;
  return c.paragraphs.map(p => `<p style="white-space:pre-wrap"${p.source ? ` class="src" title="${esc(p.source)}"` : ''}>${esc(p.text)}</p>`).join('');
}

const copyBtn = text => (text ? `<button class="btn copy" data-copy="${esc(text)}">Copy</button>` : '');

function answerHtml(a, editable) {
  const flag = a.kind === 'story' && !a.a ? '<p class="flag meta">No matching story in your profile yet. Write it in your own words below.</p>'
    : a.note ? `<p class="flag meta">${esc(a.note)}</p>` : '';
  const sensitive = a.kind === 'you' && /Sensitive/.test(a.note || '');
  // Ask once: a question with no saved answer or story asks for a little real context.
  if (editable && a.kind === 'story' && !a.a) {
    return `<div class="qa" data-q="${esc(a.id)}" data-kind="story"><h5>${esc(a.q)}</h5>${flag}
      <div class="ask">The tool needs a little context to answer this. Describe a real situation in a sentence or two, and it will draft the answer and save the story for next time.
        <textarea class="ctx" placeholder="What happened, and what did you do?"></textarea>
        <button class="btn primary learn" style="margin-top:8px">Draft and save story</button></div></div>`;
  }
  return `<div class="qa" data-q="${esc(a.id)}" data-kind="${esc(a.kind)}"><h5>${esc(a.q)}</h5>${flag}
    ${sensitive ? '' : editable
      ? `<textarea class="ans" rows="3" placeholder="Your answer">${esc(a.a)}</textarea>`
      : `<p>${esc(a.a) || '<span class="meta">Left blank</span>'}</p>`}
    <div class="row" style="justify-content:space-between;align-items:center"><span class="meta">${esc(a.source || '')}</span>${sensitive ? '' : copyBtn(a.a)}</div></div>`;
}

function answersHtml(d) {
  const editable = d.draft.status === 'review';
  return `<h2>Form answers</h2>
    <p class="meta" style="font-family:var(--ui)">Edit anything. Sensitive or voluntary self-identification questions are left for you to answer on the form; this tool never stores them.</p>
    ${d.answers.map(a => answerHtml(a, editable)).join('')}
    ${editable ? `<div class="ask"><b>Add a question from the form</b><input id="newq" placeholder="Paste the question exactly as it appears"><button class="btn primary" id="addq" style="margin-top:8px">Add question</button></div>` : ''}`;
}

function docFor(d) {
  return tab === 'cov' ? coverHtml(d) : tab === 'ans' ? answersHtml(d) : resumeHtml(d);
}

// After approval: everything needed to fill in the real form, with copy buttons. The user presses Submit.
function sheetHtml(d) {
  const n = d.approvedVersion;
  const dl = (kind, ext) => `<a class="btn" href="/api/drafts/${esc(current)}/${kind}.${ext}?v=${n}">${kind === 'cover' ? 'Cover letter' : 'Resume'} ${ext.toUpperCase()}</a>`;
  return `<div class="cards sheet">
    <div class="pane"><h4>Step 1 · Open the application page</h4>
      <p style="margin:0 0 12px">${esc(d.job.title)} at ${esc(d.job.company)}. Nothing is sent from here. You check the form and press Submit yourself.</p>
      <a class="btn primary" href="${esc(d.job.url)}" target="_blank" rel="noopener noreferrer">Open application page</a></div>
    <div class="pane"><h4>Step 2 · Attach your approved documents (v${n})</h4>
      <div class="row">${dl('resume', 'pdf')}${dl('resume', 'docx')}${dl('cover', 'pdf')}${dl('cover', 'docx')}<button class="btn copy" data-copy="${esc(d.cover.paragraphs.map(p => p.text).join('\n\n'))}">Copy cover letter text</button></div></div>
    <div class="pane"><h4>Step 3 · Your details</h4>
      <table class="facts">${d.facts.map(f => `<tr><td class="meta">${esc(f.label)}</td><td>${f.value ? esc(f.value) : `<span class="amber">${esc(f.note)}</span>`}</td><td style="text-align:right">${copyBtn(f.value)}</td></tr>`).join('')}</table></div>
    <div class="pane"><h4>Step 4 · Answers</h4>${d.answers.map(a => answerHtml(a, false)).join('')}</div>
    <div class="row"><button class="btn" id="back">Back to queue</button></div>
  </div>`;
}

function readyList(drafts) {
  if (!drafts.length) return '';
  return `<h4 class="meta" style="margin:28px 0 10px">Approved · ready for you to submit</h4><div class="cards">${drafts.map(d => `
    <div class="pane row" style="justify-content:space-between;align-items:center">
      <div><b>${esc(d.title)}</b><div class="meta">${esc(d.company)}</div></div>
      <button class="btn" data-open="${esc(d.id)}">Application sheet</button>
    </div>`).join('')}</div>`;
}

function list(drafts) {
  if (!drafts.length) {
    return `<div class="pane"><b>Nothing to review yet.</b>
      <p class="meta" style="margin:4px 0 0">Mark a job as Interested on the Shortlist and its application will appear here.</p></div>`;
  }
  return `<div class="cards">${drafts.map(d => `
    <div class="pane row" style="justify-content:space-between;align-items:center">
      <div><b>${esc(d.title)}</b><div class="meta">${esc(d.company)} · ${d.versions} version${d.versions === 1 ? '' : 's'}</div></div>
      <button class="btn primary" data-open="${esc(d.id)}">Review</button>
    </div>`).join('')}</div>`;
}

async function detail(el, ctx) {
  let d = await api(`/drafts/${current}${ver ? `?v=${ver}` : ''}`);
  if (d.draft.status === 'approved') {
    if (d.version.n !== d.approvedVersion) d = await api(`/drafts/${current}?v=${d.approvedVersion}`);
    $('#title').textContent = `Apply · ${d.job.title}, ${d.job.company}`;
    el.innerHTML = sheetHtml(d);
    $('#back').onclick = () => { current = null; ver = null; review(el, ctx); };
    return;
  }
  ver = d.version.n;
  $('#title').textContent = `Review · ${d.job.title}, ${d.job.company}`;
  const m = d.job.match;
  el.innerHTML = `<div class="rv">
    <div class="pane"><h4>Job description · ${esc(d.job.company)}</h4>
      <div style="white-space:pre-wrap">${highlighted(d.job.description, d.highlights)}</div>
      <p class="meta" style="margin-top:14px">${m ? `${m.matched.length} of ${m.matched.length + m.missing.length} keywords matched.` : ''}
        ${m && m.missing.length ? `${esc(m.missing.join(', '))} ${m.missing.length > 1 ? 'were' : 'was'} not found in your profile, so ${m.missing.length > 1 ? 'they were' : 'it was'} left out.` : ''}</p>
      <p class="meta"><a href="${esc(d.job.url)}" target="_blank" rel="noopener noreferrer">View original posting</a></p></div>
    <div class="pane">
      <div class="tabs" role="tablist"><button class="tab" role="tab" aria-selected="${tab === 'res'}" data-t="res">Resume</button><button class="tab" role="tab" aria-selected="${tab === 'cov'}" data-t="cov">Cover letter</button><button class="tab" role="tab" aria-selected="${tab === 'ans'}" data-t="ans">Form answers</button>
        <label class="sw"><input type="checkbox" id="diffsw" ${showDiff ? 'checked' : ''}> Show changes</label></div>
      ${d.version.warnings.map(w => `<p class="meta flag">${esc(w)}</p>`).join('')}
      <div class="paper ${showDiff ? 'diff' : ''}" id="doc">${docFor(d)}</div>
    </div>
    <div class="pane"><h4>Version</h4>
      <select class="ver" id="versel">${d.versions.slice().reverse().map(v => `<option value="${v.n}"${v.n === ver ? ' selected' : ''}>v${v.n} · ${esc(v.note ? `“${v.note}”` : 'first draft')}</option>`).join('')}</select>
      ${tab === 'ans' ? '' : `<h4>Download the ${tab === 'cov' ? 'cover letter' : 'resume'}</h4>
      <div class="row"><a class="btn" href="/api/drafts/${esc(current)}/${tab === 'cov' ? 'cover' : 'resume'}.pdf?v=${ver}">PDF</a><a class="btn" href="/api/drafts/${esc(current)}/${tab === 'cov' ? 'cover' : 'resume'}.docx?v=${ver}">DOCX</a>
        ${tab === 'cov' ? '<button class="btn" id="copycov">Copy text</button>' : ''}</div>`}
      ${d.version.messages.length ? `<div class="ask" style="margin:16px 0 0">${d.version.messages.map(m => `<p class="meta" style="margin:2px 0">${esc(m)}</p>`).join('')}</div>` : ''}
      ${d.draft.status === 'review' ? `
        <h4 style="margin-top:20px">Request changes</h4>
        <textarea id="note" placeholder="Tell it what to change, e.g. make the cover letter shorter"></textarea>
        <div class="filters" style="margin:8px 0 0">${['Shorter', 'More formal', 'More metrics'].map(c => `<button type="button" class="chip" data-chip="${c}">${c}</button>`).join('')}</div>
        <div class="bar"><button class="btn primary" id="approve">Approve v${ver}</button><button class="btn" id="changes">Request changes</button><button class="btn cancel" id="cancel">Cancel application</button><button class="btn" id="back">Back to queue</button></div>`
      : `<p class="meta" style="margin-top:20px">This application is <b>${esc(d.draft.status)}</b>${d.approvedVersion ? ` (v${d.approvedVersion})` : ''}.</p><div class="bar"><button class="btn" id="back">Back to queue</button></div>`}
    </div></div>`;
  $$('.tab').forEach(b => b.onclick = () => { tab = b.dataset.t; detail(el, ctx); });
  $('#diffsw').onchange = e => { showDiff = e.target.checked; $('#doc').classList.toggle('diff', showDiff); };
  $('#versel').onchange = e => { ver = +e.target.value; detail(el, ctx); };
  if ($('#copycov')) $('#copycov').onclick = async () => {
    try { await navigator.clipboard.writeText(d.cover.paragraphs.map(p => p.text).join('\n\n')); toast('Cover letter copied.'); }
    catch { toast('Could not copy. Select the text instead.'); }
  };
  $('#back').onclick = () => { current = null; ver = null; review(el, ctx); };
  if (d.draft.status !== 'review') return;
  // form answers: save on change, add questions from the real form
  $$('.qa textarea.ans').forEach(t => t.onchange = async () => {
    try { await api(`/drafts/${current}/answers/${t.closest('.qa').dataset.q}`, { method: 'PUT', json: { a: t.value } }); toast('Answer saved.'); }
    catch (e) { toast(e.message); }
  });
  $$('.qa .learn').forEach(b => b.onclick = async () => {
    const qa = b.closest('.qa');
    try {
      await api(`/drafts/${current}/answers/${qa.dataset.q}/context`, { json: { context: qa.querySelector('.ctx').value } });
      toast('Learned: saved this story. It will be reused on future applications.');
      await detail(el, ctx);
    } catch (e) { toast(e.message); }
  });
  if ($('#addq')) $('#addq').onclick = async () => {
    try { await api(`/drafts/${current}/questions`, { json: { q: $('#newq').value } }); await detail(el, ctx); }
    catch (e) { toast(e.message); }
  };
  $$('[data-chip]').forEach(c => c.onclick = () => {
    const n = $('#note');
    n.value = [n.value.trim(), `${c.dataset.chip.toLowerCase()}${tab === 'cov' ? ' cover letter' : ''}`].filter(Boolean).join('; ');
    n.focus();
  });
  $('#changes').onclick = async () => {
    const note = $('#note').value.trim();
    if (!note) { toast('Write a short note first, e.g. “make the cover letter shorter”.'); $('#note').focus(); return; }
    $('#changes').disabled = true;
    toast(`Regenerating as v${d.versions.length + 1}…`);
    try { const r = await api(`/drafts/${current}/revise`, { json: { note } }); ver = r.version; await detail(el, ctx); }
    catch (e) { toast(e.message); $('#changes').disabled = false; }
  };
  $('#approve').onclick = async () => {
    try {
      await api(`/drafts/${current}/approve`, { json: { version: ver } });
      toast(`Approved v${ver}. Your application sheet is ready.`);
      await detail(el, ctx);
      refreshSummary();
    } catch (e) { toast(e.message); }
  };
  $('#cancel').onclick = async () => {
    if (!confirm('Cancel this application? The job goes back to your shortlist.')) return;
    try { await api(`/drafts/${current}/cancel`, { json: {} }); toast('Application cancelled.'); current = null; ver = null; review(el, ctx); }
    catch (e) { toast(e.message); }
  };
}

export async function review(el, ctx) {
  if (current) {
    try { return await detail(el, ctx); } catch (e) { current = null; ver = null; toast(e.message); }
  }
  $('#title').textContent = 'Review queue';
  const { drafts } = await api('/drafts');
  el.innerHTML = list(drafts.filter(d => d.status === 'review')) + readyList(drafts.filter(d => d.status === 'approved'));
  $$('[data-open]').forEach(b => b.onclick = () => { current = b.dataset.open; ver = null; tab = 'res'; review(el, ctx); });
  refreshSummary();
}

// One copy handler for every Copy button on this page.
document.addEventListener('click', async e => {
  const b = e.target.closest('#review [data-copy]');
  if (!b) return;
  try { await navigator.clipboard.writeText(b.dataset.copy); toast('Copied.'); }
  catch { toast('Could not copy. Select the text instead.'); }
});

export const openDraft = id => { current = id; ver = null; tab = 'res'; };
