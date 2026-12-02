import { cacheLife } from 'next/cache';

// Static, non-user-specific content: safe for 'use cache' (R2). Never put
// authenticated data in a cached component.
export async function Brand() {
  'use cache';
  cacheLife('max');
  return (
    <div className="flex flex-col gap-1">
      <span className="text-2xl font-semibold tracking-tight">VitalsPulse</span>
      <span className="text-muted-foreground text-sm">
        PageSpeed &amp; Core Web Vitals monitoring
      </span>
    </div>
  );
}
