# GM-37 Duas entregas no mesmo clone e gate que não se engana: plano de implementação (r5)

PBI: GM-37 (Enabler) · Versão 2.9.1 · Base: 2.9.0 publicada (GM-28), `4a1a2cef` na `main` · Plano executável: `.harness/entregas/GM-37/plano.json` · Decisão do dono: `docs/superpowers/specs/2026-12-28-gm37-decisoes-dono.md` (D-G63).

(a) verificado no código de hoje ou por medição. (b) suposto. (l) só lido, sem rodar. (r) rodado pelo revisor do plano numa cópia, não por mim. Linhas lidas no checkout em `a2b7f924`, mesma árvore da base (a: `git diff --quiet`, rc 0); caminhos relativos a `plugins/gabarito-mestre/`.

**Objetivo:** duas entregas andam no mesmo clone sem mover worktree à mão nem abrir outro clone; dois gates nunca tiram a marca um do outro; e a integração para de cair por testes conhecidos e, quando cair, diz por quê.

**Spec:** `docs/superpowers/specs/2026-12-15-gm26-regencia-design.md` (REQ-PAR-1 em `:376-380`, REQ-GAT-1 em `:267-270`, REQ-GAT-5 em `:286-290`). Decisão do dono: D-G59.

## O que mudou da r3 para a r4

A rodada 2 do review reprovou a r3 só por texto do contrato (0 BLOCKER, 3 MAJOR, 9 MINOR), sem task nova: `review-plano-291-r2.md`. Os 12 foram conferidos no código e aceitos; a resposta, achado por achado, está em `resposta-review-291-r2.md`. Depois deles ataquei o contrato eu mesmo (seção "Ataque ao contrato") e achei mais 2 regressões, corrigidas aqui.

| Achado | Mudança |
|---|---|
| N1: a worktree antiga só era achada na branch da task, e 5 testes cairiam | Recusa só quando a branch é de task de **outra** entrega. HEAD solto, rebase parado e outra branch são achados, e quem chama diz a causa, como hoje. Os 5 testes entram no `teste_afetado` da T5 |
| N2: 1 secundário lia sempre de lá | Sem `plano.json` no secundário, lê o da raiz. Com os dois e diferentes, vale a regra que o painel já usa (D-G13): o de commit mais recente |
| N3: `fechar` recusaria sem checkout | `fechar` nunca recusa por checkout. Cena `fechar-entrega-sem-checkout` |
| Caminho crítico | A T9 depende só de T0b, T2, T3 e T7: 5 passos |
| MINOR 1 a 9 | Cena 7 e mutação T9g da T9 refeitas; a guarda acha o checkout por leitura de arquivo; `trilha.ts` saiu dos leitores; o sha da spec do `registro` não muda; cada comando mantém o código de recusa de hoje; o `loop.mjs` e o Stop trocam o ponteiro pelo caminho que existe; a costura com a guarda fica no teste da T6; lista de worktrees lida 1 vez por processo; o 3º retorno da T1 provado por comportamento |
| Ataque próprio 1: `registro` recusaria sem checkout, e hoje grava e commita | `registro` nunca recusa por checkout; fora da entrega avisa em que branch commitou |
| Ataque próprio 2: a guarda negaria worktree antiga de task com id de forma de entrega | Pasta de entrega e worktree antiga se distinguem pelo registro no git, não pela forma do nome |

A r3 e a r2 seguem na pasta. O que cada uma mudou está nelas e nas duas respostas.

## Duas versões

