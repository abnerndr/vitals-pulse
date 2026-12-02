'use client';

import Link from 'next/link';
import { Link2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { isApiError } from '@/lib/api';
import { useProject } from '@/lib/queries/projects';

export function ProjectPlaceholder({ slug }: { slug: string }) {
  const { data: project, isPending, error } = useProject(slug);

  if (isPending) return <Skeleton className="h-24 w-full max-w-xl" />;
  if (error || !project) {
    return (
      <Card className="max-w-xl">
        <CardHeader>
          <CardTitle>
            {isApiError(error) && error.status === 404
              ? 'Projeto não encontrado'
              : 'Não foi possível carregar o projeto'}
          </CardTitle>
          <CardDescription>Volte ao dashboard e escolha outro projeto.</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight">{project.name}</h1>
        {project.description ? (
          <p className="text-muted-foreground text-sm">{project.description}</p>
        ) : null}
      </div>
      <Card className="max-w-xl">
        <CardContent className="flex flex-col items-start gap-3 py-6">
          <Link2 className="text-muted-foreground size-6" />
          <div>
            <h2 className="font-semibold">Nenhuma URL monitorada ainda</h2>
            <p className="text-muted-foreground text-sm">
              Cadastre a primeira URL na aba Itens para começar a coletar métricas.
            </p>
          </div>
          <Button asChild size="sm">
            <Link href={`/projects/${project.slug}?tab=items`}>Ir para Itens</Link>
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
