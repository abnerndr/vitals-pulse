# Fila de coletas e coerência com o PageSpeed — design

Data: 2026-12-08 · Status: aprovado

## 1. Intenção

Dois problemas relatados:

1. **Perda de coletas.** Vários crons disparam no mesmo horário com muitas URLs. Hoje cada tick chama o
   runner direto e o único controle é um semáforo em memória (`PSI_MAX_CONCURRENCY`). Coletas se perdem em
   três casos:
   - tick que chega enquanto o mesmo item ainda roda recebe 409 e é descartado
     ([scheduler.ts](../../../apps/api/src/services/scheduler.ts));
   - deploy ou restart apaga o que esperava no semáforo, e o boot só marca o item como ERROR, sem registro de
     coleta;
   - ticks que caíram durante o deploy nunca são recuperados.
2. **Nota diferente da do PageSpeed.** O site mostra uma pontuação e o PageSpeed mostra outra. Causas no
   código:
   - o gauge de Performance do projeto é a **média do período** e, no filtro padrão (`strategy=all`),
     **mistura Mobile e Desktop**: um número que não existe no PageSpeed;
   - os cards de Web Vitals misturam laboratório (LCP, CLS, FCP do Lighthouse) com campo (INP do CrUX), e o
     "TTFB" é o audit de laboratório `server-response-time`, não o TTFB de campo que o PageSpeed mostra;
   - cada coleta é **uma** execução do Lighthouse. A nota mobile oscila vários pontos entre execuções, então a
     execução guardada raramente coincide com a que o usuário abre depois.

O que o usuário decidiu:

- Pode usar Redis com BullMQ (ou RabbitMQ). O Redis e as variáveis de ambiente devem ficar prontos no compose
  do Dokploy.
- Cada coleta faz **3 execuções ou mais**.

## 2. Objetivos, não objetivos, anti-objetivos

**Objetivos**

- Nenhuma coleta agendada se perde ou é pulada: nem por colisão de horário, nem por deploy ou restart, nem por
  queda do Redis. Cada tick do cron gera a sua coleta, mesmo que rode atrasada.
- Muitas URLs no mesmo horário são processadas com concorrência limitada e sem trabalho duplicado.
- Cada nota exibida corresponde a uma execução real do Lighthouse e informa de onde veio (mediana de N
  execuções, faixa mín–máx, versão do Lighthouse, horário da análise do Google, link para o PageSpeed).
- Nenhum agregado mistura Mobile com Desktop, nem dados de laboratório com dados de campo.

**Não objetivos**

- Worker em container separado (continua dentro do processo da API).
- Painel da fila (bull-board ou similar).
- Mudar o construtor de cron da interface ou a regra de intervalo mínimo de 15 minutos.
- Guardar o JSON bruto do PageSpeed.

**Anti-objetivos** (falhas mesmo que "funcione")

- Uma nota sintética (média das amostras, por exemplo) que não corresponde a nenhuma execução real.
- Qualquer caminho que descarte em silêncio uma coleta agendada.
- Explosão de cota: retentativas sem teto, ou a mesma URL enfileirada várias vezes.

## 3. Restrições

- Uma única réplica da API hoje (`replicas: 1` no compose do Dokploy). O desenho não pode duplicar coletas se
  esse número subir no futuro.
- Testes da API usam banco real. Os testes da fila vão precisar de Redis real (serviço no CI e
  `docker compose up redis` localmente).
- Variáveis existentes no Dokploy (`PSI_MAX_CONCURRENCY`, `PSI_REQUEST_TIMEOUT_MS`) continuam válidas.
- Mensagens ao usuário em pt-BR. A mensagem de erro salva nunca contém a API key.

## 4. Abordagens

**Fila**

| Opção | Trade-off |
| :-- | :-- |
| **Redis + BullMQ** (escolhida) | Retentativas com backoff, jobs atrasados, recuperação de jobs interrompidos, deduplicação e prioridade já prontos e testados. Custo: um container Redis com persistência em disco (AOF) e Redis no CI. |
| Fila em tabela Postgres (`FOR UPDATE SKIP LOCKED`) | Sem infraestrutura nova, mas retomada, retentativas e locks seriam código próprio para manter. |
| RabbitMQ | Sem jobs atrasados nativos e mais pesado de operar. Não se encaixa no caso. |

O usuário autorizou Redis e BullMQ e deixou a escolha comigo. Fico com BullMQ.

**Relógio dos agendamentos**

