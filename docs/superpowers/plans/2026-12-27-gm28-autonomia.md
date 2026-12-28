# GM-28 Autonomia e fluxo: plano de implementação (r6)

PBI: GM-28 (Enabler) · Versão 2.9.0 · Base: 2.8.5 publicada (GM-36), `c26025ed` · Branch `enabler/GM-28-autonomia` · Plano executável: `.claude-tmp/gm28/plano-290-r6.json` (vai a `.harness/entregas/GM-28/` na aprovação). A parte do REQ-PAR-1 tem plano próprio, para a 2.9.1: `.claude-tmp/gm28/plano-291-r1.json`.

(a) verificado no código ou por medição. (b) suposto. Linhas de `c26025ed`; caminhos relativos a `plugins/gabarito-mestre/`.

**Objetivo:** a conversa sem loop pousa, o dono para de receber pedido e mensagem errados, e o fluxo ganha a checagem rápida, a categoria do veredito, o review de entrega registrado e as métricas.

**Spec:** `docs/superpowers/specs/2026-12-15-gm26-regencia-design.md`. Emenda pronta para aplicar: `.claude-tmp/gm28/emenda-spec-290-r6.md`; a spec já emendada, para conferir, em `.claude-tmp/gm28/spec-emendada-r6.md`. Decisões do dono: `docs/superpowers/specs/2026-12-27-gm28-decisoes-dono.md` (D-G59 a D-G62, de 2026-12-27).

## O que mudou da r5 para a r6

O review r5 reprovou só por texto (0 BLOCKER, 2 MAJOR, 8 MINOR) e dispensou nova rodada: `.claude-tmp/gm28/review-plano-290-r5.md`. A r5 está em `.claude-tmp/gm28/plano-290-r5.md` e `plano-290-r5.json`.

| Achado | Mudança |
|---|---|
| MAJOR 1: T6b sem aceite para a forma reduzida | A T6b tem dois blocos de aceite e de mutações, marcados [inteira] e [reduzida]. Vale o que a última linha da T0b disser, e a escolha é gravada no diário por `desvio` antes do despacho |
| MAJOR 2: a regra do `encerrar` contrariava a D-G60 | Decisão do orquestrador: a skill publicada segue com "conferir o diário e pedir em 1 linha, com o comando pronto", e a skill `encerrar` não muda. O "roda com o sim" vale para o orquestrador deste repositório, com ordem do dono caso a caso, e está só no arquivo de decisões, com essa nota de alcance. Motivo: ensinar o modelo a gravar o encerramento em toda instalação seria a delegação que saiu desta versão. A E4 e a E8 da emenda dizem a mesma coisa |
| MINOR 1 | `plano-291-r1.json`, T5: saiu a citação da delegação; a cena passa a ser do comando do dono (cópia de antes em `plano-291-r1-antes-da-r6.json`) |
| MINOR 2 | T11 depende da T6b |
| MINOR 3 | Emenda E10: 9 linhas antigas da spec que ainda mandavam para a GM-28 o que foi para a GM-29 ou a 2.9.1 |
| MINOR 4 | Decisões renumeradas para D-G59 a D-G62: D-G29 a D-G32 já eram de 2026-11-21 |
| MINOR 5 | T0b: quem entrega a forma reduzida é a T6b |
| MINOR 6 | T11: com `entrega_encerrada` não há o que esperar; encerra o turno |
| MINOR 7 | T12: os 4 comandos da fumaça têm nome |
| MINOR 8 | Emenda E5: âncora no último item da lista |

## O que mudou da r4 para a r5

O dono respondeu em 27/12: "sim, pode seguir com as quatro". O encerrar por delegação **sai da 2.9.0** (D-G60). As versões anteriores do plano, com os 4 reviews e a medição, estão em `.claude-tmp/gm28/` (`plano-290-r1.md` a `plano-290-r4.md`).

