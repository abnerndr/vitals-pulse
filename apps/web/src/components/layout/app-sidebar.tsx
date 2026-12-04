'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Activity,
  BarChart3,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Moon,
  Plus,
  Sun,
  Users,
} from 'lucide-react';
import { useTheme } from 'next-themes';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ScoreBadge } from '@/components/score-badge';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSkeleton,
  useSidebar,
} from '@/components/ui/sidebar';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useLogout, useMe } from '@/lib/queries/auth';
import { useProjects } from '@/lib/queries/projects';
import { useCreateProjectDialog } from '@/providers/create-project-provider';

function initials(name: string | undefined): string {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/);
  return (
    (
      (parts[0]?.[0] ?? '') + (parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : '')
    ).toUpperCase() || '?'
  );
}

function NavLink({
  href,
  icon: Icon,
  children,
  exact = false,
}: {
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  children: React.ReactNode;
  exact?: boolean;
}) {
  const pathname = usePathname();
  const { isMobile, setOpenMobile } = useSidebar();
  const active = exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild isActive={active}>
        <Link href={href} onClick={() => isMobile && setOpenMobile(false)}>
          <Icon />
          <span>{children}</span>
        </Link>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

function ProjectsGroup() {
  const pathname = usePathname();
  const { isMobile, setOpenMobile } = useSidebar();
  const { openCreateProject } = useCreateProjectDialog();
  const { data: projects, isPending, isError, refetch } = useProjects();

  return (
    <SidebarGroup>
      <SidebarGroupLabel>Projetos</SidebarGroupLabel>
      <SidebarGroupAction
        title="Criar projeto"
        aria-label="Criar projeto"
        onClick={openCreateProject}
      >
        <Plus />
      </SidebarGroupAction>
      <SidebarGroupContent>
        <SidebarMenu data-testid="sidebar-projects">
          {isPending ? (
            Array.from({ length: 4 }, (_, i) => (
              <SidebarMenuSkeleton key={i} width={['75%', '55%', '65%', '45%'][i]!} />
            ))
          ) : isError ? (
            <li className="text-muted-foreground px-2 py-1.5 text-xs">
              Não foi possível carregar os projetos.{' '}
              <button type="button" className="underline" onClick={() => refetch()}>
                Tentar de novo
              </button>
            </li>
          ) : projects.length === 0 ? (
            <li className="text-muted-foreground px-2 py-1.5 text-xs">
              Nenhum projeto ainda. Use o botão + para criar o primeiro.
            </li>
          ) : (
            projects.map((project) => {
              const href = `/projects/${project.slug}`;
              const active = pathname === href;
              return (
                <SidebarMenuItem key={project.id}>
                  <SidebarMenuButton asChild isActive={active} className="pr-12">
                    <Link href={href} onClick={() => isMobile && setOpenMobile(false)}>
                      <span>{project.name}</span>
                    </Link>
                  </SidebarMenuButton>
                  <div className="pointer-events-none absolute top-1.5 right-1">
                    <ScoreBadge score={project.lastPerformanceAvg} />
                  </div>
                </SidebarMenuItem>
              );
            })
          )}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}

function UserFooter() {
  const { data: me } = useMe();
  const logout = useLogout();
  const { resolvedTheme, setTheme } = useTheme();
  const isDark = resolvedTheme === 'dark';

  return (
    <SidebarFooter className="border-sidebar-border border-t">
      <div className="flex items-center gap-2 p-1">
        <Avatar className="size-8">
          <AvatarFallback className="text-xs font-medium">{initials(me?.name)}</AvatarFallback>
        </Avatar>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm leading-tight font-medium">{me?.name ?? '…'}</p>
          {me?.organization ? (
            <p className="text-muted-foreground truncate text-[11px] leading-tight">
              {me.organization.name}
            </p>
          ) : null}
          {me ? (
            <Badge
              variant={me.role === 'ADMIN' ? 'default' : 'secondary'}
              className="mt-0.5 h-4 px-1.5 text-[10px]"
            >
              {me.role === 'ADMIN' ? 'Admin' : 'Membro'}
            </Badge>
          ) : null}
        </div>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="size-8"
              aria-label="Alternar tema"
              onClick={() => setTheme(isDark ? 'light' : 'dark')}
            >
              {/* CSS-driven icons: resolvedTheme is unknown on the server (would mismatch on hydration). */}
              <Sun className="hidden dark:block" />
              <Moon className="dark:hidden" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top">{isDark ? 'Tema claro' : 'Tema escuro'}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="size-8"
              aria-label="Sair"
              disabled={logout.isPending}
              onClick={() => logout.mutate()}
            >
              <LogOut />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top">Sair</TooltipContent>
        </Tooltip>
      </div>
    </SidebarFooter>
  );
}

export function AppSidebar() {
  const { data: me } = useMe();
  const isAdmin = me?.role === 'ADMIN';

  return (
    <Sidebar>
      <SidebarHeader className="p-3">
        <Link href="/" className="flex items-center gap-2 px-1">
          <span className="bg-primary text-primary-foreground flex size-7 items-center justify-center rounded-md">
            <Activity className="size-4" />
          </span>
          <span className="text-base font-semibold tracking-tight">VitalsPulse</span>
        </Link>
        <SidebarMenu className="mt-1">
          <NavLink href="/" icon={LayoutDashboard} exact>
            Dashboard
          </NavLink>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <ProjectsGroup />
        <SidebarGroup>
          <SidebarGroupLabel>Integrações &amp; Sistema</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              <NavLink href="/tokens" icon={KeyRound}>
                Tokens MCP
              </NavLink>
              <NavLink href="/users" icon={Users}>
                Usuários
              </NavLink>
              {isAdmin ? (
                <NavLink href="/usage" icon={BarChart3}>
                  Uso &amp; Cotas
                </NavLink>
              ) : null}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <UserFooter />
    </Sidebar>
  );
}
