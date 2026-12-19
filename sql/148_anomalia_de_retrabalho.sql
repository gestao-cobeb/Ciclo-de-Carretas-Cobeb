-- ================================================================
-- COBEB CICLO DE CARRETAS
-- Script: 148 — Apontamento de retrabalho "com anomalia" gera card na
--               guia Anomalias (mesmo fluxo pendente/atendido do 147)
-- Executar no Supabase Studio > SQL Editor
--
-- Quando o retrabalho é concluído COM anomalia (retrabalho_apontamentos
-- com sem_anomalia = false), um trigger cria a anomalia correspondente
-- em public.anomalias, já como 'pendente' e com origem = 'retrabalho'.
-- Integridade no BANCO, não no app: vale para qualquer caminho que
-- insira o apontamento, agora e depois.
-- ================================================================

-- 1) Marca de onde veio a anomalia + vínculo com o retrabalho de origem
ALTER TABLE public.anomalias
  ADD COLUMN IF NOT EXISTS origem        TEXT NOT NULL DEFAULT 'recebimento',
  ADD COLUMN IF NOT EXISTS retrabalho_id UUID REFERENCES public.tarefas_retrabalho(id) ON DELETE SET NULL;

ALTER TABLE public.anomalias DROP CONSTRAINT IF EXISTS anomalias_origem_chk;
ALTER TABLE public.anomalias
  ADD CONSTRAINT anomalias_origem_chk CHECK (origem IN ('recebimento', 'retrabalho'));

-- Anomalia de retrabalho pode não ter tarefa (retrabalho manual) nem unidade
-- (admin sem CD fixo). Afrouxa os NOT NULL só para caber esses casos — os cards
-- de recebimento continuam gravando os dois como antes.
ALTER TABLE public.anomalias ALTER COLUMN tarefa_id  DROP NOT NULL;
ALTER TABLE public.anomalias ALTER COLUMN unidade_id DROP NOT NULL;

CREATE INDEX IF NOT EXISTS idx_anomalias_origem ON public.anomalias(origem);

-- 2) Trigger: apontamento com anomalia -> card em anomalias
CREATE OR REPLACE FUNCTION public.anomalia_de_retrabalho()
RETURNS TRIGGER
SECURITY DEFINER
SET search_path = public
LANGUAGE plpgsql AS $$
DECLARE
  rt       RECORD;
  desc_txt TEXT;
BEGIN
  -- "Sem anomalias encontradas" não gera card
  IF NEW.sem_anomalia IS TRUE THEN
    RETURN NEW;
  END IF;

  SELECT * INTO rt FROM public.tarefas_retrabalho WHERE id = NEW.tarefas_retrabalho_id;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  desc_txt := COALESCE(NEW.descricao_motivo, rt.descricao_motivo, 'Anomalia encontrada no retrabalho');
  IF NEW.qtde_avariada IS NOT NULL THEN
    desc_txt := desc_txt || ' — ' || NEW.qtde_avariada || ' und avariada(s)';
  END IF;
  IF rt.descricao_produto IS NOT NULL OR rt.cod_produto IS NOT NULL THEN
    desc_txt := desc_txt || ' · ' || COALESCE(rt.descricao_produto, '') ||
                CASE WHEN rt.cod_produto IS NOT NULL THEN ' (' || rt.cod_produto || ')' ELSE '' END;
  END IF;

  INSERT INTO public.anomalias
    (tarefa_id, pedido_id, unidade_id, conferente_id, descricao, fotos,
     tipo, status, origem, retrabalho_id)
  VALUES
    (rt.tarefa_id, rt.pedido_id, rt.unidade_id, auth.uid(), desc_txt,
     COALESCE(NEW.fotos, '{}'::text[]), 'qualidade', 'pendente', 'retrabalho',
     NEW.tarefas_retrabalho_id);

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_anomalia_de_retrabalho ON public.retrabalho_apontamentos;
CREATE TRIGGER trg_anomalia_de_retrabalho
  AFTER INSERT ON public.retrabalho_apontamentos
  FOR EACH ROW
  EXECUTE FUNCTION public.anomalia_de_retrabalho();
