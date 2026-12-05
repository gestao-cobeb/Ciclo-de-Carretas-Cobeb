import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolverUnidadeId, parseAlocacao, parseCurvaAbc, parseVendaPonderada } from './importers.js'

const UNIS = [
  { id: 'u-ab', codigo: 'FILIAL_AB', nome: 'COBEB FILIAL - AB' },
  { id: 'u-lp', codigo: 'FILIAL_LP', nome: 'COBEB FILIAL - LP' },
  { id: 'u-pm', codigo: 'MATRIZ', nome: 'COBEB MATRIZ' },
]

test('resolverUnidadeId: nomes longos dos 3 CDs', () => {
  assert.equal(resolverUnidadeId('COBEB - MATRIZ/PARA DE MINAS (MG)', UNIS), 'u-pm')
  assert.equal(resolverUnidadeId('COBEB - RDC ABAETE - WHOLESALER - MG', UNIS), 'u-ab')
  assert.equal(resolverUnidadeId('COBEB-FILIAL/LAGOA DA PRATA(MG)', UNIS), 'u-lp')
  assert.equal(resolverUnidadeId('DESCONHECIDO', UNIS), null)
})

test('parseAlocacao: mapeia colunas Promax + resolve CD', () => {
  const rows = [
    ['Código Cia', 'Código Promax', 'Origem', 'x', 'Semana', 'x', 'x', 'x', 'Fornecimento', 'x', 'Desc Destino', 'x', 'Desc Produto', 'x', 'Embalagem', ...Array(6).fill('x')],
    [106859, 33818, 'F. MINAS', '', '2026/W23', '', '', '', 5.15, '', 'COBEB - MATRIZ/PARA DE MINAS (MG)', '', 'ORIGINAL LT 350', '', 'LATA CERV', '', '', '', '', '', 'DENTRO'],
    ['', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''], // linha vazia → ignorada
  ]
  const r = parseAlocacao(rows, UNIS)
  assert.equal(r.length, 1)
  assert.deepEqual(r[0], {
    sku: '33818', revenda: 'COBEB - MATRIZ/PARA DE MINAS (MG)', unidade_id: 'u-pm',
    fabrica_origem: 'F. MINAS', embalagem: 'LATA CERV', fornecimento_hl: 5.15,
    semana: '2026/W23', tipo_puxada: 'DENTRO',
  })
})

test('parseAlocacao: layout NOVO (Cod PCA Sku sem último dígito)', () => {
  const rows = [
    ['Semana', 'Reg Origem', 'Cod PCA', 'Cod S4', 'Fabrica', 'Geo Revenda', 'UF', 'Cod PCA Rev', 'Cod SAP Rev', 'Revenda', 'Cod PCA Sku', 'Cod S4 Sku', 'Sku', 'Fornecimento'],
    [48, 'Reg MG', '803', 'BR27', 'F. Nova Minas', 'Geo MG', 'MG', 772003, 'ABR', 'COBEB - MATRIZ/PARA DE MINAS (MG)', 201509, 43505, 'BC LT473', 606.672],
  ]
  const r = parseAlocacao(rows, UNIS)
  assert.equal(r.length, 1)
  assert.equal(r[0].sku, '20150')             // 201509 sem o último dígito
  assert.equal(r[0].unidade_id, 'u-pm')
  assert.equal(r[0].fabrica_origem, 'F. Nova Minas')
  assert.equal(r[0].fornecimento_hl, 606.672)
  assert.equal(r[0].semana, '48')
})

test('parseCurvaAbc: mapeia colunas + resolve CD', () => {
  const rows = [
    ['Unidade', 'Código', 'descricao', 'curva', 'categoria', 'cesta_foco'],
    ['COBEB - RDC ABAETE - WHOLESALER - MG', 31856, 'CORONA EXTRA', 'C', '001 - CERVEJA', 'NÃO'],
    ['', '', '', '', '', ''],
  ]
  const r = parseCurvaAbc(rows, UNIS)
  assert.equal(r.length, 1)
  assert.deepEqual(r[0], {
    revenda: 'COBEB - RDC ABAETE - WHOLESALER - MG', unidade_id: 'u-ab',
    sku: '31856', descricao: 'CORONA EXTRA', curva: 'C', categoria: '001 - CERVEJA',
  })
})

test('parseVendaPonderada: acha o cabeçalho e traz a ponderada', () => {
  const rows = [
    ['', '', '', 'AGOSTO', 'SETEMBRO', 'OUTUBRO', ''],
    ['', '', '', 0.2, 0.3, 0.5, ''],
    ['Unidade', 'sku', 'descricao', 'Venda dia Ultimo 3 mês', 'Venda dia Ultimo 2 mês', 'Venda dia Ultimo  mês', 'venda_ponderada_dia'],
    ['COBEB-FILIAL/LAGOA DA PRATA(MG)', 10175, 'ANTARCTICA SUBZERO', 112.45, 66.32, 152.32, 118.55],
    ['', '', '', '', '', '', ''],
  ]
  const r = parseVendaPonderada(rows, UNIS)
  assert.equal(r.length, 1)
  assert.equal(r[0].sku, '10175')
  assert.equal(r[0].unidade_id, 'u-lp')
  assert.equal(r[0].venda_ponderada_dia, 118.55)
  assert.equal(r[0].venda_1m, 152.32)
})
