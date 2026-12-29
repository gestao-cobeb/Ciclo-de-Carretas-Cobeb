/**
 * Motor de puxada do "Agente de Marcação" — porta de tools/stock_calculator.py
 * (projeto AGENTE DE PUXADA) para o Ciclo, rodando em HL com saída em PALETES.
 *
 * POR QUE HL: a cobertura (dias = estoque / venda_dia) é invariante à unidade —
 * dá o mesmo número em HL ou caixas. A fonte (Painel de Estoque) entrega estoque,
 * venda/dia e demanda já em HL, e a política já em paletes e HL. Então o núcleo
 * roda em HL (zero conversão) e só a SAÍDA (quantos paletes marcar) e a trava de
 * máximo saem em paletes, via hlPorPalete().
 *
 * Decisão de lead time: toda decisão usa o estoque PROJETADO no recebimento
 * (hoje + LEAD_TIME_DIAS), não o estoque atual — um item no objetivo hoje já
 * pode ser crítico no recebimento.
 *
 * Funções puras (sem React/Supabase), testadas em calculo.test.js (node --test).
 *
 * Formato de `dados` (arrays já normalizados pelo loader que lê do Supabase):
 *   estoque:      [{ unidade_id, sku, estoque_hl, venda_hl_dia, nome }]      (pe_estoque)
 *   politica:     [{ unidade_id, sku, min_dias, obj_dias, max_dias,
 *                    min_hl, obj_hl, max_hl, min_pl, obj_pl, max_pl, demanda_hl }] (pe_politica)
 *   cadastro:     [{ sku, descricao, embalagem, empresa, linha_marca,
 *                    fator_hecto, caixas_pallet }]                           (produtos_catalogo)
 *   solComercial: [{ unidade_id, sku, quantidade_paletes, status }]         (marc_sol_comercial)
 *   d0d1:         [{ unidade_id, sku, data_marcacao, qtd_paletes, qtd_caixas }] (vw_marc_d0d1)
 *   sazonalidade: [{ unidade_id, sku, data_inicio, data_fim, tendencia }]   (marc_sazonalidade)
 *   curva:        [{ unidade_id, sku, curva, categoria }]                    (marc_curva_abc)
 *   stockout:     [{ sku, categoria }]                                       (pe_stockout)
 */

// D+3: decisão do Lucas (diagnóstico da puxada, 14/12/2026). A cor da cobertura na
// tela de Marcação (corDias) usa esta mesma constante como folga.
export const LEAD_TIME_DIAS = 3

// ─── utils ────────────────────────────────────────────────────────────────────
const r1 = (n) => Math.round(n * 10) / 10
const k = (u, s) => `${u}|${s}`
const num = (v) => (v == null || v === '' || Number.isNaN(Number(v)) ? 0 : Number(v))

/** Indexa um array por (unidade_id, sku) → registro (o último vence). */
function indexUS(arr) {
  const m = new Map()
  for (const row of arr ?? []) m.set(k(row.unidade_id, row.sku), row)
  return m
}
/** Indexa por sku → registro. */
function indexSku(arr) {
  const m = new Map()
  for (const row of arr ?? []) m.set(String(row.sku), row)
  return m
}

/** Cobertura em dias. venda_dia<=0 → 999 (sem giro). */
export function diasEstoque(hl, vendaDia) {
  if (!(vendaDia > 0)) return 999
  return r1(hl / vendaDia)
}

/**
 * HL por palete do SKU. Preferência: razão obj_hl/obj_pl da própria política
 * (vem da mesma fonte, por SKU×CD). Fallback: fator_hecto (HL/caixa) ×
 * caixas_pallet (caixas/palete) do cadastro. null se indeterminável.
 */
export function hlPorPalete(pol, cad) {
  if (pol && num(pol.obj_pl) > 0 && num(pol.obj_hl) > 0) return num(pol.obj_hl) / num(pol.obj_pl)
  if (cad && num(cad.fator_hecto) > 0 && num(cad.caixas_pallet) > 0) {
    return num(cad.fator_hecto) * num(cad.caixas_pallet)
  }
  return null
}

