import { jsPDF } from 'jspdf'

// ── Gerador do PDF "Ordem de Coleta" (um pedido) ──────────────────────────────
//
// Espelha a aba ORDEM DE COLETA da planilha de Marcação: blocos de cabeçalho,
// DESTINO (fábrica onde carrega), ORIGEM (filial/CD), INFORMAÇÕES DO VEÍCULO e a
// tabela de ITENS DO PEDIDO. Toda entrada é opcional e tratada como texto — data
// ou campo faltando NUNCA derruba a geração (o pecado desta tela é "falha vira
// nada aconteceu"; aqui o PDF sai sempre, com o que houver).
//
// Campos esperados (todos string/number, tolerante a null):
//   cabecalho: { numero_pedido, data, placa_cavalo, viagem, filial_origem, fab_destino }
//   destino:   { fornecedor_codigo, fabrica, endereco }
//   origem:    { data_retirada, cod_unidade, unidade, endereco, codigo_puxada }
//   veiculo:   { placa_cavalo, placa_carreta, motorista, cpf, horario, total_paletes, total_caixas }
//   itens:     [{ codigo, descricao, caixas, paletes }]

const BLUE  = [26, 79, 156]
const BLACK = [0, 0, 0]
const WHITE = [255, 255, 255]
const GRAY  = [90, 90, 90]
const GRAY_BG = [238, 238, 238]

const s = (v) => (v === null || v === undefined ? '' : String(v))

export function gerarOrdemColetaPdf({ cabecalho = {}, destino = {}, origem = {}, veiculo = {}, itens = [], filename }) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
  const pageW = 210, pageH = 297
  const mx = 14                 // margem lateral
  const W = pageW - 2 * mx
  const labelW = 52             // largura da coluna de rótulo nos pares label:value
  let y = 16

  // Título
  doc.setFont('helvetica', 'bold'); doc.setFontSize(16); doc.setTextColor(...BLUE)
  doc.text('ORDEM DE COLETA', pageW / 2, y, { align: 'center' })
  doc.setFontSize(9); doc.setTextColor(...GRAY)
  doc.text('COBEB · Ciclo de Carretas', pageW / 2, y + 5, { align: 'center' })
  y += 11

  // Linha de um par rótulo: valor
  const par = (label, value) => {
    doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5); doc.setTextColor(...BLACK)
    doc.text(s(label), mx, y)
    doc.setFont('helvetica', 'normal'); doc.setTextColor(40, 40, 40)
    const lines = doc.splitTextToSize(s(value), W - labelW)
    doc.text(lines, mx + labelW, y)
    y += Math.max(5.2, lines.length * 4.6)
  }

  // Barra de seção
  const secao = (titulo) => {
    y += 1.5
    doc.setFillColor(...BLACK); doc.rect(mx, y - 3.6, W, 5.6, 'F')
    doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5); doc.setTextColor(...WHITE)
    doc.text(s(titulo), mx + 2, y)
    y += 4.5
    doc.setTextColor(...BLACK)
  }

  // Cabeçalho do pedido
  par('Nº do Pedido (Extranet):', cabecalho.numero_pedido)
  par('Data:', cabecalho.data)
  par('Placa Cavalo:', cabecalho.placa_cavalo)
  if (s(cabecalho.viagem)) par('Viagem:', cabecalho.viagem)
  par('Filial de Origem:', cabecalho.filial_origem)
  par('Fab. Destino (cód. sistema):', cabecalho.fab_destino)

  // DESTINO (fábrica onde carrega)
  secao('DESTINO')
  par('Fornecedor (código):', destino.fornecedor_codigo)
  par('Fábrica:', destino.fabrica)
  par('Endereço:', destino.endereco)

  // ORIGEM (filial / CD)
  secao('ORIGEM')
  par('Data de Retirada:', origem.data_retirada)
  par('Cód. Unidade:', origem.cod_unidade)
  par('Unidade:', origem.unidade)
  par('Endereço:', origem.endereco)
  if (s(origem.codigo_puxada)) par('Código Puxada (estimado):', origem.codigo_puxada)

  // VEÍCULO
  secao('INFORMAÇÕES DO VEÍCULO')
  par('Placa Cavalo:', veiculo.placa_cavalo)
  par('Placa Carreta:', veiculo.placa_carreta)
  par('Nome Motorista:', veiculo.motorista)
  par('CPF Motorista:', veiculo.cpf)
  par('Horário Agendamento:', veiculo.horario)
  par('Total Paletes do Pedido:', veiculo.total_paletes)
  par('Total Caixas (Qtd):', veiculo.total_caixas)

  // ITENS DO PEDIDO (tabela)
  secao('ITENS DO PEDIDO')
  const cols = [
    { k: 'codigo',    label: 'Cód. Produto', w: 24, align: 'left' },
    { k: 'descricao', label: 'Descrição',    w: W - 24 - 22 - 24, align: 'left' },
    { k: 'caixas',    label: 'Qtd. (cx)',    w: 22, align: 'right' },
    { k: 'paletes',   label: 'Qtd. Paletes', w: 24, align: 'right' },
  ]
  const rowH = 5
  const headerRow = () => {
    doc.setFillColor(...GRAY_BG); doc.rect(mx, y - 3.4, W, rowH, 'F')
    doc.setFont('helvetica', 'bold'); doc.setFontSize(7.5); doc.setTextColor(...BLACK)
    let cx = mx
    for (const c of cols) {
      const tx = c.align === 'right' ? cx + c.w - 1.5 : cx + 1.5
      doc.text(c.label, tx, y, { align: c.align })
      cx += c.w
    }
    y += rowH
  }
  headerRow()
  doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5)
  for (const it of itens) {
    // quebra de página
    if (y > pageH - 18) {
      doc.addPage(); y = 16; headerRow(); doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5)
    }
    let cx = mx
    const desc = doc.splitTextToSize(s(it.descricao), cols[1].w - 3)[0] || ''
    const vals = { codigo: s(it.codigo), descricao: desc, caixas: s(it.caixas), paletes: s(it.paletes) }
    for (const c of cols) {
      const tx = c.align === 'right' ? cx + c.w - 1.5 : cx + 1.5
      doc.setTextColor(30, 30, 30)
      doc.text(vals[c.k], tx, y, { align: c.align })
      cx += c.w
    }
    doc.setDrawColor(225, 225, 225); doc.setLineWidth(0.1)
    doc.line(mx, y + 1.4, mx + W, y + 1.4)
    y += rowH
  }

  doc.save(filename || 'ordem_de_coleta.pdf')
  return doc
}
