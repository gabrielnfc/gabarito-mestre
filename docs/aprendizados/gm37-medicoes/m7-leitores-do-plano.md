# M7: quem acha o plano e o diário de uma entrega que vive num checkout secundário

Pergunta: com o plano de uma entrega só na branch de um checkout secundário (a #112) e o diário na raiz principal, cada leitor acha o plano certo e o diário certo? Alimenta a forma da T9 da 2.9.1.

## Método

Sonda `node --test` escrita no TMPDIR, fora do checkout e fora do commit. Cada cena cria repositórios temporários novos (git real, `harness.config.json` commitado, `docs/spec.md` com `Versão: 9.9.9`) e roda a cópia do CLI em desenvolvimento por processo filho, com a sessão `S1` e o `cwd` no checkout secundário B (branch `enabler/GM-20-b`). Uma cena nova por comando: nenhum comando vê o efeito de outro. Todo comando de gravação (`abrir`, `registro`, `sombra perguntar`) rodou só em cópia temporária.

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

Leitura da tabela abaixo: `plano / diário`. `acha` = leu a fonte certa da cena; `não acha` = não leu nada (ou falhou por falta); `acha o errado` = leu outra fonte que não a certa. A cena que gravou a célula é a da coluna; célula marcada **(lido)** só foi lida no código, sem cena. `n/a` = a cena não se aplica (o leitor parte da branch da sessão, e a sessão da cena 3 está no principal em outra branch).

## Matriz comando x (plano, diário)

Leitores que partem da raiz principal (`raizPrincipal`, `--git-common-dir`): a regra é a mesma, o que muda é o plano.

| Comando | 1 | 2a | 2b | 2c | 3 | 4 |
|---|---|---|---|---|---|---|
| `proxima` | acha / acha | não acha / acha (lido) | acha / acha | acha o errado / acha | acha / acha | acha / acha |
| `abrir` | acha / acha (lido) | não acha / acha (lido) | acha / acha (lido) | acha o errado / acha (lido) | acha / acha (lido) | acha / acha (lido) |
| `concluir` | acha / acha (lido) | não acha / acha (lido) | acha / acha (lido) | acha o errado / acha (lido) | acha / acha (lido) | acha / acha (lido) |
| `veredito` | acha / acha | não acha / acha (lido) | acha / acha | acha o errado / acha (lido) | acha / acha | acha / acha (lido) |
| `integrar` | acha / acha | não acha / acha (lido) | acha / acha | acha o errado / acha (lido) | acha / acha | acha / acha (lido) |
| `registro` | acha / acha (lido) | não acha / acha (lido) | acha / acha (lido) | acha o errado / acha (lido) | acha / acha (lido) | acha / acha (lido) |
| `mutacoes` (CLI, pelo hook da guarda) | acha / acha (lido) | não acha / acha (lido) | acha / acha (lido) | acha o errado / acha (lido) | acha / acha (lido) | acha / acha (lido) |
| `decidir` (`entrega.mjs`) | acha / acha | não acha / acha (lido) | acha / acha | acha o errado / acha | acha / acha | acha / acha |
| `sombra perguntar` | acha / acha | não acha / acha (lido) | acha / acha | acha o errado / acha | acha / acha | acha / acha |
| `painel estado` | acha / acha | não acha / acha | acha / acha | acha o errado / acha | acha / acha | acha / acha |
| `responder` | acha / acha (lido) | não acha / acha (lido) | acha / acha (lido) | acha o errado / acha (lido) | acha / acha (lido) | acha / acha (lido) |
| `aprovar` (`checkoutDaEntrega`) | (lido) | (lido) | (lido) | (lido) | (lido) | (lido) |
| `encerrar` do dono | acha / acha | não acha (lido) / acha | acha (lido) / acha | acha o errado (lido) / acha | acha (lido) / acha | acha (lido) / acha |

Cena 4: a sonda pediu `TB2` (task do plano de B1), e a raiz, que é a certa, não a tem: `task_fora_do_plano` em `abrir`, `concluir`, `veredito`, `integrar`, `mutacoes` e `sombra perguntar`. É a regra funcionando (o plano da raiz foi lido), por isso vai como "acha".

Evidência por cena (todas gravadas, salvo o marcado):
- 2a: os 7 comandos de task terminam em `plano_ausente` (`proxima`, `abrir`, `concluir`, `veredito`, `integrar`, `registro`, `mutacoes`), e `decidir` e `sombra perguntar` também. O `registro` não grava nada em lugar nenhum. O `painel estado` vem com `id` vazio, 0 tasks e parada falsa `diario_invalido` (o diário tem T1, o plano não aparece).
- 2b: `proxima` devolve `despachar TR2` (sem T1: o diário da raiz foi lido). `abrir TR2` recusa `base_fora_da_entrega` depois de achar o plano. `registro` grava e commita no principal, nunca no secundário.
- 2c e 2c+d: os comandos de task recusam `TB2` com `task_fora_do_plano` (leram PR, não o PB mais recente); `proxima` devolve `despachar TR2`.
- `encerrar` do dono: nas 7 cenas a sonda chegou a `pr_nao_conferido` (o `gh` de teste sai com 1): passou por `entrega_inexistente` e `diario_invalido`, logo achou o diário da raiz em todas; o plano só pesa depois da prova do PR, que a sonda não fez, por isso o plano é (lido): `lerPlanoDaProva` e `lerTodosOsPlanos` leem `dirEntrega(raiz principal)` (`comando-dono.mjs:193`, `:370`, `:421`, `:540`).
- `responder`, `aprovar`, `registro` do `abrir` a `integrar` nos diários: (lido) no código; o plano vem de `carregarPlano(c)` com `c.dirEntrega` da raiz principal (`loop.mjs:626`). O `aprovar` usa `checkoutDaEntrega` (`loop.mjs:3616-3634`), que a T8 não muda.

### Leitores que partem da raiz da sessão

O Stop (`stop-loop.mjs`, `decidir`) e o relógio (`relogio.mjs`, `volta`) leem plano e diário em `<raiz do checkout da sessão>/.harness/entregas/<entrega>` (`stop-loop.mjs:553-555`, `relogio.mjs:198-200`). O mod roda o relógio com o `cwd` da sessão (`mod/gabarito.mjs:277`), então o conserto fica nos dois scripts.

| Leitor | 1 | 2a | 2b | 2c | 2c+d | 3 | 4 |
|---|---|---|---|---|---|---|---|
| Stop (plano / diário) | acha / acha | acha / não acha | não acha / não acha | acha / não acha | acha / acha o errado | n/a | acha o errado / não acha |
| Ação do Stop | `despache TR2` | `despache T1` | mudo | `despache T1` | `despache TB2` | n/a | `despache T1` |
| Ação do `proxima` na mesma cena | `despachar TR2` | `plano_ausente` | `despachar TR2` | `despachar TR2` | `despachar TR2` | `despachar TR2` | `despachar TR2` |
| Mesma ação? | sim | não | não | não | não | n/a | não |
| Relógio (plano / diário) | acha / acha | acha (lido) / não acha | não acha (lido) / não acha | acha (cena 2c+d) / não acha | acha / acha o errado | n/a | acha o errado (lido) / não acha |
| Relógio fala? | sim (`despachar TR2`) | não | não | não | sim (`despachar TB2`) | n/a | não |

O que a coluna diz:
- O diário do secundário está vazio (o real é o da raiz, com T1 em voo): o Stop manda despachar T1 de novo nas cenas 2a, 2c e 4, enquanto o `proxima` não a oferece. Com o plano só na raiz (2b), o Stop fica mudo, como hoje; trocando só o plano, passaria a falar do diário vazio.
- O relógio só chega a falar (grava a batida) quando o diário da sessão existe: cenas 1 e 2c+d. Nas outras ele cala em silêncio, e, pelo código, é o `lerEstrito` do diretório ausente que a faz calar (`relogio.mjs:200-202`, lido). Com a cópia velha do diário (2c+d) fala de `TB2`, task que o `proxima` não conhece.
- Raiz da sessão no Stop e no relógio: `leiturasOutras` (contenda `serial_com`) e `entregaPublicada` usam a mesma raiz (ver adiante).

## Núcleo e contenda

`guarda.ts` (`versaoAlvo` :247, `tasksDoPlano` :237 chamada por `entregaPublicada` :264, no :297) lê o plano e o diário da raiz que recebe. O Stop e o relógio passam a raiz da sessão; o CLI e o painel passam a principal. A sonda chamou as funções do `dist` com cada raiz, com um `entrega.encerrada` gravado só no diário da raiz principal.

| `guarda.ts` com a raiz | 1 | 2a | 2b | 2c | 3 | 4 |
|---|---|---|---|---|---|---|
| da sessão (Stop, relógio): `versaoAlvo` / `entregaPublicada` | acha / acha | acha / não acha | não acha / não acha | acha / não acha | acha / acha | acha o errado / não acha |
| principal (CLI, painel): `versaoAlvo` / `entregaPublicada` | acha / acha | não acha / acha | acha / acha | acha o errado / acha | acha / acha | acha / acha |

`entregaPublicada` com a raiz da sessão devolve `false` para uma entrega já encerrada, em 2a, 2b, 2c e 4 (a do principal devolve `true`): o Stop e o relógio tratam como em andamento uma entrega que o diário diz encerrada.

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

No 2a o mod não pousa nem reabre task, porque a entrega não se identifica sem o plano na raiz. Consertar exige mexer no código da ponte (e no `loopAtivo`, que consome o `dir` dela): por isso esse leitor sai da T9 (critério de desistência), vira limite declarado e item da 2.9.2.

## Fora da matriz, lidos

- `guarda.ts` decide `mutacoes` do implementador só pelo caminho da worktree de task (`worktreeDaTask` :873, `:940`): não lê plano nem diário. O que vale é a linha do CLI acima.
- `loop-vaga.mjs` `tasksDaVaga` (:634) lê plano e diário de `dirEntrega(reg.raiz, entrega)` e, com diário e sem plano, lança `diario_ilegivel`: a vaga não fecha. (lido)
- `painel-medir.mjs` `planoDaEntrega` (:42; a leitura do `plano.json` no `medir`, :331): lê o `plano.json` do `dir` do contexto da raiz principal; sem ele, a trilha fica sem plano. (lido)
- `guarda.ts` grava os eventos que a própria guarda decide no diário da raiz da sessão (`dirDeEvento(raiz...)`, :426, :1370, :1446, :1500): escrita, não medida aqui. (lido)

## Os arquivos que a T9 muda (lista fechada)

Medidos ou lidos, nenhum depende do mod, da ponte ou de evento novo:
1. `gates/scripts/entrega.mjs` (`carregarPlano` :125, `conferirRegistro` :249)
2. `gates/scripts/sombra.mjs` (`carregarPlano` :99)
3. `gates/scripts/comando-dono.mjs` (`lerPlanoDaProva` :193, `lerTodosOsPlanos` :370, `encerrarComProva` :403, `encerrar` :540)
4. `gates/scripts/relogio.mjs` (`lerPlano` :181, `volta` :198-202)
5. `gates/scripts/stop-loop.mjs` (`decidir` :553-555 e os 3 `leiturasOutras` :722, :734, :967, que passam a raiz principal; o diário vem da raiz principal e, sem a entrega lá, do checkout da sessão)
6. `gates/scripts/painel-medir.mjs` (`planoDaEntrega` :42 e o `medir` :331)
7. `gates/scripts/loop-vaga.mjs` (`tasksDaVaga` :634)
8. `gates/src/guarda.ts` (`tasksDoPlano` :237, `versaoAlvo` :247, `entregaPublicada` :264; e o `dist/guarda.js` que sai do build)

Ficam de fora da T9: `loop.mjs` (`leiturasOutras` não muda; `carregarPlano` e os comandos são da T8), a ponte e o mod (limite declarado), `trilha.ts`.

## Critério de desistência

Critério: leitor que só funcione com mudança no mod ou na ponte, ou com evento novo no diário, sai da T9 e vira limite declarado e item da 2.9.2; 3 ou mais nessa situação ⇒ "reduzida".
- Cumpre o critério: a ponte (`pouso.ts:464-524`), com o `loopAtivo` do mod que consome o `dir` dela. Dado: cena 2a, `identificada: false`; cena 2c, plano da raiz. Conta 1 (2 se o `loopAtivo` contar à parte).
- Não cumpre: o Stop e o relógio (dado: o mod chama o relógio com o `cwd` da sessão, `mod/gabarito.mjs:277`, e nenhum evento novo entra: o diário é lido da raiz principal por arquivo); `guarda.ts`, `entrega.mjs`, `sombra.mjs`, `comando-dono.mjs`, `painel-medir.mjs` e `loop-vaga.mjs` (lidos e, onde houve cena, medidos: leem arquivo por caminho de pasta, sem mod, ponte nem evento).
- 1 ou 2 leitores no critério, menos que 3: forma inteira.

## Não medido

- `responder` e `aprovar`: lidos; não achei o estado que os faça rodar sem pergunta pendente nem spec aprovada.
- `encerrar` do dono: o plano só foi lido; a prova do PR (`gh`, `git`) não foi montada.
- `painel-medir.mjs` e `loop-vaga.mjs`: lidos.
- Linux e a sessão real do `claude`: não rodados; macOS, git local.
- Gravação do `registro` e do `abrir` num secundário: é o que a T8 muda; aqui só o que hoje fica gravado.

forma da T9: inteira
