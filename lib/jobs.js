// The apply queue's logic: which roles are in the UK, what level they are, reading the three public
// job-board feeds, filtering, and where each role's application form is. No browser APIs here, so
// it runs (and is tested) in Node too.

// ---------------------------------------------------------------- is a location in the UK?
// The same rules as the UK early-careers tracker (scripts/fetch-jobs.mjs).
const UK_COUNTRY_RE = /\b(uk|u\.k\.|gb|gbr|united kingdom|great britain|britain|england|scotland|wales|northern ireland)\b/i;
const UK_CITY_RE = new RegExp(`\\b(${[
  'london', 'cambridge', 'oxford', 'edinburgh', 'manchester', 'bristol', 'glasgow', 'belfast', 'leeds', 'birmingham',
  'reading', 'newcastle', 'sheffield', 'nottingham', 'cardiff', 'brighton', 'hove', 'guildford', 'milton keynes',
  'basingstoke', 'bath', 'exeter', 'southampton', 'york', 'knutsford', 'northampton', 'macclesfield', 'cheltenham',
  'gloucester', 'harrogate', 'halifax', 'warwick', 'coventry', 'leicester', 'liverpool', 'aberdeen', 'dundee',
  'stirling', 'livingston', 'swindon', 'bracknell', 'wokingham', 'slough', 'maidenhead', 'farnborough', 'crawley',
  'horsham', 'stevenage', 'hatfield', 'st albans', 'watford', 'hemel hempstead', 'harpenden', 'luton', 'dunstable',
  'filton', 'derby', 'chester', 'crewe', 'warrington', 'stockport', 'salford', 'preston', 'bolton', 'sunderland',
  'swansea', 'ipswich', 'norwich', 'chelmsford', 'colchester', 'feltham', 'uxbridge', 'hayes', 'stockley park',
  'staines', 'woking', 'weybridge', 'newbury', 'theale', 'chippenham', 'portsmouth', 'plymouth', 'bournemouth',
  'poole', 'winchester', 'eastleigh', 'chandlers ford', 'chichester', 'peterborough', 'huntingdon', 'didcot',
  'harwell', 'abingdon', 'banbury', 'bicester', 'solihull', 'wolverhampton', 'telford', 'loughborough', 'malvern',
  'broughton', 'barrow-in-furness', 'warton', 'samlesbury', 'daresbury', 'canary wharf', 'croydon', 'wimbledon',
  'new malden', 'londonderry', 'derry', 'lisburn', 'inverness',
].join('|')})\\b`, 'i');
const FOREIGN_RE = /\b(new york|nyc|new jersey|new england|massachusetts|ontario|quebec|nova scotia|british columbia|canada|united states|usa|alabama|new hampshire|pennsylvania|connecticut|kentucky|ohio|maine|virginia|carolina|texas|california|australia|queensland|new zealand|tasmania|jamaica|south africa)\b/;
const FOREIGN_CODE_RE = /(?:^|[\s,(–-])(A[LKZR]|C[AOT]|D[EC]|FL|GA|HI|I[ADLN]|K[SY]|LA|M[ADEINOST]|N[CDEHJMVY]|O[HK]|ON|PA|RI|S[CD]|T[NX]|UT|V[AT]|W[AIVY]|BC|QC|AB|MB|NS|NB|NL|SK|NSW|VIC|QLD|ACT|TAS|US|USA)(?=$|[\s,).–-])/;

/** True if any of the places listed (split on ; | / • or "or") is in the UK. */
export function isUK(location) {
  const parts = String(location || '').split(/;|\||\n|•|·|\/| or /i).map((p) => p.trim()).filter(Boolean);
  return parts.some((raw) => {
    const p = raw.replace(/\bnew south wales\b/gi, 'NSW').replace(/\bnew england\b/gi, 'US').replace(/\bcanada (square|water|place)\b/gi, 'Docklands');
    if (UK_COUNTRY_RE.test(p)) return true;
    return UK_CITY_RE.test(p) && !FOREIGN_RE.test(p.toLowerCase()) && !FOREIGN_CODE_RE.test(p);
  });
}

