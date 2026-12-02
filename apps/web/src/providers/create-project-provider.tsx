'use client';

import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { createProjectSchema, type CreateProjectInput } from '@vitalspulse/shared';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { normalizeError } from '@/lib/api';
import { useCreateProject } from '@/lib/queries/projects';

interface CreateProjectContextValue {
  openCreateProject: () => void;
}

const CreateProjectContext = createContext<CreateProjectContextValue | null>(null);

/** Opens the global "Criar Projeto" dialog (sidebar `+`, Dashboard button, ...). */
export function useCreateProjectDialog() {
  const ctx = useContext(CreateProjectContext);
  if (!ctx) throw new Error('useCreateProjectDialog must be used within CreateProjectProvider');
  return ctx;
}

export function CreateProjectProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const openCreateProject = useCallback(() => setOpen(true), []);
  const value = useMemo(() => ({ openCreateProject }), [openCreateProject]);

  return (
    <CreateProjectContext.Provider value={value}>
      {children}
      <CreateProjectDialog open={open} onOpenChange={setOpen} />
    </CreateProjectContext.Provider>
  );
}

function CreateProjectDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const createProject = useCreateProject();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<CreateProjectInput>({
    resolver: zodResolver(createProjectSchema),
    defaultValues: { name: '', description: '' },
  });

  function handleOpenChange(next: boolean) {
    if (!next) {
      reset();
      setFormError(null);
      createProject.reset();
    }
    onOpenChange(next);
  }

  const onSubmit = handleSubmit((values) => {
    setFormError(null);
    const description = values.description?.trim();
    createProject.mutate(
      { name: values.name, ...(description ? { description } : {}) },
      {
        onSuccess: (project) => {
          handleOpenChange(false);
          toast.success(`Projeto "${project.name}" criado`);
          router.push(`/projects/${project.slug}`);
        },
        onError: (error) => setFormError(normalizeError(error).message),
      },
    );
  });

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Criar projeto</DialogTitle>
          <DialogDescription>
            Agrupe as URLs que você quer monitorar em um projeto.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="grid gap-4" noValidate>
          <div className="grid gap-2">
            <Label htmlFor="project-name">Nome do projeto</Label>
            <Input
              id="project-name"
              placeholder="Meu e-commerce"
              autoComplete="off"
              aria-invalid={!!errors.name}
              {...register('name')}
            />
            {errors.name ? (
              <p className="text-destructive text-sm">Informe um nome com 2 a 80 caracteres.</p>
            ) : null}
          </div>
          <div className="grid gap-2">
            <Label htmlFor="project-description">
              Descrição <span className="text-muted-foreground font-normal">(opcional)</span>
            </Label>
            <Input
              id="project-description"
              placeholder="Uma descrição curta"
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
            <Button type="submit" disabled={createProject.isPending}>
              {createProject.isPending ? 'Criando…' : 'Criar projeto'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
