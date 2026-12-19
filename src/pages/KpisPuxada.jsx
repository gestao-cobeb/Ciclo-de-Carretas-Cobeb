import { useState, useEffect, useCallback, useMemo } from 'react'
import { TrendingUp, LogOut, LayoutGrid, Plus, Trash2, AlertCircle } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { supabase } from '../lib/supabase'

const MESES = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez']
const AGORA = new Date()
const ANO_ATUAL = AGORA.getFullYear()
const MES_ATUAL = AGORA.getMonth() + 1
const TOTAL = 'TOTAL' // sentinela da unidade "Total (consolidado)" = unidade_id NULL

// Lista padronizada de unidades de medida (sufixo exibido junto do valor).
const UNIDADES_MEDIDA = ['%', 'hl', 'plt', 'cx', 'un', 'R$', 'kg', 'dias', 'h', 'min']

// pt-BR: aceita vírgula decimal e ponto de milhar. Vazio -> null.
function parseNum(raw) {
  if (raw == null) return null
  let s = String(raw).trim()
  if (s === '') return null
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.')
  const n = Number(s)
  return isNaN(n) ? null : n
}

function fmt(v, casas, suf) {
  if (v == null || isNaN(v)) return '—'
  const num = Number(v).toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas })
  if (!suf) return num
  return suf === '%' ? `${num}%` : `${num} ${suf}`
}

// Consolida os meses 1..ateMes (ignora vazios): soma ou média conforme o KPI.
function consolidar(mesMap, agregacao, ateMes) {
  const vals = []
  for (let m = 1; m <= ateMes; m++) {
    const v = mesMap?.[m]
    if (v != null && !isNaN(v)) vals.push(Number(v))
  }
  if (!vals.length) return null
  const soma = vals.reduce((s, n) => s + n, 0)
  return agregacao === 'soma' ? soma : soma / vals.length
}

// Consolida uma lista de valores de unidades diferentes (mesmo mês): soma ou média.
function aggList(vals, agregacao) {
  if (!vals.length) return null
  const soma = vals.reduce((s, n) => s + n, 0)
  return agregacao === 'soma' ? soma : soma / vals.length
}

// Tendência de fechamento: soma -> anualiza (YTD/mesRef*12); média -> a própria média YTD.
function tendencia(mesMap, agregacao, mesRef) {
  if (agregacao === 'soma') {
    const soma = consolidar(mesMap, 'soma', mesRef)
    return soma == null ? null : (soma / mesRef) * 12
  }
  return consolidar(mesMap, 'media', mesRef)
}

