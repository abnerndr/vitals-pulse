'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';

/** Clipboard write with a textarea fallback for non-secure contexts. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the legacy path
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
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

  async function onClick() {
    if (await copyText(value)) {
      setCopied(true);
      if (successMessage) toast.success(successMessage);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 2000);
    } else {
      toast.error('Não foi possível copiar. Selecione o texto e copie manualmente.');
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
