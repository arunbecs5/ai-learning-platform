import { Link } from 'react-router-dom';
import { Construction, SearchX } from 'lucide-react';
import { resolveNav, type NavItem } from '../lib/nav';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card, CardContent } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { PageHeader } from '../components/ui/PageHeader';
import { API_BASE } from '../api/client';

/** Generic placeholder for routes whose backend/API is planned for a later phase. No fake data. */
export function ScaffoldPage({ item }: { item: NavItem }) {
  const Icon = item.icon;
  const isLearn = resolveNav(item.path).group?.label === 'Learning Center';
  return (
    <>
      <PageHeader
        title={item.label}
        description={item.description}
        actions={<Badge variant="info">{isLearn ? 'Content coming soon' : 'Scaffold'}</Badge>}
      />
      <Card>
        <CardContent>
          <EmptyState
            icon={<Icon className="h-5 w-5" aria-hidden />}
            title={isLearn ? 'Coming in next phase' : 'Scaffold: API not yet available'}
            description={
              isLearn
                ? 'This learning module will be authored in an upcoming phase.'
                : `${item.label} will be connected to a backend API in an upcoming phase. No data is shown until real endpoints exist.`
            }
            action={
              <Link to="/">
                <Button variant="outline" size="sm">
                  Back to dashboard
                </Button>
              </Link>
            }
          />
          <p className="mt-4 flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
            <Construction className="h-3.5 w-3.5" aria-hidden />
            Backend: <code className="font-mono">{API_BASE}</code>
          </p>
        </CardContent>
      </Card>
    </>
  );
}

export function NotFoundPage() {
  return (
    <EmptyState
      icon={<SearchX className="h-5 w-5" aria-hidden />}
      title="Page not found"
      description="The page you requested does not exist."
      action={
        <Link to="/">
          <Button size="sm">Go to dashboard</Button>
        </Link>
      }
    />
  );
}
