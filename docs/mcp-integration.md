# Integração MCP (Model Context Protocol)

O VitalsPulse expõe um **servidor MCP remoto** para que clientes de IA (Cursor, Claude Desktop,
Windsurf, Antigravity e qualquer cliente compatível com **Streamable HTTP**) consultem as métricas
históricas do PageSpeed/Lighthouse e dos Core Web Vitals de **um projeto**.

## O que você precisa

| Item | Valor |
| :--- | :--- |
| **URL do endpoint** | `https://api-vitals.seudominio.com/mcp` (troque pelo domínio da sua API) |
| **Header de autenticação** | `Authorization: Bearer <token>` |
| **Nome do projeto** | O nome (ou slug) exibido na sidebar, ex.: `Loja Virtual` / `loja-virtual` |

- O token é criado por um **ADMIN** em **Tokens MCP** (`/tokens`) e aparece em texto claro **apenas
  uma vez** (formato `vps_live_...`). Guarde-o em um gerenciador de segredos ou variável de ambiente.
- Cada token dá acesso **somente ao projeto vinculado**. Informar o nome do projeto é opcional, mas
  recomendado: se você passar `projectName`/`projectSlug` de outro projeto, a tool responde com erro
  de permissão (veja [Solução de problemas](#solução-de-problemas)).
- Transporte: **Streamable HTTP sem sessão (stateless)**, apenas `POST /mcp`. `GET`/`DELETE /mcp`
  respondem `405` (comportamento esperado; os clientes seguem normalmente).

> Nos exemplos abaixo, o token fica na variável de ambiente `VITALS_TOKEN`. Evite colar o token em
> arquivos versionados no Git.

## Cursor

Arquivo `~/.cursor/mcp.json` (global) ou `.cursor/mcp.json` (somente no projeto aberto):

```json
{
  "mcpServers": {
    "vitalspulse": {
      "url": "https://api-vitals.seudominio.com/mcp",
      "headers": {
        "Authorization": "Bearer ${env:VITALS_TOKEN}"
      }
    }
  }
}
```

Depois de salvar, abra **Settings > MCP** (ou **Tools & Integrations**) e confirme que o servidor
`vitalspulse` aparece com as 4 tools.

> **Não verificado nesta revisão:** a interpolação `${env:VITALS_TOKEN}` e os caminhos acima
> seguem a documentação do Cursor conhecida até a escrita deste guia (a página oficial não pôde ser
> consultada). Se a sua versão não interpolar variáveis, coloque o valor diretamente
> (`"Bearer vps_live_..."`) em um `mcp.json` **global** (fora de repositórios).

## Claude Desktop

O Claude Desktop conecta servidores locais (stdio); para um servidor remoto com header próprio use a
ponte [`mcp-remote`](https://www.npmjs.com/package/mcp-remote) (requer Node.js 18+ instalado).

Arquivo de configuração (**Settings > Developer > Edit Config**):

- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
- Windows: `%APPDATA%\Claude\claude_desktop_config.json`

```json
{
  "mcpServers": {
    "vitalspulse": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://api-vitals.seudominio.com/mcp",
        "--header",
        "Authorization: Bearer ${VITALS_TOKEN}"
      ],
      "env": {
        "VITALS_TOKEN": "vps_live_seu_token_aqui"
      }
    }
  }
}
```

O `mcp-remote` substitui `${VITALS_TOKEN}` pelo valor definido em `env`. Reinicie o Claude Desktop
após salvar.

> **Não verificado nesta revisão:** em algumas versões do Windows argumentos com espaço são
> quebrados pelo cliente. Se o header não chegar (erro `401`), use a variante sem espaços indicada no
> README do `mcp-remote`: `"Authorization:${AUTH_HEADER}"` com `"env": { "AUTH_HEADER": "Bearer vps_live_..." }`.

## Windsurf

Arquivo `mcp_config.json` (abra pelo painel **Cascade > MCP Servers > Manage/View raw config**).
Nas versões atuais ele fica em `~/.config/devin/mcp_config.json` (macOS/Linux) ou
`%AppData%/devin/mcp_config.json` (Windows); versões mais antigas usam
`~/.codeium/windsurf/mcp_config.json`.

```json
{
  "mcpServers": {
    "vitalspulse": {
      "serverUrl": "https://api-vitals.seudominio.com/mcp",
      "headers": {
        "Authorization": "Bearer ${env:VITALS_TOKEN}"
      }
    }
  }
}
```

Servidores remotos aceitam `serverUrl` (ou `url`); `${env:NOME}` é interpolado em `headers`.

## Antigravity

Arquivo `mcp_config.json` (abra por **… > MCP Servers > Manage MCP Servers > View raw config** na
IDE, ou **Customizations > Installed > MCP Servers > Copy Config File Path** no app). Conforme a
documentação do Antigravity, o arquivo global fica em `~/.gemini/config/mcp_config.json` e o de
workspace em `<workspace>/.agents/mcp_config.json`.

```json
{
  "mcpServers": {
    "vitalspulse": {
      "serverUrl": "https://api-vitals.seudominio.com/mcp",
      "headers": {
        "Authorization": "Bearer vps_live_seu_token_aqui"
      }
    }
  }
}
```

O Antigravity exige servidores remotos em **Streamable HTTP** (o caso do VitalsPulse).

> **Não verificado nesta revisão:** suporte a interpolação de variáveis de ambiente nos headers do
> Antigravity — por isso o exemplo usa o valor direto. Mantenha esse arquivo fora do Git.

## Tools disponíveis

Todas são somente leitura e aceitam `projectName` **ou** `projectSlug` opcionais (validados contra o
projeto do token, por slug exato ou nome normalizado — sem diferenciar maiúsculas, acentos e espaços
extras). Períodos: `7d`, `30d` (padrão), `90d`, `180d`, `365d` ou `custom` com `startDate`/`endDate`
(`YYYY-MM-DD`, fuso `America/Sao_Paulo`).

| Tool | Argumentos principais | Retorno |
| :--- | :--- | :--- |
| `get_project_summary` | `period`, `startDate`, `endDate`, `strategy` (`mobile` \| `desktop` \| `all`, padrão `all`) | `byStrategy.mobile` / `byStrategy.desktop`, cada um com `runsCount`, `lab` (`current`, `previous`, `delta`), `field` (`current` com `scope`, `previous`, `delta`, `runsCount`), `coreWebVitals` com status (`good` / `needs-improvement` / `poor`) e `byItem`; mais a contagem de itens |
| `list_project_items` | — | URLs com id, ativo/pausado, cron, resumo do agendamento, fuso, próxima execução, último status (`QUEUED` = na fila) e último resultado por estratégia, com `scores`, `lab`, `field` (com `scope`) e `samples` (`{ count, min, max }`) |
| `get_item_history_and_diagnostics` | `itemId` **ou** `url`, `period`, `strategy` | Série cronológica (até as 200 execuções mais recentes do período), cada uma com `scores`, `lab`, `field` (com `scope`), `samples` (`{ count, min, max }`), `scheduledFor` e `lighthouseVersion`; e oportunidades do Lighthouse da última execução com sucesso de cada estratégia |
| `compare_strategies_or_periods` | `mode: "strategies"` + `itemId`/`url` + `period`; ou `mode: "periods"` + `baseline`/`current` (`{ startDate, endDate }`) + `itemId`/`url` opcional + `strategy` | Mobile x Desktop por métrica (`kind: "lab"` ou `"field"`); ou, por estratégia em `byStrategy`, baseline x atual com `delta`, `regressions` e `regressedWebVitals` (LCP, INP, CLS, FCP, TTFB, só dados de campo) |

**Laboratório e campo sempre separados.** `lab` são as métricas do Lighthouse (notas, LCP, TBT, CLS, FCP,
Speed Index) da execução mediana de cada coleta. `field` são os dados de usuários reais do CrUX (28 dias):
`scope: "URL"` quando a própria página tem dados, `scope: "ORIGIN"` quando são do site inteiro; as médias
nunca misturam os dois escopos, e valores de escopos diferentes não são comparados (`delta: null`).
`strategy: "all"` devolve Mobile e Desktop separados, nunca uma média dos dois.

Limites usados no status dos Core Web Vitals (dados de campo): LCP ≤ 2500 ms (bom) / ≤ 4000 ms (precisa
melhorar); INP ≤ 200 / ≤ 500 ms; CLS ≤ 0,1 / ≤ 0,25; FCP ≤ 1800 / ≤ 3000 ms; TTFB ≤ 800 / ≤ 1800 ms.
Métricas sem dados voltam como `null` (nada é estimado; um Core Web Vital sem dado de campo nunca é
preenchido com o valor de laboratório).

> **Formato novo.** Até esta versão o resumo trazia `current`/`previous`/`delta` no topo, com Mobile e
> Desktop na mesma média e INP/TTFB misturados ao laboratório. Agentes ou scripts que liam essas chaves
> devem passar a ler `byStrategy.<estratégia>.lab` e `.field`.

O servidor também envia **instruções** na inicialização orientando o agente a começar por
`get_project_summary` ou `list_project_items` e a nunca inventar valores. Cada chamada de tool é
registrada em **Usos** (`usage_logs`, origem `MCP_TOOL`), inclusive as recusadas por permissão
(`403`) ou item inexistente (`404`). Chamadas com argumentos inválidos (rejeitados pela validação do
schema antes de a tool executar, ex.: `Informe itemId ou url`) voltam como erro da tool, mas **não**
são contabilizadas em `usage_logs`. O endpoint aceita até **120 requisições por minuto por IP**
(acima disso responde `429`).

## Prompt inicial sugerido

Copie e cole no chat do seu cliente de IA (também disponível no botão **Copiar Prompt** da tela de
Tokens MCP):

> Analise a performance do projeto **[Nome do Projeto]** nos últimos **[30 dias]** usando as
> ferramentas do VitalsPulse. Liste primeiro a média global de Mobile e Desktop, destaque as URLs com
> pior Performance ou Core Web Vitals fora do padrão recomendado (LCP > 2.5s, INP > 200ms, CLS > 0.1)
> e sugira um plano de ação priorizado com base nos diagnósticos do Lighthouse.

## Testando com curl

```bash
curl -sS https://api-vitals.seudominio.com/mcp \
  -H "Authorization: Bearer $VITALS_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"curl","version":"0"}}}'
```

A resposta (JSON ou evento SSE `data: {...}`) deve conter `"serverInfo":{"name":"VitalsPulse",...}`.

## Solução de problemas

| Sintoma | Causa | Como resolver |
| :--- | :--- | :--- |
| HTTP `401` `{"error":"Token inválido"}` (header `WWW-Authenticate: Bearer`). No cliente pode aparecer como falha de OAuth: tentativa de descoberta em `/.well-known/oauth-protected-resource` ou `/.well-known/oauth-authorization-server` com `404`, ou pedido de login no navegador | Header ausente ou sem o prefixo `Bearer `, token digitado errado, **revogado** ou **expirado**. Ao receber `401` + `WWW-Authenticate: Bearer`, vários clientes (e o `mcp-remote`) assumem que o servidor usa OAuth e tentam descobri-lo; o VitalsPulse não tem OAuth, daí os `404` | Confira o header exato `Authorization: Bearer vps_live_...` (e que a variável de ambiente foi de fato interpolada); verifique o status do token em **Tokens MCP** e gere um novo se necessário. Não configure OAuth no cliente |
| HTTP `429` | Mais de 120 requisições por minuto do mesmo IP | Aguarde um minuto; evite loops de chamadas automáticas |
| HTTP `403` `{"error":"Origin não permitida"}` | O cliente envia o header `Origin` (ex.: ferramenta rodando no navegador, como o MCP Inspector) e ele não está na allowlist | Adicione a origem exata (ex.: `http://localhost:6274`) em `MCP_ALLOWED_ORIGINS` no `.env` da API (lista separada por vírgulas) e reinicie. Clientes CLI/desktop sem `Origin` não são afetados |
| Tool retorna erro `Este token só tem acesso ao projeto '<nome>' (<slug>).` | `projectName`/`projectSlug` informado não corresponde ao projeto do token | Use o nome/slug indicado na mensagem ou crie um token para o outro projeto |
| Tool retorna `Item não encontrado neste projeto.` | `itemId`/`url` não pertence ao projeto do token | Chame `list_project_items` para obter os ids/URLs válidos |
| HTTP `405` em `GET /mcp` nos logs | O servidor é stateless e não abre stream SSE por `GET` | Esperado; nenhuma ação necessária |
| Ferramentas não aparecem / timeout atrás de proxy | Proxy reverso bufferizando respostas `text/event-stream` | Desative buffering para `/mcp` no proxy (Traefik/Dokploy não bufferiza por padrão) |
