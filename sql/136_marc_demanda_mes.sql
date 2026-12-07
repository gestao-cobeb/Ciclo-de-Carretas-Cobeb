-- ================================================================
-- COBEB CICLO DE CARRETAS
-- Script: 136 — Demanda aprovada do mês por (CD, SKU) para o Agente de Marcação
-- Executar no Supabase Studio > SQL Editor
--
-- CONTEXTO
--   A tabela public.demanda (importada da DEMANDA.xlsx, guia Importação) diz,
--   por CD e produto, a demanda APROVADA do mês. O Agente de Marcação traz TODO
--   o portfólio; esta view marca quais (CD, SKU) têm demanda > 0, para:
--     • coluna "Demanda OK / Sem demanda" + filtro na Sugestão de Puxada
--     • excluir SKUs sem demanda do agrupamento por Carro
--
-- ⚠ Os NOMES das colunas da public.demanda NÃO batem com o conteúdo (o import
--   nomeou por posição e o cabeçalho do arquivo é enganoso). Conteúdo REAL, verificado:
--     • demanda.cod_operacao  = NOME do CD   ("COBEB-FILIAL/LAGOA DA PRATA(MG)"...)
--     • demanda.nome_operacao = CÓDIGO do produto = sku (coluna I do xlsx; casou 191/191
--                               com produtos_catalogo.codigo / pe_estoque.sku)
--     • demanda.vol_tend      = DEMANDA do mês em HL (coluna U do xlsx) ← é ESTA.
--     • demanda.demanda       = NÃO é a demanda do mês (coluna V; ex.: 9320 vem 0 em
--                               LP/AB mesmo tendo demanda). NÃO usar.
--
-- Chave de saída: (unidade_id, sku). O campo de saída `demanda` = vol_tend (HL).
-- ================================================================

CREATE OR REPLACE VIEW public.vw_marc_demanda_mes AS
SELECT
  u.id                       AS unidade_id,
  trim(d.nome_operacao)      AS sku,
  MAX(COALESCE(d.vol_tend, 0)) AS demanda         -- vol_tend = demanda HL do mês (col U); maior entre versões
FROM public.demanda d
JOIN public.unidades u ON (
       (d.cod_operacao ILIKE '%LAGOA%'                                      AND u.codigo = 'FILIAL_LP')
    OR (d.cod_operacao ILIKE '%ABAET%'                                      AND u.codigo = 'FILIAL_AB')
    OR ((d.cod_operacao ILIKE '%MATRIZ%' OR d.cod_operacao ILIKE '%PARA DE MINAS%') AND u.codigo = 'MATRIZ')
)
WHERE d.ano = EXTRACT(YEAR FROM CURRENT_DATE)::int
  AND lower(trim(d.mes)) = (ARRAY[
        'janeiro','fevereiro','março','abril','maio','junho',
        'julho','agosto','setembro','outubro','novembro','dezembro'
      ])[EXTRACT(MONTH FROM CURRENT_DATE)::int]
  AND d.nome_operacao IS NOT NULL
GROUP BY u.id, trim(d.nome_operacao);

COMMENT ON VIEW public.vw_marc_demanda_mes IS
  'Demanda do mês corrente por (unidade_id, sku), de public.demanda. demanda = vol_tend (HL, col U do xlsx); >0 = tem demanda. cod_operacao=nome do CD, nome_operacao=sku. A coluna demanda.demanda (col V) NÃO é a demanda do mês.';

-- FIM 136
