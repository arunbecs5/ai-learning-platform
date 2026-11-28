import { Construction } from 'lucide-react';
import type { ReactNode } from 'react';
import { Badge } from './Badge';

/** Marks a section that is intentionally not backed by an API yet. */
export function PlaceholderNotice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="rounded-lg border border-dashed border-border bg-muted/30 p-5">
      <div className="flex items-center gap-2">
        <Construction className="h-4 w-4 text-muted-foreground" aria-hidden />
        <h3 className="text-sm font-semibold">{title}</h3>
        <Badge variant="info">Placeholder</Badge>
      </div>
      <div className="mt-2 text-sm text-muted-foreground">{children}</div>
    </div>
  );
}