| Decisão ou achado | Mudança |
|---|---|
| D-G60: o encerrar por delegação vai para a 2.10.0 | Saem T2, T2b, T2c e T3. Saem da T1 a via nova, a chave `delegacao` e o comando `encerrar` no CLI. A T0 media só a via: sai, e a medição fica como fonte (`.claude-tmp/gm28/t0/m1.md`) |
| D-G60: até lá, o orquestrador confere o diário e pergunta numa linha | T11 ganha a regra: antes de pedir o `encerrar` ao dono, conferir `entrega.encerrada` no diário |
| D-G59: REQ-PAR-1 na 2.9.1 | Já estava separado: `plano-291-r1.json` |
| D-G61: pouso sem loop entra, desligado e condicionado à medição | T0b, T6 e T6b, como na r4 |
| D-G62: fechar as PRs 19 e 20 | Ação do orquestrador, sem task |
| Decisões registradas | Arquivo de decisões criado agora; sai dos arquivos da T12 |
| Review r4, MINOR | Os 6 são do encerrar por delegação ou da página: vão com ele para a 2.10.0, como ponto de partida. O único que toca o que fica (cabeçalho do protótipo dizia r3) foi corrigido |

## Tasks

Descrição, aceites e mutações estão no `plano-290-r5.json`. Os ids das tasks que ficam não mudaram; por isso não há T0, T2, T3 nem T5.

