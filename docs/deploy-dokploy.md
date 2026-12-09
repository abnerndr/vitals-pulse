# Deploy no Dokploy

Guia para publicar o VitalsPulse (Postgres + Redis + API Fastify + Web Next.js) em um servidor com
[Dokploy](https://dokploy.com), usando o `docker-compose.dokploy.yml` na raiz do repositório.

## Visão geral

| Serviço    | Imagem / build            | Porta | Exposição                                                       |
| :--------- | :------------------------ | :---- | :-------------------------------------------------------------- |
| `postgres` | `postgres:16-alpine`      | 5432  | **Somente rede interna** (nenhuma porta publicada)              |
| `redis`    | `redis:7-alpine`          | 6379  | **Somente rede interna** (nenhuma porta publicada), com senha   |
| `api`      | `apps/api/Dockerfile`     | 3333  | `https://api-vitals.seudominio.com` (inclui `/mcp` e `/health`) |
| `web`      | `apps/web/Dockerfile`     | 3000  | `https://vitals.seudominio.com`                                 |

- Rede `internal`: `postgres`, `redis`, `api` e `web`. Rede externa `dokploy-network` (já existe no
  Dokploy): apenas `api` e `web`, para o Traefik rotear os domínios.
- O **web** fala com a **API pelo navegador** (Axios com cookie), então a API precisa de domínio
  público. `API_INTERNAL_URL` está reservada e **não é usada** pelo código atual; não configure.
- Os crons (node-cron) rodam **dentro do processo da API** e só enfileiram as coletas. Uma fila
  durável no Redis (BullMQ) executa as coletas, também dentro do processo da API, com no máximo 1
  coleta por site por vez (veja [Réplica única](#réplica-única)).
- O Redis grava em disco (AOF, volume `redis_data`): coletas na fila sobrevivem a redeploys.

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
| `REDIS_PASSWORD`        |  Sim   | `openssl rand -hex 24`                 | Senha do Redis da fila. **Deve ser URL-safe** (o compose monta `REDIS_URL` com ela).                |
| `JWT_SECRET`            |  Sim   | `openssl rand -base64 48`              | Segredo do JWT (mínimo 32 caracteres; o valor de exemplo `replace-with...` é recusado em produção). |
| `WEB_ORIGIN`            |  Sim   | `https://vitals.seudominio.com`        | Origem exata do web (CORS com credenciais). Sem barra final.                                        |
| `NEXT_PUBLIC_API_URL`   |  Sim   | `https://api-vitals.seudominio.com`    | URL pública da API vista pelo navegador. **Embutida no build** do web.                              |
| `SEED_ADMIN_NAME`       | 1º deploy | `Admin`                             | Nome do administrador inicial (bootstrap).                                                          |
| `SEED_ADMIN_EMAIL`      | 1º deploy | `voce@seudominio.com`                  | E-mail do administrador inicial.                                                                    |
| `SEED_ADMIN_PASSWORD`   | 1º deploy | (senha forte)                       | Senha do administrador inicial (bootstrap).                                                         |
| `GOOGLE_PSI_API_KEY`    |  Não   | `AIza...`                              | Sem chave, a Google aplica uma cota compartilhada muito pequena (erros 429).                        |
| `PSI_MAX_CONCURRENCY`   |  Não   | `4` (1 a 10)                           | Coletas simultâneas de sites diferentes. O mesmo site roda sempre 1 por vez.                        |
| `PSI_SAMPLES_PER_RUN`   |  Não   | `3` (1 a 5)                            | Execuções do PageSpeed por estratégia em cada coleta; a mediana é a gravada. Multiplica o uso de cota. |
| `PSI_REQUEST_TIMEOUT_MS`|  Não   | `60000`                                | Timeout por chamada ao PSI.                                                                         |
| `TRUST_PROXY`           |  Não   | `1`                                    | Já `1` no compose (um proxy: o Traefik). Use o número de saltos, não `true`: `true` confia em qualquer `X-Forwarded-For` e permite forjar o IP (burlando o rate limit do login). Aceita `true`, `false` ou inteiro positivo; outro valor impede a API de iniciar. |
| `COOKIE_DOMAIN`         |  Sim   | `.seudominio.com`                      | Domínio pai de web e API (veja o aviso abaixo).                                                     |
| `MCP_ALLOWED_ORIGINS`   |  Não   | vazio                                  | Lista (vírgula) de Origins de **navegador** aceitas em `/mcp`. Vazio = só clientes sem `Origin`.    |

> **Aviso: `COOKIE_DOMAIN` é obrigatório** na topologia documentada (web em `vitals.seudominio.com`, API em
> `api-vitals.seudominio.com`). A API grava o cookie de sessão `vp_session`; sem `COOKIE_DOMAIN` ele fica
> restrito ao host da API (host-only) e o `proxy.ts` do web, que só verifica a presença do cookie, nunca o
> enxerga: o login conclui, mas o usuário é redirecionado de volta para `/login`. Use o domínio pai comum aos
> dois hosts, com ponto inicial (`.seudominio.com`). Em desenvolvimento local (`localhost`) deixe vazio.
>
> **Admin inicial (`SEED_ADMIN_*`)**: servem só para o bootstrap. O seed cria o administrador **apenas se
> não existir nenhum ADMIN ativo** no banco; depois do primeiro boot você pode alterar ou remover essas
> variáveis (o seed passa a ignorá-las). Se o banco estiver sem admin e as variáveis faltarem, o start falha
> com mensagem clara.
>
> **Aviso: senhas do Postgres e do Redis.** O compose monta `DATABASE_URL` a partir de `POSTGRES_*` e
> `REDIS_URL` a partir de `REDIS_PASSWORD`, inserindo as senhas **sem escapar** na URL. Use apenas letras e
> números (ex.: `openssl rand -hex 24`). Caracteres como `@ : / ? # %` quebram a conexão (erro
> `P1013`/URL inválida no Postgres; falha de autenticação no Redis).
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
2. seed **idempotente** do administrador (`node dist-seed/prisma/seed.js`): só cria o usuário
   `SEED_ADMIN_EMAIL` se não houver nenhum ADMIN ativo; nunca sobrescreve usuários;
3. `node dist/server.js`: sobe a API, com o scheduler de crons e o endpoint `/mcp`.

A API só fica `healthy` depois disso, e o `web` só inicia quando a API está `healthy`.

Para rodar manualmente (terminal do container `api`, aba **Advanced → Terminal** ou `docker exec`):

```bash
prisma migrate deploy              # migrations
node dist-seed/prisma/seed.js      # seed idempotente
```

## 5. Verificação de saúde

```bash
curl -fsS https://api-vitals.seudominio.com/health        # {"status":"ok","redis":"up"} (503 se o banco estiver fora)
curl -fsSI https://vitals.seudominio.com/login            # HTTP 200
```

- `postgres`: `pg_isready`; `redis`: `redis-cli ping` autenticado; `api`: `GET /health` (executa
  `SELECT 1` no banco e informa o Redis no corpo; Redis fora **não** derruba a API, só atrasa as coletas,
  que são recuperadas quando ele volta); `web`: `GET /login`.
- Estado e logs dos containers na aba **Monitoring/Logs** do Dokploy.
- Teste final: entre em `https://vitals.seudominio.com` com `SEED_ADMIN_EMAIL`/`SEED_ADMIN_PASSWORD`,
  crie um projeto e um item, e rode uma coleta manual.

## Réplica única

O `api` está com `deploy.replicas: 1`. Cada tick de cron vira um job na fila com id determinístico, então
réplicas extras não duplicariam coletas, mas cada uma rodaria o próprio relógio de cron e a própria
reconciliação sem ganho nenhum. Mantenha 1. Escalar o `web` é seguro.

## Atualização e rollback

- **Atualizar**: faça push no branch configurado e clique em **Deploy** (ou ative *Autodeploy* via webhook).
  As migrations rodam no start da API. O banco fica no volume `postgres_data` e sobrevive a redeploys.
- **Rollback**: use o rollback do Dokploy, se disponível; senão `git revert` + **Deploy**. Atenção: migrations
  são apenas "para frente"; se uma versão aplicou uma migration, voltar o código não desfaz o schema.
  Faça um backup antes de atualizar versões com migrations novas.

## Backup do Postgres

```bash
# Backup (no servidor; ache o container com `docker ps | grep postgres`).
# SEM -t: um TTY corromperia o dump binário. Usuário/banco: seus POSTGRES_USER/POSTGRES_DB
# (padrões: vitalspulse/vitalspulse).
docker exec <container-postgres> pg_dump -U vitalspulse -d vitalspulse -Fc > vitalspulse_$(date +%F).dump

# Restore: PARE o serviço api antes (Dokploy: Stop no serviço, ou `docker stop <container-api>`),
# pois --clean derruba e recria objetos; reinicie a api depois.
docker exec -i <container-postgres> pg_restore -U vitalspulse -d vitalspulse --clean --if-exists < vitalspulse_2026-01-01.dump
```

Agende o `pg_dump` (cron do servidor ou *Schedules* do Dokploy) e copie os arquivos para fora do servidor.

## Troubleshooting

| Sintoma | Causa provável | O que fazer |
| :------ | :------------- | :---------- |
| `api` reinicia com `P1001` (`Can't reach database server`) | Postgres fora do ar/ainda inicializando ou host errado | Confira os logs do `postgres` e o healthcheck |
| `api` reinicia com `P1000` (`Authentication failed`) ou `P1013` (URL inválida) | Senha com caracteres não URL-safe (`P1013`) ou senha diferente da gravada no volume (`P1000`): o Postgres só aplica `POSTGRES_PASSWORD` na **primeira** criação do volume | Use senha hex; para trocar a senha depois, altere-a no banco (`ALTER USER`) ou recrie o volume (apaga dados) |
| Falha com `Invalid environment: ...` | Variável inválida (ex.: `JWT_SECRET` curto, `WEB_ORIGIN` sem `https://`, `PSI_API_BASE_URL` definida) | Corrija na aba Environment e faça redeploy |
| Login conclui mas o usuário volta para `/login` (ou telas dão `401`) | `COOKIE_DOMAIN` vazio ou que não é domínio pai dos dois hosts (cookie host-only da API não chega ao web); também: HTTPS desligado (cookie `Secure`) ou `WEB_ORIGIN` diferente da origem real | Defina `COOKIE_DOMAIN=.seudominio.com` (pai de `vitals.` e `api-vitals.`), use HTTPS nos dois e redeploy da API. Web e API devem ser subdomínios do **mesmo site** (cookie `SameSite=Lax`) |
| Erro de CORS no navegador | `WEB_ORIGIN` não bate exatamente com a origem (esquema, host, porta, sem barra final) | Ajuste `WEB_ORIGIN` e redeploy da API |
| Muitos `429` ao coletar | Cota PSI esgotada (sem `GOOGLE_PSI_API_KEY`, ou concorrência alta) | Configure a chave ([guia](./google-pagespeed-setup.md)) e/ou reduza `PSI_MAX_CONCURRENCY` |
| Cliente MCP recebe `403` | Requisição com cabeçalho `Origin` fora de `MCP_ALLOWED_ORIGINS` (clientes de navegador) | Adicione a origem em `MCP_ALLOWED_ORIGINS`; clientes CLI/desktop sem `Origin` não precisam. Veja [mcp-integration.md](./mcp-integration.md) |
| Rate limit do login atinge todos os usuários | `TRUST_PROXY` falso: a API vê o IP do Traefik | Mantenha `TRUST_PROXY=1` (um salto: o Traefik) |
| Web chama a URL errada da API | `NEXT_PUBLIC_API_URL` é fixada no build | Corrija a variável e faça redeploy (rebuild) |
| Crons rodando em duplicidade | `api` com mais de uma réplica | Volte para 1 réplica |

## Referências

- [Configuração do Google PageSpeed](./google-pagespeed-setup.md)
- [Integração MCP](./mcp-integration.md)
- Teste local com Docker: `docker compose --profile full up --build` (Postgres + API + Web em `localhost:3000`/`3333`).

## Notas técnicas das imagens

- **API** (`node:22-slim`): build multi-stage; `pnpm deploy --prod` gera um `node_modules` só de produção.
  O cliente Prisma é versionado (`src/generated/prisma`, WASM query compiler), então **não há `prisma generate`
  nem query engine** na imagem (o `generate` também precisa baixar o schema-engine): após mudar o `schema.prisma`,
  regenere (`pnpm --filter @vitalspulse/api db:generate`) e **commite o cliente**. Só o `prisma migrate deploy` precisa do *schema-engine*
  (`debian-openssl-3.0.x`, com `openssl` instalado na imagem), baixado no **build** (`prisma --version`); o build
  falha se o binário não existir. Roda como usuário `node`, com `tini` como PID 1 e `HEALTHCHECK` em `/health`.
- **Web** (`node:22-slim`): Next.js `standalone` (servidor em `apps/web/server.js`), usuário `node`,
  `HOSTNAME=0.0.0.0`, `PORT=3000`, `HEALTHCHECK` em `/login`.
