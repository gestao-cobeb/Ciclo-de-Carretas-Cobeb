-- ================================================================
-- COBEB CICLO DE CARRETAS
-- Script: 135 — Solicitação Comercial como VENDA ACORDADA
-- Executar no Supabase Studio > SQL Editor
--
-- CONTEXTO
--   A solicitação comercial era tratada só como "abate de estoque": a reserva
--   reduzia o estoque disponível e o motor travava a sugestão no teto max_dias.
--   Resultado: reserva de 1000 paletes sugeria ~7 (cobertura normal apenas).
--
--   Nova regra (acordada com o Lucas):
--     • A reserva é VENDA ACORDADA → o motor puxa ACIMA do estoque máximo para
--       cobri-la (parcela da reserva fura o teto max_dias). Feito no motor (JS).
--     • A reserva é consumida pelo PUXADO acumulado desde a data da solicitação
--       (pedidos.data_puxada >= data_evento). Quando o puxado alcança o
--       reservado, a solicitação é dada como ATENDIDA automaticamente — SEM
--       apontamento manual.  ← este script: a view do saldo + a baixa no banco.
--
-- "Puxado" = public.pedidos (cod_produto = sku, qtde_pallets), excluindo
--   status 'cancelado'/'excluido_bo' — mesmo critério das views de marcação (131).
-- ================================================================


-- ----------------------------------------------------------------
-- 1) View do SALDO por (unidade, sku): reservado × puxado × restante.
--    Agrega as PENDENTES do mesmo (unidade, sku) num só pool (o motor
--    chaveia por (unidade, sku)); o puxado conta desde a MENOR data_evento
--    pendente daquele par. Só pares que ainda têm pendência aparecem.
-- ----------------------------------------------------------------
CREATE OR REPLACE VIEW public.vw_marc_sol_comercial_saldo AS
WITH pend AS (
  SELECT unidade_id, sku,
         SUM(quantidade_paletes) AS reservado_paletes,
         MIN(data_evento)        AS data_solicitacao
  FROM public.marc_sol_comercial
  WHERE status = 'PENDENTE'
  GROUP BY unidade_id, sku
),
puxa AS (
  SELECT p.unidade_id, p.cod_produto AS sku,
         SUM(COALESCE(p.qtde_pallets, 0)) AS puxado_paletes
  FROM public.pedidos p
  JOIN pend ON pend.unidade_id = p.unidade_id
           AND pend.sku        = p.cod_produto
  WHERE p.data_puxada >= pend.data_solicitacao
    AND COALESCE(p.status, '') NOT IN ('cancelado', 'excluido_bo')
  GROUP BY p.unidade_id, p.cod_produto
)
SELECT
  pend.unidade_id,
  pend.sku,
  pend.data_solicitacao,
  pend.reservado_paletes,
  COALESCE(puxa.puxado_paletes, 0)                                        AS puxado_paletes,
  GREATEST(0, pend.reservado_paletes - COALESCE(puxa.puxado_paletes, 0))  AS restante_paletes
FROM pend
LEFT JOIN puxa ON puxa.unidade_id = pend.unidade_id AND puxa.sku = pend.sku;

COMMENT ON VIEW public.vw_marc_sol_comercial_saldo IS
  'Saldo da venda acordada (Solicitação Comercial): reservado - puxado desde a data_evento, por (unidade, sku). restante_paletes=0 → já cumprida.';


-- ----------------------------------------------------------------
-- 2) Baixa automática: toda PENDENTE cujo (unidade, sku) já teve o reservado
--    puxado (restante <= 0) vira ATENDIDA. Idempotente. Chamada pelo front
--    ao carregar o Agente de Marcação (e pela tela Solicitação Comercial).
--    SECURITY DEFINER: roda a baixa mesmo sob a policy de escrita permissiva.
-- ----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.marc_sol_comercial_baixar()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  n integer;
BEGIN
  WITH cumpridas AS (
    SELECT unidade_id, sku
    FROM public.vw_marc_sol_comercial_saldo
    WHERE restante_paletes <= 0
  )
  UPDATE public.marc_sol_comercial m
     SET status              = 'ATENDIDA',
         atualizado_por_nome = COALESCE(m.atualizado_por_nome, 'baixa automática'),
         updated_at          = now()
    FROM cumpridas c
   WHERE m.status = 'PENDENTE'
     AND m.unidade_id = c.unidade_id
     AND m.sku = c.sku;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$;

GRANT EXECUTE ON FUNCTION public.marc_sol_comercial_baixar() TO authenticated;

-- FIM 135
