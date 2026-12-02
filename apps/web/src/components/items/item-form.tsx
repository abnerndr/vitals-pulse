'use client';

import { useState } from 'react';
import { Controller, useForm, type Resolver } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  createItemSchema,
  DEFAULT_TIMEZONE,
  updateItemSchema,
  type CreateItemInput,
  type ItemWithRuns,
} from '@vitalspulse/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Switch } from '@/components/ui/switch';
import { normalizeError } from '@/lib/api';
import { useCreateItem, useUpdateItem } from '@/lib/queries/items';
import { CronBuilder } from './cron-builder';

const DEFAULT_CRON = '0 8 * * 1,2,3,4,5';

/** The shared schemas speak English: the form shows these pt-BR messages per field instead. */
const FIELD_MESSAGES: Partial<Record<keyof CreateItemInput, string>> = {
  label: 'Informe um nome de até 120 caracteres.',
  url: 'Informe uma URL válida começando com http:// ou https://.',
  cronExpression: 'Defina um agendamento válido.',
  timezone: 'Escolha um fuso horário válido.',
  strategy: 'Escolha a estratégia.',
};

const STRATEGIES = [
  { value: 'MOBILE', label: 'Mobile' },
  { value: 'DESKTOP', label: 'Desktop' },
  { value: 'BOTH', label: 'Mobile e Desktop (2 chamadas por coleta)' },
] as const;

interface ItemFormSheetProps {
  slug: string;
  /** null = closed; 'new' = create; an item = edit. */
  target: ItemWithRuns | 'new' | null;
  onClose: () => void;
}

