# Relatório de QA (T16)

Data: 2026-12-02. Ambiente: Node 22, PostgreSQL 16 local, Google Chrome headless, Google PSI **mockado**
(a internet pública e o Google PSI não são acessíveis no ambiente de validação).

## Como reproduzir

```bash
pnpm lint && pnpm typecheck && pnpm test && pnpm build
pnpm e2e          # fluxos críticos + checklist da Seção 9 (banco descartável vitalspulse_e2e)
pnpm lighthouse   # Lighthouse mobile + desktop no build de produção do web
```

`pnpm e2e` usa as portas 3400 (web), 3433 (API) e 4410 (mock PSI) e o banco `vitalspulse_e2e`
(recriado e removido a cada execução). Como `NEXT_PUBLIC_API_URL` é embutida no build, o `.next` de
`apps/web` fica apontando para `localhost:3433` depois do E2E: refaça `pnpm build` antes de usar o build
localmente. `E2E_SKIP_BUILD=1` reaproveita o build anterior; `E2E_KEEP=1` deixa a stack no ar.

## Portão de verificação

| Comando | Resultado |
| :--- | :--- |
| `pnpm lint` | ESLint + Prettier sem erros |
| `pnpm typecheck` | OK (shared, api, web) |
| `pnpm test` | todos passando (shared, web e api; 2026-12-02) |
| `pnpm build` | OK (Turbopack) |
| `pnpm e2e` | 29 verificações, 0 falhas |

## Checklist Geral (Seção 9) via `pnpm e2e`

```
✓ Código simples e modular
    ✓ validation is centralized: no zod schemas outside packages/shared (except env parsing); api/web import @vitalspulse/shared
✓ Auth & Seed
    ✓ unauthenticated / redirects to /login; wrong password shows inline error
    ✓ seed admin logs in and sees the admin menu
    ✓ ADMIN creates a MEMBER user in /users and the new user logs in
✓ Navegação e Projetos
    ✓ create project: redirects to its dashboard and the sidebar updates immediately
    ✓ MEMBER sees the project in the sidebar too
✓ Dashboard & Aba Itens
    ✓ cron builder: Semanal Seg/Qua/Sex 08:30 -> 30 8 * * 1,3,5; item created
    ✓ scheduler registered the cron job (nextRunAt set by the API)
    ✓ Rodar Agora (PSI mock): RUNNING -> SUCCESS with Mobile/Desktop scores
    ✓ Visão Geral reflects the new run (gauges, CWV cards, charts)
    ✓ filters: 7d / 30d / 90d / custom range + strategy (UI, URL and API agree)
    ✓ /usage shows PSI and MCP counts (UI + API)
    ✓ global dashboard shows the project and MCP/PSI usage
✓ Visual shadcn/ui
    ✓ fonts: Plus Jakarta Sans (UI) and JetBrains Mono (cron) are applied
    ✓ no horizontal overflow at 390px and 1280px (light + dark) on every main page; screenshots saved
✓ Next.js 16 Performance
    ✓ Turbopack build, React Compiler enabled, cacheComponents + "use cache" used
✓ MCP Remoto + Secret Token
    ✓ ADMIN generates a Secret Token: shown once, never in DOM after closing, list shows prefix only
    ✓ real MCP client over Streamable HTTP: initialize, 4 tools, get_project_summary by name, other project -> isError
    ✓ revoke the token (UI) -> /mcp returns 401
✓ Segurança
    ✓ RBAC: MEMBER has no admin menu, /users and /usage are restricted, API answers 403
    ✓ token is stored only as a SHA-256 hash (no plaintext in the database)
    ✓ MCP: Origin not allowed -> 403; missing/invalid Bearer -> 401
    ✓ SSRF guard: private/loopback/metadata/non-http URLs rejected with 400 on item create
    ✓ secrets stay out of Git (.env ignored; no .env tracked)
    ✓ login rate limit (R9): the 11th attempt within a minute answers 429
✓ Documentação & Docker
    ✓ docs exist and every relative link in README.md and docs/*.md resolves
    ✓ docker compose files are valid (config only; the real compose up was verified manually, see Limitações)
✓ Global
    ✓ no console errors / page errors in any browser session
    ✓ no HTTP 5xx responses (browser + API calls) and no error-level API log lines
```

Detalhes úteis: filtros com dados reais (3 coletas retroativas inseridas por SQL) deram 7d=3, 30d=4, 90d=5,
Mobile 90d=3 e intervalo personalizado=1, iguais na UI, na URL e na API; `/usage` registrou 2 chamadas PSI
(Mobile + Desktop) e 3 chamadas MCP; o cliente MCP oficial (`@modelcontextprotocol/client`) listou as 4 tools.

