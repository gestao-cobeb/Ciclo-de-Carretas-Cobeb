-- ================================================================
-- COBEB CICLO DE CARRETAS
-- Script: 141 — Solicitação Comercial: só ADMIN TOTAL exclui/conclui
-- Executar no Supabase Studio > SQL Editor
--
-- CONTEXTO
--   A tabela marc_sol_comercial nasceu no 131 com RLS permissiva: qualquer
--   autenticado lia E escrevia tudo (FOR ALL USING true WITH CHECK true). O
--   acesso ao MÓDULO já é travado no app (modulos_permitidos), mas lá dentro
--   todo usuário podia excluir e alternar status (concluir).
--
--   Nova regra (pedida pelo Victor):
--     • CADASTRAR (INSERT) → qualquer usuário com acesso ao módulo. (mantém)
--     • LER (SELECT)       → qualquer autenticado. (mantém)
--     • CONCLUIR (UPDATE)  → SÓ acesso_total.
--     • EXCLUIR (DELETE)   → SÓ acesso_total.
--
--   O app (SolicitacaoComercial.jsx) já esconde os botões para não-admin; este
--   script é a trava REAL — "integridade de dado se garante no banco, não no
--   app" (lição do CLAUDE.md). A policy antiga FOR ALL é o buraco que deixava
--   um não-admin excluir/concluir chamando a API direto.
--
--   A BAIXA AUTOMÁTICA continua para TODOS: marc_sol_comercial_baixar() é
--   SECURITY DEFINER (script 135), então o UPDATE da baixa roda por fora da
--   RLS — "quando o puxado alcança o reservado, vira ATENDIDA" segue valendo
--   mesmo quando quem abre a tela não é admin total.
-- ================================================================

ALTER TABLE public.marc_sol_comercial ENABLE ROW LEVEL SECURITY;

-- Remove a escrita-coringa do 131 (era quem deixava qualquer um excluir/concluir).
DROP POLICY IF EXISTS "auth escreve marc_sol_comercial" ON public.marc_sol_comercial;

-- SELECT: qualquer autenticado (recria idempotente — mesma regra do 131).
DROP POLICY IF EXISTS "auth le marc_sol_comercial" ON public.marc_sol_comercial;
CREATE POLICY "auth le marc_sol_comercial" ON public.marc_sol_comercial
  FOR SELECT TO authenticated USING (true);

-- INSERT: qualquer autenticado (o acesso ao módulo já é travado no app).
DROP POLICY IF EXISTS "auth cadastra marc_sol_comercial" ON public.marc_sol_comercial;
CREATE POLICY "auth cadastra marc_sol_comercial" ON public.marc_sol_comercial
  FOR INSERT TO authenticated WITH CHECK (true);

-- UPDATE (concluir / alternar status): SÓ acesso_total.
DROP POLICY IF EXISTS "admin total atualiza marc_sol_comercial" ON public.marc_sol_comercial;
CREATE POLICY "admin total atualiza marc_sol_comercial" ON public.marc_sol_comercial
  FOR UPDATE TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid() AND p.acesso_total = true
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid() AND p.acesso_total = true
  ));

-- DELETE (excluir): SÓ acesso_total.
DROP POLICY IF EXISTS "admin total exclui marc_sol_comercial" ON public.marc_sol_comercial;
CREATE POLICY "admin total exclui marc_sol_comercial" ON public.marc_sol_comercial
  FOR DELETE TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid() AND p.acesso_total = true
  ));

-- FIM 141
