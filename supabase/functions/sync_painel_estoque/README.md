# sync_painel_estoque

Edge Function que sincroniza o **Painel de Estoque** (`estoque.cobeb.com.br`) para as
tabelas `pe_*` do Ciclo (script SQL `131`). Roda 1x/dia (agendamento no `132`).

## O que faz
1. Loga no Painel (`POST /api/auth/token`) com a **conta de serviço**.
2. Lê a data do último upload (`/api/data/last-upload`) → `data_ref`.
3. Baixa os exports Excel: `estoque`, `politica`, `objetivos`, `stockout`.
4. Normaliza, resolve `revenda → unidade_id`, **regrava** (replace total) em
   `pe_estoque`, `pe_politica`, `pe_objetivo`, `pe_stockout`.

A resposta JSON traz `counts` por tabela e `revendas_sem_unidade` (se alguma revenda
do Painel não casou com uma unidade do Ciclo — corrigir o nome da unidade ou o resolver).

## Secrets (antes do deploy)
```bash
supabase secrets set PAINEL_BASE_URL=https://estoque.cobeb.com.br
supabase secrets set PAINEL_USER=<email-da-conta-de-servico>
supabase secrets set PAINEL_PASS=<senha-da-conta-de-servico>
supabase secrets set SYNC_SECRET=<string-aleatoria-forte>
# SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY são injetados automaticamente
```
> ⚠ Use uma **conta de serviço** só-leitura no Painel, não a credencial pessoal.
> Depois, apagar a senha em claro de `C:\Users\victo\Desktop\Crip.txt`.

## Quem pode chamar
Dois caminhos (a função checa sozinha — ver `autorizar()`):
1. **Cron** (script `132`): header `x-sync-secret` == `SYNC_SECRET`.
2. **Botão do app** ("Buscar estoque atual" na aba Sugestão de Puxada): usuário
   autenticado com `profiles.perfil = 'admin'` (ou `acesso_total`). O
   `supabase.functions.invoke` manda o JWT do usuário; a função valida e confere o perfil.

A função responde CORS (preflight `OPTIONS`) porque o botão a chama do browser.

> ⚠ Mantenha **`verify_jwt` DESLIGADO** nesta função. O cron chama sem JWT (só o
> `x-sync-secret`); com `verify_jwt` ligado o gateway barraria o cron antes de rodar.
> A autorização é feita **dentro** da função, cobrindo os dois casos.

## Deploy
```bash
supabase functions deploy sync_painel_estoque --no-verify-jwt
```
Necessário **redeployar** após esta mudança (CORS + acesso admin) — senão o botão
do app recebe 401/erro de CORS.

## Testar manualmente
```bash
curl -X POST "https://<PROJECT_REF>.functions.supabase.co/sync_painel_estoque" \
  -H "x-sync-secret: <SYNC_SECRET>"
```

## Agendar
Rodar o `sql/132_cron_sync_painel_estoque.sql` (pg_cron + pg_net), trocando
`<PROJECT_REF>` e `<SYNC_SECRET>`.
