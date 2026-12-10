# Programação de Puxada — lógica do ativo de giro

> Referência da aba **Programação de Puxada** (módulo **Marcação**). Documenta o
> cálculo do ativo de giro para montar o texto do dia que vai no grupo de WhatsApp.
> **Pendente:** incluir o cálculo do **chapatex** junto (ver seção no fim).

## O que a aba faz

Monta, por **CD (unidade)**, a programação das viagens do dia — para onde cada
motorista vai e **quanto de ativo de giro** leva — num texto pronto para copiar no
WhatsApp. Título: `PROGRAMAÇÃO DE PUXADA {nome do CD} {data}`.

`LP`/`PM`/`AB` no print antigo eram abreviações de Lagoa da Prata / Pará de Minas /
Abaeté; hoje o título usa o **nome do CD como cadastrado** + a data.

## Fontes de dados

| Dado | Origem |
|---|---|
| Pedidos do dia | `pedidos` (cod_produto, qtde_pallets, qtde_skus, fabrica, unidade_id, numero_pedido, data_puxada) |
| Placa / motorista / horário | `ordem_coleta_agendamento` (definido na aba **Carros**, chave `numero_pedido`) |
| Embalagem / vasilhame / garrafeira | `produtos_catalogo` — col **G** `embalagem`, col **I** `vasilhame`, col **J** `garrafeira` |
| Rótulo da embalagem | `embalagens_giro` (cadastro na Metas) — SQL 143 |
| Rótulo do chopp (por código) | `programacao_chopp` (cadastro na Metas) — SQL 144 |
| Nome do motorista | `profiles` (perfil motorista) |

## Consolidação das viagens

- Uma **viagem** = pedidos com a **mesma placa do cavalo + mesmo horário de
  agendamento + mesma fábrica** (dentro do mesmo CD).
- Só entram pedidos **já agendados** na aba Carros (com placa **e** horário). Os sem
  agendamento ficam de fora e aparecem numa contagem de aviso.
- O campo **"Pedido"** do card lista **todos** os `numero_pedido` consolidados.
- A **consolidação do ativo de giro é por RÓTULO (nome)**, não por código: dois
  códigos diferentes com o mesmo rótulo somam numa linha só
  (ex.: `828` Brahma 30L + `8037` Stella 30L, ambos `BARRIL 30L` → `BARRIL 30L - {soma}`).

## Regra do ativo de giro (por item do pedido)

"Tem código" = valor presente e diferente de `null`/`''`/`'0'`.

1. **Chopp** (família `013 - BARRIL KEG`): se o `cod_produto` está cadastrado em
   `programacao_chopp` → conta em **CX** (`qtde_skus`), com o rótulo do cadastro, junto
   das demais linhas. **Não** passa pela regra de vasilhame/garrafeira abaixo.
2. **vasilhame presente** (com ou sem garrafeira) → vasilhame completo → soma em
   **PALETES** (`qtde_pallets`) no rótulo da embalagem (ex.: `300ml - 22`).
   *(inclui barris/kegs não-chopp, que têm vasilhame e não têm garrafeira.)*
3. **só garrafeira** (vasilhame 0, garrafeira ≠ 0) → caixa vazia →
   `{rótulo} - {qtd} (Somente garrafeira vazia)`.
4. **vasilhame 0 E garrafeira 0** → descartável → soma tudo em **`PBRI`**.

Embalagem sem rótulo cadastrado em `embalagens_giro` cai no **texto bruto** da col G.

### Rótulos (cadastro na guia Metas → seção "Programação de Puxada")

- **Embalagens do Ativo de Giro** (`embalagens_giro`): embalagem (col G, escolhida num
  seletor com os valores distintos do catálogo) → rótulo. Ex.: `017 - GARRAFA MEIA` → `300ml`.
- **Códigos de Chopp (Barril Keg)** (`programacao_chopp`): `cod_produto` → rótulo.
  Ex.: `838` → `BARRIL 50L`.

## Janela de datas (7 dias)

Os seletores de data de **Carros** e **Programação** só mostram datas dentro dos
**últimos 7 dias** contados a partir da **maior data importada** (ex.: maior = 15 →
mostra 08 a 15). Mesma âncora da limpeza automática dos agendamentos (SQL 142), que
apaga da `ordem_coleta_agendamento` o que sai dessa janela a cada importação de BASE.

## Formato do texto (por viagem)

```
PROGRAMAÇÃO DE PUXADA {CD} {dd/mm/aaaa}

{placa do cavalo} - {motorista}
Pedido - {números consolidados}
Fábrica: {fábrica}
Agendamento: {horário}
{rótulo} - {paletes}
{rótulo} - {paletes} (Somente garrafeira vazia)
PBRI - {paletes}
```

## Arquivos

- `src/pages/AgenteMarcacao.jsx` — aba `aba === 'programacao'`: loader
  `carregarProgramacao`, memo `programacao`, `textoProgramacaoCD`, helpers
  `temCodigoGiro`/`normEmb`/`datasNaJanela`.
- `src/pages/cadastros/Metas.jsx` — cadastros `EmbalagensGiro` e `CodigosChopp`.
- `sql/143_embalagens_giro.sql`, `sql/144_programacao_chopp.sql`.

## Decisões assumidas (confirmar com dado real)

- só-vasilhame (I≠0, J=0) → conta no rótulo em paletes (cobre barris não-chopp).
- descartável → rótulo fixo `PBRI`.

## Pendências

- **Chapatex:** incluir o cálculo do chapatex junto com o ativo de giro *(a fazer —
  definir de onde vem o dado, unidade, rótulo e em qual ponto do cálculo entra)*.
- **"ANT"** do print de barris: definir o que é (outro código de chopp? descartável
  específico? garrafeira?).
- Afinar formato final (ordem das linhas, arredondamento de palete) após teste real.
