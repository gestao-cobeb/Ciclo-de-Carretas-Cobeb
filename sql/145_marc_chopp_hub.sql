-- ================================================================
-- COBEB CICLO DE CARRETAS
-- Script: 145 — Marcação de Chopp e Demanda HUB (reserva de paletes)
-- Executar no Supabase Studio > SQL Editor
--
-- CONTEXTO
--   Nova aba dentro do módulo Solicitação Comercial. Permite informar quantos
--   paletes de CHOPP e de HUB (Marketplace) serão puxados numa certa DATA, por
--   FÁBRICA e CD. A ideia: o motor de marcação (etapa FUTURA) desconta esses
--   paletes da capacidade do veículo ao fechar o carro — ex.: capacidade 28,
--   6 de HUB marcados ⇒ sobram 22 para a marcação normal. A fábrica indica onde
--   ele deve marcar reduzido.
--
--   Esta entrega é SÓ O CADASTRO (CRUD). A integração no motor vem depois.
--   Um registro por (fábrica, CD, data) com os DOIS campos: paletes_chopp e
--   paletes_hub.
--
--   Módulo multiusuário (igual marc_sol_comercial): qualquer autenticado lê e
--   cadastra; só acesso_total altera/exclui (espelha a regra da aba Solicitação
--   Comercial, script 141). A trava de escrita fica no app + aqui no banco.
-- ================================================================

CREATE TABLE IF NOT EXISTS public.marc_chopp_hub (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  unidade_id      uuid        REFERENCES public.unidades(id),   -- CD (CDR) que recebe
  cd_nome         text,
  fabrica_id      uuid        REFERENCES public.unidades(id),   -- fábrica onde marca reduzido
  fabrica_nome    text,
  data_puxada     date        NOT NULL,                          -- data programada da puxada
  paletes_chopp   numeric(10,2) NOT NULL DEFAULT 0,
  paletes_hub     numeric(10,2) NOT NULL DEFAULT 0,
  observacao      text,
  criado_por      uuid        REFERENCES public.profiles(id),
  criado_por_nome text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS marc_chopp_hub_idx
  ON public.marc_chopp_hub (data_puxada, fabrica_id, unidade_id);

ALTER TABLE public.marc_chopp_hub ENABLE ROW LEVEL SECURITY;

-- Leitura: qualquer autenticado.
DROP POLICY IF EXISTS "auth le marc_chopp_hub" ON public.marc_chopp_hub;
CREATE POLICY "auth le marc_chopp_hub" ON public.marc_chopp_hub
  FOR SELECT TO authenticated USING (true);

-- Cadastro (INSERT): qualquer autenticado (acesso ao módulo já é travado no app).
DROP POLICY IF EXISTS "auth cadastra marc_chopp_hub" ON public.marc_chopp_hub;
CREATE POLICY "auth cadastra marc_chopp_hub" ON public.marc_chopp_hub
  FOR INSERT TO authenticated WITH CHECK (true);

-- Alterar: só acesso_total.
DROP POLICY IF EXISTS "admin total atualiza marc_chopp_hub" ON public.marc_chopp_hub;
CREATE POLICY "admin total atualiza marc_chopp_hub" ON public.marc_chopp_hub
  FOR UPDATE TO authenticated
  USING (is_admin_total()) WITH CHECK (is_admin_total());

-- Excluir: só acesso_total.
DROP POLICY IF EXISTS "admin total exclui marc_chopp_hub" ON public.marc_chopp_hub;
CREATE POLICY "admin total exclui marc_chopp_hub" ON public.marc_chopp_hub
  FOR DELETE TO authenticated USING (is_admin_total());

-- FIM 145
