# Fila de coletas e coerência com o PageSpeed — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** As coletas agendadas passam por uma fila durável (BullMQ + Redis) que não pula nem perde nenhuma execução e roda no máximo 1 coleta por site por vez. Cada coleta grava a execução mediana de N amostras, com laboratório e campo separados, e é exibida sem misturar estratégias.

**Architecture:**
- O `node-cron` continua sendo só o relógio: cada tick enfileira um job BullMQ com `jobId` determinístico. Um worker no processo da API processa a fila.
- O worker serializa os jobs de cada item por um ZSET no Redis ordenado por `scheduledFor` e de cada site por um lock por host.
- Cada estratégia faz N amostras sequenciais. O progresso fica salvo nos dados do job, então uma retomada não repete chamadas ao Google.
- Uma reconciliação (no boot e a cada 5 min) enfileira todos os ticks perdidos e limpa estados órfãos.

**Tech Stack:** Node 22, Fastify 5, Prisma 7 (Postgres 16), `bullmq` v6 + `ioredis`, `node-cron` v4, Zod 4, Vitest, Next.js 16 / React 19 / TanStack Query.

**Spec:** [docs/superpowers/specs/2026-12-08-fila-coletas-e-coerencia-psi-design.md](../specs/2026-12-08-fila-coletas-e-coerencia-psi-design.md)

## Global Constraints

- Trabalhar no branch `feat/fila-coletas-psi`, com um commit por task. Mensagens de commit no padrão do repositório (`feat(api): ...`, `fix(web): ...`), terminando com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Textos para o usuário em pt-BR. Mensagem de erro gravada nunca contém a API key.
- Nenhum tick de cron é pulado ou juntado. Só o **mesmo** tick é deduplicado, pelo `jobId`.
- No máximo 1 coleta por host (`hostname:porta`) por vez. Sites diferentes rodam em paralelo até `PSI_MAX_CONCURRENCY`.
- `PSI_SAMPLES_PER_RUN`: inteiro de 1 a 5, padrão 3. `PSI_MAX_CONCURRENCY`: de 1 a 10, padrão 4.
- `REDIS_URL`: obrigatória, protocolo `redis:` ou `rediss:`.
- O run gravado é sempre uma amostra real inteira (a mediana). Nunca uma média sintética.
- Nenhum agregado mistura MOBILE com DESKTOP, laboratório com campo, nem escopo URL com escopo ORIGIN.
- Redis fora **não** derruba a API: `/health` continua 200 se o banco responde.
- Nomes de fila e chaves:
  - fila: `pagespeed-collect`;
  - ZSET de pendentes: `<fila>:pending:<itemId>`;
  - chave do clique manual: `<fila>:manual:<itemId>`;
  - lock de host: `<fila>:host:<host>`;
  - `jobId` de cron: `cron-<itemId>-<scheduledFor em ms>` (o BullMQ não aceita `:` em ids customizados).
- Prioridades BullMQ: manual `1`, cron `10`. Opções de job:
  - `attempts: 3`;
  - `backoff: { type: 'exponential', delay: 60_000 }`;
  - `removeOnComplete: { age: 604_800, count: 1000 }`;
  - `removeOnFail: { age: 2_592_000 }`.
- Verificação local: só `pnpm lint`, `pnpm typecheck`, `pnpm build` e os testes puros:
  - `pnpm --filter @vitalspulse/api test:unit`;
  - `pnpm --filter @vitalspulse/shared test`;
  - `pnpm --filter @vitalspulse/web test`.

  Os testes que precisam de Postgres ou Redis (`pnpm --filter @vitalspulse/api test`) rodam no CI. Não montar ambiente local com Docker.

## Review Focus

1. **Item apagado ou desativado com jobs na fila.**
   - Item apagado: o job termina sem efeito e sai do ZSET.
   - Item desativado: jobs CRON são descartados sem run; MANUAL ainda roda.

   Teste na Task 7.
2. **Restart no meio de um job.** A retomada pula a estratégia que já tem `runId` em `progress` e reaproveita as amostras salvas, sem chamar o PSI de novo para elas. Teste na Task 7.
3. **Redis indisponível.**
   - No tick: o `nextRunAt` não avança e a reconciliação recupera o tick (Task 8).
   - No "Rodar agora": responde 503 "Fila indisponível, tente novamente em instantes" (Task 9).
4. **Runs antigos** (`sampleCount=1`, `samplesJson`, `fieldScope` e `scheduledFor` nulos).
   - A API devolve `samples: null` e `performanceRange: null`.
   - As médias de campo os ignoram.
   - A web mostra "—" para a faixa.

   Testes nas Tasks 9, 10 e 11.
5. **Amostras com `performanceScore` nulo** (categoria com erro no Lighthouse).
   - A mediana ignora as nulas quando há alguma não nula.
   - Se todas forem nulas, devolve a primeira.

   Teste na Task 3.

---

## Mapa de arquivos

| Arquivo | Responsabilidade |
| :-- | :-- |
| `apps/api/src/config/env.ts` | `REDIS_URL`, `PSI_SAMPLES_PER_RUN`, novo padrão de `PSI_MAX_CONCURRENCY` |
| `apps/api/prisma/schema.prisma` + `migrations/20261208120000_queue_samples_field/migration.sql` | colunas novas e renomeadas, enum `FieldScope`, `ItemStatus.QUEUED` |
| `apps/api/src/services/pagespeed/parse.ts` | métricas de laboratório + campo (URL/ORIGIN) + metadados |
| `apps/api/src/services/pagespeed/samples.ts` (novo) | mediana, resumo de amostra, detecção de cache |
| `apps/api/src/services/pagespeed/collector.ts` (novo) | N amostras sequenciais de uma estratégia, classificação de erro |
| `apps/api/src/services/pagespeed/persist.ts` (novo) | grava o run (SUCCESS ou ERROR) e o `usage_logs` de cada tentativa |
| `apps/api/src/services/pagespeed/runner.ts` | **removido** na Task 9 (substituído por collector, persist e fila) |
| `apps/api/src/services/queue/connection.ts` (novo) | conexão ioredis para o BullMQ |
| `apps/api/src/services/queue/queue.ts` (novo) | `createCollectQueue`: enfileirar cron/manual, contagem por item, chaves |
| `apps/api/src/services/queue/locks.ts` (novo) | lock com token (acquire, extend, release) |
| `apps/api/src/services/queue/item-status.ts` (novo) | `markQueued`, `settleItemStatus` |
| `apps/api/src/services/queue/processor.ts` (novo) | processa um job (ordem por item, lock por host, retomada, retentativa) |
| `apps/api/src/services/queue/worker.ts` (novo) | `startCollectWorker` + handler de falha final |
| `apps/api/src/services/queue/reconcile.ts` (novo) | ticks perdidos, ZSETs órfãos, status órfãos, aviso de backlog |
| `apps/api/src/services/schedule-summary.ts` | + `ticksBetween` |
| `apps/api/src/services/scheduler.ts` | tick → `enqueue`; `start()` não sobrescreve `nextRunAt` passado |
| `apps/api/src/server.ts`, `apps/api/src/app.ts` | bootstrap da fila, worker, reconciliação e encerramento |
| `apps/api/src/routes/{items,health,metrics}.ts` | run manual 202 QUEUED, `queuedCount`, campo redis, estratégia sem mistura |
| `apps/api/src/services/{metrics,items,report}.ts` | médias de laboratório e campo, última coleta com faixa, relatório |
| `apps/api/src/mcp/tools/*.ts`, `apps/api/src/mcp/server.ts` | `byStrategy`, CWV de campo, bloco `lab`, descrições |
| `packages/shared/src/{enums,responses,items-metrics,cwv,period,mcp}.ts` | contratos |
| `apps/web/src/...` | filtro Mobile/Desktop, cards de laboratório e campo, "Na fila", faixa, histórico |
| `docker-compose.dokploy.yml`, `docker-compose.yml`, `.env.example`, `apps/api/.env.example`, `.github/workflows/ci.yml`, `apps/web/scripts/e2e/stack.mjs`, `README.md`, `docs/deploy-dokploy.md`, `docs/google-pagespeed-setup.md` | infraestrutura e documentação |

---

### Task 1: Variáveis de ambiente, Redis na infraestrutura e config de testes unitários

