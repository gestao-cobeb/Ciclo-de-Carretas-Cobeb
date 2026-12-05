-- ================================================================
-- COBEB CICLO DE CARRETAS
-- Script: 133 — Venda Ponderada (import) para o Agente de Marcação
-- Executar no Supabase Studio > SQL Editor
--
-- Guarda a venda ponderada dos 3 meses anteriores (peso maior no último mês:
-- 0,2 / 0,3 / 0,5), vinda da aba "venda_ponderada" da planilha de pedidos.
-- Serve para COMPARAR com a venda que o Painel já calcula (pe_estoque.venda_hl_dia)
-- e saber se o produto está vendendo MAIS ou MENOS que a média recente.
-- Import por substituição total (reimportar troca tudo).
-- ================================================================
CREATE TABLE IF NOT EXISTS public.marc_venda_ponderada (
  id                  UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  revenda             TEXT,
  unidade_id          UUID          REFERENCES public.unidades(id),
  sku                 TEXT          NOT NULL,
  descricao           TEXT,
  venda_3m            NUMERIC(14,4),              -- venda/dia do 3º mês atrás
  venda_2m            NUMERIC(14,4),              -- venda/dia do 2º mês atrás
  venda_1m            NUMERIC(14,4),              -- venda/dia do último mês
  venda_ponderada_dia NUMERIC(14,4),             -- 0,2·3m + 0,3·2m + 0,5·1m
  arquivo_origem      TEXT,
  importado_em        TIMESTAMPTZ   NOT NULL DEFAULT now(),
  importado_por       UUID          REFERENCES auth.users(id)
);
CREATE INDEX IF NOT EXISTS marc_venda_ponderada_idx ON public.marc_venda_ponderada (unidade_id, sku);

ALTER TABLE public.marc_venda_ponderada ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "auth le marc_venda_ponderada" ON public.marc_venda_ponderada;
CREATE POLICY "auth le marc_venda_ponderada" ON public.marc_venda_ponderada
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "admin_total escreve marc_venda_ponderada" ON public.marc_venda_ponderada;
CREATE POLICY "admin_total escreve marc_venda_ponderada" ON public.marc_venda_ponderada
  FOR ALL TO authenticated USING (is_admin_total()) WITH CHECK (is_admin_total());

-- FIM 133