| Task | O quê | Deps | Requisito |
|---|---|---|---|
| T0b | Medição: pouso sem entrega em sessão real (roda o orquestrador) | | REQ-POU-4 |
| T1 | Contratos e esqueleto: 2 tipos de evento e 2 comandos | | REQ-REG-7, REQ-FLX-2, REQ-MET-1 |
| T4 | `proxima` de entrega encerrada e git que não roda | T1 | REQ-DNO-4, REQ-MIU-1 |
| T6 | Pouso sem loop: quando pode limpar | | REQ-POU-4 |
| T6b | Pouso sem loop: ligação no mod (#189) | T0b, T6 | REQ-POU-4 |
| T7 | Checagem rápida antes do review (#153) | T4 | REQ-FLX-1 |
| T8 | Categoria no veredito (#136) | T7 | REQ-FLX-2 |
| T9 | Veredito do review de entrega (#116) | T1 | REQ-REG-7 |
| T10 | Métricas do diário (#134) | T1 | REQ-MET-1 |
| T11 | Skill: pedidos do dono no começo e o encerrar | T6b, T8, T9, T10 | REQ-DNO-5, REQ-DNO-4 |
| T12 | Versão 2.9.0 e fumaça | todas | todos |

São 10 tasks mais 1 medição.

**Por que a T1 existe.** `loop.mjs` tem 3.536 linhas e todo comando novo passa por ele. A T1 registra os 2 comandos novos devolvendo `nao_implementado`, como o arquivo já prevê (`:2622-2624`), e grava a forma dos 2 eventos. Assim T9 e T10 correm juntas, cada uma no seu módulo.

**Por que cada dependência existe.** T1, T4, T7 e T8 dividem `loop.mjs`: é a única fila, e não há como encurtá-la sem duas tasks no mesmo arquivo ao mesmo tempo. T9 e T10 preenchem os módulos que a T1 cria. T6b chama as funções da T6 e espera a T0b, que decide a forma inteira ou a reduzida. T11 cita os comandos de T8, T9 e T10, o aviso da T4 (que a T8 já tem atrás de si) e a chave do pouso na forma que a T6b implementou.

## Ondas

| Onda | Tasks |
|---|---|
| 0 | T0b, T1, T6 |
| 1 | T4, T6b, T9, T10 |
| 2 | T7 |
| 3 | T8 |
| 4 | T11 |
| 5 | T12 · **publica a 2.9.0** |

- Largura máxima 4; a cadeia mais longa tem 6, e é a fila do `loop.mjs`.
- T4, T7 e T8 são pequenas: abrem por P3 com cherry-pick sobre o commit da anterior e integram encadeadas num comando só.
- A T6b só espera a T0b e a T6: o pouso anda inteiro ao lado da fila.
- Integrações uma por vez, com a máquina quieta.

## Cenas

### Cenas da T6

Função pura, em `pouso-sem-loop.test.ts`; sem mod.

| Cena | Estado | Decisão |
|---|---|---|
| 1 | As 10 condições valendo | Limpa |
| 2 | Sem onboarding | Não limpa |
| 3 | Chave desligada; chave só local (2 testes) | Não limpa |
| 4 | Vaga sem posse (`recusada`) | Não limpa |
| 5 | `PAUSAR` | Não limpa |
| 6 | 1 agente vivo; turno aberto; abaixo do limite (3 testes) | Não limpa, com o que espera |
| 7 | Comando em segundo plano; pergunta aberta ao dono (2 testes) | Não limpa |
| 8 | Campo de segundo plano ou de pergunta ausente | Não limpa |
| 9 | Retomada: ausente; anterior ao pedido; de outra sessão; sem 1 das 3 seções; completa (5 testes) | Inválida nas 4; válida |
| 10 | Loop ativo | "Não limpa: loop ativo" |

### Cenas da T6b, forma inteira

Vale se a T0b terminar em "forma da T6b: inteira". No mundo de teste do mod, com a decisão da T6 dada pela ponte.

| Cena | Estado | Resultado |
|---|---|---|
| 1 | Decisão "limpa", arquivo válido | Pede, valida, limpa e submete |
| 2 | Decisão "não limpa" | Conversa igual; o motivo aparece 1 vez |
| 3 | Arquivo inválido no fim do turno | Não limpa; avisa com o motivo e o comando |
| 4 | Duas sessões no mesmo checkout | Cada uma com o seu estado e o seu arquivo |
| 5 | Limpou e o envio da retomada falhou | O aviso traz o caminho do arquivo |
| 6 | `/loop` armado | A retomada traz o prompt literal |
| 7 | 3 tentativas sem limpar | Para de tentar e avisa 1 vez |
| 8 | Entrega identificada sem `plano.json` | Pousa pelo caminho novo; o "agora não" do diário dela é honrado |

### Cenas da T6b, forma reduzida

Vale se a T0b terminar em "forma da T6b: reduzida". O mod nunca abre turno, nunca limpa e nunca submete.

| Cena | Estado | Resultado |
|---|---|---|
| 1 | Decisão "limpa" (acima do limite, chave ligada, tudo certo) | 1 aviso por conversa, com o motivo e o comando para o dono limpar; nenhum `/clear` |
| 2 | A mesma, no 2º e no 3º fim de turno | Nenhum aviso novo |
| 3 | Decisão "não limpa" por chave desligada, sem onboarding ou vaga sem posse (3 testes) | Nenhum aviso |
| 4 | Decisão "não limpa" por agente vivo, pausa, comando em segundo plano ou pergunta aberta | O motivo aparece 1 vez |
| 5 | Entrega identificada sem `plano.json` | O mesmo aviso da cena 1 |

Nas duas formas, loop ativo: os testes de pouso de hoje, sem mudar.

### Cenas da T10

| Cena | Diário | Resultado |
|---|---|---|
| 1 | Task 3 h no teto, até o `liberar` do dono | Causa "teto" = 3 h; causa "dono" = 0; campo à parte "esperou o dono" = 3 h |
| 2 | Espera declarada de 1 h por recurso | 1 h em "espera: recurso" |
| 3 | Mesmo evento em 2 arquivos | Conta 1 vez |
| 4 | 5 h entre início e conclusão | Fora do tempo com agente, contado à parte |
| 5 | 2 reprovações e 1 aprovação | 3 rodadas; 1ª rodada reprovada |
| 6 | Aprovada às 10h, integrada às 11h | 1 h de aprovada a integrada |
| 7 | Diário fora de ordem | "não sei" em todo campo |
| 8 | Nenhuma task iniciada | Zeros de verdade |
| 9 | `review.categorias` em 2 vereditos | Contagem por categoria |

## Premissas

| Premissa | Marca |
|---|---|
| Sem loop o mod não pousa, e a ponte devolve o mesmo valor para 5 situações | (a) `mod/gabarito.mjs:369-400`, `pouso.ts:434-442` |
| O limite padrão de contexto vale sem config | (a) `limite-contexto.ts:13` |
| `lerConfigContexto` só devolve as 5 chaves conhecidas, e o teste compara a config inteira | (a) `limite-contexto.ts:14`; `limite-contexto.test.ts:14`, `:18-27`. A T6 muda o literal |
| O mod enxerga comando em segundo plano e pergunta aberta; o orquestrador grava o arquivo de retomada sem pergunta da guarda | (b): T0b, com a forma reduzida como saída |
| `proxima` de entrega encerrada manda concluir ou despachar | (a) medição da delegação, P2; M1 |
| O Stop e o relógio já calam em entrega publicada | (a) `stop-loop.mjs:553`, `relogio.mjs:197` |
| Qualquer falha do git vira `fora_de_repo` | (a) `loop.mjs:195-218` |
| O `concluir` grava o sha da branch, não o da árvore de trabalho | (a) `loop.mjs:2788`. Por isso a T7 recusa árvore suja |
| 2 voltas de 20 a 40 min por lint de 1 linha | (a) no projeto piloto (#153); aqui, 1 caso |
| A 2.8.5 lê diário com os 2 tipos novos sem erro, e o `proxima` dela pede atualizar o plugin | (a) `.claude-tmp/gm28/t0/m1.md` |
| `encerrar` segue fora do CLI | (a) `comando-dono.test.mjs:582`, que não muda |
| Tempo de cada `teste_afetado` cerca de 1 min | (b): medir antes do despacho. `mod-test.sh` leva de 38 a 120 s e ficou só na T6b |
| `SKILL.md` do loop não tem espaço | (a) 20.943 de 20.945 bytes |

## Costura (P9)

| Produz | Task | Quem lê | Teste |
|---|---|---|---|
| decisão do pouso e campos da ponte | T6 | mod (T6b) | `costura-mod-contexto.test.mjs` |
| `review.categorias` | T8 (forma na T1) | métricas (T10) | `fumaca-gm28-fluxo` |
| `veredito.entrega` | T9 (forma na T1) | decisão da entrega | `decidir-avisa-sem-review` |
| `gates.rapidos` | T7 | `concluir` | `issue-153-lint-antes-do-review` |
| espera `entrega_encerrada` | T4 | orquestrador, pela regra da T11 | `fumaca-gm28-encerrada-e-reaberta` |

## Regras para o brief

- **Contexto.** `loop.mjs`, `mod/test/gabarito.test.ts` (515 KB) e `skills-shell.test.mjs` nunca são lidos inteiros: o brief leva as linhas. Risco maior: T6b.
- **Mutação** no teste novo da task, com `--test-name-pattern`. Pelo `mod-test.sh` só as da T6b: 4 na forma inteira, 3 na reduzida, nunca as duas listas.
- **T6b.** O brief diz a forma, com a linha da T0b e o `desvio` gravado; o revisor cobra só o bloco dessa forma.
- **`mod-test.sh`** com saída 0 antes do commit em T6b e T12 (na T12 fora do `teste_afetado`).
- **Guarda.** Quem lê `loop.mjs`, `comando-dono.mjs` e o script de entrega usa a leitura de arquivo, não `sed` nem `cat` com o nome do script: a guarda nega a subagent. Texto que cita esses nomes se grava pela ferramenta de escrita, nunca por heredoc.
- **P19.** A T1 refaz o `git grep` das listas fixas antes do despacho.
- **CI adiantado (P20)** lido antes do veredito. Git de `.claude-tmp/gitbin` no PATH. Nenhum `pkill`.
- **Sem nome de projeto, pessoa ou caminho alheio** em teste, fixture, CHANGELOG ou medição.

## O que fica fora

| Item | Destino | Por quê |
|---|---|---|
| Encerrar pelo orquestrador (#99, #191; REQ-DEL-1) | 2.10.0 (D-G60) | Decisão do dono. Ponto de partida: a regra medida (18 de 21 aqui; 5 de 9 dos casos do dono; 0 par errado) e a brecha a fechar primeiro, a aprovação de emenda que o próprio orquestrador grava (`review-plano-290-r4.md`, MAJOR 1). Com ele vão o painel "por delegação", a regra mais dura no comando do dono e os 6 MINOR do review r4 |
| REQ-PAR-1 (#78, #108, #112) | 2.9.1 (D-G59), `plano-291-r1.json` | Decisão do dono |
| REQ-PLN-1 (#93, #104, #115) e o resto da #154; REQ-PLN-2 (#109); REQ-GRD-2 (#111) | 2.9.1 | Não cabem nesta |
| REQ-DNO-3 (#103) | 2.9.1, atrás da medição S8 | Pergunta S8 da spec sem resposta |
| Plano largo (#137); lista de ataque no brief (#136, item 3); ação `replanejar` (#135) | 2.9.1 | Dependem do PLN-1 ou de vereditos com categoria |
| Mutações prescritas no `concluir` (#136, item 2) | 2.9.1 só a medição S-A; a mudança, sem versão | Critério: 15 % das reprovações |
| Review por lentes (#136, item 4) | Sem versão | Sem medida |
| Campo de pedidos do dono no plano | Sem versão | 3 de 4 em 2 entregas: amostra mínima |
| Orçamento estourado pela Sombra (#132) | 2.10.0, com medição nova | 6 de 12, em 7 tasks; nenhum teto separa quem termina |
| REQ-AMB-1 (#90, #100, #107); aprovar spec por delegação (REQ-REG-11); `responder` e `reabrir-entrega` por delegação; task órfã; `medir` de lote; linha de fluxo no painel (#134, itens 2 e 3); review só do delta | 2.10.0 | Como na r4 |
| Prova do relógio depois da cota, em sessão real | Aceite desta entrega ("Medir durante") | Não é código novo |
| Restos do relógio; REQ-REG-1, 2, 3, 4, 10 e 11 | 2.10.0 | Ordem aprovada em 26/12 |
| PRs 19 e 20 | **Fechar** (D-G62), com agradecimento | O conteúdo saiu (CHANGELOG `:684`, `:706`, `:726`); a regra da 19 entrou alterada; as duas têm conflito |

**MINOR que entram:** os 3 da GM-36 em `backlog-pendente.md`, na T12; o `proxima` de entrega encerrada, na T4.

## Riscos

- **T6b limpa conversa.** Retomada ruim perde trabalho: chave desligada por padrão, arquivo conferido e forma reduzida se a T0b não achar os sinais.
- **T7 roda comando do projeto dentro do `concluir`.** Teto de 90 s; árvore suja recusa.
- **T4 muda o que o `proxima` responde.** Entrega encerrada deixa de receber `concluir`: quem dependia disso para saber que faltava algo passa a ler o aviso.
- **Sessão aberta na 2.8.5** não entende os 2 tipos novos e pede atualizar o plugin: atualizar todos os escopos ao publicar.
- **O dono segue digitando o `encerrar`.** A T4 e a T11 só tiram o pedido errado e o pedido repetido. Neste repositório o orquestrador roda com o sim dele (D-G60); o produto não ensina isso.

## Medir durante

1. **Relógio depois da cota (pendência da 2.8.3, aprovada em 26/12).** Esta entrega roda com o relógio ligado: contar os prompts humanos entre a 1ª task e o fim. Não retomou sozinha depois da cota ⇒ a correção é a 1ª task da 2.9.1.
2. **Pouso sem loop.** Depois da T6b, com a chave ligada aqui, 1 sessão real passa do limite, pousa e retoma do arquivo.
3. **Repetir a S-M** com o comando da T10, 1 semana depois de publicar: falta de coordenação acima de 20 % do tempo parado volta a ser prioridade.

## Volta à 2.8.5

A 2.8.5 lê o diário da 2.9.0: os 2 tipos novos não derrubam nada, e o `proxima` dela pede atualizar o plugin (a: M1). Nenhum valor novo em tipo conhecido. Voltam: a conversa sem loop que não pousa, o `proxima` que manda concluir entrega encerrada e a mensagem "não é um repositório" com o git parado.

## Validação

`node .claude-tmp/gm28/montar-290-r6.mjs` monta o plano a partir do r5; `node .claude-tmp/gm28/validar-r2.mjs plano-290-r6.json T12 gm28` confere (só leitura; a suíte não rodou). O `plano-291-r1.json` mudou só na T5 e valida igual (8 tasks).

```
plano-290-r6.json (GM-28): validarPlano ok, 11 tasks; conferirExecutavel ok=true problemas=0 []
ondas {"0":["T0b","T1","T6"],"1":["T4","T6b","T9","T10"],"2":["T7"],"3":["T8"],"4":["T11"],"5":["T12"]}
pares com arquivo comum sem ordem: 0; arquivo novo em 2 tasks: 0; testes citados sem origem: 0; fora do fim (T12): 0; mutações fora do prefixo ou do escopo: 0; src sem dist: 0
cadeia mais longa: 6; largura máxima: 4
5 REQ sem parágrafo na spec de hoje: REQ-DNO-5, REQ-FLX-1, REQ-FLX-2, REQ-MET-1, REQ-POU-4 (vêm na emenda)
```
