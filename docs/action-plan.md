# Plano de Ação — VitalsPulse (Plataforma de Monitoramento PageSpeed + MCP)

> **Escopo deste documento:** Especificação arquitetural e plano de execução dividido em tarefas atômicas para agentes de codificação. Nenhuma linha de código de implementação foi escrita aqui; cada etapa orienta a construção simples, segura e bem documentada do sistema.

---

### 1. Visão Geral e Princípios do Projeto

O **VitalsPulse** é uma plataforma web para monitoramento contínuo de performance, acessibilidade, boas práticas e SEO de páginas web utilizando a **Google PageSpeed Insights API v5** (motor Lighthouse na nuvem do Google), com agendamento flexível via **Node Cron**, dashboards visuais modernos baseados em **shadcn/ui** e exposição estruturada das métricas via **Servidor MCP Remoto (Streamable HTTP)** autenticado por **Secret Token**.

#### Aplicações Envolvidas (Monorepo Enxuto)
- **`apps/web` (Next.js 16 — App Router):** Interface web administrativa e dashboards interativos, com login seguro, sidebar dinâmica de projetos, gráficos responsivos, formulários validados e comunicação com a API via **Axios + TanStack React Query**.
- **`apps/api` (Node.js + Fastify):** API REST central, executor de auditorias na Google PageSpeed API, motor de agendamento contínuo via **`node-cron`**, persistência com **Prisma ORM** e endpoint **`/mcp`** (Model Context Protocol Remoto via Streamable HTTP).
- **`packages/shared`:** Schemas **Zod**, enums e contratos TypeScript compartilhados entre frontend, backend e tools do MCP.

#### Diretrizes Obrigatórias para os Agentes
1. **Simplicidade e Zero Over-Engineering:** Sem microserviços desnecessários, filas complexas ou abstrações prematuras. Um único processo Node.js no `apps/api` atende a API HTTP, o servidor MCP e o scheduler `node-cron` com trava de concorrência em memória/banco.
2. **Validação Ponta a Ponta com Zod:** Todo payload de formulário (React Hook Form), parâmetro de rota/query no Fastify e argumento de Tool no MCP deve ser validado com schemas do `packages/shared`.
3. **Segurança e Privacidade:**
   - Senhas armazenadas com hash forte (Argon2id ou bcrypt).
   - Sessão via cookie `HttpOnly`, `SameSite=Lax` e `Secure` em produção (ou JWT assinado trafegado com proteção CSRF adequada).
   - **Secret Tokens do MCP** exibidos em texto claro **apenas uma vez** na criação e armazenados no banco somente como **hash SHA-256** (com prefixo visível para identificação, ex.: `vps_live_8f3a...`).
   - Proteção contra **SSRF** ao cadastrar URLs (permitir apenas `http://` e `https://` públicos, bloqueando IPs privados/loopback/link-local como `127.0.0.1`, `10.x`, `169.254.x`).
   - Validação obrigatória do header `Origin` e `Authorization: Bearer <secret_token>` no endpoint `/mcp`.
4. **Performance Moderna no Next.js 16:** Utilizar **Turbopack** como bundler padrão, habilitar **React Compiler** (`reactCompiler: true`) para reduzir re-renderizações em gráficos e tabelas, e adotar **Cache Components (`cacheComponents: true` + diretiva `'use cache'`)** apenas em agregações/leituras estáticas ou cacheadas com invalidação explícita por tag (`revalidateTag`) quando novas medições ou projetos forem criados.
5. **Documentação Obrigatória:** Toda integração externa e procedimento de deploy deve gerar guias práticos em `/docs` dentro do repositório.

---

### 2. Stack Tecnológica

