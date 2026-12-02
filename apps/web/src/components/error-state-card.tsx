'use client';

import { AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { normalizeError } from '@/lib/api';

/** Load-failure card with the normalized API message and a retry button. */
export function ErrorStateCard({
  title,
  error,
  onRetry,
  isFetching,
}: {
  title: string;
  error: unknown;
  onRetry: () => void;
  isFetching: boolean;
}) {
  return (
    <Card role="alert">
      <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
        <AlertTriangle className="text-destructive size-8" aria-hidden />
        <h2 className="text-lg font-semibold">{title}</h2>
        <p className="text-muted-foreground max-w-md text-sm">{normalizeError(error).message}</p>
        <Button variant="outline" size="sm" onClick={onRetry} disabled={isFetching}>
          {isFetching ? 'Tentando…' : 'Tentar de novo'}
        </Button>
      </CardContent>
    </Card>
  );
}
