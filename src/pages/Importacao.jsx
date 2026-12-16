import { useState, useEffect, useRef } from 'react'
import {
  Upload, FileSpreadsheet, Trash2, RefreshCw,
  AlertCircle, CheckCircle2, X, Database, AlertTriangle, Package, Download, Tag, TrendingUp, ArrowLeftRight, BarChart3, Warehouse,
} from 'lucide-react'
import * as XLSX from 'xlsx'
import AdminLayout from '../components/AdminLayout'
import { supabase } from '../lib/supabase'
import { fetchInChunks } from '../lib/dbChunk'
import { useAuth } from '../contexts/AuthContext'
import { lerLinhasComCelulas, textoIdCelula, numeroCelula } from '../lib/planilha'
import ImportCardMarcacao from '../components/ImportCardMarcacao'
import { parseAlocacao, parseCurvaAbc, parseVendaPonderada, parseEstoqueFabrica } from '../lib/marcacao/importers'

const FILE_PATTERN      = /^BASE_(\d{2})-(\d{2})-(\d{4})\.xlsx$/i
const FILE_PATTERN_PROD = /^\d{2}\.\d{2}\.xlsx$/i

async function fetchAllPages(buildQuery, pageSize = 10000) {
  const results = []
  let from = 0
  while (true) {
    const { data, error } = await buildQuery().range(from, from + pageSize - 1)
    if (error || !data) break
    results.push(...data)
    if (data.length < pageSize) break
    from += pageSize
  }
  return results
}

function excelSerial(n) {
  if (!n) return null
  if (typeof n === 'number')
    return new Date(Math.round((n - 25569) * 86400 * 1000)).toISOString().split('T')[0]
  const d = new Date(n)
  return isNaN(d) ? null : d.toISOString().split('T')[0]
}

function arqOrigemToDate(s) {
  const m = s.match(/^BASE_(\d{2})-(\d{2})-(\d{4})$/i)
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null
}

function mapRevenda(codigoRevenda, unidades) {
  if (!codigoRevenda) return null
  return unidades.find(u => u.codigo_ambev === codigoRevenda.trim())?.id ?? null
}

function chunk(arr, size) {
  const out = []
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size))
  return out
}

function ptDate(iso) {
  if (!iso) return '—'
  const [y, m, d] = iso.split('-')
  return `${d}/${m}/${y}`
}

function ptTs(iso) {
  if (!iso) return '—'
  const d = new Date(iso)
  return d.toLocaleDateString('pt-BR') + ' ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
}