/** Normaliza o campo tendência → '' | 'bloqueio' | 'alta' | 'queda'. */
export function normTendencia(t) {
  const s = String(t ?? '').trim().toLowerCase()
  if (s.includes('bloque')) return 'bloqueio'
  if (s.includes('alta')) return 'alta'
  if (s.includes('queda') || s.includes('baixa')) return 'queda'
  return ''
}

function toDate(v) {
  if (!v) return null
  if (v instanceof Date) return new Date(v.getFullYear(), v.getMonth(), v.getDate())
  const s = String(v).slice(0, 10)
  const m = s.includes('/')
    ? s.split('/').reverse() // dd/mm/aaaa → [aaaa,mm,dd]
    : s.split('-')           // aaaa-mm-dd
  const [y, mo, d] = m.map(Number)
  if (!y || !mo || !d) return null
  return new Date(y, mo - 1, d)
}

/**
 * Mapa (unidade_id|sku) → tendência das sazonalidades cuja janela inclui hoje.
 * Janela aberta (sem data_inicio/data_fim) vale indefinidamente.
 *   bloqueio → fora do plano · alta → alvo=máximo · queda → alvo=objetivo.
 */
export function sazonalidadeAtiva(sazonalidades, hoje = new Date()) {
  const h = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate())
  const out = new Map()
  for (const r of sazonalidades ?? []) {
    const tend = normTendencia(r.tendencia)
    if (!tend) continue
    const di = toDate(r.data_inicio)
    const dfim = toDate(r.data_fim)
    if ((di === null || di <= h) && (dfim === null || h <= dfim)) {
      out.set(k(r.unidade_id, r.sku), tend)
    }
  }
  return out
}

/** Caixas comprometidas em solicitações comerciais PENDENTES → HL. */
function solComerciaisHl(solPorUS, unidade, sku, hpp) {
  const row = solPorUS.get(k(unidade, sku))
  if (!row || String(row.status ?? '').toUpperCase() !== 'PENDENTE') return 0
  if (!(hpp > 0)) return 0
  return num(row.quantidade_paletes) * hpp
}

/** Volume D0/D1 (hoje/amanhã) em HL + paletes + caixas. Prefere caixas×fator_hecto. */
function marcacaoD01(d0d1, unidade, sku, hpp, fatorHecto, hoje) {
  const h = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate())
  const amanha = new Date(h); amanha.setDate(h.getDate() + 1)
  let pal = 0, hl = 0, caixas = 0, d0cx = 0, d1cx = 0, d0pal = 0, d1pal = 0
  for (const r of d0d1 ?? []) {
    if (r.unidade_id !== unidade || String(r.sku) !== String(sku)) continue
    const dm = toDate(r.data_marcacao)
    if (!dm) continue
    const ehD0 = dm.getTime() === h.getTime()
    const ehD1 = dm.getTime() === amanha.getTime()
    if (ehD0 || ehD1) {
      const p = num(r.qtd_paletes)
      const cx = num(r.qtd_caixas)
      pal += p
      caixas += cx
      if (ehD0) { d0cx += cx; d0pal += p } else { d1cx += cx; d1pal += p }
      if (cx > 0 && fatorHecto > 0) hl += cx * fatorHecto
      else if (hpp > 0) hl += p * hpp
    }
  }
  return { paletes: pal, hl, caixas, d0_caixas: d0cx, d1_caixas: d1cx, d0_paletes: d0pal, d1_paletes: d1pal }
}

/** Converte HL → caixas via fator_hecto (HL por caixa). null se indeterminável. */
const hlParaCx = (hl, fatorHecto) => (fatorHecto > 0 ? Math.round((hl / fatorHecto) * 10) / 10 : null)

/**
 * Estimativa de venda/dia (HL) para produto sem giro, via demanda oficial:
 *   demanda_hl / 30. (Em HL não há conversão por fator_hecto.)
 * TODO: cascata de família/marca/embalagem+curva do Python fica para v2.
 */
export function estimarVendaProdutoNovo(pol) {
  const dem = num(pol?.demanda_hl)
  if (dem > 0) {
    const vdia = r1(dem / 30)
    if (vdia > 0) return { venda: vdia, metodo: `Demanda oficial ${dem} HL / 30 dias` }
  }
  return { venda: 0, metodo: 'sem dados suficientes' }
}

