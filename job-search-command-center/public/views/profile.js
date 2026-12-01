import { $, esc, toast, api } from '../lib.js';

const lines = v => String(v || '').split('\n').map(s => s.trim()).filter(Boolean);

function uploadCard() {
  return `<div class="pane drop" id="drop">
    <h4>Step 1 · Upload your resume once</h4>
    <p style="margin:0 0 14px">PDF or DOCX. Your file is read, turned into a profile you can correct, and then discarded. Only the profile is kept.</p>
    <input type="file" id="file" accept=".pdf,.docx" hidden>
    <button class="btn primary" id="pick">Choose resume</button>
    <button class="btn" id="sample">Use the sample resume</button>
    <p class="meta" style="margin:12px 0 0" id="upmsg">Drag a file here, or choose one.</p>
  </div>`;
}

function expCard(e, i) {
  const bad = (e.flags || []).length;
  return `<div class="pane exp" data-i="${i}">
    <h4>Role ${i + 1}${bad ? ` · <span class="amber">check ${esc(e.flags.join(' and '))}</span>` : ''}</h4>
    <div class="grid2">
      <label>Title<input data-f="title" value="${esc(e.title)}"></label>
      <label>Company<input data-f="company" value="${esc(e.company)}"></label>
      <label>Start<input data-f="start" value="${esc(e.start)}"></label>
      <label>End<input data-f="end" value="${esc(e.end)}"></label>
    </div>
    <label>Bullets (one per line)<textarea data-f="bullets" rows="4">${esc((e.bullets || []).join('\n'))}</textarea></label>
    <button class="btn rm" type="button">Remove role</button>
  </div>`;
}

function form(p) {
  return `
    ${(p.checks || []).length ? `<div class="pane checks"><h4>Please check</h4>${p.checks.map(c => `<p class="meta" style="margin:2px 0"><span class="amber">•</span> ${esc(c.note)}</p>`).join('')}</div>` : ''}
    <div class="pane"><h4>${p.source ? `Parsed from ${esc(p.source)}. ` : ''}Check and correct anything below.</h4>
      <div class="grid2">
        <label>Name<input id="f-name" value="${esc(p.name)}"></label>
        <label>Email<input id="f-email" value="${esc(p.email)}"></label>
        <label>Phone<input id="f-phone" value="${esc(p.phone)}"></label>
        <label>Location<input id="f-location" value="${esc(p.location)}"></label>
      </div>
      <label>Summary<textarea id="f-summary" rows="3">${esc(p.summary)}</textarea></label>
      <label>Skills (comma separated)<input id="f-skills" value="${esc((p.skills || []).join(', '))}"></label>
      <label>Education (one per line)<textarea id="f-education" rows="2">${esc((p.education || []).join('\n'))}</textarea></label>
    </div>
    <div id="exps">${(p.experience || []).map(expCard).join('')}</div>
    <div class="row">
      <button class="btn" id="addrole">Add role</button>
      <button class="btn primary" id="saveprof">Save profile</button>
      <button class="btn" id="replace">Replace resume</button>
      <button class="btn cancel" id="wipe">Delete all my data</button>
    </div>`;
}

function readForm() {
  return {
    name: $('#f-name').value, email: $('#f-email').value, phone: $('#f-phone').value, location: $('#f-location').value,
    summary: $('#f-summary').value, skills: $('#f-skills').value.split(',').map(s => s.trim()).filter(Boolean),
    education: lines($('#f-education').value),
    experience: [...document.querySelectorAll('.exp')].map(c => {
      const g = f => c.querySelector(`[data-f=${f}]`).value;
      return { title: g('title'), company: g('company'), start: g('start'), end: g('end'), bullets: lines(g('bullets')) };
    }),
  };
}

export async function profile(el, { go } = {}) {
  const { profile: p } = await api('/profile');
  if (!p) {
    el.innerHTML = `<div class="cards">${uploadCard()}</div>`;
    bindUpload(el, go);
    return;
  }
  el.innerHTML = `<div class="cards">${form(p)}</div>`;
  $('#saveprof').onclick = async () => {
    try { await api('/profile', { method: 'PUT', json: readForm() }); toast('Profile saved.'); profile(el, { go }); }
    catch (e) { toast(e.message); }
  };
  $('#addrole').onclick = () => {
    $('#exps').insertAdjacentHTML('beforeend', expCard({ title: '', company: '', start: '', end: '', bullets: [], flags: [] }, document.querySelectorAll('.exp').length));
  };
  el.onclick = e => { if (e.target.classList.contains('rm')) e.target.closest('.exp').remove(); };
  $('#replace').onclick = () => { el.innerHTML = `<div class="cards">${uploadCard()}</div>`; bindUpload(el, go); };
  $('#wipe').onclick = async () => {
    if (!confirm('Delete your profile, jobs, applications and everything learned? This cannot be undone.')) return;
    await api('/data', { method: 'DELETE' });
    toast('All data deleted.');
    profile(el, { go });
  };
}

function bindUpload(el, go) {
  const send = async file => {
    $('#upmsg').textContent = 'Reading your resume…';
    try {
      const fd = new FormData();
      fd.append('resume', file);
      const r = await fetch('/api/profile/upload', { method: 'POST', body: fd });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      toast('Resume parsed. Please check the details.');
      profile(el, { go });
    } catch (e) { $('#upmsg').textContent = e.message; }
  };
  $('#pick').onclick = () => $('#file').click();
  $('#file').onchange = e => e.target.files[0] && send(e.target.files[0]);
  $('#sample').onclick = async () => { await api('/profile/sample', { method: 'POST' }); toast('Sample resume loaded.'); profile(el, { go }); };
  const drop = $('#drop');
  drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); e.dataTransfer.files[0] && send(e.dataTransfer.files[0]); };
}
