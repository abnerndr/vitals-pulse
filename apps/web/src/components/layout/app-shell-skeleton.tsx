import { Skeleton } from '@/components/ui/skeleton';

/** Suspense fallback for the authenticated shell: mirrors the sidebar width, header bar and content. */
export function AppShellSkeleton() {
  return (
    <div className="flex min-h-svh w-full" aria-busy="true" aria-label="Carregando">
      <aside className="bg-sidebar border-sidebar-border hidden w-64 shrink-0 flex-col gap-4 border-r p-3 md:flex">
        <div className="flex items-center gap-2 px-1">
          <Skeleton className="size-7 rounded-md" />
          <Skeleton className="h-5 w-28" />
        </div>
        <Skeleton className="h-8 w-full" />
        <div className="mt-2 space-y-2">
          <Skeleton className="h-4 w-16" />
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
        </div>
        <div className="space-y-2">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-8 w-full" />
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-14 items-center gap-3 border-b px-4">
          <Skeleton className="size-7" />
          <Skeleton className="h-4 w-40" />
        </div>
        <div className="space-y-3 p-4 md:p-6">
          <Skeleton className="h-6 w-56" />
          <Skeleton className="h-4 w-80 max-w-full" />
          <Skeleton className="h-32 w-full max-w-xl" />
        </div>
      </div>
    </div>
  );
}
