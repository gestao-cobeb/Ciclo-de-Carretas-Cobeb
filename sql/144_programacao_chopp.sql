-- ================================================================
-- COBEB CICLO DE CARRETAS
-- Script: 144 — Códigos de Chopp (Barril Keg) da Programação de Puxada
-- Executar no Supabase Studio > SQL Editor
--
-- CONTEXTO
--   A família '013 - BARRIL KEG' (chopp) NÃO pode ser contada em paletes na
--   Programação de Puxada — vai em CX/unidade (o mesmo que o card da aba Carros
--   mostra como "cx"). Além disso o rótulo depende do CÓDIGO do produto, porque
--   50L e 30L compartilham a mesma embalagem (col G = '013 - BARRIL KEG') mas são
--   códigos diferentes. Ex.: 838 CHOPP BRAHMA CLARO BARRIL KEG 50L → 'BARRIL 50L'.
--
--   Esta tabela mapeia cod_produto → rótulo. Na aba Programação, item cujo
--   cod_produto esteja aqui entra pela QUANTIDADE EM CX (pedidos.qtde_skus) com
--   este rótulo, junto das demais linhas — e NÃO pela regra de vasilhame/
--   garrafeira/PBRI (que é em paletes).
--
--   Cadastro na guia Metas (dentro de Cadastros, exige acesso_total) → RLS no
--   padrão: leitura p/ autenticado, escrita p/ admin_total.
-- ================================================================

CREATE TABLE IF NOT EXISTS public.programacao_chopp (
  codigo     text        PRIMARY KEY,   -- cod_produto do chopp (ex.: '838')
  rotulo     text        NOT NULL,      -- como aparece na programação (ex.: 'BARRIL 50L')
  ativo      boolean     NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  criado_por uuid        REFERENCES public.profiles(id)
);

ALTER TABLE public.programacao_chopp ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "auth le programacao_chopp" ON public.programacao_chopp;
CREATE POLICY "auth le programacao_chopp" ON public.programacao_chopp
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "admin_total escreve programacao_chopp" ON public.programacao_chopp;
CREATE POLICY "admin_total escreve programacao_chopp" ON public.programacao_chopp
  FOR ALL TO authenticated
  USING (is_admin_total()) WITH CHECK (is_admin_total());

-- FIM 144
