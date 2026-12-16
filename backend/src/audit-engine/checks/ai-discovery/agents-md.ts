import type { AuditCheck, SubPillarEvidenceRow, SubPillarFindingResult, SubPillarResult } from '../../types.js';
import { unavailableResult } from '../../types.js';
import { scoreSubPillar } from '../../scoring.js';
import type { StoreSnapshot } from '../../store-data/types.js';
import type { FetchedResource } from '../../storefront/types.js';
// The shared vocabulary, not a local copy. This was the one AI Discovery check still declaring
// its own 'Healthy' / 'Needs Work' — the exact drift shared/status.ts exists to prevent, since a
// check emitting anything outside it produces rows no filter can select and that render with no
// status colour. The strings matched by luck; they would not have survived a rename.
import { HEALTHY, NEEDS_WORK, coveragePct } from '../shared/status.js';
import { isShopifyDefaultAgentFile } from './shopify-default-agent-file.js';
import { redirectsOffHost, unreadableReason } from './unreadable.js';

/**
 * ─── AI Discovery · agents.md / llms.txt ─────────────────────────────
 * Requests the two agent-facing files at the storefront root and reports what came back.
 *
 * SHOPIFY SERVES BOTH BY DEFAULT (May 2026), so a file that answers is not necessarily one the
 * merchant wrote. Shopify's own file is recognised and named as such. It is still healthy: it is
 * served, it is complete and an agent can act on it. A theme template (agents.md.liquid,
 * llms.txt.liquid) replaces it. A missing file is therefore unusual: something is intercepting the
 * path, or the domain is not served by Shopify's online store.
 *
 * THIS CHECK IS WHERE A PASSWORD-GATED STORE WOULD PRODUCE ITS MOST CONVINCING LIE.
 * Shopify's access gate answers EVERY url with HTTP 200 and the password page — so on a gated
 * store `/agents.md` returns 200 and roughly 11KB of real HTML. A check that reasoned from the
 * status code, or from "is the body non-empty", would report both files as present and
 * substantial on a store that has neither. The crawler flags each gated response and withholds
 * its body for exactly this reason, and this check treats a gated response as NOT MEASURED rather
 * than as evidence of anything.
 *
 * A 404 is a real, measured answer: the file is genuinely absent. That is a finding, not an
 * unavailability — the distinction being that Rankvora AI looked and the server told it.
 *
 * WHAT COUNTS AS PRESENT
 * A 2xx response, not gated, whose body has actual content and is not HTML. A missing file is
 * typically answered with the 404 page as HTML with a 404 status; some themes answer 200 with an
 * HTML error page, which is why content type is checked as well as status.
 */

/** Below this a file exists but says nothing an agent could use. */
const MIN_USEFUL_BYTES = 40;

/**
 * The file's real size in bytes.
 *
 * `String.length` counts UTF-16 code units, NOT bytes, and this check reported it under a label
 * that said "bytes". A file containing ten em dashes came out twenty bytes short; a store writing
 * in Urdu, Arabic or Chinese — where almost every character is two or three bytes — would have
 * seen a 12KB file described as roughly 4KB, and MIN_USEFUL_BYTES would have called a perfectly
 * substantial file thin. The number was always measured, never invented; it was the unit that was
 * wrong, which is the harder kind of error to notice.
 */
function byteLength(text: string): number {
  return Buffer.byteLength(text, 'utf8');
}

interface Assessment {
  present: boolean;
  status: string;
  detail: string;
  recommendation: string;
  /** True when the response could not be interpreted at all — excluded from scoring. */
  unmeasurable: boolean;
  /** True when the served file is the one Shopify writes itself. */
  shopifyDefault?: boolean;
}