**Files:**
- Modify: `apps/api/src/config/env.ts`
- Modify: `apps/api/vitest.config.ts` (env `REDIS_URL: process.env.TEST_REDIS_URL ?? 'redis://localhost:6379'`)
- Create: `apps/api/vitest.unit.config.ts` (sem `globalSetup`, `include: ['test/unit/**/*.test.ts']`, mesmo bloco `env`)
- Modify: `apps/api/package.json`:
  - script `"test:unit": "vitest run -c vitest.unit.config.ts"`;
  - dependências `bullmq@^6.7.13` e `ioredis@^5`.
- Move para `apps/api/test/unit/`: `pagespeed-parse.test.ts`, `pagespeed-client.test.ts`, `schedule-summary.test.ts` e `env.test.ts`, só os que não importam `prisma` (conferir com `grep -l "lib/prisma"`). Ajustar os imports relativos (`../../src/...`, `../fixtures/...`).
- Modify: `docker-compose.dokploy.yml`, `docker-compose.yml`, `.env.example`, `apps/api/.env.example`, `.github/workflows/ci.yml`, `apps/web/scripts/e2e/stack.mjs`, `docs/deploy-dokploy.md`
- Test: `apps/api/test/unit/env.test.ts`

**Interfaces:**
- Produces: `Env.REDIS_URL: string`, `Env.PSI_SAMPLES_PER_RUN: number`, `Env.PSI_MAX_CONCURRENCY: number` (padrão 4).

- [ ] **Step 1: Criar o branch:** `git checkout -b feat/fila-coletas-psi`.
- [ ] **Step 2: Escrever os testes que falham** em `test/unit/env.test.ts`. Use o objeto base que o arquivo já usa e acrescente `REDIS_URL`:

```ts
it('requires REDIS_URL with redis/rediss protocol', () => {
  expect(() => loadEnv({ ...base, REDIS_URL: undefined })).toThrow(/REDIS_URL/);
  expect(() => loadEnv({ ...base, REDIS_URL: 'http://x:6379' })).toThrow(/REDIS_URL/);
  expect(loadEnv({ ...base, REDIS_URL: 'rediss://:pw@h:6380' }).REDIS_URL).toBe('rediss://:pw@h:6380');
});
it('PSI_SAMPLES_PER_RUN defaults to 3 and accepts 1..5', () => {
  expect(loadEnv(base).PSI_SAMPLES_PER_RUN).toBe(3);
  expect(loadEnv({ ...base, PSI_SAMPLES_PER_RUN: '5' }).PSI_SAMPLES_PER_RUN).toBe(5);
  expect(() => loadEnv({ ...base, PSI_SAMPLES_PER_RUN: '0' })).toThrow();
  expect(() => loadEnv({ ...base, PSI_SAMPLES_PER_RUN: '6' })).toThrow();
});
it('PSI_MAX_CONCURRENCY defaults to 4', () => {
  expect(loadEnv(base).PSI_MAX_CONCURRENCY).toBe(4);
});
```

- [ ] **Step 3: Rodar e ver falhar:** `pnpm --filter @vitalspulse/api test:unit -- env`. Esperado: FAIL (script ou campo inexistente).
- [ ] **Step 4: Implementar** os três campos em `envSchema`. `REDIS_URL` usa `z.url({ protocol: /^rediss?$/ })`. Instalar as dependências com `pnpm --filter @vitalspulse/api add bullmq@^6.7.13 ioredis@^5`.
- [ ] **Step 5: Infraestrutura.**
  - `docker-compose.dokploy.yml`:
    - serviço `redis`: `image: redis:7-alpine`, `restart: unless-stopped`;
    - `command: ['redis-server', '--appendonly', 'yes', '--maxmemory-policy', 'noeviction', '--requirepass', '${REDIS_PASSWORD:?REDIS_PASSWORD is required (openssl rand -hex 24)}']`;
    - volume `redis_data:/data`, `networks: internal: aliases: [vitalspulse-redis]`, sem `ports`;
    - healthcheck `['CMD-SHELL', 'redis-cli -a "$${REDIS_PASSWORD}" --no-auth-warning ping | grep PONG']` com `environment: REDIS_PASSWORD: ${REDIS_PASSWORD}`;
    - na `api`: `depends_on.redis: service_healthy`, `REDIS_URL: redis://:${REDIS_PASSWORD}@vitalspulse-redis:6379`, `PSI_SAMPLES_PER_RUN: ${PSI_SAMPLES_PER_RUN:-3}`, `PSI_MAX_CONCURRENCY: ${PSI_MAX_CONCURRENCY:-4}`, `stop_grace_period: 30s`;
    - reescrever o comentário de `replicas` (a fila evita duplicação, mas manter 1);
    - volume `redis_data`.
  - `docker-compose.yml`: `redis` sem senha, com `ports: ['6379:6379']`. O perfil `full` passa `REDIS_URL: redis://redis:6379`.
  - `.env.example` e `apps/api/.env.example`: `REDIS_PASSWORD`, `REDIS_URL`, `PSI_SAMPLES_PER_RUN=3`, `PSI_MAX_CONCURRENCY=4`, com comentários em pt-BR.
  - CI: `services.redis` (`image: redis:7`, `ports: ['6379:6379']`, healthcheck `redis-cli ping`). No passo `pnpm test`, `env: TEST_REDIS_URL: redis://localhost:6379`.
  - `stack.mjs`: repassar `REDIS_URL` (padrão `redis://localhost:6379`) para o processo da API do E2E.
  - `docs/deploy-dokploy.md`: tabela de variáveis com `REDIS_PASSWORD`, `PSI_SAMPLES_PER_RUN` e `PSI_MAX_CONCURRENCY`, e o serviço `redis` na lista.
- [ ] **Step 6: Verificar:** `pnpm --filter @vitalspulse/api test:unit` (PASS), `pnpm typecheck` e `pnpm lint` (sem erros). Validar o compose de produção com `REDIS_PASSWORD=x POSTGRES_PASSWORD=x JWT_SECRET=x COOKIE_DOMAIN=x WEB_ORIGIN=https://x NEXT_PUBLIC_API_URL=https://x docker compose -f docker-compose.dokploy.yml config -q` **só se o binário `docker compose` existir**. Caso contrário, conferir o YAML com `node -e "require('yaml')"` ou revisão visual. Não instalar Docker.
- [ ] **Step 7: Commit:** `feat(infra): add Redis service, queue env vars and unit test config`.

---

### Task 2: Modelo de dados e parse de laboratório + campo + metadados

**Files:**
- Modify: `apps/api/prisma/schema.prisma`
- Create: `apps/api/prisma/migrations/20261208120000_queue_samples_field/migration.sql`
- Regenerate: `apps/api/src/generated/prisma/**` (`pnpm --filter @vitalspulse/api db:generate`, sem banco)
- Modify: `apps/api/src/services/pagespeed/parse.ts`
- Modify (rename mecânico `inpMs` → `fieldInpMs` e `ttfbMs` → `serverResponseMs`, para o typecheck ficar verde):
  - `apps/api/src/services/{metrics,items,report}.ts`, `apps/api/src/routes/items.ts` (`toRun`), `apps/api/src/mcp/tools/history.ts`;
  - `packages/shared/src/{responses,items-metrics,cwv}.ts` (só as chaves de run e de último run; as médias mudam na Task 10);
  - `apps/web` onde quebrar.
- Modify: `packages/shared/src/enums.ts` (`itemStatusSchema` ganha `'QUEUED'`; novo `fieldScopeSchema = z.enum(['URL','ORIGIN'])`)
- Test: `apps/api/test/unit/pagespeed-parse.test.ts`

**Interfaces:**
- Produces:

```ts
export type FieldScope = 'URL' | 'ORIGIN';
export interface ParsedMetrics {
  performanceScore: number | null; accessibilityScore: number | null;
  bestPracticesScore: number | null; seoScore: number | null;
  lcpMs: number | null; fcpMs: number | null; speedIndexMs: number | null;
  tbtMs: number | null; cls: number | null; serverResponseMs: number | null; // laboratório
  fieldLcpMs: number | null; fieldInpMs: number | null; fieldCls: number | null;
  fieldFcpMs: number | null; fieldTtfbMs: number | null; fieldScope: FieldScope | null;
  cruxOverallCategory: string | null;
  opportunitiesJson: Opportunity[];
  analyzedUrl: string | null;
  lighthouseVersion: string | null;
  fetchTime: string | null;      // ISO, lighthouseResult.fetchTime
  runWarnings: string[];
}
```

  `PsiApiResponse` ganha:
  - `lighthouseResult.lighthouseVersion?`, `fetchTime?` e `runWarnings?: string[]`;
  - `loadingExperience.origin_fallback?: boolean`;
  - `originLoadingExperience?` (mesmo formato de `loadingExperience`).

