# M10: freio de custo sem o vão do diário (30/12/2026)

Pergunta: o que sai do tempo medido de uma task para o freio de custo (REQ-SOM-2) parar de contar a noite em que o loop ficou parado, sem perdoar quem gastou?

Método: só leitura, sobre os diários deste repositório. Para cada um dos 117 tetos (vezes em que uma task chegou a `no_teto`), a conta do freio foi refeita no instante do teto. Em 109 há mediana de tempo; os outros 8 não têm freio. Limite = 4,5 × mediana das integradas × raiz(arquivos da task ÷ mediana de arquivos delas). O desconto vale igual na task e nas integradas.

## As 7 variantes

"Zeradas" são tasks com tempo bruto acima de 0 que ficam com 0 depois do desconto, entre as 308 com tempo.

| Variante: o que sai de cada passada | Freio dispara, em 109 | Decisões que mudam contra hoje | Zeradas, em 308 |
|---|---|---|---|
| Nada (a regra até a 2.9.1) | 13 | 0 | 0 |
| **V: vão de mais de 60 min entre dois eventos seguidos do diário da entrega** | **12** | **3** | **0** |
| VP: o vão e a pausa (`loop.pausa` e `pausa.declarada`) | 12 | 3, as mesmas | 3 |
| VPE: o vão, a pausa e a espera declarada só da task citada | 12 | 3, as mesmas | 3 |
| P: só a pausa | 13 | 0 | 3 |
| r1-B: o vão, a pausa e a espera declarada, em toda task | 9 | 6 | 3 |
| Estudo: silêncio de todos os diários, a pausa e a espera, em toda task | 9 | 6 | 3 |

- As 3 zeradas de VP, VPE e P são da GM-32 (T45, T46 e T47, com 47, 66 e 36 min): uma pausa que nunca foi retomada no diário cobre o que veio depois dela.
- As 3 zeradas de r1-B e do estudo são da GM-37 (T11, T15 e T16, com 42, 122 e 87 min): a espera era de outra task.

## As 3 decisões que mudam com a regra V

Tempo da task contra o limite, em min.

| Teto | Hoje | Com a regra | Muda para |
|---|---|---|---|
| GM-37 T9, 1º | 657 contra 315 | 254 contra 315 | não freia |
| GM-37 T10, 1º | 561 contra 172 | 158 contra 172 | não freia |
| GM-36 T3, 1º | 348 contra 586 | 275 contra 269 | freia: a mediana encolhe mais que a task |

## Os 12 tetos em que a regra freia

| Teto | Tempo contra limite (min) | Quem liberou | O que veio depois |
|---|---|---|---|
| GM-14 T0b, 1º | 62 contra 44 | dono | integrada |
| GM-14 T25, 1º | 314 contra 266 | dono | integrada |
| GM-27 T1, 1º | 156 contra 62 | dono | integrada |
| GM-31 T10, 1º | 113 contra 93 | Sombra | integrada |
| GM-33 T25, 2º | 229 contra 205 | dono | novo teto |
| GM-33 T25, 3º | 355 contra 326 | dono | nem integrada nem novo teto |
| GM-36 T3, 1º | 275 contra 269 | dono | novo teto |
| GM-36 T9, 3º | 498 contra 350 | dono | novo teto |
| GM-36 T9, 4º | 547 contra 350 | dono | integrada |
| GM-37 T1, 3º | 360 contra 337 | dono | integrada |
| GM-37 T10, 2º | 265 contra 251 | dono | novo teto |
| GM-37 T10, 3º | 329 contra 251 | dono | integrada |

## Ordem do diário

A medição ordenou os eventos pelo instante; o produto usa `ordenar`, que segue o `seq` dentro da sessão. Conferido nos 24 diários (as entregas e o sem entrega): os vãos de mais de 60 min são os mesmos nas duas ordens. O instante volta 3 vezes na ordem do produto, no máximo 119 ms.

**Veredito:** entra a regra V. Pausa e espera ficam de fora: somadas ao vão, não mudam nenhuma decisão quando a espera é só da task citada, e apagam trabalho real.

## Limites

- Trabalho real de mais de 60 min sem nenhum evento da entrega sai da conta. De 1.438 passadas fechadas, 23 têm um vão desses dentro; o menor é de 73 min e pega 6 passadas simultâneas, o que aponta máquina parada. Nenhum caso de trabalho real foi confirmado nem descartado.
- A conta de tokens não muda, e hoje nenhum produtor grava tokens por task.
- São diários de um projeto só, este.
