// Runs fill/learn in every frame of a tab (application forms are often in iframes).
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

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg && msg.type === 'run') {
    runInTab(msg.tabId, msg.action, msg.opts)
      .then((count) => sendResponse({ ok: true, count }))
      .catch((e) => sendResponse({ ok: false, error: String(e.message || e) }));
    return true;
  }
});

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== 'fill-page') return;
  const t = tab || (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  if (t) runInTab(t.id, 'fill').catch(() => {});
});
