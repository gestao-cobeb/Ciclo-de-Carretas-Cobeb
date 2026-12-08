import { jsPDF } from 'jspdf'

// ── Gerador do PDF "Ordem de Coleta" (um pedido) ──────────────────────────────
//
// Espelha a aba ORDEM DE COLETA da planilha de Marcação: logo COBEB + título no
// topo, resumo do pedido centralizado e blocos (DESTINO / ORIGEM / VEÍCULO /
// ITENS) em caixas com respiro entre si. Toda entrada é opcional e tratada como
// texto — data ou campo faltando NUNCA derruba a geração (o pecado desta tela é
// "falha vira nada aconteceu"; aqui o PDF sai sempre, com o que houver).
//
// Campos esperados (todos string/number, tolerante a null):
//   cabecalho: { numero_pedido, data, placa_cavalo, viagem, filial_origem, fab_destino }
//   destino:   { fornecedor_codigo, fabrica, endereco }
//   origem:    { data_retirada, cod_unidade, unidade, endereco, codigo_puxada }
//   veiculo:   { placa_cavalo, placa_carreta, motorista, cpf, horario, total_paletes, total_caixas }
//   itens:     [{ codigo, descricao, caixas, paletes }]

const BLUE    = [26, 79, 156]
const NAVY     = [18, 42, 82]
const BLACK   = [0, 0, 0]
const WHITE   = [255, 255, 255]
const GRAY_TX = [100, 100, 100]
const GRAY_BG = [243, 246, 250]
const GRAY_BR = [205, 213, 224]

const LOGO_RATIO = 762 / 177   // proporção do logo-cobeb-v2.png
const s = (v) => (v === null || v === undefined ? '' : String(v))

// Carrega o logo e o devolve PINTADO DE PRETO (dataURL), para o jsPDF. O logo
// padrão (logo-cobeb-v2) é branco/transparente — feito para o cabeçalho azul —
// e sumiria no PDF branco. Aqui todos os pixels opacos viram preto, preservando
// a transparência. Falha (ou fora do browser) → null, e o PDF sai sem logo.
async function carregarLogoDataUrl() {
  try {
    if (typeof document === 'undefined' || typeof Image === 'undefined') return null
    const base = (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL) || '/'
    const img = await new Promise((res, rej) => {
      const im = new Image()
      im.crossOrigin = 'anonymous'
      im.onload = () => res(im)
      im.onerror = rej
      im.src = `${base}logos/logo-cobeb-v2.png`
    })
    const canvas = document.createElement('canvas')
    canvas.width = img.naturalWidth || 762
    canvas.height = img.naturalHeight || 177
    const ctx = canvas.getContext('2d')
    ctx.drawImage(img, 0, 0)
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height)
    const px = imageData.data
    for (let i = 0; i < px.length; i += 4) {
      if (px[i + 3] > 0) { px[i] = 0; px[i + 1] = 0; px[i + 2] = 0 }  // mantém alpha, pinta de preto
    }
    ctx.putImageData(imageData, 0, 0)
    return canvas.toDataURL('image/png')
  } catch {
    return null
  }
}

