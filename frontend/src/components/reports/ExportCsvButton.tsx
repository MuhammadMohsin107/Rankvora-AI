import { useState } from 'react';
import { Download } from 'lucide-react';
import { downloadReportCsv } from '../../data/dashboard/report';
import Button from '../polaris/Button';
import { useToast } from '../Toast';

/** One analysis as a CSV file, compared with `previousId` when one is named. */
export default function ExportCsvButton({ auditId, previousId }: { auditId: number; previousId?: number }) {
  const toast = useToast();
  const [exporting, setExporting] = useState(false);

  const run = async () => {
    setExporting(true);
    try {
      await downloadReportCsv({ auditId, previousId });
    } catch (error) {
      toast(error instanceof Error ? error.message : 'The report could not be downloaded.', { error: true });
    } finally {
      setExporting(false);
    }
  };

  return (
    <Button variant="secondary" loading={exporting} onClick={() => void run()}>
      <span className="inline-flex items-center gap-1.5">
        <Download size={14} aria-hidden="true" />
        Export CSV
      </span>
    </Button>
  );
}
