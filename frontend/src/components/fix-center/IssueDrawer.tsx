/**
 * ─── One issue, read beside the list ─────────────────────────────────
 *
 * What the audit found, why it matters, what to do and the evidence for it, with the changes that can
 * be made to its status and the way to the page that analyses it.
 */
import { Link } from 'react-router-dom';
import { ArrowRight, X } from 'lucide-react';
import type { FindingRow } from '../../data/api.types';
import type { FindingStatus } from '../../data/findings.repository';
import { routeFor } from '../../data/dashboard/dashboard.repository';
import type { PillarKey } from '../../data/dashboard/dashboard.types';
import { subPillarLabel } from '../../data/pillarMeta';
import Badge from '../polaris/Badge';
import { severityTone } from '../dashboard/scoreTone';
import Modal, { secondaryButton } from './Modal';
import { ACTION_LABEL, STATUS_LABEL, STATUS_TONE, actionsFor, affectedText, areaLabel } from './model';

/** Affected items named in the panel; the rest are on the page that analyses them. */
const ITEMS_SHOWN = 8;

/** The names the check recorded on the finding itself, where it recorded any. */
function affectedItems(rows: unknown): string[] {
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((row) => {
    const cells = (row as { cells?: Record<string, unknown> } | null)?.cells;
    const name = [cells?.name, cells?.title, cells?.url, cells?.path].find((value) => typeof value === 'string' && value.trim());
    return typeof name === 'string' ? [name] : [];
  });
}

const heading = 'text-[11px] font-semibold text-surface-500';
const body = 'mt-1 text-[12px] leading-[1.55] text-surface-700';

export default function IssueDrawer({
  finding,
  busy,
  onClose,
  onStatus,
}: {
  finding: FindingRow;
  busy: boolean;
  onClose: () => void;
  onStatus: (status: FindingStatus) => void;
}) {
  const severity = severityTone[finding.severity];
  const items = affectedItems(finding.evidenceRows);
  const area = subPillarLabel(finding.pillar as PillarKey, finding.subPillar);

  return (
    <Modal labelledBy="issue-drawer-title" placement="side" onClose={onClose}>
      <div className="flex items-start justify-between gap-3 border-b border-surface-200 px-4 py-3">
        <div className="min-w-0">
          <p className={heading}>{areaLabel(finding)}</p>
          <h2 id="issue-drawer-title" className="mt-0.5 text-[14px] font-semibold tracking-[-0.01em] text-surface-950">{finding.title}</h2>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <span className={`rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold ${severity.chip}`}>{severity.label}</span>
            <Badge tone={STATUS_TONE[finding.status]}>{STATUS_LABEL[finding.status]}</Badge>
            <span className="text-[11.5px] text-surface-500">{affectedText(finding)}</span>
          </div>
          {finding.status !== 'open' && finding.statusChangedAt && (
            <p className="mt-1 text-[11px] text-surface-500">
              Marked {STATUS_LABEL[finding.status].toLowerCase()} on {new Date(finding.statusChangedAt).toLocaleDateString()}
            </p>
          )}
        </div>
        <button
          type="button"
          data-autofocus
          onClick={onClose}
          aria-label="Close issue detail"
          className="flex h-7 w-7 flex-shrink-0 cursor-pointer items-center justify-center rounded-md text-surface-500 hover:bg-surface-100 hover:text-surface-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
        >
          <X size={15} aria-hidden="true" />
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3">
        {finding.details?.notChecked && (
          <p className="rounded-md bg-surface-100 px-2.5 py-2 text-[12px] text-surface-600">
            This records something that could not be checked. It is not a problem found in your store.
          </p>
        )}
        <section>
          <h3 className={heading}>What is wrong</h3>
          <p className={body}>{finding.problem ?? finding.why}</p>
        </section>
        {finding.problem && (
          <section>
            <h3 className={heading}>Why it matters</h3>
            <p className={body}>{finding.why}</p>
          </section>
        )}
        <section>
          <h3 className={heading}>What to do</h3>
          <p className={body}>{finding.recommendation}</p>
        </section>
        {finding.evidence.length > 0 && (
          <section>
            <h3 className={heading}>Evidence</h3>
            <ul className={`${body} list-disc space-y-0.5 pl-4`}>
              {finding.evidence.map((line, index) => <li key={index}>{line}</li>)}
            </ul>
          </section>
        )}
        {items.length > 0 && (
          <section>
            <h3 className={heading}>Affected items</h3>
            <ul className={`${body} space-y-0.5`}>
              {items.slice(0, ITEMS_SHOWN).map((name, index) => <li key={index} className="truncate">{name}</li>)}
            </ul>
            {items.length > ITEMS_SHOWN && <p className="mt-1 text-[11.5px] text-surface-500">and {(items.length - ITEMS_SHOWN).toLocaleString()} more on the {area} page</p>}
          </section>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-surface-200 px-4 py-3">
        <div className="flex flex-wrap gap-2">
          {actionsFor(finding.status).map((status) => (
            <button key={status} type="button" className={secondaryButton} disabled={busy} onClick={() => onStatus(status)}>
              {ACTION_LABEL[status]}
            </button>
          ))}
        </div>
        <Link
          to={routeFor(finding.pillar as PillarKey, finding.subPillar)}
          className="inline-flex items-center gap-1 rounded text-[12px] font-semibold text-brand-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
        >
          Open {area}
          <ArrowRight size={13} aria-hidden="true" />
        </Link>
      </div>
    </Modal>
  );
}
