import { Routes, Route, Navigate } from 'react-router-dom'
import { AuthProvider, useAuth } from './contexts/AuthContext'
import ProtectedRoute from './components/ProtectedRoute'
import ErrorBoundary from './components/ErrorBoundary'
import GateAtualizacao from './components/GateAtualizacao'
import Login from './pages/Login'
import Dashboard from './pages/Dashboard'
import DashboardComercial from './pages/DashboardComercial'
import DashboardVolume from './pages/DashboardVolume'
import Cadastros from './pages/Cadastros'
import Pedidos from './pages/Pedidos'
import Viagem from './pages/Viagem'
import Tarefas from './pages/Tarefas'
import Anomalias from './pages/Anomalias'
import Historico from './pages/Historico'
import CheckRecebimento from './pages/CheckRecebimento'
import PortariaPage from './pages/PortariaPage'
import Importacao from './pages/Importacao'
import PortariaAdmin from './pages/PortariaAdmin'
import SeletorModulo from './pages/SeletorModulo'
import EstoqueRealtime from './pages/EstoqueRealtime'
import AdminLayout from './components/AdminLayout'
import Dados from './pages/Dados'
import OperadoresPage from './pages/OperadoresPage'
import Retrabalho from './pages/Retrabalho'
import Monitoramento from './pages/Monitoramento'
import DemandaChopp from './pages/DemandaChopp'
import JustificativaFuro from './pages/JustificativaFuro'
import AgenteMarcacao from './pages/AgenteMarcacao'
import SolicitacaoComercial from './pages/SolicitacaoComercial'
import Sazonalidade from './pages/Sazonalidade'

// Perfis que têm acesso a qualquer guia do dashboard — adicione aqui para garantir
// que novas guias fiquem acessíveis sem mudança adicional nas rotas.
const ROLES_DASHBOARD = ['admin', 'ajudante']

const PERFIL_ROTA = {
  admin:      '/dashboard',
  motorista:  '/viagem',
  conferente: '/tarefas',
  portaria:   '/portaria',
  empilheira: '/estoque',
}

const MODO_ROTA = {
  admin:      '/pedidos',
  dashboard:  '/dashboard',
  motorista:  '/viagem',
  conferente: '/tarefas',
  portaria:   '/portaria',
  empilheira: '/estoque',
  dados:       '/dados',
  cadastros:   '/cadastros',
  importacao:  '/importacao',
  operadores:  '/operadores',
  retrabalho:    '/retrabalho',
  monitoramento: '/monitoramento',
  demanda_chopp: '/demanda-chopp',
  justificativa_furo: '/justificativa-furo',
  agente_marcacao: '/agente-marcacao',
  solicitacao_comercial: '/solicitacao-comercial',
  sazonalidade: '/sazonalidade',
}

function Spinner() {
  return (
    <div className="min-h-screen bg-[#EBF5FF] flex items-center justify-center">
      <div className="w-8 h-8 border-2 border-orange-500 border-t-transparent rounded-full animate-spin" />
    </div>
  )
}

