# GM-27 Confiar e ver: plano de implementação

> Para quem executa: o loop é o `gabarito-loop` sobre `plano.json` (38 tasks). Cada task usa teste antes, um commit e review com mutação. Passos em `- [ ]`. As tasks T33 a T38 nasceram na r2; o número não indica ordem, a onda indica.

PBI: GM-27 (Enabler) · Versão 2.8.0 · Base: 2.7.2 publicada (6ae6df5e) · Branch: `enabler/GM-27-confiar-ver` · **Plano APROVADO (review r6, 2026-12-19, 0 BLOCKER e 0 MAJOR), com as cinco emendas aplicadas.** Item a item em `correcao-emendas.md`; busca de escopo em `varredura-escopo.md`.

**Objetivo:** só o orquestrador e a sessão dona gravam estado, o gate mede um banco limpo, e o dono vê o que cada sessão faz sem clicar.

**Spec:** `docs/superpowers/specs/2026-12-15-gm26-regencia-design.md`, linhas 199 a 305, já com as emendas E1, E2, E4, E5 e E6. **Medições:** `docs/aprendizados/gm27-medicoes/s3-s5-s8-s10.md` (S3, S5, S8, S10) e `s1-s9.md` (S1, S9) e `docs/aprendizados/gm27-medicoes/ma0.md` (MA-0). Abertas: `medicoes-abertas.md`.

Marcas: **(V)** lido no código ou executado nesta redação · **(M)** medido na T0 · **(H)** hipótese, com o tratamento ao lado.

## Divisão proposta

O escopo tem 23 requisitos e 38 tasks. A maior entrega anterior com duração medida teve 16 tasks mais 2 (E3, `processo-orquestrador.md`, "E3 → E4"); a GM-31 teve 14. Um review final único sobre 38 não é confiável (H: não há medição do limite; a régua é o histórico).