| Opção | Trade-off |
| :-- | :-- |
| **Manter `node-cron` só como relógio; o tick enfileira** (escolhida) | Mantém a semântica de cron já validada e testada (`nextRuns`, resumo, intervalo mínimo). A recuperação de ticks perdidos vem de uma reconciliação por `nextRunAt`. |
| Job schedulers do BullMQ | O agendamento fica guardado no Redis, mas usa outro parser de cron (cron-parser), o que traz risco de divergência com o preview e o `nextRuns` exibidos na interface. |

**Execuções por coleta**

O usuário decidiu: N execuções por estratégia, padrão 3, configurável.

## 5. Desenho

### 5.1 Infraestrutura e variáveis de ambiente

- Dependências novas na API: `bullmq` (v6) e `ioredis` (na v6 é peer dependency). Conferido na v6.7.13:
  existem `job.removeDeduplicationKey()`, `job.moveToDelayed(ts, token)` e `DelayedError`.
- `docker-compose.dokploy.yml`:
  - serviço `redis` (`redis:7-alpine`) com `--appendonly yes`, `--maxmemory-policy noeviction` (exigido pelo
    BullMQ) e `--requirepass ${REDIS_PASSWORD}`;
  - volume `redis_data`, rede `internal` apenas, alias `vitalspulse-redis`, sem `ports:`;
  - healthcheck com `redis-cli ping` autenticado;
  - `api` passa a ter `depends_on: redis: service_healthy` e `stop_grace_period: 30s`;
  - o comentário sobre réplicas é atualizado: a duplicação deixa de ser possível, mas `replicas: 1` fica.
- Variáveis novas:

| Variável | Onde | Regra |
| :-- | :-- | :-- |
| `REDIS_PASSWORD` | aba Environment do Dokploy | obrigatória (`:?`), URL-safe (`openssl rand -hex 24`) |
| `REDIS_URL` | API | obrigatória. No Dokploy é montada no compose: `redis://:${REDIS_PASSWORD}@vitalspulse-redis:6379` |
| `PSI_SAMPLES_PER_RUN` | API | inteiro de 1 a 5, padrão **3** |
| `PSI_MAX_CONCURRENCY` | API | passa a ser a concorrência do worker; padrão **4** (antes 2), máximo 10 |

- `docker-compose.yml` (dev): serviço `redis` publicado em `6379`, sem senha. O perfil `full` passa
  `REDIS_URL` para a API.
- `.env.example` (raiz e `apps/api`) e `docs/deploy-dokploy.md` ganham as variáveis novas. O README deixa de
  dizer "não há fila" e mostra o Redis na arquitetura.
- CI (`.github/workflows/ci.yml`): serviço `redis:7` com healthcheck e `REDIS_URL` no passo de testes.
- E2E (`apps/web/scripts/e2e/stack.mjs`): passa `REDIS_URL` (padrão `redis://localhost:6379`). O README
  passa a listar o Redis como pré-requisito do E2E.

### 5.2 Fluxo da fila

Fila BullMQ `pagespeed-collect`. Cada job é uma coleta de um item e cobre todas as estratégias do item.

**Dados do job:** `{ itemId, trigger: 'CRON' | 'MANUAL', userId | null, scheduledFor (ISO), progress }`.
O campo `progress` guarda as amostras já concluídas e os runs já gravados, por estratégia (ver 5.3).

**Entrada na fila**

- **Tick do cron.** Enfileira com `jobId = cron:<itemId>:<scheduledFor arredondado ao minuto>`. O mesmo tick
  nunca entra duas vezes, nem com várias réplicas ou na reconciliação. Só depois de enfileirar com sucesso
  atualiza `nextRunAt`. Se o Redis estiver fora, o `nextRunAt` fica no passado e a reconciliação recupera o
  tick.
- **Nenhuma execução agendada é pulada ou juntada (decisão do usuário).** Cada tick vira o seu próprio job,
  mesmo que já existam outros jobs do mesmo item esperando. Só o **mesmo** tick é deduplicado, pelo `jobId`.
- **Rodar agora.** Mantém o pré-check síncrono de 404 e SSRF (400). Enfileira com prioridade maior que a do
  cron e responde `202 { status: 'QUEUED' }`. Deixa de existir o 409. A única deduplicação é entre cliques:
  enquanto houver um job manual do item esperando (deduplicação BullMQ `manual:<itemId>`, chave removida
  quando o job começa), um novo clique devolve o mesmo 202 sem criar outro job. Clique não é execução
  agendada, então isso não fere a regra acima.
