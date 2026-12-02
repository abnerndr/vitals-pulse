'use client';

import { ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useMounted } from '@/hooks/use-mounted';
import { useMe } from '@/lib/queries/auth';

/** Renders children for ADMIN only; MEMBER sees an "Acesso restrito" state. */
export function AdminOnly({ children }: { children: React.ReactNode }) {
  const { data: me, isPending, isError, refetch } = useMe();
  const mounted = useMounted();
  if (!mounted || isPending) return <Skeleton className="h-32 w-full max-w-xl" />;
  if (isError) {
    return (
      <Card className="max-w-xl">
        <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
          <h2 className="text-lg font-semibold">Não foi possível verificar seu acesso</h2>
          <Button variant="outline" size="sm" onClick={() => refetch()}>
            Tentar de novo
          </Button>
        </CardContent>
      </Card>
    );
  }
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
