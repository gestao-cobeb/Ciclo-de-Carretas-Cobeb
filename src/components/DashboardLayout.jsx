import { useState } from 'react'
import { useNavigate, useLocation, useSearchParams } from 'react-router-dom'
import {
  LogOut, LayoutGrid,
  ChevronLeft, ChevronRight, PanelLeftClose, PanelLeftOpen,
  Warehouse, Truck, TrendingUp, BarChart3,
} from 'lucide-react'
import { useAuth } from '../contexts/AuthContext'
import { SUBABAS } from '../lib/dashboardSubtabs'
import { useKpiTabs, ehCancelamento, ehFuro } from '../lib/useKpiSubtabs'

export default function DashboardLayout({ children }) {
  const { profile, signOut, setModoVisao } = useAuth()
  const navigate  = useNavigate()
  const location  = useLocation()
  const [searchParams] = useSearchParams()
  const [collapsed, setCollapsed] = useState(true)
  const [hidden,    setHidden]    = useState(false)
  const kpiTabs = useKpiTabs()

  // Puxada ganha uma sub-guia por KPI cadastrado, depois das fixas. Os KPIs
  // "Cancelamento" e "Furo de Puxada" são exceção: aparecem dentro da aba Furo,
  // não como guia própria.
  const subsFor = mode => (mode === 'puxada'
    ? [...(SUBABAS.puxada ?? []), ...kpiTabs.filter(t => !ehCancelamento(t.label) && !ehFuro(t.label))]
    : (SUBABAS[mode] ?? []))

  const dashboardItems = [
    { path: '/dashboard',            mode: 'armazem',   icon: Warehouse,  label: 'Armazém'   },
    { path: '/dashboard-puxada',     mode: 'puxada',    icon: Truck,      label: 'Puxada'    },
    { path: '/dashboard-comercial',  mode: 'comercial', icon: TrendingUp, label: 'Comercial' },
    { path: '/dashboard-volume',     mode: 'volume',    icon: BarChart3,  label: 'Volume'    },
  ]

  // guia-mãe ativa e sua sub-guia atual (?sub= ou a primeira da lista)
  const activeItem = dashboardItems.find(i => i.path === location.pathname)
  const activeSubs = subsFor(activeItem?.mode)
  const subAtiva   = searchParams.get('sub') || activeSubs[0]?.id
  // guia com sub-guias força o menu aberto para caber a árvore
  const showExpanded = !collapsed || activeSubs.length > 0

  const pageTitle =
    location.pathname === '/dashboard-puxada'    ? 'Dashboard Puxada'    :
    location.pathname === '/dashboard-comercial' ? 'Dashboard Comercial' :
    location.pathname === '/dashboard-volume'    ? 'Dashboard Volume'    :
    'Dashboard Armazém'

  const handleLogout = async () => {
    await signOut()
    navigate('/login', { replace: true })
  }

  const initial = (profile?.nome ?? 'A').charAt(0).toUpperCase()

  return (
    <div className="h-screen overflow-hidden flex flex-col">

      {/* Header */}
      <header className="shrink-0 bg-cobeb-navy border-b border-blue-800 px-3 py-2 sm:px-5 sm:py-3.5 flex items-center justify-between shadow-md shadow-cobeb-navy/20">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <img
            src={`${import.meta.env.BASE_URL}logos/logo-cobeb-v2.png`}
            alt="COBEB"
            className="h-7 sm:h-11 md:h-14 w-auto object-contain shrink-0"
            style={{ opacity: 0.92 }}
            onError={e => { e.target.style.display = 'none'; e.target.nextSibling.style.display = 'flex' }}
          />
          <div style={{ display: 'none' }}
            className="w-7 h-7 rounded-lg bg-white/20 items-center justify-center shrink-0">
            <span className="text-white text-xs font-black select-none">CB</span>
          </div>
          <div className="min-w-0">
            <p className="text-white text-xs sm:text-sm font-semibold leading-tight truncate">{pageTitle}</p>
            <p className="text-blue-300/60 text-[9px] sm:text-[10px] font-medium tracking-wide uppercase hidden sm:block">
              Ciclo de Carretas
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1">
          <button
            onClick={() => { setModoVisao(null); navigate('/selecionar-modulo') }}
            className="text-cobeb-yellow hover:text-white transition-colors p-1.5 rounded-lg hover:bg-white/10"
            title="Trocar Módulo"
          >
            <LayoutGrid size={18} />
          </button>
          <button
            onClick={handleLogout}
            className="text-blue-300/70 hover:text-white transition-colors p-1.5 rounded-lg hover:bg-white/10"
            title="Sair"
          >
            <LogOut size={18} />
          </button>
        </div>
      </header>

      {/* Body: sidebar + content */}
      <div className="flex flex-1 overflow-hidden relative">

        {/* Sidebar esquerdo */}
        {!hidden && (
          <aside className={`${showExpanded ? 'w-48' : 'w-16'} shrink-0 bg-cobeb-navy border-r border-blue-800 flex flex-col transition-all duration-200`}>

            {/* Itens de navegação */}
            <nav className="flex-1 py-3 flex flex-col gap-0.5 px-2 overflow-y-auto">

              {dashboardItems.map(({ path, mode, icon: Icon, label }) => {
                const active = location.pathname === path
                const subs   = subsFor(mode)
                return (
                  <div key={path}>
                    <button
                      onClick={() => navigate(path)}
                      title={label}
                      className={`w-full flex items-center gap-3 ${showExpanded ? 'pl-4 pr-2' : 'px-2'} py-2.5 rounded-xl transition-colors ${
                        active
                          ? 'bg-white/10 text-cobeb-yellow'
                          : 'text-blue-300/60 hover:text-blue-200 hover:bg-white/10'
                      }`}
                    >
                      <Icon size={20} className="shrink-0" />
                      {showExpanded && (
                        <span className="text-xs font-semibold truncate">{label}</span>
                      )}
                    </button>

                    {/* Sub-guias: só da guia-mãe ativa, com o menu aberto */}
                    {active && showExpanded && subs.length > 0 && (
                      <div className="mt-0.5 mb-1 ml-5 pl-3 border-l border-blue-800/70 flex flex-col gap-0.5">
                        {subs.map(({ id, label: subLabel }) => (
                          <button
                            key={id}
                            onClick={() => navigate(`${path}?sub=${id}`)}
                            title={subLabel}
                            className={`w-full text-left px-2.5 py-1.5 rounded-lg text-[11px] font-semibold truncate transition-colors ${
                              subAtiva === id
                                ? 'bg-cobeb-yellow/15 text-cobeb-yellow'
                                : 'text-blue-300/60 hover:text-blue-200 hover:bg-white/10'
                            }`}
                          >
                            {subLabel}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )
              })}
            </nav>

            {/* Rodapé: expandir/recolher · ocultar · inicial do usuário */}
            <div className="shrink-0 border-t border-blue-800/60 px-2 py-3 flex flex-col items-center gap-2">
              <button
                onClick={() => setCollapsed(c => !c)}
                title={collapsed ? 'Expandir menu' : 'Recolher menu'}
                className="w-full flex items-center justify-center py-1.5 rounded-xl text-blue-300/50 hover:text-blue-200 hover:bg-white/10 transition-colors"
              >
                {collapsed ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
              </button>
              <button
                onClick={() => setHidden(true)}
                title="Ocultar menu"
                className="w-full flex items-center justify-center py-1.5 rounded-xl text-blue-300/50 hover:text-blue-200 hover:bg-white/10 transition-colors"
              >
                <PanelLeftClose size={16} />
              </button>
              <div
                className="w-9 h-9 rounded-xl bg-white/10 border border-cobeb-yellow/30 flex items-center justify-center"
                title={profile?.nome ?? 'Usuário'}
              >
                <span className="text-cobeb-yellow text-sm font-black select-none">{initial}</span>
              </div>
            </div>
          </aside>
        )}

        {/* Botão flutuante para reexibir o sidebar quando oculto */}
        {hidden && (
          <button
            onClick={() => setHidden(false)}
            title="Mostrar menu"
            className="absolute left-0 top-1/2 -translate-y-1/2 z-30 bg-cobeb-navy border border-blue-800 border-l-0 rounded-r-xl px-1.5 py-3 text-cobeb-yellow hover:text-white hover:bg-cobeb-blue transition-colors shadow-lg"
          >
            <PanelLeftOpen size={16} />
          </button>
        )}

        {/* Conteúdo principal */}
        <main className="flex-1 overflow-y-auto bg-[#EBF5FF]">
          {children}
        </main>
      </div>
    </div>
  )
}
