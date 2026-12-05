-- ================================================================
-- COBEB CICLO DE CARRETAS
-- Script: 131 — Módulo "Agente de Marcação" (motor de puxada)
-- Executar no Supabase Studio > SQL Editor
--
-- Porta a lógica do projeto "AGENTE DE PUXADA" (Streamlit/Python) para
-- dentro do Ciclo. O MOTOR roda em HL (cobertura = estoque_hl / venda_hl_dia)
-- e a SAÍDA é em PALETES. Conversão HL↔palete por SKU vem da própria política
-- (obj_hl / obj_pl), com fallback fator_hecto × caixas_pallet (produtos_catalogo).
--
-- FONTE DOS DADOS
--   • pe_*   = snapshot do Painel de Estoque (estoque.cobeb.com.br), via SYNC
--              server-side (conta de serviço). Replace por data_ref.
--   • marc_* = operacionais/externos, por IMPORTAÇÃO (guia Cadastro) ou cadastro
--              manual. Replace conforme o caso.
--   • Reuso: public.produtos_catalogo (cadastro), public.unidades (3 CDs).
--
-- REVENDA (Painel) ↔ UNIDADE (Ciclo):
--   COBEB PM → Para de Minas · COBEB LP → Lagoa da Prata · COBEB AB → Abaeté
--   (o sync resolve unidade_id; revenda crua fica guardada para auditoria)
-- ================================================================


-- ================================================================
-- PARTE A — SNAPSHOT DO PAINEL DE ESTOQUE (sync diário, replace por data_ref)
-- ================================================================

-- ----------------------------------------------------------------
-- A1. Posição de estoque + venda média/dia  (exportar/estoque)
--     1 linha por (data_ref, revenda, sku); somar lotes no load.
-- ----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.pe_estoque (
  data_ref        DATE          NOT NULL,
  revenda         TEXT          NOT NULL,          -- COBEB PM/LP/AB
  unidade_id      UUID          REFERENCES public.unidades(id),
  sku             TEXT          NOT NULL,          -- código Promax
  nome_prod       TEXT,
  estoque_hl      NUMERIC(14,4) NOT NULL DEFAULT 0,
  estoque_mm      NUMERIC(16,4),                   -- valor em R$ (dashboard)
  venda_hl_dia    NUMERIC(14,6) NOT NULL DEFAULT 0,-- venda média/dia em HL (denominador da cobertura)
  sincronizado_em TIMESTAMPTZ   NOT NULL DEFAULT now(),
  fonte           TEXT          DEFAULT 'estoque.cobeb/exportar/estoque',
  PRIMARY KEY (data_ref, revenda, sku)
);
CREATE INDEX IF NOT EXISTS pe_estoque_sku_idx      ON public.pe_estoque (sku);
CREATE INDEX IF NOT EXISTS pe_estoque_unidade_idx  ON public.pe_estoque (unidade_id, data_ref);

-- ----------------------------------------------------------------
-- A2. Política de estoque (PE)  (exportar/politica) — min/obj/max em Dias, HL, Paletes
--     + demanda (HL) usada na estimativa de produto novo. Por mês.
-- ----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.pe_politica (
  mes             INTEGER       NOT NULL CHECK (mes BETWEEN 1 AND 12),
  revenda         TEXT          NOT NULL,
  unidade_id      UUID          REFERENCES public.unidades(id),
  sku             TEXT          NOT NULL,
  nome            TEXT,
  demanda_hl      NUMERIC(14,6),
  min_dias        NUMERIC(10,3),
  obj_dias        NUMERIC(10,3),
  max_dias        NUMERIC(10,3),
  min_hl          NUMERIC(14,4),
  obj_hl          NUMERIC(14,4),
  max_hl          NUMERIC(14,4),
  min_pl          NUMERIC(12,4),
  obj_pl          NUMERIC(12,4),
  max_pl          NUMERIC(12,4),                   -- trava dura de máximo (paletes)
  sincronizado_em TIMESTAMPTZ   NOT NULL DEFAULT now(),
  fonte           TEXT          DEFAULT 'estoque.cobeb/exportar/politica',
  PRIMARY KEY (mes, revenda, sku)
);
CREATE INDEX IF NOT EXISTS pe_politica_sku_idx ON public.pe_politica (revenda, sku);

-- ----------------------------------------------------------------
-- A3. Objetivo de puxada em paletes  (exportar/objetivos)
-- ----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.pe_objetivo (
  data_ref        DATE          NOT NULL,
  revenda         TEXT          NOT NULL,
  unidade_id      UUID          REFERENCES public.unidades(id),
  sku             TEXT          NOT NULL,
  nome            TEXT,
  objetivo_pl     NUMERIC(12,4),
  sincronizado_em TIMESTAMPTZ   NOT NULL DEFAULT now(),
  fonte           TEXT          DEFAULT 'estoque.cobeb/exportar/objetivos',
  PRIMARY KEY (data_ref, revenda, sku)
);

