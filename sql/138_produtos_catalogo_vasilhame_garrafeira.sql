-- ================================================================
-- COBEB CICLO DE CARRETAS
-- Script: 138 — produtos_catalogo ganha Vasilhame (col I) e Garrafeira (col J)
-- Executar no Supabase Studio > SQL Editor
--
-- A importação da "Tabela de Produtos" (DD.MM.xlsx) lia só parte das colunas.
-- Agora passa a ler também:
--   • coluna I (índice 8) = "Vasilhame"    → produtos_catalogo.vasilhame
--   • coluna J (índice 9) = "Garrrafeira"  → produtos_catalogo.garrafeira
--
-- São CÓDIGOS (ex. Vasilhame 101173), não medidas — por isso TEXT, igual ao
-- codigo_sap/ean/ncm, preservando todos os dígitos (ver src/lib/planilha.js,
-- textoIdCelula). Guardadas para uso num projeto futuro; hoje só são
-- importadas e re-exportadas na mesma posição do arquivo original.
-- ================================================================

ALTER TABLE public.produtos_catalogo ADD COLUMN IF NOT EXISTS vasilhame  TEXT;
ALTER TABLE public.produtos_catalogo ADD COLUMN IF NOT EXISTS garrafeira TEXT;
