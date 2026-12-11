import { MODELS, DEFAULT_MODEL, money } from './lib/draft.js';
const $ = (id) => document.getElementById(id);

const PROFILE = [
  ['first_name', 'First name'], ['last_name', 'Last name'], ['full_name', 'Full name'],
  ['preferred_name', 'Preferred name'], ['email', 'Email'], ['phone', 'Phone'],
  ['linkedin', 'LinkedIn URL'], ['github', 'GitHub URL'], ['portfolio', 'Website / portfolio'],
  ['address', 'Street address'], ['city', 'City'], ['postcode', 'Postcode / ZIP'],
  ['country', 'Country'], ['location', 'Location (e.g. London, UK)'], ['current_company', 'Current company'],
  ['current_title', 'Current job title'], ['university', 'University'], ['degree', 'Degree'], ['pronouns', 'Pronouns'],
];

let answers = {};

async function load() {
  ({ answers = {} } = await chrome.storage.local.get('answers'));
  renderProfile();
  renderRows();
  const { resume } = await chrome.storage.local.get('resume');
  $('resumeName').textContent = resume ? `${resume.name} (${Math.round(resume.size / 1024)} KB)` : 'No file saved';
}

function renderProfile() {
  const box = $('profile');
  box.replaceChildren();
  for (const [id, label] of PROFILE) {
    const l = document.createElement('label');
    l.textContent = label;
    const i = document.createElement('input');
    i.type = 'text';
    i.dataset.id = id;
    i.value = answers['@' + id]?.value || '';
    l.appendChild(i);
    box.appendChild(l);
  }
}

function renderRows() {
  const q = $('search').value.trim().toLowerCase();
  const entries = Object.entries(answers)
    .filter(([k]) => !k.startsWith('@'))
    .sort((a, b) => (b[1].updated || 0) - (a[1].updated || 0));
  $('count').textContent = `(${entries.length})`;
  const tbody = $('rows');
  tbody.replaceChildren();
  const shown = entries.filter(([k, v]) => !q || (v.label || k).toLowerCase().includes(q) || String(v.value).toLowerCase().includes(q));
  if (!shown.length) {
    const tr = tbody.insertRow();
    const td = tr.insertCell();
    td.colSpan = 3;
    td.className = 'muted';
    td.textContent = entries.length ? 'No matches.' : 'Nothing learned yet. Fill in a job application and your answers will appear here.';
    return;
  }
  for (const [key, v] of shown) {
    const tr = tbody.insertRow();
    const tq = tr.insertCell();
    tq.className = 'q';
    tq.textContent = v.label || key;
    const meta = document.createElement('small');
    meta.textContent = `${v.kind || 'text'} · ${v.site || ''} · ${v.updated ? new Date(v.updated).toLocaleDateString() : ''}`;
    tq.appendChild(meta);

    const ta = tr.insertCell();
    let input;
    if (typeof v.value === 'boolean') {
      input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = v.value;
      input.onchange = () => save(key, input.checked);
    } else {
      input = document.createElement('textarea');
      input.value = v.value;
      input.rows = Math.min(6, Math.max(1, Math.ceil(String(v.value).length / 60)));
      input.onchange = () => save(key, input.value);
    }
    ta.appendChild(input);

    const tdel = tr.insertCell();
    tdel.className = 'act';
    const del = document.createElement('button');
    del.className = 'danger';
    del.textContent = 'Delete';
    del.onclick = async () => {
      const cur = (await chrome.storage.local.get('answers')).answers || {};
      delete cur[key];
      await chrome.storage.local.set({ answers: cur });
    };
    tdel.appendChild(del);
  }
}

async function save(key, value) {
  const cur = (await chrome.storage.local.get('answers')).answers || {};
  cur[key] = { ...(cur[key] || { label: key, kind: 'text' }), value, updated: Date.now() };
  await chrome.storage.local.set({ answers: cur });
}

$('saveProfile').onclick = async () => {
  const cur = (await chrome.storage.local.get('answers')).answers || {};
  for (const i of document.querySelectorAll('#profile input')) {
    const k = '@' + i.dataset.id;
    const v = i.value.trim();
    if (v) cur[k] = { label: i.dataset.id, value: v, kind: 'text', site: 'profile', updated: Date.now() };
    else delete cur[k];
  }
  await chrome.storage.local.set({ answers: cur });
  $('saved').textContent = 'Saved ✓';
  setTimeout(() => ($('saved').textContent = ''), 2000);
};

$('resumeFile').onchange = (e) => {
  const f = e.target.files[0];
  if (!f) return;
  const r = new FileReader();
  r.onload = async () => {
    await chrome.storage.local.set({ resume: { name: f.name, type: f.type, size: f.size, data: r.result } });
    load();
  };
  r.readAsDataURL(f);
};
$('resumeClear').onclick = async () => { await chrome.storage.local.remove('resume'); load(); };

$('search').oninput = renderRows;

$('export').onclick = async () => {
  const { answers = {}, settings = {} } = await chrome.storage.local.get(['answers', 'settings']);
  const blob = new Blob([JSON.stringify({ answers, settings }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `job-autofill-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
};

$('import').onchange = async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    const cur = (await chrome.storage.local.get('answers')).answers || {};
    await chrome.storage.local.set({ answers: { ...cur, ...(data.answers || {}) } });
  } catch (err) {
    alert('That file is not a Job Autofill export.');
  }
  e.target.value = '';
};

$('clearAll').onclick = async () => {
  if (confirm('Delete all learned answers and profile values? Your résumé stays.')) await chrome.storage.local.set({ answers: {} });
};

chrome.storage.onChanged.addListener((ch) => {
  if (ch.answers) { answers = ch.answers.newValue || {}; renderRows(); if (!document.activeElement?.closest('#profile')) renderProfile(); }
});

load();

// ---------- Gemini ----------
for (const [id, m] of Object.entries(MODELS)) $('geminiModel').append(new Option(m.label + (id === DEFAULT_MODEL ? ' (recommended)' : ''), id));

async function loadGemini() {
  const { gemini = {}, aboutMe = '', geminiSpend } = await chrome.storage.local.get(['gemini', 'aboutMe', 'geminiSpend']);
  $('geminiKey').value = gemini.key || '';
  $('geminiModel').value = MODELS[gemini.model] ? gemini.model : DEFAULT_MODEL;
  $('geminiSpelling').value = gemini.spelling || 'british';
  $('aboutMe').value = aboutMe;
  $('spend').textContent = geminiSpend?.count
    ? `${geminiSpend.count} draft${geminiSpend.count === 1 ? '' : 's'} so far, about ${money(geminiSpend.total)} at paid rates.`
    : 'No drafts made yet.';
}

$('saveGemini').onclick = async () => {
  await chrome.storage.local.set({
    gemini: { key: $('geminiKey').value.trim(), model: $('geminiModel').value, spelling: $('geminiSpelling').value },
    aboutMe: $('aboutMe').value,
  });
  $('geminiSaved').textContent = 'Saved ✓';
  setTimeout(() => ($('geminiSaved').textContent = ''), 2000);
};
chrome.storage.onChanged.addListener((ch) => { if (ch.geminiSpend) loadGemini(); });
loadGemini();