- [ ] **Step 1: Escrever os testes que falham** (fixture `psi-mobile.json` estendido em memória):

```ts
it('lab vs field: CLS do campo vem ÷100 e escopo URL', () => {
  const m = parsePsiResponse(fixture);
  expect(m).toMatchObject({ lcpMs: 3457, serverResponseMs: 312, fieldLcpMs: 2900, fieldInpMs: 212,
    fieldCls: 0.08, fieldFcpMs: 1850, fieldTtfbMs: 640, fieldScope: 'URL' });
  expect(m).not.toHaveProperty('inpMs');
  expect(m).not.toHaveProperty('ttfbMs');
});
it('origin_fallback → usa originLoadingExperience com escopo ORIGIN', () => {
  const json = { ...fixture,
    loadingExperience: { ...fixture.loadingExperience, origin_fallback: true },
    originLoadingExperience: { metrics: { LARGEST_CONTENTFUL_PAINT_MS: { percentile: 3100 } }, overall_category: 'SLOW' } };
  expect(parsePsiResponse(json)).toMatchObject({ fieldLcpMs: 3100, fieldScope: 'ORIGIN', cruxOverallCategory: 'SLOW', fieldInpMs: null });
});
it('sem dados de campo → tudo nulo e fieldScope null', () => {
  const { loadingExperience: _a, ...rest } = fixture;
  expect(parsePsiResponse(rest)).toMatchObject({ fieldScope: null, fieldLcpMs: null, cruxOverallCategory: null });
});
it('metadados do Lighthouse', () => {
  const json = { ...fixture, lighthouseResult: { ...fixture.lighthouseResult,
    fetchTime: '2026-12-08T11:00:00.000Z', runWarnings: ['Redirecionou'] } };
  expect(parsePsiResponse(json)).toMatchObject({ lighthouseVersion: '12.6.0',
    fetchTime: '2026-12-08T11:00:00.000Z', runWarnings: ['Redirecionou'] });
});
```

- [ ] **Step 2: Rodar e ver falhar:** `pnpm --filter @vitalspulse/api test:unit -- pagespeed-parse`.
- [ ] **Step 3: Escrever o schema e a migration.** Em `PagespeedRun`:
  - renomear `inpMs` para `fieldInpMs` e `ttfbMs` para `serverResponseMs`;
  - adicionar `fieldLcpMs`, `fieldCls`, `fieldFcpMs`, `fieldTtfbMs` (`Float?`), `fieldScope FieldScope?`, `scheduledFor DateTime?`, `sampleCount Int @default(1)`, `samplesJson Json?`, `lighthouseVersion String?`, `fetchTime DateTime?` e `runWarnings Json?`.

  Criar `enum FieldScope { URL ORIGIN }` e acrescentar `QUEUED` em `ItemStatus`. A migration é escrita à mão:

```sql
ALTER TYPE "ItemStatus" ADD VALUE 'QUEUED';
CREATE TYPE "FieldScope" AS ENUM ('URL', 'ORIGIN');
ALTER TABLE "pagespeed_runs" RENAME COLUMN "inpMs" TO "fieldInpMs";
ALTER TABLE "pagespeed_runs" RENAME COLUMN "ttfbMs" TO "serverResponseMs";
ALTER TABLE "pagespeed_runs"
  ADD COLUMN "fieldLcpMs" DOUBLE PRECISION, ADD COLUMN "fieldCls" DOUBLE PRECISION,
  ADD COLUMN "fieldFcpMs" DOUBLE PRECISION, ADD COLUMN "fieldTtfbMs" DOUBLE PRECISION,
  ADD COLUMN "fieldScope" "FieldScope", ADD COLUMN "scheduledFor" TIMESTAMP(3),
  ADD COLUMN "sampleCount" INTEGER NOT NULL DEFAULT 1, ADD COLUMN "samplesJson" JSONB,
  ADD COLUMN "lighthouseVersion" TEXT, ADD COLUMN "fetchTime" TIMESTAMP(3), ADD COLUMN "runWarnings" JSONB;
```

  Runs antigos ficam com `fieldScope` nulo, porque o escopo deles é desconhecido. Rodar `db:generate`.
- [ ] **Step 4: Implementar `parsePsiResponse`.** Fonte de campo:
  1. `loadingExperience` com `metrics` não vazio e sem `origin_fallback` → `URL`;
  2. senão `originLoadingExperience` com `metrics` não vazio → `ORIGIN`;
  3. senão `loadingExperience` com `origin_fallback` → `ORIGIN`;
  4. senão nulo.

  Métricas de campo, a partir de `percentile`:
  - `LARGEST_CONTENTFUL_PAINT_MS`, `INTERACTION_TO_NEXT_PAINT`, `FIRST_CONTENTFUL_PAINT_MS` e `EXPERIMENTAL_TIME_TO_FIRST_BYTE`: arredondadas;
  - `CUMULATIVE_LAYOUT_SHIFT_SCORE`: dividida por 100.

  `cruxOverallCategory` vem da fonte escolhida. `fetchTime` só se for data válida. `runWarnings` filtra strings e corta cada uma em 300 caracteres.
- [ ] **Step 5: Aplicar o rename mecânico** nos consumidores listados. O `runner.ts` ainda faz spread de `...m` no create. Como os campos novos são compatíveis com o Prisma (`runWarnings` como `Prisma.InputJsonValue`, `fetchTime` como `new Date(...)` ou `null`), ajustar só o necessário para compilar.
- [ ] **Step 6: Verificar:** `pnpm --filter @vitalspulse/api test:unit` (PASS), `pnpm typecheck` e `pnpm --filter @vitalspulse/web test` (PASS).
- [ ] **Step 7: Commit:** `feat(api): separate lab and field metrics, store Lighthouse metadata`.

---

### Task 3: Amostras: mediana, resumo e detecção de cache

**Files:**
- Create: `apps/api/src/services/pagespeed/samples.ts`
- Modify: `packages/shared/src/responses.ts` (novo `runSampleSchema`)
- Test: `apps/api/test/unit/samples.test.ts`

**Interfaces:**
- Consumes: `ParsedMetrics` (Task 2).
- Produces:

```ts
export type Sample = ParsedMetrics;
export function pickMedianSample(samples: readonly Sample[]): Sample;          // lança se vazio
export function summarizeSample(s: Sample): RunSample;                         // tipo do shared
export function isDuplicateAnalysis(s: Sample, existing: readonly Sample[]): boolean; // mesmo fetchTime não nulo
// shared: runSampleSchema = z.object({ performanceScore, accessibilityScore, bestPracticesScore, seoScore: score,
//   lcpMs, fcpMs, tbtMs, cls, speedIndexMs: z.number().nullable(), fetchTime: z.string().nullable() }); type RunSample
```

- [ ] **Step 1: Escrever os testes que falham:**

```ts
const s = (performanceScore: number | null, lcpMs: number | null, fetchTime: string | null = null) =>
  ({ ...baseSample, performanceScore, lcpMs, fetchTime });
it('ímpar: pega a nota do meio', () => expect(pickMedianSample([s(70,1), s(50,2), s(60,3)]).performanceScore).toBe(60));
it('par: pega a menor das duas do meio', () => expect(pickMedianSample([s(70,1), s(50,2), s(60,3), s(80,4)]).performanceScore).toBe(60));
it('empate na nota: LCP mais próximo da mediana de LCP', () =>
  expect(pickMedianSample([s(60,1000), s(60,3000), s(60,2100), s(90,2000), s(40,2200)]).lcpMs).toBe(2100));
it('ignora notas nulas quando há não nulas; todas nulas → primeira', () => {
  expect(pickMedianSample([s(null,1), s(55,2)]).performanceScore).toBe(55);
  const first = s(null, 9);
  expect(pickMedianSample([first, s(null,1)])).toBe(first);
});
it('1 amostra → ela mesma; vazio lança', () => { const one = s(42,1); expect(pickMedianSample([one])).toBe(one); expect(() => pickMedianSample([])).toThrow(); });
it('isDuplicateAnalysis compara fetchTime não nulo', () => {
  expect(isDuplicateAnalysis(s(1,1,'t1'), [s(2,2,'t1')])).toBe(true);
  expect(isDuplicateAnalysis(s(1,1,null), [s(2,2,null)])).toBe(false);
});
it('summarizeSample mantém só notas, métricas de lab e fetchTime', () =>
  expect(Object.keys(summarizeSample(s(1,1,'t')))).toEqual(['performanceScore','accessibilityScore','bestPracticesScore','seoScore','lcpMs','fcpMs','tbtMs','cls','speedIndexMs','fetchTime']));
```