-- ----------------------------------------------------------------
-- A4. Watchlist de stockout / cesta foco  (exportar/stockout) — lista global
-- ----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.pe_stockout (
  data_ref        DATE          NOT NULL,
  sku             TEXT          NOT NULL,
  nome            TEXT,
  categoria       TEXT,                            -- ex.: 'STOCK OUT'
  sincronizado_em TIMESTAMPTZ   NOT NULL DEFAULT now(),
  fonte           TEXT          DEFAULT 'estoque.cobeb/exportar/stockout',
  PRIMARY KEY (data_ref, sku)
);


-- ================================================================
-- PARTE B — OPERACIONAIS / EXTERNOS (import ou cadastro manual)
--           NÃO vêm do Painel de Estoque.
-- ================================================================

-- ----------------------------------------------------------------
-- B1. Alocação fábrica × CD — nova guia na IMPORTAÇÃO: arquivo "Alocação
--     Semanal.xls", mesmo relatório/formato da antiga planilha de pedidos
--     (aba "Alocação", 2 layouts: antigo Promax e novo "VOLUME MALHA ORIGEM x
--     DESTINO"). Parser portado de excel_reader._parse_alocacao. Replace total.
-- ----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.marc_alocacao (
  id              UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  sku             TEXT          NOT NULL,
  revenda         TEXT,
  unidade_id      UUID          REFERENCES public.unidades(id),
  fabrica_origem  TEXT,
  embalagem       TEXT,
  fornecimento_hl NUMERIC(14,4),
  semana          TEXT,
  tipo_puxada     TEXT,
  arquivo_origem  TEXT,
  importado_em    TIMESTAMPTZ   NOT NULL DEFAULT now(),
  importado_por   UUID          REFERENCES auth.users(id)
);
CREATE INDEX IF NOT EXISTS marc_alocacao_sku_idx ON public.marc_alocacao (unidade_id, sku);

-- ----------------------------------------------------------------
-- B2. Marcação D0/D1 — NÃO é tabela nova. Vem direto do Ciclo (public.pedidos),
--     que já traz a marcação importada (data_puxada, cod_produto, qtde_pallets,
--     qtde_skus, unidade_id). D0 = hoje, D1 = amanhã. A importação da BASE é
--     feita ANTES de gerar o relatório de marcação. View de conveniência:
--     ⚠ confirmar quais status de pedido devem ser excluídos (cancelado/furo/
--       excluido_bo) — por ora exclui só 'cancelado'/'excluido_bo'.
-- ----------------------------------------------------------------
CREATE OR REPLACE VIEW public.vw_marc_d0d1 AS
  SELECT
    p.unidade_id,
    p.revenda,
    p.data_puxada                    AS data_marcacao,
    p.cod_produto                    AS sku,
    SUM(COALESCE(p.qtde_pallets, 0)) AS qtd_paletes,
    SUM(COALESCE(p.qtde_skus, 0))    AS qtd_caixas
  FROM public.pedidos p
  WHERE p.data_puxada IN (CURRENT_DATE, CURRENT_DATE + 1)
    AND COALESCE(p.status, '') NOT IN ('cancelado', 'excluido_bo')
  GROUP BY p.unidade_id, p.revenda, p.data_puxada, p.cod_produto;

-- ----------------------------------------------------------------
-- B3. Solicitações comerciais pendentes — descontadas do estoque.
--     MÓDULO PRÓPRIO "Solicitação Comercial" (multiusuário): o usuário digita
--     código + quantidade e a descrição é puxada de produtos_catalogo; tabela
--     editável; cada linha guarda quem criou (criado_por_nome), pois vários
--     usuários com acesso ao módulo lançam solicitações.
-- ----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.marc_sol_comercial (
  id                 UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  unidade_id         UUID          REFERENCES public.unidades(id),
  revenda            TEXT,
  sku                TEXT          NOT NULL,
  descricao          TEXT,                                       -- auto de produtos_catalogo
  quantidade_paletes NUMERIC(12,4) NOT NULL DEFAULT 0,
  motivo             TEXT,
  data_evento        DATE          DEFAULT CURRENT_DATE,
  status             TEXT          NOT NULL DEFAULT 'PENDENTE',  -- PENDENTE/ATENDIDA...
  criado_por         UUID          REFERENCES auth.users(id),
  criado_por_nome    TEXT,                                       -- nome salvo na edição
  atualizado_por_nome TEXT,
  created_at         TIMESTAMPTZ   NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ   NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS marc_sol_comercial_idx ON public.marc_sol_comercial (unidade_id, sku, status);

-- ----------------------------------------------------------------
-- B4. Sazonalidade — janelas de tendência por SKU×CD  (cadastro)
--     tendencia: 'bloqueio' (fora do plano) | 'alta' (alvo=máx) | 'queda' (alvo=obj)
--     janela aberta (data nula) vale indefinidamente.
-- ----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.marc_sazonalidade (
  id            UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  unidade_id    UUID          REFERENCES public.unidades(id),
  revenda       TEXT,
  sku           TEXT          NOT NULL,
  descricao     TEXT,
  data_inicio   DATE,
  data_fim      DATE,
  tendencia     TEXT          NOT NULL CHECK (tendencia IN ('bloqueio','alta','queda')),
  observacao    TEXT,
  criado_por    UUID          REFERENCES auth.users(id),
  created_at    TIMESTAMPTZ   NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS marc_sazonalidade_idx ON public.marc_sazonalidade (unidade_id, sku);

-- ----------------------------------------------------------------
-- B5. Marcação do operador ("Validar Marcação") — SEM tabela e SEM import.
--     Vem TUDO de public.pedidos (data_puxada, cod_produto, descricao, fabrica,
--     qtde_pallets, qtde_skus, status, curva). O motor de validação consulta
--     pedidos pela data_puxada escolhida; qtd_hl deriva via fator_hecto.
--     View de conveniência (agrega lotes do mesmo SKU/fábrica no dia):
-- ----------------------------------------------------------------
CREATE OR REPLACE VIEW public.vw_marc_validacao AS
  SELECT
    p.data_puxada,
    p.unidade_id,
    p.revenda,
    p.fabrica,
    p.cod_produto                    AS sku,
    MAX(p.descricao)                 AS descricao,
    SUM(COALESCE(p.qtde_pallets, 0)) AS qtd_paletes_marcado,
    SUM(COALESCE(p.qtde_skus, 0))    AS qtd_caixas_marcado
  FROM public.pedidos p
  WHERE COALESCE(p.status, '') NOT IN ('cancelado', 'excluido_bo')
  GROUP BY p.data_puxada, p.unidade_id, p.revenda, p.fabrica, p.cod_produto;

-- ----------------------------------------------------------------
-- B6. Curva ABC — nova guia na IMPORTAÇÃO: arquivo "Curva ABC.xls", mesmo
--     formato do relatório de hoje (unidade, sku, descricao, curva, categoria).
--     cesta_foco NÃO entra aqui: a cesta foco = SKUs marcados como stockout no
--     Painel da Cobeb (ver pe_stockout). Replace total.
-- ----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.marc_curva_abc (
  id             UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  revenda        TEXT,
  unidade_id     UUID          REFERENCES public.unidades(id),
  sku            TEXT          NOT NULL,
  descricao      TEXT,
  curva          TEXT,                                  -- A / B / C ...
  categoria      TEXT,
  arquivo_origem TEXT,
  importado_em   TIMESTAMPTZ   NOT NULL DEFAULT now(),
  importado_por  UUID          REFERENCES auth.users(id)
);
CREATE INDEX IF NOT EXISTS marc_curva_abc_idx ON public.marc_curva_abc (unidade_id, sku);


-- ================================================================
-- PARTE C — AJUSTE NO CADASTRO REUTILIZADO
-- ================================================================
-- 'empresa' é usada na estimativa de produto novo (mesma empresa+embalagem).
-- O import atual de produtos_catalogo não guarda essa coluna.
ALTER TABLE public.produtos_catalogo ADD COLUMN IF NOT EXISTS empresa TEXT;
-- Curva ABC → tabela própria marc_curva_abc (import "Curva ABC.xls", B6).
-- cesta_foco → pe_stockout (Painel da Cobeb). Ambos resolvidos.


-- ================================================================
-- PARTE D — RLS
-- ================================================================
-- Leitura: qualquer usuário autenticado (o acesso ao módulo já é gated no app
--   via modulos_permitidos + rota). Escrita manual: admin total. O SYNC roda com
--   service_role (bypassa RLS). Decisão de escopo por unidade (trio
--   acesso_total/todas_unidades/unidade_id) fica PENDENTE — ver cabeçalho do
--   módulo e CLAUDE.md. Hoje: leitura ampla.
-- Leitura ampla + escrita admin total nas tabelas de snapshot/cadastro.
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'pe_estoque','pe_politica','pe_objetivo','pe_stockout',
    'marc_alocacao','marc_sazonalidade','marc_curva_abc'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', t);

    EXECUTE format('DROP POLICY IF EXISTS "auth le %1$s" ON public.%1$s;', t);
    EXECUTE format($p$CREATE POLICY "auth le %1$s" ON public.%1$s
                      FOR SELECT TO authenticated USING (true);$p$, t);

    EXECUTE format('DROP POLICY IF EXISTS "admin_total escreve %1$s" ON public.%1$s;', t);
    EXECUTE format($p$CREATE POLICY "admin_total escreve %1$s" ON public.%1$s
                      FOR ALL TO authenticated
                      USING (is_admin_total()) WITH CHECK (is_admin_total());$p$, t);
  END LOOP;
END $$;

-- Solicitação Comercial é MÓDULO MULTIUSUÁRIO: qualquer usuário autenticado
-- (o acesso ao módulo já é travado no app por modulos_permitidos) lê e escreve.
ALTER TABLE public.marc_sol_comercial ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "auth le marc_sol_comercial" ON public.marc_sol_comercial;
CREATE POLICY "auth le marc_sol_comercial" ON public.marc_sol_comercial
  FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "auth escreve marc_sol_comercial" ON public.marc_sol_comercial;
CREATE POLICY "auth escreve marc_sol_comercial" ON public.marc_sol_comercial
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- FIM 131
