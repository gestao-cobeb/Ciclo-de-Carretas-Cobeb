import { useState, useEffect, useMemo, useCallback } from 'react'
import {
  BarChart, Bar, ComposedChart, Scatter, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell, LabelList, CartesianGrid, Legend,
} from 'recharts'
import { PackageSearch, AlertCircle, RefreshCw, Download } from 'lucide-react'
import * as XLSX from 'xlsx'
import { supabase } from '../lib/supabase'
import { carregarDadosMarcacao } from '../lib/marcacao/loader'
import { sugerirPuxadaDiaria } from '../lib/marcacao/calculo'

const fmt = (n) => Number(n ?? 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 })

// Nome canônico da fábrica, igual ao Agente de Marcação — casa o nome da fábrica
// da sugestão com o `fabrica_nome` do marc_estoque_fabrica (Painel de Estoque CIA).
function canonFab(s) {
  const u = String(s ?? '').toUpperCase()
    .replace(/[ÂÁÀÃÄ]/g, 'A').replace(/[ÉÊÈË]/g, 'E').replace(/[ÍÎÌÏ]/g, 'I')
    .replace(/[ÓÔÒÕÖ]/g, 'O').replace(/[ÚÛÙÜ]/g, 'U').replace(/Ç/g, 'C')
    .replace(/\s+/g, ' ').trim()
  if (!u) return ''
  if (u.includes('NOVA MINAS')) return 'NOVA_MINAS'
  if (u.includes('MINAS')) return 'MINAS'
  if (u.includes('SETE LAGOAS') || u === 'CDR') return 'SETE_LAGOAS'
  if (u.includes('UBERLAND')) return 'UBERLANDIA'
  if (u.includes('7 LAGOAS') || u === 'HUB') return 'HUB'
  return u
}

// Gera e baixa uma planilha (.xls; fallback .xlsx) a partir de array-de-arrays.
function baixarPlanilha(nomeBase, aoa, sheetName) {
  const ws = XLSX.utils.aoa_to_sheet(aoa)
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, String(sheetName).slice(0, 31))
  let buf, ext
  try { buf = XLSX.write(wb, { type: 'array', bookType: 'biff8' }); ext = 'xls' }
  catch { buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }); ext = 'xlsx' }
  const url = URL.createObjectURL(new Blob([buf], { type: 'application/octet-stream' }))
  const a = document.createElement('a')
  a.href = url; a.download = `${nomeBase}.${ext}`; a.click()
  URL.revokeObjectURL(url)
}

// Cache de módulo: sobrevive a remontagens (ex.: quando o filtro da página recarrega
// a Dashboard). O gráfico NÃO depende do filtro da página nem busca de novo ao remontar
// — reusa o cache. Só o botão "Atualizar" refaz a busca.
let _cacheSug = null

function statusEstoque(s) {
  const d = s.dias_atual
  if (d == null || d >= 999) return 'Sem giro'
  if (d > s.max_dias) return 'Excesso'
  if (d < s.min_dias) return 'Crítico'
  if (d < s.obj_dias) return 'Abaixo obj.'
  return 'Saudável'
}
const ORDEM = ['Crítico', 'Abaixo obj.', 'Saudável', 'Excesso', 'Sem giro']
const CORES = { 'Crítico': '#ef4444', 'Abaixo obj.': '#f59e0b', 'Saudável': '#10b981', 'Excesso': '#3b82f6', 'Sem giro': '#94a3b8' }

// Tooltip da dispersão: mostra descrição + os 3 valores (sem a entrada "NaN" do Scatter).
function TooltipDisp({ active, payload }) {
  if (!active || !payload?.length) return null
  const p = payload[0].payload
  return (
    <div className="bg-white border border-cobeb-border rounded-lg shadow-md p-2 text-xs max-w-[220px]">
      <p className="font-semibold text-cobeb-text mb-1 leading-tight">{p.sku} · {p.descricao}</p>
      <p className="text-slate-600">Estoque Real: <b className="text-cobeb-navy">{fmt(p.estoque)} pl</b></p>
      <p className="text-slate-600">Objetivo: <b className="text-amber-600">{fmt(p.objetivo)} pl</b></p>
      <p className="text-slate-600">Máximo: <b className="text-blue-500">{fmt(p.maximo)} pl</b></p>
    </div>
  )
}

