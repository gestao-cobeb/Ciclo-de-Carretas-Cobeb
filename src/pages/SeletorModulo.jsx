import { useState, useEffect } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { LayoutDashboard, BarChart2, Truck, ClipboardList, Shield, Monitor, LogOut, Wifi, Table2, Users, FileSpreadsheet, Forklift, RotateCcw, Activity, Beer, AlertTriangle, PackageSearch, ShoppingCart, CalendarRange } from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { supabase } from '../lib/supabase'

export const MODULOS = [
  {
    key:    'admin',
    rota:   '/pedidos',
    label:  'Administrador',
    desc:   'Pedidos, histórico e relatórios',
    Icon:   LayoutDashboard,
    cor:    'bg-cobeb-navy',
    borda:  'border-cobeb-navy/30',
    texto:  'text-cobeb-navy',
    fundo:  'bg-cobeb-navy/5 hover:bg-cobeb-navy/10',
  },
  {
    key:    'dashboard',
    rota:   '/dashboard',
    label:  'Dashboard',
    desc:   'Análise de armazém e puxada por período',
    Icon:   BarChart2,
    cor:    'bg-indigo-600',
    borda:  'border-indigo-600/30',
    texto:  'text-indigo-700',
    fundo:  'bg-indigo-600/5 hover:bg-indigo-600/10',
  },
  {
    key:    'motorista',
    rota:   '/viagem',
    label:  'Motorista',
    desc:   'Wizard de viagem, etapas e ciclo de carretas',
    Icon:   Truck,
    cor:    'bg-blue-500',
    borda:  'border-blue-500/30',
    texto:  'text-blue-600',
    fundo:  'bg-blue-500/5 hover:bg-blue-500/10',
  },
  {
    key:    'conferente',
    rota:   '/tarefas',
    label:  'Conferente',
    desc:   'Conferência de carga e registro de anomalias',
    Icon:   ClipboardList,
    cor:    'bg-green-600',
    borda:  'border-green-600/30',
    texto:  'text-green-700',
    fundo:  'bg-green-600/5 hover:bg-green-600/10',
  },
  {
    key:    'portaria',
    rota:   '/portaria',
    label:  'Portaria',
    desc:   'Controle de entrada e saída de veículos',
    Icon:   Shield,
    cor:    'bg-cobeb-yellow',
    borda:  'border-cobeb-yellow/40',
    texto:  'text-yellow-700',
    fundo:  'bg-cobeb-yellow/5 hover:bg-cobeb-yellow/10',
  },
  {
    key:    'empilheira',
    rota:   '/estoque',
    label:  'Painel Tempo Real',
    desc:   'Monitoramento de veículos em tempo real',
    Icon:   Monitor,
    cor:    'bg-orange-500',
    borda:  'border-orange-500/30',
    texto:  'text-orange-600',
    fundo:  'bg-orange-500/5 hover:bg-orange-500/10',
  },
  {
    key:    'dados',
    rota:   '/dados',
    label:  'Dados',
    desc:   'Tabelas e consultas de dados operacionais',
    Icon:   Table2,
    cor:    'bg-teal-600',
    borda:  'border-teal-600/30',
    texto:  'text-teal-700',
    fundo:  'bg-teal-600/5 hover:bg-teal-600/10',
  },
  {
    key:    'cadastros',
    rota:   '/cadastros',
    label:  'Cadastros',
    desc:   'Motoristas, carretas, cavalos e usuários',
    Icon:   Users,
    cor:    'bg-slate-600',
    borda:  'border-slate-600/30',
    texto:  'text-slate-700',
    fundo:  'bg-slate-600/5 hover:bg-slate-600/10',
  },
  {
    key:    'importacao',
    rota:   '/importacao',
    label:  'Importação',
    desc:   'Importar BASE e catálogo de produtos Ambev',
    Icon:   FileSpreadsheet,
    cor:    'bg-green-700',
    borda:  'border-green-700/30',
    texto:  'text-green-800',
    fundo:  'bg-green-700/5 hover:bg-green-700/10',
  },
  {
    key:    'operadores',
    rota:   '/operadores',
    label:  'Operadores',
    desc:   'Gestão de operadores e empilhadeiras',
    Icon:   Forklift,
    cor:    'bg-amber-500',
    borda:  'border-amber-500/30',
    texto:  'text-amber-600',
    fundo:  'bg-amber-500/5 hover:bg-amber-500/10',
  },
  {
    key:            'retrabalho',
    rota:           '/retrabalho',
    label:          'Retrabalho',
    desc:           'Paletes encaminhados para retrabalho na blitz de puxada',
    Icon:           RotateCcw,
    cor:            'bg-purple-600',
    borda:          'border-purple-600/30',
    texto:          'text-purple-700',
    fundo:          'bg-purple-600/5 hover:bg-purple-600/10',
    sempreExplicito: true,
  },
  {
    key:   'monitoramento',
    rota:  '/monitoramento',
    label: 'Monitoramento GPS',
    desc:  'Reinicializações e tempo sem sinal por motorista',
    Icon:  Activity,
    cor:   'bg-cyan-600',
    borda: 'border-cyan-600/30',
    texto: 'text-cyan-700',
    fundo: 'bg-cyan-600/5 hover:bg-cyan-600/10',
  },
  {
    key:   'demanda_chopp',
    rota:  '/demanda-chopp',
    label: 'Demanda de Chopp',
    desc:  'Solicitar demanda e comparar com o puxado por semana',
    Icon:  Beer,
    cor:   'bg-yellow-500',
    borda: 'border-yellow-500/30',
    texto: 'text-yellow-700',
    fundo: 'bg-yellow-500/5 hover:bg-yellow-500/10',
  },
  {
    key:   'justificativa_furo',
    rota:  '/justificativa-furo',
    label: 'Justificativa de Furo',
    desc:  'Motivo e observação dos pedidos marcados como furo',
    Icon:  AlertTriangle,
    cor:   'bg-red-600',
    borda: 'border-red-600/30',
    texto: 'text-red-700',
    fundo: 'bg-red-600/5 hover:bg-red-600/10',
  },
  {
    key:   'agente_marcacao',
    rota:  '/agente-marcacao',
    label: 'Agente de Marcação',
    desc:  'Sugestão de puxada e validação',
    Icon:  PackageSearch,
    cor:   'bg-emerald-600',
    borda: 'border-emerald-600/30',
    texto: 'text-emerald-700',
    fundo: 'bg-emerald-600/5 hover:bg-emerald-600/10',
  },
  {
    key:   'solicitacao_comercial',
    rota:  '/solicitacao-comercial',
    label: 'Solicitação Comercial',
    desc:  'Lançar reservas comerciais por código e quantidade',
    Icon:  ShoppingCart,
    cor:   'bg-rose-600',
    borda: 'border-rose-600/30',
    texto: 'text-rose-700',
    fundo: 'bg-rose-600/5 hover:bg-rose-600/10',
  },
  {
    key:   'sazonalidade',
    rota:  '/sazonalidade',
    label: 'Sazonalidade',
    desc:  'Bloqueio, alta e queda por CD e SKU para o motor de puxada',
    Icon:  CalendarRange,
    cor:   'bg-violet-600',
    borda: 'border-violet-600/30',
    texto: 'text-violet-700',
    fundo: 'bg-violet-600/5 hover:bg-violet-600/10',
  },
]

