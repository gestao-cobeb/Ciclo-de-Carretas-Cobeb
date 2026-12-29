// Cache local (por aparelho) do resultado JÁ CALCULADO da Marcação.
//
// O módulo é um motor de cálculo em JS sobre 11 tabelas do Supabase; sem cache,
// toda reabertura refaz busca + cálculo e demora. Aqui guardamos só os arrays
// PEQUENOS de saída (sugestões / validação) + a data do estoque (`data_ref`, a
// versão) e o momento da última atualização. Nunca as tabelas cruas — elas
// estourariam a cota do localStorage.
//
// Invalidação: a tela compara o `data_ref` guardado com o último `data_ref` do
// banco (consulta de 1 linha). Igual → usa o cache; diferente → recarrega.
const PREFIXO = 'cobeb_marc_'

export function lerCache(chave) {
  try {
    const bruto = localStorage.getItem(PREFIXO + chave)
    return bruto ? JSON.parse(bruto) : null
  } catch {
    return null
  }
}

export function gravarCache(chave, valor) {
  try {
    localStorage.setItem(PREFIXO + chave, JSON.stringify(valor))
  } catch {
    // cota cheia ou storage indisponível: cache é otimização, não pode quebrar a tela
  }
}

export const chaveSugestao  = (uni)       => `sug_${uni || 'all'}`
export const chaveValidacao = (uni, data) => `val_${uni || 'all'}_${data}`
