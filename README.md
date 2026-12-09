# VitalsPulse

Plataforma de monitoramento de **PageSpeed Insights / Core Web Vitals** com **servidor MCP**. Você cadastra
projetos e URLs, agenda coletas com um construtor visual de cron (ou dispara manualmente com **Rodar Agora**),
acompanha notas e CWV em dashboards com filtros de período e consulta o histórico em clientes de IA
(Cursor, Claude Desktop, Windsurf, Antigravity) por um endpoint MCP remoto protegido por Secret Token.

## Visão geral

- **Dashboard global** e **dashboard por projeto** (gauges de Performance/Acessibilidade/Boas Práticas/SEO,
  cards de LCP/INP/CLS/FCP/TTFB, evolução temporal e comparação entre URLs), com filtros de 7 dias, 30 dias,
  3 meses, 6 meses, 12 meses, intervalo personalizado e estratégia (Mobile/Desktop).
- **Itens monitorados**: URL + estratégia + agendamento em cron (construtor visual: diário, semanal, intervalo
  ou expressão avançada; intervalo mínimo de 15 minutos entre execuções), histórico de coletas e oportunidades do Lighthouse.
- **MCP remoto** (`POST /mcp`, Streamable HTTP) com 4 tools de leitura, escopo por projeto via Secret Token.
- **Usuários e papéis** (`ADMIN` / `MEMBER`), tokens MCP, uso e cotas do Google PSI.

## Arquitetura

Monorepo pnpm com três pacotes. A **API é um único processo Node** que serve, ao mesmo tempo, a API HTTP
(Fastify), o endpoint MCP (`/mcp`), o relógio dos agendamentos (`node-cron`) e o worker da fila de coletas.
Cada tick de cron só enfileira a coleta numa fila durável no **Redis** (BullMQ). O worker roda no máximo 1
coleta por site por vez e sites diferentes em paralelo (`PSI_MAX_CONCURRENCY`). As coletas de um mesmo site
entram numa fila própria: "Rodar agora" passa à frente, depois os ticks do mais antigo ao mais novo, e quem
termina entrega o site ao próximo na hora. Nenhum tick é pulado: uma
reconciliação (no boot e a cada 5 minutos) enfileira os ticks perdidos durante um deploy ou uma queda do Redis.
Cada coleta faz `PSI_SAMPLES_PER_RUN` execuções do PageSpeed por estratégia e grava a mediana inteira.

```
Navegador ──► apps/web (Next.js 16) ──HTTP + cookie de sessão──► apps/api (Fastify)
Cliente IA ──► POST /mcp (Bearer vps_live_...) ─────────────────►   ├─ rotas /api/*
                                                                    ├─ servidor MCP (stateless)
                                                                    ├─ node-cron (relógio: enfileira)
                                                                    ├─ worker BullMQ ◄──► Redis (fila)
                                                                    └─ Prisma ──► PostgreSQL
                                                                  Google PageSpeed Insights API ◄── worker
```

| Camada    | Tecnologia                                                                                                                                                              |
| :-------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web       | Next.js 16 (Turbopack, React Compiler, Cache Components), React 19, Tailwind CSS 4, shadcn/ui (Radix), Recharts, TanStack Query, `Plus Jakarta Sans` + `JetBrains Mono` |
| API       | Node.js 22, Fastify 5, Prisma 7 (adapter `pg`), `node-cron`, BullMQ + `ioredis`, `@fastify/jwt` / `cookie` / `cors` / `rate-limit`, argon2                              |
| MCP       | SDK oficial `@modelcontextprotocol/server`, transporte Streamable HTTP sem sessão                                                                                       |
| Validação | Zod 4, schemas únicos em `packages/shared` (usados por API e web)                                                                                                       |
| Dados     | PostgreSQL 16; Redis 7 (fila de coletas)                                                                                                                                |
| Testes    | Vitest (shared e API, banco real), Playwright (E2E), Lighthouse                                                                                                         |

## Requisitos