- [ ] **Step 2: Rodar e ver falhar:** `pnpm --filter @vitalspulse/api test:unit -- samples`.
- [ ] **Step 3: Implementar.** Algoritmo da mediana:
  1. Candidatos = amostras com nota não nula. Se não houver nenhum, devolve `samples[0]`.
  2. Ordena por nota crescente. A nota mediana é `sorted[Math.floor((n - 1) / 2)]` (com n par, dá a menor das duas do meio).
  3. Entre os candidatos com essa nota, escolhe o de menor `|lcp − mediana(LCP de todos os candidatos com LCP)|`. LCP nulo conta como infinito, e empates ficam com a ordem original.
- [ ] **Step 4: Rodar e ver passar.** Depois, `pnpm typecheck`.
- [ ] **Step 5: Commit:** `feat(api): median sample selection and PSI cache detection`.

---

### Task 4: Collector de N amostras por estratégia

**Files:**
- Create: `apps/api/src/services/pagespeed/collector.ts`
- Test: `apps/api/test/unit/collector.test.ts` (PsiClient fake, `sleep` fake, sem banco)

**Interfaces:**
- Consumes: `PsiClient`, `PsiError`, `PsiAttempt` (`client.ts`), `parsePsiResponse`, `isDuplicateAnalysis`.
- Produces:

```ts
export interface StrategyProgress { samples: Sample[]; failedSlots: number; lastError: string | null; runId?: string }
export const emptyProgress = (): StrategyProgress => ({ samples: [], failedSlots: 0, lastError: null });
export type CollectResult =
  | { status: 'done'; progress: StrategyProgress }                 // samples pode ser [] (todos fatais)
  | { status: 'transient'; progress: StrategyProgress; error: PsiError };
export interface CollectorDeps { client: PsiClient; samplesPerRun: number; sleep?: (ms: number) => Promise<void>; duplicateRetryDelayMs?: number /* 30_000 */ }
export interface Collector {
  collectStrategy(url: string, strategy: RunStrategy, progress: StrategyProgress, hooks: {
    onAttempt: (a: PsiAttempt) => Promise<void>;
    onProgress: (p: StrategyProgress) => Promise<void>;   // chamado após cada amostra ou slot falho
  }): Promise<CollectResult>;
}
export function createCollector(deps: CollectorDeps): Collector;
export function isTransientPsiError(e: PsiError): boolean; // statusCode null || 429 || >= 500
```

- [ ] **Step 1: Escrever os testes que falham:**
  - `coleta N amostras em sequência e chama onProgress a cada uma`: `samplesPerRun: 3`, o client devolve 3 respostas com `fetchTime` diferentes. Esperado: `status: 'done'`, 3 samples, `onProgress` chamado 3 vezes, chamadas nunca sobrepostas (o fake marca "em andamento" e falha se houver duas ao mesmo tempo).
  - `retoma do progresso`: progress com 2 samples e `samplesPerRun: 3`. Esperado: exatamente 1 chamada ao client.
  - `resposta em cache`: a 2ª chamada repete o `fetchTime` da 1ª. Esperado: `sleep(30_000)` chamado uma vez, uma chamada extra, 3 samples distintos no fim. Se a repetição vier de novo, o slot conta como falho (`failedSlots: 1`, `lastError: 'Resposta repetida do cache do Google PageSpeed'`).
  - `erro fatal ocupa um slot e segue`: o client lança `PsiError('Google PageSpeed retornou HTTP 400', 400)` uma vez e depois responde ok. Esperado: `done`, 2 samples, `failedSlots: 1`, `lastError` com a mensagem.
  - `todos fatais`: `done`, `samples: []`, `failedSlots: 3`.
  - `transitório interrompe a estratégia`: depois de 1 sample, lança `PsiError(..., 429)`. Esperado: `status: 'transient'`, `progress.samples.length === 1` e nenhuma chamada extra.
  - `isTransientPsiError`: `null`, 429 e 503 dão true; 400 e 200 dão false.
- [ ] **Step 2: Rodar e ver falhar:** `pnpm --filter @vitalspulse/api test:unit -- collector`.
- [ ] **Step 3: Implementar.** Laço enquanto `samples.length + failedSlots < samplesPerRun`:
  - chama `client.run(url, strategy, onAttempt)` e faz o parse;
  - se for duplicata, espera e tenta uma vez no mesmo slot;
  - erro fatal: `failedSlots++` e segue;
  - erro transitório: devolve `transient`;
  - não-`PsiError`: relança.

  Opera sobre uma cópia do progresso recebido.
- [ ] **Step 4: Rodar e ver passar.** Depois, `pnpm typecheck`.
- [ ] **Step 5: Commit:** `feat(api): collect N sequential PSI samples per strategy`.

---

### Task 5: Persistência do run e do uso

**Files:**
- Create: `apps/api/src/services/pagespeed/persist.ts`
- Test: `apps/api/test/pagespeed-persist.test.ts` (banco real; roda no CI)

**Interfaces:**
- Consumes: `pickMedianSample`, `summarizeSample` (Task 3), `runPagespeedAction` (`lib/usage.ts`).
- Produces:

```ts
export interface RunContext {
  itemId: string; projectId: string; strategy: RunStrategy; trigger: TriggerType;
  userId: string | null; scheduledFor: Date | null; executedAt: Date; startedAtMs: number; requestedUrl: string;
}
export function saveSuccessRun(ctx: RunContext, samples: Sample[]): Promise<PagespeedRun>; // samples.length >= 1
export function saveErrorRun(ctx: RunContext, message: string): Promise<PagespeedRun>;
export function logPsiAttempt(ctx: RunContext, a: PsiAttempt, logger?: { error(m: string): void }): Promise<void>; // nunca lança
export function precheckMessage(err: HttpError): string; // movido de runner.ts, mesmo texto
```

- [ ] **Step 1: Escrever os testes que falham:**
  - `saveSuccessRun grava a amostra mediana inteira`: com 3 samples de notas 50, 70 e 60, o run tem `performanceScore: 60`, e as métricas, `fieldScope` e oportunidades são as da amostra de 60. Também `sampleCount: 3`, `samplesJson` com 3 resumos na ordem de coleta, `scheduledFor` e `triggerType` do contexto, `analyzedUrl` igual a `sample.analyzedUrl ?? requestedUrl` e `fetchTime` como `Date`.
  - `saveErrorRun`: `status: 'ERROR'`, `errorMessage`, `sampleCount: 1`, `samplesJson: null`, `analyzedUrl: requestedUrl`.
  - `logPsiAttempt engole erro de insert`: com `projectId` inexistente, a promise resolve e `logger.error` é chamado.
- [ ] **Step 2: Rodar e ver falhar:** `pnpm --filter @vitalspulse/api test -- pagespeed-persist` (CI).
- [ ] **Step 3: Implementar.** Reaproveitar a lógica de `logAttempt` e `recordPrecheckFailure` do `runner.ts` atual. `durationMs = Date.now() - ctx.startedAtMs`.
- [ ] **Step 4: Verificar:** `pnpm typecheck`. O teste roda no CI.
- [ ] **Step 5: Commit:** `feat(api): persist median run with samples and usage attempts`.

---

### Task 6: Fila, chaves, locks e status do item

**Files:**
- Create: `apps/api/src/services/queue/connection.ts`, `queue.ts`, `locks.ts`, `item-status.ts`
- Test: `apps/api/test/queue.test.ts` (Redis + banco reais; nome de fila único por teste e `obliterate({ force: true })` no `afterEach`)

**Interfaces:**
- Consumes: `StrategyProgress` (Task 4).
- Produces:

