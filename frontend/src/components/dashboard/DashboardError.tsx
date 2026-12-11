import { AlertCircle } from 'lucide-react';
import Button from '../../components/polaris/Button';

interface Props {
  message?: string;
  onRetry?: () => void;
}

export default function DashboardError({ message, onRetry }: Props) {
  return (
    <div className="page-shell">
      <div className="card flex min-h-[240px] flex-col items-center justify-center p-6 text-center">
        <div className="mb-2.5 flex h-10 w-10 items-center justify-center rounded-lg bg-critical-50">
          <AlertCircle size={20} className="text-critical-500" />
        </div>
        <h2 className="mb-1 text-[13px] font-semibold text-surface-950">
          Unable to load dashboard
        </h2>
        {message && <p className="mb-3 max-w-md text-[12px] text-surface-600">{message}</p>}
        {onRetry && (
          <Button variant="primary" onClick={onRetry}>
            
            Try Again
          </Button>
        )}
      </div>
    </div>
  );
}
