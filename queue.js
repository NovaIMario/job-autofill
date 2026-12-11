import { BOARDS } from './lib/boards.js';
import { feedUrl, parseFeed, ukRoles, fromTracker, mergeRoles, passes, shortPlace } from './lib/jobs.js';

const $ = (id) => document.getElementById(id);
const TRACKER = 'https://novaimario.github.io/uk-tech-tracker/data/jobs.json';
// Pause between requests to the same host, so the boards see a polite trickle, not a burst.
const GAP = { 'api.lever.co': 1100, 'boards-api.greenhouse.io': 300, 'api.ashbyhq.com': 300 };
const DEFAULT_FILTERS = { levels: ['internship', 'graduate', 'experienced'], hideSenior: true, include: '', exclude: '', places: '', since: '', show: 'todo' };
const PAGE = 100;

let roles = [], status = {}, filters = { ...DEFAULT_FILTERS }, shown = PAGE, fetchedAt = null, failed = 0;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const daysAgo = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);

async function getJSON(url) {
  const res = await fetch(url, { credentials: 'omit' });
  if (!res.ok) throw new Error(`${res.status}`);
  return res.json();
}

// ---------- fetching ----------
async function refresh() {
  $('refresh').disabled = true;
  const found = [];
  let done = 0;
  failed = 0;
  const progress = () => { $('status').textContent = `Reading job boards… ${done} of ${BOARDS.length + 1}`; };
  progress();
  let tracker = [];
  try {
    const t = await getJSON(TRACKER);
    tracker = (t.jobs || []).map(fromTracker);
  } catch (e) { failed++; }
  done++;
  // One queue per host, run side by side.
  const byHost = {};
  for (const b of BOARDS) {
    const host = new URL(feedUrl(b[1], b[2])).host;
    (byHost[host] ||= []).push(b);
  }
  await Promise.all(Object.entries(byHost).map(async ([host, list]) => {
    for (const [company, ats, board, ukOnly] of list) {
      try {
        const json = await getJSON(feedUrl(ats, board));
        found.push(...ukRoles(parseFeed(ats, board, company, json), !!ukOnly));
      } catch (e) { failed++; }
      done++;
      progress();
      await sleep(GAP[host] || 500);
    }
  }));
  // Tracker roles first: its early-careers labels are more careful than the title check here.
  roles = mergeRoles(tracker, found);
  fetchedAt = Date.now();
  await chrome.storage.local.set({ roles, rolesFetched: { at: fetchedAt, failed } });
  $('refresh').disabled = false;
  render();
}

// ---------- filters ----------
function readFilters() {
  filters = {
    levels: [...document.querySelectorAll('[data-level]')].filter((c) => c.checked).map((c) => c.dataset.level),
    hideSenior: $('hideSenior').checked,
    include: $('include').value, exclude: $('exclude').value, places: $('places').value,
    since: $('since').value, show: $('show').value,
  };
  chrome.storage.local.set({ queueFilters: filters });
  shown = PAGE;
  render();
}

function writeFilters() {
  for (const c of document.querySelectorAll('[data-level]')) c.checked = filters.levels.includes(c.dataset.level);
  $('hideSenior').checked = filters.hideSenior;
  for (const k of ['include', 'exclude', 'places', 'since', 'show']) $(k).value = filters[k] ?? '';
}

function visible() {
  const f = { ...filters, levels: new Set(filters.levels), since: filters.since ? daysAgo(Number(filters.since)) : '' };
  return roles
    .filter((r) => passes(r, f))
    .filter((r) => {
      const s = status[r.id]?.status || 'todo';
      return filters.show === 'all' || s === filters.show;
    })
    .sort((a, b) => (b.posted || '').localeCompare(a.posted || ''));
}

// ---------- list ----------
const LEVEL = { internship: 'Internship', graduate: 'Graduate', experienced: 'Experienced' };
const STATUS = { todo: 'To do', opened: 'Opened', applied: 'Applied', skipped: 'Skipped' };

function setStatus(id, s) {
  return chrome.runtime.sendMessage({ type: 'status', id, status: s });
}

