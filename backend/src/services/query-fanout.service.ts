import { randomUUID } from 'node:crypto';
import {
  askEngine,
  engineConfigured,
  engineFailureSentence,
  ENGINES,
  type EngineAnswer,
  type EngineId,
  type EngineLink,
} from '../lib/ai/engines/index.js';
import { isUnder, pageGroup, type PageGroup } from '../lib/page-groups.js';
import { prependToList, readList } from '../lib/saved-list.js';
import { ApiError } from '../middleware/error.js';
import { describeEngines, getSelectedEngines } from './ai-engines.service.js';
import { brandIdentity, type BrandIdentity } from './brand-identity.service.js';
import { listCompetitors, type Competitor } from './competitor.service.js';
import { findMention, readableText } from './prompt-tracking.service.js';

/**
 * ─── Query fan-out ───────────────────────────────────────────────────
 * One shopper question, asked of an engine that searches the web: which searches it ran, which pages it
 * read and cited, whether the store or a competitor came up, and what follows from that.
 *
 * Everything listed is what the engine reported. The suggested actions are fixed sentences chosen by
 * what was observed — none of them is written by a model, and none claims to know why a page was used.
 */

const DOCUMENT = 'ai-fanout';
const KEEP = 15;
const MAX_PAGES = 40;
const ANSWER_CHARS = 4_000;
const MAX_SEARCHES = 5;

export interface FanoutPage {
  url: string;
  title: string | null;
  domain: string;
  group: PageGroup;
  /** Cited by the answer, as opposed to only returned by a search. */
  cited: boolean;
}

export interface FanoutAnalysis {
  id: string;
  at: string;
  question: string;
  engine: EngineId;
  model: string;
  searched: boolean;
  queries: string[];
  pages: FanoutPage[];
  pagesOmitted: number;
  store: { named: boolean; cited: boolean; context: string | null };
  competitors: Array<{ domain: string; named: boolean; cited: boolean }>;
  answer: string;
  suggestionsHtml: string | null;
  actions: string[];
}

type Store = { id: number; name: string; url: string };

/** Cited pages first, then the rest the searches returned, each address once. */
function pagesOf(answer: EngineAnswer, own: string[], competitors: string[]): FanoutPage[] {
  const pages = new Map<string, FanoutPage>();
  const add = (entry: EngineLink, cited: boolean) => {
    if (!pages.has(entry.url)) pages.set(entry.url, { ...entry, group: pageGroup(entry.domain, own, competitors), cited });
  };
  for (const entry of answer.cited) add(entry, true);
  for (const entry of answer.sources) add(entry, false);
  return [...pages.values()];
}

const domainsIn = (pages: FanoutPage[], group: PageGroup) =>
  [...new Set(pages.filter((page) => page.group === group).map((page) => page.domain))].slice(0, 5).join(', ');

export function suggestedActions(analysis: Omit<FanoutAnalysis, 'actions'>): string[] {
  const { store, pages, queries, competitors, question, searched } = analysis;
  const actions: string[] = [];

  if (!searched) {
    actions.push('The assistant answered from what it already knew, without searching, so there are no searches or pages to work from. Ask something more specific or more recent to see what it searches for.');
  }
  if (store.cited) {
    const page = pages.find((entry) => entry.group === 'store');
    actions.push(`A page of yours was used${page ? ` (${page.url})` : ''}. Keep its facts, prices and availability current.`);
    if (!store.named) actions.push('Your page was used but your brand was not named. State your brand name clearly in that page’s title and opening text.');
  } else if (store.named) {
    actions.push('Your brand was named, but none of your pages was used. Check that your own site has a page answering this question, so assistants can read it from you.');
  } else {
    actions.push(`Your store was neither named nor cited. Publish or improve a page that answers “${question}” directly, with the facts a shopper would compare.`);
  }
  if (queries.length > 0) {
    actions.push(`Check that your store has a page matching each search the assistant ran, starting with ${queries.slice(0, 3).map((query) => `“${query}”`).join(', ')}.`);
  }

  const competitorPages = domainsIn(pages, 'competitor');
  const namedOnly = competitors.filter((entry) => entry.named && !entry.cited).map((entry) => entry.domain);
  if (competitorPages) actions.push(`Competitor pages were used (${competitorPages}). Read them and cover what they answer and you do not.`);
  if (namedOnly.length > 0) actions.push(`${namedOnly.join(', ')} came up in the answer. Compare their site with yours under Research, Competitors.`);

  const marketplaces = domainsIn(pages, 'marketplace');
  if (marketplaces) actions.push(`Marketplace listings were used (${marketplaces}). If you sell there, make sure those listings carry the same facts as your store.`);
  const editorial = domainsIn(pages, 'editorial');
  if (editorial) actions.push(`Reviews and editorial pages were used (${editorial}). These are the publications worth contacting about your products.`);
  const community = [domainsIn(pages, 'community'), domainsIn(pages, 'video')].filter(Boolean).join(', ');
  if (community) actions.push(`Community or video pages were used (${community}). Answer real questions there honestly, saying who you are.`);

  return actions;
}

