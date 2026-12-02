'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';

/**
 * Legacy copy for non-secure contexts (plain http hosts have no navigator.clipboard). The textarea
 * goes INSIDE the active dialog (a Radix focus trap steals focus from anything outside it) and the
 * result only counts when the selection really covered the text, so a lost selection is never
 * reported as copied.
 */
function legacyCopy(text: string, anchor?: Element | null): boolean {
  const previous = document.activeElement as HTMLElement | null;
  // Anchor on the click target (Safari does not focus buttons on click, so activeElement is unreliable).
  const host =
    anchor?.closest('[role="dialog"]') ?? previous?.closest('[role="dialog"]') ?? document.body;
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.top = '0';
  area.style.opacity = '0';
  host.appendChild(area);
  let ok = false;
  try {
    area.focus({ preventScroll: true });
    area.select();
    area.setSelectionRange(0, text.length);
    const selected =
      document.activeElement === area &&
      area.selectionStart === 0 &&
      area.selectionEnd === text.length;
    ok = document.execCommand('copy') && selected;
  } catch {
    ok = false;
  }
  area.remove();
  previous?.focus({ preventScroll: true });
  return ok;
}

/** Clipboard write; falls back to the legacy path when the async API is unavailable or refuses. */
export async function copyText(text: string, anchor?: Element | null): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the legacy path
  }
  return legacyCopy(text, anchor);
}

interface CopyButtonProps extends Omit<React.ComponentProps<typeof Button>, 'onClick' | 'value'> {
  /** Text copied to the clipboard. */
  value: string;
  label?: string;
  copiedLabel?: string;
  /** Toast text on success (never put a secret in it). */
  successMessage?: string;
}

export function CopyButton({
  value,
  label = 'Copiar',
  copiedLabel = 'Copiado',
  successMessage,
  children,
  ...props
}: CopyButtonProps) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  async function onClick(event: React.MouseEvent<HTMLButtonElement>) {
    const anchor = event.currentTarget; // captured before the await
    if (await copyText(value, anchor)) {
      setCopied(true);
      if (successMessage) toast.success(successMessage);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 2000);
    } else {
      toast.error(
        'Não foi possível copiar automaticamente. Selecione o texto e copie manualmente (Ctrl+C).',
      );
    }
  }

  return (
    <Button type="button" variant="outline" size="sm" onClick={onClick} {...props}>
      {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
      {children ?? (copied ? copiedLabel : label)}
      <span role="status" className="sr-only">
        {copied ? copiedLabel : ''}
      </span>
    </Button>
  );
}
