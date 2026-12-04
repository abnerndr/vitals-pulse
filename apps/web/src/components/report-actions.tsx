'use client';

import { useState } from 'react';
import { FileDown, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { normalizeError } from '@/lib/api';
import { downloadMetricsReport } from '@/lib/download-report';

type ReportRange = 'day' | 'last-month';

export function ReportActions({ dayUrl, lastMonthUrl }: { dayUrl: string; lastMonthUrl: string }) {
  const [pending, setPending] = useState<ReportRange | null>(null);

  async function emit(range: ReportRange, url: string) {
    setPending(range);
    try {
      await downloadMetricsReport(url);
      toast.success('Relatório baixado');
    } catch (error) {
      toast.error(normalizeError(error).message || 'Não foi possível emitir o relatório');
    } finally {
      setPending(null);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={pending !== null}
        data-testid="emit-report-day"
        onClick={() => emit('day', dayUrl)}
      >
        {pending === 'day' ? (
          <Loader2 className="animate-spin" aria-hidden />
        ) : (
          <FileDown aria-hidden />
        )}
        Emitir relatório do dia
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={pending !== null}
        data-testid="emit-report-last-month"
        onClick={() => emit('last-month', lastMonthUrl)}
      >
        {pending === 'last-month' ? (
          <Loader2 className="animate-spin" aria-hidden />
        ) : (
          <FileDown aria-hidden />
        )}
        Emitir relatório último mês
      </Button>
    </div>
  );
}
