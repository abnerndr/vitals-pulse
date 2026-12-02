'use client';

import { TriangleAlert } from 'lucide-react';
import type { TokenCreatedResponse } from '@vitalspulse/shared';
import { CopyButton } from '@/components/copy-button';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { API_URL } from '@/lib/api';
import { mcpEndpoint } from '@/lib/mcp-config';
import { McpConfigBlock } from './mcp-config-block';

export type CreatedToken = TokenCreatedResponse['token'];

/**
 * One-time secret modal. The secret only lives in the `created` prop (component state of the
 * parent); closing sets it to null, which unmounts everything that renders it.
 */
export function SecretTokenDialog({
  created,
  onClose,
}: {
  created: CreatedToken | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={created !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="max-h-[92dvh] gap-4 overflow-x-hidden overflow-y-auto sm:max-w-2xl grid-cols-[minmax(0,1fr)] [&>*]:min-w-0"
        data-testid="secret-dialog"
        // A misclick outside must not discard a secret that is shown only once.
        onInteractOutside={(e) => e.preventDefault()}
      >
        {created ? (
          <>
            <DialogHeader>
              <DialogTitle>Token criado</DialogTitle>
              <DialogDescription>
                Token <strong>{created.name}</strong> do projeto{' '}
                <strong>{created.project.name}</strong>.
              </DialogDescription>
            </DialogHeader>

            <div
              role="alert"
              className="border-score-average/40 bg-score-average/10 flex items-start gap-2 rounded-md border p-3 text-sm"
            >
              <TriangleAlert className="text-score-average mt-0.5 size-4 shrink-0" aria-hidden />
              <p>
                <strong>Este token não será exibido novamente.</strong> Copie e guarde em um
                gerenciador de segredos agora. Se perdê-lo, revogue e gere outro.
              </p>
            </div>

            <div className="space-y-2">
              <p className="text-sm font-medium">Seu token</p>
              <div className="bg-muted flex flex-wrap items-center gap-3 rounded-md border p-3">
                <code
                  className="min-w-0 flex-1 font-mono text-base font-semibold break-all select-all"
                  data-testid="secret-token"
                >
                  {created.token}
                </code>
                <CopyButton
                  value={created.token}
                  label="Copiar token"
                  successMessage="Token copiado."
                  data-testid="copy-token"
                />
              </div>
            </div>

            <McpConfigBlock
              url={mcpEndpoint(API_URL)}
              projectName={created.project.name}
              projectSlug={created.project.slug}
              token={created.token}
            />

            <DialogFooter>
              <Button onClick={onClose} data-testid="close-secret">
                Já copiei, fechar
              </Button>
            </DialogFooter>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
