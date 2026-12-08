import { useState, useEffect, useMemo, useCallback, Fragment } from 'react'
import {
  PackageSearch, LogOut, LayoutGrid, RefreshCw, AlertCircle, Target, CheckCircle2, CalendarRange, Plus, Trash2, Truck, Download, DownloadCloud, FileText,
} from 'lucide-react'
import * as XLSX from 'xlsx'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { supabase } from '../lib/supabase'
import { fetchInChunks } from '../lib/dbChunk'
import { carregarDadosMarcacao, carregarMarcacaoValidacao } from '../lib/marcacao/loader'
import { sugerirPuxadaDiaria, validarMarcacao } from '../lib/marcacao/calculo'
import { gerarOrdemColetaPdf } from '../lib/ordemColetaPdf'

// Gera os horários de islote a partir do intervalo (min). 60 → 00:00-01:00 …
// 23:00-23:59; 120 → 00:00-02:00 … 22:00-23:59 (o último fecha em 23:59).
function gerarIslotes(intervaloMin) {
  const step = intervaloMin === 60 ? 1 : 2
  const out = []
  for (let h = 0; h < 24; h += step) {
    const fim = h + step
    const ini = `${String(h).padStart(2, '0')}:00`
    const fimStr = fim >= 24 ? '23:59' : `${String(fim).padStart(2, '0')}:00`
    out.push(`${ini} - ${fimStr}`)
  }
  return out
}

const fmt = (n) => Number(n ?? 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 })
const nd = (v) => (v == null || v >= 999 ? '—' : fmt(v))   // dias
const nc = (v) => (v == null ? '—' : fmt(v))                // caixas

// Cor da cobertura (dias) vs política. Folga de 2 dias (lead time): dá atenção
// antes de chegar no limite. azul=excesso · vermelho=perto do mín · amarelo=perto
// do obj · verde=saudável.
function corDias(dias, min, obj, max) {
  if (dias == null || dias >= 999) return 'text-slate-500'
  if (max != null && max < 999 && dias > max) return 'bg-blue-100 text-blue-700 font-semibold'
  if (dias <= (min ?? 0) + 2) return 'bg-red-100 text-red-700 font-semibold'
  if (dias <= (obj ?? 7) + 2) return 'bg-amber-100 text-amber-700 font-semibold'
  return 'bg-emerald-100 text-emerald-700 font-semibold'
}

// Uma linha de sugestão (reusada na visão Lista e na Por Fábrica).
function Linha({ s, nomeCD }) {
  return (
    <tr className="border-b border-slate-50 hover:bg-slate-50">
      <td className="px-2 py-1.5">
        <span className={`inline-block text-[10px] font-bold px-2 py-0.5 rounded-full border ${URG[s.urgencia]?.cls ?? ''}`}>{s.urgencia}</span>
      </td>
      <td className="px-2 py-1.5 text-slate-500 whitespace-nowrap">{nomeCD[s.unidade_id] ?? '—'}</td>
      <td className="px-2 py-1.5 text-slate-500 whitespace-nowrap">{s.fabrica || '—'}</td>
      <td className="px-2 py-1.5 font-mono text-slate-600">{s.sku}</td>
      <td className="px-2 py-1.5 text-cobeb-text min-w-[180px]">
        {s.descricao}
        {s.cesta_foco && <span className="ml-1 text-[9px] font-bold text-orange-600 align-middle">★ CESTA</span>}
      </td>
      <td className="px-2 py-1.5 text-center whitespace-nowrap">
        {s.tem_demanda
          ? <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-700 border border-emerald-200" title={`Demanda do mês: ${fmt(s.demanda_mes)}`}>Demanda OK</span>
          : <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-500 border border-slate-200">Sem demanda</span>}
      </td>
      <td className="px-2 py-1.5 text-slate-500 whitespace-nowrap">{s.embalagem}</td>
      <td className="px-2 py-1.5 text-center text-slate-500">{s.curva}</td>
      <td className="px-2 py-1.5 text-right tabular-nums text-slate-600">{nc(s.estoque_cx)}</td>
      <td className="px-2 py-1.5 text-right tabular-nums text-slate-400">{s.d0_caixas ? fmt(s.d0_caixas) : '—'}</td>
      <td className="px-2 py-1.5 text-right tabular-nums text-slate-400">{s.d1_caixas ? fmt(s.d1_caixas) : '—'}</td>
      <td className="px-2 py-1.5 text-right tabular-nums text-slate-600">{nc(s.saldo_efetivo_cx)}</td>
      <td className={`px-2 py-1.5 text-right tabular-nums ${corDias(s.dias_atual, s.min_dias, s.obj_dias, s.max_dias)}`}>{nd(s.dias_atual)}</td>
      <td className={`px-2 py-1.5 text-right tabular-nums ${corDias(s.dias_com_d01, s.min_dias, s.obj_dias, s.max_dias)}`}>{nd(s.dias_com_d01)}</td>
      <td className="px-2 py-1.5 text-right tabular-nums text-slate-600">{nc(s.venda_dia_cx)}</td>
      <td className="px-2 py-1.5 text-right tabular-nums text-slate-500">{nc(s.venda_pond_cx)}</td>
      <td className="px-2 py-1.5 text-center whitespace-nowrap">
        {s.venda_tendencia === 'alta' && <span className="text-emerald-600 font-bold" title="vendendo mais que a média de 3 meses">▲ {fmt(s.venda_delta_pct)}%</span>}
        {s.venda_tendencia === 'baixa' && <span className="text-red-600 font-bold" title="vendendo menos que a média de 3 meses">▼ {fmt(s.venda_delta_pct)}%</span>}
        {s.venda_tendencia === 'estavel' && <span className="text-slate-400" title="em linha com a média de 3 meses">≈</span>}
        {!s.venda_tendencia && <span className="text-slate-300">—</span>}
      </td>
      <td className="px-2 py-1.5 text-center tabular-nums whitespace-nowrap"
        title={s.politica_padrao ? 'Política padrão 4/10/14 — SKU sem cadastro no Painel, mas com demanda' : undefined}>
        <span className={s.politica_padrao ? 'text-violet-600 font-semibold' : 'text-slate-400'}>
          {fmt(s.min_dias)}/{fmt(s.obj_dias)}/{fmt(s.max_dias)}{s.politica_padrao ? ' *' : ''}
        </span>
      </td>
      <td className="px-2 py-1.5 text-right tabular-nums font-black text-cobeb-navy">{s.paletes_sugeridos || '—'}</td>
    </tr>
  )
}

// Ordem e estilo das urgências
const URG = {
  'CRÍTICO':       { ordem: 0, cls: 'bg-red-100 text-red-700 border-red-200' },
  'ALTO':          { ordem: 1, cls: 'bg-orange-100 text-orange-700 border-orange-200' },
  'MÉDIO':         { ordem: 2, cls: 'bg-amber-100 text-amber-700 border-amber-200' },
  'SAZ.ALTA':      { ordem: 3, cls: 'bg-purple-100 text-purple-700 border-purple-200' },
  'OK':            { ordem: 4, cls: 'bg-emerald-100 text-emerald-700 border-emerald-200' },
  'SEM HISTÓRICO': { ordem: 5, cls: 'bg-slate-100 text-slate-600 border-slate-200' },
  'SEM POLÍTICA':  { ordem: 6, cls: 'bg-fuchsia-100 text-fuchsia-700 border-fuchsia-200' },
}
const ACIONAVEIS = new Set(['CRÍTICO', 'ALTO', 'MÉDIO', 'SAZ.ALTA'])

const TEND = {
  bloqueio: { label: 'Bloqueio (fora do plano)', cls: 'bg-red-100 text-red-700 border-red-200' },
  alta: { label: 'Alta (alvo = máximo)', cls: 'bg-emerald-100 text-emerald-700 border-emerald-200' },
  queda: { label: 'Queda (alvo = objetivo)', cls: 'bg-amber-100 text-amber-700 border-amber-200' },
}
const dtBR = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '—')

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

