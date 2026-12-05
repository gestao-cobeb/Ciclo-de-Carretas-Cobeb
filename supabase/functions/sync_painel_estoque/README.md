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

## Deploy
```bash
supabase functions deploy sync_painel_estoque
```
A função valida o header `x-sync-secret`, então pode manter `verify_jwt` ligado ou não —
o cron (script `132`) envia o segredo.

## Testar manualmente
```bash
curl -X POST "https://<PROJECT_REF>.functions.supabase.co/sync_painel_estoque" \
  -H "x-sync-secret: <SYNC_SECRET>"
```

## Agendar
Rodar o `sql/132_cron_sync_painel_estoque.sql` (pg_cron + pg_net), trocando
`<PROJECT_REF>` e `<SYNC_SECRET>`.