function assess(resource: FetchedResource | null, filename: string): Assessment {
  // No HTTP answer to reason from — a failed request, a loop, or a redirect to another host, which
  // the crawler does not follow. These used to reach the status branches below and read "HTTP 0".
  const unreadable = resource ? unreadableReason(resource) : 'Rankvora AI could not reach this URL';
  if (!resource || unreadable) {
    return {
      present: false,
      status: NEEDS_WORK,
      detail: unreadable ?? 'Rankvora AI could not reach this URL',
      recommendation: redirectsOffHost(resource)
        ? `Rankvora AI did not read /${filename} because it redirects away from your storefront, so its contents were not checked. Serving the file from your own domain lets the audit verify it.`
        : `Could not be checked — Rankvora AI could not load /${filename}. Run the audit again.`,
      unmeasurable: true,
    };
  }

  // The gate's 200 is not the file's 200.
  if (resource.passwordGated) {
    return {
      present: false,
      status: NEEDS_WORK,
      detail: 'Storefront password page was returned instead of the file',
      recommendation: `Could not be checked while the storefront is password protected — /${filename} cannot be distinguished from the password screen.`,
      unmeasurable: true,
    };
  }

  if (resource.status === 404 || resource.status === 410) {
    return {
      present: false,
      status: NEEDS_WORK,
      detail: `HTTP ${resource.status} — the file is not published`,
      recommendation: `Shopify serves /${filename} by default, so find what is stopping it: a domain that does not point at your Shopify online store, or something in front of it. The Publishing page shows what each address returns.`,
      unmeasurable: false,
    };
  }

  if (resource.status < 200 || resource.status >= 300) {
    return {
      present: false,
      status: NEEDS_WORK,
      detail: `HTTP ${resource.status}`,
      recommendation: `The server answered /${filename} with HTTP ${resource.status}. Shopify serves this file by default, so something is intercepting the path.`,
      unmeasurable: false,
    };
  }

  const body = resource.body ?? '';
  const looksHtml = /^\s*<(!doctype|html)\b/i.test(body) || /text\/html/i.test(resource.contentType ?? '');
  if (looksHtml) {
    // 200 + HTML at a .md/.txt path is a theme's catch-all page, not the file.
    return {
      present: false,
      status: NEEDS_WORK,
      detail: 'The server returned an HTML page rather than the file',
      recommendation: `/${filename} is answering with an HTML page instead of a text file. Shopify serves this file by default, so something is intercepting the path.`,
      unmeasurable: false,
    };
  }

  // Trimmed for the SUBSTANCE test — a file of forty newlines gives an agent nothing — but the
  // size reported below is the whole body, because that is the file the server actually served.
  if (byteLength(body.trim()) < MIN_USEFUL_BYTES) {
    return {
      present: true,
      status: NEEDS_WORK,
      detail: `Published but only ${byteLength(body.trim())} bytes of content`,
      recommendation: `Expand /${filename} — an almost-empty file gives an agent nothing to act on. The Publishing page has a ready-made template, or delete your theme’s template to get Shopify’s default back.`,
      unmeasurable: false,
    };
  }

  const shopifyDefault = isShopifyDefaultAgentFile(body);
  return {
    present: true,
    status: HEALTHY,
    detail: shopifyDefault ? `Published — Shopify’s default file, ${byteLength(body)} bytes` : `Published, ${byteLength(body)} bytes`,
    shopifyDefault,
    // Empty, not an em dash. The dash is how a missing value is DISPLAYED — the evidence table
    // already renders one for an absent cell — and writing the character into the audit's own
    // data put a presentation decision inside the measurement, then shipped it through the API.
    recommendation: '',
    unmeasurable: false,
  };
}

