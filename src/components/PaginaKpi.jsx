import { useState, useEffect, useMemo, useCallback } from 'react'
import {
  ComposedChart, Bar, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend,
  ResponsiveContainer, LabelList, Cell,
} from 'recharts'
import { useAuth } from '../contexts/AuthContext'
import { supabase } from '../lib/supabase'

const MESES = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez']
const ANO_ATUAL = new Date().getFullYear()
const TOTAL = 'TOTAL'

// Paleta COBEB
const COR_COL     = '#003DA5' // colunas (ano atual) — azul marinho
const COR_COL_YTD = '#6B7AA1' // colunas de resumo YTD — navy mais claro
const COR_META    = '#FFB81C' // linha de meta — amarelo
const COR_ATUAL   = '#0070C0' // linha ano atual — azul
const COR_LY      = '#C00000' // linha ano anterior — vermelho

// Rótulo das colunas: verde quando o resultado bate a meta (conforme o sentido
// do KPI), vermelho quando não bate. Neutro (navy) quando não há com o que
// comparar — e também na coluna "YTD Meta", que mantém o formato atual.
const COR_ROTULO  = '#1E3A6E' // rótulo neutro / padrão
const COR_OK      = '#15803D' // rótulo bom — verde
const COR_RUIM    = '#B91C1C' // rótulo ruim — vermelho

function corRotulo(d, sentido) {
  if (!d || d.isMetaBar || d.bar == null || d.metaRef == null) return COR_ROTULO
  const ok = sentido === 'menor' ? d.bar <= d.metaRef : d.bar >= d.metaRef
  return ok ? COR_OK : COR_RUIM
}

function aggList(vals, agg) {
  if (!vals.length) return null
  const soma = vals.reduce((s, n) => s + n, 0)
  return agg === 'soma' ? soma : soma / vals.length
}
// Consolida meses 1..12 (ignora vazios): soma ou média.
function consolidar(mesMap, agg) {
  const vals = []
  for (let m = 1; m <= 12; m++) { const v = mesMap?.[m]; if (v != null && !isNaN(v)) vals.push(Number(v)) }
  return aggList(vals, agg)
}
function fmt(v, casas, suf) {
  if (v == null || isNaN(v)) return '—'
  const n = Number(v).toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas })
  return !suf ? n : (suf === '%' ? `${n}%` : `${n} ${suf}`)
}

function KpiTooltip({ active, payload, label, casas, suf }) {
  if (!active || !payload?.length) return null
  const nome = { bar: 'Realizado', meta: 'Meta', atual: 'Ano atual', ly: 'Ano anterior' }
  const cor  = { bar: COR_COL, meta: COR_META, atual: COR_ATUAL, ly: COR_LY }
  return (
    <div style={{ background: '#fff', border: '1px solid #BFDBFE', borderRadius: 12, padding: '10px 14px', fontSize: 12, boxShadow: '0 4px 12px rgba(0,0,0,.08)' }}>
      <p style={{ fontWeight: 600, color: '#1E3A6E', marginBottom: 4 }}>{label}</p>
      {payload.filter(p => p.value != null).map((p, i) => (
        <p key={i} style={{ color: cor[p.dataKey] ?? '#64748B', fontWeight: 600 }}>
          {nome[p.dataKey] ?? p.dataKey}: {fmt(p.value, casas, suf)}
        </p>
      ))}
    </div>
  )
}

// Rótulo de valor da coluna, pintado por corRotulo (verde/vermelho/navy).
function RotuloBarra({ x, y, width, value, index, data, sentido, casas, suf }) {
  if (value == null) return null
  return (
    <text x={x + width / 2} y={y - 5} textAnchor="middle"
      fontSize={11} fontWeight={700} fill={corRotulo(data?.[index], sentido)}>
      {fmt(value, casas, suf)}
    </text>
  )
}

