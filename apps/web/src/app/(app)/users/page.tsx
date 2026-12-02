import type { Metadata } from 'next';
import { AdminOnly } from '@/components/layout/admin-only';
import { UsersView } from '@/components/users/users-view';

export const metadata: Metadata = { title: 'Usuários' };

// User data is session specific: fetched client-side (R2). AdminOnly gates the UI; the API enforces it.
export default function UsersPage() {
  return (
    <AdminOnly>
      <UsersView />
    </AdminOnly>
  );
}
