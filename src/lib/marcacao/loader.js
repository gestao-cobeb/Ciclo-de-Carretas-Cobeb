/**
 * Loader do Agente de Marcação: lê as tabelas do Supabase e monta o objeto
 * `dados` normalizado que o motor (calculo.js) consome.
 *
 * Divisão (igual a planilha.js): NORMALIZADORES puros (sem I/O, testados) +
 * carregarDadosMarcacao() que faz as queries. O motor chaveia tudo por
 * (unidade_id, sku) — então todo normalizador devolve essas duas chaves.
 *
 * De-para de colunas que NÃO batem 1:1:
 *   produtos_catalogo.codigo            → sku
 *   produtos_catalogo.nr_fator_conversao→ fator_hecto (HL por caixa)
 *   pe_estoque.nome_prod                → nome
 */

const n = (v) => (v == null || v === '' || Number.isNaN(Number(v)) ? 0 : Number(v))
const s = (v) => (v == null ? '' : String(v))

// ─── NORMALIZADORES (puros) ─────────────────────────────────────────────────

export function normEstoque(rows) {
  return (rows ?? []).map((r) => ({
    unidade_id: r.unidade_id,
    sku: s(r.sku),
    nome: s(r.nome_prod),
    estoque_hl: n(r.estoque_hl),
    venda_hl_dia: n(r.venda_hl_dia),
  }))
}

/**
 * Colapsa a política (1 linha por mês×revenda×sku) para 1 por (unidade, sku),
 * preferindo o mês atual; se o SKU não tem o mês atual, usa o maior mês disponível.
 */
export function normPolitica(rows, mesAtual = new Date().getMonth() + 1) {
  const porChave = new Map()
  for (const r of rows ?? []) {
    const key = `${r.unidade_id}|${s(r.sku)}`
    const atual = porChave.get(key)
    const mes = n(r.mes)
    // escolhe: mês atual vence; senão o maior mês
    const melhor = !atual ? true
      : (mes === mesAtual && n(atual.mes) !== mesAtual) ? true
      : (n(atual.mes) === mesAtual) ? false
      : mes > n(atual.mes)
    if (melhor) porChave.set(key, r)
  }
  return [...porChave.values()].map((r) => ({
    unidade_id: r.unidade_id,
    sku: s(r.sku),
    mes: n(r.mes),
    min_dias: n(r.min_dias), obj_dias: n(r.obj_dias), max_dias: n(r.max_dias),
    min_hl: n(r.min_hl), obj_hl: n(r.obj_hl), max_hl: n(r.max_hl),
    min_pl: n(r.min_pl), obj_pl: n(r.obj_pl), max_pl: n(r.max_pl),
    demanda_hl: n(r.demanda_hl),
  }))
}

export function normCadastro(rows) {
  return (rows ?? []).map((r) => ({
    sku: s(r.codigo),
    descricao: s(r.descricao),
    embalagem: s(r.embalagem),
    empresa: s(r.empresa),
    linha_marca: s(r.linha_marca),
    caixas_pallet: n(r.caixas_pallet),
    fator_hecto: n(r.nr_fator_conversao),
  }))
}

/**
 * Saldo da venda acordada, de vw_marc_sol_comercial_saldo (script 135):
 * `restante_paletes` = reservado − puxado desde a solicitação. O motor consome
 * esse RESTANTE como demanda (campo quantidade_paletes, status sempre PENDENTE —
 * as cumpridas já saíram da view via baixa automática).
 */
export function normSolComercial(rows) {
  return (rows ?? [])
    .map((r) => ({
      unidade_id: r.unidade_id,
      sku: s(r.sku),
      quantidade_paletes: n(r.restante_paletes ?? r.quantidade_paletes),
      status: 'PENDENTE',
    }))
    .filter((r) => r.quantidade_paletes > 0)
}

