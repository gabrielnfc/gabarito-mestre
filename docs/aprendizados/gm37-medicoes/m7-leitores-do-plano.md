# M7: quem acha o plano e o diário de uma entrega que vive num checkout secundário

Pergunta: com o plano de uma entrega só na branch de um checkout secundário (a #112) e o diário na raiz principal, cada leitor acha o plano certo e o diário certo? Alimenta a forma da T9 da 2.9.1.

## Método

Duas sondas `node --test` escritas no TMPDIR, fora do checkout e fora do commit. Cada cena cria repositórios temporários novos (git real, `harness.config.json` commitado, `docs/spec.md` com `Versão: 9.9.9`) e roda a cópia do CLI em desenvolvimento por processo filho, com a sessão `S1` e o `cwd` no checkout secundário B (branch `enabler/GM-20-b`). Uma cena nova por comando: nenhum comando vê o efeito de outro. Todo comando de gravação (`abrir`, `registro`, `sombra perguntar`, `encerrar`, hook da guarda, cartão, custo do subagent) rodou só em cópia temporária. A prova externa do `encerrar` é um `gh` falso no PATH que devolve um PR `MERGED` na base `main`, com o commit do merge no git da cena e a lista de arquivos pedida.

Em toda cena a raiz principal tem o diário da entrega com `task.iniciada T1` de uma dona morta (pid inexistente): T1 está em voo. Os planos têm `T1` e mais uma task própria: o plano do secundário (PB) tem `TB2`, o da raiz (PR) tem `TR2`. Quem leu o plano diz qual pela task (`TB2` ou `TR2`); quem leu o diário mostra T1 em voo (não a oferece) ou a oferece de novo.

| Cena | Montagem | Plano certo (Contrato do plano) | Diário certo |
|---|---|---|---|
| 1 | o principal carrega a entrega; PR na raiz | raiz | raiz |
| 2a | B carrega; PB commitado só em B | o de B | raiz |
| 2b | B carrega; PR só na raiz (uncommitted), B sem plano | raiz | raiz |
| 2c | B carrega; PR commitado na raiz, PB commitado em B 1 dia depois | o de B (mais recente, D-G13) | raiz |
| 2c+d | como 2c, com uma cópia do diário (sem o encerramento) em B | o de B | raiz |
| 3 | nenhum checkout carrega a entrega; `cwd` no principal, outra branch, `--entrega`; PR na raiz | raiz | raiz |
| 4 | B1 e B2 carregam; o principal não; PB commitado só em B1, PR na raiz | raiz, com aviso | raiz |

Leitura das tabelas: `plano / diário`. `acha` = leu a fonte certa da cena; `não acha` = não leu nada (ou falhou por falta); `acha o errado` = leu outra fonte que não a certa. Célula sem marca foi medida na cena; célula marcada **(lido)** só foi lida no código, sem cena. `n/a` = a cena não se aplica (o leitor parte da branch da sessão, e a sessão da cena 3 está no principal em outra branch, sem id de entrega).

## Matriz comando x (plano, diário)

Leitores que partem da raiz principal (`raizPrincipal`, `--git-common-dir`): a regra é a mesma, o que muda é o plano.

| Comando | 1 | 2a | 2b | 2c | 3 | 4 |
|---|---|---|---|---|---|---|
| `proxima` | acha / acha | não acha / acha (lido) | acha / acha | acha o errado / acha | acha / acha | acha / acha |
| `abrir` | acha / acha (lido) | não acha / acha (lido) | acha / acha (lido) | acha o errado / acha (lido) | acha / acha (lido) | acha / acha (lido) |
| `concluir` | acha / acha (lido) | não acha / acha (lido) | acha / acha (lido) | acha o errado / acha (lido) | acha / acha (lido) | acha / acha (lido) |
| `veredito` (com T1, que tem evento no diário da raiz) | acha / acha | não acha / acha (lido) | acha / acha | acha o errado / acha | acha / acha | acha / acha |
| `integrar` | acha / acha (lido) | não acha / acha (lido) | acha / acha (lido) | acha o errado / acha (lido) | acha / acha (lido) | acha / acha (lido) |
| `registro` | acha / acha (lido) | não acha / acha (lido) | acha / acha (lido) | acha o errado / acha (lido) | acha / acha (lido) | acha / acha (lido) |
| `mutacoes` (CLI, pelo hook da guarda) | acha / acha (lido) | não acha / acha (lido) | acha / acha (lido) | acha o errado / acha (lido) | acha / acha (lido) | acha / acha (lido) |
| `decidir` (`entrega.mjs`) | acha / acha | não acha / acha (lido) | acha / acha | acha o errado / acha | acha / acha | acha / acha |
| `sombra perguntar` | acha / acha | não acha / acha (lido) | acha / acha | acha o errado / acha | acha / acha | acha / acha |
| `painel estado` | acha / acha | não acha / acha | acha / acha | acha o errado / acha | acha / acha | acha / acha |
| `responder` | acha / acha (lido) | não acha / acha (lido) | acha / acha (lido) | acha o errado / acha (lido) | acha / acha (lido) | acha / acha (lido) |
| `aprovar` (`carregarPlano(c)`, o mesmo do `proxima`; o `checkoutDaEntrega` acha o checkout pela branch) | acha / acha (lido) | não acha / acha (lido) | acha / acha (lido) | acha o errado / acha (lido) | acha / acha (lido) | acha / acha (lido) |
| `encerrar` do dono, entrega COM diário (1 entrega) | n/a (não lê o plano) / acha | n/a / acha | n/a / acha | n/a / acha | n/a / acha | n/a / acha |
| `encerrar` do dono, acerto sem diário (1 entrega, `:535-541`) | acha / n/a | não acha / n/a | acha / n/a | acha o errado / n/a | acha / n/a | acha / n/a |
| `encerrar` do dono, lote (`encerrarComProva`, `:412-424`) | acha / n/a | não acha / n/a | acha / n/a | acha o errado / n/a | acha / n/a | acha / n/a |
| guarda, `AskUserQuestion` sem motivo (`negaPergunta`, `guarda.ts:1327`) | acha / acha | não acha / n/a | acha / acha | acha o errado / acha | n/a | acha / acha |
| guarda, marca do dono (`registrarMarcaDoDono`, `guarda.ts:1313`) | acha / acha | não acha / n/a | acha / acha | acha o errado / acha | n/a | acha / acha |

Cena 4: a sonda pediu `TB2` (task do plano de B1), e a raiz, que é a certa, não a tem: `task_fora_do_plano` em `abrir`, `concluir`, `veredito`, `integrar`, `mutacoes` e `sombra perguntar`. É a regra funcionando (o plano da raiz foi lido), por isso vai como "acha".

Evidência por cena:
- 2a: os 7 comandos de task terminam em `plano_ausente` (`proxima`, `abrir`, `concluir`, `veredito`, `integrar`, `registro`, `mutacoes`), e `decidir` e `sombra perguntar` também. O `registro` não grava nada em lugar nenhum. O `painel estado` vem com `id` vazio, 0 tasks e parada falsa `diario_invalido` (o diário tem T1, o plano não aparece).
- 2b: `proxima` devolve `despachar TR2` (sem T1: o diário da raiz foi lido). `abrir TR2` recusa `base_fora_da_entrega` depois de achar o plano. `registro` grava e commita no principal, nunca no secundário.
- 2c e 2c+d: os comandos de task recusam `TB2` com `task_fora_do_plano` (leram PR, não o PB mais recente); `proxima` devolve `despachar TR2`.
- `veredito T1`: nas cenas 1, 2b, 2c, 3 e 4 recusa `transicao_invalida` ("veredito.aprovado em implementando"): o estado `implementando` só existe no diário da raiz, então o diário foi lido. Na 2a o plano falha antes (`plano_ausente`). O `integrar T1` recusa `nao_integravel` com o diário lido e com o diário vazio: não distingue, por isso fica (lido).
- `aprovar`: não achei o estado que o faça rodar sem pergunta pendente nem spec aprovada. A célula copia a do `proxima` porque os dois leem o plano por `carregarPlano(c)` (`loop.mjs:626`, `c.dirEntrega` da raiz principal).

### `encerrar` do dono: em que caminho o plano pesa

Medido com o `gh` falso (PR `MERGED`, base `main`, commit do merge na base). O `encerrar` de 1 entrega COM diário nunca lê o plano (`comando-dono.mjs:543-571`: pasta, diário legível, não encerrada, `gh`, grava, relê): encerra ("encerrada pelo dono") nas 6 cenas, em todas com o diário da raiz achado. O plano só entra em 2 caminhos:
- Acerto sem diário (1 entrega, pasta sem `events.*` e com `plano.json`): `lerPlanoDaProva(c.dirEntrega)` no `:540`, e depois `encerrarComProva`.
- Lote de 2 a 20 entregas: `encerrarComProva` (`:403`), que lê o plano de cada entrega (`:417`, `:421-424`) e o de todas as outras (`lerTodosOsPlanos` `:370`).

Nos dois, a recusa vem ANTES da leitura do plano quando a pasta da entrega falta na raiz:

| Situação (acerto sem diário, PR com os arquivos do plano) | Resultado medido hoje |
|---|---|
| 1, 2b, 2c, 3 e 4, pasta vazia na raiz, plano na raiz | encerra; "Prova: GM-20: src/T1.txt" |
| 2a, pasta da entrega ausente na raiz (plano só em B) | `entrega_inexistente` (`:535`) |
| 2a, pasta vazia na raiz (plano só em B) | `diario_invalido` (`:541`: o `:540` não acha plano na raiz) |
| 2c, pasta vazia, PR só com o arquivo do plano de B (`src/TB2.txt`) | `pr_sem_a_entrega`: o plano lido foi o da raiz |
| 2c, pasta vazia, PR só com o arquivo do plano da raiz (`src/TR2.txt`) | encerra (acha o errado e passa) |
| lote `GM-20,GM-21` (GM-21 com plano na raiz) em 1, 2b, 2c, 3 e 4 | encerra as duas |
| lote `GM-20,GM-21` em 2a (plano de GM-20 só em B, sem pasta na raiz) | `entrega_inexistente` (`:412`) |

Cena que a T9 monta para o teste cair sem a mudança: cena 2a, sem pasta da entrega na raiz (e uma segunda com a pasta vazia), `gh` falso com o PR `MERGED` na base e arquivos que cobrem o plano de B. Sem a mudança o `encerrar` devolve `entrega_inexistente` (e `diario_invalido`); com ela encerra. Uma cena com diário na raiz NÃO serve: passa sem a mudança, e a mutação T9d (voltar a ler o plano pela raiz principal) fica viva.

### Guarda: pergunta ao dono e marca do dono

`guarda.ts:1327` (`negaPergunta`) e `:1313` (`registrarMarcaDoDono`) procuram `plano.json` na pasta da entrega da raiz principal (`dirDoLoop`, `:1289`); sem ele a pergunta passa e a marca não é gravada. Medido com `dist/guarda.js` (hook `PreToolUse` `AskUserQuestion` sem motivo e hook `UserPromptSubmit`):
- cenas 1, 2b, 2c e 4: a pergunta sem motivo recebe `deny`; a marca `dono.prompt` é gravada no diário da raiz (1 evento).
- cena 2a: a pergunta passa calada e a marca não é gravada (0 eventos na raiz e 0 em B). A barreira da REQ-REG-5 (D4) some para a entrega do secundário.
- cena 3: `passa` (a branch não tem id de entrega).
- O plano diz que `:1313` e `:1327` "não leem o plano de uma entrega": a linha está errada, e o orquestrador a corrige por emenda do plano.

## Leitores que partem da raiz da sessão

O Stop (`stop-loop.mjs`, `decidir`) e o relógio (`relogio.mjs`, `volta`) leem plano e diário em `<raiz do checkout da sessão>/.harness/entregas/<entrega>` (`stop-loop.mjs:553-555`, `relogio.mjs:198-200`). O mod roda o relógio com o `cwd` da sessão (`mod/gabarito.mjs:277`), então o conserto fica nos dois scripts.

| Leitor | 1 | 2a | 2b | 2c | 2c+d | 3 | 4 |
|---|---|---|---|---|---|---|---|
| Stop (plano / diário) | acha / acha | acha / não acha | não acha / não acha | acha / não acha | acha / acha o errado | n/a | acha o errado / não acha |
| Ação do Stop | `despache TR2` | `despache T1` | mudo | `despache T1` | `despache TB2` | n/a | `despache T1` |
| Ação do `proxima` na mesma cena | `despachar TR2` | `plano_ausente` | `despachar TR2` | `despachar TR2` | `despachar TR2` | `despachar TR2` | `despachar TR2` |
| Mesma ação? | sim | não | não | não | não | n/a | não |
| Relógio (plano / diário) | acha / acha | acha (lido) / não acha | não acha (lido) / não acha | acha (cena 2c+d) / não acha | acha / acha o errado | n/a | acha o errado (lido) / não acha |
| Relógio fala? | sim (`despachar TR2`) | não | não | não | sim (`despachar TB2`) | n/a | não |
| Cartão de início, `sessao.inicio` e heartbeat (grava) | raiz: acha | grava em B (acha o errado) | grava em B | grava em B | n/a | n/a | grava em B |
| Cartão de pouso (diário / mensagem "em pouso") | acha / sim | não acha / não | não acha / não | não acha / não | n/a | n/a | não acha / não |
| Custo do subagent (`uso-subagent.mjs`, `custo.medicao`) | grava na raiz | grava em B (acha o errado) | não grava (B sem `.harness`) | grava em B | n/a | n/a | grava em B |
| `harness-doctor.mjs`, `modDoLoop` (custo no principal) | `mod: true` | `mod: false` | `mod: false` | `mod: false` | n/a | n/a | `mod: false` |

O que a tabela diz:
- O diário do secundário está vazio (o real é o da raiz, com T1 em voo): o Stop manda despachar T1 de novo nas cenas 2a, 2c e 4, enquanto o `proxima` não a oferece. Com o plano só na raiz (2b), o Stop fica mudo, como hoje; trocando só o plano, passaria a falar do diário vazio.
- O relógio cala nas cenas 2a, 2b, 2c e 4 mesmo depois de o cartão gravar `sessao.inicio` e `guarda.heartbeat` no secundário (medido nas 4): a pasta existe (o plano está nela, ou o cartão a criou) e `lerEstrito` devolve ok. Quem cala é `quemFala` (`relogio.mjs:65-68`): sem `task.iniciada` nem `task.assumida` no diário da sessão a dona é `sem_dono` e ninguém fala (`:59-62`). Com a cópia do diário da raiz em B (2c+d) ele fala, de `TB2`, task que o `proxima` não conhece. A pasta ausente explica só a 2b antes do cartão.
- Raiz da sessão no Stop e no relógio: `leiturasOutras` (contenda `serial_com`) e `entregaPublicada` usam a mesma raiz (ver adiante).
- Cartão (`cartao-sessao.mjs`, o hook de `SessionStart`): lê e grava o diário em `dirEntrega(raiz da sessão, pbi)` (`:792`, `:806`, `:822-825`, gravação `:848`), e confere `entregaPublicada` com a mesma raiz (`:737`, `:796`) e a árvore de aprendizados na raiz da sessão (`:812`). Medido: com `sessao.pouso` no diário da raiz principal e sessão nova por `clear`, só a cena 1 imprime "em pouso: rode loop.mjs proxima"; nas 2a, 2b, 2c e 4 o cartão não diz nada. A cena 3 não grava nada para a entrega (branch sem id).
- Custo do subagent (`uso-subagent.mjs:202-206`, `:236-241`): a pasta é `dirEntrega(raiz da sessão, id da branch)`, e sem `.harness` na raiz da sessão o script sai calado (`:238`, lido). Medido: `custo.medicao` do subagent cai no diário de B nas 2a, 2c e 4 (0 na raiz, 1 em B), em nenhum lugar na 2b, e na raiz só na 1. O `taskEmVoo` que o script usa para o aviso de contexto lê o diário de B, vazio. É o diário bifurcado que a spec quer evitar.
- `harness-doctor.mjs` `modDoLoop` (`:1464-1497`): a prova do mod procura `custo.medicao` do orquestrador em `events.<sessao>.jsonl` da árvore da sessão. O mod grava esse evento pela ponte, no diário da raiz principal. Medido (custo semeado no principal, marcador e heartbeat gravados pelo cartão): `mod: false` nas 2a, 2b, 2c e 4, e `mod: true` quando o custo é semeado no diário de B. A cena 1 dá `mod: true`.

## Núcleo e contenda

`guarda.ts` (`versaoAlvo` :247, `tasksDoPlano` :237 chamada por `entregaPublicada` :264, no :297) lê o plano e o diário da raiz que recebe. O Stop, o relógio e o cartão passam a raiz da sessão; o CLI e o painel passam a principal. A sonda chamou as funções do `dist` com cada raiz, com um `entrega.encerrada` gravado só no diário da raiz principal.

| `guarda.ts` com a raiz | 1 | 2a | 2b | 2c | 3 | 4 |
|---|---|---|---|---|---|---|
| da sessão (Stop, relógio, cartão): `versaoAlvo` / `entregaPublicada` | acha / acha | acha / não acha | não acha / não acha | acha / não acha | acha / acha | acha o errado / não acha |
| principal (CLI, painel): `versaoAlvo` / `entregaPublicada` | acha / acha | não acha / acha | acha / acha | acha o errado / acha | acha / acha | acha / acha |

`entregaPublicada` com a raiz da sessão devolve `false` para uma entrega já encerrada, em 2a, 2b, 2c e 4 (a do principal devolve `true`): o Stop, o relógio e o cartão tratam como em andamento uma entrega que o diário diz encerrada.

`leiturasOutras` (`loop.mjs:1921`) não lê o plano das outras entregas, como diz a seção "Leitores": lê só os diários delas (`entregasEmContenda(plano)` dá os ids). Medida com um `serial_com` para uma entrega com diário na raiz principal:

| `leiturasOutras` com a raiz | 1 | 2a | 2b | 2c | 3 | 4 |
|---|---|---|---|---|---|---|
| principal (`proxima`, painel, `abrir`) | diário: acha | acha | acha | acha | acha | acha |
| da sessão (`stop-loop.mjs:722`, `:734`, `:967`) | acha | não acha (`ausente`) | não acha | não acha | acha | não acha |

No Stop, a contenda some nas cenas com checkout secundário: a entrega citada em `serial_com` vira `ausente`, e a espera por ela não vale. Não precisa mudar `leiturasOutras`: basta o Stop passar a raiz principal.

## Ponte do mod e `loopAtivo`

A ponte (`pouso.ts:407-524`, `codigoPonte`, op `dir` no :432) acha a raiz principal pelo `--git-common-dir` e lê `plano.json` e o diário de lá; `loopAtivo` (`mod/gabarito.mjs:394`, a conferência no :398) confere `plano.json` no `dir` que a ponte devolveu. Rodada com `codigoPonte` do `dist` e o `cwd` em B:

| Ponte e mod | 1 | 2a | 2b | 2c | 3 | 4 |
|---|---|---|---|---|---|---|
| plano / diário | acha / acha | não acha / não acha (`identificada: false`: o mod vê "sem loop") | acha / acha | acha o errado / acha | n/a | acha / acha |

No 2a o mod não pousa nem reabre task, porque a entrega não se identifica sem o plano na raiz. Consertar exige mexer no código da ponte (e no `loopAtivo`, que consome o `dir` dela): por isso esse leitor sai da T9 (critério de desistência), vira limite declarado e item da 2.9.2. O `SCRIPT_RELATORIO` do mod (`mod/gabarito.mjs:1585`) só confere que o `dir` que recebe termina em `.harness/entregas/<id>`: não escolhe raiz, segue o `dir` da ponte.

## Busca por nome de dado

Para fechar a classe e não só os casos citados, a busca foi refeita por nome de dado, em `gates/scripts`, `gates/lib`, `gates/src`, `hooks` e `mod`, fora `test`, `dist` e `node_modules` e sem linha de comentário. Comando, da pasta `plugins/gabarito-mestre` (a regex muda por nome):

```
git grep -nE '<regex>' -- gates/scripts gates/lib gates/src hooks mod ':!*/test/*' ':!*/dist/*' ':!*node_modules*' | grep -vE ':[0-9]+:[[:space:]]*(//|\*|/\*)'
```

| Nome de dado (regex) | Linhas | Arquivos |
|---|---|---|
| plano: `plano\.json` | 69 | 17 |
| plano: `carregarPlano\(` | 27 | 9 |
| diário: `dirEntrega\(` | 31 | 17 |
| diário: `'entregas'` | 28 | 16 |
| diário: `harness/entregas` | 13 | 7 |
| diário: `dirDeEvento` | 5 | 1 |
| diário: `lerEstrito\(` | 29 | 11 |
| diário: `lerDiarioEstrito\|lerDiario\b` | 57 | 10 |
| diário: `events\.` | 11 | 8 |
| diário: `diario\.(ler\|append)\(` | 17 | 7 |
| diário: `diario\.js` (quem importa o módulo) | 21 | 19 |
| União dos nomes | 297 | 34 |

`hooks`: 0 linhas fora de `test`. `gates/lib`: 1 arquivo (`pausa.mjs`). `mod`: 1 arquivo (`gabarito.mjs`). `gates/src`: 8 arquivos. `mod/painel.mjs` e `gates/lib/relogio-batida.mjs` resolvem a raiz principal, mas gravam e leem outros arquivos (`.harness/contexto` e a pasta do relógio dentro dele), não o plano nem o diário (lido).

Os 34 arquivos, cada um com um destino. "Raiz" é de onde o arquivo parte.

| # | Arquivo | O que lê | Raiz | Destino e motivo |
|---|---|---|---|---|
| 1 | `scripts/entrega.mjs` | plano (`:125`, `:249`) e diário | principal | **T9**, item 1 (medido: `decidir`) |
| 2 | `scripts/sombra.mjs` | plano (`:99`) e diário | principal | **T9**, item 2 (medido) |
| 3 | `scripts/comando-dono.mjs` | plano (`:193`, `:370`, `:421`) e diário | principal | **T9**, item 3, com `:412`, `:535`, `:540-541` (medido) |
| 4 | `scripts/relogio.mjs` | plano (`:181`) e diário | sessão | **T13**, item 4 (medido) |
| 5 | `scripts/stop-loop.mjs` | plano e diário (`:553-555`) e contenda | sessão | **T13**, item 5 (medido) |
| 6 | `scripts/painel-medir.mjs` | plano (`:42`, `:331`) e diário | principal | **T9**, item 6 (lido) |
| 7 | `scripts/loop-vaga.mjs` | plano e diário (`:634`) | `reg.raiz` | **T9**, item 7 (lido) |
| 8 | `src/guarda.ts` | plano (`:237`, `:247`, `:1313`, `:1327`) e diário (`:264`, `:326`, `:1220`) | sessão e principal | **T13**, item 8, com `negaPergunta` e `registrarMarcaDoDono` (medido) |
| 9 | `scripts/cartao-sessao.mjs` | diário (`:792`, `:806`, `:823`), `entregaPublicada` (`:737`, `:796`) | sessão | **T13**, item 9, por emenda de escopo: a LEITURA e a gravação do `sessao.inicio` na raiz principal; o heartbeat e o marcador ficam na árvore da sessão (ver "Limites") (medido) |
| 10 | `scripts/uso-subagent.mjs` | diário (`:206`, `:213`, `:245`) | sessão | **T13**, item 10, por emenda de escopo: grava o custo no diário da raiz principal (medido) |
| 11 | `scripts/loop.mjs` | plano (`carregarPlano`, `:626`; `contexto`, `:605-621`), diário, `leiturasOutras` (`:1921`) | principal | **T8**: coberto pelo `carregarPlano` e pelo `contexto`; `leiturasOutras` não muda |
| 12 | `scripts/loop-dono.mjs`, `loop-espera.mjs`, `loop-veredito.mjs`, `loop-mutacoes.mjs` | plano e diário por `deps.carregarPlano(c)` e `c.dirEntrega` | principal | **T8**: recebem o contexto do `loop.mjs`, sem mudar (4 arquivos; os 4 contam como 4 dos 34) |
| 13 | `scripts/loop-aprendizado.mjs` | diário (`:140`, `:185`, `:235`), grava em `c.raiz` | principal | **T8** (`registro`, `commitarRegistro`) |
| 14 | `scripts/responder.mjs` | plano (`lerPlano`, `:144`, contexto à mão) e diário | principal | **T8**, sem mudar; 1 cena |
| 15 | `scripts/gate-task.mjs` | diário (`:102`, `:113`), só desvios da task | principal (`--git-common-dir`) | Certo hoje: lê o diário da raiz principal; não lê plano (lido) |
| 16 | `lib/pausa.mjs` | diário (`registrarNoDiario`, `:65-75`) | principal, por `loop.contexto` | Certo hoje; o `contexto` é da T8 (lido) |
| 17 | `scripts/loop-metricas.mjs` | diário (`:44`), sem plano | principal (`deps.raizDe()`) | Certo hoje (lido) |
| 18 | `scripts/painel.mjs` | árvore por checkout (`:601-618`, `:628-647`); `carregarPlano` (`:1130`); `atividades` e `estadoEmPalavras` (`:881-884`, `:909`) | cada árvore; principal | **Limite** (T12): a árvore já percorre todos os checkouts e a regra de data é a D-G13; `estadoDoPainel` é a T8 (medido: `painel estado`); só o texto "N de M tasks integradas" da última atividade (`:881`) lê o plano na raiz principal e some na 2a (lido; cosmético, não decide nada) |
| 19 | `scripts/onboarding-herdar.mjs` (e `onboarding.mjs`, que o chama) | plano (`:116`, `:278`) e diário (`:311-317`) | `:116` todas as árvores; `herdarTasks` o toplevel do `cwd` | **Limite** (T12): `:116` percorre as árvores; `herdarTasks` é comando único para entrega mesclada (cena 3 por definição: acha / acha); rodado de dentro de um secundário com entrega ativa leria o plano de B e gravaria `task.herdada` no diário de B (lido) |
| 20 | `scripts/harness-doctor.mjs` | diário (`:359-386`, `:1442-1496`), plano (`:364`) | sessão (`ix.root`) | **Limite** (T12 e 2.9.2): é diagnóstico e só avisa; medido: `modDoLoop` dá `mod: false` na sessão do secundário (ver "Limites") |
| 21 | `src/pouso.ts` | plano e diário (`:460-537`) | principal | **Limite** (critério de desistência; T12 e 2.9.2) |
| 22 | `mod/gabarito.mjs` | plano (`loopAtivo`, `:398`); `dir` da ponte | principal, pela ponte | **Limite** (critério de desistência; T12 e 2.9.2) |
| 23 | `scripts/loop-fila.mjs` | só importa `recusaCanario` | n/a | Não lê plano nem diário |
| 24 | `scripts/plano-executavel.mjs` | texto de mensagem sobre `plano.json` (`:106`) | n/a | Não lê o plano de uma entrega |
| 25 | `scripts/bench-painel.mjs` | monta plano e diário num repositório temporário próprio | n/a | Bancada, não é leitor |
| 26 | `src/diario.ts` | define `dirEntrega` e `lerAprendizados`; recebem a pasta pronta | n/a | Biblioteca: a raiz é de quem chama |
| 27 | `src/trilha.ts` | recebe o plano pronto em `fatos.plano` (`:430` é texto) | n/a | Não é leitor |
| 28 | `src/decidir.ts` | casa o NOME do caminho `.harness/entregas/.../mutacoes*.json` (`:33`) | n/a | Não abre arquivo |
| 29 | `src/entrega.ts`, `src/metricas.ts`, `src/projeto.ts` | casaram `Entrega(` e `'entregas'` no nome de função e de variável | n/a | Falso positivo: recebem eventos e árvore prontos |

Fora dos 34, porque a busca por nome de dado não os pega: `aprovar-spec.mjs` (`:66`), `emenda-dono.mjs` (`:58`), `liberar-teto.mjs` (`:76`) e `pausa-dono.mjs` (pela `lib/pausa.mjs`, a linha 16) leem plano e diário só por import do `loop.mjs`. Recebem o contexto dele, então seguem o `carregarPlano` e o `contexto`: destino **T8**, sem mudar (lido, sem cena; não mudam a lista da T9).

Contagem dos destinos: T9 do plano atual = 10 arquivos (8 da lista atual mais `cartao-sessao.mjs` e `uso-subagent.mjs`; com o corte da seção "Tamanho da T9", 5 na T9 e 5 na T13); T8 = 7 (`loop.mjs`, os 4 `loop-*`, `loop-aprendizado.mjs`, `responder.mjs`); certo hoje = 3; limite declarado = 5 (`painel.mjs`, `onboarding-herdar.mjs`, `harness-doctor.mjs`, `pouso.ts`, `mod/gabarito.mjs`); não leem = 9 (`loop-fila.mjs`, `plano-executavel.mjs`, `bench-painel.mjs`, `diario.ts`, `trilha.ts`, `decidir.ts`, `entrega.ts`, `metricas.ts`, `projeto.ts`). Soma: 10 + 7 + 3 + 5 + 9 = 34.

## Os arquivos que a T9 muda (lista fechada)

Medidos ou lidos, nenhum depende do mod, da ponte ou de evento novo. Os itens 9 e 10 e as duas funções do item 8 são novos desta rodada e entram por emenda de escopo, que o orquestrador propõe (o `arquivos` da T9 no plano lista hoje 8 arquivos e não traz `cartao-sessao.mjs` nem `uso-subagent.mjs`).
1. `gates/scripts/entrega.mjs` (`carregarPlano` :125, `conferirRegistro` :249)
2. `gates/scripts/sombra.mjs` (`carregarPlano` :99)
3. `gates/scripts/comando-dono.mjs` (`lerPlanoDaProva` :193, `lerTodosOsPlanos` :370, `encerrarComProva` :403 e a pasta que ele confere em :412, `encerrar` :535-541: a pasta da entrega e o plano passam a ser o do checkout da entrega, e a recusa por pasta ausente só vale quando nenhum dos dois existe)
4. `gates/scripts/relogio.mjs` (`lerPlano` :181, `volta` :198-202)
5. `gates/scripts/stop-loop.mjs` (`decidir` :553-555 e os 3 `leiturasOutras` :722, :734, :967, que passam a raiz principal; o diário vem da raiz principal e, sem a entrega lá, do checkout da sessão)
6. `gates/scripts/painel-medir.mjs` (`planoDaEntrega` :42 e o `medir` :331)
7. `gates/scripts/loop-vaga.mjs` (`tasksDaVaga` :634)
8. `gates/src/guarda.ts` (`tasksDoPlano` :237, `versaoAlvo` :247, `entregaPublicada` :264; mais `negaPergunta` :1327 e `registrarMarcaDoDono` :1313, que procuram o plano no checkout da entrega; e o `dist/guarda.js` que sai do build)
9. `gates/scripts/cartao-sessao.mjs` (a leitura do diário `:792`, `:806`, `:822-825`, o `entregaPublicada` `:737` e `:796` e a árvore de aprendizados `:812`, pela raiz principal; e a GRAVAÇÃO do `sessao.inicio` (`:843`, no laço `:847-848`) no diário da raiz principal, porque o `sessao.inicio` de origem `clear` é o que fecha o pouso sem mod. O `guarda.heartbeat` (`:844`) e o marcador (`:857`) ficam na árvore da sessão, ver "Limites"; o laço passa a gravar cada evento na sua pasta)
10. `gates/scripts/uso-subagent.mjs` (`pastaEntrega` :202-206 e a conferência de `.harness` em :238: a pasta do diário vem da raiz principal)

Cenas e mutações que a T9 precisa, por item novo (cada uma cai sem a mudança):
- Item 8, pergunta: cena 2a (plano só em B, sessão em B), `AskUserQuestion` sem motivo: hoje `passa`, com a T9 `deny`. Mutação: `:1327` volta a conferir `plano.json` só na raiz principal ⇒ cai o teste `pergunta-sem-motivo-nega-com-plano-so-no-secundario`.
- Item 8, marca: cena 2a, `UserPromptSubmit`: hoje 0 eventos `dono.prompt`, com a T9 1 no diário da raiz principal. Mutação: `:1313` volta ao plano da raiz ⇒ cai `marca-do-dono-grava-com-plano-so-no-secundario`.
- Item 6 (cena 8 do plano, 1 dos 2 testes): `painel-medir.mjs` com o plano só em B (2a), pelo script real: hoje não acha o plano, com a T9 acha. Mutação: `planoDaEntrega` (`:42`) volta a montar o caminho na raiz principal ⇒ cai `painel-medir-le-o-plano-do-checkout`. `entrega.mjs` e `sombra.mjs` não importam este script: o teste de `decidir` e o de `sombra` não o cobrem, por isso a mutação é própria.
- Item 7 (cena 8 do plano, o outro teste): `loop-vaga.mjs` com a vaga de uma entrega cujo plano só está em B. Mutação: `tasksDaVaga` (`:634`) volta ao plano da raiz da vaga ⇒ cai `loop-vaga-le-o-plano-do-checkout`.
- Item 8, entrega encerrada: cenas 2a, 2b, 2c e 4, com `entrega.encerrada` só no diário da raiz principal e Stop (ou cartão) no secundário: hoje a `entregaPublicada` da raiz da sessão dá `false` e a entrega conta como em andamento; com a T9 dá `true` e o Stop fica mudo. Mutação: `entregaPublicada` (`:264`) volta a ler o diário da raiz da sessão ⇒ cai `entrega-encerrada-na-raiz-nao-conta-como-em-andamento`.
- Item 9, leitura: cenas 2a, 2c e 4, `sessao.pouso` no diário da raiz principal e cartão por `clear` no secundário: hoje silêncio, com a T9 a frase "em pouso". Mutação: o cartão volta a ler o diário da raiz da sessão ⇒ cai `cartao-diz-o-pouso-do-secundario`.
- Item 9, gravação (o MAJOR da r2): `sessao.pouso {percent: null}` no diário da raiz principal e cartão por `clear` no secundário, sem mod. Medido hoje: cena 1 o `proxima` passa de `esperar pouso_pendente` a `despachar T1`; nas cenas 2b e 4 segue `esperar pouso_pendente`, porque o início caiu em B (`fechouSemMod` lê só o diário da raiz principal). Só com o item 5 (o Stop lendo a raiz principal) e sem esta gravação, o revisor da r2 mediu a cena 4 indo de `despache T1` a `parar sem_pouso` calado, e o cartão mandando rodar o `proxima` que manda esperar o /clear: sem mod o loop não sai do pouso. Esperado com a gravação (suposto, a T9 mede): as cenas 2b e 4 se comportam como a 1, e o `proxima` e o Stop despacham. Mutação: o `sessao.inicio` volta a ser gravado na pasta da raiz da sessão ⇒ cai `clear-no-secundario-fecha-o-pouso`. Cláusula da regra: só o `sessao.inicio` muda de pasta; um segundo teste, `heartbeat-fica-na-arvore-da-sessao`, cai se o `guarda.heartbeat` ou o marcador forem para a raiz principal (o doctor o confere na árvore da sessão).
- Item 10: cenas 2a, 2c e 4: hoje o custo do subagent cai em B, com a T9 na raiz principal; na 2b hoje não grava. Mutação: `pastaEntrega` volta à raiz da sessão ⇒ cai `custo-do-subagent-vai-ao-diario-da-raiz`.
- Item 3: a cena do `encerrar` acima (2a, sem pasta ou pasta vazia na raiz, PR com os arquivos do plano de B), mais o lote com a 2a. Mutação: `:540` e `:412` voltam a só olhar a raiz ⇒ caem `encerrar-acerto-com-plano-so-no-secundario` e `encerrar-lote-com-plano-so-no-secundario`.

Ficam de fora da T9: `loop.mjs` (`leiturasOutras` não muda; `carregarPlano` e os comandos são da T8), a ponte e o mod (limite declarado), `trilha.ts`, `painel.mjs`, `onboarding-herdar.mjs` e `harness-doctor.mjs` (limites abaixo).

## Limites declarados (para a T12 e a 2.9.2)

- Ponte e `loopAtivo` (critério de desistência): o mod não identifica a entrega do secundário sem o plano na raiz principal (2a).
- Eventos que a guarda e o cartão gravam no diário da sessão (`guarda.ts:426`, `:1370`, `:1446`, `:1500` e o `sessao.inicio` e `guarda.heartbeat` do cartão, `:843-844`): escritos, e medidos só no cartão. Um por um, quem o lê (busca por `tipo` em `gates/src`, `gates/scripts`, `gates/lib` e `mod`, fora teste e `dist`; lido, sem cena, salvo onde dito):
  - `sessao.inicio` **não é neutro** e sai desta lista: o de origem `clear` fecha o pouso sem mod (`fechouSemMod`, `pouso-pendente.ts:229-240`), `leiturasDepoisDoClear` (`:206-215`) descarta a leitura de contexto de antes do /clear, e `sessoesDeRetomada` (`:200`) conta os de origem diferente; `pouso.ts:688` (`conversa.decidida` posterior ao último início), `fila.ts:183`, `perguntas.ts:81-87`, o `mod/gabarito.mjs:476-480` (último início da sessão) e `painel.ts:159` leem o diário que o CLI, a ponte e o painel lhes dão, o da raiz principal (lido). O efeito sobre o pouso foi medido pelo revisor da r2 (cenas 1, 2b e 4). Vai ao diário da raiz principal na T13, item 9, com cena e mutação.
  - `guarda.heartbeat`: o único leitor é o doctor (`harness-doctor.mjs:1403-1413`), que o confere na árvore da sessão pelo marcador. Fica na árvore da sessão: o marcador (`gravarMarcador`) guarda o caminho do diário relativo à raiz da sessão, e trocá-lo exige mudar o marcador e o doctor juntos (2.9.2).
  - `pergunta.dono` (`guarda.ts:1446`): o único leitor é `marcaDeProgresso` (`pouso.ts:254`), que a ignora de propósito (registro, nunca progresso). Neutro: não muda nada ficar em B.
  - `loop.pausa {negado}` (`guarda.ts:1378`): `painel.ts:1385` só conta `estado` `pausado` ou `retomado`, e `painel-texto.ts:425` devolve `null` para `{negado}`. Neutro: não muda nada ficar em B. (O `loop.pausa` de `pausado` e `retomado`, do `pausa-dono.mjs` e do mod, vai pela raiz do contexto ou da ponte, a principal: fora desta lista.)
  - `guarda.ask` e `guarda.deny` com `motivo: "excecao"` (`guarda.ts:435`): nenhum leitor fora o filtro de gravação em entrega publicada (`loop.mjs:170`). Neutro.
  Com a entrega já encerrada na raiz, `dirDeEvento` ainda grava esses eventos na pasta da entrega da sessão (a `entregaPublicada` da raiz da sessão dá `false`), não em `_sem-id`; com a raiz principal, a entrega encerrada é `publicada` e o `sessao.inicio` vai a `_sem-id` (lido; é o caminho da cena 1 de hoje).
- `harness-doctor.mjs`: `modDoLoop` diz "mod não carregado" na sessão do secundário, porque o custo do orquestrador está no diário da raiz principal e a prova lê o da árvore. É só diagnóstico. Fica para a 2.9.2, com o marcador.
- `painel.mjs`: o texto "N de M tasks integradas" da última atividade some na 2a (lido).
- `onboarding-herdar.mjs`: `herdarTasks` rodado de dentro de um secundário lê e grava na árvore da sessão (lido).
- Linux: nada foi rodado fora do macOS.

## Tamanho da T9: o corte

Os itens novos desta rodada (8 em `negaPergunta` e `registrarMarcaDoDono`, 9 e 10) são da T9 por assunto, mas numa task só são 10 arquivos de produto, com 4 dependências (T0b, T2, T3, T7). O revisor da r2 recomendou cortar (juízo, não medição) e o orquestrador decidiu o corte abaixo. Conferido contra o `plano.json` (lido):

| Task | Arquivos de produto | Deps | Por quê |
|---|---|---|---|
| T9 | `entrega.mjs`, `sombra.mjs`, `comando-dono.mjs`, `painel-medir.mjs`, `loop-vaga.mjs` | T0b, T2 | Raiz principal; nenhum desses 5 arquivos é de T3 (`guarda.ts`) nem de T7 (`db-template.mjs`, `harness-doctor.mjs`, `stop-loop.mjs`) |
| T13 | `stop-loop.mjs`, `relogio.mjs`, `guarda.ts` (e `dist/guarda.js`), `cartao-sessao.mjs`, `uso-subagent.mjs` | T0b, T2, T3, T7 | Raiz da sessão; `guarda.ts` é também da T3 e `stop-loop.mjs` da T7: a ordem vem das deps |

Fecha, sem arquivo comum: os 10 arquivos de produto se dividem 5 e 5 (o `dist/guarda.js` só na T13), e nenhum aparece em outra task além de T3 e T7, já nas deps da T13. Para a prova cada task precisa do seu teste e do seu JSON de mutações, que o plano hoje dá à T9 inteira: T9 fica com `leitores-plano-checkout.test.mjs` e `mutacoes/gm37-t9.json`; T13 ganha `leitores-sessao-checkout.test.mjs` e `mutacoes/gm37-t13.json` (nomes propostos, o orquestrador confirma na emenda). Cada teste monta as próprias cenas: um helper de montagem comum seria um arquivo comum. A emenda de escopo que já cobre `cartao-sessao.mjs` e `uso-subagent.mjs` passa a ser a da T13.

Onde cada cena da lista do plano ("Cenas da T9") cai:

| Cena do plano | Task |
|---|---|
| 1 `entrega.mjs decidir`, 2 `sombra.mjs perguntar`, 3 `encerrar` do dono, 4 `encerrar` sem checkout, 8 `painel-medir.mjs` e `loop-vaga.mjs` (2 testes) | T9 |
| 5 `relogio.mjs`, 6 `stop-loop.mjs`, 7 `entregaPublicada` na guarda | T13 |
| 9 (igual a hoje, entrega no principal) | uma por task, sobre os scripts de cada uma |

Onde cada item da lista fechada cai: itens 1, 2, 3, 6, 7 na T9; itens 4, 5, 8, 9, 10 na T13. As cenas novas ("Cenas e mutações"): item 3 (acerto e lote) e itens 6 e 7 na T9; item 8 (pergunta, marca e entrega encerrada), item 9 (leitura, gravação do `sessao.inicio` e o heartbeat que fica) e item 10 na T13. O bloco `[reduzida]` do plano (cenas 1 a 4) é a T9 sozinha; a forma inteira é T9 mais T13. O número da task (T13) e a emenda são do orquestrador: o plano hoje só vai até a T12.

## Critério de desistência

Critério: leitor que só funcione com mudança no mod ou na ponte, ou com evento novo no diário, sai da T9 e vira limite declarado e item da 2.9.2; 3 ou mais nessa situação ⇒ "reduzida".
- Cumpre o critério: a ponte (`pouso.ts:464-524`), com o `loopAtivo` do mod que consome o `dir` dela. Dado: cena 2a, `identificada: false`; cena 2c, plano da raiz. Conta 1 (2 se o `loopAtivo` contar à parte).
- Não cumpre: o Stop e o relógio (dado: o mod chama o relógio com o `cwd` da sessão, `mod/gabarito.mjs:277`, e nenhum evento novo entra: o diário é lido da raiz principal por arquivo); `guarda.ts` (incluindo `negaPergunta` e `registrarMarcaDoDono`), `entrega.mjs`, `sombra.mjs`, `comando-dono.mjs`, `painel-medir.mjs`, `loop-vaga.mjs`, `cartao-sessao.mjs` (leitura e a gravação do `sessao.inicio` na raiz principal: o evento já existe, só muda a pasta; sem mod, ponte nem evento novo) e `uso-subagent.mjs` (lidos e, onde houve cena, medidos: leem ou gravam arquivo por caminho de pasta, sem mod, ponte nem evento).
- Os limites do `harness-doctor.mjs`, do `painel.mjs` e do `onboarding-herdar.mjs` não são do critério: ficam de fora por não decidirem nada (diagnóstico, texto, comando único), não por exigirem mod, ponte ou evento.
- 1 ou 2 leitores no critério, menos que 3: forma inteira.

## Não medido

- `responder` e `aprovar`: lidos; não achei o estado que os faça rodar sem pergunta pendente nem spec aprovada.
- `painel-medir.mjs` e `loop-vaga.mjs`: só lidos (item 6 e 7 da lista, ambos leem o plano por `join(dir, 'plano.json')` na raiz principal). Não os cobre o teste de `decidir` nem o de `sombra` (não os importam): a cena 8 do plano tem 2 testes próprios e as mutações estão em "Cenas e mutações".
- `concluir`, `abrir`, `registro`, `mutacoes` e `integrar` no diário: lidos; o diário só foi medido no `veredito`.
- O mod gravar o `custo.medicao` do orquestrador pela ponte, no diário da raiz principal: lido (a ponte devolve o `dir` da raiz principal, medido na cena 2a); o mod real não rodou.
- Gravação do `registro` e do `abrir` num secundário: é o que a T8 muda; aqui só o que hoje fica gravado.
- Linux e a sessão real do `claude`: não rodados; macOS, git local.

forma da T9: inteira
