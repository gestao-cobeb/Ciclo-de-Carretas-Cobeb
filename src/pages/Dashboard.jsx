import { useState, useEffect, useMemo } from 'react'
import {
  ComposedChart, BarChart, Bar, LineChart, Line,
  XAxis, YAxis, CartesianGrid, Tooltip,
  ReferenceLine, ResponsiveContainer, LabelList,
  PieChart, Pie, Cell,
} from 'recharts'
import { X, SlidersHorizontal, ChevronLeft, ChevronRight } from 'lucide-react'
import { useSearchParams } from 'react-router-dom'
import DashboardLayout from '../components/DashboardLayout'
import GraficosAgenteMarcacao from '../components/GraficosAgenteMarcacao'
import { supabase } from '../lib/supabase'
import { fetchInChunks } from '../lib/dbChunk'
import { SUBABAS } from '../lib/dashboardSubtabs'
import { useKpiTabs, KPI_TAB_PREFIX, ehCancelamento, ehFuro } from '../lib/useKpiSubtabs'
import PaginaKpi from '../components/PaginaKpi'

// ── Helpers ───────────────────────────────────────────────────────────────────

function countWeekdayOccurrences(start, end) {
  const counts = Array(7).fill(0)
  if (!start || !end) return counts.fill(1)
  const d = new Date(start)
  const fim = new Date(end)
  while (d <= fim) { counts[(d.getDay() + 6) % 7]++; d.setDate(d.getDate() + 1) }
  return counts
}

// Conta dias não-domingo em um mês
function diasSemDomingoNoMes(year, month) {
  let count = 0
  const ultimo = new Date(year, month + 1, 0).getDate()
  for (let d = 1; d <= ultimo; d++) {
    if (new Date(year, month, d).getDay() !== 0) count++
  }
  return count
}

// Conta dias não-domingo em um ano
function diasSemDomingoNoAno(year) {
  let count = 0
  const d = new Date(year, 0, 1)
  while (d.getFullYear() === year) { if (d.getDay() !== 0) count++; d.setDate(d.getDate() + 1) }
  return count
}

function calcPlanejaVsReal(rows, n, agrupamento, dataInicio, dataFim, pedPorDia = {}, realizadoViagensPorDia = {}) {
  if (agrupamento === 'dia') {
    const map = {}
    rows.forEach(v => {
      const iso = v.dt_saida_revenda?.slice(0, 10)
      if (!iso) return
      map[iso] = (map[iso] || 0) + 1
    })
    Object.entries(realizadoViagensPorDia).forEach(([iso, count]) => {
      map[iso] = (map[iso] || 0) + count
    })
    return Object.entries(map)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([iso, real]) => {
        const [y, mm, dd] = iso.split('-').map(Number)
        const isDom = new Date(y, mm - 1, dd).getDay() === 0
        const pallets = pedPorDia[iso] || 0
        return {
          day: `${String(dd).padStart(2,'0')}/${String(mm).padStart(2,'0')}`,
          real,
          planejado: isDom ? 0 : n,
          programado: pallets > 0 ? Math.ceil(pallets / 28) : null,
        }
      })
  }

  if (agrupamento === 'semana') {
    const totals = Array(7).fill(0)
    rows.forEach(v => {
      const date = v.dt_saida_revenda
      if (!date) return
      totals[(new Date(date).getDay() + 6) % 7]++
    })
    Object.entries(realizadoViagensPorDia).forEach(([iso, count]) => {
      totals[(new Date(iso).getDay() + 6) % 7] += count
    })
    const occ = countWeekdayOccurrences(dataInicio, dataFim)
    const pedByDow = Array(7).fill(0)
    Object.entries(pedPorDia).forEach(([iso, pallets]) => {
      pedByDow[(new Date(iso).getDay() + 6) % 7] += pallets
    })
    // LABEL_SEMANA[6] = 'Dom' — planejado 0 para domingo
    return LABEL_SEMANA.map((label, i) => ({
      day: label,
      real: occ[i] ? Math.round(totals[i] / occ[i]) : 0,
      planejado: i === 6 ? 0 : n,
      programado: (occ[i] && pedByDow[i]) ? Math.ceil(pedByDow[i] / occ[i] / 28) : null,
    }))
  }

  if (agrupamento === 'mes') {
    const year = dataInicio ? parseInt(dataInicio.split('-')[0]) : new Date().getFullYear()
    const map = {}
    rows.forEach(v => {
      const date = v.dt_saida_revenda
      if (!date) return
      const d = new Date(date)
      if (d.getFullYear() === year) map[d.getMonth()] = (map[d.getMonth()] || 0) + 1
    })
    Object.entries(realizadoViagensPorDia).forEach(([iso, count]) => {
      const d = new Date(iso)
      if (d.getFullYear() === year) map[d.getMonth()] = (map[d.getMonth()] || 0) + count
    })
    const pedByMonth = {}
    Object.entries(pedPorDia).forEach(([iso, pallets]) => {
      const d = new Date(iso)
      if (d.getFullYear() === year) pedByMonth[d.getMonth()] = (pedByMonth[d.getMonth()] || 0) + pallets
    })
    return LABEL_MES.map((label, i) => ({
      day: label,
      real: map[i] ?? null,
      planejado: n * diasSemDomingoNoMes(year, i),
      programado: pedByMonth[i] ? Math.ceil(pedByMonth[i] / 28) : null,
    }))
  }

  if (agrupamento === 'ano') {
    const map = {}
    rows.forEach(v => {
      const date = v.dt_saida_revenda
      if (!date) return
      const y = String(new Date(date).getFullYear())
      map[y] = (map[y] || 0) + 1
    })
    Object.entries(realizadoViagensPorDia).forEach(([iso, count]) => {
      const y = iso.slice(0, 4)
      map[y] = (map[y] || 0) + count
    })
    const pedByYear = {}
    Object.entries(pedPorDia).forEach(([iso, pallets]) => {
      const y = iso.slice(0, 4)
      pedByYear[y] = (pedByYear[y] || 0) + pallets
    })
    return Object.entries(map)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([year, real]) => ({
        day: year,
        real,
        planejado: n * diasSemDomingoNoAno(parseInt(year)),
        programado: pedByYear[year] ? Math.ceil(pedByYear[year] / 28) : null,
      }))
  }

  return []
}

// % de furo por período: HL furado ÷ HL de todos os pedidos (não-cancelados) do período.
// Segue o mesmo agrupamento/rótulo do Planejado vs Real. NÃO usa turno/frota/cavalo —
// a guia de justificativa de furo não tem essa informação.
function calcFuroPct(peds, catMap, agrupamento, filtroUnidade, fabCodigo) {
  const hlOf = p => {
    const cat = catMap[p.cod_produto]
    if (!cat) return 0
    return (Number(p.qtde_pallets) || 0) * (cat.caixas_pallet || 0) * (cat.nr_fator_conversao || 0)
  }
  // iso (AAAA-MM-DD) -> { furo, total }
  const byDay = {}
  peds.forEach(p => {
    if (filtroUnidade && p.unidade_id !== filtroUnidade) return
    if (fabCodigo && p.codigo_fabrica !== fabCodigo) return
    const iso = p.data_puxada?.slice(0, 10)
    if (!iso) return
    const hl = hlOf(p)
    if (hl <= 0) return
    if (!byDay[iso]) byDay[iso] = { furo: 0, total: 0 }
    byDay[iso].total += hl
    if (p.status === 'furo') byDay[iso].furo += hl
  })

  const pack = (furo, total) => ({
    furoHL:  furo,
    totalHL: total,
    pct:     total > 0 ? (furo / total) * 100 : null,
  })

  if (agrupamento === 'dia') {
    return Object.entries(byDay)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([iso, { furo, total }]) => {
        const [, mm, dd] = iso.split('-')
        return { day: `${dd}/${mm}`, ...pack(furo, total) }
      })
  }
  if (agrupamento === 'semana') {
    const acc = Array.from({ length: 7 }, () => ({ furo: 0, total: 0 }))
    Object.entries(byDay).forEach(([iso, { furo, total }]) => {
      const i = (new Date(iso).getDay() + 6) % 7
      acc[i].furo += furo; acc[i].total += total
    })
    return LABEL_SEMANA.map((label, i) => ({ day: label, ...pack(acc[i].furo, acc[i].total) }))
  }
  if (agrupamento === 'mes') {
    const acc = {}
    Object.entries(byDay).forEach(([iso, { furo, total }]) => {
      const m = new Date(iso).getMonth()
      if (!acc[m]) acc[m] = { furo: 0, total: 0 }
      acc[m].furo += furo; acc[m].total += total
    })
    return LABEL_MES.map((label, i) => ({ day: label, ...pack(acc[i]?.furo || 0, acc[i]?.total || 0) }))
  }
  // ano
  const acc = {}
  Object.entries(byDay).forEach(([iso, { furo, total }]) => {
    const y = iso.slice(0, 4)
    if (!acc[y]) acc[y] = { furo: 0, total: 0 }
    acc[y].furo += furo; acc[y].total += total
  })
  return Object.entries(acc)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([y, { furo, total }]) => ({ day: y, ...pack(furo, total) }))
}

function getRowsForPeriod(rows, agrupamento, day) {
  if (agrupamento === 'dia') {
    const [dd, mm] = day.split('/')
    return rows.filter(v => {
      const iso = v.dt_saida_revenda?.slice(0, 10)
      if (!iso) return false
      const [, m, d] = iso.split('-')
      return d === dd && m === mm
    })
  }
  if (agrupamento === 'semana') {
    const idx = LABEL_SEMANA.indexOf(day)
    return rows.filter(v => {
      if (!v.dt_saida_revenda) return false
      return (new Date(v.dt_saida_revenda).getDay() + 6) % 7 === idx
    })
  }
  if (agrupamento === 'mes') {
    const idx = LABEL_MES.indexOf(day)
    return rows.filter(v => {
      if (!v.dt_saida_revenda) return false
      return new Date(v.dt_saida_revenda).getMonth() === idx
    })
  }
  if (agrupamento === 'ano') {
    return rows.filter(v => {
      if (!v.dt_saida_revenda) return false
      return String(new Date(v.dt_saida_revenda).getFullYear()) === day
    })
  }
  return []
}

function diffMin(start, end) {
  if (!start || !end) return null
  const ms = new Date(end) - new Date(start)
  return ms > 0 ? ms / 60000 : null
}

function minutesToHHMM(min) {
  if (min == null || isNaN(min)) return '—'
  const h = Math.floor(min / 60)
  const m = Math.floor(min % 60)
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

function groupByDay(rows, metricFn) {
  const map = {}
  rows.forEach(v => {
    const val = metricFn(v)
    if (val == null) return
    const isoDay = v.dt_saida_revenda?.slice(0, 10)
    if (!isoDay) return
    if (!map[isoDay]) map[isoDay] = { sum: 0, count: 0 }
    map[isoDay].sum += val
    map[isoDay].count++
  })
  return Object.entries(map)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([isoDay, { sum, count }]) => {
      const [, mm, dd] = isoDay.split('-')
      return { day: `${dd}/${mm}`, value: Math.round(sum / count), count }
    })
}

const LABEL_MES = ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez']

function groupByMonth(rows, metricFn) {
  const map = {}
  rows.forEach(v => {
    const val = metricFn(v)
    if (val == null) return
    const date = v.dt_saida_revenda
    if (!date) return
    const month = new Date(date).getMonth()
    if (!map[month]) map[month] = { sum: 0, count: 0 }
    map[month].sum += val
    map[month].count++
  })
  return LABEL_MES.map((label, i) => ({
    day:   label,
    value: map[i] ? Math.round(map[i].sum / map[i].count) : null,
    count: map[i]?.count ?? 0,
  }))
}

const LABEL_SEMANA = ['Seg','Ter','Qua','Qui','Sex','Sáb','Dom']

function groupByWeek(rows, metricFn) {
  const map = {}
  rows.forEach(v => {
    const val = metricFn(v)
    if (val == null) return
    const date = v.dt_saida_revenda
    if (!date) return
    const dow = (new Date(date).getDay() + 6) % 7 // 0=Seg … 6=Dom
    if (!map[dow]) map[dow] = { sum: 0, count: 0 }
    map[dow].sum += val
    map[dow].count++
  })
  return LABEL_SEMANA.map((label, i) => ({
    day:   label,
    value: map[i] ? Math.round(map[i].sum / map[i].count) : null,
    count: map[i]?.count ?? 0,
  }))
}

function groupByYear(rows, metricFn) {
  const map = {}
  rows.forEach(v => {
    const val = metricFn(v)
    if (val == null) return
    const date = v.dt_saida_revenda
    if (!date) return
    const year = String(new Date(date).getFullYear())
    if (!map[year]) map[year] = { sum: 0, count: 0 }
    map[year].sum += val
    map[year].count++
  })
  return Object.entries(map)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([year, { sum, count }]) => ({
      day: year, value: Math.round(sum / count), count,
    }))
}

function groupRows(rows, metricFn, agrupamento) {
  if (agrupamento === 'ano')    return groupByYear(rows, metricFn)
  if (agrupamento === 'mes')    return groupByMonth(rows, metricFn)
  if (agrupamento === 'semana') return groupByWeek(rows, metricFn)
  return groupByDay(rows, metricFn)
}

const SLOTS = [
  '00–02','02–04','04–06','06–08','08–10','10–12',
  '12–14','14–16','16–18','18–20','20–22','22–24',
]

function groupBySlot(rows) {
  const counts = Array(12).fill(0)
  rows.forEach(v => {
    if (!v.dt_chegada_revenda) return
    const h = new Date(v.dt_chegada_revenda).getHours()
    counts[Math.floor(h / 2)]++
  })
  return SLOTS.map((slot, i) => ({ slot, count: counts[i] }))
}

function calcAvg(data) {
  const valid = data.filter(d => d.value != null)
  if (!valid.length) return null
  return Math.round(valid.reduce((s, d) => s + d.value, 0) / valid.length)
}

function resolverTurno(dt, turnos) {
  if (!dt || !turnos.length) return '—'
  const d    = new Date(dt)
  const hora = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  for (const t of turnos) {
    const ini = t.hora_inicio.slice(0, 5)
    const fim = t.hora_fim.slice(0, 5)
    const match = ini < fim
      ? hora >= ini && hora < fim
      : hora >= ini || hora < fim
    if (match) return `Turno ${t.nome}`
  }
  return '—'
}

// ── Componentes de gráfico ────────────────────────────────────────────────────

function renderBarLabel({ x, y, width, value }) {
  if (!value) return null
  return (
    <text x={x + width / 2} y={y - 5}
      textAnchor="middle" fontSize={10} fontWeight={600} fill="#1E3A6E">
      {minutesToHHMM(value)}
    </text>
  )
}

function ChartTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null
  return (
    <div style={{
      background: '#fff', border: '1px solid #BFDBFE',
      borderRadius: 12, padding: '10px 14px', fontSize: 12, boxShadow: '0 4px 12px rgba(0,0,0,.08)',
    }}>
      <p style={{ fontWeight: 600, color: '#1E3A6E', marginBottom: 4 }}>{label}</p>
      <p style={{ color: '#003DA5', fontWeight: 700 }}>{minutesToHHMM(payload[0].value)}</p>
      <p style={{ color: '#94A3B8', marginTop: 2 }}>
        {payload[0].payload.count} viagem{payload[0].payload.count !== 1 ? 's' : ''}
      </p>
    </div>
  )
}

function renderCountLabel({ x, y, width, value }) {
  if (!value) return null
  return (
    <text x={x + width / 2} y={y - 5}
      textAnchor="middle" fontSize={10} fontWeight={600} fill="#1E3A6E">
      {value}
    </text>
  )
}

function renderLineLabelPlan({ x, y, value }) {
  if (!value) return null
  return (
    <text x={x} y={y - 8} textAnchor="middle" fontSize={10} fontWeight={600} fill="#003DA5">
      {value}
    </text>
  )
}

function TooltipHistograma({ active, payload, label }) {
  if (!active || !payload?.length) return null
  return (
    <div style={{
      background: '#fff', border: '1px solid #BFDBFE',
      borderRadius: 12, padding: '10px 14px', fontSize: 12, boxShadow: '0 4px 12px rgba(0,0,0,.08)',
    }}>
      <p style={{ fontWeight: 600, color: '#1E3A6E', marginBottom: 4 }}>{label}h</p>
      <p style={{ color: '#0D9488', fontWeight: 700 }}>{payload[0].value} chegada{payload[0].value !== 1 ? 's' : ''}</p>
    </div>
  )
}

