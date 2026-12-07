-- ================================================================
-- COBEB CICLO DE CARRETAS
-- Script: 137 — De-para de produtos HIGH END (importação dedicada)
-- Executar no Supabase Studio > SQL Editor
--
-- Antes, o "High End" nas Dashboards (Volume/Comercial) era derivado da tabela
-- `demanda` (coluna segmento) — mas as colunas da demanda vêm DESLOCADAS e isso
-- quebrou (segmento não continha "HIGH END"). Agora vem de um DE-PARA dedicado,
-- importado da planilha "DE PARA HIGH END.xlsx", nos moldes do `depara_zero` (110).
--
-- Planilha (aba Export): Cod Promax | Cod Sap | Produto | Tipo | Segmento
--   • cod_promax  = código que casa com pedidos.cod_produto (a CHAVE).
--   • segmento    = 'HIGH END' (a classificação; o dashboard filtra por ela).
--   • consulta é GLOBAL (independe da unidade).
-- ================================================================

CREATE TABLE IF NOT EXISTS public.depara_high_end (
  id            uuid        DEFAULT gen_random_uuid() PRIMARY KEY,
  cod_promax    text,                    -- casa com pedidos.cod_produto
  cod_sap       text,
  produto       text,
  tipo          text,                    -- CERVEJA / ESPUMANTE
  segmento      text        NOT NULL,    -- 'HIGH END'
  importado_em  timestamptz DEFAULT now(),
  importado_por uuid        REFERENCES auth.users(id)
);

CREATE INDEX IF NOT EXISTS depara_high_end_cod_promax_idx ON public.depara_high_end (cod_promax);
CREATE INDEX IF NOT EXISTS depara_high_end_segmento_idx   ON public.depara_high_end (segmento);

ALTER TABLE public.depara_high_end ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "admin_select_depara_high_end" ON public.depara_high_end;
CREATE POLICY "admin_select_depara_high_end" ON public.depara_high_end
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.profiles WHERE profiles.id = auth.uid() AND profiles.perfil = 'admin')
  );

DROP POLICY IF EXISTS "admin_insert_depara_high_end" ON public.depara_high_end;
CREATE POLICY "admin_insert_depara_high_end" ON public.depara_high_end
  FOR INSERT WITH CHECK (
    EXISTS (SELECT 1 FROM public.profiles WHERE profiles.id = auth.uid() AND profiles.perfil = 'admin')
  );

DROP POLICY IF EXISTS "admin_delete_depara_high_end" ON public.depara_high_end;
CREATE POLICY "admin_delete_depara_high_end" ON public.depara_high_end
  FOR DELETE USING (
    EXISTS (SELECT 1 FROM public.profiles WHERE profiles.id = auth.uid() AND profiles.perfil = 'admin')
  );

-- FIM 137