/**
 * Sugestão de puxada do dia, por SKU×CD, em PALETES.
 * Itera pe_estoque (que já traz estoque_hl E venda_hl_dia, inclusive estoque 0),
 * então não há o "segundo passe" de venda-sem-estoque do Python.
 *
 * @param {object} dados  ver cabeçalho do arquivo
 * @param {object} [opts] { unidade, hoje }
 * @returns {Array} sugestões ordenadas por urgência
 */
export function sugerirPuxadaDiaria(dados, opts = {}) {
  const hoje = opts.hoje ?? new Date()
  const polUS = indexUS(dados.politica)
  const cadSku = indexSku(dados.cadastro)
  const solUS = indexUS(dados.solComercial)
  const curvaUS = indexUS(dados.curva)
  const vpUS = indexUS(dados.vendaPonderada)
  const alocUS = indexUS(dados.alocacao)
  const demUS = indexUS(dados.demandaMes)
  const saz = sazonalidadeAtiva(dados.sazonalidade, hoje)
  const stockoutSku = indexSku(dados.stockout)

  const sugestoes = []
  for (const est of dados.estoque ?? []) {
    const unidade = est.unidade_id
    const sku = est.sku
    if (opts.unidade && unidade !== opts.unidade) continue

    // Sazonalidade BLOQUEIO: fora do plano
    const tend = saz.get(k(unidade, sku)) ?? ''
    if (tend === 'bloqueio') continue

    let pol = polUS.get(k(unidade, sku))
    let politicaPadrao = false
    const cad = cadSku.get(String(sku))
    const hpp = hlPorPalete(pol, cad)
    const fatorHecto = num(cad?.fator_hecto)

    // Base de venda da conta = VENDA DO PAINEL (venda/dia do portal da Cobeb, já
    // em HL). Decisão do Lucas (16/12/2026): dias e sugestão usam a venda/dia (cx)
    // do Painel, não mais a ponderada dos 3 meses. EXCEÇÃO (16/12/2026): quando o
    // Painel está ZERADO (SKU sem venda no portal), cai para a venda ponderada —
    // só nesse caso — para não tratar o SKU como sem giro. A ponderada segue
    // também como coluna de referência e no indicador de tendência.
    const vendaPainelHl = num(est.venda_hl_dia)
    const vendaPondCx = vpUS.get(k(unidade, sku))?.venda_ponderada_dia ?? null
    const vendaPondHl = (vendaPondCx != null && vendaPondCx > 0 && fatorHecto > 0) ? vendaPondCx * fatorHecto : 0
    let vendaDia = vendaPainelHl > 0 ? vendaPainelHl : vendaPondHl
    let baseVenda = vendaPainelHl > 0 ? 'painel' : vendaPondHl > 0 ? 'ponderada' : 'painel'
    let produtoNovo = false
    let estimativaInfo = null
    if (vendaDia <= 0) {
      const e = estimarVendaProdutoNovo(pol)
      if (e.venda > 0) { vendaDia = e.venda; produtoNovo = true; baseVenda = 'demanda'; estimativaInfo = e.metodo }
    }

    const descricao = cad?.descricao ?? est.nome ?? ''
    const embalagem = String(cad?.embalagem ?? '').trim().toUpperCase()
    const curvaRow = curvaUS.get(k(unidade, sku))
    const curva = curvaRow?.curva ?? '?'
    const cestaFoco = stockoutSku.has(String(sku))
    const fabrica = alocUS.get(k(unidade, sku))?.fabrica_origem ?? ''

    // Demanda aprovada do mês (vw_marc_demanda_mes): >0 = SKU tem demanda neste CD.
    const demandaMes = num(demUS.get(k(unidade, sku))?.demanda)
    const temDemanda = demandaMes > 0

    const estoqueBrutoHl = num(est.estoque_hl)

    // Sem giro mesmo após estimativa → entra SEM HISTÓRICO (pal=0)
    if (vendaDia <= 0) {
      const estCxSH = hlParaCx(estoqueBrutoHl, fatorHecto)
      sugestoes.push({
        unidade_id: unidade, sku, descricao, embalagem, empresa: cad?.empresa ?? '', fabrica, curva, cesta_foco: cestaFoco,
        dias_atual: 999, dias_com_d01: 999, dias_no_recebimento: 999, lead_time_dias: LEAD_TIME_DIAS,
        paletes_sugeridos: 0, base_venda: baseVenda,
        obj_dias: num(pol?.obj_dias) || 7, min_dias: num(pol?.min_dias), max_dias: num(pol?.max_dias) || 999,
        urgencia: 'SEM HISTÓRICO',
        venda_dia_hl: 0, venda_dia_cx: 0,
        venda_pond_cx: vendaPondCx == null ? null : r1(vendaPondCx),
        venda_tendencia: null, venda_delta_pct: null,
        estoque_hl: estoqueBrutoHl, estoque_cx: estCxSH,
        d0_caixas: 0, d1_caixas: 0, d0_paletes: 0, d1_paletes: 0, d01_caixas: 0, saldo_efetivo_cx: estCxSH,
        hl_por_palete: hpp, produto_novo: false, estimativa_info: null, marcacao_d01_paletes: 0,
        tem_demanda: temDemanda, demanda_mes: demandaMes,
      })
      continue
    }

    // Sem política cadastrada:
    //   • COM demanda do mês → usa política PADRÃO (mín 4 / obj 10 / máx 14) e
    //     calcula normalmente (regra do Lucas); marca politica_padrao.
    //   • SEM demanda → entra como SEM POLÍTICA (pal=0), visível e sinalizado, para
    //     não sumir calado (ex.: stockout sem política = ruptura).
    if (!pol && temDemanda) {
      pol = { min_dias: 4, obj_dias: 10, max_dias: 14 }
      politicaPadrao = true
    }
    if (!pol) {
      const estCxSP = hlParaCx(estoqueBrutoHl, fatorHecto)
      const diasSP = diasEstoque(estoqueBrutoHl, vendaDia)
      sugestoes.push({
        unidade_id: unidade, sku, descricao, embalagem, empresa: cad?.empresa ?? '', fabrica, curva, cesta_foco: cestaFoco,
        dias_atual: diasSP, dias_com_d01: diasSP, dias_no_recebimento: 999, lead_time_dias: LEAD_TIME_DIAS,
        paletes_sugeridos: 0, base_venda: baseVenda,
        obj_dias: 0, min_dias: 0, max_dias: 999,
        urgencia: 'SEM POLÍTICA',
        venda_dia_hl: r1(vendaPainelHl), venda_dia_cx: hlParaCx(vendaPainelHl, fatorHecto),
        venda_pond_cx: vendaPondCx == null ? null : r1(vendaPondCx),
        venda_tendencia: null, venda_delta_pct: null,
        estoque_hl: estoqueBrutoHl, estoque_cx: estCxSP,
        d0_caixas: 0, d1_caixas: 0, d0_paletes: 0, d1_paletes: 0, d01_caixas: 0, saldo_efetivo_cx: estCxSP,
        hl_por_palete: hpp, produto_novo: false, estimativa_info: null, marcacao_d01_paletes: 0,
        tem_demanda: temDemanda, demanda_mes: demandaMes,
      })
      continue
    }

    const objDias = num(pol.obj_dias) || 7
    const minDias = num(pol.min_dias)
    const maxDias = num(pol.max_dias) || 999

    // VENDA ACORDADA (Solicitação Comercial): restante reservado, em HL. Entra de
    // DOIS jeitos distintos — não confundir (ver script 135):
    //   • DIAS/URGÊNCIA: sai do disponível (estoque líquido) → fica CRÍTICO quando
    //     o comprometido não cabe no estoque. É só exibição/urgência.
    //   • ALVO/PALETES: é DEMANDA somada ao objetivo e ao teto, calculada sobre o
    //     estoque FÍSICO (bruto) → puxa ACIMA do max_dias para cobrir o acordo.
    //     Somar solHl nos dois lados (obj e teto) é o que fura a trava do máximo
    //     sem liberar excesso para quem NÃO tem reserva.
    // GATE: a reserva só vale se o SKU tem demanda aprovada do mês neste CD. Sem
    // demanda, a solicitação é inerte (não desconta, não puxa) — fica só o aviso
    // "Sem demanda" para o solicitante (regra de negócio, ver script 136).
    const solHl = temDemanda ? solComerciaisHl(solUS, unidade, sku, hpp) : 0
    const estoqueRealHl = Math.max(0, estoqueBrutoHl - solHl)
    const diasAtual = diasEstoque(estoqueRealHl, vendaDia)

    // D0/D1 em trânsito somam ao estoque projetado (evita marcação duplicada)
    const d01 = marcacaoD01(dados.d0d1, unidade, sku, hpp, fatorHecto, hoje)
    const estoqueComD01 = estoqueRealHl + d01.hl
    // "Dias c/ D0/D1" do relatório: cobertura com o que vem, SEM descontar lead time.
    const diasComD01 = diasEstoque(estoqueComD01, vendaDia)

    // Estoque projetado no recebimento (após lead time) — base da URGÊNCIA (líquido).
    const estReceb = Math.max(0, estoqueComD01 - vendaDia * LEAD_TIME_DIAS)
    const diasReceb = diasEstoque(estReceb, vendaDia)

    // Estoque físico projetado (NÃO desconta a reserva) — base do ALVO em paletes.
    // Sem reserva, é idêntico a estReceb → comportamento inalterado.
    const estRecebFisico = Math.max(0, estoqueBrutoHl + d01.hl - vendaDia * LEAD_TIME_DIAS)

    // Alvo em HL (ALTA força o máximo). A reserva (solHl) soma ao objetivo E ao
    // teto → a parcela acordada fura o max_dias; cobertura normal segue travada.
    const alvoDias = tend === 'alta' ? maxDias : objDias
    const maxSafeHl = Math.max(0, maxDias * vendaDia + solHl - estRecebFisico)
    const hlParaObj = Math.max(0, alvoDias * vendaDia + solHl - estRecebFisico)

    let paletesSugeridos = 0
    if (hpp > 0) {
      const rawObj = hlParaObj / hpp          // necessidade contínua até o alvo
      const rawMax = maxSafeHl / hpp          // teto contínuo (trava do máximo)
      const rawSug = Math.min(rawObj, rawMax)
      // Regra: necessidade real porém menor que 1 palete → marca 1 (não dá pra
      // marcar fração). Para ≥1, mantém ceil(objetivo) limitado por floor(máximo).
      paletesSugeridos = rawSug <= 0 ? 0
        : rawSug < 1 ? 1
          : Math.min(Math.ceil(rawObj), Math.floor(rawMax))
    }

    // Urgência pela cobertura projetada no recebimento
    let urgencia
    if (diasReceb <= 0) urgencia = 'CRÍTICO'
    else if (produtoNovo && diasReceb < minDias) urgencia = 'CRÍTICO'
    else if (diasReceb < minDias) urgencia = 'ALTO'
    else if (produtoNovo && diasReceb < objDias) urgencia = 'ALTO'
    else if (diasReceb < objDias) urgencia = 'MÉDIO'
    else urgencia = 'OK'
    if (tend === 'alta' && urgencia === 'OK' && paletesSugeridos > 0) urgencia = 'SAZ.ALTA'

    const estoqueCx = hlParaCx(estoqueRealHl, fatorHecto)
    const vendaPainelCx = hlParaCx(vendaPainelHl, fatorHecto)
    const d01Cx = d01.caixas || hlParaCx(d01.hl, fatorHecto) || 0
    const saldoEfetivoCx = estoqueCx == null ? null : r1(estoqueCx + d01Cx)

    // Tendência: venda atual do Painel vs ponderada dos 3 meses.
    // alta = vendendo MAIS que a média recente; baixa = menos.
    let vendaTendencia = null, vendaDeltaPct = null
    if (vendaPondCx != null && vendaPondCx > 0 && vendaPainelCx != null) {
      vendaDeltaPct = r1(((vendaPainelCx - vendaPondCx) / vendaPondCx) * 100)
      vendaTendencia = vendaDeltaPct > 10 ? 'alta' : vendaDeltaPct < -10 ? 'baixa' : 'estavel'
    }

    sugestoes.push({
      unidade_id: unidade, sku, descricao, embalagem, empresa: cad?.empresa ?? '', fabrica, curva, cesta_foco: cestaFoco,
      dias_atual: diasAtual, dias_com_d01: diasComD01, dias_no_recebimento: diasReceb, lead_time_dias: LEAD_TIME_DIAS,
      paletes_sugeridos: paletesSugeridos, base_venda: baseVenda,
      obj_dias: objDias, min_dias: minDias, max_dias: maxDias,
      urgencia, sazonalidade: tend,
      venda_dia_hl: r1(vendaPainelHl), venda_dia_cx: vendaPainelCx,
      venda_pond_cx: vendaPondCx == null ? null : r1(vendaPondCx),
      venda_tendencia: vendaTendencia, venda_delta_pct: vendaDeltaPct,
      estoque_hl: estoqueRealHl, estoque_cx: estoqueCx,
      estoque_pl: hpp > 0 ? r1(estoqueRealHl / hpp) : null,
      sol_comercial_pl: hpp > 0 ? r1(solHl / hpp) : 0,   // venda acordada restante (paletes)
      tem_demanda: temDemanda, demanda_mes: demandaMes,  // demanda aprovada do mês neste CD
      politica_padrao: politicaPadrao,                   // usou mín4/obj10/máx14 por falta de cadastro
      max_pl: hpp > 0 && vendaDia > 0 ? r1((maxDias * vendaDia) / hpp) : null,
      obj_pl: hpp > 0 && vendaDia > 0 ? r1((objDias * vendaDia) / hpp) : null,
      d0_caixas: r1(d01.d0_caixas), d1_caixas: r1(d01.d1_caixas),
      d0_paletes: r1(d01.d0_paletes), d1_paletes: r1(d01.d1_paletes),
      d01_caixas: r1(d01Cx), saldo_efetivo_cx: saldoEfetivoCx,
      hl_por_palete: hpp, produto_novo: produtoNovo, estimativa_info: estimativaInfo,
      marcacao_d01_paletes: r1(d01.paletes),
    })
  }

  const ordem = { 'CRÍTICO': 0, 'ALTO': 1, 'MÉDIO': 2, 'SAZ.ALTA': 3, 'OK': 4, 'SEM HISTÓRICO': 5, 'SEM POLÍTICA': 6 }
  sugestoes.sort((a, b) =>
    (ordem[a.urgencia] ?? 9) - (ordem[b.urgencia] ?? 9) ||
    (b.produto_novo === true) - (a.produto_novo === true) ||
    a.dias_no_recebimento - b.dias_no_recebimento
  )
  return sugestoes
}

