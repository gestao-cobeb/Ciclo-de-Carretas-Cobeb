/**
 * Parsers das importações do Agente de Marcação (puros, testados em
 * importers.test.js). Leem o mesmo formato das abas da antiga planilha de pedidos.
 *
 * Alocação (aba "Alocação") — DOIS layouts, detectados pelo cabeçalho:
 *   ANTIGO (Promax): col 1 Código Promax(sku) · 2 Origem(fábrica) · 4 Semana
 *     · 8 Fornecimento(HL) · 10 Desc Destino(CD) · 14 Embalagem · 20 Tipo Puxada
 *   NOVO ("VOLUME MALHA ORIGEM x DESTINO", tem "Cod PCA Sku" + "Revenda"):
 *     col 0 Semana · 4 Fabrica · 9 Revenda(CD) · 10 Cod PCA Sku · 13 Fornecimento
 *     SKU Promax = Cod PCA Sku sem o último dígito (201509 → 20150).
 * Curva ABC (aba "curva_abc"):
 *   col 0 Unidade(CD) · 1 Código(sku) · 2 descricao · 3 curva · 4 categoria
 *
 * ⚠ O SKU tem que casar com o do Painel (pe_estoque/pe_politica). Se o arquivo
 *   vier em outro espaço de código (ex.: Promax 31856 vs Painel 503), não junta.
 */

const t = (v) => (v == null ? '' : String(v).trim())
const n = (v) => { const x = Number(v); return Number.isFinite(x) ? x : null }

/** Nome longo do CD ("COBEB - MATRIZ/PARA DE MINAS (MG)") → unidade_id do Ciclo. */
export function resolverUnidadeId(nome, unidades) {
  const u = String(nome ?? '').toUpperCase()
  const codigo = u.includes('ABAET') ? 'FILIAL_AB'
    : u.includes('LAGOA') ? 'FILIAL_LP'
    : (u.includes('MATRIZ') || u.includes('PARA DE MINAS') || u.includes('PARÁ DE MINAS')) ? 'MATRIZ'
    : null
  if (!codigo) return null
  return (unidades ?? []).find((x) => String(x.codigo ?? '').toUpperCase() === codigo)?.id ?? null
}

/** SKU Promax = Cod PCA Sku sem o último dígito (ex.: 201509 → 20150). */
function skuPromaxCodPca(v) {
  const s = String(v ?? '').trim().replace(/\.0+$/, '')
  if (!/^\d+$/.test(s)) return ''
  return s.length > 1 ? s.slice(0, -1) : s
}

/** rows = array de arrays (inclui cabeçalho na linha 0). Detecta antigo/novo layout. */
export function parseAlocacao(rows, unidades) {
  const header = (rows?.[0] ?? []).map((c) => String(c ?? '').trim().toLowerCase())
  const layoutNovo = header.includes('cod pca sku') && header.includes('revenda')
  const out = []
  for (let i = 1; i < (rows?.length ?? 0); i++) {
    const r = rows[i] || []
    if (layoutNovo) {
      const sku = skuPromaxCodPca(r[10]); const destino = t(r[9])
      if (!sku || !destino) continue
      out.push({
        sku, revenda: destino, unidade_id: resolverUnidadeId(destino, unidades),
        fabrica_origem: t(r[4]), embalagem: '', fornecimento_hl: n(r[13]),
        semana: t(r[0]), tipo_puxada: '',
      })
    } else {
      const sku = t(r[1]); const destino = t(r[10])
      if (!sku || !destino) continue
      out.push({
        sku, revenda: destino, unidade_id: resolverUnidadeId(destino, unidades),
        fabrica_origem: t(r[2]), embalagem: t(r[14]), fornecimento_hl: n(r[8]),
        semana: t(r[4]), tipo_puxada: t(r[20]),
      })
    }
  }
  return out
}

export function parseCurvaAbc(rows, unidades) {
  const out = []
  for (let i = 1; i < (rows?.length ?? 0); i++) {
    const r = rows[i] || []
    const unidade = t(r[0]); const sku = t(r[1])
    if (!unidade || !sku) continue
    out.push({
      revenda: unidade,
      unidade_id: resolverUnidadeId(unidade, unidades),
      sku,
      descricao: t(r[2]),
      curva: t(r[3]),
      categoria: t(r[4]),
    })
  }
  return out
}

/**
 * Venda Ponderada (aba "venda_ponderada"): col 0 Unidade · 1 sku · 2 descricao
 * · 3 venda/dia 3 meses atrás · 4 venda/dia 2 meses · 5 venda/dia último mês
 * · 6 venda_ponderada_dia (0,2·3m + 0,3·2m + 0,5·1m).
 * O cabeçalho NÃO está na linha 0 (as primeiras linhas trazem meses/pesos);
 * localiza a linha onde col0="Unidade" e começa logo abaixo.
 */
/**
 * Estoque Fábrica (aba "Export" de ESTOQUE FÁBRICA.xlsx): saldo por origem e
 * produto, em PALETES. Colunas:
 *   0 FÁB · 1 "Cód + Produto" ("9320 - BRAHMA 473") · 2 D0 · 3 Trânsito
 *   · 4 Marc(D0) · 5 Marc(D1) · 6 Marc(D2) · 7 Forn(D0) · 8 Forn(D1)
 *   · 9 Forn(D2) · 10 D2
 * Código e descrição vêm juntos no formato "CÓDIGO - DESCRIÇÃO" (código numérico,
 * mesmo espaço do Painel). Linhas fora desse formato (rodapé "Filtros aplicados…")
 * são ignoradas. Não usa `unidades`: a origem é FÁBRICA, não CD.
 */
const FAB_NOME = {
  CDR: 'Sete Lagoas', HUB: '7 Lagoas', MG: 'F. Minas', NM: 'F. Nova Minas', UB: 'C. Uberlândia',
}
export function parseEstoqueFabrica(rows) {
  const out = []
  for (let i = 1; i < (rows?.length ?? 0); i++) {
    const r = rows[i] || []
    const fab = t(r[0])
    const m = String(r[1] ?? '').match(/^\s*(\d+)\s*-\s*(.+)$/)
    if (!fab || !m) continue
    out.push({
      fabrica_codigo: fab,
      fabrica_nome: FAB_NOME[fab.toUpperCase()] ?? fab,
      sku: m[1],
      descricao: m[2].trim(),
      d0: n(r[2]), transito: n(r[3]),
      marc_d0: n(r[4]), marc_d1: n(r[5]), marc_d2: n(r[6]),
      forn_d0: n(r[7]), forn_d1: n(r[8]), forn_d2: n(r[9]),
      d2: n(r[10]),
    })
  }
  return out
}

export function parseVendaPonderada(rows, unidades) {
  let h = (rows ?? []).findIndex(
    (r) => String(r?.[0] ?? '').trim().toLowerCase() === 'unidade' &&
           String(r?.[1] ?? '').trim().toLowerCase() === 'sku')
  if (h < 0) h = 0
  const out = []
  for (let i = h + 1; i < (rows?.length ?? 0); i++) {
    const r = rows[i] || []
    const unidade = t(r[0]); const sku = t(r[1])
    if (!unidade || !sku) continue
    out.push({
      revenda: unidade,
      unidade_id: resolverUnidadeId(unidade, unidades),
      sku,
      descricao: t(r[2]),
      venda_3m: n(r[3]),
      venda_2m: n(r[4]),
      venda_1m: n(r[5]),
      venda_ponderada_dia: n(r[6]),
    })
  }
  return out
}
