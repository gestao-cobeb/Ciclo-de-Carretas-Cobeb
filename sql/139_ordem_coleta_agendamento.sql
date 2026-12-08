-- ================================================================
-- COBEB CICLO DE CARRETAS
-- Script: 139 — Islotes de agendamento + Ordem de Coleta por pedido
-- Executar no Supabase Studio > SQL Editor
--
-- Suporte à nova aba "Carros" (Agente de Marcação), que passa a listar os
-- PEDIDOS reais agrupados por numero_pedido, cada um com placa/motorista/horário
-- e um PDF de Ordem de Coleta.
--
-- 1) fabrica_islotes — cadastro resumido (guia Metas): por fábrica, o intervalo
--    do islote de agendamento de carregamento. Os horários são GERADOS no front
--    a partir do intervalo (60 → 00:00-01:00 … 23:00-23:59; 120 → 00:00-02:00 …
--    22:00-23:59). A fábrica é uma unidade tipo='fabrica'.
--
-- 2) ordem_coleta_agendamento — 1 linha por pedido (chave numero_pedido). Guarda
--    o que o usuário define no card: placa do cavalo, placa da carreta, motorista
--    e o horário (islote) escolhido. CPF/nome do motorista saem de profiles; os
--    demais dados do PDF saem de pedidos + unidades.
--
-- RLS no padrão das tabelas de marcação (131): leitura p/ autenticado, escrita
-- p/ admin_total.
-- ================================================================

-- ── 1) Islotes por fábrica ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.fabrica_islotes (
  unidade_id    uuid        PRIMARY KEY REFERENCES public.unidades(id) ON DELETE CASCADE,
  intervalo_min integer     NOT NULL DEFAULT 120 CHECK (intervalo_min IN (60, 120)),
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  atualizado_por uuid       REFERENCES public.profiles(id)
);

ALTER TABLE public.fabrica_islotes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "auth le fabrica_islotes" ON public.fabrica_islotes;
CREATE POLICY "auth le fabrica_islotes" ON public.fabrica_islotes
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "admin_total escreve fabrica_islotes" ON public.fabrica_islotes;
CREATE POLICY "admin_total escreve fabrica_islotes" ON public.fabrica_islotes
  FOR ALL TO authenticated
  USING (is_admin_total()) WITH CHECK (is_admin_total());

-- ── 2) Agendamento / Ordem de Coleta por pedido ──────────────────────────────
CREATE TABLE IF NOT EXISTS public.ordem_coleta_agendamento (
  numero_pedido       bigint      PRIMARY KEY,
  placa_cavalo        text,
  placa_carreta       text,
  motorista_id        uuid        REFERENCES public.profiles(id),
  horario_agendamento text,                    -- ex.: '18:00 - 20:00'
  atualizado_em       timestamptz NOT NULL DEFAULT now(),
  atualizado_por      uuid        REFERENCES public.profiles(id)
);

ALTER TABLE public.ordem_coleta_agendamento ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "auth le ordem_coleta_agendamento" ON public.ordem_coleta_agendamento;
CREATE POLICY "auth le ordem_coleta_agendamento" ON public.ordem_coleta_agendamento
  FOR SELECT TO authenticated USING (true);

-- Escrita liberada p/ autenticado (mesmo caso do marc_sol_comercial, 131): o
-- card de agendamento é operado pelos admins da marcação, sem exigir acesso_total.
DROP POLICY IF EXISTS "auth escreve ordem_coleta_agendamento" ON public.ordem_coleta_agendamento;
CREATE POLICY "auth escreve ordem_coleta_agendamento" ON public.ordem_coleta_agendamento
  FOR ALL TO authenticated USING (true) WITH CHECK (true);
