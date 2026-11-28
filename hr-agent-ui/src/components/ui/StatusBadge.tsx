import { statusVariant } from '../../lib/format';
import { Badge } from './Badge';

export function StatusBadge({ status, className }: { status?: string | null; className?: string }) {
  return (
    <Badge variant={statusVariant(status)} className={className}>
      {status || 'unknown'}
    </Badge>
  );
}