function sinalGPS(lastSeen) {
  if (!lastSeen) return { cor: 'text-slate-400', label: 'Sem sinal GPS' }
  const mins = (Date.now() - new Date(lastSeen)) / 60000
  if (mins <= 5)  return { cor: 'text-green-500',  label: 'GPS ativo' }
  if (mins <= 30) return { cor: 'text-orange-500', label: `${Math.round(mins)}min sem atualizar` }
  return { cor: 'text-red-500', label: `${Math.round(mins)}min sem sinal` }
}

export default function SeletorModulo() {
  const { user, profile, loading, modoVisao, setModoVisao, signOut } = useAuth()
  const navigate = useNavigate()
  const [sinalLastSeen, setSinalLastSeen] = useState(undefined)

  useEffect(() => {
    async function fetchSinal() {
      // Usa o mesmo RPC do painel para garantir que o RLS não bloqueie
      // a leitura para perfis conferente/operador
      const { data } = await supabase.rpc('get_painel_viagens')
      if (!data || data.length === 0) { setSinalLastSeen(null); return }
      const mais_recente = data
        .filter(v => v.motorista_last_seen_at)
        .sort((a, b) => new Date(b.motorista_last_seen_at) - new Date(a.motorista_last_seen_at))[0]
      setSinalLastSeen(mais_recente?.motorista_last_seen_at ?? null)
    }
    fetchSinal()
    const timer = setInterval(fetchSinal, 60000) // reduzido 30s->60s p/ cortar egress/log ingestion
    return () => clearInterval(timer)
  }, [])

  if (loading) {
    return (
      <div className="min-h-screen bg-[#EBF5FF] flex items-center justify-center">
        <div className="w-8 h-8 border-2 border-orange-500 border-t-transparent rounded-full animate-spin" />
      </div>
    )
  }

  const podeAcessar =
    profile?.perfil === 'admin' ||
    profile?.perfil === 'ajudante' ||
    (profile?.perfil === 'empilheira' && profile?.modulos_permitidos?.length > 0) ||
    (profile?.perfil === 'conferente' && profile?.modulos_permitidos?.length > 0)
  if (!user || !podeAcessar) return <Navigate to="/login" replace />

  // Se já tem modo, redireciona
  if (modoVisao) {
    const mod = MODULOS.find(m => m.key === modoVisao)
    return <Navigate to={mod?.rota ?? '/dashboard'} replace />
  }

  // Módulos visíveis: acesso_total vê todos exceto sempreExplicito sem permissão; demais veem apenas os autorizados
  const modulosVisiveis = profile.acesso_total
    ? MODULOS.filter(m => !m.sempreExplicito || profile.modulos_permitidos?.includes(m.key))
    : MODULOS.filter(m => profile.modulos_permitidos?.includes(m.key))

  function entrar(modulo) {
    setModoVisao(modulo.key)
    navigate(modulo.rota, { replace: true })
  }

  return (
    <div className="min-h-screen bg-[#EBF5FF]">

      {/* Header */}
      <header className="sticky top-0 z-40 bg-cobeb-navy px-3 py-3 sm:px-5 sm:py-4 flex items-center justify-between shadow-md shadow-cobeb-navy/20">
        <img
          src={`${import.meta.env.BASE_URL}logos/logo-cobeb-v2.png`}
          alt="COBEB Distribuidora"
          className="h-7 sm:h-9 md:h-10 w-auto object-contain"
          style={{ opacity: 0.92 }}
        />
        <button
          onClick={signOut}
          className="flex items-center gap-2 text-blue-300/70 hover:text-white text-xs transition-colors p-1.5 rounded-lg hover:bg-white/10"
        >
          <LogOut size={16} />
          <span className="hidden sm:inline">Sair</span>
        </button>
      </header>

      {/* Body */}
      <main className="flex flex-col items-center justify-start px-5 pt-8 pb-10">
        <div className="w-full max-w-sm">

          {/* Saudação */}
          <div className="mb-8 text-center">
            <div className="w-14 h-14 rounded-2xl bg-cobeb-navy flex items-center justify-center mx-auto mb-3 shadow-lg shadow-cobeb-navy/30">
              <span className="text-cobeb-yellow text-xl font-black">
                {(profile.nome ?? 'A').charAt(0).toUpperCase()}
              </span>
            </div>
            <p className="text-cobeb-text font-bold text-base">
              {profile.nome ?? 'Administrador'}
            </p>
            <p className="text-slate-500 text-sm mt-0.5">Selecione o módulo de acesso</p>
          </div>

          {/* Sem módulos autorizados */}
          {modulosVisiveis.length === 0 && (
            <div className="bg-white border border-cobeb-border rounded-2xl p-6 text-center">
              <div className="w-12 h-12 rounded-xl bg-slate-100 flex items-center justify-center mx-auto mb-3">
                <Shield size={22} className="text-slate-400" />
              </div>
              <p className="text-cobeb-text font-semibold text-sm">Nenhum módulo disponível</p>
              <p className="text-slate-500 text-xs mt-1 leading-relaxed">
                Contate o administrador para liberar o acesso aos módulos.
              </p>
            </div>
          )}

          {/* Cards de módulo */}
          {modulosVisiveis.length > 0 && (
            <div className="grid grid-cols-2 gap-3">
              {modulosVisiveis.map(mod => {
                const { Icon } = mod
                const isRealtime = mod.key === 'empilheira'
                const sinal = isRealtime && sinalLastSeen !== undefined ? sinalGPS(sinalLastSeen) : null
                return (
                  <button
                    key={mod.key}
                    onClick={() => entrar(mod)}
                    className={`${mod.fundo} border ${mod.borda} rounded-2xl p-4 text-left flex flex-col gap-3 transition-all active:scale-95`}
                  >
                    <div className={`w-10 h-10 rounded-xl ${mod.cor} flex items-center justify-center shadow-sm`}>
                      <Icon size={20} className="text-white" />
                    </div>
                    <div>
                      <p className={`text-sm font-bold ${mod.texto}`}>{mod.label}</p>
                      <p className="text-slate-500 text-[10px] leading-snug mt-0.5">{mod.desc}</p>
                    </div>
                    {isRealtime && sinal && (
                      <div className="flex items-center gap-1.5 border-t border-orange-500/20 pt-2 -mt-1">
                        <Wifi size={12} className={sinal.cor} />
                        <span className={`text-[10px] font-semibold ${sinal.cor}`}>{sinal.label}</span>
                      </div>
                    )}
                  </button>
                )
              })}
            </div>
          )}
        </div>
      </main>
    </div>
  )
}
