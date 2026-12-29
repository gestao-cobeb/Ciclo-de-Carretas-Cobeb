import { useState, useEffect, useRef, useCallback } from 'react'
import { Upload, CheckCircle2, AlertCircle, Trash2, Download } from 'lucide-react'
import * as XLSX from 'xlsx'
import { supabase } from '../lib/supabase'
import { useAuth } from '../contexts/AuthContext'

const ZERO_UUID = '00000000-0000-0000-0000-000000000000'
function chunk(arr, size) {
  const out = []
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size))
  return out
}

/**
 * Card genérico de importação do Agente de Marcação (replace total).
 * Lê a 1ª aba do .xlsx/.xls, chama parseFn(rows, unidades) → registros, e
 * REGRAVA a tabela inteira (apaga tudo + insere) — reimportar substitui.
 *
 * props: { titulo, descricao, Icon, cor, tabela, parseFn, exportSpec, avisoSemCD }
 * avisoSemCD=false some com o aviso "sem CD reconhecido" (para imports que não
 * mapeiam CD, ex.: saldo por FÁBRICA).
 */
export default function ImportCardMarcacao({ titulo, descricao, Icon, cor = 'bg-emerald-600', tabela, parseFn, exportSpec, avisoSemCD = true }) {
  const { profile } = useAuth()
  const fileRef = useRef(null)
  const [exportando, setExportando] = useState(false)
  const [unidades, setUnidades] = useState([])
  const [pending, setPending] = useState(null)   // { name, count, records }
  const [erro, setErro] = useState('')
  const [result, setResult] = useState(null)      // { ok, total } | { ok:false, msg }
  const [importando, setImportando] = useState(false)
  const [info, setInfo] = useState(null)          // { total } existente

  const carregarInfo = useCallback(async () => {
    const { count } = await supabase.from(tabela).select('*', { count: 'exact', head: true })
    setInfo({ total: count ?? 0 })
  }, [tabela])

  useEffect(() => {
    supabase.from('unidades').select('id, nome, codigo').eq('tipo', 'revenda').eq('ativo', true)
      .then(({ data }) => setUnidades(data ?? []))
    carregarInfo()
  }, [carregarInfo])

  function handleFile(e) {
    const file = e.target.files?.[0]
    if (fileRef.current) fileRef.current.value = ''
    setErro(''); setResult(null); setPending(null)
    if (!file) return
    const reader = new FileReader()
    reader.onload = (ev) => {
      try {
        const wb = XLSX.read(ev.target.result, { type: 'array' })
        const ws = wb.Sheets[wb.SheetNames[0]]
        const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' })
        const records = parseFn(rows, unidades)
        if (!records.length) { setErro('Arquivo sem linhas válidas (confira o formato da planilha).'); return }
        setPending({ name: file.name, count: records.length, records })
      } catch {
        setErro('Erro ao ler o arquivo.')
      }
    }
    reader.readAsArrayBuffer(file)
  }

  async function importar() {
    if (!pending) return
    setImportando(true); setResult(null)
    try {
      const del = await supabase.from(tabela).delete().neq('id', ZERO_UUID)
      if (del.error) throw del.error
      const payload = pending.records.map((r) => ({
        ...r, arquivo_origem: pending.name, importado_por: profile?.id,
      }))
      for (const batch of chunk(payload, 500)) {
        const { error } = await supabase.from(tabela).insert(batch)
        if (error) throw error
      }
      const semCD = pending.records.filter((r) => !r.unidade_id).length
      setResult({ ok: true, total: pending.records.length, semCD })
      setPending(null)
      await carregarInfo()
    } catch (err) {
      setResult({ ok: false, msg: err.message || 'Erro ao importar.' })
    } finally {
      setImportando(false)
    }
  }

  async function limpar() {
    await supabase.from(tabela).delete().neq('id', ZERO_UUID)
    await carregarInfo()
    setResult(null)
  }

  // Exporta os dados atuais no MESMO formato que o parser lê (re-importável).
  async function exportar() {
    if (!exportSpec) return
    setExportando(true); setResult(null)
    try {
      const rows = []
      let from = 0
      for (;;) {
        const { data, error } = await supabase.from(tabela).select(exportSpec.select).range(from, from + 999)
        if (error) throw error
        if (!data?.length) break
        rows.push(...data)
        if (data.length < 1000) break
        from += 1000
      }
      const aoa = [exportSpec.header, ...rows.map(exportSpec.mapRow)]
      const ws = XLSX.utils.aoa_to_sheet(aoa)
      const wb = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(wb, ws, 'dados')
      const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' })
      const url = URL.createObjectURL(new Blob([buf], { type: 'application/octet-stream' }))
      const a = document.createElement('a')
      a.href = url; a.download = exportSpec.filename; a.click()
      URL.revokeObjectURL(url)
    } catch (err) {
      setResult({ ok: false, msg: 'Erro ao exportar: ' + (err.message || err) })
    } finally {
      setExportando(false)
    }
  }

  return (
    <div className="bg-white rounded-2xl border border-cobeb-border p-4">
      <div className="flex items-center gap-2 mb-1">
        <div className={`w-8 h-8 rounded-lg ${cor} flex items-center justify-center`}>
          {Icon && <Icon size={16} className="text-white" />}
        </div>
        <div>
          <p className="text-cobeb-text font-semibold text-sm">{titulo}</p>
          <p className="text-slate-500 text-xs">{descricao}</p>
        </div>
      </div>

      {info && (
        <p className="text-[11px] text-slate-400 mb-2">
          {info.total > 0 ? `${info.total.toLocaleString('pt-BR')} registros importados` : 'Nenhum registro ainda'}
        </p>
      )}

      <label className="flex items-center gap-2 border border-dashed border-cobeb-border rounded-xl px-3 py-2 text-sm text-slate-500 cursor-pointer hover:bg-[#EBF5FF]">
        <Upload size={15} />
        {pending ? pending.name : 'Selecionar arquivo .xlsx…'}
        <input ref={fileRef} type="file" accept=".xlsx,.xls" onChange={handleFile} className="hidden" />
      </label>

      {erro && (
        <div className="mt-2 text-xs text-red-600 flex items-center gap-1"><AlertCircle size={13} /> {erro}</div>
      )}

      {pending && (
        <button onClick={importar} disabled={importando}
          className={`mt-2 w-full flex items-center justify-center gap-2 ${cor} text-white rounded-xl py-2 text-sm font-semibold disabled:opacity-50`}>
          {importando
            ? <><div className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" /> Importando…</>
            : <><Upload size={15} /> Importar {pending.count.toLocaleString('pt-BR')} registros (substitui tudo)</>}
        </button>
      )}

      {result?.ok && (
        <div className="mt-2 text-xs text-emerald-700 flex items-start gap-1">
          <CheckCircle2 size={13} className="mt-0.5" />
          <span>
            {result.total.toLocaleString('pt-BR')} registros importados.
            {avisoSemCD && result.semCD > 0 && <span className="text-orange-600"> ⚠ {result.semCD} sem CD reconhecido (nome da unidade não casou).</span>}
          </span>
        </div>
      )}
      {result && !result.ok && (
        <div className="mt-2 text-xs text-red-600 flex items-center gap-1"><AlertCircle size={13} /> {result.msg}</div>
      )}

      {info?.total > 0 && (
        <div className="mt-2 flex items-center gap-4">
          {exportSpec && (
            <button onClick={exportar} disabled={exportando}
              className="text-[11px] text-cobeb-navy hover:underline flex items-center gap-1 disabled:opacity-50">
              <Download size={11} /> {exportando ? 'Gerando…' : 'Baixar atual'}
            </button>
          )}
          <button onClick={limpar} className="text-[11px] text-slate-400 hover:text-red-600 flex items-center gap-1">
            <Trash2 size={11} /> Limpar tabela
          </button>
        </div>
      )}
    </div>
  )
}
