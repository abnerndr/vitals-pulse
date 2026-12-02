import { Suspense } from 'react';
import { AppShell } from '@/components/layout/app-shell';

// Client shell: all authenticated data is fetched client-side (R2). proxy.ts only
// checks the cookie; the API validates the session on every request.
// usePathname() on dynamic routes (/projects/[slug]) needs a Suspense boundary under
// cacheComponents.
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={null}>
      <AppShell>{children}</AppShell>
    </Suspense>
  );
}