/**
 * Valida a marcação do dia (vinda de vw_marc_validacao): o volume marcado é uma
 * ENTRADA futura de estoque. Em HL. Agrega por (unidade, sku, data_puxada).
 *
 * @param {Array} marcacoes [{ unidade_id, sku, descricao, fabrica, data_puxada,
 *                             qtd_paletes_marcado, qtd_caixas_marcado }]
 * @param {object} dados
 * @param {Set}  [shelfSkus]
 */
export function validarMarcacao(marcacoes, dados, shelfSkus = new Set(), opts = {}) {
  if (!marcacoes || marcacoes.length === 0) return []
  const hoje = opts.hoje ?? new Date()
  const h = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate())

  const estUS = indexUS(dados.estoque)
  const polUS = indexUS(dados.politica)
  const cadSku = indexSku(dados.cadastro)
  const solUS = indexUS(dados.solComercial)
  const vpUS = indexUS(dados.vendaPonderada)

  // Agrega duplicatas por (unidade, sku, data_puxada)
  const agg = new Map()
  for (const m of marcacoes) {
    const gk = `${m.unidade_id}|${m.sku}|${m.data_puxada}`
    const cur = agg.get(gk) ?? {
      unidade_id: m.unidade_id, sku: m.sku, descricao: m.descricao, fabrica: m.fabrica,
      data_puxada: m.data_puxada, qtd_paletes: 0, qtd_caixas: 0,
    }
    cur.qtd_paletes += num(m.qtd_paletes_marcado)
    cur.qtd_caixas += num(m.qtd_caixas_marcado)
    agg.set(gk, cur)
  }

  const out = []
  for (const row of agg.values()) {
    const { unidade_id: unidade, sku } = row
    const est = estUS.get(k(unidade, sku))
    const pol = polUS.get(k(unidade, sku))
    const cad = cadSku.get(String(sku))
    const hpp = hlPorPalete(pol, cad)
    const fatorHecto = num(cad?.fator_hecto)

    // Mesma base da sugestão: venda do Painel; Painel zerado → ponderada (3 meses).
    const vendaPainelHl = num(est?.venda_hl_dia)
    const vendaPondCx = vpUS.get(k(unidade, sku))?.venda_ponderada_dia ?? null
    const vendaPondHl = (vendaPondCx != null && vendaPondCx > 0 && fatorHecto > 0) ? vendaPondCx * fatorHecto : 0
    const vendaDia = vendaPainelHl > 0 ? vendaPainelHl : vendaPondHl
    const estoqueBrutoHl = num(est?.estoque_hl)
    const solHl = solComerciaisHl(solUS, unidade, sku, hpp)
    const estoqueDispHl = Math.max(0, estoqueBrutoHl - solHl)

    // Volume marcado → HL (caixas×fator_hecto preferido; senão paletes×hpp)
    let marcadoHl = 0
    if (row.qtd_caixas > 0 && fatorHecto > 0) marcadoHl = row.qtd_caixas * fatorHecto
    else if (hpp > 0) marcadoHl = row.qtd_paletes * hpp

    const dp = toDate(row.data_puxada)
    const diasAtePuxada = dp ? Math.max(0, Math.round((dp - h) / 86400000)) : 0
    const consumo = r1(vendaDia * diasAtePuxada)
    const estoqueNaChegada = r1(estoqueDispHl - consumo)
    const rupturaAntes = estoqueNaChegada < 0
    const estoqueApos = r1(estoqueNaChegada + marcadoHl)

    const diasAtual = vendaDia > 0 ? r1(estoqueDispHl / vendaDia) : 999
    const diasApos = vendaDia > 0 ? r1(estoqueApos / vendaDia) : 999

    const minDias = num(pol?.min_dias)
    const maxDias = num(pol?.max_dias) || 999
    const objDias = num(pol?.obj_dias) || 7

    let status
    if (diasApos > maxDias) status = 'EXCESSO'
    else if (diasApos < minDias) status = 'ABAIXO DO MÍNIMO'
    else status = 'OK'
    if (rupturaAntes) status = status === 'OK' ? 'RUPTURA ANTES DO RECEBIMENTO' : `RUPTURA + ${status}`

    out.push({
      unidade_id: unidade, sku, descricao: row.descricao, fabrica: row.fabrica,
      data_puxada: row.data_puxada, dias_ate_puxada: diasAtePuxada,
      qtd_paletes_marcado: row.qtd_paletes, qtd_caixas_marcado: row.qtd_caixas,
      marcado_hl: r1(marcadoHl),
      estoque_disp_hl: r1(estoqueDispHl), consumo_ate_puxada: consumo,
      estoque_na_chegada: estoqueNaChegada, estoque_apos_pull: estoqueApos,
      estoque_disp_cx: hlParaCx(estoqueDispHl, fatorHecto),
      estoque_na_chegada_cx: hlParaCx(estoqueNaChegada, fatorHecto),
      estoque_apos_pull_cx: hlParaCx(estoqueApos, fatorHecto),
      hl_por_palete: hpp, venda_dia_hl: r1(vendaDia), venda_dia_cx: hlParaCx(vendaDia, fatorHecto),
      dias_atual: diasAtual, dias_apos: diasApos,
      min_dias: minDias, max_dias: maxDias, obj_dias: objDias,
      status, ruptura_antes: rupturaAntes, historico_shelf: shelfSkus.has(Number(sku)),
    })
  }
  return out
}

