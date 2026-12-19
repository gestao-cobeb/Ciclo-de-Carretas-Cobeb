import { useState, useEffect, useMemo } from 'react'
import { AlertTriangle, RefreshCw, MapPin, X, Trash2, Factory, CheckCircle2, Clock, RotateCcw } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { assinarFotos, caminhoDaFoto } from '../lib/fotos'
import { useAuth } from '../contexts/AuthContext'
import AdminLayout from '../components/AdminLayout'

function formatTs(iso) {
  if (!iso) return '—'
  const d = new Date(iso)
  return d.toLocaleDateString('pt-BR') + ' ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
}

const selCls  = 'bg-white border border-cobeb-border rounded-xl px-3 py-2 text-cobeb-text text-xs focus:outline-none focus:border-cobeb-blue appearance-none cursor-pointer'
const dateCls = 'flex-1 bg-white border border-cobeb-border rounded-xl px-3 py-1.5 text-cobeb-text text-xs focus:outline-none focus:border-cobeb-blue transition-colors [color-scheme:light]'

export default function Anomalias() {
  const { profile } = useAuth()
  const podeExcluir = !!profile?.acesso_total   // apagar de vez: só admin total
  const [anomalias,     setAnomalias]     = useState([])
  const [unidades,      setUnidades]      = useState([])
  const [todasPlacas,   setTodasPlacas]   = useState([])
  const [abaStatus,     setAbaStatus]     = useState('pendente') // 'pendente' | 'concluido'
  const [filtroUnidade, setFiltroUnidade] = useState('')
  const [filtroPlaca,   setFiltroPlaca]   = useState('')
  const [filtroDataDe,  setFiltroDataDe]  = useState('')
  const [filtroDataAte, setFiltroDataAte] = useState('')
  const [loading,       setLoading]       = useState(true)
  const [fotoAmpliada,  setFotoAmpliada]  = useState(null)
  const [modalExcluir,  setModalExcluir]  = useState(null) // anomalia object
  const [modalAtender,  setModalAtender]  = useState(null) // anomalia object
  const [motivo,        setMotivo]        = useState('')
  const [atendendo,     setAtendendo]     = useState(false)
  const [erroAcao,      setErroAcao]      = useState(null)
  /**
   * `valor guardado -> URL assinada`.
   *
   * O bucket é privado: o que está no banco não abre sozinho. A assinatura vale
   * uma hora e é refeita a cada carga da lista (que já recarrega de 30 em 30
   * segundos), então a tela nunca chega a segurar um link vencido.
   */
  const [fotoUrl,       setFotoUrl]       = useState(new Map())
  const [excluindo,     setExcluindo]     = useState(false)

  useEffect(() => { load() }, [])

  useEffect(() => {
    const timer = setInterval(() => load(true), 120000) // revisão: reduzido 30s->120s p/ cortar egress/log ingestion
    return () => clearInterval(timer)
  }, [])

  async function load(silent = false) {
    if (!silent) setLoading(true)

    const [{ data: anos }, { data: uns }, { data: cavalos }] = await Promise.all([
      supabase
        .from('anomalias')
        .select(`
          *,
          tarefa:tarefas(numero_nf, viagem_id),
          pedido:pedidos(descricao, cod_produto, fabrica),
          conferente:profiles!conferente_id(nome),
          atendido:profiles!atendido_por(nome),
          unidade:unidades(id, nome, cidade)
        `)
        .order('created_at', { ascending: false }),
      supabase.from('unidades').select('id, nome, cidade').eq('ativo', true).order('nome'),
      supabase.from('cavalos').select('placa').order('placa'),
    ])

    const lista = anos ?? []

    // Resolve placa do cavalo: anomalia → tarefa.viagem_id → viagem.cavalo
    const viagemIds = [...new Set(lista.map(a => a.tarefa?.viagem_id).filter(Boolean))]
    let placacMap = {}
    if (viagemIds.length) {
      const { data: viagens } = await supabase
        .from('viagens')
        .select('id, cavalo:cavalos(placa)')
        .in('id', viagemIds)
      ;(viagens ?? []).forEach(v => {
        if (v.cavalo?.placa) placacMap[v.id] = v.cavalo.placa
      })
    }

    setAnomalias(lista.map(a => ({
      ...a,
      placa_cavalo: placacMap[a.tarefa?.viagem_id] ?? null,
    })))
    // As assinaturas de TODAS as fotos da lista, numa chamada só. Ver
    // `assinarFotos` -- uma requisição por miniatura viraria uma saraivada.
    setFotoUrl(await assinarFotos(lista.flatMap(a => a.fotos ?? [])))
    setUnidades(uns ?? [])
    setTodasPlacas((cavalos ?? []).map(c => c.placa).filter(Boolean))
    if (!silent) setLoading(false)
  }

  // status indefinido (dados antigos antes do script 147) conta como pendente
  const ehConcluido = a => a.status === 'concluido'

  const anomaliasFiltradas = useMemo(() => {
    return anomalias.filter(a => {
      if (ehConcluido(a) !== (abaStatus === 'concluido')) return false
      if (filtroUnidade && a.unidade_id !== filtroUnidade) return false
      if (filtroPlaca   && a.placa_cavalo !== filtroPlaca) return false
      const ref = (a.created_at ?? '').slice(0, 10)
      if (filtroDataDe  && ref < filtroDataDe)  return false
      if (filtroDataAte && ref > filtroDataAte) return false
      return true
    })
  }, [anomalias, abaStatus, filtroUnidade, filtroPlaca, filtroDataDe, filtroDataAte])

  const totalPendentes  = useMemo(() => anomalias.filter(a => !ehConcluido(a)).length, [anomalias])
  const totalConcluidas = useMemo(() => anomalias.filter(a =>  ehConcluido(a)).length, [anomalias])

  async function confirmarExclusao() {
    const ano = modalExcluir
    setModalExcluir(null)
    setExcluindo(true)
    setErroAcao(null)

    // Remove fotos do storage
    const paths = (ano.fotos ?? []).map(caminhoDaFoto).filter(Boolean)
    if (paths.length) {
      await supabase.storage.from('anomalias-fotos').remove(paths)
    }

    // Remove registro — .select() devolve as linhas apagadas. No Supabase um
    // DELETE barrado por RLS NÃO retorna erro: devolve 0 linhas. Por isso
    // conferimos o que voltou em vez de confiar só no !error (lição do CLAUDE.md:
    // nesta tela, falha silenciosa vira "não aconteceu nada").
    const { data, error } = await supabase
      .from('anomalias').delete().eq('id', ano.id).select('id')

    if (error) {
      setErroAcao(`Não foi possível excluir: ${error.message}`)
    } else if (!data?.length) {
      setErroAcao('Não foi possível excluir: você não tem permissão (apenas admin total apaga de vez).')
    } else {
      setAnomalias(prev => prev.filter(a => a.id !== ano.id))
    }

    setExcluindo(false)
  }

  async function confirmarAtendimento() {
    const ano = modalAtender
    const txt = motivo.trim()
    if (!txt) { setErroAcao('Descreva o que foi feito para resolver.'); return }
    setAtendendo(true)
    setErroAcao(null)

    const { data, error } = await supabase
      .from('anomalias')
      .update({
        status: 'concluido',
        motivo_atendimento: txt,
        atendido_por: profile?.id ?? null,
        atendido_em: new Date().toISOString(),
      })
      .eq('id', ano.id)
      .select('id, status, motivo_atendimento, atendido_em, atendido:profiles!atendido_por(nome)')

    if (error) {
      setErroAcao(`Não foi possível concluir: ${error.message}`)
    } else if (!data?.length) {
      setErroAcao('Não foi possível concluir: sem permissão para alterar esta anomalia.')
    } else {
      const upd = data[0]
      setAnomalias(prev => prev.map(a => a.id === ano.id ? { ...a, ...upd } : a))
      setModalAtender(null)
      setMotivo('')
    }

    setAtendendo(false)
  }

  const temFiltroAtivo = filtroUnidade || filtroPlaca || filtroDataDe || filtroDataAte

  function resetFiltros() {
    setFiltroUnidade('')
    setFiltroPlaca('')
    setFiltroDataDe('')
    setFiltroDataAte('')
  }

  const filtrosJSX = (
    <div className="max-w-2xl mx-auto px-4 pt-3 pb-3 space-y-2 border-b border-cobeb-border/40">
      {/* Abas por status */}
      <div className="flex gap-1.5">
        {[
          { id: 'pendente',  label: 'Pendentes',  icon: Clock,        n: totalPendentes  },
          { id: 'concluido', label: 'Concluídas', icon: CheckCircle2, n: totalConcluidas },
        ].map(({ id, label, icon: Icon, n }) => (
          <button key={id} onClick={() => setAbaStatus(id)}
            className={`flex-1 flex items-center justify-center gap-1.5 py-2 rounded-xl text-xs font-semibold border transition-colors ${
              abaStatus === id
                ? 'bg-cobeb-navy text-white border-cobeb-navy'
                : 'bg-white text-slate-500 border-cobeb-border hover:border-cobeb-blue/40'
            }`}>
            <Icon size={13} /> {label}
            <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${abaStatus === id ? 'bg-white/20' : 'bg-cobeb-sky text-cobeb-navy'}`}>{n}</span>
          </button>
        ))}
      </div>
      <div className="flex items-center justify-between">
        <p className="text-slate-500 text-xs">{anomaliasFiltradas.length} anomalia(s)</p>
        <div className="flex items-center gap-2">
          {temFiltroAtivo && (
            <button onClick={resetFiltros} className="text-xs text-slate-500 hover:text-cobeb-yellow transition-colors">
              Limpar filtros
            </button>
          )}
          <button onClick={load} className="text-slate-500 hover:text-cobeb-yellow transition-colors">
            <RefreshCw size={15} />
          </button>
        </div>
      </div>
      <div className="flex gap-2">
        <select value={filtroUnidade} onChange={e => setFiltroUnidade(e.target.value)} className={`flex-1 ${selCls}`}>
          <option value="">Todas as unidades</option>
          {unidades.map(u => <option key={u.id} value={u.id}>{u.nome} — {u.cidade}</option>)}
        </select>
        <select value={filtroPlaca} onChange={e => setFiltroPlaca(e.target.value)} className={`flex-1 ${selCls}`}>
          <option value="">Todas as placas</option>
          {todasPlacas.map(p => <option key={p} value={p}>{p}</option>)}
        </select>
      </div>
      <div className="flex items-center gap-2">
        <input type="date" value={filtroDataDe} max={filtroDataAte || undefined}
          onChange={e => setFiltroDataDe(e.target.value)} className={dateCls} />
        <span className="text-slate-400 text-xs shrink-0">até</span>
        <input type="date" value={filtroDataAte} min={filtroDataDe || undefined}
          onChange={e => setFiltroDataAte(e.target.value)} className={dateCls} />
        {(filtroDataDe || filtroDataAte) && (
          <button onClick={() => { setFiltroDataDe(''); setFiltroDataAte('') }}
            className="text-slate-500 hover:text-cobeb-yellow transition-colors shrink-0">
            <X size={15} />
          </button>
        )}
      </div>
    </div>
  )

  return (
    <AdminLayout title="Anomalias" subheader={filtrosJSX}>
      <div className="max-w-2xl mx-auto px-4 pt-4 pb-8 space-y-4">

        {/* Erro de ação (exclusão falhou sem modal aberto) */}
        {erroAcao && !modalAtender && !modalExcluir && (
          <div className="bg-red-50 border border-red-200 rounded-2xl px-4 py-3 flex items-start gap-2">
            <AlertTriangle size={15} className="text-red-500 shrink-0 mt-0.5" />
            <p className="text-red-600 text-xs font-medium flex-1">{erroAcao}</p>
            <button onClick={() => setErroAcao(null)} className="text-red-400 hover:text-red-600 shrink-0">
              <X size={14} />
            </button>
          </div>
        )}

        {/* List */}
        {loading ? (
          <div className="flex justify-center py-16">
            <div className="w-8 h-8 border-2 border-orange-500 border-t-transparent rounded-full animate-spin" />
          </div>
        ) : anomaliasFiltradas.length === 0 ? (
          <div className="text-center py-16">
            <div className="w-14 h-14 rounded-2xl bg-white border border-cobeb-border flex items-center justify-center mx-auto mb-4">
              <AlertTriangle size={22} className="text-cobeb-border" />
            </div>
            <p className="text-slate-500 text-sm font-medium">
              {temFiltroAtivo
                ? 'Nenhuma anomalia encontrada com esses filtros'
                : abaStatus === 'concluido'
                  ? 'Nenhuma anomalia concluída ainda'
                  : 'Nenhuma anomalia pendente'}
            </p>
            {!temFiltroAtivo && abaStatus === 'pendente' && (
              <p className="text-cobeb-border text-xs mt-1">As anomalias aparecem durante a conferência de chegada</p>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            {anomaliasFiltradas.map(ano => (
              <div key={ano.id} className="bg-white rounded-2xl border border-orange-500/20 overflow-hidden">
                <div className="px-4 py-3 border-b border-cobeb-border/50">
                  <div className="flex items-start justify-between gap-3 flex-wrap">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap mb-1">
                        {ano.tarefa?.numero_nf && (
                          <span className="text-cobeb-yellow font-semibold text-sm">NF {ano.tarefa.numero_nf}</span>
                        )}
                        {ano.unidade && (
                          <span className="text-slate-500 text-[10px] flex items-center gap-1">
                            <MapPin size={9} />{ano.unidade.nome}{ano.unidade.cidade ? ` — ${ano.unidade.cidade}` : ''}
                          </span>
                        )}
                        {ano.placa_cavalo && (
                          <span className="text-slate-500 text-[10px] font-mono">{ano.placa_cavalo}</span>
                        )}
                      </div>
                      <div className="mb-1.5 flex items-center gap-1.5 flex-wrap">
                        {ano.tipo === 'inversao'
                          ? <span className="text-[10px] font-semibold bg-orange-500/10 text-orange-400 border border-orange-500/20 px-2 py-0.5 rounded-full">Inversão de Produto</span>
                          : <span className="text-[10px] font-semibold bg-red-500/10 text-red-400 border border-red-500/20 px-2 py-0.5 rounded-full">Problema de Qualidade</span>
                        }
                        {ano.origem === 'retrabalho' && (
                          <span className="text-[10px] font-semibold bg-purple-500/10 text-purple-600 border border-purple-500/20 px-2 py-0.5 rounded-full inline-flex items-center gap-1">
                            <RotateCcw size={9} /> Veio do Retrabalho
                          </span>
                        )}
                      </div>
                      {ano.pedido && (
                        <p className="text-slate-500 text-[10px] font-mono mb-1.5">
                          {ano.pedido.cod_produto} — {ano.pedido.descricao}
                        </p>
                      )}
                      {ano.pedido?.fabrica && (
                        <p className="flex items-center gap-1 text-slate-500 text-[10px] mb-1.5">
                          <Factory size={9} className="shrink-0" />
                          {ano.pedido.fabrica}
                        </p>
                      )}
                      {ano.lote && (
                        <p className="text-slate-500 text-[10px] mb-1.5">
                          Lote: <span className="font-mono text-cobeb-text">{ano.lote}</span>
                        </p>
                      )}
                      <p className="text-cobeb-text text-xs leading-relaxed">{ano.descricao}</p>
                      {ano.substituto_codigo && (
                        <div className="mt-1.5 bg-[#EBF5FF] rounded-xl px-3 py-2 border border-cobeb-border">
                          <p className="text-[10px] font-semibold text-cobeb-navy uppercase tracking-widest mb-0.5">Substituto recebido</p>
                          <p className="text-cobeb-text text-xs font-mono font-semibold">{ano.substituto_codigo}</p>
                          {ano.substituto_descricao && <p className="text-slate-500 text-[10px]">{ano.substituto_descricao}</p>}
                          {ano.substituto_qtde_pallets != null && (
                            <p className="text-cobeb-yellow text-xs font-semibold mt-0.5">
                              {Number(ano.substituto_qtde_pallets).toLocaleString('pt-BR')} plt
                              {ano.substituto_qtde_caixas != null && ` · ${Number(ano.substituto_qtde_caixas).toLocaleString('pt-BR')} cx`}
                            </p>
                          )}
                          {ano.substituto_data_validade && (
                            <p className="text-slate-500 text-[10px] mt-0.5">Val: {new Date(ano.substituto_data_validade + 'T12:00:00').toLocaleDateString('pt-BR')}</p>
                          )}
                        </div>
                      )}
                      {ano.conferente?.nome && (
                        <p className="text-slate-500 text-[10px] mt-1.5">Conferente: {ano.conferente.nome}</p>
                      )}
                    </div>
                    <div className="flex flex-col items-end gap-2 shrink-0">
                      <span className="text-slate-500 text-[10px] whitespace-nowrap">{formatTs(ano.created_at)}</span>
                      {podeExcluir && (
                        <button
                          onClick={() => { setModalExcluir(ano); setErroAcao(null) }}
                          disabled={excluindo}
                          className="text-slate-500 hover:text-red-400 transition-colors disabled:opacity-40">
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Photos */}
                {ano.fotos?.length > 0 && (
                  <div className="flex gap-3 px-4 py-3">
                    {ano.fotos.map((guardada, i) => {
                      /**
                       * Sem assinatura a miniatura NÃO é desenhada.
                       *
                       * Um `<img>` com `src` vazio ou vencido rende o ícone de
                       * imagem quebrada, que se lê como "a foto sumiu" -- e o
                       * que aconteceu foi outra coisa (o link expirou, o
                       * arquivo foi apagado, a rede caiu). O quadro com o traço
                       * diz o que se sabe: não deu para abrir esta.
                       */
                      const url = fotoUrl.get(guardada)
                      if (!url) return (
                        <div
                          key={i}
                          title="não consegui abrir esta foto"
                          className="w-20 h-20 rounded-xl border border-dashed border-cobeb-border shrink-0
                                     flex items-center justify-center text-cobeb-text/40 text-xs"
                        >
                          —
                        </div>
                      )
                      return (
                        <button
                          key={i}
                          onClick={() => setFotoAmpliada(url)}
                          className="w-20 h-20 rounded-xl overflow-hidden border border-cobeb-border shrink-0 hover:border-cobeb-blue/40 transition-colors"
                        >
                          <img src={url} alt={`Foto ${i + 1}`} className="w-full h-full object-cover" />
                        </button>
                      )
                    })}
                  </div>
                )}

                {/* Rodapé: concluir (pendente) ou histórico da resolução (concluída) */}
                {ehConcluido(ano) ? (
                  <div className="px-4 py-3 bg-emerald-50 border-t border-emerald-100">
                    <p className="text-[10px] font-semibold text-emerald-700 uppercase tracking-widest mb-1 flex items-center gap-1">
                      <CheckCircle2 size={11} /> Atendida — o que foi feito
                    </p>
                    <p className="text-cobeb-text text-xs leading-relaxed whitespace-pre-wrap">{ano.motivo_atendimento || '—'}</p>
                    <p className="text-slate-500 text-[10px] mt-1.5">
                      {ano.atendido?.nome ? `Por ${ano.atendido.nome}` : ''}
                      {ano.atendido_em ? `${ano.atendido?.nome ? ' · ' : ''}${formatTs(ano.atendido_em)}` : ''}
                    </p>
                  </div>
                ) : (
                  <div className="px-4 py-3 border-t border-cobeb-border/50">
                    <button
                      onClick={() => { setModalAtender(ano); setMotivo(''); setErroAcao(null) }}
                      className="w-full flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold py-2.5 rounded-xl text-xs transition-colors">
                      <CheckCircle2 size={14} /> Marcar como atendido
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Modal: marcar como atendido */}
      {modalAtender && (
        <div className="fixed inset-0 bg-black/70 z-50 flex items-end">
          <div className="w-full max-w-lg mx-auto bg-white rounded-t-3xl p-6 space-y-5">
            <div className="w-10 h-1 bg-[#1E3A5F] rounded-full mx-auto" />
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-500/20 flex items-center justify-center shrink-0">
                <CheckCircle2 size={20} className="text-emerald-600" />
              </div>
              <div>
                <p className="text-cobeb-text font-semibold text-base">Marcar como atendido</p>
                <p className="text-slate-500 text-sm mt-1">
                  Descreva o que foi feito para resolver. Fica no histórico em Concluídas.
                </p>
              </div>
            </div>
            <textarea
              value={motivo}
              onChange={e => setMotivo(e.target.value)}
              rows={4}
              autoFocus
              placeholder="O que foi feito para resolver o problema…"
              className="w-full bg-white border border-cobeb-border rounded-2xl px-3 py-2.5 text-cobeb-text text-sm focus:outline-none focus:border-cobeb-blue resize-none"
            />
            {erroAcao && (
              <p className="text-red-500 text-xs font-medium flex items-center gap-1">
                <AlertTriangle size={13} className="shrink-0" /> {erroAcao}
              </p>
            )}
            <div className="flex gap-3">
              <button
                onClick={() => { setModalAtender(null); setMotivo(''); setErroAcao(null) }}
                disabled={atendendo}
                className="flex-1 bg-[#EBF5FF] border border-cobeb-border text-slate-400 font-semibold py-4 rounded-2xl text-sm disabled:opacity-50">
                Cancelar
              </button>
              <button
                onClick={confirmarAtendimento}
                disabled={atendendo || !motivo.trim()}
                className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold py-4 rounded-2xl text-sm transition-colors disabled:opacity-50">
                {atendendo ? 'Salvando…' : 'Concluir'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: confirmar exclusão */}
      {modalExcluir && (
        <div className="fixed inset-0 bg-black/70 z-50 flex items-end">
          <div className="w-full max-w-lg mx-auto bg-white rounded-t-3xl p-6 space-y-5">
            <div className="w-10 h-1 bg-[#1E3A5F] rounded-full mx-auto" />
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-red-500/20 flex items-center justify-center shrink-0">
                <AlertTriangle size={20} className="text-red-400" />
              </div>
              <div>
                <p className="text-cobeb-text font-semibold text-base">Excluir anomalia</p>
                <p className="text-slate-500 text-sm mt-1">
                  Esta anomalia será excluída permanentemente
                  {modalExcluir.fotos?.length > 0 && `, incluindo ${modalExcluir.fotos.length} foto(s) arquivada(s)`}.
                </p>
                <p className="text-red-400 text-xs mt-2 font-medium">Esta ação não pode ser desfeita.</p>
              </div>
            </div>
            <div className="flex gap-3">
              <button
                onClick={() => setModalExcluir(null)}
                className="flex-1 bg-[#EBF5FF] border border-cobeb-border text-slate-400 font-semibold py-4 rounded-2xl text-sm">
                Cancelar
              </button>
              <button
                onClick={confirmarExclusao}
                className="flex-1 bg-red-500 hover:bg-red-600 text-white font-semibold py-4 rounded-2xl text-sm transition-colors">
                Excluir
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Lightbox */}
      {fotoAmpliada && (
        <div
          className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-4"
          onClick={() => setFotoAmpliada(null)}
        >
          <button className="absolute top-4 right-4 text-white/70 hover:text-white transition-colors z-10">
            <X size={24} />
          </button>
          <img
            src={fotoAmpliada}
            alt="Foto anomalia"
            className="max-w-full max-h-full rounded-2xl object-contain"
            onClick={e => e.stopPropagation()}
          />
        </div>
      )}
    </AdminLayout>
  )
}
