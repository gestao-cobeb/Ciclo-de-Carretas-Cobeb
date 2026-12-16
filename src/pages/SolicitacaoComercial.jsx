import { useState, useEffect, useCallback, useMemo } from 'react'
import { ShoppingCart, LogOut, LayoutGrid, Plus, Trash2, AlertCircle, Check, Clock, Search, X } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { supabase } from '../lib/supabase'

const fmt = (n) => Number(n ?? 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 })
const dtBR = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '—')
const VAZIO = { unidade_id: '', sku: '', descricao: '', quantidade_paletes: '', motivo: '' }

// Módulo multiusuário: digita código + quantidade, descrição automática, tabela
// editável que guarda quem lançou. Pendentes são descontados do estoque pelo
// motor do Agente de Marcação (marc_sol_comercial, status PENDENTE).
export default function SolicitacaoComercial() {
  const { profile, signOut, modoVisao, setModoVisao } = useAuth()
  const navigate = useNavigate()
  // Só admin total conclui (alterna status) ou exclui; os demais só cadastram.
  // A baixa automática por puxado (marc_sol_comercial_baixar) continua para todos.
  const isAdminTotal = profile?.acesso_total === true
  const [aba, setAba] = useState('solicitacao')

  const [unidades, setUnidades] = useState([])
  const [lista, setLista] = useState([])
  const [saldo, setSaldo] = useState({})   // (unidade|sku) → { puxado, restante, reservado }
  const [demanda, setDemanda] = useState({}) // (unidade|sku) → demanda do mês (>0 = tem)
  const [form, setForm] = useState(VAZIO)
  const [loading, setLoading] = useState(false)
  const [erro, setErro] = useState(null)
  const [salvando, setSalvando] = useState(false)
  const [filtroStatus, setFiltroStatus] = useState('TODOS') // TODOS | PENDENTE | ATENDIDA
  const [buscaProduto, setBuscaProduto] = useState('')

  const nomeCD = useMemo(() => Object.fromEntries(unidades.map((u) => [u.id, u.nome])), [unidades])

  const carregar = useCallback(async () => {
    setLoading(true); setErro(null)
    // Baixa automática: PENDENTE cujo puxado já alcançou o reservado vira ATENDIDA
    // no banco (script 135). Best-effort — não trava a tela se a função faltar.
    try { await supabase.rpc('marc_sol_comercial_baixar') } catch { /* segue */ }
    const [{ data, error }, { data: sal }, { data: dem }] = await Promise.all([
      supabase.from('marc_sol_comercial')
        .select('id, unidade_id, revenda, sku, descricao, quantidade_paletes, motivo, status, criado_por_nome, data_evento, created_at')
        .order('created_at', { ascending: false }),
      supabase.from('vw_marc_sol_comercial_saldo')
        .select('unidade_id, sku, reservado_paletes, puxado_paletes, restante_paletes'),
      supabase.from('vw_marc_demanda_mes').select('unidade_id, sku, demanda'),
    ])
    if (error) setErro(error.message)
    setLista(data ?? [])
    setSaldo(Object.fromEntries((sal ?? []).map((s) => [
      `${s.unidade_id}|${s.sku}`,
      { reservado: Number(s.reservado_paletes) || 0, puxado: Number(s.puxado_paletes) || 0, restante: Number(s.restante_paletes) || 0 },
    ])))
    setDemanda(Object.fromEntries((dem ?? []).map((d) => [`${d.unidade_id}|${d.sku}`, Number(d.demanda) || 0])))
    setLoading(false)
  }, [])

  // true = SKU tem demanda aprovada do mês naquele CD (>0). Sem demanda, a
  // solicitação é inerte no motor (não reserva estoque) — só sinaliza.
  const temDemanda = useCallback((unidade_id, sku) => (demanda[`${unidade_id}|${String(sku).trim()}`] ?? 0) > 0, [demanda])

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
    if (!form.unidade_id) { setErro('Selecione o CD.'); return }
    if (!form.sku.trim()) { setErro('Informe o código.'); return }
    const qtd = Number(form.quantidade_paletes)
    if (!(qtd > 0)) { setErro('Informe a quantidade de paletes.'); return }
    setSalvando(true); setErro(null)
    try {
      const { error } = await supabase.from('marc_sol_comercial').insert({
        unidade_id: form.unidade_id,
        revenda: nomeCD[form.unidade_id] ?? null,
        sku: form.sku.trim(),
        descricao: form.descricao || null,
        quantidade_paletes: qtd,
        motivo: form.motivo || null,
        status: 'PENDENTE',
        criado_por: profile?.id,
        criado_por_nome: profile?.nome ?? null,
      })
      if (error) throw error
      setForm(VAZIO)
      await carregar()
    } catch (e) {
      setErro(e.message || 'Erro ao salvar.')
    } finally {
      setSalvando(false)
    }
  }

  async function alternarStatus(r) {
    if (!isAdminTotal) return
    const novo = r.status === 'PENDENTE' ? 'ATENDIDA' : 'PENDENTE'
    await supabase.from('marc_sol_comercial')
      .update({ status: novo, atualizado_por_nome: profile?.nome ?? null, updated_at: new Date().toISOString() })
      .eq('id', r.id)
    await carregar()
  }

  async function excluir(id) {
    if (!isAdminTotal) return
    await supabase.from('marc_sol_comercial').delete().eq('id', id)
    await carregar()
  }

  const totalPendente = useMemo(
    () => lista.filter((r) => r.status === 'PENDENTE').reduce((a, r) => a + (Number(r.quantidade_paletes) || 0), 0),
    [lista],
  )

  // Filtros da tabela: status (Todos/Pendente/Atendida) + busca por produto
  // (casa em descrição OU código, ex.: "brahma" acha tudo que tem brahma).
  const listaFiltrada = useMemo(() => {
    const q = buscaProduto.trim().toLowerCase()
    return lista.filter((r) => {
      if (filtroStatus !== 'TODOS' && r.status !== filtroStatus) return false
      if (q && !`${r.descricao ?? ''} ${r.sku ?? ''}`.toLowerCase().includes(q)) return false
      return true
    })
  }, [lista, filtroStatus, buscaProduto])

  return (
    <div className="min-h-screen bg-[#EBF5FF]">
      <header className="sticky top-0 z-40 bg-cobeb-navy border-b border-blue-800 px-3 py-2 sm:px-5 sm:py-3.5 flex items-center justify-between shadow-md shadow-cobeb-navy/20">
        <div className="flex items-center gap-2 min-w-0">
          <ShoppingCart size={16} className="text-rose-400 shrink-0" />
          <p className="text-white text-sm font-semibold truncate">Solicitação Comercial</p>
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
        {/* Abas */}
        <div className="flex rounded-2xl border border-cobeb-border overflow-hidden text-sm font-semibold bg-white">
          {[
            { value: 'solicitacao', label: 'Solicitação Comercial' },
            { value: 'chopp_hub', label: 'Marcação de Chopp e Demanda HUB' },
          ].map(({ value, label }) => (
            <button key={value} onClick={() => setAba(value)}
              className={`flex-1 py-2.5 transition-colors ${aba === value ? 'bg-cobeb-navy text-white' : 'text-slate-500 hover:bg-[#EBF5FF]'}`}>
              {label}
            </button>
          ))}
        </div>

        {aba === 'solicitacao' && (
          <>
        {/* Formulário */}
        <div className="bg-white rounded-xl border border-cobeb-border p-3 space-y-2">
          <p className="text-xs font-semibold text-cobeb-text">Nova solicitação</p>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            <select value={form.unidade_id} onChange={(e) => setForm((f) => ({ ...f, unidade_id: e.target.value }))}
              className="border border-cobeb-border rounded-lg px-2 py-1 text-xs bg-white">
              <option value="">CD…</option>
              {unidades.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
            </select>
            <input placeholder="Código" value={form.sku}
              onChange={(e) => setForm((f) => ({ ...f, sku: e.target.value }))}
              onBlur={(e) => buscarDescricao(e.target.value)}
              className="border border-cobeb-border rounded-lg px-2 py-1 text-xs" />
            <input readOnly placeholder="Produto (automático)" value={form.descricao}
              className="border border-cobeb-border rounded-lg px-2 py-1 text-xs bg-slate-50 text-slate-500 col-span-2" />
            <input type="number" min="0" step="0.1" placeholder="Paletes" value={form.quantidade_paletes}
              onChange={(e) => setForm((f) => ({ ...f, quantidade_paletes: e.target.value }))}
              className="border border-cobeb-border rounded-lg px-2 py-1 text-xs" />
            <input placeholder="Motivo (opcional)" value={form.motivo}
              onChange={(e) => setForm((f) => ({ ...f, motivo: e.target.value }))}
              className="border border-cobeb-border rounded-lg px-2 py-1 text-xs col-span-2 sm:col-span-4" />
          </div>
          <div className="flex items-center justify-between gap-2">
            {form.unidade_id && form.sku.trim() ? (
              temDemanda(form.unidade_id, form.sku) ? (
                <p className="text-[11px] text-emerald-700 font-semibold flex items-center gap-1"><Check size={12} /> Demanda OK — a reserva será descontada do estoque e puxada.</p>
              ) : (
                <p className="text-[11px] text-amber-700 font-semibold flex items-center gap-1"><AlertCircle size={12} /> Sem demanda do mês neste CD — será registrada, mas NÃO reserva estoque nem puxa.</p>
              )
            ) : (
              <p className="text-[11px] text-slate-400">Só pendentes COM demanda do mês são descontados do estoque na Sugestão de Puxada.</p>
            )}
            <button onClick={salvar} disabled={salvando}
              className="flex items-center gap-1.5 bg-cobeb-navy text-white rounded-lg px-3 py-1 text-xs font-semibold hover:bg-cobeb-navy/90 disabled:opacity-50">
              <Plus size={13} /> {salvando ? 'Salvando…' : 'Adicionar'}
            </button>
          </div>
          {erro && <div className="text-xs text-red-600 flex items-center gap-1"><AlertCircle size={13} /> {erro}</div>}
        </div>

        <div className="flex items-center gap-2 text-xs text-slate-500 px-1">
          <Clock size={13} className="text-amber-500" />
          <span><b className="text-amber-700">{fmt(totalPendente)}</b> paletes pendentes · {lista.filter((r) => r.status === 'PENDENTE').length} solicitações</span>
        </div>

        {/* Filtros: status + busca por produto */}
        <div className="flex flex-wrap items-center gap-2 px-1">
          <div className="flex rounded-lg border border-cobeb-border overflow-hidden text-[11px] font-semibold bg-white">
            {[
              { v: 'TODOS', label: 'Todos' },
              { v: 'PENDENTE', label: 'Pendentes' },
              { v: 'ATENDIDA', label: 'Atendidas' },
            ].map(({ v, label }) => (
              <button key={v} onClick={() => setFiltroStatus(v)}
                className={`px-3 py-1.5 transition-colors ${filtroStatus === v ? 'bg-cobeb-navy text-white' : 'text-slate-500 hover:bg-[#EBF5FF]'}`}>
                {label}
              </button>
            ))}
          </div>
          <div className="relative flex-1 min-w-[160px]">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
            <input value={buscaProduto} onChange={(e) => setBuscaProduto(e.target.value)}
              placeholder="Buscar produto (ex.: brahma)…"
              className="w-full border border-cobeb-border rounded-lg pl-8 pr-7 py-1.5 text-xs" />
            {buscaProduto && (
              <button onClick={() => setBuscaProduto('')} title="Limpar"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600">
                <X size={13} />
              </button>
            )}
          </div>
        </div>

        {/* Lista */}
        {loading ? (
          <div className="flex justify-center py-10"><div className="w-7 h-7 border-2 border-cobeb-navy border-t-transparent rounded-full animate-spin" /></div>
        ) : lista.length === 0 ? (
          <div className="bg-white rounded-2xl border border-cobeb-border p-8 text-center text-slate-500 text-sm">Nenhuma solicitação lançada.</div>
        ) : listaFiltrada.length === 0 ? (
          <div className="bg-white rounded-2xl border border-cobeb-border p-8 text-center text-slate-500 text-sm">Nenhuma solicitação para esse filtro.</div>
        ) : (
          <div className="bg-white rounded-2xl border border-cobeb-border overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-[#EBF5FF] text-slate-600 text-[10px] uppercase tracking-wide">
                    <th className="text-left px-2 py-1.5 font-semibold">Status</th>
                    <th className="text-left px-2 py-1.5 font-semibold">CD</th>
                    <th className="text-left px-2 py-1.5 font-semibold">SKU</th>
                    <th className="text-left px-2 py-1.5 font-semibold">Produto</th>
                    <th className="text-center px-2 py-1.5 font-semibold">Demanda</th>
                    <th className="text-right px-2 py-1.5 font-semibold">Paletes</th>
                    <th className="text-right px-2 py-1.5 font-semibold">Puxado / Restante</th>
                    <th className="text-left px-2 py-1.5 font-semibold">Motivo</th>
                    <th className="text-left px-2 py-1.5 font-semibold">Lançado por</th>
                    <th className="text-center px-2 py-1.5 font-semibold">Data</th>
                    <th className="px-2 py-1.5"></th>
                  </tr>
                </thead>
                <tbody>
                  {listaFiltrada.map((r) => (
                    <tr key={r.id} className="border-b border-slate-50 hover:bg-slate-50">
                      <td className="px-2 py-1.5">
                        {isAdminTotal ? (
                          <button onClick={() => alternarStatus(r)}
                            className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border ${r.status === 'PENDENTE' ? 'bg-amber-100 text-amber-700 border-amber-200' : 'bg-emerald-100 text-emerald-700 border-emerald-200'}`}
                            title="Clique para alternar">
                            {r.status === 'PENDENTE' ? <Clock size={10} /> : <Check size={10} />} {r.status}
                          </button>
                        ) : (
                          <span className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border ${r.status === 'PENDENTE' ? 'bg-amber-100 text-amber-700 border-amber-200' : 'bg-emerald-100 text-emerald-700 border-emerald-200'}`}>
                            {r.status === 'PENDENTE' ? <Clock size={10} /> : <Check size={10} />} {r.status}
                          </span>
                        )}
                      </td>
                      <td className="px-2 py-1.5 text-slate-500 whitespace-nowrap">{r.revenda || nomeCD[r.unidade_id] || '—'}</td>
                      <td className="px-2 py-1.5 font-mono text-slate-600">{r.sku}</td>
                      <td className="px-2 py-1.5 text-cobeb-text min-w-[160px]">{r.descricao || '—'}</td>
                      <td className="px-2 py-1.5 text-center whitespace-nowrap">
                        {temDemanda(r.unidade_id, r.sku)
                          ? <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-700 border border-emerald-200">OK</span>
                          : <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-700 border border-amber-200">Sem demanda</span>}
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums font-semibold text-cobeb-navy">{fmt(r.quantidade_paletes)}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums whitespace-nowrap">
                        {(() => {
                          const s = saldo[`${r.unidade_id}|${r.sku}`]
                          if (r.status !== 'PENDENTE' || !s || !temDemanda(r.unidade_id, r.sku)) return <span className="text-slate-300">—</span>
                          return <span className="text-slate-500">{fmt(s.puxado)} / <b className="text-amber-700">{fmt(s.restante)}</b></span>
                        })()}
                      </td>
                      <td className="px-2 py-1.5 text-slate-500">{r.motivo || '—'}</td>
                      <td className="px-2 py-1.5 text-slate-500 whitespace-nowrap">{r.criado_por_nome || '—'}</td>
                      <td className="px-2 py-1.5 text-center text-slate-500 whitespace-nowrap">{dtBR(r.data_evento || r.created_at)}</td>
                      <td className="px-2 py-1.5 text-right">
                        {isAdminTotal && (
                          <button onClick={() => excluir(r.id)} className="text-slate-400 hover:text-red-600" title="Excluir">
                            <Trash2 size={13} />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
          </>
        )}
        {aba === 'chopp_hub' && <MarcacaoChoppHub />}
      </main>
    </div>
  )
}

const CAPACIDADE_VEICULO = 28  // paletes por veículo — usado na integração futura com o motor
const CH_VAZIO = { unidade_id: '', fabrica_id: '', data_puxada: '', paletes_chopp: '', paletes_hub: '', observacao: '' }

// Aba "Marcação de Chopp e Demanda HUB": reserva de paletes de chopp e HUB
// (Marketplace) por fábrica, CD e data. SÓ CADASTRO nesta etapa — a integração
// com o motor (descontar da capacidade do veículo, 28) vem depois.
function MarcacaoChoppHub() {
  const { profile } = useAuth()
  const isAdminTotal = profile?.acesso_total === true
  const [cds, setCds] = useState([])
  const [fabricas, setFabricas] = useState([])
  const [lista, setLista] = useState([])
  const [form, setForm] = useState(CH_VAZIO)
  const [loading, setLoading] = useState(false)
  const [erro, setErro] = useState(null)
  const [salvando, setSalvando] = useState(false)

  const nomeCD = useMemo(() => Object.fromEntries(cds.map((u) => [u.id, u.nome])), [cds])
  const nomeFab = useMemo(() => Object.fromEntries(fabricas.map((u) => [u.id, u.nome])), [fabricas])

  const carregar = useCallback(async () => {
    setLoading(true); setErro(null)
    const { data, error } = await supabase.from('marc_chopp_hub')
      .select('id, unidade_id, cd_nome, fabrica_id, fabrica_nome, data_puxada, paletes_chopp, paletes_hub, observacao, criado_por_nome, created_at')
      .order('data_puxada', { ascending: false }).order('created_at', { ascending: false })
    if (error) setErro(error.message)
    setLista(data ?? [])
    setLoading(false)
  }, [])

  useEffect(() => {
    supabase.from('unidades').select('id, nome').eq('tipo', 'revenda').eq('ativo', true).order('nome')
      .then(({ data }) => setCds(data ?? []))
    supabase.from('unidades').select('id, nome').eq('tipo', 'fabrica').eq('ativo', true).order('nome')
      .then(({ data }) => setFabricas(data ?? []))
    carregar()
  }, [carregar])

  async function salvar() {
    if (!form.unidade_id) { setErro('Selecione o CD.'); return }
    if (!form.fabrica_id) { setErro('Selecione a fábrica.'); return }
    if (!form.data_puxada) { setErro('Informe a data da puxada.'); return }
    const ch = Number(form.paletes_chopp) || 0
    const hub = Number(form.paletes_hub) || 0
    if (ch <= 0 && hub <= 0) { setErro('Informe paletes de chopp e/ou HUB.'); return }
    setSalvando(true); setErro(null)
    try {
      const { error } = await supabase.from('marc_chopp_hub').insert({
        unidade_id: form.unidade_id,
        cd_nome: nomeCD[form.unidade_id] ?? null,
        fabrica_id: form.fabrica_id,
        fabrica_nome: nomeFab[form.fabrica_id] ?? null,
        data_puxada: form.data_puxada,
        paletes_chopp: ch,
        paletes_hub: hub,
        observacao: form.observacao || null,
        criado_por: profile?.id,
        criado_por_nome: profile?.nome ?? null,
      })
      if (error) throw error
      setForm(CH_VAZIO)
      await carregar()
    } catch (e) {
      setErro(e.message || 'Erro ao salvar.')
    } finally {
      setSalvando(false)
    }
  }

  async function excluir(id) {
    if (!isAdminTotal) return
    await supabase.from('marc_chopp_hub').delete().eq('id', id)
    await carregar()
  }

  return (
    <div className="space-y-4">
      {/* Formulário */}
      <div className="bg-white rounded-xl border border-cobeb-border p-3 space-y-2">
        <p className="text-xs font-semibold text-cobeb-text">Nova marcação (Chopp / HUB)</p>
        <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
          <select value={form.unidade_id} onChange={(e) => setForm((f) => ({ ...f, unidade_id: e.target.value }))}
            className="border border-cobeb-border rounded-lg px-2 py-1 text-xs bg-white">
            <option value="">CD…</option>
            {cds.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
          </select>
          <select value={form.fabrica_id} onChange={(e) => setForm((f) => ({ ...f, fabrica_id: e.target.value }))}
            className="border border-cobeb-border rounded-lg px-2 py-1 text-xs bg-white">
            <option value="">Fábrica…</option>
            {fabricas.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
          </select>
          <input type="date" value={form.data_puxada} onChange={(e) => setForm((f) => ({ ...f, data_puxada: e.target.value }))}
            className="border border-cobeb-border rounded-lg px-2 py-1 text-xs" />
          <input type="number" min="0" step="0.1" placeholder="Paletes Chopp" value={form.paletes_chopp}
            onChange={(e) => setForm((f) => ({ ...f, paletes_chopp: e.target.value }))}
            className="border border-cobeb-border rounded-lg px-2 py-1 text-xs" />
          <input type="number" min="0" step="0.1" placeholder="Paletes HUB" value={form.paletes_hub}
            onChange={(e) => setForm((f) => ({ ...f, paletes_hub: e.target.value }))}
            className="border border-cobeb-border rounded-lg px-2 py-1 text-xs" />
          <input placeholder="Obs (opcional)" value={form.observacao}
            onChange={(e) => setForm((f) => ({ ...f, observacao: e.target.value }))}
            className="border border-cobeb-border rounded-lg px-2 py-1 text-xs" />
        </div>
        <div className="flex items-center justify-between gap-2">
          <p className="text-[11px] text-slate-400">Capacidade do veículo: {CAPACIDADE_VEICULO} paletes. O motor vai descontar o chopp/HUB marcado da capacidade (etapa futura).</p>
          <button onClick={salvar} disabled={salvando}
            className="flex items-center gap-1.5 bg-cobeb-navy text-white rounded-lg px-3 py-1 text-xs font-semibold hover:bg-cobeb-navy/90 disabled:opacity-50">
            <Plus size={13} /> {salvando ? 'Salvando…' : 'Adicionar'}
          </button>
        </div>
        {erro && <div className="text-xs text-red-600 flex items-center gap-1"><AlertCircle size={13} /> {erro}</div>}
      </div>

      {/* Lista */}
      {loading ? (
        <div className="flex justify-center py-10"><div className="w-7 h-7 border-2 border-cobeb-navy border-t-transparent rounded-full animate-spin" /></div>
      ) : lista.length === 0 ? (
        <div className="bg-white rounded-2xl border border-cobeb-border p-8 text-center text-slate-500 text-sm">Nenhuma marcação lançada.</div>
      ) : (
        <div className="bg-white rounded-2xl border border-cobeb-border overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-[#EBF5FF] text-slate-600 text-[10px] uppercase tracking-wide">
                  <th className="text-center px-2 py-1.5 font-semibold">Data</th>
                  <th className="text-left px-2 py-1.5 font-semibold">Fábrica</th>
                  <th className="text-left px-2 py-1.5 font-semibold">CD</th>
                  <th className="text-right px-2 py-1.5 font-semibold">Chopp (plt)</th>
                  <th className="text-right px-2 py-1.5 font-semibold">HUB (plt)</th>
                  <th className="text-left px-2 py-1.5 font-semibold">Obs.</th>
                  <th className="text-left px-2 py-1.5 font-semibold">Lançado por</th>
                  <th className="px-2 py-1.5"></th>
                </tr>
              </thead>
              <tbody>
                {lista.map((r) => (
                  <tr key={r.id} className="border-b border-slate-50 hover:bg-slate-50">
                    <td className="px-2 py-1.5 text-center text-slate-500 whitespace-nowrap">{dtBR(r.data_puxada)}</td>
                    <td className="px-2 py-1.5 text-slate-500 whitespace-nowrap">{r.fabrica_nome || nomeFab[r.fabrica_id] || '—'}</td>
                    <td className="px-2 py-1.5 text-slate-500 whitespace-nowrap">{r.cd_nome || nomeCD[r.unidade_id] || '—'}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums font-semibold text-cobeb-navy">{fmt(r.paletes_chopp)}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums font-semibold text-cobeb-navy">{fmt(r.paletes_hub)}</td>
                    <td className="px-2 py-1.5 text-slate-500">{r.observacao || '—'}</td>
                    <td className="px-2 py-1.5 text-slate-500 whitespace-nowrap">{r.criado_por_nome || '—'}</td>
                    <td className="px-2 py-1.5 text-right">
                      {isAdminTotal && (
                        <button onClick={() => excluir(r.id)} className="text-slate-400 hover:text-red-600" title="Excluir"><Trash2 size={13} /></button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
