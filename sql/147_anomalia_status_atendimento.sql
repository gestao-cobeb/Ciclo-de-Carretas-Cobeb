-- ================================================================
-- COBEB CICLO DE CARRETAS
-- Script: 147 — Anomalias: fluxo Pendente → Atendida (concluída)
-- Executar no Supabase Studio > SQL Editor
--
-- O que faz:
--  1. Colunas de status/atendimento (toda anomalia nasce 'pendente';
--     as existentes também viram 'pendente' pelo DEFAULT no backfill).
--  2. UPDATE liberado para QUALQUER admin (quem vê a guia pode concluir).
--  3. DELETE restrito a admin TOTAL (apagar de vez). Reafirma a política
--     — se o 017 nunca tiver sido aplicado aqui, isto corrige o delete
--     que falhava calado (RLS negando = 0 linhas, sem erro).
-- ================================================================

ALTER TABLE public.anomalias
  ADD COLUMN IF NOT EXISTS status             TEXT        NOT NULL DEFAULT 'pendente',
  ADD COLUMN IF NOT EXISTS motivo_atendimento TEXT,
  ADD COLUMN IF NOT EXISTS atendido_por       UUID        REFERENCES public.profiles(id),
  ADD COLUMN IF NOT EXISTS atendido_em        TIMESTAMPTZ;

-- Garante domínio do status (pendente | concluido)
ALTER TABLE public.anomalias DROP CONSTRAINT IF EXISTS anomalias_status_chk;
ALTER TABLE public.anomalias
  ADD CONSTRAINT anomalias_status_chk CHECK (status IN ('pendente', 'concluido'));

CREATE INDEX IF NOT EXISTS idx_anomalias_status ON public.anomalias(status);

-- UPDATE: qualquer admin pode concluir/alterar (quem tem acesso à guia)
DROP POLICY IF EXISTS "admins atualizam anomalias" ON public.anomalias;
CREATE POLICY "admins atualizam anomalias"
  ON public.anomalias FOR UPDATE TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- DELETE: só admin TOTAL apaga de vez
DROP POLICY IF EXISTS "admins excluem anomalias" ON public.anomalias;
CREATE POLICY "admins excluem anomalias"
  ON public.anomalias FOR DELETE TO authenticated
  USING (public.is_admin_total());