export const agentsMdCheck: AuditCheck = {
  id: 'ai-discovery.agents-md',
  pillar: 'ai-discovery',
  subPillar: 'agents-md',

  execute(snapshot: StoreSnapshot): SubPillarResult {
    const crawl = snapshot.crawl;
    if (!crawl) {
      return unavailableResult('agents-md', 'Storefront crawling is switched off for this Rankvora AI instance, so agents.md and llms.txt could not be checked.');
    }

    const files = [
      { filename: 'agents.md', resource: crawl.agentsMd, label: 'agents.md' },
      { filename: 'llms.txt', resource: crawl.llmsTxt, label: 'llms.txt' },
    ];

    const assessments = files.map((file) => ({ ...file, assessment: assess(file.resource, file.filename) }));
    const measurable = assessments.filter((entry) => !entry.assessment.unmeasurable);

    // Nothing could be interpreted — gated, or the storefront was unreachable. Reported as not
    // measured, never as "no agent files", because those are different facts about the store.
    if (measurable.length === 0) {
      // The status Shopify actually answered, from whichever request was refused.
      const refused = [crawl.agentsMd, crawl.llmsTxt, ...crawl.failures].find((entry) => entry?.reason === 'temporarily_refused');
      return unavailableResult(
        'agents-md',
        refused
          ? `Your storefront answered HTTP ${refused.status}, which means “too busy, try again later”, so agents.md and llms.txt were not checked. Run the audit again later.`
          : crawl.passwordGated
          ? 'Your storefront is password protected, so every URL returns the password screen and Rankvora AI cannot tell whether agents.md or llms.txt exist. Remove the password under Online Store → Preferences in Shopify, then run the audit again.'
          : 'Rankvora AI could not reach your storefront, so it could not check whether agents.md or llms.txt exist.',
      );
    }

    const rows: SubPillarEvidenceRow[] = assessments.map((entry) => ({
      id: `file:${entry.filename}`,
      status: entry.assessment.unmeasurable ? NEEDS_WORK : entry.assessment.status,
      facet: entry.assessment.unmeasurable ? NEEDS_WORK : entry.assessment.status,
      cells: {
        signal: `/${entry.filename}`,
        detail: entry.assessment.detail,
        // NO `coverage`. A single file is published or it is not, and dressing that yes/no as
        // "100" under a Coverage header was a restatement of the Detail and Status beside it — a
        // percentage nobody measured, in a column that elsewhere in this pillar carries a real
        // ratio. The evidence table drops a column no row fills, so it no longer appears here.
        status: entry.assessment.unmeasurable ? NEEDS_WORK : entry.assessment.status,
        recommendation: entry.assessment.recommendation,
      },
      current: {
        label: 'Requested',
        value: entry.assessment.detail,
        meta: entry.resource ? entry.resource.url : `${crawl.origin}/${entry.filename}`,
      },
      // Only when there is something to recommend. A healthy file has nothing, and an empty
      // "Recommendation:" row in the investigation drawer states that badly.
      ...(entry.assessment.recommendation
        ? { suggested: { label: 'Recommendation', value: entry.assessment.recommendation } }
        : {}),
    }));

    const analyzed = measurable.length;
    const defaults = measurable.filter((entry) => entry.assessment.shopifyDefault).map((entry) => `/${entry.filename}`);
    const defaultNote = defaults.length > 0
      ? ` Shopify’s own default is being served for ${defaults.join(' and ')}; you can replace it from the Publishing page.`
      : '';
    const healthy = measurable.filter((entry) => entry.assessment.status === HEALTHY).length;
    const absent = measurable.filter((entry) => !entry.assessment.present);
    const findings: SubPillarFindingResult[] = [];

    if (absent.length > 0) {
      findings.push({
        title: absent.length === measurable.length
          ? 'No agent-readable instructions published'
          : 'One agent-readable file is missing',
        // Neither file is an established standard yet, so an absent file is an opportunity rather
        // than a defect. Scoring it 'high' would put a store in the red for not adopting a
        // convention most of the web has not adopted either.
        severity: 'low',
        affectedCount: absent.length,
        affectedLabel: absent.length === 1 ? 'file' : 'files',
        scoreLift: Math.round((absent.length / analyzed) * 100),
        resolutionType: 'content',
        problem: `${absent.map((entry) => `/${entry.filename}`).join(' and ')} ${absent.length === 1 ? 'is' : 'are'} not served at your storefront root.`,
        why: 'AI shopping assistants increasingly look for a plain-text file at a known path describing what a site sells and how it may be used. Without one they fall back to guessing from your HTML, which gives you no say in how your store is represented.',
        recommendation: 'Shopify serves these files by default, so first find what is stopping them (the domain, or something in front of your store). To replace them with your own wording, copy a template from the Publishing page into your theme.',
        evidence: absent.map((entry) => `${crawl.origin}/${entry.filename}: ${entry.assessment.detail}.`),
        evidenceRows: rows,
        details: { issueType: NEEDS_WORK },
      });
    }

    const thin = measurable.filter((entry) => entry.assessment.present && entry.assessment.status !== HEALTHY);
    if (thin.length > 0) {
      findings.push({
        title: 'Agent instruction file is too thin to be useful',
        severity: 'low',
        affectedCount: thin.length,
        affectedLabel: 'files',
        scoreLift: Math.round((thin.length / analyzed) * 100),
        resolutionType: 'content',
        problem: `${thin.map((entry) => `/${entry.filename}`).join(' and ')} exists but contains almost no content.`,
        why: 'An empty file is worse than none: it signals the convention is supported while giving an agent nothing to read.',
        recommendation: 'Describe what you sell, your main collections, and your shipping and returns terms. The Publishing page builds a template from your catalogue.',
        evidence: thin.map((entry) => `${crawl.origin}/${entry.filename}: ${entry.assessment.detail}.`),
        details: { issueType: NEEDS_WORK },
      });
    }

    const skipped = assessments.filter((entry) => entry.assessment.unmeasurable);

    /**
     * A file that could not be read gets a finding of its own.
     *
     * Without one its row was an orphan: it carried NEEDS_WORK — the vocabulary's only word for a
     * row wanting attention — while the issue total stayed at zero, so the table offered a filter
     * that selected a row the header said did not exist. Worse, findingForRow() falls back to
     * matching on status when no finding claims a row, so pressing Investigate on an unreadable
     * file opened the drawer for whichever unrelated finding happened to share the status.
     *
     * IT DOES NOT MOVE THE SCORE, and must not: `analyzed` and `healthy` already exclude these
     * files, and 'low' severity caps at 100 (see SEVERITY_CAP), so this adds a thing to do without
     * scoring a store on something Rankvora AI never managed to measure. scoreLift is 0 for the same
     * reason — reading the file changes what is known, not what is passing.
     */
    if (skipped.length > 0) {
      findings.push({
        title: skipped.length === 1 ? 'One agent-readable file could not be checked' : 'The agent-readable files could not be checked',
        severity: 'low',
        affectedCount: skipped.length,
        affectedLabel: skipped.length === 1 ? 'file' : 'files',
        scoreLift: 0,
        resolutionType: 'content',
        problem: `${skipped.map((entry) => `/${entry.filename}`).join(' and ')} could not be read, so Rankvora AI cannot say whether ${skipped.length === 1 ? 'it exists' : 'they exist'}.`,
        why: 'This is not a finding about the file — it is the absence of one. Rankvora AI reports only what a request actually returned, and these requests returned nothing it could read, so the files are left out of the score rather than guessed at.',
        // Each skipped file's own advice: a redirect and a timeout need different things done.
        recommendation: crawl.passwordGated
          ? 'Remove the storefront password under Online Store → Preferences in Shopify, then run the audit again.'
          : [...new Set(skipped.map((entry) => entry.assessment.recommendation))].join(' '),
        evidence: skipped.map((entry) => `${crawl.origin}/${entry.filename}: ${entry.assessment.detail}.`),
        evidenceRows: rows.filter((row) => skipped.some((entry) => row.id === `file:${entry.filename}`)),
        details: { issueType: NEEDS_WORK, notChecked: true },
      });
    }

    return {
      subPillar: 'agents-md',
      status: 'ok',
      score: scoreSubPillar(analyzed, healthy, findings),
      analyzedCount: analyzed,
      healthyCount: healthy,
      details: {
        status: 'ok',
        summary: `${healthy} of ${analyzed} agent-readable ${analyzed === 1 ? 'file was' : 'files were'} found at your storefront root.${defaultNote}${skipped.length > 0 ? ` ${skipped.map((entry) => `/${entry.filename}`).join(' and ')} could not be checked.` : ''} Rankvora AI requested each file directly rather than inferring it.`,
        // Whole percent. `toFixed(1)` rendered "100.0% healthy" over a denominator of two files —
        // a decimal place implies a precision two measurements cannot carry.
        healthChip: `${coveragePct(healthy, analyzed)}% healthy`,
        contextLabel: 'Files published',
        contextValue: `${measurable.filter((entry) => entry.assessment.present).length} of ${analyzed}`,
        evidenceRows: rows,
      },
      findings,
    };
  },
};
