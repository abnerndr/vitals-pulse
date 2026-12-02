'use client';

import { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { AppHeader } from '@/components/layout/app-header';
import { AppSidebar } from '@/components/layout/app-sidebar';
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar';
import { isApiError } from '@/lib/api';
import { useMe } from '@/lib/queries/auth';
import { CreateProjectProvider } from '@/providers/create-project-provider';

export function AppShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const { error } = useMe();

  // /api/auth/me is exempt from the Axios 401 redirect, so the shell handles it here.
  const unauthorized = isApiError(error) && error.status === 401;
  useEffect(() => {
    if (unauthorized) {
      const next = pathname === '/' ? '' : `next=${encodeURIComponent(pathname)}&`;
      router.replace(`/login?${next}expired=1`);
    }
  }, [unauthorized, pathname, router]);

  return (
    <CreateProjectProvider>
      <SidebarProvider>
        <AppSidebar />
        <SidebarInset>
          <AppHeader />
          <div className="flex-1 p-4 md:p-6">{children}</div>
        </SidebarInset>
      </SidebarProvider>
    </CreateProjectProvider>
  );
}