| Camada | Tecnologia | Papel no Projeto | Referência Oficial |
| :--- | :--- | :--- | :--- |
| **Frontend Framework** | Next.js 16 (App Router, Turbopack, `'use cache'`, React Compiler) | Renderização híbrida, roteamento tipado, otimização automática e shell UI | [Next.js Docs](https://nextjs.org/docs) |
| **UI & Design System** | shadcn/ui + Tailwind CSS + Recharts (shadcn Charts) + Lucide Icons | Interface limpa e responsiva, anéis de score Lighthouse e gráficos temporais | [shadcn/ui Docs](https://ui.shadcn.com/docs) |
| **Tipografia** | `Plus Jakarta Sans` (UI/Títulos) + `JetBrains Mono` (Scores, URLs, Crons, Tokens) | Carregamento sem layout shift via `next/font/google` para leitura técnica clara | [Next.js Font Optimization](https://nextjs.org/docs/app/getting-started/fonts) |
| **Data Fetching & HTTP** | TanStack React Query + Axios | Cache de cliente, invalidação imediata ao criar projetos/itens e interceptors HTTP | [TanStack Query Docs](https://tanstack.com/query/latest/docs/framework/react/overview) · [Axios Docs](https://axios-http.com/docs/intro) |
| **Formulários & Validação** | React Hook Form + Zod (`@hookform/resolvers`) | Validação compartilhada de login, usuários, projetos, URLs e agendamentos cron | [React Hook Form Docs](https://react-hook-form.com/get-started) · [Zod Docs](https://zod.dev/) |
| **Backend API** | Node.js + Fastify | API REST rápida, validação nativa com schemas e baixa sobrecarga de memória | [Fastify Docs](https://fastify.dev/docs/latest/) |
| **Agendamento (Cron)** | `node-cron` | Disparo automático nos dias/horários configurados por item, com suporte a timezone | [node-cron Docs](https://nodecron.com/) |
| **Banco de Dados & ORM** | PostgreSQL 16 + Prisma ORM | Persistência relacional tipada, migrations e script de seed inicial do Admin | [Prisma Docs](https://www.prisma.io/docs) |
| **Motor PageSpeed** | Google PageSpeed Insights API v5 | Auditoria Lighthouse em nuvem (Mobile e Desktop) + Core Web Vitals (CrUX + Lab) | [PageSpeed Insights API v5](https://developers.google.com/speed/docs/insights/v5/get-started) |
| **Integração IA (MCP)** | `@modelcontextprotocol/server` + `@modelcontextprotocol/node` | Servidor MCP Remoto sobre Streamable HTTP autenticado via Secret Token | [MCP Transports Spec](https://modelcontextprotocol.io/docs/concepts/transports) |
| **Infra & Deploy** | Docker + Docker Compose (Local & Dokploy) | Padronização do banco, API/Cron/MCP e Frontend em desenvolvimento e produção | [Docker Compose Docs](https://docs.docker.com/compose/) · [Dokploy Docs](https://docs.dokploy.com/) |

---

### 3. Fluxos Principais, Páginas e Regras de Negócio

#### 3.1 Mapa de Páginas e Rotas (`apps/web`)

| Rota | Acesso | Responsabilidade Principal |
| :--- | :--- | :--- |
| `/login` | Público (não autenticado) | Login com e-mail e senha. Sem tela de auto-cadastro público (usuário inicial criado via seed). |
| `/` | Autenticado (`ADMIN` e `MEMBER`) | **Dashboard Global:** KPIs gerais (total de projetos, URLs monitoradas, usuários ativos, uso da API Google no dia/mês e chamadas MCP), lista de projetos, gráfico agregado de execuções e botão **"Criar Projeto"**. |
| `/projects/[slug]` | Autenticado (`ADMIN` e `MEMBER`) | **Dashboard do Projeto:** Aberto automaticamente após criar um projeto. Mostra métricas globais do projeto, filtros de período/estratégia/URL, gráficos evolutivos e abas inferiores/internas (**Visão Geral** e **Itens**). |
| `/projects/[slug]?tab=items` | Autenticado (`ADMIN` e `MEMBER`) | **Aba Itens:** Cadastro de URLs monitoradas, construtor visual de cron (dias e horários), ativação/pausa, botão de execução manual imediata e histórico de coletas por URL. |
| `/tokens` | Autenticado (`ADMIN` gerencia todos; `MEMBER` visualiza status ou cria se habilitado — regra definida abaixo) | **Secret Tokens & MCP:** Geração de Secret Tokens por projeto, cópia única do token, instruções prontas de conexão MCP (URL + Header + Nome do Projeto) e revogação. |
| `/users` | Exclusivo `ADMIN` | **Gestão de Usuários:** Listagem, criação de novos usuários (nome, e-mail, senha inicial, papel `ADMIN`/`MEMBER`), alteração de papel e ativação/desativação. |
| `/usage` | Exclusivo `ADMIN` | **Usos & Cotas:** Painel detalhado de consumo da Google PageSpeed API (manuais vs crons, erros 429, consumo diário vs limite de 25.000/dia) e chamadas de ferramentas MCP por projeto/token. |

#### 3.2 Layout, Sidebar e Diretriz Visual (shadcn/ui)
- **Sidebar Esquerda Fixa (Colapsável em Mobile):**
  - Topo: Identidade visual do **VitalsPulse** + link para **Dashboard Global**.
  - Bloco **Projetos**: Lista dinâmica de todos os projetos criados (atualizada instantaneamente ao criar/renomear/excluir), exibindo nome e um badge sutil com a última média de Performance.
  - Bloco **Integrações & Sistema**: Link para **Tokens MCP** e, quando `role === 'ADMIN'`, seção administrativa com **Usuários** e **Uso & Cotas**.
  - Rodapé da Sidebar: Avatar/iniciais do usuário logado, badge de papel (`Admin` / `Membro`), alternador de tema (Light/Dark) e botão de logout.
- **Padrão Visual do Dashboard do Projeto:**
  - **4 Score Gauges (Anéis Lighthouse):** `Performance`, `Accessibility`, `Best Practices` e `SEO` com escala semântica oficial (90–100 Verde, 50–89 Âmbar, 0–49 Vermelho).
  - **Cards de Core Web Vitals:** `LCP`, `INP` (ou `TBT` como proxy de lab quando CrUX indisponível), `CLS`, `FCP` e `TTFB`, exibindo valor em `JetBrains Mono` e selo de status (`Bom`, `Precisa Melhorar`, `Ruim`).
  - **Barra de Filtros Temporais:** Seletores rápidos (**7 dias / Semana**, **30 dias / Mês**, **3 meses**, **6 meses**, **12 meses / Ano**) + **Seletor de Intervalo Customizado** (calendário de data inicial e final), filtro de estratégia (**Ambos**, **Mobile**, **Desktop**) e filtro por **URL específica** do projeto.
  - **Gráficos Principais:** Gráfico de linha/área evolutiva dos scores no período selecionado e gráfico comparativo das URLs do projeto.
  - **Aba "Itens" (na base/navegação do projeto):** Tabela limpa de URLs + agendamento legível (ex.: *"Seg, Qua, Sex às 08:30 BRT"*) + expressão cron técnica em fonte mono + switch Ativo/Inativo + botão **"Rodar Agora"** + modal/drawer de histórico detalhado com oportunidades de melhoria do Lighthouse.

#### 3.3 Fluxos Críticos Passo a Passo

1. **Seed Inicial e Primeiro Acesso:**
   - Ao rodar o comando de seed do Prisma, o sistema verifica variáveis de ambiente (`SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`, `SEED_ADMIN_NAME`).
   - Se o usuário ainda não existir, cria o primeiro usuário com papel `ADMIN` e senha hasheada.
   - O `ADMIN` acessa `/login`, entra no Dashboard Global e pode criar outros usuários (`ADMIN` ou `MEMBER`) em `/users`.

2. **Criação de Projeto e Redirecionamento Imediato:**
   - No Dashboard Global (ou via botão `+` na sidebar), o usuário informa o **Nome do Projeto** (e opcionalmente uma descrição curta).
   - A API gera automaticamente um `slug` único amigável (ex.: `meu-ecommerce`) validado com Zod.
   - Após o `POST /api/projects`, o TanStack Query invalida a lista de projetos na sidebar e o frontend redireciona imediatamente para `/projects/[slug]`, já abrindo o Dashboard do Projeto recém-criado com um empty state guiando o usuário à aba **Itens** para cadastrar a primeira URL.

3. **Cadastro de URLs + Cron na Aba "Itens" e Coleta Automática:**
   - Na aba **Itens** do projeto, o usuário preenche:
     - **Label/Nome amigável** (ex.: `Home Produção`) e **URL pública** (`https://...`).
     - **Estratégia:** `MOBILE`, `DESKTOP` ou `BOTH` (duas chamadas na API Google por disparo).
     - **Agendamento Cron:** Construtor visual que permite marcar **dias da semana** (Seg–Dom) ou **frequência** (Diário, Semanal, Mensal, Intervalo em horas) + **horário(s)** + **timezone** (padrão `America/Sao_Paulo`), convertendo para expressão cron padrão de 5 campos e exibindo um preview das próximas 3 execuções. (Modo avançado permite digitar expressão cron customizada validada pelo backend).
   - Ao salvar, o backend persiste o item no PostgreSQL e registra/atualiza imediatamente a tarefa correspondente no gerenciador de `node-cron` em memória.
   - Quando o cron dispara (ou quando o usuário clica em **"Rodar Agora"**):
     - O backend verifica trava simples para não rodar a mesma URL/estratégia duplicada em paralelo.
     - Chama a Google PageSpeed Insights API v5, extrai scores, Core Web Vitals (Lab + Field CrUX quando existir) e top oportunidades/diagnósticos resumidos (evitando salvar payloads brutos gigantes de 600KB+ no banco).
     - Grava o registro em `pagespeed_runs` e contabiliza o evento em `usage_logs`.

4. **Geração de Secret Token e Consulta via MCP Remoto:**
   - Na tela **Tokens MCP**, um usuário `ADMIN` seleciona o **Projeto**, define um rótulo para o token (ex.: `Cursor - Time Produto`) e opcionalmente uma data de expiração.
   - A API gera um token aleatório criptograficamente seguro (`vps_live_<32 bytes hex/base64url>`), armazena apenas o `token_hash` (SHA-256) e os primeiros caracteres (`token_prefix`) no banco, e devolve o token completo **uma única vez** na resposta para o usuário copiar.
   - A interface já exibe o bloco pronto de configuração para o cliente de IA (URL do endpoint `/mcp`, header `Authorization: Bearer <token>` e o nome/slug do projeto).
   - Quando a IA chama uma tool no endpoint `/mcp`, o servidor valida o token, verifica se o `projectName` / `projectSlug` informado corresponde ao projeto autorizado pelo token (ou usa o projeto padrão do token), consulta o PostgreSQL, registra o uso em `usage_logs` e devolve os dados estruturados.

#### 3.4 Matriz de Permissões (`ADMIN` vs `MEMBER`)

| Ação | `ADMIN` | `MEMBER` |
| :--- | :---: | :---: |
| Visualizar Dashboard Global (projetos e resumo) | Sim | Sim (sem métricas financeiras/administrativas detalhadas de usuários) |
| Criar, editar e excluir Projetos | Sim | Sim |
| Cadastrar URLs/Crons na aba Itens e rodar auditoria manual | Sim | Sim |
| Criar, editar e desativar Usuários (`/users`) | Sim | Não |
| Visualizar logs detalhados de Uso & Cotas (`/usage`) | Sim | Não |
| Gerar e revogar Secret Tokens do MCP (`/tokens`) | Sim | Não (apenas visualiza tokens ativos do projeto sem segredo, ou configurável se desejado) |

---

### 4. Integrações Externas, APIs e Prompts Iniciais

#### 4.1 Google PageSpeed Insights API v5
- **Documentação Oficial:** [Get Started with the PageSpeed Insights API](https://developers.google.com/speed/docs/insights/v5/get-started)
- **Endpoint:** `GET https://www.googleapis.com/pagespeedonline/v5/runPagespeed`
- **Autenticação:** Query parameter `key=<GOOGLE_PSI_API_KEY>` configurada no `.env` do `apps/api` (nunca exposta ao navegador).
- **Parâmetros Principais:**
  - `url`: URL pública alvo.
  - `strategy`: `mobile` ou `desktop`.
  - `category`: enviar múltiplo (`performance`, `accessibility`, `best-practices`, `seo`).
  - `locale`: `pt-BR`.
- **Cotas e Resiliência:**
  - Cota padrão gratuita associada a uma API Key no Google Cloud é de **25.000 requisições/dia** (com limites por minuto/segundo).
  - Implementar fila simples com controle de concorrência (ex.: máximo 2 a 3 chamadas simultâneas), timeout generoso (PageSpeed pode levar 15–40s por análise) e **backoff exponencial** em respostas `429 RESOURCE_EXHAUSTED` ou `5xx`.
  - Armazenar apenas as métricas normalizadas + top 5–10 oportunidades/diagnósticos (título, economia estimada em `ms`/bytes e descrição curta) para manter o banco rápido e enxuto.
- **Documentação Obrigatória no Repositório:** Criar `docs/google-pagespeed-setup.md` com o passo a passo de criação do projeto no Google Cloud Console, ativação da *PageSpeed Insights API*, geração da API Key com restrição adequada e verificação de cotas.

#### 4.2 Servidor MCP Remoto (Streamable HTTP + Secret Token)
- **Documentação Oficial:** [Model Context Protocol — Transports](https://modelcontextprotocol.io/docs/concepts/transports) e [TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk)
- **Transporte:** **Streamable HTTP** exposto em `POST /mcp` (e `GET /mcp` / `DELETE /mcp` conforme especificação caso stateful; recomendado modo **stateless** com `NodeStreamableHTTPServerTransport` do `@modelcontextprotocol/node` para funcionar perfeitamente em containers Docker/Dokploy sem perda de sessão em reinícios).
- **Autenticação e Segurança:**
  - Header obrigatório: `Authorization: Bearer <secret_token>`.
  - Validação do header `Origin` contra allowlist configurável (`MCP_ALLOWED_ORIGINS` ou clientes CLI/desktop sem Origin browser-spoofable).
  - Escopo estrito: o token autentica o acesso **somente ao projeto vinculado** (e se o usuário passar `projectName` ou `projectSlug` na chamada da tool, o servidor valida a correspondência exata ou por nome normalizado, retornando erro claro caso não corresponda ao token).
- **Tools Expostas pelo Servidor MCP:**
  1. `get_project_summary`: recebe `projectName` (opcional se o token já é de projeto único, validado se informado), `period` (`7d` | `30d` | `90d` | `180d` | `365d` | `custom` com `startDate`/`endDate`) e `strategy` (`mobile` | `desktop` | `all`). Retorna médias atuais, comparação delta contra o período anterior e resumo dos Core Web Vitals.
  2. `list_project_items`: lista todas as URLs cadastradas no projeto, status (ativo/pausado), expressão cron, próxima execução e último score de cada estratégia.
  3. `get_item_history_and_diagnostics`: recebe `itemId` ou `url`, `period` e `strategy`. Retorna a série temporal resumida (para identificar em qual dia/hora houve queda) + as principais oportunidades e diagnósticos do Lighthouse da execução mais recente.
  4. `compare_strategies_or_periods`: compara Mobile vs. Desktop de uma URL ou compara dois intervalos de datas para apontar quais métricas (`LCP`, `INP`, `CLS`, `FCP`, `TTFB`) regrediram.
- **Documentação Obrigatória no Repositório:** Criar `docs/mcp-integration.md` com exemplos práticos de conexão no **Cursor**, **Claude Desktop**, **Antigravity** e **Windsurf** informando URL + `Authorization: Bearer <token>` + nome do projeto.

#### 4.3 Instruções Nativas do MCP e Prompt Inicial Recomendado para a IA

Como não haverá chat interno na plataforma, o próprio servidor MCP deve fornecer o campo `instructions` na inicialização e o usuário poderá usar o prompt abaixo ao conversar com qualquer cliente de IA conectado:

- **Instrução embutida no `McpServer` (para orientar o agente consumidor):**
  > "Você está conectado ao servidor MCP do VitalsPulse, responsável por métricas históricas do Google PageSpeed Insights (Lighthouse) e Core Web Vitals. Sempre comece chamando `get_project_summary` ou `list_project_items` para confirmar o escopo do projeto e as URLs monitoradas antes de tirar conclusões. Ao diagnosticar quedas de nota, use `get_item_history_and_diagnostics` para verificar quais métricas (`LCP`, `INP`, `CLS`, `FCP`, `TTFB`) pioraram e priorize as oportunidades de maior impacto em milissegundos ou bytes. Nunca invente valores que não vieram das tools."

- **Prompt inicial sugerido ao usuário (exibido como botão "Copiar Prompt" na tela de Tokens MCP):**
  > *"Analise a performance do projeto **[Nome do Projeto]** nos últimos **[30 dias]** usando as ferramentas do VitalsPulse. Liste primeiro a média global de Mobile e Desktop, destaque as URLs com pior Performance ou Core Web Vitals fora do padrão recomendado (LCP > 2.5s, INP > 200ms, CLS > 0.1) e sugira um plano de ação priorizado com base nos diagnósticos do Lighthouse."*

---

### 5. Modelo de Dados Conceitual (Banco de Dados)

| Tabela | Responsabilidade | Campos-Chave Conceituais |
| :--- | :--- | :--- |
| **`users`** | Usuários autenticados da plataforma e controle de papéis | `id`, `name`, `email` (único), `passwordHash`, `role` (`ADMIN` \| `MEMBER`), `isActive`, `lastLoginAt`, `createdAt`, `updatedAt` |
| **`projects`** | Projetos exibidos na sidebar esquerda e dono de itens/tokens | `id`, `name`, `slug` (único), `description`, `createdById` (FK `users`), `createdAt`, `updatedAt` |
| **`monitored_items`** | URLs cadastradas na aba "Itens" e suas configurações de cron | `id`, `projectId` (FK `projects`), `label`, `url`, `strategy` (`MOBILE` \| `DESKTOP` \| `BOTH`), `cronExpression`, `scheduleSummary` (texto legível), `timezone`, `isActive`, `lastRunAt`, `nextRunAt`, `lastStatus` (`SUCCESS` \| `ERROR` \| `RUNNING`), `createdAt`, `updatedAt` |
| **`pagespeed_runs`** | Histórico de execuções Lighthouse/PageSpeed por URL e estratégia | `id`, `itemId` (FK `monitored_items`), `projectId` (FK `projects`), `strategy` (`MOBILE` \| `DESKTOP`), `triggerType` (`CRON` \| `MANUAL`), `status` (`SUCCESS` \| `ERROR`), `errorMessage`, `performanceScore`, `accessibilityScore`, `bestPracticesScore`, `seoScore`, `lcpMs`, `inpMs`, `cls`, `fcpMs`, `ttfbMs`, `speedIndexMs`, `tbtMs`, `cruxOverallCategory`, `opportunitiesJson` (top oportunidades resumidas), `durationMs`, `executedAt` |
| **`secret_tokens`** | Credenciais de acesso para o servidor MCP Remoto por projeto | `id`, `projectId` (FK `projects`), `name`, `tokenPrefix`, `tokenHash` (SHA-256 único), `createdById` (FK `users`), `expiresAt` (opcional), `revokedAt` (opcional), `lastUsedAt`, `createdAt` |
| **`usage_logs`** | Rastreamento de consumo para o Dashboard Global e tela de Usos | `id`, `projectId` (FK `projects`, opcional), `tokenId` (FK `secret_tokens`, opcional), `userId` (FK `users`, opcional), `source` (`PAGESPEED_API` \| `MCP_TOOL`), `actionName` (ex.: `runPagespeed:mobile` ou nome da tool MCP), `statusCode`, `success`, `latencyMs`, `createdAt` |

---

### 6. Infraestrutura e Deploy

#### 6.1 Ambiente Local (`docker-compose.yml` + `.env.example`)
- **Serviços no `docker-compose.yml`:**
  - `postgres`: PostgreSQL 16 Alpine com volume persistente e healthcheck (`pg_isready`).
  - Opcional em perfil `full` (ou rodando direto no host em dev para máximo ganho de HMR com Turbopack e `tsx watch`): `api` e `web`.
- **Variáveis de Ambiente Essenciais (`.env.example` na raiz / por app):**
  - Banco: `DATABASE_URL`
  - Auth & Segurança: `JWT_SECRET`, `COOKIE_DOMAIN`, `WEB_ORIGIN`
  - Seed Inicial: `SEED_ADMIN_NAME`, `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`
  - Google PageSpeed: `GOOGLE_PSI_API_KEY`, `PSI_MAX_CONCURRENCY`, `PSI_REQUEST_TIMEOUT_MS`
  - MCP: `MCP_ALLOWED_ORIGINS`
  - Frontend: `NEXT_PUBLIC_API_URL`, `API_INTERNAL_URL` (para chamadas Server-Side / `'use cache'` dentro da rede Docker).

#### 6.2 Ambiente de Produção (`docker-compose.dokploy.yml` + Dockerfiles Multi-Stage)
- **Dockerfiles Multi-Stage:**
  - `apps/web/Dockerfile`: build com `next build` (output `standalone` + Turbopack) rodando em imagem Node LTS enxuta não-root.
  - `apps/api/Dockerfile`: build TypeScript + geração do Prisma Client + execução única do servidor Fastify (`api` + `node-cron` + `/mcp`).
  - **Nota crítica sobre `node-cron` em produção:** O container `apps/api` deve rodar com **1 réplica** fixa para evitar disparo duplicado de crons agendados (ou usar lock de banco caso escale no futuro — manter 1 réplica no Dokploy é a opção mais simples e segura para a v1).
- **Mapeamento no Dokploy:**
  - Rede interna isolada ligando `web`, `api` e `postgres` (sem expor a porta `5432` publicamente).
  - Domínios automáticos com TLS (Traefik/Dokploy):
    - `https://vitals.seudominio.com` → `web:3000`
    - `https://api-vitals.seudominio.com` → `api:3333` (incluindo o endpoint remoto `https://api-vitals.seudominio.com/mcp`)
- **Documentação Obrigatória:** Criar `docs/deploy-dokploy.md` detalhando variáveis obrigatórias, execução de migrations/seed no deploy inicial e configuração de saúde (`/health`).

---

### 7. Divisão de Tarefas para Agentes de Implementação (`T01` a `T16`)

#### Fase 1 — Fundação, Monorepo e Infraestrutura Local

##### `T01` — Estrutura do Monorepo e Pacote Compartilhado (`packages/shared`)
- **Agente sugerido:** Fullstack TypeScript / Arquitetura
- **Dependências:** Nenhuma
- **Escopo:** Inicializar monorepo (pnpm workspaces ou npm workspaces) com `apps/web`, `apps/api` e `packages/shared`. Configurar TypeScript base, ESLint/Prettier e criar no `packages/shared` os schemas Zod base (auth, usuários, projetos, itens/cron, filtros de período, tokens e contratos de resposta da API).
- **Critérios de aceite:**
  - Workspace instala dependências sem erros e resolve imports de `@vitalspulse/shared` tanto no `apps/web` quanto no `apps/api`.
  - Schemas Zod validam corretamente períodos (`7d`, `30d`, `90d`, `180d`, `365d`, `custom`), expressões cron e URLs HTTP/HTTPS.

##### `T02` — Docker Compose Local, PostgreSQL, Prisma Schema e Seed Inicial
- **Agente sugerido:** Backend / DevOps
- **Dependências:** `T01`
- **Escopo:** Criar `docker-compose.yml` com PostgreSQL 16 + `.env.example`, configurar Prisma ORM no `apps/api` com as 6 tabelas definidas na Seção 5, gerar a primeira migration e criar o script `prisma/seed` idempotente que cria o usuário `ADMIN` inicial a partir das variáveis `SEED_ADMIN_*`.
- **Critérios de aceite:**
  - `docker compose up -d postgres` sobe o banco saudável.
  - Migrations executam de forma limpa do zero.
  - Rodar o seed duas vezes seguidas cria o usuário `ADMIN` na primeira execução e não duplica nem falha na segunda.

---

#### Fase 2 — Backend Core, Autenticação, Usuários e Projetos

##### `T03` — Bootstrap do Fastify, Auth (Login/Sessão) e Middleware RBAC
- **Agente sugerido:** Backend Node.js (Fastify)
- **Dependências:** `T02`
- **Escopo:** Estruturar o servidor Fastify com CORS restrito, plugin de cookies/JWT, endpoint `/health`, rotas de autenticação (`POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`) e middlewares de proteção (`requireAuth` e `requireRole('ADMIN')`), além do CRUD de usuários (`GET/POST/PATCH /api/users`) exclusivo para `ADMIN`.
- **Critérios de aceite:**
  - Usuário criado no seed consegue logar e receber sessão válida em cookie `HttpOnly`.
  - Rotas protegidas retornam `401` sem sessão válida.
  - Usuário `MEMBER` recebe `403` ao tentar acessar `/api/users`; `ADMIN` consegue criar, listar e desativar novos usuários.

##### `T04` — API de Projetos, Dashboard Global e Estatísticas de Uso
- **Agente sugerido:** Backend Node.js (Fastify)
- **Dependências:** `T03`
- **Escopo:** Implementar endpoints de projetos (`GET /api/projects` para popular a sidebar e listagem, `POST /api/projects` gerando `slug` único, `GET /api/projects/:slug`, `PATCH /api/projects/:slug`, `DELETE /api/projects/:slug`), endpoint de agregação do Dashboard Global (`GET /api/dashboard/global`) e endpoint detalhado de Usos & Cotas (`GET /api/usage`, exclusivo `ADMIN`).
- **Critérios de aceite:**
  - Criar projeto com nome livre gera slug único (tratando colisão de nomes iguais com sufixo numérico) e retorna dados prontos para navegação imediata.
  - Dashboard Global retorna contagem de projetos, usuários, total de URLs e séries de uso da API PageSpeed + chamadas MCP.

---

#### Fase 3 — Motor PageSpeed Insights e Agendamento Node Cron

##### `T05` — Cliente Google PageSpeed Insights API v5 com Resiliência e Controle de Uso
- **Agente sugerido:** Backend Node.js / Integrações
- **Dependências:** `T03`
- **Escopo:** Implementar serviço dedicado para consumir `runPagespeed` (Mobile e Desktop), com extração normalizada dos 4 scores Lighthouse, Core Web Vitals (`LCP`, `INP`, `CLS`, `FCP`, `TTFB`, `Speed Index`, `TBT`), status CrUX, top oportunidades resumidas, proteção anti-SSRF nas URLs, fila de concorrência limitada, retry com backoff para `429/5xx` e registro automático em `pagespeed_runs` e `usage_logs`. Documentar passo a passo em `docs/google-pagespeed-setup.md`.
- **Critérios de aceite:**
  - Chamada real (com API Key configurada) ou mockada em testes extrai e salva todas as métricas esperadas sem gravar JSON gigante bruto.
  - URLs privadas/locais (`localhost`, `127.0.0.1`, `192.168.x`) são rejeitadas com erro `400` antes da requisição externa.
  - Toda tentativa (sucesso ou erro) gera entrada auditável em `usage_logs`.

##### `T06` — API de Itens Monitorados, Agregações Temporais e Scheduler `node-cron`
- **Agente sugerido:** Backend Node.js
- **Dependências:** `T04`, `T05`
- **Escopo:** Implementar CRUD da aba Itens (`GET/POST /api/projects/:slug/items`, `PATCH/DELETE /api/items/:id`, `POST /api/items/:id/run` para disparo manual e `GET /api/items/:id/runs`), endpoint de métricas agregadas do Dashboard do Projeto (`GET /api/projects/:slug/metrics` suportando filtros `7d`, `30d`, `90d`, `180d`, `365d`, `custom`, `strategy` e `itemId`), e o serviço `CronScheduler` usando `node-cron` que carrega todos os itens ativos no boot, sincroniza criações/edições/pausas em tempo real e calcula `nextRunAt`.
- **Critérios de aceite:**
  - Cadastrar um item com expressão cron e timezone agenda a tarefa imediatamente no `node-cron` sem precisar reiniciar o servidor.
  - Pausar ou excluir o item interrompe e remove o job em memória imediatamente.
  - Filtro temporal retorna médias do período, variação comparativa com o período anterior e série temporal agrupada por dia/semana/mês.

---

#### Fase 4 — Secret Tokens e Servidor MCP Remoto

##### `T07` — Gestão de Secret Tokens na API
- **Agente sugerido:** Backend Node.js / Segurança
- **Dependências:** `T04`
- **Escopo:** Implementar endpoints em `/api/tokens` (`GET`, `POST`, `DELETE /api/tokens/:id`) para gerar tokens seguros (`vps_live_...`) vinculados a um projeto, armazenar apenas o hash SHA-256 + prefixo no PostgreSQL, validar expiração/revogação e expor helper interno de autenticação por Bearer Token.
- **Critérios de aceite:**
  - Token completo é retornado exclusivamente na resposta do `POST /api/tokens`.
  - Listagem subsequente exibe apenas nome, projeto vinculado, prefixo mascarado, último uso e status.
  - Token revogado ou expirado é rejeitado imediatamente (`401`).

##### `T08` — Servidor MCP Remoto (Streamable HTTP) com Tools de Métricas
- **Agente sugerido:** Especialista IA / MCP
- **Dependências:** `T06`, `T07`
- **Escopo:** Integrar `@modelcontextprotocol/server` + `@modelcontextprotocol/node` no Fastify na rota `/mcp` com `NodeStreamableHTTPServerTransport` (stateless), validar `Origin` e `Authorization: Bearer <secret_token>`, registrar as 4 tools (`get_project_summary`, `list_project_items`, `get_item_history_and_diagnostics`, `compare_strategies_or_periods`), garantir validação opcional do `projectName`/`projectSlug` contra o projeto do token, gravar uso em `usage_logs` e criar o guia `docs/mcp-integration.md`.
- **Critérios de aceite:**
  - Requisição MCP sem token válido retorna `401`.
  - Cliente MCP compatível com Streamable HTTP consegue listar as 4 tools e executar consultas passando o token e o nome do projeto, recebendo dados reais resumidos.
  - Tentativa de consultar um projeto diferente do escopo do token retorna erro explícito de permissão.

---

#### Fase 5 — Frontend Base, Design System shadcn/ui e Dashboard Global

##### `T09` — Setup do Next.js 16 (Turbopack, `'use cache'`, React Compiler), Fontes e shadcn/ui
- **Agente sugerido:** Frontend Next.js
- **Dependências:** `T01`
- **Escopo:** Configurar `apps/web` com Next.js 16 (`cacheComponents: true`, `reactCompiler: true`, Turbopack), Tailwind CSS, componentes base do **shadcn/ui**, fontes `Plus Jakarta Sans` e `JetBrains Mono` via `next/font/google`, tema Light/Dark refinado, instância configurada do **Axios** (com `withCredentials: true` e interceptor de `401` redirecionando para `/login`) e Provider do **TanStack React Query**.
- **Critérios de aceite:**
  - `next dev` e `next build` rodam limpos com Turbopack e React Compiler ativos.
  - Tipografia, tokens de cor do shadcn/ui e alternância Light/Dark funcionam sem flickering.

##### `T10` — Tela de Login, Shell Autenticado e Sidebar Dinâmica de Projetos
- **Agente sugerido:** Frontend Next.js
- **Dependências:** `T03`, `T04`, `T09`
- **Escopo:** Criar página `/login` com React Hook Form + Zod, proteção de rotas autenticadas no App Router, layout principal com **Sidebar Esquerda fixa** (lista dinâmica de projetos via React Query, link para Dashboard Global, Tokens MCP e seção Admin para Usuários/Usos) e modal global **"Criar Projeto"** que redireciona imediatamente para `/projects/[slug]` após criação.
- **Critérios de aceite:**
  - Login válido persiste sessão e redireciona para `/`.
  - Criar projeto pelo modal fecha o modal, atualiza instantaneamente o projeto na sidebar esquerda e abre `/projects/[slug]`.
  - Itens de menu exclusivos de `ADMIN` ficam ocultos para `MEMBER`.

##### `T11` — Dashboard Global (Projetos, Usuários e Usos)
- **Agente sugerido:** Frontend Next.js
- **Dependências:** `T04`, `T10`
- **Escopo:** Implementar a página `/` com cards de resumo executivo (total de projetos, URLs monitoradas, usuários e consumo da API Google / MCP), gráfico de execuções recentes (shadcn Charts), tabela/grid de projetos com atalho direto para cada dashboard e cards de ação rápida. Aplicar `'use cache'` + `cacheTag` nos blocos de leitura adequados no servidor com revalidação coerente.
- **Critérios de aceite:**
  - Dashboard Global exibe dados reais de projetos, usuários e usos sem layout quebrado em desktop e mobile.
  - Skeletons aparecem durante carregamento e empty states orientam a criação do primeiro projeto.

---

#### Fase 6 — Dashboard do Projeto, Aba Itens e Painéis Administrativos

##### `T12` — Dashboard do Projeto (Métricas Globais, Filtros Temporais e Gráficos)
- **Agente sugerido:** Frontend Next.js
- **Dependências:** `T06`, `T10`
- **Escopo:** Construir `/projects/[slug]` com cabeçalho do projeto, 4 Score Gauges Lighthouse (coloridos por faixa), cards de Core Web Vitals (`LCP`, `INP`, `CLS`, `FCP`, `TTFB`), barra de filtros (**Semana**, **Mês**, **3/6 Meses**, **Ano**, **Intervalo Customizado**, **Estratégia Mobile/Desktop/Ambos** e **URL**), gráficos evolutivos comparativos e navegação em abas na base/estrutura da página alternando entre **Visão Geral** e **Itens**.
- **Critérios de aceite:**
  - Alterar qualquer filtro temporal ou estratégia atualiza os cards e gráficos via React Query + Axios mantendo os filtros sincronizados na URL (`searchParams`).
  - Projeto recém-criado abre diretamente nesta página com estado inicial limpo e botão claro para cadastrar o primeiro item.

##### `T13` — Aba "Itens" (Cadastro de URLs, Construtor Visual de Cron e Histórico)
- **Agente sugerido:** Frontend Next.js
- **Dependências:** `T06`, `T12`
- **Escopo:** Implementar a aba **Itens** dentro de `/projects/[slug]` com listagem das URLs, status do último agendamento, botão **"Rodar Agora"** (com feedback em tempo real/polling curto enquanto executa), toggle Ativo/Pausado, modal/drawer com formulário React Hook Form + Zod contendo **Construtor Visual de Cron** (seleção de dias da semana, horários, presets rápidos e modo expressão avançada) e drawer de histórico de execuções com oportunidades do Lighthouse.
- **Critérios de aceite:**
  - Usuário cadastra uma URL escolhendo dias e horários visualmente sem precisar decorar sintaxe cron.
  - Clicar em **"Rodar Agora"** dispara a API, atualiza a tabela e reflete as novas métricas no Dashboard do Projeto.

##### `T14` — Telas de Gestão de Usuários (`/users`), Tokens MCP (`/tokens`) e Usos (`/usage`)
- **Agente sugerido:** Frontend Next.js
- **Dependências:** `T03`, `T07`, `T10`
- **Escopo:** Implementar:
  - `/users` (exclusivo `ADMIN`): listagem, criação de novos usuários com React Hook Form + Zod, edição de papel e ativação/desativação.
  - `/tokens`: criação de Secret Token vinculado a um projeto, modal de exibição única do segredo com botão copiar, bloco pronto de configuração MCP (URL + Token + Nome do Projeto + Prompt inicial sugerido) e revogação.
  - `/usage` (exclusivo `ADMIN`): visão detalhada de chamadas PageSpeed (cron vs manual, taxa de sucesso/429) e uso de ferramentas MCP por projeto/token.
- **Critérios de aceite:**
  - `ADMIN` cria um novo usuário e esse usuário consegue fazer login em seguida.
  - Gerar um token exibe o valor secreto uma única vez com instruções copiáveis para conectar no MCP.

---

#### Fase 7 — Produção, QA e Documentação Final

##### `T15` — Dockerfiles Multi-Stage, `docker-compose.dokploy.yml` e Guia de Deploy
- **Agente sugerido:** DevOps
- **Dependências:** `T08`, `T11`, `T12`, `T13`, `T14`
- **Escopo:** Criar Dockerfiles multi-stage otimizados para `apps/web` (`standalone`) e `apps/api`, criar `docker-compose.dokploy.yml` com rede interna isolada, healthchecks, réplica única no `api` (protegendo os crons) e escrever `docs/deploy-dokploy.md`.
- **Critérios de aceite:**
  - Build das duas imagens Docker conclui sem erros.
  - Subida em ambiente Docker limpo executa migrations, seed idempotente, UI, API, crons e `/mcp`.

##### `T16` — Suíte de Validação Ponta a Ponta, Revisão de UX/Performance e Docs Finais
- **Agente sugerido:** QA / Tech Lead
- **Dependências:** `T15`
- **Escopo:** Validar fluxos críticos (login via seed, criação de usuário, criação de projeto + redirecionamento + sidebar, cadastro de URL + cron + coleta real/mockada PageSpeed, filtros temporais, geração de Secret Token e chamada real em cliente MCP), revisar responsividade e métricas Core Web Vitals do próprio `apps/web` e consolidar `README.md` raiz apontando para todos os guias em `docs/`.
- **Critérios de aceite:**
  - Todos os fluxos do Checklist Geral (Seção 9) validados sem erros no console ou respostas `500`.
  - Documentação completa disponível em `README.md`, `docs/google-pagespeed-setup.md`, `docs/mcp-integration.md` e `docs/deploy-dokploy.md`.

---

### 8. Mapa de Paralelismo (Ondas de Execução)

| Onda | Tarefas em Paralelo | Pré-requisito para Avançar | Observação |
| :--- | :--- | :--- | :--- |
| **Onda 1** | `T01` | Nenhuma | Estrutura base do monorepo e schemas Zod compartilhados |
| **Onda 2** | `T02`, `T09` | `T01` | Banco/Prisma/Docker local + Setup visual Next.js 16 / shadcn/ui em paralelo |
| **Onda 3** | `T03` | `T02` | Base do Fastify, Auth e RBAC |
| **Onda 4** | `T04`, `T05`, `T10` | `T03` (e `T09` p/ `T10`) | API Projetos, Integração Google PSI e Login/Sidebar no Frontend |
| **Onda 5** | `T06`, `T07`, `T11` | `T04`, `T05`, `T10` | API Itens/Cron, API Secret Tokens e Dashboard Global |
| **Onda 6** | `T08`, `T12`, `T14` | `T06`, `T07`, `T10` | Servidor MCP Remoto, Dashboard do Projeto e Telas Admin/Tokens |
| **Onda 7** | `T13` | `T06`, `T12` | Aba Itens + Construtor Visual de Cron no Dashboard do Projeto |
| **Onda 8** | `T15` | `T08`, `T11`, `T12`, `T13`, `T14` | Empacotamento Docker Produção e Dokploy |
| **Onda 9** | `T16` | `T15` | QA integrado, revisão final de UX/performance e fechamento de docs |

---

### 9. Checklist de Aceite Geral

- [ ] **Código simples e modular:** Sem over-engineering, sem duplicação de schemas (validação centralizada em Zod no `packages/shared`).
- [ ] **Auth & Seed:** Usuário inicial criado via seed faz login; `ADMIN` consegue criar novos usuários na plataforma.
- [ ] **Navegação e Projetos:** Criar projeto atualiza imediatamente a sidebar esquerda e redireciona direto para o Dashboard do Projeto.
- [ ] **Dashboard & Aba Itens:** Filtros por semana, mês, meses/intervalo e ano funcionam corretamente; aba **Itens** permite cadastrar URLs e crons visuais (dias/horários) e disparar execuções manuais.
- [ ] **Visual shadcn/ui:** Interface limpa, bem ajustada, responsiva, com tipografia `Plus Jakarta Sans` + `JetBrains Mono` e gráficos/gauges com cores semânticas.
- [ ] **Next.js 16 Performance:** Turbopack ativo, React Compiler habilitado e `'use cache'` aplicado com invalidação controlada sem dados obsoletos.
- [ ] **MCP Remoto + Secret Token:** Geração de Secret Token único (salvo apenas como hash), endpoint `/mcp` funcional via Streamable HTTP e consulta de métricas por nome do projeto + token validada em cliente IA.
- [ ] **Segurança:** Segredos fora do Git (`.env` ignorado), proteção anti-SSRF nas URLs monitoradas, validação de `Origin` no MCP e controle RBAC ativo.
- [ ] **Documentação & Docker:** Guias completos em `docs/` (`google-pagespeed-setup.md`, `mcp-integration.md`, `deploy-dokploy.md`) e subida limpa via Docker Compose.
