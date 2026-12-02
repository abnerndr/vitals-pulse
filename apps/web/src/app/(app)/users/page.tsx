import { AdminOnly } from '@/components/layout/admin-only';

// Placeholder: T14 fills the user management screen.
export default function UsersPage() {
  return (
    <AdminOnly>
      <div className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight">Usuários</h1>
        <p className="text-muted-foreground text-sm">A gestão de usuários aparecerá aqui.</p>
      </div>
    </AdminOnly>
  );
}