export function normD0D1(rows) {
  return (rows ?? []).map((r) => ({
    unidade_id: r.unidade_id,
    sku: s(r.sku),
    data_marcacao: r.data_marcacao,
    qtd_paletes: n(r.qtd_paletes),
    qtd_caixas: n(r.qtd_caixas),
  }))
}

export function normSazonalidade(rows) {
  return (rows ?? []).map((r) => ({
    unidade_id: r.unidade_id,
    sku: s(r.sku),
    data_inicio: r.data_inicio,
    data_fim: r.data_fim,
    tendencia: s(r.tendencia),
  }))
}

export function normCurva(rows) {
  return (rows ?? []).map((r) => ({
    unidade_id: r.unidade_id,
    sku: s(r.sku),
    curva: s(r.curva),
    categoria: s(r.categoria),
  }))
}

export function normStockout(rows) {
  return (rows ?? []).map((r) => ({ sku: s(r.sku), categoria: s(r.categoria) }))
}

export function normAlocacao(rows) {
  return (rows ?? []).map((r) => ({
    unidade_id: r.unidade_id,
    sku: s(r.sku),
    fabrica_origem: s(r.fabrica_origem),
    embalagem: s(r.embalagem),
    semana: s(r.semana),
    fornecimento_hl: n(r.fornecimento_hl),
  }))
}

/**
 * Demanda aprovada do mês por (unidade, sku), de vw_marc_demanda_mes (script 136).
 * demanda > 0 ⇒ o SKU tem demanda aprovada naquele CD. SKU ausente ⇒ sem demanda.
 */
export function normDemandaMes(rows) {
  return (rows ?? []).map((r) => ({
    unidade_id: r.unidade_id,
    sku: s(r.sku),
    demanda: n(r.demanda),
  }))
}

export function normVendaPonderada(rows) {
  return (rows ?? []).map((r) => ({
    unidade_id: r.unidade_id,
    sku: s(r.sku),
    venda_ponderada_dia: n(r.venda_ponderada_dia),
    venda_1m: n(r.venda_1m),
    venda_2m: n(r.venda_2m),
    venda_3m: n(r.venda_3m),
  }))
}

// ─── I/O ────────────────────────────────────────────────────────────────────

/**
 * Lê TODAS as páginas de uma consulta (contorna o teto de 1000 linhas do
 * servidor). `buildQuery` deve devolver um PostgREST builder a cada chamada.
 * Erro de qualquer página é propagado (não vira lista vazia) — ver dbChunk.js.
 */
export async function fetchAllPages(buildQuery, pageSize = 1000) {
  const out = []
  let from = 0
  for (;;) {
    const { data, error } = await buildQuery().range(from, from + pageSize - 1)
    if (error) throw error
    if (!data || data.length === 0) break
    out.push(...data)
    if (data.length < pageSize) break
    from += pageSize
  }
  return out
}

/**
 * Marcação do operador para validar, de vw_marc_validacao (sobre pedidos).
 * Já no formato que validarMarcacao() consome.
 */
export async function carregarMarcacaoValidacao(supabase, { unidadeId, data } = {}) {
  return fetchAllPages(() => {
    let q = supabase.from('vw_marc_validacao')
      .select('data_puxada, unidade_id, revenda, fabrica, sku, descricao, qtd_paletes_marcado, qtd_caixas_marcado')
    if (data) q = q.eq('data_puxada', data)
    if (unidadeId) q = q.eq('unidade_id', unidadeId)
    return q
  })
}

/** data_ref mais recente de uma tabela snapshot (null se vazia). */
async function maxDataRef(supabase, tabela) {
  const { data, error } = await supabase
    .from(tabela).select('data_ref').order('data_ref', { ascending: false }).limit(1)
  if (error) throw error
  return data?.[0]?.data_ref ?? null
}