export function ItemFormSheet({ slug, target, onClose }: ItemFormSheetProps) {
  return (
    <Sheet open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full gap-0 sm:max-w-xl" data-testid="item-form-sheet">
        {target !== null ? (
          <ItemFormBody
            // Remount per target so the builder/form always start from the item's values.
            key={target === 'new' ? 'new' : target.id}
            slug={slug}
            item={target === 'new' ? null : target}
            onClose={onClose}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

function ItemFormBody({
  slug,
  item,
  onClose,
}: {
  slug: string;
  item: ItemWithRuns | null;
  onClose: () => void;
}) {
  const isEdit = item !== null;
  const create = useCreateItem(slug);
  const update = useUpdateItem(slug);
  const [formError, setFormError] = useState<string | null>(null);
  const pending = create.isPending || update.isPending;

  const {
    register,
    control,
    handleSubmit,
    setValue,
    setError,
    clearErrors,
    formState: { errors, dirtyFields },
  } = useForm<CreateItemInput>({
    resolver: zodResolver(
      isEdit ? updateItemSchema : createItemSchema,
    ) as Resolver<CreateItemInput>,
    defaultValues: {
      label: item?.label ?? '',
      url: item?.url ?? '',
      strategy: item?.strategy ?? 'BOTH',
      cronExpression: item?.cronExpression ?? DEFAULT_CRON,
      timezone: item?.timezone ?? DEFAULT_TIMEZONE,
      isActive: item?.isActive ?? true,
    },
  });

  const FIELDS = ['label', 'url', 'strategy', 'cronExpression', 'timezone'] as const;
  function onServerError(error: unknown) {
    const { message, issues } = normalizeError(error);
    // Prefer the field named by the validation issues; fall back to message heuristics.
    const issuePath = issues.find((i) => i.path?.length)?.path?.[0];
    const field = FIELDS.find((f) => f === issuePath);
    if (field) {
      setError(field, { type: 'issue', message });
    } else if (/cron|agendamento|express/i.test(message)) {
      setError('cronExpression', { type: 'server', message });
    } else if (/fuso/i.test(message)) {
      setError('timezone', { type: 'server', message });
    } else if (/url|host|endereço|ip/i.test(message)) {
      setError('url', { type: 'server', message });
    } else {
      setFormError(message);
    }
  }

  const onSubmit = handleSubmit((values) => {
    setFormError(null);
    const done = () => {
      toast.success(isEdit ? 'Alterações salvas.' : 'URL cadastrada.');
      onClose();
    };
    if (isEdit) {
      // PATCH only what changed.
      const patch: Partial<CreateItemInput> = {};
      for (const key of FIELDS) if (dirtyFields[key]) Object.assign(patch, { [key]: values[key] });
      if (dirtyFields.isActive) patch.isActive = values.isActive;
      if (Object.keys(patch).length === 0) {
        toast.info('Nenhuma alteração para salvar.');
        onClose();
        return;
      }
      update.mutate({ id: item.id, patch }, { onSuccess: done, onError: onServerError });
    } else {
      create.mutate(values, { onSuccess: done, onError: onServerError });
    }
  });

  const msg = (field: keyof CreateItemInput) => {
    const e = errors[field];
    if (!e) return null;
    // Backend messages (type 'server') are already pt-BR; schema messages are English.
    return e.type === 'server' ? e.message : (FIELD_MESSAGES[field] ?? e.message ?? null);
  };

  return (
    <form onSubmit={onSubmit} className="flex min-h-0 flex-1 flex-col" noValidate>
      <SheetHeader className="border-b">
        <SheetTitle>{isEdit ? 'Editar URL' : 'Nova URL monitorada'}</SheetTitle>
        <SheetDescription>
          {isEdit
            ? 'Altere os dados ou o agendamento desta URL.'
            : 'Informe a URL e escolha quando ela será analisada pelo PageSpeed Insights.'}
        </SheetDescription>
      </SheetHeader>

      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4">
        <div className="space-y-1.5">
          <Label htmlFor="item-label">Nome</Label>
          <Input
            id="item-label"
            placeholder="Home produção"
            autoComplete="off"
            aria-invalid={!!errors.label}
            aria-describedby={errors.label ? 'item-label-error' : undefined}
            {...register('label')}
          />
          {errors.label ? (
            <p id="item-label-error" role="alert" className="text-destructive text-xs">
              {msg('label')}
            </p>
          ) : null}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="item-url">URL pública</Label>
          <Input
            id="item-url"
            type="url"
            inputMode="url"
            placeholder="https://www.seusite.com.br/"
            autoComplete="off"
            spellCheck={false}
            aria-invalid={!!errors.url}
            aria-describedby={errors.url ? 'item-url-error' : undefined}
            className="font-mono text-sm"
            {...register('url')}
          />
          {errors.url ? (
            <p id="item-url-error" role="alert" className="text-destructive text-xs">
              {msg('url')}
            </p>
          ) : null}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="item-strategy">Estratégia</Label>
          <Controller
            control={control}
            name="strategy"
            render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger id="item-strategy" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {STRATEGIES.map((s) => (
                    <SelectItem key={s.value} value={s.value}>
                      {s.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
        </div>

        <fieldset className="space-y-2">
          <legend className="text-sm leading-none font-medium">Agendamento</legend>
          <Controller
            control={control}
            name="timezone"
            render={({ field: tz }) => (
              <CronBuilder
                initialExpression={item?.cronExpression ?? DEFAULT_CRON}
                timezone={tz.value}
                onTimezoneChange={tz.onChange}
                invalid={!!errors.cronExpression}
                onChange={(expression) => {
                  setValue('cronExpression', expression, { shouldDirty: true });
                  clearErrors('cronExpression');
                }}
              />
            )}
          />
          {errors.cronExpression ? (
            <p role="alert" className="text-destructive text-xs" data-testid="cron-field-error">
              {msg('cronExpression')}
            </p>
          ) : null}
          {errors.timezone ? (
            <p role="alert" className="text-destructive text-xs">
              {msg('timezone')}
            </p>
          ) : null}
        </fieldset>

        <div className="flex items-center justify-between gap-3 rounded-lg border p-3">
          <div className="space-y-0.5">
            <Label htmlFor="item-active">Coleta ativa</Label>
            <p className="text-muted-foreground text-xs">
              Pausada, a URL não é coletada automaticamente (você ainda pode rodar manualmente).
            </p>
          </div>
          <Controller
            control={control}
            name="isActive"
            render={({ field }) => (
              <Switch id="item-active" checked={field.value} onCheckedChange={field.onChange} />
            )}
          />
        </div>

        {formError ? (
          <p role="alert" className="text-destructive text-sm">
            {formError}
          </p>
        ) : null}
      </div>

      <SheetFooter className="flex-row justify-end border-t">
        <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
          Cancelar
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? <Loader2 className="animate-spin" /> : null}
          {isEdit ? 'Salvar alterações' : 'Cadastrar URL'}
        </Button>
      </SheetFooter>
    </form>
  );
}