function GraficoHistograma({ data, filtros }) {
  const total  = data.reduce((s, d) => s + d.count, 0)
  const avg    = total ? Math.round(total / data.length) : null
  const semDados = !total

  return (
    <div className="bg-white rounded-2xl border border-cobeb-border shadow-sm p-4">
      <div className="flex items-center justify-between gap-3 mb-4">
        <h2 className="text-cobeb-text font-semibold text-sm">
          Histograma de Chegada — Distribuição por Islote de 2h
        </h2>
        {avg != null && (
          <span className="shrink-0 text-xs font-semibold text-cobeb-navy bg-cobeb-sky border border-cobeb-border rounded-lg px-2.5 py-1">
            Média: {avg} / islote
          </span>
        )}
      </div>
      <FiltrosTags filtros={filtros} />

      {semDados ? (
        <div className="flex items-center justify-center h-52 text-slate-400 text-sm">
          Sem dados para o período
        </div>
      ) : (
        <ResponsiveContainer width="100%" height={280}>
          <LineChart data={data} margin={{ top: 20, right: 12, left: 4, bottom: 32 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#BFDBFE" vertical={false} />
            <XAxis
              dataKey="slot"
              tick={{ fontSize: 10, fill: '#94A3B8' }}
              tickLine={false}
              axisLine={{ stroke: '#BFDBFE' }}
              angle={-35}
              textAnchor="end"
              interval={0}
            />
            <YAxis
              allowDecimals={false}
              tick={{ fontSize: 10, fill: '#94A3B8' }}
              tickLine={false}
              axisLine={false}
              width={32}
            />
            <Tooltip content={<TooltipHistograma />} />
            {avg != null && (
              <ReferenceLine
                y={avg}
                stroke="#EF4444"
                strokeDasharray="5 3"
                strokeWidth={1.5}
                label={{
                  value: `⌀ ${avg}`,
                  position: 'insideTopRight',
                  fontSize: 10,
                  fill: '#EF4444',
                  fontWeight: 600,
                }}
              />
            )}
            <Line
              type="monotone"
              dataKey="count"
              stroke="#0D9488"
              strokeWidth={2}
              dot={{ r: 4, fill: '#0D9488', strokeWidth: 0 }}
              activeDot={{ r: 6 }}
            >
              <LabelList dataKey="count" content={renderCountLabel} />
            </Line>
          </LineChart>
        </ResponsiveContainer>
      )}
    </div>
  )
}

function FiltrosTags({ filtros }) {
  if (!filtros?.length) return null
  return (
    <div className="flex flex-wrap gap-1 mb-3 -mt-1">
      {filtros.map((tag, i) => (
        <span key={i}
          className="text-[10px] bg-cobeb-sky text-cobeb-navy border border-cobeb-border rounded-full px-2 py-0.5 font-medium">
          {tag}
        </span>
      ))}
    </div>
  )
}

// ── Gráficos de Furo de Puxada ───────────────────────────────────────────────
// Paleta: furo = vermelho (#EF4444), responsabilidade Fábrica = vermelho / Revenda
// = âmbar (#F59E0B) — espelha o RESP_FURO da tela Justificativa de Furo. "Sem
// justificativa" = slate (#94A3B8). Linha de referência da média em navy.

const fmtHl1  = n => Number(n || 0).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const fmtHl0  = n => Number(n || 0).toLocaleString('pt-BR', { maximumFractionDigits: 0 })
const fmtPct1 = n => (n == null ? '—' : `${Number(n).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`)

const furoTooltipStyle = {
  background: '#fff', border: '1px solid #BFDBFE',
  borderRadius: 12, padding: '10px 14px', fontSize: 12, boxShadow: '0 4px 12px rgba(0,0,0,.08)',
}

function renderPctLabel({ x, y, width, value }) {
  if (value == null) return null
  return (
    <text x={x + width / 2} y={y - 5}
      textAnchor="middle" fontSize={10} fontWeight={600} fill="#B91C1C">
      {fmtPct1(value)}
    </text>
  )
}

function renderHlLabelH({ x, y, width, height, value }) {
  if (!value) return null
  return (
    <text x={x + width + 6} y={y + height / 2 + 3}
      fontSize={10} fontWeight={600} fill="#1E3A6E">
      {fmtHl0(value)}
    </text>
  )
}

function FuroPctTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null
  const p = payload[0].payload
  return (
    <div style={furoTooltipStyle}>
      <p style={{ fontWeight: 600, color: '#1E3A6E', marginBottom: 4 }}>{label}</p>
      <p style={{ color: '#EF4444', fontWeight: 700 }}>{fmtPct1(p.pct)} de furo</p>
      <p style={{ color: '#94A3B8', marginTop: 2 }}>{fmtHl1(p.furoHL)} hl furado · {fmtHl1(p.totalHL)} hl pedido</p>
    </div>
  )
}

function MotivoTooltip({ active, payload }) {
  if (!active || !payload?.length) return null
  const p = payload[0].payload
  return (
    <div style={furoTooltipStyle}>
      <p style={{ fontWeight: 600, color: '#1E3A6E', marginBottom: 2 }}>{p.motivo}</p>
      <p style={{ color: p.cor, fontWeight: 700 }}>{fmtHl1(p.hl)} hl</p>
    </div>
  )
}

function RespTooltip({ active, payload, total }) {
  if (!active || !payload?.length) return null
  const p = payload[0].payload
  const pct = total > 0 ? (p.hl / total) * 100 : 0
  return (
    <div style={furoTooltipStyle}>
      <p style={{ fontWeight: 600, color: '#1E3A6E', marginBottom: 2 }}>{p.name}</p>
      <p style={{ color: p.color, fontWeight: 700 }}>{fmtPct1(pct)}</p>
      <p style={{ color: '#94A3B8', marginTop: 2 }}>{fmtHl1(p.hl)} hl</p>
    </div>
  )
}

function GraficoFuroPct({ data, filtros, lbl }) {
  const totFuro = data.reduce((s, d) => s + (d.furoHL || 0), 0)
  const totAll  = data.reduce((s, d) => s + (d.totalHL || 0), 0)
  const overall = totAll > 0 ? (totFuro / totAll) * 100 : null
  const semDados = totAll === 0

  return (
    <div className="bg-white rounded-2xl border border-cobeb-border shadow-sm p-4">
      <div className="flex items-center justify-between gap-3 mb-4">
        <h2 className="text-cobeb-text font-semibold text-sm">
          % de Furo de Puxada {lbl} — Volume Furado ÷ Volume Pedido (hl)
        </h2>
        {overall != null && (
          <span className="shrink-0 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg px-2.5 py-1">
            Furo: {fmtPct1(overall)}
          </span>
        )}
      </div>
      <FiltrosTags filtros={filtros} />

      {semDados ? (
        <div className="flex items-center justify-center h-52 text-slate-400 text-sm">
          Sem dados para o período
        </div>
      ) : (
        <ResponsiveContainer width="100%" height={280}>
          <BarChart data={data} margin={{ top: 20, right: 12, left: 4, bottom: 32 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#BFDBFE" vertical={false} />
            <XAxis
              dataKey="day"
              tick={{ fontSize: 10, fill: '#94A3B8' }}
              tickLine={false}
              axisLine={{ stroke: '#BFDBFE' }}
              angle={-35}
              textAnchor="end"
              interval={0}
            />
            <YAxis
              tickFormatter={v => `${v}%`}
              tick={{ fontSize: 10, fill: '#94A3B8' }}
              tickLine={false}
              axisLine={false}
              width={44}
            />
            <Tooltip content={<FuroPctTooltip />} cursor={{ fill: '#FEF2F2' }} />
            {overall != null && (
              <ReferenceLine
                y={overall}
                stroke="#003DA5"
                strokeDasharray="5 3"
                strokeWidth={1.5}
                label={{
                  value: `⌀ ${fmtPct1(overall)}`,
                  position: 'insideTopRight',
                  fontSize: 10,
                  fill: '#003DA5',
                  fontWeight: 600,
                }}
              />
            )}
            <Bar dataKey="pct" fill="#EF4444" radius={[4, 4, 0, 0]} maxBarSize={44}>
              <LabelList dataKey="pct" content={renderPctLabel} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      )}
    </div>
  )
}

function GraficoFuroMotivosResp({ motivos, resp, totalResp, filtros }) {
  const semMotivos = motivos.length === 0
  const alturaMot  = Math.max(200, motivos.length * 40 + 24)

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
      {/* Maiores motivos de furo em HL */}
      <div className="lg:col-span-2 bg-white rounded-2xl border border-cobeb-border shadow-sm p-4">
        <h2 className="text-cobeb-text font-semibold text-sm mb-4">
          Maiores Motivos de Furo — Volume (hl)
        </h2>
        <FiltrosTags filtros={filtros} />
        {semMotivos ? (
          <div className="flex items-center justify-center h-52 text-slate-400 text-sm">
            Sem furos no período
          </div>
        ) : (
          <ResponsiveContainer width="100%" height={alturaMot}>
            <BarChart data={motivos} layout="vertical" margin={{ top: 4, right: 52, left: 8, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#BFDBFE" horizontal={false} />
              <XAxis
                type="number"
                tick={{ fontSize: 10, fill: '#94A3B8' }}
                tickLine={false}
                axisLine={{ stroke: '#BFDBFE' }}
                tickFormatter={fmtHl0}
              />
              <YAxis
                type="category"
                dataKey="motivo"
                width={150}
                tick={{ fontSize: 10, fill: '#1E3A6E' }}
                tickLine={false}
                axisLine={false}
              />
              <Tooltip content={<MotivoTooltip />} cursor={{ fill: '#FEF2F2' }} />
              <Bar dataKey="hl" radius={[0, 4, 4, 0]} maxBarSize={28}>
                {motivos.map((m, i) => <Cell key={i} fill={m.cor} />)}
                <LabelList dataKey="hl" content={renderHlLabelH} />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        )}
      </div>

      {/* Impacto Revenda × Fábrica — pizza */}
      <div className="bg-white rounded-2xl border border-cobeb-border shadow-sm p-4 flex flex-col">
        <h2 className="text-cobeb-text font-semibold text-sm">Impacto do Furo</h2>
        <p className="text-[11px] text-slate-400 mb-3">Revenda × Fábrica (hl)</p>
        {totalResp === 0 ? (
          <div className="flex-1 flex items-center justify-center min-h-52 text-slate-400 text-sm">
            Sem furos no período
          </div>
        ) : (
          <>
            <ResponsiveContainer width="100%" height={200}>
              <PieChart>
                <Pie data={resp} dataKey="hl" nameKey="name" cx="50%" cy="50%"
                  innerRadius={48} outerRadius={78} paddingAngle={2}>
                  {resp.map((r, i) => <Cell key={i} fill={r.color} />)}
                </Pie>
                <Tooltip content={<RespTooltip total={totalResp} />} />
              </PieChart>
            </ResponsiveContainer>
            <div className="space-y-1.5 mt-2">
              {resp.map((r, i) => {
                const pct = totalResp > 0 ? (r.hl / totalResp) * 100 : 0
                return (
                  <div key={i} className="flex items-center justify-between text-xs">
                    <span className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: r.color }} />
                      <span className="text-cobeb-text font-medium">{r.name}</span>
                    </span>
                    <span className="text-slate-500 font-semibold whitespace-nowrap">
                      {fmtPct1(pct)} · {fmtHl1(r.hl)} hl
                    </span>
                  </div>
                )
              })}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

function PlacaTooltip({ active, payload }) {
  if (!active || !payload?.length) return null
  const p = payload[0].payload
  return (
    <div style={furoTooltipStyle}>
      <p style={{ fontWeight: 600, color: '#1E3A6E', marginBottom: 2 }}>{p.placa}</p>
      <p style={{ color: p.cor, fontWeight: 700 }}>{fmtHl1(p.hl)} hl</p>
    </div>
  )
}

function GraficoFuroCavalo({ placas, ffspot, totalFF, motivoOpts, motivoSel, onMotivoChange, filtros }) {
  const semPlacas = placas.length === 0
  const alturaPl  = Math.max(200, placas.length * 40 + 24)

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
      {/* Furo por placa de cavalo (HL) — com filtro local de motivo */}
      <div className="lg:col-span-2 bg-white rounded-2xl border border-cobeb-border shadow-sm p-4">
        <div className="flex items-center justify-between gap-3 mb-4 flex-wrap">
          <h2 className="text-cobeb-text font-semibold text-sm">
            Furo por Placa de Cavalo — Volume (hl)
          </h2>
          <select
            value={motivoSel}
            onChange={e => onMotivoChange(e.target.value)}
            className="text-xs border border-cobeb-border rounded-lg px-2.5 py-1.5 focus:outline-none focus:border-cobeb-blue bg-white text-cobeb-text">
            <option value="">Todos os motivos</option>
            {motivoOpts.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
          </select>
        </div>
        <FiltrosTags filtros={filtros} />
        {semPlacas ? (
          <div className="flex items-center justify-center h-52 text-slate-400 text-sm">
            {motivoSel ? 'Sem furos para este motivo' : 'Sem furos no período'}
          </div>
        ) : (
          <ResponsiveContainer width="100%" height={alturaPl}>
            <BarChart data={placas} layout="vertical" margin={{ top: 4, right: 52, left: 8, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#BFDBFE" horizontal={false} />
              <XAxis
                type="number"
                tick={{ fontSize: 10, fill: '#94A3B8' }}
                tickLine={false}
                axisLine={{ stroke: '#BFDBFE' }}
                tickFormatter={fmtHl0}
              />
              <YAxis
                type="category"
                dataKey="placa"
                width={110}
                tick={{ fontSize: 10, fill: '#1E3A6E' }}
                tickLine={false}
                axisLine={false}
              />
              <Tooltip content={<PlacaTooltip />} cursor={{ fill: '#F5F3FF' }} />
              <Bar dataKey="hl" radius={[0, 4, 4, 0]} maxBarSize={28}>
                {placas.map((p, i) => <Cell key={i} fill={p.cor} />)}
                <LabelList dataKey="hl" content={renderHlLabelH} />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        )}
      </div>

      {/* Pizza FF × SPOT */}
      <div className="bg-white rounded-2xl border border-cobeb-border shadow-sm p-4 flex flex-col">
        <h2 className="text-cobeb-text font-semibold text-sm">Furo por Frota</h2>
        <p className="text-[11px] text-slate-400 mb-3">FF × SPOT (hl)</p>
        {totalFF === 0 ? (
          <div className="flex-1 flex items-center justify-center min-h-52 text-slate-400 text-sm">
            {motivoSel ? 'Sem furos para este motivo' : 'Sem furos no período'}
          </div>
        ) : (
          <>
            <ResponsiveContainer width="100%" height={200}>
              <PieChart>
                <Pie data={ffspot} dataKey="hl" nameKey="name" cx="50%" cy="50%"
                  innerRadius={48} outerRadius={78} paddingAngle={2}>
                  {ffspot.map((r, i) => <Cell key={i} fill={r.color} />)}
                </Pie>
                <Tooltip content={<RespTooltip total={totalFF} />} />
              </PieChart>
            </ResponsiveContainer>
            <div className="space-y-1.5 mt-2">
              {ffspot.map((r, i) => {
                const pct = totalFF > 0 ? (r.hl / totalFF) * 100 : 0
                return (
                  <div key={i} className="flex items-center justify-between text-xs">
                    <span className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: r.color }} />
                      <span className="text-cobeb-text font-medium">{r.name}</span>
                    </span>
                    <span className="text-slate-500 font-semibold whitespace-nowrap">
                      {fmtPct1(pct)} · {fmtHl1(r.hl)} hl
                    </span>
                  </div>
                )
              })}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

function GraficoOciosidade({ data, filtros }) {
  const [sel, setSel] = useState(null)

  const avg         = calcAvg(data)
  const semDados    = data.length === 0

  const fmtDT = iso => {
    if (!iso) return '—'
    const d = new Date(iso)
    const dd = String(d.getDate()).padStart(2, '0')
    const mm = String(d.getMonth() + 1).padStart(2, '0')
    const hh = String(d.getHours()).padStart(2, '0')
    const mi = String(d.getMinutes()).padStart(2, '0')
    return `${dd}/${mm}/${d.getFullYear()} às ${hh}:${mi}`
  }

  return (
    <div className="bg-white rounded-2xl border border-cobeb-border shadow-sm p-4">
      <div className="flex items-center justify-between gap-3 mb-4">
        <h2 className="text-cobeb-text font-semibold text-sm">
          Ociosidade por Veículo — Saída Portaria → Próxima Saída para Fábrica
        </h2>
        {avg != null && (
          <span className="shrink-0 text-xs font-semibold text-cobeb-navy bg-cobeb-sky border border-cobeb-border rounded-lg px-2.5 py-1">
            Média: {minutesToHHMM(avg)}
          </span>
        )}
      </div>
      <FiltrosTags filtros={filtros} />

      {semDados ? (
        <div className="flex items-center justify-center h-52 text-slate-400 text-sm">
          Sem dados para o período
        </div>
      ) : (
        <>
          <p className="text-[10px] text-slate-400 mb-3">Toque em uma barra para ver o pior período do veículo</p>
          <ResponsiveContainer width="100%" height={280}>
            <BarChart data={data} margin={{ top: 20, right: 12, left: 4, bottom: 32 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#BFDBFE" vertical={false} />
              <XAxis
                dataKey="day"
                tick={{ fontSize: 10, fill: '#94A3B8' }}
                tickLine={false}
                axisLine={{ stroke: '#BFDBFE' }}
                angle={-35}
                textAnchor="end"
                interval={0}
              />
              <YAxis
                tickFormatter={minutesToHHMM}
                tick={{ fontSize: 10, fill: '#94A3B8' }}
                tickLine={false}
                axisLine={false}
                width={50}
              />
              <Tooltip content={<ChartTooltip />} cursor={{ fill: '#EBF5FF' }} />
              {avg != null && (
                <ReferenceLine
                  y={avg}
                  stroke="#EF4444"
                  strokeDasharray="5 3"
                  strokeWidth={1.5}
                  label={{
                    value: `⌀ ${minutesToHHMM(avg)}`,
                    position: 'insideTopRight',
                    fontSize: 10,
                    fill: '#EF4444',
                    fontWeight: 600,
                  }}
                />
              )}
              <Bar
                dataKey="value"
                fill="#7C3AED"
                radius={[4, 4, 0, 0]}
                maxBarSize={44}
                cursor="pointer"
                onClick={payload => setSel(payload)}
              >
                <LabelList dataKey="value" content={renderBarLabel} />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </>
      )}

      {/* Bottom sheet — pior período */}
      {sel && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-end"
          onClick={() => setSel(null)}>
          <div className="w-full max-w-lg mx-auto bg-white rounded-t-2xl p-5 space-y-4"
            onClick={e => e.stopPropagation()}>
            <div className="w-10 h-1 bg-cobeb-border rounded-full mx-auto" />

            <div className="flex items-center justify-between">
              <div>
                <p className="text-cobeb-text font-bold text-base">{sel.day}</p>
                <p className="text-slate-500 text-xs mt-0.5">
                  {sel.count} medição{sel.count !== 1 ? 'ões' : ''} · Média {minutesToHHMM(sel.value)}
                </p>
              </div>
              <span className="bg-violet-500/10 text-violet-700 border border-violet-400/30 text-xs font-semibold px-3 py-1 rounded-full">
                Pior período
              </span>
            </div>

            <div className="bg-[#EBF5FF] rounded-2xl p-4 space-y-3">
              <div>
                <p className="text-[10px] text-slate-400 uppercase font-semibold tracking-wide mb-0.5">
                  Fim da viagem anterior
                </p>
                <p className="text-cobeb-text font-semibold text-sm">{fmtDT(sel._pior?.fimViagem)}</p>
              </div>
              <div className="border-t border-cobeb-border/60" />
              <div>
                <p className="text-[10px] text-slate-400 uppercase font-semibold tracking-wide mb-0.5">
                  Início da próxima viagem
                </p>
                <p className="text-cobeb-text font-semibold text-sm">{fmtDT(sel._pior?.inicioProxima)}</p>
              </div>
              <div className="border-t border-cobeb-border/60" />
              <div className="flex items-center justify-between">
                <p className="text-[10px] text-slate-400 uppercase font-semibold tracking-wide">
                  Ociosidade do período
                </p>
                <span className="text-violet-700 font-black text-xl">
                  {minutesToHHMM(sel._pior?.gap)}
                </span>
              </div>
            </div>

            <button onClick={() => setSel(null)}
              className="w-full bg-[#EBF5FF] border border-cobeb-border text-slate-500 font-semibold py-3 rounded-xl text-sm">
              Fechar
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

function TooltipPlanejadoVsReal({ active, payload, label }) {
  if (!active || !payload?.length) return null
  const plan = payload.find(p => p.dataKey === 'planejado')?.value
  const real = payload.find(p => p.dataKey === 'real')?.value
  const prog = payload.find(p => p.dataKey === 'programado')?.value
  const diff = real != null && plan != null ? real - plan : null
  return (
    <div style={{
      background: '#fff', border: '1px solid #BFDBFE',
      borderRadius: 12, padding: '10px 14px', fontSize: 12, boxShadow: '0 4px 12px rgba(0,0,0,.08)',
    }}>
      <p style={{ fontWeight: 600, color: '#1E3A6E', marginBottom: 4 }}>{label}</p>
      {plan != null && <p style={{ color: '#003DA5' }}>Planejado: <strong>{plan}</strong></p>}
      {prog != null && <p style={{ color: '#D97706' }}>Programado: <strong>{prog}</strong></p>}
      {real != null && <p style={{ color: '#10B981' }}>Real: <strong>{real}</strong></p>}
      {diff != null && (
        <p style={{ color: diff >= 0 ? '#10B981' : '#EF4444', marginTop: 4, fontWeight: 600 }}>
          {diff >= 0 ? `+${diff} acima` : `${Math.abs(diff)} abaixo`}
        </p>
      )}
    </div>
  )
}

const CORES_STATUS = { Ativo: '#10B981', Manutenção: '#F59E0B', Inativo: '#94A3B8' }

function TooltipStatus({ active, payload, unit = 'veículo' }) {
  if (!active || !payload?.length) return null
  const { name, value, payload: d } = payload[0]
  const total = d.total
  return (
    <div style={{
      background: '#fff', border: '1px solid #BFDBFE',
      borderRadius: 12, padding: '10px 14px', fontSize: 12, boxShadow: '0 4px 12px rgba(0,0,0,.08)',
    }}>
      <p style={{ fontWeight: 700, color: CORES_STATUS[name] ?? '#1E3A6E', marginBottom: 2 }}>{name}</p>
      <p style={{ color: '#1E3A6E' }}>{value} {unit}{value !== 1 ? 's' : ''}</p>
      <p style={{ color: '#94A3B8', marginTop: 2 }}>{total ? Math.round(value / total * 100) : 0}%</p>
    </div>
  )
}

function CardStatusFrota({ title, slices, total, rows, unit, emptyMsg }) {
  return (
    <div className="bg-white rounded-2xl border border-cobeb-border shadow-sm p-4">
      <h2 className="text-cobeb-text font-semibold text-sm mb-4">{title}</h2>
      {total === 0 ? (
        <div className="flex items-center justify-center h-52 text-slate-400 text-sm">{emptyMsg}</div>
      ) : (
        <div className="flex flex-col sm:flex-row items-center gap-5 py-2">
          <div className="relative shrink-0">
            <ResponsiveContainer width={170} height={170}>
              <PieChart>
                <Pie data={slices} cx="50%" cy="50%"
                  innerRadius={50} outerRadius={74}
                  paddingAngle={3} dataKey="value" strokeWidth={0}>
                  {slices.map((s, i) => (
                    <Cell key={i} fill={CORES_STATUS[s.name] ?? '#94A3B8'} />
                  ))}
                </Pie>
                <Tooltip content={<TooltipStatus unit={unit} />} />
              </PieChart>
            </ResponsiveContainer>
            <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
              <span className="text-2xl font-bold text-cobeb-navy leading-none">{total}</span>
              <span className="text-[10px] text-slate-400 mt-0.5">{unit}{total !== 1 ? 's' : ''}</span>
            </div>
          </div>
          <div className="flex flex-col gap-3 flex-1 w-full">
            {rows.map(s => (
              <div key={s.name} className="flex items-center gap-3">
                <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: CORES_STATUS[s.name] }} />
                <span className="text-sm text-cobeb-text flex-1">{s.name}</span>
                <span className="text-sm font-bold text-cobeb-navy">{s.value}</span>
                <span className="text-xs text-slate-400 w-10 text-right">
                  {total ? Math.round(s.value / total * 100) : 0}%
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

function GraficoStatusFrota({ todoCavalos, todaCarretas, viagens, filtroUnidade, filtroFrota, filtroCavalo }) {
  const cavalos = useMemo(() => {
    let lista = todoCavalos.filter(c => !c.desligado)
    if (filtroFrota)  lista = lista.filter(c => c.tipo === filtroFrota)
    if (filtroCavalo) lista = lista.filter(c => c.id  === filtroCavalo)
    if (filtroUnidade) {
      const ids = new Set(viagens.filter(v => v.unidade?.id === filtroUnidade && v.cavalo?.id).map(v => v.cavalo.id))
      lista = lista.filter(c => ids.has(c.id))
    }
    return lista
  }, [todoCavalos, viagens, filtroUnidade, filtroFrota, filtroCavalo])

  const carretas = useMemo(() => {
    let lista = todaCarretas.filter(c => !c.desligado)
    if (filtroFrota)   lista = lista.filter(c => c.tipo === filtroFrota)
    if (filtroUnidade) {
      const ids = new Set(viagens.filter(v => v.unidade?.id === filtroUnidade && v.carreta?.id).map(v => v.carreta.id))
      lista = lista.filter(c => ids.has(c.id))
    }
    return lista
  }, [todaCarretas, viagens, filtroUnidade, filtroFrota])

  const mkCounts = list => ({
    ativo:      list.filter(c =>  c.ativo && !c.em_manutencao).length,
    manutencao: list.filter(c =>  c.em_manutencao).length,
    inativo:    list.filter(c => !c.ativo && !c.em_manutencao).length,
  })

  const cav = mkCounts(cavalos)
  const car = mkCounts(carretas)
  const totalCav = cav.ativo + cav.manutencao + cav.inativo
  const totalCar = car.ativo + car.manutencao + car.inativo

  const mkSlices = (counts, total) => [
    { name: 'Ativo',      value: counts.ativo,      total },
    { name: 'Manutenção', value: counts.manutencao, total },
    { name: 'Inativo',    value: counts.inativo,    total },
  ].filter(d => d.value > 0)

  const mkRows = counts => [
    { name: 'Ativo',      value: counts.ativo      },
    { name: 'Manutenção', value: counts.manutencao },
    { name: 'Inativo',    value: counts.inativo    },
  ]

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
      <CardStatusFrota
        title="Status da Frota — Cavalos"
        slices={mkSlices(cav, totalCav)}
        total={totalCav}
        rows={mkRows(cav)}
        unit="cavalo"
        emptyMsg="Sem cavalos para o filtro aplicado"
      />
      <CardStatusFrota
        title="Status da Frota — Carretas"
        slices={mkSlices(car, totalCar)}
        total={totalCar}
        rows={mkRows(car)}
        unit="carreta"
        emptyMsg="Sem carretas para o filtro aplicado"
      />
    </div>
  )
}

// ── Gráfico Aderência de Disponibilidade ──────────────────────────────────────
// Para cada período: disponíveis ÷ total de cavalos ATIVOS (que batem CD+frota).
// "Indisponível no dia" = cavalo com registro NOK na tabela disponibilidade_cavalos.
// Obedece APENAS os filtros de data, CD e frota da página (não turno/fábrica/cavalo).
// Segue o agrupamento (Dia/Semana/Mês/Ano); nos agrupados mostra a aderência média.

function eachISODay(ini, fim) {
  const out = []
  const [y, m, d] = ini.split('-').map(Number)
  const [fy, fm, fd] = fim.split('-').map(Number)
  const cur = new Date(y, m - 1, d)
  const end = new Date(fy, fm - 1, fd)
  let guard = 0
  while (cur <= end && guard < 4000) {
    out.push(`${cur.getFullYear()}-${padD(cur.getMonth() + 1)}-${padD(cur.getDate())}`)
    cur.setDate(cur.getDate() + 1)
    guard++
  }
  return out
}

function DispTooltip({ active, payload }) {
  if (!active || !payload?.length) return null
  const p = payload[0].payload
  const frota = p.dias > 0 ? Math.round(p.total / p.dias) : p.total
  return (
    <div style={furoTooltipStyle}>
      <p style={{ fontWeight: 600, marginBottom: 4, color: '#1E3A6E' }}>{p.day}</p>
      <p>Aderência: <b style={{ color: '#16A34A' }}>{fmtPct1(p.pct)}</b></p>
      {p.dias === 1
        ? <p style={{ color: '#64748B' }}>{p.disp} de {p.total} disponíveis</p>
        : <p style={{ color: '#64748B' }}>Média {(p.disp / p.dias).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} de {frota} disponíveis/dia</p>}
    </div>
  )
}

function GraficoDisponibilidade({ todoCavalos, optUnidades, filtroUnidade, filtroFrota, filtroAgrupamento, dataInicio, dataFim, lbl }) {
  const [rows, setRows] = useState([])        // { cavalo_id, data } no período
  const [carregando, setCarregando] = useState(false)

  useEffect(() => {
    if (!dataInicio || !dataFim) return
    let cancelado = false
    async function load() {
      setCarregando(true)
      const { data } = await supabase
        .from('disponibilidade_cavalos')
        .select('cavalo_id, data')
        .gte('data', dataInicio)
        .lte('data', dataFim)
      if (cancelado) return
      setRows(data ?? [])
      setCarregando(false)
    }
    load()
    return () => { cancelado = true }
  }, [dataInicio, dataFim])

  const eligibleIds = useMemo(() => {
    let lista = todoCavalos.filter(c => c.ativo && !c.desligado)
    if (filtroFrota)   lista = lista.filter(c => c.tipo === filtroFrota)
    if (filtroUnidade) lista = lista.filter(c => c.unidade_id === filtroUnidade)
    return new Set(lista.map(c => c.id))
  }, [todoCavalos, filtroFrota, filtroUnidade])

  const fleetSize = eligibleIds.size

  const { data, overall } = useMemo(() => {
    if (!dataInicio || !dataFim || fleetSize === 0) return { data: [], overall: null }

    const nokByDay = {}
    rows.forEach(r => { if (eligibleIds.has(r.cavalo_id)) nokByDay[r.data] = (nokByDay[r.data] || 0) + 1 })

    const perDay = eachISODay(dataInicio, dataFim).map(iso => ({
      iso,
      disp:  Math.max(0, fleetSize - (nokByDay[iso] || 0)),
      total: fleetSize,
    }))

    const sumDisp = perDay.reduce((s, d) => s + d.disp, 0)
    const sumTot  = perDay.reduce((s, d) => s + d.total, 0)
    const overallPct = sumTot > 0 ? (sumDisp / sumTot) * 100 : null

    const mk = (disp, total, dias) => ({ disp, total, dias, pct: total > 0 ? (disp / total) * 100 : null })
    let out

    if (filtroAgrupamento === 'dia') {
      out = perDay.map(({ iso, disp, total }) => {
        const [, mm, dd] = iso.split('-')
        return { day: `${dd}/${mm}`, ...mk(disp, total, 1) }
      })
    } else if (filtroAgrupamento === 'semana') {
      const acc = Array.from({ length: 7 }, () => ({ disp: 0, total: 0, dias: 0 }))
      perDay.forEach(({ iso, disp, total }) => {
        const i = (new Date(iso).getDay() + 6) % 7
        acc[i].disp += disp; acc[i].total += total; acc[i].dias++
      })
      out = LABEL_SEMANA.map((label, i) => ({ day: label, ...mk(acc[i].disp, acc[i].total, acc[i].dias) }))
    } else if (filtroAgrupamento === 'mes') {
      const acc = {}
      perDay.forEach(({ iso, disp, total }) => {
        const m = new Date(iso).getMonth()
        if (!acc[m]) acc[m] = { disp: 0, total: 0, dias: 0 }
        acc[m].disp += disp; acc[m].total += total; acc[m].dias++
      })
      out = LABEL_MES.map((label, i) => ({ day: label, ...mk(acc[i]?.disp || 0, acc[i]?.total || 0, acc[i]?.dias || 0) }))
    } else {
      const acc = {}
      perDay.forEach(({ iso, disp, total }) => {
        const y = iso.slice(0, 4)
        if (!acc[y]) acc[y] = { disp: 0, total: 0, dias: 0 }
        acc[y].disp += disp; acc[y].total += total; acc[y].dias++
      })
      out = Object.entries(acc).sort(([a], [b]) => a.localeCompare(b))
        .map(([y, v]) => ({ day: y, ...mk(v.disp, v.total, v.dias) }))
    }

    return { data: out, overall: overallPct }
  }, [rows, eligibleIds, fleetSize, filtroAgrupamento, dataInicio, dataFim])

  const tags = []
  if (filtroUnidade) tags.push(`CD: ${optUnidades.find(u => u.id === filtroUnidade)?.nome ?? ''}`)
  if (filtroFrota)   tags.push(`Frota: ${filtroFrota}`)

  const semDados = fleetSize === 0 || data.every(d => d.pct == null)

  return (
    <div className="bg-white rounded-2xl border border-cobeb-border shadow-sm p-4">
      <div className="flex items-center justify-between gap-3 mb-4">
        <h2 className="text-cobeb-text font-semibold text-sm">
          Aderência de Disponibilidade {lbl} — Disponíveis ÷ Ativos
        </h2>
        {overall != null && (
          <span className="shrink-0 text-xs font-semibold text-green-700 bg-green-50 border border-green-200 rounded-lg px-2.5 py-1">
            Aderência: {fmtPct1(overall)}
          </span>
        )}
      </div>
      <FiltrosTags filtros={tags} />

      {carregando ? (
        <div className="flex items-center justify-center h-52">
          <div className="w-5 h-5 border-2 border-cobeb-navy border-t-transparent rounded-full animate-spin" />
        </div>
      ) : semDados ? (
        <div className="flex items-center justify-center h-52 text-slate-400 text-sm">
          {fleetSize === 0 ? 'Sem cavalos ativos para o filtro aplicado' : 'Sem dados para o período'}
        </div>
      ) : (
        <ResponsiveContainer width="100%" height={280}>
          <LineChart data={data} margin={{ top: 20, right: 16, left: 4, bottom: 32 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#BFDBFE" vertical={false} />
            <XAxis
              dataKey="day"
              tick={{ fontSize: 10, fill: '#94A3B8' }}
              tickLine={false}
              axisLine={{ stroke: '#BFDBFE' }}
              angle={-35}
              textAnchor="end"
              interval={0}
            />
            <YAxis
              domain={[0, 100]}
              tickFormatter={v => `${v}%`}
              tick={{ fontSize: 10, fill: '#94A3B8' }}
              tickLine={false}
              axisLine={false}
              width={44}
            />
            <Tooltip content={<DispTooltip />} />
            {overall != null && (
              <ReferenceLine
                y={overall}
                stroke="#003DA5"
                strokeDasharray="5 3"
                strokeWidth={1.5}
                label={{ value: `⌀ ${fmtPct1(overall)}`, position: 'insideTopRight', fontSize: 10, fill: '#003DA5', fontWeight: 600 }}
              />
            )}
            <Line type="monotone" dataKey="pct" stroke="#16A34A" strokeWidth={2}
              dot={{ r: 3, fill: '#16A34A' }} activeDot={{ r: 5 }} connectNulls />
          </LineChart>
        </ResponsiveContainer>
      )}
    </div>
  )
}

// ── Tabela Disponibilidade (controle quinzenal de OK/NOK por cavalo) ──────────
// Filtros PRÓPRIOS (não seguem os da página): CD, Frota e quinzena.
// Linha = cavalo · colunas = dias da quinzena · célula = OK (disponível) / NOK.
// Regra: no máx. 1 dia NOK na quinzena → verde → bônus R$ 500; acima → vermelho.
// Persistência: uma linha em disponibilidade_cavalos = 1 dia NOK (ver SQL 122).

const MESES_DISP = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro']
const padD = n => String(n).padStart(2, '0')
const BONUS_DISP = 500

function gerarQuinzenas(qtdMeses = 8) {
  const hoje = new Date()
  const out = []
  for (let i = 0; i < qtdMeses; i++) {
    const d = new Date(hoje.getFullYear(), hoje.getMonth() - i, 1)
    const ano = d.getFullYear()
    const mes = d.getMonth() // 0-based
    const ultimoDia = new Date(ano, mes + 1, 0).getDate()
    // 2ª primeiro para a quinzena mais recente ficar no topo do select
    out.push({ key: `${ano}-${mes + 1}-2`, label: `2ª quinzena · ${MESES_DISP[mes]}/${ano}`, ano, mes, ini: 16, fim: ultimoDia })
    out.push({ key: `${ano}-${mes + 1}-1`, label: `1ª quinzena · ${MESES_DISP[mes]}/${ano}`, ano, mes, ini: 1, fim: 15 })
  }
  return out
}

function quinzenaAtualKey() {
  const d = new Date()
  const metade = d.getDate() <= 15 ? 1 : 2
  return `${d.getFullYear()}-${d.getMonth() + 1}-${metade}`
}

function TabelaDisponibilidade({ todoCavalos, optUnidades }) {
  const quinzenas = useMemo(() => gerarQuinzenas(), [])
  const [quinzenaKey, setQuinzenaKey] = useState(quinzenaAtualKey())
  const [dispUnidade, setDispUnidade] = useState('')
  const [dispFrota,   setDispFrota]   = useState('')
  const [nok,  setNok]  = useState(new Set()) // chaves `${cavaloId}|${YYYY-MM-DD}`
  const [carregando, setCarregando] = useState(false)

  const quinzena = quinzenas.find(q => q.key === quinzenaKey) ?? quinzenas[0]

  const dias = useMemo(() => {
    const arr = []
    for (let d = quinzena.ini; d <= quinzena.fim; d++) {
      arr.push({ dia: d, dateKey: `${quinzena.ano}-${padD(quinzena.mes + 1)}-${padD(d)}` })
    }
    return arr
  }, [quinzena])

  // Carrega os dias NOK da quinzena selecionada (todos os cavalos; filtra no cliente)
  useEffect(() => {
    let cancelado = false
    async function load() {
      setCarregando(true)
      const ini = `${quinzena.ano}-${padD(quinzena.mes + 1)}-${padD(quinzena.ini)}`
      const fim = `${quinzena.ano}-${padD(quinzena.mes + 1)}-${padD(quinzena.fim)}`
      const { data } = await supabase
        .from('disponibilidade_cavalos')
        .select('cavalo_id, data')
        .gte('data', ini)
        .lte('data', fim)
      if (cancelado) return
      const s = new Set()
      ;(data ?? []).forEach(r => s.add(`${r.cavalo_id}|${r.data}`))
      setNok(s)
      setCarregando(false)
    }
    load()
    return () => { cancelado = true }
  }, [quinzena.key])

  const cavalos = useMemo(() => {
    let lista = todoCavalos.filter(c => c.ativo && !c.desligado)
    if (dispFrota)   lista = lista.filter(c => c.tipo === dispFrota)
    if (dispUnidade) lista = lista.filter(c => c.unidade_id === dispUnidade)
    return lista
  }, [todoCavalos, dispFrota, dispUnidade])

  async function toggle(cavaloId, dateKey) {
    const k = `${cavaloId}|${dateKey}`
    const eraNok = nok.has(k)
    // otimista
    setNok(prev => {
      const n = new Set(prev)
      if (eraNok) n.delete(k); else n.add(k)
      return n
    })
    const reverter = () => setNok(prev => {
      const n = new Set(prev)
      if (eraNok) n.add(k); else n.delete(k)
      return n
    })
    if (eraNok) {
      const { error } = await supabase.from('disponibilidade_cavalos')
        .delete().eq('cavalo_id', cavaloId).eq('data', dateKey)
      if (error) { reverter(); alert('Não foi possível salvar: ' + error.message) }
    } else {
      const { error } = await supabase.from('disponibilidade_cavalos')
        .insert({ cavalo_id: cavaloId, data: dateKey })
      if (error) { reverter(); alert('Não foi possível salvar: ' + error.message) }
    }
  }

  const contaNok = cavaloId => dias.reduce((acc, d) => acc + (nok.has(`${cavaloId}|${d.dateKey}`) ? 1 : 0), 0)
  const elegiveis = cavalos.filter(c => contaNok(c.id) <= 1).length

  return (
    <div className="bg-white rounded-2xl border border-cobeb-border shadow-sm p-4">
      <div className="flex items-center justify-between gap-3 flex-wrap mb-1">
        <h2 className="text-cobeb-text font-semibold text-sm">Disponibilidade — Cavalos</h2>
        <span className="text-[11px] text-slate-400">
          {elegiveis} de {cavalos.length} elegíveis · Total {`R$ ${(elegiveis * BONUS_DISP).toLocaleString('pt-BR')}`}
        </span>
      </div>
      <p className="text-slate-400 text-[11px] mb-3">
        Clique numa célula para alternar OK / NOK. Até 1 dia NOK na quinzena mantém o bônus de R$ {BONUS_DISP}.
      </p>

      {/* Filtros próprios */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mb-4">
        <select value={quinzenaKey} onChange={e => setQuinzenaKey(e.target.value)} className={selCls}>
          {quinzenas.map(q => <option key={q.key} value={q.key}>{q.label}</option>)}
        </select>
        <select value={dispUnidade} onChange={e => setDispUnidade(e.target.value)} className={selCls}>
          <option value="">Todos os CDs</option>
          {optUnidades.map(u => <option key={u.id} value={u.id}>{u.nome}</option>)}
        </select>
        <div className="flex gap-1.5">
          {[['', 'Todos'], ['FF', 'FF'], ['SPOT', 'SPOT']].map(([val, label]) => (
            <button key={val} onClick={() => setDispFrota(val)}
              className={`flex-1 py-2 rounded-xl text-xs font-semibold border transition-colors ${
                dispFrota === val
                  ? 'bg-cobeb-navy text-white border-cobeb-navy'
                  : 'bg-white text-slate-500 border-cobeb-border hover:border-cobeb-blue/40'
              }`}>
              {label}
            </button>
          ))}
        </div>
      </div>

      {carregando ? (
        <div className="flex justify-center py-10">
          <div className="w-5 h-5 border-2 border-cobeb-navy border-t-transparent rounded-full animate-spin" />
        </div>
      ) : cavalos.length === 0 ? (
        <div className="flex items-center justify-center h-24 text-slate-400 text-sm">Sem cavalos para o filtro aplicado</div>
      ) : (
        <div className="overflow-x-auto -mx-1 px-1">
          <table className="border-collapse text-xs">
            <thead>
              <tr>
                <th className="sticky left-0 z-10 bg-white text-left font-semibold text-slate-500 px-2 py-2 border-b border-cobeb-border">Cavalo</th>
                {dias.map(d => (
                  <th key={d.dateKey} className="px-1 py-2 text-center font-semibold text-slate-400 border-b border-cobeb-border min-w-[34px]">{padD(d.dia)}</th>
                ))}
                <th className="px-2 py-2 text-center font-semibold text-slate-500 border-b border-cobeb-border">NOK</th>
                <th className="px-2 py-2 text-center font-semibold text-slate-500 border-b border-cobeb-border">Bônus</th>
              </tr>
            </thead>
            <tbody>
              {cavalos.map(c => {
                const total = contaNok(c.id)
                const ok = total <= 1
                return (
                  <tr key={c.id} className="hover:bg-slate-50/60">
                    <td className="sticky left-0 z-10 bg-white px-2 py-1.5 border-b border-slate-100 whitespace-nowrap">
                      <span className="font-mono font-bold text-cobeb-text tracking-wider">{c.placa}</span>
                      <span className="ml-1.5 text-[10px] text-slate-400">{c.tipo}</span>
                    </td>
                    {dias.map(d => {
                      const isNok = nok.has(`${c.id}|${d.dateKey}`)
                      return (
                        <td key={d.dateKey} className="px-0.5 py-1 text-center border-b border-slate-100">
                          <button
                            onClick={() => toggle(c.id, d.dateKey)}
                            title={`${padD(d.dia)}/${padD(quinzena.mes + 1)} — ${isNok ? 'Indisponível (NOK)' : 'Disponível (OK)'}`}
                            className={`w-full min-w-[30px] py-1 rounded-md text-[10px] font-bold border transition-colors ${
                              isNok
                                ? 'bg-red-500/10 text-red-600 border-red-400/40 hover:bg-red-500/20'
                                : 'bg-green-500/10 text-green-600 border-green-400/30 hover:bg-green-500/20'
                            }`}>
                            {isNok ? 'NOK' : 'OK'}
                          </button>
                        </td>
                      )
                    })}
                    <td className={`px-2 py-1.5 text-center font-bold border-b border-slate-100 ${ok ? 'text-green-600' : 'text-red-600'}`}>
                      {total}
                    </td>
                    <td className="px-2 py-1.5 text-center border-b border-slate-100">
                      <span className={`font-semibold px-2 py-0.5 rounded-full text-[11px] ${
                        ok ? 'bg-green-500/10 text-green-600 border border-green-500/20'
                           : 'bg-red-500/10 text-red-500 border border-red-500/20'
                      }`}>
                        {ok ? `R$ ${BONUS_DISP}` : 'R$ 0'}
                      </span>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function isoPeriodMatch(isoDate, agrupamento, day) {
  if (!isoDate) return false
  if (agrupamento === 'dia') {
    const [dd, mm] = day.split('/')
    const [, m, d] = isoDate.slice(0, 10).split('-')
    return d === dd && m === mm
  }
  if (agrupamento === 'semana') {
    const idx = LABEL_SEMANA.indexOf(day)
    return (new Date(isoDate).getDay() + 6) % 7 === idx
  }
  if (agrupamento === 'mes') {
    const idx = LABEL_MES.indexOf(day)
    return new Date(isoDate).getMonth() === idx
  }
  if (agrupamento === 'ano') {
    return String(new Date(isoDate).getFullYear()) === day
  }
  return false
}

function GraficoPlanejaVsReal({ rows, agrupamento, dataInicio, dataFim, filtros, filtroUnidade, optUnidades, planejadoMap, pedPorDia = {}, realizadoViagens = [] }) {
  const [detalhe,      setDetalhe]      = useState(null)
  const [drillTipo,    setDrillTipo]    = useState(null)
  const [drillUnidade, setDrillUnidade] = useState(null)

  const totalPlanejado    = optUnidades.reduce((s, u) => s + (planejadoMap[u.id] || 0), 0)
  const planejadoEfetivo  = filtroUnidade ? (planejadoMap[filtroUnidade] || 0) : totalPlanejado
  const unidadeNome       = filtroUnidade ? (optUnidades.find(u => u.id === filtroUnidade)?.nome ?? '') : null

  async function handleBarClick(payload) {
    if (!payload?.day) return
    const periodoRows = getRowsForPeriod(rows, agrupamento, payload.day)
    const vids = periodoRows.map(v => v.id)
    setDrillTipo(null)
    setDrillUnidade(null)
    setDetalhe({ label: payload.day, drillMode: 'real', carregando: true, porTipo: [], totalHL: 0, items: [] })

    const vidToUnidade = {}
    periodoRows.forEach(v => {
      if (v.unidade) vidToUnidade[v.id] = { id: v.unidade.id, nome: v.unidade.nome }
    })

    // Pedidos vinculados por motorista (via viagem_id) e pedidos vinculados
    // manualmente pelo admin como "realizado" (viagem_id IS NULL, status = 'realizado')
    let realizadoQ = supabase
      .from('pedidos')
      .select('unidade_id, unidade:unidades(id, nome), cod_produto, qtde_pallets, data_puxada')
      .eq('status', 'realizado')
      .is('viagem_id', null)
      .not('cod_produto', 'is', null)
      .not('codigo_fabrica', 'is', null)
      .gt('qtde_pallets', 0)
      .gte('data_puxada', dataInicio)
      .lte('data_puxada', dataFim)
      .limit(100000)   // sem isto o Supabase corta em 1.000 linhas (teto padrão)
    if (filtroUnidade) realizadoQ = realizadoQ.eq('unidade_id', filtroUnidade)

    const [pedData, realizadoResult] = await Promise.all([
      // .in() em lotes: barra de ano/mês pode ter centenas de viagens; numa só
      // URL estoura o teto de ~24KB do servidor (HTTP 400 engolido).
      fetchInChunks(vids, chunk =>
        supabase
          .from('pedidos')
          .select('viagem_id, cod_produto, qtde_pallets')
          .in('viagem_id', chunk)
          .not('cod_produto', 'is', null)
          .gt('qtde_pallets', 0)),
      realizadoQ,
    ])

    const realizadoAll = realizadoResult.data ?? []

    // Filtra os pedidos "realizado" para o período específico da barra clicada
    const realizadoData = realizadoAll.filter(p =>
      isoPeriodMatch(p.data_puxada, agrupamento, payload.day)
    )

    const skus = [...new Set([
      ...pedData.map(p => p.cod_produto),
      ...realizadoData.map(p => p.cod_produto),
    ])]

    if (!skus.length) {
      setDetalhe({ label: payload.day, drillMode: 'real', carregando: false, porTipo: [], totalHL: 0, items: [] })
      return
    }

    const { data: catData } = await supabase
      .from('produtos_catalogo')
      .select('codigo, descricao, tipo_marca, caixas_pallet, nr_fator_conversao')
      .in('codigo', skus)

    const catMap = {}
    ;(catData ?? []).forEach(c => { catMap[c.codigo] = c })

    const porTipoMap = {}
    let totalHL = 0
    const items = []

    function processarPedido(p, unidade) {
      const cat = catMap[p.cod_produto]
      if (!cat) return
      const hl = (p.qtde_pallets || 0) * (cat.caixas_pallet || 0) * (cat.nr_fator_conversao || 0)
      if (hl <= 0) return
      const tipo = cat.tipo_marca || 'Sem classificação'
      porTipoMap[tipo] = (porTipoMap[tipo] || 0) + hl
      totalHL += hl
      items.push({
        viagem_id:    p.viagem_id ?? null,
        unidade_id:   unidade.id,
        unidade_nome: unidade.nome,
        tipo_marca:   tipo,
        cod_produto:  p.cod_produto,
        descricao:    cat.descricao || p.cod_produto,
        hl,
        pallets:      p.qtde_pallets || 0,
      })
    }

    pedData.forEach(p => {
      const unidade = vidToUnidade[p.viagem_id] ?? { id: null, nome: '—' }
      processarPedido(p, unidade)
    })

    realizadoData.forEach(p => {
      const unidade = p.unidade ? { id: p.unidade.id, nome: p.unidade.nome } : { id: p.unidade_id, nome: '—' }
      processarPedido(p, unidade)
    })

    const porTipo = Object.entries(porTipoMap)
      .sort(([, a], [, b]) => b - a)
      .map(([tipo, hl]) => ({ tipo, hl }))

    setDetalhe({ label: payload.day, drillMode: 'real', carregando: false, porTipo, totalHL, items })
  }

  async function handleProgramadoClick(payload) {
    if (!payload?.day) return
    setDrillTipo(null)
    setDrillUnidade(null)
    setDetalhe({ label: payload.day, drillMode: 'programado', carregando: true, porTipo: [], totalHL: 0, items: [] })

    let q = supabase
      .from('pedidos')
      .select('unidade_id, unidade:unidades(id, nome), cod_produto, qtde_pallets, data_puxada')
      .neq('status', 'cancelado')
      .not('cod_produto', 'is', null)
      .not('codigo_fabrica', 'is', null)
      .gt('qtde_pallets', 0)
      .gte('data_puxada', dataInicio)
      .lte('data_puxada', dataFim)
      .limit(100000)   // sem isto o Supabase corta em 1.000 linhas (teto padrão)
    if (filtroUnidade) q = q.eq('unidade_id', filtroUnidade)

    const { data: allPeds } = await q

    const pedData = (allPeds ?? []).filter(p =>
      isoPeriodMatch(p.data_puxada, agrupamento, payload.day)
    )

    const skus = [...new Set(pedData.map(p => p.cod_produto))]

    if (!skus.length) {
      setDetalhe({ label: payload.day, drillMode: 'programado', carregando: false, porTipo: [], totalHL: 0, items: [] })
      return
    }

    const { data: catData } = await supabase
      .from('produtos_catalogo')
      .select('codigo, descricao, tipo_marca, caixas_pallet, nr_fator_conversao')
      .in('codigo', skus)

    const catMap = {}
    ;(catData ?? []).forEach(c => { catMap[c.codigo] = c })

    const porTipoMap = {}
    let totalHL = 0
    const items = []

    pedData.forEach(p => {
      const cat = catMap[p.cod_produto]
      if (!cat) return
      const hl = (p.qtde_pallets || 0) * (cat.caixas_pallet || 0) * (cat.nr_fator_conversao || 0)
      if (hl <= 0) return
      const tipo = cat.tipo_marca || 'Sem classificação'
      const unidade = p.unidade ? { id: p.unidade.id, nome: p.unidade.nome } : { id: p.unidade_id, nome: '—' }
      porTipoMap[tipo] = (porTipoMap[tipo] || 0) + hl
      totalHL += hl
      items.push({
        viagem_id:    null,
        unidade_id:   unidade.id,
        unidade_nome: unidade.nome,
        tipo_marca:   tipo,
        cod_produto:  p.cod_produto,
        descricao:    cat.descricao || p.cod_produto,
        hl,
        pallets:      p.qtde_pallets || 0,
      })
    })

    const porTipo = Object.entries(porTipoMap)
      .sort(([, a], [, b]) => b - a)
      .map(([tipo, hl]) => ({ tipo, hl }))

    setDetalhe({ label: payload.day, drillMode: 'programado', carregando: false, porTipo, totalHL, items })
  }

  function fecharDetalhe() {
    setDetalhe(null); setDrillTipo(null); setDrillUnidade(null)
  }

  function goBack() {
    if (drillUnidade) setDrillUnidade(null); else setDrillTipo(null)
  }

  const realizadoViagensPorDia = useMemo(() => {
    const dayMap = {}
    const filtered = filtroUnidade
      ? realizadoViagens.filter(p => p.unidade_id === filtroUnidade)
      : realizadoViagens
    filtered.forEach(p => {
      if (!p.data_puxada) return
      const iso = p.data_puxada.slice(0, 10)
      if (!dayMap[iso]) dayMap[iso] = new Set()
      dayMap[iso].add(p.numero_pedido)
    })
    const result = {}
    Object.entries(dayMap).forEach(([iso, set]) => { result[iso] = set.size })
    return result
  }, [realizadoViagens, filtroUnidade])

  const data = useMemo(
    () => calcPlanejaVsReal(rows, planejadoEfetivo, agrupamento, dataInicio, dataFim, pedPorDia, realizadoViagensPorDia),
    [rows, planejadoEfetivo, agrupamento, dataInicio, dataFim, pedPorDia, realizadoViagensPorDia]
  )

  const semDados         = !data?.length
  const resumoPlanejado  = data.reduce((s, d) => s + (d.planejado  ?? 0), 0)
  const resumoReal       = data.reduce((s, d) => s + (d.real       ?? 0), 0)
  const resumoProgramado = data.reduce((s, d) => s + (d.programado ?? 0), 0)

  // Cascade drill-down — computados a partir de detalhe.items
  const porUnidade = (() => {
    if (!detalhe?.items?.length || !drillTipo) return []
    const map = {}
    detalhe.items
      .filter(i => i.tipo_marca === drillTipo)
      .forEach(i => {
        if (!i.unidade_id) return
        if (!map[i.unidade_id]) map[i.unidade_id] = { nome: i.unidade_nome, hl: 0 }
        map[i.unidade_id].hl += i.hl
      })
    return Object.entries(map)
      .sort(([, a], [, b]) => b.hl - a.hl)
      .map(([id, v]) => ({ id, nome: v.nome, hl: v.hl }))
  })()

  const porProduto = (() => {
    if (!detalhe?.items?.length || !drillTipo || !drillUnidade) return []
    const map = {}
    detalhe.items
      .filter(i => i.tipo_marca === drillTipo && i.unidade_id === drillUnidade)
      .forEach(i => {
        if (!map[i.cod_produto]) map[i.cod_produto] = { descricao: i.descricao, hl: 0, pallets: 0 }
        map[i.cod_produto].hl      += i.hl
        map[i.cod_produto].pallets += i.pallets
      })
    return Object.entries(map)
      .sort(([, a], [, b]) => b.hl - a.hl)
      .map(([cod, v]) => ({ cod, descricao: v.descricao, hl: v.hl, pallets: v.pallets }))
  })()

  const nivelAtual     = drillUnidade ? 3 : drillTipo ? 2 : 1
  const listaSheet     = nivelAtual === 3
    ? porProduto.map(p  => ({ label: p.descricao, sub: p.cod,  hl: p.hl, pallets: p.pallets, onClick: null }))
    : nivelAtual === 2
      ? porUnidade.map(u => ({ label: u.nome,      sub: null,  hl: u.hl, onClick: () => setDrillUnidade(u.id) }))
      : (detalhe?.porTipo ?? []).map(t => ({ label: t.tipo,    sub: null, hl: t.hl, onClick: () => setDrillTipo(t.tipo) }))
  const totalSheet     = listaSheet.reduce((s, i) => s + i.hl, 0)
  const totalPallets   = nivelAtual === 3 ? listaSheet.reduce((s, i) => s + (i.pallets ?? 0), 0) : null
  const tituloSheet    = drillUnidade
    ? (porUnidade.find(u => u.id === drillUnidade)?.nome ?? 'Unidade')
    : (drillTipo ?? (detalhe?.drillMode === 'programado' ? 'Volume Programado' : 'Volume Puxado'))
  const subtituloSheet = drillUnidade ? drillTipo : (detalhe?.label ?? '')

  return (
    <div className="bg-white rounded-2xl border border-cobeb-border shadow-sm p-4">
      <div className="flex items-start justify-between gap-3 mb-2">
        <div>
          <h2 className="text-cobeb-text font-semibold text-sm mb-1.5">
            Planejado vs Real — Viagens por Período
          </h2>
          {!semDados && (
            <div className="flex flex-wrap gap-1.5">
              <span className="text-[11px] font-semibold text-cobeb-navy bg-cobeb-sky border border-cobeb-border rounded-lg px-2 py-0.5">
                Planejado: {resumoPlanejado} viagens
              </span>
              {resumoProgramado > 0 && (
                <span className="text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2 py-0.5">
                  Programado: {resumoProgramado} viagens
                </span>
              )}
              <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2 py-0.5">
                Real: {resumoReal} viagens
              </span>
            </div>
          )}
        </div>
        <span className="shrink-0 text-xs font-semibold text-cobeb-navy bg-cobeb-sky border border-cobeb-border rounded-lg px-2.5 py-1">
          {unidadeNome ? `${unidadeNome}: ${planejadoEfetivo}/dia` : `Total: ${totalPlanejado}/dia`}
        </span>
      </div>
      <FiltrosTags filtros={filtros} />

      <div className="flex flex-wrap gap-4 mb-3">
        <span className="flex items-center gap-1.5 text-[10px] text-slate-500">
          <span className="w-4 h-0.5 bg-[#003DA5] inline-block rounded-full" />
          Planejado
        </span>
        <span className="flex items-center gap-1.5 text-[10px] text-slate-500">
          <span className="w-2.5 h-2.5 rounded-sm bg-amber-400 inline-block" />
          Programado
        </span>
        <span className="flex items-center gap-1.5 text-[10px] text-slate-500">
          <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500 inline-block" />
          Real
        </span>
      </div>
      <p className="text-[10px] text-slate-400 mb-1">
        Toque nas barras (Real ou Programado) para ver o volume por tipo de marca</p>

      {semDados ? (
        <div className="flex items-center justify-center h-52 text-slate-400 text-sm">
          Sem dados para o período
        </div>
      ) : (
        <ResponsiveContainer width="100%" height={280}>
          <ComposedChart
            data={data}
            margin={{ top: 20, right: 12, left: 4, bottom: 32 }}
          >
            <CartesianGrid strokeDasharray="3 3" stroke="#BFDBFE" vertical={false} />
            <XAxis
              dataKey="day"
              tick={{ fontSize: 10, fill: '#94A3B8' }}
              tickLine={false}
              axisLine={{ stroke: '#BFDBFE' }}
              angle={-35}
              textAnchor="end"
              interval={0}
            />
            <YAxis
              allowDecimals={false}
              tick={{ fontSize: 10, fill: '#94A3B8' }}
              tickLine={false}
              axisLine={false}
              width={32}
            />
            <Tooltip content={<TooltipPlanejadoVsReal />} cursor={{ fill: '#EBF5FF' }} />
            <Bar dataKey="programado" name="Programado" fill="#F59E0B" radius={[4, 4, 0, 0]} maxBarSize={28} cursor="pointer" onClick={payload => handleProgramadoClick(payload)} />
            <Bar dataKey="real" name="Real" fill="#10B981" radius={[4, 4, 0, 0]} maxBarSize={28} cursor="pointer" onClick={payload => handleBarClick(payload)}>
              <LabelList dataKey="real" content={renderCountLabel} />
            </Bar>
            <Line
              type="monotone"
              dataKey="planejado"
              name="Planejado"
              stroke="#003DA5"
              strokeWidth={2}
              dot={{ r: 4, fill: '#003DA5', strokeWidth: 0 }}
              activeDot={{ r: 6 }}
            >
              <LabelList dataKey="planejado" content={renderLineLabelPlan} />
            </Line>
          </ComposedChart>
        </ResponsiveContainer>
      )}

      {/* Bottom sheet — volume por tipo de marca (cascata) */}
      {detalhe && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-end" onClick={fecharDetalhe}>
          <div className="w-full max-w-lg mx-auto bg-white rounded-t-2xl p-5 space-y-4" onClick={e => e.stopPropagation()}>
            <div className="w-10 h-1 bg-cobeb-border rounded-full mx-auto" />

            {/* Cabeçalho com navegação de volta */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                {(drillTipo || drillUnidade) && (
                  <button
                    onClick={goBack}
                    className="shrink-0 w-7 h-7 rounded-lg bg-cobeb-sky border border-cobeb-border flex items-center justify-center text-cobeb-navy hover:bg-cobeb-border transition-colors"
                  >
                    <ChevronLeft size={14} />
                  </button>
                )}
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <p className="text-cobeb-text font-bold text-base truncate">{tituloSheet}</p>
                    <span className={`shrink-0 text-[10px] font-bold px-2 py-0.5 rounded-full ${
                      detalhe.drillMode === 'programado'
                        ? 'bg-amber-50 text-amber-700 border border-amber-200'
                        : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    }`}>
                      {detalhe.drillMode === 'programado' ? 'Programado' : 'Real'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 truncate">{subtituloSheet}</p>
                </div>
              </div>
              <button onClick={fecharDetalhe} className="shrink-0 text-slate-400 hover:text-slate-600">
                <X size={18} />
              </button>
            </div>

            {detalhe.carregando ? (
              <div className="flex items-center justify-center py-8 text-slate-400 text-sm">Carregando...</div>
            ) : nivelAtual === 1 && detalhe.porTipo.length === 0 ? (
              <div className="flex items-center justify-center py-8 text-slate-400 text-sm">
                {detalhe.drillMode === 'programado' ? 'Sem pedidos programados neste período' : 'Sem pedidos vinculados neste período'}
              </div>
            ) : (
              <>
                {nivelAtual < 3 && (
                  <p className="text-[10px] text-slate-400 -mt-2">Toque em uma linha para detalhar</p>
                )}
                <div className="space-y-0.5 max-h-64 overflow-y-auto">
                  {listaSheet.map((item, i) => (
                    <div
                      key={i}
                      onClick={item.onClick ?? undefined}
                      className={`flex items-center justify-between py-2 border-b border-cobeb-border gap-2 ${
                        item.onClick
                          ? 'cursor-pointer -mx-1 px-1 rounded-lg hover:bg-cobeb-sky/60 transition-colors'
                          : ''
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-sm text-cobeb-text truncate">{item.label}</p>
                        {item.sub && <p className="text-[10px] text-slate-400">{item.sub}</p>}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <div className="text-right">
                          <span className="text-sm font-semibold text-cobeb-navy block">
                            {item.hl.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} HL
                          </span>
                          {item.pallets != null && (
                            <span className="text-[10px] text-slate-400">
                              {item.pallets.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} plt
                            </span>
                          )}
                        </div>
                        {item.onClick && <ChevronRight size={14} className="text-slate-400" />}
                      </div>
                    </div>
                  ))}
                </div>
                <div className="flex items-center justify-between pt-1 border-t-2 border-cobeb-navy/20">
                  <span className="text-sm font-bold text-cobeb-text">Total</span>
                  <div className="text-right">
                    <span className="text-sm font-bold text-cobeb-navy block">
                      {totalSheet.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} HL
                    </span>
                    {totalPallets != null && (
                      <span className="text-[10px] text-slate-400">
                        {totalPallets.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} plt
                      </span>
                    )}
                  </div>
                </div>
              </>
            )}

            <button onClick={fecharDetalhe}
              className="w-full bg-[#EBF5FF] border border-cobeb-border text-slate-500 font-semibold py-3 rounded-xl text-sm">
              Fechar
            </button>
          </div>
        </div>
      )}

    </div>
  )
}

function GraficoMetrica({ title, data, color, filtros }) {
  const avg         = calcAvg(data)
  const semDados    = data.length === 0 || data.every(d => d.value == null)

  return (
    <div className="bg-white rounded-2xl border border-cobeb-border shadow-sm p-4">
      <div className="flex items-center justify-between gap-3 mb-4">
        <h2 className="text-cobeb-text font-semibold text-sm">{title}</h2>
        {avg != null && (
          <span className="shrink-0 text-xs font-semibold text-cobeb-navy bg-cobeb-sky border border-cobeb-border rounded-lg px-2.5 py-1">
            Média: {minutesToHHMM(avg)}
          </span>
        )}
      </div>
      <FiltrosTags filtros={filtros} />

      {semDados ? (
        <div className="flex items-center justify-center h-52 text-slate-400 text-sm">
          Sem dados para o período
        </div>
      ) : (
        <ResponsiveContainer width="100%" height={280}>
          <BarChart data={data} margin={{ top: 20, right: 12, left: 4, bottom: 32 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#BFDBFE" vertical={false} />
            <XAxis
              dataKey="day"
              tick={{ fontSize: 10, fill: '#94A3B8' }}
              tickLine={false}
              axisLine={{ stroke: '#BFDBFE' }}
              angle={-35}
              textAnchor="end"
              interval={0}
            />
            <YAxis
              tickFormatter={minutesToHHMM}
              tick={{ fontSize: 10, fill: '#94A3B8' }}
              tickLine={false}
              axisLine={false}
              width={50}
            />
            <Tooltip content={<ChartTooltip />} cursor={{ fill: '#EBF5FF' }} />
            {avg != null && (
              <ReferenceLine
                y={avg}
                stroke="#EF4444"
                strokeDasharray="5 3"
                strokeWidth={1.5}
                label={{
                  value: `⌀ ${minutesToHHMM(avg)}`,
                  position: 'insideTopRight',
                  fontSize: 10,
                  fill: '#EF4444',
                  fontWeight: 600,
                }}
              />
            )}
            <Bar dataKey="value" fill={color} radius={[4, 4, 0, 0]} maxBarSize={44}>
              <LabelList dataKey="value" content={renderBarLabel} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      )}
    </div>
  )
}

function fmtR$(v, compact = false) {
  if (v == null || isNaN(v)) return ''
  if (compact) {
    if (v >= 1_000_000) return `R$${(v / 1_000_000).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}M`
    if (v >= 1_000)     return `R$${(v / 1_000).toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 1 })}K`
    return `R$${v.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`
  }
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

const vertLabel = fill => ({ x, y, width, value }) => {
  if (!value) return null
  const cx = x + width / 2
  const cy = y - 4
  return (
    <text x={cx} y={cy} fill={fill} fontSize={9} fontWeight={600}
      textAnchor="start" transform={`rotate(-90,${cx},${cy})`}>
      {fmtR$(value, true)}
    </text>
  )
}

function TooltipValorFabrica({ active, payload, label }) {
  if (!active || !payload?.length) return null
  const prog = payload.find(p => p.dataKey === 'programado')?.value
  const real = payload.find(p => p.dataKey === 'real')?.value
  return (
    <div style={{
      background: '#fff', border: '1px solid #BFDBFE',
      borderRadius: 12, padding: '10px 14px', fontSize: 12, boxShadow: '0 4px 12px rgba(0,0,0,.08)',
    }}>
      <p style={{ fontWeight: 600, color: '#1E3A6E', marginBottom: 4 }}>{label}</p>
      {prog != null && <p style={{ color: '#D97706' }}>Programado: <strong>{fmtR$(prog)}</strong></p>}
      {real != null && <p style={{ color: '#10B981' }}>Real: <strong>{fmtR$(real)}</strong></p>}
    </div>
  )
}

function findPreco(precosMap, tabela, codigo, date) {
  const rows = precosMap[tabela]?.[codigo] ?? []
  if (!date) return null
  const d = date.slice(0, 10)
  // vigência ativa: inicio <= d e (fim >= d — inclusivo — ou fim em aberto)
  const active = rows.find(r =>
    r.data_vigencia <= d && (r.data_fim_vigencia == null || r.data_fim_vigencia >= d)
  )
  if (active) return active.preco_total
  // fallback: sem próxima vigência ainda — usa a mais recente com inicio <= d
  return rows.find(r => r.data_vigencia <= d)?.preco_total ?? null
}

function GraficoValorFabrica({ rawPeds, agrupamento, filtros, filtroUnidade, filtroFabricaCodAmb, catMap, precosMap, optUnidades }) {
  const [tabelaPreco, setTabelaPreco] = useState('Pratic')
  const [detalhe,      setDetalhe]      = useState(null)
  const [drillTipo,    setDrillTipo]    = useState(null)
  const [drillUnidade, setDrillUnidade] = useState(null)

  const temTabela = tabelaPreco === 'Diferença'
    ? Object.keys(precosMap['Pratic'] ?? {}).length > 0 && Object.keys(precosMap['Cheia'] ?? {}).length > 0
    : Object.keys(precosMap[tabelaPreco] ?? {}).length > 0

  const unidNomeMap = useMemo(() => {
    const m = {}
    optUnidades.forEach(u => { m[u.id] = u.nome })
    return m
  }, [optUnidades])

  const pedsFiltrados = useMemo(() => rawPeds.filter(p => {
    if (!p.cod_produto || !p.codigo_fabrica) return false
    if (filtroUnidade      && p.unidade_id    !== filtroUnidade)      return false
    if (filtroFabricaCodAmb && p.codigo_fabrica !== filtroFabricaCodAmb) return false
    return true
  }), [rawPeds, filtroUnidade, filtroFabricaCodAmb])

  const data = useMemo(() => {
    const calcValor = p => {
      const caixas = p.qtde_skus || 0
      if (!caixas) return 0
      const fator = /^01[78]/.test(p.embalagem ?? '') ? 2 : 1
      if (tabelaPreco === 'Diferença') {
        const ptC = findPreco(precosMap, 'Cheia',  p.cod_produto, p.data_puxada)
        const ptP = findPreco(precosMap, 'Pratic', p.cod_produto, p.data_puxada)
        if (!ptC || !ptP) return 0
        return caixas * fator * (ptC - ptP)
      }
      const pt = findPreco(precosMap, tabelaPreco, p.cod_produto, p.data_puxada)
      if (!pt) return 0
      return caixas * fator * pt
    }

    const getKey = iso => {
      if (agrupamento === 'dia')    { const [, mm, dd] = iso.split('-'); return `${dd}/${mm}` }
      if (agrupamento === 'semana') return LABEL_SEMANA[(new Date(iso).getDay() + 6) % 7]
      return null
    }

    const progMap = {}, realMap = {}
    pedsFiltrados.forEach(p => {
      const iso = p.data_puxada?.slice(0, 10)
      if (!iso) return
      const key = (agrupamento === 'mes' || agrupamento === 'ano') ? iso.slice(0, 7) : getKey(iso)
      if (!key) return
      const v = calcValor(p)
      progMap[key] = (progMap[key] ?? 0) + v
      if (p.viagem_id || p.status === 'realizado') realMap[key] = (realMap[key] ?? 0) + v
    })

    if (agrupamento === 'semana') return LABEL_SEMANA.map(label => ({ day: label, programado: progMap[label] || null, real: realMap[label] || null }))
    if (agrupamento === 'mes' || agrupamento === 'ano') {
      const allKeys = [...new Set([...Object.keys(progMap), ...Object.keys(realMap)])]
      return allKeys.sort().map(yyyymm => {
        const [yyyy, mm] = yyyymm.split('-')
        const label = `${LABEL_MES[parseInt(mm) - 1]}/${yyyy.slice(2)}`
        return { day: label, yyyymm, programado: progMap[yyyymm] || null, real: realMap[yyyymm] || null }
      })
    }

    const allKeys = [...new Set([...Object.keys(progMap), ...Object.keys(realMap)])]
    const sorted  = agrupamento === 'dia'
      ? allKeys.sort((a, b) => { const [da, ma] = a.split('/'); const [db, mb] = b.split('/'); return ma !== mb ? ma.localeCompare(mb) : da.localeCompare(db) })
      : allKeys.sort()
    return sorted.map(key => ({ day: key, programado: progMap[key] || null, real: realMap[key] || null }))
  }, [pedsFiltrados, agrupamento, precosMap, tabelaPreco, catMap])

  const semDados   = !data?.length || data.every(d => !d.programado && !d.real)
  const totalProg  = data.reduce((s, d) => s + (d.programado ?? 0), 0)
  const totalReal  = data.reduce((s, d) => s + (d.real       ?? 0), 0)

  function handleBarClick(payload, mode) {
    if (!payload?.day) return
    const day = payload.day
    setDrillTipo(null); setDrillUnidade(null)

    const pedsPeriodo = pedsFiltrados.filter(p => {
      const iso = p.data_puxada?.slice(0, 10)
      if (!iso) return false
      if (payload.yyyymm) return iso.slice(0, 7) === payload.yyyymm
      return isoPeriodMatch(iso, agrupamento, day)
    }).filter(p => mode === 'real' ? (p.viagem_id || p.status === 'realizado') : true)

    const porTipoMap = {}
    let totalValor   = 0
    const items      = []

    pedsPeriodo.forEach(p => {
      const cat    = catMap[p.cod_produto]
      const caixas = p.qtde_skus || 0
      if (!caixas) return
      const fator  = /^01[78]/.test(p.embalagem ?? '') ? 2 : 1
      let valor
      if (tabelaPreco === 'Diferença') {
        const ptC = findPreco(precosMap, 'Cheia',  p.cod_produto, p.data_puxada)
        const ptP = findPreco(precosMap, 'Pratic', p.cod_produto, p.data_puxada)
        if (!ptC || !ptP) return
        valor = caixas * fator * (ptC - ptP)
      } else {
        const pt = findPreco(precosMap, tabelaPreco, p.cod_produto, p.data_puxada)
        if (!pt) return
        valor = caixas * fator * pt
      }
      if (valor <= 0) return
      const tipo = cat?.tipo_marca || 'Sem classificação'
      porTipoMap[tipo] = (porTipoMap[tipo] ?? 0) + valor
      totalValor += valor
      items.push({ unidade_id: p.unidade_id, tipo_marca: tipo, cod_produto: p.cod_produto, descricao: cat?.descricao || p.cod_produto, valor, pallets: p.qtde_pallets || 0 })
    })

    const porTipo = Object.entries(porTipoMap).sort(([, a], [, b]) => b - a).map(([tipo, valor]) => ({ tipo, valor }))
    setDetalhe({ label: day, drillMode: mode, porTipo, totalValor, items })
  }

  function fecharDetalhe() { setDetalhe(null); setDrillTipo(null); setDrillUnidade(null) }
  function goBack()        { if (drillUnidade) setDrillUnidade(null); else setDrillTipo(null) }

  const porUnidade = (() => {
    if (!detalhe?.items?.length || !drillTipo) return []
    const map = {}
    detalhe.items.filter(i => i.tipo_marca === drillTipo).forEach(i => {
      if (!i.unidade_id) return
      if (!map[i.unidade_id]) map[i.unidade_id] = { nome: unidNomeMap[i.unidade_id] ?? '—', valor: 0 }
      map[i.unidade_id].valor += i.valor
    })
    return Object.entries(map).sort(([, a], [, b]) => b.valor - a.valor).map(([id, v]) => ({ id, nome: v.nome, valor: v.valor }))
  })()

  const porProduto = (() => {
    if (!detalhe?.items?.length || !drillTipo || !drillUnidade) return []
    const map = {}
    detalhe.items.filter(i => i.tipo_marca === drillTipo && i.unidade_id === drillUnidade).forEach(i => {
      if (!map[i.cod_produto]) map[i.cod_produto] = { descricao: i.descricao, valor: 0, pallets: 0 }
      map[i.cod_produto].valor   += i.valor
      map[i.cod_produto].pallets += i.pallets
    })
    return Object.entries(map).sort(([, a], [, b]) => b.valor - a.valor).map(([cod, v]) => ({ cod, descricao: v.descricao, valor: v.valor, pallets: v.pallets }))
  })()

  const nivelAtual     = drillUnidade ? 3 : drillTipo ? 2 : 1
  const listaSheet     = nivelAtual === 3
    ? porProduto.map(p  => ({ label: p.descricao, sub: p.cod,  valor: p.valor, pallets: p.pallets, onClick: null }))
    : nivelAtual === 2
      ? porUnidade.map(u => ({ label: u.nome,      sub: null,  valor: u.valor, onClick: () => setDrillUnidade(u.id) }))
      : (detalhe?.porTipo ?? []).map(t => ({ label: t.tipo,   sub: null, valor: t.valor, onClick: () => setDrillTipo(t.tipo) }))
  const totalSheet     = listaSheet.reduce((s, i) => s + i.valor, 0)
  const totalCaixas    = nivelAtual === 3 ? listaSheet.reduce((s, i) => s + (i.pallets ?? 0), 0) : null
  const tituloSheet    = drillUnidade
    ? (porUnidade.find(u => u.id === drillUnidade)?.nome ?? 'Unidade')
    : (drillTipo ?? (detalhe?.drillMode === 'programado' ? 'Valor Programado' : 'Valor Puxado'))
  const subtituloSheet = drillUnidade ? drillTipo : (detalhe?.label ?? '')

  return (
    <div className="bg-white rounded-2xl border border-cobeb-border shadow-sm p-4">
      <div className="flex items-start justify-between gap-3 mb-2">
        <div>
          <h2 className="text-cobeb-text font-semibold text-sm mb-1.5">
            Valor Fábrica — Programado vs Real
          </h2>
          {!semDados && temTabela && (
            <div className="flex flex-wrap gap-1.5">
              {totalProg > 0 && (
                <span className="text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2 py-0.5">
                  Programado: {fmtR$(totalProg)}
                </span>
              )}
              {totalReal > 0 && (
                <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2 py-0.5">
                  Real: {fmtR$(totalReal)}
                </span>
              )}
            </div>
          )}
        </div>
        <div className="flex shrink-0 rounded-xl border border-cobeb-border overflow-hidden">
          {['Pratic', 'Cheia', 'Diferença'].map(t => (
            <button key={t} onClick={() => setTabelaPreco(t)}
              className={`px-3 py-1.5 text-xs font-semibold transition-colors ${
                tabelaPreco === t
                  ? t === 'Diferença' ? 'bg-violet-700 text-white' : 'bg-cobeb-navy text-white'
                  : 'bg-white text-slate-500 hover:bg-cobeb-sky'
              }`}>
              {t}
            </button>
          ))}
        </div>
      </div>
      <FiltrosTags filtros={filtros} />

      <div className="flex flex-wrap gap-4 mb-3">
        <span className="flex items-center gap-1.5 text-[10px] text-slate-500">
          <span className={`w-2.5 h-2.5 rounded-sm inline-block ${tabelaPreco === 'Diferença' ? 'bg-violet-400' : 'bg-amber-400'}`} />
          Programado
        </span>
        <span className="flex items-center gap-1.5 text-[10px] text-slate-500">
          <span className={`w-2.5 h-2.5 rounded-sm inline-block ${tabelaPreco === 'Diferença' ? 'bg-violet-600' : 'bg-emerald-500'}`} />
          Real
        </span>
      </div>

      {!temTabela ? (
        <div className="flex items-center justify-center h-52 text-slate-400 text-sm text-center px-8">
          {tabelaPreco === 'Diferença' ? 'Tabelas Pratic e Cheia precisam estar importadas para exibir a diferença.' : `Tabela ${tabelaPreco} não importada. Acesse Importação de Bases para importar.`}
        </div>
      ) : semDados ? (
        <div className="flex items-center justify-center h-52 text-slate-400 text-sm">
          Sem dados para o período
        </div>
      ) : (
        <>
          <p className="text-[10px] text-slate-400 mb-1">Toque nas barras para ver o valor por tipo de marca</p>
          <ResponsiveContainer width="100%" height={300}>
            <ComposedChart data={data} margin={{ top: 60, right: 12, left: 4, bottom: 32 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#BFDBFE" vertical={false} />
              <XAxis dataKey="day" tick={{ fontSize: 10, fill: '#94A3B8' }} tickLine={false} axisLine={{ stroke: '#BFDBFE' }} angle={-35} textAnchor="end" interval={agrupamento === 'ano' ? 'preserveStartEnd' : 0} />
              <YAxis tickFormatter={v => fmtR$(v, true)} tick={{ fontSize: 10, fill: '#94A3B8' }} tickLine={false} axisLine={false} width={62} />
              <Tooltip content={<TooltipValorFabrica />} cursor={{ fill: '#EBF5FF' }} />
              <Bar dataKey="programado" name="Programado" fill={tabelaPreco === 'Diferença' ? '#8B5CF6' : '#F59E0B'} radius={[4, 4, 0, 0]} maxBarSize={28} cursor="pointer" onClick={p => handleBarClick(p, 'programado')}>
                <LabelList dataKey="programado" content={vertLabel(tabelaPreco === 'Diferença' ? '#5B21B6' : '#92400E')} />
              </Bar>
              <Bar dataKey="real" name="Real" fill={tabelaPreco === 'Diferença' ? '#7C3AED' : '#10B981'} radius={[4, 4, 0, 0]} maxBarSize={28} cursor="pointer" onClick={p => handleBarClick(p, 'real')}>
                <LabelList dataKey="real" content={vertLabel(tabelaPreco === 'Diferença' ? '#4C1D95' : '#065F46')} />
              </Bar>
            </ComposedChart>
          </ResponsiveContainer>
        </>
      )}

      {detalhe && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-end" onClick={fecharDetalhe}>
          <div className="w-full max-w-lg mx-auto bg-white rounded-t-2xl p-5 space-y-4" onClick={e => e.stopPropagation()}>
            <div className="w-10 h-1 bg-cobeb-border rounded-full mx-auto" />

            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                {(drillTipo || drillUnidade) && (
                  <button onClick={goBack}
                    className="shrink-0 w-7 h-7 rounded-lg bg-cobeb-sky border border-cobeb-border flex items-center justify-center text-cobeb-navy hover:bg-cobeb-border transition-colors">
                    <ChevronLeft size={14} />
                  </button>
                )}
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <p className="text-cobeb-text font-bold text-base truncate">{tituloSheet}</p>
                    <span className={`shrink-0 text-[10px] font-bold px-2 py-0.5 rounded-full ${
                      detalhe.drillMode === 'programado'
                        ? 'bg-amber-50 text-amber-700 border border-amber-200'
                        : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    }`}>
                      {detalhe.drillMode === 'programado' ? 'Programado' : 'Real'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 truncate">{subtituloSheet}</p>
                </div>
              </div>
              <button onClick={fecharDetalhe} className="shrink-0 text-slate-400 hover:text-slate-600">
                <X size={18} />
              </button>
            </div>

            {nivelAtual === 1 && detalhe.porTipo.length === 0 ? (
              <div className="flex items-center justify-center py-8 text-slate-400 text-sm">
                Sem pedidos com preço cadastrado neste período
              </div>
            ) : (
              <>
                {nivelAtual < 3 && <p className="text-[10px] text-slate-400 -mt-2">Toque em uma linha para detalhar</p>}
                <div className="space-y-0.5 max-h-64 overflow-y-auto">
                  {listaSheet.map((item, i) => (
                    <div key={i} onClick={item.onClick ?? undefined}
                      className={`flex items-center justify-between py-2 border-b border-cobeb-border gap-2 ${
                        item.onClick ? 'cursor-pointer -mx-1 px-1 rounded-lg hover:bg-cobeb-sky/60 transition-colors' : ''
                      }`}>
                      <div className="min-w-0">
                        <p className="text-sm text-cobeb-text truncate">{item.label}</p>
                        {item.sub && <p className="text-[10px] text-slate-400">{item.sub}</p>}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <div className="text-right">
                          <span className="text-sm font-semibold text-cobeb-navy block">{fmtR$(item.valor)}</span>
                          {item.pallets != null && (
                            <span className="text-[10px] text-slate-400">
                              {item.pallets.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} plt
                            </span>
                          )}
                        </div>
                        {item.onClick && <ChevronRight size={14} className="text-slate-400" />}
                      </div>
                    </div>
                  ))}
                </div>
                <div className="flex items-center justify-between pt-1 border-t-2 border-cobeb-navy/20">
                  <span className="text-sm font-bold text-cobeb-text">Total</span>
                  <div className="text-right">
                    <span className="text-sm font-bold text-cobeb-navy block">{fmtR$(totalSheet)}</span>
                    {totalCaixas != null && (
                      <span className="text-[10px] text-slate-400">
                        {totalCaixas.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} plt
                      </span>
                    )}
                  </div>
                </div>
              </>
            )}

            <button onClick={fecharDetalhe}
              className="w-full bg-[#EBF5FF] border border-cobeb-border text-slate-500 font-semibold py-3 rounded-xl text-sm">
              Fechar
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

function TooltipViagemVsBlitz({ active, payload, label }) {
  if (!active || !payload?.length) return null
  const viagens = payload.find(p => p.dataKey === 'viagens')?.value
  const blitz   = payload.find(p => p.dataKey === 'blitz')?.value
  const pct     = viagens ? Math.round((blitz ?? 0) / viagens * 100) : 0
  return (
    <div style={{
      background: '#fff', border: '1px solid #BFDBFE',
      borderRadius: 12, padding: '10px 14px', fontSize: 12, boxShadow: '0 4px 12px rgba(0,0,0,.08)',
    }}>
      <p style={{ fontWeight: 600, color: '#1E3A6E', marginBottom: 4 }}>{label}</p>
      {viagens != null && <p style={{ color: '#003DA5' }}>Viagens: <strong>{viagens}</strong></p>}
      {blitz   != null && <p style={{ color: '#7C3AED' }}>Blitz: <strong>{blitz}</strong></p>}
      {viagens > 0 && <p style={{ color: '#94A3B8', marginTop: 4 }}>{pct}% com blitz</p>}
    </div>
  )
}

function GraficoViagemVsBlitz({ data, filtros }) {
  const totalViagens = data.reduce((s, d) => s + (d.viagens ?? 0), 0)
  const totalBlitz   = data.reduce((s, d) => s + (d.blitz   ?? 0), 0)
  const semDados     = !data.length || data.every(d => !d.viagens && !d.blitz)
  const pctGeral     = totalViagens ? Math.round(totalBlitz / totalViagens * 100) : 0

  return (
    <div className="bg-white rounded-2xl border border-cobeb-border shadow-sm p-4">
      <div className="flex items-start justify-between gap-3 mb-2">
        <div>
          <h2 className="text-cobeb-text font-semibold text-sm mb-1.5">
            Viagens vs Blitz de Puxada
          </h2>
          {!semDados && (
            <div className="flex flex-wrap gap-1.5">
              <span className="text-[11px] font-semibold text-cobeb-navy bg-cobeb-sky border border-cobeb-border rounded-lg px-2 py-0.5">
                Viagens: {totalViagens}
              </span>
              <span className="text-[11px] font-semibold text-violet-700 bg-violet-50 border border-violet-200 rounded-lg px-2 py-0.5">
                Blitz: {totalBlitz}
              </span>
            </div>
          )}
        </div>
        {!semDados && totalViagens > 0 && (
          <span className="shrink-0 text-xs font-semibold text-cobeb-navy bg-cobeb-sky border border-cobeb-border rounded-lg px-2.5 py-1">
            {pctGeral}% com blitz
          </span>
        )}
      </div>
      <FiltrosTags filtros={filtros} />

      <div className="flex flex-wrap gap-4 mb-3">
        <span className="flex items-center gap-1.5 text-[10px] text-slate-500">
          <span className="w-2.5 h-2.5 rounded-sm bg-[#003DA5] inline-block" />
          Viagens com tarefa
        </span>
        <span className="flex items-center gap-1.5 text-[10px] text-slate-500">
          <span className="w-2.5 h-2.5 rounded-sm bg-violet-500 inline-block" />
          Blitz realizadas
        </span>
      </div>

      {semDados ? (
        <div className="flex items-center justify-center h-52 text-slate-400 text-sm">
          Sem dados para o período
        </div>
      ) : (
        <ResponsiveContainer width="100%" height={280}>
          <BarChart data={data} margin={{ top: 20, right: 12, left: 4, bottom: 32 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#BFDBFE" vertical={false} />
            <XAxis
              dataKey="day"
              tick={{ fontSize: 10, fill: '#94A3B8' }}
              tickLine={false}
              axisLine={{ stroke: '#BFDBFE' }}
              angle={-35}
              textAnchor="end"
              interval={0}
            />
            <YAxis
              allowDecimals={false}
              tick={{ fontSize: 10, fill: '#94A3B8' }}
              tickLine={false}
              axisLine={false}
              width={32}
            />
            <Tooltip content={<TooltipViagemVsBlitz />} cursor={{ fill: '#EBF5FF' }} />
            <Bar dataKey="viagens" name="Viagens" fill="#003DA5" radius={[4, 4, 0, 0]} maxBarSize={28}>
              <LabelList dataKey="viagens" content={renderCountLabel} />
            </Bar>
            <Bar dataKey="blitz" name="Blitz" fill="#7C3AED" radius={[4, 4, 0, 0]} maxBarSize={28}>
              <LabelList dataKey="blitz" content={renderCountLabel} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      )}
    </div>
  )
}

function AderenciaBlitzTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null
  const p = payload[0].payload
  return (
    <div style={{
      background: '#fff', border: '1px solid #BFDBFE',
      borderRadius: 12, padding: '10px 14px', fontSize: 12, boxShadow: '0 4px 12px rgba(0,0,0,.08)',
    }}>
      <p style={{ fontWeight: 600, color: '#1E3A6E', marginBottom: 4 }}>{label}</p>
      <p style={{ color: '#7C3AED', fontWeight: 700 }}>{p.pct == null ? '—' : `${p.pct}% de aderência`}</p>
      <p style={{ color: '#94A3B8', marginTop: 2 }}>{p.blitz ?? 0} blitz / {p.viagens ?? 0} viagens</p>
    </div>
  )
}

function renderPctAderLabel({ x, y, value }) {
  if (value == null) return null
  return (
    <text x={x} y={y - 8} textAnchor="middle" fontSize={10} fontWeight={600} fill="#7C3AED">
      {value}%
    </text>
  )
}

// % de aderência à blitz por período = blitz realizadas ÷ viagens com tarefa.
// Usa o MESMO dataset do Viagens vs Blitz (respeita o agrupamento da página).
function GraficoAderenciaBlitz({ data, filtros }) {
  const linha = data.map(d => ({
    day:     d.day,
    viagens: d.viagens ?? 0,
    blitz:   d.blitz   ?? 0,
    pct:     d.viagens ? Math.round((d.blitz ?? 0) / d.viagens * 100) : null,
  }))
  const totViagens = data.reduce((s, d) => s + (d.viagens ?? 0), 0)
  const totBlitz   = data.reduce((s, d) => s + (d.blitz   ?? 0), 0)
  const media      = totViagens ? Math.round(totBlitz / totViagens * 100) : null
  const semDados   = !linha.some(d => d.pct != null)

  return (
    <div className="bg-white rounded-2xl border border-cobeb-border shadow-sm p-4">
      <div className="flex items-center justify-between gap-3 mb-4">
        <h2 className="text-cobeb-text font-semibold text-sm">
          % de Aderência à Blitz de Puxada — Blitz ÷ Viagens do dia
        </h2>
        {media != null && (
          <span className="shrink-0 text-xs font-semibold text-violet-700 bg-violet-50 border border-violet-200 rounded-lg px-2.5 py-1">
            Média: {media}%
          </span>
        )}
      </div>
      <FiltrosTags filtros={filtros} />

      {semDados ? (
        <div className="flex items-center justify-center h-52 text-slate-400 text-sm">
          Sem dados para o período
        </div>
      ) : (
        <ResponsiveContainer width="100%" height={280}>
          <LineChart data={linha} margin={{ top: 20, right: 12, left: 4, bottom: 32 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#BFDBFE" vertical={false} />
            <XAxis
              dataKey="day"
              tick={{ fontSize: 10, fill: '#94A3B8' }}
              tickLine={false}
              axisLine={{ stroke: '#BFDBFE' }}
              angle={-35}
              textAnchor="end"
              interval={0}
            />
            <YAxis
              domain={[0, 100]}
              tickFormatter={v => `${v}%`}
              tick={{ fontSize: 10, fill: '#94A3B8' }}
              tickLine={false}
              axisLine={false}
              width={40}
            />
            <Tooltip content={<AderenciaBlitzTooltip />} />
            {media != null && (
              <ReferenceLine
                y={media}
                stroke="#003DA5"
                strokeDasharray="5 3"
                strokeWidth={1.5}
                label={{ value: `⌀ ${media}%`, position: 'insideTopRight', fontSize: 10, fill: '#003DA5', fontWeight: 600 }}
              />
            )}
            <Line
              type="monotone"
              dataKey="pct"
              stroke="#7C3AED"
              strokeWidth={2}
              dot={{ r: 4, fill: '#7C3AED', strokeWidth: 0 }}
              activeDot={{ r: 6 }}
              connectNulls
            >
              <LabelList dataKey="pct" content={renderPctAderLabel} />
            </Line>
          </LineChart>
        </ResponsiveContainer>
      )}
    </div>
  )
}

function ParetoBlitzTooltip({ active, payload }) {
  if (!active || !payload?.length) return null
  const p = payload[0].payload
  return (
    <div style={{
      background: '#fff', border: '1px solid #BFDBFE',
      borderRadius: 12, padding: '10px 14px', fontSize: 12, boxShadow: '0 4px 12px rgba(0,0,0,.08)',
    }}>
      <p style={{ fontWeight: 600, color: '#1E3A6E', marginBottom: 4 }}>{p.motivo}</p>
      <p style={{ color: '#7C3AED', fontWeight: 700 }}>{fmtPct1(p.pct)} dos apontamentos</p>
      <p style={{ color: '#94A3B8', marginTop: 2 }}>{p.qtd} apontamento{p.qtd !== 1 ? 's' : ''} · acumulado {p.acumulado}%</p>
    </div>
  )
}

// Pareto: barras = % de cada motivo (maior → menor) + linha de % acumulado.
// Clicar numa barra seleciona o motivo e abre o drill de placas abaixo.
function GraficoParetoBlitz({ data, filtros, motivoSel, onMotivoClick }) {
  const semDados = !data.length

  return (
    <div className="bg-white rounded-2xl border border-cobeb-border shadow-sm p-4">
      <h2 className="text-cobeb-text font-semibold text-sm mb-1">
        Pareto — Maiores Motivos de Apontamento de Blitz
      </h2>
      <p className="text-slate-400 text-xs mb-3">% de cada motivo sobre o total de apontamentos (com anomalia) + acumulado. Toque numa barra para ver as placas do motivo.</p>
      <FiltrosTags filtros={filtros} />

      {semDados ? (
        <div className="flex items-center justify-center h-52 text-slate-400 text-sm">
          Sem apontamentos de blitz no período
        </div>
      ) : (
        <ResponsiveContainer width="100%" height={340}>
          <ComposedChart data={data} margin={{ top: 20, right: 40, left: 4, bottom: 84 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#BFDBFE" vertical={false} />
            <XAxis
              dataKey="motivo"
              tick={{ fontSize: 10, fill: '#94A3B8' }}
              tickLine={false}
              axisLine={{ stroke: '#BFDBFE' }}
              angle={-35}
              textAnchor="end"
              interval={0}
              height={84}
            />
            <YAxis
              yAxisId="left"
              tickFormatter={v => `${v}%`}
              tick={{ fontSize: 10, fill: '#94A3B8' }}
              tickLine={false}
              axisLine={false}
              width={40}
            />
            <YAxis
              yAxisId="right"
              orientation="right"
              domain={[0, 100]}
              tickFormatter={v => `${v}%`}
              tick={{ fontSize: 10, fill: '#94A3B8' }}
              tickLine={false}
              axisLine={false}
              width={40}
            />
            <Tooltip content={<ParetoBlitzTooltip />} cursor={{ fill: '#F5F3FF' }} />
            <Bar yAxisId="left" dataKey="pct" name="% dos apontamentos" radius={[4, 4, 0, 0]} maxBarSize={48}
              cursor="pointer" onClick={p => onMotivoClick?.(p)}>
              {data.map((d, i) => (
                <Cell key={i} fill={!motivoSel || d.id === motivoSel ? '#7C3AED' : '#DDD6FE'} />
              ))}
              <LabelList dataKey="pct" position="top" formatter={v => fmtPct1(v)} style={{ fontSize: 9, fill: '#5B21B6', fontWeight: 600 }} />
            </Bar>
            <Line yAxisId="right" type="monotone" dataKey="acumulado" name="Acumulado" stroke="#003DA5" strokeWidth={2} dot={{ r: 3, fill: '#003DA5', strokeWidth: 0 }}>
              <LabelList dataKey="acumulado" position="top" formatter={v => `${v}%`} style={{ fontSize: 9, fill: '#003DA5', fontWeight: 600 }} />
            </Line>
          </ComposedChart>
        </ResponsiveContainer>
      )}
    </div>
  )
}

function BlitzPlacaTooltip({ active, payload }) {
  if (!active || !payload?.length) return null
  const p = payload[0].payload
  return (
    <div style={{
      background: '#fff', border: '1px solid #BFDBFE',
      borderRadius: 12, padding: '10px 14px', fontSize: 12, boxShadow: '0 4px 12px rgba(0,0,0,.08)',
    }}>
      <p style={{ fontWeight: 600, color: '#1E3A6E', marginBottom: 4 }}>{p.placa}</p>
      <p style={{ color: '#7C3AED', fontWeight: 700 }}>{fmtPct1(p.pct)} dos apontamentos</p>
      <p style={{ color: '#94A3B8', marginTop: 2 }}>{p.qtd} apontamento{p.qtd !== 1 ? 's' : ''} · acumulado {p.acumulado}%</p>
    </div>
  )
}

// Drill do Pareto (horizontal): placas em barras de % (maior → menor) + linha de
// % acumulado. Segue os mesmos filtros da página.
function GraficoBlitzPlacas({ data, filtros }) {
  const { placas, motivoLabel, total } = data
  const semPlacas = placas.length === 0

  return (
    <div className="bg-white rounded-2xl border border-cobeb-border shadow-sm p-4">
      <h2 className="text-cobeb-text font-semibold text-sm mb-1">
        Pareto de Placas por Motivo de Blitz — {motivoLabel ?? 'Todos os motivos'}
      </h2>
      <p className="text-slate-400 text-xs mb-3">
        {motivoLabel
          ? `% de impacto de cada placa sobre o motivo (${total} apontamento${total !== 1 ? 's' : ''}) + acumulado. Toque na barra do motivo no Pareto para voltar a todos.`
          : `% de impacto de cada placa sobre o total de apontamentos (${total} no período) + acumulado. Toque num motivo do Pareto para filtrar.`}
      </p>
      <FiltrosTags filtros={filtros} />

      {semPlacas ? (
        <div className="flex items-center justify-center h-52 text-slate-400 text-sm">
          {motivoLabel ? 'Sem placas para este motivo no período' : 'Sem apontamentos de blitz no período'}
        </div>
      ) : (
        <ResponsiveContainer width="100%" height={340}>
          <ComposedChart data={placas} margin={{ top: 20, right: 40, left: 4, bottom: 84 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#BFDBFE" vertical={false} />
            <XAxis
              dataKey="placa"
              tick={{ fontSize: 10, fill: '#94A3B8' }}
              tickLine={false}
              axisLine={{ stroke: '#BFDBFE' }}
              angle={-35}
              textAnchor="end"
              interval={0}
              height={84}
            />
            <YAxis
              yAxisId="left"
              tickFormatter={v => `${v}%`}
              tick={{ fontSize: 10, fill: '#94A3B8' }}
              tickLine={false}
              axisLine={false}
              width={40}
            />
            <YAxis
              yAxisId="right"
              orientation="right"
              domain={[0, 100]}
              tickFormatter={v => `${v}%`}
              tick={{ fontSize: 10, fill: '#94A3B8' }}
              tickLine={false}
              axisLine={false}
              width={40}
            />
            <Tooltip content={<BlitzPlacaTooltip />} cursor={{ fill: '#F5F3FF' }} />
            <Bar yAxisId="left" dataKey="pct" radius={[4, 4, 0, 0]} maxBarSize={48}>
              {placas.map((p, i) => <Cell key={i} fill={p.cor} />)}
              <LabelList dataKey="pct" position="top" formatter={v => fmtPct1(v)} style={{ fontSize: 9, fill: '#5B21B6', fontWeight: 600 }} />
            </Bar>
            <Line yAxisId="right" type="monotone" dataKey="acumulado" name="Acumulado" stroke="#003DA5" strokeWidth={2} dot={{ r: 3, fill: '#003DA5', strokeWidth: 0 }}>
              <LabelList dataKey="acumulado" position="top" formatter={v => `${v}%`} style={{ fontSize: 9, fill: '#003DA5', fontWeight: 600 }} />
            </Line>
          </ComposedChart>
        </ResponsiveContainer>
      )}
    </div>
  )
}

// ── Estilos ───────────────────────────────────────────────────────────────────

const selCls   = 'bg-white border border-cobeb-border rounded-xl px-3 py-2 text-cobeb-text text-xs focus:outline-none focus:border-cobeb-blue appearance-none cursor-pointer w-full'
const dateCls  = 'flex-1 bg-white border border-cobeb-border rounded-xl px-3 py-1.5 text-cobeb-text text-xs focus:outline-none focus:border-cobeb-blue [color-scheme:light]'

const DEFAULT_FIM    = new Date().toISOString().slice(0, 10)
const DEFAULT_INICIO = new Date(Date.now() - 10 * 24 * 3600000).toISOString().slice(0, 10)

const LABEL_AGRUP = { dia: 'por Dia', semana: 'por Semana', mes: 'por Mês', ano: 'por Ano' }

// ── Componente principal ──────────────────────────────────────────────────────

export default function Dashboard({ mode = 'armazem' }) {
  // dados
  const [viagens,             setViagens]             = useState([])
  const [portariaMap,         setPortariaMap]         = useState({})
  const [fabricaViagemMap,    setFabricaViagemMap]    = useState({})
  const [dispersaoMap,        setDispersaoMap]        = useState({})
  const [loading,             setLoading]             = useState(true)
  const [mktpViagens,         setMktpViagens]         = useState([])
  const [filtroEntradaManual, setFiltroEntradaManual] = useState(false)
  const [planejadoMap,        setPlanejadoMap]        = useState({})
  const [pedPorDia,           setPedPorDia]           = useState({})
  const [realizadoViagens,    setRealizadoViagens]    = useState([])
  const [rawPeds,             setRawPeds]             = useState([])
  const [tarefasBlitz,        setTarefasBlitz]        = useState([])
  const [blitzApontamentos,   setBlitzApontamentos]   = useState([])   // { tarefa_id, motivo_id } p/ o Pareto de motivos
  const [motivosBlitz,        setMotivosBlitz]        = useState([])   // { id, descricao } — rótulos dos motivos de blitz
  const [precosMap,           setPrecosMap]           = useState({ Pratic: {}, Cheia: {} })
  const [catMap,              setCatMap]              = useState({})
  const [furoJustMap,         setFuroJustMap]         = useState({})   // pedido_id (furo) -> { motivo_id, cavalo_id }
  const [motivosFuro,         setMotivosFuro]         = useState([])   // { id, descricao, responsabilidade }
  const [furoMotivoSel,       setFuroMotivoSel]       = useState('')   // filtro local do gráfico de placas (motivo)
  const [blitzMotivoSel,      setBlitzMotivoSel]      = useState(null) // motivo clicado no Pareto -> drill de placas

  // opções dos filtros
  const [optUnidades,  setOptUnidades]  = useState([])
  const [optFabricas,  setOptFabricas]  = useState([])
  const [optCavalos,   setOptCavalos]   = useState([])
  const [turnosMap,    setTurnosMap]    = useState({})
  const [todoCavalos,  setTodoCavalos]  = useState([])
  const [todaCarretas, setTodaCarretas] = useState([])

  // valores dos filtros
  const [dataInicio,       setDataInicio]       = useState(DEFAULT_INICIO)
  const [dataFim,          setDataFim]          = useState(DEFAULT_FIM)
  const [filtroUnidade,    setFiltroUnidade]    = useState('')
  const [filtroFrota,      setFiltroFrota]      = useState('')
  const [filtroFabrica,    setFiltroFabrica]    = useState('')
  const [filtroCavalo,     setFiltroCavalo]     = useState('')
  const [filtroTurno,      setFiltroTurno]      = useState('')
  const [filtroAgrupamento, setFiltroAgrupamento] = useState('dia')

  // opções dos selects — carregadas uma vez
  useEffect(() => {
    async function loadOpts() {
      const [{ data: u }, { data: f }, { data: c }, { data: turnData }, { data: todoCav }, { data: todoCar }, { data: precosData }, { data: motData }, { data: motBlitzData }] = await Promise.all([
        supabase.from('unidades').select('id, nome').eq('tipo', 'revenda').eq('ativo', true).order('nome'),
        supabase.from('unidades').select('id, nome, codigo_ambev').eq('tipo', 'fabrica').eq('ativo', true).order('nome'),
        supabase.from('cavalos').select('id, placa, tipo').eq('ativo', true).order('placa'),
        supabase.from('turnos').select('unidade_id, nome, hora_inicio, hora_fim').eq('ativo', true),
        supabase.from('cavalos').select('id, placa, tipo, ativo, em_manutencao, desligado, unidade_id').order('placa'),
        supabase.from('carretas').select('id, placa, tipo, ativo, em_manutencao, desligado').order('placa'),
        supabase.from('precos_fabrica').select('codigo, tabela, preco_total, data_vigencia, data_fim_vigencia').not('data_vigencia', 'is', null).order('data_vigencia', { ascending: false }).limit(100000),
        // Motivos de furo — TODOS (inclusive inativos) p/ mapear responsabilidade de justificativas antigas
        supabase.from('motivos_furo').select('id, descricao, responsabilidade'),
        // Motivos de blitz — rótulos do Pareto de apontamentos
        supabase.from('motivos_blitz').select('id, descricao'),
      ])
      if (u) setOptUnidades(u)
      if (f) setOptFabricas(f)
      if (c) setOptCavalos(c)
      if (todoCav) setTodoCavalos(todoCav)
      if (todoCar) setTodaCarretas(todoCar)
      if (motData) setMotivosFuro(motData)
      if (motBlitzData) setMotivosBlitz(motBlitzData)
      if (turnData) {
        const tMap = {}
        turnData.forEach(t => {
          if (!tMap[t.unidade_id]) tMap[t.unidade_id] = []
          tMap[t.unidade_id].push(t)
        })
        setTurnosMap(tMap)
      }
      if (precosData) {
        const pMap = { Pratic: {}, Cheia: {} }
        // dados chegam ORDER BY data_vigencia DESC — arrays já ficam em ordem decrescente
        precosData.forEach(p => {
          if (!pMap[p.tabela]) pMap[p.tabela] = {}
          if (!pMap[p.tabela][p.codigo]) pMap[p.tabela][p.codigo] = []
          pMap[p.tabela][p.codigo].push({
            data_vigencia:     p.data_vigencia,
            data_fim_vigencia: p.data_fim_vigencia,
            preco_total:       p.preco_total,
          })
        })
        setPrecosMap(pMap)
      }
    }
    loadOpts()
  }, [])

  // auto-ajuste do período ao mudar agrupamento
  useEffect(() => {
    const today   = new Date()
    const todayStr = today.toISOString().slice(0, 10)

    if (filtroAgrupamento === 'dia') {
      setDataInicio(new Date(Date.now() - 10 * 24 * 3600000).toISOString().slice(0, 10))
      setDataFim(todayStr)
    } else if (filtroAgrupamento === 'ano') {
      setDataInicio('2020-01-01')
      setDataFim(todayStr)
    } else if (filtroAgrupamento === 'mes') {
      setDataInicio(`${today.getFullYear()}-01-01`)
      setDataFim(todayStr)
    } else if (filtroAgrupamento === 'semana') {
      const dow         = today.getDay() // 0=Dom
      const sinceMonday = dow === 0 ? 6 : dow - 1
      const thisMonday  = new Date(today)
      thisMonday.setDate(today.getDate() - sinceMonday)
      const lastMonday  = new Date(thisMonday)
      lastMonday.setDate(thisMonday.getDate() - 7)
      const lastSunday  = new Date(thisMonday)
      lastSunday.setDate(thisMonday.getDate() - 1)
      setDataInicio(lastMonday.toISOString().slice(0, 10))
      setDataFim(lastSunday.toISOString().slice(0, 10))
    }
  }, [filtroAgrupamento])

  // metas do dashboard — carregadas uma vez do Supabase
  useEffect(() => {
    supabase
      .from('dashboard_configs')
      .select('valor')
      .eq('chave', 'planejado_viagens')
      .maybeSingle()
      .then(({ data }) => { if (data?.valor) setPlanejadoMap(data.valor) })
  }, [])

  // dados — recarregam quando o período muda
  useEffect(() => { carregar() }, [dataInicio, dataFim])
  useEffect(() => { carregarMktp() }, [dataInicio, dataFim])

  async function carregarMktp() {
    const { data } = await supabase
      .from('portaria_atendimentos')
      .select('id, unidade_id, placa_cavalo, placa_carreta, dt_entrada, dt_saida, unidade:unidades(id, nome)')
      .eq('tipo', 'marketplace')
      .is('viagem_id', null)
      .is('excluido_em', null)
      .gte('dt_entrada', dataInicio + 'T00:00:00')
      .lte('dt_entrada', dataFim + 'T23:59:59')
      .order('dt_entrada')
    setMktpViagens((data ?? []).map(atend => ({
      id: atend.id,
      dt_saida_revenda:   atend.dt_entrada,
      dt_chegada_revenda: null,
      dt_chegada_fabrica: null,
      dt_saida_fabrica:   null,
      unidade: atend.unidade,
      cavalo:  atend.placa_cavalo ? { placa: atend.placa_cavalo, tipo: null } : null,
      _tmaRev: diffMin(atend.dt_entrada, atend.dt_saida),
      _tmv: null, _tmaFab: null, _aguardo: null,
      _turno: '—',
    })))
  }

  async function carregar() {
    setLoading(true)

    const [{ data: vData }, { data: rawPedsData }, { data: realizadoRaw }, { data: tarefasData }, { data: apontData }] = await Promise.all([
      supabase
        .from('viagens')
        .select(`
          id,
          dt_saida_revenda, dt_chegada_fabrica, dt_saida_fabrica,
          dt_chegada_revenda, dt_saida_entrega,
          unidade:unidades(id, nome),
          cavalo:cavalos(id, placa, tipo)
        `)
        .not('dt_saida_revenda', 'is', null)
        .gte('dt_saida_revenda', dataInicio + 'T00:00:00')
        .lte('dt_saida_revenda', dataFim + 'T23:59:59')
        .order('dt_saida_revenda'),
      supabase
        .from('pedidos')
        .select('id, data_puxada, qtde_pallets, qtde_skus, embalagem, cod_produto, status, viagem_id, codigo_fabrica, unidade_id')
        .gte('data_puxada', dataInicio)
        .lte('data_puxada', dataFim)
        .not('qtde_pallets', 'is', null)
        .gt('qtde_pallets', 0)
        .neq('status', 'cancelado')
        .order('data_puxada', { ascending: false })
        .limit(200000),
      supabase
        .from('pedidos')
        .select('data_puxada, numero_pedido, unidade_id')
        .eq('status', 'realizado')
        .is('viagem_id', null)
        .not('data_puxada', 'is', null)
        .not('codigo_fabrica', 'is', null)
        .gte('data_puxada', dataInicio)
        .lte('data_puxada', dataFim)
        .limit(100000),   // sem isto o Supabase corta em 1.000 linhas (teto padrão)
      supabase
        .from('tarefas')
        .select('id, viagem_id, blitz_concluida, created_at')
        .not('viagem_id', 'is', null)
        .gte('created_at', dataInicio + 'T00:00:00')
        .lte('created_at', dataFim + 'T23:59:59'),
      // Apontamentos de blitz COM anomalia no período — fonte do Pareto de motivos
      supabase
        .from('blitz_apontamentos')
        .select('tarefa_id, motivo_id, created_at')
        .eq('sem_anomalia', false)
        .not('motivo_id', 'is', null)
        .gte('created_at', dataInicio + 'T00:00:00')
        .lte('created_at', dataFim + 'T23:59:59')
        .limit(100000),
    ])

    const ppdMap = {}
    ;(rawPedsData ?? []).forEach(p => {
      if (!p.data_puxada) return
      const iso = p.data_puxada.slice(0, 10)
      ppdMap[iso] = (ppdMap[iso] || 0) + (p.qtde_pallets || 0)
    })
    setPedPorDia(ppdMap)
    setRawPeds(rawPedsData ?? [])

    // Justificativas dos furos do período (pedido_id -> { motivo_id, cavalo_id }) p/ gráficos de furo
    const furoIds = (rawPedsData ?? []).filter(p => p.status === 'furo').map(p => p.id)
    const jMap = {}
    if (furoIds.length) {
      // .in() em lotes: furos acumulam no tempo; numa só URL estoura ~24KB → HTTP 400
      const jData = await fetchInChunks(furoIds, chunk =>
        supabase
          .from('pedido_furo_justificativa')
          .select('pedido_id, motivo_id, cavalo_id')
          .in('pedido_id', chunk))
      ;(jData ?? []).forEach(j => { jMap[j.pedido_id] = { motivo_id: j.motivo_id, cavalo_id: j.cavalo_id } })
    }
    setFuroJustMap(jMap)
    setRealizadoViagens(realizadoRaw ?? [])
    setTarefasBlitz(tarefasData ?? [])
    setBlitzApontamentos(apontData ?? [])

    // catálogo carregado sob demanda: só os SKUs do período atual
    const uniqueSkus = [...new Set((rawPedsData ?? []).map(p => p.cod_produto).filter(Boolean))]
    if (uniqueSkus.length) {
      const { data: catData } = await supabase
        .from('produtos_catalogo')
        .select('codigo, descricao, tipo_marca, caixas_pallet, nr_fator_conversao')
        .in('codigo', uniqueSkus)
      if (catData) {
        const cMap = {}
        catData.forEach(c => { cMap[c.codigo] = c })
        setCatMap(cMap)
      }
    }

    const vids = (vData ?? []).map(v => v.id)

    if (!vids.length) {
      setViagens([]); setPortariaMap({}); setFabricaViagemMap({}); setDispersaoMap({})
      setLoading(false)
      return
    }

    // .in() em lotes: vids = todas as viagens do intervalo (pode ser um ano);
    // numa só URL estoura o teto de ~24KB do servidor (HTTP 400 engolido).
    const [pData, pedData, dispData] = await Promise.all([
      fetchInChunks(vids, chunk =>
        supabase
          .from('portaria_atendimentos')
          .select('viagem_id, dt_entrada, dt_saida')
          .in('viagem_id', chunk)
          .is('excluido_em', null)),
      fetchInChunks(vids, chunk =>
        supabase
          .from('pedidos')
          .select('viagem_id, codigo_fabrica')
          .in('viagem_id', chunk)
          .not('codigo_fabrica', 'is', null)),
      fetchInChunks(vids, chunk =>
        supabase
          .from('viagens_dispersao')
          .select('viagem_id, metrica')
          .in('viagem_id', chunk)),
    ])

    const pMap = {}
    ;(pData ?? []).forEach(p => { pMap[p.viagem_id] = p })

    const fabVMap = {}
    ;(pedData ?? []).forEach(p => {
      if (!fabVMap[p.viagem_id]) fabVMap[p.viagem_id] = new Set()
      fabVMap[p.viagem_id].add(p.codigo_fabrica)
    })

    const dMap = {}
    ;(dispData ?? []).forEach(d => {
      if (!dMap[d.viagem_id]) dMap[d.viagem_id] = new Set()
      dMap[d.viagem_id].add(d.metrica)
    })

    setViagens(vData ?? [])
    setPortariaMap(pMap)
    setFabricaViagemMap(fabVMap)
    setDispersaoMap(dMap)
    setLoading(false)
  }

  // filtros client-side + métricas pré-computadas
  const rows = useMemo(() => {
    if (filtroEntradaManual) {
      return mktpViagens.filter(v => {
        if (filtroUnidade && v.unidade?.id !== filtroUnidade) return false
        return true
      })
    }

    const fabCodigo = filtroFabrica
      ? optFabricas.find(f => f.id === filtroFabrica)?.codigo_ambev ?? null
      : null

    return viagens
      .map(v => {
        const p    = portariaMap[v.id]
        const disp = dispersaoMap[v.id]
        return {
          ...v,
          _turno:   resolverTurno(v.dt_chegada_revenda, turnosMap[v.unidade?.id] ?? []),
          _tmv:     disp?.has('tmv')     ? null : diffMin(v.dt_saida_revenda,   p?.dt_saida),
          _tmaRev:  disp?.has('tma_rev') ? null : diffMin(v.dt_chegada_revenda,  p?.dt_saida),
          _tmaFab:  disp?.has('tma_fab') ? null : diffMin(v.dt_chegada_fabrica,  v.dt_saida_fabrica),
          _aguardo: disp?.has('aguardo') ? null : diffMin(v.dt_chegada_revenda,  p?.dt_entrada),
        }
      })
      .filter(v => {
        if (filtroUnidade && v.unidade?.id !== filtroUnidade) return false
        if (filtroFrota   && v.cavalo?.tipo !== filtroFrota)  return false
        if (filtroCavalo  && v.cavalo?.id   !== filtroCavalo) return false
        if (fabCodigo && !fabricaViagemMap[v.id]?.has(fabCodigo)) return false
        if (filtroTurno && v._turno !== `Turno ${filtroTurno}`)   return false
        return true
      })
  }, [viagens, mktpViagens, filtroEntradaManual, portariaMap, fabricaViagemMap, dispersaoMap, turnosMap, filtroUnidade, filtroFrota, filtroCavalo, filtroFabrica, filtroTurno, optFabricas])

  // Somente viagens fábrica (com pedido Ambev vinculado) para o gráfico Planejado vs Real.
  // Viagens de transferência (COBEB→COBEB, sem codigo_fabrica) ficam de fora.
  const rowsPVR = useMemo(() => {
    if (filtroEntradaManual) return rows
    return rows.filter(v => fabricaViagemMap[v.id] != null)
  }, [rows, fabricaViagemMap, filtroEntradaManual])

  const dadosTMV        = useMemo(() => groupRows(rows, r => r._tmv,     filtroAgrupamento), [rows, filtroAgrupamento])
  const dadosTMARev     = useMemo(() => groupRows(rows, r => r._tmaRev,  filtroAgrupamento), [rows, filtroAgrupamento])
  const dadosTMAFab     = useMemo(() => groupRows(rows, r => r._tmaFab,  filtroAgrupamento), [rows, filtroAgrupamento])
  const dadosAguardo    = useMemo(() => groupRows(rows, r => r._aguardo, filtroAgrupamento), [rows, filtroAgrupamento])
  const dadosHistograma  = useMemo(() => groupBySlot(rows), [rows])

  const dadosViagemVsBlitz = useMemo(() => {
    const rowIds = new Set(rows.map(v => v.id))
    const tf = tarefasBlitz.filter(t => t.viagem_id && rowIds.has(t.viagem_id))

    const makeKey = created_at => {
      if (!created_at) return null
      const d = new Date(created_at)
      if (filtroAgrupamento === 'dia') {
        const dd = String(d.getDate()).padStart(2, '0')
        const mm = String(d.getMonth() + 1).padStart(2, '0')
        return `${dd}/${mm}`
      }
      if (filtroAgrupamento === 'semana') return LABEL_SEMANA[(d.getDay() + 6) % 7]
      if (filtroAgrupamento === 'mes')    return LABEL_MES[d.getMonth()]
      return String(d.getFullYear())
    }

    const map = {}
    tf.forEach(t => {
      const key = makeKey(t.created_at)
      if (!key) return
      if (!map[key]) map[key] = { viagens: 0, blitz: 0 }
      map[key].viagens++
      if (t.blitz_concluida) map[key].blitz++
    })

    if (filtroAgrupamento === 'semana') {
      return LABEL_SEMANA.map(label => ({
        day: label,
        viagens: map[label]?.viagens ?? null,
        blitz:   map[label]?.blitz   ?? null,
      }))
    }
    if (filtroAgrupamento === 'mes') {
      return LABEL_MES.map(label => ({
        day: label,
        viagens: map[label]?.viagens ?? null,
        blitz:   map[label]?.blitz   ?? null,
      }))
    }
    if (filtroAgrupamento === 'dia') {
      return Object.entries(map)
        .sort(([a], [b]) => {
          const [da, ma] = a.split('/')
          const [db, mb] = b.split('/')
          return ma !== mb ? ma.localeCompare(mb) : da.localeCompare(db)
        })
        .map(([day, counts]) => ({ day, ...counts }))
    }
    return Object.entries(map)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([day, counts]) => ({ day, ...counts }))
  }, [rows, tarefasBlitz, filtroAgrupamento])

  // Pareto dos motivos de apontamento de blitz: conta os apontamentos (com
  // anomalia) por motivo, do maior para o menor em % do total, + % acumulado.
  // Usa a mesma base filtrada do Viagens vs Blitz (tarefas das viagens do período/unidade).
  const dadosParetoBlitz = useMemo(() => {
    const rowIds = new Set(rows.map(v => v.id))
    const tfIds  = new Set(tarefasBlitz.filter(t => t.viagem_id && rowIds.has(t.viagem_id)).map(t => t.id))
    const label  = Object.fromEntries(motivosBlitz.map(m => [m.id, m.descricao]))
    const cont = {}
    for (const a of blitzApontamentos) {
      if (!a.motivo_id || !tfIds.has(a.tarefa_id)) continue
      cont[a.motivo_id] = (cont[a.motivo_id] ?? 0) + 1
    }
    const total = Object.values(cont).reduce((s, n) => s + n, 0)
    if (!total) return []
    let acc = 0
    return Object.entries(cont)
      .map(([id, qtd]) => ({ id, motivo: label[id] ?? 'Sem motivo', qtd, pct: qtd / total * 100 }))
      .sort((a, b) => b.qtd - a.qtd)
      .map(d => { acc += d.pct; return { ...d, acumulado: Math.round(acc) } })
  }, [rows, tarefasBlitz, blitzApontamentos, motivosBlitz])

  // Drill do Pareto: ao clicar num motivo, mostra as placas que o apontaram e o
  // % de impacto de cada uma SOBRE AQUELE MOTIVO (apontamentos da placa ÷ total
  // de apontamentos do motivo). Sem motivo selecionado, acumula TODOS os motivos
  // (apontamentos da placa ÷ total geral). Mesma base filtrada do Pareto (tarefas
  // das viagens do período/unidade). Placa vem da viagem da tarefa do apontamento.
  const dadosBlitzPlacas = useMemo(() => {
    const label = Object.fromEntries(motivosBlitz.map(m => [m.id, m.descricao]))

    const rowIds      = new Set(rows.map(v => v.id))
    const placaViagem = {}
    rows.forEach(v => { if (v.cavalo?.placa) placaViagem[v.id] = v.cavalo.placa })
    const placaTarefa = {}
    tarefasBlitz.forEach(t => {
      if (t.viagem_id && rowIds.has(t.viagem_id)) placaTarefa[t.id] = placaViagem[t.viagem_id] ?? 'Sem placa'
    })

    const cont = {}
    let total = 0
    for (const a of blitzApontamentos) {
      if (blitzMotivoSel && a.motivo_id !== blitzMotivoSel) continue
      if (!(a.tarefa_id in placaTarefa)) continue
      const placa = placaTarefa[a.tarefa_id]
      cont[placa] = (cont[placa] ?? 0) + 1
      total++
    }

    let acc = 0
    const placas = Object.entries(cont)
      .map(([placa, qtd]) => ({
        placa, qtd,
        pct: total ? qtd / total * 100 : 0,
        cor: placa === 'Sem placa' ? '#94A3B8' : '#7C3AED',
      }))
      .sort((a, b) => b.qtd - a.qtd)
      .map(d => { acc += d.pct; return { ...d, acumulado: Math.round(acc) } })

    const motivoLabel = blitzMotivoSel ? (label[blitzMotivoSel] ?? 'Sem motivo') : null
    return { placas, motivoLabel, total }
  }, [rows, tarefasBlitz, blitzApontamentos, blitzMotivoSel, motivosBlitz])

  const dadosOciosidade = useMemo(() => {
    // Placas que passaram em todos os filtros ativos (inclusive unidade)
    const placasOk = new Set(rows.map(v => v.cavalo?.placa).filter(Boolean))

    // Quando há filtro por unidade, usamos TODAS as viagens do período para
    // essas placas — não só as da unidade filtrada — para não criar gaps
    // artificiais entre viagens de unidades diferentes.
    const fonte = filtroUnidade
      ? viagens.filter(v =>
          v.cavalo?.placa &&
          v.dt_saida_revenda &&
          placasOk.has(v.cavalo.placa)
        )
      : rows

    const byPlaca = {}
    fonte.forEach(v => {
      const placa = v.cavalo?.placa
      if (!placa || !v.dt_saida_revenda) return
      if (!byPlaca[placa]) byPlaca[placa] = []
      byPlaca[placa].push({
        dt_saida_revenda: v.dt_saida_revenda,
        portariaSaida:    portariaMap[v.id]?.dt_saida ?? null,
      })
    })

    const result = []
    Object.entries(byPlaca).forEach(([placa, trips]) => {
      if (!placasOk.has(placa)) return // garante que só exibe placas qualificadas
      if (trips.length < 2) return
      trips.sort((a, b) => new Date(a.dt_saida_revenda) - new Date(b.dt_saida_revenda))
      const gaps = []
      for (let i = 1; i < trips.length; i++) {
        const gap = diffMin(trips[i - 1].portariaSaida, trips[i].dt_saida_revenda)
        if (gap != null && gap >= 0) gaps.push({
          gap,
          fimViagem:     trips[i - 1].portariaSaida,
          inicioProxima: trips[i].dt_saida_revenda,
        })
      }
      if (!gaps.length) return
      const avg  = Math.round(gaps.reduce((s, g) => s + g.gap, 0) / gaps.length)
      const pior = gaps.reduce((m, g) => g.gap > m.gap ? g : m, gaps[0])
      result.push({ day: placa, value: avg, count: gaps.length, _pior: pior })
    })

    return result.sort((a, b) => b.value - a.value)
  }, [rows, viagens, portariaMap, filtroUnidade])

  // ── Furo de puxada ──────────────────────────────────────────────────────────
  // Respeita período + CD + fábrica; ignora turno/frota/cavalo (a guia de
  // justificativa de furo não tem essa informação).
  const fabCodigoFuro = useMemo(
    () => filtroFabrica ? (optFabricas.find(f => f.id === filtroFabrica)?.codigo_ambev ?? null) : null,
    [filtroFabrica, optFabricas]
  )

  const dadosFuroPct = useMemo(
    () => calcFuroPct(rawPeds, catMap, filtroAgrupamento, filtroUnidade, fabCodigoFuro),
    [rawPeds, catMap, filtroAgrupamento, filtroUnidade, fabCodigoFuro]
  )

  const dadosFuroDetalhe = useMemo(() => {
    const motMap = Object.fromEntries(motivosFuro.map(m => [m.id, m]))
    const porMotivo = {}                           // descrição -> hl
    const porResp   = { fabrica: 0, revenda: 0, sem: 0 }

    rawPeds.forEach(p => {
      if (p.status !== 'furo') return
      if (filtroUnidade && p.unidade_id !== filtroUnidade) return
      if (fabCodigoFuro && p.codigo_fabrica !== fabCodigoFuro) return
      const cat = catMap[p.cod_produto]
      if (!cat) return
      const hl = (Number(p.qtde_pallets) || 0) * (cat.caixas_pallet || 0) * (cat.nr_fator_conversao || 0)
      if (hl <= 0) return

      const motivoId = furoJustMap[p.id]?.motivo_id
      const mot      = motivoId ? motMap[motivoId] : null
      const label    = mot?.descricao ?? 'Sem justificativa'
      porMotivo[label] = (porMotivo[label] || 0) + hl

      const r = mot?.responsabilidade
      if (r === 'fabrica')      porResp.fabrica += hl
      else if (r === 'revenda') porResp.revenda += hl
      else                      porResp.sem     += hl
    })

    const motivos = Object.entries(porMotivo)
      .map(([motivo, hl]) => ({ motivo, hl, cor: motivo === 'Sem justificativa' ? '#94A3B8' : '#EF4444' }))
      .sort((a, b) => b.hl - a.hl)

    const resp = [
      { name: 'Fábrica',           hl: porResp.fabrica, color: '#EF4444' },
      { name: 'Revenda',           hl: porResp.revenda, color: '#F59E0B' },
      { name: 'Sem justificativa', hl: porResp.sem,     color: '#94A3B8' },
    ].filter(r => r.hl > 0)

    const totalResp = porResp.fabrica + porResp.revenda + porResp.sem
    return { motivos, resp, totalResp }
  }, [rawPeds, catMap, motivosFuro, furoJustMap, filtroUnidade, fabCodigoFuro])

  // Base por furo com placa/tipo (FF/SPOT) + motivo — respeita período/CD/fábrica,
  // mas NÃO o filtro local de motivo (p/ as opções do dropdown ficarem estáveis).
  const furoCavaloBase = useMemo(() => {
    const motMap = Object.fromEntries(motivosFuro.map(m => [m.id, m]))
    const cavMap = Object.fromEntries(todoCavalos.map(c => [c.id, c]))
    const list   = []
    const motSet = new Map()                       // value -> label

    rawPeds.forEach(p => {
      if (p.status !== 'furo') return
      if (filtroUnidade && p.unidade_id !== filtroUnidade) return
      if (fabCodigoFuro && p.codigo_fabrica !== fabCodigoFuro) return
      const cat = catMap[p.cod_produto]
      if (!cat) return
      const hl = (Number(p.qtde_pallets) || 0) * (cat.caixas_pallet || 0) * (cat.nr_fator_conversao || 0)
      if (hl <= 0) return

      const j        = furoJustMap[p.id]
      const motivoId = j?.motivo_id || null
      const motValue = motivoId || '__sem__'
      const motLabel = motivoId ? (motMap[motivoId]?.descricao ?? '(motivo inativo)') : 'Sem justificativa'
      motSet.set(motValue, motLabel)

      const cav = j?.cavalo_id ? cavMap[j.cavalo_id] : null
      list.push({ hl, motValue, placa: cav?.placa ?? null, tipo: cav?.tipo ?? null })
    })

    const motivoOpts = [...motSet.entries()]
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label))
    return { list, motivoOpts }
  }, [rawPeds, catMap, motivosFuro, todoCavalos, furoJustMap, filtroUnidade, fabCodigoFuro])

  const dadosFuroCavalo = useMemo(() => {
    const { list } = furoCavaloBase
    const filtered = furoMotivoSel ? list.filter(f => f.motValue === furoMotivoSel) : list

    const porPlaca = {}
    const porTipo  = { FF: 0, SPOT: 0, sem: 0 }
    filtered.forEach(f => {
      const label = f.placa ?? 'Sem placa'
      porPlaca[label] = (porPlaca[label] || 0) + f.hl
      if (f.tipo === 'FF')        porTipo.FF   += f.hl
      else if (f.tipo === 'SPOT') porTipo.SPOT += f.hl
      else                        porTipo.sem  += f.hl
    })

    const placas = Object.entries(porPlaca)
      .map(([placa, hl]) => ({ placa, hl, cor: placa === 'Sem placa' ? '#94A3B8' : '#7C3AED' }))
      .sort((a, b) => b.hl - a.hl)

    const ffspot = [
      { name: 'FF',        hl: porTipo.FF,   color: '#003DA5' },
      { name: 'SPOT',      hl: porTipo.SPOT, color: '#F59E0B' },
      { name: 'Sem placa', hl: porTipo.sem,  color: '#94A3B8' },
    ].filter(r => r.hl > 0)

    return { placas, ffspot, totalFF: porTipo.FF + porTipo.SPOT + porTipo.sem }
  }, [furoCavaloBase, furoMotivoSel])

  const descFiltrosFuro = useMemo(() => {
    const fmt = iso => {
      if (!iso) return ''
      const [y, m, d] = iso.split('-')
      return `${d}/${m}/${y.slice(2)}`
    }
    const tags = []
    if (filtroAgrupamento === 'semana')    tags.push(`Semana: ${fmt(dataInicio)} – ${fmt(dataFim)}`)
    else if (filtroAgrupamento === 'mes')  tags.push(`Meses de ${dataInicio ? dataInicio.split('-')[0] : ''}`)
    else if (filtroAgrupamento === 'ano')  tags.push('Todos os anos')
    else                                   tags.push(`${fmt(dataInicio)} – ${fmt(dataFim)}`)
    if (filtroUnidade) {
      const u = optUnidades.find(u => u.id === filtroUnidade)
      if (u) tags.push(`CD: ${u.nome}`)
    }
    if (filtroFabrica) {
      const f = optFabricas.find(f => f.id === filtroFabrica)
      if (f) tags.push(`Fábrica: ${f.nome}`)
    }
    return tags
  }, [filtroAgrupamento, dataInicio, dataFim, filtroUnidade, filtroFabrica, optUnidades, optFabricas])

  const descFiltros = useMemo(() => {
    const fmt = iso => {
      if (!iso) return ''
      const [y, m, d] = iso.split('-')
      return `${d}/${m}/${y.slice(2)}`
    }
    const tags = []

    if (filtroAgrupamento === 'semana') {
      tags.push(`Semana: ${fmt(dataInicio)} – ${fmt(dataFim)}`)
    } else if (filtroAgrupamento === 'mes') {
      const ano = dataInicio ? dataInicio.split('-')[0] : new Date().getFullYear()
      tags.push(`Meses de ${ano}`)
    } else if (filtroAgrupamento === 'ano') {
      tags.push('Todos os anos')
    } else {
      tags.push(`${fmt(dataInicio)} – ${fmt(dataFim)}`)
    }

    if (filtroUnidade) {
      const u = optUnidades.find(u => u.id === filtroUnidade)
      if (u) tags.push(`CD: ${u.nome}`)
    }
    if (filtroFabrica) {
      const f = optFabricas.find(f => f.id === filtroFabrica)
      if (f) tags.push(`Fábrica: ${f.nome}`)
    }
    if (filtroFrota)  tags.push(`Frota: ${filtroFrota}`)
    if (filtroCavalo) {
      const c = optCavalos.find(c => c.id === filtroCavalo)
      if (c) tags.push(`Cavalo: ${c.placa}`)
    }
    if (filtroTurno)          tags.push(`Turno ${filtroTurno}`)
    if (filtroEntradaManual)  tags.push('Entrada Manual')

    return tags
  }, [filtroAgrupamento, dataInicio, dataFim, filtroUnidade, filtroFabrica, filtroFrota, filtroCavalo, filtroTurno, filtroEntradaManual, optUnidades, optFabricas, optCavalos])

  const temFiltro   = filtroUnidade || filtroFrota || filtroFabrica || filtroCavalo || filtroTurno || filtroEntradaManual
  const datesLocked = filtroAgrupamento !== 'dia'
  const [filtrosVisiveis, setFiltrosVisiveis] = useState(true)
  // sub-guia ativa vem da URL (?sub=), setada pelo menu lateral; sem ela, a primeira
  const [searchParams] = useSearchParams()
  const subAba = searchParams.get('sub') || SUBABAS[mode]?.[0]?.id || null

  // Sub-guias dinâmicas: uma por KPI cadastrado (só no Dashboard Puxada).
  const kpiTabs  = useKpiTabs()
  const isKpiTab = mode === 'puxada' && !!subAba?.startsWith(KPI_TAB_PREFIX)
  const kpiAtual = isKpiTab ? kpiTabs.find(t => t.id === subAba) : null
  // KPIs "Cancelamento" e "Furo de Puxada": não são guia própria — os gráficos
  // entram no fim da aba Furo (Cancelamento primeiro, Furo de Puxada abaixo).
  const kpiCancel = kpiTabs.find(t => ehCancelamento(t.label))
  const kpiFuro   = kpiTabs.find(t => ehFuro(t.label))

  function resetFiltros() {
    setFiltroUnidade(''); setFiltroFrota(''); setFiltroFabrica(''); setFiltroCavalo(''); setFiltroTurno('')
    setFiltroEntradaManual(false)
  }

  const lbl = LABEL_AGRUP[filtroAgrupamento]

  // Filtros da página não se aplicam à sub-guia Estoque (o GraficosAgenteMarcacao
  // tem filtros próprios) nem ao modo Comercial — ocultamos neles para não confundir.
  const semFiltrosPagina = mode === 'comercial' || (mode === 'puxada' && subAba === 'estoque') || isKpiTab

  return (
    <DashboardLayout>
      <div className="px-4 pt-5 pb-8 space-y-5">

        {/* ── Filtros ──────────────────────────────────────────────────────── */}
        {!semFiltrosPagina && <div className="bg-white rounded-2xl border border-cobeb-border shadow-sm overflow-hidden">
          {/* Cabeçalho do card — sempre visível */}
          <button
            onClick={() => setFiltrosVisiveis(v => !v)}
            className="w-full flex items-center justify-between px-4 py-3 hover:bg-cobeb-sky/50 transition-colors"
          >
            <div className="flex items-center gap-2 text-cobeb-text text-xs font-semibold">
              <SlidersHorizontal size={13} />
              Filtros
              {temFiltro && (
                <span className="bg-cobeb-navy text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full">
                  {[filtroUnidade, filtroFrota, filtroFabrica, filtroCavalo, filtroTurno].filter(Boolean).length + (filtroEntradaManual ? 1 : 0)}
                </span>
              )}
            </div>
            <span className="text-slate-400 text-[10px]">{filtrosVisiveis ? 'Ocultar' : 'Mostrar'}</span>
          </button>

        {filtrosVisiveis && <div className="px-4 pb-4 space-y-3">

          {/* Agrupamento */}
          <div className="flex gap-1.5">
            {[['dia', 'Por Dia'], ['semana', 'Semana'], ['mes', 'Mês'], ['ano', 'Ano']].map(([val, label]) => (
              <button key={val} onClick={() => setFiltroAgrupamento(val)}
                className={`flex-1 py-2 rounded-xl text-xs font-semibold border transition-colors ${
                  filtroAgrupamento === val
                    ? 'bg-cobeb-navy text-white border-cobeb-navy'
                    : 'bg-white text-slate-500 border-cobeb-border hover:border-cobeb-blue/40'
                }`}>
                {label}
              </button>
            ))}
          </div>

          {/* Período — visível apenas no modo Por Dia */}
          {!datesLocked && (
            <div className="flex items-center gap-2">
              <input type="date" value={dataInicio} max={dataFim || undefined}
                onChange={e => setDataInicio(e.target.value)} className={dateCls} />
              <span className="text-slate-400 text-xs shrink-0">até</span>
              <input type="date" value={dataFim} min={dataInicio || undefined}
                onChange={e => setDataFim(e.target.value)} className={dateCls} />
            </div>
          )}

          {/* Unidade + Fábrica */}
          <div className="grid grid-cols-2 gap-2">
            <select value={filtroUnidade} onChange={e => setFiltroUnidade(e.target.value)} className={selCls}>
              <option value="">Todos os CDs</option>
              {optUnidades.map(u => <option key={u.id} value={u.id}>{u.nome}</option>)}
            </select>
            <select value={filtroFabrica} onChange={e => setFiltroFabrica(e.target.value)} className={selCls}>
              <option value="">Todas as fábricas</option>
              {optFabricas.map(f => <option key={f.id} value={f.id}>{f.nome}</option>)}
            </select>
          </div>

          {/* Cavalo + Frota */}
          <div className="grid grid-cols-2 gap-2">
            <select value={filtroCavalo} onChange={e => setFiltroCavalo(e.target.value)} className={selCls}>
              <option value="">Todos os cavalos</option>
              {optCavalos.map(c => (
                <option key={c.id} value={c.id}>{c.placa} ({c.tipo})</option>
              ))}
            </select>
            <div className="flex gap-1.5">
              {[['', 'Todos'], ['FF', 'FF'], ['SPOT', 'SPOT']].map(([val, label]) => (
                <button key={val} onClick={() => setFiltroFrota(val)}
                  className={`flex-1 py-2 rounded-xl text-xs font-semibold border transition-colors ${
                    filtroFrota === val
                      ? 'bg-cobeb-navy text-white border-cobeb-navy'
                      : 'bg-white text-slate-500 border-cobeb-border hover:border-cobeb-blue/40'
                  }`}>
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Turno */}
          <div className="flex gap-1.5">
            {[['', 'Todos os turnos'], ['A', 'Turno A'], ['B', 'Turno B'], ['C', 'Turno C']].map(([val, label]) => (
              <button key={val} onClick={() => setFiltroTurno(val)}
                className={`flex-1 py-2 rounded-xl text-xs font-semibold border transition-colors ${
                  filtroTurno === val
                    ? 'bg-cobeb-navy text-white border-cobeb-navy'
                    : 'bg-white text-slate-500 border-cobeb-border hover:border-cobeb-blue/40'
                }`}>
                {label}
              </button>
            ))}
          </div>

          {/* Entrada Manual */}
          <button
            onClick={() => setFiltroEntradaManual(v => !v)}
            className={`w-full py-2 rounded-xl text-xs font-semibold border transition-colors ${
              filtroEntradaManual
                ? 'bg-violet-600 text-white border-violet-600'
                : 'bg-white text-slate-500 border-cobeb-border hover:border-cobeb-blue/40'
            }`}
          >
            {filtroEntradaManual ? 'Entrada Manual (MKTP) ✓' : 'Entrada Manual (MKTP)'}
          </button>

          {temFiltro && (
            <button onClick={resetFiltros}
              className="flex items-center gap-1 text-xs text-slate-500 hover:text-cobeb-yellow transition-colors">
              <X size={12} /> Limpar filtros
            </button>
          )}
        </div>}
        </div>}

        {/* ── Contagem ─────────────────────────────────────────────────────── */}
        {!semFiltrosPagina && (
          <p className="text-slate-400 text-xs">
            {loading
              ? 'Carregando...'
              : filtroEntradaManual
                ? `${rows.length} entrada${rows.length !== 1 ? 's' : ''} manual${rows.length !== 1 ? 's' : ''} no período`
                : `${rows.length} viagem${rows.length !== 1 ? 's' : ''} no período`}
          </p>
        )}

        {/* ── Gráficos ─────────────────────────────────────────────────────── */}
        {isKpiTab ? (
          <PaginaKpi kpiId={subAba.slice(KPI_TAB_PREFIX.length)} nome={kpiAtual?.label} />
        ) : loading ? (
          <div className="flex justify-center py-20">
            <div className="w-6 h-6 border-2 border-cobeb-blue border-t-transparent rounded-full animate-spin" />
          </div>
        ) : (
          <div className="space-y-5">
            {mode === 'armazem' && subAba === 'tempos' && (
              <>
                <GraficoMetrica
                  title={`TMV ${lbl} — Saída Revenda → Saída Portaria`}
                  data={dadosTMV}
                  color="#003DA5"
                  filtros={descFiltros}
                />
                <GraficoMetrica
                  title={`TMA Revenda ${lbl} — Chegada Revenda → Saída Portaria`}
                  data={dadosTMARev}
                  color="#1D6AD4"
                  filtros={descFiltros}
                />
                <GraficoMetrica
                  title={`TMA Fábrica ${lbl} — Chegada Fábrica → Saída Fábrica`}
                  data={dadosTMAFab}
                  color="#FFB81C"
                  filtros={descFiltros}
                />
                <GraficoMetrica
                  title={`Fila ${lbl} — Chegada Revenda → Entrada Portaria`}
                  data={dadosAguardo}
                  color="#EF4444"
                  filtros={descFiltros}
                />
                <GraficoHistograma data={dadosHistograma} filtros={descFiltros} />
              </>
            )}
            {mode === 'armazem' && subAba === 'blitz' && (
              <>
                <GraficoViagemVsBlitz data={dadosViagemVsBlitz} filtros={descFiltros} />
                <GraficoAderenciaBlitz data={dadosViagemVsBlitz} filtros={descFiltros} />
                <GraficoParetoBlitz
                  data={dadosParetoBlitz}
                  filtros={descFiltros}
                  motivoSel={blitzMotivoSel}
                  onMotivoClick={p => setBlitzMotivoSel(prev => (prev === p?.id ? null : p?.id))}
                />
                <GraficoBlitzPlacas data={dadosBlitzPlacas} filtros={descFiltros} />
              </>
            )}
            {mode === 'puxada' && subAba === 'estoque' && (
              <>
                <GraficosAgenteMarcacao />
              </>
            )}
            {mode === 'puxada' && subAba === 'furo' && (
              <>
                <GraficoFuroPct data={dadosFuroPct} filtros={descFiltrosFuro} lbl={lbl} />
                <GraficoFuroMotivosResp
                  motivos={dadosFuroDetalhe.motivos}
                  resp={dadosFuroDetalhe.resp}
                  totalResp={dadosFuroDetalhe.totalResp}
                  filtros={descFiltrosFuro}
                />
                <GraficoFuroCavalo
                  placas={dadosFuroCavalo.placas}
                  ffspot={dadosFuroCavalo.ffspot}
                  totalFF={dadosFuroCavalo.totalFF}
                  motivoOpts={furoCavaloBase.motivoOpts}
                  motivoSel={furoMotivoSel}
                  onMotivoChange={setFuroMotivoSel}
                  filtros={descFiltrosFuro}
                />
                {kpiCancel && (
                  <PaginaKpi kpiId={kpiCancel.id.slice(KPI_TAB_PREFIX.length)} nome={kpiCancel.label} />
                )}
                {kpiFuro && (
                  <PaginaKpi kpiId={kpiFuro.id.slice(KPI_TAB_PREFIX.length)} nome={kpiFuro.label} />
                )}
              </>
            )}
            {mode === 'puxada' && subAba === 'planejamento' && (
              <>
                <GraficoPlanejaVsReal
                  rows={rowsPVR}
                  agrupamento={filtroAgrupamento}
                  dataInicio={dataInicio}
                  dataFim={dataFim}
                  filtros={descFiltros}
                  filtroUnidade={filtroUnidade}
                  optUnidades={optUnidades}
                  planejadoMap={planejadoMap}
                  pedPorDia={pedPorDia}
                  realizadoViagens={realizadoViagens}
                />
                <GraficoValorFabrica
                  rawPeds={rawPeds}
                  agrupamento={filtroAgrupamento}
                  filtros={descFiltros}
                  filtroUnidade={filtroUnidade}
                  filtroFabricaCodAmb={filtroFabrica ? (optFabricas.find(f => f.id === filtroFabrica)?.codigo_ambev ?? null) : null}
                  catMap={catMap}
                  precosMap={precosMap}
                  optUnidades={optUnidades}
                />
              </>
            )}
            {mode === 'puxada' && subAba === 'frota' && (
              <>
                <GraficoOciosidade data={dadosOciosidade} filtros={descFiltros} />
                <GraficoStatusFrota
                  todoCavalos={todoCavalos}
                  todaCarretas={todaCarretas}
                  viagens={viagens}
                  filtroUnidade={filtroUnidade}
                  filtroFrota={filtroFrota}
                  filtroCavalo={filtroCavalo}
                />
                <GraficoDisponibilidade
                  todoCavalos={todoCavalos}
                  optUnidades={optUnidades}
                  filtroUnidade={filtroUnidade}
                  filtroFrota={filtroFrota}
                  filtroAgrupamento={filtroAgrupamento}
                  dataInicio={dataInicio}
                  dataFim={dataFim}
                  lbl={lbl}
                />
                <TabelaDisponibilidade
                  todoCavalos={todoCavalos}
                  optUnidades={optUnidades}
                />
              </>
            )}
          </div>
        )}

      </div>
    </DashboardLayout>
  )
}
