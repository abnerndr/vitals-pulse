import type { ReactNode } from 'react';
import {
  CWV_THRESHOLDS,
  TBT_LAB_THRESHOLD,
  cwvStatus,
  tbtStatus,
  type CwvStatus,
  type MetricsAverages,
  type WebVital,
} from '@vitalspulse/shared';
import { Badge } from '@/components/ui/badge';
import { formatCls, formatMs } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Delta } from './delta';

const STATUS_LABEL: Record<CwvStatus, string> = {
  good: 'Bom',
  'needs-improvement': 'Precisa Melhorar',
  poor: 'Ruim',
};
const STATUS_CLASS: Record<CwvStatus, string> = {
  good: 'bg-score-good/15 text-score-good',
  'needs-improvement': 'bg-score-average/15 text-score-average',
  poor: 'bg-score-poor/15 text-score-poor',
};

interface CardSpec {
  id: string;
  title: string;
  hint?: string;
  value: number | null;
  delta: number | null;
  status: CwvStatus | null;
  format: (v: number | null) => string;
  formatDelta: (v: number) => string;
  good: number;
  poor: number;
}

const fmtMsDelta = (v: number) =>
  Math.round(Math.abs(v)) === 0 ? '0' : `${v > 0 ? '+' : '-'}${formatMs(Math.abs(v))}`;
const fmtClsDelta = (v: number) => {
  const s = formatCls(Math.abs(v));
  return Number(s.replace(',', '.')) === 0 ? '0' : `${v > 0 ? '+' : '-'}${s}`;
};

function spec(
  metric: WebVital,
  avg: MetricsAverages,
  delta: MetricsAverages,
  title = metric as string,
  hint?: string,
): CardSpec {
  const t = CWV_THRESHOLDS[metric];
  const value = avg[t.key];
  const isCls = metric === 'CLS';
  return {
    id: metric.toLowerCase(),
    title,
    ...(hint ? { hint } : {}),
    value,
    delta: delta[t.key],
    status: cwvStatus(metric, value),
    format: isCls ? formatCls : formatMs,
    formatDelta: isCls ? fmtClsDelta : fmtMsDelta,
    good: t.good,
    poor: t.poor,
  };
}

/** LCP, INP (TBT lab proxy when CrUX INP is null), CLS, FCP, TTFB. */
export function buildCwvCards(avg: MetricsAverages, delta: MetricsAverages): CardSpec[] {
  const inp: CardSpec =
    avg.inpMs == null && avg.tbtMs != null
      ? {
          id: 'tbt',
          title: 'TBT (lab)',
          hint: 'Proxy de laboratório: sem INP de campo (CrUX)',
          value: avg.tbtMs,
          delta: delta.tbtMs,
          status: tbtStatus(avg.tbtMs),
          format: formatMs,
          formatDelta: fmtMsDelta,
          ...TBT_LAB_THRESHOLD,
        }
      : spec('INP', avg, delta);
  return [
    spec('LCP', avg, delta),
    inp,
    spec('CLS', avg, delta),
    spec('FCP', avg, delta),
    spec('TTFB', avg, delta),
  ];
}

function CwvCard({ card }: { card: CardSpec }) {
  return (
    <div
      data-testid="cwv-card"
      data-metric={card.id}
      data-status={card.status ?? 'none'}
      className="bg-card flex min-w-0 flex-col gap-2 rounded-xl border p-4"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-muted-foreground text-sm font-medium">{card.title}</h3>
        {card.status ? (
          <Badge variant="secondary" className={cn('border-0', STATUS_CLASS[card.status])}>
            {STATUS_LABEL[card.status]}
          </Badge>
        ) : (
          <Badge variant="secondary" className="text-muted-foreground border-0">
            Sem dados
          </Badge>
        )}
      </div>
      <p className="font-mono text-2xl font-semibold tabular-nums">{card.format(card.value)}</p>
      <div className="flex items-center justify-between gap-2">
        <span className="text-muted-foreground text-xs">
          Bom ≤ <span className="font-mono">{card.format(card.good)}</span>
        </span>
        <Delta value={card.delta} higherIsBetter={false} formatter={card.formatDelta} />
      </div>
      {card.hint ? <p className="text-muted-foreground text-xs">{card.hint}</p> : null}
    </div>
  );
}

export function CwvCards({
  current,
  delta,
}: {
  current: MetricsAverages;
  delta: MetricsAverages;
}): ReactNode {
  return (
    <section aria-labelledby="cwv-heading" className="space-y-3">
      <h2 id="cwv-heading" className="text-base font-semibold tracking-tight">
        Core Web Vitals
      </h2>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        {buildCwvCards(current, delta).map((card) => (
          <CwvCard key={card.id} card={card} />
        ))}
      </div>
    </section>
  );
}

export function CwvCardsSkeleton() {
  return (
    <div className="space-y-3">
      <div className="bg-muted h-5 w-36 animate-pulse rounded" />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="bg-muted h-28 animate-pulse rounded-xl" />
        ))}
      </div>
    </div>
  );
}
