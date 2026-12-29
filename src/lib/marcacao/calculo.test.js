/**
 * Testes de paridade do motor de puxada (node --test).
 * Portados de tests/test_stock_calculator.py (AGENTE DE PUXADA), em HL/paletes.
 *
 * Cenário-base: hpp = 7 HL/palete (obj_hl=70, obj_pl=10); venda = 10 HL/dia;
 * política min=3 obj=7 max=14; LEAD_TIME=3 (D+3).
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  diasEstoque, hlPorPalete, normTendencia, sazonalidadeAtiva,
  sugerirPuxadaDiaria, validarMarcacao, simularPuxada, montarCarros, LEAD_TIME_DIAS,
} from './calculo.js'

const HOJE = new Date(2026, 11, 4) // 2026-12-04, determinístico
const addDias = (n) => {
  const d = new Date(HOJE); d.setDate(HOJE.getDate() + n)
  return d.toISOString().slice(0, 10)
}

// política-base com obj_hl/obj_pl → hpp=7
const pol = (over = {}) => ({
  unidade_id: 'U1', sku: 1, min_dias: 3, obj_dias: 7, max_dias: 14,
  obj_hl: 70, obj_pl: 10, demanda_hl: 0, ...over,
})
const estoque = (estoque_hl, venda_hl_dia = 10, over = {}) => ({
  unidade_id: 'U1', sku: 1, estoque_hl, venda_hl_dia, nome: 'PROD 1', ...over,
})
const dados = (over = {}) => ({
  estoque: [], politica: [], cadastro: [], solComercial: [],
  d0d1: [], sazonalidade: [], curva: [], stockout: [], ...over,
})

// ─── diasEstoque ────────────────────────────────────────────────────────────
test('diasEstoque normal', () => assert.equal(diasEstoque(70, 10), 7))
test('diasEstoque arredonda 1 casa', () => assert.equal(diasEstoque(10, 3), 3.3))
test('diasEstoque estoque zero', () => assert.equal(diasEstoque(0, 10), 0))
test('diasEstoque venda zero → 999', () => assert.equal(diasEstoque(50, 0), 999))
test('diasEstoque venda negativa → 999', () => assert.equal(diasEstoque(50, -1), 999))

// ─── hlPorPalete ────────────────────────────────────────────────────────────
test('hlPorPalete da política (obj_hl/obj_pl)', () => assert.equal(hlPorPalete(pol(), null), 7))
test('hlPorPalete fallback fator×caixas', () =>
  assert.equal(hlPorPalete(null, { fator_hecto: 0.6, caixas_pallet: 100 }), 60))
test('hlPorPalete null quando indeterminável', () =>
  assert.equal(hlPorPalete(null, { fator_hecto: 0, caixas_pallet: 0 }), null))

// ─── normTendencia ──────────────────────────────────────────────────────────
test('normTendencia variantes', () => {
  assert.equal(normTendencia('Bloqueio'), 'bloqueio')
  assert.equal(normTendencia('ALTA'), 'alta')
  assert.equal(normTendencia('queda'), 'queda')
  assert.equal(normTendencia('baixa'), 'queda')
  assert.equal(normTendencia(''), '')
})

// ─── sazonalidadeAtiva ──────────────────────────────────────────────────────
test('sazonalidade dentro da janela', () => {
  const m = sazonalidadeAtiva([{ unidade_id: 'U1', sku: 1, data_inicio: addDias(-5), data_fim: addDias(5), tendencia: 'alta' }], HOJE)
  assert.equal(m.get('U1|1'), 'alta')
})
test('sazonalidade janela aberta vale sempre', () => {
  const m = sazonalidadeAtiva([{ unidade_id: 'U1', sku: 1, data_inicio: null, data_fim: null, tendencia: 'bloqueio' }], HOJE)
  assert.equal(m.get('U1|1'), 'bloqueio')
})
test('sazonalidade fora da janela não entra', () => {
  const m = sazonalidadeAtiva([{ unidade_id: 'U1', sku: 1, data_inicio: addDias(5), data_fim: addDias(10), tendencia: 'alta' }], HOJE)
  assert.equal(m.has('U1|1'), false)
})

// ─── sugerirPuxadaDiaria ────────────────────────────────────────────────────
test('produto abaixo do objetivo → sugere e urgência CRÍTICO (zera no recebimento)', () => {
  const r = sugerirPuxadaDiaria(dados({ estoque: [estoque(30)], politica: [pol()] }), { hoje: HOJE })
  assert.equal(r.length, 1)
  // estReceb = max(0, 30 - 10*3) = 0 (0 dia); hlParaObj = 70-0 = 70 → ceil(70/7)=10
  assert.equal(r[0].paletes_sugeridos, 10)
  assert.equal(r[0].dias_no_recebimento, 0)
  assert.equal(r[0].urgencia, 'CRÍTICO') // diasReceb <= 0
})

test('lead time D+3: estoque no recebimento = estoque c/ D0/D1 − venda/dia × 3 → ALTO', () => {
  const r = sugerirPuxadaDiaria(dados({
    estoque: [estoque(30)], politica: [pol()],
    d0d1: [{ unidade_id: 'U1', sku: 1, data_marcacao: addDias(0), qtd_paletes: 2, qtd_caixas: 0 }],
  }), { hoje: HOJE })
  // estoque c/ D0/D1 = 30 + 2×7 = 44 (4,4 dias); estReceb = 44 - 10×3 = 14 (1,4 dia)
  // hlParaObj = 70-14 = 56 → ceil(56/7)=8; maxSafe = 140-14 = 126 → floor=18 → 8
  assert.equal(r[0].lead_time_dias, 3)
  assert.equal(r[0].dias_com_d01, 4.4)
  assert.equal(r[0].dias_no_recebimento, 1.4)
  assert.equal(r[0].paletes_sugeridos, 8)
  assert.equal(r[0].urgencia, 'ALTO') // 1,4 < min(3)
})

test('paletes: usa a venda do PAINEL como base (ignora a ponderada)', () => {
  const d = dados({
    estoque: [estoque(30, 10)],                         // Painel 10 HL/dia
    politica: [pol()],                                   // hpp=7
    cadastro: [{ sku: 1, fator_hecto: 0.5 }],            // 0,5 HL/caixa
    vendaPonderada: [{ unidade_id: 'U1', sku: 1, venda_ponderada_dia: 40 }], // ponderada alta — IGNORADA
  })
  const r = sugerirPuxadaDiaria(d, { hoje: HOJE })
  // base = Painel 10 HL/dia → estReceb=max(0,30-30)=0 → hlParaObj=7×10=70 → ceil(70/7)=10
  assert.equal(r[0].base_venda, 'painel')
  assert.equal(r[0].paletes_sugeridos, 10)
})

test('base: ponderada abaixo de 2cx → usa a venda do Painel', () => {
  const d = dados({
    estoque: [estoque(30, 10)],
    politica: [pol()],
    cadastro: [{ sku: 1, fator_hecto: 0.5 }],
    vendaPonderada: [{ unidade_id: 'U1', sku: 1, venda_ponderada_dia: 1.5 }], // <2 → ignora
  })
  const r = sugerirPuxadaDiaria(d, { hoje: HOJE })
  assert.equal(r[0].base_venda, 'painel')
  assert.equal(r[0].paletes_sugeridos, 10)             // base Painel 10 HL/dia: estReceb 0 → ceil(70/7)
})

test('paletes: necessidade menor que 1 palete → marca 1', () => {
  // estoque 98, venda 10 → estReceb 68 (98-10×3); obj=7 (hlParaObj=2), max=7.1 (maxSafe=3); hpp=7
  // rawSug = min(2/7, 3/7) = 0,286 → regra sub-1 → 1
  const d = dados({ estoque: [estoque(98, 10)], politica: [pol({ obj_dias: 7, max_dias: 7.1 })] })
  const r = sugerirPuxadaDiaria(d, { hoje: HOJE })
  assert.equal(r[0].paletes_sugeridos, 1)
})

test('paletes: ponderada zero → cai pra venda do Painel', () => {
  const d = dados({
    estoque: [estoque(30, 10)],
    politica: [pol()],
    cadastro: [{ sku: 1, fator_hecto: 0.5 }],
    vendaPonderada: [{ unidade_id: 'U1', sku: 1, venda_ponderada_dia: 0 }],
  })
  const r = sugerirPuxadaDiaria(d, { hoje: HOJE })
  assert.equal(r[0].base_venda, 'painel')
  assert.equal(r[0].paletes_sugeridos, 10)              // base Painel 10 HL/dia: estReceb 0 → ceil(70/7)
})

test('base: Painel ZERADO → usa a venda ponderada (SKU sem venda no portal)', () => {
  const d = dados({
    estoque: [estoque(30, 0)],                          // Painel 0 → sem venda no portal
    politica: [pol()],                                   // hpp=7
    cadastro: [{ sku: 1, fator_hecto: 0.5 }],            // 0,5 HL/caixa
    vendaPonderada: [{ unidade_id: 'U1', sku: 1, venda_ponderada_dia: 20 }], // 20cx×0,5 = 10 HL/dia
  })
  const r = sugerirPuxadaDiaria(d, { hoje: HOJE })
  // Painel 0 → base ponderada 10 HL/dia → estReceb=max(0,30-30)=0 → ceil(70/7)=10
  assert.equal(r[0].base_venda, 'ponderada')
  assert.equal(r[0].paletes_sugeridos, 10)
})

test('produto acima do objetivo → sem sugestão, OK', () => {
  const r = sugerirPuxadaDiaria(dados({ estoque: [estoque(100)], politica: [pol()] }), { hoje: HOJE })
  assert.equal(r[0].paletes_sugeridos, 0)
  assert.equal(r[0].urgencia, 'OK')
})

test('trava de máximo: obj>max não estoura o máximo', () => {
  const r = sugerirPuxadaDiaria(dados({ estoque: [estoque(10)], politica: [pol({ obj_dias: 20, max_dias: 10 })] }), { hoje: HOJE })
  // estReceb=0; objPal=ceil(200/7)=29; maxPal=floor(100/7)=14 → min=14
  assert.equal(r[0].paletes_sugeridos, 14)
  assert.equal(r[0].urgencia, 'CRÍTICO') // diasReceb=0
})

test('sazonalidade bloqueio → fora do plano', () => {
  const r = sugerirPuxadaDiaria(dados({
    estoque: [estoque(30)], politica: [pol()],
    sazonalidade: [{ unidade_id: 'U1', sku: 1, data_inicio: null, data_fim: null, tendencia: 'bloqueio' }],
  }), { hoje: HOJE })
  assert.equal(r.length, 0)
})

test('sem política (com venda) → entra como SEM POLÍTICA, sem sugestão', () => {
  const r = sugerirPuxadaDiaria(dados({ estoque: [estoque(30)] }), { hoje: HOJE })
  assert.equal(r.length, 1)
  assert.equal(r[0].urgencia, 'SEM POLÍTICA')
  assert.equal(r[0].paletes_sugeridos, 0)
  assert.equal(r[0].estoque_hl, 30)
  assert.equal(r[0].dias_atual, 3)          // 30/10
})

test('sem política + cesta foco (stockout) SEM demanda → SEM POLÍTICA', () => {
  const r = sugerirPuxadaDiaria(dados({
    estoque: [estoque(1, 10)], politica: [], stockout: [{ sku: 1, categoria: 'STOCK OUT' }],
  }), { hoje: HOJE })
  assert.equal(r[0].urgencia, 'SEM POLÍTICA')
  assert.equal(r[0].cesta_foco, true)
})

test('sem política mas COM demanda → política padrão mín4/obj10/máx14', () => {
  const r = sugerirPuxadaDiaria(dados({
    estoque: [estoque(30, 10)], politica: [],
    cadastro: [{ sku: 1, fator_hecto: 0.5, caixas_pallet: 14 }],   // hpp = 7
    demandaMes: [{ unidade_id: 'U1', sku: 1, demanda: 100 }],
  }), { hoje: HOJE })
  assert.equal(r[0].politica_padrao, true)
  assert.equal(r[0].min_dias, 4)
  assert.equal(r[0].obj_dias, 10)
  assert.equal(r[0].max_dias, 14)
  assert.notEqual(r[0].urgencia, 'SEM POLÍTICA')
  assert.ok(r[0].paletes_sugeridos > 0)        // 3 dias < min 4 → puxa
})

test('sem venda e sem demanda → SEM HISTÓRICO', () => {
  const r = sugerirPuxadaDiaria(dados({ estoque: [estoque(5, 0)], politica: [pol()] }), { hoje: HOJE })
  assert.equal(r[0].urgencia, 'SEM HISTÓRICO')
  assert.equal(r[0].paletes_sugeridos, 0)
})

test('produto novo: venda estimada pela demanda (demanda_hl/30)', () => {
  // demanda 300 HL/mês → 10 HL/dia. estoque 0 → estReceb 0 → CRÍTICO
  const r = sugerirPuxadaDiaria(dados({ estoque: [estoque(0, 0)], politica: [pol({ demanda_hl: 300 })] }), { hoje: HOJE })
  assert.equal(r[0].produto_novo, true)
  assert.equal(r[0].base_venda, 'demanda')          // sem Painel nem ponderada → estimativa
  assert.equal(r[0].paletes_sugeridos, 10)          // base 10 HL/dia: ceil(7×10/7)=10
  assert.equal(r[0].urgencia, 'CRÍTICO')
})

test('D0/D1 cobre o gap → zera a sugestão', () => {
  const r = sugerirPuxadaDiaria(dados({
    estoque: [estoque(10)], politica: [pol()],
    d0d1: [{ unidade_id: 'U1', sku: 1, data_marcacao: addDias(0), qtd_paletes: 20, qtd_caixas: 0 }],
  }), { hoje: HOJE })
  // +20 pal × 7 = 140 HL; estReceb = 10+140-30 = 120 (12 dias > obj) → sem sugestão
  assert.equal(r[0].paletes_sugeridos, 0)
  assert.equal(r[0].marcacao_d01_paletes, 20)
  assert.equal(r[0].urgencia, 'OK')
})

test('solicitação comercial pendente desconta do estoque (com demanda)', () => {
  const r = sugerirPuxadaDiaria(dados({
    estoque: [estoque(100)], politica: [pol()],
    solComercial: [{ unidade_id: 'U1', sku: 1, quantidade_paletes: 10, status: 'PENDENTE' }],
    demandaMes: [{ unidade_id: 'U1', sku: 1, demanda: 50 }],
  }), { hoje: HOJE })
  // 100 - 10*7(70) = 30 → diasAtual 3
  assert.equal(r[0].estoque_hl, 30)
  assert.equal(r[0].dias_atual, 3)
})

test('solicitação comercial SEM demanda do mês → inerte (não desconta, não puxa)', () => {
  const r = sugerirPuxadaDiaria(dados({
    estoque: [estoque(100)], politica: [pol()],
    solComercial: [{ unidade_id: 'U1', sku: 1, quantidade_paletes: 1000, status: 'PENDENTE' }],
    // sem demandaMes → tem_demanda=false → reserva ignorada
  }), { hoje: HOJE })
  assert.equal(r[0].tem_demanda, false)
  assert.equal(r[0].estoque_hl, 100)           // não descontou
  assert.equal(r[0].sol_comercial_pl, 0)       // reserva não entrou
  assert.equal(r[0].paletes_sugeridos, 0)      // bem estocado, sem puxada
})

test('solicitação não-pendente NÃO desconta', () => {
  const r = sugerirPuxadaDiaria(dados({
    estoque: [estoque(100)], politica: [pol()],
    solComercial: [{ unidade_id: 'U1', sku: 1, quantidade_paletes: 10, status: 'ATENDIDA' }],
  }), { hoje: HOJE })
  assert.equal(r[0].estoque_hl, 100)
})

test('venda acordada: reserva grande PUXA ACIMA do máximo (fura o teto)', () => {
  // estoque 140 = 14 dias (no máximo) → sem reserva sugeriria 0 e urgência OK.
  // reserva 100 plt (700 HL) é venda acordada → tem de furar o teto max_dias.
  const r = sugerirPuxadaDiaria(dados({
    estoque: [estoque(140)], politica: [pol()], // hpp=7, venda=10, obj=7, max=14
    solComercial: [{ unidade_id: 'U1', sku: 1, quantidade_paletes: 100, status: 'PENDENTE' }],
    demandaMes: [{ unidade_id: 'U1', sku: 1, demanda: 50 }],
  }), { hoje: HOJE })
  // estRecebFisico = 140-30 = 110; hlParaObj = 70+700-110 = 660 → ceil(660/7)=95
  //                  maxSafe  = 140+700-110 = 730 → floor(730/7)=104 → min=95
  assert.equal(r[0].paletes_sugeridos, 95)       // muito acima dos 20 plt do máximo
  assert.equal(r[0].sol_comercial_pl, 100)       // reserva exposta na linha
  assert.equal(r[0].urgencia, 'CRÍTICO')         // comprometido não cabe no estoque
})

test('venda acordada: estoque já cobre reserva + objetivo → não puxa (só o que faltar)', () => {
  // estoque 200 = 20 dias; reserva pequena (2 plt = 14 HL). O físico já cobre
  // objetivo (7d) + a reserva → nada a puxar.
  const r = sugerirPuxadaDiaria(dados({
    estoque: [estoque(200)], politica: [pol()],
    solComercial: [{ unidade_id: 'U1', sku: 1, quantidade_paletes: 2, status: 'PENDENTE' }],
    demandaMes: [{ unidade_id: 'U1', sku: 1, demanda: 50 }],
  }), { hoje: HOJE })
  // estRecebFisico = 200-30 = 170; hlParaObj = 70+14-170 < 0 → 0
  assert.equal(r[0].paletes_sugeridos, 0)
})

test('demanda do mês: marca tem_demanda quando > 0', () => {
  const r = sugerirPuxadaDiaria(dados({
    estoque: [estoque(30)], politica: [pol()],
    demandaMes: [{ unidade_id: 'U1', sku: 1, demanda: 120 }],
  }), { hoje: HOJE })
  assert.equal(r[0].tem_demanda, true)
  assert.equal(r[0].demanda_mes, 120)
})

test('demanda do mês: sem linha ou demanda 0 → sem demanda', () => {
  const semLinha = sugerirPuxadaDiaria(dados({ estoque: [estoque(30)], politica: [pol()] }), { hoje: HOJE })
  assert.equal(semLinha[0].tem_demanda, false)
  const zero = sugerirPuxadaDiaria(dados({
    estoque: [estoque(30)], politica: [pol()],
    demandaMes: [{ unidade_id: 'U1', sku: 1, demanda: 0 }],
  }), { hoje: HOJE })
  assert.equal(zero[0].tem_demanda, false)
})

test('montarCarros: exclui SKU sem demanda (tem_demanda=false)', () => {
  const carros = montarCarros([
    { unidade_id: 'U1', sku: 1, fabrica: 'F', urgencia: 'ALTO', paletes_sugeridos: 10, tem_demanda: true },
    { unidade_id: 'U1', sku: 2, fabrica: 'F', urgencia: 'ALTO', paletes_sugeridos: 10, tem_demanda: false },
  ], 28)
  assert.equal(carros.length, 1)
  assert.equal(carros[0].total, 10)
  assert.equal(carros[0].itens.length, 1)
  assert.equal(carros[0].itens[0].sku, 1)
})

test('fábrica: anexa a fábrica da alocação à sugestão', () => {
  const d = dados({
    estoque: [estoque(30, 10)], politica: [pol()],
    alocacao: [{ unidade_id: 'U1', sku: 1, fabrica_origem: 'F. MINAS' }],
  })
  const r = sugerirPuxadaDiaria(d, { hoje: HOJE })
  assert.equal(r[0].fabrica, 'F. MINAS')
})

test('cesta_foco marcada quando SKU está no stockout', () => {
  const r = sugerirPuxadaDiaria(dados({
    estoque: [estoque(30)], politica: [pol()], stockout: [{ sku: 1, categoria: 'STOCK OUT' }],
  }), { hoje: HOJE })
  assert.equal(r[0].cesta_foco, true)
})

// ─── validarMarcacao ────────────────────────────────────────────────────────
test('validar: lista vazia → []', () =>
  assert.deepEqual(validarMarcacao([], dados()), []))

test('validar: status OK', () => {
  const marc = [{ unidade_id: 'U1', sku: 1, descricao: 'P', fabrica: 'F', data_puxada: addDias(0), qtd_paletes_marcado: 5, qtd_caixas_marcado: 0 }]
  const r = validarMarcacao(marc, dados({ estoque: [estoque(30)], politica: [pol()] }), new Set(), { hoje: HOJE })
  // 30 + 5*7(35) = 65 → 6.5 dias, entre min3 e max14
  assert.equal(r[0].estoque_apos_pull, 65)
  assert.equal(r[0].dias_apos, 6.5)
  assert.equal(r[0].status, 'OK')
})

test('validar: EXCESSO', () => {
  const marc = [{ unidade_id: 'U1', sku: 1, data_puxada: addDias(0), qtd_paletes_marcado: 10, qtd_caixas_marcado: 0 }]
  const r = validarMarcacao(marc, dados({ estoque: [estoque(100)], politica: [pol()] }), new Set(), { hoje: HOJE })
  // 100 + 70 = 170 → 17 dias > max14
  assert.equal(r[0].status, 'EXCESSO')
})

test('validar: ABAIXO DO MÍNIMO', () => {
  const marc = [{ unidade_id: 'U1', sku: 1, data_puxada: addDias(0), qtd_paletes_marcado: 1, qtd_caixas_marcado: 0 }]
  const r = validarMarcacao(marc, dados({ estoque: [estoque(5)], politica: [pol()] }), new Set(), { hoje: HOJE })
  // 5 + 7 = 12 → 1.2 dias < min3
  assert.equal(r[0].status, 'ABAIXO DO MÍNIMO')
})

test('validar: ruptura antes do recebimento', () => {
  const marc = [{ unidade_id: 'U1', sku: 1, data_puxada: addDias(3), qtd_paletes_marcado: 5, qtd_caixas_marcado: 0 }]
  const r = validarMarcacao(marc, dados({ estoque: [estoque(10)], politica: [pol()] }), new Set(), { hoje: HOJE })
  // consumo = 10*3 = 30; chegada = 10-30 = -20 → ruptura
  assert.equal(r[0].ruptura_antes, true)
  assert.ok(r[0].status.includes('RUPTURA'))
})

test('validar: agrega duplicatas por (unidade, sku, data)', () => {
  const marc = [
    { unidade_id: 'U1', sku: 1, data_puxada: addDias(0), qtd_paletes_marcado: 3, qtd_caixas_marcado: 0 },
    { unidade_id: 'U1', sku: 1, data_puxada: addDias(0), qtd_paletes_marcado: 2, qtd_caixas_marcado: 0 },
  ]
  const r = validarMarcacao(marc, dados({ estoque: [estoque(30)], politica: [pol()] }), new Set(), { hoje: HOJE })
  assert.equal(r.length, 1)
  assert.equal(r[0].qtd_paletes_marcado, 5)
})

test('validar: converte para caixas e usa a base do Painel', () => {
  const marc = [{ unidade_id: 'U1', sku: 1, descricao: 'P', fabrica: 'F', data_puxada: addDias(0), qtd_paletes_marcado: 5, qtd_caixas_marcado: 0 }]
  const d = dados({
    estoque: [estoque(30, 10)], politica: [pol()],
    cadastro: [{ sku: 1, fator_hecto: 0.5 }],
    vendaPonderada: [{ unidade_id: 'U1', sku: 1, venda_ponderada_dia: 40 }], // ponderada — IGNORADA
  })
  const r = validarMarcacao(marc, d, new Set(), { hoje: HOJE })
  assert.equal(r[0].estoque_disp_cx, 60)          // 30 HL / 0,5
  assert.equal(r[0].estoque_apos_pull_cx, 130)    // (30 + 5×7) / 0,5
  assert.equal(r[0].dias_apos, 6.5)               // 65 / 10 (venda do Painel)
})

test('validar: shelf flag true quando sku no shelf', () => {
  const marc = [{ unidade_id: 'U1', sku: 1, data_puxada: addDias(0), qtd_paletes_marcado: 1, qtd_caixas_marcado: 0 }]
  const r = validarMarcacao(marc, dados({ estoque: [estoque(30)], politica: [pol()] }), new Set([1]), { hoje: HOJE })
  assert.equal(r[0].historico_shelf, true)
})

// ─── simularPuxada ──────────────────────────────────────────────────────────
test('simular: normal', () => {
  const r = simularPuxada(dados({ estoque: [estoque(30)], politica: [pol()] }), 'U1', 1, 5, { hoje: HOJE })
  // 30 + 5*7 = 65 → 6.5 dias
  assert.equal(r.dias_antes, 3)
  assert.equal(r.dias_depois, 6.5)
  assert.equal(r.excesso, false)
})

test('simular: excesso quando estoura o máximo', () => {
  const r = simularPuxada(dados({ estoque: [estoque(100)], politica: [pol()] }), 'U1', 1, 10, { hoje: HOJE })
  assert.equal(r.excesso, true) // 170 HL → 17 dias > 14
})

test('simular: SKU inexistente → erro', () => {
  const r = simularPuxada(dados(), 'U1', 999, 5, { hoje: HOJE })
  assert.ok(r.erro)
})

test('LEAD_TIME_DIAS é 3 (D+3)', () => assert.equal(LEAD_TIME_DIAS, 3))

test('montarCarros: empacota por fábrica/CD respeitando a capacidade', () => {
  const sug = [
    { unidade_id: 'U1', sku: 1, fabrica: 'F.MINAS', urgencia: 'CRÍTICO', paletes_sugeridos: 20 },
    { unidade_id: 'U1', sku: 2, fabrica: 'F.MINAS', urgencia: 'ALTO', paletes_sugeridos: 15 },
    { unidade_id: 'U1', sku: 3, fabrica: 'F.MINAS', urgencia: 'MÉDIO', paletes_sugeridos: 5 },
  ]
  const carros = montarCarros(sug, 28)
  assert.equal(carros.length, 2)   // 20 | (15+5)
  assert.equal(carros[0].total, 20)
  assert.equal(carros[1].total, 20)
})

test('montarCarros: SKU maior que a capacidade é dividido', () => {
  const carros = montarCarros([{ unidade_id: 'U1', sku: 1, fabrica: 'F', urgencia: 'CRÍTICO', paletes_sugeridos: 40 }], 28)
  assert.equal(carros.length, 2)   // 28 + 12
  assert.equal(carros[0].total, 28)
  assert.equal(carros[1].total, 12)
})

test('montarCarros: separa por fábrica e por CD', () => {
  const carros = montarCarros([
    { unidade_id: 'U1', sku: 1, fabrica: 'F1', urgencia: 'OK', paletes_sugeridos: 5 },
    { unidade_id: 'U2', sku: 1, fabrica: 'F1', urgencia: 'OK', paletes_sugeridos: 5 },
    { unidade_id: 'U1', sku: 2, fabrica: 'F2', urgencia: 'OK', paletes_sugeridos: 5 },
  ], 28)
  assert.equal(carros.length, 3)   // (F1,U1) (F1,U2) (F2,U1)
})
