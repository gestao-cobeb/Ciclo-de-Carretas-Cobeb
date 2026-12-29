/**
 * Testes do loader (node --test). Normalizadores puros + carregarDadosMarcacao
 * com um cliente supabase FAKE (builder encadeável, páginas via .range).
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  normEstoque, normPolitica, normCadastro, normStockout,
  carregarDadosMarcacao,
} from './loader.js'
import { sugerirPuxadaDiaria } from './calculo.js'

// ─── fake supabase ──────────────────────────────────────────────────────────
function makeBuilder(rows) {
  const st = { rows: [...rows], ordered: null, asc: true, limitN: null }
  const apply = () => {
    let r = st.rows
    if (st.ordered) {
      r = [...r].sort((a, b) =>
        (a[st.ordered] > b[st.ordered] ? 1 : a[st.ordered] < b[st.ordered] ? -1 : 0) * (st.asc ? 1 : -1))
    }
    if (st.limitN != null) r = r.slice(0, st.limitN)
    return r
  }
  const b = {
    select() { return b },
    eq(col, val) { st.rows = st.rows.filter((x) => String(x[col]) === String(val)); return b },
    gt(col, val) { st.rows = st.rows.filter((x) => Number(x[col]) > Number(val)); return b },
    order(col, opt) { st.ordered = col; st.asc = opt?.ascending ?? true; return b },
    limit(nn) { st.limitN = nn; return b },
    range(from, to) { return Promise.resolve({ data: apply().slice(from, to + 1), error: null }) },
    then(res, rej) { return Promise.resolve({ data: apply(), error: null }).then(res, rej) },
  }
  return b
}
const fakeSupabase = (tables) => ({ from: (t) => makeBuilder(tables[t] ?? []) })

// ─── normalizadores ─────────────────────────────────────────────────────────
test('normEstoque: nome_prod → nome, números coeridos', () => {
  const r = normEstoque([{ unidade_id: 'U1', sku: 1, nome_prod: 'P', estoque_hl: '30', venda_hl_dia: '10' }])
  assert.deepEqual(r[0], { unidade_id: 'U1', sku: '1', nome: 'P', estoque_hl: 30, venda_hl_dia: 10 })
})

test('normCadastro: codigo→sku e nr_fator_conversao→fator_hecto', () => {
  const r = normCadastro([{ codigo: 253, descricao: 'SUKITA', embalagem: 'CX 1L', empresa: 'AMBEV', linha_marca: 'LM', caixas_pallet: 100, nr_fator_conversao: 0.6 }])
  assert.equal(r[0].sku, '253')
  assert.equal(r[0].fator_hecto, 0.6)
  assert.equal(r[0].caixas_pallet, 100)
})

test('normPolitica: colapsa por (unidade,sku) preferindo o mês atual', () => {
  const rows = [
    { unidade_id: 'U1', sku: 1, mes: 11, obj_dias: 5, obj_hl: 50, obj_pl: 10 },
    { unidade_id: 'U1', sku: 1, mes: 12, obj_dias: 7, obj_hl: 70, obj_pl: 10 },
  ]
  const r = normPolitica(rows, 12)
  assert.equal(r.length, 1)
  assert.equal(r[0].mes, 12)
  assert.equal(r[0].obj_dias, 7)
})

test('normPolitica: sem o mês atual, usa o maior mês disponível', () => {
  const rows = [
    { unidade_id: 'U1', sku: 1, mes: 9, obj_dias: 4 },
    { unidade_id: 'U1', sku: 1, mes: 11, obj_dias: 6 },
  ]
  const r = normPolitica(rows, 12)
  assert.equal(r[0].mes, 11)
})

test('normStockout: só sku + categoria', () => {
  const r = normStockout([{ sku: 2353, categoria: 'STOCK OUT' }])
  assert.deepEqual(r[0], { sku: '2353', categoria: 'STOCK OUT' })
})

// ─── carregarDadosMarcacao (fake I/O) ───────────────────────────────────────
const TABELAS = {
  pe_estoque: [
    // duas datas: a mais recente deve vencer
    { unidade_id: 'U1', sku: '1', nome_prod: 'VELHO', estoque_hl: 999, venda_hl_dia: 10, data_ref: '2026-12-03' },
    { unidade_id: 'U1', sku: '1', nome_prod: 'ATUAL', estoque_hl: 30, venda_hl_dia: 10, data_ref: '2026-12-04' },
    { unidade_id: 'U2', sku: '1', nome_prod: 'OUTRO CD', estoque_hl: 5, venda_hl_dia: 10, data_ref: '2026-12-04' },
  ],
  pe_politica: [
    { unidade_id: 'U1', sku: '1', mes: 12, min_dias: 3, obj_dias: 7, max_dias: 14, obj_hl: 70, obj_pl: 10, demanda_hl: 0 },
    { unidade_id: 'U2', sku: '1', mes: 12, min_dias: 3, obj_dias: 7, max_dias: 14, obj_hl: 70, obj_pl: 10, demanda_hl: 0 },
  ],
  produtos_catalogo: [
    { codigo: '1', descricao: 'PROD UM', embalagem: 'CX', empresa: 'A', linha_marca: 'L', caixas_pallet: 100, nr_fator_conversao: 0.07 },
  ],
  marc_sol_comercial: [],
  vw_marc_demanda_mes: [{ unidade_id: 'U1', sku: '1', demanda: 120 }],
  vw_marc_d0d1: [],
  marc_sazonalidade: [],
  marc_curva_abc: [],
  pe_stockout: [{ sku: '1', categoria: 'STOCK OUT', data_ref: '2026-12-04' }],
}

test('carregar: usa a data_ref mais recente do estoque', async () => {
  const dados = await carregarDadosMarcacao(fakeSupabase(TABELAS), { mesAtual: 12 })
  assert.equal(dados._data_ref, '2026-12-04')
  const u1 = dados.estoque.filter((e) => e.unidade_id === 'U1')
  assert.equal(u1.length, 1)
  assert.equal(u1[0].nome, 'ATUAL')          // não trouxe o registro velho
  assert.equal(u1[0].estoque_hl, 30)
})

test('carregar: escopo por unidadeId filtra os CDs', async () => {
  const dados = await carregarDadosMarcacao(fakeSupabase(TABELAS), { unidadeId: 'U1', mesAtual: 12 })
  assert.ok(dados.estoque.every((e) => e.unidade_id === 'U1'))
})

test('carregar: dados carregados alimentam o motor corretamente', async () => {
  const dados = await carregarDadosMarcacao(fakeSupabase(TABELAS), { unidadeId: 'U1', mesAtual: 12 })
  const sug = sugerirPuxadaDiaria(dados, { hoje: new Date(2026, 11, 4) })
  assert.equal(sug.length, 1)
  // estoque 30, venda 10 → estReceb=max(0,30-10×3)=0 (0d); hlParaObj=70-0=70 → ceil(70/7)=10
  assert.equal(sug[0].paletes_sugeridos, 10)
  assert.equal(sug[0].cesta_foco, true)      // sku 1 está no stockout
  assert.equal(sug[0].urgencia, 'CRÍTICO')  // zera no recebimento (D+3)
  assert.equal(sug[0].tem_demanda, true)     // vw_marc_demanda_mes traz 120
  assert.equal(sug[0].demanda_mes, 120)
})
