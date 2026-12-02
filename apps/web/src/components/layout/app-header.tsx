'use client';

import { usePathname } from 'next/navigation';
import { Separator } from '@/components/ui/separator';
import { Skeleton } from '@/components/ui/skeleton';
import { SidebarTrigger } from '@/components/ui/sidebar';
import { useProjects } from '@/lib/queries/projects';

const TITLES: Record<string, string> = {
  '/': 'Dashboard',
  '/tokens': 'Tokens MCP',
  '/users': 'Usuários',
  '/usage': 'Uso & Cotas',
};

export function AppHeader() {
  const pathname = usePathname();
  const { data: projects, isPending } = useProjects();

  let crumbs: (string | null)[];
  if (pathname.startsWith('/projects/')) {
    const slug = decodeURIComponent(pathname.split('/')[2] ?? '');
    crumbs = [
      'Projetos',
      isPending ? null : (projects?.find((p) => p.slug === slug)?.name ?? 'Projeto'),
    ];
  } else {
    crumbs = [TITLES[pathname] ?? 'VitalsPulse'];
  }

  return (
    <header className="bg-background/80 sticky top-0 z-10 flex h-14 shrink-0 items-center gap-2 border-b px-4 backdrop-blur">
      <SidebarTrigger className="-ml-1" />
      <Separator orientation="vertical" className="mr-1 h-4" />
      <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-sm">
        {crumbs.map((crumb, i) => (
          <span key={i} className="flex items-center gap-1.5">
            {i > 0 ? <span className="text-muted-foreground">/</span> : null}
            <span className={i === crumbs.length - 1 ? 'font-medium' : 'text-muted-foreground'}>
              {crumb ?? <Skeleton className="h-4 w-24" />}
            </span>
          </span>
        ))}
      </nav>
    </header>
  );
}
