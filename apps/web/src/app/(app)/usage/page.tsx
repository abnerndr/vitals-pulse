import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AdminOnly } from '@/components/layout/admin-only';
import { UsageSkeleton, UsageView } from '@/components/usage/usage-view';

export const metadata: Metadata = { title: 'Uso & Cotas' };

// Session specific data: fetched client-side (R2). useSearchParams (?days=) needs a Suspense
// boundary under cacheComponents. AdminOnly gates the UI; the API enforces ADMIN.
export default function UsagePage() {
  return (
    <AdminOnly>
      <Suspense fallback={<UsageSkeleton />}>
        <UsageView />
      </Suspense>
    </AdminOnly>
  );
}
