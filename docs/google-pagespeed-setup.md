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
PSI_MAX_CONCURRENCY=2        # chamadas simultâneas ao Google (padrão 2)
PSI_REQUEST_TIMEOUT_MS=60000 # timeout por tentativa (padrão 60000)
```

Reinicie a API. Sem a chave a API ainda tenta a chamada, mas usa uma cota compartilhada muito baixa e
registra um aviso no log; espere erros `429` com frequência.

## 6. Cotas e limites

- Cota gratuita padrão por chave: **25.000 requisições/dia**, além de limites por minuto (e por 100 segundos).
- Cada tentativa HTTP (inclusive retentativas após `429`/`5xx`) consome cota e gera uma linha em
  `usage_logs`, visível na tela **Uso & Cotas** do VitalsPulse.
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
- Fila simples em memória limitando chamadas simultâneas (`PSI_MAX_CONCURRENCY`).
- Proteção anti-SSRF: URLs `localhost`, `*.local`, `*.internal` ou que apontem (literalmente ou via DNS)
  para IPs privados/loopback/link-local são rejeitadas com `400` antes de qualquer chamada externa.
- Só as métricas normalizadas e as 10 principais oportunidades são gravadas; o JSON bruto do Google é descartado.

## 8. Mock local do PSI (apenas desenvolvimento/smoke)

Para testar sem acesso ao Google, defina `PSI_API_BASE_URL` (URL http/https) apontando para um servidor local
que responda no formato do PSI, por exemplo `node apps/web/scripts/psi-mock.mjs` com
`PSI_API_BASE_URL=http://localhost:4010/psi`. Regras de segurança:

- Com o override ativo, a `GOOGLE_PSI_API_KEY` **nunca** é enviada ao endpoint substituto.
- Em `NODE_ENV=production` a API recusa iniciar se `PSI_API_BASE_URL` estiver definida.
- Deixe a variável vazia/ausente em qualquer ambiente real.

## 9. Troubleshooting

| Sintoma | Causa provável | O que fazer |
| --- | --- | --- |
| `HTTP 429` / `RESOURCE_EXHAUSTED` | Cota por minuto ou diária esgotada; chave ausente (cota compartilhada) | Configure `GOOGLE_PSI_API_KEY`, reduza `PSI_MAX_CONCURRENCY`, espaçe os crons ou peça aumento de cota |
| `HTTP 403` "API key not valid" / "API has not been used" | Chave errada, API não ativada no projeto, ou restrição de API/IP bloqueando | Confirme a ativação da PageSpeed Insights API, a restrição de API e o IP de saída do servidor |
| `HTTP 400` do Google | URL inválida ou inacessível pelo Google | Verifique se a página é pública e responde 200 |
| `HTTP 500`/`503` | Instabilidade do Google ou da página medida | O cliente já repete; se persistir, tente mais tarde |
| `Timeout ao consultar...` | Análise lenta (15–40 s é normal) | Aumente `PSI_REQUEST_TIMEOUT_MS` |
| `400` "URL aponta para um endereço privado" | Proteção anti-SSRF | Use uma URL pública |
