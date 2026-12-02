import { cacheLife } from 'next/cache';
import { CalendarClock, FolderPlus, KeyRound } from 'lucide-react';

const STEPS = [
  {
    icon: FolderPlus,
    title: '1. Crie um projeto',
    text: 'Agrupe as URLs de um mesmo site ou produto.',
  },
  {
    icon: CalendarClock,
    title: '2. Agende coletas',
    text: 'Cadastre URLs e defina quando o PageSpeed Insights deve rodar.',
  },
  {
    icon: KeyRound,
    title: '3. Conecte sua IA',
    text: 'Gere um token MCP e consulte as métricas direto do seu assistente.',
  },
] as const;

/**
 * Static "Como funciona" strip. R2: 'use cache' only for non-user-specific content, so this
 * block is cached while the dashboard data (user/session specific) is fetched client-side.
 */
export async function HelpStrip() {
  'use cache';
  cacheLife('max');

  return (
    <section aria-labelledby="how-heading" className="space-y-3">
      <h2 id="how-heading" className="text-base font-semibold tracking-tight">
        Como funciona
      </h2>
      <ol className="grid gap-3 sm:grid-cols-3">
        {STEPS.map(({ icon: Icon, title, text }) => (
          <li key={title} className="flex gap-3 rounded-xl border border-dashed p-4">
            <Icon className="text-muted-foreground mt-0.5 size-5 shrink-0" aria-hidden />
            <div className="space-y-1">
              <p className="text-sm font-medium">{title}</p>
              <p className="text-muted-foreground text-xs">{text}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
