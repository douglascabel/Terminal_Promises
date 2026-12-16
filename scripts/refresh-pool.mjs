// Weekly content refresh for the Terminal Promises board.
//
// 1. Research: Claude searches official sites (UN, UNFCCC, WTO, OECD, BIS, ...) for real governance
//    developments from the past few weeks: new commitments (departures) and slipped, missed or
//    re-baselined ones (arrivals).
// 2. Draft: a second request turns that research into board entries, as structured output.
// 3. Check: every entry must pass the board's rules (scripts/pool-rules.mjs), must not duplicate
//    an existing entry, and must cite a URL that the search actually returned and that resolves.
// 4. Write: accepted entries are appended to src/data/governancePool.json, and a summary is
//    written for the pull request. Nothing is published here; the workflow opens a PR for review.
//
// Usage: ANTHROPIC_API_KEY=... node scripts/refresh-pool.mjs [--departures 2] [--arrivals 2] [--dry-run] [--skip-link-check]

import { readFile, writeFile, appendFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import { LIMITS, OFFICIAL_DOMAINS, STATUSES, validateItem, validatePool } from './pool-rules.mjs';

/** @typedef {import('@anthropic-ai/sdk').Anthropic.Beta.Messages.BetaMessageParam} BetaMessageParam */

const MODEL = 'claude-opus-5-5';
// If a request is declined by a safety classifier, the API retries it on a suitable model.
/** @type {{ betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }} */
const FALLBACK = { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' };
const POOL_PATH = new URL('../src/data/governancePool.json', import.meta.url);
const SUMMARY_PATH = process.env.REFRESH_SUMMARY_PATH ?? join(tmpdir(), 'board-refresh-summary.md');
const SEARCH_DOMAINS = OFFICIAL_DOMAINS.filter((domain) => !domain.startsWith('webarchive.'));

function option(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  if (index === -1) return fallback;
  const value = Number.parseInt(process.argv[index + 1] ?? '', 10);
  return Number.isFinite(value) && value >= 0 && value <= 6 ? value : fallback;
}

const wanted = { departures: option('departures', 2), arrivals: option('arrivals', 2) };
const dryRun = process.argv.includes('--dry-run');
// For offline test runs only: skips fetching each new source URL.
const skipLinkCheck = process.argv.includes('--skip-link-check');
const today = new Date().toISOString().slice(0, 10);

async function setOutput(name, value) {
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
}

function assertAnswered(message, step) {
  if (message.stop_reason === 'refusal') {
    throw new Error(`${step} was declined (${message.stop_details?.category ?? 'no category'}).`);
  }
  if (message.stop_reason === 'max_tokens') throw new Error(`${step} ran out of output tokens.`);
}

const STYLE = `You write entries for "Terminal Promises", a satirical split-flap airport board about international governance.
DEPARTURES are newly agreed or freshly announced global commitments: ambitious horizons, zero immediate enforcement.
ARRIVALS are older commitments whose milestones have slipped, been re-baselined, or entered endless review.
Tone: deadpan, dry and bureaucratic, like an airport announcement written by a weary treaty secretariat. The joke is
procedural circularity ("a working group will scope the terms of reference for the working group").
Satirise institutions and processes only. Never name, quote or mock individual people or national leaders, and never
allege wrongdoing. Stay factually anchored: every concrete fact (body, meeting, date, figure) must come from the
research brief; the satire is in the framing, not in invented facts.`;

async function research(existing) {
  const client = new Anthropic();
  /** @type {BetaMessageParam[]} */
  const messages = [
    {
      role: 'user',
      content: `Today is ${today}. Search the official sites available to you for real international governance
developments from roughly the last 30 days, covering climate (UNFCCC/COP), plastics (INC), trade (WTO), tax (OECD, UN
tax convention), sovereign debt and development finance (IMF, World Bank, UN FfD), financial regulation (Basel
Committee/BIS, FSB, NGFS), labour and human rights (ILO, OHCHR), food (FAO), water (UN-Water), energy (IEA, IRENA),
biodiversity and the seabed (CBD, ISA), waste (Basel Convention), shipping (IMO), aviation (ICAO), health (WHO), AI and
digital governance (UN, Council of Europe, ITU), disarmament and outer space (CTBTO, UNODA, UNOOSA), development
(UN/SDGs), summit diplomacy (G20 leaders' and ministerial declarations on g20.org and the host government's site,
G7 summits via the EU Council or the presidency) and similar. Favour areas with fewer entries on the board, so it keeps a mix of money, workers, nature, tech
and geopolitics.

Find about ${2 * (wanted.departures + wanted.arrivals)} candidates, split between:
- DEPARTURES: something newly agreed, launched, pledged, convened or opened for signature.
- ARRIVALS: a commitment from earlier years whose deadline slipped, was missed, postponed, re-baselined or sent to review.

Skip anything already on the board:
${existing}

Write a research brief. For each candidate give: DEPARTURE or ARRIVAL; the body; what happened and when; the
original and current target year where relevant; and the exact official URL you found it on (copied from your search
results). Plain factual notes only, no satire yet.`,
    },
  ];
  const urls = new Set();
  let brief = '';
  // Server-side tools can pause a long turn; continue it a few times if so.
  for (let round = 0; round < 5; round += 1) {
    const message = await client.beta.messages
      .stream({
        model: MODEL,
        max_tokens: 32000,
        ...FALLBACK,
        output_config: { effort: 'high' },
        system: 'You are a meticulous research assistant for a satirical art project about global governance. Report only what official sources say.',
        tools: [{ type: 'web_search_20260318', name: 'web_search', max_uses: 12, allowed_domains: SEARCH_DOMAINS }],
        messages,
      })
      .finalMessage();
    for (const block of message.content) {
      if (block.type === 'text') brief += block.text;
      if (block.type === 'web_search_tool_result' && Array.isArray(block.content)) {
        for (const result of block.content) if (result.url) urls.add(result.url);
      }
    }
    if (message.stop_reason !== 'pause_turn') {
      assertAnswered(message, 'Research');
      break;
    }
    messages.push({ role: 'assistant', content: message.content });
  }
  return { brief: brief.trim(), urls };
}

const EntrySchema = z.object({
  board: z.enum(['departures', 'arrivals']),
  code: z.string(),
  initiative: z.string(),
  title: z.string(),
  body: z.string(),
  target: z.string(),
  statuses: z.array(z.string()),
  dossier: z.string(),
  slipped: z.string(),
  sourceLabel: z.string(),
  sourceUrl: z.string(),
});
const DraftSchema = z.object({ entries: z.array(EntrySchema) });

async function draft(brief, urls, pool) {
  const client = new Anthropic();
  const examples = ['departures', 'arrivals'].flatMap((board) =>
    pool.filter((item) => item.board === board).slice(0, 2).map(({ addedAt: _ignored, ...item }) => item),
  );
  const response = await client.beta.messages.parse({
    model: MODEL,
    max_tokens: 16000,
    ...FALLBACK,
    output_config: { effort: 'high', format: betaZodOutputFormat(DraftSchema) },
    system: `${STYLE}

Hard limits (the flaps have fixed widths and a fixed character set):
- code: the body or treaty, at most ${LIMITS.code} characters, using only A-Z 0-9 space . : / - (e.g. COP31, INC-6, WTO, OECD, BCBS).
- initiative: at most ${LIMITS.initiative} characters, same character set, airport-style abbreviation (e.g. METHANE PLEDGE, DOHA ROUND).
- title: Title Case, at most ${LIMITS.title} characters. body: the real body's full name, at most ${LIMITS.body}.
- target: a four-digit year (for arrivals, the original target year).
- statuses: 2 to 4 values in the order they will cycle. Departures may only use ${STATUSES.departures.join(', ')}.
  Arrivals may only use ${STATUSES.arrivals.join(', ')}.
- dossier: one or two deadpan sentences, at most ${LIMITS.dossier} characters.
- slipped: arrivals only, the schedule history, at most ${LIMITS.slipped} characters (e.g. "Originally 2020. Re-baselined to 2030."). Empty string for departures.
- sourceLabel: short label for the official page, at most ${LIMITS.sourceLabel} characters.
- sourceUrl: must be copied exactly from the list of URLs the research found.

Examples of finished entries:
${JSON.stringify(examples, null, 2)}`,
    messages: [
      {
        role: 'user',
        content: `Research brief:
${brief}

URLs the research found (sourceUrl must be one of these):
${[...urls].join('\n')}

Already on the board (do not repeat or closely paraphrase any of these):
${pool.map((item) => `- [${item.board}] ${item.code} | ${item.initiative} | ${item.title}`).join('\n')}

Write ${wanted.departures + 2} departures and ${wanted.arrivals + 2} arrivals (a few spares, in order of preference)
from the strongest candidates in the brief. Skip any candidate the brief does not support with an official URL.`,
      },
    ],
  });
  assertAnswered(response, 'Drafting');
  if (!response.parsed_output) throw new Error('Drafting returned no structured output.');
  return response.parsed_output.entries;
}

const kebab = (value) =>
  value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');

const sameUrl = (a, b) => a.replace(/\/+$/, '') === b.replace(/\/+$/, '');

async function resolves(url) {
  try {
    const response = await fetch(url, {
      redirect: 'follow',
      headers: { 'user-agent': 'Mozilla/5.0 (Terminal Promises content check)' },
      signal: AbortSignal.timeout(20_000),
    });
    // Some official sites refuse automated clients; that does not mean the page is gone.
    return response.status < 400 || [401, 403, 405, 429].includes(response.status);
  } catch {
    return false;
  }
}

async function main() {
  if (!process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN) {
    throw new Error('Set ANTHROPIC_API_KEY to run the refresh.');
  }
  const pool = JSON.parse(await readFile(POOL_PATH, 'utf8'));
  const existing = pool.map((item) => `- ${item.code} ${item.initiative}: ${item.title}`).join('\n');

  console.log(`Researching (${wanted.departures} departures, ${wanted.arrivals} arrivals wanted)...`);
  const { brief, urls } = await research(existing);
  console.log(`Research found ${urls.size} official URLs.`);
  if (urls.size === 0 || brief === '') throw new Error('Research returned no usable sources.');

  console.log('Drafting entries...');
  const drafts = await draft(brief, urls, pool);

  const accepted = [];
  const rejected = [];
  const taken = new Set(pool.map((item) => item.id));
  for (const raw of drafts) {
    const item = {
      id: '',
      board: raw.board,
      code: raw.code.trim().toUpperCase(),
      initiative: raw.initiative.trim().toUpperCase(),
      title: raw.title.trim(),
      body: raw.body.trim(),
      target: raw.target.trim(),
      statuses: raw.statuses.map((status) => status.trim().toUpperCase()),
      dossier: raw.dossier.trim(),
      ...(raw.board === 'arrivals' ? { slipped: raw.slipped.trim() } : {}),
      sourceLabel: raw.sourceLabel.trim(),
      sourceUrl: raw.sourceUrl.trim(),
      addedAt: today,
    };
    let id = kebab(item.title) || kebab(`${item.code} ${item.initiative}`);
    for (let suffix = 2; taken.has(id); suffix += 1) id = `${kebab(item.title)}-${suffix}`;
    item.id = id;

    const label = `[${item.board}] ${item.code} ${item.initiative}`;
    if (accepted.filter((entry) => entry.board === item.board).length >= wanted[item.board]) continue;
    const problems = validateItem(item);
    if (![...urls].some((url) => sameUrl(url, item.sourceUrl))) problems.push('source URL was not among the search results');
    if (problems.length === 0) {
      const poolProblems = validatePool([...pool, ...accepted, item]).filter((problem) => problem.startsWith(`${id}:`));
      problems.push(...poolProblems);
    }
    if (problems.length === 0 && !skipLinkCheck && !(await resolves(item.sourceUrl))) problems.push(`source URL does not resolve: ${item.sourceUrl}`);
    if (problems.length > 0) {
      rejected.push({ label, problems });
      continue;
    }
    taken.add(id);
    accepted.push(item);
  }

  const lines = [
    `## Board content refresh, ${today}`,
    '',
    `Proposed by the weekly **Refresh board content** workflow. ${accepted.length} new entr${accepted.length === 1 ? 'y' : 'ies'} passed every check:`,
    'the flap length and character limits, allowed statuses, no duplicates, and an official source URL that the research',
    'actually found and that resolves. Please read each one for accuracy and tone before merging; edit or delete freely.',
    '',
    ...accepted.flatMap((item) => [
      `### ${item.board === 'departures' ? 'Departure' : 'Arrival'}: ${item.title}`,
      `\`${item.code}\` · \`${item.initiative}\` · target ${item.target} · ${item.statuses.join(' → ')}`,
      '',
      `> ${item.dossier}`,
      ...(item.slipped ? ['', `Schedule history: ${item.slipped}`] : []),
      '',
      `Source: [${item.sourceLabel}](${item.sourceUrl})`,
      '',
    ]),
    ...(rejected.length > 0
      ? ['<details><summary>Drafts rejected by the checks</summary>', '', ...rejected.map(({ label, problems }) => `- ${label}: ${problems.join('; ')}`), '', '</details>', '']
      : []),
    '<details><summary>Research brief</summary>',
    '',
    brief,
    '',
    '</details>',
  ];
  await writeFile(SUMMARY_PATH, `${lines.join('\n')}\n`);
  console.log(`Accepted ${accepted.length}, rejected ${rejected.length}. Summary: ${SUMMARY_PATH}`);
  for (const { label, problems } of rejected) console.log(`  rejected ${label}: ${problems.join('; ')}`);

  if (accepted.length > 0 && !dryRun) {
    await writeFile(POOL_PATH, `${JSON.stringify([...pool, ...accepted], null, 2)}\n`);
  }
  await setOutput('added', dryRun ? 0 : accepted.length);
}

main().catch(async (error) => {
  if (error instanceof Anthropic.AuthenticationError) console.error('Anthropic API key was rejected.');
  else if (error instanceof Anthropic.RateLimitError) console.error('Anthropic API rate limit reached; try again later.');
  else if (error instanceof Anthropic.APIError) console.error(`Anthropic API error ${error.status}: ${error.message}`);
  else console.error(error instanceof Error ? error.message : error);
  await setOutput('added', 0);
  process.exitCode = 1;
});