// Tick do eixo X que QUEBRA o nome do produto em várias linhas (não corta).
function TickProduto({ x, y, payload }) {
  const palavras = String(payload?.value ?? '').split(' ')
  const linhas = []
  let cur = ''
  for (const w of palavras) {
    if ((`${cur} ${w}`).trim().length > 15 && cur) { linhas.push(cur); cur = w }
    else cur = (`${cur} ${w}`).trim()
  }
  if (cur) linhas.push(cur)
  return (
    <g transform={`translate(${x},${y})`}>
      {linhas.slice(0, 5).map((ln, i) => (
        <text key={i} x={0} y={0} dy={11 + i * 10} textAnchor="middle" fontSize={8.5} fill="#475569">{ln}</text>
      ))}
    </g>
  )
}

/**
 * Dois gráficos do Agente de Marcação para a Dashboard Puxada, com FILTRO PRÓPRIO
 * (independente do filtro da página):
 *  1. Top 10 — Maior Dispersão: Estoque Real vs Máximo (paletes)
 *  2. Situação do Portfólio — SKUs por status de estoque
 */
export default function GraficosAgenteMarcacao() {
  const [unidades, setUnidades] = useState([])
  const [cd, setCd] = useState('')              // '' = todos os CDs
  const [curva, setCurva] = useState('')
  const [emb, setEmb] = useState('')
  const [foco, setFoco] = useState('tudo')      // 'tudo' | 'out' | 'over'
  const [stockout, setStockout] = useState('')  // '' = todos | 'sim' = só cesta foco (stockout)
  const [sub1dia, setSub1dia] = useState(false) // só SKUs com cobertura < 1 dia de estoque
  const [statusSel, setStatusSel] = useState(null) // status clicado no gráfico de portfólio (filtra a tabela)
  const [busca, setBusca] = useState('')        // busca aproximada por descrição/sku
  const [sugestoes, setSugestoes] = useState(_cacheSug ?? [])
  const [saldoFab, setSaldoFab] = useState({})  // `${canonFab}|${sku}` -> D2 (paletes) na fábrica
  const [loading, setLoading] = useState(!_cacheSug)
  const [erro, setErro] = useState(null)

  // Carrega SEMPRE todos os CDs, na data mais recente dos dados (independe do
  // filtro da página). Os filtros de CD/curva/embalagem/foco são client-side.
  const carregar = useCallback(async () => {
    setLoading(true); setErro(null)
    try {
      const dados = await carregarDadosMarcacao(supabase, {})
      const s = sugerirPuxadaDiaria(dados)
      _cacheSug = s
      setSugestoes(s)
    } catch (e) {
      setErro(e?.message ?? 'Erro ao carregar')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    supabase.from('unidades').select('id, nome').eq('tipo', 'revenda').eq('ativo', true).order('nome')
      .then(({ data }) => setUnidades(data ?? []))
  }, [])

  // Saldo D2 por fábrica×SKU (marc_estoque_fabrica, Painel de Estoque CIA): base
  // da coluna "Falta na Fábrica". Indexa por (fábrica canônica | sku) → soma do D2.
  useEffect(() => {
    supabase.from('marc_estoque_fabrica').select('fabrica_nome, sku, d2')
      .then(({ data }) => {
        const m = {}
        for (const r of data ?? []) {
          const key = `${canonFab(r.fabrica_nome)}|${String(r.sku)}`
          m[key] = (m[key] ?? 0) + (Number(r.d2) || 0)
        }
        setSaldoFab(m)
      })
  }, [])

  // Busca só se não há cache (primeira vez). Remontagem pelo filtro da página reusa o cache.
  useEffect(() => { if (!_cacheSug) carregar() }, [carregar])

  const curvas = useMemo(() => [...new Set(sugestoes.map((s) => s.curva).filter((c) => c && c !== '?'))].sort(), [sugestoes])
  const embalagens = useMemo(() => [...new Set(sugestoes.map((s) => s.embalagem).filter(Boolean))].sort(), [sugestoes])

  const filtradas = useMemo(() => {
    const q = busca.trim().toLowerCase()   // busca aproximada: "corona" casa todo corona
    return sugestoes.filter((s) =>
      (!cd || s.unidade_id === cd) && (!curva || s.curva === curva) && (!emb || s.embalagem === emb) &&
      (stockout !== 'sim' || s.cesta_foco) &&
      (!sub1dia || (s.dias_atual != null && s.dias_atual < 1)) &&
      (!q || `${s.descricao ?? ''} ${s.sku ?? ''}`.toLowerCase().includes(q)))
  }, [sugestoes, cd, curva, emb, stockout, sub1dia, busca])

  // Consolida por SKU (soma os CDs quando o filtro é "Todos"), evitando duplicar item.
  const dispersao = useMemo(() => {
    const porSku = new Map()
    for (const s of filtradas) {
      if (s.estoque_pl == null || s.max_pl == null) continue
      const cur = porSku.get(s.sku) ?? { sku: String(s.sku), descricao: s.descricao, estoque: 0, maximo: 0, objetivo: 0 }
      cur.estoque += s.estoque_pl
      cur.maximo += s.max_pl
      cur.objetivo += s.obj_pl ?? 0
      porSku.set(s.sku, cur)
    }
    return [...porSku.values()]
      .filter((d) => foco === 'tudo'
        || (foco === 'out' && d.estoque < d.objetivo)     // abaixo do objetivo
        || (foco === 'over' && d.estoque > d.maximo))      // acima do máximo
      .map((d) => ({ ...d, nome: `${d.sku} · ${d.descricao ?? ''}`, disp: Math.abs(d.estoque - d.maximo) }))
      .sort((a, b) => b.disp - a.disp)
      .slice(0, 10)
  }, [filtradas, foco])

  const portfolio = useMemo(() => {
    const c = {}
    for (const s of filtradas) { const st = statusEstoque(s); c[st] = (c[st] ?? 0) + 1 }
    return ORDEM.map((st) => ({ status: st, qtd: c[st] ?? 0 }))
  }, [filtradas])

  const nomeUnidade = useMemo(() => {
    const m = {}; for (const u of unidades) m[u.id] = u.nome; return m
  }, [unidades])

  // Tabela do portfólio: uma linha por SKU×CD (como o gráfico conta), já com o
  // status. Respeita todos os filtros superiores (via filtradas) e, se houver
  // status selecionado no gráfico, só as linhas daquele status.
  const tabela = useMemo(() => {
    // Falta na Fábrica = mesma regra do Agente de Marcação (status_cia): saldo D2
    // da fábrica < 10 pl, ou saldo < sugestão → Falta. Sem dado importado → '—'.
    const temFab = Object.keys(saldoFab).length > 0
    const rows = filtradas.map((s) => {
      const fabKey = canonFab(s.fabrica)
      let faltaFabrica = '—'
      if (temFab && fabKey) {
        const saldo = saldoFab[`${fabKey}|${String(s.sku)}`] ?? 0
        faltaFabrica = (saldo < 10 || (s.paletes_sugeridos ?? 0) > saldo) ? 'Falta' : 'OK'
      }
      return {
        unidade: nomeUnidade[s.unidade_id] ?? '—',
        sku: String(s.sku),
        descricao: s.descricao ?? '',
        objetivo: s.obj_pl ?? 0,
        maximo: s.max_pl ?? 0,
        estoque: s.estoque_pl ?? 0,
        d0: s.d0_paletes ?? 0,
        d1: s.d1_paletes ?? 0,
        faltaFabrica,
        status: statusEstoque(s),
      }
    })
    const filt = statusSel ? rows.filter((r) => r.status === statusSel) : rows
    return filt.sort((a, b) =>
      ORDEM.indexOf(a.status) - ORDEM.indexOf(b.status)
      || a.unidade.localeCompare(b.unidade)
      || a.sku.localeCompare(b.sku))
  }, [filtradas, nomeUnidade, statusSel, saldoFab])

  function exportarTabela() {
    const header = ['Unidade (CD)', 'Código', 'Descrição', 'Qtd Paletes Objetivo',
      'Qtd Paletes Máx', 'Estoque Real Palete', 'D0 (paletes)', 'D1 (paletes)', 'Falta na Fábrica', 'Status']
    const rows = tabela.map((r) => [r.unidade, r.sku, r.descricao, r.objetivo, r.maximo, r.estoque, r.d0, r.d1, r.faltaFabrica, r.status])
    const nome = `portfolio_estoque${statusSel ? '_' + statusSel.replace(/[^\w]+/g, '_') : ''}`
    baixarPlanilha(nome, [header, ...rows], 'Portfólio')
  }

  return (
    <>
      {/* Filtro próprio */}
      <div className="bg-white rounded-2xl border border-cobeb-border shadow-sm p-2 flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-cobeb-text flex items-center gap-1.5 ml-1">
          <PackageSearch size={14} className="text-emerald-600" /> Marcação
        </span>
        <select value={cd} onChange={(e) => setCd(e.target.value)}
          className="border border-cobeb-border rounded-lg px-2 py-1 text-xs bg-white">
          <option value="">Todos os CDs</option>
          {unidades.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
        </select>
        <select value={curva} onChange={(e) => setCurva(e.target.value)}
          className="border border-cobeb-border rounded-lg px-2 py-1 text-xs bg-white">
          <option value="">Todas as curvas</option>
          {curvas.map((c) => <option key={c} value={c}>Curva {c}</option>)}
        </select>
        <select value={emb} onChange={(e) => setEmb(e.target.value)}
          className="border border-cobeb-border rounded-lg px-2 py-1 text-xs bg-white max-w-[180px]">
          <option value="">Todas as embalagens</option>
          {embalagens.map((e) => <option key={e} value={e}>{e}</option>)}
        </select>
        <select value={foco} onChange={(e) => setFoco(e.target.value)}
          className="border border-cobeb-border rounded-lg px-2 py-1 text-xs bg-white">
          <option value="tudo">Tudo</option>
          <option value="out">Out (abaixo do objetivo)</option>
          <option value="over">Over (acima do máximo)</option>
        </select>
        <select value={stockout} onChange={(e) => setStockout(e.target.value)}
          title="Só SKUs da cesta foco (stockout)"
          className="border border-cobeb-border rounded-lg px-2 py-1 text-xs bg-white">
          <option value="">Stockout: todos</option>
          <option value="sim">Stockout: sim (cesta foco)</option>
        </select>
        <label className="flex items-center gap-1.5 text-xs text-slate-600 border border-cobeb-border rounded-lg px-2 py-1 bg-white cursor-pointer"
          title="Só SKUs com cobertura abaixo de 1 dia de estoque">
          <input type="checkbox" checked={sub1dia} onChange={(e) => setSub1dia(e.target.checked)} />
          <span className="font-semibold text-red-600">&lt; 1 dia</span>
        </label>
        <div className="relative flex-1 min-w-[150px] max-w-[240px]">
          <input value={busca} onChange={(e) => setBusca(e.target.value)}
            placeholder="Buscar produto (ex.: corona)"
            className="w-full border border-cobeb-border rounded-lg pl-2 pr-6 py-1 text-xs" />
          {busca && (
            <button onClick={() => setBusca('')} title="Limpar"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-red-500 font-bold leading-none">×</button>
          )}
        </div>
        <button onClick={() => carregar()} disabled={loading}
          className="flex items-center gap-1.5 bg-cobeb-navy text-white rounded-lg px-2.5 py-1 text-xs font-semibold hover:bg-cobeb-navy/90 disabled:opacity-50 ml-auto">
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> Atualizar
        </button>
      </div>

      {erro ? (
        <div className="bg-white rounded-2xl border border-cobeb-border shadow-sm p-4 flex items-center gap-2 text-sm text-red-700">
          <AlertCircle size={16} /> {erro}
        </div>
      ) : loading ? (
        <div className="bg-white rounded-2xl border border-cobeb-border shadow-sm p-10 flex justify-center">
          <div className="w-7 h-7 border-2 border-cobeb-navy border-t-transparent rounded-full animate-spin" />
        </div>
      ) : sugestoes.length === 0 ? (
        <div className="bg-white rounded-2xl border border-cobeb-border shadow-sm p-6 text-center text-slate-500 text-sm">
          Sem dados da Marcação (sincronize o Painel de Estoque).
        </div>
      ) : (
        <>
          {/* Gráfico 1 — Top 10 Dispersão */}
          <div className="bg-white rounded-2xl border border-cobeb-border shadow-sm p-4">
            <p className="text-cobeb-text font-semibold text-sm flex items-center gap-2 mb-1">
              <PackageSearch size={16} className="text-emerald-600" /> Top 10 — Maior Dispersão: Estoque Real vs Máximo (paletes)
            </p>
            <p className="text-slate-400 text-xs mb-3">Os 10 SKUs mais distantes do estoque máximo (acima ou abaixo).</p>
            <ResponsiveContainer width="100%" height={420}>
              <ComposedChart data={dispersao} margin={{ top: 8, right: 16, left: 8, bottom: 70 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                <XAxis dataKey="nome" interval={0} height={74} tickLine={false} axisLine={{ stroke: '#cbd5e1' }} tick={<TickProduto />} />
                <YAxis tick={{ fontSize: 11 }} axisLine={{ stroke: '#cbd5e1' }} tickLine={{ stroke: '#cbd5e1' }}
                  label={{ value: 'Paletes', angle: -90, position: 'insideLeft', style: { fontSize: 11, fill: '#64748b' } }} />
                <Tooltip content={<TooltipDisp />} />
                <Legend verticalAlign="top" align="right" height={28} wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="estoque" name="Estoque Real" fill="#003DA5" radius={[3, 3, 0, 0]} maxBarSize={34}>
                  <LabelList dataKey="estoque" position="top" formatter={(v) => fmt(v)} style={{ fontSize: 9, fill: '#1e3a5f', fontWeight: 600 }} />
                </Bar>
                <Bar dataKey="maximo" name="Máximo" fill="#93c5fd" radius={[3, 3, 0, 0]} maxBarSize={34}>
                  <LabelList dataKey="maximo" position="top" formatter={(v) => fmt(v)} style={{ fontSize: 9, fill: '#64748b' }} />
                </Bar>
                <Scatter dataKey="objetivo" name="Objetivo" fill="#f59e0b" shape="diamond" />
              </ComposedChart>
            </ResponsiveContainer>
          </div>

          {/* Gráfico 2 — Situação do Portfólio */}
          <div className="bg-white rounded-2xl border border-cobeb-border shadow-sm p-4">
            <p className="text-cobeb-text font-semibold text-sm mb-1">Situação do Portfólio — SKUs por status de estoque</p>
            <p className="text-slate-400 text-xs mb-3">Classificação pela cobertura de hoje vs. política (mín/obj/máx).</p>
            <p className="text-slate-400 text-[11px] mb-2">Toque numa barra para filtrar a tabela abaixo por aquele status.</p>
            <ResponsiveContainer width="100%" height={280}>
              <BarChart data={portfolio} margin={{ top: 16, right: 12, left: 4, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#eef2f7" />
                <XAxis dataKey="status" tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip formatter={(v) => [`${v} SKUs`, 'Qtd']} cursor={{ fill: '#f1f5f9' }} />
                <Bar dataKey="qtd" radius={[4, 4, 0, 0]} cursor="pointer"
                  onClick={(d) => {
                    const st = d?.status ?? d?.payload?.status
                    setStatusSel((prev) => (prev === st ? null : st))
                  }}>
                  <LabelList dataKey="qtd" position="top" style={{ fontSize: 11, fill: '#334155', fontWeight: 700 }} />
                  {portfolio.map((p) => (
                    <Cell key={p.status} fill={CORES[p.status]}
                      fillOpacity={statusSel && statusSel !== p.status ? 0.3 : 1} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          {/* Tabela do portfólio (clica na barra acima p/ filtrar por status) */}
          <div className="bg-white rounded-2xl border border-cobeb-border shadow-sm p-4">
            <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
              <div>
                <p className="text-cobeb-text font-semibold text-sm">Detalhe do Portfólio por SKU</p>
                <p className="text-slate-400 text-xs">
                  {tabela.length} linha{tabela.length !== 1 ? 's' : ''}
                  {statusSel ? <> · filtrando por <b style={{ color: CORES[statusSel] }}>{statusSel}</b></> : ' · todos os status'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {statusSel && (
                  <button onClick={() => setStatusSel(null)}
                    className="text-xs font-semibold text-cobeb-navy border border-cobeb-border rounded-lg px-2.5 py-1 hover:bg-slate-50">
                    Limpar status ×
                  </button>
                )}
                <button onClick={exportarTabela} disabled={tabela.length === 0}
                  className="flex items-center gap-1.5 text-xs font-semibold text-white bg-emerald-600 rounded-lg px-2.5 py-1 hover:bg-emerald-700 disabled:opacity-50">
                  <Download size={13} /> Exportar .xls
                </button>
              </div>
            </div>
            <div className="overflow-x-auto max-h-[480px] overflow-y-auto">
              <table className="w-full text-xs border-collapse">
                <thead className="sticky top-0 z-10 bg-cobeb-sky text-cobeb-text">
                  <tr>
                    <th className="text-left font-semibold px-2 py-2">Unidade (CD)</th>
                    <th className="text-left font-semibold px-2 py-2">Código</th>
                    <th className="text-left font-semibold px-2 py-2 min-w-[160px]">Descrição</th>
                    <th className="text-right font-semibold px-2 py-2">Qtd Paletes Objetivo</th>
                    <th className="text-right font-semibold px-2 py-2">Qtd Paletes Máx</th>
                    <th className="text-right font-semibold px-2 py-2">Estoque Real Palete</th>
                    <th className="text-right font-semibold px-2 py-2">D0 (paletes)</th>
                    <th className="text-right font-semibold px-2 py-2">D1 (paletes)</th>
                    <th className="text-center font-semibold px-2 py-2">Falta na Fábrica</th>
                    <th className="text-center font-semibold px-2 py-2">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {tabela.length === 0 ? (
                    <tr><td colSpan={10} className="text-center text-slate-400 py-6">Nenhum SKU para os filtros atuais.</td></tr>
                  ) : tabela.map((r, i) => (
                    <tr key={`${r.unidade}-${r.sku}-${i}`} className="border-b border-cobeb-border/50 hover:bg-slate-50">
                      <td className="px-2 py-1.5 text-cobeb-text">{r.unidade}</td>
                      <td className="px-2 py-1.5 text-slate-600">{r.sku}</td>
                      <td className="px-2 py-1.5 text-slate-600">{r.descricao}</td>
                      <td className="px-2 py-1.5 text-right text-amber-600 font-medium">{fmt(r.objetivo)}</td>
                      <td className="px-2 py-1.5 text-right text-blue-500 font-medium">{fmt(r.maximo)}</td>
                      <td className="px-2 py-1.5 text-right text-cobeb-navy font-semibold">{fmt(r.estoque)}</td>
                      <td className="px-2 py-1.5 text-right text-emerald-600">{fmt(r.d0)}</td>
                      <td className="px-2 py-1.5 text-right text-teal-600">{fmt(r.d1)}</td>
                      <td className="px-2 py-1.5 text-center">
                        {r.faltaFabrica === 'Falta' ? (
                          <span className="inline-block px-2 py-0.5 rounded-full text-[11px] font-semibold bg-red-100 text-red-700 border border-red-200">Falta</span>
                        ) : r.faltaFabrica === 'OK' ? (
                          <span className="inline-block px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-100 text-emerald-700 border border-emerald-200">OK</span>
                        ) : <span className="text-slate-400">—</span>}
                      </td>
                      <td className="px-2 py-1.5 text-center">
                        <span className="inline-block px-2 py-0.5 rounded-full text-[11px] font-semibold text-white whitespace-nowrap"
                          style={{ backgroundColor: CORES[r.status] }}>
                          {r.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </>
  )
}