- Node.js **22+** e pnpm **10** (`corepack enable`)
- PostgreSQL 16 e Redis 7 (ou Docker, para subir os dois com `docker compose`)
- Opcional: chave da Google PageSpeed Insights API ([guia](docs/google-pagespeed-setup.md))
- Para o E2E/Lighthouse: Google Chrome (`CHROME_PATH`, padrão `/usr/bin/google-chrome`)

## Quickstart local

```bash
# 1. Banco de dados e fila (Postgres + Redis; a API e o web rodam no host)
docker compose up -d postgres redis

# 2. Dependências
pnpm install

# 3. Variáveis de ambiente (nunca versione os .env)
cp apps/api/.env.example apps/api/.env      # ajuste JWT_SECRET (32+ caracteres) e SEED_ADMIN_*
cp apps/web/.env.example apps/web/.env.local

# 4. Migrations e usuário ADMIN inicial
pnpm --filter @vitalspulse/api db:migrate    # desenvolvimento (cria/aplica migrations)
# em ambientes sem schema novo: pnpm --filter @vitalspulse/api db:deploy
pnpm --filter @vitalspulse/api db:seed       # cria o ADMIN de SEED_ADMIN_* (só se não houver ADMIN ativo)

# 5. Subir API (http://localhost:3333) e web (http://localhost:3000)
pnpm dev
```

Abra <http://localhost:3000> e entre com `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`. Sem
`GOOGLE_PSI_API_KEY` a coleta funciona, mas com a cota compartilhada (muito baixa) do Google.

Para subir tudo em containers (Postgres + Redis + API + web): `docker compose --profile full up --build`.

## Scripts (raiz)

| Comando           | O que faz                                                                                                                                                                                                              |
| :---------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm dev`        | API (`tsx watch`) e web (`next dev`) em paralelo                                                                                                                                                                       |
| `pnpm lint`       | ESLint + Prettier (`--check`)                                                                                                                                                                                          |
| `pnpm typecheck`  | `tsc --noEmit` em todos os pacotes                                                                                                                                                                                     |
| `pnpm test`       | Vitest (shared, web e API; os testes da API usam o banco `vitalspulse_test` em `localhost:5432`, recriado a cada execução, e o Redis em `localhost:6379`). Sem banco/Redis: `pnpm --filter @vitalspulse/api test:unit` |
| `pnpm build`      | Build de shared, API e web                                                                                                                                                                                             |
| `pnpm e2e`        | Validação ponta a ponta (veja abaixo)                                                                                                                                                                                  |
| `pnpm lighthouse` | Lighthouse (mobile + desktop) no build de produção do web                                                                                                                                                              |
| `pnpm format`     | Prettier `--write`                                                                                                                                                                                                     |

### E2E (`pnpm e2e`)

Cria o banco descartável `vitalspulse_e2e`, faz o build, sobe um mock local do PageSpeed, a API e o web (builds
de produção) e dirige o Chrome com Playwright: login via seed, criação de usuário e RBAC, projeto + sidebar,
item com cron `30 8 * * 1,3,5`, coleta com **Rodar Agora**, filtros de período/estratégia, geração de Secret
Token e chamada real por um cliente MCP, revogação, uso/cotas, SSRF, Origin no MCP, rate limit, responsividade
(390px e 1280px, claro/escuro), console sem erros e nenhuma resposta 5xx. Imprime o checklist e sai com código
diferente de zero em qualquer falha; os processos e o banco são sempre removidos. Requer Postgres em
`localhost:5432` (`postgres`/`postgres`), Redis em `localhost:6379` (`E2E_REDIS_URL` para outro) e Chrome. Resultado e metodologia: [docs/qa-report.md](docs/qa-report.md).
O web é compilado com `NEXT_PUBLIC_API_URL` apontando para a API do E2E (`:3433`): depois do E2E, refaça `pnpm build` antes de usar o build do web localmente. As portas 3400, 3433 e 4410 precisam estar livres (o E2E falha logo no início se não estiverem).
Os scripts `apps/web/scripts/smoke*.mjs` são verificações visuais por tela, opcionais, contra uma stack já em execução.

## Estrutura de pastas

```
apps/
  api/                 Fastify + Prisma + node-cron + MCP
    prisma/            schema.prisma, migrations/, seed.ts
    src/{routes,services,mcp,lib,plugins,config}
    test/              testes Vitest (banco real, PSI mockado) e fixtures
  web/                 Next.js 16 (App Router)
    src/{app,components,hooks,lib,providers}
    scripts/           e2e/, lighthouse.mjs e smokes por tela
