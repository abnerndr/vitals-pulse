'use client';

import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { MoreHorizontal, Pencil, Trash2 } from 'lucide-react';
import { ReportActions } from '@/components/report-actions';
import { toast } from 'sonner';
import {
  createProjectSchema,
  type CreateProjectInput,
  type ProjectDetail,
} from '@vitalspulse/shared';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { normalizeError } from '@/lib/api';
import { formatDateTime, formatNumber } from '@/lib/format';
import { useDeleteProject, useUpdateProject } from '@/lib/queries/projects';

export function ProjectHeader({
  project,
  lastRunAt,
  onDeleted,
}: {
  project: ProjectDetail;
  lastRunAt: string | null | undefined;
  onDeleted: () => void;
}) {
  const [renameOpen, setRenameOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  return (
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 space-y-1">
        <h1 className="truncate text-xl font-semibold tracking-tight" title={project.name}>
          {project.name}
        </h1>
        {project.description ? (
          <p className="text-muted-foreground text-sm">{project.description}</p>
        ) : null}
        <p className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-xs">
          <span>
            <span className="font-mono tabular-nums" data-testid="items-count">
              {formatNumber(project.itemsCount)}
            </span>{' '}
            {project.itemsCount === 1 ? 'URL monitorada' : 'URLs monitoradas'}
          </span>
          <span>
            Última coleta:{' '}
            <span className="font-mono tabular-nums">
              {lastRunAt === undefined
                ? '…'
                : lastRunAt
                  ? formatDateTime(lastRunAt)
                  : 'nenhuma ainda'}
            </span>
          </span>
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <ReportActions
          dayUrl={`/api/projects/${encodeURIComponent(project.slug)}/report?range=day`}
          lastMonthUrl={`/api/projects/${encodeURIComponent(project.slug)}/report?range=last-month`}
        />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="icon" aria-label="Ações do projeto">
              <MoreHorizontal aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => setRenameOpen(true)}>
              <Pencil aria-hidden /> Renomear
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => setDeleteOpen(true)}>
              <Trash2 aria-hidden /> Excluir
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <RenameDialog project={project} open={renameOpen} onOpenChange={setRenameOpen} />
      <DeleteDialog
        project={project}
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        onDeleted={onDeleted}
      />
    </header>
  );
}

function RenameDialog({
  project,
  open,
  onOpenChange,
}: {
  project: ProjectDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const update = useUpdateProject(project.slug);
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<CreateProjectInput>({
    resolver: zodResolver(createProjectSchema),
    defaultValues: { name: project.name, description: project.description ?? '' },
  });

  function handleOpenChange(next: boolean) {
    if (next) {
      reset({ name: project.name, description: project.description ?? '' });
    } else {
      setFormError(null);
      update.reset();
    }
    onOpenChange(next);
  }

  const onSubmit = handleSubmit((values) => {
    setFormError(null);
    update.mutate(
      { name: values.name, description: values.description?.trim() ?? '' },
      {
        onSuccess: (p) => {
          handleOpenChange(false);
          toast.success(`Projeto renomeado para "${p.name}"`);
        },
        onError: (error) => setFormError(normalizeError(error).message),
      },
    );
  });

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Renomear projeto</DialogTitle>
          <DialogDescription>
            O endereço do projeto não muda, então links e configurações MCP continuam válidos.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="grid gap-4" noValidate>
          <div className="grid gap-2">
            <Label htmlFor="rename-name">Nome do projeto</Label>
            <Input
              id="rename-name"
              autoComplete="off"
              aria-invalid={!!errors.name}
              {...register('name')}
            />
            {errors.name ? (
              <p className="text-destructive text-sm">Informe um nome com 2 a 80 caracteres.</p>
            ) : null}
          </div>
          <div className="grid gap-2">
            <Label htmlFor="rename-description">
              Descrição <span className="text-muted-foreground font-normal">(opcional)</span>
            </Label>
            <Input
              id="rename-description"
              autoComplete="off"
              aria-invalid={!!errors.description}
              {...register('description')}
            />
            {errors.description ? (
              <p className="text-destructive text-sm">A descrição deve ter até 500 caracteres.</p>
            ) : null}
          </div>
          {formError ? (
            <p role="alert" className="text-destructive text-sm">
              {formError}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => handleOpenChange(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={update.isPending}>
              {update.isPending ? 'Salvando…' : 'Salvar'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeleteDialog({
  project,
  open,
  onOpenChange,
  onDeleted,
}: {
  project: ProjectDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDeleted: () => void;
}) {
  const del = useDeleteProject(project.slug);
  const [formError, setFormError] = useState<string | null>(null);

  function handleOpenChange(next: boolean) {
    if (!next) {
      setFormError(null);
      del.reset();
    }
    onOpenChange(next);
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Excluir projeto</DialogTitle>
          <DialogDescription>
            Excluir &quot;{project.name}&quot; remove também suas URLs, o histórico de coletas e os
            tokens MCP associados. Essa ação não pode ser desfeita.
          </DialogDescription>
        </DialogHeader>
        {formError ? (
          <p role="alert" className="text-destructive text-sm">
            {formError}
          </p>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => handleOpenChange(false)}>
            Cancelar
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={del.isPending}
            onClick={() => {
              setFormError(null);
              del.mutate(undefined, {
                onSuccess: () => {
                  toast.success(`Projeto "${project.name}" excluído`);
                  onDeleted();
                },
                onError: (error) => setFormError(normalizeError(error).message),
              });
            }}
          >
            {del.isPending ? 'Excluindo…' : 'Excluir projeto'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