// ---------------------------------------------------------------- what level is a role?
const INTERN_RE = /\b(intern|interns|internship|internships|placement|placements|industrial (trainee|placement|year)|year in industry|sandwich (year|placement|student)|summer analyst|summer associate|summer engineer|summer student|summer (20\d\d|program|programme)|off[- ]cycle|co-?op|vacation scheme|undergraduate|undergrad|spring (week|weeks|insight|internship|programme|program)|insight (week|weeks|day|days|programme|program)|work experience)\b/i;
const GRAD_RE = /\b(graduate|graduates|grads?|new grads?|early careers?|early talent|entry[- ]level|campus|university (hire|graduate)|junior|associate programme|analyst programme|rotational|trainee|apprentice|apprentices|apprenticeship|apprenticeships|20(2[6-9]|3\d) start)\b/i;
const SENIOR_RE = /\b(senior|sr\.?|staff|principal|director|head of|vp|avp|vice president|chief|distinguished|fellow|partner|managing director|lead|manager)\b/i;

/** 'internship' (internships, placements, spring weeks), 'graduate' (graduate, entry level,
 *  apprenticeships) or 'experienced' (everything else). */
export function levelOf(title, labels = '') {
  const t = `${title} ${labels}`;
  if (INTERN_RE.test(t)) return 'internship';
  if (GRAD_RE.test(t)) return 'graduate';
  return 'experienced';
}

/** Senior, staff, lead, manager and up. */
export const isSenior = (title) => SENIOR_RE.test(title) && !INTERN_RE.test(title) && !GRAD_RE.test(title);

