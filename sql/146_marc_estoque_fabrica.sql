-- ================================================================
-- COBEB CICLO DE CARRETAS
-- Script: 146 — Saldo Fábrica (import) para o Agente de Marcação
-- Executar no Supabase Studio > SQL Editor
--
-- Guarda o estoque por FÁBRICA e produto (em PALETES), vindo da planilha
-- ESTOQUE FÁBRICA.xlsx (aba "Export"). Colunas da planilha:
--   FÁB · "Cód + Produto" ("9320 - BRAHMA 473") · D0 · Trânsito
--   · Marc (D0/D1/D2) · Forn (D0/D1/D2) · D2
-- O código ("9320") é do mesmo espaço do Painel (pe_estoque.sku) — serve para,
-- no futuro, saber se há produto na fábrica. Import por substituição total
-- (reimportar troca tudo). A origem é FÁBRICA, não CD (não há unidade_id).
-- ================================================================
CREATE TABLE IF NOT EXISTS public.marc_estoque_fabrica (
  id             UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  fabrica_codigo TEXT,                       -- CDR, HUB, MG, NM, UB
  fabrica_nome   TEXT,                       -- Sete Lagoas, 7 Lagoas, F. Minas, F. Nova Minas, C. Uberlândia
  sku            TEXT        NOT NULL,        -- código do produto (espaço do Painel)
  descricao      TEXT,
  d0             NUMERIC(14,4),              -- saldo atual (paletes)
  transito       NUMERIC(14,4),
  marc_d0        NUMERIC(14,4),
  marc_d1        NUMERIC(14,4),
  marc_d2        NUMERIC(14,4),
  forn_d0        NUMERIC(14,4),
  forn_d1        NUMERIC(14,4),
  forn_d2        NUMERIC(14,4),
  d2             NUMERIC(14,4),              -- projeção em D+2 (paletes)
  arquivo_origem TEXT,
  importado_em   TIMESTAMPTZ NOT NULL DEFAULT now(),
  importado_por  UUID        REFERENCES auth.users(id)
);
CREATE INDEX IF NOT EXISTS marc_estoque_fabrica_idx ON public.marc_estoque_fabrica (fabrica_codigo, sku);

ALTER TABLE public.marc_estoque_fabrica ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "auth le marc_estoque_fabrica" ON public.marc_estoque_fabrica;
CREATE POLICY "auth le marc_estoque_fabrica" ON public.marc_estoque_fabrica
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "admin_total escreve marc_estoque_fabrica" ON public.marc_estoque_fabrica;
CREATE POLICY "admin_total escreve marc_estoque_fabrica" ON public.marc_estoque_fabrica
  FOR ALL TO authenticated USING (is_admin_total()) WITH CHECK (is_admin_total());

-- FIM 146