export async function gerarOrdemColetaPdf({ cabecalho = {}, destino = {}, origem = {}, veiculo = {}, itens = [], filename }) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
  const pageW = 210, pageH = 297
  const mx = 20                 // margem lateral (conteúdo mais centralizado)
  const x0 = mx
  const W = pageW - 2 * mx      // 170mm
  const cxPage = pageW / 2

  // ── Cabeçalho: logo (topo-esquerdo) + título ao lado ───────────────────────
  const logo = await carregarLogoDataUrl()
  const logoW = 46, logoH = logoW / LOGO_RATIO
  const logoY = 13
  if (logo) {
    try { doc.addImage(logo, 'PNG', mx, logoY, logoW, logoH) } catch { /* sem logo */ }
  }
  const tx = mx + logoW + 6
  doc.setFont('helvetica', 'bold'); doc.setFontSize(17); doc.setTextColor(...NAVY)
  doc.text('ORDEM DE COLETA', tx, logoY + 6)
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(...GRAY_TX)
  doc.text('COBEB · Ciclo de Carretas', tx, logoY + 11)

  let y = logoY + logoH + 5
  doc.setDrawColor(...BLUE); doc.setLineWidth(0.6)
  doc.line(mx, y, mx + W, y)
  y += 7

  // ── Resumo do pedido (centralizado) ────────────────────────────────────────
  doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.setTextColor(...BLACK)
  doc.text(`PEDIDO Nº ${s(cabecalho.numero_pedido) || '—'}`, cxPage, y, { align: 'center' })
  y += 5.5
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.setTextColor(...GRAY_TX)
  const rota = [s(cabecalho.filial_origem), s(cabecalho.fab_destino)].filter(Boolean).join('  →  ')
  const resumo = [s(cabecalho.data), rota].filter(Boolean).join('   ·   ')
  if (resumo) { doc.text(resumo, cxPage, y, { align: 'center' }); y += 6 }
  else y += 1

  // ── Caixa de seção: título centralizado + pares rótulo/valor centrados ─────
  // Cada par é desenhado com o rótulo à direita de uma coluna central e o valor
  // à esquerda da mesma, deixando o conteúdo visualmente centrado na caixa.
  const secao = (titulo, pares) => {
    const linhas = pares.filter((p) => s(p[1]) !== '')
    if (linhas.length === 0) return
    const titleH = 7
    const rowH = 6
    const padT = 2.5, padB = 3
    const boxH = titleH + padT + linhas.length * rowH + padB

    // quebra de página se não couber
    if (y + boxH > pageH - 16) { doc.addPage(); y = 16 }

    // barra de título
    doc.setFillColor(...NAVY); doc.rect(x0, y, W, titleH, 'F')
    doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(...WHITE)
    doc.text(s(titulo), cxPage, y + 4.8, { align: 'center' })
    // corpo
    const bodyY = y + titleH
    const bodyH = padT + linhas.length * rowH + padB
    doc.setDrawColor(...GRAY_BR); doc.setLineWidth(0.3)
    doc.setFillColor(...WHITE); doc.rect(x0, bodyY, W, bodyH, 'FD')

    const colMid = cxPage          // coluna central onde os ":" se alinham
    let ry = bodyY + padT + 4
    for (const [label, value] of linhas) {
      doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5); doc.setTextColor(...NAVY)
      doc.text(`${s(label)}`, colMid - 2.5, ry, { align: 'right' })
      doc.setFont('helvetica', 'normal'); doc.setTextColor(40, 40, 40)
      const val = doc.splitTextToSize(s(value), x0 + W - colMid - 4)
      doc.text(val[0] || '', colMid + 2.5, ry)
      ry += rowH
    }
    y = bodyY + bodyH + 6        // respiro entre seções
  }

  secao('DESTINO (FÁBRICA — CARREGAMENTO)', [
    ['Fornecedor (código):', destino.fornecedor_codigo],
    ['Fábrica:', destino.fabrica],
    ['Endereço:', destino.endereco],
  ])

  secao('ORIGEM (FILIAL / CD)', [
    ['Data de Retirada:', origem.data_retirada],
    ['Cód. Unidade:', origem.cod_unidade],
    ['Unidade:', origem.unidade],
    ['Endereço:', origem.endereco],
    ['Código Puxada:', origem.codigo_puxada],
  ])

  secao('INFORMAÇÕES DO VEÍCULO', [
    ['Placa Cavalo:', veiculo.placa_cavalo],
    ['Placa Carreta:', veiculo.placa_carreta],
    ['Nome Motorista:', veiculo.motorista],
    ['CPF Motorista:', veiculo.cpf],
    ['Horário Agendamento:', veiculo.horario],
    ['Total Paletes:', veiculo.total_paletes],
    ['Total Caixas:', veiculo.total_caixas],
  ])

  // ── ITENS DO PEDIDO (tabela) ───────────────────────────────────────────────
  const titleH = 7
  if (y + titleH + 14 > pageH - 16) { doc.addPage(); y = 16 }
  doc.setFillColor(...NAVY); doc.rect(x0, y, W, titleH, 'F')
  doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(...WHITE)
  doc.text('ITENS DO PEDIDO', cxPage, y + 4.8, { align: 'center' })
  y += titleH

  const cols = [
    { k: 'codigo',    label: 'Cód. Produto', w: 26, align: 'left' },
    { k: 'descricao', label: 'Descrição',    w: W - 26 - 24 - 26, align: 'left' },
    { k: 'caixas',    label: 'Qtd. (cx)',    w: 24, align: 'right' },
    { k: 'paletes',   label: 'Qtd. Paletes', w: 26, align: 'right' },
  ]
  const rowH = 5.4
  const headerRow = () => {
    doc.setDrawColor(...GRAY_BR); doc.setLineWidth(0.3)
    doc.setFillColor(...GRAY_BG); doc.rect(x0, y, W, rowH, 'FD')
    doc.setFont('helvetica', 'bold'); doc.setFontSize(7.5); doc.setTextColor(...NAVY)
    let cx = x0
    for (const c of cols) {
      const txx = c.align === 'right' ? cx + c.w - 2 : cx + 2
      doc.text(c.label, txx, y + 3.7, { align: c.align })
      cx += c.w
    }
    y += rowH
  }
  headerRow()
  doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5)
  for (const it of itens) {
    if (y > pageH - 16) {
      doc.addPage(); y = 16; headerRow(); doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5)
    }
    let cx = x0
    const desc = doc.splitTextToSize(s(it.descricao), cols[1].w - 4)[0] || ''
    const vals = { codigo: s(it.codigo), descricao: desc, caixas: s(it.caixas), paletes: s(it.paletes) }
    for (const c of cols) {
      const txx = c.align === 'right' ? cx + c.w - 2 : cx + 2
      doc.setTextColor(35, 35, 35)
      doc.text(vals[c.k], txx, y + 3.6, { align: c.align })
      cx += c.w
    }
    doc.setDrawColor(230, 234, 240); doc.setLineWidth(0.1)
    doc.line(x0, y + rowH, x0 + W, y + rowH)
    y += rowH
  }
  // moldura externa da tabela
  doc.setDrawColor(...GRAY_BR); doc.setLineWidth(0.3)

  doc.save(filename || 'ordem_de_coleta.pdf')
  return doc
}
