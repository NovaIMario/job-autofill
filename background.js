// Runs fill/learn/review in every frame of a tab (application forms are often in iframes), remembers
// which queued role each tab was opened for, and makes Gemini drafts when the person asks for one.
import { draft, buildPrompt, estimateCost, DEFAULT_MODEL, MODELS } from './lib/draft.js';
import { applyUrl, roleForUrl } from './lib/jobs.js';

async function runInTab(tabId, action, opts = {}) {
  try {
    await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ['content.js'] });
  } catch (e) { /* some frames (chrome://, web store) can't be scripted */ }
  const results = await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    func: (action, opts) => (window.__jobAutofill ? window.__jobAutofill[action](opts) : 0),
    args: [action, opts],
  });
  return results.reduce((sum, r) => sum + (Number(r.result) || 0), 0);
}

// ---------- which role is this tab for? ----------
// Kept in session storage so it survives the service worker sleeping, and is gone when the browser closes.
async function tabRoles() { return (await chrome.storage.session.get('tabRoles')).tabRoles || {}; }

async function roleForTab(tab) {
  if (!tab) return null;
  const byTab = (await tabRoles())[tab.id];
  if (byTab) return byTab;
  // Not opened from the queue: match the page against the saved roles (e.g. a link followed by hand).
  const { roles = [] } = await chrome.storage.local.get('roles');
  return roleForUrl(roles, tab.url);
}

async function setStatus(id, status) {
  const { applyStatus = {} } = await chrome.storage.local.get('applyStatus');
  if (applyStatus[id]?.status === 'applied' && status === 'opened') return;
  applyStatus[id] = { status, at: Date.now() };
  await chrome.storage.local.set({ applyStatus });
}

async function openRole(role) {
  // Record the tab's role before the page loads, so its first question ("which role am I?") has an answer.
  const tab = await chrome.tabs.create({ url: 'about:blank', active: false });
  const map = await tabRoles();
  map[tab.id] = { id: role.id, company: role.company, title: role.title, url: role.url };
  await chrome.storage.session.set({ tabRoles: map });
  await chrome.tabs.update(tab.id, { url: applyUrl(role) });
  await setStatus(role.id, 'opened');
  return tab.id;
}

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const map = await tabRoles();
  if (map[tabId]) { delete map[tabId]; await chrome.storage.session.set({ tabRoles: map }); }
});

// ---------- drafting ----------
const inFlight = new Set(); // one draft per question per tab at a time, whatever the page does

async function profileText() {
  const { answers = {}, aboutMe = '' } = await chrome.storage.local.get(['answers', 'aboutMe']);
  const basics = Object.entries(answers)
    .filter(([k, v]) => k.startsWith('@') && typeof v.value === 'string' && !/^@(email|phone|address|postcode)$/.test(k))
    .map(([k, v]) => `${k.slice(1).replace(/_/g, ' ')}: ${v.value}`);
  return [basics.join('\n'), aboutMe.trim()].filter(Boolean).join('\n\n');
}

async function pageText(tabId) {
  try {
    const [r] = await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, func: () => (document.body?.innerText || '').slice(0, 20000) });
    return r?.result || '';
  } catch (e) { return ''; }
}

async function geminiSettings() {
  const { gemini = {} } = await chrome.storage.local.get('gemini');
  return { key: gemini.key || '', model: MODELS[gemini.model] ? gemini.model : DEFAULT_MODEL, spelling: gemini.spelling || 'british' };
}

async function makeDraft(tab, { question, maxChars }) {
  const k = `${tab.id}|${question}`;
  if (inFlight.has(k)) throw new Error('Already drafting this one.');
  inFlight.add(k);
  try {
    const [role, settings, profile, jobText] = await Promise.all([roleForTab(tab), geminiSettings(), profileText(), pageText(tab.id)]);
    if (!profile) throw new Error('Add something about yourself in the extension\'s options first (Profile, and "About you for written answers"), so the draft has facts to use.');
    const prompt = buildPrompt({ question, company: role?.company, title: role?.title || tab.title, jobText, profile, maxChars, spelling: settings.spelling });
    const res = await draft({ key: settings.key, model: settings.model, prompt });
    const { geminiSpend = { total: 0, count: 0 } } = await chrome.storage.local.get('geminiSpend');
    await chrome.storage.local.set({ geminiSpend: { total: geminiSpend.total + res.cost, count: geminiSpend.count + 1 } });
    return res;
  } finally {
    inFlight.delete(k);
  }
}

// ---------- messages ----------
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const reply = (p) => p.then((v) => sendResponse({ ok: true, ...v }), (e) => sendResponse({ ok: false, error: String(e?.message || e) }));
  if (!msg) return;
  if (msg.type === 'run') { reply(runInTab(msg.tabId, msg.action, msg.opts).then((count) => ({ count }))); return true; }
  if (msg.type === 'open') { reply(openRole(msg.role).then((tabId) => ({ tabId }))); return true; }
  if (msg.type === 'status') { reply(setStatus(msg.id, msg.status).then(() => ({}))); return true; }
  if (msg.type === 'role') {
    reply((async () => {
      const [role, settings, profile] = await Promise.all([roleForTab(sender.tab), geminiSettings(), profileText()]);
      const chars = 2500 + profile.length + 9000;
      return { role, hasKey: !!settings.key, hasProfile: !!profile, estimate: estimateCost(chars, settings.model), model: MODELS[settings.model].label };
    })());
    return true;
  }
  if (msg.type === 'draft') { reply(makeDraft(sender.tab, msg)); return true; }
  if (msg.type === 'submitted') {
    reply((async () => {
      const role = await roleForTab(sender.tab);
      if (role) await setStatus(role.id, 'applied');
      return { role };
    })());
    return true;
  }
});

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== 'fill-page') return;
  const t = tab || (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  if (t) runInTab(t.id, 'fill').catch(() => {});
});
