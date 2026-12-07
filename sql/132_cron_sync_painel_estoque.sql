-- ================================================================
-- COBEB CICLO DE CARRETAS
-- Script: 132 — Agendamento do sync do Painel de Estoque (pg_cron)
-- Executar no Supabase Studio > SQL Editor
--
-- Agenda a Edge Function sync_painel_estoque para rodar 1x/dia e regravar as
-- tabelas pe_* (ver 131). Depende das extensões pg_cron e pg_net (Supabase →
-- Database → Extensions: habilitar as duas).
--
-- Project-ref já preenchido (dbklyyyqyhzzcmhtzumn). SUBSTITUA antes de rodar:
--   <SYNC_SECRET>  = o mesmo valor do secret SYNC_SECRET da Edge Function
--
-- Horário: 10:45 UTC = 07:45 BRT. O Painel atualiza de manhã (x-last-updated
-- ~10:30 UTC medido), então 10:45 UTC pega o dado do dia JÁ ANTES da marcação
-- (que começa 08:00 BRT). Antes era 11:00 UTC (08:00 BRT) — colava no início da
-- marcação e, se o Painel atrasava, o dia rodava com estoque velho. Para os dias
-- em que o Painel atrasa mesmo assim, há o botão "Buscar estoque atual" na aba
-- Sugestão de Puxada (dispara a Edge Function sob demanda).
-- ================================================================

-- CREATE EXTENSION IF NOT EXISTS pg_cron;
-- CREATE EXTENSION IF NOT EXISTS pg_net;

-- Remove agendamento anterior (idempotente)
SELECT cron.unschedule('sync_painel_estoque')
WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'sync_painel_estoque');

SELECT cron.schedule(
  'sync_painel_estoque',
  '45 10 * * *',
  $$
    SELECT net.http_post(
      url     := 'https://dbklyyyqyhzzcmhtzumn.functions.supabase.co/sync_painel_estoque',
      headers := jsonb_build_object(
                   'Content-Type', 'application/json',
                   'x-sync-secret', '<SYNC_SECRET>'),
      body    := '{}'::jsonb,
      timeout_milliseconds := 120000
    );
  $$
);

-- Conferir:  SELECT jobname, schedule, active FROM cron.job;
-- Rodar já:  SELECT net.http_post(url:='https://dbklyyyqyhzzcmhtzumn.functions.supabase.co/sync_painel_estoque',
--              headers:=jsonb_build_object('x-sync-secret','<SYNC_SECRET>'), body:='{}'::jsonb);
-- FIM 132