```ts
// connection.ts
export function createRedisConnection(url: string): Redis; // ioredis, { maxRetriesPerRequest: null }
// queue.ts
export const COLLECT_QUEUE = 'pagespeed-collect';
export interface CollectJobData {
  itemId: string; trigger: TriggerType; userId: string | null; scheduledFor: string | null; // ISO; null em MANUAL
  progress?: Partial<Record<RunStrategy, StrategyProgress>>;
}
export const cronJobId = (itemId: string, scheduledFor: Date) => `cron-${itemId}-${scheduledFor.getTime()}`;
export const pendingKey = (queueName: string, itemId: string) => `${queueName}:pending:${itemId}`;
export const manualKey = (queueName: string, itemId: string) => `${queueName}:manual:${itemId}`;
export const hostLockKey = (queueName: string, host: string) => `${queueName}:host:${host}`;
export const pendingScore = (data: CollectJobData) => data.scheduledFor ? Date.parse(data.scheduledFor) : 0;
export interface CollectQueue {
  readonly name: string; readonly queue: Queue<CollectJobData>; readonly redis: Redis;
  enqueueCron(itemId: string, scheduledFor: Date): Promise<void>;          // trunca ao minuto
  enqueueManual(itemId: string, userId: string): Promise<{ created: boolean }>;
  pendingCounts(itemIds: string[]): Promise<Map<string, number>>;          // ZCARD por item
  ping(timeoutMs?: number): Promise<boolean>;
  close(): Promise<void>;
}
export function createCollectQueue(opts: { redis: Redis; name?: string; jobOptions?: Partial<JobsOptions> }): CollectQueue;
// jobOptions sobrescreve attempts/backoff dos Global Constraints (só testes: backoff de 10 ms, attempts: 1)
// locks.ts
export function acquireLock(redis: Redis, key: string, token: string, ttlMs: number): Promise<boolean>; // NX PX; true também se o valor já é token
export function extendLock(redis: Redis, key: string, token: string, ttlMs: number): Promise<boolean>;
export function releaseLock(redis: Redis, key: string, token: string): Promise<void>;                // compare-and-delete (Lua)
// item-status.ts
export function markQueued(itemId: string): Promise<void>; // QUEUED quando lastStatus é null ou != RUNNING
export function settleItemStatus(itemId: string, opts: { pending: number; result: 'SUCCESS' | 'ERROR' | null; touchLastRunAt: boolean }): Promise<void>;
//   pending > 0 → QUEUED; senão result (null = status derivado dos últimos runs do item: todos SUCCESS → SUCCESS, algum ERROR → ERROR, nenhum → null)
```

- [ ] **Step 1: Escrever os testes que falham:**
  - `enqueueCron é idempotente pelo tick`: duas chamadas com `08:00:07` e `08:00:41` geram 1 job com id `cron-<id>-<08:00:00 ms>`, prioridade 10, `attempts: 3`, ZSET com 1 membro e score igual a `08:00:00` em ms.
  - `ticks diferentes do mesmo item geram jobs separados`: 08:00 e 08:15 geram 2 jobs, `pendingCounts` devolve 2.
  - `enqueueManual deduplica cliques enquanto espera`: duas chamadas dão `[{created:true},{created:false}]`. Resultado: 1 job com prioridade 1, score 0 no ZSET e `manualKey` igual ao id do job.
  - `markQueued`: item com `lastStatus` null ou SUCCESS vira QUEUED; item RUNNING continua RUNNING.
  - `locks`:
    - `acquireLock` com outro token falha; com o mesmo token, é reentrante;
    - `releaseLock` com token errado não apaga;
    - `extendLock` com token errado devolve false.
  - `settleItemStatus` cobre as três regras.
  - `enqueueManual com Redis fora` (cliente apontando para `redis://127.0.0.1:1`, `connectTimeout` baixo) rejeita, e a chave manual não fica para trás.
- [ ] **Step 2: Rodar e ver falhar:** `pnpm --filter @vitalspulse/api test -- queue` (CI).
- [ ] **Step 3: Implementar.**
  - `enqueueCron`: `queue.add('collect', data, opts)`, depois `ZADD NX`, depois `markQueued`.
  - `enqueueManual`:
    1. `jobId = manual-<itemId>-<randomUUID()>`;
    2. `SET manualKey jobId NX EX 86400`. Se não conseguir, devolve `{created:false}`;
    3. `queue.add`, depois `ZADD NX` com score 0, depois `markQueued`;
    4. se `queue.add` lançar, compare-and-delete da chave manual e relança.
- [ ] **Step 4: Verificar:** `pnpm typecheck`. Os testes rodam no CI.
- [ ] **Step 5: Commit:** `feat(api): BullMQ collect queue with per-item pending set and locks`.

---

### Task 7: Processor e worker

**Files:**
- Create: `apps/api/src/services/queue/processor.ts`, `worker.ts`
- Test: `apps/api/test/queue-processor.test.ts` (Redis + banco reais, PsiClient fake; o worker real é criado com a fila de teste)

**Interfaces:**
- Consumes: `CollectQueue`, chaves e locks (Task 6), `Collector` (Task 4), `saveSuccessRun`, `saveErrorRun`, `logPsiAttempt`, `precheckMessage` (Task 5), `assertPublicHttpUrl` (`lib/ssrf.ts`).
- Produces:

```ts
export interface ProcessorDeps {
  redis: Redis; queueName: string; collector: Collector; lookup?: LookupFn;
  hostLockTtlMs?: number;            // padrão 300_000; renovado a cada ttl/3
  lockRetryDelayMs?: () => number;   // padrão 15_000 + random * 15_000
  logger: { info(m: string): void; warn(m: string): void; error(m: string): void };
}
export function createCollectProcessor(deps: ProcessorDeps): (job: Job<CollectJobData>, token?: string) => Promise<void>;
export function finalizeFailedJob(deps: Pick<ProcessorDeps, 'redis' | 'queueName' | 'logger'>, job: Job<CollectJobData>): Promise<void>;
export class TransientCollectError extends Error {}
// worker.ts
export function startCollectWorker(opts: {
  redisUrl: string; queueName: string; concurrency: number;
  processor: ReturnType<typeof createCollectProcessor>; deps: Pick<ProcessorDeps, 'redis' | 'queueName' | 'logger'>;
}): Worker<CollectJobData>;
// Worker: { lockDuration: 60_000, stalledInterval: 30_000, maxStalledCount: 2 }.
// on('failed'): se job.attemptsMade >= (job.opts.attempts ?? 1), chama finalizeFailedJob.
```

  Ordem do processor:
  1. Item inexistente: `ZREM`, fim.
  2. CRON com item inativo: `ZREM`, `settleItemStatus(result: null, touchLastRunAt: false)`, fim.
  3. `ZADD NX` com `pendingScore`. Se o primeiro do ZSET não for este job: `job.moveToDelayed(now + delay, token)` e `throw new DelayedError()`.
  4. `acquireLock(hostLockKey(new URL(item.url).host), job.id)`. Se falhar, atrasa como no passo 3.
  5. MANUAL: compare-and-delete da `manualKey`.
  6. Inicia a renovação do lock.
  7. Pré-check SSRF. Se falhar com 400: `saveErrorRun` por estratégia sem `runId`, `ZREM`, `settleItemStatus(ERROR, touch)`, fim.
  8. `lastStatus = RUNNING`.
  9. Para cada estratégia (`BOTH` = MOBILE, depois DESKTOP) sem `runId`, chama `collector.collectStrategy`, com `onProgress` gravando `progress` via `job.updateData`. Depois:
     - `done` com amostras: `saveSuccessRun`;
     - `done` sem amostras: `saveErrorRun(lastError)`;
     - `transient` antes da última tentativa (`job.attemptsMade + 1 < attempts`): `settleItemStatus(pending: 1, ...)` e `throw new TransientCollectError(error.message)`;
     - `transient` na última tentativa: grava SUCCESS se houver amostras, senão `saveErrorRun(error.message)`;
     - em todos os casos que gravam, guarda `runId` em `progress` via `updateData`.
  10. `ZREM`. `settleItemStatus` com o `pending` restante, o resultado agregado (todos SUCCESS → SUCCESS) e `touchLastRunAt: true`.
  11. `finally`: para a renovação e libera o lock de host.

  `finalizeFailedJob` faz `ZREM`, compare-and-delete da chave manual e `settleItemStatus(ERROR, touch)`.

