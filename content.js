// Job Autofill: learns answers from application forms and fills them back in.
(() => {
  if (window.__jobAutofill) return;

  const DEFAULT_SETTINGS = { autoFill: true, learn: true };
  const state = { answers: {}, settings: { ...DEFAULT_SETTINGS }, loaded: false };
  let filling = false;

  // ---------- text helpers ----------
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const norm = (s) =>
    clean(s)
      .toLowerCase()
      .replace(/\(\s*(required|optional)\s*\)|\b(required|optional)\b/g, ' ')
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 200);
  const STOP = new Set('a an the you your do does did are is was were of to in on for what which please if any this that at with have has be will would can could i we our us my me job role position opportunity it as or and by from'.split(' '));
  // uppercase US / U.S. / USA is the country; lowercase "us" is filler
  const tokens = (s) => new Set(norm(String(s || '').replace(/\bU\.?S\.?A?(?![A-Za-z])/g, ' usa ')).split(' ').filter((w) => w && !STOP.has(w)));
  const dice = (a, b) => {
    if (!a.size || !b.size) return 0;
    let n = 0;
    for (const w of a) if (b.has(w)) n++;
    return (2 * n) / (a.size + b.size);
  };
  const subset = (a, b) => a.size > 0 && [...a].every((w) => b.has(w));

  const SENSITIVE = /password|passcode|card ?number|credit card|cvv|cvc|security code|social security|\bssn\b|national insurance|\bnino\b|bank account|sort code|routing number/;
  const SKIP_TYPES = new Set(['hidden', 'password', 'submit', 'button', 'reset', 'image', 'search', 'file', 'range', 'color']);
  const JOB_HOSTS = /greenhouse\.io|lever\.co|myworkdayjobs|workday|ashbyhq|smartrecruiters|workable|icims|jobvite|bamboohr|teamtailor|recruitee|personio|breezy\.hr|jazzhr|applytojob|successfactors|taleo|oraclecloud|rippling|gem\.com|dover\.com|pinpointhq|hirebridge|eightfold|avature|beamery|welcometothejungle|wellfound|otta\.com|join\.com|comeet|hibob|tal\.net|cezannehr|hirehive/i;
  const JOB_PATH = /apply|application|career|jobs?\b|vacanc|position|opening|recruit|candidate/i;

  // Questions written for one employer ("Why Acme?", cover letters). A saved answer from another
  // application would name the wrong company, so these are never auto-filled; the review panel offers
  // a Gemini draft instead. Same pattern as lib/draft.js OPEN_QUESTION (a test keeps them equal).
  const OPEN_QUESTION = /\bwhy\b|\bmotivat|cover letter|covering letter|\binterest(s|ed)? (you )?in\b|what (excites|attracts|appeals|draws)|tell us (about|why)|what makes you|personal statement|\bin (\d+|a few|under \d+) words\b/i;
  const DRAFTABLE = new RegExp(`${OPEN_QUESTION.source}|\\bdescribe\\b|\\bexplain\\b|\\btell us\\b|\\bexample of\\b|\\bproject\\b|anything else|additional information`, 'i');

  const NEVER_HOSTS = /(^|\.)(youtube|youtu|google|bing|duckduckgo|facebook|instagram|twitter|x|reddit|tiktok|netflix|twitch|spotify|amazon|ebay|wikipedia|whatsapp|discord|chatgpt|claude)\.[a-z.]+$/i;
  // URL looks like it could be an application (cheap check, used before the form renders)
  const maybeJobPage = () => !NEVER_HOSTS.test(location.hostname) &&
    (JOB_HOSTS.test(location.hostname) || JOB_PATH.test(location.pathname));
  // ...and actually has an application-sized form on it
  const isJobPage = () => {
    if (!maybeJobPage()) return false;
    if (JOB_HOSTS.test(location.hostname)) return true;
    let n = 0;
    for (const el of document.querySelectorAll('input,select,textarea')) if (isFillable(el) && ++n >= 3) return true;
    return false;
  };

  // ---------- label discovery ----------
  const textOf = (el) => clean(el.innerText || el.textContent);
  const CONTROL_SEL = 'input,select,textarea,button,option';

  function textWithoutControls(node) {
    const c = node.cloneNode(true);
    c.querySelectorAll(CONTROL_SEL).forEach((x) => x.remove());
    return clean(c.textContent);
  }

  function nearbyText(el) {
    let node = el;
    for (let depth = 0; depth < 5 && node && node.parentElement; depth++) {
      let sib = node.previousElementSibling;
      while (sib) {
        if (!sib.matches(CONTROL_SEL)) {
          const t = sib.querySelector('input,select,textarea') ? '' : textOf(sib);
          if (t && t.length <= 300) return t;
          if (t) return '';
        }
        sib = sib.previousElementSibling;
      }
      node = node.parentElement;
      if (node.matches('form,body')) break;
    }
    return '';
  }

  function attrText(el) {
    return clean(
      [el.getAttribute('name'), el.id]
        .filter(Boolean)
        .join(' ')
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .replace(/[\[\]_\-.]+/g, ' ')
    );
  }

  function labelFor(el) {
    const ids = el.getAttribute('aria-labelledby');
    if (ids) {
      const t = ids.split(/\s+/).map((id) => document.getElementById(id)).filter(Boolean).map(textWithoutControls).join(' ');
      if (clean(t)) return t;
    }
    if (el.labels && el.labels.length) {
      const t = [...el.labels].map(textWithoutControls).join(' ');
      if (clean(t)) return t;
    }
    const aria = el.getAttribute('aria-label');
    if (clean(aria)) return aria;
    const near = nearbyText(el);
    if (near) return near;
    return el.getAttribute('placeholder') || el.getAttribute('title') || attrText(el);
  }

  function optionLabel(el) {
    if (el.labels && el.labels.length) {
      const t = [...el.labels].map(textWithoutControls).join(' ');
      if (clean(t)) return clean(t);
    }
    if (clean(el.getAttribute('aria-label'))) return clean(el.getAttribute('aria-label'));
    const next = el.nextSibling && clean(el.nextSibling.textContent);
    if (next && next.length < 120) return next;
    const p = el.parentElement;
    if (p && p.querySelectorAll('input').length === 1) {
      const t = textWithoutControls(p);
      if (t && t.length < 120) return t;
    }
    return clean(el.value);
  }

  function groupMembers(el) {
    if (!el.name) return [el];
    const root = el.form || el.getRootNode();
    return [...root.querySelectorAll(`input[type="${el.type}"]`)].filter((r) => r.name === el.name);
  }

  function commonAncestor(els) {
    let a = els[0].parentElement;
    while (a && !els.every((e) => a.contains(e))) a = a.parentElement;
    return a;
  }

  function groupQuestion(el) {
    const fs = el.closest('fieldset');
    if (fs) {
      const lg = fs.querySelector('legend');
      if (lg && clean(lg.textContent)) return lg.textContent;
    }
    const rg = el.closest('[role=radiogroup],[role=group]');
    if (rg) {
      const t = rg.getAttribute('aria-label') ||
        (rg.getAttribute('aria-labelledby') || '').split(/\s+/).map((id) => document.getElementById(id)).filter(Boolean).map(textOf).join(' ');
      if (clean(t)) return t;
    }
    const members = groupMembers(el);
    const container = members.length > 1 ? commonAncestor(members) : el.parentElement;
    if (container) {
      const t = nearbyText(container);
      if (t) return t;
    }
    return attrText(el);
  }

  // ---------- describe a field ----------
  function kindOf(el) {
    if (el.tagName === 'SELECT') return 'select';
    if (el.tagName === 'TEXTAREA') return 'textarea';
    const t = (el.type || 'text').toLowerCase();
    if (t === 'radio' || t === 'checkbox') return t;
    return 'text';
  }

  function describe(el) {
    const kind = kindOf(el);
    let label;
    if (kind === 'radio') label = groupQuestion(el);
    else if (kind === 'checkbox') {
      const members = groupMembers(el);
      label = members.length > 1 ? `${groupQuestion(el)} :: ${optionLabel(el)}` : optionLabel(el) || labelFor(el);
    } else label = labelFor(el);
    label = clean(label).slice(0, 300);
    return { kind, label, key: norm(label) };
  }

  const AUTOCOMPLETE = {
    'given-name': 'first_name', 'family-name': 'last_name', name: 'full_name', email: 'email', tel: 'phone',
    'tel-national': 'phone', 'address-line1': 'address', 'street-address': 'address', 'address-level2': 'city',
    'postal-code': 'postcode', country: 'country', 'country-name': 'country', organization: 'current_company',
    'organization-title': 'current_title', url: 'portfolio', nickname: 'preferred_name',
  };
  const CANON = [
    ['first_name', /\b(first|given|fore) ?name\b|\bfname\b|firstname/],
    ['last_name', /\b(last|family|sur) ?name\b|\blname\b|lastname|surname/],
    ['preferred_name', /\b(preferred|nick) ?name\b/],
    ['full_name', /^(your )?(full |legal )?name$|\bfull ?name\b|\blegal name\b/],
    ['email', /\be ?mail\b|email/],
    ['phone', /\bphone\b|\bmobile\b|\btelephone\b|\bcell\b/],
    ['linkedin', /linked ?in/],
    ['github', /git ?hub/],
    ['twitter', /\btwitter\b/],
    ['portfolio', /\bportfolio\b|\bpersonal (web ?)?site\b|\bwebsite\b|\bblog\b/],
    ['address', /\b(street |home |postal )?address( line)?( 1)?\b/],
    ['city', /\bcity\b|\btown\b/],
    ['postcode', /\bpost ?code\b|\bzip\b|\bpostal code\b/],
    ['country', /\bcountry\b/],
    ['location', /\blocation\b|\bwhere are you (based|located)\b/],
    ['current_company', /\bcurrent (company|employer)\b|^(company|employer)$/],
    ['current_title', /\bcurrent (job )?(title|role|position)\b|^(job )?title$/],
    ['university', /\buniversity\b|\bschool\b|\bcollege\b|\binstitution\b/],
    ['degree', /\bdegree\b/],
    ['pronouns', /\bpronouns?\b/],
  ];

  function canonicalOf(el, desc) {
    if (desc.kind === 'radio' || desc.kind === 'checkbox') return null;
    const ac = (el.getAttribute('autocomplete') || '').toLowerCase().split(/\s+/).pop();
    if (AUTOCOMPLETE[ac]) return AUTOCOMPLETE[ac];
    if (el.type === 'email') return 'email';
    if (el.type === 'tel') return 'phone';
    for (const text of [desc.key, norm(attrText(el))]) {
      if (!text || text.split(' ').length > 6) continue;
      for (const [id, re] of CANON) if (re.test(text)) return id;
    }
    return null;
  }

  // ---------- eligibility ----------
  function isVisible(el) {
    if (el.getClientRects().length === 0) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none';
  }

  function isFillable(el) {
    if (!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement)) return false;
    if (el.disabled || el.readOnly) return false;
    const type = (el.type || '').toLowerCase();
    if (el instanceof HTMLInputElement && SKIP_TYPES.has(type)) return false;
    // never touch site search bars
    if (el.closest('[role=search]') || el.getAttribute('role') === 'searchbox' ||
        /search|query|^q$/i.test(`${el.name || ''} ${el.id || ''}`.trim())) return false;
    if (type === 'radio' || type === 'checkbox') {
      // custom-styled radios are often visually hidden; accept if their label shows
      return isVisible(el) || [...(el.labels || [])].some(isVisible) || isVisible(el.parentElement);
    }
    return isVisible(el);
  }

  // ---------- storage ----------
  async function loadState() {
    const s = await chrome.storage.local.get(['answers', 'settings']);
    state.answers = s.answers || {};
    state.settings = { ...DEFAULT_SETTINGS, ...(s.settings || {}) };
    state.loaded = true;
  }

  chrome.storage.onChanged.addListener((ch, area) => {
    if (area !== 'local') return;
    if (ch.answers) state.answers = ch.answers.newValue || {};
    if (ch.settings) state.settings = { ...DEFAULT_SETTINGS, ...(ch.settings.newValue || {}) };
  });

  let pending = {};
  let flushTimer = null;
  function remember(key, entry) {
    state.answers[key] = entry;
    pending[key] = entry;
    clearTimeout(flushTimer);
    flushTimer = setTimeout(flush, 300);
  }
  async function flush() {
    const batch = pending;
    pending = {};
    if (!Object.keys(batch).length) return;
    try {
      const { answers = {} } = await chrome.storage.local.get('answers');
      Object.assign(answers, batch);
      await chrome.storage.local.set({ answers });
    } catch (e) {
      /* extension reloaded; ignore */
    }
  }

  // ---------- learning ----------
  function valueOf(el, kind) {
    if (kind === 'checkbox') return el.checked;
    if (kind === 'radio') return el.checked ? optionLabel(el) : null;
    if (kind === 'select') {
      const o = el.selectedOptions[0];
      if (!o || el.value === '') return null;
      return clean(o.text) || el.value;
    }
    const v = el.value.trim();
    return v ? v.slice(0, 20000) : null;
  }

  function record(el) {
    if (!isFillable(el)) return false;
    const desc = describe(el);
    if (!desc.key || SENSITIVE.test(desc.key) || SENSITIVE.test(norm(attrText(el)))) return false;
    const value = valueOf(el, desc.kind);
    if (value === null || value === undefined) return false;
    const entry = { label: desc.label, value, kind: desc.kind, site: location.hostname, updated: Date.now() };
    remember(desc.key, entry);
    const canon = canonicalOf(el, desc);
    if (canon && typeof value === 'string') remember('@' + canon, { ...entry, label: canon });
    return true;
  }

  function learnPage() {
    let n = 0;
    document.querySelectorAll('input,select,textarea').forEach((el) => {
      const k = kindOf(el);
      if ((k === 'radio' || k === 'checkbox') && !el.checked) return;
      if (record(el)) n++;
    });
    return n;
  }

  const onUserChange = (e) => {
    if (filling || !state.settings.learn || !isJobPage()) return;
    record(e.target);
  };
  document.addEventListener('change', onUserChange, true);
  document.addEventListener('focusout', (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) onUserChange(e);
  }, true);
  document.addEventListener('submit', () => {
    if (!isJobPage()) return;
    if (state.settings.learn) learnPage();
    flush();
    // Tell the apply queue this role was sent. The person pressed Submit; this never does.
    try { chrome.runtime.sendMessage({ type: 'submitted' }).catch(() => {}); } catch (e) { /* extension reloaded */ }
  }, true);

  // ---------- matching ----------
  const tokCache = new Map();
  function candidates(el, desc) {
    const out = [];
    const a = state.answers;
    if ((desc.kind === 'text' || desc.kind === 'textarea') && OPEN_QUESTION.test(desc.label)) return out;
    if (a[desc.key]) out.push(a[desc.key]);
    const canon = canonicalOf(el, desc);
    if (canon) {
      if (a['@' + canon]) out.push(a['@' + canon]);
      const first = a['@first_name'], last = a['@last_name'], full = a['@full_name'];
      if (canon === 'full_name' && first && last) out.push({ value: `${first.value} ${last.value}` });
      if (canon === 'first_name' && full) out.push({ value: full.value.split(' ')[0] });
      if (canon === 'last_name' && full && full.value.includes(' ')) out.push({ value: full.value.split(' ').slice(1).join(' ') });
    }
    // fuzzy match against previously seen questions
    const t = tokens(desc.label);
    if (t.size >= 2 || (!canon && t.size >= 1)) {
      let best = null, bestScore = 0;
      for (const [k, v] of Object.entries(a)) {
        if (k.startsWith('@') || k === desc.key) continue;
        if ((desc.kind === 'checkbox') !== (typeof v.value === 'boolean')) continue;
        const lbl = v.label || k;
        if (!tokCache.has(lbl)) tokCache.set(lbl, tokens(lbl));
        const o = tokCache.get(lbl);
        let s = dice(t, o);
        // one question contained in the other, e.g. "Do you require visa sponsorship?" vs
        // "Will you now or in the future require visa sponsorship?"
        if (Math.min(t.size, o.size) >= 3 && (subset(t, o) || subset(o, t))) s = Math.max(s, 0.85);
        if (s > bestScore) { bestScore = s; best = v; }
      }
      if (best && bestScore >= 0.8) out.push(best);
    }
    return out;
  }

  function pickOption(options, value) {
    const v = norm(value);
    if (!v) return null;
    const vt = tokens(value);
    let best = null, bestScore = 0;
    for (const o of options) {
      if (o.disabled) continue;
      const t = norm(o.text), ov = norm(o.value);
      if (!t && !ov) continue;
      let s = 0;
      if (t === v || ov === v) s = 3;
      else {
        const tt = tokens(o.text);
        if (subset(vt, tt) || subset(tt, vt)) s = 2;
        else if (dice(vt, tt) >= 0.75) s = 1;
      }
      if (s > bestScore) { bestScore = s; best = o; }
    }
    return best;
  }

  // ---------- applying ----------
  function setValue(el, value) {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true }));
  }

  function apply(el, desc, value, overwrite) {
    if (desc.kind === 'checkbox') {
      if (typeof value !== 'boolean' || el.checked === value) return false;
      if (!value && !overwrite) return false;
      el.click();
      return true;
    }
    if (typeof value !== 'string') return false;
    if (desc.kind === 'radio') {
      const members = groupMembers(el);
      if (!overwrite && members.some((r) => r.checked)) return false;
      const opt = pickOption(members.map((r) => ({ el: r, text: optionLabel(r), value: r.value, disabled: r.disabled })), value);
      if (!opt || opt.el.checked) return false;
      opt.el.click();
      return true;
    }
    if (desc.kind === 'select') {
      if (!overwrite && el.value !== '' && el.selectedIndex > 0) return false;
      const opt = pickOption([...el.options], value);
      if (!opt || opt.selected) return false;
      setValue(el, opt.value);
      return true;
    }
    if (!overwrite && el.value.trim()) return false;
    if (el.value === value) return false;
    setValue(el, value);
    return el.value === value || el.value.length > 0;
  }

  function flash(el) {
    const target = el.type === 'radio' || el.type === 'checkbox' ? el.parentElement || el : el;
    const prev = target.style.outline;
    target.style.outline = '2px solid #22c55e';
    setTimeout(() => { target.style.outline = prev; }, 1600);
  }

  function toast(msg) {
    if (window !== window.top && !document.body) return;
    const d = document.createElement('div');
    d.textContent = msg;
    Object.assign(d.style, {
      position: 'fixed', zIndex: 2147483647, bottom: '16px', [panel ? 'left' : 'right']: '16px', padding: '10px 14px',
      background: '#111827', color: '#fff', font: '13px/1.3 system-ui, sans-serif', borderRadius: '8px',
      boxShadow: '0 4px 14px rgba(0,0,0,.3)', pointerEvents: 'none', transition: 'opacity .4s',
    });
    document.body.appendChild(d);
    setTimeout(() => { d.style.opacity = '0'; }, 2600);
    setTimeout(() => d.remove(), 3100);
  }

  // ---------- resume upload ----------
  async function attachResume(overwrite) {
    const inputs = [...document.querySelectorAll('input[type=file]')].filter((el) => !el.disabled);
    if (!inputs.length) return 0;
    const { resume } = await chrome.storage.local.get('resume');
    if (!resume || !resume.data) return 0;
    let n = 0;
    for (const el of inputs) {
      const ctx = norm(`${labelFor(el)} ${attrText(el)} ${el.closest('div,section,fieldset')?.textContent?.slice(0, 200) || ''}`);
      if (!/resume|\bcv\b|curriculum/.test(ctx) || /cover/.test(norm(labelFor(el) + ' ' + attrText(el)))) continue;
      if (!overwrite && el.files && el.files.length) continue;
      try {
        const bytes = Uint8Array.from(atob(resume.data.split(',').pop()), (c) => c.charCodeAt(0));
        const dt = new DataTransfer();
        dt.items.add(new File([bytes], resume.name, { type: resume.type || 'application/pdf' }));
        el.files = dt.files;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        n++;
        break; // one resume per page is enough
      } catch (e) { /* site blocked programmatic upload */ }
    }
    return n;
  }

  // ---------- fill ----------
  const autoFilled = new WeakSet();

  async function fill({ overwrite = false, auto = false } = {}) {
    if (!state.loaded) await loadState();
    let n = 0;
    filling = true;
    try {
      const seenGroups = new Set();
      for (const el of document.querySelectorAll('input,select,textarea')) {
        if (!isFillable(el)) continue;
        if (auto && autoFilled.has(el)) continue;
        if (el.type === 'radio') {
          const g = (el.form ? 'f' : '') + el.name;
          if (el.name && seenGroups.has(g)) continue;
          seenGroups.add(g);
        }
        const desc = describe(el);
        if (!desc.key || SENSITIVE.test(desc.key)) continue;
        if (auto) autoFilled.add(el);
        for (const c of candidates(el, desc)) {
          if (apply(el, desc, c.value, overwrite)) { n++; flash(el); break; }
        }
      }
      n += await attachResume(overwrite);
    } finally {
      setTimeout(() => { filling = false; }, 50);
    }
    if (n) toast(`Job Autofill: filled ${n} field${n === 1 ? '' : 's'} — check before submitting`);
    return n;
  }

  // ---------- review panel ----------
  // On an application opened from the apply queue (or when asked from the popup): which required
  // questions are still empty, and a Gemini draft for written answers. It never submits.
  const isRequired = (el, desc) => el.required || el.getAttribute('aria-required') === 'true' ||
    /\*\s*$|\*\s*\(|^\*/.test(desc.label) || !!el.closest('[aria-required=true]');

  function isEmpty(el, kind) {
    if (el.type === 'file') return !(el.files && el.files.length);
    if (kind === 'radio') return !groupMembers(el).some((r) => r.checked);
    if (kind === 'checkbox') return !el.checked;
    if (kind === 'select') return el.value === '' || el.selectedIndex <= 0 && !clean(el.selectedOptions[0]?.text);
    return !el.value.trim();
  }

  function scanFields() {
    const needs = [], drafts = [], seen = new Set();
    for (const el of document.querySelectorAll('input,select,textarea')) {
      const file = el instanceof HTMLInputElement && el.type === 'file';
      if (file ? el.disabled : !isFillable(el)) continue;
      if (el.type === 'radio' && el.name) { if (seen.has(el.name)) continue; seen.add(el.name); }
      const desc = file ? { kind: 'file', label: clean(labelFor(el) || attrText(el)).slice(0, 300) } : describe(el);
      if (!desc.label || SENSITIVE.test(norm(desc.label))) continue;
      const kind = file ? 'file' : desc.kind;
      const writable = kind === 'textarea' || (kind === 'text' && OPEN_QUESTION.test(desc.label));
      if ((writable && DRAFTABLE.test(desc.label)) || (file && /cover/i.test(desc.label))) {
        drafts.push({ el, label: desc.label.replace(/\s*\*\s*$/, ''), file, maxChars: el.maxLength > 0 ? el.maxLength : null });
      }
      if (isRequired(el, desc) && isEmpty(el, kind)) needs.push({ el, label: desc.label.replace(/\s*\*\s*$/, '') });
    }
    return { needs, drafts };
  }

  let panel = null;
  const PANEL_CSS = `
    :host { all: initial; }
    .p { position: fixed; right: 16px; bottom: 16px; z-index: 2147483646; width: 360px; max-width: calc(100vw - 32px); max-height: 70vh;
      overflow: auto; background: #fff; color: #111827; font: 13px/1.4 system-ui, sans-serif; border: 1px solid #d1d5db;
      border-radius: 12px; box-shadow: 0 10px 30px rgba(0,0,0,.25); }
    @media (prefers-color-scheme: dark) { .p { background: #111827; color: #f9fafb; border-color: #374151; } .muted { color: #9ca3af !important; }
      textarea { background: #0b1120 !important; color: #f9fafb !important; border-color: #374151 !important; } a { color: #93c5fd; } .q { border-color: #374151; } .hd { border-color: #374151; } button { background: #1f2937 !important; color: #f9fafb !important; border-color: #374151 !important; } button.go { background: #16a34a !important; } }
    .hd { position: sticky; top: 0; background: inherit; padding: 10px 12px; border-bottom: 1px solid #e5e7eb; display: flex; gap: 8px; align-items: flex-start; }
    .hd b { flex: 1; font-size: 13px; } .bd { padding: 10px 12px; display: flex; flex-direction: column; gap: 10px; }
    .muted { color: #6b7280; font-size: 12px; } h4 { margin: 0; font-size: 12px; text-transform: uppercase; letter-spacing: .04em; color: #6b7280; }
    ul { margin: 0; padding-left: 18px; } li { margin: 2px 0; } a { color: #2563eb; cursor: pointer; text-decoration: underline; }
    .q { border: 1px solid #e5e7eb; border-radius: 8px; padding: 8px; display: flex; flex-direction: column; gap: 6px; }
    textarea { font: inherit; width: 100%; box-sizing: border-box; min-height: 110px; border: 1px solid #d1d5db; border-radius: 6px; padding: 6px; resize: vertical; }
    button { font: inherit; font-size: 12px; padding: 5px 9px; border-radius: 6px; border: 1px solid #d1d5db; background: #f3f4f6; color: #111827; cursor: pointer; }
    button.go { background: #16a34a; border-color: #16a34a; color: #fff; font-weight: 600; } button:disabled { opacity: .55; cursor: default; }
    .row { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; } .err { color: #dc2626; font-size: 12px; }
    .warn { background: #fef3c7; color: #92400e; border-radius: 6px; padding: 6px 8px; font-size: 12px; }
    .min .bd { display: none; }`;

  function el(tag, props = {}, ...kids) {
    const n = document.createElement(tag);
    Object.assign(n, props);
    for (const k of kids) if (k != null) n.append(k);
    return n;
  }

  function focusField(f) {
    const t = f.el.type === 'radio' || f.el.type === 'checkbox' || f.el.type === 'file' ? f.el.closest('fieldset,div,label') || f.el : f.el;
    t.scrollIntoView({ block: 'center', behavior: 'smooth' });
    try { f.el.focus({ preventScroll: true }); } catch (e) { /* not focusable */ }
    flash(f.el);
  }

  async function review({ info, filled } = {}) {
    if (!info) {
      try { info = await chrome.runtime.sendMessage({ type: 'role' }); } catch (e) { info = {}; }
    }
    const { needs, drafts } = scanFields();
    if (!needs.length && !drafts.length && !info?.role) return 0;
    if (!panel) {
      const host = document.createElement('div');
      host.setAttribute('data-job-autofill-panel', '');
      const root = host.attachShadow({ mode: 'open' });
      root.append(el('style', { textContent: PANEL_CSS }));
      const box = el('div', { className: 'p' });
      root.append(box);
      document.documentElement.append(host);
      panel = { host, box, drafted: new Map() };
    }
    renderPanel(info || {}, needs, drafts, filled);
    return 1;
  }

  function renderPanel(info, needs, drafts, filled) {
    const { box } = panel;
    const role = info.role;
    const title = role ? `${role.title} · ${role.company}` : 'This application';
    const close = el('button', { textContent: '×', title: 'Close', onclick: () => { panel.host.remove(); panel = null; } });
    const min = el('button', { textContent: box.classList.contains('min') ? '▴' : '▾', title: 'Minimise', onclick: () => { box.classList.toggle('min'); min.textContent = box.classList.contains('min') ? '▴' : '▾'; } });
    const rescan = el('button', { textContent: 'Rescan', title: 'Check the form again', onclick: () => review({ info }) });
    const body = el('div', { className: 'bd' });
    body.append(el('div', { className: 'muted', textContent: `${filled ? `Filled ${filled} field${filled === 1 ? '' : 's'}. ` : ''}Check every answer, then press the site's own Submit button. This never submits for you.` }));

    body.append(el('h4', { textContent: needs.length ? `Needs you (${needs.length})` : 'Needs you' }));
    if (needs.length) {
      const ul = el('ul');
      for (const f of needs.slice(0, 30)) ul.append(el('li', {}, el('a', { textContent: f.label.slice(0, 110), onclick: () => focusField(f) })));
      body.append(ul);
    } else body.append(el('div', { className: 'muted', textContent: 'No empty required fields found. Custom dropdowns can hide from this check, so look over the form anyway.' }));

    if (drafts.length) {
      body.append(el('h4', { textContent: 'Written answers' }));
      if (!info.hasKey) body.append(el('div', { className: 'warn', textContent: 'To draft these with Gemini, add your Gemini API key in the extension\'s options.' }));
      else if (!info.hasProfile) body.append(el('div', { className: 'warn', textContent: 'Add your profile and an "About you" note in the extension\'s options so drafts have facts to use.' }));
      for (const f of drafts.slice(0, 8)) body.append(draftBox(f, info));
    }
    const head = el('div', { className: 'hd' }, el('b', { textContent: title }), rescan, min, close);
    box.replaceChildren(head, body);
  }

  function draftBox(f, info) {
    const prev = panel.drafted.get(f.label);
    const out = el('textarea', { value: prev?.text || '', placeholder: 'Your draft appears here. Edit it before using it.' });
    out.oninput = () => { const d = panel.drafted.get(f.label); if (d) d.text = out.value; };
    out.style.display = prev ? '' : 'none';
    const err = el('div', { className: 'err' });
    const note = el('span', { className: 'muted', textContent: prev ? prev.note : '' });
    const cost = info.estimate != null ? ` (about ${info.estimate < 0.001 ? '<$0.001' : '$' + info.estimate.toFixed(3)})` : '';
    const go = el('button', { className: 'go', textContent: (prev ? 'Redraft' : 'Draft with Gemini') + cost, disabled: !info.hasKey || !info.hasProfile });
    const use = f.file
      ? el('button', { textContent: 'Copy', onclick: async () => { await navigator.clipboard.writeText(out.value).catch(() => {}); use.textContent = 'Copied'; } })
      : el('button', { textContent: 'Put in form', onclick: () => {
        filling = true;
        try { setValue(f.el, f.maxChars ? out.value.slice(0, f.maxChars) : out.value); } finally { setTimeout(() => { filling = false; }, 50); }
        flash(f.el);
        use.textContent = 'Added ✓';
      } });
    use.style.display = prev ? '' : 'none';
    go.onclick = async () => {
      if (go.disabled) return;
      go.disabled = true; // one press, one call
      err.textContent = '';
      go.textContent = 'Drafting…';
      let res;
      try { res = await chrome.runtime.sendMessage({ type: 'draft', question: f.label, maxChars: f.maxChars }); } catch (e) { res = { ok: false, error: 'The extension was reloaded. Refresh this page.' }; }
      go.disabled = false;
      go.textContent = 'Redraft' + cost;
      if (!res?.ok) { err.textContent = res?.error || 'Drafting failed.'; return; }
      const words = res.text.split(/\s+/).filter(Boolean).length;
      const noteText = `${words} words · ${res.model}${res.fellBack ? ' (main model busy)' : ''} · cost ${res.cost < 0.001 ? '<$0.001' : '$' + res.cost.toFixed(4)}${/\[[^\]]+\]/.test(res.text) ? ' · fill in the [brackets]' : ''}`;
      panel.drafted.set(f.label, { text: res.text, note: noteText });
      out.value = res.text; out.style.display = ''; use.style.display = ''; use.textContent = f.file ? 'Copy' : 'Put in form';
      note.textContent = noteText;
    };
    return el('div', { className: 'q' },
      el('div', { textContent: f.label.slice(0, 200) + (f.file ? ' (file upload: copy the draft into a document)' : '') }),
      out, el('div', { className: 'row' }, go, use, note), err);
  }

  // ---------- auto mode ----------
  let autoTimer = null;
  let roleInfo = null; // set when this tab was opened from the apply queue
  let totalFilled = 0;
  const fillableCount = () => [...document.querySelectorAll('input,select,textarea')].filter(isFillable).length;

  async function autoRun() {
    const queued = !!roleInfo?.role;
    if (!isJobPage() || !(state.settings.autoFill || queued)) return;
    totalFilled += await fill({ auto: true }).catch(() => 0);
    if (!queued) return;
    // Don't redraw under someone typing in the panel.
    if (panel && panel.host.shadowRoot.activeElement) return;
    if (panel || fillableCount() >= 3) review({ info: roleInfo, filled: totalFilled }).catch(() => {});
  }

  function scheduleAuto() {
    clearTimeout(autoTimer);
    autoTimer = setTimeout(autoRun, 900);
  }

  loadState().then(async () => {
    if (!maybeJobPage()) return;
    try { roleInfo = await chrome.runtime.sendMessage({ type: 'role' }); } catch (e) { roleInfo = null; }
    if (!state.settings.autoFill && !roleInfo?.role) return;
    scheduleAuto();
    new MutationObserver((muts) => {
      if (muts.some((m) => [...m.addedNodes].some((n) => n.nodeType === 1 && (n.matches?.('input,select,textarea') || n.querySelector?.('input,select,textarea'))))) scheduleAuto();
    }).observe(document.documentElement, { childList: true, subtree: true });
  }).catch(() => {});

  window.__jobAutofill = {
    fill,
    review: async () => { if (!state.loaded) await loadState(); if (panel) { panel.host.remove(); panel = null; } return review(); },
    learn: async () => { if (!state.loaded) await loadState(); const n = learnPage(); await flush(); if (n) toast(`Job Autofill: remembered ${n} field${n === 1 ? '' : 's'}`); return n; },
  };
})();