// Página individual de um KPI (sub-guia do Dashboard Puxada). Gráfico padrão SDG:
// colunas do ano atual (+ 3 resumos YTD) e linhas de Meta, Ano atual e Ano anterior.
export default function PaginaKpi({ kpiId, nome }) {
  const { profile } = useAuth()
  const amplo = !!(profile?.acesso_total || profile?.todas_unidades)

  const [def, setDef]           = useState(null)
  const [unidades, setUnidades] = useState([])
  const [unidade, setUnidade]   = useState(amplo ? TOTAL : (profile?.unidade_id ?? ''))
  const [ano, setAno]           = useState(ANO_ATUAL)
  const [curMes, setCurMes]     = useState({})
  const [lyMes, setLyMes]       = useState({})
  const [meta, setMeta]         = useState(null)
  const [loading, setLoading]   = useState(true)

  // Def do KPI + unidades (uma vez por KPI)
  useEffect(() => {
    supabase.from('kpis_puxada').select('id, nome, unidade_medida, agregacao, sentido, casas_decimais').eq('id', kpiId).maybeSingle()
      .then(({ data }) => setDef(data))
    supabase.from('unidades').select('id, nome').eq('tipo', 'revenda').eq('ativo', true).order('nome')
      .then(({ data }) => {
        let cds = data ?? []
        if (!amplo && profile?.unidade_id) cds = cds.filter(u => u.id === profile.unidade_id)
        setUnidades(cds)
      })
  }, [kpiId, amplo, profile?.unidade_id])

  const agg = def?.agregacao ?? 'media'

  const carregar = useCallback(async () => {
    if (!def) return
    setLoading(true)
    const isTot = unidade === TOTAL
    const filtro = q => (isTot ? q.not('unidade_id', 'is', null) : q.eq('unidade_id', unidade))
    const [metaRes, curRes, lyRes] = await Promise.all([
      filtro(supabase.from('kpis_puxada_metas').select('meta, unidade_id').eq('kpi_id', kpiId).eq('ano', ano)),
      filtro(supabase.from('kpis_puxada_valores').select('mes, resultado, unidade_id').eq('kpi_id', kpiId).eq('ano', ano)),
      filtro(supabase.from('kpis_puxada_valores').select('mes, resultado, unidade_id').eq('kpi_id', kpiId).eq('ano', ano - 1)),
    ])

    const consolidaMes = rows => {
      if (!isTot) {
        const m = {}; (rows ?? []).forEach(r => { if (r.resultado != null) m[r.mes] = Number(r.resultado) }); return m
      }
      const acc = {}; (rows ?? []).forEach(r => { if (r.resultado != null) (acc[r.mes] ??= []).push(Number(r.resultado)) })
      const out = {}; for (const [mes, vals] of Object.entries(acc)) { const v = aggList(vals, agg); if (v != null) out[mes] = v }
      return out
    }
    setCurMes(consolidaMes(curRes.data))
    setLyMes(consolidaMes(lyRes.data))

    const metas = (metaRes.data ?? []).filter(r => r.meta != null).map(r => Number(r.meta))
    setMeta(isTot ? aggList(metas, agg) : (metas.length ? metas[0] : null))
    setLoading(false)
  }, [def, kpiId, unidade, ano, agg])

  useEffect(() => { if (unidade) carregar() }, [carregar, unidade])

  const casas   = def?.casas_decimais ?? 1
  const suf     = def?.unidade_medida ?? ''
  const sentido = def?.sentido ?? 'maior'

  // 3 resumos YTD + 12 meses. Meta mensal = anual/12 p/ KPI de soma (comparável
  // às colunas); = a própria meta p/ KPI de média (nível alvo por mês).
  const data = useMemo(() => {
    const ytdAtual = consolidar(curMes, agg)
    const ytdLy    = consolidar(lyMes, agg)
    const metaMes  = meta == null ? null : (agg === 'soma' ? meta / 12 : meta)
    const base = [
      { cat: `YTD ${ano - 1}`, bar: ytdLy,   ytd: true, metaRef: meta },
      { cat: 'YTD Meta',       bar: meta,     ytd: true, isMetaBar: true },
      { cat: `YTD ${ano}`,     bar: ytdAtual, ytd: true, metaRef: meta },
    ]
    for (let m = 1; m <= 12; m++) {
      base.push({
        cat: MESES[m - 1],
        bar:   curMes[m] ?? null,
        atual: curMes[m] ?? null,
        meta:  metaMes,
        ly:    lyMes[m] ?? null,
        metaRef: metaMes,
      })
    }
    return base
  }, [curMes, lyMes, meta, agg, ano])

  const temDados = data.some(d => d.bar != null || d.ly != null)

  // O recharts descarta do conjunto de rótulos as barras nulas ou de altura zero
  // (valor null ou 0). Logo, o `index` que o LabelList passa é relativo às barras
  // RENDERIZADAS, não ao `data` completo. Espelhamos o mesmo filtro para o rótulo
  // casar com a barra certa — senão a cor "escorrega" para o mês vizinho.
  const barrasRotulo = useMemo(() => data.filter(d => d.bar != null && d.bar !== 0), [data])

  return (
    <div className="bg-white rounded-2xl border border-cobeb-border shadow-sm p-4">
      <div className="flex items-center justify-between gap-3 mb-3 flex-wrap">
        <h2 className="text-cobeb-text font-semibold text-sm">{nome ?? def?.nome ?? 'KPI'}</h2>
        <div className="flex items-center gap-2">
          <select value={unidade} onChange={e => setUnidade(e.target.value)}
            className="bg-white border border-cobeb-border rounded-lg px-2.5 py-1.5 text-cobeb-text text-xs focus:outline-none focus:border-cobeb-blue">
            {amplo && <option value={TOTAL}>Total (consolidado)</option>}
            {unidades.map(u => <option key={u.id} value={u.id}>{u.nome}</option>)}
          </select>
          <select value={ano} onChange={e => setAno(Number(e.target.value))}
            className="bg-white border border-cobeb-border rounded-lg px-2.5 py-1.5 text-cobeb-text text-xs focus:outline-none focus:border-cobeb-blue">
            {Array.from({ length: 6 }, (_, i) => ANO_ATUAL + 1 - i).map(a => <option key={a} value={a}>{a}</option>)}
          </select>
        </div>
      </div>

      {loading ? (
        <div className="flex justify-center py-20"><div className="w-6 h-6 border-2 border-cobeb-blue border-t-transparent rounded-full animate-spin" /></div>
      ) : !temDados ? (
        <div className="flex items-center justify-center h-64 text-slate-400 text-sm">Sem dados lançados para este KPI no período.</div>
      ) : (
        <ResponsiveContainer width="100%" height={380}>
          <ComposedChart data={data} margin={{ top: 24, right: 16, left: 4, bottom: 8 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#BFDBFE" vertical={false} />
            <XAxis dataKey="cat" tick={{ fontSize: 10, fill: '#94A3B8' }} tickLine={false} axisLine={{ stroke: '#BFDBFE' }} interval={0} angle={-30} textAnchor="end" height={48} />
            <YAxis tick={{ fontSize: 10, fill: '#94A3B8' }} tickLine={false} axisLine={false} width={48} tickFormatter={v => fmt(v, 0, suf)} />
            <Tooltip content={<KpiTooltip casas={casas} suf={suf} />} cursor={{ fill: '#EBF5FF' }} />
            <Legend wrapperStyle={{ fontSize: 11 }} />
            <Bar dataKey="bar" name="Realizado" radius={[4, 4, 0, 0]} maxBarSize={40}>
              {data.map((d, i) => <Cell key={i} fill={d.ytd ? COR_COL_YTD : COR_COL} />)}
              <LabelList dataKey="bar" content={props => (
                <RotuloBarra {...props} data={barrasRotulo} sentido={sentido} casas={casas} suf={suf} />
              )} />
            </Bar>
            <Line type="monotone" dataKey="meta"  name="Meta"          stroke={COR_META}  strokeWidth={2} dot={false} connectNulls={false} strokeDasharray="5 3" />
            <Line type="monotone" dataKey="atual" name="Ano atual"     stroke={COR_ATUAL} strokeWidth={2} dot={{ r: 2 }} connectNulls={false} />
            <Line type="monotone" dataKey="ly"    name="Ano anterior"  stroke={COR_LY}    strokeWidth={2} dot={{ r: 2 }} connectNulls={false} />
          </ComposedChart>
        </ResponsiveContainer>
      )}
    </div>
  )
}
