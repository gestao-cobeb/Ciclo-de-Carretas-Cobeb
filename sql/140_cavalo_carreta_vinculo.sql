-- ================================================================
-- COBEB CICLO DE CARRETAS
-- Script: 140 — Vínculo carreta ↔ cavalo
-- Executar no Supabase Studio > SQL Editor
--
-- Cada cavalo pode ter uma carreta fixa vinculada. No cadastro de Cavalos dá
-- para escolher a carreta; na aba Carros (Ordem de Coleta), ao selecionar a placa
-- do cavalo a placa da carreta é puxada automaticamente desse vínculo.
--
-- ON DELETE SET NULL: se a carreta for excluída, o cavalo apenas perde o vínculo
-- (não some nem quebra).
-- ================================================================

ALTER TABLE public.cavalos
  ADD COLUMN IF NOT EXISTS carreta_id uuid REFERENCES public.carretas(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS cavalos_carreta_id_idx ON public.cavalos (carreta_id);