- [ ] **Step 1: Escrever os testes que falham** (cada um enfileira pela `CollectQueue` e espera o job concluir com `QueueEvents` ou polling de `job.getState()`):
  - `coleta BOTH com 3 amostras e grava a mediana`: 2 runs SUCCESS com `sampleCount: 3`, item SUCCESS, `lastRunAt` definido, ZSET vazio e 6 linhas em `usage_logs`.
  - `nunca roda 2 itens do mesmo host ao mesmo tempo`: 2 itens em `https://a.test/x` e `https://a.test/y`, concorrência 4. O fake registra os intervalos de chamada: não se sobrepõem.
  - `hosts diferentes rodam em paralelo`: `a.test` e `b.test` se sobrepõem.
  - `jobs do mesmo item rodam em ordem de scheduledFor`: enfileira 08:15 e depois 08:00. Os runs saem com `scheduledFor` 08:00 antes de 08:15.
  - `manual passa à frente dos ticks pendentes do item`.
  - `lock ocupado atrasa sem consumir tentativa`: com o lock de host pré-adquirido por outro token e `lockRetryDelayMs = () => 50`, o job fica em `delayed`, `attemptsMade === 0`. Depois de liberar o lock, conclui.
  - `retomada não repete chamadas` (Review Focus 2): job com `progress.MOBILE.runId` já definido e `progress.DESKTOP.samples` com 2 amostras. Esperado: só 1 chamada ao fake, para DESKTOP, e nenhum run MOBILE novo.
  - `transitório re-tenta e conclui`: o fake responde 429 na 1ª tentativa do job e ok depois. Com `backoff` de 10 ms no teste, `attemptsMade === 1` e 1 run SUCCESS por estratégia.
  - `transitório até o fim grava ERROR`: a mensagem do run contém `HTTP 429` e o item fica ERROR.
  - `item apagado e item inativo` (Review Focus 1):
    - item apagado: job concluído sem runs, ZSET vazio;
    - CRON de item inativo: sem runs;
    - MANUAL de item inativo: roda.
  - `URL privada grava ERROR sem chamar o PSI`: com `lookup` devolvendo `10.0.0.1`, o run tem `errorMessage: 'A URL aponta para um endereço privado ou não permitido'`.
  - `falha final por erro interno`: com o processor lançando `Error` não transitório em todas as tentativas (`attempts: 1` no teste), o item fica ERROR, o ZSET vazio e a chave manual some.
- [ ] **Step 2: Rodar e ver falhar:** `pnpm --filter @vitalspulse/api test -- queue-processor` (CI).
- [ ] **Step 3: Implementar** `processor.ts` e `worker.ts` conforme a ordem acima.
- [ ] **Step 4: Verificar:** `pnpm typecheck` e `pnpm lint`. Os testes rodam no CI.
- [ ] **Step 5: Commit:** `feat(api): collect worker with per-host lock, ordered per-item jobs and resume`.

---

### Task 8: Scheduler enfileira, reconciliação e bootstrap do servidor

**Files:**
- Modify: `apps/api/src/services/schedule-summary.ts` (+ `ticksBetween`)
- Modify: `apps/api/src/services/scheduler.ts`
- Create: `apps/api/src/services/queue/reconcile.ts`
- Modify: `apps/api/src/server.ts`, `apps/api/src/app.ts` (`BuildAppOptions.queue?: CollectQueue`), `apps/api/src/routes/health.ts`
- Modify: `README.md` (arquitetura com Redis e fila; remove "não há fila"; Redis nos requisitos e no E2E)
- Test: `apps/api/test/unit/schedule-summary.test.ts`, `apps/api/test/scheduler.test.ts` (reescrito), `apps/api/test/reconcile.test.ts`, `apps/api/test/health.test.ts`

**Interfaces:**
- Consumes: `CollectQueue` (Task 6), `startCollectWorker`, `createCollectProcessor` (Task 7), `createCollector` (Task 4), `createPsiClient`.
- Produces:

```ts
export function ticksBetween(expression: string, timezone: string, from: Date, to: Date): Date[];
// minuto a minuto, de from (arredondado para cima ao minuto) até to, inclusive; usa createTask(...).match(date) do node-cron
export interface SchedulerDeps { enqueue: (itemId: string, scheduledFor: Date) => Promise<void>; logger?: {...} }
export function reconcile(deps: { queue: CollectQueue; now?: Date; logger: {...} }):
  Promise<{ enqueuedTicks: number; prunedPending: number; clearedItems: number }>;
export const RECONCILE_INTERVAL_MS = 300_000;
export const MISSED_TICK_GRACE_MS = 120_000;
export const HOST_BACKLOG_WARN = 20;
```

  O `sweepStaleRunning` é removido.

- [ ] **Step 1: Escrever os testes que falham:**
  - `ticksBetween`:
    - `'*/15 * * * *'` de 08:00 a 09:00 em `America/Sao_Paulo` dá 5 datas (08:00 … 09:00);
    - `from` 08:07 começa em 08:15;
    - `'30 2 * * *'` em `America/New_York` atravessando o fim do horário de verão (2026-11-01) dá exatamente 1 tick por dia.
  - `scheduler`:
    - o tick chama `enqueue(id, ctx.date truncado ao minuto)` e **depois** atualiza `nextRunAt`;
    - se `enqueue` rejeitar, `nextRunAt` não muda e `logger.error` é chamado (Review Focus 3);
    - `start()` não sobrescreve um `nextRunAt` passado, mas preenche um nulo.
  - `reconcile`:
    - item ativo com `nextRunAt` = agora − 1 h e cron `*/15` gera 5 jobs `cron-*`, e o `nextRunAt` avança para o futuro;
    - rodar de novo enfileira 0;
    - item inativo é ignorado;
    - membro do ZSET sem job (removido à mão) é podado;
    - item com `lastStatus` QUEUED e ZSET vazio vira ERROR com `lastRunAt`;
    - 21 pendentes no mesmo host disparam `logger.warn` com o host.
  - `health`:
    - `buildApp({ queue })` com Redis no ar dá `200 { status: 'ok', redis: 'up' }`;
    - com fila apontando para um Redis inacessível dá `200 { status: 'ok', redis: 'down' }`;
    - sem `queue`, o corpo fica `{ status: 'ok' }`.
- [ ] **Step 2: Rodar e ver falhar:** `pnpm --filter @vitalspulse/api test:unit -- schedule-summary` local. O resto roda no CI.
- [ ] **Step 3: Implementar.**
  - `scheduler.ts`: callback `(ctx) => fire(snapshot, ctx.date, () => job)`.
  - `reconcile.ts`: itens ativos com `nextRunAt < now − MISSED_TICK_GRACE_MS` → `ticksBetween(nextRunAt, now)` → `enqueueCron` de cada tick → `nextRunAt = nextRuns(expr, tz, 1)[0]`. Depois:
    1. `SCAN` em `<fila>:pending:*`;
    2. poda membros cujo `queue.getJob(id)` é nulo ou está em `completed` ou `failed`;
    3. limpa status órfãos;
    4. avisa sobre backlog por host.
  - `server.ts`, nesta ordem:
    1. cria redis, `CollectQueue`, collector (`samplesPerRun: env.PSI_SAMPLES_PER_RUN`), processor e worker (`concurrency: env.PSI_MAX_CONCURRENCY`);
    2. cria o scheduler com `enqueue = queue.enqueueCron`;
    3. `buildApp({ env, scheduler, queue })`;
    4. `await reconcile(...)` com `.catch` (loga; nunca impede o boot);
    5. `scheduler.start()`;
    6. `setInterval(reconcile, RECONCILE_INTERVAL_MS).unref()`;
    7. `listen`.
  - SIGINT/SIGTERM:
    1. `scheduler.stopAll()` e `clearInterval`;
    2. `Promise.race([worker.close(), sleep(20_000)])`;
    3. `queue.close()` e `app.close()`;
    4. `exit(0)`.
  - `health.ts`: se `opts.queue` existir, `redis: (await queue.ping(1000)) ? 'up' : 'down'`.
- [ ] **Step 4: Verificar:** `pnpm --filter @vitalspulse/api test:unit` (PASS), `pnpm typecheck` e `pnpm lint`.
- [ ] **Step 5: Commit:** `feat(api): cron ticks enqueue jobs; reconcile missed ticks and orphans`.

---

### Task 9: "Rodar agora" pela fila, resposta de item e de run, remoção do runner antigo

**Files:**
- Modify: `apps/api/src/routes/items.ts`, `apps/api/src/app.ts`, `apps/api/src/services/items.ts`
- Delete: `apps/api/src/services/pagespeed/runner.ts`, `apps/api/test/pagespeed-runner.test.ts` (a cobertura já foi para as Tasks 4, 5 e 7)
- Modify: `packages/shared/src/items-metrics.ts`, `responses.ts`
- Test: `apps/api/test/items.test.ts`

