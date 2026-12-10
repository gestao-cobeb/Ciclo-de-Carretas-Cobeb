-- ================================================================
-- COBEB CICLO DE CARRETAS
-- Script: 142 — Limpeza da janela de agendamentos da aba Carros
-- Executar no Supabase Studio > SQL Editor
--
-- CONTEXTO
--   A aba Carros (módulo Marcação) salva, por pedido, o que o usuário monta no
--   card: placa do cavalo/carreta, motorista e horário (islote) — tudo na tabela
--   ordem_coleta_agendamento (script 139, chave numero_pedido).
--
--   Esses dados só fazem sentido para os pedidos RECENTES. Para a tabela não
--   acumular para sempre, a regra (pedida pelo Victor) é:
--     • A janela é ANCORADA na ÚLTIMA data de puxada importada (não em "hoje"),
--       e vai 7 dias para trás — ex.: última = dia 15 ⇒ mantém de 08 a 15.
--     • Agendamento de pedido FORA dessa janela (ou órfão — de pedido que não
--       existe mais) é APAGADO. Os pedidos em si NÃO são tocados aqui.
--
--   Gatilho: a importação de BASE chama esta função ao terminar. Quando o import
--   traz uma data maior, a janela avança e o que ficou para trás é removido.
--   Idempotente: se a última data não mudou, a janela é a mesma e nada a mais
--   é apagado. SECURITY DEFINER para rodar sob a RLS de escrita da tabela.
-- ================================================================

CREATE OR REPLACE FUNCTION public.limpar_ordem_coleta_agendamento()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_max    date;
  v_inicio date;
  v_del    integer;
BEGIN
  SELECT max(data_puxada) INTO v_max FROM public.pedidos;
  IF v_max IS NULL THEN
    RETURN 0;                 -- sem pedidos: não há âncora, não apaga nada
  END IF;
  v_inicio := v_max - 7;      -- janela [v_max-7, v_max], ex.: 15 ⇒ 08

  DELETE FROM public.ordem_coleta_agendamento a
  WHERE NOT EXISTS (
    SELECT 1 FROM public.pedidos p
    WHERE p.numero_pedido = a.numero_pedido
      AND p.data_puxada  >= v_inicio
  );
  GET DIAGNOSTICS v_del = ROW_COUNT;
  RETURN v_del;
END;
$$;

GRANT EXECUTE ON FUNCTION public.limpar_ordem_coleta_agendamento() TO authenticated;

-- FIM 142
