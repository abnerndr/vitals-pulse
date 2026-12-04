import type { Metadata } from 'next';
import { UsersView } from '@/components/users/users-view';

export const metadata: Metadata = { title: 'Usuários' };

// User data is session specific: fetched client-side. The API limits members to their organization.
export default function UsersPage() {
  return <UsersView />;
}
