import type { ReactNode } from 'react';
import {
  CWV_THRESHOLDS,
  LAB_THRESHOLDS,
  cwvStatus,
  labStatus,
  type CwvStatus,
  type FieldAverages,
  type FieldDelta,
  type MetricsAverages,
  type WebVital,
} from '@vitalspulse/shared';
import { Badge } from '@/components/ui/badge';
import { formatCls, formatMs } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Delta, roundCls, roundMs } from './delta';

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
  round: (v: number) => number;
  good: number;
  poor: number;
}

function spec(
  metric: WebVital,
  avg: FieldAverages,
  delta: FieldDelta,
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
    round: isCls ? roundCls : roundMs,
    good: t.good,
    poor: t.poor,
  };
}

/** Field (CrUX) LCP, INP (TBT lab proxy when CrUX INP is null), CLS, FCP, TTFB. */
export function buildCwvCards(
  avg: FieldAverages,
  delta: FieldDelta,
  lab: MetricsAverages,
  labDelta: MetricsAverages,
): CardSpec[] {
  const inp: CardSpec =
    avg.inpMs == null && lab.tbtMs != null
      ? {
          id: 'tbt',
          title: 'TBT (lab)',
          hint: 'Proxy de laboratório: sem INP de campo (CrUX)',
          value: lab.tbtMs,
          delta: labDelta.tbtMs,
          status: labStatus('TBT', lab.tbtMs),
          format: formatMs,
          round: roundMs,
          good: LAB_THRESHOLDS.TBT.good,
          poor: LAB_THRESHOLDS.TBT.poor,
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
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
        <span className="text-muted-foreground text-xs">
          Bom ≤ <span className="font-mono">{card.format(card.good)}</span>
        </span>
        <Delta
          value={card.delta}
          higherIsBetter={false}
          round={card.round}
          formatAbs={card.format}
        />
      </div>
      {card.hint ? <p className="text-muted-foreground text-xs">{card.hint}</p> : null}
    </div>
  );
}

export function CwvCards({
  current,
  delta,
  lab,
  labDelta,
}: {
  current: FieldAverages;
  delta: FieldDelta;
  lab: MetricsAverages;
  labDelta: MetricsAverages;
}): ReactNode {
  return (
    <section aria-labelledby="cwv-heading" className="space-y-3">
      <h2 id="cwv-heading" className="text-base font-semibold tracking-tight">
        Core Web Vitals
      </h2>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        {buildCwvCards(current, delta, lab, labDelta).map((card) => (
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
