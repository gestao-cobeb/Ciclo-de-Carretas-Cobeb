import { useState, useEffect } from 'react'
import { supabase } from './supabase'

// Prefixo do id das sub-guias dinâmicas (uma por KPI). Prefixar evita colisão
// com as sub-guias fixas de Puxada (estoque/furo/planejamento/frota).
export const KPI_TAB_PREFIX = 'kpi:'

// O KPI "Cancelamento" não vira sub-guia própria: o gráfico dele é embutido no
// fim da aba "Furo e Cancelamento". Identifica pelo nome.
export function ehCancelamento(label) {
  return String(label ?? '').trim().toLowerCase().includes('cancelamento')
}

// Sub-guias dinâmicas do Dashboard Puxada: uma por KPI ativo cadastrado no
// módulo KPIs de Puxada. Usado tanto pelo menu (DashboardLayout) quanto pelo
// conteúdo (Dashboard.jsx), para a lista bater nos dois lados.
export function useKpiTabs() {
  const [tabs, setTabs] = useState([])
  useEffect(() => {
    let vivo = true
    supabase.from('kpis_puxada')
      .select('id, nome, ordem')
      .eq('ativo', true)
      .order('ordem').order('nome')
      .then(({ data }) => {
        if (vivo) setTabs((data ?? []).map(k => ({ id: `${KPI_TAB_PREFIX}${k.id}`, label: k.nome })))
      })
    return () => { vivo = false }
  }, [])
  return tabs
}
