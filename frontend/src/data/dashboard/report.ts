import { hiddenPillarKeys } from '../../config/modules';
import { api } from '../../lib/api';

/** Downloads the latest audit as a CSV, without the pillars this customer cannot see. */
export async function downloadDashboardReport(): Promise<void> {
  const hidden = hiddenPillarKeys();
  const query = hidden.length > 0 ? `?exclude=${hidden.join(',')}` : '';
  const { blob, filename } = await api.download(`/reports/export${query}`, 'rankvora-ai-report.csv');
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