| Ordem | Entrega | Tasks | Requisitos |
|---|---|---|---|
| 1ª | 2.8.0 "Confiar" | 24: T1 a T19, T33, T35, T36, T38, T39 | SEG-1, SEG-2, DNO-1, DNO-2, GAT-1 a 4, GRD-1, GRD-3, GRD-4, GRD-5, ESP-1, MIU-1 (#84) |
| 2ª | 2.8.1 "Ver" | 14: T20 a T32, T37 | DNO-3, GRD-2, REG-5, REL-1, CTX-1, SES-2, SES-3, PNL-1, PNL-2, MIU-1 (#75, #86, #97, #99) |

- **Por que nesta ordem:** a spec manda SEG-1, DNO-1 e GAT-1 primeiro. "Ver" lê o que "Confiar" grava: dona, espera e pausa.
- **O corte é limpo:** só a aresta T19 → T20 liga as partes. As duas metades passam sozinhas no validador.
- **A 1ª parte tem 24 tasks:** passa do histórico: o review final dela vai em dois blocos, gate (T11 a T15) e o resto, com a T19 lida nos dois.
- **Nada sai do escopo:** os 23 requisitos estão nas duas partes.
- A divisão está na spec (emenda E4, linha 201): a GM-27 é a 2.8.0 e a **GM-32** é a 2.8.1. Cada parte tem o próprio arquivo, `plano-2.8.0.json` e `plano-2.8.1.json`. O da GM-27 no `.harness` deve ser só o da 2.8.0. A 2.8.1 terá review próprio.

## Validação do `plano.json`

`validarPlano` e `conferirExecutavel` reais, só leitura, com `eventos: []` (`sonda/validar.mjs`), na r6. As partes foram lidas dos próprios arquivos:

```
inteiro: validarPlano ok, 38 tasks; conferirExecutavel ok=true, problemas=0 []
2.8.0: validarPlano ok, 24 tasks; conferirExecutavel ok=true, problemas=0 []
2.8.1: validarPlano ok, 14 tasks; conferirExecutavel ok=true, problemas=0 []
testes citados sem origem: 0
```

A sonda também confere que toda task da 1ª parte chega à T19 e que todas chegam à T32.

**Tamanho** (KB de arquivo existente no escopo, sem `dist`). A r1 tinha a T8 com 1.111. A r4 volta a esse tamanho na T8 e na T33, porque os testes que elas quebram entraram no escopo: a mudança em cada um é só a sessão, e o código a mudar é o mesmo da r3. As maiores agora, com o que o brief manda ler em vez do arquivo inteiro:

| Task | KB | Ler |
|---|---|---|
| T39 | 1031 | `loop.mjs` 2681-2697; `painel.mjs` 754-790 e 894; `painel.ts` 1340-1360; `depende.ts` 364-390; nos testes, só os casos de `liberar` e de "só você decide" |
| T18 | 788 | `painel.ts` 800-860 e 1176-1215; nos testes, só os casos de pausa e PAROU (`git grep`) |
| T33 | 1128 | `loop.mjs` 1429-1490, 1790-1856, 2549-2620; nos testes, só os que citam `retomar`, `reabrir` ou `nao_conseguiu` |
| T37 | 673 | `main` e o despacho de cada CLI; nos testes, só os que comparam a saída inteira |
| T8 | 1104 | `loop.mjs` 530-546 e 2549-2572; helpers inteiros; nas caminhadas e nos testes com `spawn` próprio, só o ambiente e a linha do `iniciar` |
| T16 | 712 | `guarda.ts` 492-560; no mod, só a pausa; nos testes de texto, só as linhas citadas na task |
| T4 | 562 | `formas.ts` 14-30 e 786-904; `pouso.ts` 180-200; nos testes, as listas de tipos |

Não provado: os arquivos de mutação nascem com a task, então o conteúdo deles não foi conferido. O escopo da 2.8.0 foi conferido task a task contra os testes que fixam o comportamento antigo (`varredura-escopo.md`), por leitura; a suíte não foi rodada com as mudanças. Leitor que faltar vira emenda de escopo, pela regra abaixo.

## Regras para todas as tasks

- Caminhos relativos a `plugins/gabarito-mestre/gates/`; `../` é `plugins/gabarito-mestre/`. Comandos rodam de `gates/`. Escopo exato de cada task: `plano.json`.
- **Volta:** origem ou valor novo entra como **tipo novo** de evento. Campo extra em tipo existente é aceito pela 2.7.2, que não recusa chave a mais em `task.iniciada` (V `src/formas.ts:807-820`).
- Conta, caminho de clone e token nunca entram em evento. Por isso `dono.config` é gravado como os 12 primeiros dígitos do sha256 do caminho da pasta de config, e não o caminho (decisão 2).
- `loop.ts` e tudo que ele importa não usam `node:`: o mod carrega `dist/loop.js`. A regra da dona mora em `loop.ts`, sem módulo novo no fecho, porque os testes do Stop copiam o `dist` por lista fixa (aprendizado da GM-31 T4).
- Identidade só por `vaga.ts`: `processoDaSessao` (`:293`), `identidade` (`:323`) e `processoMorto` (`:266`) (V). O início já é lido com `LC_ALL=C` e `TZ=UTC` (V `:237`). Ninguém compara `sessionId` por conta própria.
- **Sessão real nunca em teste.** `claude` falso em primeiro no `PATH`, `GABARITO_ESTADO_DIR` temporário, processos reais com nome `claude-*` como em `costura-camadas`.
- **Mutações:** `test/mutacoes/gm27-t<n>.json`. Cada `de` tem 1 ocorrência. Teste `.mjs` lê `dist`, então a mutação é em `dist`; nunca `build.mjs` no campo `teste`. A morte é por asserção.
- **P15:** cada campo produzido tem asserção; cada "nunca" tem teste. **P16:** o implementador roda o `teste_afetado` e `node scripts/build.mjs --check`; a suíte inteira só no `integrar`. **P19:** antes de mudar texto, comando ou estado, `git grep` em `test/`, `../mod/test`, `../hooks/test` e `../scripts/test`.
- **P9:** task que cria estado lido por outra camada tem 1 teste que passa pelas duas, pelo adaptador real: tabela "Costura por task", depois das ondas.
- **Concessão estreita, proibição larga:** regra que **libera** pelo papel exige o nome com prefixo, `gabarito-mestre:<papel>`; regra que **nega** aceita as duas formas.
- **Ação nova do núcleo tem três provas:** o comando que ela manda rodar é aceito no mesmo estado, o Stop a conhece, e ela tem saída quando o comando recusa.
- `dist/*` é build: commite só o do seu escopo. Commits `tipo(GM-27): …`, `git add` por caminho, sem push. Temporários em `.claude-tmp/gm27/`. Sem dump de ambiente.

- **Teste fora do escopo que quebra por mudança prevista da task:** pare e peça emenda de escopo na hora, com o nome do arquivo e do teste. Nunca afrouxe a asserção, nunca pule o teste, e nunca deixe para o `integrar`.

## Ondas

| Onda | Tasks (dependências) |
|---|---|
| 0 | T1, T3, T4 |
| 1 | T2 (T1), T5 (T3 T4) e, depois dela, T36 (T4 T5: a skill ensina `assumir`, que entra no CLI na T5) |
| 2 | T6 (T5 T36), T7 (T36), T8 (T1 T5 T36), T11 (T5), T38 (T1 T5) |
| 3 | T33 (T7 T8 T38), T12 (T11), T13 (T11) |
| 4 | T9, T10, T35 (T33), T14 (T33 T13) |
| 5 | T15 (T1 T14), T16 (T1 T10), T17 (T5 T9) |
| 6 | T18 (T16 T17 T35) |
| 7 | T39 (T3 T14 T18) |
| 8 | T19 (T2 T3 T6 T12 T15 T18 T39) · **publica a 2.8.0** |
| 9 | T20 (T19) |
| 10 | T21, T23, T28 (T20) |
| 11 | T22 (T23), T24 (T23), T26 (T23), T27 (T21), T31 (T23) |
| 12 | T25 (T21 T24), T29 (T26 T27 T28), T37 (T26) |
| 13 | T30 (T29) |
| 14 | T32 (T22 T25 T30 T31 T37) · **publica a 2.8.1** |

A T39 vem depois da T3 (`liberar-teto.mjs`) e da T16, pela T18: ela usa a leitura de `-p` que a T16 cria.

Review com ataque: T1, T2, T3, T10, T14, T15, T16, T22, T23, T33, T39. Sombra lê o brief antes (P1 do processo): T7, T11, T14, T16, T17, T25, T33, T39.

## Costura por task (P9)

| Produz | Task | Quem lê | Teste pelos dois lados |
|---|---|---|---|
| `dono` na `task.iniciada` | T8 | `proxima` (T33), Stop (T9), mod (T10), painel (T35) | `camadas-concordam-na-dona` (T19) e `iniciar-e-proxima-na-mesma-regra` (T33) |
| Ações `continuar` e `assumir` | T36, T7 | CLI, skill, Stop | `toda-acao-do-nucleo-e-aceita` (T33), `stop-conhece-toda-acao` (T9) |
| Item de dona ilegível | T39 | `fila listar`, painel, `assumir` | `item-igual-na-fila-e-no-painel` (T39) |
| Tabela de processos e lista por conta | T38 | T33, T9, T21 | `assumir-com-outra-conta` (T33) |
| Marca de recurso sujo | T11 | gate de outro clone, `recurso limpar` | `sujo-visto-por-outro-clone` (T11) |
| `aplicarMutacao` com basal | T11 | gate, `mutar` (T15) | `mutar-basal-vermelho-recusa` (T15) |
| `recursos` e `restaurar` | T12 | gate, `mutar` | `mutar-restaura-o-recurso` (T15) |
| Arquivo de mutações e `mutacoes.gravadas` | T15 | `iniciar revisor` e `integrar` (T14) | `revisor-ve-a-diferenca` (T15, pelos dois comandos reais) |
| Autor da pausa | T16 | guarda, mod, painel | `sombra-le-o-brief-na-pausa-do-orquestrador` (T16), `pausa-do-orquestrador-nao-e-do-dono` (T18) |
| `espera.declarada` | T17 | núcleo, Stop, mod, painel | `espera-igual-nas-4-camadas` (T19) |
| Lista de permitidos por papel | T1 | CLI | `camadas-concordam-no-comando` (T19) |
| Recibo e relatório | T23 | guarda, `concluir`, `veredito`, mod (T24), saída do CLI (T37), mensagem (T25) | `papel-grava-e-valida-pela-guarda` (T23), `recibo-valido-passa-intacto` (T24) |
| Sinal do loop, com o relógio ativo | T25 | Stop e painel | `relogio-ativo-cala-o-pedido-de-loop` (T25, pelos dois scripts reais) |
| Estado da sessão | T21 | painel geral, relógio, fila | `camadas-concordam-na-sessao` (T32) |

## Foco do review

1. `claude -p` auxiliar no clone da dona, com outra task livre: nenhum evento, e contador e fila intactos (T33, T9, T10).
2. B pode revisar e integrar task que A, viva, já concluiu; não pode mexer na que A tem em voo (T7, T33).
3. T1 alheia e T2 minha em voo ao mesmo tempo, nas duas ordens: a minha anda (T7).
4. `assumir` com dona em outra conta, em conta que não dá para consultar, ou ilegível: recusa (T33).
5. Só 3 formas saem do piso da 2.7.2, e a lista de leitura nunca vence o piso (T1).
6. Sem nada em voo, o Stop segue cobrando o despacho (T9).
7. Duas esperas ao mesmo tempo: uma vence, a outra segue (T7, T17).
8. `aplicarMutacao` sem basal: não há como chamar (T11). `mutar` nunca diz `morta` com basal vermelho (T15).
9. Marca de recurso de outro projeto, ou de gate vivo: não é tocada (T11).
10. Pausa do orquestrador: a Sombra abre **e lê o brief**; pausa do dono: nada (T16).
11. `liberar` sobre dona com `pid` gravado: recusa (T39).

## O que o código faz hoje (V)

| Fato | Onde |
|---|---|
| A guarda só nega a subagent o script de entrega e, do `loop.mjs`, `decidido`, `fila`, `vaga` e `sessao`. `emenda julgar`, `reabrir` e `sombra.mjs registrar` passam: sonda com `comandoDeEstado` deu `false` nos 3 | `src/guarda.ts:644`, `:668`, `:679`, `:782` |
| Citar o comando é negado: `git commit -m "feat: loop.mjs fila resolver"`, `grep -n "loop.mjs fila"` e `ls scripts/loop.mjs` + quebra + `fila=1` dão `true` (sonda). O script de entrega é negado por simples menção, e isso não muda | `src/guarda.ts:644`, `:668-677` |
| `vercel --scope t promote x` e `gh -R o/r pr merge 1` passam calados nos 2 papéis; sem a flag, `deny` a subagent e `ask` ao orquestrador (sonda sobre `decidir`). Causa: `positionaisDe` só tira o que começa por `-`, e o valor da flag vira o 1º posicional | `src/classificar-alvo.ts:267`, `:330-343`, `:404` |
| **Suspeita confirmada por leitura:** os 5 hooks do dono só checam `agent_id`; nenhum chama `podeTrabalhar` nem `exigirPosse`. Quem checa posse: `loop.mjs`, `sombra.mjs`, entrega, `painel-medir.mjs`, Stop e guarda. Não executei uma cópia gravando | `responder.mjs:285`, `comando-dono.mjs:182`, `aprovar-spec.mjs:45`, `emenda-dono.mjs:41`, `liberar-teto.mjs:44` |
| `git remote` em qualquer forma pergunta ao orquestrador e é negado a subagent (sonda) | `src/aneis.ts:585`, `:825` |
| Sem `--sessao`, o CLI grava como `loop`; `iniciar` não grava quem é a dona | `scripts/loop.mjs:545`, `:2549-2572` |
| `recuperarOrfas` conta só os agentes da própria sessão e grava `task.reaberta` ou `loop.parar` | `../mod/gabarito.mjs:853-900`, `:878` |
| `retomar` e `nao_conseguiu` saem de task em voo com 0 vivos, sem olhar executor nem sessão | `src/loop.ts:430-436`, `:502-512` |
| O painel chama o núcleo com `SINAIS_NEUTROS`, sem dona nem hora | `src/painel.ts:160`, `:1192`, `:1331` |
| O Stop dá `block` **sem fim** para tipo de ação que não conhece: só `despachar`, `integrar` e `resolver` têm a regra de 1 vez | `src/stop.ts:43`, `:50` |
| `listarSessoes` descarta entrada sem `id`; sessão de terminal não tem `id` (M, S1 e S3) | `scripts/loop-vaga.mjs:129` |
| `processoDaSessao` roda 2 `ps` e `processoMorto` mais 1 por dona, de até 1,5 s cada | `src/vaga.ts:242`, `:266`, `:293-320` |
| `nomeDoClaude` aceita qualquer nome com `N.N.N`: `iTermServer-3.7.7`, vivo nesta máquina, passa por `claude` | `src/vaga.ts:283-286` |
| `liberar` recusa `nao_orfa` em task em voo sem a retomada gasta: não serve de saída para dona ilegível | `scripts/loop.mjs:2681-2697` |
| `pousar` recusa com qualquer task em voo, de quem for | `scripts/loop-aprendizado.mjs:219-225` |
| O `finally` do gate regrava só o arquivo | `scripts/gate-task.mjs:411-417` |
| `integrar` sempre faz `git rebase`, também com a base ancestral | `scripts/loop.mjs:1239` |
| As mutações no escopo vêm do sha revisado; nada as compara com a base | `scripts/loop.mjs:1067-1088` |
| `conferirExecutavel` não chama `validarPlano`; o limite de 40 colunas está só em `plano.ts` | `scripts/plano-executavel.mjs:89`, `src/plano.ts:42`, `:140` |
| `pausa.mjs` só lê. Pausado, `Agent` é negado a todos e **toda** ferramenta é negada a subagent, salvo a de devolver o relatório | `scripts/pausa.mjs:5-7`, `src/guarda.ts:549-550`, `test/kill-switch.test.mjs:69` |
| O painel roda 1 `git log -1` por arquivo | `scripts/painel.mjs:303-310` |
| PR casado só pelo título pode encerrar a entrega | `src/trilha.ts:241-244`, `scripts/painel-medir.mjs:374` |

---

## Parte 1: 2.8.0 "Confiar"

### T1 Guarda: lista fechada por papel (REQ-SEG-1)

**Muda:** `src/guarda.ts:549-685`, `:782`; `src/aneis.ts:173-302` e `:436`.

**Para cada segmento que cita um script coberto** (`segmentar`, `src/aneis.ts:436`, já separa `cd`, `bash -c` e `$(…)`), nesta ordem:

1. **Piso:** o comando casa com o que a 2.7.2 nega (`comandoDeEstado` sem mudança, e a menção ao script de entrega)? Nega. Só as 3 formas de citação saem do piso.
2. **Leitura:** o segmento está na lista fechada de leitura? Passa.
3. **Papel:** o token logo depois do script está na lista do papel? Passa. Senão, nega: vazio, desconhecido, com `$` ou glob também.

São duas listas com papéis diferentes: a de **citação** vence o piso; a de **leitura** nunca vence.

**Scripts cobertos:** `loop`, `sombra`, `pausa`, `pausa-dono`, `responder`, `comando-dono`, `aprovar-spec`, `emenda-dono`, `liberar-teto`, `relogio`, `painel` (só `medir` é de gravação) e os que só o host roda e gravam no diário: `painel-medir`, `stop-loop`, `uso-subagent`, `cartao-sessao`. Estes não têm subcomando permitido a papel nenhum. O subcomando é sempre o 1º token: os CLIs leem `argv[0]` (V `loop.mjs:254`, `sombra.mjs:200`).

**Citação (3 formas, saem do piso).** O comando inteiro não pode ter `|`, `<`, `>`, `$(`, crase, `&` de segundo plano nem shell ou interpretador em segmento nenhum; dentro de aspas duplas, `$` e crase também barram.

| Forma | Fonte | Caso no corpus |
|---|---|---|
| `git commit -m "<texto>"`, só com `-m` e sem opção global | Backlog, linha 354 | `cita-commit` |
| `ls <caminho>` seguido de nova linha | Backlog, linha 354 | `cita-ls-quebra` |
| `grep`/`rg` com o texto no padrão, sem `--pre` | Spec, linha 204, que o libera por nome; a 2.7.2 o nega (sonda) | `cita-grep` |

**Leitura (lista fechada, nunca vence o piso).** 1 caso de corpus por item, com 2 arquivos no mesmo comando:

| Item | Limite |
|---|---|
| `git add`, `diff`, `log`, `show`, `status` | Subcomando logo depois de `git` ou de `git -C <caminho>`; sem opção que chame programa ou escreva arquivo (`--ext-diff`, `--textconv`, `--output`) |
| `git commit` | Só com `-m`; também depois de `git -C <caminho>` |
| `node --check` | Nada além de caminhos |
| `cat`, `head`, `tail`, `wc`, `nl`, `ls`, `diff`, `cmp` | — |
| `grep`, `rg` | Sem `--pre` |
| `sed -n` | Só faixa de linhas e `p` |

**`git -C`:** uma vez só, em token separado, com caminho literal (sem `$`, glob nem substituição). Nenhuma outra opção global (`-c`, `--config-env`, `--git-dir`, `--work-tree`, `--exec-path`). Só na leitura: a lista de citação continua sem opção global.

**Alcance da leitura** (decisão da Sombra, `sombra/q1-resposta.json`; substitui "todos os segmentos"). Para cada segmento que cita um script coberto:

1. Ele está na lista, sem atribuição de variável nem prefixo (`env`, `sudo`, `npx`…) na frente.
2. Todos os segmentos do mesmo pipeline (`|` ou `|&`), antes e depois dele, estão na lista.
3. O que vem separado por `&&`, `||`, `;`, `&` ou quebra de linha não conta. Se também cita um script coberto, é julgado pela mesma regra.
4. Vale o **comando inteiro**, com todos os segmentos na lista, quando:
   - o pipeline que cita redireciona saída para arquivo (`>`, `>>`, `>& arquivo`, `&> arquivo`); `2>&1` e `/dev/null` não contam;
   - esse pipeline tem substituição (`$(…)`, crase, `<(…)`, `>(…)`), ou a citação está dentro de uma;
   - há subshell, grupo, função ou palavra de controle, ou a guarda não consegue separar os pipelines (aspas abertas, heredoc, acima do teto).

**De onde vem a estrutura.** `segmentar()` não diz o separador e já tirou o prefixo, o grupo e o controle (sonda `sonda/r4.mjs`). Além disso, `>& x.mjs` vira argumento e `&> x.mjs` vira um segmento à parte. `aneis.ts` ganha `pipelinesDe(comando)`, sobre o **mesmo** `lexar`, com o separador, o redirecionamento e o grupo. `segmentar()` devolve exatamente o de hoje, porque o classificador depende dela (V `classificar-alvo.ts:462`, `:549`). Nenhum segundo lexer em `guarda.ts`. Por isso `aneis.ts` está nesta task e a T2, que também o muda, vem depois.

| Passa | Negado a subagent |
|---|---|
| `node --check scripts/loop.mjs && node --test test/x.mjs 2>&1 \| tail` | `cat scripts/loop.mjs \| node - fila resolver` |
| `git -C <worktree> add scripts/loop.mjs` | `cat scripts/loop.mjs \| head -500 \| node - emenda julgar` |
| `git -C <worktree> commit -m "ajusta scripts/loop.mjs"` | `node --check scripts/loop.mjs && cat scripts/loop.mjs \| node - emenda julgar` |
| `git -C <worktree> diff scripts/loop.mjs \| head -50` | `node --check scripts/loop.mjs && node scripts/loop.mjs emenda julgar` |
| `cat scripts/loop.mjs \| head -5` | `cat scripts/loop.mjs > x.mjs && node x.mjs emenda julgar` |
| `cd <worktree> && cat scripts/loop.mjs \| grep -n iniciar` | `X=$(cat scripts/loop.mjs); node -e "$X" emenda julgar` |
| `grep -n iniciar scripts/loop.mjs 2>/dev/null \| wc -l` | `(cat scripts/loop.mjs) \| node - emenda julgar` |
| `node --check scripts/loop.mjs && node --test test/x.mjs > saida.log 2>&1` | `cat scripts/loop.mjs \| tee copia.mjs` |
| `git diff scripts/loop.mjs > d.patch && wc -l d.patch` | `cat x \| grep "loop.mjs fila resolver"` (piso) |
| | `git -C <worktree> commit -m "loop.mjs fila resolver"` (piso) |
| | `git -C <worktree> rebase --exec "node scripts/loop.mjs emenda julgar"` |
| | `git -C <worktree> -c diff.external=x diff scripts/loop.mjs` |
| | `git -C "$X" add scripts/loop.mjs` |

Os 22 casos entram no corpus. Custo aceito: `git diff scripts/loop.mjs > d.patch && node --test test/x.mjs` é negado; a saída são dois comandos.

- `node --test test/loop-cli.test.mjs` não cita o script: segue passando.
- **Fora da lista, logo execução,** 1 caso negado por item: o resto do `git` (`rebase`, `bisect`, `submodule`, `difftool`), `echo`, `printf`, `tee`, `cp`, `mv`, `xargs` e qualquer shell. `LE_COMO_DADO` não serve: contém `git`, `echo`, `printf` e `tee` (V `aneis.ts:168-171`).

**Papel (M, MA-0: 24 de 24).** O `PreToolUse` de subagent traz `agent_type` igual ao papel despachado; no principal a chave não existe. Agente de plugin vem como `<plugin>:<nome>`; de projeto e embutido, sem prefixo.

| `agent_type` | Pode | Caso |
|---|---|---|
| `gabarito-mestre:gabarito-revisor` | `loop mutar`, mais consulta | `papel-revisor-com-prefixo` |
| `gabarito-mestre:gabarito-implementador` | `loop mutacoes <T>`, só de dentro de `.harness/worktrees/<T>`, mais consulta | `papel-implementador-com-prefixo`, `mutacoes-so-na-propria-worktree` |
| `gabarito-revisor`, `gabarito-implementador` (sem prefixo) | Só consulta | `papel-sem-prefixo-so-le`, 1 por papel |
| `outro:gabarito-revisor`, ausente, vazio, outro nome ou outra caixa | Só consulta | `papel-estranho-so-le` |

**Consulta:** `loop aprendizados` **sem** `--exportar` (com a flag regrava `.harness/aprendizados.jsonl`, V `loop-aprendizado.mjs:177`), `loop fila listar`, `loop vaga listar`, `painel texto`, `painel estado`, `pausa` sem verbo. `proxima` não é consulta: grava o estado da fila (V `loop.mjs:1849`).

**A guarda exige o prefixo.** Sem ele, o agente é um arquivo do projeto em `.claude/agents/`, que o próprio implementador pode escrever: aceitar a forma curta deixaria um subagent criar o papel que lhe dá o comando. Quem copiou os papéis para o projeto perde `mutar` e `mutacoes`, e a mensagem manda despachar o papel do plugin. `SOMBRA_TIPO_RE` (`guarda.ts:618`) continua aceitando as duas formas, porque ali o nome **restringe**.

- **`mutacoes` do implementador:** o diretório é o `cwd` da chamada, ou o de um `cd` literal antes, resolvido como o anel já faz (V `aneis.ts:774`). Checkout principal, worktree de outra task ou `cd` que não se resolve ⇒ negado. É a única exceção que a spec abre a quem não é revisor (REQ-SEG-1, linha 203). Task já concluída, quem recusa é o CLI (T15): a guarda não lê o diário.
- Cópia do CLI em desenvolvimento neste repositório: negada direto no shell; roda por `node --test` (decisão 3).
- `claude` com `/gabarito retomar` ou `/gabarito-mestre:gabarito retomar`: `deny` a subagent, `ask` ao orquestrador. Os demais ficam para a GM-28.

**Vermelho:** `lista-fechada-por-papel` (cada comando de `ESPEC_DO_CLI` × papel × `Bash` e `Monitor`), `comando-novo-nasce-negado`, `registrar-da-sombra-negado`, `piso-da-272` (cada forma que a 2.7.2 nega, copiada dos testes atuais, segue negada), `citacao-so-nas-3-formas` (cada uma, e cada uma com `| bash`, `$(…)` e `> x.sh`), `leitura-por-item`, `fora-da-leitura-por-item`, `leitura-nao-vence-o-piso` (`cat x | grep "loop.mjs fila resolver"` segue negado), `leitura-pelo-pipeline` (os 22 casos da tabela), `leitura-pelo-comando-inteiro` (um caso por item da regra 4), `git-c-so-literal-e-uma-vez`, `segmentar-igual` (a saída de hoje, para todo o corpus da guarda), `mutacoes-so-na-propria-worktree`, `mutacoes-por-papel-e-forma` (implementador, revisor, spike, Sombra, sem prefixo e ausente, cada um direto, com caminho absoluto, `cd` e `bash -c`: só o implementador, na própria worktree, passa), `execucao-por-forma` (absoluto, `cd`, `bash -c`, `nice`, `xargs`, continuação de linha, e as 3 do M7), os 4 casos de papel, `script-de-host-negado`, `exportar-negado`, `abrir-claude-para-retomar`, `acima-do-teto-conservador`. O corpus novo `guarda-comandos.jsonl` roda pelo `dist/guarda.js` real: o atual chama `decidir` e não passa por aqui.
**Falha:** comando acima de 64 KB com um dos nomes ⇒ negado. Erro interno ⇒ `pedirPorExcecao`, como hoje. Nunca `allow`.
**Mutações:** T1a papel ausente recebe a lista do revisor; T1b aceita papel sem prefixo; T1c tira `registrar` da cobertura; T1d citação com `|` passa; T1e `git` inteiro é leitura; T1f comando fora da lista passa; T1g `Monitor` de fora; T1h `--exportar` passa; T1i leitura antes do piso; T1j leitura com pipe olha só o 1º segmento; T1k redirecionar para arquivo não amplia o alcance; T1l grupo não amplia; T1m `git` aceita qualquer opção global; T1n `mutacoes` sem olhar o diretório; T1o `mutacoes` na lista do revisor.
**Muda asserção (P19):**
- `guarda-sombra.test.mjs`: as 3 formas de citação; e **todo subcomando fora da lista do papel**, que hoje passa e passa a ser negado: `proxima`, `anotar` e os nomes que não existem (`:442-451`, `:500-512`, `:599-626`, as formas `node scripts/loop.mjs …` de `:649-655`, `:674-677`), a flag antes do subcomando (`:460`) e o redirecionamento antes dele (`:696`). `fila listar` e `vaga listar` seguem passando, e também o que não é um script coberto (`fumaca-loop.mjs`, `loop.mjs.bak`) ou é leitura (`git add`, `cat … | grep`).
- `guarda-vaga.test.mjs`: `:381` (`proxima`) e as 4 formas de `limites-declarados-do-estado` (`:414-417`). Elas passam a ser negadas pela lista do papel; o comentário da regra antiga, que o teste lê, fica.
- `costura-camadas.test.mjs`: `camadas-concordam-no-subcomando`.

**Limite:** copiar o script para outro nome e rodá-lo em outra chamada continua fora da guarda, como hoje. Alias ou `PATH` trocado antes, também.

### T2 Guarda: flag antes do subcomando e leitura de remoto (REQ-SEG-1, REQ-GRD-1)

**Muda:** `classificar-alvo.ts:330`, `:404` usam `subcomandoDe(args, COM_VALOR)`, que pula o valor das flags conhecidas (`vercel`: `--scope -S --token -t --cwd -A --local-config -Q --global-config`; `gh`: `-R --repo --hostname`). Flag desconhecida antes do subcomando ⇒ procura `promote`, `rollback` ou `pr merge` em qualquer posição e trata como o caso pior. `aneis.ts:601`: `remote` é leitura com resto vazio, `-v`, `--verbose` ou `get-url [--all|--push] <nome>`.

- A forma que publica calada não alarga: `--scope` e `-R` seguem fora dela (V `classificar-alvo.ts:46-49`).
- `git remote -v; git fetch origin` passa inteiro para o orquestrador; para subagent, `fetch` segue negado.
- A mensagem de `.git/config` e de `refs/remotes` passa a citar `loop.mjs refs preparar`, na forma condicional "para preparar a ref de origem". Ela não diz que o comando substitui a operação pedida (emenda 10).

**Vermelho:** `flag-antes-mesmo-veredito` (cada forma com e sem a flag, 2 papéis), `flag-desconhecida-conservadora`, `flag-antes-nao-publica-calada`, `remote-leitura-passa`, `remote-escrita-segue` (`add`, `set-url`, `remove`, `rename`, `set-head`, `prune`, `show`, `update`), `fetch-por-caminho-pergunta`, `mensagem-cita-o-comando`. `TOTAL_CORPUS` sobe com os casos novos.
**Falha:** forma não reconhecida mantém a pergunta.
**Mutações:** T2a não pula o valor de `--scope`; T2b idem `-R`; T2c `get-url` vira qualquer subcomando; T2d flag antes passa a publicar calada.

### T3 Posse nos comandos do dono (REQ-SEG-1)

**Muda:** nos 5 hooks, logo depois da checagem de `agent_id`: `if (!podeTrabalhar(process.env)) return bloquear(…)`. Sem token a função devolve `true` sem tocar o disco (V `vaga.ts:392`).

**Vermelho:** `hook-do-dono-nega-copia` (5 hooks × cópia, sem posse e posse ilegível: `block`, diário com os mesmos bytes), `hook-do-dono-na-dona-grava`, `sem-token-igual`. Pelo script real, com stdin.
**Falha:** `vaga.js` que não carrega, com token ⇒ `block`.
**Mutações:** T3a a T3e tiram a linha de cada hook.

### T4 Contratos da 2.8.0: eventos

| Evento | `dados` (fechado) | Origem |
|---|---|---|
| `task.iniciada` | ganha `dono?: {sessao, pid, inicio, config}`; `pid` e `inicio` nulos juntos | — |
| `task.assumida` | `{task, dono, prova: 'processo_morto' \| 'sem_dono'}` | orquestrador |
| `espera.declarada` | `{motivo, ref ≤200, ate, renovacao: 0 a 2, task?, decisao?}`; motivo da lista da spec; `decisao` = hash da decisão da Sombra que liberou mais uma, e só vale com `renovacao: 2` | orquestrador |
| `espera.encerrada` | `{motivo, task?}` | orquestrador |
| `pausa.declarada` | `{estado: 'pausado' \| 'retomado', motivo ≤300}` | orquestrador |
| `mutacoes.gravadas` | `{task, sha256, total, acrescentadas}` | orquestrador |
| `mutacao.medida` | `{task, nome, resultado: 'morta' \| 'viva' \| 'basal_vermelho' \| 'nao_provada'}` | automático |
| `recurso.limpo` | `{recurso}` | orquestrador |

- **Nenhum conta como progresso**, `espera.encerrada` também: declarar e encerrar em ciclo não zera o `sem_progresso`.
- `loop.pausa` continua sendo do dono: o painel o mostra como "(você)" (V `src/painel.ts:1227`). Por isso a pausa do orquestrador é tipo novo.
- `TaskPlano` ganha `recursos?: string[]`.

**Vermelho:** `formas-gm27-aceita`, `formas-gm27-recusa`, `dono-com-pid-nulo-exige-inicio-nulo`, `decisao-so-com-renovacao-2`, `origem-gm27`, `nenhum-tipo-novo-e-progresso` (um caso por tipo), `iniciada-antiga-segue-valida`.
**Falha:** campo fora da forma ⇒ recusa antes de gravar; na leitura, evento torto não derruba os outros.
**Mutações:** T4a aceita `ate` ausente; T4b aceita `renovacao` 3; T4c `pausa.declarada` com origem dono; T4d `espera.encerrada` conta como progresso.

### T36 Ações novas e o texto da skill

`AcaoLoop` ganha `{tipo:'continuar', task, ponteiro}` e `{tipo:'assumir', task}`; `esperar` ganha os motivos `dono_vivo` e `espera_declarada`. O tipo e a skill vão na mesma task porque `skill-ensina-toda-acao-do-proxima` lê os dois.

A skill tem 20.926 de 20.945 bytes (V). O texto vai a `fila-e-vaga.md`, e ela fica com o ponteiro; antes de cortar, `git grep` do trecho nos testes. Cada ação diz também o que fazer quando o comando recusa.
**Com item na fila**, `comFila` só leva `despachar`, `retomar` e a parada por base alta em `junto` (V `src/fila.ts:648-653`), e as ações novas sumiriam da resposta. `continuar` e `assumir` entram nessa lista.
**Vermelho:** `continuar-e-assumir-vao-em-junto`, `skill-continuar-e-assumir`, `skill-diz-a-saida-da-recusa`, `skill-no-limite-de-bytes`.
**Falha:** nenhuma em execução: é tipo, texto e a lista do `junto`.
**Mutações:** T36a tira `assumir` do texto; T36b tira a saída da recusa; T36c `assumir` fora do `junto`.

### T5 CLI: ligação e `refs preparar` (REQ-SEG-2)

**Muda:** `ESPEC` (`loop.mjs:216`) e `executar` ganham `refs`, `assumir`, `mutar`, `mutacoes`, `recurso` e `esperar`, cada um num módulo com dependências injetadas, como `loop-vaga.mjs`. Quatro módulos nascem só com `nao_implementado`, rc 1, ligados ao despacho: `loop-dono`, `loop-mutacoes`, `loop-recurso` e `loop-espera`. T11, T15 e T17 preenchem os seus sem tocar `loop.mjs`; T8 e T33 tocam os dois.

`refs preparar`: lê `ls-remote --symref origin HEAD`, busca a branch padrão se falta e cria `refs/remotes/origin/HEAD`. Ref que já existe, mesmo diferente, não muda: a saída diz a diferença. `abrir` ganha `aviso` com o comando quando `lerConfigOrigin` diz `sem refs/remotes/origin/HEAD` (V `lib/config.mjs:95-105`).

**Vermelho:** `refs-cria-o-que-falta`, `refs-nao-move-existente`, `refs-sem-remoto-recusa`, `refs-rede-falha-nada-muda`, `abrir-avisa-sem-origin-head`, `modulo-vazio-recusa`, `varredura-do-espec` (os comandos novos nas listas de `comando-dono` e `loop-cli-5`).
**Falha:** rede ou remoto fora ⇒ `refs_nao_preparadas`, 0 refs novas.
**Mutações:** T5a sobrescreve ref existente; T5b `abrir` sem aviso; T5c falha do `ls-remote` vira sucesso.

### T6 Refs ausentes: cartão e doctor (REQ-SEG-2)

1 linha no cartão e 1 item no doctor, com o que fica desligado (autonomia, `permitidos`, Sombra) e `loop.mjs refs preparar`.
**Vermelho:** `cartao-sem-origin-head`, `doctor-sem-origin-head`, `com-a-ref-nada-muda`, `config-ausente-na-ref-e-outro-aviso`.
**P19:** `harness-doctor-loop.test.mjs:836-860` lê **todo** aviso do doctor e recusa texto com comando para colar (`.mjs`), salvo uma exceção. O item novo cita `loop.mjs refs preparar`: o teste ganha a 2ª exceção, só para este item. O arquivo também é da T36, por isso a dependência. Três testes copiam o doctor com uma lista fixa de `lib/` (`harness-doctor-loop:498`, `harness-doctor-aviso-update:285`, `cartao-sessao:48`): nenhum `import` novo no doctor, a leitura da ref já está em `lib/config.mjs`. O item fica fora de `NOVAS_1_1_0`, que `harness-doctor-110` compara inteira.
**Falha:** git que falha ⇒ "não conferido", nunca "presente".
**Mutações:** T6a linha some; T6b mesma mensagem para ref ausente e arquivo ausente.

### T7 Núcleo: dona da task e espera (REQ-DNO-1, REQ-DNO-2, REQ-ESP-1)

**Muda:** `loop.ts:388-515`. `Sinais` ganha `donos?: Record<task, 'minha' | 'minha_de_antes' | 'viva' | 'morta' | 'sem_dono'>` e `agora?`. Sem `donos`, nada muda: os testes puros atuais seguem.

**A dona só vale para task em voo.** Duas regras exportadas, usadas por núcleo, CLI, Stop e mod:

- `presaPorOutra(estado, situacao)` = em voo **e** `viva`.
- `soAlheia(...)` = há task em voo `viva` de outra **e** nenhuma em voo é `minha` ou `minha_de_antes`.

Task `concluida`, `reprovada`, `aprovada` ou `pendente` não tem dona: qualquer sessão recebe o revisor, a correção ou o `integrar`, e quem inicia vira a dona.

| Task em voo, 0 vivos | Agente | Executor orquestrador |
|---|---|---|
| `minha` | `retomar`, como hoje | `continuar` |
| `minha_de_antes` (o mesmo processo, outra conversa) | vivos > 0 ⇒ `continuar`; 0 ⇒ `retomar` | `continuar` |
| `viva` | `esperar{dono_vivo}` | `esperar{dono_vivo}` |
| `morta` | `retomar`; quem grava vira a dona | `retomar` |
| `sem_dono` | `assumir` | `assumir` |

**Várias tasks em voo.** Hoje o núcleo olha só a primeira (V `loop.ts:432`, `ids.find`), e uma alheia esconderia a minha. Passa a percorrer todas, nesta ordem, cada grupo na ordem do plano:

1. `retomar` ou `continuar`, da primeira que admite. Task com a retomada gasta não encobre outra que ainda a tem.
2. `assumir`.
3. `esperar{dono_vivo}` ou `esperar{espera_declarada}`.
4. `parar{nao_conseguiu}` só se nenhuma em voo cai em 1 a 3.

`assumir` e `esperar` só saem se também não há ação livre (integrar, revisar, corrigir, despachar).

**No limite de contexto** (passo 5, `loop.ts:454-470`), com 0 agentes meus vivos, a mesma varredura:

| Entre as em voo, há | Ação |
|---|---|
| `minha` ou `minha_de_antes`, executor orquestrador | `continuar`: pousar perderia o trabalho desta conversa. Termina e então pousa |
| `minha` ou `minha_de_antes` com agente, ou `morta` | `retomar`, como hoje |
| só `viva` e `sem_dono` | `pousar`, se há resto: o trabalho da outra não está aqui, e assumir é trabalho novo |

**Dona:** `donaDaTask(eventos, task)` é o último `task.iniciada` ou `task.assumida` da task, por `ordenar`.

**Esperas:** `esperasVigentes(eventos, agora)` devolve um **conjunto**, com chave (motivo, task ou nenhuma). Em cada chave vale a última declaração; ela sai por prazo vencido ou por `espera.encerrada` da mesma chave, e nunca mexe nas outras.

- Com task: cobre só aquela task. O núcleo a pula e avalia as demais.
- Sem task: cobre a entrega. O que seria `retomar` ou `parar{nao_conseguiu}` vira `esperar{espera_declarada}`; ação livre continua saindo.
- Devolução parcial durante a espera perdoa 1 retomada, pelo caminho do `despacho.negado` (V `loop.ts:352-363`).

**Vermelho:** as duas tabelas inteiras (`dona-matriz`, `dona-no-limite-de-contexto`), `primeira-alheia-segunda-minha`, `primeira-minha-segunda-alheia` (as duas também no limite), `retomada-gasta-nao-encobre-outra`, `so-task-em-voo-tem-dona` (um caso por estado de `EstadoTask`), `dono-vivo-nao-cala-o-resto`, `sem-sinal-igual-a-hoje`, `dona-e-a-ultima-por-ordem`, `duas-esperas-valem-juntas`, `uma-vence-a-outra-segue`, `encerrar-uma-mantem-a-outra`, `espera-da-entrega-nao-para`, `parcial-nao-gasta-retomada`.
**Falha:** situação desconhecida conta como `viva`.
**Mutações:** T7a `viva` vira `retomar`; T7b ignora o executor; T7c `at(0)` na dona; T7d espera vencida ainda vale; T7e `sem_dono` reabre; T7f `presaPorOutra` sem olhar o estado; T7g task de outra impede o pouso; T7h volta ao `ids.find`; T7i esperas por `at(-1)`.

### T8 CLI: `iniciar` grava a dona (REQ-DNO-1, REQ-DNO-2)

**Muda:** `loop.mjs:2549` e `loop-dono.mjs`. Só isto, mais as fixtures: nenhuma recusa nova e nenhuma mudança no `proxima`.

- A sessão vem de `--sessao` ou `CLAUDE_CODE_SESSION_ID`; sem nenhuma, `sessao_ausente`. O evento continua gravado na sessão `loop`: a dona vai no campo `dono`, e `recusarSePublicada` segue igual (V `loop.mjs:152-157`).
- `dono.config`: 12 primeiros dígitos do sha256 do caminho real da pasta de config (decisão 2). Processo que não se lê ⇒ `pid` e `inicio` nulos juntos.
- `iniciar` chama `avisosDoIniciar(c, task, papel)`, de `loop-dono.mjs`, e junta o que vier ao `aviso`. Nesta task ela devolve lista vazia; a T28 a preenche sem tocar `loop.mjs`.
- **Fixtures.** A recusa quebra todo teste que chama `iniciar` sem sessão. **A sessão vai em todo comando, e não só no `iniciar`:** `concluir`, `veredito`, `proxima` e os demais também. Dada só no `iniciar`, esta task fica verde e o vermelho aparece na T33, quando `concluir` sem sessão recusa `dono_vivo`.
  - O helper (`_loop-cli-helpers.mjs`) apaga a variável hoje (V `:114`). Passa a dar `S1` a todo comando, pelo **ambiente**: por `--sessao` mudaria a autoria do evento. `--sessao` e o `extra` do teste vencem. `S1` é a sessão que os testes do Stop e do `proxima` já usam.
  - Quem chama o CLI por `spawn` próprio dá a sessão a todo comando: `anel-worktree` (`envCli`), `liberar-teto`, `painel-cli`, `comando-dono` e as caminhadas.
  - Caminhada que troca de sessão dá a **corrente**. Em `fumaca-gm26`, o que vem depois do `/clear` usa `S2`, inclusive `abrir` e `concluir T2` (`:77`, `:86`). Em `fumaca-loop`, a sessão do cenário muda a cada `/clear`, e o `proxima` final, que tem `spawn` próprio (`:584`), também a recebe.
  - Teste que prova a **ausência** de sessão tira a variável.
  - Os 4 arquivos de `e2e/` que montam cenário à mão também dão a sessão. A suíte não os executa nesse modo.
- **Muda asserção (P19):**
  - `iniciar-sem-sessao-avisa` (`loop-contexto.test.mjs:374`) vira `iniciar-sem-sessao-recusa`: rc 1, `sessao_ausente`, nada gravado. O aviso de `loop.mjs:1744` sai.
  - O campo `dono` entra na comparação da `task.iniciada` em `loop-cli.test.mjs:357`, `:369`, `:388`, `loop-cli-3.test.mjs:1257` e `loop-cli-5.test.mjs:1474`.
  - Com `S1` em todo comando, mudam `loop-contexto.test.mjs:296` e `:357`, que passam a dizer de que sessão é cada comando, e `:445` e `:596`, que provam a ausência e tiram a variável.
- **O `teste_afetado` roda duas vezes, com e sem `CLAUDE_CODE_SESSION_ID`.** Dentro do Claude a variável existe e esconde o erro; na CI, não.

**Vermelho:** `iniciar-grava-a-dona` (os 4 campos, pelo comando real), `iniciar-sem-sessao-recusa`, `processo-ilegivel-grava-nulos`, `dono-sem-caminho-de-conta`, `publicada-nao-muda`, `proxima-igual-com-dono-gravado`, `iniciar-leva-o-aviso-do-ponto`.
**Falha:** recusa antes de gravar.
**Mutações:** T8a sem `dono`; T8b grava o caminho da conta; T8c `pid` sem `inicio`; T8d autoria vira a sessão.

### T38 Leitura única de processos e sessões (REQ-DNO-1)

- **Processos:** `tabelaDeProcessos()` em `vaga.ts` roda **1** `ps -A -o pid=,ppid=,lstart=,comm=`, com `LC_ALL=C` e `TZ=UTC`. `processoDaSessao`, `processoMorto` e `identidade` aceitam a tabela pronta. Nesta máquina ela veio inteira: 867 de 867 linhas lidas.
- **Nome, com a caixa exata:** `claude`, `claude` seguido de espaço ou hífen, ou um nome que seja só a versão (`2.1.352`). Hoje a regra ignora a caixa e aceita qualquer `N.N.N`: `Claude`, `Claude Helper` e `iTermServer-3.7.7` passam por `claude` (o último, vivo nesta máquina). O `Claude.app` está instalado aqui; não vi o processo dele.
- **Sessões:** `lib/agentes.mjs` é a única leitura de `claude agents --json`, uma por conta, com prazo de 2 s. Devolve `{conta, ok, sessoes[]}` por conta e **não descarta entrada sem `id`**. Casa por `pid` ou `sessionId`. `loop-vaga.mjs` passa a usá-la, e só ele filtra por `id`, para os atos que precisam dele.
- Contas conhecidas: a da sessão e a de cada vaga registrada.
- **Muda asserção (P19):** `ps-travado-nega-antes-do-hook` (`guarda-vaga.test.mjs:424-449`). No modo `so-p`, `ps -A` responde e `ps -p` trava: o início já vem na tabela, o `ps -p` não é mais chamado, e a **dona passa a ser aceita**. A cópia segue negada. No modo `tudo`, as duas seguem negadas, no mesmo prazo. A T1 também muda esse arquivo, por isso a dependência.

**Vermelho:** `um-ps-para-n-donas`, `inicio-em-outro-idioma`, `iterm-nao-e-claude`, `app-claude-nao-e-claude` (`Claude` e `Claude Helper`), `sessao-sem-id-aparece`, `conta-ilegivel-e-dita`, `vaga-igual-depois-da-troca`.
**Falha:** `ps` que estoura ⇒ tabela nula: ninguém é dado como morto. Conta ilegível ⇒ `ok: false`, nunca lista vazia.
**Mutações:** T38a descarta sem `id`; T38b ilegível vira vazia; T38c regex antiga; T38d 1 `ps` por dona; T38e ignora a caixa.

### T33 CLI: `assumir` e recusas da dona (REQ-DNO-1, REQ-DNO-2)

**Muda:** `loop.mjs:1429` (sinais), `:2549-2620` e o `parar`; `loop-dono.mjs`; `loop-aprendizado.mjs:219`.

- **Recusa `dono_vivo`:** em `iniciar`, `concluir`, `bloqueio`, `veredito`, `reabrir` e `parar nao_conseguiu`, só quando `presaPorOutra` (T7) diz sim. É a mesma função que o `proxima` usa.
- `sem_dono` em voo: `reabrir` e `parar nao_conseguiu` pedem `assumir`; `concluir` e `veredito` seguem, porque terminam o que já corria.
- `pousar` ignora task em voo de outra dona viva, como o núcleo.
- `proxima` de sessão em `soAlheia` não anota os itens como vistos (`loop.mjs:1849`): a anotação dela, somada ao turno da dona, suspenderia as tasks novas da dona.

**`assumir <task>`** exige as duas condições:

| Condição | Aceita | Recusa |
|---|---|---|
| A dona | `morta` (a tabela de processos não tem o `pid`, ou tem outro início), ou evento sem `dono` | `viva`: `dono_vivo`. Sem leitura, com ou sem `pid` gravado: `dona_ilegivel` |
| Outra sessão viva no checkout | Toda conta conhecida foi lida e nenhuma outra sessão tem este checkout como `cwd` | Há outra: `sessao_viva_no_checkout`. Conta da dona fora das conhecidas, ou alguma conhecida sem leitura: `conta_nao_consultavel` |

- Evento sem `dono` não diz a conta. Aí entra uma 3ª checagem: processo `claude` vivo que nenhuma conta lida explica ⇒ `conta_nao_consultavel`. Ficam fora os auxiliares `bg-spare` e `bg-pty-host`. Nesta máquina havia 14 processos com nome aceito pela regra atual e 4 sessões listadas, então a checagem recusa com frequência quando duas contas estão em uso; é o lado seguro.
- **Saída de cada recusa, na mensagem:** fechar a outra sessão, `vaga registrar` a partir da outra conta, para ela ficar consultável, ou `esperar --motivo coordenacao`. `assumir` recusado não volta em laço: o Stop cobra 1 vez (T9).

**Dona sem processo legível conta como viva**, como na spec. Com o mesmo `sessionId`, é `minha`: `--resume` mantém o id (M, 5 de 5). Com outro `sessionId`, ninguém a solta nesta task: `assumir` e `liberar` recusam. A única saída sem prova é a confirmação do dono (REQ-DNO-1, linha 219), que a T39 entrega.

Atualizar para a 2.8.0 **sem task em voo** evita o evento sem `dono`: a spec já pede a troca só entre entregas (linha 475). Vai no CHANGELOG.

**Vermelho:** com processos reais: `dona-viva-nada-gravado`, `iniciar-e-proxima-na-mesma-regra` (A viva conclui T1; B recebe o revisor no `proxima`, `iniciar T1 revisor` aceita, e o `proxima` seguinte avança), `toda-acao-do-nucleo-e-aceita` (para cada ação, o comando dela no mesmo diário), `dona-morta-retoma-e-troca`, `dona-depois-do-clear-continua`, `evento-sem-dono-pede-assumir`, `assumir-recusa-com-sessao-viva`, `assumir-com-outra-conta` (dona e sessão vizinha), `assumir-ve-sessao-sem-id`, `assumir-conta-sem-leitura`, `assumir-dona-ilegivel-recusa`, `liberar-recusa-dona-ilegivel-ate-a-t39`, `proxima-alheia-nao-anota-a-fila`, `filho-p-nao-e-a-dona`, `dois-assumir-um-ganha`, `pousar-ignora-task-de-outra`.
**Falha:** nada é gravado em nenhuma recusa. Dois `assumir` juntos: relê depois do append, e só o primeiro, por ordem, é a dona.
**Mutações:** T33a `assumir` sem prova; T33b ilegível vira morta; T33c `reabrir` sem checar; T33d recusa também em `concluida`; T33e conta sem leitura conta como vazia; T33f casa por `id`; T33g ignora a 3ª checagem; T33h anota a fila em `soAlheia`.
**P19:** casos que fixam a órfã sem dona em `loop-cli-4`, `-5`, `loop-contexto`, `loop-fila` e `liberar-teto`; e os que chamam `reabrir`, `parar nao_conseguiu` ou `proxima` depois de um `iniciar`: `loop-cli.test.mjs:550`, `:563`, `:573`, `comando-dono.test.mjs:185`, `serial-com-cli.test.mjs:128` e `stop-fila.test.mjs:203`, `:214`, `:320`. A identidade da sessão vem de `--sessao` ou do ambiente, como na T8, que já a deu a todo comando dos testes. A exceção de lá vale aqui: teste que prova a ausência tira a variável.
- **Caminhadas:** `fumaca-gm26` e `fumaca-loop` estão no escopo, para o comando que ainda faltar; `fumaca-e3`, `-e4`, `-e5`, `-gm14` e `anel-worktree` rodam.
- **`assumir` consulta `claude agents`.** `comando-dono.test.mjs` varre todo o `ESPEC` com o `PATH` da máquina (`:157-176`, `:573-592`): as duas varreduras passam a usar o `claude` falso que o arquivo já tem (`:90`). `assumir` confere a posse e a forma antes de consultar: `loop-vaga-cli` (`:234`) e `loop-cli-5` (`:1093`) exigem 0 chamadas.
- **O `teste_afetado` roda duas vezes; a 2ª com a dona ilegível**, sem a variável de sessão e com um `ps` falso em primeiro no `PATH` (`test/fixtures/gm27/ps-ilegivel/ps`), que sai com **rc 2 e um texto em stderr**. Com rc 1 e saída vazia, `lerProcesso` entende morto, e não ilegível (V `src/vaga.ts:255`). Dentro do Claude há um `claude` acima do teste, as sessões do cenário têm o mesmo processo, e a dona é `minha_de_antes`; na CI ela é ilegível e conta como viva. Sem a 2ª rodada, o gate local passa e o PR fica vermelho. Ficam fora dela `loop-dono`, `loop-vaga-cli`, `sessao-recusada` e `painel-medir` (`medir-nega-copia`, `:1534`), que usam processos reais e já falham assim na 2.7.2; seguem na 1ª.

### T35 Painel recebe a dona (REQ-DNO-1, REQ-DNO-2)

`estadoDoPainel` (`scripts/painel.mjs:754`) calcula `donos` pela função da T33 e os entrega, com a hora, às chamadas de `painel.ts:1192` (trava longa) e `:1331` (ação do loop). As outras duas chamadas com `SINAIS_NEUTROS` não mudam: `painel.ts:627` e `scripts/painel.mjs:885` só perguntam se o diário é válido ou se acabou. O mesmo vale para `loop.mjs:646`.
**Vermelho:** `trava-longa-com-dona-viva` e `trava-longa-com-executor` (retomada gasta, 31 min: sem trava), `trava-longa-da-dona-igual`, `painel-igual-ao-proxima` (os dois no mesmo diário), `painel-leitura-falha-sem-trava`, `goldens-iguais`.
**Falha:** sem leitura de processos, as donas contam como `viva`, e sai um aviso.
**Mutações:** T35a não passa `donos` à trava; T35b não passa à ação do loop; T35c falha vira `minha`.

### T9 Stop só age pela dona (REQ-DNO-1, REQ-DNO-2)

`stop-loop.mjs:595-860` passa `donos` e `agora` ao núcleo, pela função da T33.

**Uma regra só.** Se `soAlheia` (T7) é verdade, o Stop **só avisa**: não dá `block`, não conta e não grava nada. Havendo ação livre, o aviso a cita. Em todo outro caso, inclusive sem nada em voo, o Stop segue como hoje.

- **A checagem vem antes de `marcarTurno`** (`stop-loop.mjs:619`), e não só antes do `loop.parar` (`:833`). `marcarTurno` soma um turno ao estado da fila em todo Stop (V `loop-fila.mjs:64-71`), e 2 turnos sem tratamento suspendem as tasks novas (spec, linha 163): a auxiliar atrapalharia a dona por ali.
- O contador é 1 arquivo por checkout (`.harness/stop-contador.json`): por isso a auxiliar também não pode tocá-lo.
- `stop.ts:43`: `assumir` e `continuar` entram na regra de 1 `block` por ação. Sem isso, cairiam no `block` sem fim (V `:50`).
- **Tempo:** 1 `ps` por Stop, de até 1,5 s, para todas as donas. Em sessão de vaga, `podeTrabalhar` usa a mesma tabela. O hook vence em 5 s.
- **Limite:** entre tasks, sem nada em voo, a auxiliar ainda conta. A spec só protege task em voo.

**Vermelho:** `stop-auxiliar-nao-grava` (T1 alheia em voo e **T2 livre**, 4 Stops: diário, contador **e estado da fila** com os mesmos bytes, 0 `block`, e o aviso cita T2), `stop-auxiliar-sem-livre`, `stop-com-minha-e-alheia-segue`, `stop-sem-nada-em-voo-igual` (T1 integrada, T2 e T3 prontas: mesmo `block`, mesmo contador, e `sem_progresso` no 4º), `stop-conhece-toda-acao` (um caso por tipo de `AcaoLoop`: nunca 2 `block` iguais), `stop-executor-orquestrador-nao-para`, `stop-ps-travado-responde-no-prazo`, `stop-um-ps`, `stop-igual-ao-proxima`.
**Falha:** `ps` travado ⇒ donas contam como vivas e o Stop avisa.
**Mutações:** T9a não passa `donos`; T9b cala sem nada em voo; T9c conta na auxiliar; T9d `assumir` fora da regra de 1 vez; T9e checagem depois de `marcarTurno`; T9f `block` com ação livre na auxiliar.

### T10 Mod só age pela dona (REQ-DNO-1, REQ-DNO-2)

`codigoPonte` (`src/pouso.ts:339`) ganha a op `donos`, que roda a função da T33 no processo filho; a identidade vem do ancestral `claude`, porque `CLAUDE_PID` não chega a ele (M, GM-31 M2). `recuperarOrfas` (`:853`), `desfazerNegados` (`:817`), `recomecarLoop` (`:1027`) e `pararDoNucleo` só gravam com a task `minha`, `minha_de_antes` ou `morta`. As 4 chamadas do núcleo no mod (`:572`, `:587`, `:597`, `:864`) recebem `donos` e `agora`; o pouso ignora task de outra dona viva. `isInteractive` não é critério.
**Vermelho:** `mod-auxiliar-nao-reabre` (4 turnos), `mod-dona-recupera`, `mod-executor-nao-para`, `mod-dona-morta-assume-e-reabre`, `mod-ponte-falha-nao-reabre`, `mod-nao-interativo-pode-ser-dona`, `mod-pousa-com-task-de-outra`.
**Falha:** ponte que falha ⇒ não grava e avisa 1 vez.
**P19:** `fumaca-loop` roda o mod real com reaberturas e `nao_conseguiu`; por isso o teste e a caminhada estão no escopo daqui, e não no da T9, que só os roda.
**Mutações:** T10a ignora a op; T10b falha da ponte vira `minha`; T10c `recomecarLoop` sem checagem.

### T11 Gate: recurso restaurado (REQ-GAT-1)

**Muda:** `gate-task.mjs:380-424`. A mutação aceita `restaurar` (comando); a config aceita `gates.restaurar: [{arquivo, recurso, comando, conferir}]`, lida da worktree como as suítes. Suíte e task aceitam `recursos`.

**`aplicarMutacao({wt, m, basal, restaurar, rodar})`** nasce aqui, exportada, e é a única que aplica mutação, no gate e no `mutar` (T15). `basal` é `{rc, ms}` do mesmo teste sem mutação; o gate já o mede (V `gate-task.mjs:385-401`). Ela classifica:

| Resultado | Quando | No gate |
|---|---|---|
| `basal_vermelho` | `basal` ausente ou com rc ≠ 0. A mutação **não é aplicada** | Reprova, como hoje |
| `viva` | rc 0 | Reprova |
| `nao_provada` | rc ≠ 0 em menos de 25 % do tempo do basal (V `gate-task.mjs:58`) | Alerta, como hoje; não reprova |
| `morta` | O resto | Conta |

Por mutação: grava o arquivo, roda o teste; no `finally`, regrava o arquivo **e** roda o restauro; confere. No fim, 1 repetição do teste sem mutação por par de teste e recurso.

| Situação | Efeito |
|---|---|
| Restauro com rc ≠ 0, prazo vencido ou repetição vermelha | REPROVADO; marca `sujo/<projeto>.<recurso>.json` na pasta de estado da máquina, com recurso, comando, o arquivo original e o `pid` e início do gate |
| Gate de qualquer clone **do mesmo projeto** usa recurso com marca de gate **vivo**, que não é ele | Não restaura, não tira a marca e não mede: `recurso_em_uso`, com o `pid`. Não é REPROVADO: a task continua aprovada, e repetir é seguro |
| Idem, com marca de gate morto | Restaura antes de medir; não conseguiu ⇒ REPROVADO com o motivo, 0 mutações |
| Arquivo original sumiu | Aponta `loop.mjs recurso limpar <nome>` |
| `recurso limpar` | Roda `conferir`; rc 0 tira a marca e grava `recurso.limpo`; sem `conferir` declarado, recusa |

**`<projeto>`** = 12 dígitos do sha256 do commit raiz da linha principal (`rev-list --first-parent`, o último). É igual em todo clone e não depende da URL, que num clone local é um caminho. Clone raso não tem o commit raiz ⇒ `projeto_ilegivel`, e o gate com recurso reprova indicando `git fetch --unshallow`. A pasta de estado é por usuário, não por projeto (V `vaga.ts:43-51`): sem isto, um projeto rodaria o restauro do outro. Comando de marca de outro projeto nunca é executado.

**Regras fechadas na leitura prévia (emenda 13):**
- Nome do recurso: o campo `recurso` da mutação ou, sem ele, o da entrada de `gates.restaurar` que casa com o arquivo. Mutação com `restaurar` e sem nenhum dos dois ⇒ reprova antes de mutar, pedindo o recurso. A T12 usa a mesma regra.
- Comando da mutação e da config ao mesmo tempo: vale o da mutação.
- Padrão de arquivo: caminho relativo à raiz com `*` (não passa de `/`) e `**`. Duas entradas que casam com recursos diferentes, ou o mesmo recurso com `conferir` diferentes ⇒ config torta, reprova com o motivo. Uma função só, em lib/restauro.mjs, que a T12 reusa.
- Prazo do restauro e da conferência: 600 s, constante única em lib/restauro.mjs, igual ao padrão de comando de entrega (`TIMEOUT_PADRAO_S`, entrega.ts:33). Não medido; declarar no cabeçalho.
- Arquivo original: a marca guarda o caminho relativo, a raiz do clone e o sha256 dos bytes originais, nunca o conteúdo. O comando roda na raiz do clone da marca se o arquivo lá tem esse sha256; senão na do gate atual, se lá tiver; senão conta como arquivo sumido. Nunca roda com bytes diferentes.
- `<projeto>`: commit raiz a partir de HEAD, com `rev-parse --is-shallow-repository` antes.
- Marca criada de forma exclusiva; só é retirada por quem a criou, por quem a restaurou ou por `recurso limpar`, e só se os bytes ainda são os lidos. Fica até a repetição final verde do recurso.
- A conferência da marca vem antes da 1ª suíte, quando a suíte ou a task declara o recurso.
- `recurso_em_uso`: `avaliar` lança, e o `integrar` de hoje dá `gate_erro`, sem merge, com `recurso_em_uso`, o recurso e o pid no texto, nunca o caminho do clone. A task segue aprovada.
- `recurso limpar`: lê a config da raiz do checkout em que roda. Sem marca ⇒ recusa `sem_marca`, rc 1, nada roda nem grava. Com conferência verde, grava `recurso.limpo` e depois tira a marca. Marca de gate vivo ⇒ `recurso_em_uso`.
- A T11 aceita `recursos` da task em `avaliar`; a T14, que já muda o loop.mjs, passa a entregá-lo no `integrar`.

**Vermelho:** `sem-basal-nao-aplica`, `basal-vermelho-nao-aplica` (o arquivo não chega a mudar), `quatro-resultados`, `tempo-zero-segue-alerta-no-gate`, `gate-igual-sem-restaurar`. Com banco falso em arquivo: `marca-de-gate-vivo-nao-se-toca` (B não restaura, e a marca de A fica depois que A morre), `sujo-de-outro-projeto-nao-vale` (mesmo nome de recurso: 0 comandos do outro e a marca dele intacta), `projeto-igual-entre-clones`, `clone-raso-reprova-com-recurso`, `restaura-depois-de-cada-mutacao`, `restaura-quando-o-teste-lanca`, `restauro-falho-marca-sujo`, `sujo-visto-por-outro-clone`, `sujo-restaura-antes`, `marca-nao-cita-o-clone-no-diario`, `limpar-so-com-conferencia`, `sem-restaurar-igual`, `cadeia-sql` (o caso da #80: 2 mutações do mesmo arquivo e o gate seguinte verde).
**Falha:** marca ilegível conta como sujo. Gate morto no meio: a marca é gravada **antes** da mutação e tirada depois do restauro conferido.
**Mutações:** T11a restauro fora do `finally`; T11b marca só depois da falha; T11c marca ilegível vira limpo; T11d sem repetição final; T11e `limpar` sem conferir; T11f chave só com o nome; T11g sem basal, aplica assim mesmo; T11h restaura com o dono da marca vivo.

### T12 Plano: restauro e título conferidos (REQ-GAT-1, #84)

`conferirExecutavel` chama `validarPlano` e inclui a recusa como problema da task. Mutação em arquivo que casa com um padrão de `gates.restaurar` sem comando próprio nem da config, ou que está em `gates.banco` (lista de padrões) sem restauro ⇒ `mutacao_sem_restauro`. `plano.ts` valida e preserva `recursos`.
**Vermelho:** `titulo-41-colunas-recusa`, `mutacao-de-banco-sem-restauro-recusa`, `recursos-preservados`, `plano-antigo-igual`, `gates-restaurar-torto-recusa`.
**Falha:** config torta ⇒ problema da config, 1 vez.
**Mutações:** T12a não chama `validarPlano`; T12b recusa vira aviso; T12c descarta `recursos`.

### T13 Gate: contagem e suíte guardada (REQ-GAT-2)

`contagem` (`gate-task.mjs:168`) tira o prefixo de monorepo (`v/a test: `, `pkg:test: `), lê o resumo do Playwright (`N passed`, `N failed`, `N flaky`) e soma as cadeias mistas. Formas que a S5 mostrou sem resumo (`json`, `junit`, `tap`, `github-actions`) seguem sem contar, e a mensagem diz qual reporter usar.

Suíte verde sem contagem reprova, e o resultado fica guardado no próprio checkout (`.harness/contexto/`), por árvore do git, comando, `recursos` e **ambiente**. Ambiente = versão do node; `PATH`, `NODE_OPTIONS`, `CI`, `TZ` e `LANG`; e, de cada arquivo ignorado pelo git fora de `.harness/` e `.tmp-gabarito/`, caminho, tamanho e data, sem ler o conteúdo. De pasta ignorada (`node_modules`) entram a data dela e os manifestos de instalação. Tudo vira 1 hash. **Fica de fora da chave o que a própria suíte escreveu** (`coverage/`, cache): o gate lê tamanho e data dos ignorados antes e depois de rodar, e guarda na entrada a lista do que mudou. Sem isso, a suíte mudaria a própria chave e nunca seria reaproveitada. Manifesto de instalação nunca sai da chave; se a suíte o muda, ela não é guardada. Só `recursos: []` é reaproveitada; sem declaração, ou com recurso, roda sempre. A saída guardada é recontada, não o veredito.

**Vermelho:** `amostras-da-s5` (as 30, copiadas para `fixtures/gm27/saidas.json`, com o esperado novo), `playwright-com-falha-reprova`, `cadeia-soma-os-tres`, `texto-de-fixture-nao-conta`, `guardada-recontada-sem-rodar`, `sem-recursos-roda-sempre`, `arvore-mudou-roda`, `env-trocado-roda`, `dependencia-trocada-roda`, `suite-que-escreve-ignorado-e-reaproveitada`, `suite-que-mexe-no-manifesto-nao-e-guardada`, `chave-nao-guarda-valor` (só o hash vai ao arquivo), `vermelha-nunca-guardada`.
**Falha:** cache ilegível ⇒ roda.
**Mutações:** T13a ignora `N failed`; T13b guarda com `recursos` ausente; T13c chave sem a árvore; T13d cadeia conta só o primeiro; T13e chave sem os ignorados; T13f o que a suíte escreveu entra na chave; T13g o manifesto sai da chave.

### T14 Integrar com merge e mutações divergentes (REQ-GAT-3, REQ-GAT-4)

| Base ancestral da task? | Merge na task? | Faz |
|---|---|---|
| Sim | — | Sem rebase |
| Não | Não | `rebase`, como hoje |
| Não | Sim | `rebase --rebase-merges` |

- Linha principal: `origin/<entrega.base>` depois de 1 `fetch` do CLI. Falhou ⇒ `linha_principal_ilegivel`, nada é integrado (só em task com merge).
- Com merge, commit alcançável pela linha principal sai do escopo, do padrão de commit e da varredura de segredo.
- Cada merge é comparado com `git merge-tree --write-tree` dos mesmos pais. Arquivo em conflito ou diferente do automático precisa estar no escopo e vai listado em `relato` e no item do revisor.
- **Mutações (GAT-4):** depois de `carregarMutacoes` (`:1067`), compara três versões do arquivo: a do **ancestral comum** entre a branch da entrega e o commit revisado (`git merge-base`), a da base e a do commit revisado. A base mudou desde o ancestral **e** difere do revisado ⇒ `mutacoes_divergentes`, e nada é integrado. Base parada desde o ancestral ⇒ vale o revisado (#60).
  - O ponto não é o `gabaritoBaseSha` do `abrir`: com ele, a task que já trouxe a base seria recusada para sempre.
  - A comparação é feita com o commit revisado, antes de qualquer rebase.
  - **Só com o arquivo no escopo da task.** Fora dele o gate já lê a árvore principal (V `:1063-1081`), e não há o que divergir.
- **A recusa lista as que faltam e as que mudaram** (mesmo nome, conteúdo diferente), por nome. **Saída, na mensagem:** trazer a base para a task (`git merge -m "chore(<entrega>): traz a base da entrega" <branch da entrega>` na worktree; o assunto padrão do git, "Merge branch…", reprova no padrão de commit do gate), `concluir <task> --motivo gate`, e revisor novo. Copiar só as que faltam não basta: sem trazer a base, o ancestral não anda. O comando `mutacoes` também não serve: recusa task já concluída.
- Da GM-28 em diante, mudança que veio de `plano corrigir` ou `emenda aplicar` não é divergência (spec, linha 244). Aqui esses comandos ainda não mudam a base, e recusar é o lado seguro.
- **`iniciar <task> revisor`** devolve `mutacoes: {total, acrescentadas}`, do último `mutacoes.gravadas` da task (T15): o revisor vê o que entrou por comando mesmo quando o arquivo está fora do diff.

**Vermelho:** em repositório real: `task-com-merge-ate-integrada` (a T6 do PBI-4), `fora-do-escopo-ao-lado-do-merge-reprova`, `conflito-com-um-lado-aparece`, `conflito-fora-do-escopo-reprova`, `base-ancestral-sem-rebase`, `rebase-merges-preserva`, `fetch-falha-nao-integra`, `base-8-task-5-recusa`, `task-8-base-5-antiga-integra`, `task-trouxe-8-e-acrescentou-1-integra-9`, `divergente-lista-faltam-e-mudaram`, `divergente-fora-do-escopo-nao-recusa`, `divergente-pela-saida-dita-integra` (segue a mensagem, com o merge da base, até `task.integrada`), `iniciar-revisor-traz-mutacoes`, `sem-merge-igual`.
**Falha:** `devolver` (`:1110`) segue valendo em todo erro depois de mexer na branch. `merge-tree` indisponível ⇒ recusa, nunca pula a comparação. `--write-tree` pede git 2.38: conferir a versão no início (H: versão mínima não fixada hoje).
**Mutações:** T14a rebase com base ancestral; T14b sem `--rebase-merges`; T14c pula a comparação; T14d linha principal é a branch da entrega; T14e divergência vira aviso; T14f compara só base e revisado; T14g usa o sha do `abrir` no lugar do ancestral comum; T14h recusa também fora do escopo; T14i lista só as que faltam.

### T15 Mutar e gravar mutações pelo CLI (REQ-GRD-4, REQ-GRD-5)

**`mutar <task> (<nome> | --arquivo <json>)`**, nesta ordem:
1. Espelho: worktree destacada temporária (modo 0700) no sha do último `task.concluida`.
2. **Ambiente da worktree da task:** copia para o espelho os arquivos ignorados pelo git (`node_modules`, `.env`…), por clonagem do sistema de arquivos quando há, mantendo os links relativos. Link, e não cópia, levaria o teste de volta ao código da worktree. Link absoluto que aponta para a worktree ⇒ `espelho_compartilhado`, recusa. Nada é impresso, e a cópia sai com o espelho.
3. **Basal:** o teste roda no espelho sem mutação. Vermelho ⇒ `basal_vermelho`, com a saída em arquivo.
4. `aplicarMutacao` da T11, com o basal medido no passo 3 e o restauro. Os quatro resultados são os dela.

Só `morta` conta como prova; os outros três saem com rc 1.

**`mutacoes <task> --de <arquivo>`:** valida pela mesma regra de `plano-executavel`; cria ou acrescenta, e grava `mutacoes.gravadas` (T4). **Repetição depois de evento que falhou:** o arquivo já está gravado, então o comando compara o `sha256` dele com o do último `mutacoes.gravadas` da task; diferente, ou sem evento, grava o evento. `acrescentadas` = total de agora menos o total do último evento, ou o total inteiro se não há evento. Teste `mutacoes-repete-e-grava-evento-perdido`.

- **Mesmo nome com conteúdo diferente é troca**, e item a menos é remoção: `mutacoes_so_acrescenta`, com a emenda como saída. Mesmo nome e mesmo conteúdo não conta como acréscimo.
- Grava no caminho do plano: na worktree se está no escopo, senão na raiz principal. **O caminho é resolvido antes de gravar**, pasta por pasta: link simbólico que sai da raiz ⇒ recusa, sem gravar.
- Numa worktree de task, só vale a própria. Task `concluida`, `em_revisao`, `aprovada` ou `integrada` ⇒ recusa.
- O papel é barrado na guarda (T1), que também só deixa o implementador gravar de dentro da worktree da própria task: do checkout principal, só o orquestrador.
- Não toca o `plano.json` e não é correção de plano, então não pede a Sombra (REQ-GRD-5, linha 262). Acréscimo de `arquivos` ou `teste_afetado` continua no REQ-PLN-1.

**Vermelho:** `mutar-basal-vermelho-recusa`, `mutar-sem-dependencias` (módulo ausente ⇒ `basal_vermelho`), `mutar-com-node-modules-da-worktree`, `mutar-link-relativo-ve-a-mutacao` (monorepo), `mutar-tempo-zero-nao-prova`, `mutar-workflow-sem-tocar-a-worktree`, `mutar-restaura-o-recurso`, `mutar-descarta-quando-lanca`, `mutar-propria-do-revisor`, `mutar-nao-imprime-ignorado`, `mutacoes-cria`, `mutacoes-acrescenta`, `mutacoes-trocar-recusa` (mesmo nome, conteúdo diferente), `mutacoes-remover-recusa`, `mutacoes-grava-evento`, `mutacoes-de-outra-task-recusa`, `mutacoes-concluida-recusa`, `mutacoes-link-para-fora-recusa` (o arquivo, e uma pasta do caminho), `revisor-ve-a-diferenca`.
**Falha:** espelho que não se remove ⇒ `aviso` com o caminho; o resultado medido vale. Nunca `--force`. Evento de `mutacoes` que não se grava ⇒ rc 1, dizendo que o arquivo já mudou.
**Mutações:** T15a pula o basal; T15b basal vermelho vira `morta`; T15c muta na worktree; T15d aceita troca; T15e aceita outra task; T15f pula o restauro; T15g grava sem resolver o link; T15h não grava o evento.
Revisor e prompts deixam de mandar editar arquivo protegido e passam a exigir `morta`.

### T16 Pausa pelo CLI (REQ-GRD-3, REQ-SEG-1)

`.harness/PAUSAR` passa a ser JSON `{autor, motivo, em}`, lido por uma função só, que mora em `src/guarda.ts`; `lib/pausa.mjs` a reexporta para o CLI e o hook. O contrário não serve: a guarda roda de `dist/`, e dois testes copiam só o `dist` (`autonomia-processo.test.mjs:167`, `guarda-adaptador-excecao.test.mjs:22`). A existência continua bastando para pausar: a 2.7.2 lê o arquivo novo como pausa.

| Quem | Pausa | Retoma |
|---|---|---|
| CLI `pausa.mjs pausar\|retomar --motivo` | autor `orquestrador`, grava `pausa.declarada` | só autor `orquestrador`; senão `pausa_do_dono` |
| Mod e hook `pausa-dono.mjs` | autor `dono`, grava `loop.pausa` | qualquer uma |

- Ausência de autor, ilegível, link ou formato antigo ⇒ do dono.
- `negaPorPausa` (`guarda.ts:549`): com **todas** as pausas do orquestrador, passam o `Agent` da Sombra, que segue para `negaSombra`, **e** `Read`, `Grep` e `Glob` de subagent `gabarito-mestre:gabarito-sombra`, que são as 3 ferramentas dela (V `agents/gabarito-sombra.md`). O resto segue negado, e os anéis de segredo continuam valendo. Uma pausa do dono barra tudo. Sem `agent_type`, a leitura é negada.
- `commands/gabarito.md` deixa de escrever o arquivo pelo modelo. `pausa-dono.mjs` entra em `UserPromptExpansion`, com `agent_id`, posse e recusa de `-p`.
- `-p`: pelo argumento do processo de `CLAUDE_PID`, lendo só as opções antes do 1º texto (M, 12 de 12). `--print` é tratado igual (H). Não deu para ler ⇒ recusa e indica o mod. A leitura mora em `lib/sessao-p.mjs`, porque a T39 usa a mesma.

**Vermelho:** `cli-nao-desfaz-a-do-dono` (4 formas), `cli-pausa-e-retoma-a-propria`, `sombra-le-o-brief-na-pausa-do-orquestrador` (pelo adaptador: `Agent`, depois `Read` do brief, `Grep` e `Glob`), `sombra-nao-le-segredo-na-pausa`, `outro-papel-nao-le-na-pausa`, `sombra-negada-na-do-dono` (`Agent` e `Read`), `duas-raizes-uma-do-dono-barra`, `hook-grava-dono`, `hook-recusa-p`, `hook-texto-com-p-no-pedido`, `mod-grava-autor-dono`, `versao-antiga-le-como-pausa`.
**Falha:** escrita que não se confirma na releitura ⇒ "não está pausado", rc 1.
**Mutações:** T16a sem autor vira orquestrador; T16b Sombra passa na do dono; T16c CLI grava `dono`; T16d hook aceita `-p`; T16e libera só o `Agent`; T16f libera a leitura a todo subagent.
**Muda asserção (P19):** `pausar-nega-agent-orquestrador` e `pausar-nega-tudo-subagent` (`kill-switch.test.mjs:56`, `:69`) ganham o caso da pausa do orquestrador; o da pausa sem autor não muda. `commands/gabarito.md` tem o texto fixado em `skills-shell.test.mjs` (`:66`, `:284`) e `texto.test.sh` (`:206-207`, `:485`): os dois estão no escopo.
- `skills-do-dono-sem-invocacao-do-modelo` (`comando-dono.test.mjs:191-201`) tira os nomes de **todos** os matchers de `hooks.json` e lê `skills/<nome>/SKILL.md`. `gabarito` é comando, não skill. O matcher novo segue o molde, `^gabarito-mestre:gabarito$`, e o teste passa a ler `commands/<nome>.md` quando não há skill com esse nome. Dele exige `disable-model-invocation: true`, como das skills do dono, e dispensa só o `name:`. O modelo pausa por `pausa.mjs`.

### T17 Espera declarada: CLI e Stop (REQ-ESP-1)

`esperar --motivo --ref --ate <HH:MM | ISO> [--task]` e `esperar --encerrar <motivo> [--task]`. Prazo no passado ou acima de 4 h ⇒ recusa. `--task` só de task em voo. Chave, vigência e cobertura são as da T7.

**O Stop não tem regra própria de espera.** Ele deixa de contar e de bloquear em dois casos: há espera vigente **da entrega** (sem task), ou o núcleo devolveu `esperar`. Espera de uma task não cala o resto.

**Renovação: por motivo, como a spec manda.** "O mesmo motivo renova no máximo 2 vezes; depois vai à Sombra."

- Renovar = declarar de novo uma chave já declarada, vigente, vencida ou encerrada. Trocar o `ref` não muda a chave.
- A conta é **uma por motivo na entrega**, somando as tasks. Não recomeça com progresso.
- A 3ª recusa e devolve o `sombra.mjs perguntar` montado. Com a decisão dela, `--decisao <hash>` aceita 1 renovação, gravada com `renovacao: 2` e `decisao`: o contrato da T4 segue de 0 a 2. A mesma decisão não serve duas vezes. A conta da 3ª sai do número de declarações do motivo, não do campo.

Não há emenda: contar por task e recomeçar seria mais largo que a spec. Com a saída pela Sombra, o motivo não fica proibido.

**Vermelho:** `espera-5-stops-nao-para`, `espera-vence-e-volta-a-cobrar`, `terceira-renovacao-vai-a-sombra`, `renovacao-soma-por-motivo` (2 tasks), `trocar-o-ref-nao-renova`, `encerrar-e-declarar-conta`, `progresso-nao-zera`, `decisao-libera-uma` (confere `renovacao: 2` e `decisao` no evento), `decisao-usada-recusa`, `ciclo-de-esperas-chega-ao-sem-progresso`, `espera-acima-de-4h-recusa`, `hora-que-ja-passou-e-de-amanha-so-se-couber-em-4h`, `pausa-externa-vira-retomar`, `espera-de-uma-task-nao-cala-as-outras`, `espera-da-entrega-cala-o-stop`, `duas-esperas-pelo-cli`.
**Falha:** relógio ou evento torto ⇒ sem espera.
**Mutações:** T17a sem teto; T17b conta por task; T17c espera vencida cala o Stop; T17d conta por `ref`; T17e encerrar zera; T17f espera de task cala o Stop; T17g decisão reutilizada; T17h grava `renovacao: 3`.

### T18 Painel: PAUSADO e AGUARDANDO (REQ-GRD-3, REQ-ESP-1)

Prioridade do topo: PAUSADO, AGUARDANDO, PAROU. Pausado mostra quem, motivo e há quanto tempo; só a do dono vai a "depende de você" (hoje toda pausa vai, V `painel.ts:834`). AGUARDANDO mostra motivo, `ref` e hora. `loop.parar` anterior à pausa ou à espera não aparece enquanto ela vale.
**Vermelho:** `pausado-nunca-parou`, `pausa-do-orquestrador-nao-e-do-dono`, `aguardando-com-prazo`, `vencida-some`, `altura-a-altura` (nenhuma outra linha some, alturas de 1 até sobrar), `goldens-iguais`.
**Falha:** pausa ilegível ⇒ PAUSADO, do dono.
**Mutações:** T18a PAROU vence; T18b toda pausa é do dono; T18c espera vencida aparece.

### T39 Dona ilegível: o dono confirma (REQ-DNO-1)

É o último item do REQ-DNO-1 (spec, linhas 219 a 222). Fonte da escolha: decisão da Sombra `d87561ee` (P1), e a emenda E5, aprovada e aplicada.

**O caso:** task em voo, com a dona gravada com `pid` nulo, e a sessão atual não é ela.

**Item do dono**, calculado do diário, sem evento novo. Novo tipo na fila (`src/fila.ts:18`), responsável `dono`; o painel o mostra em "só você decide" por `depende.ts`:

| Campo | Valor |
|---|---|
| Texto | `<task>: não dá para ler se a sessão que a iniciou ainda existe` |
| Sessão e idade | O `sessionId` da dona; tempo desde o último evento dela ou, sem outro, o `iniciar` |
| Opção 1 (recomendada primeiro) | A sessão ainda existe: voltar a ela com `claude --resume <id>` |
| Opção 2 | A sessão acabou, e você tem certeza: `/gabarito-mestre:liberar <task>` |

- Aparece com outras tasks andando, sem depender de `esperar{dono_vivo}`. Segura só a task e as que dependem dela. Não grava `loop.parar`.
- Some quando a task sai de voo: o dono liberou, ou a dona voltou e retomou ou concluiu. Na sessão da própria dona não aparece.
- **No painel também.** Hoje ele monta a fila sem sessão (V `scripts/painel.mjs:773`, `scripts/loop-fila.mjs:124`), e `loteDoDono` chama `filaDe` com `sessao: null` (V `src/depende.ts:364-384`). `ConfigLote` (`src/tipos.ts:303`) ganha `sessao?`; `painel.mjs` passa a sessão que já conhece (`--sessao`, ou a do mod, V `:894`) à fila e a `painel.ts:1352`. Sem isso a própria dona, com o agente vivo, veria o comando `liberar`, e usá-lo poria dois implementadores na mesma worktree.
- Painel sem sessão conhecida mostra o item.
- `dona_ilegivel`, do `assumir`, passa a citar o mesmo comando quando o `pid` gravado é nulo. Com `pid` gravado e leitura que falhou agora, manda repetir.

**`liberarTeto`** (`loop.mjs:2681-2697`) aceita um terceiro caso, só este. Grava `task.reaberta {origem: 'dono'}`.

- **Destino:** o mesmo da retomada, com a rodada mantida: `implementando` ⇒ `pendente`, `em_revisao` ⇒ `concluida`, `corrigindo` ⇒ `reprovada` (V `src/loop.ts:104-108`, `loop.mjs:2677`).
- **Sessão `-p` é recusada neste caso**, pelo argumento do processo (M, S1: 12 de 12), com a leitura de `lib/sessao-p.mjs` (T16). Não deu para ler ⇒ recusa, e a mensagem manda digitar num terminal. `liberarTeto` recebe o resultado do hook; chamada sem ele recusa. O teto e a órfã com a retomada gasta seguem como hoje, também em `-p`.
- **A ordem com `--vaga` não confirma pelo dono.** Ela só nasce na GM-28 (REQ-REG-4). Aqui o hook aceita só `<task>` como argumento, e qualquer outra forma recusa.

**Cada limite da decisão, com teste e mutação:**

| Limite | Teste | Mutação |
|---|---|---|
| Só em voo, com `pid` nulo | `liberar-so-com-pid-nulo` | T39a aceita qualquer dona |
| Dona com `pid` gravado recusa: viva, e ilegível no momento | `liberar-recusa-pid-gravado` (2 casos) | T39b ilegível momentânea passa |
| Só o dono, digitando | `liberar-subagent-recusado`, `cli-nao-confirma-pelo-dono` (varre o `ESPEC`) | T39c comando do CLI grava origem `dono` |
| A resposta manda encerrar a sessão antiga e os agentes dela | `resposta-manda-encerrar` | T39d resposta sem o aviso |
| Aparece com outra task livre | `item-com-outra-task-livre` | T39e só com `esperar{dono_vivo}` |
| Texto, sessão, idade, opções e recomendação | `item-completo` | T39f sem a opção 1 |
| Some quando deixa de valer | `item-some-depois-de-liberar`, `item-some-quando-a-dona-age` | T39g olha o evento, não o estado |
| Não para o loop | `item-nao-para-o-loop` | T39h grava `loop.parar` |
| Sessão `-p` recusa, e sem leitura também | `liberar-ilegivel-recusa-p`, `liberar-ilegivel-sem-leitura-recusa`, `liberar-do-teto-em-p-igual` | T39j não olha o `-p`; T39k sem leitura passa |
| Destino da retomada, rodada mantida | `liberar-ilegivel-volta-ao-destino` (3 estados) | T39l volta sempre a `pendente` |
| A ordem com `--vaga` não confirma | `liberar-com-vaga-recusa` | T39m o hook ignora o que vem depois da task |

Mais `item-igual-na-fila-e-no-painel` (P9), `item-nao-aparece-para-a-dona` (roda `painel.mjs estado --sessao <dona>`, sem o item, e com outra sessão, com ele; e o mesmo em `fila listar`) e `fila-resolver-recusa-o-item`. Mutação T39i: `painel.mjs` não passa a sessão.
**P19:** a skill `liberar` diz que task sem a retomada gasta é recusada (`nao_orfa`), frase fixada em `skills-shell.test.mjs:533`. Ganha a exceção da dona ilegível. `liberar-recusa-dona-ilegivel-ate-a-t39`, da T33, é trocado pelos testes daqui.
**Falha:** diário que não ordena ⇒ sem item, e `liberar` recusa.

### T19 Skill, versão 2.8.0, costura e fumaça (recorte de 2026-12-21, emenda 17)

- **Deps:** T2, T3, T6, T9, T10, T11, T35. **Reqs:** SEG-1, SEG-2, DNO-1, GAT-1. T12 a T18 e T39 vão para a GM-32 (2.8.1), onde entra a T40 "Costura e fumaça do resto da Confiar" (deps T12, T15, T39: `espera-igual-nas-4-camadas`, a costura da dona com 2 esperas, `nenhum-modulo-vazio`, recursos da task no `integrar`, fumaça com pausa, espera e liberar de dona ilegível).
- **Costura:** `camadas-concordam-na-dona` (o mesmo diário e 2 processos reais por `proxima`, Stop, ponte do mod e painel; cada um recebe a dona da sua task: T33, T9, T10, T35), com o caso misto (T1 alheia e T2 minha); `camadas-concordam-no-comando`; `modulos-da-2-8-0-preenchidos`; `diario-novo-estado-igual`.
- **Fumaça sem LLM:** A inicia T1; B auxiliar roda `proxima` e Stop; A morre; B assume, conclui e integra com mutação de banco falso, restaurada por `gates.restaurar` ou pelo `restaurar` da mutação (não pelos `recursos` da task, que entram no `integrar` na 2.8.1).
- **CHANGELOG:** muda, para quem já usa (`iniciar` pede sessão; subagent perde comandos), volta e limites. Nos limites: o que chega na 2.8.1, e que task em voo com dona sem processo legível só sai pela própria dona. Issues #84, #89, #96, #117, #118, #119, #120 e #121 não fecham na 2.8.0; #80 e #106 só se a `cadeia-sql` da T11 as reproduz. Frase que diz onde algo aparece é conferida no CLI real.
- `docs/backlog.md`: fecha só as linhas cujo item está entregue no recorte; entra a MA-5; entra o que está em "Fica de fora".
**Mutações:** T19a (dona), T19b (comando), T19c (diário novo), em `dist`.

---

## Parte 2: 2.8.1 "Ver"

### T20 Contratos da 2.8.1

| Evento | `dados` | Uso |
|---|---|---|
| `pergunta.dono` | `{categoria \| pergunta_hash, sessao}` | Mede "pergunta fora da D4" |
| `recibo.gravado` | `{task?, papel, arquivo, sha?, resultado, blocker, major}` | Agente entregou relatório |
| `aviso.sessao` | `{apelido, chave}` | Teto de 1 por 5 min e 3 sem progresso |

Forma do recibo: `resultado`, `sha`, `bloqueia[]`, `proxima` (**uma ação por linha**, M da S9), `relatorio`, `faltou[]` (o que não foi provado). `faltou` existe porque a S9 perdeu "a suíte não rodou" em 1 item e avisos a outras tasks em outros 2.
**Mutações:** T20a aceita 2 ações na linha; T20b aceita recibo sem `relatorio`.

### T21 Pedido de permissão visível (REQ-GRD-2)

Usa `lib/agentes.mjs`, da T38, e acrescenta a guarda de 5 s por conta. `status: waiting` com `waitingFor` ⇒ item do dono com sessão, idade e o alvo do último `guarda.ask` daquela sessão. Em terminal não há `id` (M, 3 de 3): casa por `sessionId` e `pid`.
**Vermelho:** `ask-aparece-e-some`, `ask-sem-alvo-diz-sem-alvo`, `lista-ilegivel-sem-leitura`, `sessao-de-outra-entrega-nao-entra`, `sessionid-provisorio` (a leitura errada de ~0,5 s da S1 não cria item).
**Falha:** "sem leitura", nunca zero. **Mutações:** T21a ilegível vira vazio; T21b não some.

### T22 Pergunta ao dono com motivo (REQ-REG-5)

Depois da T23, porque as duas mudam `guarda.ts`. Na guarda, com loop ativo e `AskUserQuestion`: o `header` de cada pergunta traz a categoria da D4 ou `sombra:<8 do hash>` de decisão com `fora_da_regra`. Senão `deny` com o `sombra.mjs perguntar` montado. Conversa iniciada pelo dono (último prompt digitado por ele, sem turno do loop depois) passa. Depende da medição MA-2.
**Vermelho:** `sem-categoria-nega-com-o-comando`, `categoria-tecnica-nega`, `hash-sem-fora-da-regra-nega`, `conversa-do-dono-passa`, `sem-loop-passa`, `passou-grava`.
**Falha:** diário ilegível ⇒ passa e avisa: calar o dono é pior. **Mutações:** T22a aceita `tecnica`; T22b hash não conferido; T22c barra a conversa do dono.

### T23 Recibo no CLI e nos papéis (REQ-CTX-1)

**Onde o papel grava.** Subagent é negado em `.harness/entregas/**` e pode gravar em `.tmp-gabarito/` da worktree (sonda sobre `decidir`: `deny` e silêncio). É onde o revisor já grava os achados.

| Passo | Quem | O quê |
|---|---|---|
| 1 | Implementador ou revisor | `Write` de `.tmp-gabarito/relatorio-<papel>-r<n>.md` e `.tmp-gabarito/recibo-<papel>-r<n>.json` |
| 2 | Ele mesmo | `loop.mjs recibo --de <json>`: valida e imprime o texto, que ele devolve. Não grava nada |
| 3 | Orquestrador, por `concluir` e `veredito` | O CLI copia os dois para `.harness/entregas/<id>/relatorios/<task>-<papel>-r<n>.*` e grava `recibo.gravado` |

- **Permissão:** `recibo --de` entra na lista de `gabarito-mestre:gabarito-implementador` e `gabarito-mestre:gabarito-revisor`, só com caminho dentro da própria worktree. `recibo --mensagem` é do orquestrador. Por isso `guarda.ts` e o corpus estão no escopo.
- O spike roda como implementador. A Sombra só lê: o arquivo dela é o `.resposta.md`, do `registrar`.
- Tetos: 1.200 caracteres no retorno e 400 na mensagem. Acima, só por BLOCKER ou MAJOR, que nunca são cortados.
- Relatório ausente, ou recibo de revisor sem sha, sai em `aviso`: 4 de 7 retornos de revisor não traziam o sha (M).
- `.tmp-gabarito/` sai com o `fechar`; a cópia é o que fica.

**Vermelho:** `papel-grava-e-valida-pela-guarda` (pelo `dist/guarda.js` real, nos 2 papéis: `Write` do relatório, `Write` do recibo e `Bash` do `recibo --de` passam; `Write` em `.harness/entregas` e `recibo --mensagem` são negados), `recibo-de-outra-worktree-negado`, `recibo-uma-acao-por-linha`, `recibo-nao-corta-major`, `recibo-de-nao-grava`, `concluir-copia-o-relatorio`, `concluir-acusa-sem-relatorio`, `veredito-acusa-sem-sha`, `mensagem-ate-400`, `papeis-pedem-recibo`, `sombra-so-leitura-nao-grava`.
**Falha:** ausente é aviso, não recusa: trabalho pronto não se perde. Cópia que falha ⇒ aviso com a causa.
**Mutações:** T23a corta MAJOR; T23b cala o aviso; T23c `recibo` liberado a todo papel; T23d `--mensagem` liberado a subagent; T23e não copia.

### T24 Mod: troca o retorno por recibo (REQ-CTX-1)

Em `agent.report` (M, 12 de 12): grava o texto inteiro em `.harness/entregas/<id>/relatorios/<agente>.md` (o relatório do papel, quando há, é o da T23; este é o retorno), confere a releitura e só então troca pelo recibo do agente ou, sem recibo válido, por um montado (1º parágrafo, linhas BLOCKER e MAJOR, caminho). Hook não serve: em segundo plano, 0 de 6 (M). Depende de MA-3.
**Vermelho:** `troca-so-depois-de-gravar`, `falha-ao-gravar-entrega-o-texto`, `recibo-valido-passa-intacto`, `major-inteiro`, `segredo-no-texto-nao-vai-ao-arquivo`, `agente-fora-do-loop-intacto`.
**Falha:** qualquer erro ⇒ texto original. **Mutações:** T24a troca antes de gravar; T24b engole a falha.

### T25 Relógio sem modelo (REQ-REL-1)

`scripts/relogio.mjs` roda a cada 60 s por `$.clock.every` (o painel já usa, V `../mod/painel.mjs:863`) e devolve `{abrir, chave, linhas[]}`. Abre turno só com `chave` nova e sessão ociosa. Sessão do registro ociosa com ação pronta: 1 aviso por 5 min, 3 seguidos sem progresso, depois item na fila. `waiting` por permissão nunca recebe mensagem. Estado em `.harness/contexto/relogio.json`; o cartão diz desde quando parou. Com o relógio ativo, ninguém pede o `/loop`: nem a skill (texto na T32), nem o Stop, nem o painel. **O sinal:** os dois últimos leem `.harness/contexto/loop-dinamico.<sessao>.json`, que o mod grava a cada Stop com `ausente` quando não há `/loop` (V `../mod/gabarito.mjs:132`, `scripts/stop-loop.mjs:442-455`, `scripts/painel.mjs:690`). Com o relógio ativo, o mod grava `armado` na sessão corrente: a cada volta e também no Stop. Quem lê aceita o sinal por 2 h. Relógio que para volta a gravar o que os `session_crons` dizem. Depois de um `/clear`, a volta seguinte grava para a sessão nova. **Aviso nativo:** a spec manda usar `notify_when_idle` "quando houver", com o relógio de rede. Ele não aparece nos tipos do host do plugin (V, 0 ocorrências em `.claude-plugin/types`), então a MA-4 pergunta também se o mod o alcança: havendo, o relógio não manda mensagem à sessão que já tem o aviso; não havendo, vale só o relógio. A forma de entregar o aviso a outra sessão depende de MA-4; até lá, abre 1 turno da regente com o texto pronto.
**Vermelho:** `60-voltas-0-turnos`, `varios-avisos-1-turno`, `espera-nao-e-ociosidade`, `agente-vivo-nao-e-ociosidade`, `permissao-vai-a-fila`, `quarta-sem-progresso-vai-a-fila`, `relogio-parado-no-cartao`, `duas-regentes-1-aviso`, `aviso-nativo-dispensa-a-mensagem`, `sem-aviso-nativo-vale-o-relogio`, `relogio-ativo-cala-o-pedido-de-loop` (pelos `stop-loop.mjs` e `painel.mjs` reais, com o arquivo gravado pelo mod), `stop-nao-desfaz-o-sinal-do-relogio`, `relogio-parado-volta-a-pedir`, `sinal-vai-para-a-sessao-nova`.
**Falha:** leitura que falha ⇒ não abre turno; 3 seguidas ⇒ 1 aviso. **Mutações:** T25a sem chave; T25b conta espera como ociosa; T25c sem teto; T25d não grava o sinal; T25e relógio parado continua `armado`.

### T26 Ver a sessão e nome previsível (REQ-SES-2, REQ-SES-3; a emenda E3 ainda não foi julgada)

`sessao mostrar <vaga>`: descobre o terminal da regente pelos ancestrais do processo, e abre a aba só se `lib/terminal.mjs` tem aquele terminal como medido.

| Terminal da regente | Hoje | Depois de MA-1 |
|---|---|---|
| iTerm | Imprime o comando | Aba na janela de `ITERM_SESSION_ID` |
| Terminal.app | Imprime | Só se confirmar |
| Integrado do VS Code Insiders e do Cursor | Imprime | Só se confirmar |
| `--bg`, desconhecido, janela não achada | Imprime | Imprime |

Quando imprime, diz que não deu para mirar a janela. 1 tentativa por pedido, prazo de 5 s; vencido, imprime e não repete (F26). Nunca usa a janela da frente. Nomes: regente `<guarda-chuva> orquestrador`, subagent `<entrega> <task> <papel>[ r2]`, até 40 caracteres, pela `nomeDaSessao` que já existe (V `loop-vaga.mjs:249`). Sessão fora do registro: só da mesma entrega, marcada "não é minha".
**Vermelho:** `sem-medicao-so-imprime` (cada terminal), `janela-nao-achada-imprime`, `bg-imprime`, `nunca-a-janela-da-frente`, `prazo-vencido-nao-repete`, `nome-em-uso-recusa`, `nome-igual-nas-4-superficies`, `fora-do-registro-nao-e-minha`, `parar-usa-o-id-nunca-o-nome` (2 sessões com o mesmo nome: para a do registro), `vaga-reaproveitada-abre-outra` (entrega nova na mesma vaga: `id` e nome novos, e a antiga não é renomeada).
**Falha:** qualquer dúvida ⇒ comando impresso, rc 0. **Mutações:** T26a usa a janela atual; T26b repete depois do prazo; T26c para pelo nome; T26d reusa a sessão da entrega anterior.

### T27 Painel rápido (REQ-PNL-1)

Troca `commitMsDe` por 1 `git log --format=%ct --name-only` por worktree, guardado por HEAD. Acima do prazo, o último estado bom com a idade.
**Vermelho:** `310-planos-ate-20-processos` (conta por `git` falso que delega), `datas-iguais-as-antigas`, `head-novo-invalida`, `estourou-mostra-a-idade`, `arquivo-sem-commit-nulo`. Aceite de 2 s: no projeto piloto, pelo orquestrador.
**Falha:** saída torta ⇒ data nula, como hoje. **Mutações:** T27a chave sem HEAD; T27b sem idade.

### T28 Agente retomado e esquecido (REQ-DNO-3)

O retomado já volta `running` com o mesmo `id` (M, 4 de 4) e `vivosDe` o conta (V `pouso.ts:84`): falta o teste e o painel parar de o dar como morto. `startTime` não marca a retomada (M): o tempo vem da troca de estado que o mod viu. O terminado some da lista em ~30 s (M): sumir não é morrer. `iniciar` avisa quando o último `fato.medido agente` mostra vivo de papel já encerrado na mesma task: é `avisosDoIniciar`, em `loop-dono.mjs`, que a T8 já ligou.
**Vermelho:** `retomado-volta-a-vivo`, `sumiu-e-voltou-mesmo-id`, `sem-usar-starttime`, `esquecido-com-task-e-tempo`, `iniciar-avisa-e-grava`, `nada-encerra-agente`.
**Falha:** lista nula não muda nada. **Mutações:** T28a usa `startTime`; T28b sumir vira morto.

### T29 Painel: progresso geral (REQ-PNL-2)

`painel-geral.ts`, puro, recebe vagas, diários das entregas, sessões (T21) e consumo. Topo, linha por entrega e consumo, como na spec. Comando `/gabarito painel geral`.
**Vermelho:** `so-conta-integrada`, `tempo-com-5-medidas`, `fonte-ilegivel-sem-leitura` (uma por fonte), `consumo-separado`, `altura-e-largura` (40 a 200 colunas), `so-leitura`, `dentro-de-2-s-com-5-vagas`.
**Falha:** fonte que falha não some com a linha. **Mutações:** T29a conta `aprovada`; T29b ilegível vira 0.

### T30 Correções: status, herdar e sessão auxiliar (#75, #86, #99)

- #75: `fluxo.status.entrada` (lista), usada por `ehPrimeiraColuna` (V `projeto.ts:252`); `herdar --entrada "Backlog,Em refinamento"`.
- #86: `herdar --help`; `--gravar` diz o arquivo a commitar; o painel diz de qual clone vem o número.
- #99: sessão com `GABARITO_SESSAO_AUXILIAR=1` ou `-p` não recebe a pergunta (b) (V `perguntas.ts:142`).
**Vermelho:** `status-de-entrada`, `herdar-ajuda-e-aviso`, `auxiliar-sem-pergunta`, `sem-a-chave-igual`.
**Falha:** `entrada` torta na config ⇒ aviso e a regra de hoje. **Mutações:** T30a a T30c.

### T31 PR só pelo título não publica (#97)

`prs()` (`trilha.ts:106`) e `podeEncerrar` (`:241`) ignoram `via: 'titulo'` sem confirmação por `encerrar`; sai um aviso com o comando. `reabrir-entrega` aceita entrega publicada sem `entrega.encerrada` (hoje recusa, V `comando-dono.mjs:67`).
**Vermelho:** `pr-de-planejamento-nao-publica`, `titulo-vira-aviso`, `encerrar-confirma`, `reabrir-sem-encerrada`, `head-segue-igual`.
**Falha:** `via` desconhecida não publica. **Mutações:** T31a título publica; T31b reabrir recusa.

### T37 Saída do CLI em forma fixa (REQ-CTX-1)

A spec pede forma fixa também na saída do CLI, "pelo próprio CLI". `loop.mjs`, `sombra.mjs` e o script de entrega montam a saída num ponto só, o `main` (V `loop.mjs:3168`, `sombra.mjs:784`): ali entra `recibo: {resultado, sha, bloqueia, proxima, relatorio}`.

- Os campos atuais ficam: skill, mod e testes os leem.
- `resultado` em 1 linha; `sha` do comando ou `null`; `bloqueia[]` com o `erro`; `proxima` com **um** comando, o mesmo que a mensagem manda rodar, ou `null`; `relatorio` com o caminho, ou `null`.
- O `relato` do gate passa de 1.200 caracteres com facilidade: vai inteiro a `.harness/entregas/<id>/relatorios/`, e na saída ficam 1 linha por FALHA, nunca cortada, e o caminho.

**Vermelho:** `saida-com-recibo` (todo comando de `ESPEC_DO_CLI` e dos outros dois CLIs, no sucesso e na recusa), `campos-atuais-ficam`, `proxima-do-recibo-e-aceita` (o comando citado roda no mesmo estado), `gate-reprovado-aponta-o-arquivo`, `toda-falha-do-gate-aparece`, `comando-novo-sem-recibo-cai`.
**Falha:** relatório que não grava ⇒ o relato inteiro volta na saída.
**Mutações:** T37a sem recibo na recusa; T37b corta FALHA; T37c tira um campo atual.

### T32 Versão 2.8.1, costura e fumaça

`camadas-concordam-na-sessao`: o mesmo `claude agents` falso dá o mesmo estado em painel, relógio e fila. Fumaça: pedido de permissão, espera, ociosa com ação, recibo e turno único. Versão, CHANGELOG, backlog e skill como na T19. A skill passa a dizer que, com o relógio do mod ativo, não se liga o `/loop`; sem ele, o texto de hoje vale (teste `skill-loop-so-sem-relogio`). **Mutações:** T32a, T32b.

---

## Requisito, task e teste

| Requisito | Tasks | Teste principal |
|---|---|---|
| SEG-1 lista por papel, citação, `claude` aninhado | T1 | `lista-fechada-por-papel`, `piso-da-272`, `citacao-so-nas-3-formas`, `leitura-por-item`, `abrir-claude-para-retomar` |
| SEG-1 flag antes; posse; hook recusa `-p` | T2; T3; T16 | `flag-antes-mesmo-veredito`; `hook-do-dono-nega-copia`; `hook-recusa-p` |
| SEG-2 | T5, T6 | `refs-nao-move-existente`, `cartao-sem-origin-head` |
| DNO-1 regra, gravação e recusas | T7, T8, T33 | `dona-matriz`, `iniciar-grava-a-dona`, `iniciar-e-proxima-na-mesma-regra` |
| DNO-1 prova de morte e outra sessão viva | T33, T38 | `assumir-com-outra-conta`, `assumir-dona-ilegivel-recusa` |
| DNO-1 dona depois do `/clear` | T33 | `dona-depois-do-clear-continua`; desktop não medido (MA-5) |
| DNO-1 várias em voo | T7 | `primeira-alheia-segunda-minha`, `primeira-minha-segunda-alheia` |
| DNO-1 confirmação do dono | T39 | `item-com-outra-task-livre`, `liberar-recusa-pid-gravado`, `liberar-ilegivel-recusa-p`, `liberar-ilegivel-volta-ao-destino` |
| DNO-1 nas camadas | T9, T10, T35 | `stop-auxiliar-nao-grava`, `stop-sem-nada-em-voo-igual`, `mod-auxiliar-nao-reabre`, `painel-igual-ao-proxima` |
| DNO-2 | T7 a T10, T33, T35 | `mod-executor-nao-para`, `trava-longa-com-executor` |
| DNO-3 | T28 | `retomado-volta-a-vivo`, `esquecido-com-task-e-tempo` |
| GAT-1 | T11, T12 | `cadeia-sql`, `sujo-visto-por-outro-clone`, `sujo-de-outro-projeto-nao-vale`, `mutacao-de-banco-sem-restauro-recusa` |
| GAT-2 | T13 | `amostras-da-s5`, `guardada-recontada-sem-rodar`, `dependencia-trocada-roda` |
| GAT-3, GAT-4 | T14 | `task-com-merge-ate-integrada`, `base-8-task-5-recusa`, `task-trouxe-8-e-acrescentou-1-integra-9` |
| GRD-1 | T2 | `remote-leitura-passa` |
| GRD-2 | T21 | `ask-aparece-e-some` |
| GRD-3 | T16, T18 | `cli-nao-desfaz-a-do-dono`, `sombra-le-o-brief-na-pausa-do-orquestrador`, `pausado-nunca-parou` |
| GRD-4, GRD-5 | T15, T1 | `mutar-basal-vermelho-recusa`, `mutar-com-node-modules-da-worktree`, `mutacoes-trocar-recusa`, `mutacoes-por-papel-e-forma` |
| ESP-1 | T7, T17, T18 | `espera-5-stops-nao-para`, `duas-esperas-valem-juntas`, `renovacao-soma-por-motivo`, `parcial-nao-gasta-retomada` |
| REG-5 | T22 | `sem-categoria-nega-com-o-comando` |
| REL-1 | T25, T32 | `60-voltas-0-turnos`, `aviso-nativo-dispensa-a-mensagem`, `relogio-ativo-cala-o-pedido-de-loop` |
| CTX-1 retorno, mensagem | T23, T24 | `papel-grava-e-valida-pela-guarda`, `recibo-uma-acao-por-linha`, `troca-so-depois-de-gravar`, `mensagem-ate-400` |
| CTX-1 saída do CLI | T37 | `saida-com-recibo`, `toda-falha-do-gate-aparece` |
| SES-2, SES-3 | T26 | `sem-medicao-so-imprime`, `nome-igual-nas-4-superficies`, `parar-usa-o-id-nunca-o-nome`, `vaga-reaproveitada-abre-outra` |
| PNL-1; PNL-2 | T27; T29 | `310-planos-ate-20-processos`; `so-conta-integrada` |
| MIU-1 | T12 (#84), T30 (#75 #86 #99), T31 (#97) | um por issue |

## Issue, task e teste que a reproduz

| Issue | Task | Teste |
|---|---|---|
| #75, #86, #99 (comentário) | T30 | `status-de-entrada`, `herdar-ajuda-e-aviso`, `auxiliar-sem-pergunta` |
| #80, #106 | T11 | `cadeia-sql` |
| #83 | T5, T6 (refs), T33, T9, T10 (eventos espúrios) | `abrir-avisa-sem-origin-head`, `dona-viva-nada-gravado` |
| #84 | T12 | `titulo-41-colunas-recusa` |
| #89 | T17, T18 | `espera-5-stops-nao-para`, `pausa-externa-vira-retomar` |
| #94 | T2 | `remote-leitura-passa` |
| #95, #98, #113 | T33, T9, T10 | `stop-auxiliar-nao-grava`, `mod-auxiliar-nao-reabre` |
| #96 | T13 | `amostras-da-s5`; a saída original da issue não foi vista (M) |
| #97 | T31 | `pr-de-planejamento-nao-publica` |
| #103 | T17, T28 | `retomado-volta-a-vivo` |
| #105 | T27 | `310-planos-ate-20-processos` |
| #110 | T7, T9, T10, T35 | `mod-executor-nao-para`, `trava-longa-com-executor` |
| #111, #114 (`ask`) | T2, T21 | `fetch-por-caminho-pergunta`, `ask-aparece-e-some` |
| #117 | T14 | `task-com-merge-ate-integrada` |
| #118 (parou à toa) | T16, T17 | `pausado-nunca-parou`; a dependência entre entregas é da GM-29 |
| #119 | T15, T16 | `mutar-workflow-sem-tocar-a-worktree`, `cli-pausa-e-retoma-a-propria`, `sombra-le-o-brief-na-pausa-do-orquestrador` |
| #120 | T15 | `mutacoes-cria` |
| #121 | T14 | `base-8-task-5-recusa` |
| #124 | nenhuma | Fora do escopo pedido. O caminho de hoje está em `emendas.md`; segue sem requisito (decisão 5) |

## Volta à 2.7.2

- Só sem task em voo, sem pausa do orquestrador, sem espera vigente e sem recurso sujo: a 2.7.2 não conhece `assumir`, ignora a espera e não lê a marca de sujo. A ida também: atualizar sem task em voo.
- Tipos novos são ignorados com aviso; `task.iniciada.dono` é ignorado. A pausa nova é lida como pausa e só o dono a tira.
- `gates.restaurar`, `gates.banco`, `recursos` e `restaurar` em mutação são ignorados pela 2.7.2: o banco volta a ficar mutante. Tire as mutações de banco antes de voltar.
- `fluxo.status.entrada` é ignorada. Da 2.8.1 para a 2.8.0: religue o `/loop`, porque o relógio some.

## Limites

- Evita acidente, não ataque do mesmo usuário (Q14). Nome de script montado por variável ou glob segue sem ser visto pela guarda.
- **Desktop não foi medido (MA-5).** Este plano não afirma nada sobre ele. A regra é geral: sem processo legível, a dona conta como viva e só o mesmo `sessionId` a reconhece. O que muda em cada resultado está em `medicoes-abertas.md`. A spec diz que ele não trava o REQ-DNO-1 (linha 467).
- **Desktop com `pid` legível que morra ou mude com a sessão ainda viva** daria falsa prova de morte, e outra sessão poderia assumir. Não medido. Conferir no aceite, se houver sessão do desktop.
- Entre tasks, sem nada em voo, o Stop de sessão auxiliar ainda conta.
- A chave da suíte guardada não vê troca dentro de uma pasta ignorada que não mexa na data dela nem nos manifestos.
- Arquivo ignorado que a própria suíte escreve sai da chave dela: se outra pessoa ou comando o trocar depois, a guarda não percebe.
- `assumir` sobre evento sem `dono` recusa quando há `claude` vivo de conta desconhecida, mesmo em outro projeto.
- Projetos nascidos do mesmo modelo ou fork têm o mesmo commit raiz: se também derem o mesmo nome ao recurso, dividem a marca.
- `mutar` copia o ambiente da worktree, `.env` incluído, para uma pasta 0700 do mesmo usuário, enquanto roda.
- O nome do script é casado pelo arquivo: um `loop.mjs` do próprio projeto também é negado a subagent quando seguido de subcomando.
- `claude --bg --resume` sem o `--settings` da vaga continua parecendo sessão comum (backlog, linha 389); sem ser a dona, ela não reabre nem para.
- Restauro e conferência são comandos do projeto: o gate confere rc e repetição, não o conteúdo do banco.
- Trava de recurso entre gates simultâneos é do REQ-PAR-2 (GM-29). Aqui só a marca protege, e ela existe enquanto a mutação está aplicada: duas **suítes** no mesmo banco ainda disputam.
- Se o mod cair com o relógio ativo, ninguém regrava o sinal do loop: o Stop e o painel ficam até 2 h sem pedir o `/loop` (2.8.1).
- `AskUserQuestion` é o único canal barrado; pergunta em texto livre não é.

## Aceite com sessão real (orquestrador)

2.8.0, em clone de teste, com Haiku: (1) `claude -p` auxiliar com implementador vivo e outra task livre ⇒ 0 eventos no diário, contador e fila intactos; (2) dona em `/clear` com agente vivo ⇒ `continuar`; (3) dona fechada ⇒ outra assume; (4) pausa, Sombra e retomada sem clique; (5) implementador real grava mutações e revisor real muta um workflow, sem pergunta; se houver sessão do desktop, o `pid` e o início gravados continuam os mesmos depois de usar e de `/clear`. 2.8.1: (6) pedido de permissão aparece e some; (7) 1 h ociosa ⇒ 0 turnos; (8) retorno de agente chega como recibo com o arquivo legível; (9) aba na janela certa, por terminal medido. Depois, canário no projeto piloto com as medidas da seção 8 da spec.

## Decisões em vigor

| # | Decisão | Fonte |
|---|---|---|
| 1 | Duas entregas: 2.8.0 (GM-27) e 2.8.1 (GM-32), no corte T19/T20 | Sombra `a952e8a3`; emenda E4, na spec (linha 201) |
| 2 | `dono.config` guarda 12 dígitos do sha256 do caminho da conta, não o caminho | Regra da GM-31: conta nunca entra em evento. A spec pede `config`, sem dizer a forma |
| 3 | A cópia do CLI em desenvolvimento só roda por `node --test` | A guarda não prova qual é o alvo do comando. Mais estreito que a spec (linha 204), que admite rodar contra pasta temporária |
| 4 | REQ-GRD-5, REQ-GAT-4, o desktop e a confirmação do dono são texto da spec | Emendas E1, E2, E6 e E5, aprovadas pela Sombra e aplicadas |
| 5 | A #124 não vira requisito; corrigir o comando da fila fica no backlog | Há caminho hoje, por `--task`: foi o usado nas emendas E1 e E2 |
| 6 | `proxima` não é leitura para subagent | Grava o estado da fila (V `loop.mjs:1849`); REQ-SEG-1, linha 203 |
| 7 | A renovação da espera conta por motivo | REQ-ESP-1; Sombra `a952e8a3`, N2 |
| 8 | Dona ilegível: só o dono solta, e é avisado (P1 = B) | Sombra `d87561ee`; REQ-DNO-1, linhas 219 a 222 |
| 9 | A leitura de script vale por pipeline, com as 3 exceções da T1 (q1) | Sombra `e6f88bd8` |
| 10 | Sucessão de sessão no `/clear` fora da 2.8.0 | Sombra `a952e8a3` |

A emenda E3 (REQ-SES-2, outros terminais) ainda não foi julgada. É da GM-32 e só afeta a T26.

Nenhuma decisão do dono está pendente para a 2.8.0.

## Fica de fora

| Item | Por quê |
|---|---|
| Config do banco e ambiente sem clique | REQ-AMB-1, GM-28 |
| `delegar`, `aprovar` e demais por `claude` aninhado | A spec os põe na GM-28 |
| Emenda que amplia o escopo e grava no plano | REQ-PLN-1, GM-28 |
| Trava de recurso | REQ-PAR-2, GM-29 |
| Sucessão de sessão no `/clear` (era a T34) | Só servia a `pid` nulo, caso não medido. Desenho guardado em `r2/plano.md`; volta conforme a MA-5 |
| Demais MINOR da GM-31 no backlog | Entram só se a task tocar a linha; não ampliam o escopo |

## Suposições

| Suposição | Pesa em | Se falhar |
|---|---|---|
| O agente de plugin instalado de verdade traz o mesmo `gabarito-mestre:<papel>` que veio com `--plugin-dir`; em `--bg` também | T1, T15, T16 | Papel só lê: `mutar` e `mutacoes` negados e a Sombra não lê na pausa. Nada abre. Item 5 do aceite |
| O sistema de arquivos clona, ou copiar `node_modules` é aceitável em tempo | T15 | `mutar` fica lento, com o mesmo resultado |
| `--print` se comporta como `-p` | T16 | Recusa a mais |
| 1 `git log` por worktree cobre as datas em menos de 2 s | T27 | Guarda por HEAD segura as leituras seguintes; medir no piloto |
| O `header` de `AskUserQuestion` carrega a categoria | T22 | MA-2 decide antes da task |