// ---------------------------------------------------------------- reading the feeds
const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const day = (v) => {
  if (!v) return null;
  const d = new Date(typeof v === 'number' ? v : String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
};

/** The feed URL for a board. */
export function feedUrl(ats, board) {
  if (ats === 'greenhouse') return `https://boards-api.greenhouse.io/v1/boards/${board}/jobs`;
  if (ats === 'lever') return `https://api.lever.co/v0/postings/${board}?mode=json`;
  if (ats === 'ashby') return `https://api.ashbyhq.com/posting-api/job-board/${board}`;
  throw new Error(`unknown ats ${ats}`);
}

/** A board's feed (parsed JSON) as roles: { id, company, title, location, url, apply, posted, labels }. */
export function parseFeed(ats, board, company, json) {
  if (ats === 'greenhouse') {
    return (json?.jobs || []).map((x) => ({
      id: `gh:${board}:${x.id}`, company, title: clean(x.title), location: clean(x.location?.name),
      url: x.absolute_url, posted: day(x.first_published || x.updated_at),
      labels: (x.metadata || []).filter((m) => /type|level|commitment|seniority/i.test(m.name || '')).map((m) => clean(Array.isArray(m.value) ? m.value.join(' ') : m.value)).join(' '),
    }));
  }
  if (ats === 'lever') {
    return (Array.isArray(json) ? json : []).map((x) => ({
      id: `lv:${board}:${x.id}`, company, title: clean(x.text),
      location: clean([...new Set([x.categories?.location, ...(x.categories?.allLocations || [])].filter(Boolean))].join('; ')),
      country: x.country, url: x.hostedUrl, posted: day(x.createdAt), labels: clean(x.categories?.commitment),
    }));
  }
  if (ats === 'ashby') {
    return (json?.jobs || []).filter((x) => x.isListed !== false).map((x) => ({
      id: `ab:${board}:${x.id}`, company, title: clean(x.title),
      location: clean([...new Set([x.location, ...(x.secondaryLocations || []).map((l) => l.location)].filter(Boolean))].join('; ')),
      country: x.address?.postalAddress?.addressCountry, url: x.jobUrl, posted: day(x.publishedAt), labels: clean(x.employmentType),
    }));
  }
  return [];
}

/** Keep the UK roles from a board, and give each its level. */
export function ukRoles(roles, ukOnly = false) {
  return roles
    .filter((r) => r.url && r.title && (ukOnly || /^(gb|gbr|uk|united kingdom|great britain)$/i.test(r.country || '') || isUK(r.location)))
    .map((r) => ({ ...r, level: levelOf(r.title, r.labels) }));
}

/** A role from the early-careers tracker's data/jobs.json, in the queue's shape. */
export function fromTracker(j) {
  const level = ['internship', 'placement', 'insight'].includes(j.type) ? 'internship' : 'graduate';
  return { id: j.id, company: j.company, title: j.title, location: j.location, url: j.url, posted: j.posted || j.firstSeen, level, field: j.discipline };
}

/** Merge lists of roles, the first copy of each id (or url) winning. */
export function mergeRoles(...lists) {
  const seen = new Set(), out = [];
  for (const list of lists) {
    for (const r of list) {
      const k = r.id || r.url;
      if (seen.has(k) || seen.has(r.url)) continue;
      seen.add(k); seen.add(r.url);
      out.push(r);
    }
  }
  return out;
}

// ---------------------------------------------------------------- the application form
/** Where to open the application: straight to the form where the board has a page for it. */
export function applyUrl(role) {
  const u = role.url || '';
  if (/^https:\/\/jobs\.lever\.co\/[^/]+\/[^/?#]+\/?$/.test(u)) return u.replace(/\/?$/, '/apply');
  if (/^https:\/\/jobs\.ashbyhq\.com\/[^/]+\/[^/?#]+\/?$/.test(u)) return u.replace(/\/?$/, '/application');
  return u; // Greenhouse shows the form under the description, on its own page or the employer's
}

/** The role in `roles` an application page belongs to: its id or URL appears in the page's URL
 *  (Greenhouse forms embedded on employers' sites carry gh_jid=<id> or token=<id>). */
export function roleForUrl(roles, ...urls) {
  const hay = urls.filter(Boolean).join(' ');
  if (!hay) return null;
  for (const r of roles) {
    const native = String(r.id || '').split(':').pop();
    if (native && native.length >= 6 && hay.includes(native)) return r;
    if (r.url && hay.includes(r.url.replace(/\/$/, ''))) return r;
  }
  return null;
}

// ---------------------------------------------------------------- filters
const words = (s) => String(s || '').toLowerCase().split(/[,;\n]+/).map((w) => w.trim()).filter(Boolean);

/** Does a role pass the filters? { levels: Set, include: 'a, b', exclude: 'c', places: 'london', hideSenior, since: 'YYYY-MM-DD' } */
export function passes(role, f) {
  if (f.levels && !f.levels.has(role.level)) return false;
  if (f.hideSenior && role.level === 'experienced' && isSenior(role.title)) return false;
  const hay = `${role.title} ${role.company} ${role.field || ''}`.toLowerCase();
  const inc = words(f.include), exc = words(f.exclude), places = words(f.places);
  if (inc.length && !inc.some((w) => hay.includes(w))) return false;
  if (exc.some((w) => hay.includes(w))) return false;
  if (places.length && !places.some((w) => String(role.location || '').toLowerCase().includes(w))) return false;
  if (f.since && role.posted && role.posted < f.since) return false;
  return true;
}

/** Places for display: up to three in full, otherwise the first UK one and a count. */
export function shortPlace(location) {
  const parts = [...new Set(String(location || '').split(/;|\||\n|•/).map((p) => p.trim()).filter(Boolean))];
  if (parts.length <= 3) return parts.join('; ');
  return `${parts.find((p) => isUK(p)) ?? parts[0]} + ${parts.length - 1} other locations`;
}
