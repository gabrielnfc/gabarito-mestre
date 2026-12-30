# M12: limpeza automática, do `sessao.pouso` ao `/clear` (#241)

Task T11 da GM-38. Duas causas corrigidas: C1 (o pedido do CLI contava como tentativa de `/clear`) e C3 (task no teto que a Sombra decide: o mod saía calado). Este arquivo separa o que foi medido do que falta medir.

## Já medido, antes da mudança

Fonte: spike da GM-39 em 30/12/2026, `.claude-tmp/gm39/auto-clear.md` e as sondas de `.claude-tmp/gm39/sondas/` (pasta fora do git, só na máquina do dono). Dados: os 73 `sessao.pouso` dos diários deste repositório.

| O que | Casos | Do pouso ao `/clear` |
|---|---|---|
| Pouso do próprio mod | 13 | mediana 0,4 s, máximo 5,1 s |
| Pouso pelo CLI, limpo pelo mod | 33 | mediana 70 s |
| C1 explica a demora | 24 dos 33 | a sonda acerta o tempo real com até 5 s de erro |
| C3 | 1 (29/12, 23:18) | 18 min sem `/clear`, sem aviso e sem evento |

Na sonda, com o mod e o núcleo da 2.9.1 em relógio virtual e `/clear` simulado, a mudança mínima da C1 levou os 7 casos do teste de 66 a 81 s para 5 a 21 s, e a da C3 passou a limpar o caso de 29/12. É simulação: não prova o tempo numa sessão real.

## Sessão real: não medida

O aceite `sessao-real` pede estas repetições antes de publicar. Uma falha: aquela parte não é publicada. Nenhuma foi feita até a entrega do código da T11.

| Cena | Versão | Repetições pedidas | Tempo do `sessao.pouso` ao `sessao.inicio` de origem `clear` | Resultado |
|---|---|---|---|---|
| C1 | 2.9.1 | 5 | não medida | não medida |
| C1 | com a mudança | 5 | não medida | não medida |
| C3 | com a mudança | 3 | não medida | não medida |

Como montar cada cena:

- C1: entrega com 1 veredito, contexto acima do limite e 0 agentes. O orquestrador roda `pousar` e encerra o turno.
- C3: a mesma cena, com uma task no teto de rodadas, `sombra.libera_teto` ligada em `origin/HEAD` e as outras tasks integradas ou dependentes dela.

Com a mudança há mais de um `sessao.pouso` por limpeza: o do CLI (`via: 'dono'`) e o que o mod grava na primeira tentativa dele. O tempo conta do primeiro, o do CLI.

## Fora desta task

C2 (entrega sem veredito), C4 (conversa suja com mensagem do dono aberta) e C5 (branch de outra entrega) ficam para a 2.9.3.