/**
 * Simula adicionar X paletes de um SKU num CD. Em HL, saída em dias/paletes.
 */
export function simularPuxada(dados, unidade, sku, paletes, opts = {}) {
  const hoje = opts.hoje ?? new Date()
  const est = indexUS(dados.estoque).get(k(unidade, sku))
  const pol = indexUS(dados.politica).get(k(unidade, sku))
  const cad = indexSku(dados.cadastro).get(String(sku))
  if (!cad && !est) return { erro: `SKU ${sku} não encontrado` }

  const hpp = hlPorPalete(pol, cad)
  if (!(hpp > 0)) return { erro: `Sem HL/palete para SKU ${sku} (falta política obj ou fator/caixas)` }

  const vendaDia = num(est?.venda_hl_dia)
  const estoqueBrutoHl = num(est?.estoque_hl)
  const solHl = solComerciaisHl(indexUS(dados.solComercial), unidade, sku, hpp)
  const estoqueRealHl = Math.max(0, estoqueBrutoHl - solHl)

  const minDias = num(pol?.min_dias)
  const maxDias = num(pol?.max_dias) || 999
  const objDias = num(pol?.obj_dias) || 7

  const addHl = paletes * hpp
  const estoqueAposHl = estoqueRealHl + addHl
  const diasAntes = diasEstoque(estoqueRealHl, vendaDia)
  const diasDepois = diasEstoque(estoqueAposHl, vendaDia)

  const palMax = Math.max(0, r1((maxDias * vendaDia - estoqueRealHl) / hpp))
  const palObj = Math.max(0, r1((objDias * vendaDia - estoqueRealHl) / hpp))
  const d01 = marcacaoD01(dados.d0d1, unidade, sku, hpp, num(cad?.fator_hecto), hoje)

  return {
    sku, descricao: cad?.descricao ?? est?.nome ?? '', unidade_id: unidade,
    estoque_hl: estoqueRealHl, venda_dia_hl: r1(vendaDia), hl_por_palete: r1(hpp),
    paletes_solicitados: paletes, hl_adicionado: r1(addHl), estoque_apos_hl: r1(estoqueAposHl),
    dias_antes: diasAntes, dias_depois: diasDepois,
    min_dias: minDias, obj_dias: objDias, max_dias: maxDias,
    excesso: diasDepois > maxDias, abaixo_minimo: diasDepois < minDias,
    paletes_para_obj: palObj, paletes_max_sem_excesso: palMax,
    marcacao_d01_paletes: r1(d01.paletes),
  }
}