- Ao enfileirar, `lastStatus = QUEUED`, a menos que o item esteja `RUNNING`.
- **Consequência aceita.** Se a frequência configurada não couber no tempo de coleta (muitas URLs do mesmo
  site com cron curto), a fila cresce e as coletas rodam atrasadas, mas rodam todas. Para isso ficar visível:
  - cada run guarda o horário agendado (`scheduledFor`) além do executado;
  - a aba de itens mostra quantas coletas o item tem na fila;
  - o log emite um aviso quando um host acumula mais de 20 jobs esperando.

**Worker** (no processo da API, concorrência `PSI_MAX_CONCURRENCY`)

1. Adquire dois locks no Redis (`SET NX PX` com token, renovados durante o job e liberados no fim com
   compare-and-delete): um por item e um por **host** da URL (`hostname:porta`). Se um deles estiver ocupado,
   o job volta para a fila com atraso de 15–30 s (com jitter) via `moveToDelayed` + `DelayedError`. Isso não
   consome tentativa. **Limite fixo de 1 coleta por site por vez (decisão do usuário)**, porque a carga
   simultânea no servidor do site distorce a nota. Sites diferentes rodam em paralelo até
   `PSI_MAX_CONCURRENCY`. Entre jobs do mesmo item, roda primeiro o de `scheduledFor` mais antigo, para que
   o histórico saia em ordem.
2. Refaz o pré-check SSRF. Falha registra um run ERROR por estratégia (comportamento atual de
   `recordPrecheckFailure`, agora para qualquer gatilho) e encerra o job sem retentativa.
3. `lastStatus = RUNNING`.
4. Para cada estratégia ainda sem run gravado em `progress`: coleta as amostras (5.3) e **grava o run
   imediatamente**. O id do run vai para `progress` com `job.updateData`, para nunca regravar numa retomada.
5. Fim: `lastStatus = SUCCESS` se todas as estratégias tiverem run SUCCESS, senão `ERROR`, e
   `lastRunAt = now`. Se ainda houver outro job do item na fila, `lastStatus` fica `QUEUED`.

**Falhas e retentativas**

- Job com `attempts: 3` e backoff exponencial a partir de 60 s. Os 3 retries internos do cliente PSI para
  429/5xx/timeout continuam.
- Erro transitório do PSI (429, 5xx, timeout ou rede, depois dos retries do cliente) e **nenhuma** amostra da
  estratégia concluída: o job lança erro e o BullMQ tenta de novo mais tarde. Na última tentativa, grava um
  run ERROR com a mensagem.
- Erro não transitório (4xx, erro do Lighthouse, resposta inválida): grava um run ERROR para a estratégia na
  hora, sem retentativa.
- Erro interno (banco fora, por exemplo): o job lança erro e o BullMQ tenta de novo. Como as amostras e os
  runs já gravados estão em `progress`, a retomada não repete chamadas ao Google. Na falha final, o handler
  `failed` marca `lastStatus = ERROR` e `lastRunAt = now`.
- **Restart no meio do job.** O BullMQ detecta o job travado (stalled) e o devolve para a fila. A retomada
  continua de `progress`. No SIGTERM: para o cron, chama `worker.close()` com timeout de cerca de 20 s e sai.

**Reconciliação** (no boot e a cada 5 minutos)

- Item ativo com `nextRunAt < now − 2 min` (ticks perdidos, por exemplo durante um deploy ou queda do Redis):
  enfileira **um job para cada tick** do cron entre `nextRunAt` e agora, cada um com
  `jobId = cron:<itemId>:<tick>` e `scheduledFor = <tick>`. Depois recalcula `nextRunAt`. Nenhum tick
  perdido é descartado. Como o `jobId` é determinístico, repetir a reconciliação não duplica nada.
  Depois de uma queda longa, o atraso é consumido no ritmo da fila (1 por site, `PSI_MAX_CONCURRENCY` no
  total).
- Item com `lastStatus` QUEUED ou RUNNING e nenhum job dele na fila (waiting, delayed, prioritized ou active):
  vira ERROR com `lastRunAt = now`. Substitui o `sweepStaleRunning` atual.

**Limpeza:** `removeOnComplete: { age: 7 dias, count: 1000 }` e `removeOnFail: { age: 30 dias }`.

**`/health`:** continua respondendo 200 enquanto o banco responde, e inclui `redis: 'up' | 'down'` no
corpo. Redis fora **não** derruba a API: login, interface e MCP continuam no ar, e a reconciliação recupera
os ticks quando o Redis volta. O log registra erro a cada falha de enfileiramento.

### 5.3 Coleta com N execuções

Para cada estratégia, até `PSI_SAMPLES_PER_RUN` chamadas **sequenciais** ao PSI. Não são paralelas, para
não carregar o site e distorcer a nota.

