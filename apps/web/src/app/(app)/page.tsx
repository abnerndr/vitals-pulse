import type { Metadata } from 'next';
import { Suspense } from 'react';
import { DashboardSkeleton, DashboardView } from '@/components/dashboard/dashboard-view';
import { HelpStrip } from '@/components/dashboard/help-strip';

export const metadata: Metadata = { title: 'Dashboard' };

// Dashboard data is user/session specific, so it is fetched client-side with React Query
// (R2: no 'use cache' for it). Only the static HelpStrip is cached. useSearchParams (?days=)
// needs a Suspense boundary under cacheComponents.
export default function HomePage() {
  return (
    <div className="space-y-8">
      <Suspense fallback={<DashboardSkeleton />}>
        <DashboardView />
      </Suspense>
      <Suspense fallback={null}>
        <HelpStrip />
      </Suspense>
    </div>
  );
}