const _URGORD = { 'CRÍTICO': 0, 'ALTO': 1, 'MÉDIO': 2, 'SAZ.ALTA': 3, 'OK': 4, 'SEM HISTÓRICO': 5, 'SEM POLÍTICA': 6 }

/**
 * Empacota os paletes sugeridos em "carros" (caminhões) por fábrica × CD.
 * First-fit: mantém o SKU inteiro quando cabe; só divide um SKU entre carros se
 * ele sozinho passa da capacidade. Ordena por urgência e depois por paletes.
 * SKU com `tem_demanda === false` (sem demanda aprovada do mês) é EXCLUÍDO do
 * agrupamento; linhas sem o campo (undefined) entram normalmente.
 *
 * @param {Array}  sugestoes saída de sugerirPuxadaDiaria
 * @param {number} capacidade paletes por carro (padrão 28)
 * @returns {Array} [{ id, fabrica, unidade_id, itens:[{...s, pal_no_carro}], total, ocupacao }]
 */
export function montarCarros(sugestoes, capacidade = 28) {
  const grupos = new Map()
  for (const s of sugestoes ?? []) {
    if (!(s.paletes_sugeridos > 0)) continue
    if (s.tem_demanda === false) continue   // SKU sem demanda aprovada não entra no carro
    const key = `${s.fabrica || ''}|||${s.unidade_id}`
    if (!grupos.has(key)) grupos.set(key, [])
    grupos.get(key).push(s)
  }
  const carros = []
  let n = 0
  for (const [key, itens] of grupos) {
    const [fabrica, unidade_id] = key.split('|||')
    itens.sort((a, b) => (_URGORD[a.urgencia] ?? 9) - (_URGORD[b.urgencia] ?? 9) || b.paletes_sugeridos - a.paletes_sugeridos)
    let atual = null
    const novo = () => { atual = { id: ++n, fabrica, unidade_id, itens: [], total: 0 }; carros.push(atual) }
    for (const s of itens) {
      let restante = s.paletes_sugeridos
      while (restante > 0) {
        if (!atual || atual.total >= capacidade) novo()
        const espaco = capacidade - atual.total
        if (restante <= espaco) {
          atual.itens.push({ ...s, pal_no_carro: restante }); atual.total += restante; restante = 0
        } else if (s.paletes_sugeridos <= capacidade) {
          novo() // não cabe inteiro aqui, mas cabe num carro novo
        } else {
          atual.itens.push({ ...s, pal_no_carro: espaco }); atual.total += espaco; restante -= espaco; novo()
        }
      }
    }
  }
  return carros.map((c) => ({ ...c, ocupacao: capacidade > 0 ? c.total / capacidade : 0 }))
}