// Módulo KPIs de Puxada: planilha editável de indicadores (Meta anual + resultado
// mensal por CD e ano). YTD/LY/Tendência são calculados. unidade_id NULL = Total.
export default function KpisPuxada() {
  const { profile, signOut, modoVisao, setModoVisao } = useAuth()
  const navigate = useNavigate()

  const amplo = !!(profile?.acesso_total || profile?.todas_unidades) // vê/gere tudo e o Total

  const [unidades, setUnidades] = useState([])
  const [unidade, setUnidade]   = useState(amplo ? TOTAL : (profile?.unidade_id ?? ''))
  const [ano, setAno]           = useState(ANO_ATUAL)
  const [mesRef, setMesRef]     = useState(MES_ATUAL)

  const [kpis, setKpis]   = useState([])            // definições
  const [metas, setMetas] = useState({})            // kpi_id -> string (meta do ano/unidade)
  const [resCur, setResCur] = useState({})          // kpi_id -> { mes: string }  (ano selecionado)
  const [valLy, setValLy]   = useState({})          // kpi_id -> { mes: number }   (ano-1)

  const [loading, setLoading] = useState(false)
  const [erro, setErro]       = useState(null)
  const [novoNome, setNovoNome] = useState('')

  const unidadeDb = useCallback(() => (unidade === TOTAL ? null : unidade), [unidade])

  // Opções de unidade: visão ampla vê Total + todos os CDs; CD fixo só o seu.
  useEffect(() => {
    supabase.from('unidades').select('id, nome').eq('tipo', 'revenda').eq('ativo', true).order('nome')
      .then(({ data }) => {
        let cds = data ?? []
        if (!amplo && profile?.unidade_id) cds = cds.filter(u => u.id === profile.unidade_id)
        setUnidades(cds)
      })
  }, [amplo, profile?.unidade_id])

  const carregar = useCallback(async () => {
    setLoading(true); setErro(null)
    try {
      const isTot = unidade === TOTAL
      // Total: puxa TODAS as unidades (exclui as linhas NULL antigas) e consolida.
      // Unidade específica: só as linhas daquele CD.
      const filtro = q => (isTot ? q.not('unidade_id', 'is', null) : q.eq('unidade_id', unidade))

      const [kpiRes, metaRes, curRes, lyRes] = await Promise.all([
        supabase.from('kpis_puxada')
          .select('id, nome, unidade_medida, agregacao, sentido, casas_decimais, ordem, ativo')
          .eq('ativo', true).order('ordem').order('nome'),
        filtro(supabase.from('kpis_puxada_metas').select('kpi_id, meta').eq('ano', ano)),
        filtro(supabase.from('kpis_puxada_valores').select('kpi_id, mes, resultado').eq('ano', ano)),
        filtro(supabase.from('kpis_puxada_valores').select('kpi_id, mes, resultado').eq('ano', ano - 1)),
      ])

      if (kpiRes.error) throw kpiRes.error
      const defs = kpiRes.data ?? []
      setKpis(defs)
      const aggOf = Object.fromEntries(defs.map(k => [k.id, k.agregacao]))

      if (isTot) {
        // Consolida por KPI (meta) e por KPI×mês (resultado), somando ou tirando
        // média entre as unidades conforme o tipo do KPI.
        const metaAcc = {}
        ;(metaRes.data ?? []).forEach(r => { if (r.meta != null) (metaAcc[r.kpi_id] ??= []).push(Number(r.meta)) })
        const mMap = {}
        for (const [kid, arr] of Object.entries(metaAcc)) { const v = aggList(arr, aggOf[kid]); if (v != null) mMap[kid] = String(v) }
        setMetas(mMap)

        const consolidaMes = rows => {
          const acc = {} // kpi -> mes -> [vals]
          ;(rows ?? []).forEach(r => { if (r.resultado != null) ((acc[r.kpi_id] ??= {})[r.mes] ??= []).push(Number(r.resultado)) })
          const out = {}
          for (const [kid, byMes] of Object.entries(acc)) {
            out[kid] = {}
            for (const [mes, vals] of Object.entries(byMes)) { const v = aggList(vals, aggOf[kid]); if (v != null) out[kid][mes] = v }
          }
          return out
        }
        const cNums = consolidaMes(curRes.data)
        const cMap = {}
        for (const [kid, byMes] of Object.entries(cNums)) { cMap[kid] = {}; for (const [mes, v] of Object.entries(byMes)) cMap[kid][mes] = String(v) }
        setResCur(cMap)
        setValLy(consolidaMes(lyRes.data))
      } else {
        const mMap = {}
        ;(metaRes.data ?? []).forEach(r => { mMap[r.kpi_id] = r.meta == null ? '' : String(r.meta) })
        setMetas(mMap)

        const cMap = {}
        ;(curRes.data ?? []).forEach(r => {
          if (!cMap[r.kpi_id]) cMap[r.kpi_id] = {}
          cMap[r.kpi_id][r.mes] = r.resultado == null ? '' : String(r.resultado)
        })
        setResCur(cMap)

        const lMap = {}
        ;(lyRes.data ?? []).forEach(r => {
          if (r.resultado == null) return
          if (!lMap[r.kpi_id]) lMap[r.kpi_id] = {}
          lMap[r.kpi_id][r.mes] = Number(r.resultado)
        })
        setValLy(lMap)
      }
    } catch (e) {
      setErro(e.message || 'Erro ao carregar.')
    } finally {
      setLoading(false)
    }
  }, [unidade, ano])

  useEffect(() => { if (unidade) carregar() }, [carregar, unidade])

  // ── Persistência (upsert por célula no blur) ──────────────────────────────
  async function salvarResultado(kpiId, mes, raw) {
    const resultado = parseNum(raw)
    const { error } = await supabase.from('kpis_puxada_valores').upsert(
      { kpi_id: kpiId, unidade_id: unidadeDb(), ano, mes, resultado, updated_at: new Date().toISOString() },
      { onConflict: 'kpi_id,unidade_id,ano,mes' },
    )
    if (error) setErro(error.message)
  }

  async function salvarMeta(kpiId, raw) {
    const meta = parseNum(raw)
    const { error } = await supabase.from('kpis_puxada_metas').upsert(
      { kpi_id: kpiId, unidade_id: unidadeDb(), ano, meta, updated_at: new Date().toISOString() },
      { onConflict: 'kpi_id,unidade_id,ano' },
    )
    if (error) setErro(error.message)
  }

  async function salvarDef(kpiId, patch) {
    const { error } = await supabase.from('kpis_puxada').update(patch).eq('id', kpiId)
    if (error) { setErro(error.message); return false }
    setKpis(p => p.map(k => (k.id === kpiId ? { ...k, ...patch } : k)))
    // Mudar o Tipo (soma/média) muda a consolidação do Total — recarrega.
    if ('agregacao' in patch && unidade === TOTAL) carregar()
    return true
  }

  async function adicionarKpi() {
    const nome = novoNome.trim()
    if (!nome) return
    const ordem = (kpis[kpis.length - 1]?.ordem ?? 0) + 1
    const { error } = await supabase.from('kpis_puxada').insert({ nome, ordem })
    if (error) { setErro(error.message); return }
    setNovoNome('')
    await carregar()
  }

  async function excluirKpi(id) {
    if (!window.confirm('Excluir este KPI e todos os seus valores (todas as unidades e anos)?')) return
    const { error } = await supabase.from('kpis_puxada').delete().eq('id', id)
    if (error) { setErro(error.message); return }
    await carregar()
  }

  // Edição local (mantém o que o usuário digita; persiste no blur)
  const setResLocal = (kpiId, mes, val) =>
    setResCur(p => ({ ...p, [kpiId]: { ...(p[kpiId] ?? {}), [mes]: val } }))
  const setMetaLocal = (kpiId, val) => setMetas(p => ({ ...p, [kpiId]: val }))

  const curNums = useMemo(() => {
    const out = {}
    for (const k of kpis) {
      const m = {}
      const src = resCur[k.id] ?? {}
      for (let i = 1; i <= 12; i++) { const n = parseNum(src[i]); if (n != null) m[i] = n }
      out[k.id] = m
    }
    return out
  }, [kpis, resCur])

  const anos = useMemo(() => {
    const base = []
    for (let a = ANO_ATUAL + 1; a >= ANO_ATUAL - 4; a--) base.push(a)
    return base
  }, [])

  const inputCls = 'w-16 text-right bg-transparent px-1 py-1 rounded focus:outline-none focus:bg-cobeb-sky/60 text-cobeb-text'
  const isTotal = unidade === TOTAL

  return (
    <div className="min-h-screen bg-[#EBF5FF]">
      <header className="sticky top-0 z-40 bg-cobeb-navy border-b border-blue-800 px-3 py-2 sm:px-5 sm:py-3.5 flex items-center justify-between shadow-md shadow-cobeb-navy/20">
        <div className="flex items-center gap-2 min-w-0">
          <TrendingUp size={16} className="text-cyan-400 shrink-0" />
          <p className="text-white text-sm font-semibold truncate">KPIs de Puxada</p>
        </div>
        <div className="flex items-center gap-1">
          {modoVisao && (
            <button onClick={() => { setModoVisao(null); navigate('/selecionar-modulo') }}
              className="text-cobeb-yellow hover:text-white transition-colors p-1.5 rounded-lg hover:bg-white/10" title="Trocar Módulo">
              <LayoutGrid size={16} />
            </button>
          )}
          <button onClick={signOut}
            className="text-blue-300/70 hover:text-white transition-colors p-1.5 rounded-lg hover:bg-white/10" title="Sair">
            <LogOut size={16} />
          </button>
        </div>
      </header>

      <main className="w-full px-3 sm:px-6 pt-4 pb-12 space-y-4">
        {/* Controles */}
        <div className="bg-white rounded-xl border border-cobeb-border p-3 flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-xs text-slate-500">
            Unidade
            <select value={unidade} onChange={e => setUnidade(e.target.value)}
              className="bg-white border border-cobeb-border rounded-lg px-2.5 py-1.5 text-cobeb-text text-xs focus:outline-none focus:border-cobeb-blue min-w-[180px]">
              {amplo && <option value={TOTAL}>Total (consolidado)</option>}
              {unidades.map(u => <option key={u.id} value={u.id}>{u.nome}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-slate-500">
            Ano
            <select value={ano} onChange={e => setAno(Number(e.target.value))}
              className="bg-white border border-cobeb-border rounded-lg px-2.5 py-1.5 text-cobeb-text text-xs focus:outline-none focus:border-cobeb-blue">
              {anos.map(a => <option key={a} value={a}>{a}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-slate-500">
            Mês de referência
            <select value={mesRef} onChange={e => setMesRef(Number(e.target.value))}
              className="bg-white border border-cobeb-border rounded-lg px-2.5 py-1.5 text-cobeb-text text-xs focus:outline-none focus:border-cobeb-blue">
              {MESES.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
            </select>
          </label>
          <p className="text-[11px] text-slate-400 ml-auto self-end max-w-xs leading-snug">
            {isTotal
              ? 'Total = consolidado das unidades (soma ou média conforme o Tipo); somente leitura.'
              : `YTD e LY acumulam até o mês de referência. LY = mesmo período do ano anterior (${ano - 1}).`}
          </p>
        </div>

        {erro && (
          <div className="flex items-center gap-2 bg-red-50 border border-red-200 text-red-700 text-xs rounded-lg px-3 py-2">
            <AlertCircle size={14} /> {erro}
          </div>
        )}

        {/* Planilha */}
        <div className="bg-white rounded-xl border border-cobeb-border overflow-x-auto">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="bg-cobeb-sky/60 text-cobeb-navy">
                <th className="text-left font-semibold px-2 py-2 sticky left-0 bg-cobeb-sky/60 min-w-[160px]">Nome do KPI</th>
                <th className="font-semibold px-2 py-2">Tipo</th>
                <th className="font-semibold px-2 py-2" title="Quando a meta é atingida: resultado maior OU menor que a meta">Meta OK</th>
                <th className="font-semibold px-2 py-2">Un</th>
                <th className="font-semibold px-2 py-2">Meta</th>
                {MESES.map(m => <th key={m} className="font-semibold px-1 py-2">{m}</th>)}
                <th className="font-semibold px-2 py-2 bg-cyan-50">YTD</th>
                <th className="font-semibold px-2 py-2 bg-cyan-50">LY</th>
                <th className="font-semibold px-2 py-2 bg-cyan-50">Tend.</th>
                {amplo && <th className="px-1 py-2" />}
              </tr>
            </thead>
            <tbody>
              {kpis.map(k => {
                const casas = k.casas_decimais ?? 1
                const suf   = k.unidade_medida ?? ''
                const ytd   = consolidar(curNums[k.id], k.agregacao, mesRef)
                const ly    = consolidar(valLy[k.id], k.agregacao, mesRef)
                const tend  = tendencia(curNums[k.id], k.agregacao, mesRef)
                const meta  = parseNum(metas[k.id])
                let ytdCls = 'text-cobeb-text'
                if (meta != null && ytd != null) {
                  const bom = k.sentido === 'menor' ? ytd <= meta : ytd >= meta
                  ytdCls = bom ? 'text-emerald-600 font-semibold' : 'text-red-600 font-semibold'
                }
                return (
                  <tr key={k.id} className="border-t border-cobeb-border/60 hover:bg-cobeb-sky/20">
                    <td className="px-2 py-1 sticky left-0 bg-white">
                      {amplo ? (
                        <input defaultValue={k.nome}
                          onBlur={e => { const v = e.target.value.trim(); if (v && v !== k.nome) salvarDef(k.id, { nome: v }) }}
                          className="w-40 bg-transparent px-1 py-1 rounded focus:outline-none focus:bg-cobeb-sky/60 text-cobeb-text font-medium" />
                      ) : <span className="font-medium text-cobeb-text">{k.nome}</span>}
                    </td>
                    <td className="px-1 py-1 text-center">
                      {amplo ? (
                        <select defaultValue={k.agregacao}
                          onChange={e => salvarDef(k.id, { agregacao: e.target.value })}
                          className="bg-transparent text-[11px] text-slate-600 focus:outline-none">
                          <option value="media">Média</option>
                          <option value="soma">Soma</option>
                        </select>
                      ) : <span className="text-slate-500">{k.agregacao === 'soma' ? 'Soma' : 'Média'}</span>}
                    </td>
                    <td className="px-1 py-1 text-center">
                      {amplo ? (
                        <select defaultValue={k.sentido}
                          onChange={e => salvarDef(k.id, { sentido: e.target.value })}
                          className="bg-transparent text-[11px] text-slate-600 focus:outline-none">
                          <option value="maior">≥ meta</option>
                          <option value="menor">≤ meta</option>
                        </select>
                      ) : <span className="text-slate-500">{k.sentido === 'menor' ? '≤ meta' : '≥ meta'}</span>}
                    </td>
                    <td className="px-1 py-1 text-center">
                      {amplo ? (
                        <select value={k.unidade_medida ?? ''}
                          onChange={e => salvarDef(k.id, { unidade_medida: e.target.value || null })}
                          className="bg-transparent text-[11px] text-slate-600 focus:outline-none">
                          <option value="">—</option>
                          {UNIDADES_MEDIDA.map(u => <option key={u} value={u}>{u}</option>)}
                        </select>
                      ) : <span className="text-slate-500">{suf || '—'}</span>}
                    </td>
                    <td className="px-1 py-1">
                      {isTotal ? (
                        <div className="w-16 text-right px-1 py-1 font-medium text-cobeb-text">{fmt(meta, casas, suf)}</div>
                      ) : (
                        <input value={metas[k.id] ?? ''}
                          onChange={e => setMetaLocal(k.id, e.target.value)}
                          onBlur={e => salvarMeta(k.id, e.target.value)}
                          className={`${inputCls} font-medium`} inputMode="decimal" />
                      )}
                    </td>
                    {Array.from({ length: 12 }, (_, i) => i + 1).map(mes => (
                      <td key={mes} className={`px-0.5 py-1 ${mes > mesRef ? 'bg-slate-50/60' : ''}`}>
                        {isTotal ? (
                          <div className="w-16 text-right px-1 py-1 text-cobeb-text">{fmt(curNums[k.id]?.[mes] ?? null, casas, suf)}</div>
                        ) : (
                          <input value={resCur[k.id]?.[mes] ?? ''}
                            onChange={e => setResLocal(k.id, mes, e.target.value)}
                            onBlur={e => salvarResultado(k.id, mes, e.target.value)}
                            className={inputCls} inputMode="decimal" />
                        )}
                      </td>
                    ))}
                    <td className={`px-2 py-1 text-right bg-cyan-50/60 ${ytdCls}`}>{fmt(ytd, casas, suf)}</td>
                    <td className="px-2 py-1 text-right bg-cyan-50/60 text-slate-500">{fmt(ly, casas, suf)}</td>
                    <td className="px-2 py-1 text-right bg-cyan-50/60 text-cobeb-navy font-semibold">{fmt(tend, casas, suf)}</td>
                    {amplo && (
                      <td className="px-1 py-1 text-center">
                        <button onClick={() => excluirKpi(k.id)} className="text-slate-300 hover:text-red-500" title="Excluir KPI">
                          <Trash2 size={14} />
                        </button>
                      </td>
                    )}
                  </tr>
                )
              })}
              {!kpis.length && !loading && (
                <tr><td colSpan={amplo ? 21 : 20} className="text-center text-slate-400 py-8 text-sm">Nenhum KPI cadastrado ainda.</td></tr>
              )}
              {loading && (
                <tr><td colSpan={amplo ? 21 : 20} className="text-center text-slate-400 py-8 text-sm">Carregando…</td></tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Adicionar KPI (só visão ampla gere a lista) */}
        {amplo && (
          <div className="bg-white rounded-xl border border-cobeb-border p-3 flex items-center gap-2">
            <input value={novoNome} onChange={e => setNovoNome(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') adicionarKpi() }}
              placeholder="Nome do novo KPI"
              className="flex-1 bg-white border border-cobeb-border rounded-lg px-3 py-1.5 text-cobeb-text text-xs focus:outline-none focus:border-cobeb-blue" />
            <button onClick={adicionarKpi} disabled={!novoNome.trim()}
              className="flex items-center gap-1.5 bg-cyan-600 hover:bg-cyan-700 disabled:opacity-40 text-white text-xs font-semibold rounded-lg px-3 py-2 transition-colors">
              <Plus size={14} /> Adicionar KPI
            </button>
          </div>
        )}
      </main>
    </div>
  )
}