- **Amostra:** `parsePsiResponse` mais `lighthouseVersion`, `fetchTime` (horário da análise do Google) e
  `runWarnings` do `lighthouseResult`. Cada tentativa HTTP continua gerando um `usage_logs`.
- **Resposta em cache.** Se uma amostra vier com o mesmo `fetchTime` de outra já obtida, ela é a mesma
  análise servida do cache. Não conta: espera 30 s e pede de novo, no máximo uma vez por amostra.
- **Falhas parciais.** Se ao menos 1 amostra der certo, o run é SUCCESS com as amostras obtidas
  (`sampleCount` reflete quantas). Com zero amostras, aplica a regra de 5.2.
- **Escolha da mediana.** Ordena as amostras por `performanceScore` e pega a do meio. Com número par, pega a
  menor das duas do meio (conservador). Empate: a de LCP mais próximo da mediana de LCP. O run gravado é essa
  amostra **inteira**: notas, métricas de laboratório, oportunidades, dados de campo e metadados. Fica
  coerente como um relatório do PageSpeed.
- **`samplesJson`** guarda, por amostra: as quatro notas, LCP, FCP, TBT, CLS, Speed Index e `fetchTime`.
  Serve para mostrar a faixa ("62 (58–67)") e a transparência no histórico.

### 5.4 Dados

Migration nova (renomeia colunas preservando dados):

- `ItemStatus` ganha `QUEUED`.
- `PagespeedRun`:
  - renomeia `inpMs` para `fieldInpMs` (sempre foi dado de campo);
  - renomeia `ttfbMs` para `serverResponseMs` (é o audit de laboratório `server-response-time`);
  - adiciona `fieldLcpMs`, `fieldCls`, `fieldFcpMs`, `fieldTtfbMs` (`Float?`) e `fieldScope` (enum
    `URL | ORIGIN`, opcional);
  - adiciona `scheduledFor DateTime?` (horário agendado do tick; nulo em execuções manuais e em runs
    antigos);
  - adiciona `sampleCount Int @default(1)`, `samplesJson Json?`, `lighthouseVersion String?`,
    `fetchTime DateTime?` e `runWarnings Json?`.
- **Parse de campo:** usa `loadingExperience` quando ela traz dados da própria URL (`fieldScope = URL`).
  Quando ela vem com `origin_fallback` ou falta, usa `originLoadingExperience` (`fieldScope = ORIGIN`).
  Chaves CrUX:
  - `LARGEST_CONTENTFUL_PAINT_MS`
  - `INTERACTION_TO_NEXT_PAINT`
  - `CUMULATIVE_LAYOUT_SHIFT_SCORE` (o percentil vem ×100: dividir por 100)
  - `FIRST_CONTENTFUL_PAINT_MS`
  - `EXPERIMENTAL_TIME_TO_FIRST_BYTE`
- Runs antigos ficam com `sampleCount = 1` e sem os campos novos. A interface trata a ausência como "sem
  dados".

### 5.5 Exibição

- **Visão geral do projeto**
  - O filtro de estratégia vira **Mobile | Desktop**, padrão Mobile, como no PageSpeed. Sem "Todas".
    `?strategy=all` em URL antiga cai para Mobile.
  - Os gauges ganham o rótulo "Média de N coletas · Mobile · <período>".
  - Os cards se dividem em duas seções, espelhando o PageSpeed:
    - **Laboratório (Lighthouse):** LCP, TBT, CLS, FCP e Speed Index;
    - **Usuários reais (CrUX, 28 dias):** LCP, INP, CLS, FCP e TTFB, com selo "Esta URL" ou "Origem".
  - Ambas as seções usam a média do período, com delta, igual ao restante da página.
  - A seção de campo **não mistura escopo URL com escopo Origem**. A média usa só os runs com
    `fieldScope = URL`, com o selo "Esta URL". Se não houver nenhum no filtro, mostra a média dos runs
    `ORIGIN` contando **uma vez por origem**, com o selo "Origem". Sem nenhum dos dois, mostra "Sem dados".
  - Os thresholds compartilhados (`CWV_THRESHOLDS`) passam a apontar para as colunas de campo (`fieldLcpMs`,
    `fieldInpMs`, `fieldCls`, `fieldFcpMs`, `fieldTtfbMs`). O laboratório ganha thresholds próprios para
    LCP, CLS, FCP, TBT e Speed Index, com os mesmos cortes do Lighthouse.
  - O gráfico de evolução e a comparação entre itens nunca misturam estratégias.
