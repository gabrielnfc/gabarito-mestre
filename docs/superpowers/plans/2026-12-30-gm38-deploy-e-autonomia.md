# GM-38 Deploy conferido, teto sem o dono e hooks dentro do prazo: plano de implementação (r4)

PBI: GM-38 (Enabler) · Versão 2.9.2 · Base: 2.9.1 publicada (GM-37), `0322cf08` na `main` · Plano executável: `.harness/entregas/GM-38/plano.json` · Emenda da spec: `emenda-spec-292-r3.md` · Página do dono: `pagina-dono-292-r3.md` · Respostas aos reviews: `resposta-review-292-r1.md` e `resposta-review-292-r2.md`.

(a) verificado no código de hoje ou por medição minha. (b) suposto. (l) só lido, sem rodar. (e) medido pelo estudo de autonomia ou por revisor da GM-37. (r) medido pelo revisor deste plano. (n) ensaiado por mim numa cópia do repositório, com a mudança mínima e a suíte rodada. Linhas lidas no checkout em `3951f3ed`, que tem os mesmos arquivos de plugin de `0322cf08` (a); caminhos relativos a `plugins/gabarito-mestre/`.

**Objetivo:** o `executar` deixa de rodar deploy com o plano errado, sem o código da entrega ou na branch de outra; o dono deixa de ser chamado para liberar rodada; a guarda e 10 hooks respondem dentro do prazo mesmo com a entrada ou o git parados; e a correção volta a receber as lições.

**Spec:** `docs/superpowers/specs/2026-12-15-gm26-regencia-design.md`: REQ-SOM-2 (`:498-502`), REQ-TET-1 (`:203-207`), REQ-TET-3 (`:214-219`), D4 (`:94-102`). **Decisões do dono de 30/12** (`decisoes-dono-rascunho.md`): D1 (quem libera o teto) e D2 (duas versões) aprovadas; D3 (guarda) e D4 (deploy) abertas.

## O que mudou da r2 para a r3

O review do delta reprovou a r2 por pouco (0 BLOCKER, 3 MAJOR, 7 MINOR): `review-plano-292-r2.md`. Ondas e recorte não mudaram. Aceitei os 10; a resposta está em `resposta-review-292-r2.md`.

| Achado | Mudança |
|---|---|
| N1: faltava o `SKILL.md` na T3 | `skills/gabarito-loop/SKILL.md` entra na T3, só a linha 29. Procurei outro teste que compare código com texto de skill nas outras tasks: os de `skills-shell` leem só o CLI do loop, `loop-aprendizado`, `loop-vaga`, `fila.ts`, `formas.ts` e `loop.ts` (a); a T4 já tem o teste no escopo, e a T6, que muda só a função `git` do CLI, passa a rodá-lo |
| N2: cenas de `worktree list` parado pediam o que o produto não faz | Regra escrita em T8, T10 e E1: as tasks mudam tempo e mensagem, nunca o que o comando decide. Lista parada segue "vale a raiz, com aviso"; o Stop não ganha aviso. Saiu a cena da lista da `matriz-stop`; entraram `lista-parada-igual` e `lista-parada-age-pela-raiz`, e os 2 testes mantidos no `teste_afetado` |
| N3: o deploy ainda subia o código de outra entrega | 3ª pergunta na T1, estreita, como na r1: raiz na branch com id de OUTRA entrega ⇒ `raiz_em_outra_entrega`, com a base conferida antes. As 3 perguntas só valem quando a decisão é `subir` |
| MINOR 1 a 7 | Entram todos: conferência só no `subir`; cenas de rebase-merge, cherry-pick e 2º checkout, com a saída em 1 comando; empate declarado como limite; `exigeAbordagem: true` e comando sugerido aceito (T4); página (D3, D4 e squash); a cláusula do gasto marcada como dita depois do sim |

## O que mudou da r1 para a r2

O review independente reprovou a r1 (0 BLOCKER, 7 MAJOR, 8 MINOR): `review-plano-292-r1.md`. Conferi os 15 no código ou por medição; aceitei os 15, 2 deles com ajuste, e contesto 1 ponto da direção do coordenador (a pausa). A resposta, achado por achado, está em `resposta-review-292-r1.md`.

| Achado | Mudança |
|---|---|
| M1: T3 e T9 sem os testes que prendem o texto | Escopo por ensaio. T3: +`skills-shell`, `depende.test.ts`, `stop-loop.test.mjs`, a linha da skill e os 2 comentários do CLI que o teste prende; sai `mod/test`, que não fixa o freio. T9: +`skills-shell`, `texto.test.sh`, e a regra das linhas presas por hash |
| M2: a T8 não alcançava o git que trava | O git do CLI do loop e o de `lib/git.mjs` entram no orçamento (T6). A T8 virou duas: T8 (Stop, `/responder`, `/aprovar`) e T10 (`/liberar`, `/emenda`, `/encerrar` e os outros do dono). 1 cena por subcomando parado. O REQ-GIT-1 nomeia os 10 hooks e os 4 de fora |
| M3: a conta de tempo apagava trabalho | A regra é só o vão do diário. Espera e pausa saem, com a medição. Números refeitos |
| M4, M5: deploy passava com git lento; "com certeza" era falso | A T1 deixa de ser lista de estados: 2 perguntas (o plano é o que o `decidir` leria? o código da raiz contém o da entrega?). Não comparou ⇒ não roda |
| M6: a guarda negava entrada já entregue | Sem relógio desde a partida: prazo de tempo sem dado novo, com uma volta do laço antes de decidir. Medido com processo parado e com carga 23 a 29 |
| M7: `dividir` voltava ao dono | `dividir` sai da 2.9.2. O replanejar libera só com abordagem nova; recusa segura a task |
| MINOR 1 a 8 | Todos entram: receita da cena no brief da T1; T0a com 200 chamadas; prova determinística na T5; a regra da base com forma de id deixou de existir; estouro não é HEAD solto (T8); "outras paradas" na lista da T9; frase da D3; aviso sobre afrouxar aceite |
| Ensaio próprio | A T6 derruba 13 testes de `loop-base-entrega.test.mjs`, que prendem o config sem prazo: entra no escopo dela |

## Onde discordo, com a fonte

| # | Quem disse | O que achei | Fonte |
|---|---|---|---|
| 1 | Backlog l.615 e brief: "recusar quando a raiz não está na branch da base" | Quebra o uso de uma entrega só, que roda o `executar` com a raiz na branch da entrega. A recusa é só para a branch com id de OUTRA entrega (na r2 eu tinha tirado até essa, e o revisor mostrou o deploy errado que voltava) | (a) `skills/gabarito-loop/SKILL.md:53`, `:56`; `gates/test/entrega-cli.test.mjs:437` |
| 2 | Coordenador, direção da M3: "`loop.pausa` entra" | Medi com os 2 tipos de pausa: somada ao vão, não muda nenhuma das 109 decisões; e uma pausa que nunca é retomada no diário (GM-32) zera 3 tasks que trabalharam depois dela (36 a 66 min de agente). Fica fora, com cena que prova que não desconta | (a) `medir/variantes-r2.out`, linhas V, VP e P |
| 3 | Coordenador, direção da M3: "a espera só desconta da task para a qual foi declarada" | Concordo com a regra, e medi: assim ela não muda nenhuma decisão (VP = VPE). Regra que não muda nada não entra | (a) idem, linha VPE |
| 4 | Revisor, "31 idas ao dono" | São 32. A que falta é a GM-14 T25: entre o teto (14/11 10:41) e a liberação do dono (21:54) há um `task.reaberta` de origem `retomada`, e a conta do revisor fecha o teto nele | (a) diário da GM-14; `rv/tetos.mjs`, linha do `task.reaberta` |
| 5 | Revisor, M1: "os 45 pontos" incluem o teste do mod | O teste do mod não fixa o freio: as 3 ocorrências são do desenho do painel. Sai do escopo da T3 | (a) `mod/test/gabarito.test.ts:2473`, `:4683`, `:4684` |
| 6 | Brief, item 3: "casos antes do código" pode virar regra | Os números não sustentam (2 tasks). Seção "Menos retrabalho", igual à r1 | (a) `medir/retrabalho.out` |

