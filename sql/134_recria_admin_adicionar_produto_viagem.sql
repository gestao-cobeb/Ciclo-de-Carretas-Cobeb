-- ================================================================
-- COBEB CICLO DE CARRETAS
-- Script: 134 — (RE)CRIA admin_adicionar_produto_viagem (Painel/Tempo Real)
-- Executar no Supabase Studio > SQL Editor
--
-- Sintoma: ao adicionar produto pelo acesso admin no Painel / Tempo Real:
--   "Could not find the function public.admin_adicionar_produto_viagem(...)
--    in the schema cache"
--
-- Causa: a função só existia no script 097, e o bloco que a cria nunca
-- entrou no Supabase (ou só a parte do get_painel_viagens do 097 rodou).
-- O frontend (EstoqueRealtime.jsx:491) está correto; faltava a função.
--
-- ⚠ Este script recria SOMENTE a função. NÃO recria get_painel_viagens —
-- a versão do get_painel_viagens dentro do 097 é a ANTIGA (sem
-- todas_unidades) e rodá-la reintroduziria a regressão corrigida nos
-- scripts 124 / 125 / 129. NÃO rode o 097 inteiro.
--
-- Não confundir com admin_adicionar_produto_pedido (script 127, guia
-- Pedidos) — é outra função, intacta.
-- ================================================================

CREATE OR REPLACE FUNCTION public.admin_adicionar_produto_viagem(
  p_viagem_id    UUID,
  p_cod_produto  TEXT,
  p_descricao    TEXT,
  p_qtde_pallets NUMERIC
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public AS $$
DECLARE
  v_acesso_total  BOOLEAN;
  v_status_viagem TEXT;
  v_ref           RECORD;
  v_embalagem     TEXT;
  v_caixas_pallet NUMERIC;
  v_qtde_skus     INTEGER;
BEGIN
  SELECT acesso_total INTO v_acesso_total
  FROM public.profiles WHERE id = auth.uid();

  IF NOT COALESCE(v_acesso_total, false) THEN
    RAISE EXCEPTION 'Acesso negado: recurso exclusivo para administradores totais';
  END IF;

  IF TRIM(p_cod_produto) = '' OR TRIM(p_descricao) = '' THEN
    RAISE EXCEPTION 'Código e descrição do produto são obrigatórios';
  END IF;

  IF p_qtde_pallets IS NULL OR p_qtde_pallets <= 0 THEN
    RAISE EXCEPTION 'Quantidade de paletes deve ser maior que zero';
  END IF;

  SELECT status INTO v_status_viagem
  FROM public.viagens WHERE id = p_viagem_id;

  IF v_status_viagem NOT IN ('iniciada', 'em_transito', 'na_fabrica') THEN
    RAISE EXCEPTION 'Adição só é permitida quando a viagem está em rota ou na fábrica (status atual: %)', v_status_viagem;
  END IF;

  -- Herda campos de agrupamento do primeiro pedido ativo da viagem
  SELECT * INTO v_ref
  FROM public.pedidos
  WHERE viagem_id = p_viagem_id AND status = 'ativo'
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Nenhum pedido ativo encontrado nesta viagem';
  END IF;

  -- Busca embalagem e caixas_pallet do catálogo para o novo produto
  SELECT embalagem, caixas_pallet
  INTO v_embalagem, v_caixas_pallet
  FROM public.produtos_catalogo
  WHERE codigo = TRIM(p_cod_produto);

  v_qtde_skus := COALESCE(ROUND(v_caixas_pallet * p_qtde_pallets)::INTEGER, 0);

  INSERT INTO public.pedidos (
    data_puxada, revenda, unidade_id, fabrica, numero_pedido, placa,
    cod_produto, descricao, embalagem, curva, qtde_pallets, qtde_skus,
    arquivo_origem, viagem_id, importado_por,
    codigo_revenda, codigo_fabrica, status
  ) VALUES (
    v_ref.data_puxada,
    v_ref.revenda,
    v_ref.unidade_id,
    v_ref.fabrica,
    v_ref.numero_pedido,
    v_ref.placa,
    TRIM(p_cod_produto),
    TRIM(p_descricao),
    COALESCE(v_embalagem, v_ref.embalagem),
    NULL,
    p_qtde_pallets,
    v_qtde_skus,
    'ADICAO_ADMIN',
    p_viagem_id,
    auth.uid(),
    v_ref.codigo_revenda,
    v_ref.codigo_fabrica,
    'ativo'
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.admin_adicionar_produto_viagem(UUID, TEXT, TEXT, NUMERIC) TO authenticated;

-- Força o PostgREST a recarregar o cache de schema imediatamente
-- (senão a função pode continuar "não encontrada" por alguns instantes).
NOTIFY pgrst, 'reload schema';