function AppRoutes() {
  const { user, profile, loading, modoVisao } = useAuth()

  if (loading) return <Spinner />

  let home = '/login'
  if (profile) {
    const usaSelector =
      profile.perfil === 'admin' ||
      profile.perfil === 'ajudante' ||
      (profile.perfil === 'empilheira' && profile.modulos_permitidos?.length > 0) ||
      (profile.perfil === 'conferente' && profile.modulos_permitidos?.length > 0)
    if (usaSelector) {
      home = modoVisao ? (MODO_ROTA[modoVisao] ?? '/selecionar-modulo') : '/selecionar-modulo'
    } else {
      home = PERFIL_ROTA[profile.perfil] ?? '/login'
    }
  }

  return (
    <Routes>
      <Route
        path="/login"
        element={user && profile ? <Navigate to={home} replace /> : <Login />}
      />

      {/* Seletor de módulo — exclusivo para admin total, sem ProtectedRoute padrão */}
      <Route path="/selecionar-modulo" element={<SeletorModulo />} />

      <Route path="/dashboard"
        element={<ProtectedRoute allowedRoles={ROLES_DASHBOARD}><Dashboard /></ProtectedRoute>}
      />
      <Route path="/dashboard-puxada"
        element={<ProtectedRoute allowedRoles={ROLES_DASHBOARD}><Dashboard mode="puxada" /></ProtectedRoute>}
      />
      <Route path="/dashboard-comercial"
        element={<ProtectedRoute allowedRoles={ROLES_DASHBOARD}><DashboardComercial /></ProtectedRoute>}
      />
      <Route path="/dashboard-volume"
        element={<ProtectedRoute allowedRoles={ROLES_DASHBOARD}><DashboardVolume /></ProtectedRoute>}
      />
      <Route path="/pedidos"
        element={<ProtectedRoute allowedRoles={['admin']}><Pedidos /></ProtectedRoute>}
      />
      <Route path="/cadastros"
        element={<ProtectedRoute allowedRoles={['admin']} requireAdminTotal><Cadastros /></ProtectedRoute>}
      />
      <Route path="/viagem"
        element={<ProtectedRoute allowedRoles={['motorista']}><Viagem /></ProtectedRoute>}
      />
      <Route path="/tarefas"
        element={<ProtectedRoute allowedRoles={['conferente']}><Tarefas /></ProtectedRoute>}
      />
      <Route path="/anomalias"
        element={<ProtectedRoute allowedRoles={['admin']}><Anomalias /></ProtectedRoute>}
      />
      <Route path="/historico"
        element={<ProtectedRoute allowedRoles={['admin']}><Historico /></ProtectedRoute>}
      />
      <Route path="/check-recebimento"
        element={<ProtectedRoute allowedRoles={['admin']}><CheckRecebimento /></ProtectedRoute>}
      />
      <Route path="/portaria"
        element={<ProtectedRoute allowedRoles={['portaria']}><PortariaPage /></ProtectedRoute>}
      />
      <Route path="/importacao"
        element={<ProtectedRoute allowedRoles={['admin']}><Importacao /></ProtectedRoute>}
      />
      <Route path="/portaria-admin"
        element={<ProtectedRoute allowedRoles={['admin']}><PortariaAdmin /></ProtectedRoute>}
      />
      <Route path="/estoque"
        element={<ProtectedRoute allowedRoles={['empilheira']}><EstoqueRealtime /></ProtectedRoute>}
      />
      <Route path="/painel-realtime"
        element={<ProtectedRoute allowedRoles={['admin']}><AdminLayout title="Painel Tempo Real"><EstoqueRealtime adminMode /></AdminLayout></ProtectedRoute>}
      />
      <Route path="/dados"
        element={<ProtectedRoute allowedRoles={['admin']}><Dados /></ProtectedRoute>}
      />
      <Route path="/operadores"
        element={<ProtectedRoute allowedRoles={['admin']}><OperadoresPage /></ProtectedRoute>}
      />
      <Route path="/retrabalho"
        element={<ProtectedRoute allowedRoles={['admin', 'empilheira', 'ajudante']}><Retrabalho /></ProtectedRoute>}
      />
      <Route path="/monitoramento"
        element={<ProtectedRoute allowedRoles={['admin']} requireAdminTotal><Monitoramento /></ProtectedRoute>}
      />
      <Route path="/demanda-chopp"
        element={<ProtectedRoute allowedRoles={['admin']}><DemandaChopp /></ProtectedRoute>}
      />
      <Route path="/justificativa-furo"
        element={<ProtectedRoute allowedRoles={['admin']}><JustificativaFuro /></ProtectedRoute>}
      />
      <Route path="/agente-marcacao"
        element={<ProtectedRoute allowedRoles={['admin']}><AgenteMarcacao /></ProtectedRoute>}
      />
      <Route path="/solicitacao-comercial"
        element={<ProtectedRoute allowedRoles={['admin']}><SolicitacaoComercial /></ProtectedRoute>}
      />
      <Route path="/sazonalidade"
        element={<ProtectedRoute allowedRoles={['admin']}><Sazonalidade /></ProtectedRoute>}
      />

      <Route path="/"  element={<Navigate to={home} replace />} />
      <Route path="*"  element={<Navigate to={home} replace />} />
    </Routes>
  )
}

export default function App() {
  return (
    <ErrorBoundary>
      <GateAtualizacao>
        <AuthProvider>
          <AppRoutes />
        </AuthProvider>
      </GateAtualizacao>
    </ErrorBoundary>
  )
}
