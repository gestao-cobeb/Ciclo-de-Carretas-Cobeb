// Consulta `.in('col', ids)` em LOTES.
//
// Mandar centenas de UUIDs numa única URL estoura o teto de ~24KB da URI do
// servidor (PostgREST/Cloudflare) → HTTP 400. O supabase-js ENGOLE esse erro e
// devolve `{ data: null }`, então a tela fica vazia sem avisar — a família
// "falha vira nada aconteceu" deste sistema. O estouro é por CRESCIMENTO:
// ~650 UUIDs já cruzam o teto (medido: 639 ids = 23,7KB OK; 670 = 24,9KB = 400).
//
// 150 ids ≈ 5,7KB de URL, bem abaixo do teto. `queryFn` recebe cada lote e
// devolve a Promise do supabase ({ data, error }). Os lotes rodam em paralelo e
// o resultado é concatenado. Erro de qualquer lote é PROPAGADO (não engolido):
// quem chama deve deixar o erro aparecer na tela, não virar lista vazia.
//
// Chunkar pelo MESMO id que depois agrupa preserva a ordem por-id (ex.: todos
// os registros de um tarefa_id caem no mesmo lote, então um `.order` dentro do
// lote mantém "o mais recente primeiro" por id).
export async function fetchInChunks(ids, queryFn, chunkSize = 150) {
  if (!ids || ids.length === 0) return []
  const lotes = []
  for (let i = 0; i < ids.length; i += chunkSize) lotes.push(ids.slice(i, i + chunkSize))
  const partes = await Promise.all(lotes.map(queryFn))
  const out = []
  for (const { data, error } of partes) {
    if (error) throw error
    if (data) out.push(...data)
  }
  return out
}