function observe(answer: EngineAnswer, identity: BrandIdentity, competitors: Competitor[]) {
  const read = readableText(answer.text);
  const pages = pagesOf(answer, identity.domains, competitors.map((entry) => entry.domain));
  const context = [identity.brand, ...identity.aliases].map((term) => findMention(read, term)).find((found) => found !== null) ?? null;
  return {
    pages,
    store: { named: context !== null, cited: pages.some((page) => page.group === 'store'), context },
    competitors: competitors.map((competitor) => ({
      domain: competitor.domain,
      named: competitor.term !== null && findMention(read, competitor.term) !== null,
      cited: pages.some((page) => isUnder(page.domain, competitor.domain)),
    })),
  };
}

export async function getFanouts(store: Store) {
  const [selected, analyses] = await Promise.all([getSelectedEngines(store.id), readList<FanoutAnalysis>(store.id, DOCUMENT)]);
  return { engines: describeEngines(selected), analyses };
}

export async function runFanout(store: Store, question: string, engine: EngineId): Promise<FanoutAnalysis> {
  const { label } = ENGINES[engine];
  if (!engineConfigured(engine)) throw new ApiError(400, `${label} is not set up on this installation.`, 'ENGINE_NOT_CONFIGURED');
  if (!ENGINES[engine].webSearch()) {
    throw new ApiError(400, `${label} is asked without web search here, so it has no searches to show. Choose another assistant.`, 'ENGINE_CANNOT_SEARCH');
  }

  const result = await askEngine(engine, question, { search: true, maxSearches: MAX_SEARCHES });
  if (!result.ok) throw new ApiError(502, `${engineFailureSentence(engine, result.reason)} Nothing was saved.`, 'ENGINE_FAILED');

  const [identity, competitors] = await Promise.all([brandIdentity(store), listCompetitors(store.id)]);
  const { answer } = result;
  const observed = observe(answer, identity, competitors);

  const analysis: Omit<FanoutAnalysis, 'actions'> = {
    id: randomUUID(),
    at: new Date().toISOString(),
    question,
    engine,
    model: answer.model,
    searched: answer.searched,
    queries: answer.queries.slice(0, 12),
    pages: observed.pages.slice(0, MAX_PAGES),
    pagesOmitted: Math.max(0, observed.pages.length - MAX_PAGES),
    store: observed.store,
    competitors: observed.competitors,
    answer: answer.text.length > ANSWER_CHARS ? `${answer.text.slice(0, ANSWER_CHARS)}…` : answer.text,
    suggestionsHtml: answer.suggestionsHtml,
  };
  // Actions read the whole list of pages, including any past the saved cap.
  const complete: FanoutAnalysis = { ...analysis, actions: suggestedActions({ ...analysis, pages: observed.pages }) };
  await prependToList(store.id, DOCUMENT, complete, KEEP);
  return complete;
}
