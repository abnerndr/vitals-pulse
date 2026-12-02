'use client';

import Link from 'next/link';
import { BarChart3, FolderPlus, KeyRound } from 'lucide-react';
import { useCreateProjectDialog } from '@/providers/create-project-provider';

const cardClass =
  'bg-card hover:bg-accent focus-visible:ring-ring/50 flex items-start gap-3 rounded-xl border p-4 text-left shadow-sm outline-none transition-colors focus-visible:ring-[3px]';

function ActionBody({
  icon: Icon,
  title,
  text,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  text: string;
}) {
  return (
    <>
      <span className="bg-muted text-foreground flex size-9 shrink-0 items-center justify-center rounded-lg">
        <Icon className="size-4" aria-hidden />
      </span>
      <span className="space-y-0.5">
        <span className="block text-sm font-medium">{title}</span>
        <span className="text-muted-foreground block text-xs">{text}</span>
      </span>
    </>
  );
}

export function QuickActions({ isAdmin }: { isAdmin: boolean }) {
  const { openCreateProject } = useCreateProjectDialog();
  return (
    <section aria-labelledby="quick-heading" className="space-y-3">
      <h2 id="quick-heading" className="text-base font-semibold tracking-tight">
        Ações rápidas
      </h2>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <button type="button" onClick={openCreateProject} className={cardClass}>
          <ActionBody
            icon={FolderPlus}
            title="Criar projeto"
            text="Comece a monitorar um novo site."
          />
        </button>
        <Link href="/tokens" className={cardClass}>
          <ActionBody
            icon={KeyRound}
            title="Gerar token MCP"
            text="Conecte seu assistente de IA aos dados."
          />
        </Link>
        {isAdmin ? (
          <Link href="/usage" className={cardClass}>
            <ActionBody
              icon={BarChart3}
              title="Ver uso & cotas"
              text="Consumo da API Google e chamadas MCP."
            />
          </Link>
        ) : null}
      </div>
    </section>
  );
}
