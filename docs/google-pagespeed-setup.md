# Configuração da Google PageSpeed Insights API

O VitalsPulse consulta a [PageSpeed Insights API v5](https://developers.google.com/speed/docs/insights/v5/get-started)
(`GET https://www.googleapis.com/pagespeedonline/v5/runPagespeed`) para medir Lighthouse e Core Web Vitals.
A chave fica apenas no `.env` do `apps/api` e nunca é enviada ao navegador.

## 1. Criar um projeto no Google Cloud Console

1. Acesse <https://console.cloud.google.com/> e entre com sua conta Google.
2. No seletor de projetos (barra superior), clique em **Novo projeto**.
3. Dê um nome (ex.: `vitalspulse`), escolha a organização/local e clique em **Criar**.
4. Confirme que o novo projeto está selecionado antes de continuar.

## 2. Ativar a "PageSpeed Insights API"

1. Menu **APIs e serviços > Biblioteca**.
2. Pesquise por **PageSpeed Insights API**.
3. Abra o resultado e clique em **Ativar**.

## 3. Criar a API Key

1. Menu **APIs e serviços > Credenciais**.
2. Clique em **Criar credenciais > Chave de API**.
3. Copie a chave gerada (ela só deve existir no servidor).

## 4. Restringir a chave

Em **Credenciais**, clique na chave criada e configure:

- **Restrições de API**: selecione **Restringir chave** e marque somente **PageSpeed Insights API**.
  Assim, mesmo que a chave vaze, ela não serve para outros serviços Google.
- **Restrições de aplicativo** (opcional, recomendado em produção): como as chamadas partem do servidor,
  use **Endereços IP** e informe o IP de saída do servidor/container. Não use "Referenciadores HTTP"
  (a chamada não vem de um navegador).

Salve. A propagação das restrições pode levar alguns minutos.

## 5. Configurar o `GOOGLE_PSI_API_KEY`

No `apps/api/.env` (veja `apps/api/.env.example`):

```env
GOOGLE_PSI_API_KEY=sua-chave-aqui
PSI_MAX_CONCURRENCY=4        # coletas simultâneas (sites diferentes) na fila (padrão 4)
PSI_SAMPLES_PER_RUN=3        # execuções do PageSpeed por estratégia em cada coleta (1 a 5, padrão 3)
PSI_REQUEST_TIMEOUT_MS=60000 # timeout por tentativa (padrão 60000)
```

Reinicie a API. Sem a chave a API ainda tenta a chamada, mas usa uma cota compartilhada muito baixa e
registra um aviso no log; espere erros `429` com frequência.

## 6. Cotas e limites

- Cota gratuita padrão por chave: **25.000 requisições/dia**, além de limites por minuto (e por 100 segundos).
- Cada tentativa HTTP (inclusive retentativas após `429`/`5xx`) consome cota e gera uma linha em
  `usage_logs`, visível na tela **Uso & Cotas** do VitalsPulse.
- **Consumo por coleta** = `PSI_SAMPLES_PER_RUN` × estratégias do item (1 para Mobile ou Desktop, 2 para
  ambos), mais as retentativas. Com o padrão (3 execuções) um item "Mobile e Desktop" gasta **6 requisições**
  por coleta; uma resposta repetida do cache do Google gasta mais 1. Exemplo: 20 itens com as duas
  estratégias, coletados 4 vezes por dia, consomem cerca de 20 × 6 × 4 = **480 requisições/dia**.
- O contador **"hoje"** do VitalsPulse (Uso & Cotas e dashboard) usa o dia calendário em
  `America/Sao_Paulo` (meia-noite de Brasília), enquanto a Google zera a cota diária à **meia-noite do
  fuso do Pacífico** (America/Los_Angeles). Os dois "dias" não coincidem (várias horas de diferença),
  então o contador é uma estimativa; para o valor oficial use o Console abaixo.
- Para ver o consumo real: Console > **APIs e serviços > PageSpeed Insights API > Cotas e limites do sistema**
  (ou **Métricas**).
- Para solicitar aumento: na mesma página de cotas, selecione a cota e clique em **Editar cotas** /
  **Solicitar aumento**; o Google analisa o pedido (pode exigir faturamento ativo no projeto).

## 7. Resiliência implementada

- Timeout por tentativa (`PSI_REQUEST_TIMEOUT_MS`).
- Até 3 retentativas em `429`, `5xx`, erro de rede e timeout, com backoff exponencial (2s, 4s, 8s + jitter);
  o cabeçalho `Retry-After` é respeitado quando presente. Outros `4xx` não são repetidos.
- Fila durável no Redis (BullMQ): nenhum horário de cron é perdido nem juntado; coletas que esperam
  continuam na fila após um restart. No máximo `PSI_MAX_CONCURRENCY` coletas rodam ao mesmo tempo, e
  **um mesmo site (host) é analisado uma coleta por vez**.
- Uma coleta que falha por `429`/`5xx`/rede depois das retentativas do cliente volta para a fila até mais
  2 vezes (backoff de 1 min, 2 min); as execuções já concluídas não são repetidas.
- Proteção anti-SSRF: URLs `localhost`, `*.local`, `*.internal` ou que apontem (literalmente ou via DNS)
  para IPs privados/loopback/link-local são rejeitadas com `400` antes de qualquer chamada externa.
- Só as métricas normalizadas e as 10 principais oportunidades são gravadas; o JSON bruto do Google é descartado.

## 8. Por que a nota pode diferir do PageSpeed

A nota de performance do Lighthouse varia de uma execução para outra (rede, CPU e servidor do site no
momento da análise). Para chegar perto do que você vê em pagespeed.web.dev:

- Cada coleta roda o PageSpeed `PSI_SAMPLES_PER_RUN` vezes por estratégia e guarda a execução **mediana**
  inteira (notas e métricas da mesma execução). A tela mostra a faixa entre a menor e a maior nota
  ("62 · 58–67"). Uma resposta repetida do cache do Google é descartada e pedida de novo.
- **Mobile e Desktop nunca entram na mesma média**: o filtro da visão geral é Mobile ou Desktop, como no
  PageSpeed.
- **Laboratório** (Lighthouse: LCP, TBT, CLS, FCP, Speed Index) e **campo** (CrUX, usuários reais em 28
  dias: LCP, INP, CLS, FCP, TTFB) ficam em seções separadas. O "TTFB" de campo não é o tempo de resposta
  do servidor do laboratório.
- O campo traz o escopo: **Esta URL** (dados da própria página) ou **Origem** (o site inteiro, quando a
  página não tem tráfego suficiente no CrUX). As médias nunca misturam os dois escopos.
- Uma nota isolada no PageSpeed ainda pode cair fora da faixa: ela é uma única execução. Compare com a
  faixa e com o histórico.

## 9. Mock local do PSI (apenas desenvolvimento/smoke)

Para testar sem acesso ao Google, defina `PSI_API_BASE_URL` (URL http/https) apontando para um servidor local
que responda no formato do PSI, por exemplo `node apps/web/scripts/psi-mock.mjs` com
`PSI_API_BASE_URL=http://localhost:4010/psi`. Regras de segurança:

- Com o override ativo, a `GOOGLE_PSI_API_KEY` **nunca** é enviada ao endpoint substituto.
- Em `NODE_ENV=production` a API recusa iniciar se `PSI_API_BASE_URL` estiver definida.
- Deixe a variável vazia/ausente em qualquer ambiente real.

## 10. Troubleshooting

| Sintoma | Causa provável | O que fazer |
| --- | --- | --- |
| `HTTP 429` / `RESOURCE_EXHAUSTED` | Cota por minuto ou diária esgotada; chave ausente (cota compartilhada) | Configure `GOOGLE_PSI_API_KEY`, reduza `PSI_MAX_CONCURRENCY` ou `PSI_SAMPLES_PER_RUN`, espaçe os crons ou peça aumento de cota |
| `Resposta repetida do cache do Google PageSpeed` | O Google devolveu a mesma análise duas vezes seguidas | A coleta descarta a repetida; se várias execuções falharem assim, a nota vem das que sobraram |
| Item "Na fila" por muito tempo | Outra coleta do mesmo site está rodando, ou Redis fora do ar | Veja `/health` (`redis: up`) e os logs da API; a fila retoma sozinha quando o Redis volta |
| `HTTP 403` "API key not valid" / "API has not been used" | Chave errada, API não ativada no projeto, ou restrição de API/IP bloqueando | Confirme a ativação da PageSpeed Insights API, a restrição de API e o IP de saída do servidor |
| `HTTP 400` do Google | URL inválida ou inacessível pelo Google | Verifique se a página é pública e responde 200 |
| `HTTP 500`/`503` | Instabilidade do Google ou da página medida | O cliente já repete; se persistir, tente mais tarde |
| `Timeout ao consultar...` | Análise lenta (15–40 s é normal) | Aumente `PSI_REQUEST_TIMEOUT_MS` |
| `400` "URL aponta para um endereço privado" | Proteção anti-SSRF | Use uma URL pública |