**Interfaces:**
- Consumes: `CollectQueue.enqueueManual`, `pendingCounts` (Task 6), `assertPublicHttpUrl`.
- Produces (shared):

```ts
manualRunResponseSchema = z.object({ status: z.literal('QUEUED') });
itemResponseSchema += { queuedCount: z.number().int().min(0) };   // pendentes que não estão rodando
itemLatestRunSchema: inpMs → fieldInpMs; += { sampleCount: z.number().int().min(1),
  performanceRange: z.object({ min: z.number(), max: z.number() }).nullable(), scheduledFor: dateTime.nullable() };
runResponseSchema += { fieldLcpMs, fieldCls, fieldFcpMs, fieldTtfbMs: z.number().nullable(), fieldScope: fieldScopeSchema.nullable(),
  scheduledFor: dateTime.nullable(), sampleCount: z.number().int().min(1), samples: z.array(runSampleSchema).nullable(),
  lighthouseVersion: z.string().nullable(), fetchTime: dateTime.nullable(), runWarnings: z.array(z.string()).nullable() };
```

  `withLatestRuns(items, counts?: Map<string, number>)`: `queuedCount = max(0, count − (lastStatus === 'RUNNING' ? 1 : 0))`. `performanceRange` vem das notas não nulas de `samplesJson`, e é null quando há menos de 2.

- [ ] **Step 1: Atualizar e escrever os testes que falham** em `items.test.ts`. O app de teste é criado com `queue` (fila de teste no Redis) e sem worker:
  - `POST /run responde 202 QUEUED e enfileira`: `{ status: 'QUEUED' }`, item com `lastStatus: 'QUEUED'` e um job com prioridade 1.
  - `cliques repetidos não duplicam`: dois POST simultâneos dão `[202, 202]` e 1 job (substitui os testes de 409).
  - `404 e 400 SSRF continuam síncronos` (mantém os testes atuais).
  - `sem fila → 503 'Fila indisponível, tente novamente em instantes'`: app sem `queue`, ou fila com Redis inacessível (Review Focus 3).
  - `lista de itens traz queuedCount e a faixa`: run com `samplesJson` de notas [58, 62, 67] dá `latestRuns.MOBILE.performanceRange = { min: 58, max: 67 }` e `sampleCount: 3`.
  - `run antigo` (Review Focus 4): `samplesJson` nulo dá `performanceRange: null`; `GET /runs` devolve `samples: null`, `fieldScope: null` e `scheduledFor: null`.
- [ ] **Step 2: Rodar e ver falhar:** `pnpm --filter @vitalspulse/api test -- items` (CI).
- [ ] **Step 3: Implementar.**
  - Rota: `loadItem`, depois `assertPublicHttpUrl` (400), depois `queue.enqueueManual` (erro dá `HttpError(503, ...)`), depois `202`.
  - Remover `runner` de `ItemRoutesOptions` e de `BuildAppOptions`, e adicionar `queue?`.
  - `toRun` mapeia os campos novos.
  - `GET /api/projects/:slug/items` e `GET /api/items/:id` passam os `pendingCounts` (sem fila, contagem 0).
- [ ] **Step 4: Verificar:** `pnpm typecheck` e `pnpm lint` (sem referências a `runner.ts`, conferir com `grep -rn "pagespeed/runner" apps/api/src apps/api/test`).
- [ ] **Step 5: Commit:** `feat(api): manual runs go through the queue; expose queue count and sample range`.

---

### Task 10: Métricas por estratégia, laboratório e campo separados

**Files:**
- Modify: `apps/api/src/services/metrics.ts`, `apps/api/src/routes/metrics.ts`
- Modify: `packages/shared/src/items-metrics.ts`, `cwv.ts`, `period.ts`
- Test: `apps/api/test/metrics.test.ts`, `packages/shared/test/cwv.test.ts`, `packages/shared/test/schemas.test.ts`

**Interfaces:**
- Produces (shared):

```ts
export const scoreStrategySchema = z.enum(['mobile', 'desktop']); export type ScoreStrategy
metricsQuerySchema.strategy = z.preprocess((v) => (v === 'all' ? 'mobile' : v), scoreStrategySchema).default('mobile');
metricsAveragesSchema (laboratório) = { performance, accessibility, bestPractices, seo, lcpMs, cls, fcpMs, tbtMs, speedIndexMs };
fieldAveragesSchema = { scope: fieldScopeSchema.nullable(), lcpMs, inpMs, cls, fcpMs, ttfbMs };
fieldDeltaSchema = fieldAveragesSchema.omit({ scope: true }); export type FieldAverages; export type FieldDelta;
projectMetricsSchema += { field: z.object({ current: fieldAveragesSchema,
  previous: fieldAveragesSchema.extend({ runsCount }), delta: fieldDeltaSchema, runsCount }) };
metricsSeriesPointSchema: remove inpMs;  metricsByItemSchema: inpMs → tbtMs;
CWV_THRESHOLDS: key: keyof FieldDelta (LCP→lcpMs, INP→inpMs, CLS→cls, FCP→fcpMs, TTFB→ttfbMs), mesmos cortes;
cwvSummary(field: FieldAverages | FieldDelta): CwvSummaryEntry[];
export type LabMetric = 'LCP' | 'CLS' | 'FCP' | 'TBT' | 'SI';
export const LAB_THRESHOLDS: Record<LabMetric, { key: keyof MetricsAverages; good: number; poor: number }> =
  { LCP: lcpMs 2500/4000, CLS: cls 0.1/0.25, FCP: fcpMs 1800/3000, TBT: tbtMs 200/600, SI: speedIndexMs 3400/5800 };
export function labStatus(metric: LabMetric, value: number | null): CwvStatus | null;
// TBT_LAB_THRESHOLD/tbtStatus removidos (substituídos por LAB_THRESHOLDS/labStatus)
```

  API: `MetricsFilter.strategy: ScoreStrategy`; `LAB_AVG_KEYS` substitui `AVG_KEYS`; `fieldAverages(projectId, f, start, end): Promise<{ out: FieldAverages; raw: FieldDelta; count: number }>`.

- [ ] **Step 1: Escrever os testes que falham:**
  - `metrics.test.ts`:
    - `nunca mistura estratégias`: MOBILE 40 e DESKTOP 90 dão `?strategy=mobile` → `performance: 40`, e `?strategy=all` → 40 (tratado como mobile);
    - `campo usa só escopo URL quando existe`: runs URL com `fieldLcpMs` 2000 e 3000 mais um run ORIGIN com 9000 dão `field.current = { scope: 'URL', lcpMs: 2500 }`;
    - `sem URL, média por origem conta 1 vez por origem`: 3 runs ORIGIN de `https://a.test/*` com `fieldLcpMs` 4000 (dois itens) e 1 run de `https://b.test/` com 2000 dão `{ scope: 'ORIGIN', lcpMs: 3000 }`;
    - `runs antigos com fieldScope nulo são ignorados no campo` (Review Focus 4): `field.current.scope` null e métricas null;
    - `delta de campo` = atual − anterior, null quando algum lado é null.
  - `cwv.test.ts`: `labStatus('SI', 3400)` dá `'good'`, `labStatus('TBT', 601)` dá `'poor'`; `cwvSummary` lê `inpMs` e `ttfbMs` do objeto de campo.
  - `schemas.test.ts`: `metricsQuerySchema.parse({ strategy: 'all' }).strategy === 'mobile'`.
- [ ] **Step 2: Rodar e ver falhar:** `pnpm --filter @vitalspulse/shared test` local. `metrics.test` roda no CI.
- [ ] **Step 3: Implementar.** Em `fieldAverages`, por estratégia, item e período:
  1. `AVG` dos runs `fieldScope = 'URL'`;
  2. se a contagem for 0, `AVG` das médias por origem (`substring("analyzedUrl" from '^(https?://[^/]+)')`) dos runs `fieldScope = 'ORIGIN'`;
  3. `count` é o número de runs usados.

  `series` e `byItem` passam a filtrar a estratégia sempre (sem o ramo `'all'`).
- [ ] **Step 4: Verificar:** `pnpm --filter @vitalspulse/shared test` (PASS) e `pnpm typecheck` (a web quebra aqui e é ajustada na Task 11; se for preciso manter verde, ajustar os tipos da web de forma mínima nesta task).
- [ ] **Step 5: Commit:** `feat(api): per-strategy metrics with separate lab and field averages`.

---

### Task 11: Web

