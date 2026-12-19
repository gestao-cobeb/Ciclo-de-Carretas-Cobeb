// Sub-guias de cada Dashboard, por modo. Fonte única usada pelo menu lateral
// (DashboardLayout) e pelo conteúdo (Dashboard.jsx). Comercial e Volume não
// têm sub-guias (telas enxutas). A sub-guia ativa vive na URL (?sub=<id>);
// sem o parâmetro, vale a primeira da lista.
export const SUBABAS = {
  armazem: [
    { id: 'tempos',   label: 'Tempos' },
    { id: 'chegadas', label: 'Chegadas & Blitz' },
  ],
  puxada: [
    { id: 'estoque',      label: 'Estoque' },
    { id: 'furo',         label: 'Furo' },
    { id: 'planejamento', label: 'Planejamento' },
    { id: 'frota',        label: 'Frota' },
  ],
}