async function open(role) {
  const res = await chrome.runtime.sendMessage({ type: 'open', role });
  if (!res?.ok) alert(`Couldn't open it: ${res?.error || 'unknown error'}`);
}

function button(text, onclick, cls) {
  const b = document.createElement('button');
  b.textContent = text;
  if (cls) b.className = cls;
  b.onclick = onclick;
  return b;
}

function render() {
  const list = visible();
  const age = fetchedAt ? `Updated ${new Date(fetchedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}` : 'Not fetched yet. Press Refresh roles.';
  $('status').textContent = `${roles.length.toLocaleString()} UK roles. ${age}${failed ? ` · ${failed} board${failed === 1 ? '' : 's'} didn't answer` : ''}`;
  const applied = Object.values(status).filter((s) => s.status === 'applied').length;
  $('count').textContent = `${list.length.toLocaleString()} match${list.length === 1 ? '' : 'es'} · ${applied} applied`;
  const tbody = $('rows');
  tbody.replaceChildren();
  if (!list.length) {
    const td = tbody.insertRow().insertCell();
    td.colSpan = 5;
    td.className = 'muted';
    td.textContent = roles.length ? 'Nothing matches these filters.' : 'No roles yet. Press Refresh roles to read the job boards (takes about a minute).';
  }
  for (const r of list.slice(0, shown)) {
    const s = status[r.id]?.status || 'todo';
    const tr = tbody.insertRow();
    if (s === 'applied' || s === 'skipped') tr.className = 'done';
    const t = tr.insertCell();
    t.className = 't';
    const a = document.createElement('a');
    a.href = r.url; a.target = '_blank'; a.rel = 'noopener'; a.textContent = r.title;
    const sm = document.createElement('small');
    sm.textContent = `${r.company} · ${shortPlace(r.location) || 'UK'}`;
    t.append(a, sm);
    const l = tr.insertCell();
    const chip = document.createElement('span');
    chip.className = `lvl ${r.level}`; chip.textContent = LEVEL[r.level] || r.level;
    l.append(chip);
    const p = tr.insertCell();
    p.className = 'st'; p.textContent = r.posted || '';
    const st = tr.insertCell();
    st.className = `st ${s}`; st.textContent = STATUS[s];
    const act = tr.insertCell();
    act.className = 'act';
    act.append(button(s === 'todo' ? 'Open & fill' : 'Open again', () => open(r), s === 'todo' ? 'primary' : ''));
    if (s !== 'applied') act.append(button('Applied', () => setStatus(r.id, 'applied')));
    if (s === 'todo' || s === 'opened') act.append(button('Skip', () => setStatus(r.id, 'skipped')));
    else act.append(button('Undo', () => setStatus(r.id, 'todo')));
  }
  $('more').hidden = list.length <= shown;
  $('openNext').disabled = !list.some((r) => !status[r.id] || status[r.id].status === 'todo');
}

// ---------- wiring ----------
$('refresh').onclick = refresh;
$('more').onclick = () => { shown += PAGE; render(); };
let opening = false;
$('openNext').onclick = async () => {
  if (opening) return;
  opening = true;
  $('openNext').disabled = true;
  try {
    for (const r of visible().filter((x) => (status[x.id]?.status || 'todo') === 'todo').slice(0, 5)) await open(r);
  } finally { opening = false; render(); }
};
for (const el of document.querySelectorAll('input,select')) el.addEventListener(el.type === 'text' ? 'input' : 'change', readFilters);

chrome.storage.onChanged.addListener((ch, area) => {
  if (area !== 'local') return;
  if (ch.applyStatus) { status = ch.applyStatus.newValue || {}; render(); }
});

(async () => {
  const s = await chrome.storage.local.get(['roles', 'rolesFetched', 'applyStatus', 'queueFilters']);
  roles = s.roles || [];
  status = s.applyStatus || {};
  filters = { ...DEFAULT_FILTERS, ...(s.queueFilters || {}) };
  fetchedAt = s.rolesFetched?.at || null;
  failed = s.rolesFetched?.failed || 0;
  writeFilters();
  render();
  // Read the boards on first use, or when the list is more than 12 hours old.
  if (!fetchedAt || Date.now() - fetchedAt > 12 * 36e5) refresh();
})();