## Duas versões (D2, aprovada)

| Versão | O que o dono ganha | Tasks |
|---|---|---|
| **2.9.2** (esta, GM-38) | O deploy não sobe plano velho nem sem o código da entrega. O dono sai da liberação de rodada: de 117 tetos medidos, 32 foram a ele e nenhum iria com a regra nova. A guarda não fica presa lendo, e o Stop e 9 comandos do dono respondem no prazo com o git parado. A correção recebe as lições (#226). Fecha a #132 e a #226; a #135 fica parcial | 10, mais 1 medição |
| **2.9.3** (a planejar, com as medições desta) | O plano corrigido por comando (REQ-PLN-1: #93, #104, #115) e o resto da #154, e com ele dividir a task no replanejar. Depois: #109, #111, #137, #103, #209, o painel (#220 a #225), o Stop que para com o integrar vivo, a lista de ataque (#136 item 3) com o brief curto da #227, e a limpeza de testes e mutações | estimativa (b): 12 a 14; se passar de 12, o painel sai para uma 2.9.4 |

## Tasks

Descrição, aceites e mutações estão no `plano-292-r3.json`.

| Task | O quê | Deps | Requisito | Espera o dono |
|---|---|---|---|---|
| T0a | Medição M9: hook que passa do prazo, no `claude` real | | REQ-GRD-7 | |
| T1 | `executar` confere o plano, o código e a raiz antes do deploy | | REQ-ENT-3 | D4: recusar ou avisar |
| T2 | Freio de custo sem o vão do diário (núcleo) | | REQ-SOM-2 | |
| T3 | Quem decide o teto: replanejar e teto de vida (núcleo) | T2, T6 | REQ-TET-4, REQ-TET-1 | |
| T4 | Replanejar na borda: pergunta à Sombra, `proxima` e `liberar` (#135) | T3 | REQ-TET-4 | |
| T5 | Guarda lê a entrada sem ficar presa | | REQ-GRD-7 | D3: negar ou avisar no estouro |
| T6 | Git com prazo, orçamento do processo e config lido 1 vez | | REQ-GIT-1 | |
| T7 | A correção recebe as lições de quem implementa (#226) | | REQ-APR-6 | |
| T8 | Stop, `/responder` e `/aprovar` no prazo com o git parado | T6 | REQ-GIT-1 | |
| T10 | Comandos do dono no prazo, e a regressão do `/encerrar` | T6 | REQ-GIT-1 | |
| T9 | Versão 2.9.2 e textos públicos | todas | todos | |

**Por que cada dependência existe.** T2 e T3 dividem `src/loop.ts` e `test/loop.test.ts`. T6, T3 e T4 editam o CLI do loop (`gates/scripts/loop.mjs`), nessa ordem: a T6 só a função `git`, a T3 só 2 comentários que um teste prende, a T4 a oferta e o `liberar`. O `SKILL.md` é editado pela T3 (só a linha 29) e pela T9, que depende dela. A T3 edita `stop-loop.test.mjs` e a T8 edita o Stop, não o teste dele: sem arquivo comum. A T4 divide `fila-e-vaga.md`, `loop-cli-4.test.mjs` e `skills-shell.test.mjs` com a T3. T8 e T10 usam o orçamento da T6 e não dividem arquivo entre si; a T8 divide `loop-base-entrega.test.mjs` com a T6. `skills-shell.test.mjs` é editado por T3, T4 e T9, em cadeia. O validador confere: 0 par com arquivo comum sem ordem.

**O que espera o dono.** Nenhuma task espera para começar. T1 e T5 entregam as duas formas da saída (recusar ou avisar; negar ou avisar) atrás de 1 constante cada, com teste das duas. A constante nasce na forma recomendada, que é a mais segura e é reversível. Um "não" do dono troca 1 linha em cada, por emenda, antes da T9; a T9 escreve o que o produto integrado faz e não mexe em produto. Publicar com D3 ou D4 sem resposta é decisão do orquestrador, não deste plano: as duas são linha do dono na D4 da spec (segurança e produção).

## Ondas

| Onda | Tasks |
|---|---|
| 0 | T0a (medição) · T1, T2, T5, T6, T7 |
| 1 | T3, T8, T10 |
| 2 | T4 |
| 3 | T9 · **publica a 2.9.2** |

- **Caminho crítico:** T2 ⇒ T3 ⇒ T4 ⇒ T9, 4 passos (ou T6 ⇒ T3 ⇒ T4 ⇒ T9, igual).
- Largura máxima 6 na onda 0, com 1 medição; no máximo 4 agentes em teste ao mesmo tempo (P17).
- **A T1 integra primeiro:** prioridade alta, sem arquivo comum com ninguém. A T6 integra logo depois: 3 tasks esperam por ela.
- T3 abre por P3 sobre os commits da T2 e da T6; T4 sobre o da T3; T8 e T10 sobre o da T6.
- A T0a e a medição da T5 pedem carga acima de 15 nas rodadas de tempo: rodam junto de uma integração, não com a máquina quieta. É o contrário da P5, e de propósito.
- Ensaio da árvore junta antes da 1ª integração da onda 1: T2, T5, T6 e T7 numa branch descartável, `gates`, `hooks` e `mod-e-texto` 1 vez.
- Integrações uma por vez, com a máquina quieta. Teto do integrar pela conta: nº de mutações × tempo do teste curto + 15 min.

## Cenas

A tabela vai inteira no brief da task. "Hoje" é a 2.9.1; marca ao lado.

### Cenas da T1

Raiz = checkout principal, onde o deploy roda. Pelo script real, com deploy de mentira que grava um arquivo-prova. A regra são 3 perguntas, feitas só quando a decisão é `subir`, na ordem R, P, C: **P**, o plano que o `executar` usa é o que o `decidir` leria (`dirDoPlano`)? **C**, o HEAD da raiz contém a ponta de cada checkout secundário da entrega? **R**, a raiz está fora da branch de outra entrega (a base é conferida antes; HEAD solto e branch sem id passam)?

| # | Raiz | Entrega | P | C | Hoje | 2.9.2 |
|---|---|---|---|---|---|---|
| 1 | Na branch da entrega | No principal | raiz | sim | Roda (a) | Roda, saída igual |
| 2 | Na base, merge feito | Sem checkout | raiz | nada a comparar | Roda (a) | Roda, saída igual |
| 3 | Na base, merge feito | 1 secundário, plano igual | igual | sim | Roda (l) | Roda, saída igual |
| 4 | Na base, merge feito, pendência fechada sob o plano velho | 1 secundário que depois ganhou task e commitou (receita A) | o do secundário, diferente | não | Roda o deploy; o `decidir` recusa (e) | Recusa `plano_divergente` |
| 5 | Idem, pendência aberta (receita A2) | Idem | | | Os dois recusam (e) | Igual |
| 6 | Na base | 1 secundário, plano só lá (receita B) | | | Recusa `plano_ausente` (a) | Igual |
| 7 | Na base, com o plano MAIS NOVO | 1 secundário atrasado, contido na raiz | raiz (mais recente) | sim | Roda (l) | Roda: é o que o `decidir` diz |
| 8 | Na branch de outra entrega, que não contém esta | 1 secundário | igual | não | Roda com o código da outra (e) | Recusa `raiz_em_outra_entrega` (R vem antes de C), com `git switch <base>` |
| 9 | HEAD solto na ponta da base, merge feito | 1 secundário | igual | sim | Roda (l) | Roda |
| 10 | HEAD solto em outro commit | 1 secundário | igual | não | Roda (e) | Recusa `entrega_fora_da_raiz`; a saída manda ir à base antes do merge |
| 11 | Na base, sem o merge | 1 secundário, plano igual (copiado à mão) | igual | não | Roda (l) | Recusa `entrega_fora_da_raiz`, com as 2 saídas |
| 12 | Na base, entrega juntada por squash, por rebase-merge ou por cherry-pick (3 cenas) | 1 secundário ainda aberto | igual | não | Roda (l) | Recusa `entrega_fora_da_raiz`, com `git worktree remove <caminho>`; repetido, roda (cena 2) |
| 12b | Na base, merge feito | Mais um 2º checkout da mesma entrega, em outra branch, que não será mesclado | raiz, com aviso | não | Roda (l) | Recusa `entrega_fora_da_raiz`, dizendo qual e o mesmo comando |
| 13 | Na base | 2 secundários, os dois contidos | raiz, com aviso | sim | Roda (l) | Roda, com `aviso_plano` |
| 14 | Na base | 2 secundários, 1 não contido | raiz, com aviso | não | Roda (l) | Recusa `entrega_fora_da_raiz`, dizendo qual |
| 15 | Qualquer; `worktree list` acima do prazo, ou config de `origin` não lido | 1 secundário | não comparou | | Roda (r: M4) | Recusa `plano_nao_conferido`: repita |
| 16 | Qualquer; `plano.json` do secundário ilegível | 1 secundário | não comparou | | Roda, lendo a raiz (l) | Recusa `plano_nao_conferido`, com o caminho |
| 17 | Qualquer; `merge-base` não responde | 1 secundário | igual | não comparou | Não se aplica | Recusa `git_falhou` |
| 18 | Na base; planos diferentes, o do secundário sem commit (empate) | 1 secundário, contido | raiz, com aviso | sim | Roda (l) | Roda, com `aviso_plano`: é o que o `decidir` lê. **Limite declarado**: task nova ainda sem commit não barra |
| 19 | Na base, `registro.md` só commitado no secundário | 1 secundário | | | `registro_nao_commitado`, mandando rodar o `registro` (e) | Mesma recusa; a mensagem cita o checkout e manda trazer a branch |
| 20 | Em branch sem id de entrega, ou HEAD solto | Sem checkout | raiz | nada a comparar | Roda (l) | Roda: limite declarado (o `registro.md` commitado na raiz é a prova que há) |
| 21 | Na branch da B, que nasceu da base ou foi atualizada com ela: contém a A mesclada e tem código da B pela metade | A com 1 secundário contido | igual | sim | Roda, com o código da B junto (r) | **R**: recusa `raiz_em_outra_entrega`, com a branch e `git switch <base>` |
| 22 | A mesma | A sem checkout | raiz | nada a comparar | Roda (r) | **R**: a mesma recusa |
| 23 | Na base, de nome com forma de id (`RELEASE-2026`) | Qualquer | | | Roda | Roda: a base é conferida antes |
| 24 | Qualquer uma das cenas 8, 12 ou 21, mas a entrega já foi entregue (decisão `entregue`) | | | | Responde `entregue` | Igual: as perguntas só valem no `subir` |

Em toda recusa: nenhum evento no diário, nenhum comando rodado, lock solto. Ordem: `preparar` ⇒ `conferirCheckout` ⇒ `decisaoDe` ⇒ só no `subir`: R ⇒ P ⇒ C ⇒ `producao.acesso`. Custo em git: P é o que o `decidir` já faz; C soma 1 `merge-base` por checkout secundário; R, 1 leitura da branch. Cada recusa traz a saída em 1 comando: `git merge <branch>` ou `git worktree remove <caminho>` (C), `git switch <base>` (R), repetir (não comparou).

Sem caso real para ensaiar (0 `entrega.inicio` nos diários deste repositório, a): as cenas 4, 5 e 6 têm a receita medida na GM-37 (`.claude-tmp/gm37/t12-c2/relatorio-implementador-r1.md`, item 2); as outras são do desenho. As cenas 12 e 12b são o custo que a D4 diz ao dono. As 21 e 22 são do revisor, com o `dirDoPlano` real e o `merge-base` (r); pelo `executar` real ninguém as rodou (a guarda nega o script a subagente).

### Cenas da T2

Sobre `freioDaLiberacao`, com eventos montados à mão. Limite = 4,5 × mediana × raiz(arquivos ÷ mediana de arquivos).

| # | Cena | Hoje | 2.9.2 |
|---|---|---|---|
| 1 | Passada de 561 min com um vão de 403 min dentro; limite 172 | Estoura (e: GM-37 T10, 1º teto) | Não estoura: 158 líquidos |
| 2 | A mesma passada, com evento a cada 30 min | Estoura | Estoura |
| 3 | Passada de 763 min com vão de 403 dentro; limite 337 | Estoura (e: GM-37 T1, 3º teto) | Estoura: 360. O desconto não perdoa quem gastou |
| 4 | Task com 348 min contra limite bruto de 586; integradas com vão de 73 min dentro | Passa (e: GM-36 T3) | Estoura: 275 contra 269. O desconto vale nos dois lados |
| 5 | Vão de 60 min exatos, dentro da passada | Conta | Conta: só acima de 60 min sai |
| 6 | Vão de 60 min e 1 ms | Conta | Sai da conta |
| 7 | Vão de 3 h que começa antes da passada e termina dentro dela | Conta inteiro | Sai só a parte de dentro |
| 8 | `espera.declarada` de 3 h de OUTRA task, com eventos a cada 30 min | Conta | Conta: espera não desconta |
| 9 | `espera.declarada` da própria task, com eventos a cada 30 min | Conta | Conta |
| 10 | Pausa (`loop.pausa` ou `pausa.declarada`), com e sem retomada, eventos a cada 30 min | Conta | Conta: pausa não desconta |
| 11 | Cena da #87: 37,4 min contra 5,1; 29 arquivos contra 8 | Sem freio | Sem freio |
| 12 | PBI-47 T4: 221 min contra 24,7, eventos a cada 30 min | Freio | Freio |
| 13 | Passada de trabalho real, 61 min sem nenhum evento da entrega | Conta | Sai da conta. **Limite declarado** |
| 14 | Diário fora de ordem | Sem freio | Sem freio |
| 15 | Tokens medidos acima do limite | Freio | Freio: a conta de tokens não muda |

Medição que sustenta a regra (a), `medir/variantes-r2.out`, 109 tetos com mediana:

| Variante | Freio dispara | Decisões que mudam contra hoje | Tasks com tempo que ficam em 0 |
|---|---|---|---|
| Hoje (bruto) | 13 | 0 | 0 |
| **V: só o vão de mais de 60 min do diário da entrega** | 12 | 3 | **0 de 308** |
| VP: vão e pausa (os 2 tipos) | 12 | 3, as mesmas | 3 (GM-32: pausa que nunca fecha) |
| VPE: vão, pausa e espera só da task citada | 12 | 3, as mesmas | 3 |
| P: só pausa | 13 | 0 | não medi |
| A do plano r1 e a do estudo: espera descontada de toda task | 9 | 6 | 3 (GM-37 T11, T15, T16, com 42 a 122 min de agente) |

As 3 mudanças da regra V: GM-37 T9 no 1º teto (657 contra 315 vira 254) e T10 no 1º (561 contra 172 vira 158) deixam de estourar; GM-36 T3 no 1º passa a estourar (275 contra 269). Seguem estourando, e é verdade que gastaram: GM-37 T1 no 3º teto (360 contra 337) e T10 no 2º e no 3º (265 e 329 contra 251). **Das 5 idas ao dono por orçamento na GM-37, 2 eram só o diário parado à noite.** A r1 dizia 4 de 4, e estava errada: descontava de todas as tasks 3 esperas declaradas para a T0c, e numa delas a T10 fez um ciclo inteiro.

Quanto a cena 13 pesa (a): de 1.438 passadas fechadas, 23 têm vão acima de 60 min dentro; o menor é de 73 min e pega 6 passadas simultâneas da GM-36, o que aponta máquina parada. Não medi um caso de trabalho real de mais de 60 min sem evento: por isso é limite.

### Cenas da T3

Com `sombra.libera_teto` ligado em `origin`. "Teto da vida" = quantas vezes a task entrou em `no_teto`, contando a atual. A 1ª linha que casa decide.

| # | Condição | Hoje | 2.9.2 |
|---|---|---|---|
| 1 | 5º teto da vida, ou depois | Sombra, se nenhum freio | **Dono**: freio `teto_de_vida`, com reprovações, tetos e abordagens em 1 linha |
| 2 | A Sombra falhou 2 vezes na pergunta deste teto | Dono | Dono, igual |
| 3 | A Sombra respondeu `fora_da_regra` | Dono | Dono, igual |
| 4 | A Sombra recusou e não há veredito, reabertura nem emenda depois | Dono, com a saída do REQ-TET-1 | Igual |
| 5 | 3º ou 4º teto da vida | Sombra (ou dono, se freio) | Sombra, `modo: "replanejar"` |
| 6 | Orçamento líquido estourado, em qualquer teto antes do 5º | **Dono** (`orcamento_estourado`) | Sombra, `modo: "replanejar"` |
| 7 | 2 liberações da Sombra com abordagem nova e a task voltou ao teto | **Dono** (`abordagens_esgotadas`) | Sombra, `modo: "replanejar"` |
| 8 | 1º ou 2º teto, sem nenhum sinal acima | Sombra | Sombra, modo normal, igual |
| 9 | Flag desligada, qualquer teto | Dono | Dono, igual |
| 10 | 5º teto liberado pelo dono; a task volta ao teto (6º) | Não se aplica | Dono de novo: a liberação não zera a conta |
| 11 | Diário que não ordena | Sem freio; quem decide segue a flag | Igual; sem modo replanejar |

A regra nova nos casos reais (a; 117 tetos, 88 tasks, 17 entregas):

| | Hoje | Regra nova |
|---|---|---|
| Tetos que vão ao dono | 32 | 0 (nenhuma task passou do 4º teto: 68 com 1, 13 com 2, 5 com 3, 2 com 4). O revisor conferiu que nenhuma das idas tinha `sombra_falhou`, `fora_da_regra` nem recusa ativa (r) |
| Tetos em modo replanejar | não existe | 9 pelo nº do teto (7 terceiros, 2 quartos) mais 7 por orçamento no 1º ou no 2º (dos 12 em que a regra V freia) |
| Pior caso por task | sem limite numérico (D-G17) | 5 tetos, 10 reviews; depois é o dono |

Os pares errados existem e não se evitam: de 115 liberações, 29 voltaram ao teto, e nenhum sinal medido as separa (1º teto converge 77 %, 2º 63 %, 3º 57 %). O dono também não separou: liberou 32 de 32, e 10 voltaram. A regra nova não melhora o acerto; limita o custo do erro e tira a espera.

Escopo pelo ensaio (n), `medir/ensaio-t3.out`, completado pelo do revisor (r): com a lista de motivos trocada e os 2 freios desligados, caem 29 testes em 8 arquivos: `loop.test.ts` (15), `loop-cli-4.test.mjs` (5), `recusa-emenda-cli.test.mjs` (2), `total-reprovacoes.test.mjs` (2), `skills-shell.test.mjs` (2), `depende.test.ts` (1), `fumaca-gm36.test.mjs` (1), `stop-loop.test.mjs` (1). Os 2 de `skills-shell` prendem a lista de motivos a 3 lugares: `skills/gabarito-loop/SKILL.md:29`, `skills/gabarito-loop/fila-e-vaga.md:43` e 2 comentários do CLI (`gates/scripts/loop.mjs:32-33` e `:2144-2145`). A T3 muda essas linhas, e só elas. O meu ensaio não mexeu em skill nenhuma e por isso não separou o `SKILL.md` do `fila-e-vaga.md`: foi o revisor que fez a T3 como escrita e viu `skill-motivos-da-oferta-batem-com-o-codigo` cair (`skills-shell.test.mjs:863`). `mod-test.sh` não rodou na cópia.

### Cenas da T4

Pelos scripts reais, num repositório temporário. Flag ligada.

| # | Estado | Comando | Resultado |
|---|---|---|---|
| 1 | 3º teto, 6 reprovações, com progresso medido | `proxima` | `liberacao` com `oferecer: true`, `modo: "replanejar"`, total 6, teto 3, abordagens gravadas e `exigeAbordagem: true`; o comando sugerido traz `--abordagem-nova "<texto>"` (hoje sairia sem, e o `liberar` o recusaria) |
| 2 | Idem | `sombra.mjs perguntar` | Brief com os achados BLOCKER e MAJOR dos 3 ciclos, o total, as abordagens e as 3 respostas: liberar com abordagem nova; recusar pedindo emenda do aceite; recusar e adiar com fonte. E as 2 frases: segurança e perda de dado não se resolvem afrouxando o aceite; se a saída é dividir, recusar dizendo isso |
| 3 | Idem, review do 2º ciclo apagado | `sombra.mjs perguntar` | O brief diz que o do 2º ciclo falta e traz os outros 2 |
| 4 | Decisão `libera: true` do modo replanejar, progresso medido | `liberar --origem sombra`, sem `--abordagem-nova` | Recusa `replanejar_sem_abordagem`; nada gravado |
| 5 | Idem | `--abordagem-nova "<o que muda>"` | `task.reaberta` de origem `sombra`, com o texto; task em `pendente` |
| 6 | Decisão `libera: false` no replanejar | `proxima`, 2 vezes | A task segue em `no_teto`, não é despachada; o comando de `emenda propor` vem 1 vez por teto (REQ-TET-1, como hoje) |
| 7 | Idem, emenda aprovada | `proxima` | A Sombra é perguntada de novo |
| 8 | Decisão `libera: true` dada no modo normal; o teto passa a replanejar | `liberar --origem sombra` | Não aceita: o hash da pergunta é outro |
| 9 | 1º teto, orçamento bruto estourado só pela noite parada | `proxima` | Oferta em modo normal; lote do dono vazio (hoje: `oferecer: false`, `orcamento_estourado`) |
| 10 | 5º teto | `proxima` e lote do dono | `oferecer: false`, motivo `teto_de_vida`; o lote traz a task com o histórico em 1 linha |
| 11 | Flag desligada, 3º teto | `proxima` | Como hoje: `libera_teto_desligado`, task no lote do dono |

**O que sobra do replanejar sem `dividir`.** A Sombra passa a ver a vida inteira da task e, do 3º teto em diante ou com o gasto estourado, não pode mais responder "mais uma": ou escreve o que muda, ou recusa com emenda ou adiamento. Dividir a task, que o estudo punha como 1ª saída, espera a 2.9.3: até lá vai ao dono, e é isso que a página diz na D1.

### Cenas da T5

Pelo `dist/guarda.js` real, como processo filho. "Estouro" = 2 s sem dado novo, confirmados depois de uma volta do laço de eventos, e o que foi lido não é JSON completo.

| # | Entrada | Hoje | 2.9.2 |
|---|---|---|---|
| 1 | Payload inteiro; o pai fecha a entrada | Decide | A mesma saída, byte a byte |
| 2 | Payload inteiro e fechado; processo parado (SIGSTOP) 3 s e 6 s | Decide ao voltar | Decide ao voltar; nunca o estouro (protótipo: 50 de 50, de 0,5 a 6 s) |
| 3 | Payload inteiro; o pai nunca fecha a entrada | Preso até o hook vencer (l) | Decide em até 2,5 s, como se tivesse fechado (protótipo: 5 de 5) |
| 4 | Metade do payload; o pai nunca fecha | Preso (l) | Estouro em até 2,5 s (protótipo: 5 de 5) |
| 5 | Nada; o pai nunca fecha | Preso (l) | Estouro em até 2,5 s |
| 6 | Payload em pedaços com 1,5 s entre eles, 6 s no total | Decide | Decide: cada pedaço rearma o prazo |
| 7 | Comando de 600 KB, pai assíncrono, carga 23 a 29 | Protótipo da leitura de hoje: 0 presas em 200, máximo 139 ms (a) | 0 em 200, máximo 64 ms (a, protótipo) |
| 8 | Comando de 600 KB, pai em `spawnSync`, carga 23 a 29 | Protótipo da leitura de hoje: **2 presas em 200** (a) | 0 em 200, máximo 70 ms (a, protótipo) |
| 9 | Entrada vazia, cortada ou não JSON, que FECHA | Aviso, fail-open declarado | Igual: não é desta task |
| 10 | `UserPromptSubmit`, pelo `prompt-dono.sh` | Grava a marca do dono | Igual; no estouro a saída vai a `/dev/null` e o prompt não é barrado |
| 11 | Estouro | Não se aplica | Com a D3 "sim": 1 linha de `deny`, rc 0. Com "não": aviso, sem decisão. Nos dois, nenhum arquivo do diário muda |

As linhas 7 e 8 são medição do relatório (`m11`), não teste da suíte: um teste de 30 rodadas passaria quase metade das vezes com o defeito presente (r). A prova determinística da leitura nova é a cena 3.

### Cenas da T6

Com um `git` falso no PATH que demora no subcomando da cena e conta as chamadas.

| # | Cena | Hoje | 2.9.2 |
|---|---|---|---|
| 1 | `lerConfigOrigin`, `idPadraoDe`, `lerBaseDaEntrega` em seguida, git bom | 1 leitura por chamada (r: 4 releituras no `/responder`) | 1 `for-each-ref` e 1 `show` |
| 2 | `for-each-ref` que nunca responde | Preso (r) | Volta no prazo, `MOTIVO_ORIGIN_REFS_NAO_LIDAS` |
| 3 | `show` que nunca responde | Preso (r) | Volta no prazo, `MOTIVO_ORIGIN_CONFIG_NAO_LIDA` |
| 4 | 1ª leitura falha, 2ª com o git bom | Relê | Relê: falha não fica guardada |
| 5 | Orçamento de 3 s, 4 chamadas de 1,2 s, por `gitSeguro` | Não existe | A 3ª é cortada no que resta; a 4ª não abre processo; as duas com `PRAZO_GIT` |
| 6 | A mesma, pelo `git` do CLI do loop (`rev-parse --git-common-dir`) | Preso (r) | Idem |
| 7 | A mesma, pelo `git` de `lib/git.mjs` | Preso (l) | Idem |
| 8 | Sem orçamento, git de 7 s, pelo `git` do CLI do loop e pelo de `lib/git.mjs` | Espera | Espera, igual: nada muda para o CLI |
| 9 | Sem orçamento, git de 7 s, por `gitSeguro` | Espera | Cortado em 5 s |
| 10 | `definirPrazoGit(1000)` por `base-entrega.mjs` | Vale para `worktree list` | Vale também para o config |
| 11 | `esquecerWorktrees(raiz)` e nova leitura | Relê as worktrees | Relê também o config |
| 12 | 6 formas de config com o git bom | Valor de hoje | O mesmo valor |

Escopo da T2 pelo ensaio (n), `medir/ensaio-t2.out`: com a regra do vão posta em `tempoDaTask`, de 14 arquivos que leem o freio (1.095 testes) caem 7 testes, todos de `loop.test.ts`, com passada longa sem evento no meio: só fixture. Escopo da T7 (n), `medir/ensaio-t7.out`: caem 3 testes, em `loop-cli-3`, `loop-aprendizado` e `fumaca-e5` (os 2 últimos faltavam na r1).

Escopo da T6 pelo ensaio (n), `medir/ensaio-t6.out`: só com o prazo de 5 s em `gitSeguro`, a suíte inteira derruba 13 testes `hooks-do-dono-no-prazo` de `loop-base-entrega.test.mjs` (183 de 183 na base, isolado). Eles prendem o prazo de cada git da procura e esperam `origin:null` e 2 leituras de `origin`: é a regra que a T6 muda. O arquivo entra no escopo, com as 13 asserções citadas no relatório.

### Cenas da T8

Cada hook real como processo filho, com a entrada real, e o `git` falso que para só no subcomando da cena.

| # | Hook (prazo) | Git parado em | Hoje | 2.9.2 |
|---|---|---|---|---|
| 1 | Stop (5 s) | Tudo | Diz a causa em cerca de 2 s (a: `stop-git-parado-diz-a-causa`) | Igual |
| 2 a 5 | Stop | Só `--git-common-dir`; só `symbolic-ref`; só `for-each-ref`; só `show` | Mudo depois de 5 s em pelo menos 2 (e: 30/12) | Em até 4,5 s, `systemMessage` com a causa, rc 0 |
| 6 | Stop | Só `worktree list` | Responde o `block` normal em 369 ms: não chama a lista nesse caminho (r; `stop-git-falhou-na-pasta`) | Igual, sem aviso novo |
| 6b | `/responder`, `/aprovar` | Só `worktree list` (acima de 1 s) | Gravam pelo plano da raiz, com aviso (l: `loop-base-entrega.test.mjs:608-660`) | Igual: a decisão não muda |
| 7 a 12 | `/responder` (10 s) | Tudo; só `--git-common-dir`; só `--show-toplevel`; só `--abbrev-ref`; só `for-each-ref`; só `show` | Não responde em 14 s nas 6 (r) | Até 9 s, com a causa; nada gravado |
| 13 a 18 | `/aprovar` (10 s) | As mesmas 6 | Não responde em 14 s nas 6 (r) | Até 9 s, com a causa; nada gravado |
| 19 | `/responder` que recusa | Nada; 0,8 s em todo git, config em `origin` | 12 chamadas, 10,1 a 10,2 s (r) | Até 9 s, no máximo 8 chamadas, a recusa de hoje |
| 20 | `/responder` | Só `--abbrev-ref` | Segue sem branch e procura nas outras entregas (l: `responder.mjs:245`) | Recusa com a causa; não procura, não grava |
| 21 | `/responder`, raiz em HEAD solto de verdade | Nada | Resposta de hoje | A mesma |
| 22 | Os 3 hooks, git bom | | Resposta de hoje | A mesma, byte a byte, em 6 cenas já existentes de cada |

### Cenas da T10

**Regra das duas tabelas (T8 e T10):** a task muda o tempo e a mensagem, nunca o que o comando decide. Onde hoje o hook fica preso, passa a recusar com a causa. Onde hoje ele responde (lista de checkouts parada: vale a raiz), segue respondendo o mesmo.

Do mesmo modo. `/liberar` é `liberar-teto.mjs`, `/emenda` é `emenda-dono.mjs`, os outros são `comando-dono.mjs` (a: `hooks/hooks.json`).

| # | Hook (prazo 10 s) | Git parado em | Hoje | 2.9.2 |
|---|---|---|---|---|
| 1 a 5 | `/liberar` | Tudo; só `--git-common-dir`; só `--abbrev-ref`; só `for-each-ref`; só `show` | Não responde em 14 s (r) | Até 9 s, com a causa; nada gravado |
| 6 | `/liberar`, `/emenda`, `/cortar` | Só `worktree list` | Respondem em 5,3 s agindo pela raiz; o `/cortar` corta (r) | A mesma decisão e o mesmo evento, em até 6 s; a resposta diz a causa |
| 7 a 11 | `/emenda` | As mesmas 5 | Não medido (r: os argumentos foram recusados antes do 1º git) | Idem |
| 13 a 17 | `/cortar` | As mesmas 5 | Não responde em 14 s (r) | Idem |
| 19 a 23 | `/encerrar`, com a prova pelo conteúdo | As mesmas 5 | Morre em 10 s (l: CHANGELOG [2.9.1]) | Até 9 s, com a causa; nada encerrado |
| 24 | `/encerrar` | Só `worktree list` | Decide pela raiz (l) | A mesma decisão, com a causa |
| 25 | `/encerrar`, base reescrita | Nada; `.git/worktrees/x` sem `gitdir` e `.DS_Store` solto | Recusa `pr_sem_a_entrega`; a 2.9.0 encerrava (e) | Encerra |
| 26 | `/encerrar`, base reescrita | Nada; `gitdir` com EACCES | Recusa | Recusa, com a causa |
| 27 | `/adiar`, `/reabrir`, `/reabrir-entrega` | Tudo | Não medido | Até 9 s, com a causa (1 cena cada) |
| 28 | Qualquer comando do dono | `git config user.email` parado | Preso em `comando-dono.mjs:110` e `:787` (l) | Autor padrão, como na falha de hoje; o comando segue |
| 29 | Os 3 scripts, git bom | | Resposta de hoje | A mesma, byte a byte, nas cenas já existentes |

## Menos retrabalho: o que o diário diz do teste da T6 e da T8

Igual à r1; o revisor não contestou. Fonte (a): `medir/retrabalho.out`, do diário da GM-37; a regra aprovada pelo dono está em `.claude-tmp/gm37/retomada.md:138`.

| Task | Casos antes | Implementa | Reviews | Reprovações | BLOCKER+MAJOR somados | Min com agente | Escapou depois de aprovar |
|---|---|---|---|---|---|---|---|
| T6 | sim | Opus | 1 | 0 | 0 | 76 | 3 MINOR no backlog; nenhum grave |
| T8 | sim | Opus | 4 | 3 (1 pelo brief) | 7 | 386 | MINOR 5 do review final |
| T15 | não | Opus | 3 | 2 | 4 | 122 | limites raros no backlog |
| T17 | não | Opus | 1 | 0 | 0 | 56 | MINOR 3 e 4 do review final |
| T11, T14, T16 | não | Sonnet | 1 cada | 0 | 0 | 42, 188, 87 | MINOR de teste |
| T1, T7, T9, T10, T13 | não | Sonnet (a T13 terminou em Opus) | 4 a 8 | 3 a 6 | 9 a 14 | 241 a 896 | T9: o caminho do deploy, que é a T1 deste plano; T1: frase falsa do restauro |
| T12 (texto) | não | Sonnet, depois Opus | 5 | 4 | 10 | 148 | 3 MINOR do último review |

- **Retrabalho.** Com casos antes: 1 de 2 aprovada de primeira. Sem casos, as outras 17: 5 de primeira.
- **Defeito que escapou.** Nenhum BLOCKER ou MAJOR, de nenhum dos dois lados: o review final deu 0 e 0, com 6 MINOR. O defeito de prioridade alta achado depois (o `executar`) estava fora do escopo de todas as tasks: falha do plano.
- **O sinal medido é tamanho.** As 7 tasks nascidas do replano de 29/12 tiveram 5 de 7 de primeira; as 12 de antes, 1 de 12. T11, T14 e T16 passaram de primeira em Sonnet e sem tabela de casos.
- **Conclusão: não sustentam virar regra do produto na 2.9.2.** Segue como experimento do processo em todas as tasks desta entrega (tabela de cenas, Opus), com critério: aprovação de primeira em 50 % ou mais das tasks de produto e nenhum BLOCKER ou MAJOR no review final. Atingido em 2 entregas seguidas, vira proposta de regra. Custo em tasks: zero.
- **Lição deste plano para o experimento:** a r1 errou 3 escopos por leitura (T3, T8, T9) e o ensaio os achou em uma rodada de suíte por task. Entra no processo do orquestrador: escopo de task que muda regra sai de ensaio numa cópia, com a mudança mínima.

## Premissas

| Premissa | Marca |
|---|---|
| O fluxo de uma entrega roda o `executar` com a raiz na branch da entrega | (a) `SKILL.md:53`, `:56`; `entrega-cli.test.mjs:437` |
| O `executar` lê plano e registro só da raiz | (a) `gates/scripts/entrega.mjs:140`, `:279`, `:504`, `:616-637` |
| O `decidir` escolhe o plano por `dirDoPlano`: mais recente por data de commit; empate, o da raiz, com aviso; 2+ checkouts, a raiz, com aviso; falha, a raiz, com aviso | (a) `gates/lib/base-entrega.mjs:246-286` |
| A cena do deploy com plano velho reproduz com a pendência fechada sob o plano velho | (e) `.claude-tmp/gm37/t12-c2/relatorio-implementador-r1.md`, item 2 |
| Com a raiz na branch de outra entrega que contém esta, P e C dão sim e o código da outra iria no deploy | (r) `rv/t1.test.mjs`, com o `dirDoPlano` real |
| O `executar` chama `decisaoDe` depois do `conferirCheckout` e responde `entregue` sem rodar nada | (a) `gates/scripts/entrega.mjs:623-631` |
| A oferta de liberação calcula `exigeAbordagem` pelo progresso, e o comando sugerido só ganha a flag quando ele é verdadeiro | (a) `gates/scripts/loop.mjs:2160`, `:2405` |
| Não há uso real do `executar` neste repositório | (a) 0 `entrega.inicio` nos diários |
| A regra V muda 3 das 109 decisões e não zera nenhuma task | (a) `medir/variantes-r2.out` |
| As 3 esperas da GM-37 são da T0c; a pausa do dono é `loop.pausa` | (a) diário; `gates/scripts/pausa-dono.mjs:66` (r) |
| `freioDaLiberacao` e `sombraDecideOTeto` são a regra única | (n): com os 2 freios desligados no núcleo, `proxima`, lote, painel, Stop e `depende` mudaram juntos (os 29 testes); nenhum teste mostrou leitor com regra própria |
| A leitura por eventos não fica presa, e o prazo de tempo sem dado novo não nega entrada entregue | (a) protótipo, `medir/guarda-leitura/`; com o `dist` real é a medição da T5 |
| A leitura de hoje fica presa com o pai em `spawnSync` sob carga | (a) 2 em 200; (e) 3 em 120 |
| O `claude` real chama o hook como pai assíncrono, e hook vencido deixa a chamada passar | (b): é a T0a |
| O git do CLI do loop, o de `lib/git.mjs`, o do `/responder` e `gitSeguro` não têm prazo | (a) `medir/git-dos-hooks.out` |
| `/responder`, `/aprovar`, `/cortar` e `/liberar` não respondem com 1 subcomando parado | (r) matriz do revisor; não refiz |
| O prazo de 5 s em `gitSeguro` derruba só os 13 testes que prendem o prazo | (n) `medir/ensaio-t6.out` |
| A correção filtra por `brief:correcao` | (a) `gates/scripts/loop.mjs:2515`, `gates/src/aprendizado.ts:132` |
| A versão 2.9.2 derruba `package.test.mjs:49`, `texto.test.sh:279` e 3 testes de `skills-shell` | (r) ensaio do revisor; as linhas, (a) |
| Tempo de cada `teste_afetado` | (b): medir antes do despacho |

## Incógnitas e critérios de desistência

| Incógnita | Como se resolve | Desistência |
|---|---|---|
| Hook vencido: a chamada passa? | T0a (M9), `claude` real | Sem rodar em 45 min ⇒ `nao_medido`; a T9 declara sem afirmar lado |
| A leitura por eventos, no `dist` real, repete o protótipo? | Medição da T5 (`m11`), 200 + 200 rodadas com carga acima de 15 | 1 presa ou 1 negada por estouro com a entrada entregue ⇒ a T5 não integra: vira só medição e a correção vai à 2.9.3 |
| Algum leitor do teto decide fora da regra única? | Sombra da T3 (P1); o ensaio não achou nenhum | 1 ou 2 ⇒ emenda de escopo; 3 ou mais ⇒ T3 dividida |
| A recusa por código não contido barra uso legítimo além do squash? | Sombra da T1 (P1), com a tabela de cenas | 1 caso legítimo sem saída em 1 comando ⇒ essa recusa vira aviso, e a D4 é dita de novo ao dono |
| `mod-test.sh` com a regra nova do teto | T3, antes do commit | Cai ⇒ o arquivo do mod entra por emenda de escopo |
| Replanejar converge mais que insistir? | "Medir durante", item 2 | Não é condição desta entrega |
| Trabalho real de mais de 60 min sem evento da entrega | "Medir durante", item 3 | 1 caso real ⇒ item na 2.9.3 |

A cena do deploy errado deixou de ser incógnita: tem receita (MINOR 1).

## Costura (P9)

| Produz | Task | Quem lê | Teste que atravessa |
|---|---|---|---|
| Tempo sem o vão | T2 | `freioDaLiberacao` (T3) | `issue-132-orcamento-por-noite` |
| `modo` e `teto_de_vida` | T3 | `proxima`, lote, painel, Sombra (T4) | o teste de costura da T3 em `loop-cli-4.test.mjs` e `issue-135-replanejar` |
| Orçamento de git e `PRAZO_GIT` | T6 | Stop, `/responder`, `/aprovar` (T8); comandos do dono (T10) | `matriz-stop`, `matriz-responder`, `matriz-liberar`: pelo hook real |
| Lições na correção | T7 | Item de despacho do `proxima` | `issue-226`, pelo `proxima` real |
| Recusas do `executar` | T1 | SKILL e CHANGELOG (T9) | `recusas-ditas-como-o-produto-diz` e `conduta-do-deploy-seguida` |
| A forma decidida na D3 e na D4 (1 constante em cada) | T1, T5 | T9, só o texto | `recusas-ditas-como-o-produto-diz` e `conduta-do-deploy-seguida`, pelo comando real |

## Regras para o brief

- **Lições da GM-37, em todo brief:** o brief não fixa mecanismo que contrarie o contrato; regra pública é conferida contra todos os leitores do dado; conduta pública é seguida ao pé da letra, também no caminho da recusa; teste nunca casa comentário de código (a T3 muda 2 comentários porque um teste antigo os casa; não cria teste novo assim); mutação em teste curto, com `--test-name-pattern`, conferida `morta` pelo `mutar`.
- **Experimento do item 3, em todas:** tabela de cenas no brief, conferida por revisor independente antes do implementador; implementador em Opus; brief com até 15 regras, o revisor com a lista inteira; correção só no que o achado cita.
- **P1 (Sombra antes do implementador)** em T1, T3, T5, T8 e T10.
- **Escopo por ensaio.** O brief de T3, T6 e T7 leva a lista do ensaio (`medir/ensaio-*.out`). Teste fora dela que cair é `descoberta` e emenda de escopo, não remendo.
- **Contexto.** O CLI do loop (3.995 linhas), `loop.test.ts` (3.391), `stop-loop.mjs` (1.382), `stop-loop.test.mjs` (3.328), `skills-shell.test.mjs` (2.755) e `guarda.ts` (1.927) nunca são lidos inteiros: o brief leva as linhas. A T3 é a maior. Acima de 300 mil tokens de contexto no 1º ciclo, divide por emenda; não abre 3º ciclo.
- **`mod-test.sh`** com rc 0 antes do commit e do veredito em T2, T3 e T4 e na T9.
- **Suíte inteira 1 vez, com a máquina quieta,** em T3 e T6 (exceção à P16): são as duas que mudam regra lida por muitos.
- **P19.** Antes do despacho de T1, T4, T8 e T10, refazer o `git grep` das asserções antigas e das listas fixas.
- **Guarda.** Quem lê os scripts do CLI usa a leitura de arquivo; script que cita o nome deles se grava pela ferramenta de escrita (medido de novo neste planejamento, 1 vez).
- **Review final** começa pelo produto integrado e só depois confere o delta do texto da T9.
- **CI adiantado (P20)** lido antes do veredito. Git de `.claude-tmp/gitbin` no PATH. Nenhum `pkill`. Sem nome de projeto, pessoa ou caminho alheio em teste, fixture, CHANGELOG ou medição.

## O que fica fora, com destino

Promessa "Para a 2.9.2" do CHANGELOG [2.9.1]:

| Item | Destino | Por quê |
|---|---|---|
| REQ-PLN-1 (#93, #104, #115) e o resto da #154 | 2.9.3, primeiro item | 2 a 3 tasks no CLI do loop; é a maior fonte de pergunta que sobra (55 `guarda.ask` em `plano.json`, e), e destrava dividir a task |
| REQ-PLN-2 (#109) | 2.9.3 | |
| REQ-GRD-2 (#111) | 2.9.3 | Pede o `waitingFor` de `claude agents --json`, pelo mod |
| Plano largo (#137) | 2.9.3 | |
| `replanejar` (#135) | **2.9.2**, T3 e T4, sem dividir a task. Dividir: 2.9.3, com REQ-PLN-1 (e dizer se a task filha herda a conta de tetos). A marca `tardio` e a "rodada média" do painel: 2.9.3 | |
| Guarda e MCP (#209) | 2.9.3 | |
| Agente retomado (REQ-DNO-3, #103) | 2.9.3 | A medição já foi feita (2 de 2) |
| Lista de ataque no brief (#136 item 3) | 2.9.3, junto do brief curto da #227 | A condição foi cumprida (a: 41 `review.categorias` na GM-37) |
| Freio de custo que manda ao dono (#132) | **2.9.2**, T2 a T4 | |
| "As outras paradas que só esperam um sim" | Pergunta ao editar o plano: 2.9.3 (REQ-PLN-1). Falso positivo de git: 2.9.3 (#111). Pendência do painel que vira aviso, emenda julgada pelo dono, `capacidade.json` por comando: 2.10.0, com a delegação. "Sim" em texto comum: sem versão | Estudo, inventário 1, 2, 3, 6 e 8 |
| Stop que grava `sem_progresso` com o integrar vivo, e a espera `suite_longa` | 2.9.3 | A entrada do Stop nunca foi capturada (a); a captura é o item 1 de "Medir durante" |
| `veredito-entrega` na worktree de task grava o sha dela | 2.9.3 | Pequeno e isolado; primeiro a entrar se sobrar folga |

Issues do painel e de aprendizado: #226 na **2.9.2** (T7); #227 na 2.9.3 (teto de tamanho e relevância do brief) e na 2.10.0 (causa como chave, reincidência que vira gate); #220 a #225 na 2.9.3.

Linhas "2.9.2" do `docs/backlog.md`:

| Linha | Destino |
|---|---|
| l.585 Stop mudo com parte do git parado · l.605 config de `origin` 1 vez | **2.9.2**, T6 e T8 |
| l.606 `for-each-ref` e `show` do `encerrar` · l.597 prazos sem prova em `encerrar-acerto` · l.601 sobra em `.git/worktrees` | **2.9.2**, T6 e T10 |
| l.609 guarda parada na entrada | **2.9.2**, T0a e T5. Os outros 11 scripts que leem a entrada igual: 2.9.3 |
| l.615 caminho do deploy | **2.9.2**, T1 |
| As 3 linhas pendentes do review T12 c3 r1 | **2.9.2**, T9 (texto e backlog) |
| Hooks sem prazo de git que a T8 e a T10 não cobrem: `/gabarito` (pausa), cartão de sessão, relógio, uso de subagent | 2.9.3, linha nova no backlog (T9) |
| l.595 · l.596 · l.607 · l.611 · l.617 · l.618 (testes) | 2.9.3, numa task de limpeza de testes |
| l.608 73 mutações órfãs e gate que acuse órfã nova | 2.9.3; as órfãs em arquivo que esta entrega mexe são reancoradas aqui (T1, T3, T6) |
| l.600 · l.602 · l.603 · l.616 · l.619 | 2.9.3 |

## Riscos

| Risco | Trato |
|---|---|
| A T3 muda 29 testes em 8 arquivos e o contexto estoura | Lista do ensaio e linhas no brief; divisão por emenda acima de 300 mil tokens |
| A regra do teto deixa uma task gastar 5 tetos sem convergir | É o custo máximo aceito na D1; hoje não há máximo |
| A recusa do `executar` barra quem junta por squash, rebase ou cherry-pick com o checkout aberto, ou tem um 2º checkout de experimento | Dito na D4; a mensagem traz a saída em 1 comando; só vale no `subir`; se o dono disser não, vira aviso |
| O estouro da guarda barra trabalho legítimo | Só quando a entrada não chega inteira; medido que carga e processo parado não disparam. D3 |
| Recusa nova onde hoje o comando decide pela raiz | Proibido por regra em T8 e T10 (tempo e mensagem, nunca a decisão), com 2 testes mantidos no `teste_afetado` e mutações T8f e T10f |
| O orçamento de 8 s corta um comando do dono que hoje passa em 9 s | Cena 19 da T8 mede o pior caso conhecido (12 chamadas viram 8); se não couber, o orçamento sobe para 9 s, dito no relatório |
| T6 atrasa e segura T3, T8 e T10 | É pequena em código (3 funções de git); integra logo depois da T1 |

## Medir durante

1. **Entrada do Stop com o integrar vivo** (pendência da GM-37): com `esperar --motivo suite_longa` e o `integrar` rodando, guardar a entrada e a saída do Stop em 3 turnos curtos.
2. **Replanejar.** Cada teto desta entrega: nº na vida da task, modo, resposta da Sombra e se integrou sem novo teto. Base: 3º teto converge 4 de 7. E quantas vezes a Sombra respondeu "a saída é dividir": é a demanda da 2.9.3.
3. **Trabalho calado.** Passadas com vão acima de 60 min dentro e commit do agente com data dentro do vão. Base: não medido.
4. **Retrabalho e escape**, pelo método de `retrabalho.py`; e, por `desvio`, quais reviews foram conferência curta.
5. **Contexto por task**: tokens do 1º ciclo de cada implementador. Base: T8 e T12 da GM-37 acima de 500 mil.
6. **Paradas do dono**: `loop.mjs metricas`, causa "dono" e causa "teto". Base da GM-37: 6 h 51 min com o dono; 5 idas a ele por orçamento.
7. **Escopo por ensaio**: emendas de escopo por task. Base da GM-21: 3 em 5 tasks.

## Volta à 2.9.1

Nenhum tipo novo no diário, nenhum campo novo e nenhum valor novo em campo de tipo conhecido: `modo`, `teto_de_vida`, `aviso_plano` e os códigos de recusa só existem em saída de comando. Voltam, na 2.9.1: o teto com orçamento estourado no lote do dono, o `executar` sem as conferências, a guarda com a leitura que bloqueia, os hooks sem orçamento de git e a correção sem lições. Uma task liberada em modo replanejar tem no diário um `task.reaberta` de origem `sombra` com `abordagem_nova` de forma já válida: a 2.9.1 a lê. (b) até a T9 medir com a 2.9.1 instalada.

## Validação

`python3 -I .claude-tmp/gm38/fazer-r3.py` gera os arquivos da r3 a partir dos da r2; `node .claude-tmp/gm38/montar-r3.mjs` monta o JSON (os escopos de T3 e T7 vêm de `medir/escopo-t3.txt` e `medir/escopo-t7.txt`, tirados dos ensaios); `valida.mjs` (o `plano.js` do plugin 2.9.1 instalado) e `validar.mjs plano-292-r3.json T9 gm38` conferem. Saída em `validacao-r3.out`:

```
plano-292-r3.json (GM-38): validarPlano ok, 11 tasks; conferirExecutavel ok=true problemas=0 []
ondas {"0":["T0a","T1","T2","T5","T6","T7"],"1":["T8","T10","T3"],"2":["T4"],"3":["T9"]}
pares com arquivo comum sem ordem: 0; arquivo novo em 2 tasks: 0; testes citados sem origem: 0; fora do fim (T9): 0; mutações fora do prefixo ou do escopo: 0; src sem dist: 0; aceite com menos de 3 linhas: 0
cadeia mais longa: 4; largura máxima: 6; o CLI do loop em 3 tasks, em cadeia: T6 ⇒ T3 ⇒ T4
7 REQ: REQ-APR-6 REQ-ENT-3 REQ-GIT-1 REQ-GRD-7 REQ-SOM-2 REQ-TET-1 REQ-TET-4; sem parágrafo na spec de hoje: REQ-APR-6 REQ-ENT-3 REQ-GIT-1 REQ-GRD-7 REQ-TET-4 (vêm na emenda)
KB dos arquivos existentes: T1 228 · T2 337 · T3 1331 · T4 744 · T5 163 · T6 473 · T7 426 · T8 235 · T10 207 · T9 865
```

Ensaios e medições desta rodada, todos em `.claude-tmp/gm38/medir/`: `variantes-r2.py` e `.out` (tetos); `ensaio-t3.out`, `ensaio-t6.out`, `ensaio-t7.out` (suíte numa cópia sem `.git`, na pasta temporária); `git-dos-hooks.py` e `.out`; `guarda-leitura/` (protótipos e `medida.out`).

O que ficou sem conferir: `mod-test.sh` na cópia; o tempo de cada `teste_afetado`; a matriz de git parado, que é do revisor e não refiz; as cenas da T1 pelos comandos reais (a guarda nega o script de entrega a subagente; li o código); e tudo que está marcado (b), (l), (e) ou (r). Não rodei nenhum comando do CLI contra o `.harness` real. A r3 ainda não passou por revisor. Nesta rodada não rodei ensaio novo: as provas novas são do revisor (r), e li as linhas que ele cita.
