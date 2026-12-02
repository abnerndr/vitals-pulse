import { AdminOnly } from '@/components/layout/admin-only';

// Placeholder: T14 fills the usage & quotas screen.
export default function UsagePage() {
  return (
    <AdminOnly>
      <div className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight">Uso &amp; Cotas</h1>
        <p className="text-muted-foreground text-sm">O consumo da API e do MCP aparecerá aqui.</p>
      </div>
    </AdminOnly>
  );
}
