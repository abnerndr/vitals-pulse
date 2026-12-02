'use client';

import { ShieldAlert } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useMe } from '@/lib/queries/auth';

/** Renders children for ADMIN only; MEMBER sees an "Acesso restrito" state. */
export function AdminOnly({ children }: { children: React.ReactNode }) {
  const { data: me, isPending } = useMe();
  if (isPending) return <Skeleton className="h-32 w-full max-w-xl" />;
  if (me?.role !== 'ADMIN') {
    return (
      <Card className="max-w-xl">
        <CardContent className="flex flex-col items-center gap-2 py-10 text-center">
          <ShieldAlert className="text-muted-foreground size-8" />
          <h2 className="text-lg font-semibold">Acesso restrito</h2>
          <p className="text-muted-foreground text-sm">
            Esta área é exclusiva para administradores.
          </p>
        </CardContent>
      </Card>
    );
  }
  return <>{children}</>;
}
