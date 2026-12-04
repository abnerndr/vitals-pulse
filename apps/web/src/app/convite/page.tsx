import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AcceptInvite } from './accept-invite';

export const metadata: Metadata = { title: 'Aceitar convite' };

export default function InvitePage() {
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <Suspense fallback={null}>
        <AcceptInvite />
      </Suspense>
    </main>
  );
}