packages/shared/       schemas Zod e tipos compartilhados
docs/                  guias (veja abaixo)
docker/                entrypoint da API
docker-compose.yml           desenvolvimento (Postgres + Redis; perfil `full` = API + web)
docker-compose.dokploy.yml   produção no Dokploy
```

## Segurança (resumo)

- Senhas com **argon2id**; login com **rate limit**; mensagem única para credenciais inválidas.
- Sessão em cookie **HttpOnly**, `SameSite`, `Secure` em produção (`COOKIE_DOMAIN` obrigatório quando web e API
  ficam em subdomínios diferentes); papéis `ADMIN`/`MEMBER` verificados na API (RBAC), não só na interface.
- **Secret Tokens MCP** (`vps_live_...`): exibidos **uma única vez**, guardados apenas como **hash SHA-256**,
  vinculados a um projeto, com expiração opcional e revogação imediata.
- **Anti-SSRF** nas URLs monitoradas: apenas `http`/`https`, bloqueio de IPs privados/loopback/link-local e de
  hosts que resolvem para eles, verificado ao salvar e antes de cada coleta.
- **MCP**: `Authorization: Bearer` obrigatório; header `Origin`, quando presente, deve estar em
  `MCP_ALLOWED_ORIGINS`; transporte stateless; rate limit por rota.
- Segredos fora do Git (`.env*` ignorados, só `.env.example` versionado).

## Documentação

| Guia                                                             | Conteúdo                                                                   |
| :--------------------------------------------------------------- | :------------------------------------------------------------------------- |
| [docs/google-pagespeed-setup.md](docs/google-pagespeed-setup.md) | Criar e restringir a API Key do Google PSI, cotas e resiliência            |
| [docs/mcp-integration.md](docs/mcp-integration.md)               | Conectar Cursor, Claude Desktop, Windsurf e Antigravity ao `/mcp`          |
| [docs/deploy-dokploy.md](docs/deploy-dokploy.md)                 | Deploy em produção no Dokploy (Docker Compose, domínios, TLS)              |
| [docs/qa-report.md](docs/qa-report.md)                           | Validação E2E, Core Web Vitals do próprio web, responsividade e limitações |

## Troubleshooting

| Sintoma                                              | Causa provável / solução                                                                                                                                                        |
| :--------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Invalid environment: JWT_SECRET ...` ao subir a API | `JWT_SECRET` com menos de 32 caracteres ou ainda o placeholder `replace-with...`                                                                                                |
| Login funciona, mas o web volta para `/login`        | `NEXT_PUBLIC_API_URL`/`WEB_ORIGIN` divergentes (CORS/cookie); em produção confira `COOKIE_DOMAIN`. `NEXT_PUBLIC_API_URL` é embutida no build do web: faça novo build ao mudá-la |
| Coletas falham com `429`                             | Cota do Google PSI; configure `GOOGLE_PSI_API_KEY` ([guia](docs/google-pagespeed-setup.md))                                                                                     |
| `P1001`/`P1013` na API                               | Postgres fora do ar ou `DATABASE_URL` inválida (senha com caracteres especiais precisa de URL-encode)                                                                           |
| `pnpm test` falha ao conectar                        | O banco `vitalspulse_test` precisa existir em `localhost:5432` (`createdb -U postgres vitalspulse_test`)                                                                        |
| Cliente MCP recebe `401`/`403`                       | Token inválido/revogado/expirado, ou `Origin` fora de `MCP_ALLOWED_ORIGINS`; veja [docs/mcp-integration.md](docs/mcp-integration.md)                                            |
| URL recusada ao cadastrar (400)                      | Proteção anti-SSRF: use uma URL pública `http(s)`                                                                                                                               |
