# Deploy no Dokploy

Guia para publicar o VitalsPulse (Postgres + API Fastify + Web Next.js) em um servidor com
[Dokploy](https://dokploy.com), usando o `docker-compose.dokploy.yml` na raiz do repositório.

## Visão geral

| Serviço    | Imagem / build            | Porta | Exposição                                                       |
| :--------- | :------------------------ | :---- | :-------------------------------------------------------------- |
| `postgres` | `postgres:16-alpine`      | 5432  | **Somente rede interna** (nenhuma porta publicada)              |
| `api`      | `apps/api/Dockerfile`     | 3333  | `https://api-vitals.seudominio.com` (inclui `/mcp` e `/health`) |
| `web`      | `apps/web/Dockerfile`     | 3000  | `https://vitals.seudominio.com`                                 |

- Rede `internal`: `postgres`, `api` e `web`. Rede externa `dokploy-network` (já existe no
  Dokploy): apenas `api` e `web`, para o Traefik rotear os domínios.
- O **web** fala com a **API pelo navegador** (Axios com cookie), então a API precisa de domínio
  público. `API_INTERNAL_URL` está reservada e **não é usada** pelo código atual; não configure.
- Os crons (node-cron) rodam **dentro do processo da API** (veja [Réplica única](#réplica-única-obrigatória)).

## Pré-requisitos

- Dokploy instalado, com um servidor/Docker funcionando e acesso de saída à internet no build
  (npm registry, `binaries.prisma.sh`) e em runtime (Google PageSpeed API).
- Dois registros DNS `A`/`AAAA` apontando para o IP do servidor: `vitals.seudominio.com` e
  `api-vitals.seudominio.com`.
- O repositório acessível pelo Dokploy (GitHub/Git) com o branch a publicar.
- (Recomendado) Uma API key do Google PageSpeed: [google-pagespeed-setup.md](./google-pagespeed-setup.md).

## 1. Criar o projeto Compose

1. No Dokploy: **Projects → Create Project**, depois **Create Service → Compose**.
2. Em **Provider**, escolha Git/GitHub, selecione o repositório e o **branch**.
3. **Compose Type**: `docker-compose`. **Compose Path**: `./docker-compose.dokploy.yml`.
4. Salve. Ainda não faça deploy: configure as variáveis primeiro.

## 2. Variáveis de ambiente

Aba **Environment** do serviço Compose (formato `CHAVE=valor`, uma por linha). O compose usa `:?`
nas obrigatórias: o deploy falha cedo, com mensagem clara, se alguma faltar.

| Variável                | Obrig. | Exemplo / padrão                       | Descrição                                                                                           |
| :---------------------- | :----: | :------------------------------------- | :-------------------------------------------------------------------------------------------------- |
| `POSTGRES_PASSWORD`     |  Sim   | `openssl rand -hex 24`                 | Senha do Postgres. **Deve ser URL-safe** (veja o aviso abaixo).                                     |
| `POSTGRES_USER`         |  Não   | `vitalspulse`                          | Usuário do Postgres.                                                                                |
| `POSTGRES_DB`           |  Não   | `vitalspulse`                          | Nome do banco.                                                                                      |
| `JWT_SECRET`            |  Sim   | `openssl rand -base64 48`              | Segredo do JWT (mínimo 32 caracteres; o valor de exemplo `replace-with...` é recusado em produção). |
| `WEB_ORIGIN`            |  Sim   | `https://vitals.seudominio.com`        | Origem exata do web (CORS com credenciais). Sem barra final.                                        |
| `NEXT_PUBLIC_API_URL`   |  Sim   | `https://api-vitals.seudominio.com`    | URL pública da API vista pelo navegador. **Embutida no build** do web.                              |
| `SEED_ADMIN_NAME`       |  Sim   | `Admin`                                | Nome do administrador inicial.                                                                      |
| `SEED_ADMIN_EMAIL`      |  Sim   | `voce@seudominio.com`                  | E-mail do administrador inicial.                                                                    |
| `SEED_ADMIN_PASSWORD`   |  Sim   | (senha forte)                          | Senha do administrador inicial (só usada se o usuário ainda não existir).                           |
| `GOOGLE_PSI_API_KEY`    |  Não   | `AIza...`                              | Sem chave, a Google aplica uma cota compartilhada muito pequena (erros 429).                        |
| `PSI_MAX_CONCURRENCY`   |  Não   | `2` (1 a 10)                           | Execuções PSI simultâneas.                                                                          |
| `PSI_REQUEST_TIMEOUT_MS`|  Não   | `60000`                                | Timeout por chamada ao PSI.                                                                         |
| `TRUST_PROXY`           |  Não   | `true`                                 | Já `true` no compose (atrás do Traefik). Necessário para o rate limit do login ver o IP real.       |
| `COOKIE_DOMAIN`         |  Não   | vazio, ou `.seudominio.com`            | Domínio do cookie de sessão (veja Troubleshooting).                            |
| `MCP_ALLOWED_ORIGINS`   |  Não   | vazio                                  | Lista (vírgula) de Origins de **navegador** aceitas em `/mcp`. Vazio = só clientes sem `Origin`.    |

> **Aviso: senha do Postgres.** O compose monta `DATABASE_URL` a partir de `POSTGRES_*`, inserindo
> `POSTGRES_PASSWORD` **sem escapar** na URL. Use apenas letras e números (ex.: `openssl rand -hex 24`).
> Caracteres como `@ : / ? # %` quebram a conexão (erro `P1001`/URL inválida).
>
> `PSI_API_BASE_URL` **não** deve ser definida em produção (a API recusa subir com ela).
> `NEXT_PUBLIC_API_URL` é embutida no JavaScript do web durante o build: ao mudá-la, faça novo deploy
> (rebuild) do serviço.

## 3. Domínios e TLS

Aba **Domains** do serviço Compose, adicione dois domínios:

| Host                          | Serviço | Porta  | HTTPS                          |
| :---------------------------- | :------ | :----- | :----------------------------- |
| `vitals.seudominio.com`       | `web`   | `3000` | Ligado, certificado Let's Encrypt |
| `api-vitals.seudominio.com`   | `api`   | `3333` | Ligado, certificado Let's Encrypt |

O mesmo host da API atende `/mcp` (integração MCP: [mcp-integration.md](./mcp-integration.md)) e
`/health`. Não publique a porta 5432 em lugar nenhum: o Postgres só é acessado pela rede interna.

## 4. Primeiro deploy

Clique em **Deploy**. O build das imagens baixa dependências e o **schema-engine do Prisma** (necessário
para as migrations) durante o build, não a cada start. Ao iniciar, o entrypoint da API
(`docker/api-entrypoint.sh`) executa, nesta ordem, parando no primeiro erro:

1. `prisma migrate deploy`: aplica as migrations em `apps/api/prisma/migrations`;
2. seed **idempotente** do administrador (`node dist-seed/prisma/seed.js`): cria o usuário
   `SEED_ADMIN_EMAIL` só se não existir, nunca sobrescreve;
3. `node dist/server.js`: sobe a API, com o scheduler de crons e o endpoint `/mcp`.

A API só fica `healthy` depois disso, e o `web` só inicia quando a API está `healthy`.

Para rodar manualmente (terminal do container `api`, aba **Advanced → Terminal** ou `docker exec`):

```bash
prisma migrate deploy              # migrations
node dist-seed/prisma/seed.js      # seed idempotente
```

## 5. Verificação de saúde

```bash
curl -fsS https://api-vitals.seudominio.com/health        # {"status":"ok"} (503 se o banco estiver fora)
curl -fsSI https://vitals.seudominio.com/login            # HTTP 200
```

- `postgres`: `pg_isready`; `api`: `GET /health` (executa `SELECT 1` no banco); `web`: `GET /login`.
- Estado e logs dos containers na aba **Monitoring/Logs** do Dokploy.
- Teste final: entre em `https://vitals.seudominio.com` com `SEED_ADMIN_EMAIL`/`SEED_ADMIN_PASSWORD`,
  crie um projeto e um item, e rode uma coleta manual.

## Réplica única (obrigatória)

O `api` está com `deploy.replicas: 1` e **não deve ser escalado**. Os agendamentos (`node-cron`) rodam
dentro de cada processo da API: com 2 ou mais réplicas, **cada job agendado do PageSpeed rodaria em duplicidade**
(custo de cota e métricas duplicadas). Não use "Scale" no Dokploy para este serviço. Escalar o `web` é seguro.

## Atualização e rollback

- **Atualizar**: faça push no branch configurado e clique em **Deploy** (ou ative *Autodeploy* via webhook).
  As migrations rodam no start da API. O banco fica no volume `postgres_data` e sobrevive a redeploys.
- **Rollback**: use **Rollback/Deployments** do Dokploy, ou faça `git revert` e novo deploy. Atenção: migrations
  são apenas "para frente"; se uma versão aplicou uma migration, voltar o código não desfaz o schema.
  Faça um backup antes de atualizar versões com migrations novas.

## Backup do Postgres

```bash
# Backup (no servidor; ajuste o nome do container com `docker ps | grep postgres`)
docker exec -t <container-postgres> pg_dump -U vitalspulse -d vitalspulse -Fc > vitalspulse_$(date +%F).dump

# Restore em um banco vazio
docker exec -i <container-postgres> pg_restore -U vitalspulse -d vitalspulse --clean --if-exists < vitalspulse_2026-01-01.dump
```

Agende o `pg_dump` (cron do servidor ou *Schedules* do Dokploy) e copie os arquivos para fora do servidor.

## Troubleshooting

| Sintoma | Causa provável | O que fazer |
| :------ | :------------- | :---------- |
| Container `api` reinicia com `P1001` (`Can't reach database server`) | Postgres ainda inicializando, `POSTGRES_PASSWORD` com caracteres não URL-safe, ou usuário/senha mudados depois da criação do volume | Confira os logs do `postgres`; use senha hex; lembre que o Postgres só aplica `POSTGRES_PASSWORD` na **primeira** criação do volume |
| Falha com `Invalid environment: ...` | Variável inválida (ex.: `JWT_SECRET` curto, `WEB_ORIGIN` sem `https://`, `PSI_API_BASE_URL` definida) | Corrija na aba Environment e faça redeploy |
| Login "funciona" mas as telas dão `401` | Cookie de sessão não está sendo enviado: `WEB_ORIGIN` diferente da origem real do web, HTTPS desligado (o cookie é `Secure`), ou `COOKIE_DOMAIN` incorreto | Web e API devem ser **subdomínios do mesmo site** (`vitals.` e `api-vitals.` do mesmo domínio): o cookie é `SameSite=Lax` e não é enviado entre sites diferentes. Defina `COOKIE_DOMAIN=.seudominio.com` se quiser compartilhar entre subdomínios e confira que ambos usam HTTPS |
| Erro de CORS no navegador | `WEB_ORIGIN` não bate exatamente com a origem (esquema, host, porta, sem barra final) | Ajuste `WEB_ORIGIN` e redeploy da API |
| Muitos `429` ao coletar | Cota PSI esgotada (sem `GOOGLE_PSI_API_KEY`, ou concorrência alta) | Configure a chave ([guia](./google-pagespeed-setup.md)) e/ou reduza `PSI_MAX_CONCURRENCY` |
| Cliente MCP recebe `403` | Requisição com cabeçalho `Origin` fora de `MCP_ALLOWED_ORIGINS` (clientes de navegador) | Adicione a origem em `MCP_ALLOWED_ORIGINS`; clientes CLI/desktop sem `Origin` não precisam. Veja [mcp-integration.md](./mcp-integration.md) |
| Rate limit do login atinge todos os usuários | `TRUST_PROXY` falso: a API vê o IP do Traefik | Mantenha `TRUST_PROXY=true` |
| Web chama a URL errada da API | `NEXT_PUBLIC_API_URL` é fixada no build | Corrija a variável e faça redeploy (rebuild) |
| Crons rodando em duplicidade | `api` com mais de uma réplica | Volte para 1 réplica |

## Referências

- [Configuração do Google PageSpeed](./google-pagespeed-setup.md)
- [Integração MCP](./mcp-integration.md)
- Teste local com Docker: `docker compose --profile full up --build` (Postgres + API + Web em `localhost:3000`/`3333`).

## Notas técnicas das imagens

- **API** (`node:22-slim`): build multi-stage; `pnpm deploy --prod` gera um `node_modules` só de produção.
  O cliente Prisma é versionado (`src/generated/prisma`, WASM query compiler), então **não há `prisma generate`
  nem query engine**. Só o `prisma migrate deploy` precisa do *schema-engine*
  (`debian-openssl-3.0.x`, com `openssl` instalado na imagem), baixado no **build** (`prisma --version`); o build
  falha se o binário não existir. Roda como usuário `node`, com `tini` como PID 1 e `HEALTHCHECK` em `/health`.
- **Web** (`node:22-slim`): Next.js `standalone` (servidor em `apps/web/server.js`), usuário `node`,
  `HOSTNAME=0.0.0.0`, `PORT=3000`, `HEALTHCHECK` em `/login`.
