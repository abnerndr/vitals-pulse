'use client';

import { useState } from 'react';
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
  // Esc / X on a secret that is shown only once asks first; the footer button closes directly.
  const [confirming, setConfirming] = useState(false);
  function close() {
    setConfirming(false);
    onClose();
  }
  return (
    <Dialog
      open={created !== null}
      onOpenChange={(open) => {
        if (open) return;
        setConfirming(true);
      }}
    >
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

            {confirming ? (
              <div
                role="alertdialog"
                aria-labelledby="secret-confirm-title"
                data-testid="secret-confirm"
                className="border-destructive/40 bg-destructive/5 space-y-3 rounded-md border p-3"
              >
                <p id="secret-confirm-title" className="text-sm font-medium">
                  Você copiou o token? Ele não será exibido novamente.
                </p>
                <div className="flex flex-wrap justify-end gap-2">
                  <Button variant="outline" autoFocus onClick={() => setConfirming(false)}>
                    Voltar
                  </Button>
                  <Button variant="destructive" onClick={close} data-testid="confirm-close-secret">
                    Sim, fechar
                  </Button>
                </div>
              </div>
            ) : (
              <DialogFooter>
                <Button onClick={close} data-testid="close-secret">
                  Já copiei, fechar
                </Button>
              </DialogFooter>
            )}
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
