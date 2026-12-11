const $ = (id) => document.getElementById(id);
const DEFAULTS = { autoFill: true, learn: true };

async function refresh() {
  const { answers = {}, settings = {}, resume } = await chrome.storage.local.get(['answers', 'settings', 'resume']);
  const s = { ...DEFAULTS, ...settings };
  const n = Object.keys(answers).filter((k) => !k.startsWith('@')).length;
  $('stat').textContent = `${n} remembered answer${n === 1 ? '' : 's'} · résumé ${resume ? '✓' : 'not set'}`;
  $('autoFill').checked = s.autoFill;
  $('learnToggle').checked = s.learn;
}

async function run(action, opts) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  $('msg').textContent = 'Working…';
  const res = await chrome.runtime.sendMessage({ type: 'run', tabId: tab.id, action, opts });
  if (!res || !res.ok) { $('msg').textContent = "Can't run on this page."; return; }
  if (action === 'review') { $('msg').textContent = res.count ? 'Review panel opened on the page.' : 'No application form found on this page.'; return; }
  $('msg').textContent = action === 'fill'
    ? (res.count ? `Filled ${res.count} field${res.count === 1 ? '' : 's'}. Review before submitting.` : 'Nothing to fill (no matching saved answers, or fields already filled).')
    : `Remembered ${res.count} field${res.count === 1 ? '' : 's'}.`;
  refresh();
}

async function setSetting(key, value) {
  const { settings = {} } = await chrome.storage.local.get('settings');
  await chrome.storage.local.set({ settings: { ...DEFAULTS, ...settings, [key]: value } });
}

$('fill').onclick = () => run('fill', {});
$('overwrite').onclick = () => run('fill', { overwrite: true });
$('learn').onclick = () => run('learn', {});
$('autoFill').onchange = (e) => setSetting('autoFill', e.target.checked);
$('learnToggle').onchange = (e) => setSetting('learn', e.target.checked);
$('review').onclick = () => run('review', {});
$('queue').onclick = () => { chrome.tabs.create({ url: chrome.runtime.getURL('queue.html') }); window.close(); };
$('manage').onclick = () => chrome.runtime.openOptionsPage();
refresh();
