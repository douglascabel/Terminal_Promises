// Rules every entry in src/data/governancePool.json must satisfy. The board has fixed-width
// flap columns and a fixed character spool, so these limits are hard, not stylistic.
// Shared by `npm run validate-pool` (CI) and `npm run refresh-pool` (the weekly generator).

export const BOARDS = ['departures', 'arrivals'];

export const STATUSES = {
  departures: ['PLEDGED', 'DRAFTING', 'CONVENING', 'RATIFYING', 'SIGNED'],
  arrivals: ['DELAYED', 'RE-BASELINED', 'UNDER REVIEW', 'POSTPONED', 'MISSED'],
};

export const LIMITS = {
  code: 5,
  initiative: 16,
  title: 70,
  body: 120,
  dossier: 220,
  slipped: 90,
  sourceLabel: 60,
  status: 12,
};

/** Characters the split-flap spool can display. */
export const FLAP_CHARS = /^[A-Z0-9 .:/-]+$/;

/**
 * Official bodies whose pages may be cited as sources (subdomains included).
 * The weekly refresh restricts its web search to these, so new entries always link to a primary
 * source rather than commentary.
 */
export const OFFICIAL_DOMAINS = [
  'un.org',
  'unfccc.int',
  'unep.org',
  'wto.org',
  'oecd.org',
  'bis.org',
  'fsb.org',
  'fsb-tcfd.org',
  'cbd.int',
  'imo.org',
  'icao.int',
  'who.int',
  'unccd.int',
  'ipcc.ch',
  'iea.org',
  'ifrs.org',
  'ngfs.net',
  'greenclimate.fund',
  'globalmethanepledge.org',
  'worldbank.org',
  'imf.org',
  'g20.org',
  'ohchr.org',
  'ilo.org',
  'fao.org',
  'unwater.org',
  'irena.org',
  'isa.org.jm',
  'basel.int',
  'coe.int',
  'itu.int',
  'ctbto.org',
  'unoda.org',
  'unoosa.org',
  // G20 and G7/G8 summit documents. The rotating presidency's g20.org links out to the host
  // government's copy of each declaration; the EU Council and Japan's Foreign Ministry keep
  // long-standing archives of G7, G8 and G20 summit texts.
  'whitehouse.gov',
  'consilium.europa.eu',
  'mofa.go.jp',
  'globalallianceagainsthungerandpoverty.org',
  // Archived pages of retired official sites (e.g. the COP26 presidency site).
  'webarchive.nationalarchives.gov.uk',
];

export function isOfficialUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  const host = url.hostname.toLowerCase();
  return OFFICIAL_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

const KEBAB = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** Returns a list of problems with one entry (empty when valid). */
export function validateItem(item) {
  const problems = [];
  const where = item && typeof item.id === 'string' ? item.id : '(no id)';
  const fail = (message) => problems.push(`${where}: ${message}`);
  const text = (field, max, { flap = false, optional = false } = {}) => {
    const value = item[field];
    if (value === undefined && optional) return;
    if (typeof value !== 'string' || value.trim() === '') return fail(`${field} is missing`);
    if (value !== value.trim()) fail(`${field} has leading or trailing spaces`);
    if (value.length > max) fail(`${field} is ${value.length} characters (max ${max}): "${value}"`);
    if (flap && !FLAP_CHARS.test(value)) fail(`${field} has characters the flaps cannot show: "${value}"`);
  };

  if (!item || typeof item !== 'object') return [`${where}: not an object`];
  if (typeof item.id !== 'string' || !KEBAB.test(item.id)) fail('id must be kebab-case');
  if (!BOARDS.includes(item.board)) fail(`board must be one of ${BOARDS.join(', ')}`);
  text('code', LIMITS.code, { flap: true });
  text('initiative', LIMITS.initiative, { flap: true });
  text('title', LIMITS.title);
  text('body', LIMITS.body);
  text('dossier', LIMITS.dossier);
  text('sourceLabel', LIMITS.sourceLabel);
  if (typeof item.target !== 'string' || !/^\d{4}$/.test(item.target)) fail('target must be a four-digit year');

  const allowed = STATUSES[item.board] ?? [];
  if (!Array.isArray(item.statuses) || item.statuses.length < 2 || item.statuses.length > 4) {
    fail('statuses must list 2 to 4 values');
  } else {
    for (const status of item.statuses) {
      if (!allowed.includes(status)) fail(`status "${status}" is not allowed on ${item.board}`);
    }
    if (new Set(item.statuses).size !== item.statuses.length) fail('statuses repeat a value');
  }

  if (item.board === 'arrivals') text('slipped', LIMITS.slipped);
  else if (item.slipped !== undefined) fail('slipped is only for arrivals');

  if (typeof item.sourceUrl !== 'string' || !isOfficialUrl(item.sourceUrl)) {
    fail(`sourceUrl must be an https link on an official domain: ${item.sourceUrl}`);
  }
  if (item.addedAt !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(item.addedAt)) fail('addedAt must be YYYY-MM-DD');

  const known = new Set(['id', 'board', 'code', 'initiative', 'title', 'body', 'target', 'statuses', 'dossier', 'slipped', 'sourceLabel', 'sourceUrl', 'addedAt']);
  for (const key of Object.keys(item)) if (!known.has(key)) fail(`unknown field "${key}"`);
  return problems;
}

const normalise = (value) => String(value).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Validates the whole pool: every entry, plus uniqueness across entries. */
export function validatePool(pool) {
  if (!Array.isArray(pool)) return ['pool is not a list'];
  const problems = pool.flatMap(validateItem);
  const seen = { id: new Map(), initiative: new Map(), title: new Map() };
  for (const item of pool) {
    for (const [field, map] of Object.entries(seen)) {
      const key = field === 'id' ? item[field] : `${item.board}:${normalise(item[field])}`;
      if (map.has(key)) problems.push(`${item.id}: duplicate ${field} (also on ${map.get(key)})`);
      else map.set(key, item.id);
    }
  }
  // The Sources panel lists one link per page: a page must keep one label, and a label one page.
  const labelOf = new Map();
  const urlOf = new Map();
  for (const item of pool) {
    const url = item.sourceUrl;
    const label = normalise(item.sourceLabel);
    if (labelOf.has(url) && labelOf.get(url).label !== label) {
      problems.push(`${item.id}: ${url} is labelled "${item.sourceLabel}" here and differently on ${labelOf.get(url).id}`);
    } else if (!labelOf.has(url)) labelOf.set(url, { label, id: item.id });
    if (urlOf.has(label) && urlOf.get(label).url !== url) {
      problems.push(`${item.id}: source label "${item.sourceLabel}" points to another page on ${urlOf.get(label).id}`);
    } else if (!urlOf.has(label)) urlOf.set(label, { url, id: item.id });
  }
  for (const board of BOARDS) {
    const count = pool.filter((item) => item.board === board).length;
    if (count < 7) problems.push(`${board} has ${count} entries; the board needs at least 7`);
  }
  return problems;
}