export default function Importacao() {
  const { profile } = useAuth()
  const fileRef     = useRef(null)
  const fileRefProd = useRef(null)

  // BASE Ambev
  const [bases,        setBases]        = useState([])
  const [unidades,     setUnidades]     = useState([])
  const [loading,      setLoading]      = useState(true)
  const [todasBases,   setTodasBases]   = useState([])  // todas as bases importadas (p/ baixar qualquer uma)
  const [baseDownSel,  setBaseDownSel]  = useState('')  // arquivo_origem selecionado p/ download
  const [pendingFile,  setPendingFile]  = useState(null)
  const [fileError,    setFileError]    = useState('')
  const [importing,    setImporting]    = useState(false)
  const [importResult, setImportResult] = useState(null)
  const [confirmarDel, setConfirmarDel] = useState(null)
  const [excluindo,    setExcluindo]    = useState(false)

  // Tabela de Produtos
  const [basesProd,        setBasesProd]        = useState([])
  const [pendingFileProd,  setPendingFileProd]  = useState(null)
  const [fileErrorProd,    setFileErrorProd]    = useState('')
  const [importingProd,    setImportingProd]    = useState(false)
  const [importResultProd, setImportResultProd] = useState(null)
  const [confirmarDelProd, setConfirmarDelProd] = useState(null)
  const [excluindoProd,    setExcluindoProd]    = useState(false)
  const [baixandoBase,        setBaixandoBase]        = useState(null)
  const [baixandoCatalogo,    setBaixandoCatalogo]    = useState(null)
  const [baixandoPreco,       setBaixandoPreco]       = useState(false)
  const [baixandoDemanda,     setBaixandoDemanda]     = useState(false)
  const [baixandoDeParaZero,  setBaixandoDeParaZero]  = useState(false)
  const [baixandoDeParaHE,    setBaixandoDeParaHE]    = useState(false)

  // De-Para Zero
  const fileRefDeParaZero = useRef(null)
  const [infoDeParaZero,         setInfoDeParaZero]         = useState(null)
  const [pendingFileDeParaZero,  setPendingFileDeParaZero]  = useState(null)
  const [fileErrorDeParaZero,    setFileErrorDeParaZero]    = useState('')
  const [importingDeParaZero,    setImportingDeParaZero]    = useState(false)
  const [importResultDeParaZero, setImportResultDeParaZero] = useState(null)
  const [confirmarDelDeParaZero, setConfirmarDelDeParaZero] = useState(false)
  const [excluindoDeParaZero,    setExcluindoDeParaZero]    = useState(false)

  // De-Para High End
  const fileRefDeParaHE = useRef(null)
  const [infoDeParaHE,         setInfoDeParaHE]         = useState(null)
  const [pendingFileDeParaHE,  setPendingFileDeParaHE]  = useState(null)
  const [fileErrorDeParaHE,    setFileErrorDeParaHE]    = useState('')
  const [importingDeParaHE,    setImportingDeParaHE]    = useState(false)
  const [importResultDeParaHE, setImportResultDeParaHE] = useState(null)
  const [confirmarDelDeParaHE, setConfirmarDelDeParaHE] = useState(false)
  const [excluindoDeParaHE,    setExcluindoDeParaHE]    = useState(false)

  // Tabela de Demanda
  const fileRefDemanda = useRef(null)
  const [infoDemanda,         setInfoDemanda]         = useState(null) // { total, versao, ano, importado_em }
  const [pendingFileDemanda,  setPendingFileDemanda]  = useState(null)
  const [fileErrorDemanda,    setFileErrorDemanda]    = useState('')
  const [importingDemanda,    setImportingDemanda]    = useState(false)
  const [importResultDemanda, setImportResultDemanda] = useState(null)
  const [confirmarDelDemanda, setConfirmarDelDemanda] = useState(false)
  const [excluindoDemanda,    setExcluindoDemanda]    = useState(false)

  // Tabela de Preços Fábrica
  const fileRefPreco = useRef(null)
  const [infoPreco,        setInfoPreco]        = useState(null) // { total, importado_em }
  const [pendingFilePreco, setPendingFilePreco] = useState(null)
  const [fileErrorPreco,   setFileErrorPreco]   = useState('')
  const [importingPreco,   setImportingPreco]   = useState(false)
  const [importResultPreco,setImportResultPreco]= useState(null)
  const [confirmarDelPreco,setConfirmarDelPreco]= useState(false)
  const [excluindoPreco,   setExcluindoPreco]   = useState(false)

  useEffect(() => { carregar() }, [])

  async function carregar() {
    setLoading(true)
    const [peds, { data: unis }, prods, { count: precosCount, data: precosData }, { count: demandaCount, data: demandaData }, { count: deParaZeroCount, data: deParaZeroData }, { count: deParaHECount, data: deParaHEData }] = await Promise.all([
      fetchAllPages(() => supabase.from('pedidos').select('arquivo_origem, data_puxada, viagem_id, importado_em, status')),
      supabase.from('unidades').select('id, nome, codigo, codigo_ambev, cidade, tipo').order('nome'),
      fetchAllPages(() => supabase.from('produtos_catalogo').select('arquivo_origem, importado_em')),
      supabase.from('precos_fabrica').select('importado_em', { count: 'exact' }).order('importado_em', { ascending: false }).limit(1),
      supabase.from('demanda').select('versao, ano, importado_em', { count: 'exact' }).order('importado_em', { ascending: false }).limit(1),
      supabase.from('depara_zero').select('importado_em', { count: 'exact' }).order('importado_em', { ascending: false }).limit(1),
      supabase.from('depara_high_end').select('importado_em', { count: 'exact' }).order('importado_em', { ascending: false }).limit(1),
    ])

    const map = {}
    ;peds.forEach(p => {
      if (!map[p.arquivo_origem]) {
        map[p.arquivo_origem] = {
          arquivo_origem: p.arquivo_origem,
          data_puxada:   p.data_puxada,
          total:         0,
          vinculados:    0,
          livres:        0,
          importado_em:  p.importado_em,
        }
      }
      const b = map[p.arquivo_origem]
      b.total++
      if (p.viagem_id || p.status === 'furo') b.vinculados++
      else b.livres++
      if ((p.importado_em ?? '') > (b.importado_em ?? '')) b.importado_em = p.importado_em
    })

    const baseDate = b => b.importado_em
      ? new Date(b.importado_em)
      : new Date(arqOrigemToDate(b.arquivo_origem) ?? 0)
    const todasBases = Object.values(map)
      .filter(b => b.arquivo_origem !== 'SUBSTITUICAO_ADMIN')
      .sort((a, b) => baseDate(b) - baseDate(a))
    setBases(todasBases.slice(0, 1))
    setTodasBases(todasBases)
    setUnidades(unis ?? [])

    // Agrupa catálogos de produtos por arquivo_origem
    const prodMap = {}
    ;prods.forEach(p => {
      if (!prodMap[p.arquivo_origem]) {
        prodMap[p.arquivo_origem] = { arquivo_origem: p.arquivo_origem, total: 0, importado_em: p.importado_em }
      }
      prodMap[p.arquivo_origem].total++
      if ((p.importado_em ?? '') > (prodMap[p.arquivo_origem].importado_em ?? ''))
        prodMap[p.arquivo_origem].importado_em = p.importado_em
    })
    setBasesProd(Object.values(prodMap).sort((a, b) => (b.arquivo_origem ?? '').localeCompare(a.arquivo_origem ?? '')))

    setInfoPreco(precosCount ? { total: precosCount, importado_em: precosData?.[0]?.importado_em ?? null } : null)
    setInfoDemanda(demandaCount ? {
      total:        demandaCount,
      versao:       demandaData?.[0]?.versao ?? null,
      ano:          demandaData?.[0]?.ano ?? null,
      importado_em: demandaData?.[0]?.importado_em ?? null,
    } : null)
    setInfoDeParaZero(deParaZeroCount ? { total: deParaZeroCount, importado_em: deParaZeroData?.[0]?.importado_em ?? null } : null)
    setInfoDeParaHE(deParaHECount ? { total: deParaHECount, importado_em: deParaHEData?.[0]?.importado_em ?? null } : null)

    setLoading(false)
  }

  // ── file handling ────────────────────────────────────────────────────────────

  function handleFileChange(e) {
    const file = e.target.files?.[0]
    if (fileRef.current) fileRef.current.value = ''
    setFileError(''); setImportResult(null); setPendingFile(null)
    if (!file) return
    if (!FILE_PATTERN.test(file.name)) {
      setFileError('Nome inválido. Use o padrão BASE_DD-MM-YYYY.xlsx')
      return
    }
    const reader = new FileReader()
    reader.onload = ev => {
      try {
        const wb = XLSX.read(ev.target.result, { type: 'array', cellDates: false })
        const ws = wb.Sheets[wb.SheetNames[0]]
        const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true })
        const dataRows = rows.slice(1).filter(r => r[5])
        if (!dataRows.length) { setFileError('Arquivo sem dados válidos.'); return }
        const arqOrigem = file.name.replace(/\.xlsx$/i, '')
        setPendingFile({ name: file.name, arqOrigem, data: dataRows, count: dataRows.length })
      } catch {
        setFileError('Erro ao ler o arquivo.')
      }
    }
    reader.readAsArrayBuffer(file)
  }

  async function handleImport() {
    if (!pendingFile) return
    setImporting(true); setImportResult(null)

    try {
      const newRecords = pendingFile.data.map(r => ({
        data_puxada:    excelSerial(r[0]),
        codigo_revenda: String(r[1] || '').trim() || null,
        revenda:        String(r[2] || ''),
        unidade_id:     mapRevenda(String(r[1] || ''), unidades),
        codigo_fabrica: String(r[3] || '').trim() || null,
        fabrica:        String(r[4] || ''),
        numero_pedido:  Number(r[5]),
        placa:          r[6] ? String(r[6]).toUpperCase().trim() : null,
        cod_produto:    String(r[7] || ''),
        descricao:      String(r[8] || ''),
        embalagem:      r[9] ? String(r[9]) : null,
        curva:          r[10] ? String(r[10]).trim() : null,
        qtde_pallets:   Number(r[11]) || 0,
        qtde_skus:      Number(r[12]) || 0,
        arquivo_origem: pendingFile.arqOrigem,
        importado_em:   new Date().toISOString(),
        importado_por:  profile?.id,
      }))

      const numeroPedidos = [...new Set(newRecords.map(r => r.numero_pedido))]
      let existingPedidos = []
      for (const batch of chunk(numeroPedidos, 200)) {
        const { data, error } = await supabase
          .from('pedidos')
          .select('id, numero_pedido, cod_produto, viagem_id, arquivo_origem')
          .in('numero_pedido', batch)
        if (error) throw error
        existingPedidos = existingPedidos.concat(data ?? [])
      }

      const { data: oldSameBase, error: oldErr } = await supabase
        .from('pedidos')
        .select('id, numero_pedido, cod_produto, viagem_id')
        .eq('arquivo_origem', pendingFile.arqOrigem)
      if (oldErr) throw oldErr

      const allViagemIds = [...new Set([
        ...(existingPedidos ?? []).map(p => p.viagem_id),
        ...(oldSameBase     ?? []).map(p => p.viagem_id),
      ].filter(Boolean))]

      const viagemStatusMap = {}
      if (allViagemIds.length) {
        for (const batch of chunk(allViagemIds, 200)) {
          const { data } = await supabase.from('viagens').select('id, status').in('id', batch)
          ;(data ?? []).forEach(v => { viagemStatusMap[v.id] = v.status })
        }
      }

      const existingMap = {}
      ;(existingPedidos ?? []).forEach(p => {
        const key = `${p.numero_pedido}|${p.cod_produto}`
        const prev = existingMap[key]
        if (!prev || (!prev.viagem_id && p.viagem_id)) existingMap[key] = p
      })

      // numero_pedido → viagem_id ativa (para herdar em novos itens do mesmo pedido)
      const pedidoViagemMap = {}
      ;(existingPedidos ?? []).forEach(p => {
        if (p.viagem_id && viagemStatusMap[p.viagem_id] !== 'concluida') {
          pedidoViagemMap[p.numero_pedido] = p.viagem_id
        }
      })

      const toInsert = []
      const toUpdate = []
      let ignoradosCount = 0
      const viagensAlteradasIds = new Set()

      for (const rec of newRecords) {
        const key = `${rec.numero_pedido}|${rec.cod_produto}`
        const ex  = existingMap[key]
        if (!ex) {
          const inheritedViagemId = pedidoViagemMap[rec.numero_pedido]
          if (inheritedViagemId) {
            toInsert.push({ ...rec, viagem_id: inheritedViagemId })
            viagensAlteradasIds.add(inheritedViagemId)
          } else {
            toInsert.push(rec)
          }
        } else {
          const status = ex.viagem_id ? viagemStatusMap[ex.viagem_id] : null
          if (status === 'concluida') {
            ignoradosCount++
          } else if (ex.viagem_id) {
            toUpdate.push({ id: ex.id, payload: { ...rec, viagem_id: ex.viagem_id } })
            viagensAlteradasIds.add(ex.viagem_id)
          } else {
            toUpdate.push({ id: ex.id, payload: rec })
          }
        }
      }

      const newKeys = new Set(newRecords.map(r => `${r.numero_pedido}|${r.cod_produto}`))
      const toDelete = (oldSameBase ?? [])
        .filter(p => !newKeys.has(`${p.numero_pedido}|${p.cod_produto}`) && !p.viagem_id)
        .map(p => p.id)

      for (const batch of chunk(toInsert, 500)) {
        const { error } = await supabase.from('pedidos').insert(batch)
        if (error) throw error
      }

      // Deduplica por id antes do upsert (arquivo pode ter linhas duplicadas)
      const upsertById = {}
      toUpdate.forEach(({ id, payload }) => { upsertById[id] = { id, ...payload } })
      const upsertRows = Object.values(upsertById)
      for (const batch of chunk(upsertRows, 500)) {
        const { error } = await supabase.from('pedidos').upsert(batch, { onConflict: 'id' })
        if (error) throw error
      }

      for (const batch of chunk(toDelete, 500)) {
        const { error } = await supabase.from('pedidos').delete().in('id', batch)
        if (error) throw error
      }

      // Importou pedidos → a última data de puxada pode ter avançado. Recalcula a
      // janela (últimos 7 dias) e apaga os agendamentos/placas dos cards da aba
      // Carros que ficaram para trás, para a tabela não acumular. Best-effort:
      // não trava a importação se a função faltar no banco.
      try { await supabase.rpc('limpar_ordem_coleta_agendamento') } catch { /* segue */ }

      let viagensAlteradas = []
      if (viagensAlteradasIds.size) {
        // .in() em lotes (igual aos irmãos acima): muitos ids numa só URL
        // estouram o teto de ~24KB do servidor (HTTP 400 engolido).
        const data = await fetchInChunks([...viagensAlteradasIds], chunk =>
          supabase
            .from('viagens')
            .select('id, carreta:carretas(placa), cavalo:cavalos(placa)')
            .in('id', chunk))
        viagensAlteradas = (data ?? []).map(v =>
          [v.carreta?.placa, v.cavalo?.placa].filter(Boolean).join('/') || v.id
        )
      }

      // Detecta fábricas do arquivo que não têm entrada em unidades
      const fabricasCadastradas = new Set(
        unidades.filter(u => u.tipo === 'fabrica').map(u => u.codigo_ambev).filter(Boolean)
      )
      const novasFabricasMap = {}
      newRecords.forEach(r => {
        if (r.codigo_fabrica && !fabricasCadastradas.has(r.codigo_fabrica)) {
          novasFabricasMap[r.codigo_fabrica] = r.fabrica
        }
      })
      const novasFabricas = Object.entries(novasFabricasMap).map(([codigo, nome]) => ({ codigo, nome }))

      setImportResult({
        ok: true,
        inseridos:       toInsert.length,
        atualizados:     toUpdate.length,
        ignorados:       ignoradosCount,
        deletados:       toDelete.length,
        viagensAlteradas,
        novasFabricas,
      })
      setPendingFile(null)
      await carregar()
    } catch (err) {
      setImportResult({ ok: false, msg: err.message || 'Erro ao importar.' })
    } finally {
      setImporting(false)
    }
  }

  // ── tabela de produtos ────────────────────────────────────────────────────────

  function handleFileChangeProd(e) {
    const file = e.target.files?.[0]
    if (fileRefProd.current) fileRefProd.current.value = ''
    setFileErrorProd(''); setImportResultProd(null); setPendingFileProd(null)
    if (!file) return
    if (!FILE_PATTERN_PROD.test(file.name)) {
      setFileErrorProd('Nome inválido. Use o padrão DD.MM.xlsx (ex: 01.11.xlsx)')
      return
    }
    const reader = new FileReader()
    reader.onload = ev => {
      try {
        const wb = XLSX.read(ev.target.result, { type: 'array', cellDates: false })
        const ws = wb.Sheets[wb.SheetNames[0]]
        // texto formatado (como antes) + a célula original, para EAN/códigos e
        // números não dependerem do formato de exibição. Ver src/lib/planilha.js.
        const linhas = lerLinhasComCelulas(ws, XLSX.utils)
        const dataRows = linhas.slice(1).filter(l => l.texto[0])
        if (!dataRows.length) { setFileErrorProd('Arquivo sem dados válidos.'); return }
        const arqOrigem = file.name.replace(/\.xlsx$/i, '')
        setPendingFileProd({ name: file.name, arqOrigem, data: dataRows, count: dataRows.length })
      } catch {
        setFileErrorProd('Erro ao ler o arquivo.')
      }
    }
    reader.readAsArrayBuffer(file)
  }

  async function handleImportProd() {
    if (!pendingFileProd) return
    setImportingProd(true); setImportResultProd(null)
    try {
      const records = pendingFileProd.data.map(({ texto: r, celulas: c }) => ({
        codigo:             textoIdCelula(c[0]),
        descricao:          String(r[1] ?? '').trim(),
        tipo_marca:         String(r[4] ?? '').trim() || null,
        linha_marca:        String(r[5] ?? '').trim() || null,
        embalagem:          String(r[6] ?? '').trim() || null,
        marca:              String(r[7] ?? '').trim() || null,
        vasilhame:          textoIdCelula(c[8]) || null,
        garrafeira:         textoIdCelula(c[9]) || null,
        peso_bruto:         numeroCelula(c[12]) || null,
        fator:              numeroCelula(c[13]) || null,
        grupo:              String(r[17] ?? '').trim() || null,
        ean:                textoIdCelula(c[19]) || null,
        caixas_pallet:      numeroCelula(c[21]) || null,
        nr_fator_conversao: numeroCelula(c[14]) || null,
        codigo_sap:         textoIdCelula(c[38]) || null,
        ncm:                textoIdCelula(c[40]) || null,
        subtipo:            String(r[47] ?? '').trim() || null,
        arquivo_origem:     pendingFileProd.arqOrigem,
        importado_por:      profile?.id,
      })).filter(r => r.codigo)

      let inseridos = 0, atualizados = 0
      for (const batch of chunk(records, 500)) {
        const { data, error } = await supabase
          .from('produtos_catalogo')
          .upsert(batch, { onConflict: 'codigo', ignoreDuplicates: false })
          .select('codigo')
        if (error) throw error
        // Supabase upsert não distingue insert/update facilmente; contamos tudo
        inseridos += batch.length
      }

      setImportResultProd({ ok: true, total: records.length })
      setPendingFileProd(null)
      await carregar()
    } catch (err) {
      setImportResultProd({ ok: false, msg: err.message || 'Erro ao importar.' })
    } finally {
      setImportingProd(false)
    }
  }

  async function excluirBaseProd() {
    if (!confirmarDelProd) return
    setExcluindoProd(true)
    await supabase.from('produtos_catalogo').delete().eq('arquivo_origem', confirmarDelProd.arquivo_origem)
    setConfirmarDelProd(null)
    setExcluindoProd(false)
    await carregar()
  }

  // ── tabela de preços fábrica ──────────────────────────────────────────────────

  function handleFileChangePreco(e) {
    const file = e.target.files?.[0]
    if (fileRefPreco.current) fileRefPreco.current.value = ''
    setFileErrorPreco(''); setImportResultPreco(null); setPendingFilePreco(null)
    if (!file) return
    if (!file.name.endsWith('.xlsx') && !file.name.endsWith('.XLSX')) {
      setFileErrorPreco('Selecione um arquivo .xlsx')
      return
    }
    const reader = new FileReader()
    reader.onload = ev => {
      try {
        const wb = XLSX.read(ev.target.result, { type: 'array', cellDates: false })
        const ws = wb.Sheets[wb.SheetNames[0]]
        const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true })

        // Normaliza o valor da coluna Tabela para 'Pratic' ou 'Cheia' independente
        // de espaços, espaços não-quebráveis (U+00A0) ou diferenças de caixa.
        const normTabela = s => {
          const t = String(s ?? '').replace(/[\s ]+/g, '')
          if (/pratic/i.test(t)) return 'Pratic'
          if (/cheia/i.test(t))  return 'Cheia'
          return null
        }

        // primeiras 2 linhas são cabeçalho duplo; mantém Pratic e Cheia
        const dataRows = rows.slice(2).filter(r => r[0] && normTabela(r[2]) !== null)
        if (!dataRows.length) { setFileErrorPreco('Nenhuma linha Pratic ou Cheia encontrada.'); return }
        const mapped      = dataRows.map(r => ({ row: r, tabela: normTabela(r[2]) }))
        const uniqueProds = new Set(mapped.map(({ row }) => String(row[0]).trim())).size
        setPendingFilePreco({ name: file.name, data: mapped, count: uniqueProds, rowCount: mapped.length })
      } catch {
        setFileErrorPreco('Erro ao ler o arquivo.')
      }
    }
    reader.readAsArrayBuffer(file)
  }

  async function handleImportPreco() {
    if (!pendingFilePreco) return
    setImportingPreco(true); setImportResultPreco(null)
    try {
      const now = new Date().toISOString()
      const rawRecords = pendingFilePreco.data.map(({ row: r, tabela }) => ({
        codigo:        String(r[0]).trim(),
        nome:          String(r[1] ?? '').trim(),
        tabela,
        preco:         parseFloat(r[6])  || null,
        ipi:           parseFloat(r[9])  || null,
        icms_revenda:  parseFloat(r[10]) || null,
        base_calc:     parseFloat(r[17]) || null,
        preco_total:      parseFloat(r[12]) || null,
        data_vigencia:    excelSerial(r[4]),
        data_fim_vigencia: excelSerial(r[5]),
        importado_em:     now,
        importado_por: profile?.id,
      }))

      // agrupa por (codigo, tabela, data_vigencia) e calcula média dos valores numéricos
      const grupos = {}
      rawRecords.forEach(r => {
        const key = `${r.codigo}|${r.tabela}|${r.data_vigencia ?? ''}`
        if (!grupos[key]) grupos[key] = { base: r, nums: [] }
        grupos[key].nums.push({ preco: r.preco, ipi: r.ipi, icms_revenda: r.icms_revenda, base_calc: r.base_calc, preco_total: r.preco_total })
      })
      const avg = (arr, field) => {
        const vals = arr.map(n => n[field]).filter(v => v != null)
        return vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : null
      }
      const maxVal = (arr, field) => {
        const vals = arr.map(n => n[field]).filter(v => v != null)
        return vals.length ? Math.max(...vals) : null
      }
      const records = Object.values(grupos).map(({ base, nums }) => ({
        ...base,
        preco:        avg(nums, 'preco'),
        ipi:          avg(nums, 'ipi'),
        icms_revenda: avg(nums, 'icms_revenda'),
        base_calc:    avg(nums, 'base_calc'),
        preco_total:  maxVal(nums, 'preco_total'),
      }))

      // substitui tudo: apaga e reinsere
      const { error: delErr } = await supabase.from('precos_fabrica').delete().neq('codigo', '')
      if (delErr) throw delErr

      for (const batch of chunk(records, 500)) {
        const { error } = await supabase.from('precos_fabrica').insert(batch)
        if (error) throw error
      }

      setImportResultPreco({ ok: true, total: records.length })
      setPendingFilePreco(null)
      await carregar()
    } catch (err) {
      setImportResultPreco({ ok: false, msg: err.message || 'Erro ao importar.' })
    } finally {
      setImportingPreco(false)
    }
  }

  async function excluirTabelaPreco() {
    setExcluindoPreco(true)
    await supabase.from('precos_fabrica').delete().neq('codigo', '')
    setConfirmarDelPreco(false)
    setExcluindoPreco(false)
    await carregar()
  }

  // ── de-para zero ─────────────────────────────────────────────────────────────

  function handleFileChangeDeParaZero(e) {
    const file = e.target.files?.[0]
    if (fileRefDeParaZero.current) fileRefDeParaZero.current.value = ''
    setFileErrorDeParaZero(''); setImportResultDeParaZero(null); setPendingFileDeParaZero(null)
    if (!file) return
    if (!file.name.endsWith('.xlsx') && !file.name.endsWith('.XLSX')) {
      setFileErrorDeParaZero('Selecione um arquivo .xlsx')
      return
    }
    const reader = new FileReader()
    reader.onload = ev => {
      try {
        const wb = XLSX.read(ev.target.result, { type: 'array', cellDates: false })
        const ws = wb.Sheets[wb.SheetNames[0]]
        const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true })
        const dataRows = rows.slice(1).filter(r => r[2])
        if (!dataRows.length) { setFileErrorDeParaZero('Arquivo sem dados válidos.'); return }
        const tipos = [...new Set(dataRows.map(r => String(r[3]).trim()).filter(Boolean))]
        setPendingFileDeParaZero({ name: file.name, data: dataRows, count: dataRows.length, tipos })
      } catch {
        setFileErrorDeParaZero('Erro ao ler o arquivo.')
      }
    }
    reader.readAsArrayBuffer(file)
  }

  async function handleImportDeParaZero() {
    if (!pendingFileDeParaZero) return
    setImportingDeParaZero(true); setImportResultDeParaZero(null)
    try {
      const now = new Date().toISOString()
      const records = pendingFileDeParaZero.data.map(r => ({
        cod_promax:    r[0] !== '' ? String(r[0]).trim() : null,
        cod_sap:       r[1] !== '' ? String(r[1]).trim() : null,
        produto:       String(r[2] ?? '').trim() || null,
        tipo:          String(r[3] ?? '').trim(),
        importado_em:  now,
        importado_por: profile?.id,
      })).filter(r => r.tipo)

      const { error: delErr } = await supabase.from('depara_zero').delete().neq('id', '00000000-0000-0000-0000-000000000000')
      if (delErr) throw delErr

      for (const batch of chunk(records, 500)) {
        const { error } = await supabase.from('depara_zero').insert(batch)
        if (error) throw error
      }

      setImportResultDeParaZero({ ok: true, total: records.length })
      setPendingFileDeParaZero(null)
      await carregar()
    } catch (err) {
      setImportResultDeParaZero({ ok: false, msg: err.message || 'Erro ao importar.' })
    } finally {
      setImportingDeParaZero(false)
    }
  }

  async function excluirDeParaZero() {
    setExcluindoDeParaZero(true)
    await supabase.from('depara_zero').delete().neq('id', '00000000-0000-0000-0000-000000000000')
    setConfirmarDelDeParaZero(false)
    setExcluindoDeParaZero(false)
    await carregar()
  }

  // ── De-Para High End (planilha "DE PARA HIGH END.xlsx") ──
  // Colunas: Cod Promax | Cod Sap | Produto | Tipo | Segmento (='HIGH END')
  function handleFileChangeDeParaHE(e) {
    const file = e.target.files?.[0]
    if (fileRefDeParaHE.current) fileRefDeParaHE.current.value = ''
    setFileErrorDeParaHE(''); setImportResultDeParaHE(null); setPendingFileDeParaHE(null)
    if (!file) return
    if (!file.name.endsWith('.xlsx') && !file.name.endsWith('.XLSX')) {
      setFileErrorDeParaHE('Selecione um arquivo .xlsx')
      return
    }
    const reader = new FileReader()
    reader.onload = ev => {
      try {
        const wb = XLSX.read(ev.target.result, { type: 'array', cellDates: false })
        const ws = wb.Sheets[wb.SheetNames[0]]
        const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true })
        const dataRows = rows.slice(1).filter(r => r[0])   // precisa do Cod Promax (chave)
        if (!dataRows.length) { setFileErrorDeParaHE('Arquivo sem dados válidos.'); return }
        const segmentos = [...new Set(dataRows.map(r => String(r[4]).trim()).filter(Boolean))]
        setPendingFileDeParaHE({ name: file.name, data: dataRows, count: dataRows.length, segmentos })
      } catch {
        setFileErrorDeParaHE('Erro ao ler o arquivo.')
      }
    }
    reader.readAsArrayBuffer(file)
  }

  async function handleImportDeParaHE() {
    if (!pendingFileDeParaHE) return
    setImportingDeParaHE(true); setImportResultDeParaHE(null)
    try {
      const now = new Date().toISOString()
      const records = pendingFileDeParaHE.data.map(r => ({
        cod_promax:    r[0] !== '' ? String(r[0]).trim() : null,
        cod_sap:       r[1] !== '' ? String(r[1]).trim() : null,
        produto:       String(r[2] ?? '').trim() || null,
        tipo:          String(r[3] ?? '').trim() || null,
        segmento:      String(r[4] ?? '').trim(),
        importado_em:  now,
        importado_por: profile?.id,
      })).filter(r => r.cod_promax)

      const { error: delErr } = await supabase.from('depara_high_end').delete().neq('id', '00000000-0000-0000-0000-000000000000')
      if (delErr) throw delErr

      for (const batch of chunk(records, 500)) {
        const { error } = await supabase.from('depara_high_end').insert(batch)
        if (error) throw error
      }

      setImportResultDeParaHE({ ok: true, total: records.length })
      setPendingFileDeParaHE(null)
      await carregar()
    } catch (err) {
      setImportResultDeParaHE({ ok: false, msg: err.message || 'Erro ao importar.' })
    } finally {
      setImportingDeParaHE(false)
    }
  }

  async function excluirDeParaHE() {
    setExcluindoDeParaHE(true)
    await supabase.from('depara_high_end').delete().neq('id', '00000000-0000-0000-0000-000000000000')
    setConfirmarDelDeParaHE(false)
    setExcluindoDeParaHE(false)
    await carregar()
  }

  // ── tabela de demanda ─────────────────────────────────────────────────────────

  function handleFileChangeDemanda(e) {
    const file = e.target.files?.[0]
    if (fileRefDemanda.current) fileRefDemanda.current.value = ''
    setFileErrorDemanda(''); setImportResultDemanda(null); setPendingFileDemanda(null)
    if (!file) return
    if (!file.name.endsWith('.xlsx') && !file.name.endsWith('.XLSX')) {
      setFileErrorDemanda('Selecione um arquivo .xlsx')
      return
    }
    const reader = new FileReader()
    reader.onload = ev => {
      try {
        const wb = XLSX.read(ev.target.result, { type: 'array', cellDates: false })
        const ws = wb.Sheets[wb.SheetNames[0]]
        const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true })
        const dataRows = rows.slice(1).filter(r => r[0] && r[7])
        if (!dataRows.length) { setFileErrorDemanda('Arquivo sem dados válidos.'); return }
        const versoes = [...new Set(dataRows.map(r => String(r[0]).trim()))]
        const anos    = [...new Set(dataRows.map(r => Number(r[2])))]
        setPendingFileDemanda({ name: file.name, data: dataRows, count: dataRows.length, versoes, anos })
      } catch {
        setFileErrorDemanda('Erro ao ler o arquivo.')
      }
    }
    reader.readAsArrayBuffer(file)
  }

  async function handleImportDemanda() {
    if (!pendingFileDemanda) return
    setImportingDemanda(true); setImportResultDemanda(null)
    try {
      const now = new Date().toISOString()
      const records = pendingFileDemanda.data.map(r => ({
        versao:             String(r[0] ?? '').trim(),
        mes:                String(r[1] ?? '').trim(),
        ano:                Number(r[2]) || null,
        geo_uf:             String(r[3] ?? '').trim() || null,
        comercial_operacao: String(r[5] ?? '').trim() || null,
        canal:              String(r[6] ?? '').trim() || null,
        cod_operacao:       String(r[7] ?? '').trim() || null,
        nome_operacao:      String(r[8] ?? '').trim() || null,
        cod_promax:         String(r[9] ?? '').trim() || null,
        cod_sap:            String(r[10] ?? '').trim() || null,
        produto:            String(r[11] ?? '').trim() || null,
        tipo:               String(r[12] ?? '').trim() || null,
        segmento:           String(r[13] ?? '').trim() || null,
        sub_segmento:       String(r[14] ?? '').trim() || null,
        marca:              String(r[15] ?? '').trim() || null,
        sub_marca:          String(r[16] ?? '').trim() || null,
        pack:               String(r[17] ?? '').trim() || null,
        vol_media_l6m:      r[18] !== '' ? Number(r[18]) : null,
        vol_media_l3m:      r[19] !== '' ? Number(r[19]) : null,
        vol_tend:           r[20] !== '' ? Number(r[20]) : null,
        demanda:            r[21] !== '' ? Number(r[21]) : null,
        volume_real:        r[22] !== '' ? Number(r[22]) : null,
        importado_em:       now,
        importado_por:      profile?.id,
      }))

      // Substitui por (versao, ano) — mantém versões diferentes coexistindo
      const versaoAnoKeys = [...new Set(records.map(r => `${r.versao}||${r.ano}`))]
      for (const key of versaoAnoKeys) {
        const [versao, ano] = key.split('||')
        const { error: delErr } = await supabase.from('demanda').delete().eq('versao', versao).eq('ano', Number(ano))
        if (delErr) throw delErr
      }

      for (const batch of chunk(records, 500)) {
        const { error } = await supabase.from('demanda').insert(batch)
        if (error) throw error
      }

      setImportResultDemanda({ ok: true, total: records.length })
      setPendingFileDemanda(null)
      await carregar()
    } catch (err) {
      setImportResultDemanda({ ok: false, msg: err.message || 'Erro ao importar.' })
    } finally {
      setImportingDemanda(false)
    }
  }

  async function excluirDemanda() {
    setExcluindoDemanda(true)
    await supabase.from('demanda').delete().neq('id', '00000000-0000-0000-0000-000000000000')
    setConfirmarDelDemanda(false)
    setExcluindoDemanda(false)
    await carregar()
  }

  // ── excluir base ─────────────────────────────────────────────────────────────

  async function excluirBase() {
    if (!confirmarDel) return
    setExcluindo(true)
    const { error } = await supabase
      .from('pedidos')
      .delete()
      .eq('arquivo_origem', confirmarDel.arquivo_origem)
      .is('viagem_id', null)
    if (!error) { setConfirmarDel(null); await carregar() }
    setExcluindo(false)
  }

  async function baixarBaseAmbev(base) {
    setBaixandoBase(base.arquivo_origem)
    try {
      const { data, error } = await supabase
        .from('pedidos')
        .select('data_puxada, codigo_revenda, revenda, codigo_fabrica, fabrica, numero_pedido, placa, cod_produto, descricao, embalagem, curva, qtde_pallets, qtde_skus')
        .eq('arquivo_origem', base.arquivo_origem)
        .order('numero_pedido')
      if (error || !data?.length) return
      const header = ['Data Puxada', 'Cód. Revenda', 'Revenda', 'Cód. Fábrica', 'Fábrica', 'Nº Pedido', 'Placa', 'Cód. Produto', 'Descrição', 'Embalagem', 'Curva', 'Qtde Pallets', 'Qtde SKUs']
      const rows = data.map(p => [
        p.data_puxada, p.codigo_revenda, p.revenda, p.codigo_fabrica, p.fabrica,
        p.numero_pedido, p.placa, p.cod_produto, p.descricao, p.embalagem,
        p.curva, p.qtde_pallets, p.qtde_skus,
      ])
      const wb = XLSX.utils.book_new()
      const ws = XLSX.utils.aoa_to_sheet([header, ...rows])
      XLSX.utils.book_append_sheet(wb, ws, 'BASE')
      XLSX.writeFile(wb, `${base.arquivo_origem}.xlsx`)
    } finally {
      setBaixandoBase(null)
    }
  }

  async function baixarCatalogoProd(base) {
    setBaixandoCatalogo(base.arquivo_origem)
    try {
      const { data, error } = await supabase
        .from('produtos_catalogo')
        .select('codigo, descricao, tipo_marca, linha_marca, embalagem, marca, vasilhame, garrafeira, peso_bruto, fator, grupo, ean, caixas_pallet, nr_fator_conversao, codigo_sap, ncm, subtipo')
        .eq('arquivo_origem', base.arquivo_origem)
        .order('codigo')
      if (error || !data?.length) return
      // Reconstrói nas mesmas posições do arquivo original (48 colunas)
      const rows = data.map(p => {
        const row = new Array(48).fill('')
        row[0]  = p.codigo ?? ''
        row[1]  = p.descricao ?? ''
        row[4]  = p.tipo_marca ?? ''
        row[5]  = p.linha_marca ?? ''
        row[6]  = p.embalagem ?? ''
        row[7]  = p.marca ?? ''
        row[8]  = p.vasilhame ?? ''
        row[9]  = p.garrafeira ?? ''
        row[12] = p.peso_bruto ?? ''
        row[13] = p.fator ?? ''
        row[17] = p.grupo ?? ''
        row[19] = p.ean ?? ''
        row[14] = p.nr_fator_conversao ?? ''
        row[21] = p.caixas_pallet ?? ''
        row[38] = p.codigo_sap ?? ''
        row[40] = p.ncm ?? ''
        row[47] = p.subtipo ?? ''
        return row
      })
      const wb = XLSX.utils.book_new()
      const ws = XLSX.utils.aoa_to_sheet([new Array(48).fill(''), ...rows])
      XLSX.utils.book_append_sheet(wb, ws, 'Produtos')
      XLSX.writeFile(wb, `${base.arquivo_origem}.xlsx`)
    } finally {
      setBaixandoCatalogo(null)
    }
  }

  async function baixarPreco() {
    setBaixandoPreco(true)
    try {
      const { data, error } = await supabase
        .from('precos_fabrica')
        .select('codigo, nome, tabela, data_vigencia, data_fim_vigencia, preco, ipi, icms_revenda, base_calc, preco_total')
        .order('codigo').order('tabela').order('data_vigencia')
      if (error || !data?.length) return
      const header = ['Código', 'Nome', 'Tabela', 'Data Vigência', 'Data Fim Vigência', 'Preço', 'IPI', 'ICMS Revenda', 'Base Cálculo', 'Preço Total']
      const rows = data.map(r => [r.codigo, r.nome, r.tabela, r.data_vigencia, r.data_fim_vigencia, r.preco, r.ipi, r.icms_revenda, r.base_calc, r.preco_total])
      const wb = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([header, ...rows]), 'Preços')
      XLSX.writeFile(wb, 'TABELA_PRECOS_FABRICA.xlsx')
    } finally { setBaixandoPreco(false) }
  }

  async function baixarDemanda() {
    setBaixandoDemanda(true)
    try {
      const { data, error } = await supabase
        .from('demanda')
        .select('versao, mes, ano, geo_uf, comercial_operacao, canal, cod_operacao, nome_operacao, cod_promax, cod_sap, produto, tipo, segmento, sub_segmento, marca, sub_marca, pack, vol_media_l6m, vol_media_l3m, vol_tend, demanda, volume_real')
        .order('ano').order('mes').order('cod_operacao')
      if (error || !data?.length) return
      const header = ['Versão','Mês','Ano','geo_dpg_uf','comercial_dpg_operacao','descricao_dpg_canal','cod_dpg_operacao','descricao_dpg_operacao','Cod Promax','Cod Sap','Produto','TIpo','Segmento','SubSegmento','Marca','SubMarca','Pack','Vol Real Média L6M','Vol Real Média L3M','Vol Real/Tend','Demanda','Volume Real']
      const rows = data.map(r => [r.versao, r.mes, r.ano, r.geo_uf, r.comercial_operacao, r.canal, r.cod_operacao, r.nome_operacao, r.cod_promax, r.cod_sap, r.produto, r.tipo, r.segmento, r.sub_segmento, r.marca, r.sub_marca, r.pack, r.vol_media_l6m, r.vol_media_l3m, r.vol_tend, r.demanda, r.volume_real])
      const wb = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([header, ...rows]), 'Export')
      XLSX.writeFile(wb, 'DEMANDA.xlsx')
    } finally { setBaixandoDemanda(false) }
  }

  async function baixarDeParaZero() {
    setBaixandoDeParaZero(true)
    try {
      const { data, error } = await supabase
        .from('depara_zero')
        .select('cod_promax, cod_sap, produto, tipo')
        .order('tipo').order('produto')
      if (error || !data?.length) return
      const header = ['Cod Promax', 'Cod Sap', 'Produto', 'Tipo']
      const rows = data.map(r => [r.cod_promax, r.cod_sap, r.produto, r.tipo])
      const wb = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([header, ...rows]), 'De Para')
      XLSX.writeFile(wb, 'DEPARAZERO.xlsx')
    } finally { setBaixandoDeParaZero(false) }
  }

  async function baixarDeParaHE() {
    setBaixandoDeParaHE(true)
    try {
      const { data, error } = await supabase
        .from('depara_high_end')
        .select('cod_promax, cod_sap, produto, tipo, segmento')
        .order('produto')
      if (error || !data?.length) return
      const header = ['Cod Promax', 'Cod Sap', 'Produto', 'Tipo', 'Segmento']
      const rows = data.map(r => [r.cod_promax, r.cod_sap, r.produto, r.tipo, r.segmento])
      const wb = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([header, ...rows]), 'Export')
      XLSX.writeFile(wb, 'DE_PARA_HIGH_END.xlsx')
    } finally { setBaixandoDeParaHE(false) }
  }

  return (
    <AdminLayout title="Importação de Bases">
      <div className="max-w-lg mx-auto px-4 pt-5 pb-8 space-y-5">

        {/* ── Upload ── */}
        <div className="bg-white rounded-2xl border border-cobeb-border overflow-hidden">
          <div className="flex items-center gap-2.5 px-5 py-3.5 border-b border-cobeb-border">
            <FileSpreadsheet size={16} className="text-cobeb-yellow" />
            <span className="text-cobeb-text text-sm font-semibold">Importar BASE Ambev</span>
          </div>
          <div className="p-4 space-y-3">
            <input ref={fileRef} type="file" accept=".xlsx" onChange={handleFileChange} className="hidden" />

            {!pendingFile ? (
              <button
                onClick={() => fileRef.current?.click()}
                className="w-full border-2 border-dashed border-cobeb-border hover:border-orange-500/50 rounded-xl py-6 flex flex-col items-center gap-2 transition-colors group"
              >
                <Upload size={18} className="text-slate-500 group-hover:text-cobeb-yellow transition-colors" />
                <span className="text-slate-500 text-sm">Selecionar arquivo BASE...</span>
                <span className="text-slate-600 text-xs">Padrão: BASE_DD-MM-YYYY.xlsx</span>
              </button>
            ) : (
              <div className="bg-[#EBF5FF] rounded-xl p-3.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <FileSpreadsheet size={16} className="text-cobeb-yellow shrink-0" />
                  <div>
                    <p className="text-cobeb-text text-sm font-medium">{pendingFile.name}</p>
                    <p className="text-slate-500 text-xs">{pendingFile.count.toLocaleString('pt-BR')} registros</p>
                  </div>
                </div>
                <button onClick={() => { setPendingFile(null); setImportResult(null) }} className="text-slate-500 hover:text-slate-400">
                  <X size={15} />
                </button>
              </div>
            )}

            {fileError && (
              <div className="flex items-center gap-2 text-red-400 text-xs bg-red-500/10 rounded-xl px-4 py-3">
                <AlertCircle size={13} className="shrink-0" />{fileError}
              </div>
            )}

            {importResult && (
              <div className={`rounded-xl px-4 py-3 text-xs ${importResult.ok ? 'bg-green-500/10' : 'bg-red-500/10'}`}>
                {importResult.ok ? (
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-1.5 text-green-400 font-semibold mb-2">
                      <CheckCircle2 size={13} />Importação concluída
                    </div>
                    <p className="text-green-400">+ {importResult.inseridos} pedido(s) inserido(s)</p>
                    <p className="text-cobeb-yellow">↻ {importResult.atualizados} pedido(s) atualizado(s)</p>
                    {importResult.deletados > 0 && (
                      <p className="text-slate-400">− {importResult.deletados} removido(s) da base</p>
                    )}
                    {importResult.ignorados > 0 && (
                      <p className="text-slate-500">⊘ {importResult.ignorados} ignorado(s) — viagem finalizada</p>
                    )}
                    {importResult.viagensAlteradas?.length > 0 && (
                      <p className="text-blue-400 mt-1">✎ Viagens alteradas: {importResult.viagensAlteradas.join(', ')}</p>
                    )}
                    {importResult.novasFabricas?.length > 0 && (
                      <div className="mt-3 pt-3 border-t border-amber-500/20">
                        <p className="text-amber-400 font-semibold mb-1">⚠ Nova{importResult.novasFabricas.length > 1 ? 's' : ''} fábrica{importResult.novasFabricas.length > 1 ? 's' : ''} detectada{importResult.novasFabricas.length > 1 ? 's' : ''}:</p>
                        {importResult.novasFabricas.map(f => (
                          <p key={f.codigo} className="text-amber-300 text-[11px]">· {f.nome} (código {f.codigo})</p>
                        ))}
                        <p className="text-slate-400 text-[11px] mt-1">Cadastre em Cadastros → Unidades para habilitar no mapa.</p>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="flex items-center gap-2 text-red-400">
                    <AlertCircle size={13} className="shrink-0" />{importResult.msg}
                  </div>
                )}
              </div>
            )}

            {pendingFile && (
              <button
                onClick={handleImport}
                disabled={importing}
                className="w-full bg-cobeb-navy hover:bg-cobeb-blue disabled:opacity-50 text-white text-sm font-semibold rounded-xl py-3 transition-colors flex items-center justify-center gap-2"
              >
                {importing
                  ? <><div className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" />Importando...</>
                  : <><Upload size={15} />Importar {pendingFile.count.toLocaleString('pt-BR')} registros</>}
              </button>
            )}
          </div>
        </div>

        {/* ── Lista de bases ── */}
        <div>
          <div className="flex items-center justify-between mb-3">
            <p className="text-cobeb-text text-sm font-semibold">{todasBases.length} base(s) importada(s)</p>
            <button onClick={carregar} className="text-slate-500 hover:text-cobeb-yellow transition-colors">
              <RefreshCw size={15} />
            </button>
          </div>

          {/* Baixar qualquer base importada (não só a vigente) */}
          {todasBases.length > 0 && (
            <div className="flex items-center gap-2 mb-3">
              <select
                value={baseDownSel}
                onChange={e => setBaseDownSel(e.target.value)}
                className="flex-1 min-w-0 bg-white border border-cobeb-border rounded-xl px-4 py-2.5 text-cobeb-text text-sm focus:outline-none focus:border-cobeb-blue transition-colors"
              >
                <option value="">Baixar base importada…</option>
                {todasBases.map(b => (
                  <option key={b.arquivo_origem} value={b.arquivo_origem}>
                    {b.arquivo_origem} · {b.total} reg.
                  </option>
                ))}
              </select>
              <button
                onClick={() => {
                  const base = todasBases.find(b => b.arquivo_origem === baseDownSel)
                  if (base) baixarBaseAmbev(base)
                }}
                disabled={!baseDownSel || baixandoBase === baseDownSel}
                title="Baixar base selecionada"
                className="shrink-0 bg-cobeb-navy hover:bg-cobeb-blue disabled:opacity-50 text-white text-sm font-semibold rounded-xl px-4 py-2.5 transition-colors flex items-center gap-2"
              >
                {baixandoBase === baseDownSel
                  ? <div className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" />
                  : <Download size={15} />}
                Baixar
              </button>
            </div>
          )}

          {loading ? (
            <div className="flex justify-center py-12">
              <div className="w-6 h-6 border-2 border-orange-500 border-t-transparent rounded-full animate-spin" />
            </div>
          ) : bases.length === 0 ? (
            <div className="text-center py-12">
              <Database size={28} className="text-cobeb-border mx-auto mb-3" />
              <p className="text-slate-500 text-sm">Nenhuma base importada ainda</p>
            </div>
          ) : (
            <div className="space-y-2">
              {bases.map(b => (
                <div key={b.arquivo_origem} className="bg-white rounded-2xl border border-cobeb-border px-4 py-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-cobeb-text text-sm font-semibold font-mono truncate">{b.arquivo_origem}</p>
                      <p className="text-slate-500 text-xs mt-0.5">Puxada: {ptDate(b.data_puxada)}</p>
                      <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                        <span className="text-xs text-cobeb-text font-medium">{b.total} reg.</span>
                        <span className="text-[10px] bg-green-500/10 text-green-400 border border-green-500/20 px-2 py-0.5 rounded-full">
                          {b.livres} livre(s)
                        </span>
                        {b.vinculados > 0 && (
                          <span className="text-[10px] bg-cobeb-navy/10 text-cobeb-yellow border border-cobeb-navy/20 px-2 py-0.5 rounded-full">
                            {b.vinculados} vinculado(s)
                          </span>
                        )}
                      </div>
                      <p className="text-slate-400 text[10px] mt-1 text-[10px]">Importado em: {ptTs(b.importado_em)}</p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0 mt-0.5">
                      <button
                        onClick={() => baixarBaseAmbev(b)}
                        disabled={baixandoBase === b.arquivo_origem}
                        title="Baixar base"
                        className="w-8 h-8 rounded-lg bg-[#EBF5FF] border border-cobeb-border flex items-center justify-center text-slate-500 hover:text-cobeb-blue hover:border-cobeb-blue/40 transition-colors disabled:opacity-50 shrink-0"
                      >
                        {baixandoBase === b.arquivo_origem
                          ? <div className="w-3.5 h-3.5 border-2 border-cobeb-blue/40 border-t-cobeb-blue rounded-full animate-spin" />
                          : <Download size={14} />}
                      </button>
                      <button
                        onClick={() => setConfirmarDel(b)}
                        disabled={b.livres === 0}
                        title={b.livres === 0 ? 'Todos os registros estão vinculados' : 'Excluir registros livres'}
                        className="w-8 h-8 rounded-lg bg-[#EBF5FF] border border-cobeb-border flex items-center justify-center text-slate-500 hover:text-red-400 hover:border-red-500/40 transition-colors disabled:opacity-30 disabled:cursor-not-allowed shrink-0"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* ── Seção: Tabela de Produtos ── */}
      <div className="max-w-lg mx-auto px-4 pb-8 space-y-5">

        {/* Upload produtos */}
        <div className="bg-white rounded-2xl border border-cobeb-border overflow-hidden">
          <div className="flex items-center gap-2.5 px-5 py-3.5 border-b border-cobeb-border">
            <Package size={16} className="text-cobeb-yellow" />
            <span className="text-cobeb-text text-sm font-semibold">Importar Tabela de Produtos</span>
          </div>
          <div className="p-4 space-y-3">
            <input ref={fileRefProd} type="file" accept=".xlsx" onChange={handleFileChangeProd} className="hidden" />

            {!pendingFileProd ? (
              <button
                onClick={() => fileRefProd.current?.click()}
                className="w-full border-2 border-dashed border-cobeb-border hover:border-orange-500/50 rounded-xl py-6 flex flex-col items-center gap-2 transition-colors group"
              >
                <Upload size={18} className="text-slate-500 group-hover:text-cobeb-yellow transition-colors" />
                <span className="text-slate-500 text-sm">Selecionar tabela de produtos...</span>
                <span className="text-slate-600 text-xs">Padrão: DD.MM.xlsx (ex: 01.11.xlsx)</span>
              </button>
            ) : (
              <div className="bg-[#EBF5FF] rounded-xl p-3.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <Package size={16} className="text-cobeb-yellow shrink-0" />
                  <div>
                    <p className="text-cobeb-text text-sm font-medium">{pendingFileProd.name}</p>
                    <p className="text-slate-500 text-xs">{pendingFileProd.count.toLocaleString('pt-BR')} produtos</p>
                  </div>
                </div>
                <button onClick={() => { setPendingFileProd(null); setImportResultProd(null) }} className="text-slate-500 hover:text-slate-400">
                  <X size={15} />
                </button>
              </div>
            )}

            {fileErrorProd && (
              <div className="flex items-center gap-2 text-red-400 text-xs bg-red-500/10 rounded-xl px-4 py-3">
                <AlertCircle size={13} className="shrink-0" />{fileErrorProd}
              </div>
            )}

            {importResultProd && (
              <div className={`rounded-xl px-4 py-3 text-xs ${importResultProd.ok ? 'bg-green-500/10' : 'bg-red-500/10'}`}>
                {importResultProd.ok ? (
                  <div className="flex items-center gap-1.5 text-green-400 font-semibold">
                    <CheckCircle2 size={13} />
                    {importResultProd.total.toLocaleString('pt-BR')} produtos importados/atualizados com sucesso
                  </div>
                ) : (
                  <div className="flex items-center gap-2 text-red-400">
                    <AlertCircle size={13} className="shrink-0" />{importResultProd.msg}
                  </div>
                )}
              </div>
            )}

            {pendingFileProd && (
              <button
                onClick={handleImportProd}
                disabled={importingProd}
                className="w-full bg-cobeb-navy hover:bg-cobeb-blue disabled:opacity-50 text-white text-sm font-semibold rounded-xl py-3 transition-colors flex items-center justify-center gap-2"
              >
                {importingProd
                  ? <><div className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" />Importando {pendingFileProd.count.toLocaleString('pt-BR')} produtos...</>
                  : <><Upload size={15} />Importar {pendingFileProd.count.toLocaleString('pt-BR')} produtos</>}
              </button>
            )}
          </div>
        </div>

        {/* Lista de catálogos importados */}
        {basesProd.length > 0 && (
          <div>
            <p className="text-cobeb-text text-sm font-semibold mb-3">{basesProd.length} catálogo(s) importado(s)</p>
            <div className="space-y-2">
              {basesProd.map(b => (
                <div key={b.arquivo_origem} className="bg-white rounded-2xl border border-cobeb-border px-4 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-cobeb-text text-sm font-semibold font-mono">{b.arquivo_origem}</p>
                    <p className="text-slate-500 text-xs mt-0.5">{b.total.toLocaleString('pt-BR')} produtos · Importado em: {ptTs(b.importado_em)}</p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      onClick={() => baixarCatalogoProd(b)}
                      disabled={baixandoCatalogo === b.arquivo_origem}
                      title="Baixar catálogo"
                      className="w-8 h-8 rounded-lg bg-[#EBF5FF] border border-cobeb-border flex items-center justify-center text-slate-500 hover:text-cobeb-blue hover:border-cobeb-blue/40 transition-colors disabled:opacity-50 shrink-0"
                    >
                      {baixandoCatalogo === b.arquivo_origem
                        ? <div className="w-3.5 h-3.5 border-2 border-cobeb-blue/40 border-t-cobeb-blue rounded-full animate-spin" />
                        : <Download size={14} />}
                    </button>
                    <button
                      onClick={() => setConfirmarDelProd(b)}
                      title="Excluir catálogo"
                      className="w-8 h-8 rounded-lg bg-[#EBF5FF] border border-cobeb-border flex items-center justify-center text-slate-500 hover:text-red-400 hover:border-red-500/40 transition-colors shrink-0"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* ── Seção: Tabela de Preços Fábrica ── */}
      <div className="max-w-lg mx-auto px-4 pb-8 space-y-5">

        <div className="bg-white rounded-2xl border border-cobeb-border overflow-hidden">
          <div className="flex items-center gap-2.5 px-5 py-3.5 border-b border-cobeb-border">
            <Tag size={16} className="text-cobeb-yellow" />
            <span className="text-cobeb-text text-sm font-semibold">Importar Tabela de Preços Fábrica</span>
          </div>
          <div className="p-4 space-y-3">
            <input ref={fileRefPreco} type="file" accept=".xlsx" onChange={handleFileChangePreco} className="hidden" />

            {!pendingFilePreco ? (
              <button
                onClick={() => fileRefPreco.current?.click()}
                className="w-full border-2 border-dashed border-cobeb-border hover:border-orange-500/50 rounded-xl py-6 flex flex-col items-center gap-2 transition-colors group"
              >
                <Upload size={18} className="text-slate-500 group-hover:text-cobeb-yellow transition-colors" />
                <span className="text-slate-500 text-sm">Selecionar tabela de preços...</span>
                <span className="text-slate-600 text-xs">Tabela Pratic · Substitui a importação anterior</span>
              </button>
            ) : (
              <div className="bg-[#EBF5FF] rounded-xl p-3.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <Tag size={16} className="text-cobeb-yellow shrink-0" />
                  <div>
                    <p className="text-cobeb-text text-sm font-medium">{pendingFilePreco.name}</p>
                    <p className="text-slate-500 text-xs">{pendingFilePreco.count.toLocaleString('pt-BR')} produtos · {pendingFilePreco.rowCount.toLocaleString('pt-BR')} preços (Pratic + Cheia)</p>
                  </div>
                </div>
                <button onClick={() => { setPendingFilePreco(null); setImportResultPreco(null) }} className="text-slate-500 hover:text-slate-400">
                  <X size={15} />
                </button>
              </div>
            )}

            {fileErrorPreco && (
              <div className="flex items-center gap-2 text-red-400 text-xs bg-red-500/10 rounded-xl px-4 py-3">
                <AlertCircle size={13} className="shrink-0" />{fileErrorPreco}
              </div>
            )}

            {importResultPreco && (
              <div className={`rounded-xl px-4 py-3 text-xs ${importResultPreco.ok ? 'bg-green-500/10' : 'bg-red-500/10'}`}>
                {importResultPreco.ok ? (
                  <div className="flex items-center gap-1.5 text-green-400 font-semibold">
                    <CheckCircle2 size={13} />
                    {importResultPreco.total.toLocaleString('pt-BR')} preços importados com sucesso
                  </div>
                ) : (
                  <div className="flex items-center gap-2 text-red-400">
                    <AlertCircle size={13} className="shrink-0" />{importResultPreco.msg}
                  </div>
                )}
              </div>
            )}

            {pendingFilePreco && (
              <button
                onClick={handleImportPreco}
                disabled={importingPreco}
                className="w-full bg-cobeb-navy hover:bg-cobeb-blue disabled:opacity-50 text-white text-sm font-semibold rounded-xl py-3 transition-colors flex items-center justify-center gap-2"
              >
                {importingPreco
                  ? <><div className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" />Importando {pendingFilePreco.count.toLocaleString('pt-BR')} preços...</>
                  : <><Upload size={15} />Importar {pendingFilePreco.rowCount.toLocaleString('pt-BR')} preços ({pendingFilePreco.count.toLocaleString('pt-BR')} produtos)</>}
              </button>
            )}
          </div>
        </div>

        {infoPreco && (
          <div className="bg-white rounded-2xl border border-cobeb-border px-4 py-3 flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-cobeb-text text-sm font-semibold">Tabela de Preços Fábrica</p>
              <p className="text-slate-500 text-xs mt-0.5">{infoPreco.total.toLocaleString('pt-BR')} produtos · Importado em: {ptTs(infoPreco.importado_em)}</p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                onClick={baixarPreco}
                disabled={baixandoPreco}
                title="Baixar tabela de preços"
                className="w-8 h-8 rounded-lg bg-[#EBF5FF] border border-cobeb-border flex items-center justify-center text-slate-500 hover:text-cobeb-blue hover:border-cobeb-blue/40 transition-colors disabled:opacity-50 shrink-0"
              >
                {baixandoPreco ? <div className="w-3.5 h-3.5 border-2 border-cobeb-blue/40 border-t-cobeb-blue rounded-full animate-spin" /> : <Download size={14} />}
              </button>
              <button
                onClick={() => setConfirmarDelPreco(true)}
                title="Excluir tabela de preços"
                className="w-8 h-8 rounded-lg bg-[#EBF5FF] border border-cobeb-border flex items-center justify-center text-slate-500 hover:text-red-400 hover:border-red-500/40 transition-colors shrink-0"
              >
                <Trash2 size={14} />
              </button>
            </div>
          </div>
        )}

        {/* ── Card: Tabela de Demanda ── */}
        <div className="bg-white rounded-2xl border border-cobeb-border overflow-hidden">
          <div className="flex items-center gap-2.5 px-5 py-3.5 border-b border-cobeb-border">
            <TrendingUp size={16} className="text-cobeb-yellow" />
            <span className="text-cobeb-text text-sm font-semibold">Importar Tabela de Demanda</span>
          </div>
          <div className="p-4 space-y-3">
            <input ref={fileRefDemanda} type="file" accept=".xlsx" onChange={handleFileChangeDemanda} className="hidden" />

            {!pendingFileDemanda ? (
              <button
                onClick={() => fileRefDemanda.current?.click()}
                className="w-full border-2 border-dashed border-cobeb-border hover:border-orange-500/50 rounded-xl py-6 flex flex-col items-center gap-2 transition-colors group"
              >
                <Upload size={18} className="text-slate-500 group-hover:text-cobeb-yellow transition-colors" />
                <span className="text-slate-500 text-sm">Selecionar planilha de demanda...</span>
                <span className="text-slate-600 text-xs">Padrão: DEMANDA.xlsx · Substitui por versão/ano</span>
              </button>
            ) : (
              <div className="bg-[#EBF5FF] rounded-xl p-3.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <TrendingUp size={16} className="text-cobeb-yellow shrink-0" />
                  <div>
                    <p className="text-cobeb-text text-sm font-medium">{pendingFileDemanda.name}</p>
                    <p className="text-slate-500 text-xs">
                      {pendingFileDemanda.count.toLocaleString('pt-BR')} linhas ·{' '}
                      {pendingFileDemanda.versoes.join(', ')} · {pendingFileDemanda.anos.join(', ')}
                    </p>
                  </div>
                </div>
                <button onClick={() => { setPendingFileDemanda(null); setImportResultDemanda(null) }} className="text-slate-500 hover:text-slate-400">
                  <X size={15} />
                </button>
              </div>
            )}

            {fileErrorDemanda && (
              <div className="flex items-center gap-2 text-red-400 text-xs bg-red-500/10 rounded-xl px-4 py-3">
                <AlertCircle size={13} className="shrink-0" />{fileErrorDemanda}
              </div>
            )}

            {importResultDemanda && (
              <div className={`rounded-xl px-4 py-3 text-xs ${importResultDemanda.ok ? 'bg-green-500/10' : 'bg-red-500/10'}`}>
                {importResultDemanda.ok ? (
                  <div className="flex items-center gap-1.5 text-green-400 font-semibold">
                    <CheckCircle2 size={13} />
                    {importResultDemanda.total.toLocaleString('pt-BR')} linhas importadas com sucesso
                  </div>
                ) : (
                  <div className="flex items-center gap-2 text-red-400">
                    <AlertCircle size={13} className="shrink-0" />{importResultDemanda.msg}
                  </div>
                )}
              </div>
            )}

            {pendingFileDemanda && (
              <button
                onClick={handleImportDemanda}
                disabled={importingDemanda}
                className="w-full bg-cobeb-navy hover:bg-cobeb-blue disabled:opacity-50 text-white text-sm font-semibold rounded-xl py-3 transition-colors flex items-center justify-center gap-2"
              >
                {importingDemanda
                  ? <><div className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" />Importando {pendingFileDemanda.count.toLocaleString('pt-BR')} linhas...</>
                  : <><Upload size={15} />Importar {pendingFileDemanda.count.toLocaleString('pt-BR')} linhas</>}
              </button>
            )}
          </div>
        </div>

        {infoDemanda && (
          <div className="bg-white rounded-2xl border border-cobeb-border px-4 py-3 flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-cobeb-text text-sm font-semibold">Tabela de Demanda</p>
              <p className="text-slate-500 text-xs mt-0.5">
                {infoDemanda.total.toLocaleString('pt-BR')} linhas · {infoDemanda.versao} {infoDemanda.ano} · Importado em: {ptTs(infoDemanda.importado_em)}
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                onClick={baixarDemanda}
                disabled={baixandoDemanda}
                title="Baixar tabela de demanda"
                className="w-8 h-8 rounded-lg bg-[#EBF5FF] border border-cobeb-border flex items-center justify-center text-slate-500 hover:text-cobeb-blue hover:border-cobeb-blue/40 transition-colors disabled:opacity-50 shrink-0"
              >
                {baixandoDemanda ? <div className="w-3.5 h-3.5 border-2 border-cobeb-blue/40 border-t-cobeb-blue rounded-full animate-spin" /> : <Download size={14} />}
              </button>
              <button
                onClick={() => setConfirmarDelDemanda(true)}
                title="Excluir tabela de demanda"
                className="w-8 h-8 rounded-lg bg-[#EBF5FF] border border-cobeb-border flex items-center justify-center text-slate-500 hover:text-red-400 hover:border-red-500/40 transition-colors shrink-0"
              >
                <Trash2 size={14} />
              </button>
            </div>
          </div>
        )}

        {/* ── Card: De-Para Zero ── */}
        <div className="bg-white rounded-2xl border border-cobeb-border overflow-hidden">
          <div className="flex items-center gap-2.5 px-5 py-3.5 border-b border-cobeb-border">
            <ArrowLeftRight size={16} className="text-cobeb-yellow" />
            <span className="text-cobeb-text text-sm font-semibold">Importar De-Para Zero</span>
          </div>
          <div className="p-4 space-y-3">
            <input ref={fileRefDeParaZero} type="file" accept=".xlsx" onChange={handleFileChangeDeParaZero} className="hidden" />

            {!pendingFileDeParaZero ? (
              <button
                onClick={() => fileRefDeParaZero.current?.click()}
                className="w-full border-2 border-dashed border-cobeb-border hover:border-orange-500/50 rounded-xl py-6 flex flex-col items-center gap-2 transition-colors group"
              >
                <Upload size={18} className="text-slate-500 group-hover:text-cobeb-yellow transition-colors" />
                <span className="text-slate-500 text-sm">Selecionar tabela de-para...</span>
                <span className="text-slate-600 text-xs">DEPARAZERO.xlsx · NAB ZERO e CERVEJA ZERO · Substitui tudo</span>
              </button>
            ) : (
              <div className="bg-[#EBF5FF] rounded-xl p-3.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <ArrowLeftRight size={16} className="text-cobeb-yellow shrink-0" />
                  <div>
                    <p className="text-cobeb-text text-sm font-medium">{pendingFileDeParaZero.name}</p>
                    <p className="text-slate-500 text-xs">
                      {pendingFileDeParaZero.count} produtos · {pendingFileDeParaZero.tipos.join(' · ')}
                    </p>
                  </div>
                </div>
                <button onClick={() => { setPendingFileDeParaZero(null); setImportResultDeParaZero(null) }} className="text-slate-500 hover:text-slate-400">
                  <X size={15} />
                </button>
              </div>
            )}

            {fileErrorDeParaZero && (
              <div className="flex items-center gap-2 text-red-400 text-xs bg-red-500/10 rounded-xl px-4 py-3">
                <AlertCircle size={13} className="shrink-0" />{fileErrorDeParaZero}
              </div>
            )}

            {importResultDeParaZero && (
              <div className={`rounded-xl px-4 py-3 text-xs ${importResultDeParaZero.ok ? 'bg-green-500/10' : 'bg-red-500/10'}`}>
                {importResultDeParaZero.ok ? (
                  <div className="flex items-center gap-1.5 text-green-400 font-semibold">
                    <CheckCircle2 size={13} />
                    {importResultDeParaZero.total} produtos importados com sucesso
                  </div>
                ) : (
                  <div className="flex items-center gap-2 text-red-400">
                    <AlertCircle size={13} className="shrink-0" />{importResultDeParaZero.msg}
                  </div>
                )}
              </div>
            )}

            {pendingFileDeParaZero && (
              <button
                onClick={handleImportDeParaZero}
                disabled={importingDeParaZero}
                className="w-full bg-cobeb-navy hover:bg-cobeb-blue disabled:opacity-50 text-white text-sm font-semibold rounded-xl py-3 transition-colors flex items-center justify-center gap-2"
              >
                {importingDeParaZero
                  ? <><div className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" />Importando...</>
                  : <><Upload size={15} />Importar {pendingFileDeParaZero.count} produtos</>}
              </button>
            )}
          </div>
        </div>

        {infoDeParaZero && (
          <div className="bg-white rounded-2xl border border-cobeb-border px-4 py-3 flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-cobeb-text text-sm font-semibold">De-Para Zero</p>
              <p className="text-slate-500 text-xs mt-0.5">{infoDeParaZero.total} produtos · Importado em: {ptTs(infoDeParaZero.importado_em)}</p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                onClick={baixarDeParaZero}
                disabled={baixandoDeParaZero}
                title="Baixar de-para zero"
                className="w-8 h-8 rounded-lg bg-[#EBF5FF] border border-cobeb-border flex items-center justify-center text-slate-500 hover:text-cobeb-blue hover:border-cobeb-blue/40 transition-colors disabled:opacity-50 shrink-0"
              >
                {baixandoDeParaZero ? <div className="w-3.5 h-3.5 border-2 border-cobeb-blue/40 border-t-cobeb-blue rounded-full animate-spin" /> : <Download size={14} />}
              </button>
              <button
                onClick={() => setConfirmarDelDeParaZero(true)}
                title="Excluir de-para zero"
                className="w-8 h-8 rounded-lg bg-[#EBF5FF] border border-cobeb-border flex items-center justify-center text-slate-500 hover:text-red-400 hover:border-red-500/40 transition-colors shrink-0"
              >
                <Trash2 size={14} />
              </button>
            </div>
          </div>
        )}

        {/* ── Card: De-Para High End ── */}
        <div className="bg-white rounded-2xl border border-cobeb-border overflow-hidden">
          <div className="flex items-center gap-2.5 px-5 py-3.5 border-b border-cobeb-border">
            <ArrowLeftRight size={16} className="text-cobeb-yellow" />
            <span className="text-cobeb-text text-sm font-semibold">Importar De-Para High End</span>
          </div>
          <div className="p-4 space-y-3">
            <input ref={fileRefDeParaHE} type="file" accept=".xlsx" onChange={handleFileChangeDeParaHE} className="hidden" />

            {!pendingFileDeParaHE ? (
              <button
                onClick={() => fileRefDeParaHE.current?.click()}
                className="w-full border-2 border-dashed border-cobeb-border hover:border-orange-500/50 rounded-xl py-6 flex flex-col items-center gap-2 transition-colors group"
              >
                <Upload size={18} className="text-slate-500 group-hover:text-cobeb-yellow transition-colors" />
                <span className="text-slate-500 text-sm">Selecionar tabela de-para...</span>
                <span className="text-slate-600 text-xs">DE PARA HIGH END.xlsx · Segmento High End · Substitui tudo</span>
              </button>
            ) : (
              <div className="bg-[#EBF5FF] rounded-xl p-3.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <ArrowLeftRight size={16} className="text-cobeb-yellow shrink-0" />
                  <div>
                    <p className="text-cobeb-text text-sm font-medium">{pendingFileDeParaHE.name}</p>
                    <p className="text-slate-500 text-xs">
                      {pendingFileDeParaHE.count} produtos · {pendingFileDeParaHE.segmentos.join(' · ')}
                    </p>
                  </div>
                </div>
                <button onClick={() => { setPendingFileDeParaHE(null); setImportResultDeParaHE(null) }} className="text-slate-500 hover:text-slate-400">
                  <X size={15} />
                </button>
              </div>
            )}

            {fileErrorDeParaHE && (
              <div className="flex items-center gap-2 text-red-400 text-xs bg-red-500/10 rounded-xl px-4 py-3">
                <AlertCircle size={13} className="shrink-0" />{fileErrorDeParaHE}
              </div>
            )}

            {importResultDeParaHE && (
              <div className={`rounded-xl px-4 py-3 text-xs ${importResultDeParaHE.ok ? 'bg-green-500/10' : 'bg-red-500/10'}`}>
                {importResultDeParaHE.ok ? (
                  <div className="flex items-center gap-1.5 text-green-400 font-semibold">
                    <CheckCircle2 size={13} />
                    {importResultDeParaHE.total} produtos importados com sucesso
                  </div>
                ) : (
                  <div className="flex items-center gap-2 text-red-400">
                    <AlertCircle size={13} className="shrink-0" />{importResultDeParaHE.msg}
                  </div>
                )}
              </div>
            )}

            {pendingFileDeParaHE && (
              <button
                onClick={handleImportDeParaHE}
                disabled={importingDeParaHE}
                className="w-full bg-cobeb-navy hover:bg-cobeb-blue disabled:opacity-50 text-white text-sm font-semibold rounded-xl py-3 transition-colors flex items-center justify-center gap-2"
              >
                {importingDeParaHE
                  ? <><div className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" />Importando...</>
                  : <><Upload size={15} />Importar {pendingFileDeParaHE.count} produtos</>}
              </button>
            )}
          </div>
        </div>

        {infoDeParaHE && (
          <div className="bg-white rounded-2xl border border-cobeb-border px-4 py-3 flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-cobeb-text text-sm font-semibold">De-Para High End</p>
              <p className="text-slate-500 text-xs mt-0.5">{infoDeParaHE.total} produtos · Importado em: {ptTs(infoDeParaHE.importado_em)}</p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                onClick={baixarDeParaHE}
                disabled={baixandoDeParaHE}
                title="Baixar de-para high end"
                className="w-8 h-8 rounded-lg bg-[#EBF5FF] border border-cobeb-border flex items-center justify-center text-slate-500 hover:text-cobeb-blue hover:border-cobeb-blue/40 transition-colors disabled:opacity-50 shrink-0"
              >
                {baixandoDeParaHE ? <div className="w-3.5 h-3.5 border-2 border-cobeb-blue/40 border-t-cobeb-blue rounded-full animate-spin" /> : <Download size={14} />}
              </button>
              <button
                onClick={() => setConfirmarDelDeParaHE(true)}
                title="Excluir de-para high end"
                className="w-8 h-8 rounded-lg bg-[#EBF5FF] border border-cobeb-border flex items-center justify-center text-slate-500 hover:text-red-400 hover:border-red-500/40 transition-colors shrink-0"
              >
                <Trash2 size={14} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ── Agente de Marcação: Alocação Semanal + Curva ABC ── */}
      <div className="max-w-lg mx-auto px-4 pb-8 space-y-4">
        <p className="text-slate-400 text-[11px] font-semibold uppercase tracking-wide px-1">Marcação</p>
        <ImportCardMarcacao
          titulo="Alocação Semanal"
          descricao="Arquivo Alocação Semanal.xlsx — malha fábrica × CD"
          Icon={ArrowLeftRight}
          cor="bg-emerald-600"
          tabela="marc_alocacao"
          parseFn={parseAlocacao}
          exportSpec={{
            filename: 'Alocação Semanal.xlsx',
            select: 'sku, revenda, fabrica_origem, embalagem, fornecimento_hl, semana, tipo_puxada',
            header: ['Código Cia', 'Código Promax', 'Origem', '', 'Semana', '', '', '', 'Fornecimento', '', 'Desc Destino', '', '', '', 'Embalagem', '', '', '', '', '', 'Tipo Puxada'],
            mapRow: (r) => { const a = Array(21).fill(''); a[1] = r.sku; a[2] = r.fabrica_origem; a[4] = r.semana; a[8] = r.fornecimento_hl; a[10] = r.revenda; a[14] = r.embalagem; a[20] = r.tipo_puxada; return a },
          }}
        />
        <ImportCardMarcacao
          titulo="Curva ABC"
          descricao="Arquivo Curva ABC.xlsx — curva e categoria por SKU × CD"
          Icon={TrendingUp}
          cor="bg-indigo-600"
          tabela="marc_curva_abc"
          parseFn={parseCurvaAbc}
          exportSpec={{
            filename: 'Curva ABC.xlsx',
            select: 'revenda, sku, descricao, curva, categoria',
            header: ['Unidade', 'Código', 'descricao', 'curva', 'categoria'],
            mapRow: (r) => [r.revenda, r.sku, r.descricao, r.curva, r.categoria],
          }}
        />
        <ImportCardMarcacao
          titulo="Venda Ponderada"
          descricao="Arquivo Venda Ponderada.xls — média 3 meses (comparar c/ o Painel)"
          Icon={BarChart3}
          cor="bg-cyan-600"
          tabela="marc_venda_ponderada"
          parseFn={parseVendaPonderada}
          exportSpec={{
            filename: 'Venda Ponderada.xlsx',
            select: 'revenda, sku, descricao, venda_3m, venda_2m, venda_1m, venda_ponderada_dia',
            header: ['Unidade', 'sku', 'descricao', 'Venda dia Ultimo 3 mês', 'Venda dia Ultimo 2 mês', 'Venda dia Ultimo  mês', 'venda_ponderada_dia'],
            mapRow: (r) => [r.revenda, r.sku, r.descricao, r.venda_3m, r.venda_2m, r.venda_1m, r.venda_ponderada_dia],
          }}
        />
        <ImportCardMarcacao
          titulo="Saldo Fábrica"
          descricao="Arquivo ESTOQUE FÁBRICA.xlsx — saldo por fábrica e produto, em paletes"
          Icon={Warehouse}
          cor="bg-amber-600"
          tabela="marc_estoque_fabrica"
          parseFn={parseEstoqueFabrica}
          avisoSemCD={false}
          exportSpec={{
            filename: 'Estoque Fábrica.xlsx',
            select: 'fabrica_codigo, sku, descricao, d0, transito, marc_d0, marc_d1, marc_d2, forn_d0, forn_d1, forn_d2, d2',
            header: ['FÁB', 'Cód + Produto', 'D0', 'Trânsito', 'Marc (D0)', 'Marc (D1)', 'Marc (D2)', 'Forn (D0)', 'Forn (D1)', 'Forn (D2)', 'D2'],
            mapRow: (r) => [r.fabrica_codigo, `${r.sku} - ${r.descricao}`, r.d0, r.transito, r.marc_d0, r.marc_d1, r.marc_d2, r.forn_d0, r.forn_d1, r.forn_d2, r.d2],
          }}
        />
      </div>

      {/* Modal confirmar exclusão */}
      {confirmarDel && (
        <div className="fixed inset-0 bg-black/70 z-50 flex items-end">
          <div className="w-full max-w-lg mx-auto bg-white rounded-t-3xl p-6 space-y-5">
            <div className="w-10 h-1 bg-[#1E3A5F] rounded-full mx-auto" />
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-red-500/20 flex items-center justify-center shrink-0">
                <AlertTriangle size={20} className="text-red-400" />
              </div>
              <div>
                <p className="text-cobeb-text font-semibold text-base">Excluir base</p>
                <p className="text-slate-500 text-sm mt-0.5 font-mono">{confirmarDel.arquivo_origem}</p>
                <p className="text-slate-500 text-sm mt-2">
                  <span className="text-red-400 font-semibold">{confirmarDel.livres} registro(s) livre(s)</span> serão excluídos permanentemente.
                </p>
                {confirmarDel.vinculados > 0 && (
                  <p className="text-cobeb-yellow text-xs mt-1">
                    {confirmarDel.vinculados} registro(s) vinculados a viagens serão mantidos.
                  </p>
                )}
                <p className="text-red-400 text-xs mt-2 font-medium">Esta ação não pode ser desfeita.</p>
              </div>
            </div>
            <div className="flex gap-3">
              <button onClick={() => setConfirmarDel(null)}
                className="flex-1 bg-[#EBF5FF] border border-cobeb-border text-slate-400 font-semibold py-4 rounded-2xl text-sm">
                Cancelar
              </button>
              <button onClick={excluirBase} disabled={excluindo}
                className="flex-1 bg-red-500 hover:bg-red-600 disabled:opacity-50 text-white font-semibold py-4 rounded-2xl text-sm transition-colors">
                {excluindo ? 'Excluindo...' : 'Excluir'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal confirmar exclusão — catálogo de produtos */}
      {confirmarDelProd && (
        <div className="fixed inset-0 bg-black/70 z-50 flex items-end">
          <div className="w-full max-w-lg mx-auto bg-white rounded-t-3xl p-6 space-y-5">
            <div className="w-10 h-1 bg-[#1E3A5F] rounded-full mx-auto" />
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-red-500/20 flex items-center justify-center shrink-0">
                <AlertTriangle size={20} className="text-red-400" />
              </div>
              <div>
                <p className="text-cobeb-text font-semibold text-base">Excluir catálogo</p>
                <p className="text-slate-500 text-sm mt-0.5 font-mono">{confirmarDelProd.arquivo_origem}</p>
                <p className="text-slate-500 text-sm mt-2">
                  <span className="text-red-400 font-semibold">{confirmarDelProd.total.toLocaleString('pt-BR')} produto(s)</span> serão excluídos permanentemente.
                </p>
                <p className="text-red-400 text-xs mt-2 font-medium">Esta ação não pode ser desfeita.</p>
              </div>
            </div>
            <div className="flex gap-3">
              <button onClick={() => setConfirmarDelProd(null)}
                className="flex-1 bg-[#EBF5FF] border border-cobeb-border text-slate-400 font-semibold py-4 rounded-2xl text-sm">
                Cancelar
              </button>
              <button onClick={excluirBaseProd} disabled={excluindoProd}
                className="flex-1 bg-red-500 hover:bg-red-600 disabled:opacity-50 text-white font-semibold py-4 rounded-2xl text-sm transition-colors">
                {excluindoProd ? 'Excluindo...' : 'Excluir'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Modal confirmar exclusão — de-para zero */}
      {confirmarDelDeParaZero && (
        <div className="fixed inset-0 bg-black/70 z-50 flex items-end">
          <div className="w-full max-w-lg mx-auto bg-white rounded-t-3xl p-6 space-y-5">
            <div className="w-10 h-1 bg-[#1E3A5F] rounded-full mx-auto" />
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-red-500/20 flex items-center justify-center shrink-0">
                <AlertTriangle size={20} className="text-red-400" />
              </div>
              <div>
                <p className="text-cobeb-text font-semibold text-base">Excluir De-Para Zero</p>
                <p className="text-slate-500 text-sm mt-2">
                  Todos os <span className="text-red-400 font-semibold">{infoDeParaZero?.total} produtos</span> serão excluídos permanentemente.
                </p>
                <p className="text-red-400 text-xs mt-2 font-medium">Esta ação não pode ser desfeita.</p>
              </div>
            </div>
            <div className="flex gap-3">
              <button onClick={() => setConfirmarDelDeParaZero(false)}
                className="flex-1 bg-[#EBF5FF] border border-cobeb-border text-slate-400 font-semibold py-4 rounded-2xl text-sm">
                Cancelar
              </button>
              <button onClick={excluirDeParaZero} disabled={excluindoDeParaZero}
                className="flex-1 bg-red-500 hover:bg-red-600 disabled:opacity-50 text-white font-semibold py-4 rounded-2xl text-sm transition-colors">
                {excluindoDeParaZero ? 'Excluindo...' : 'Excluir'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Modal confirmar exclusão — De-Para High End */}
      {confirmarDelDeParaHE && (
        <div className="fixed inset-0 bg-black/70 z-50 flex items-end">
          <div className="w-full max-w-lg mx-auto bg-white rounded-t-3xl p-6 space-y-5">
            <div className="w-10 h-1 bg-[#1E3A5F] rounded-full mx-auto" />
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-red-500/20 flex items-center justify-center shrink-0">
                <AlertTriangle size={20} className="text-red-400" />
              </div>
              <div>
                <p className="text-cobeb-text font-semibold text-base">Excluir De-Para High End</p>
                <p className="text-slate-500 text-sm mt-2">
                  Todos os <span className="text-red-400 font-semibold">{infoDeParaHE?.total} produtos</span> serão excluídos permanentemente.
                </p>
                <p className="text-red-400 text-xs mt-2 font-medium">Esta ação não pode ser desfeita.</p>
              </div>
            </div>
            <div className="flex gap-3">
              <button onClick={() => setConfirmarDelDeParaHE(false)}
                className="flex-1 bg-[#EBF5FF] border border-cobeb-border text-slate-400 font-semibold py-4 rounded-2xl text-sm">
                Cancelar
              </button>
              <button onClick={excluirDeParaHE} disabled={excluindoDeParaHE}
                className="flex-1 bg-red-500 hover:bg-red-600 disabled:opacity-50 text-white font-semibold py-4 rounded-2xl text-sm transition-colors">
                {excluindoDeParaHE ? 'Excluindo...' : 'Excluir'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Modal confirmar exclusão — tabela de demanda */}
      {confirmarDelDemanda && (
        <div className="fixed inset-0 bg-black/70 z-50 flex items-end">
          <div className="w-full max-w-lg mx-auto bg-white rounded-t-3xl p-6 space-y-5">
            <div className="w-10 h-1 bg-[#1E3A5F] rounded-full mx-auto" />
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-red-500/20 flex items-center justify-center shrink-0">
                <AlertTriangle size={20} className="text-red-400" />
              </div>
              <div>
                <p className="text-cobeb-text font-semibold text-base">Excluir tabela de demanda</p>
                <p className="text-slate-500 text-sm mt-2">
                  Todas as <span className="text-red-400 font-semibold">{infoDemanda?.total.toLocaleString('pt-BR')} linhas</span> serão excluídas permanentemente.
                </p>
                <p className="text-red-400 text-xs mt-2 font-medium">Esta ação não pode ser desfeita.</p>
              </div>
            </div>
            <div className="flex gap-3">
              <button onClick={() => setConfirmarDelDemanda(false)}
                className="flex-1 bg-[#EBF5FF] border border-cobeb-border text-slate-400 font-semibold py-4 rounded-2xl text-sm">
                Cancelar
              </button>
              <button onClick={excluirDemanda} disabled={excluindoDemanda}
                className="flex-1 bg-red-500 hover:bg-red-600 disabled:opacity-50 text-white font-semibold py-4 rounded-2xl text-sm transition-colors">
                {excluindoDemanda ? 'Excluindo...' : 'Excluir'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Modal confirmar exclusão — tabela de preços fábrica */}
      {confirmarDelPreco && (
        <div className="fixed inset-0 bg-black/70 z-50 flex items-end">
          <div className="w-full max-w-lg mx-auto bg-white rounded-t-3xl p-6 space-y-5">
            <div className="w-10 h-1 bg-[#1E3A5F] rounded-full mx-auto" />
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-red-500/20 flex items-center justify-center shrink-0">
                <AlertTriangle size={20} className="text-red-400" />
              </div>
              <div>
                <p className="text-cobeb-text font-semibold text-base">Excluir tabela de preços</p>
                <p className="text-slate-500 text-sm mt-2">
                  Todos os <span className="text-red-400 font-semibold">{infoPreco?.total.toLocaleString('pt-BR')} preços</span> serão excluídos permanentemente.
                </p>
                <p className="text-red-400 text-xs mt-2 font-medium">Esta ação não pode ser desfeita.</p>
              </div>
            </div>
            <div className="flex gap-3">
              <button onClick={() => setConfirmarDelPreco(false)}
                className="flex-1 bg-[#EBF5FF] border border-cobeb-border text-slate-400 font-semibold py-4 rounded-2xl text-sm">
                Cancelar
              </button>
              <button onClick={excluirTabelaPreco} disabled={excluindoPreco}
                className="flex-1 bg-red-500 hover:bg-red-600 disabled:opacity-50 text-white font-semibold py-4 rounded-2xl text-sm transition-colors">
                {excluindoPreco ? 'Excluindo...' : 'Excluir'}
              </button>
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  )
}
