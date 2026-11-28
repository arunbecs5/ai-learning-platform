import { useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Menu, Moon, Sun } from 'lucide-react';
import { health } from '../../api/endpoints';
import { resolveNav } from '../../lib/nav';
import { useThemeStore } from '../../store/theme';
import { useUiStore } from '../../store/ui';
import { Badge } from '../ui/Badge';
import { Breadcrumb, type Crumb } from '../ui/Breadcrumb';
import { Button } from '../ui/Button';
import { StatusIndicator } from '../ui/StatusIndicator';

export function TopBar() {
  const { pathname } = useLocation();
  const theme = useThemeStore((s) => s.theme);
  const toggleTheme = useThemeStore((s) => s.toggle);
  const setMobileOpen = useUiStore((s) => s.setMobileOpen);
  const { data, isLoading, isError } = useQuery({ queryKey: ['health'], queryFn: health, refetchInterval: 30_000 });

  const { group, item } = resolveNav(pathname);
  const crumbs: Crumb[] = [{ label: 'Workspace', to: '/' }];
  if (group && group.label !== 'Overview') crumbs.push({ label: group.label });
  crumbs.push({ label: item?.label ?? 'Not found' });

  const apiStatus = isLoading ? 'loading' : isError ? 'error' : data?.status === 'ok' ? 'ok' : 'warning';
  const apiLabel = isLoading ? 'Checking API' : isError ? 'API unreachable' : data?.status === 'ok' ? 'API online' : 'API degraded';

  return (
    <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border bg-surface px-4">
      <div className="flex min-w-0 items-center gap-2">
        <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Open navigation">
          <Menu className="h-4 w-4" />
        </Button>
        <Breadcrumb items={crumbs} />
      </div>
      <div className="flex shrink-0 items-center gap-3">
        <StatusIndicator status={apiStatus} label={apiLabel} className="hidden sm:inline-flex" />
        <Badge variant="warning" title="Synthetic data. Not for production use.">
          Demo environment
        </Badge>
        <Button
          variant="outline"
          size="icon"
          onClick={toggleTheme}
          aria-label={theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme'}
          title={theme === 'light' ? 'Dark theme' : 'Light theme'}
        >
          {theme === 'light' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
        </Button>
      </div>
    </header>
  );
}