- **Aba de itens:** a nota de cada estratégia vem da última coleta, com a faixa ao lado ("62 · 58–67") e
  tooltip "mediana de 3 execuções". O badge de status ganha **"Na fila"** (QUEUED), com a contagem quando o
  item tiver mais de uma coleta esperando ("Na fila · 3"). A API inclui `queuedCount` no item. O polling trata
  QUEUED como RUNNING.
- **Histórico (drawer):** cada run mostra:
  - a faixa e N;
  - a versão do Lighthouse e o horário da análise no Google;
  - os horários agendado e executado, quando diferem em mais de 5 minutos;
  - os avisos do Lighthouse;
  - laboratório e campo separados;
  - o link "Abrir no PageSpeed", que já existe.
- **Relatório HTML** (`services/report.ts`): mesmos rótulos de laboratório e campo, mais a faixa das amostras.
- **MCP**
  - `history` e `items` expõem os campos novos agrupados em `lab` e `field`, mais `samples` (N, mín, máx);
  - `summary` e `compare` com `strategy=all` passam a devolver Mobile e Desktop **separados**, em vez de uma
    média misturada.
  - `coreWebVitals`, `regressions` e `regressedWebVitals` usam **dados de campo**, que é como o Google
    define Core Web Vitals. Sem dado de campo, a métrica aparece como ausente, nunca substituída pelo
    laboratório. As métricas de laboratório vêm num bloco `lab` à parte.
  - As chaves planas antigas (`inpMs`, `ttfbMs`) **podem quebrar**. Os clientes MCP são assistentes de IA
    que leem a descrição da tool a cada chamada, então as descrições das tools são atualizadas para os nomes
    novos.

## 6. Decisões tomadas por mim (para revisar)

1. BullMQ em vez de fila no Postgres, e `node-cron` mantido só como relógio.
2. Concorrência padrão sobe de 2 para 4 (sites diferentes em paralelo). O lock de 1 por site é decisão do
   usuário.
3. Máximo de 5 execuções por coleta, como na recomendação do Lighthouse, para limitar o custo de cota.
4. Mediana por nota de Performance, com número par resolvido pela menor nota. Não usei o algoritmo do
   Lighthouse (FCP + TTI), porque o que o usuário compara é a nota.
5. Renomear `inpMs` e `ttfbMs` no banco, em vez de manter nomes que enganam.
6. A visão geral perde a opção "Todas" no filtro de estratégia.
7. Redis fora não derruba a API. `/health` só informa o estado do Redis no corpo da resposta.
8. Respostas em cache detectadas por `fetchTime`, com uma nova tentativa por amostra.
9. "Rodar agora" deduplica só cliques repetidos enquanto o job manual espera. Ticks de cron nunca são
   deduplicados, só o mesmo tick por `jobId` (decisão do usuário: nenhuma execução pulada).
10. Dados de campo: escopo URL e escopo Origem nunca entram na mesma média. No MCP, Core Web Vitals usa só
    dados de campo, e as chaves antigas podem quebrar.

## 7. Fica a critério de quem implementar

- Organização dos módulos (sugestão: `services/queue/{connection,queue,worker,locks,reconcile}.ts`).
- Tempo de vida e intervalo de renovação dos locks, e o jitter exato.
- Formato interno de `progress` no job.
- Ajustes visuais dos cards e da faixa de notas, desde que sigam os componentes existentes.
- Como os testes existentes de scheduler, runner, itens e MCP são reescritos para o novo fluxo.

## 8. Verificação

- **Unitários:** escolha da mediana (ímpar, par, empate, 1 amostra), parse de campo (URL, origem, CLS ÷ 100),
  descarte de amostra em cache, validação das variáveis novas.
- **Integração com Redis e Postgres reais:**
  - o mesmo tick enfileirado duas vezes gera 1 job; ticks diferentes do mesmo item geram jobs separados e
    rodam em ordem de `scheduledFor`, um por vez;
  - 2 itens do mesmo host nunca rodam juntos; itens de hosts diferentes rodam em paralelo;
  - reconciliação após queda enfileira **todos** os ticks perdidos, e repeti-la não duplica;
  - lock por host atrasa sem consumir tentativa;
  - retomada após falha não repete chamadas ao PSI nem duplica runs;
  - reconciliação limpa QUEUED/RUNNING órfãos;
  - Rodar agora responde 202 QUEUED e um clique repetido não duplica.
- Web: testes de filtro (`all` cai para Mobile), cards de laboratório e campo, badge "Na fila".
- `pnpm lint`, `pnpm typecheck`, `pnpm test` e `pnpm build` no CI, que tem Postgres e Redis.
- Localmente rodam só lint, typecheck, build e os testes unitários puros (shared e web). Os testes que
  precisam de Postgres e Redis rodam no CI.
