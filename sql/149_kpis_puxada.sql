-- ================================================================
-- COBEB CICLO DE CARRETAS
-- Script: 149 — Módulo "KPIs de Puxada" (tabela editável de indicadores)
-- Executar no Supabase Studio > SQL Editor
--
-- O QUE É
--   Uma planilha de indicadores de puxada: cada KPI tem Meta anual e
--   Resultado mês a mês, por UNIDADE (CD) e por ANO. A partir daí a tela
--   calcula YTD (acumulado até o mês de referência), LY (mesmo período do
--   ano anterior) e a Tendência de fechamento do ano. Serve de base para
--   os gráficos futuros (resultado vs meta, ano vs ano, mês vs mês).
--
-- MODELO
--   kpis_puxada         — a LISTA de KPIs (global; a mesma para todo CD).
--   kpis_puxada_metas   — Meta anual por (KPI, unidade, ano).
--   kpis_puxada_valores — Resultado mensal por (KPI, unidade, ano, mês).
--
--   O "Total" (consolidado de todas as bases) é CALCULADO na tela a partir do
--   que cada unidade lançou: KPI de 'soma' soma as unidades, KPI de 'media'
--   tira a média — mês a mês. Não é digitado e não é gravado (a coluna
--   unidade_id NULL existe mas não é usada pelo fluxo atual).
--
-- ⚠ Usa UNIQUE NULLS NOT DISTINCT (Postgres 15+, caso do Supabase) para que
--   as linhas de Total (unidade_id NULL) também sejam únicas e o upsert do
--   front (onConflict) funcione. Em PG<15 isso falha — mas a nuvem é 15+.
--
-- ACESSO (trio do CLAUDE.md): acesso_total / todas_unidades / unidade_id.
--   Total e qualquer CD  -> acesso_total OU todas_unidades.
--   CD fixo              -> só as linhas da PRÓPRIA unidade (NUNCA o Total).
--   A lista de KPIs (definição) só é gerida por acesso_total/todas_unidades;
--   ler, qualquer autenticado.
-- ================================================================

-- 1) Definição dos KPIs (global) ---------------------------------------------
CREATE TABLE IF NOT EXISTS public.kpis_puxada (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nome           text        NOT NULL,
  unidade_medida text,                                   -- sufixo exibido: '%', 'hl', 'plt'...
  agregacao      text        NOT NULL DEFAULT 'media',   -- 'soma' (acumula) | 'media' (média dos meses)
  sentido        text        NOT NULL DEFAULT 'maior',   -- 'maior' = maior é melhor | 'menor' = menor é melhor
  casas_decimais int         NOT NULL DEFAULT 1,
  ordem          int         NOT NULL DEFAULT 0,
  ativo          boolean     NOT NULL DEFAULT true,
  created_at     timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.kpis_puxada DROP CONSTRAINT IF EXISTS kpis_puxada_agregacao_chk;
ALTER TABLE public.kpis_puxada ADD  CONSTRAINT kpis_puxada_agregacao_chk CHECK (agregacao IN ('soma','media'));
ALTER TABLE public.kpis_puxada DROP CONSTRAINT IF EXISTS kpis_puxada_sentido_chk;
ALTER TABLE public.kpis_puxada ADD  CONSTRAINT kpis_puxada_sentido_chk   CHECK (sentido   IN ('maior','menor'));

-- 2) Meta anual por KPI x unidade (NULL = Total) -----------------------------
CREATE TABLE IF NOT EXISTS public.kpis_puxada_metas (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kpi_id     uuid NOT NULL REFERENCES public.kpis_puxada(id) ON DELETE CASCADE,
  unidade_id uuid REFERENCES public.unidades(id) ON DELETE CASCADE,
  ano        int  NOT NULL,
  meta       numeric,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.kpis_puxada_metas DROP CONSTRAINT IF EXISTS uq_kpis_metas;
ALTER TABLE public.kpis_puxada_metas
  ADD CONSTRAINT uq_kpis_metas UNIQUE NULLS NOT DISTINCT (kpi_id, unidade_id, ano);

-- 3) Resultado mensal por KPI x unidade x ano x mês --------------------------
CREATE TABLE IF NOT EXISTS public.kpis_puxada_valores (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kpi_id     uuid NOT NULL REFERENCES public.kpis_puxada(id) ON DELETE CASCADE,
  unidade_id uuid REFERENCES public.unidades(id) ON DELETE CASCADE,
  ano        int  NOT NULL,
  mes        int  NOT NULL CHECK (mes BETWEEN 1 AND 12),
  resultado  numeric,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.kpis_puxada_valores DROP CONSTRAINT IF EXISTS uq_kpis_valores;
ALTER TABLE public.kpis_puxada_valores
  ADD CONSTRAINT uq_kpis_valores UNIQUE NULLS NOT DISTINCT (kpi_id, unidade_id, ano, mes);

CREATE INDEX IF NOT EXISTS idx_kpis_valores_lookup ON public.kpis_puxada_valores (ano, unidade_id);
CREATE INDEX IF NOT EXISTS idx_kpis_metas_lookup   ON public.kpis_puxada_metas   (ano, unidade_id);

-- 4) RLS ---------------------------------------------------------------------
ALTER TABLE public.kpis_puxada         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.kpis_puxada_metas   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.kpis_puxada_valores ENABLE ROW LEVEL SECURITY;

-- 4a) Definição dos KPIs: lê qualquer autenticado; gere só visão ampla.
DROP POLICY IF EXISTS "kpis le" ON public.kpis_puxada;
CREATE POLICY "kpis le" ON public.kpis_puxada
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "kpis gere" ON public.kpis_puxada;
CREATE POLICY "kpis gere" ON public.kpis_puxada
  FOR ALL TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid() AND p.ativo = true
      AND (p.acesso_total = true OR p.todas_unidades = true)
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid() AND p.ativo = true
      AND (p.acesso_total = true OR p.todas_unidades = true)
  ));

-- 4b) Metas e Valores: trio de acesso. O Total (unidade_id NULL) só casa com
--     acesso_total/todas_unidades; CD fixo só mexe nas linhas do próprio CD.
DROP POLICY IF EXISTS "kpis_metas trio" ON public.kpis_puxada_metas;
CREATE POLICY "kpis_metas trio" ON public.kpis_puxada_metas
  FOR ALL TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid() AND p.ativo = true AND (
         p.acesso_total   = true
      OR p.todas_unidades = true
      OR (p.unidade_id IS NOT NULL AND p.unidade_id = kpis_puxada_metas.unidade_id)
    )
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid() AND p.ativo = true AND (
         p.acesso_total   = true
      OR p.todas_unidades = true
      OR (p.unidade_id IS NOT NULL AND p.unidade_id = kpis_puxada_metas.unidade_id)
    )
  ));

DROP POLICY IF EXISTS "kpis_valores trio" ON public.kpis_puxada_valores;
CREATE POLICY "kpis_valores trio" ON public.kpis_puxada_valores
  FOR ALL TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid() AND p.ativo = true AND (
         p.acesso_total   = true
      OR p.todas_unidades = true
      OR (p.unidade_id IS NOT NULL AND p.unidade_id = kpis_puxada_valores.unidade_id)
    )
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid() AND p.ativo = true AND (
         p.acesso_total   = true
      OR p.todas_unidades = true
      OR (p.unidade_id IS NOT NULL AND p.unidade_id = kpis_puxada_valores.unidade_id)
    )
  ));

-- FIM 149
