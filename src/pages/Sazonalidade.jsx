import { useState, useEffect, useCallback, useMemo } from 'react'
import { CalendarRange, LogOut, LayoutGrid, Plus, Trash2, AlertCircle } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { supabase } from '../lib/supabase'

const dtBR = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '—')

const TEND = {
  bloqueio: { label: 'Bloqueio (fora do plano)', cls: 'bg-red-100 text-red-700 border-red-200' },
  alta: { label: 'Alta (alvo = máximo)', cls: 'bg-emerald-100 text-emerald-700 border-emerald-200' },
  queda: { label: 'Queda (alvo = objetivo)', cls: 'bg-amber-100 text-amber-700 border-amber-200' },
}

const VAZIO = { unidade_id: '', sku: '', descricao: '', tendencia: 'bloqueio', data_inicio: '', data_fim: '', observacao: '' }

// Módulo de Sazonalidade: cadastra tendência (bloqueio/alta/queda) por CD e SKU,
// consumido pelo motor do Agente de Marcação (marc_sazonalidade). Extraído da aba
// homônima do Agente de Marcação para virar módulo próprio, liberado por permissão.
export default function Sazonalidade() {
  const { profile, signOut, modoVisao, setModoVisao } = useAuth()
  const navigate = useNavigate()

  const [unidades, setUnidades] = useState([])
  const [lista, setLista] = useState([])
  const [form, setForm] = useState(VAZIO)
  const [loading, setLoading] = useState(false)
  const [erro, setErro] = useState(null)
  const [salvando, setSalvando] = useState(false)
  const [filtroUnidade, setFiltroUnidade] = useState('')
  const [filtroBusca, setFiltroBusca] = useState('')

  const nomeCD = useMemo(() => Object.fromEntries(unidades.map((u) => [u.id, u.nome])), [unidades])

  // Filtra por CD e por texto na descrição/SKU (ex.: "brahma" traz todos os SKUs
  // com brahma na descrição). Case-insensitive, no cliente (a lista já vem toda).
  const listaFiltrada = useMemo(() => {
    const q = filtroBusca.trim().toLowerCase()
    return lista.filter((r) => {
      if (filtroUnidade && r.unidade_id !== filtroUnidade) return false
      if (q && !`${r.descricao ?? ''} ${r.sku ?? ''}`.toLowerCase().includes(q)) return false
      return true
    })
  }, [lista, filtroUnidade, filtroBusca])

  const carregar = useCallback(async () => {
    setLoading(true); setErro(null)
    const { data, error } = await supabase.from('marc_sazonalidade')
      .select('id, unidade_id, revenda, sku, descricao, tendencia, data_inicio, data_fim, observacao')
      .order('created_at', { ascending: false })
    if (error) setErro(error.message)
    setLista(data ?? [])
    setLoading(false)
  }, [])

  useEffect(() => {
    supabase.from('unidades').select('id, nome').eq('tipo', 'revenda').eq('ativo', true).order('nome')
      .then(({ data }) => setUnidades(data ?? []))
    carregar()
  }, [carregar])

  async function buscarDescricao(sku) {
    const cod = String(sku || '').trim()
    if (!cod) return
    const { data } = await supabase.from('produtos_catalogo').select('descricao').eq('codigo', cod).maybeSingle()
    setForm((f) => ({ ...f, descricao: data?.descricao ?? '' }))
  }

  async function salvar() {
    if (!form.sku.trim() || !form.tendencia) { setErro('Informe o código e a tendência.'); return }
    setSalvando(true); setErro(null)
    try {
      const alvo = form.unidade_id ? [form.unidade_id] : unidades.map((u) => u.id)
      if (!alvo.length) throw new Error('Nenhum CD disponível.')
      const base = {
        sku: form.sku.trim(), descricao: form.descricao || null, tendencia: form.tendencia,
        data_inicio: form.data_inicio || null, data_fim: form.data_fim || null,
        observacao: form.observacao || null, criado_por: profile?.id,
      }
      const rows = alvo.map((uid) => ({ ...base, unidade_id: uid, revenda: nomeCD[uid] ?? null }))
      const { error } = await supabase.from('marc_sazonalidade').insert(rows)
      if (error) throw error
      setForm(VAZIO)
      await carregar()
    } catch (e) {
      setErro(e.message || 'Erro ao salvar.')
    } finally {
      setSalvando(false)
    }
  }

  async function excluir(id) {
    await supabase.from('marc_sazonalidade').delete().eq('id', id)
    await carregar()
  }

  return (
    <div className="min-h-screen bg-[#EBF5FF]">
      <header className="sticky top-0 z-40 bg-cobeb-navy border-b border-blue-800 px-3 py-2 sm:px-5 sm:py-3.5 flex items-center justify-between shadow-md shadow-cobeb-navy/20">
        <div className="flex items-center gap-2 min-w-0">
          <CalendarRange size={16} className="text-violet-400 shrink-0" />
          <p className="text-white text-sm font-semibold truncate">Sazonalidade</p>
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

      <main className="max-w-4xl mx-auto px-3 sm:px-4 pt-4 pb-12 space-y-4">
        {/* Formulário de cadastro */}
        <div className="bg-white rounded-xl border border-cobeb-border p-3 space-y-2">
          <p className="text-xs font-semibold text-cobeb-text">Cadastrar sazonalidade</p>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <select value={form.unidade_id} onChange={(e) => setForm((f) => ({ ...f, unidade_id: e.target.value }))}
              className="border border-cobeb-border rounded-lg px-2 py-1 text-xs bg-white">
              <option value="">Todos os CDs</option>
              {unidades.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
            </select>
            <input placeholder="Código (SKU)" value={form.sku}
              onChange={(e) => setForm((f) => ({ ...f, sku: e.target.value }))}
              onBlur={(e) => buscarDescricao(e.target.value)}
              className="border border-cobeb-border rounded-lg px-2 py-1 text-xs" />
            <input readOnly placeholder="Produto (automático)" value={form.descricao}
              className="border border-cobeb-border rounded-lg px-2 py-1 text-xs bg-slate-50 text-slate-500 col-span-2" />
            <select value={form.tendencia} onChange={(e) => setForm((f) => ({ ...f, tendencia: e.target.value }))}
              className="border border-cobeb-border rounded-lg px-2 py-1 text-xs bg-white">
              <option value="bloqueio">Bloqueio (fora do plano)</option>
              <option value="alta">Alta (alvo = máximo)</option>
              <option value="queda">Queda (alvo = objetivo)</option>
            </select>
            <label className="flex items-center gap-1 text-[11px] text-slate-500">Início
              <input type="date" value={form.data_inicio} onChange={(e) => setForm((f) => ({ ...f, data_inicio: e.target.value }))}
                className="border border-cobeb-border rounded-lg px-1.5 py-1 text-xs flex-1" />
            </label>
            <label className="flex items-center gap-1 text-[11px] text-slate-500">Fim
              <input type="date" value={form.data_fim} onChange={(e) => setForm((f) => ({ ...f, data_fim: e.target.value }))}
                className="border border-cobeb-border rounded-lg px-1.5 py-1 text-xs flex-1" />
            </label>
            <input placeholder="Observação" value={form.observacao}
              onChange={(e) => setForm((f) => ({ ...f, observacao: e.target.value }))}
              className="border border-cobeb-border rounded-lg px-2 py-1 text-xs" />
          </div>
          <div className="flex items-center justify-between">
            <p className="text-[11px] text-slate-400">Sem datas = vale sempre. Bloqueio tira do plano; alta mira o máximo; queda mira o objetivo.</p>
            <button onClick={salvar} disabled={salvando}
              className="flex items-center gap-1.5 bg-cobeb-navy text-white rounded-lg px-3 py-1 text-xs font-semibold hover:bg-cobeb-navy/90 disabled:opacity-50">
              <Plus size={13} /> {salvando ? 'Salvando…' : 'Adicionar'}
            </button>
          </div>
          {erro && <div className="text-xs text-red-600 flex items-center gap-1"><AlertCircle size={13} /> {erro}</div>}
        </div>

        {/* Filtros */}
        <div className="bg-white rounded-xl border border-cobeb-border p-2 flex flex-wrap items-center gap-2">
          <select value={filtroUnidade} onChange={(e) => setFiltroUnidade(e.target.value)}
            className="border border-cobeb-border rounded-lg px-2 py-1 text-xs bg-white">
            <option value="">Todos os CDs</option>
            {unidades.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
          </select>
          <input placeholder="Buscar produto (ex.: brahma)" value={filtroBusca}
            onChange={(e) => setFiltroBusca(e.target.value)}
            className="flex-1 min-w-[160px] border border-cobeb-border rounded-lg px-2 py-1 text-xs" />
          <span className="text-[11px] text-slate-400 whitespace-nowrap">{listaFiltrada.length} de {lista.length}</span>
          {(filtroUnidade || filtroBusca) && (
            <button onClick={() => { setFiltroUnidade(''); setFiltroBusca('') }}
              className="text-[11px] text-slate-500 hover:text-cobeb-navy border border-cobeb-border rounded-lg px-2 py-1">Limpar</button>
          )}
        </div>

        {/* Lista */}
        {loading ? (
          <div className="flex justify-center py-10"><div className="w-7 h-7 border-2 border-cobeb-navy border-t-transparent rounded-full animate-spin" /></div>
        ) : lista.length === 0 ? (
          <div className="bg-white rounded-2xl border border-cobeb-border p-8 text-center text-slate-500 text-sm">Nenhuma sazonalidade cadastrada.</div>
        ) : listaFiltrada.length === 0 ? (
          <div className="bg-white rounded-2xl border border-cobeb-border p-8 text-center text-slate-500 text-sm">Nenhum resultado para o filtro.</div>
        ) : (
          <div className="bg-white rounded-2xl border border-cobeb-border overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-[#EBF5FF] text-slate-600 text-[10px] uppercase tracking-wide">
                    <th className="text-left px-2 py-1.5 font-semibold">CD</th>
                    <th className="text-left px-2 py-1.5 font-semibold">SKU</th>
                    <th className="text-left px-2 py-1.5 font-semibold">Produto</th>
                    <th className="text-left px-2 py-1.5 font-semibold">Tendência</th>
                    <th className="text-center px-2 py-1.5 font-semibold">Início</th>
                    <th className="text-center px-2 py-1.5 font-semibold">Fim</th>
                    <th className="text-left px-2 py-1.5 font-semibold">Obs.</th>
                    <th className="px-2 py-1.5"></th>
                  </tr>
                </thead>
                <tbody>
                  {listaFiltrada.map((r) => (
                    <tr key={r.id} className="border-b border-slate-50 hover:bg-slate-50">
                      <td className="px-2 py-1.5 text-slate-500 whitespace-nowrap">{r.revenda || nomeCD[r.unidade_id] || '—'}</td>
                      <td className="px-2 py-1.5 font-mono text-slate-600">{r.sku}</td>
                      <td className="px-2 py-1.5 text-cobeb-text min-w-[160px]">{r.descricao || '—'}</td>
                      <td className="px-2 py-1.5">
                        <span className={`inline-block text-[10px] font-bold px-2 py-0.5 rounded-full border ${TEND[r.tendencia]?.cls ?? ''}`}>{TEND[r.tendencia]?.label ?? r.tendencia}</span>
                      </td>
                      <td className="px-2 py-1.5 text-center text-slate-500">{dtBR(r.data_inicio)}</td>
                      <td className="px-2 py-1.5 text-center text-slate-500">{dtBR(r.data_fim)}</td>
                      <td className="px-2 py-1.5 text-slate-500">{r.observacao || '—'}</td>
                      <td className="px-2 py-1.5 text-right">
                        <button onClick={() => excluir(r.id)} className="text-slate-400 hover:text-red-600" title="Excluir">
                          <Trash2 size={13} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </main>
    </div>
  )
}