**Files:**
- Modify: `apps/web/src/lib/project-filters.ts`, `components/project/filter-bar.tsx`, `overview-tab.tsx`, `cwv-cards.tsx`, `items-comparison-chart.tsx`, `items-tab.tsx`, `components/items/history-drawer.tsx`, `lib/queries/items.ts`
- Test: `apps/web/src/lib/project-filters.test.ts`, `apps/web/src/components/project/cwv-cards.test.ts` (novo, testa só os builders puros), `apps/web/src/lib/format.test.ts`

**Interfaces:**
- Consumes: shared das Tasks 9 e 10.
- Produces:

```ts
DEFAULT_STRATEGY: ScoreStrategy = 'mobile';
export function buildLabCards(lab: MetricsAverages, delta: MetricsAverages): CardSpec[];   // LCP, TBT, CLS, FCP, SI
export function buildFieldCards(field: FieldAverages, delta: FieldDelta): CardSpec[];      // LCP, INP, CLS, FCP, TTFB
export function scopeLabel(scope: FieldScope | null): 'Esta URL' | 'Origem' | null;
export function formatScoreRange(r: { min: number; max: number } | null): string;          // '58–67' ou '—'
export function gaugesCaption(runsCount: number, strategy: ScoreStrategy, period: Period): string;
// 'Média de 12 coletas · Mobile · 30 dias'; 1 → '1 coleta'; custom → 'período personalizado'
```

- [ ] **Step 1: Escrever os testes que falham:**
  - `parseProjectParams`: `?strategy=all` e ausência de `strategy` dão `'mobile'`; `desktop` dá `'desktop'`; `toSearchParams` omite `mobile`.
  - `buildLabCards`:
    - ids `['lcp','tbt','cls','fcp','si']`;
    - status via `labStatus`;
    - `speedIndexMs: 3500` dá `needs-improvement`.
  - `buildFieldCards`:
    - ids `['lcp','inp','cls','fcp','ttfb']`;
    - `ttfbMs: 900` dá `needs-improvement`;
    - campo todo nulo dá status null em todos.
  - `scopeLabel('URL') === 'Esta URL'`, `scopeLabel(null) === null`.
  - `formatScoreRange({min:58,max:67}) === '58–67'` e `formatScoreRange(null) === '—'` (Review Focus 4).
  - `gaugesCaption(12,'mobile','30d') === 'Média de 12 coletas · Mobile · 30 dias'` e `gaugesCaption(1,'desktop','7d') === 'Média de 1 coleta · Desktop · 7 dias'`.
- [ ] **Step 2: Rodar e ver falhar:** `pnpm --filter @vitalspulse/web test`.
- [ ] **Step 3: Implementar.**
  - **Filtro:** opções Mobile e Desktop.
  - **Overview:**
    - legenda dos gauges com `gaugesCaption`;
    - seção "Laboratório (Lighthouse)" com `buildLabCards`;
    - seção "Usuários reais (CrUX, 28 dias)" com `buildFieldCards` e selo `scopeLabel`. Sem escopo, mostra o selo "Sem dados de campo".
  - **Comparação de itens:** troca a linha INP por TBT.
  - **Aba de itens:**
    - `StatusBadge` ganha QUEUED "Na fila" (com `· N` quando `queuedCount > 1`);
    - status RUNNING com `queuedCount > 0` mostra "Rodando · +N na fila";
    - `Scores` mostra a faixa ao lado da nota, com tooltip `Mediana de ${sampleCount} execuções`, quando `sampleCount > 1`.
  - **`useRunItem`:** o `onMutate` marca QUEUED e o ramo de 409 sai.
  - **`useRunCompletionWatcher`:** trata QUEUED como RUNNING.
  - **Histórico:** por run, mostra:
    - faixa e N;
    - "Lighthouse <versão>" e "Analisado pelo Google às <hora>";
    - "Agendada <hora> · executada <hora>", quando diferem em mais de 5 min;
    - avisos (`runWarnings`);
    - blocos de laboratório e campo (com selo de escopo).
- [ ] **Step 4: Verificar:** `pnpm --filter @vitalspulse/web test` (PASS), `pnpm typecheck`, `pnpm lint` e `pnpm --filter @vitalspulse/web build` (com `NEXT_PUBLIC_API_URL=http://localhost:3333`).
- [ ] **Step 5: Commit:** `feat(web): mobile/desktop scores, lab vs field cards, queue status and sample range`.

---

### Task 12: MCP, relatório e documentação final

**Files:**
- Modify: `apps/api/src/mcp/tools/{summary,compare,history,items}.ts`, `apps/api/src/mcp/server.ts` (descrições), `apps/api/src/services/report.ts`
- Modify: `docs/google-pagespeed-setup.md` (consumo de cota = `PSI_SAMPLES_PER_RUN` × estratégias por coleta, mais retentativas), `docs/mcp-integration.md` (formato novo)
- Test: `apps/api/test/mcp-tools.test.ts`, teste do relatório em `apps/api/test/items.test.ts`

**Interfaces:**
- Consumes: `getProjectMetrics`, `averages`, `fieldAverages`, `LAB_AVG_KEYS` (Task 10).
- Produces:

```ts
type StrategySummary = { runsCount: number;
  lab: { current: MetricsAverages; previous: MetricsAverages & { runsCount: number }; delta: MetricsAverages };
  field: ProjectMetrics['field']; coreWebVitals: CwvSummaryEntry[]; byItem: MetricsByItem[] };
// get_project_summary → { project, period, strategy, range, timezone, items: { total, active },
//   byStrategy: { mobile?: StrategySummary; desktop?: StrategySummary } }   // 'all' preenche os dois
// compare mode 'strategies' → metrics com { key, metric, kind: 'lab' | 'field', mobile, desktop, difference, better }
// compare mode 'periods' → byStrategy: { mobile?: PeriodsComparison; desktop?: PeriodsComparison },
//   PeriodsComparison = { baseline, current, metrics, regressions, regressedWebVitals }; regressedWebVitals usa só campo
// history runs → { executedAt, scheduledFor, strategy, status, scores: {...}, lab: { lcpMs, cls, fcpMs, tbtMs, speedIndexMs, serverResponseMs },
//   field: { scope, lcpMs, inpMs, cls, fcpMs, ttfbMs }, samples: { count, min, max } | null, lighthouseVersion, pagespeedUrl }
// items latest → ItemLatestRun da Task 9 (inclui sampleCount e performanceRange)
```

- [ ] **Step 1: Escrever os testes que falham** em `mcp-tools.test.ts` (ajustando os existentes):
  - `summary 'all' devolve mobile e desktop separados`: com MOBILE 40 e DESKTOP 90, `byStrategy.mobile.lab.current.performance === 40` e `byStrategy.desktop.lab.current.performance === 90`, e não existe `current` no topo.
  - `coreWebVitals usa campo`: com run sem dados de campo e LCP de laboratório 9000, a entrada LCP de `coreWebVitals` tem `value: null`.
  - `periods: regressedWebVitals vem do campo`: `fieldInpMs` de 150 para 400 dá `regressedWebVitals` contendo `'INP'`.
  - `history expõe lab, field e samples`: run com `samplesJson` de notas [58, 62, 67] dá `samples: { count: 3, min: 58, max: 67 }`.
  - Relatório (`items.test.ts`): o HTML contém `Laboratório`, `Usuários reais` e a faixa `58–67`.
- [ ] **Step 2: Rodar e ver falhar:** `pnpm --filter @vitalspulse/api test -- mcp-tools` (CI).
- [ ] **Step 3: Implementar.** As descrições das tools explicam:
  - que laboratório e campo vêm separados;
  - que `strategy=all` devolve as duas estratégias separadas;
  - que Core Web Vitals usa dados de campo (CrUX, 28 dias).

  No relatório:
  - colunas de laboratório e campo com títulos;
  - a faixa da nota quando `sampleCount > 1`;
  - o resumo "Performance média" por estratégia, nunca misturado.
- [ ] **Step 4: Verificar.** `pnpm lint`, `pnpm typecheck`, `pnpm --filter @vitalspulse/api test:unit`, `pnpm --filter @vitalspulse/shared test`, `pnpm --filter @vitalspulse/web test` e `pnpm build`, todos verdes. Abrir o PR para o CI rodar a suíte completa com Postgres e Redis.
- [ ] **Step 5: Commit:** `feat(mcp,api): per-strategy MCP summaries with field CWV; report lab vs field`.
