-- ================================================================
-- COBEB CICLO DE CARRETAS
-- Script: 143 — Embalagens do Ativo de Giro (cadastro da guia Metas)
-- Executar no Supabase Studio > SQL Editor
--
-- CONTEXTO
--   A aba "Programação de Puxada" (módulo Marcação) monta o texto da puxada do
--   dia para o WhatsApp e precisa escrever o ativo de giro por embalagem com um
--   rótulo curto. A coluna G do cadastro de produto (produtos_catalogo.embalagem)
--   traz valores longos tipo '017 - GARRAFA MEIA'; esta tabela mapeia cada um
--   para como deve aparecer na programação (ex.: '300ml').
--
--   Regra do ativo de giro (calculada no front, aba Programação):
--     • vasilhame ≠ 0 E garrafeira ≠ 0 → vasilhame completo → soma no rótulo
--       desta embalagem (ex.: '300ml - 22').
--     • só garrafeira (vasilhame 0)     → '{rótulo} - {qtd} (Somente garrafeira vazia)'.
--     • vasilhame 0 E garrafeira 0       → descartável → soma tudo em 'PBRI'.
--   Embalagem sem cadastro aqui cai no texto bruto da coluna G.
--
--   Cadastro feito na guia Metas (dentro de Cadastros, que já exige acesso_total)
--   → RLS no padrão das tabelas de marcação: leitura p/ autenticado, escrita p/
--   admin_total.
-- ================================================================

CREATE TABLE IF NOT EXISTS public.embalagens_giro (
  id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  embalagem  text        NOT NULL,   -- valor da coluna G do catálogo (ex.: '017 - GARRAFA MEIA')
  rotulo     text        NOT NULL,   -- como escrever na programação (ex.: '300ml')
  ativo      boolean     NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  criado_por uuid        REFERENCES public.profiles(id)
);

-- Uma embalagem (col G) só pode ter um rótulo. Case-insensitive e sem espaços nas pontas.
CREATE UNIQUE INDEX IF NOT EXISTS embalagens_giro_embalagem_uq
  ON public.embalagens_giro (lower(btrim(embalagem)));

ALTER TABLE public.embalagens_giro ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "auth le embalagens_giro" ON public.embalagens_giro;
CREATE POLICY "auth le embalagens_giro" ON public.embalagens_giro
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "admin_total escreve embalagens_giro" ON public.embalagens_giro;
CREATE POLICY "admin_total escreve embalagens_giro" ON public.embalagens_giro
  FOR ALL TO authenticated
  USING (is_admin_total()) WITH CHECK (is_admin_total());

-- FIM 143