| Versão | O que o dono ganha | Tasks |
|---|---|---|
| **2.9.1** (esta) | Duas entregas no mesmo clone (#78 e #108; deve fechar a #112, que só se prova com a sessão real do "Medir durante", item 5). Um gate não tira mais a marca do outro. A integração deixa de cair pelos testes cuja causa for medida, e o gate vermelho passa a dizer a mensagem do teste | 12, mais 2 medições |
| **2.9.2** (a planejar, com as medições desta) | Plano corrigido por comando (REQ-PLN-1: #93, #104, #115) e o resto da #154; motivo do congelamento (REQ-PLN-2, #109); pergunta da guarda visível (REQ-GRD-2, #111); plano largo (#137); `replanejar` (#135); agente retomado (REQ-DNO-3, #103); a regra do teste alheio, se a medição a sustentar; o Stop com espera declarada | estimativa (b): 10 a 12 |

São 17 tasks e 2 medições depois do replano de 2026-12-29 (seção no fim). Antes eram 13, 1 acima do teto do brief: a M7 achou 10 leitores e a T9 se dividiu em T9 e T13, sem arquivo comum (emenda 2). A folga está nas formas reduzidas (T9 e T11) e na regra de dividir a T6. Se a medição "relógio depois da cota" da GM-28 pedir correção, ela não cabe aqui e abre a 2.9.2.

A linha "Para a 2.9.1" do CHANGELOG [2.9.0] é promessa pública. Dela, a 2.9.1 cumpre o REQ-PAR-1 e roda as medições S-A e S8. O resto muda de versão: é a única pergunta ao dono.

## Contrato: onde se lê e onde se escreve

"Checkout da entrega" = checkout cuja branch carrega o id da entrega, sem contar as de task (`wt/…`). Na T2: `checkoutParaLer` e `dirDoPlano`, que nunca lançam, e `checkoutParaEscrever`, que devolve a recusa para `abrir` e `integrar`.

| # | Situação | Plano que se lê | `abrir`, `integrar` | `fechar`, `registro` | Teste que prova |
|---|---|---|---|---|---|
| 1 | O principal carrega a entrega, com ou sem outro checkout dela | Raiz, como hoje | No principal, como hoje | No principal, como hoje | T2 `principal-ganha`; T8 `entrega-no-principal-igual` |
| 2a | Só 1 secundário carrega; `plano.json` só nele | O do secundário | No secundário | No secundário | T8 `issue-78`, `issue-112`, `registro-de-b-commita-em-b` |
| 2b | Só 1 secundário carrega; `plano.json` só na raiz | O da raiz, sem aviso | No secundário | No secundário | T2 `plano-so-na-raiz-com-secundario`; T8 `proxima-com-plano-so-na-raiz` |
| 2c | Só 1 secundário carrega; `plano.json` nos dois, diferentes | O de commit mais recente (D-G13); empate ou sem data, o da raiz | No secundário | No secundário | T2 `plano-nos-dois-vale-o-mais-recente` |
| 3 | Nenhum checkout carrega (mesclada, branch apagada, principal em outra branch) | Raiz, como hoje, sem aviso | Recusam com o código de hoje e o comando na mensagem | Na raiz, como hoje; o `registro` avisa a branch, e com o principal na branch de outra entrega ou em HEAD solto não commita (nem grava, se B já o tem commitado) | T2 `dirDoPlano-sem-checkout`; T8 `sem-checkout-le-e-nao-abre`, `fechar-entrega-sem-checkout`, `registro-sem-checkout-igual`; T9 `encerrar-sem-checkout-igual` |
| 4 | 2 ou mais secundários carregam, e o principal não | Raiz, com aviso | Recusam com o código de hoje e a lista na mensagem | Na raiz, como hoje, com aviso; o `registro`, como na linha 3 | T2 `dirDoPlano-dois-secundarios`; T8 `fechar-entrega-sem-checkout` (2º caso) |

- **Códigos de recusa: os de hoje.** `abrir`: `base_fora_da_entrega`; `integrar`: `base_divergente` (`integrar-principal-em-outra-base-recusa`, `loop-cli-2.test.mjs:143`). Com o principal em HEAD solto e sem um secundário único, os dois dão `principal_sem_branch`, como na 2.9.0 (`loop-cli.test.mjs:159`). Git que não responde: o código de hoje onde já há um (`integrar` `excecao`, `abrir` repetido `branch_existe`); senão `git_indisponivel`, nada criado nem integrado. Nenhum código novo.
- **Quem nunca recusa por checkout:** todo comando que só lê, o `contexto` (`loop.mjs:605-621`; mutação T8e), o `fechar` (mutação T8g) e o `registro` (mutação T15b). O `registro` tem 2 saídas sem commit, que não são recusa por checkout: principal na branch de outra entrega ou em HEAD solto ⇒ grava na raiz e responde `registro_nao_commitado` (com `registro.md` já commitado em B, ou rastreado na raiz, não grava: `registro_nao_gravado`); git sem resposta ⇒ `registro_nao_gravado`, nada gravado.
- **Sempre na raiz principal:** diário, worktrees de task e estado.
- **O sha da spec no `registro` não muda:** já vem do checkout da sessão (`loop.mjs:2862-2863`, preso por `loop-cli-4.test.mjs:858`).
- **Worktree de task.** No caminho novo `<entrega>/<task>`: achada se registrada no git, com qualquer branch. No antigo `<task>`: achada se registrada, salvo na branch de task de outra entrega (`wt/<outra>-<task>`). HEAD solto, rebase parado e outra branch são achados (T2 `antiga-de-head-solto-e-achada`; T5 `head-solto-diz-a-causa`). Pasta de entrega e worktree antiga se distinguem pelo registro, não pela forma do nome.
- **A guarda** não usa essas funções (só importa de `src/` e não abre processo do git por chamada): acha o checkout por leitura de arquivo e lê o plano de lá só quando a raiz não tem `plano.json`. Na linha 2c ela lê o da raiz, como hoje: limite declarado. Exceção, emenda 11: `entregaPublicada` olha também, por arquivo, o plano dos outros checkouts registrados; task aberta em qualquer um, ou plano inválido fora da raiz ⇒ falso. Inválido na raiz segue como lista vazia (DT1 da GM-21).
- O `checkoutDaEntrega` de hoje (`loop.mjs:3616-3634`), do `aprovar`, fica como está.

## Ataque ao contrato: o que hoje funciona segue funcionando?

Para cada comando, o que ele faz hoje em cada linha da tabela e o que faz com a r4. "Hoje" vem da leitura do código, salvo (r), rodado pelo revisor. "=" é igual a hoje.

| Comando | 1 | 2a | 2b | 2c | 3 | 4 |
|---|---|---|---|---|---|---|
| `proxima`, `responder`, `liberar`, emenda, `anotar`, espera, `aprovar` (leitura por `carregarPlano`) | funciona; = | `plano_ausente`; passa a funcionar | funciona (r); = | lê a raiz; lê o mais recente | funciona; = | funciona; =, com aviso |
| `abrir` | funciona; = | `base_fora_da_entrega`; passa a funcionar | idem | idem | recusa; = | recusa; =, com a lista |
| `concluir`, `veredito`, `mutacoes`, `mutar`, `recibo` (acham a worktree; não olham a branch do principal) | funciona; = | funciona se o plano é achado; passa a funcionar | funciona; = | funciona; plano mais recente | funciona; = | funciona; = |
| `integrar` | funciona; = | `base_divergente`; passa a funcionar | idem | idem | recusa; = | recusa; = |
| `fechar` | funciona; = | funciona (r); =, e o `branch -d` passa a rodar no secundário | idem | idem | funciona (r); = | funciona; = |
| `registro` | commita no principal; = | commita no principal, na branch de outra entrega; passa a commitar no secundário | idem | idem | commita no principal; =, com aviso; não commita se a branch é de outra entrega ou HEAD solto | idem |
| `decidir` (plano e `registro.md`) | funciona; = | `plano_ausente`; passa a funcionar | funciona com o registro no principal; passa a conferir o registro no secundário | idem | funciona; = | funciona; = |
| `sombra`, relógio, Stop, medição do painel, vaga | funciona; = | não acham o plano; passam a achar (T9) | funciona; = | leem a raiz; leem o mais recente | funciona; = | funciona; = |
| `encerrar` do dono (T9) | funciona; = | não acha o plano; passa a achar | funciona; = | lê a raiz; = (limite, emenda 6) | funciona; = | funciona; = |
| Guarda (`entregaPublicada`) | funciona; = | sem plano, pode dar a entrega por publicada; passa a ler o do secundário (T13) | funciona; = | lê a raiz (limite); plano aberto ou inválido no secundário impede o `publicada` (emenda 11) | funciona; = | funciona; = |
| Worktree antiga em HEAD solto ou rebase parado | `head_solto`, `head_divergente`; = | = | = | = | = | = |
| Worktree antiga de task com id de forma de entrega | funciona; = | = | = | = | = | = |

O que o ataque achou e a r3 tinha errado:
1. **`registro` nas linhas 3 e 4.** Hoje grava e commita em qualquer situação. A r3 o punha entre os que recusam. Corrigido: nunca recusa; fora da entrega avisa a branch.
2. **Task com id de forma de entrega.** O id de task aceita `GM-9` (`loop.mjs:127`). A r3 negava na guarda todo caminho antigo com essa forma, e a pasta da entrega nova teria o mesmo nome. Corrigido: decide o registro no git; se a pasta da entrega já é worktree antiga, o `abrir` recusa `worktree_existe` dizendo qual fechar.

Mudança de comportamento que fica, de propósito: na linha 2c o plano lido pode passar da raiz ao secundário, quando o do secundário é mais recente. É a regra do painel e o que a spec pede (a guarda e o encerrar do dono ficam com o da raiz, emenda 6); vai em "Para quem já usa".

Uma transição que só existe dentro da entrega: entre a T9 e a T8, o `decidir` de uma entrega num secundário procura o `registro.md` lá, e o `registro` ainda commita no principal. Nenhum teste de hoje passa por aí (a entrega num secundário não abre task antes da T8), e a costura é a `fumaca-gm37-duas-entregas`, na T12.

O que não ataquei: o painel e o `onboarding-herdar`, que não mudam; e `leiturasOutras` (`loop.mjs:1921`), que só li de nome e está na M7.

## Leitores: lista única

Busca refeita por mim: `node .claude-tmp/gm37/leitores.mjs`, da raiz do repositório. Ele varre `gates/scripts`, `gates/lib`, `gates/src`, `mod`, `hooks`, `scripts`, `skills`, `agents`, `commands` e `reference`, fora `test`, `dist` e `node_modules`, pelas expressões `harness/worktrees|'worktrees'` (caminho) e `carregarPlano\(|plano\.json` (plano), sem linha de comentário, e imprime arquivo, linha e a função que a contém. Resultado: 18 linhas de caminho em 8 arquivos; 112 de plano. A função é a declaração mais próxima acima da linha: conferir no brief.

### Caminho da worktree

| Arquivo | Função | Linha | Task dona |
|---|---|---|---|
| `gates/src/guarda.ts` | `raizesDeAnel` | 523, 526, 531 | T3 |
| `gates/src/guarda.ts` | `worktreeDaTask` | 876 | T3 |
| `gates/src/guarda.ts` | `reciboDaPropriaWorktree` | 890 | T3 |
| `gates/src/aneis.ts` | (usa a lista de isentas; sem literal do caminho) | 461-463 | T4, só teste |
| `gates/src/loop.ts` | `relativoARaiz` (corte dos achados) | 716-722 | T4 |
| `gates/src/painel-equipe.ts` | `rotuloDoShell` | 290 | T4 |
| `gates/scripts/loop.mjs` | `achadosDoCiclo`, `progressoDaTask`; `worktreeViva`, `jaAberta`, `fechar` por `caminhoWt` | 3228, 3229, 3348; 854, 926, 1171 | T5 |
| `gates/scripts/loop-mutacoes.mjs` | `mutar`, `conferirOutraTask`, `mutacoes` | 235, 365, 396 | T5 |
| `gates/scripts/db-template.mjs` | `bancosVivos` | 292 | T7 |
| `gates/scripts/harness-doctor.mjs` | lista de checagens | 1242 | T7 |
| `gates/scripts/stop-loop.mjs` | `saidaParaAcao` (texto de reserva) | 134 | T7 |
| `gates/scripts/loop.mjs` | `caminhoWt`, `abrir` | 840, 1061 | T6 |
| `gates/src/loop.ts` | `proximaAcao` (ponteiro do `continuar`) | 590 | T6 |

Nenhuma linha em `mod`, `hooks`, skills, agents ou reference. `loop-dono.mjs:172` é comentário.

### Plano da entrega

| Arquivo | Função | Linha | Task dona |
|---|---|---|---|
| `gates/scripts/loop.mjs` | `carregarPlano` | 626-633 | T8: passa a `dirDoPlano` |
| `gates/scripts/loop.mjs` | 13 funções que chamam `carregarPlano(c)` (emenda, anotar, executar, liberar, aprovar, integrar) | 820 a 3656 | T8, sem mudar: cobertas pelo `carregarPlano` |
| `gates/scripts/loop.mjs` | `entregaTerminada` (contexto montado à mão) | 3600 | T8, sem mudar; 1 cena |
| `gates/scripts/responder.mjs` | `lerPlano` (contexto montado à mão) | 144 | T8, sem mudar; 1 cena |
| `gates/scripts/loop-dono.mjs`, `loop-espera.mjs`, `loop-veredito.mjs`, `loop-mutacoes.mjs` | recebem `deps.carregarPlano` | 211; 148, 174; 118; 215, 377 | T8, sem mudar |
| `gates/scripts/painel.mjs` | `estadoDoPainel` (usa `carregarPlano`) | 1130 | T8, sem mudar |
| `gates/scripts/loop-aprendizado.mjs` | `registro`, `commitarRegistro` (grava e commita em `c.raiz`) | 268, 278, 300-313 | T15 |
| `gates/scripts/harness-doctor.mjs` | `lerArvoreDeAprendizados` | 364 | T7 (dona do arquivo) |
| `gates/scripts/entrega.mjs` | `carregarPlano` próprio; `conferirRegistro` | 125-126; 249-262 | T9 |
| `gates/scripts/sombra.mjs` | `carregarPlano` próprio | 99-100 | T9 |
| `gates/scripts/comando-dono.mjs` | `lerPlanoDaProva`, `encerrarComProva` | 194; 369-424 | T9 |
| `gates/scripts/relogio.mjs` | `lerPlano` | 183 | T13 |
| `gates/scripts/stop-loop.mjs` | `decidir` | 556 | T13 |
| `gates/scripts/painel-medir.mjs` | `planoDaEntrega`, `medir` | 44, 331 | T9 [inteira] |
| `gates/scripts/loop-vaga.mjs` | `tasksDaVaga` | 639 | T9 [inteira] |
| `gates/scripts/loop.mjs` | `leiturasOutras` (diários das outras entregas, para a contenda; não lê plano) | 1921 | Não muda: o diário fica na raiz principal |
| `gates/src/guarda.ts` | `versaoAlvo`; `tasksDoPlano`, usada por `entregaPublicada` | 247; 239, 297 | T13, por leitura de arquivo, sem a função da T2 |
| `gates/src/trilha.ts` | `trilhaDe` | 430 | Não é leitor: recebe o plano pronto em `fatos.plano` |
| `gates/src/pouso.ts` | código da ponte do mod | 464-524 | Fora: limite declarado (T12); 2.9.2 se a M7 mostrar defeito |
| `mod/gabarito.mjs` | `loopAtivo` | 398 | Fora, idem |
| `gates/scripts/painel.mjs` | `legadoDoCard`, `lerArvoreDoProjeto`, `datarPlanosDivergentes`, `estadoEmPalavras` | 577, 609-613, 643, 884 | Fora: já percorre as árvores (l); a M7 confere |
| `gates/scripts/onboarding-herdar.mjs` | `detectar`, `tasksDoPlano`, `herdarTasks` | 116, 278, 325 | Fora: lê as árvores na instalação (l); a M7 confere |
| `gates/scripts/plano-executavel.mjs`, `bench-painel.mjs`; `guarda.ts:249`, `:1313`, `:1327` | texto de mensagem, bancada, ou nome do arquivo em regra de escrita | | Fora: não leem o plano de uma entrega |

A r2 dizia "9 scripts e o mod". O certo: 8 scripts com leitura própria, mais `harness-doctor.mjs`, mais 2 no núcleo (`guarda.ts` e a ponte em `pouso.ts`) e o mod.

## Tasks

Descrição, aceites e mutações estão no `plano-291-r4.json`.

| Task | O quê | Deps | Requisito |
|---|---|---|---|
| T0b | Medição M7: quem acha o plano, nas 3 situações do contrato | | REQ-PAR-1 |
| T0c | Medição M8: as 3 quedas por teste alheio, reproduzidas | | REQ-GAT-5 |
| T1 | Marca morta tomada de forma atômica | | REQ-GAT-1 |
| T2 | Módulo novo: checkout, caminho e plano da entrega | | REQ-PAR-1 |
| T3 | Guarda: worktree por entrega | | REQ-PAR-1 |
| T4 | Núcleo aceita os dois caminhos | | REQ-PAR-1 |
| T5 | CLI acha os dois caminhos | T1, T2 | REQ-PAR-1 |
| T14 | Testes acham a worktree pelo disco (só teste) | T5 | REQ-PAR-1 |
| T6 | `abrir` cria no caminho da entrega (#108) | T3, T4, T5, T7, T9, T14 | REQ-PAR-1 |
| T7 | Banco, doctor e Stop: dois caminhos | T2 | REQ-PAR-1 |
| T15 | `registro` commita só na própria entrega | T2 | REQ-PAR-1 |
| T8 | Base pelo checkout da entrega (#78, #112) | T6, T15 | REQ-PAR-1 |
| T9 | Leitores que partem da raiz principal: `entrega`, `sombra`, `comando-dono`, `painel-medir`, `loop-vaga` | T0b, T2 | REQ-PAR-1 |
| T10 | O gate guarda a mensagem do teste que caiu | T1 | REQ-GAT-6 (novo, na emenda) |
| T11 | Checagem rápida: relógio do teto e sinais | T1 | REQ-GAT-5 |
| T16 | Testes que caíam por espera curta (só teste) | T1, T9 | REQ-GAT-5 |
| T17 | Fumaça das duas entregas (só teste) | T1, T8, T9, T13, T15 | REQ-PAR-1, REQ-GAT-1 |
| T12 | Versão 2.9.1 e textos públicos | todas | todos |
| T13 | Leitores que partem da raiz da sessão: `stop-loop`, `relogio`, `guarda`, `cartao-sessao`, `uso-subagent` | T0b, T2, T3, T7 | REQ-PAR-1 |

**Como a mudança de caminho fica verde em cada passo.** Primeiro todo leitor aprende os dois caminhos (T3, T4, T5, T7), com o `abrir` ainda criando no antigo: nenhuma fixture muda e nenhum teste de fora cai. Só então a T6 troca o que o `abrir` cria e o ponteiro do `continuar`, e é a única que mexe em fixture. O que derrubava teste fora da task (M2 e M3 do review) está na task que muda o comportamento.

**Por que cada dependência existe.** T5, T6 e T8 dividem `loop.mjs`: é a única fila. A T5 usa o módulo da T2 e divide `loop-mutacoes.mjs` com a T1. A T6 só troca o caminho depois que todos os leitores o acham (T3, T4, T5, T7) e divide `loop.ts` com a T4. A T9 divide `stop-loop.mjs` com a T7 e `guarda.ts` com a T3, usa as funções da T2 e espera a M7. Ela não espera a T8: as duas não têm arquivo comum (conferido pelo validador), as cenas dela montam o checkout secundário, o plano e o `registro.md` commitado com git, e com a entrega no principal nada muda. A T10 divide `gate-task.mjs` com a T1. A T11 espera a M8.

Depois da emenda 2, o que se diz aí da T9 sobre T3 e T7 vale para a T13; a T9 espera só T0b e T2.

Depois da emenda 4, a T6 espera também a T9: as duas editam `sombra.mjs`, e a pergunta de liberação passa a ler achados e progresso na worktree da entrega.

## Ondas

| Onda | Tasks |
|---|---|
| 0 | T0b, T0c (medições) · T1, T2, T3, T4 |
| 1 | T5, T7, T10, T11, T15 |
| 1 ou 2 | T9 (depois de T0b e T2) |
| 2 | T13, T14, T16 |
| 3 | T6 |
| 4 | T8 |
| 5 | T17 |
| 6 | T12 · **publica a 2.9.1** |

- **Caminho crítico:** T1 ⇒ T5 ⇒ T14 ⇒ T6 ⇒ T8 ⇒ T17 ⇒ T12, 7 passos; com T1 e T5 integradas, faltam 5. A T9 corre ao lado da T5 e integra antes da T6 (emenda 4).
- A M7 é lida na onda 2, pela T9: roda na onda 0. A M8 precisa da máquina sem agente em teste (P5): roda antes da onda 0.
- Largura máxima 6 na onda 0, com 2 medições; 4 agentes em teste ao mesmo tempo, nas ondas 0 e 1.
- A T1 é a primeira a integrar: é o defeito real. T5 e T10 abrem por P3 sobre o commit dela.
- T6 abre por P3 sobre a T5; T8 sobre a T6. Integram encadeadas quando aprovadas.
- **Ensaio da árvore junta antes da 1ª integração** (lição de 28/12): com commit em T1, T2, T3 e T4, o orquestrador junta as 4 numa branch descartável e roda gates, hooks e mod-e-texto 1 vez. Repete antes de integrar a T6 (com T5 e T7) e antes da T12.
- Integrações uma por vez, com a máquina quieta. Teto do integrar pela conta: nº de mutações × tempo do teste curto + 15 min.

## Cenas

### Cenas da T1

Processos reais, em `restauro-marca-atomica.test.mjs`. O filho segura numa chamada de `fs` escolhida pela cena, por um módulo de `node --import`, sem gancho no produto. Os números "hoje" são da medição.

| Cena | Estado | Resultado | Hoje |
|---|---|---|---|
| 1 | B segura antes de apagar a marca morta; A chega depois | 1 mede, 1 `recurso_em_uso`; a marca lida no fim é de quem mediu | cai 10 de 10 |
| 2 | A e B seguram no mesmo ponto, juntos | O mesmo; nenhum cai com `ENOENT` | 4 juntos e 6 `ENOENT` em 10 |
| 3 | A já mede; B segura depois do restauro e antes de criar a trava; C chega | B e C recebem `recurso_em_uso`; a marca de A fica igual em bytes | a mutação T1f (renomeia e devolve) cai aqui |
| 4 | Quem tem a trava morre (`SIGKILL`); A e C chegam juntos | 1 mede, 1 recusa; a trava que sobra não atrapalha o gate seguinte | sem trava hoje |
| 5 | `recurso limpar` com a trava de outro processo vivo | `recurso_em_uso`; nenhum `recurso.limpo` no diário | hoje grava o evento antes de tirar a marca (`loop-recurso.mjs:57-58`) |
| 6 | Um gate só, marca morta | Restaura, tira e mede, como hoje | igual |
| 7 | `retirarMarca` chamada direto, com a trava de outro processo vivo | O retorno não é `true`, traz o pid, e a marca fica igual em bytes | provado por comportamento; nenhum teste casa texto de código |

Fora da T1, declarado: o restauro do gate lento ainda pode rodar enquanto o outro mede (REQ-PAR-2). A trava protege a retirada da marca, não o comando de restauro.

### Cenas da T3

Em `guarda-worktree-entrega.test.mjs`, pelo `dist/guarda.js`.

| Cena | Estado | Resultado |
|---|---|---|
| 1 | `A-1/T1` e `B-2/T1` registradas (no git: `T1` e `T11`) | As duas isentas, cada uma pelo ponteiro `gitdir`; `Write` do implementador passa nas duas |
| 2 | Pasta `A-1` sozinha, sem worktree dentro | Não é isenta |
| 3 | `A-1/T1` existe no disco, sem registro no git | Não é isenta |
| 4 | Worktree antiga `.harness/worktrees/T1` registrada | Isenta, como hoje |
| 5 | Pasta `GM-1` sem registro no git; worktree antiga registrada de uma task de id `GM-9` (2 testes) | A 1ª não vale como worktree; a 2ª segue isenta e aceita `mutacoes`, como hoje (trava 1, pelo registro; teste pelo dist real) |
| 6 | `mutacoes T1 --entrega GM-1` com o cwd em `GM-2/T1` | Nega: a entrega do caminho não é a do comando (trava 2, só `mutacoes` e `recibo`; teste pelo dist real) |
| 7 | `recibo --de` de dentro de `GM-1/T1`, com o arquivo sob `GM-1/T1`; sob `GM-2/T1`; por link que sai da raiz (3 testes) | Passa; nega; nega |
| 8 | `CLAUDE_PROJECT_DIR` num checkout secundário, worktree da task sob o principal | Isenta; `mutacoes` e `recibo --de` passam |
| 9 | O mesmo, com pasta sob o principal sem registro | Não é isenta |

### Cenas da T5

Pelo CLI real, em `loop-dois-caminhos.test.mjs`. A worktree nova é posta à mão (`git worktree add`), porque o `abrir` ainda cria no antigo.

| Cena | Estado | Resultado |
|---|---|---|
| 1 | Worktree em `GM-1/T1`, branch `wt/GM-1-T1` | `concluir`, `veredito` e `fechar` a acham |
| 2 | REPROVADO com achados em `GM-1/T1/.tmp-gabarito` | O veredito registra; os achados voltam depois de limpar a conversa |
| 3 | De dentro de `GM-1/T1`: `mutacoes T1`; `mutacoes T2` (2 testes) | Passa; `outra_task` |
| 4 | De dentro de `GM-2/T1`: `mutacoes T1 --entrega GM-1` | `outra_entrega`; worktree e diário de GM-1 iguais em bytes |
| 5 | `mutar` com a task em `GM-1/T1` | O espelho é montado a partir de `GM-1/T1` |
| 6 | Pasta `GM-1/T1` no disco sem registro no git | `worktree_ausente`, com a causa de hoje |
| 7 | Tudo no caminho antigo | Igual a hoje, sem mudar fixture |
| 7b | Worktree antiga em HEAD solto; em outra branch; com commit fora do gate (os 5 testes de `loop-cli-2.test.mjs` e `loop-fila.test.mjs`) | `head_solto` ou `head_divergente`, como hoje; nunca `worktree_ausente` |
| 7c | Worktree antiga na branch `wt/<outra entrega>-T1` | Não é a desta entrega: `worktree_ausente` |
| 8 | Comando rodado de uma worktree já fechada (cwd apagado) | Diz que a pasta não existe; não manda rodar comando |

### Cenas da T6

Pelo `loop.mjs` real, em `loop-caminho-entrega.test.mjs`.

| Cena | Estado | Resultado |
|---|---|---|
| 1 (`issue-108`) | Entrega parada com T0 aberta no caminho antigo; entrega nova | `abrir T0` da nova passa; cada uma na sua pasta |
| 2 | Worktree antiga aberta antes da atualização | Conclui, recebe veredito, integra e fecha |
| 3 | Pasta `gm-1` ao lado de `GM-1` (posta à mão: por comando o estado não se alcança); `<E>/t1` ao abrir `T1` | `worktree_existe`, como hoje com a task |
| 4 | `abrir T1` duas vezes na mesma entrega | `ja_aberta`, no caminho novo |
| 5 | `proxima` de task em implementação, aberta no caminho novo; no antigo (2 testes) | O ponteiro é o caminho em que a worktree está: o núcleo dá o novo e o `loop.mjs` o troca pelo que existe |
| 6 | Worktree criada pelo `abrir` real | Os bancos vivos e o aviso do doctor a contam certo (costura com a T7) |
| 7 | A mesma worktree, passada ao `dist/guarda.js` dentro do teste | Isenta; `Write` do implementador passa (costura com a T3, sem tocar o corpus) |
| 8 | `.harness/worktrees/GM-1` já é worktree antiga registrada, de uma task de id `GM-1` | `abrir` da entrega GM-1 recusa `worktree_existe`, dizendo qual fechar; nada criado |

### Cenas da T8

Pelo `loop.mjs` real, em `loop-base-entrega.test.mjs`. A coluna "Linha" é a da tabela "Contrato".

| Cena | Linha | Estado | Resultado |
|---|---|---|---|
| 1 (`issue-78`) | 1 e 2a | A no principal e B num secundário, cada uma com T1 | As duas abrem e integram; cada commit só na branch da sua entrega |
| 2 (`registro-de-b-commita-em-b`, na T15) | 2b e 2c; a 2a vai na cena 1 | `registro --entrega B`, com A no principal | Grava e commita só na branch de B; HEAD, árvore e índice de A iguais |
| 3 (`issue-112`) | 2a | Sessão com cwd no secundário, na branch da entrega | Abre e integra lá; o principal fica igual em HEAD, árvore e índice |
| 4 (`proxima-com-plano-so-na-raiz`) | 2b | Entrega num secundário, plano só na raiz | `proxima` rodado do secundário responde `despachar`, como hoje |
| 5 | 2c | `plano.json` na raiz e no secundário, diferentes | Vale o de commit mais recente, com aviso |
| 6 (`sem-checkout-le-e-nao-abre`) | 3 | Entrega mesclada; principal em outra branch | `proxima` e `responder` leem da raiz; `abrir` dá `base_fora_da_entrega`; `integrar` dá `base_divergente`; nada criado |
| 7 (`fechar-entrega-sem-checkout`) | 3 e 4 | Task aberta; principal na branch de outra entrega; depois, com 2 secundários (2 testes) | `fechar` dá `ok`; worktree e branch removidas, como hoje |
| 8 (`registro-sem-checkout-igual`, na T15) | 3 | Principal em `main` ou `next`; nenhum secundário | Grava e commita na raiz, como hoje, e avisa a branch |
| 8b (`registro-nao-commita-em-outra-entrega`, na T15) | 3 e 4 | Principal na branch de outra entrega, ou em HEAD solto | Grava na raiz, não commita: `registro_nao_commitado`, com a branch e a saída. Com `registro.md` já commitado em B: `registro_nao_gravado`, nada gravado |
| 9 | 4 | Entrega em 2 secundários | Leitura segue, com aviso; `abrir` e `integrar` recusam com o código de hoje e a lista |
| 10 | 1 | Entrega no principal, e branch auxiliar com o mesmo id em outra worktree | Igual a hoje |
| 11 | 2a | O checkout da entrega deixa a branch durante o `integrar` | `base_divergente`, sem merge nem evento |
| 12 (`fechar-sem-commit-solta-a-branch`) | 2a | Task de B fechada sem commit próprio | A branch da task sai; reabrir não dá `branch_existe` |
| 13 | 1 | `registro` rodado de dentro da worktree de uma task | O sha da spec é o do checkout da sessão: `registro-sha-do-checkout-da-sessao` sem mudar |

### Cenas da T9

Pelos scripts reais, em `leitores-plano-checkout.test.mjs`. Estado, salvo onde dito: B num checkout secundário, com o plano só lá e o `registro.md` commitado lá, montados com git, sem o `abrir`; diário de B na raiz principal. A M7 deu a forma inteira. Cenas 1 a 4 e 8: T9. Cenas 5 a 7: T13, em `leitores-sessao-checkout.test.mjs`. Cena 9: 1 por task. A T13 cobre também as cenas novas da M7: pergunta e marca do dono; entrega encerrada; `sessao.inicio` gravado na raiz principal (fecha o pouso sem mod; sem a entrega lá, fica na sessão), com o heartbeat na árvore da sessão; custo do subagent na raiz principal. Escopo, aceite e mutações no `plano.json` (sha256 do arquivo emendado: `8c845b2f0a92f889ddcf41a72d4d2908ab3bc0afc8412d4e2970cc312d20f03e`), que também põe `gm27-t11.json` na T1 (T11o, T11p e T11aj, só `de` e `para`).

| Cena | Script | Resultado |
|---|---|---|
| 1 | `entrega.mjs decidir` | Acha o plano de B, o `registro.md` commitado em B e o diário de B |
| 2 | `sombra.mjs perguntar` | O brief traz a task do plano de B |
| 3 | Comando do dono (`encerrar`) | Encerra com a prova de hoje; os planos das outras entregas são lidos da raiz e, só sem `plano.json` nela, do checkout de cada uma |
| 4 | `encerrar` de entrega sem checkout | Igual a hoje: `encerrar-acerto.test.mjs` sem mudar asserção |
| 5 | `relogio.mjs` | B em voo não é tratada como entrega sem plano |
| 6 | `stop-loop.mjs` | O Stop acha o plano de B e bloqueia ou avisa como com A |
| 7 | Guarda, com B de PR da spec já mesclada e task aberta no plano do secundário | `entregaPublicada` é falso, e a gravação não é recusada. Na forma reduzida vira limite: B seria dada como publicada |
| 8 | `painel-medir.mjs`, `loop-vaga.mjs` (2 testes) | Leem o plano certo |
| 9 | Qualquer um, com a entrega no principal | Igual a hoje |

## Premissas

| Premissa | Marca |
|---|---|
| A corrida é a janela entre conferir e apagar em `retirarMarca`; em 7 outros pontos, 0 de 10 | (a) `corrida-marca.md` |
| A trava por geração passa com 2 e 3 processos e com morte no meio; renomear e devolver não | (a) protótipo; a suíte existente com a correção aplicada não foi rodada |
| A causa na CI (Ubuntu) é a mesma | (b): medido no macOS. Não excluída: o `ps` dar um gate vivo como morto |
| O restauro do gate lento não roda enquanto o outro já mede | Falsa, e fora da T1 (REQ-PAR-2). Limite declarado |
| `trocarMarca` não precisa mudar | (b): mesma forma de 2 passos, sobre a própria marca viva. A Sombra da T1 decide; se mudar, é no mesmo arquivo |
| O caminho `<entrega>/<task>` serve; o principal fica intacto com a entrega num checkout secundário | (a) M5, 10 de 10, git local no macOS |
| A guarda acha o principal a partir de um checkout secundário, sem processo novo | (l) por mim: `guarda.ts:469-483` segue o `commondir` por leitura, e `:539-544` devolve o principal. (r): o `dist` rodado nas duas posições deu a mesma lista, 1 repositório |
| O `registro` é o único commit que o CLI faz, e é em `c.raiz` | (a) `loop-aprendizado.mjs:300-313`; a busca por outros commits é (r) |
| Com o `abrir` mudando antes dos leitores, `loop-mutacoes.test.mjs` dá 24 falhas em 55; só o ponteiro derruba 2 testes | (r). Por leitura, as causas batem: `loop-mutacoes.mjs:235`, `:365`, `:396` montam o caminho antigo |
| Todo leitor do plano fora do `carregarPlano` consegue passar a `dirDoPlano` | (b): M7 (T0b) |
| `painel.mjs` e `onboarding-herdar.mjs` já percorrem as árvores | (l): M7 confere |
| `git branch -d` no principal recusa a branch de task de B sem commit próprio | (l), também só lido pelo revisor: cena 12 da T8 mede |
| Com a condição "só na branch da task", 5 testes caem; o `proxima` do secundário com plano só na raiz responde hoje; o `fechar` com o principal em outra branch fecha hoje | (r). Por leitura, batem: `fechar` (`loop.mjs:1171-1220`) não olha a branch do principal |
| A regra D-G13 do painel é "o `plano.json` de commit mais recente; empate ou sem data, o da árvore atual" | (a) `src/projeto.ts:564-577`. Aqui a "árvore atual" é a raiz principal |
| `trilhaDe` não lê disco; o sha da spec do `registro` vem do checkout da sessão | (a) `src/trilha.ts:427`; `loop.mjs:2862-2863` |
| O id de task pode ter a forma de id de entrega | (a) `loop.mjs:127-128` |
| Os 3 testes caem por espera curta sob carga | (b): M8 (T0c) |
| O relato do gate só traz o nome do teste | (a) `gate-task.mjs:148-158`, `:517-521`, e os 2 relatos de 28/12 |
| 28 arquivos de teste chamam o `abrir` e citam o caminho antigo | (a) por grep; quantos caem de fato, (b): a T6 roda a suíte inteira |
| Tempo de cada `teste_afetado` cerca de 1 min | (b): medir antes do despacho |

## Incógnitas e critérios de desistência

| Incógnita | Como se resolve | Desistência |
|---|---|---|
| Leitores do plano | M7 (T0b), matriz comando × plano e diário, nas 3 situações | Leitor que só funcione com mudança no mod, na ponte ou com evento novo sai da T9 e vira limite; 3 ou mais ⇒ T9 reduzida a 3 scripts |
| Causa das 3 quedas | M8 (T0c), fase A: os pontos com atraso injetado, 3 de 3. A queda dos sinais, que a M8 não injetou, foi reproduzida à parte: defeito do produto (T11) | A T16 não espera a fase B; se ela rodar, só acrescenta frequência |
| A corrida na CI ter outra causa | O teste novo da T1 roda no CI adiantado (P20), em Linux | Cair no Linux com a mesma assinatura ⇒ a T1 não integra; medir o `ps` no Ubuntu antes de nova rodada |
| Quantas fixtures a T6 muda | A T14 tira o caminho das fixtures antes e ensaia a troca | Resolvida pela divisão: na T6 muda 1 linha do helper e as asserções que o ensaio listar |
| "Relógio depois da cota" (plano da GM-28, "Medir durante", item 1) | O orquestrador tem o fato; não achei no registro | Se não retomou sozinha, a correção não cabe nas 12: abre a 2.9.2, e o dono é avisado |

## Costura (P9)

| Produz | Task | Quem lê | Teste que atravessa |
|---|---|---|---|
| `caminhoDaWorktree`, `acharWorktree` | T2 | CLI (T5, T6), banco, doctor e Stop (T7). A guarda não: lê o registro por conta própria | `issue-108`; `banco-e-doctor-no-caminho-novo` |
| Isenção de 2 níveis | T3 | `abrir` (T6) | `guarda-aceita-a-worktree-do-abrir`, no teste da T6, pelo `dist/guarda.js` |
| `checkoutParaEscrever`, `dirDoPlano` | T2 | `loop.mjs` (T8), scripts (T7, T9) | `issue-78`; `decidir-le-plano-e-registro-do-checkout` |
| `registro.md` commitado no checkout da entrega | T15 | `decidir` (T9) | `fumaca-gm37-duas-entregas`, na T17: é a única que atravessa as duas, porque a T9 não espera a T15 |
| Trava da marca | T1 | `gate-task.mjs`, `mutar`, `recurso limpar` | `fumaca-gm37-dois-gates-uma-marca` |
| Mensagem da falha no relato | T10 | `integrar` (relato) | `gate-vermelho-traz-a-mensagem`, pelo `gate-task.mjs` real |

## Regras para o brief

- **Lições de 28/12, em todo brief:** teste nunca casa comentário de código, casa a chamada ou o comportamento; mutação aponta para teste curto, nunca para o `mod-test.sh` inteiro; frase pública é medida no produto, pelo comando real, antes de ser escrita; a T12 abre por último.
- **Contexto.** `loop.mjs`, `mod/test/gabarito.test.ts` e `skills-shell.test.mjs` nunca são lidos inteiros: o brief leva as linhas.
- **Mutação** no teste novo da task, com `--test-name-pattern`, e conferida `morta` pelo `mutar` antes do commit. Se sair `nao_provada`, apontar para o arquivo novo inteiro, que é curto.
- **P1 (Sombra antes do implementador)** em T1, T2, T3, T8 e T9: têm estado e contrato de recusa. Na T2 a Sombra recebe a tabela "Contrato".
- **T3, T4, T5 e T7** têm no brief a frase: o `abrir` ainda cria no caminho antigo; nenhum teste de fora da task pode mudar.
- **T6.** Exceção à P16: roda a suíte gates inteira 1 vez, com a máquina quieta, e relata quantas fixtures mudou. Só fixture, pelo helper; asserção não muda.
- **T12** copia as medições M5 e da corrida para `docs/aprendizados/gm37-medicoes/`.
- **T9 e T11** levam no brief a última linha da medição que as destrava e, se a forma for a reduzida, o `desvio` gravado no diário antes do despacho. O revisor cobra só o bloco dessa forma.
- **`mod-test.sh`** com saída 0 antes do commit e do veredito em T4, T6 e T12, fora do `teste_afetado`.
- **Guarda.** Quem lê `loop.mjs`, `comando-dono.mjs` e os scripts do CLI usa a leitura de arquivo, não `sed` nem `cat` com o nome do script: a guarda nega a subagent (medido neste planejamento, 6 vezes). Texto que cita esses nomes se grava pela ferramenta de escrita.
- **P19.** Antes do despacho de T6, T8 e T9, refazer `leitores.mjs` e o `git grep` das asserções antigas e das listas fixas em `gates/test`, `hooks/test` e `mod/test`.
- **CI adiantado (P20)** lido antes do veredito. Git de `.claude-tmp/gitbin` no PATH. Nenhum `pkill`.
- **Sem nome de projeto, pessoa ou caminho alheio** em teste, fixture, CHANGELOG ou medição.

## Queda do integrar por teste alheio: o que entra e o que não

Fatos: em 28/12, 2 integrações repetidas por inteiro, cerca de 12 min cada, por 2 testes diferentes que passavam isolados; na GM-34, 4 de 12; na GM-33, 5 de 11. O relato guardava só o nome. E a corrida da marca passou 5 versões lida como "teste instável por carga" (`docs/backlog.md:468`), quando era defeito do produto.

| Camada | O quê | Onde |
|---|---|---|
| Tirar a causa | A corrida (T1), o relógio do teto e os testes com causa medida (T11) | 2.9.1 |
| Guardar a evidência | A mensagem e o local de cada teste que caiu, no relato (T10). Não repete nada e não muda veredito | 2.9.1 |
| Integrar com gate vermelho por teste alheio que passa isolado | Não entra. Só é medida, em leitura, nos casos reais ("Medir durante", item 3) | Fora |

Por que a regra não entra: ela libera merge com gate vermelho, e por ela o teste da corrida da marca passaria (caía na suíte e passava 3 de 3 isolado, `docs/backlog.md:468`). É regra que libera: só vai a um plano com a tabela dos casos reais (`processo-orquestrador.md:122`).

## O que fica fora

| Item | Destino | Por quê |
|---|---|---|
| REQ-PLN-1 (#93, #104, #115) e o resto da #154 | 2.9.2, primeira frente | Depende da base pelo checkout (T8, T9) |
| REQ-PLN-2 (#109) | 2.9.2, com o PLN-1 | Mesmo assunto; nasce em `loop.ts:663` |
| REQ-GRD-2 (#111) | 2.9.2 | Precisa de sessão real para provar |
| Plano largo (#137, itens 1 e 2) | 2.9.2 | Sem requisito na spec: entra com emenda própria. Itens 3 a 5 seguem sem versão |
| Ação `replanejar` (#135, item 2) e a marca `tardio` (item 4) | 2.9.2 | Fila do `loop.mjs` |
| REQ-DNO-3 (#103) | 2.9.2, atrás da S8 | A S8 roda durante esta entrega |
| Guarda julga MCP só pelo nome, e `WebFetch` passa sem conferência (#209) | 2.9.2, emenda própria na spec | Única issue aberta sem versão (conferido em 2026-12-29): proteção de produção que parece existir e não existe |
| Freio de custo que manda a task ao dono (#132, REQ-SOM-2) e as outras paradas que só esperam um "sim" | 2.9.2, depois do estudo pedido pelo dono em 2026-12-29 (antes: 2.10.0) | 31 liberações do dono, 23 tasks: 19 integradas, 4 abertas, nenhuma cortada |
| Método novo: risco por task, casos antes do código, leitura do plano antes de começar | Medido na T6, T8, T11 e T12; proposta para a 2.9.2 se passar na régua escrita antes | Pedido do dono de 2026-12-29 |
| Lista de ataque no brief (#136, item 3) | 2.9.2 com 30 vereditos com categoria no diário; senão 2.10.0 | Hoje não há amostra |
| Mutações prescritas no `concluir` (#136, item 2) | Medição S-A nesta entrega; a mudança, sem versão | Critério da spec: 15 % |
| Regra do teste alheio | Sem versão até a medição; se sustentada, vai ao dono no plano da 2.9.2 | Acima |
| Stop que grava `sem_progresso` com integração viva e espera `suite_longa` | 2.9.2, com a entrada do Stop capturada nesta entrega | Só li o contador (`stop-loop.mjs:896-939`). É regra que para o loop: medir antes |
| Restauro do gate lento rodando enquanto o outro mede | 2.10.0, com o REQ-PAR-2 (a trava do recurso) | A spec já põe a trava lá; aqui vira limite declarado |
| Ponte do mod e mod com a entrega num checkout secundário | Limite declarado; 2.9.2 se a M7 mostrar defeito | Mutação só pelo `mod-test.sh` |
| `veredito-entrega` rodado na worktree de uma task grava o sha dela | 2.9.2, com o `checkoutParaEscrever` da T2 | Arquivo fora das tasks; limite já declarado na 2.9.0 |
| MINOR de `metricas.ts` (4), de `loop-veredito.mjs` (2), de `mod/gabarito.mjs` (2), de `loop-recibo.mjs`, de `painel.mjs:1214`, de `formas.ts:868`, do relatório renumerado depois do `liberar` | `docs/backlog.md`, pela T12 | Arquivo não tocado |
| Higiene de testes da 2.9.0: 12 entradas de `gm28-t11.json` e 2 de `gm28-t7.json`; âncoras em comentário de `skill-gm28.test.mjs:330`, `:380`, `:381`, `:408` | `docs/backlog.md`, pela T12; a regra já vale nos briefs desta versão | Arquivos não tocados |
| MINOR do `m3-pouso.md` (5) e remissão na `SKILL.md` do loop | `docs/backlog.md`, pela T12 | Sem efeito no produto |
| Encerrar pelo orquestrador (#99, #191), REQ-AMB-1, orçamento pela Sombra (#132) e o resto da 2.10.0 | 2.10.0, como no CHANGELOG [2.9.0] | Sem mudança |

**MINOR de `backlog-pendente.md` que entram, em arquivo já tocado:** `loop.mjs:231-243`, pasta do cwd apagada (T5); Stop mudo com o git parado (T7); `lib/rapidos.mjs:113-119` (T11, sempre); os testes que caíram por carga (T11, pela M8); `mod-test.sh:4` e os 2 de `skills-shell.test.mjs` (T12); a mensagem da asserção no relato do gate (T10).

## Riscos

- **A T6 mexe no caminho que 28 arquivos de teste montam.** É a task mais larga (2,1 MB de arquivos no escopo, quase tudo fixture candidata). A T14 muda as fixtures antes, com o produto parado, e as duas rodam a suíte inteira.
- **A T8 muda onde o `integrar` faz o merge e onde o `registro` commita.** Erro aqui põe commit na branch errada. As cenas 1 e 2 comparam as branches commit a commit; as mutações T8a e T15a são exatamente esses erros.
- **O contrato já errou 2 vezes por recusar o que hoje funciona.** A tabela "Ataque ao contrato" vai inteira no brief da Sombra da T2 e da T8, e o revisor de cada uma a recebe como lista de sondas.
- **`bancosVivos` muda de regra.** Hoje, de propósito, uma worktree viva de mesma task em outra entrega protege o banco ("erra para o lado de não listar", `db-template.mjs:284-285`). No caminho novo a entrega é conhecida e a conta fica exata; no antigo, a regra de hoje fica. A Sombra da T7 confere.
- **Plano em dois lugares.** Entrega com `plano.json` na raiz e outro, diferente, num checkout secundário passa a ler o de commit mais recente, com aviso; hoje lê sempre o da raiz. Vai em "Para quem já usa".
- **Volta à 2.9.0.** Worktree aberta no caminho novo não é achada pela 2.9.0, e o comando de órfãos dela lista o banco dessa worktree: fechar as tasks abertas antes de voltar. Limite declarado; a `volta-2-9-0` sai `skip` no CI, que não traz tags.
- **A trava da marca deixa arquivo depois de uma queda.** Inerte; ninguém varre nesta versão. Declarado.
- **A T1 corrige o que foi medido no macOS**, e não cobre o restauro lento.

## Medir durante

1. **S-A (mutações prescritas, #136 item 2).** Só leitura dos diários: das reprovações de 1ª rodada, quantas teriam sido evitadas com as mutações rodando no `concluir`. Critério: 15 %.
2. **S8 (agente retomado, #103).** Sessão real: agente retomado por `SendMessage` aparece em `$.agent.list`?
3. **Regra do teste alheio, só leitura.** Sobre os relatos `integrar-*.json` e `.medida.json` das GM-33, 34, 35, 36 e 28: para cada tentativa que caiu, o teste era de arquivo fora da task? Passou isolado? A regra a teria deixado integrar? Algum era defeito real? Tabela com os pares certos e errados. Desistência: 1 defeito real que passaria ⇒ a regra não vai a plano nenhum.
4. **Entrada do Stop com integração viva.** Com `espera declarar suite_longa` e o `integrar` rodando, guardar a entrada e a saída do Stop em 3 turnos curtos.
5. **Sessão real num checkout secundário**, depois da T8 (antes dela o `abrir` recusa), com o plugin da branch: 1 task de ponta a ponta. É a prova da #112 que a fumaça sem modelo não dá, e mede o mod e a ponte.
6. **Repetir a S-M** (pendência da 2.9.0).

## Volta à 2.9.0

Nenhum tipo novo no diário e nenhum campo novo em tipo que já existe. Voltam, na 2.9.0: a recusa `worktree_existe` entre entregas, a `base_fora_da_entrega` com a sessão num checkout secundário, o `registro` commitado no principal, a janela da corrida e o relato do gate só com o nome do teste. Worktree aberta no caminho novo fica invisível para a 2.9.0, e o banco dela aparece como órfão. Arquivo de trava na pasta de estado é ignorado pela 2.9.0 (b: conferir na `volta-2-9-0`). A 2.8.5 não foi medida.

## Validação

`node .claude-tmp/gm37/montar-r4.mjs` monta o JSON a partir do r3; `node .claude-tmp/gm37/validar.mjs plano-291-r4.json T12 gm37` confere (só leitura; a suíte não rodou):

```
plano-291-r4.json (GM-37): validarPlano ok, 14 tasks; conferirExecutavel ok=true problemas=0 []
ondas {"0":["T0b","T0c","T1","T2","T3","T4"],"1":["T5","T7","T10","T11"],"2":["T9","T13","T6"],"3":["T8"],"4":["T12"]}
pares com arquivo comum sem ordem: 0; arquivo novo em 2 tasks: 0; testes citados sem origem: 0; fora do fim (T12): 0; mutações fora do prefixo ou do escopo: 0; src sem dist: 0; aceite com menos de 3 linhas: 0
cadeia mais longa: 5; largura máxima: 6; em loop.mjs: T5 ⇒ T6 ⇒ T8
4 REQ: REQ-GAT-1 REQ-GAT-5 REQ-GAT-6 REQ-PAR-1; sem parágrafo na spec de hoje: REQ-GAT-6 (vem na emenda)
```

O que ficou sem conferir: `origin/next` (fetch negado pela guarda); o tempo de cada `teste_afetado`; quais dos 28 arquivos de teste caem de fato; e tudo que está marcado (r) ou (l). A coluna "hoje" da tabela "Ataque ao contrato" é leitura de código: não rodei nenhum dos comandos, porque a guarda nega o CLI a subagente.

## r5: o que o review final do plano acrescentou

Aprovado sem BLOCKER nem MAJOR, com 8 MINOR. Os que mudam trabalho entraram na descrição ou no aceite da task, no `plano.json`; em conflito com o texto acima, vale o `plano.json`.

- **T0b e T9:** o Stop e o relógio partem da raiz da sessão e podem ler o **diário** errado, não só o plano. Diário da raiz principal; sem a entrega lá, o checkout da sessão. Aceite `stop-diz-a-mesma-acao-do-proxima`.
- **T8:** o `registro` cria a pasta da entrega no checkout secundário quando ela não existe. Aceite `registro-cria-a-pasta-no-secundario`. `responder-leitura` e `aprovar-spec` entram no `teste_afetado`.
- **T2 e T6:** worktree apagada à mão (`prunable`) não conta. Aceite `worktree-podre-nao-conta`.
- **T2:** no empate da D-G13, o aviso diz qual plano foi lido e que o outro tem mudança sem commit.
- **Tabela "Ataque ao contrato", linha 2a, coluna "hoje":** `abrir`, `fechar` e `registro` dão `plano_ausente` hoje (rodado pelo revisor). O contrato não muda: a 2.9.1 passa a funcionar ali.

## Replano de 2026-12-29: T6, T8, T11 e T12

Saiu da leitura independente do plano. Em conflito com o texto acima, vale o `plano.json` e depois esta seção.

| Era | Vira | Por quê |
|---|---|---|
| T6 | T14 (testes, antes) e T6 | A parte larga vira mudança só de teste, verde antes e depois. As 2 chamadas da Sombra ficam na T6: separá-las não abre nada mais cedo |
| T8 | T15 (`registro`) e T8 | O `registro` é outro arquivo e não espera a fila do `loop.mjs` |
| T11 | T11 (produto) e T16 (testes) | O produto não depende da M8 |
| T12 | T17 (fumaça) e T12 (textos) | A costura entre T8 e T9 aparece uma onda antes dos textos |

- **`registro` nunca commita na branch de outra entrega.** Regra e cenas na T15; muda a spec (REQ-PAR-1).
- **Leituras da raiz que a T8 leva ao checkout da entrega:** as 5 que a leitura achou e mais 6: `gates.rapidos` no `concluir` (`loop.mjs:1003`), a config do `fechar` (:1210), a do `iniciar` (:1821), a do `proxima` (:2060), a spec da reancoragem (:2152) e o comando `mutacoes` fora do escopo (`loop-mutacoes.mjs:430-442`). `lerBaseDaEntrega` não entra: lê `origin` (`lib/config.mjs:188-198`).
- **O `branch -d` do desfazer do `abrir`** (:1127) roda no checkout da entrega, como o do `fechar`.
- **A queda dos sinais no CI é defeito do produto** (ouvintes registrados depois do `spawn`), reproduzida 3 de 3 com atraso injetado no macOS e 0 de 3 com o conserto. No Linux, suposto até o CI.
- **Aviso do plano escolhido por data** (linha 2c): quem o compõe é a T8; a T2 só avisa no empate.
- As 8 mutações antigas que a T5 deslocou, e as 5 que a T8 desloca, são consertadas na T8, a última a editar os dois arquivos.