### Limitações

- **Google PSI real não foi exercitado** (sem acesso à internet no ambiente de validação): a coleta usa o mock local
  (`PSI_API_BASE_URL`, só fora de produção) com a fixture `apps/api/test/fixtures/psi-mobile.json`.
- **Docker Compose**: dentro da suíte, o E2E valida apenas a configuração dos compose
  (`docker compose config`). A subida real foi verificada manualmente em um host Docker (Docker 29.8.1, WSL) no
  commit `7f13647`: as imagens da API e do web constroem; com um Postgres 16 novo, `prisma migrate deploy`
  aplica as migrations; o seed cria o admin e, ao reiniciar, é ignorado; `/health` responde 200, o login (POST)
  200, o web `/login` 200 e `/mcp` sem token 401; os dois containers ficam `healthy`. **Um deploy real no
  Dokploy e a API real do Google PSI não foram exercitados.**
- **Clientes de IA de terceiros** (Cursor, Claude Desktop etc.) não foram testados; o contrato foi validado com o
  cliente MCP oficial sobre Streamable HTTP.
- Fontes: o `next/font/local` (Turbopack) renomeia as famílias para `fontSans`/`fontMono`; os arquivos são os
  woff2 de Plus Jakarta Sans e JetBrains Mono (`apps/web/src/lib/fonts.ts`) e o E2E confirma que foram carregados.
- Itens do checklist de natureza subjetiva (código "simples", visual "limpo") foram cobertos por verificações
  estáticas e screenshots, não por uma garantia automatizada completa.

## Responsividade

O E2E percorre `/login`, `/`, projeto (Visão Geral e Itens), `/tokens`, `/users` e `/usage` em 390px e 1280px,
nos temas claro e escuro, falha se houver rolagem horizontal e salva screenshots em
`.superpowers/sdd/action-plan/shots/T16-*.png` (não versionadas). Nenhum overflow encontrado.

## Core Web Vitals do próprio `apps/web` (Lighthouse 13, build de produção local)

Mobile = emulação padrão do Lighthouse (CPU 4x mais lenta, rede 4G lenta); desktop = preset desktop.
Páginas autenticadas usam o cookie de sessão; o projeto tem 1 URL com 1 coleta (mock).

| Página | Perfil | Perf | A11y | Boas práticas | SEO | FCP | LCP | TBT | CLS | Speed Index |
| :--- | :--- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: |
| /login (anônimo) | mobile | 91 | 100 | 100 | 100 | 0.8 s | 0.8 s | 334 ms | 0.088 | 0.8 s |
| /login (anônimo) | desktop | 100 | 100 | 100 | 100 | 0.2 s | 0.2 s | 16 ms | 0.015 | 0.3 s |
| / (dashboard) | mobile | 53 | 100 | 100 | 100 | 0.8 s | 5.1 s | 1747 ms | 0 | 3.3 s |
| / (dashboard) | desktop | 92 | 100 | 100 | 100 | 0.2 s | 1.1 s | 187 ms | 0.013 | 0.8 s |
| /projects/:slug | mobile | 53 | 100 | 100 | 100 | 0.8 s | 5.5 s | 1611 ms | 0 | 2.5 s |
| /projects/:slug | desktop | 93 | 100 | 100 | 100 | 0.2 s | 1.2 s | 169 ms | 0.004 | 0.8 s |

(Os valores variam alguns pontos entre execuções.) O Lighthouse mede INP apenas em campo; o TBT é o proxy de laboratório.

### Correção aplicada

- **Contraste (a11y 96 para 100)** nas páginas autenticadas: `--muted-foreground` do tema claro
  (`oklch(0.552 ...)` para `oklch(0.52 ...)`) dava 4,39:1 sobre `--muted` (botões de período e badges); agora passa de 4,5:1.

### Pontos de atenção (não corrigidos)

- **Dashboard e página de projeto no mobile (Perf ~53)**: LCP de 5 s e TBT de 1,6 a 1,7 s sob CPU 4x mais lenta.
  O conteúdo depende de dados buscados no cliente (decisão R2) e o JavaScript é dominado pelo Recharts (maior chunk,
  ~460 kB). Um teste de carregar os gráficos com `next/dynamic` não melhorou o resultado e foi descartado. Caminhos
  possíveis para uma próxima iteração: renderizar o esqueleto/KPIs no servidor com dados pré-buscados, reduzir o
  bundle dos gráficos (substituir o Recharts por SVG simples nos gauges/sparklines) e revisar o JavaScript legado
  sinalizado pelo Lighthouse. No desktop e em dispositivos reais o desempenho é bom (Perf 92-100).
- `/login` mobile: CLS 0,088 (dentro do limite de 0,1, mas próximo).
