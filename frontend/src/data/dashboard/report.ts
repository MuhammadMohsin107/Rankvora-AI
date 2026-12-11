import { hiddenPillarKeys } from '../../config/modules';
import { api } from '../../lib/api';

/** Downloads the latest audit as a CSV, without the pillars this customer cannot see. */
export async function downloadDashboardReport(): Promise<void> {
  await downloadReportCsv();
}

/** Downloads one analysis as a CSV (the latest when none is named), compared with `previousId` when given. */
export async function downloadReportCsv({ auditId, previousId }: { auditId?: number; previousId?: number } = {}): Promise<void> {
  const params = new URLSearchParams();
  if (auditId !== undefined) params.set('auditId', String(auditId));
  if (previousId !== undefined) params.set('previousId', String(previousId));
  const hidden = hiddenPillarKeys();
  if (hidden.length > 0) params.set('exclude', hidden.join(','));
  const query = params.size > 0 ? `?${params.toString()}` : '';
  const { blob, filename } = await api.download(`/reports/export${query}`, 'rankvora-ai-report.csv');
  saveFile(blob, filename);
}

/** Hands a file the app made or fetched to the browser to save. */
export function saveFile(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Revoked on the next tick: Safari cancels an in-flight download if the URL is released in the click's own task.
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}