/**
 * Carrega e normaliza tudo que o motor precisa. Opcionalmente escopado a um CD.
 *
 * @param {object} supabase  cliente supabase-js
 * @param {object} [opts]    { unidadeId, mesAtual }
 * @returns {Promise<object>} dados no formato do motor (ver calculo.js)
 */
export async function carregarDadosMarcacao(supabase, opts = {}) {
  const { unidadeId, mesAtual } = opts
  const porUnidade = (q) => (unidadeId ? q.eq('unidade_id', unidadeId) : q)

  const [dataEstoque] = await Promise.all([maxDataRef(supabase, 'pe_estoque')])

  // Baixa automática da venda acordada: PENDENTE cujo puxado já alcançou o
  // reservado vira ATENDIDA no banco (script 135). Best-effort — não derruba o
  // load se a função ainda não existir no Supabase ou num cliente sem .rpc.
  if (typeof supabase.rpc === 'function') {
    try { await supabase.rpc('marc_sol_comercial_baixar') } catch { /* segue com o saldo */ }
  }

  const [
    estoqueRows, politicaRows, cadastroRows, solRows,
    d0d1Rows, sazRows, curvaRows, stockoutRows, vpRows, alocRows, demandaRows,
  ] = await Promise.all([
    dataEstoque
      ? fetchAllPages(() => porUnidade(
          supabase.from('pe_estoque')
            .select('unidade_id, sku, nome_prod, estoque_hl, venda_hl_dia')
            .eq('data_ref', dataEstoque)))
      : Promise.resolve([]),
    fetchAllPages(() => porUnidade(
      supabase.from('pe_politica')
        .select('unidade_id, sku, mes, min_dias, obj_dias, max_dias, min_hl, obj_hl, max_hl, min_pl, obj_pl, max_pl, demanda_hl'))),
    fetchAllPages(() =>
      supabase.from('produtos_catalogo')
        .select('codigo, descricao, embalagem, empresa, linha_marca, caixas_pallet, nr_fator_conversao')),
    fetchAllPages(() => porUnidade(
      supabase.from('vw_marc_sol_comercial_saldo')
        .select('unidade_id, sku, restante_paletes').gt('restante_paletes', 0))),
    fetchAllPages(() => porUnidade(
      supabase.from('vw_marc_d0d1').select('unidade_id, sku, data_marcacao, qtd_paletes, qtd_caixas'))),
    fetchAllPages(() => porUnidade(
      supabase.from('marc_sazonalidade').select('unidade_id, sku, data_inicio, data_fim, tendencia'))),
    fetchAllPages(() => porUnidade(
      supabase.from('marc_curva_abc').select('unidade_id, sku, curva, categoria'))),
    maxDataRef(supabase, 'pe_stockout').then((d) =>
      d ? fetchAllPages(() => supabase.from('pe_stockout').select('sku, categoria').eq('data_ref', d)) : []),
    fetchAllPages(() => porUnidade(
      supabase.from('marc_venda_ponderada').select('unidade_id, sku, venda_ponderada_dia, venda_1m, venda_2m, venda_3m'))),
    fetchAllPages(() => porUnidade(
      supabase.from('marc_alocacao').select('unidade_id, sku, fabrica_origem, embalagem, semana, fornecimento_hl'))),
    fetchAllPages(() => porUnidade(
      supabase.from('vw_marc_demanda_mes').select('unidade_id, sku, demanda'))),
  ])

  return {
    estoque: normEstoque(estoqueRows),
    politica: normPolitica(politicaRows, mesAtual),
    cadastro: normCadastro(cadastroRows),
    solComercial: normSolComercial(solRows),
    d0d1: normD0D1(d0d1Rows),
    sazonalidade: normSazonalidade(sazRows),
    curva: normCurva(curvaRows),
    stockout: normStockout(stockoutRows),
    vendaPonderada: normVendaPonderada(vpRows),
    alocacao: normAlocacao(alocRows),
    demandaMes: normDemandaMes(demandaRows),
    _data_ref: dataEstoque,
  }
}
