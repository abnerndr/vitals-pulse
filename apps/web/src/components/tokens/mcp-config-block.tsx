'use client';

import { MessageSquareText } from 'lucide-react';
import { CopyButton } from '@/components/copy-button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  buildMcpSnippets,
  buildSuggestedPrompt,
  clientFileHint,
  MCP_CLIENTS,
  TOKEN_FILE_WARNING,
  TOKEN_PLACEHOLDER,
} from '@/lib/mcp-config';

function Row({
  label,
  value,
  copyLabel,
  testId,
}: {
  label: string;
  value: string;
  copyLabel: string;
  testId?: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-md border px-3 py-2">
      <span className="text-muted-foreground w-full shrink-0 text-xs font-medium sm:w-24">
        {label}
      </span>
      <code
        className="min-w-0 flex-1 basis-48 font-mono text-xs break-all"
        {...(testId ? { 'data-testid': testId } : {})}
      >
        {value}
      </code>
      <CopyButton value={value} size="sm" variant="ghost" label="Copiar" aria-label={copyLabel} />
    </div>
  );
}

interface McpConfigBlockProps {
  url: string;
  projectName: string;
  projectSlug?: string | undefined;
  /** Full secret, only inside the one-time modal. Undefined = generic instructions with a placeholder. */
  token?: string | undefined;
}

/** URL + header + project name, per-client config snippets and the suggested prompt. */
export function McpConfigBlock({ url, projectName, projectSlug, token }: McpConfigBlockProps) {
  const snippets = buildMcpSnippets({ url, token, projectSlug });
  const header = `Authorization: Bearer ${token ?? TOKEN_PLACEHOLDER}`;
  const prompt = buildSuggestedPrompt(projectName);

  return (
    <div className="min-w-0 space-y-4" data-testid="mcp-config-block">
      <div className="space-y-2">
        <Row label="URL do MCP" value={url} copyLabel="Copiar URL do MCP" testId="mcp-url" />
        <Row label="Header" value={header} copyLabel="Copiar header de autenticação" />
        <Row
          label="Projeto"
          value={projectSlug ? `${projectName} (${projectSlug})` : projectName}
          copyLabel="Copiar nome do projeto"
        />
      </div>

      <Tabs defaultValue="cursor" className="min-w-0 gap-3">
        <TabsList className="h-auto w-full flex-wrap justify-start">
          {MCP_CLIENTS.map((c) => (
            <TabsTrigger key={c.id} value={c.id}>
              {c.label}
            </TabsTrigger>
          ))}
        </TabsList>
        {MCP_CLIENTS.map((c) => (
          <TabsContent key={c.id} value={c.id} className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-muted-foreground min-w-0 flex-1 text-xs">
                Arquivo:{' '}
                <span className="break-words">{clientFileHint(c, token !== undefined)}</span>
              </p>
              <CopyButton
                value={snippets[c.id]}
                label={`Copiar configuração`}
                aria-label={`Copiar configuração do ${c.label}`}
                data-testid={`copy-snippet-${c.id}`}
              />
            </div>
            <pre
              tabIndex={0}
              className="bg-muted max-h-64 overflow-auto rounded-md border p-3 font-mono text-xs break-all whitespace-pre-wrap select-all"
              data-testid={`snippet-${c.id}`}
            >
              {snippets[c.id]}
            </pre>
            {c.id === 'claude-desktop' ? (
              <p className="text-muted-foreground text-xs">
                Requer Node.js 18+ (usa a ponte <code className="font-mono">mcp-remote</code>).
                Reinicie o Claude Desktop depois de salvar. No Windows, se o header não chegar (erro
                401), veja a variante sem espaços na seção Claude Desktop de{' '}
                <code className="font-mono">docs/mcp-integration.md</code>.
              </p>
            ) : null}
          </TabsContent>
        ))}
      </Tabs>

      {token !== undefined ? (
        <p
          role="note"
          data-testid="token-file-warning"
          className="text-score-average text-xs font-medium"
        >
          {TOKEN_FILE_WARNING} Guarde-o fora de repositórios.
        </p>
      ) : null}

      <div className="space-y-2 rounded-md border p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex items-center gap-2 text-sm font-medium">
            <MessageSquareText className="size-4" aria-hidden /> Prompt inicial sugerido
          </p>
          <CopyButton
            value={prompt}
            label="Copiar Prompt"
            successMessage="Prompt copiado."
            data-testid="copy-prompt"
          />
        </div>
        <p className="text-muted-foreground text-sm" data-testid="prompt-text">
          {prompt}
        </p>
      </div>
    </div>
  );
}