const hojeISO = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// Cor do status da validação da marcação.
function corStatus(status) {
  if (!status) return 'bg-slate-100 text-slate-600 border-slate-200'
  if (status.includes('RUPTURA')) return 'bg-red-100 text-red-700 border-red-200'
  if (status === 'EXCESSO') return 'bg-blue-100 text-blue-700 border-blue-200'
  if (status.includes('ABAIXO')) return 'bg-amber-100 text-amber-700 border-amber-200'
  return 'bg-emerald-100 text-emerald-700 border-emerald-200'
}

// Agrupa o status detalhado de uma linha num dos quatro cards (RUPTURA/ABAIXO/
// EXCESSO/OK). Mesma regra usada nos KPIs e no filtro por card.
function statusBucket(status) {
  if (status?.includes('RUPTURA')) return 'RUPTURA'
  if (status === 'EXCESSO') return 'EXCESSO'
  if (status?.includes('ABAIXO')) return 'ABAIXO'
  return 'OK'
}

export default function AgenteMarcacao() {
  const { profile, signOut, modoVisao, setModoVisao } = useAuth()
  const navigate = useNavigate()

  const [aba, setAba] = useState('sugestao')
  const [unidades, setUnidades] = useState([])
  const [unidadeSel, setUnidadeSel] = useState('')      // '' = todos os CDs
  const [loading, setLoading] = useState(false)
  const [erro, setErro] = useState(null)
  const [sugestoes, setSugestoes] = useState([])
  const [dataRef, setDataRef] = useState(null)
  const [mostrarTodos, setMostrarTodos] = useState(false)
  const [porFabrica, setPorFabrica] = useState(false)
  const [soComDemanda, setSoComDemanda] = useState(false)  // filtra SKUs com demanda aprovada
  const [soCestaFoco, setSoCestaFoco] = useState(false)    // filtra SKUs de cesta foco (stockout)
  const [soAbaixoMin, setSoAbaixoMin] = useState(false)    // filtra Dias Real < mínimo
  const [syncing, setSyncing] = useState(false)         // buscando estoque atual no Painel
  const [syncMsg, setSyncMsg] = useState(null)          // { ok, texto }
  // Carros — Ordem de Coleta a partir dos pedidos reais (agrupados por nº pedido)
  const [pedidosRaw, setPedidosRaw] = useState([])
  const [carrosLoading, setCarrosLoading] = useState(false)
  const [carrosErro, setCarrosErro] = useState(null)
  const [unidadesFull, setUnidadesFull] = useState([])   // todas unidades c/ endereço/ambev
  const [islotes, setIslotes] = useState({})             // unidade_id(fábrica) -> intervalo_min
  const [motoristas, setMotoristas] = useState([])       // profiles tipo motorista
  const [cavalos, setCavalos] = useState([])             // placas de cavalo cadastradas
  const [carretas, setCarretas] = useState([])           // placas de carreta cadastradas
  const [cavaloCarreta, setCavaloCarreta] = useState({}) // placa cavalo -> placa carreta vinculada
  const [agend, setAgend] = useState({})                 // numero_pedido -> { placa_cavalo, placa_carreta, motorista_id, horario_agendamento }
  const [dataColeta, setDataColeta] = useState('')       // filtro de data da aba Carros
  const [salvandoAg, setSalvandoAg] = useState(null)     // numero_pedido salvando
  const [urgFiltro, setUrgFiltro] = useState(null)       // card de urgência selecionado (Sugestão)
  const [statusFiltro, setStatusFiltro] = useState(null) // card de status selecionado (Validar)
  // Validar Marcação
  const [dataVal, setDataVal] = useState(hojeISO())
  const [valLoading, setValLoading] = useState(false)
  const [valErro, setValErro] = useState(null)
  const [resultados, setResultados] = useState([])
  // Sazonalidade
  const sazVazio = { unidade_id: '', sku: '', descricao: '', tendencia: 'bloqueio', data_inicio: '', data_fim: '', observacao: '' }
  const [sazList, setSazList] = useState([])
  const [sazLoading, setSazLoading] = useState(false)
  const [sazErro, setSazErro] = useState(null)
  const [sazForm, setSazForm] = useState(sazVazio)
  const [sazSalvando, setSazSalvando] = useState(false)

  const nomeCD = useMemo(() => {
    const m = {}
    unidades.forEach((u) => { m[u.id] = u.nome })
    return m
  }, [unidades])

  const carregar = useCallback(async (unidadeId) => {
    setLoading(true); setErro(null)
    try {
      const dados = await carregarDadosMarcacao(supabase, { unidadeId: unidadeId || undefined })
      setSugestoes(sugerirPuxadaDiaria(dados))
      setDataRef(dados._data_ref)
    } catch (e) {
      // "falha vira nada aconteceu" é o pecado deste sistema: mostrar sempre o erro.
      setErro(e?.message ?? 'Erro ao carregar os dados.')
      setSugestoes([])
    } finally {
      setLoading(false)
    }
  }, [])

  // Busca o estoque ATUAL no Painel Cobeb sob demanda (quando o sync diário das
  // 08:00 não pegou o dado do dia). Dispara a Edge Function e recarrega. Mostra
  // sempre o resultado — data nova ou o erro — nunca falha em silêncio.
  const buscarEstoqueAtual = useCallback(async () => {
    setSyncing(true); setSyncMsg(null)
    try {
      const { data, error } = await supabase.functions.invoke('sync_painel_estoque')
      if (error) throw error
      if (data?.ok === false) throw new Error(data.erro || 'Falha ao sincronizar.')
      const dr = data?.data_ref ? data.data_ref.split('-').reverse().join('/') : '—'
      setSyncMsg({ ok: true, texto: `Painel sincronizado — estoque de ${dr}.` })
      await carregar(unidadeSel)
    } catch (e) {
      setSyncMsg({ ok: false, texto: `Não foi possível buscar o estoque: ${e?.message ?? e}` })
    } finally {
      setSyncing(false)
    }
  }, [unidadeSel, carregar])

  useEffect(() => {
    supabase.from('unidades').select('id, nome').eq('tipo', 'revenda').eq('ativo', true).order('nome')
      .then(({ data }) => setUnidades(data ?? []))
  }, [])

  useEffect(() => { carregar(unidadeSel) }, [unidadeSel, carregar])

  const carregarValidacao = useCallback(async (unidadeId, data) => {
    setValLoading(true); setValErro(null)
    try {
      const [dados, marc] = await Promise.all([
        carregarDadosMarcacao(supabase, { unidadeId: unidadeId || undefined }),
        carregarMarcacaoValidacao(supabase, { unidadeId: unidadeId || undefined, data }),
      ])
      setResultados(validarMarcacao(marc, dados, new Set(), { hoje: new Date() }))
    } catch (e) {
      setValErro(e?.message ?? 'Erro ao validar a marcação.')
      setResultados([])
    } finally {
      setValLoading(false)
    }
  }, [])

  useEffect(() => {
    if (aba === 'validar') carregarValidacao(unidadeSel, dataVal)
  }, [aba, unidadeSel, dataVal, carregarValidacao])

  const valKpis = useMemo(() => {
    const c = { OK: 0, EXCESSO: 0, ABAIXO: 0, RUPTURA: 0, paletes: 0 }
    for (const r of resultados) {
      c.paletes += r.qtd_paletes_marcado || 0
      c[statusBucket(r.status)]++
    }
    return c
  }, [resultados])

  const resultadosVis = useMemo(
    () => (statusFiltro ? resultados.filter((r) => statusBucket(r.status) === statusFiltro) : resultados),
    [resultados, statusFiltro],
  )

  // ── Sazonalidade ────────────────────────────────────────────────────────
  const carregarSaz = useCallback(async () => {
    setSazLoading(true); setSazErro(null)
    const { data, error } = await supabase.from('marc_sazonalidade')
      .select('id, unidade_id, revenda, sku, descricao, tendencia, data_inicio, data_fim, observacao')
      .order('created_at', { ascending: false })
    if (error) setSazErro(error.message)
    setSazList(data ?? [])
    setSazLoading(false)
  }, [])

  useEffect(() => { if (aba === 'sazonalidade') carregarSaz() }, [aba, carregarSaz])

  async function buscarDescricaoSaz(sku) {
    const cod = String(sku || '').trim()
    if (!cod) return
    const { data } = await supabase.from('produtos_catalogo').select('descricao').eq('codigo', cod).maybeSingle()
    setSazForm((f) => ({ ...f, descricao: data?.descricao ?? '' }))
  }

  async function salvarSaz() {
    if (!sazForm.sku.trim() || !sazForm.tendencia) { setSazErro('Informe o código e a tendência.'); return }
    setSazSalvando(true); setSazErro(null)
    try {
      const alvo = sazForm.unidade_id ? [sazForm.unidade_id] : unidades.map((u) => u.id)
      if (!alvo.length) throw new Error('Nenhum CD disponível.')
      const base = {
        sku: sazForm.sku.trim(), descricao: sazForm.descricao || null, tendencia: sazForm.tendencia,
        data_inicio: sazForm.data_inicio || null, data_fim: sazForm.data_fim || null,
        observacao: sazForm.observacao || null, criado_por: profile?.id,
      }
      const rows = alvo.map((uid) => ({ ...base, unidade_id: uid, revenda: nomeCD[uid] ?? null }))
      const { error } = await supabase.from('marc_sazonalidade').insert(rows)
      if (error) throw error
      setSazForm(sazVazio)
      await carregarSaz()
    } catch (e) {
      setSazErro(e.message || 'Erro ao salvar.')
    } finally {
      setSazSalvando(false)
    }
  }

  async function excluirSaz(id) {
    await supabase.from('marc_sazonalidade').delete().eq('id', id)
    await carregarSaz()
  }

  // Universo após os filtros de CONTEÚDO (demanda, cesta foco, abaixo do mínimo).
  // NÃO aplica a seleção de urgência (os cards são o seletor) nem "mostrar todos".
  // É a base tanto dos cards de resumo quanto da tabela.
  const filtradas = useMemo(() => {
    let base = sugestoes
    if (soComDemanda) base = base.filter((s) => s.tem_demanda)
    if (soCestaFoco) base = base.filter((s) => s.cesta_foco)
    // Dias Real < mínimo (estrito): dias_atual 999 = sem giro, não conta.
    if (soAbaixoMin) base = base.filter((s) => s.min_dias > 0 && s.dias_atual < 999 && s.dias_atual < s.min_dias)
    return base
  }, [sugestoes, soComDemanda, soCestaFoco, soAbaixoMin])

  const visiveis = useMemo(() => {
    // Card selecionado vence: mostra aquela urgência mesmo sem "mostrar todos"
    // (importante p/ OK, SEM HISTÓRICO e SEM POLÍTICA, que não são acionáveis).
    if (urgFiltro) return filtradas.filter((s) => s.urgencia === urgFiltro)
    // Recortes específicos (cesta foco / abaixo do mínimo) mostram TUDO que casa,
    // inclusive não-acionáveis — senão o item buscado (ex.: cesta foco SEM POLÍTICA) some.
    if (soCestaFoco || soAbaixoMin) return filtradas
    return mostrarTodos ? filtradas : filtradas.filter((s) => ACIONAVEIS.has(s.urgencia))
  }, [filtradas, mostrarTodos, urgFiltro, soCestaFoco, soAbaixoMin])

  // Cards de resumo seguem os filtros de conteúdo (via filtradas), mas ignoram a
  // seleção de urgência — senão clicar num card zeraria os outros.
  const kpis = useMemo(() => {
    const c = {}
    filtradas.forEach((s) => { c[s.urgencia] = (c[s.urgencia] ?? 0) + 1 })
    const paletesTotal = filtradas.reduce((a, s) => a + (s.paletes_sugeridos || 0), 0)
    return { c, paletesTotal }
  }, [filtradas])

  // ── Carros (Ordem de Coleta) ───────────────────────────────────────────────
  const carregarCarros = useCallback(async () => {
    setCarrosLoading(true); setCarrosErro(null)
    try {
      const [peds, unis, isl, mots, cavs, cars] = await Promise.all([
        supabase.from('pedidos')
          .select('numero_pedido, data_puxada, placa, fabrica, codigo_fabrica, revenda, codigo_revenda, unidade_id, cod_produto, descricao, qtde_pallets, qtde_skus, status')
          .order('data_puxada', { ascending: false }).order('numero_pedido'),
        supabase.from('unidades').select('id, nome, codigo, codigo_ambev, tipo, endereco, cidade'),
        supabase.from('fabrica_islotes').select('unidade_id, intervalo_min'),
        supabase.from('profiles').select('id, nome, cpf').eq('perfil', 'motorista').eq('ativo', true).order('nome'),
        supabase.from('cavalos').select('placa, carreta_id').eq('ativo', true).order('placa'),
        supabase.from('carretas').select('id, placa').eq('ativo', true).order('placa'),
      ])
      if (peds.error) throw peds.error
      const lista = (peds.data ?? []).filter((p) => p.status !== 'cancelado')
      setPedidosRaw(lista)
      setUnidadesFull(unis.data ?? [])
      const im = {}; (isl.data ?? []).forEach((r) => { im[r.unidade_id] = r.intervalo_min }); setIslotes(im)
      setMotoristas(mots.data ?? [])
      const carretasList = cars.data ?? []
      const cavalosList = cavs.data ?? []
      setCavalos(cavalosList.map((c) => c.placa).filter(Boolean))
      setCarretas(carretasList.map((c) => c.placa).filter(Boolean))
      // mapa placa do cavalo → placa da carreta vinculada (auto-preenchimento)
      const carretaPlacaById = Object.fromEntries(carretasList.map((c) => [c.id, c.placa]))
      const cc = {}
      cavalosList.forEach((c) => { if (c.placa && c.carreta_id && carretaPlacaById[c.carreta_id]) cc[c.placa] = carretaPlacaById[c.carreta_id] })
      setCavaloCarreta(cc)
      const nums = [...new Set(lista.map((p) => p.numero_pedido))]
      const ags = nums.length
        ? await fetchInChunks(nums, (chunk) => supabase.from('ordem_coleta_agendamento').select('*').in('numero_pedido', chunk))
        : []
      const am = {}; (ags ?? []).forEach((a) => { am[a.numero_pedido] = a }); setAgend(am)
    } catch (e) {
      // "falha vira nada aconteceu" é o pecado deste sistema: mostrar sempre o erro.
      setCarrosErro(e?.message ?? 'Erro ao carregar os pedidos.')
      setPedidosRaw([])
    } finally {
      setCarrosLoading(false)
    }
  }, [])

  useEffect(() => { if (aba === 'carros') carregarCarros() }, [aba, carregarCarros])

  const datasCarros = useMemo(
    () => [...new Set(pedidosRaw.map((p) => p.data_puxada))].sort().reverse(),
    [pedidosRaw],
  )
  useEffect(() => {
    if (datasCarros.length && !datasCarros.includes(dataColeta)) setDataColeta(datasCarros[0])
  }, [datasCarros, dataColeta])

  // unidade por codigo_ambev → casa com pedidos.codigo_fabrica / codigo_revenda
  const unidadeByAmbev = useMemo(() => {
    const m = {}
    unidadesFull.forEach((u) => { if (u.codigo_ambev) m[String(u.codigo_ambev)] = u })
    return m
  }, [unidadesFull])

  const carrosPedidos = useMemo(() => {
    let base = pedidosRaw
    if (dataColeta) base = base.filter((p) => p.data_puxada === dataColeta)
    if (unidadeSel) base = base.filter((p) => p.unidade_id === unidadeSel)
    const map = new Map()
    for (const p of base) {
      const key = p.numero_pedido
      if (!map.has(key)) {
        map.set(key, {
          numero_pedido: p.numero_pedido, data_puxada: p.data_puxada, placa: p.placa,
          fabrica: p.fabrica, codigo_fabrica: p.codigo_fabrica,
          revenda: p.revenda, codigo_revenda: p.codigo_revenda, unidade_id: p.unidade_id,
          itens: [], total_paletes: 0, total_caixas: 0,
        })
      }
      const g = map.get(key)
      g.itens.push(p)
      g.total_paletes += Number(p.qtde_pallets) || 0
      g.total_caixas += Number(p.qtde_skus) || 0
    }
    return [...map.values()].sort((a, b) =>
      (a.fabrica || '').localeCompare(b.fabrica || '') || Number(a.numero_pedido) - Number(b.numero_pedido))
  }, [pedidosRaw, dataColeta, unidadeSel])

  function setAgendField(numero, field, value) {
    setAgend((prev) => ({ ...prev, [numero]: { ...(prev[numero] || {}), [field]: value } }))
  }

  // Ao escolher o cavalo, puxa a carreta vinculada no cadastro (se houver).
  function selecionarCavalo(numero, placa) {
    setAgend((prev) => {
      const cur = prev[numero] || {}
      const next = { ...cur, placa_cavalo: placa }
      const linked = cavaloCarreta[placa]
      if (linked) next.placa_carreta = linked
      return { ...prev, [numero]: next }
    })
  }

  // Carreta efetiva do pedido: a escolhida manualmente, senão a vinculada ao
  // cavalo selecionado (ou à placa que já veio no pedido).
  function carretaDoGrupo(g) {
    const a = agend[g.numero_pedido] || {}
    const placaCav = (a.placa_cavalo ?? g.placa) || ''
    return a.placa_carreta ?? cavaloCarreta[placaCav] ?? ''
  }

  function islotesDoGrupo(g) {
    const fab = unidadeByAmbev[String(g.codigo_fabrica)]
    const intervalo = (fab && islotes[fab.id]) || 120
    return gerarIslotes(intervalo)
  }

  async function salvarAgendamento(g) {
    const numero = g.numero_pedido
    setSalvandoAg(numero)
    const a = agend[numero] || {}
    const payload = {
      numero_pedido: numero,
      placa_cavalo: (a.placa_cavalo ?? g.placa) || null,
      placa_carreta: carretaDoGrupo(g) || null,
      motorista_id: a.motorista_id || null,
      horario_agendamento: a.horario_agendamento || null,
      atualizado_em: new Date().toISOString(),
      atualizado_por: profile?.id ?? null,
    }
    const { error } = await supabase.from('ordem_coleta_agendamento').upsert(payload, { onConflict: 'numero_pedido' })
    setSalvandoAg(null)
    if (error) { alert('Erro ao salvar: ' + error.message); return }
    // reflete o que foi salvo (inclusive a placa default aplicada)
    setAgend((prev) => ({ ...prev, [numero]: { ...payload } }))
  }

  function baixarOrdemColeta(g) {
    const fab = unidadeByAmbev[String(g.codigo_fabrica)]   // fábrica destino (carrega)
    const cd = unidadeByAmbev[String(g.codigo_revenda)]    // filial/CD de origem
    const a = agend[g.numero_pedido] || {}
    const mot = motoristas.find((m) => m.id === a.motorista_id)
    const placaCav = (a.placa_cavalo ?? g.placa) || ''
    const placaCarr = carretaDoGrupo(g)
    gerarOrdemColetaPdf({
      cabecalho: {
        numero_pedido: g.numero_pedido,
        data: dtBR(g.data_puxada),
        placa_cavalo: placaCav,
        filial_origem: cd?.cidade || g.revenda || '',
        fab_destino: g.fabrica || '',
      },
      destino: {
        fornecedor_codigo: fab?.codigo_ambev || g.codigo_fabrica || '',
        fabrica: fab?.nome || g.fabrica || '',
        endereco: fab?.endereco || '',
      },
      origem: {
        data_retirada: dtBR(g.data_puxada),
        cod_unidade: cd?.codigo_ambev || g.codigo_revenda || '',
        unidade: cd?.nome || g.revenda || '',
        endereco: cd?.endereco || '',
        codigo_puxada: '',
      },
      veiculo: {
        placa_cavalo: placaCav,
        placa_carreta: placaCarr || '',
        motorista: mot?.nome || '',
        cpf: mot?.cpf || '',
        horario: a.horario_agendamento || '',
        total_paletes: fmt(g.total_paletes),
        total_caixas: fmt(g.total_caixas),
      },
      itens: g.itens.map((i) => ({ codigo: i.cod_produto, descricao: i.descricao, caixas: i.qtde_skus, paletes: i.qtde_pallets })),
      filename: `ordem_coleta_${g.numero_pedido}.pdf`,
    })
  }

  function exportarSugestao() {
    const header = ['Urgência', 'CD', 'Fábrica', 'SKU', 'Produto', 'Demanda', 'Demanda mês', 'Embalagem', 'Curva',
      'Estoque (cx)', 'D0 hoje (cx)', 'D1 amanhã (cx)', 'Saldo Efetivo (cx)',
      'Dias Real', 'Dias c/ D0/D1', 'Venda/dia (cx)', 'Venda Pond. (cx)', 'Tendência %',
      'Cesta Foco', 'Min Dias', 'Obj Dias', 'Máx Dias', 'Paletes Sugeridos']
    const rows = visiveis.map((s) => [
      s.urgencia, nomeCD[s.unidade_id] ?? '', s.fabrica ?? '', s.sku, s.descricao,
      s.tem_demanda ? 'Demanda OK' : 'Sem demanda', s.demanda_mes ?? 0, s.embalagem, s.curva,
      s.estoque_cx, s.d0_caixas, s.d1_caixas, s.saldo_efetivo_cx,
      s.dias_atual >= 999 ? '' : s.dias_atual, s.dias_com_d01 >= 999 ? '' : s.dias_com_d01,
      s.venda_dia_cx, s.venda_pond_cx, s.venda_delta_pct,
      s.cesta_foco ? 'Sim' : '', s.min_dias, s.obj_dias, s.max_dias, s.paletes_sugeridos,
    ])
    baixarPlanilha(`sugestao_puxada_${dataRef ?? ''}`, [header, ...rows], 'Sugestão de Puxada')
  }

  function exportarCarrosPedidos() {
    const header = ['Nº Pedido', 'Data', 'Fábrica (destino)', 'CD (origem)', 'Placa', 'Motorista', 'Horário Agend.',
      'Total Paletes', 'Total Caixas', 'Cód. Produto', 'Descrição', 'Qtd (cx)', 'Qtd Paletes']
    const rows = []
    for (const g of carrosPedidos) {
      const a = agend[g.numero_pedido] || {}
      const mot = motoristas.find((m) => m.id === a.motorista_id)
      const placa = (a.placa_cavalo ?? g.placa) || ''
      for (const it of g.itens) {
        rows.push([g.numero_pedido, dtBR(g.data_puxada), g.fabrica || '', g.revenda || '', placa,
          mot?.nome || '', a.horario_agendamento || '', g.total_paletes, g.total_caixas,
          it.cod_produto, it.descricao, it.qtde_skus, it.qtde_pallets])
      }
    }
    baixarPlanilha(`ordens_coleta_${dataColeta || ''}`, [header, ...rows], 'Ordens de Coleta')
  }

  // Agrupamento por fábrica (ordenado por total de paletes)
  const grupos = useMemo(() => {
    if (!porFabrica) return null
    const m = new Map()
    for (const s of visiveis) {
      const f = s.fabrica || '(sem fábrica — importe a Alocação)'
      if (!m.has(f)) m.set(f, [])
      m.get(f).push(s)
    }
    return [...m.entries()]
      .map(([fab, rows]) => ({ fab, rows, totalPal: rows.reduce((a, r) => a + (r.paletes_sugeridos || 0), 0) }))
      .sort((a, b) => b.totalPal - a.totalPal)
  }, [visiveis, porFabrica])

  return (
    <div className="min-h-screen bg-[#EBF5FF]">
      {/* Header */}
      <header className="sticky top-0 z-40 bg-cobeb-navy border-b border-blue-800 px-3 py-2 sm:px-5 sm:py-3.5 flex items-center justify-between shadow-md shadow-cobeb-navy/20">
        <div className="flex items-center gap-2 min-w-0">
          <PackageSearch size={16} className="text-emerald-400 shrink-0" />
          <p className="text-white text-sm font-semibold truncate">Agente de Marcação</p>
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

      <main className="w-full px-3 sm:px-5 pt-4 pb-12 space-y-4">
        {/* Abas */}
        <div className="flex rounded-2xl border border-cobeb-border overflow-hidden text-sm font-semibold bg-white">
          {[
            { value: 'sugestao', label: 'Sugestão de Puxada' },
            { value: 'carros', label: 'Carros' },
            { value: 'validar', label: 'Validar Marcação' },
            { value: 'sazonalidade', label: 'Sazonalidade' },
          ].map(({ value, label }) => (
            <button key={value} onClick={() => setAba(value)}
              className={`flex-1 py-2.5 transition-colors ${aba === value ? 'bg-cobeb-navy text-white' : 'text-slate-500 hover:bg-[#EBF5FF]'}`}>
              {label}
            </button>
          ))}
        </div>

        {aba === 'sugestao' && (
          <>
            {/* Filtros */}
            <div className="bg-white rounded-xl border border-cobeb-border p-2 flex flex-wrap items-center gap-2">
              <select value={unidadeSel} onChange={(e) => setUnidadeSel(e.target.value)}
                className="border border-cobeb-border rounded-lg px-2.5 py-1 text-xs text-cobeb-text bg-white">
                <option value="">Todos os CDs</option>
                {unidades.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
              </select>

              <button onClick={() => carregar(unidadeSel)} disabled={loading}
                className="flex items-center gap-1.5 bg-cobeb-navy text-white rounded-lg px-2.5 py-1 text-xs font-semibold hover:bg-cobeb-navy/90 disabled:opacity-50"
                title="Recarrega a sugestão com o estoque já gravado no banco">
                <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
                Recarregar
              </button>

              <button onClick={buscarEstoqueAtual} disabled={syncing || loading}
                className="flex items-center gap-1.5 border border-cobeb-navy text-cobeb-navy rounded-lg px-2.5 py-1 text-xs font-semibold hover:bg-[#EBF5FF] disabled:opacity-50"
                title="Baixa o estoque ATUAL do Painel Cobeb e regrava (use se o sync das 08:00 não pegou o dia)">
                <DownloadCloud size={13} className={syncing ? 'animate-spin' : ''} />
                {syncing ? 'Buscando…' : 'Buscar estoque atual'}
              </button>

              <button onClick={exportarSugestao} disabled={visiveis.length === 0}
                className="flex items-center gap-1.5 border border-cobeb-border text-cobeb-navy rounded-lg px-2.5 py-1 text-xs font-semibold hover:bg-[#EBF5FF] disabled:opacity-50">
                <Download size={13} /> Exportar .xls
              </button>

              <label className="flex items-center gap-1.5 text-xs text-slate-600 ml-auto" title="Dias Real abaixo do mínimo da política">
                <input type="checkbox" checked={soAbaixoMin} onChange={(e) => setSoAbaixoMin(e.target.checked)} />
                <span className="text-red-600 font-bold">▼</span> Abaixo do mínimo
              </label>

              <label className="flex items-center gap-1.5 text-xs text-slate-600" title="Só produtos de stockout (cesta foco)">
                <input type="checkbox" checked={soCestaFoco} onChange={(e) => setSoCestaFoco(e.target.checked)} />
                <span className="text-orange-600 font-bold">★</span> Só cesta foco
              </label>

              <label className="flex items-center gap-1.5 text-xs text-slate-600">
                <input type="checkbox" checked={soComDemanda} onChange={(e) => setSoComDemanda(e.target.checked)} />
                Só com demanda
              </label>

              <label className="flex items-center gap-1.5 text-xs text-slate-600">
                <input type="checkbox" checked={porFabrica} onChange={(e) => setPorFabrica(e.target.checked)} />
                Agrupar por fábrica
              </label>

              <label className="flex items-center gap-1.5 text-xs text-slate-600">
                <input type="checkbox" checked={mostrarTodos} onChange={(e) => setMostrarTodos(e.target.checked)} />
                Mostrar todos (inclui OK)
              </label>

              {dataRef && (
                <span className="text-[11px] text-slate-400 w-full sm:w-auto flex items-center gap-1">
                  <CalendarRange size={12} /> Estoque de {dataRef.split('-').reverse().join('/')}
                </span>
              )}
            </div>

            {/* Resultado do "Buscar estoque atual" */}
            {syncMsg && (
              <div className={`rounded-xl px-3 py-2 text-xs flex items-start gap-2 ${syncMsg.ok ? 'bg-emerald-50 border border-emerald-200 text-emerald-700' : 'bg-red-50 border border-red-200 text-red-700'}`}>
                {syncMsg.ok ? <CheckCircle2 size={14} className="shrink-0 mt-0.5" /> : <AlertCircle size={14} className="shrink-0 mt-0.5" />}
                <span>{syncMsg.texto}</span>
              </div>
            )}

            {/* Erro */}
            {erro && (
              <div className="bg-red-50 border border-red-200 rounded-2xl p-3 flex items-start gap-2 text-sm text-red-700">
                <AlertCircle size={16} className="shrink-0 mt-0.5" />
                <span>{erro}</span>
              </div>
            )}

            {/* KPIs — clicar num card filtra a tabela por aquela urgência (clicar de novo limpa) */}
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
              {['CRÍTICO', 'ALTO', 'MÉDIO', 'SAZ.ALTA', 'OK'].map((u) => {
                const ativo = urgFiltro === u
                return (
                  <button key={u} type="button"
                    onClick={() => setUrgFiltro((prev) => (prev === u ? null : u))}
                    className={`text-left rounded-xl border px-3 py-1.5 transition-all ${URG[u].cls} ${ativo ? 'ring-2 ring-cobeb-navy ring-offset-1' : 'hover:brightness-95'}`}>
                    <p className="text-[10px] font-semibold uppercase tracking-wide">{u}</p>
                    <p className="text-lg font-black leading-tight">{kpis.c[u] ?? 0}</p>
                  </button>
                )
              })}
              <div className="rounded-xl border border-cobeb-navy/20 bg-cobeb-navy/5 px-3 py-1.5">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-cobeb-navy flex items-center gap-1"><Target size={11} /> Paletes</p>
                <p className="text-lg font-black leading-tight text-cobeb-navy">{fmt(kpis.paletesTotal)}</p>
              </div>
            </div>

            {/* Tabela */}
            {loading ? (
              <div className="flex justify-center py-16">
                <div className="w-8 h-8 border-2 border-cobeb-navy border-t-transparent rounded-full animate-spin" />
              </div>
            ) : visiveis.length === 0 ? (
              <div className="bg-white rounded-2xl border border-cobeb-border p-8 text-center">
                <CheckCircle2 size={28} className="text-emerald-500 mx-auto mb-2" />
                <p className="text-cobeb-text font-semibold text-sm">
                  {sugestoes.length === 0 ? 'Sem dados de estoque' : 'Nada a marcar agora'}
                </p>
                <p className="text-slate-500 text-xs mt-1">
                  {sugestoes.length === 0
                    ? 'As tabelas do Painel ainda não foram sincronizadas (ou não há posição para este CD).'
                    : 'Nenhum SKU em urgência. Marque "Mostrar todos" para ver o portfólio completo.'}
                </p>
              </div>
            ) : (
              <div className="bg-white rounded-2xl border border-cobeb-border overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-[#EBF5FF] text-slate-600 text-[10px] uppercase tracking-wide">
                        <th className="text-left px-2 py-1.5 font-semibold">Urgência</th>
                        <th className="text-left px-2 py-1.5 font-semibold">CD</th>
                        <th className="text-left px-2 py-1.5 font-semibold">Fábrica</th>
                        <th className="text-left px-2 py-1.5 font-semibold">SKU</th>
                        <th className="text-left px-2 py-1.5 font-semibold">Produto</th>
                        <th className="text-center px-2 py-1.5 font-semibold">Demanda</th>
                        <th className="text-left px-2 py-1.5 font-semibold">Emb.</th>
                        <th className="text-center px-2 py-1.5 font-semibold">Curva</th>
                        <th className="text-right px-2 py-1.5 font-semibold">Estoque (cx)</th>
                        <th className="text-right px-2 py-1.5 font-semibold">D0 hoje (cx)</th>
                        <th className="text-right px-2 py-1.5 font-semibold">D1 amanhã (cx)</th>
                        <th className="text-right px-2 py-1.5 font-semibold">Saldo Ef. (cx)</th>
                        <th className="text-right px-2 py-1.5 font-semibold">Dias Real</th>
                        <th className="text-right px-2 py-1.5 font-semibold">Dias c/ D0/D1</th>
                        <th className="text-right px-2 py-1.5 font-semibold">Venda/dia (cx)</th>
                        <th className="text-right px-2 py-1.5 font-semibold">Venda Pond. (cx)</th>
                        <th className="text-center px-2 py-1.5 font-semibold">Tend.</th>
                        <th className="text-center px-2 py-1.5 font-semibold">Min/Obj/Máx</th>
                        <th className="text-right px-2 py-1.5 font-semibold">Paletes</th>
                      </tr>
                    </thead>
                    <tbody>
                      {grupos
                        ? grupos.map((g) => (
                            <Fragment key={g.fab}>
                              <tr className="bg-cobeb-navy/5 border-y border-cobeb-navy/10">
                                <td colSpan={19} className="px-2 py-1.5 font-bold text-cobeb-navy">
                                  ▶ {g.fab}
                                  <span className="ml-2 font-normal text-slate-500">· {g.rows.length} SKU · {fmt(g.totalPal)} paletes</span>
                                </td>
                              </tr>
                              {g.rows.map((s) => <Linha key={`${s.unidade_id}|${s.sku}`} s={s} nomeCD={nomeCD} />)}
                            </Fragment>
                          ))
                        : visiveis.map((s) => <Linha key={`${s.unidade_id}|${s.sku}`} s={s} nomeCD={nomeCD} />)}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </>
        )}

        {aba === 'carros' && (
          <>
            {/* Config */}
            <div className="bg-white rounded-xl border border-cobeb-border p-2 flex flex-wrap items-center gap-3">
              <select value={dataColeta} onChange={(e) => setDataColeta(e.target.value)}
                className="border border-cobeb-border rounded-lg px-2.5 py-1 text-xs text-cobeb-text bg-white">
                {datasCarros.length === 0 && <option value="">—</option>}
                {datasCarros.map((d) => <option key={d} value={d}>{dtBR(d)}</option>)}
              </select>
              <select value={unidadeSel} onChange={(e) => setUnidadeSel(e.target.value)}
                className="border border-cobeb-border rounded-lg px-2.5 py-1 text-xs text-cobeb-text bg-white">
                <option value="">Todos os CDs</option>
                {unidades.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
              </select>
              <span className="text-xs text-slate-500 ml-auto flex items-center gap-1">
                <Truck size={13} /> {carrosPedidos.length} pedidos · {fmt(carrosPedidos.reduce((a, g) => a + g.total_paletes, 0))} paletes
              </span>
              <button onClick={() => carregarCarros()} disabled={carrosLoading}
                className="flex items-center gap-1.5 border border-cobeb-border text-cobeb-navy rounded-lg px-2.5 py-1 text-xs font-semibold hover:bg-[#EBF5FF] disabled:opacity-50">
                <RefreshCw size={13} className={carrosLoading ? 'animate-spin' : ''} /> Atualizar
              </button>
              <button onClick={exportarCarrosPedidos} disabled={carrosPedidos.length === 0}
                className="flex items-center gap-1.5 border border-cobeb-border text-cobeb-navy rounded-lg px-2.5 py-1 text-xs font-semibold hover:bg-[#EBF5FF] disabled:opacity-50">
                <Download size={13} /> Exportar .xls
              </button>
            </div>

            {carrosErro && (
              <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-sm text-red-700 flex items-center gap-2">
                <AlertCircle size={15} /> {carrosErro}
              </div>
            )}

            {carrosLoading ? (
              <div className="flex justify-center py-16"><div className="w-8 h-8 border-2 border-cobeb-navy border-t-transparent rounded-full animate-spin" /></div>
            ) : carrosPedidos.length === 0 ? (
              <div className="bg-white rounded-2xl border border-cobeb-border p-8 text-center text-slate-500 text-sm">
                Nenhum pedido para esta data/CD. Importe os pedidos na guia Pedidos.
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                {carrosPedidos.map((g) => {
                  const a = agend[g.numero_pedido] || {}
                  const placaVal = a.placa_cavalo ?? g.placa ?? ''
                  const carretaVal = carretaDoGrupo(g)
                  const opcoes = islotesDoGrupo(g)
                  return (
                    <div key={g.numero_pedido} className="bg-white rounded-2xl border border-cobeb-border overflow-hidden">
                      <div className="bg-cobeb-navy/5 px-3 py-2 border-b border-cobeb-navy/10">
                        <div className="flex items-center justify-between">
                          <p className="text-sm font-bold text-cobeb-navy flex items-center gap-1.5"><Truck size={15} /> Pedido {g.numero_pedido}</p>
                          <span className="text-xs text-slate-500 truncate ml-2">{(g.fabrica || '—')} → {g.revenda || nomeCD[g.unidade_id] || '—'}</span>
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5">{dtBR(g.data_puxada)} · {fmt(g.total_paletes)} paletes · {fmt(g.total_caixas)} cx</p>
                      </div>

                      {/* Agendamento */}
                      <div className="px-3 py-2.5 grid grid-cols-2 gap-2 border-b border-slate-100">
                        <label className="text-[11px] text-slate-500">Placa (cavalo)
                          <select value={placaVal}
                            onChange={(e) => selecionarCavalo(g.numero_pedido, e.target.value)}
                            className="mt-0.5 w-full border border-cobeb-border rounded-lg px-2 py-1 text-xs bg-white">
                            <option value="">— selecionar —</option>
                            {placaVal && !cavalos.includes(placaVal) && <option value={placaVal}>{placaVal} (não cadastrado)</option>}
                            {cavalos.map((p) => <option key={p} value={p}>{p}</option>)}
                          </select>
                        </label>
                        <label className="text-[11px] text-slate-500">Placa carreta
                          <select value={carretaVal}
                            onChange={(e) => setAgendField(g.numero_pedido, 'placa_carreta', e.target.value)}
                            className="mt-0.5 w-full border border-cobeb-border rounded-lg px-2 py-1 text-xs bg-white">
                            <option value="">— selecionar —</option>
                            {carretaVal && !carretas.includes(carretaVal) && <option value={carretaVal}>{carretaVal} (não cadastrado)</option>}
                            {carretas.map((p) => <option key={p} value={p}>{p}</option>)}
                          </select>
                        </label>
                        <label className="text-[11px] text-slate-500">Motorista
                          <select value={a.motorista_id ?? ''}
                            onChange={(e) => setAgendField(g.numero_pedido, 'motorista_id', e.target.value)}
                            className="mt-0.5 w-full border border-cobeb-border rounded-lg px-2 py-1 text-xs bg-white">
                            <option value="">— selecionar —</option>
                            {motoristas.map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}
                          </select>
                        </label>
                        <label className="text-[11px] text-slate-500">Horário (islote)
                          <select value={a.horario_agendamento ?? ''}
                            onChange={(e) => setAgendField(g.numero_pedido, 'horario_agendamento', e.target.value)}
                            className="mt-0.5 w-full border border-cobeb-border rounded-lg px-2 py-1 text-xs bg-white">
                            <option value="">— selecionar —</option>
                            {opcoes.map((h) => <option key={h} value={h}>{h}</option>)}
                          </select>
                        </label>
                        <div className="col-span-2 flex items-center gap-2 mt-0.5">
                          <button onClick={() => salvarAgendamento(g)} disabled={salvandoAg === g.numero_pedido}
                            className="flex items-center gap-1.5 bg-cobeb-navy hover:bg-cobeb-blue disabled:opacity-40 text-white rounded-lg px-3 py-1.5 text-xs font-semibold">
                            {salvandoAg === g.numero_pedido
                              ? <div className="w-3.5 h-3.5 border-2 border-white/40 border-t-white rounded-full animate-spin" />
                              : <CheckCircle2 size={13} />}
                            Salvar
                          </button>
                          <button onClick={() => baixarOrdemColeta(g)}
                            className="flex items-center gap-1.5 border border-cobeb-border text-cobeb-navy rounded-lg px-3 py-1.5 text-xs font-semibold hover:bg-[#EBF5FF] ml-auto">
                            <FileText size={13} /> Ordem de Coleta (PDF)
                          </button>
                        </div>
                      </div>

                      <table className="w-full text-xs">
                        <tbody>
                          {g.itens.map((it, i) => (
                            <tr key={`${it.cod_produto}-${i}`} className="border-b border-slate-50">
                              <td className="px-3 py-1 font-mono text-slate-500 whitespace-nowrap">{it.cod_produto}</td>
                              <td className="px-2 py-1 text-cobeb-text">{it.descricao}</td>
                              <td className="px-2 py-1 text-right tabular-nums text-slate-500 whitespace-nowrap">{fmt(it.qtde_skus)} cx</td>
                              <td className="px-3 py-1 text-right font-bold text-cobeb-navy whitespace-nowrap">{fmt(it.qtde_pallets)} pl</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )
                })}
              </div>
            )}
          </>
        )}

        {aba === 'validar' && (
          <>
            {/* Filtros */}
            <div className="bg-white rounded-xl border border-cobeb-border p-2 flex flex-wrap items-center gap-2">
              <select value={unidadeSel} onChange={(e) => setUnidadeSel(e.target.value)}
                className="border border-cobeb-border rounded-lg px-2.5 py-1 text-xs text-cobeb-text bg-white">
                <option value="">Todos os CDs</option>
                {unidades.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
              </select>
              <label className="flex items-center gap-1.5 text-xs text-slate-600">
                Data da puxada:
                <input type="date" value={dataVal} onChange={(e) => setDataVal(e.target.value)}
                  className="border border-cobeb-border rounded-lg px-2 py-1 text-xs text-cobeb-text" />
              </label>
              <button onClick={() => carregarValidacao(unidadeSel, dataVal)} disabled={valLoading}
                className="flex items-center gap-1.5 bg-cobeb-navy text-white rounded-lg px-2.5 py-1 text-xs font-semibold hover:bg-cobeb-navy/90 disabled:opacity-50">
                <RefreshCw size={13} className={valLoading ? 'animate-spin' : ''} /> Validar
              </button>
            </div>

            {valErro && (
              <div className="bg-red-50 border border-red-200 rounded-2xl p-3 flex items-start gap-2 text-sm text-red-700">
                <AlertCircle size={16} className="shrink-0 mt-0.5" /> <span>{valErro}</span>
              </div>
            )}

            {/* KPIs de status — clicar num card filtra a tabela por aquele status (clicar de novo limpa) */}
            <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
              {[['RUPTURA', 'bg-red-100 text-red-700 border-red-200'], ['ABAIXO', 'bg-amber-100 text-amber-700 border-amber-200'], ['EXCESSO', 'bg-blue-100 text-blue-700 border-blue-200'], ['OK', 'bg-emerald-100 text-emerald-700 border-emerald-200']].map(([key, cls]) => {
                const ativo = statusFiltro === key
                return (
                  <button key={key} type="button"
                    onClick={() => setStatusFiltro((prev) => (prev === key ? null : key))}
                    className={`text-left rounded-xl border px-3 py-1.5 transition-all ${cls} ${ativo ? 'ring-2 ring-cobeb-navy ring-offset-1' : 'hover:brightness-95'}`}>
                    <p className="text-[10px] font-semibold uppercase tracking-wide">{key}</p>
                    <p className="text-lg font-black leading-tight">{valKpis[key] ?? 0}</p>
                  </button>
                )
              })}
              <div className="rounded-xl border border-cobeb-navy/20 bg-cobeb-navy/5 px-3 py-1.5">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-cobeb-navy">Pal. Marcados</p>
                <p className="text-lg font-black leading-tight text-cobeb-navy">{fmt(valKpis.paletes)}</p>
              </div>
            </div>

            {valLoading ? (
              <div className="flex justify-center py-16"><div className="w-8 h-8 border-2 border-cobeb-navy border-t-transparent rounded-full animate-spin" /></div>
            ) : resultados.length === 0 ? (
              <div className="bg-white rounded-2xl border border-cobeb-border p-8 text-center">
                <CheckCircle2 size={28} className="text-slate-300 mx-auto mb-2" />
                <p className="text-cobeb-text font-semibold text-sm">Sem marcação nesta data</p>
                <p className="text-slate-500 text-xs mt-1">Nenhum pedido com puxada em {dataVal.split('-').reverse().join('/')} (para este CD). Confira a data ou importe a BASE.</p>
              </div>
            ) : (
              <div className="bg-white rounded-2xl border border-cobeb-border overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-[#EBF5FF] text-slate-600 text-[10px] uppercase tracking-wide">
                        <th className="text-left px-2 py-1.5 font-semibold">Status</th>
                        <th className="text-left px-2 py-1.5 font-semibold">CD</th>
                        <th className="text-left px-2 py-1.5 font-semibold">Fábrica</th>
                        <th className="text-left px-2 py-1.5 font-semibold">SKU</th>
                        <th className="text-left px-2 py-1.5 font-semibold">Produto</th>
                        <th className="text-right px-2 py-1.5 font-semibold">Pal. Marc.</th>
                        <th className="text-right px-2 py-1.5 font-semibold">Cx Marc.</th>
                        <th className="text-right px-2 py-1.5 font-semibold">Est. chegada (cx)</th>
                        <th className="text-right px-2 py-1.5 font-semibold">Est. após (cx)</th>
                        <th className="text-right px-2 py-1.5 font-semibold">Dias atual</th>
                        <th className="text-right px-2 py-1.5 font-semibold">Dias após</th>
                        <th className="text-center px-2 py-1.5 font-semibold">Min/Obj/Máx</th>
                      </tr>
                    </thead>
                    <tbody>
                      {resultadosVis.map((r) => (
                        <tr key={`${r.unidade_id}|${r.sku}`} className="border-b border-slate-50 hover:bg-slate-50">
                          <td className="px-2 py-1.5">
                            <span className={`inline-block text-[10px] font-bold px-2 py-0.5 rounded-full border ${corStatus(r.status)}`}>{r.status}</span>
                          </td>
                          <td className="px-2 py-1.5 text-slate-500 whitespace-nowrap">{nomeCD[r.unidade_id] ?? '—'}</td>
                          <td className="px-2 py-1.5 text-slate-500 whitespace-nowrap">{r.fabrica || '—'}</td>
                          <td className="px-2 py-1.5 font-mono text-slate-600">{r.sku}</td>
                          <td className="px-2 py-1.5 text-cobeb-text min-w-[180px]">{r.descricao}</td>
                          <td className="px-2 py-1.5 text-right tabular-nums font-semibold text-cobeb-navy">{fmt(r.qtd_paletes_marcado)}</td>
                          <td className="px-2 py-1.5 text-right tabular-nums text-slate-600">{fmt(r.qtd_caixas_marcado)}</td>
                          <td className={`px-2 py-1.5 text-right tabular-nums ${r.ruptura_antes ? 'bg-red-100 text-red-700 font-semibold' : 'text-slate-600'}`}>{nc(r.estoque_na_chegada_cx)}</td>
                          <td className="px-2 py-1.5 text-right tabular-nums text-slate-600">{nc(r.estoque_apos_pull_cx)}</td>
                          <td className={`px-2 py-1.5 text-right tabular-nums ${corDias(r.dias_atual, r.min_dias, r.obj_dias, r.max_dias)}`}>{nd(r.dias_atual)}</td>
                          <td className={`px-2 py-1.5 text-right tabular-nums ${corDias(r.dias_apos, r.min_dias, r.obj_dias, r.max_dias)}`}>{nd(r.dias_apos)}</td>
                          <td className="px-2 py-1.5 text-center tabular-nums text-slate-400 whitespace-nowrap">{fmt(r.min_dias)}/{fmt(r.obj_dias)}/{fmt(r.max_dias)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </>
        )}
        {aba === 'sazonalidade' && (
          <>
            {/* Formulário de cadastro */}
            <div className="bg-white rounded-xl border border-cobeb-border p-3 space-y-2">
              <p className="text-xs font-semibold text-cobeb-text">Cadastrar sazonalidade</p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <select value={sazForm.unidade_id} onChange={(e) => setSazForm((f) => ({ ...f, unidade_id: e.target.value }))}
                  className="border border-cobeb-border rounded-lg px-2 py-1 text-xs bg-white">
                  <option value="">Todos os CDs</option>
                  {unidades.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
                </select>
                <input placeholder="Código (SKU)" value={sazForm.sku}
                  onChange={(e) => setSazForm((f) => ({ ...f, sku: e.target.value }))}
                  onBlur={(e) => buscarDescricaoSaz(e.target.value)}
                  className="border border-cobeb-border rounded-lg px-2 py-1 text-xs" />
                <input readOnly placeholder="Produto (automático)" value={sazForm.descricao}
                  className="border border-cobeb-border rounded-lg px-2 py-1 text-xs bg-slate-50 text-slate-500 col-span-2" />
                <select value={sazForm.tendencia} onChange={(e) => setSazForm((f) => ({ ...f, tendencia: e.target.value }))}
                  className="border border-cobeb-border rounded-lg px-2 py-1 text-xs bg-white">
                  <option value="bloqueio">Bloqueio (fora do plano)</option>
                  <option value="alta">Alta (alvo = máximo)</option>
                  <option value="queda">Queda (alvo = objetivo)</option>
                </select>
                <label className="flex items-center gap-1 text-[11px] text-slate-500">Início
                  <input type="date" value={sazForm.data_inicio} onChange={(e) => setSazForm((f) => ({ ...f, data_inicio: e.target.value }))}
                    className="border border-cobeb-border rounded-lg px-1.5 py-1 text-xs flex-1" />
                </label>
                <label className="flex items-center gap-1 text-[11px] text-slate-500">Fim
                  <input type="date" value={sazForm.data_fim} onChange={(e) => setSazForm((f) => ({ ...f, data_fim: e.target.value }))}
                    className="border border-cobeb-border rounded-lg px-1.5 py-1 text-xs flex-1" />
                </label>
                <input placeholder="Observação" value={sazForm.observacao}
                  onChange={(e) => setSazForm((f) => ({ ...f, observacao: e.target.value }))}
                  className="border border-cobeb-border rounded-lg px-2 py-1 text-xs" />
              </div>
              <div className="flex items-center justify-between">
                <p className="text-[11px] text-slate-400">Sem datas = vale sempre. Bloqueio tira do plano; alta mira o máximo; queda mira o objetivo.</p>
                <button onClick={salvarSaz} disabled={sazSalvando}
                  className="flex items-center gap-1.5 bg-cobeb-navy text-white rounded-lg px-3 py-1 text-xs font-semibold hover:bg-cobeb-navy/90 disabled:opacity-50">
                  <Plus size={13} /> {sazSalvando ? 'Salvando…' : 'Adicionar'}
                </button>
              </div>
              {sazErro && <div className="text-xs text-red-600 flex items-center gap-1"><AlertCircle size={13} /> {sazErro}</div>}
            </div>

            {/* Lista */}
            {sazLoading ? (
              <div className="flex justify-center py-10"><div className="w-7 h-7 border-2 border-cobeb-navy border-t-transparent rounded-full animate-spin" /></div>
            ) : sazList.length === 0 ? (
              <div className="bg-white rounded-2xl border border-cobeb-border p-8 text-center text-slate-500 text-sm">Nenhuma sazonalidade cadastrada.</div>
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
                      {sazList.map((r) => (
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
                            <button onClick={() => excluirSaz(r.id)} className="text-slate-400 hover:text-red-600" title="Excluir">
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
          </>
        )}
      </main>
    </div>
  )
}
