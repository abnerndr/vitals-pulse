import type { ReactNode } from 'react';
import type {
  CwvStatus,
  FieldAverages,
  FieldDelta,
  FieldScope,
  MetricsAverages,
  RunStrategy,
} from '@vitalspulse/shared';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { buildFieldCards, buildLabCards, scopeLabel, type CardSpec } from './cwv-card-specs';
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
    </div>
  );
}

function CardsSection({
  id,
  title,
  hint,
  badge,
  cards,
}: {
  id: string;
  title: string;
  hint: string;
  badge?: ReactNode;
  cards: CardSpec[];
}) {
  return (
    <section aria-labelledby={`${id}-heading`} data-testid={`${id}-section`} className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 id={`${id}-heading`} className="text-base font-semibold tracking-tight">
          {title}
        </h2>
        {badge}
        <p className="text-muted-foreground w-full text-xs">{hint}</p>
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        {cards.map((card) => (
          <CwvCard key={card.id} card={card} />
        ))}
      </div>
    </section>
  );
}

/** Lighthouse (lab) averages of the selected strategy: LCP, TBT, CLS, FCP, Speed Index. */
export function LabCards({
  current,
  delta,
  strategy,
}: {
  current: MetricsAverages;
  delta: MetricsAverages;
  strategy: RunStrategy;
}) {
  return (
    <CardsSection
      id="lab"
      title="Laboratório (Lighthouse)"
      hint="Simulação do Google em um dispositivo de referência, como as notas acima."
      cards={buildLabCards(current, delta, strategy)}
    />
  );
}

function ScopeBadge({ scope }: { scope: FieldScope | null }) {
  const label = scopeLabel(scope);
  return (
    <Badge
      variant="secondary"
      data-testid="field-scope"
      data-scope={scope ?? 'none'}
      className={cn('border-0', !label && 'text-muted-foreground')}
      title={
        scope === 'ORIGIN'
          ? 'Sem dados suficientes desta URL no CrUX: valores do site inteiro (origem)'
          : undefined
      }
    >
      {label ?? 'Sem dados de campo'}
    </Badge>
  );
}

/** Real-user (CrUX, 28 days) averages: Core Web Vitals as Google defines them. */
export function FieldCards({ current, delta }: { current: FieldAverages; delta: FieldDelta }) {
  return (
    <CardsSection
      id="field"
      title="Usuários reais (CrUX, 28 dias)"
      hint="Core Web Vitals de visitantes reais no Chrome, como na seção de campo do PageSpeed."
      badge={<ScopeBadge scope={current.scope} />}
      cards={buildFieldCards(current, delta)}
    />
  );
}

export function CwvCardsSkeleton() {
  return (
    <>
      {[0, 1].map((section) => (
        <div key={section} className="space-y-3">
          <div className="bg-muted h-5 w-36 animate-pulse rounded" />
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
            {Array.from({ length: 5 }, (_, i) => (
              <div key={i} className="bg-muted h-28 animate-pulse rounded-xl" />
            ))}
          </div>
        </div>
      ))}
    </>
  );
}
