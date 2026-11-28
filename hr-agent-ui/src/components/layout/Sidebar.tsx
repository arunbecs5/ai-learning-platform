import { NavLink } from 'react-router-dom';
import { ChevronsLeft, ChevronsRight, Hexagon, X } from 'lucide-react';
import { NAV_GROUPS } from '../../lib/nav';
import { cn } from '../../lib/utils';
import { useUiStore } from '../../store/ui';

interface SidebarProps {
  /** When true, renders the expanded mobile drawer variant (never collapsed). */
  mobile?: boolean;
}

export function Sidebar({ mobile = false }: SidebarProps) {
  const collapsedState = useUiStore((s) => s.sidebarCollapsed);
  const toggle = useUiStore((s) => s.toggleSidebar);
  const setMobileOpen = useUiStore((s) => s.setMobileOpen);
  const collapsed = mobile ? false : collapsedState;

  return (
    <aside
      className={cn(
        'flex h-full flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground transition-[width] duration-200',
        collapsed ? 'w-16' : 'w-64',
      )}
      aria-label="Primary"
    >
      <div className={cn('flex h-14 shrink-0 items-center border-b border-sidebar-border px-3', collapsed ? 'justify-center' : 'justify-between')}>
        <div className="flex items-center gap-2 overflow-hidden">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <Hexagon className="h-4 w-4" aria-hidden />
          </span>
          {!collapsed && (
            <div className="min-w-0 leading-tight">
              <p className="truncate text-sm font-semibold text-foreground">AI Agent Platform POC</p>
              <p className="truncate text-[11px] text-muted-foreground">AI Operations Console</p>
            </div>
          )}
        </div>
        {mobile && (
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            aria-label="Close navigation"
            className="rounded-md p-1.5 text-muted-foreground hover:bg-muted"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      <nav className="flex-1 overflow-y-auto px-2 py-3" aria-label="Main navigation">
        {NAV_GROUPS.map((group) => (
          <div key={group.label} className="mb-4">
            {collapsed ? (
              <div className="mx-2 mb-1 border-t border-sidebar-border first:border-t-0" aria-hidden />
            ) : (
              <p className="mb-1 px-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{group.label}</p>
            )}
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                return (
                  <li key={item.path}>
                    <NavLink
                      to={item.path}
                      end
                      title={collapsed ? item.label : undefined}
                      aria-label={collapsed ? item.label : undefined}
                      onClick={() => setMobileOpen(false)}
                      className={({ isActive }) =>
                        cn(
                          'group flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm transition-colors',
                          collapsed && 'justify-center px-0 py-2',
                          isActive
                            ? 'bg-primary/10 font-medium text-primary'
                            : 'text-sidebar-foreground hover:bg-muted hover:text-foreground',
                        )
                      }
                    >
                      <Icon className="h-4 w-4 shrink-0" aria-hidden />
                      {!collapsed && <span className="truncate">{item.label}</span>}
                    </NavLink>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      {!mobile && (
        <div className="shrink-0 border-t border-sidebar-border p-2">
          <button
            type="button"
            onClick={toggle}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-expanded={!collapsed}
            className={cn(
              'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-sm text-muted-foreground hover:bg-muted hover:text-foreground',
              collapsed && 'justify-center px-0',
            )}
          >
            {collapsed ? <ChevronsRight className="h-4 w-4" /> : <ChevronsLeft className="h-4 w-4" />}
            {!collapsed && <span>Collapse</span>}
          </button>
        </div>
      )}
    </aside>
  );
}
