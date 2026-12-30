# GM-26 a GM-30: regência — o orquestrador conduz subagents e sessões com o mesmo contrato

Data: 2026-12-15 · Base: `next` f6a22a29 (plugin 2.7.0) · Escopo: 47 issues (#68 a #71, #75, #78 a #80, #83 a #121)
**STATUS: r7, direção aprovada pelo dono em 2026-12-17.** Duas rodadas de review nesta direção: a 1ª (r5) deu 8 MAJOR, confirmados fechados na 2ª; a 2ª (r6) deu 4 MAJOR e 9 MINOR novos, corrigidos aqui. As correções da r7 não passaram por outro review e serão conferidas no review do plano. Medições e roteiros: `docs/aprendizados/gm26-t0-medicoes.md`. **Nada foi implementado.** Tudo a partir de "Decisões" é o que o sistema fará, não o que faz.

Os dados de uso vêm de um projeto piloto privado. Entregas (`PBI-n`) e sessões (`sessao-n`) têm nomes trocados; os números são os reais.

Legenda: **(a)** medido ou lido no código nesta redação · **(b)** dito pela issue, não reconferido · **(c)** escolha do redator, reversível · **(M)** a medir na T0. **Regra do dono:** nenhum requisito com (M) aberto entra em plano de implementação; a medição vem antes, com número e reprodução, ou o requisito sai da entrega.
Caminhos relativos a `plugins/gabarito-mestre/`, salvo indicação.

## 1. Intenção

Pedido do dono (2026-12-15): corrigir e otimizar a partir das issues, com foco na orquestração, seja por subagent ou por sessão. Mais velocidade, sem perder qualidade nem segurança. O painel reflete a operação, o loop limpa o contexto e segue, e o orquestrador controla outras sessões como controla subagents. Decisão técnica comum é dele com a Sombra, não do dono. O paralelismo é misto: ele toca os próprios subagents **e** as outras sessões ao mesmo tempo.

**Desenho em uma frase:** o estado vive no diário, cada task em voo tem um dono conhecido, o CLI faz as operações mecânicas que hoje pedem clique, e uma entrega guarda-chuva dá ao orquestrador o mesmo ciclo `proxima → despachar → conferir → integrar → pousar`, com entregas no lugar de tasks.

**Metas**
- O dono só é chamado para o que está na lista fechada da D4.
- Duas ou mais entregas andam no mesmo clone ou em clones separados, com o mesmo comando.
- O painel da orquestradora mostra todas as entregas em andamento e o que cada uma espera.
- Nenhuma sessão mexe em task cujo dono está vivo.
- A orquestradora nunca fica ociosa esperando sessão se há trabalho que os subagents dela podem fazer, e nunca deixa sessão travada por estar ocupada com os dela.
- Conteúdo bruto não passa pelo contexto da orquestradora: entram recibo curto e caminho.

**Fora de escopo:** orquestrar sessões em outra máquina ou na nuvem; servidor ou processo residente; mudar a política de entrega (merge em `main`, deploy e produção seguem como estão); afrouxar a guarda para subagent.

**Antimetas:** autonomia que esconde decisão; orquestrador que aprova o próprio trabalho; terminal lido por captura de tela como mecanismo do produto.

## 2. Fatos

| # | Fato | Fonte |
|---|---|---|
| F1 | A base da task é a branch do checkout principal, e a pasta da worktree não leva a entrega | (a) `gates/scripts/loop.mjs:676`, `:789-795`, `:1104` |
| F2 | `recuperarOrfas` conta só os agentes da própria sessão e não consulta `interativo`, que o mod já conhece | (a) `mod/gabarito.mjs`, função `recuperarOrfas` e `session.start` |
| F3 | O CLI aceita `--sessao` em quase todo comando, mas a skill só passa em `proxima`, `pousar` e `anotar`. O resto grava como `loop`, e o diário não diz quem é o dono da task em voo | (a) `loop.mjs:208-232`, `:145` |
| F4 | O `finally` do gate restaura o arquivo mutado, não o banco | (a) `gates/scripts/gate-task.mjs`, seção 6 |
| F5 | `integrar` roda `git rebase` sem `--rebase-merges`, mesmo com a base já ancestral | (a) `loop.mjs:1144` |
| F6 | `trechoDoReq` devolve `null` para REQ em item de lista | (a) sonda executada |
| F7 | O gate conta vitest e node, e soma a cadeia. A saída do Playwright (`N passed`) não é contada | (a) sonda executada. Por que as outras suítes da #96 não contaram: (M) |
| F8 | `conferirExecutavel` não chama `validarPlano`; o limite de 40 colunas só aparece em quem chama | (a) `gates/scripts/plano-executavel.mjs`, `gates/src/plano.ts:137` |
| F9 | `git remote`, em qualquer forma, é integridade. `git fetch origin` já passa | (a) `gates/src/aneis.ts:585-598`, `:825` |
| F10 | Integridade sempre pergunta, em todo nível de autonomia (decisão da GM-22) | (a) `gates/src/decidir.ts:104-114` |
| F11 | O congelamento por emenda já é parcial: mesmo REQ, arquivo em comum e dependentes | (a) `gates/src/loop.ts:272-305` |
| F12 | `claude agents --json` lista as sessões locais com `cwd`, `pid`, `sessionId`, `status` e `kind`, em 0,07 s. Só enxerga a pasta de config em uso | (a) executado; 5 sessões do projeto piloto numa conta, 2 sessões em outra |
| F13 | (completado por F28 e F29) O CLI tem `claude --bg` com `--name` e `--permission-mode`, e `claude stop`, `logs` e `attach` | (a) `claude --help`, 2.1.347. Pouso do mod em sessão `--bg`: (M) |
| F14 | O diário já é um arquivo por sessão (`events.<sessao>.jsonl`), então duas sessões gravam na mesma entrega sem disputar arquivo. Sem `--sessao`, ambas caem em `events.loop.jsonl` e a autoria se perde | (a) |
| F15 | A skill do loop tem 20.945 bytes. Ela não explica sozinha os 107 mil tokens da #92 | (a) tamanho; a causa do resto: (M) |
| F16 | Projeto piloto hoje: 1 orquestradora e 4 sessões, 1 clone e 1 banco por entrega. O painel da orquestradora mostra "entrega não identificada" e "0 vivos" | (a) abas lidas em 2026-12-15 |
| F17 | Diários do projeto piloto (62 entregas, maior cópia de cada): 218 tasks integradas, 34 retomadas, 18 `sem_progresso`, 11 `nao_conseguiu`, 85 emendas propostas | (a) contagem; quantas paradas eram falsas não foi medido |
| F18 | Contexto no 1º turno das sessões do projeto piloto: 48 a 78 mil tokens. Nas sessões PBI-9 e PBI-5, a saída dos hooks de início de **todos** os plugins soma ~62 mil caracteres | (a) transcripts, só tamanhos |
| F19 | O que mais pesa nas sessões longas é texto injetado, não leitura. No PBI-3: prompt do loop, 450 mil caracteres em 60 entradas; mensagens entre sessões, 224 mil em 68. No PBI-2: mensagens, 228 mil em 53 | (a) idem; o transcript atravessa vários `/clear`, então é soma, não ocupação |
| F20 | Saída de ferramenta acima de 15 mil caracteres: 1 em 769 chamadas das 5 sessões. Nos subagents ela pesa pouco na mediana: 8 % no implementador, 17 % no revisor, 9 % na Sombra | (a) idem, 72 subagents do gabarito |
| F21 | Pico mediano de contexto: implementador 217 mil tokens (21), revisor 135 mil (23), Sombra 48 mil (28) | (a) idem |
| F22 | shunt (Spotify, Apache-2.0): um hook barra leitura de arquivo com mais de 350 linhas e manda a um modelo barato, que devolve só a resposta. Eles medem 82 a 94 % de economia **naquelas leituras**, não na sessão | (a) código e README lidos; o número é deles |
| F23 | A guarda não barra subagent em `loop.mjs emenda julgar` nem em `pausa.mjs retomar`; em `entrega.mjs executar` ela nega | (a) sonda executada na 2.7.0, pelo revisor e pelo redator |
| F24 | Projeto piloto, 14 dias, só leitura: 14,3 bilhões de tokens relidos do cache. Sessões principais 48 %, implementadores 28 %, revisores 14 %, agentes sem papel 10 % | (a) transcripts, roteiro interno `tokens.py`, não publicado |
| F25 | Contexto por turno das principais: mediana 297 mil, p90 544 mil, máximo 929 mil. O pouso usa porcentagem (50 ou 65) de uma janela grande. | (a) roteiro interno `t2.py`, não publicado. **Simulação, não medida:** com teto de 200 mil nos mesmos turnos a releitura das principais cairia 42 %, sem contar as limpezas extras |
| F26 | Em 2026-12-12 o PBI-1 teve 4 cópias da mesma sessão, e 2 mexeram na mesma task. O `osascript` esgotou o tempo 3 vezes, houve repetição e abertura extra no Terminal; 3 cópias começaram no mesmo segundo, 22:04:24 | (a) transcripts. Que os pedidos presos rodaram juntos é inferência |
| F27 | "Depende de você" não trava por desenho (GM-14, FIEL-2 b): mensagem do dono pendente só é cobrada em `pousar` e `concluir`, e o Stop só avisa. Os outros itens (spec, emenda, pausa, release) vêm de `painel.ts:815-847` e não saem em `proxima` como item a tratar | (a) `gates/src/loop.ts:399-404`, `:446`, `:479`; `gates/scripts/stop-loop.mjs:294` |
| F28 | Sessão `claude --bg --name`: aparece em `claude agents --json` com nome, `status` (`idle`, `busy`, `waiting`), `state` e `waitingFor: "permission prompt"`. Mensagem acordou a sessão ociosa. Dois nomes iguais são aceitos. `claude stop` encerra pelo id | (a) sonda executada na 2.1.351, 2 sessões |
| F29 | `claude --bg` em pasta nunca confiada recusa: "Workspace not trusted" | (a) sonda executada |
| F30 | Custo equivalente no projeto piloto (cache lido 0,1, gravado 1,25, saída 5): subagents 61 %, sessões de clone 20 %, orquestradora 19 %. Custo por turno parecido: ~36 mil na sessão de clone e ~40 mil na orquestradora. Primeiro turno: sessão ~64 mil tokens, implementador ~55 mil | (a) roteiro interno `custo.py`, não publicado; pesos são aproximação de preço |
| F31 | Pausas de 3 min a 4 h sem atividade nem agente: 278 de 568 horas de sessão, incluindo teste longo e espera legítima | (a) roteiro interno `t5.py`, não publicado e cálculo por faixa |
| F32 | Sessão `--bg` não precisa de terminal aberto e, segundo a documentação, muda para worktree própria antes de editar. Confirmado: 2 de 2 sessões foram para `.claude/worktrees/`. Com `worktree.bgIsolation: "none"` em `--settings`, 2 de 2 editaram na pasta pedida | documentação oficial e (a) sonda executada |
| F33 | (roteiros de F32 a F38 em `docs/aprendizados/gm26-t0-medicoes.md`) Variável de ambiente do shell **não** identifica sessão `--bg`: com `tok1` e `tok2` em aberturas simultâneas, as duas receberam `tok1`, o ambiente de quem iniciou o serviço. Variável dada por `--settings` própria chegou certa em 2 de 2, aos hooks e depois do `/clear` | (a) sonda executada na 2.1.351 |
| F34 | No `/clear` de uma sessão `--bg`, `sessionId` muda; `id` curto, `pid` e nome ficam. O hook de início roda de novo com `source: "clear"` | (a) sonda executada, 1 sessão |
| F35 | O hook de fim de subagent recebe `agent_type` e `agent_id` em sessão `--bg`. `ListAgents` de uma conta não lista as sessões de outra conta: 5 vivas no projeto piloto, nenhuma listada | (a) sonda executada |
| F36 | Vazamento de contexto, com frase plantada no `CLAUDE.md`: subagent repetiu em 3 de 3. Processo com fontes de config vazias e prompt próprio trouxe a memória automática do projeto em 1 de 3. `--safe-mode` com prompt próprio e sem ferramentas: 0 de 3. Controle comum: 2 de 3. Com leitura de arquivo na pasta, o processo limpo achou a frase | (a) sonda executada, Haiku, amostra pequena |
| F37 | Três sessões `--bg` simultâneas com o mesmo token, reserva por criação exclusiva no hook de início e guarda em PreToolUse: 1 trabalhou, 2 tiveram Write e Bash negados e nada gravaram. Depois de `claude stop` e `claude attach`, o `pid` mudou e `id` e `sessionId` ficaram, com `source: "resume"`. Comando rodado dentro da sessão herda o token | (a) sonda executada, 1 rodada |
| F38 | `--safe-mode` desliga o servidor MCP mesmo com `--mcp-config`: ferramenta usada em 0 de 5. Com `--setting-sources ""`, `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`, `--strict-mcp-config`, prompt próprio e `--tools ""`: ferramenta usada em 10 de 10 e vazamento em 0 de 10. Controle vazou em 5 de 5 | (a) sonda executada, Haiku |
| F39 | O onboarding escolhe a ferramenta de planejamento pelos conectores da **conta**, não do projeto. Num repositório vazio com dois conectores na conta, pergunta só entre "clickup" e "notion", com "clickup" de padrão, sem oferecer o próprio repositório. Com um conector só, adota-o sem perguntar (lido, não executado) | (a) `onboarding.mjs detectar` executado em pasta vazia; `gates/scripts/onboarding.mjs:471-487`, `:733` |
| F40 | Mod em sessão `--bg`: `isInteractive: true`; o mod do gabarito 2.7.0 carrega; `$.session.usage()` traz `context.tokens`, `context.window` e `percent`. No início, antes do 1º turno, `tokens` vem ausente. Ociosa há ~18 s, o relógio do mod disparou, `clear` funcionou, `prompt.submit` abriu turno e a conversa caiu de 53.532 para 34.477 tokens. `promptCache` diz se o cache está quente e quantos tokens seriam regravados | (a) mod de sonda, 1 sessão |
| F41 | `--bg` abre em worktree vizinha de repo confiado; clone novo é recusado até o dono confiar | (a) sonda executada |
| F42 | Em 3 `/clear` seguidos de uma sessão `--bg`: `tool.call` do mod já lê `context.tokens` do turno (3 de 3); `$PPID` do hook é o mesmo `pid` do início (3 de 3); `CLAUDE_CODE_SESSION_ID` no Bash é o id novo (3 de 3). Mas a leitura no **primeiro** `tool.call` é parcial: ~35 mil ali e ~77 mil no fim do mesmo turno, porque listas de ferramentas e skills entram na 2ª chamada | (a) sonda executada, `gm26-t0/sonda-clear/` |
| F43 | Peso fixo de uma conversa trivial: 63,7 mil tokens com os conectores da conta e 38,2 mil com `--strict-mcp-config` (Opus, 2 de 2; em Haiku, 65 e 39 mil). Os subagents do projeto piloto também recebem a lista: presente em 720 de 844 | (a) sonda executada, `gm26-t0/base.sh`; transcripts |
| F44 | Sessão `--bg` retomada por `attach` depois de `stop`: no `session.start`, `context.tokens` já vem preenchido (53.914), então a ausência do campo separa conversa nova de retomada. `/compact` dispara o hook de início com `source: "compact"` e o mesmo `sessionId`. `--mcp-config` antes da instrução a engole como se fosse arquivo | (a) sonda executada, 1 sessão, `gm26-t0/sonda-res/` |
| F45 | Terminal comum: `context.tokens` ausente em início novo (1 de 1) e preenchido em `--continue` e `--resume` (2 de 2); arquivo gravado pelo mod no `tool.call` já é visto pelo comando daquele `tool.call` (5 de 5); hook de início já gravou quando o primeiro comando roda (5 de 5); `CLAUDE_CODE_SESSION_ID` no Bash é o da sessão atual (5 de 5) | (a) sonda executada, `gm26-t0/sonda-term/`. Desktop não medido |
| F46 | Fim do primeiro turno com `proxima`, 99 conversas do projeto piloto: mediana 104 mil tokens, p90 135 mil, máximo 182 mil. Acima de 160 mil: 2. Em 43 delas já houve despacho nesse turno | (a) transcripts, roteiro interno |

## 3. Abordagens

| | Como é | Ganho | Custo |
|---|---|---|---|
| A. Uma sessão só, tudo por subagent | A orquestradora conduz as tasks de todas as entregas | Simples, um diário | O contexto dela enche com todas; um pouso para tudo |
| **B. Contrato único, dois executores ao mesmo tempo (escolhida)** | Cada filha roda por `subagent` ou por `sessao`, e a orquestradora toca as duas filas juntas; o estado é o diário | Serve ao projeto piloto de hoje e a projetos pequenos; reusa núcleo, diário e painel | Exige dono por task e leitura entre clones |
| C. Serviço central residente | Um processo guarda o estado e distribui trabalho | Controle forte | Peça nova que cai, e contraria "núcleo puro, adaptadores finos" |

A B inclui a A: com o executor `subagent`, a orquestradora conduz a entrega filha ela mesma.

## 4. Decisões

- **D1. Diário é a verdade; mensagem só acorda.** A orquestradora lê o diário da filha pelo caminho no disco. `SendMessage` avisa que há algo a ler e nunca carrega decisão. Mensagem perdida não perde estado nem para o progresso: o mod da regente relê os diários das filhas por relógio e abre o turno quando há o que fazer (REQ-REG-3).
- **D2. Ordem entra pelo CLI, não por `claude -p`.** `loop.mjs <comando> --vaga <nome>` grava no diário da filha, no arquivo da sessão orquestradora. Isso elimina a sessão auxiliar, causa das #95, #98 e #113.
- **D3. A integridade não afrouxa.** A decisão da GM-22 fica. O que hoje pede clique (config do banco, pausa, plano, mutação do revisor) vira comando do CLI, com validação e evento. Editar o arquivo à mão continua perguntando.
- **D4. Quem decide o quê.** Lista fechada; o que não está na linha do dono não vai a ele.

| Decide | Assunto |
|---|---|
| CLI, sem modelo | Próxima ação, escopo, gate, trava, vaga, espera vencida |
| Orquestrador, registra `desvio` | Ordem de despacho, modelo por papel, repetir teste instável, dividir trabalho, conflito mecânico |
| Sombra | Dúvida técnica, emenda, liberação de teto, aprovação de spec e plano já revisados, MINOR para o backlog |
| **Dono** | Regra de negócio sem fonte; custo novo; credencial e segurança; produção fora da política; apagar dado sem volta; a Sombra respondeu `fora_da_regra`; o 5º teto da mesma task, ou teto que a Sombra recusou sem saída (REQ-TET-4); o mesmo comando do harness falhou 2 vezes sem saída técnica |

- **D5. Spec filha pode ser aprovada pela Sombra** (REQ-REG-11). Só com `sombra.aprova_spec: true` em `origin/HEAD`, review adversarial APROVADO do mesmo sha256 e zero BLOCKER e MAJOR aberto. Quem redigiu não revisa, e quem revisou não aprova. O padrão do produto é `false`. No Projeto piloto fica ligado, por ordem do dono de 2026-12-14. A spec guarda-chuva continua com o dono: é nela que ele dá o rumo.
- **D6. Na dúvida, o dono da task está vivo.** Sem prova de morte, ninguém reabre; a única exceção é a confirmação do dono prevista no REQ-DNO-1. O custo é uma espera; o erro contrário põe dois implementadores na mesma worktree.
- **D7. Mutações e `teste_afetado` valem pela última fonte aprovada.** Se o arquivo está no escopo da task, vale o commit revisado, como a #60 pediu. Correção feita depois entra por `plano corrigir` (REQ-PLN-1), que grava na base e vale sem rebase nem nova entrega do código.
- **D8. Vários clones continuam valendo.** Com a base por entrega, um clone só passa a bastar, mas a migração não é exigida.
- **D9. Uma fila, dois executores.** Subagents próprios e sessões disputam a mesma capacidade da máquina, por uma fila só, com a prioridade do REQ-REG-10. Não há "modo sessão" nem "modo subagent".
- **D10. Do shunt, adotar o princípio e não o mecanismo.** Adotamos: conteúdo bruto fica fora do contexto caro; a regra é cobrada por código, não só sugerida; a recusa já traz o comando certo; a lista do que **não** se delega é explícita; o ganho é medido por cenário. Não adotamos: barrar leitura por número de linhas, porque F20 mostra que aqui o peso é outro; enviar código a serviço externo; gerador de código sem teste nem revisor.
- **D11. Subagent é o padrão; sessão precisa se justificar.** O F30 não mostra vantagem de custo da sessão, e ela soma uma camada de coordenação (inferência: os turnos comparados fazem trabalhos diferentes). Ela se paga quando a entrega tem 3 ou mais tasks, precisa de clone ou banco próprio, ou vai durar mais que um ciclo de contexto da orquestradora. Dentro da sessão, implementar e revisar continuam com subagent. Os números (3 tasks, 3 sessões) são ponto de partida (c), revistos pelo canário.
- **D12. Sessão nativa em segundo plano, aba só para ver.** `claude --bg` dispensa AppleScript, que causou o F26, e dá nome, estado e parada por id. Se a S2 reprovar (mod ou pouso), a sessão abre em aba pelo `it2 tab new --window`, com a mesma reserva. Nesse caso fechar a aba encerra a sessão, `claude stop` não se aplica, e `sessao fechar` pede o fim pelo diário e só então libera a vaga.
- **D13. Referência externa entra como ideia medida.** Para uma ideia virar requisito: projeto mantido, licença compatível, código lido por nós e ganho comprovado numa medição própria, sem piora de review. Sem isso, fica em "observado". Copiar código exige licença permissiva, crédito e review de segurança. Nenhum plugin ou servidor externo vira dependência. Popularidade não é critério.

| Referência | Verificado em 2026-12-17 | Uso |
|---|---|---|
| Claude Code (sessões, mensagens, `TeammateIdle`) | Oficial; F28 medido aqui | Base nativa. Agent Teams não: experimental e um time por sessão |
| Anthropic, pesquisa multiagente e engenharia de contexto | Oficial | Resultado em arquivo, retorno curto (REQ-CTX-1) |
| shunt (Spotify) | Apache-2.0, ativo, 3 contribuidores, código lido | Princípio (D10); REQ-CTX-2 só com ganho medido |
| CCManager | MIT, ativo, 20 contribuidores; CI da `main` com 10 falhas em 20 execuções; só documentação lida | Três estados claros. Aprovação automática, não |
| Gas Town | MIT, sem push desde 2026-11-14, CI da `main` quase sem sucesso; só documentação lida | Só ideia: escalar por nível, duas fontes antes de dar sessão como travada |
| Claude Squad | AGPL-3.0 | Nada: licença incompatível com cópia |

- **D14. O orquestrador age pelo dono, com o próprio nome.** Ele resolve tudo que não está na linha do dono da D4, sem perguntar. O registro nunca diz `dono`, para o dono poder conferir e desfazer. Permissão pedida pelo Claude não é dele: a saída é criar o comando que dispensa o pedido.
- **D15. O agente cliente não carrega o viés do orquestrador.** Premissa inegociável do dono (2026-12-17), para web, mobile ou qualquer produto. Quem construiu não escreve a instrução dele, não lhe conta o que mudou nem o que espera, e não filtra o que ele acha. Ele nunca é subagent (F36). O triador também é isolado.

## 5. Requisitos

### GM-26 (2.7.1) — Estancar: gasto, pouso e onboarding

**Corte (2026-12-17).** Na 2.7.1 entram REQ-TOK-1, REQ-POU-1, REQ-SOM-1 e REQ-ONB-1. Ficam para a **GM-31 (2.7.2)**, com o texto abaixo valendo: REQ-FIL-1 e REQ-SES-1 inteiros; do REQ-TOK-1, o aviso de implementador acima de 250 mil tokens; do REQ-SOM-1, a ida da segunda falha ao dono e o uso de descrição e aceite da task, que o plano ainda não guarda. Na 2.7.1 a pergunta refeita leva título, dependências, arquivos e ids dos REQs.

**REQ-TOK-1** Limite de contexto em tokens (F24, F25). O pouso dispara em `contexto.max_tokens`, padrão 200 mil, ou em X % da janela, **o que vier primeiro**. Vale no mod, no `proxima`, no Stop, no painel e no `responder`, pela mesma função. `GABARITO_POUSO_X` continua aceito como porcentagem.
- A leitura vem de `$.session.usage().context.tokens` (F40). Sem ela, vale só a porcentagem, com aviso.
- O pouso segue na fronteira atual (REQ-POU-1). Passar do limite no meio de uma task não a interrompe.
- O subagent não pousa. Task cujo implementador passa de 250 mil tokens gera aviso e entra na medição, para o plano seguinte cortar a task menor.
- O prompt recorrente do `/loop` vira ponteiro de até 300 caracteres; o estado vem do `proxima`.
- Aceite de publicação: a base sai dos transcripts já lidos (F24, F25), sem esperar entregas novas. Depois de publicar, comparar tokens por task integrada, limpezas por entrega e reprovação em review. Com 500 mil em janela de 1 milhão, repetir a comparação antes e depois.
- **Janela de 1 milhão: a limpeza é sempre em 50 %, 500 mil** (decisão do dono, 2026-12-24; substitui a de 2026-12-21, 400 mil). O harness registra isso com duas chaves, que só valem juntas: `autoCompactWindow: 1000000` no topo de `.claude/settings.json` do projeto, para todo modelo, e `contexto.max_tokens: 500000` no `harness.config.json`. Com 500 mil e sem a janela, a conversa compactaria perto de 367 mil, antes da limpeza.
- A instalação e a atualização gravam as duas, com prévia e só o que falta. Valor existente nunca é trocado, e a saída diz o que resulta. `max_tokens` só entra se a janela de 1 milhão vale, sem valor menor no topo nem no `modelSettings` do projeto, e se o settings vai para o git. O settings do usuário nunca é tocado, e trocar um item do onboarding não grava nenhuma das duas.
- Quem só atualiza o plugin segue em 200 mil. O cartão da sessão avisa em 1 linha, com o comando, quando o modelo é de 1 milhão e falta uma das duas; se um valor menor do projeto segura a janela, a linha diz qual, no lugar do comando.
- Dado as duas chaves em `origin/HEAD` e janela de 1 milhão, então pousa em 500 mil. Dado janela de 200 mil, então nada muda: 100 mil sem base, 150 mil com base de 107 mil. Dado `max_tokens` já gravado, então ele fica e só a janela entra.

**REQ-POU-1** Pouso sem armadilha (#91 #92). `iniciar` recusa com pouso pendente, antes de gravar. Despacho negado depois do `iniciar` devolve o estado anterior sem gastar a retomada. O limite é o do REQ-TOK-1, em tokens.
- **Base** é o contexto no fim (`turn.complete`) do primeiro turno depois de um `/clear` ou de início sem conversa anterior, que é o `session.start` com `context.tokens` ausente (F40), se nesse turno rodou `proxima`. Leitura no meio desse turno não serve: é parcial (F42). Medida em conversa suja não é base. Turno interrompido, com erro ou recusado não mede; vale o primeiro que terminar normal. Se nesse turno já houve despacho, a medida sai maior que a base real, o que é aceito: 43 de 99 conversas despacham no primeiro turno (F46), e um turno só de medida adiaria trabalho.
- Sessão suja acima do limite pousa antes do primeiro despacho. É exceção declarada à regra da fronteira: vale só sem task em voo e depois de gravar no diário o que a conversa decidiu e ainda não está em arquivo; com mensagem do dono aberta, `aprender` vem antes. Entre o `/clear` e a medida da base, o mod não tenta pousar. O registro é `loop.mjs decidido --texto <t>`, ou `--nada` se não há o que guardar. Grava `conversa.decidida` na sessão atual e vale também quando já há veredito na entrega. Sem ele, o pouso da conversa suja não acontece, e `proxima` e Stop pedem o comando. O CLI não sabe se o texto está completo: quem responde por isso é o orquestrador. A guarda nega o comando a subagent, e ele funciona em entrega publicada.
- Folga mínima de 40 mil tokens entre base e limite. Com menos que isso, o limite da sessão passa a base mais 60 mil, até 75 % da janela e **nunca acima de `contexto.max_tokens`**. Se nem assim houver 40 mil, a base é alta. Conversa que já despachou segue com esse limite. Sem despacho, limpa uma vez; se a conversa seguinte repetir, sem evento de task entre as duas, para com o motivo `contexto_base_alto`, dizendo o que compõe a base. Parado por isso, revisão, correção e integração continuam; só task nova espera.
- Aceite: janela de 200 mil, 107 mil depois da skill: despacha e pousa em 150 mil. Janela de 1 milhão, mesma base: pousa em 200 mil. Conversa de 400 mil que só então carrega a skill: limpa antes de despachar. Base de 140 mil em janela de 200 mil, sem despacho: limpa uma vez e, se repetir, para com o motivo. Primeiro turno de 250 mil em janela de 1 milhão: o limite continua em 200 mil.
- Números de partida (c): 200 mil de limite, 250 mil de aviso, 40 mil de folga, 60 mil de margem e 75 % da janela. São config, não constantes.
- Eventos novos: `conversa.decidida {texto}` ou `{nada: true}`, `despacho.negado {task}`, que faz a retomada seguinte da task não contar, e `contexto.base_alta {base, limite, janela}`.

**REQ-POU-4** Conversa sem loop pousa (#189). Vale só em repositório com onboarding e com `contexto.pouso_sem_entrega: true` lido de `origin/HEAD`, desligado por padrão. Sem loop ativo (sem entrega identificada, ou entrega ainda sem `plano.json`), com o contexto acima do limite do REQ-TOK-1, 0 agentes vivos e o turno encerrado, o mod abre 1 turno pedindo a retomada num arquivo da sessão; confere que o arquivo é desta sessão, mais novo que o pedido e traz objetivo, feito e próximo passo; limpa a conversa e submete a retomada. Com `/loop` armado, a retomada traz o prompt literal dele.
- Nunca limpa: cópia de vaga sem posse, sessão `-p`, com `PAUSAR`, com agente vivo, com comando em segundo plano ou com pergunta aberta ao dono. Em cada caso diz o que espera. O "agora não" do dono vale onde há diário (entrega identificada sem `plano.json`); sem entrega, o freio é a pausa.
- A decisão de limpar é uma função pura, testada sem o mod; o mod só executa. Sinal ausente (o mod não sabe dizer se há comando em segundo plano ou pergunta aberta) ⇒ não limpa.
- Arquivo ausente, velho, de outra sessão ou sem as 3 partes ⇒ não limpa e avisa 1 vez, com o motivo e o comando. Se o envio da retomada falhar depois de limpar, o aviso traz o caminho do arquivo.
- O estado é por sessão: duas sessões no mesmo checkout não se misturam. No máximo 3 tentativas por conversa. Com loop ativo nada muda.
- Se a medição em sessão real perder 1 retomada em 3, não achar caminho gravável sem pergunta, ou não achar sinal de comando em segundo plano ou de pergunta aberta, fica só o aviso, sem limpar.

**REQ-FIL-1** Fila do orquestrador (F27). Cada item tem id, tipo, responsável efetivo, tasks afetadas e o evento que o fecha.

| Tipo | Responsável | Afeta | Fecha com |
|---|---|---|---|
| Dúvida com categoria técnica | Sombra | Task citada | `decisao.sombra` da mesma pergunta, **sem** `fora_da_regra` |
| Dúvida do dono, ou **sem categoria** | Dono | Task citada | `dono.resposta` |
| Emenda proposta | Sombra se `julga_emendas` ligada; senão dono | Só o que ela congela hoje (F11) | Julgamento |
| Teto de rodadas | Sombra se `libera_teto` ligada; senão dono | A task | Liberação |
| Operação do harness que falhou | Orquestrador | Task citada | `fila resolver`, ou o que prova que a operação deu certo depois da falha: evento da própria task, vaga aberta ou consulta à Sombra aberta |
| Mensagem do dono | Orquestrador, antes de limpar a conversa | Nenhuma | `aprendizado` ou `aprendizado.nada`, como hoje |
| Spec, release, pausa do dono | Dono | Como hoje | Evento atual |

- Sombra responde `fora_da_regra` ⇒ o item **não** fecha: passa ao dono, com a pergunta e o motivo, e segura a task citada. Segurar uma task não para o loop: ela e as que dependem dela esperam, e o resto segue.
- A dúvida categorizada é um tipo novo de evento, `duvida.aberta {texto, categoria, task}`, porque `nota` recusa esses campos. `anotar --tipo duvida` passa a aceitar `--categoria`, com a lista da D4, e `--task`. Sem `--categoria` o comando continua aceito como hoje, avisa, e a dúvida fica com o dono. Categoria `tecnica` exige `--task`: sem ela a Sombra não tem âncora. Dúvida antiga, sem categoria, fica com o dono.
- Eventos novos para o que hoje não deixa rastro: `operacao.falhou {comando, motivo, task}` e `sombra.falhou {pergunta_hash, motivo}`.
- **Ordem em `proxima`:** pouso, integrar, `resolver`, despacho novo. `resolver {itens, junto}` traz os itens de `orquestrador` e `sombra` e, no mesmo retorno, revisão, correção e tasks não afetadas. Assim a fila é tratada todo turno e nunca congela o resto. Cada item traz a etapa (perguntar ou executar) e o comando exato, para decisão já dada não voltar como pergunta. A decisão da Sombra sobre emenda traz o julgamento em campo próprio, `aprovar` ou `rejeitar`; o comando nunca é deduzido do texto da resposta.
- Item visto em 2 `proxima` seguidos com pelo menos um turno entre eles, sem tratamento (pergunta já feita à Sombra conta como tratamento), tira as tasks **novas** de `junto` até ser tratado. Revisão, correção e integração seguem.
- Sombra que falha 2 vezes no mesmo item ⇒ o responsável efetivo vira o dono e a suspensão das tasks novas cai. A task citada continua segura até a resposta dele. Pergunta refeita sem resposta da anterior conta como falha.
- Item só espera a Sombra com agente vivo e na mesma conversa. Fora disso, volta a `resolver`.
- O mod permite o Agent da Sombra acima do limite de contexto só quando não há pouso possível. O Stop não bloqueia por `resolver` repetido sem mudança, e fechar item conta como progresso.
- `fila resolver <id> --resultado <texto>` recusa item do dono e item da Sombra. Item só sai do dono por resposta dele, ou por decisão da Sombra de que a categoria está errada, ligada à pergunta; isso grava evento e aparece na lista de revisão.
- Painel: "fila do orquestrador: N" e "só você decide: N". O item do dono traz opções, recomendação e idade.
- O registro diz `orquestrador`, nunca `dono` (D14). O que ele fez pelo dono fica listado, com o comando de reverter quando houver.
- Na GM-31 vale para a entrega da própria sessão. Dentro de outra sessão, usa o REQ-REG-4.
- Dado dúvida técnica na T3 e T4 livre, quando roda `proxima`, então vêm `resolver` com a dúvida e a T4 em `junto`. Dado dúvida sem categoria, então vai ao dono e `fila resolver` recusa. Dado contexto acima do limite e item aberto da Sombra, então o pouso sai primeiro e o item volta depois.

**REQ-SES-1** Abrir sessão uma vez só (F26). `loop.mjs vaga registrar <apelido> --raiz <caminho>` guarda clone, conta e recursos na pasta de estado da máquina. Na GM-31 a vaga é sempre da mesma conta da regente; conta diferente é recusada até ser medida. `loop.mjs sessao abrir <apelido> --entrega <id> --assunto <texto>` é o único caminho para abrir.
- **Nome:** `<entrega> <assunto>`, por exemplo `PBI-2 validação por rodadas`, até 40 caracteres. Nome em uso ⇒ recusa.
- **Instrução inicial fixa**, montada pelo CLI: rodar o loop daquela entrega, com ponteiros e sem texto livre da regente.
- **Reserva antes de abrir:** criação **exclusiva** do arquivo da vaga, que falha se já existe, com token e prazo. Vaga reservada ou com sessão viva ⇒ recusa, com o nome da sessão.
- **Abertura (D12):** `claude --bg --name`, com arquivo `--settings` próprio, só leitura do dono, que leva o token e `bgIsolation: "none"` (F32, F33). Variável do shell não serve. O modo de permissão é o do projeto; nunca abre ignorando permissões, e o CLI recusa se a config pedir.
- **Sem os conectores da conta, só os que a entrega declara (F43):** abre com `--strict-mcp-config` e, quando a vaga declarar `mcp`, com a config desses servidores. Padrão: nenhum. A resposta do `vaga registrar` diz isso. O registro guarda só o caminho da config, nunca o conteúdo. O que some são os conectores da conta e os servidores de plugin; `claude-in-chrome` e `easel` continuam (medido). O que abre sem conector também deixa os subagents dela sem o peso.
- **Confirmação:** a primeira sessão a iniciar cria a posse da vaga, de forma exclusiva, e grava o `id` curto. A dona é um processo: `pid` e início, que ficam em `/clear` e compactação. Na retomada o processo muda, e o hook de início o renova quando o `sessionId` é o da dona e o processo anterior morreu. O `id` curto só serve para achar e parar a sessão: o hook não o recebe. Código de saída 0 e `id` impresso não provam abertura: vale o estado em `claude agents --json --all`. `failed` conta como tentativa e não prende a vaga. Compactação não muda a dona. O mesmo `sessionId` em outro processo, com a dona viva, é cópia. Leitura de processos que falha no hook de início é repetida 1 vez, na sessão da vaga e na regente. Falhando de novo, a sessão da vaga é recusada por processo ilegível, e o cartão diz isso, sem afirmar que a vaga tem dona; a reserva da regente fica como estava. O caminho da guarda não repete: ali o prazo é de 5 s.
- Processo filho herda o token (F37). Sessão com token, mas em outro processo com a dona viva, ou que chegou depois da posse sem ser a retomada dela, é **recusada**, seja cópia, seja `claude -p` filho.
- **Sessão recusada ou ainda sem confirmação não trabalha:** a guarda nega escrita, Agent e Bash fora de uma lista de leitura, e o CLI nega todo comando que grave estado. A regente a para pelo `id`. Stop e mod também não gravam por ela.
- Vaga cujo `id` não aparece mais e cujo processo morreu fica `livre` só depois de `sessao recuperar <apelido>`, que confere as duas coisas. Sessão parada e listada continua dona. Vaga que abriu sem confirmar não tem posse: `fechar` usa o `id` guardado na reserva, e `recuperar` exige nenhuma sessão viva com aquele `id` ou nome, e prazo vencido ou abertura `failed`. Toda conferência usa a lista completa, com as paradas.
- **Sem resposta não é falha:** prazo vencido vira `incerta`. Antes de tentar de novo, o CLI confere processo, reserva e `claude agents --json` **com a conta da vaga**. No máximo 2 tentativas por vaga e 6 aberturas por hora na máquina (c). Depois disso para de abrir e põe o item na fila.
- Pasta sem confiança (F29) ⇒ recusa com o passo: o dono abre uma vez e aceita. O CLI nunca edita essa confiança.
- `sessao fechar` age só em sessão com reserva desta regente, confere o `id`, e recusa com task em voo. A autoridade da regente passa para a sessão dela depois do pouso e da retomada: vale o mesmo processo (`pid` e início), ou o mesmo `sessionId` com o processo anterior morto. O hook de início mantém esse registro em dia. Regente comprovadamente morta, e só ela, pode ser substituída por `sessao assumir <apelido>`, pedido por sessão da mesma conta, do mesmo repositório e da mesma entrega, que não seja ela própria uma vaga. O comando grava evento, é negado a subagent, e sem leitura do processo a regente conta como viva. Reaproveitar vaga é fechar e abrir outra.
- O orquestrador só vê, acorda e fecha sessões do registro. Nunca digita em terminal.
- Aceite: 3 pedidos iguais executados juntos resultam em 1 sessão trabalhando; uma cópia com o token da vaga que ignora o aviso não consegue editar, despachar nem gravar; a sessão boa passa por um `/clear` e continua dona da vaga.

**REQ-SOM-1** Sombra sem beco (#79 #85 #100 #101). REQ em item de lista é reconhecido. `registrar` recusa liberação sem `libera` booleano, e o prompt diz que o campo é obrigatório. Liberação de teto não exige o texto do REQ. `abrir` avisa quando um REQ do plano não tem parágrafo na spec.
- Recusa de `perguntar` por falta do REQ refaz a pergunta com o título, a descrição e o aceite da task, **sem** buscar os REQs, porque buscá-los de novo falharia igual. Se a segunda também falhar, o item vai ao dono uma vez, na categoria "comando falhou 2 vezes" da D4, e a oferta encerra. Descrição e aceite são campos opcionais da task no `plano.json` (`descricao` e `aceite`); sem eles, a pergunta leva o que o plano tem.

**REQ-TET-1** Teto sem beco (#132, itens 1 e 2). O teto continua liberado só pela Sombra ou pelo dono; o orquestrador nunca libera. Quem decide em cada teto é o REQ-TET-4.
- **Recusa da Sombra.** Com `sombra.julga_emendas` ligada e nenhuma proposta aberta da task, o `proxima` traz a saída de cada task recusada, em qualquer ação: o comando para propor a emenda que a recusa pede. Vale 1 vez por teto. Aprovada a emenda, a Sombra é perguntada de novo. A recusa nunca libera, e a task segue no lote do dono até lá.
- Sem saída, a task é do dono, como hoje: `julga_emendas` desligada, âncora em que o orquestrador já não pode propor, ou um dos freios do REQ-TET-4.
- **Só MINOR.** REPROVADO sem BLOCKER nem MAJOR não vale da rodada 2 em diante: o CLI recusa sem gravar, e o revisor, nunca o orquestrador, aprova com os MINOR no backlog ou reclassifica o achado. A mensagem traz as duas saídas e lembra que falta de prova, mutação viva e suíte que não roda são achado grave, não MINOR. Na rodada 1 segue aceito.
- Dado teto com 1 BLOCKER, recusa da Sombra e nenhuma emenda, quando roda `proxima`, então `liberacao` traz `oferecer: false` e a saída. Dado a emenda aprovada e a Sombra com `libera: true`, então a task volta a `pendente` sem comando do dono.

**REQ-TET-2** Retomada por progresso (#132, item 3). A retomada de task em voo sem agente vale 1 vez por trecho sem progresso, e não mais 1 vez na vida da task. Devolvem a vez o `review.veredito` da task e o `task.concluida` sem motivo; `task.iniciada` e a reentrega (`concluir --motivo`) não devolvem, com uma exceção: a reentrega por `gate` com sha diferente do que o último revisor recebeu devolve, porque há commit que ele não viu. É o caminho da saída do `sha_diferente`, abaixo. Duas mortes sem progresso entre elas param o loop, como hoje. Os perdões existentes (despacho negado, espera declarada, bloqueio, dono e Sombra) não mudam.
- Revisor que recebeu um sha diferente do HEAD da branch: o APROVADO continua recusado, e a recusa traz a saída em 3 comandos (`reabrir`, `concluir --motivo gate`, `iniciar revisor`). O revisor revê o commit novo, qualquer que seja o diff.
- Dado revisor morto com a retomada gasta antes do último `task.concluida`, quando roda `proxima`, então vem `retomar`. Dado revisor morto 2 vezes sem progresso, então vem `parar nao_conseguiu`.
- Dado revisor que recebeu o sha A, a saída do `sha_diferente` seguida até o revisor do sha B e a morte dele, quando roda `proxima`, então vem `retomar`. Dado a segunda morte sem commit novo, então vem `parar nao_conseguiu`.

**REQ-TET-3** Total de reprovações à vista (#135, itens 1 e 3). Liberar a task recomeça a rodada, mas não esconde quantas vezes ela já foi reprovada.
- O total conta as reprovações da task na vida inteira dela. Veredito avulso, dado com a task já no teto, não conta. Liberação, retomada e volta de fora não zeram.
- Aparece quando houve reprovação em ciclo anterior: no `proxima`, no item do painel que traz o botão de liberar, na atenção do painel até a task ser integrada, na resposta do liberar e no brief da Sombra. No primeiro teto não aparece, porque repetiria a rodada.
- É só informação. Não muda quem libera nem quando: a D-G17 do dono segue valendo, sem limite numérico de liberações. O total não entra no texto fixo da pergunta à Sombra, então decisão já registrada continua válida.
- Dado 2 reprovações, a liberação do dono e mais 2, quando roda `proxima`, então a oferta traz 4. Dado 6 ciclos com progresso medido, então a Sombra segue podendo liberar.
- A ação `replanejar` é o REQ-TET-4 (2.9.2). Fora daqui, na #135: dividir a task como saída do replanejar, e a marca `tardio` no achado novo em trecho antigo.

**REQ-TET-4** Replanejar e teto de vida (#132, #135; D1 do dono, 2026-12-30). Com `sombra.libera_teto` ligado em `origin`, o dono só recebe um teto quando a decisão é dele. Vale a 1ª linha que casar:

| Condição | Quem decide |
|---|---|
| 5º teto da vida da task, ou depois | Dono, com reprovações, tetos e abordagens tentadas em 1 linha |
| A Sombra falhou 2 vezes na pergunta, respondeu `fora_da_regra`, ou recusou sem saída | Dono, como antes |
| 3º ou 4º teto da vida; ou gasto acima do limite do REQ-SOM-2; ou 2 abordagens novas sem convergir | Sombra, em modo `replanejar` |
| O resto | Sombra, como antes |

- "Teto da vida" conta as vezes em que a task chegou ao teto. Liberação, retomada e volta de fora não zeram.
- No modo `replanejar` a Sombra recebe os achados BLOCKER e MAJOR de todos os ciclos da task que ainda têm review legível (os ausentes são ditos), o total de reprovações e as abordagens já tentadas. Só libera com abordagem nova escrita, mesmo com progresso medido; liberação sem ela é recusada sem gravar. Pode recusar pedindo emenda do aceite ou adiar com fonte, como já podia: recusada, a task fica no teto, sem despacho, com a saída do REQ-TET-1.
- BLOCKER de segurança ou de perda de dado não se resolve afrouxando o aceite: o brief do replanejar diz isso.
- O número 5 é 1 acima do máximo já visto (4 tetos, em 2 de 88 tasks). Limita o gasto do erro: nenhum sinal medido separa a task que converge da que não converge (1º teto 77 %, 2º 63 %, 3º 57 %).
- Com a flag desligada, todo teto segue com o dono. Nenhum tipo novo de evento.
- Dado um teto com orçamento estourado só pela noite parada, quando roda `proxima`, então a Sombra é perguntada e o lote do dono vem vazio. Dado o 3º teto, então a oferta vem em modo `replanejar`. Dado o 5º, então a task vai ao lote do dono com o histórico.
- Limite desta versão: dividir a task não é saída do replanejar. Depende de mudar o plano por comando (REQ-PLN-1, 2.9.3); até lá, se a Sombra concluir que a saída é dividir, recusa dizendo isso e a task vai ao dono.
- Fora daqui: trocar o modelo do implementador como saída; a marca `tardio`; responder "sim" em texto comum.

**REQ-ONB-1** O planejamento fica no próprio repositório, sem pergunta (F39). O padrão é `fluxo.ferramenta: "arquivos"` com `mcp: null`, gravado como fato e mostrado na prévia.
- Conector, da conta ou do `.mcp.json`, não prova que o projeto usa a ferramenta: nunca é adotado, nem vira pergunta ou padrão.
- Ferramenta externa só entra por pedido do dono, com `trocar planejamento`, que lista "no próprio repositório" em primeiro e depois os conectores achados.
- Config com `fluxo.ferramenta` já gravada não muda. Se foi adotada sem escolha registrada, o `--atualizar` avisa em uma linha como trocar, sem trocar sozinho.
- A prévia diz em uma linha quando há conector disponível. `ferramentas-mcp.json` ilegível ou `claude mcp list` falhando não geram pergunta.
- Dado repo novo e 0, 1 ou 2 conectores na conta, quando roda `detectar`, então `planejamento` sai como "arquivos" e não aparece em `perguntas`. Dado `fluxo.ferramenta: "clickup"` gravado, então nada muda.

### GM-27 (2.8.0) — Confiar e ver

**Corte (2026-12-19; recorte 2026-12-21; corte da 2.8.1 em 2026-12-22):** a 2.8.0 (GM-27) entrega REQ-SEG-1, salvo a recusa de sessão `-p` nos hooks do dono; REQ-SEG-2; REQ-DNO-1, salvo o último item (confirmação do dono para dona sem processo legível); REQ-DNO-2; REQ-GAT-1, salvo a recusa do `plano-executavel` e os `recursos` da task no `integrar`; REQ-GRD-1; e, do REQ-ESP-1, só a regra da espera no núcleo. A 2.8.1 (GM-32), logo depois, entrega o resto desses requisitos, REQ-GAT-2 a 4, GRD-3, 4 e 5, o comando, a renovação e o AGUARDANDO do REQ-ESP-1 e a #84 do MIU-1. A 2.8.2 (GM-33), depois da 2.8.1, entrega REQ-REG-5, CTX-1, SES-2 e 3 e, do MIU-1, a #97 e a sessão auxiliar da #99; também corrige os falsos positivos da guarda sob o REQ-SEG-1 (citação e leitura passam, execução nega). REQ-DNO-3, GRD-2, PNL-2 e as #75 e #86 do MIU-1 vão para uma entrega própria depois da 2.9.0 (o PNL-1 saiu na 2.8.4). A 2.8.3 (GM-34), depois da 2.8.2, entrega o REQ-REL-1 (relógio), salvo a consulta por conta de vaga, a mensagem entre sessões, o aviso nativo e a ida à fila da sessão em `waiting` por permissão, que vão para a GM-29; REQ-TET-1 e REQ-TET-2 (#132, em parte) e a mudança do REQ-TOK-1 de 2026-12-24; até lá a retomada automática segue pelo `/loop`. A 2.8.4 (GM-35), depois da 2.8.3 e antes da GM-28, é de firmeza: entrega o REQ-GAT-5, o REQ-PNL-1, antecipado por prioridade do dono (D-G23), salvo a abertura do painel quando a leitura falha, o REQ-PNL-3, pedido urgente do dono (D-G25), e, a pedido dele (D-G24), a mensagem da recusa da #154 (REQ-GRD-5), e corrige, com o texto novo de cada um, o REQ-SES-1 (leitura do processo no início da vaga), o REQ-REG-5 e o REQ-REL-1 (o turno do relógio não é conversa do dono) e o REQ-TET-2 (reentrega com commit novo). A 2.8.5 (GM-36), logo depois, entrega o que saiu da 2.8.4 para o painel real publicar antes (D-G25, "entregar em partes"): o REQ-TET-3, o REQ-SOM-2, antecipado da GM-29, a #165 (REQ-MIU-1) e a abertura do painel quando a leitura falha (REQ-PNL-1). Entrega também o REQ-DNO-4 (#150, em parte) e a prova do encerrar com a base reescrita (REQ-PNL-3). Sai só a regra única para pedir o `/loop` antes da primeira task (REQ-REL-1), retirada com medida. Onde esta spec citar a GM-27 para um requisito ou parte da 2.8.1, vale a GM-32; para os requisitos da 2.8.2, vale a GM-33. Até a 2.8.1, task em voo com dona sem processo legível só sai pela própria dona. **Corte da 2.9.0 (2026-12-27, D-G59 a D-G61):** a 2.9.0 (GM-28) entrega REQ-POU-4, REQ-FLX-1, REQ-FLX-2, REQ-MET-1, REQ-REG-7 e REQ-DNO-5, e do REQ-DNO-4 e do REQ-MIU-1 só o que o texto de cada um ganhou nesta data. O REQ-PAR-1 vai para a 2.9.1 (GM-37), entrega própria logo depois, com a correção da corrida da marca (REQ-GAT-1), os testes que caíam por carga (REQ-GAT-5) e o REQ-GAT-6. **Corte da 2.9.1 (2026-12-28):** o REQ-PLN-1, o REQ-PLN-2, o REQ-GRD-2 e o REQ-DNO-3 (este atrás da medição S8, que roda durante a 2.9.1) vão para a 2.9.2, entrega seguinte, porque o REQ-PLN-1 grava no checkout da entrega, que só existe depois do REQ-PAR-1. O REQ-AMB-1, o REQ-REG-11 e o encerrar pelo orquestrador (REQ-DEL-1) vão para a GM-29 (2.10.0). O resto do REQ-REL-1 (mensagem entre sessões, leitura por conta de vaga, aviso nativo e a ida à fila da sessão em `waiting`) segue com o REQ-REG-3, na GM-29.

**REQ-SEG-1** Comando que grava estado é só do orquestrador (F23). A guarda nega a subagent todo comando do CLI que grave plano, emenda, pausa, ordem, espera, trava, veredito ou liberação, por lista fechada do que cada papel **pode** rodar. O revisor pode `mutar`; o implementador pode `mutacoes`, só na própria task ainda não concluída (REQ-GRD-5); os demais, só leitura.
- A regra vale para **execução**, não para citação do nome: `grep` ou leitura do script passa. Neste repo, o implementador roda a cópia do CLI em desenvolvimento só contra pasta temporária de teste, nunca contra o `.harness` real.
- Comando que abre outro `claude` para digitar comando do dono: subagent é negado, e para o orquestrador a guarda pergunta. Na GM-27 isso cobre `retomar`. Na GM-29 passa a cobrir `delegar`, `aprovar`, `liberar`, `emenda`, `responder` e `reabrir-entrega`, quando o caminho oficial (REQ-REG-4) já existe. Até lá, o uso atual do projeto piloto segue sem clique novo.
- Os hooks de `retomar` e `delegar` recusam sessão `-p`, se a S1 mostrar que dá para distinguir.
- Comando novo fora da lista nasce negado. O corpus da guarda ganha um caso por comando e por papel, também com caminho absoluto, `cd` e interpretador.
- Vem primeiro na GM-27. Os comandos com poder que a GM-31 cria (`vaga registrar`, `sessao abrir|fechar|recuperar|assumir`, `fila resolver`) já nascem negados a subagent, com o próprio caso pelo adaptador real da guarda: o corpus não exercita `Monitor`.

**REQ-SEG-2** Refs de origem presentes (#83). Sem `origin/HEAD` ou sem a branch padrão, tudo que só vale de `origin/HEAD` fica desligado em silêncio. `abrir`, cartão e doctor passam a acusar, com o comando exato. O reparo é do CLI (`loop.mjs refs preparar`), que só cria a ref que falta e nunca muda uma existente.

**REQ-DNO-1** Dono da task em voo (#95 #98 #113 #83). `iniciar` exige a sessão e grava `dono {sessao, pid, inicio, config}`. Só a dona reabre por `retomada` ou grava `loop.parar` por órfã. Outra sessão só assume com prova de morte: o processo não existe ou o horário de início não bate. Sem leitura possível, conta como vivo; a única saída sem prova é a confirmação do dono, no último item.
- O critério é **ser a dona**, não ser interativa: o app desktop chega com `isInteractive: false` e é legítimo.
- Dado T1 iniciada pela sessão A viva, quando B roda `proxima`, o mod ou o Stop, então nenhum evento de T1 é gravado e a resposta é `esperar{dono_vivo}`.
- Dado o processo de A morto, quando B roda `proxima`, então vem `retomar` e a nova dona é B.
- Dado a própria dona depois de `/clear`, quando o agente segue vivo ou a task é dela como executora, então vem `continuar`, com a task e o ponteiro.
- Dado um evento antigo, sem `dono`, então ninguém reabre sozinho: `proxima` pede `assumir <task>`, que grava a dona. `assumir` recusa se houver outra sessão viva no mesmo checkout.
- Passar a sessão no `iniciar` não pode fazer a entrega parecer publicada: hoje `loop` vale como "qualquer sessão" em `recusarSePublicada`, e isso se mantém para a dona.
- Task em voo cuja dona foi gravada sem processo legível só é solta por outra sessão se o dono confirmar que aquela sessão acabou, digitando `/gabarito-mestre:liberar <task>`. O evento fica com origem `dono`. Orquestrador, Sombra e subagent não confirmam por ele, nem pela ordem com `--vaga` (REQ-REG-4).
  - Dona com processo gravado não passa por este caminho: viva, recusa; morta, vale a prova; ilegível no momento, recusa.
  - Enquanto a task estiver assim, ela aparece em "só você decide", com a task, a sessão da dona, a idade, as duas opções (voltar à sessão com `--resume`, recomendada primeiro, ou confirmar que ela acabou) e o comando. Aparece também quando há outras tasks andando, segura só ela e as que dependem dela, não para o loop, e some quando a task sai dessa situação.
  - A resposta do comando manda encerrar a sessão antiga e os agentes dela, se ainda rodarem.

**REQ-DNO-2** Executor orquestrador não é órfão (#110). Task iniciada com `--executor orquestrador` só fica órfã se a sessão dona morrer.

**REQ-DNO-3** Agente retomado ou esquecido (#103 e caso do PBI-3 e PBI-2). Agente retomado por `SendMessage` conta como vivo. Agente vivo de um papel já encerrado aparece no painel com a task e o tempo, e `iniciar` avisa antes de pôr outro na mesma worktree. O harness não encerra agente sozinho.

**REQ-DNO-4** O que espera o dono é real e tem resposta (#150, em parte). Fonte: spike de 2026-12-26, 20 cenas pelos scripts reais e contagem em 13 clones.
- **Aprovar sem argumento** lista só as entregas em curso sem spec aprovada, com o comando de cada uma, e diz quantas já terminadas ficaram de fora. Terminada é a que tem todas as tasks do plano integradas, adiadas ou cortadas, ou a que tem `registro.md` e nenhum evento de task nem de reabertura no diário deste clone. Sem `registro.md`, plano que não se lê não prova término. `/aprovar <ID>` vale para qualquer uma. Antes: 220 de 333 linhas (66 %) eram de entrega terminada por esta regra.
- **Responder** lê o mesmo que o painel: o padrão de id de `origin/HEAD`, a base da entrega e as specs do checkout da sessão. A entrega da branch vem primeiro. Dúvida que não está nela é procurada nas outras entregas do mesmo repositório: se só 1 tem ou já teve uma pergunta com aquele id, e ela está aberta, a resposta vai para ela e diz o nome. Já fechada em alguma, pelo dono ou pela Sombra, ou presente em 2 ou mais: recusa. Entrega encerrada é pulada. Id já respondido na entrega da branch não é procurado fora, e sessão de vaga nunca procura fora: a posse é da vaga, não da entrega. Pergunta que depende da branch ou da sessão nunca é procurada fora. Diário ruim de outra entrega não derruba a resposta da entrega da branch.
- **Merge da release.** Com a base da entrega em `main`, a PR que entrou só em `next` não tira o item do painel. O painel avisa onde ela entrou e dá o comando do dono para depois do merge. A guarda e o relógio seguem com a regra de entrega publicada de antes.
- Dado a dúvida da entrega A e o prompt na worktree de uma task, quando o dono responde, então a resposta entra no diário da A. Dado o mesmo id em duas outras entregas em curso, aberto ou já respondido, então nada é gravado.
- Fora daqui, na #150: fechar dúvida só porque a task dela integrou (0 casos reais com o campo `task`); esconder "spec aguardando aprovação" com tudo integrado (16 de 17 são spec mudada depois de aprovada, item verdadeiro); tirar o merge da release por ancestralidade do git (0 de 26 casos a provam) ou pela virada que não cita a entrega; responder de outro clone.
- **Entrega encerrada não pede nada (2.9.0).** O `proxima` de entrega com `entrega.encerrada` vigente devolve espera com o motivo `entrega_encerrada` e diz o PR, a via e o comando de reabrir; nunca concluir, despachar nem integrar. Reaberta pelo dono, volta ao normal.

**REQ-DNO-5** Pedidos do dono no começo. Antes da 1ª task iniciada, o orquestrador simula os despachos e registra de uma vez o que só o dono decide, uma dúvida por item, com a categoria da D4 (`custo`, `credencial`, `producao`, `apagar_dado`, `regra_negocio`), e segue no que não depende. Na 2.9.0 é regra da skill, com o comando que já existe (REQ-FIL-1). Inclui o `encerrar`, que segue do dono: antes de pedi-lo, o orquestrador confere no diário se a entrega já tem `entrega.encerrada` vigente; se tem, não pede e encerra o turno, porque não há o que esperar; se não, pede numa linha, com o comando pronto e o que conferiu. O produto não ensina o modelo a gravar o encerramento. O campo próprio no plano fica sem versão: a medição teve 4 pedidos em 2 entregas.

**REQ-GAT-1** Banco restaurado (#80 #106). A mutação aceita `restaurar`, e a config aceita um padrão por caminho (`gates.restaurar`: padrão de arquivo, recurso e comando). O gate roda o restauro depois de cada mutação, também em falha, e no fim repete o teste sem mutação.
- Task e suíte declaram `recursos` (ex.: `banco:piloto3`) já na GM-27, sem trava; a trava vem no REQ-PAR-2.
- Restauro ou repetição com falha ⇒ gate REPROVADO e recurso marcado `sujo`. A marca fica na pasta de estado da máquina, com o recurso, o comando e o arquivo original. Qualquer gate que use o recurso, de qualquer task ou clone, restaura antes de medir; se não conseguir, reprova dizendo o motivo. Sem o arquivo original, a saída é `loop.mjs recurso limpar <nome>`: roda a conferência declarada do recurso, só tira a marca se passar, e grava evento.
- Um gate nunca tira a marca de outro gate vivo. Quem vai tirar a marca de um gate morto cria antes uma trava exclusiva, ligada à marca que leu; só o dono da trava confere e apaga. Trava de processo vivo ⇒ `recurso_em_uso`, com o pid; de processo morto ⇒ outro assume. `recurso limpar` toma a trava antes de gravar o evento. A prova é um teste que segura o processo entre conferir e apagar, sem depender de relógio nem de carga. Limite: a trava protege a retirada da marca, não o comando de restauro; o restauro de um gate lento ainda pode rodar enquanto outro mede, até a trava do recurso (REQ-PAR-2).
- Mutação em arquivo que a config declara como de banco, sem restauro ⇒ `plano-executavel` recusa antes do `abrir`.

**REQ-GAT-2** Contagem cedo e correta (#96). O gate conta o resumo do Playwright e linhas com prefixo de monorepo, se a T0 confirmar o prefixo. Suíte verde sem contagem reprova como hoje, mas o resultado fica guardado por árvore, comando e ambiente: corrigida a contagem, ela não roda de novo. Só é reaproveitada a suíte que declara `recursos: []`; sem declaração, ou com recurso, roda sempre.

**REQ-GAT-3** Integrar com merge (#117). Com a base ancestral da task, não há rebase. Sem ser ancestral e com commit de merge na task, usa `--rebase-merges`. Conflito aborta como hoje.
- Aqui, **linha principal** é `origin/<entrega.base>` lida depois de um fetch do próprio CLI, não a branch da entrega.
- Numa task com merge, commit alcançável pela linha principal sai da conferência de escopo, do padrão de commit e da varredura.
- O resultado do merge é comparado com o merge automático dos mesmos pais (`git merge-tree --write-tree`). Arquivo em conflito, ou diferente do automático, precisa estar no escopo e vai listado ao revisor. Assim, resolver descartando o lado da `main` não passa calado.
- Aceite: a T6 do PBI-4 reproduzida, do merge até `task.integrada`, sem contorno. E um commit fora do escopo, escondido ao lado do merge, reprova. E um conflito resolvido só com a versão da entrega aparece para o revisor, ou reprova se estiver fora do escopo.

**REQ-GAT-4** Mutações da base e da task (#121). No `integrar`, se o arquivo de mutações da base mudou depois do ancestral comum entre ela e o commit revisado, e difere do arquivo desse commit, recusa `mutacoes_divergentes` com as que faltam ou mudaram, e nada é integrado.
- Mantém a #60: com a base parada desde o ancestral comum, vale o arquivo do commit revisado.
- Saída: trazer a base para a task, concluir e revisar de novo. A mensagem diz isso.
- A partir da 2.9.2 (REQ-PLN-1), mudança na base que veio de `plano corrigir` ou `emenda aplicar`, com evento, não é divergência: vale a D7, e só o gate roda de novo, com a lista corrigida.
- Aceite: base com 8 e task com 5 ⇒ recusa. Task com 8 e base com 5 antigas ⇒ integra com 8. Task que trouxe as 8 da base e acrescentou 1 ⇒ integra com 9.

**REQ-GAT-5** Teste que não depende da máquina. Na suíte deste repo, um teste só reprova por defeito do que ele testa, nunca por carga, ordem de processos ou relógio de parede.
- Processo falso que depende de um arquivo espera o arquivo aparecer. Prazo curto de um caso vale só para o programa que o caso mede. Suíte falsa termina por sinal, não por tempo.
- Tempo só entra em asserção quando ele é a regra. Nesse caso vale a menor de várias medidas, e não uma só.
- Cada correção traz a prova: um atraso injetado que derruba o teste de antes e não derruba o de agora. Carga artificial serve para achar a causa, não como prova.
- 2.9.1 (GM-37): o relógio do teto da checagem rápida é limpo na saída do comando (comando que saiu a tempo não vira "lento"); os ouvintes de SIGINT e SIGTERM dela existem antes de o comando nascer, para o sinal que chega logo depois não deixar o grupo vivo; e entram os testes que a medição M8 reproduzir com atraso injetado, entre os 3 que caíram nas integrações da 2.9.0 e a leitura do `ps` em `gate-restauro.test.mjs`. O que não reproduzir em 20 voltas sob carga, nem com atraso injetado, fica no backlog e passa a ser lido pela mensagem que o gate guarda (REQ-GAT-6).
- Fora daqui: os tetos de parede de 2 s ou mais, que nunca caíram, e a redução da concorrência da suíte, que custou 23 % a mais de tempo sem ganho medido.

**REQ-GAT-6** O gate diz por que o teste caiu. Quando uma suíte reprova, o relato traz, para cada teste que caiu, a mensagem da asserção e o arquivo com a linha, até 8 testes, com até 30 linhas e 2 KB cada. Suíte que morre sem resumo: as últimas 40 linhas da saída. O gate não repete teste, não muda o veredito e não grava evento por isso: gate vermelho segue vermelho.
- Fora daqui: integrar com gate vermelho quando o único teste que caiu é de arquivo fora da task e passa isolado. É regra que libera; não entra nesta versão. Antes de ir a qualquer plano, é rodada, só em leitura, sobre os relatos reais das integrações que caíram, com a tabela dos casos certos e errados.

**REQ-GRD-1** Leitura não pergunta (#94 #111). `git remote`, `git remote -v` e `git remote get-url` passam. `add`, `set-url`, `remove` e fetch por caminho seguem perguntando; a mensagem indica o comando do CLI que resolve.

**REQ-GRD-2** `ask` visível (#111 #114). Todo `guarda.ask` de sessão com loop aparece em "só você decide", com sessão, alvo e idade, e some quando a chamada é resolvida. A fonte do estado é `waitingFor` em `claude agents --json` (F28): a pergunta some quando a sessão sai de `waiting`.

**REQ-GIT-1** O git de 10 hooks tem prazo. No Stop, no `/responder`, no `/aprovar`, no `/liberar`, no `/emenda`, no `/encerrar`, no `/cortar`, no `/adiar`, no `/reabrir` e no `/reabrir-entrega`, toda chamada de git cabe num orçamento do processo, menor que o prazo do hook: 4 s no Stop (hook de 5 s) e 8 s nos outros (hooks de 10 s). O config de `origin/HEAD` é lido 1 vez por processo; leitura que falhou não fica guardada.
- O prazo muda o tempo e a mensagem, nunca o que o comando decide. Onde o hook ficava preso numa leitura sem a qual não sabe responder (a raiz do repositório, a branch, o config de `origin/HEAD`), o prazo vencido não é "ausente" nem "sem branch": ele responde com a causa ("o git não respondeu em N s: repita") e não age; o Stop diz a causa em `systemMessage`, sem bloquear, e o comando do dono recusa, sem gravar.
- Onde o hook já respondia, segue respondendo o mesmo: a procura do checkout da entrega (a lista de checkouts e as datas dos planos) lenta ou parada continua valendo a raiz, com aviso, como no REQ-PAR-1, e o comando age por ela; o Stop que não precisa da lista não ganha aviso.
- Fora dos hooks: o config de `origin/HEAD` tem prazo de 5 s por chamada; o resto do git do CLI do loop segue sem prazo, como antes (rebase e merge podem demorar).
- Dado só o `git for-each-ref` parado, ou só o `rev-parse`, quando o Stop roda, então ele sai em até 4,5 s dizendo a causa. Dado 0,8 s em todo git e config em `origin`, quando o `/responder` recusa, então termina em até 9 s.
- No `/encerrar`, entrada de `.git/worktrees` sem `gitdir` (pasta que sobrou) ou que não é pasta conta como ausente, e só outro erro de leitura conta como ilegível: com a base reescrita, a sobra não impede o encerrar.
- Fora daqui, sem prazo nesta versão: o `/gabarito` (pausa), o cartão de sessão, o relógio e o registro de uso de subagent. A guarda já tem prazo próprio no git dela.

**REQ-GRD-7** A guarda lê a entrada sem ficar presa. A leitura da entrada do hook é por eventos e não tem relógio contado da partida: o prazo, de 2 s, conta o tempo sem dado novo, e recomeça a cada pedaço lido. Ao vencer, a guarda atende antes o que chegou enquanto o processo esteve sem CPU; se chegou dado, o prazo recomeça; se o que já leu é um JSON completo, decide como se a entrada tivesse fechado. Se nem isso há (a entrada parou no meio, ou não veio, e passaram 2 s sem dado novo), a guarda nega a chamada, com o motivo e o pedido de repetir, e não grava no diário. (D3: proposta, à espera do dono.) Máquina carregada ou processo parado não muda a decisão de uma entrada já entregue. Entrada lida ⇒ a mesma decisão de antes, byte a byte. Entrada que fecha vazia, cortada ou que não é JSON segue como antes (aviso, sem decisão).
- Se o `claude` deixa passar ou barra a chamada quando o hook vence o prazo é medição da 2.9.2 (M9); o texto público diz o resultado, inclusive "não medido".
- Fora daqui: os outros scripts que leem a entrada com leitura que bloqueia (Stop, cartão, relógio, uso e os comandos do dono).

**REQ-GRD-3** Pausa pelo CLI (#119 #118). `pausa.mjs pausar|retomar` grava motivo e autor, e o autor gravado pelo CLI é sempre `orquestrador`. `dono` só sai do mod ou de hook de prompt humano.
- O CLI só desfaz pausa de autor `orquestrador`. Arquivo do dono, sem autor, ilegível ou de versão antiga conta como do dono, e só ele desfaz.
- Pausa do dono barra tudo. Na do orquestrador, a Sombra roda.
- Sem o mod, o comando `/gabarito pausar` do dono passa a ser gravado por hook de prompt, não pelo modelo.
- O painel mostra PAUSADO, não PAROU.

**REQ-GRD-4** Mutação do revisor (#119). `loop.mjs mutar <task> (<nome> | --arquivo <mutacoes.json>)` aplica a mutação num espelho descartável, roda o teste e descarta. Aceita as do plano e as próprias do revisor. Usa o mesmo código do gate, com restauro de banco. O ambiente entra com o REQ-AMB-1; até lá, vale o da worktree. O revisor deixa de editar arquivo protegido.

**REQ-GRD-5** Mutações da task pelo CLI (#120). `loop.mjs mutacoes <task> --de <arquivo>` valida o formato, grava as mutações da task da entrega atual e registra evento, sem pergunta. Só cria ou acrescenta: trocar ou remover mutação existente é emenda.
- O implementador pode, pela própria task ainda não concluída. Revisor e demais papéis são negados. O revisor vê a diferença.
- Escrita direta em `.harness/**` segue perguntando (D3).
- Acrescentar mutação por este comando não toca o `plano.json` e não é correção de plano, então não pede a Sombra. Correção de plano, com acréscimo de `arquivos` ou `teste_afetado`, continua no REQ-PLN-1 (2.9.2), e quem implementa não a faz.
- A recusa da escrita direta pelo subagent diz o comando `mutacoes`, e a recusa por citar script coberto diz qual script casou (#154). A decisão não muda, e o corpo do heredoc segue julgado.

**REQ-ESP-1** Espera declarada (#89 #103). `loop.mjs esperar --motivo <recurso|dependencia|coordenacao|suite_longa> --ref <x> --ate <hora>`, no máximo 4 h. Não conta como parada, aparece como AGUARDANDO e vence sozinha. O mesmo motivo renova no máximo 2 vezes; depois vai à Sombra. Devolução parcial por pausa externa vira `retomar`, sem gastar a retomada.

**REQ-REG-5** Perguntar ao dono exige motivo da D4. Com loop ativo, `AskUserQuestion` pede a categoria do dono ou o hash de uma Sombra `fora_da_regra`. Em `anotar --tipo duvida` vale o REQ-FIL-1: categoria técnica é aceita e vai à Sombra. Sem isso, a resposta é o comando da Sombra já montado. Conversa iniciada pelo dono não é barrada. Turno que o mod abre, inclusive o do relógio, não é conversa do dono: não grava a marca dele nem libera pergunta sem motivo. O começo desses textos é definido num lugar só, lido pelo mod e pela guarda.

**REQ-REL-1** Relógio sem modelo. O mod confere a cada minuto, em código, o diário, os prazos e `claude agents --json`. Só abre turno se houver ação. Substitui o despertador agendado do modelo enquanto o mod estiver ativo; sem o mod, o `/loop` atual continua.
- Vários avisos viram um turno só, com ponteiros. Sem mudança no estado do diário, a mesma ação ou parada só se repete 2 h depois, até o 3º turno, e a cada 6 h daí em diante, enquanto durar. Turno que falhou repete em 5, 15, 60 e 120 min, depois a cada 6 h. São no máximo 8 turnos em 24 h por ação ou parada, contando os que falham. No 3º, o dono é avisado na tela e por notificação. Leitura de contexto que oscila e parada regravada com o mesmo motivo e task não são mudança de estado.
- Só a dona da última task iniciada ou assumida é acordada, pelo processo gravado no evento, que o `/clear` não muda. Dona morta: qualquer sessão do checkout. Sem dona, ninguém: quem começa a entrega é um turno do dono. Outra sessão do mesmo checkout ocupada cala o relógio só até 2 h depois do último progresso da entrega: `busy` também é o que aparece com um shell em segundo plano, então não prova trabalho.
- Espera declarada, teste em curso e agente vivo não são ociosidade. A parada do núcleo fura as três e a pausa do orquestrador; a pausa do dono cala tudo.
- Tudo integrado também é ação: o relógio acorda a fase de entrega até ela ser publicada, encerrada ou devolvida ao dono.
- **Na GM-29, com o REQ-REG-3:** a consulta pela conta de cada vaga, a mensagem curta à sessão do registro `idle` com ação pronta (no máximo uma a cada 5 min e 3 seguidas sem progresso, depois a escada) e o aviso nativo de ociosidade (`notify_when_idle`), com a medição MA-4 antes. Até lá, cada sessão de vaga é acordada pelo relógio do próprio mod. Aceites que vão junto: 2 vagas em 2 contas, 2 leituras, cada uma com a sua; aviso nativo dispensa a mensagem, e sem ele vale o relógio; sessão em `waiting` nunca recebe mensagem.
- `waiting` por permissão nunca recebe mensagem nem turno do relógio. A ida dela à fila também passa à GM-29, pela escada do REQ-REG-3; até lá, quem mostra o pedido é a própria sessão.
- Antes da primeira task iniciada o relógio cala, porque não há dona, e o Stop e o painel pedem o `/loop`: nada mais acordaria a sessão. A regra que os faria calar nessa fase foi retirada em 2026-12-26: nos diários reais ela pouparia no máximo 1 pedido em 35 de 83 entregas, e em 2 reviews o risco achado foi ninguém acordar a sessão.
- O sinal de loop armado diz quando foi o relógio que o gravou. Mod recarregado devolve só esse, na primeira volta em que o relógio cala. O sinal que um `/loop` gravou por último não é apagado pela recarga; com os dois ligados, vale o último que gravou.
- Se o mod da regente cair, o cartão da próxima sessão diz desde quando o relógio está parado.

**REQ-CTX-1** Recibo em vez de relato (F19). Retorno de agente, mensagem entre sessões e saída do CLI têm forma fixa: resultado, sha, o que bloqueia, próxima ação e caminho do relatório. Teto de 1.200 caracteres no retorno de agente e 400 na mensagem. O detalhe vai para arquivo da entrega.
- **Como é cobrado:** no retorno de agente, pelo papel do agente: ele grava o relatório e devolve o recibo, e `concluir` e `veredito` acusam arquivo ausente. Na mensagem entre sessões, `loop.mjs recibo` gera o texto pronto. Na saída do CLI, pelo próprio CLI. Trocar o retorno por recibo no mod ou num hook só entra se a S10 mostrar que é possível antes de o texto chegar ao contexto.
- Achado BLOCKER ou MAJOR nunca é cortado: vai a contagem, uma linha por achado e o arquivo, mesmo acima do teto.

**REQ-SES-2** Ver a sessão no iTerm. Sessão fora do registro aparece só se for da mesma entrega, marcada "não é minha", e nunca recebe ordem.
- Com o iTerm, ver uma sessão é abrir uma aba com `claude attach`, por `sessao mostrar <vaga>`. A aba nasce na janela onde a regente está, identificada por `ITERM_SESSION_ID`. Sem achar essa janela, ou com a regente em `--bg`, imprime o comando: nunca usa a janela atual ou outro terminal.
- Fechar a aba não encerra a sessão. O estado nunca depende da aba.
- Sem iTerm, tudo funciona, e `sessao mostrar` imprime o comando.

**REQ-SES-3** Nome previsível. Sessão: `<entrega> <assunto curto>`, por exemplo `PBI-2 validação por rodadas`. Regente: `<guarda-chuva> orquestrador`. Subagent: `<entrega> <task> <papel>`, com `r2` na segunda rodada.
- O nome é o endereço da mensagem, então não leva estado e não muda no meio da entrega. O Claude aceita nomes repetidos (F28), logo a unicidade é do registro: nome em uso ⇒ recusa.
- Até 40 caracteres, sem dado sensível nem nome de pessoa. O registro guarda nome e id; ação destrutiva usa sempre o id.
- O painel, a aba, `claude agents` e o diário mostram o mesmo nome. Vaga reaproveitada abre outra sessão, com o nome da entrega nova.

**REQ-PNL-1** Painel rápido (#105). Uma leitura de git para todas as datas, guardada por HEAD. Se passar do tempo, mostra o último estado bom com a idade.
- Aceite: no checkout do projeto piloto, até 2 s com a máquina ociosa e no máximo 20 processos git por leitura, com as datas já guardadas; um HEAD novo custa até 2 processos a mais, uma vez. Antes: 709 processos com 30 worktrees, medido no piloto em 2026-12-26. A data de cada plano é a mesma de `git log -1` no arquivo. Falha na 1ª leitura da sessão abre o painel com o aviso.

**REQ-PNL-2** Progresso geral no painel. Uma tela para as vagas registradas e os subagents próprios, só leitura.
- **Topo:** tasks integradas de total, entregas prontas, sessões ociosas, fila do orquestrador, só você decide.
- **Linha por entrega:** nome, executor, tasks integradas de total, o que faz agora e há quanto tempo, próximo passo, contexto em tokens.
- **Consumo:** tokens por entrega, separados em sessão e subagents, e tokens por task integrada.
- Conta só task com evento `integrada`. Tempo restante só aparece com 5 tasks da mesma entrega medidas; antes, "sem base".
- Fonte ilegível vira "sem leitura", nunca zero nem linha sumida. Vale o limite de 2 s do REQ-PNL-1.

**REQ-PNL-3** Painel real (#164, #168, #169). Fonte: pedido do dono de 2026-12-26 ("o painel precisa refletir o real"; ele mostrava 88 de 141 entregas feitas com 114 mescladas).
- O painel diz **"não medido"**, nunca "não feito". Entrega com plano válido, sem nenhum evento de task neste clone e com o card fora da 1ª coluna do quadro sai como "sem medição aqui": fora do percentual, de restantes e da previsão. O total diz quantas tasks estão assim.
- Entrega com card na 1ª coluna e sem evento segue em 0 %, com as tasks em restantes.
- Plano cujo único defeito é título acima de 40 colunas é lido pelo painel, com aviso. Gravar ou executar plano assim segue recusado.
- Task cujo último evento é `task.integrada`, em sequência que a leitura de hoje recusa, conta como integrada, com aviso que diz como o dono acerta. A gravação segue recusando integrar sem liberação.
- **Acerto e encerramento são ato do dono**, pelo comando `/gabarito-mestre:encerrar`, nunca do agente. Ele aceita entrega com plano e sem diário, e várias entregas de uma PR de lote. A prova é a PR mesclada na base da entrega, com o commit do merge na base local e ao menos 1 arquivo da entrega na PR. Se a base foi reescrita depois do release e o commit saiu dela, vale o conteúdo: o `plano.json` de cada entrega, ou 1 arquivo dela que nenhum outro plano cite, exatamente como a PR o deixou, entrou na base depois do merge, pela linha principal da base (1º pai). Arquivo comum, apagado ou vazio não prova. Commit que não está no clone é recusado, com o comando que o traz (`git fetch origin <sha>`). A resposta diz qual arquivo provou cada entrega e avisa quando ele é comum a outra ou quando a PR traz o plano de outra entrega e não o dela. As tasks acertadas saem como estimadas, nunca medidas.
- Em qualquer largura, o percentual e a fração saem da mesma conta. Sem registro de CI no diário, o painel diz "CI não acompanhada por este painel".
- Diário de versão anterior é lido sem edição manual. Nenhum evento ou campo novo.
- Fora: o diário viajar com a branch (#102); o encerramento automático por PR de lote (#97 segue valendo).

**REQ-MIU-1** Correções pontuais.
- #84: `plano-executavel` chama `validarPlano` e recusa o título longo.
- #75: `fluxo.status.entrada` reconhece Backlog e Em refinamento; o `herdar` oferece essa opção, e quem já tem config acrescenta por comando.
- #86: `herdar --help` explica o formato, `--gravar` diz qual arquivo commitar, e o painel diz de qual clone vem o número.
- #97: PR casado só pelo título nunca publica sozinho: precisa ter saído da branch da entrega ou ter sido confirmado em `encerrar`. Sem isso, vira aviso. `reabrir-entrega` aceita entrega dada como publicada sem `entrega.encerrada`.
- #99 (comentário): sessão lançada como auxiliar não recebe a pergunta "de que entrega é esta conversa?".
- #165: o mod pede `/reload-plugins` só quando a versão instalada é maior que a carregada, pela ordem do SemVer, no máximo 1 vez por versão e por processo, também quando o reload recria o módulo. O processo é identificado sem depender de idioma nem de fuso. A marca vale 30 dias e é gravada antes do pedido, fora da memória do mod; sem conseguir gravá-la, o mod não pede e avisa 1 vez. Se a carregada não muda, pede 1 vez uma sessão nova. Nenhum arquivo que o mod carrega traz o texto `import(`, nem em comentário: medido no Claude Code 2.1.358 em 2026-12-26, ele faz o módulo ser recriado a cada reload.
- **Git que não roda (2.9.0).** Quando o git não executa (licença pendente, executável ausente), os comandos e os hooks do dono respondem `git_indisponivel`, com a causa em 1 linha e a saída, e não mais "não é um repositório". Pasta que não é repositório segue `fora_de_repo`.

### GM-28 (2.9.0) — Autonomia e fluxo

A ordem mudou em 2026-12-26, por decisão do dono, depois de medir o tempo parado no projeto piloto: 2 % esperava quem conduzisse; 38 % esperava o dono e 27 % a cota. A 2.9.0 entrega o pouso da conversa sem loop (REQ-POU-4), o fluxo barato com medida (REQ-FLX-1 e 2, REQ-MET-1, REQ-REG-7), os pedidos do dono no começo (REQ-DNO-5) e duas correções do que o dono lê (REQ-DNO-4 e REQ-MIU-1). REQ-REG-1, 2, 3, 4, 9, 10 e 11 passam à GM-29 (2.10.0), com o texto que têm, e com eles o encerrar pelo orquestrador (REQ-DEL-1, nota no fim desta seção). Gatilho de volta: repetida a medição depois da 2.9.0, falta de coordenação acima de 20 % do tempo parado volta a ser a primeira.

**REQ-REG-1** Entrega guarda-chuva (#114). `plano.json` com `tipo: "regencia"` lista filhas: `{entrega, deps, executor, vaga}`. A filha percorre `planejar → aprovar → executar → pronta → publicada`. A guarda-chuva só conclui com todas publicadas e o CI verde. Ela pousa e retoma como qualquer entrega.

**REQ-REG-2** Vaga. `vaga registrar <nome> --raiz <caminho>` guarda pasta, conta, ambiente e recursos, sobre o registro de vagas do REQ-SES-1. Ele prepara as refs que faltam (REQ-SEG-2) ou recusa. A vaga é reutilizável, e só fica livre com a entrega publicada, a árvore limpa e nenhuma worktree aberta.

**REQ-PAR-1** Base por entrega (#78 #108 #112). A entrega registra branch e checkout. `abrir` e `integrar` usam o checkout onde essa branch está, principal ou não. A worktree passa a `.harness/worktrees/<entrega>/<task>`, e a antiga segue reconhecida até fechar.
- **Onde fica cada coisa:** diário, worktrees e estado na raiz principal; plano, spec, mutações e config no checkout da entrega, lidos e commitados na branch dela.
- Dado A e B no mesmo clone, cada uma com T1, quando as duas abrem e integram, então cada commit entra só na branch da sua entrega, inclusive os de plano.
- Branch da entrega sem checkout, ou em dois ⇒ recusa, com o comando que resolve.
- Guarda, gate, `fechar` e painel reconhecem os dois caminhos.
- A worktree se acha pelo registro do git (o ponteiro `gitdir`), nunca pelo nome em `.git/worktrees`: medido, a `T1` da segunda entrega recebe o nome `T11`. Pasta de entrega e worktree antiga se distinguem por esse registro, não pela forma do nome. A antiga é reconhecida com qualquer branch, HEAD solto e rebase parado inclusive, salvo na branch de task de outra entrega; quem chama diz a causa, como antes. Nos comandos `mutacoes` e `recibo --de`, a entrega do caminho novo tem de ser a do comando.
- **Leitura e escrita.** O checkout da entrega é o principal, se a branch dele a carrega; senão o único checkout secundário que a carrega. Quem só lê nunca recusa por isso: sem checkout nenhum (entrega mesclada) lê da raiz principal, como antes; com 2 ou mais secundários lê da raiz principal e avisa. Só `abrir` e `integrar` recusam nesses dois casos, com o código de recusa que já tinham e, na mensagem, o comando que resolve ou a lista dos checkouts. `fechar` e `registro` nunca recusam por isso: sem checkout único agem na raiz principal, como antes, e o `registro` avisa em que branch commitou. O `registro` nunca commita na branch de outra entrega: sem checkout único, com o principal na branch de outra entrega ou em HEAD solto, ele grava o arquivo na raiz, não commita e responde `registro_nao_commitado`, com a branch e o que fazer; se o `registro.md` já está commitado na branch dela, ou é rastreado na raiz, nem grava, e recusa `registro_nao_gravado`, porque o arquivo solto impediria a troca de branch. Git que não responde não é "sem checkout": `abrir` e `integrar` recusam, com o código que já tinham para isso ou, onde não havia, `git_indisponivel`, e o `registro` recusa `registro_nao_gravado`, com a causa; nada é criado, gravado nem commitado. Quem só lê segue pela raiz principal, com aviso.
- O `registro.md` é gravado e commitado no checkout da entrega, e o `decidir` o confere lá. O sha da spec no registro segue vindo do checkout da sessão. O `plano.json` que não existe no checkout secundário é lido da raiz principal. Com `plano.json` nos dois, com conteúdo diferente, vale a regra do painel (D-G13): o de commit mais recente; empate ou sem data, o da raiz. A guarda, que não consulta o git a cada chamada, lê nesse caso o da raiz: limite declarado. Ler não é calar: para dizer que a entrega já foi publicada, a guarda e os hooks olham, por arquivo, também o plano dos outros checkouts registrados. Task aberta em qualquer um deles impede essa resposta, e plano que não valida num checkout que não é a raiz também. Na raiz, plano ausente ou inválido segue valendo como lista vazia (DT1 da GM-21). `entrega.encerrada` no diário vale sem essa prova. O encerrar do dono também, para a entrega e para os planos das outras na prova pelo conteúdo: roda num hook de 10 s, e com `plano.json` legível na raiz não consulta o git a mais que a 2.9.0; só sem ele procura o checkout da entrega. Limite declarado.
- Leitor do plano que a medição M7 mostrar que só passa com mudança no mod, na ponte do mod ou com evento novo fica como limite declarado na 2.9.1 e entra na 2.9.2.

**REQ-REG-3** O mesmo ciclo, com os dois executores juntos (#83 #99). `proxima` da guarda-chuva devolve **uma lista** de ações prontas, misturando subagents próprios e sessões.

| Passo | `subagent` | `sessao` |
|---|---|---|
| Despachar | A orquestradora abre a task da filha e despacha em segundo plano | Adota a sessão da vaga ou abre uma pelo REQ-SES-1, com brief por ponteiros |
| Vida | `$.agent.list` | Processo, estado em `claude agents --json` e último evento |
| Contexto | Pouso da orquestradora | Pouso da própria sessão, que relê o diário |
| Travou | Retomada, 1 vez por trecho sem progresso | Escada abaixo; a regente nunca reabre task da filha |
| Entrega | Commit e veredito | `pronta {sha, veredito}` no diário |

- `auto` (padrão) segue a D11: `sessao` para filha de 3 ou mais tasks ou com recurso próprio, até `regencia.max_sessoes` (padrão 3). `subagent` para filha de até 2 tasks sem recurso, e para o trabalho da própria regência: refinar e revisar a próxima spec, planejar, spike, review de entrega e conserto de CI.
- A orquestradora conduz por subagent até `regencia.max_proprias` entregas ao mesmo tempo (padrão 1), para o contexto dela caber na coordenação.
- **Escada da sessão muda.** Agente vivo, sessão `busy`, gate, suíte, trava e espera declarada contam como vida; o mod da filha publica esse batimento. Permissão pedida não entra na escada: vai direto a "só você decide". Sem nada disso a ação depende do estado. Sessão **ociosa com ação pronta** recebe a mensagem na próxima batida do relógio, cerca de 1 min (REQ-REL-1). Silêncio sem explicação por 15 min: (1) mensagem pedindo `proxima`, e a própria filha retoma o que for dela; (2) mais 15 min, Sombra; (3) `claude stop`, só em sessão que a regente abriu, o que gera a prova de morte e libera a retomada; (4) em sessão aberta pelo dono, item para ele.
- **Relógio** (REQ-REL-1, estendido às filhas): a cada minuto, o mod da regente confere se algum diário mudou **ou se algum prazo venceu** (silêncio, espera, batimento de trava, delegação). Só então relê as filhas e abre um turno, se houver ação. Vale também entre contas, onde a mensagem pode não chegar. Entram aqui a consulta por conta de vaga, a mensagem à sessão ociosa, a ida à fila da sessão em `waiting` por permissão e o aviso nativo do REQ-REL-1, este depois da medição MA-4. Entra também a transferência da dona quando o dono troca de sessão.
- Nada de sessão trava a fila dela, e nada dela trava sessão: todo despacho é em segundo plano, e cada retorno reabre `proxima`.
- No pouso, ela espera só os subagents dela. As sessões continuam, e o que chegar fica no diário até a retomada.
- Filha terminada: a sessão recebe a próxima entrega da fila, depois do pouso, ou é fechada. Nunca fica aberta sem dono de trabalho.
- A orquestradora nunca limpa o contexto de outra sessão nem digita no terminal dela. Ela pede o pouso pelo diário, e o mod da filha o executa na fronteira.

**REQ-REG-10** Fila e capacidade únicas. O paralelismo só cresce enquanto rende: depois de subir uma vaga, compara as 10 tasks seguintes com as 10 anteriores, usando a mediana do tempo dividido pelo peso da task. Melhora menor que 10 %, ou mais reprovações em review, ⇒ volta uma vaga, com piso de 1, e só tenta de novo depois de 20 tasks. O painel diz por quê. Números (c). A capacidade medida vale para a máquina. A regência dá a cada sessão uma cota de agentes e fica com o resto; cota parada volta para a fila. Ordem: (1) destravar quem espera decisão ou recurso; (2) integrar; (3) revisar; (4) corrigir; (5) tarefa nova no caminho mais longo; (6) adiantar spec e plano da próxima filha.
- Dado 3 sessões ativas e uma filha curta pronta, quando há vaga, então a orquestradora despacha o subagent dela sem esperar nenhuma sessão.
- Dado uma sessão pedindo decisão enquanto há 2 subagents próprios em voo, então a decisão sai no próximo turno, antes de qualquer despacho novo.
- Dado carga acima do limite calibrado, então ninguém despacha trabalho pesado, em nenhum dos dois executores.

**REQ-REG-4** Ordem com autoria (#83 #99). `aprovar`, `emenda julgar`, `liberar`, `responder` e `reabrir-entrega` aceitam `--vaga`. Nunca gravam `origem: dono`. Só há dois caminhos:
- **Sombra:** o CLI confere que a decisão existe no diário, responde àquela pergunta e vale para a versão atual. Hash solto não basta.
- **Delegação:** o dono digita `/gabarito-mestre:delegar <comandos> <entregas> <prazo>`, gravado por hook de prompt humano, e `regencia.delegacao` está ligada em `origin/HEAD`. A ordem aponta esse evento, e o CLI confere comando, entrega e prazo. Texto escrito pela orquestradora não é prova.
- Delegação nunca vale para a spec guarda-chuva nem para os itens do dono na D4.
- A filha só aceita ordem da sessão que tem a regência registrada, e a regência passa de sessão só com prova de morte ou pouso. Comando repetido não grava duas vezes.

**REQ-DEL-1** O orquestrador encerra a entrega com a prova (#99, #191). **Adiado para a GM-29 (2.10.0)** por decisão do dono de 2026-12-27 (D-G60). Ponto de partida, medido antes de construir:
- A regra que se sustentou: diário lido sem erro e nenhuma task aberta; PR mesclada depois da última integração; o commit de cada task integrada no head da PR, ou no head de outra PR mesclada cujo merge está no head da citada; o `plano.json` local igual ao da base; PR de branch de outra entrega só no lote; e arquivo que nenhum outro plano cita. Com ela, 18 dos 21 encerramentos do diário deste repositório passam, 5 dos 9 que o dono digitou com o trabalho todo publicado, e 0 par errado de entrega com PR.
- **A brecha a fechar primeiro:** contar como fora da entrega a task adiada depende de alguém além do orquestrador ter decidido o adiamento, e hoje ele consegue gravar sozinho o adiamento e a aprovação da emenda que o autoriza. Sem isso resolvido, o ganho cai para 4 de 9, abaixo da metade.
- Até lá: o `encerrar` é do dono; o orquestrador confere o diário e pede numa linha, com o comando pronto (REQ-DNO-5).

**REQ-REG-11** Aprovação de spec filha pela Sombra (D5), ligada no projeto piloto assim que a GM-29 passar no canário. O review da spec vira evento, `spec.revisada {spec, sha256, veredito, contagem, agente, relatorio}`, ligado ao agente revisor que o mod ou o hook de fim de subagent viu rodar; "APROVADO" digitado pela orquestradora não serve.
- A Sombra aprova só com: a chave ligada em `origin/HEAD`; `spec.revisada` APROVADO do mesmo sha256, com zero BLOCKER e MAJOR; três agentes diferentes em redação, review e aprovação; e a spec dentro do objetivo da guarda-chuva.
- Mudou um byte da spec ⇒ a aprovação cai. Item do dono na D4 dentro da spec ⇒ só o dono aprova.

**REQ-REG-7** Review de entrega registrado (#116). `veredito-entrega APROVADO|REPROVADO` grava sha, rodada e achados. Sem aprovação do sha final, a filha não fica `pronta` e `entrega.mjs decidir` não libera a PR. Projeto existente recebe aviso por uma versão antes de virar bloqueio. Forma: `loop.mjs veredito-entrega APROVADO|REPROVADO --sha <sha> --rodada <n> --blocker <n> --major <n> --relatorio <arquivo>`, com o sha igual ao HEAD da branch da entrega. Grava o tipo novo `veredito.entrega`. Na 2.9.0 a falta do APROVADO só avisa em toda entrega; o bloqueio vem na versão seguinte. O comando não prova quem fez o review: essa ligação é do REQ-REG-11.

**REQ-ENT-3** O `executar` confere o plano, o código e a raiz. O deploy roda no checkout principal. Quando a decisão é `subir`, e antes de gravar ou rodar qualquer coisa, o `executar` faz 3 perguntas, e só roda com "sim" nas três; a da branch da raiz vem primeiro, porque a saída das outras pode mandar fazer merge na raiz. Entrega já entregue segue respondendo `entregue`, sem pergunta nenhuma. (D4: proposta, à espera do dono.)
- **O plano que vou usar é o que o `decidir` leria?** Usa a mesma escolha do `decidir` (REQ-PAR-1). Se ela escolhe o plano de outro checkout e ele difere, em bytes, do da raiz ⇒ recusa `plano_divergente`. Se a escolha não pôde ser feita (git que não respondeu, plano ilegível) ⇒ recusa `plano_nao_conferido`, e diz que é para repetir. Se ela escolhe o da raiz, segue, com o aviso que o `decidir` daria.
- **O código da raiz contém o da entrega?** Se a entrega está no principal, sim. Se está em um ou mais checkouts secundários, a ponta de cada um tem de estar contida no HEAD da raiz; senão recusa `entrega_fora_da_raiz`, dizendo qual e a saída em 1 comando: fazer o merge; ou, se a entrega entrou por squash, rebase ou cherry-pick, ou se o checkout é um experimento que não será mesclado, remover esse checkout; e repetir. Git que não respondeu ⇒ recusa. Sem nenhum checkout da entrega não há o que comparar: vale a prova de antes, o `registro.md` commitado na raiz.
- **A raiz está fora da branch de outra entrega?** Raiz na branch que carrega o id de outra entrega ⇒ recusa `raiz_em_outra_entrega`, com a branch e a saída (ir para a base): o código dela iria junto, mesmo com as 2 primeiras respostas sim. A base é conferida antes e nunca conta como outra entrega. Raiz na branch da própria entrega, na base, em branch sem id ou em HEAD solto passa.
- A recusa por `registro.md` ausente, com a entrega num checkout secundário, diz o checkout e manda trazer a branch à raiz, em vez de mandar gerar o registro.
- O `decidir` não muda.
- Dado o plano fechado na raiz e uma task nova commitada no plano do checkout da entrega, quando roda `executar`, então recusa `plano_divergente` e nenhum comando roda. Dado a entrega num secundário e a raiz num commit que não a contém, então recusa `entrega_fora_da_raiz`. Dado a entrega A mesclada na base e a raiz na branch da entrega B, que contém a A, quando roda `executar` da A, então recusa `raiz_em_outra_entrega`. Dado a raiz com o plano mais novo e o checkout da entrega atrasado mas contido, então roda. Dado a entrega já entregue, com squash e o checkout aberto, então responde `entregue`.
- Limite: arquivo não rastreado ou ignorado na raiz vai junto ao deploy; a branch de uma entrega nascida da branch de outra leva o código dela; com a entrega sem checkout e a raiz em branch sem id ou em HEAD solto, nada é comparado; task nova no plano do checkout da entrega ainda sem commit não barra (empate: vale o plano da raiz, com aviso).

**REQ-REG-9** Painel da regência (#114). A sessão com a regência vê todas as filhas; a filha continua vendo a própria entrega. Abrir a filha mostra tasks, agentes e decisões. Estende o REQ-PNL-2 com fila, recursos e ordens.

```
REGÊNCIA  EPIC-1 · 6 entregas · 1 pronta                 fila: 0 · só você decide: 1
PRÓPRIAS   2 subagents
● PBI-7  subagent      T1 implementando  ctx 41%   4 min
● PBI-8  subagent      review da spec              2 min
SESSÕES    3 · cota 5 de 7 agentes
● PBI-2   sessao-2    T9 revisão r2     ctx 58%   7 min
◷ PBI-3   sessao-3    AGUARDANDO banco:piloto4 (PBI-2)   3 min
● PBI-9  sessao-4  T3 implementando  ctx 17%   6 min
✓ PBI-6  —             pronta · fila de PR 1ª
! PBI-5  sessao-1   permissão pedida: supabase/config.toml   2 min
RECURSOS  suíte pesada 1/1 PBI-2 · banco:piloto3 PBI-2
SOMBRA    12 decisões hoje · 0 para você
```

Estados: ativo, AGUARDANDO, PAUSADO, permissão pedida, PAROU, pronta e sem leitura. Vaga ilegível aparece como "sem leitura", nunca some nem vira zero.

**REQ-AMB-1** Ambiente da worktree montado pelo `abrir` (#90 #100 #107 #114). O molde vem de `origin/HEAD`; o valor, da entrega.
- **Molde** (`ambiente` na config): comando de instalação, destinos permitidos, raízes de onde a fonte pode vir e nomes das variáveis, cada uma com a origem (arquivo dentro das raízes ou comando declarado).
- **Escolha:** `loop.mjs ambiente usar <nome> --entrega <id>` liga a entrega a uma fonte dentro das raízes. Cada entrega tem a sua, sem merge na `main`.
- O `abrir` instala, copia, marca `skip-worktree`, confere e grava o evento, sem valores. O gate, as suítes, o `mutar` e o brief usam o mesmo ambiente.
- Recusa: destino em `.harness`, `.git`, hooks ou workflows; fonte no anel de segredo; variável declarada sem valor; e ambiente com `exclusivo: true` já em uso por outra entrega ativa. O uso fica registrado na pasta de estado da máquina, então vale entre clones.
- Antes do rebase, o `integrar` repõe o arquivo original marcado com `skip-worktree`; depois, aplica o ambiente de novo.
- Falha em qualquer passo ⇒ o `abrir` desfaz o que criou e diz o passo.
- O brief do implementador proíbe symlink de `node_modules`. A documentação cobre `passThroughEnv` no turbo estrito.

**REQ-PAR-2** Trava de recurso (#88). `integrar` e as suítes que usam um recurso declarado esperam a trava dele, que vale para a máquina toda, entre clones e contas. O painel mostra quem segura e quem espera.
- **Sem deadlock:** tudo de que o passo precisa, recursos e vaga de suíte pesada, é pego de uma vez, ou nada. Quem não consegue não segura nada enquanto espera. A fila é por ordem de chegada, e ninguém é passado para trás mais de 3 vezes.
- A trava guarda processo, início e batimento. Processo morto solta. Processo vivo com batimento vencido **não** solta: aparece no painel como trava parada, e quem decide é a Sombra. A decisão é executada por `loop.mjs recurso soltar <nome> --hash <decisão>`, que recusa enquanto o processo existir: primeiro se encerra o processo, depois se solta.

**REQ-PAR-3** Uma suíte pesada por vez, por padrão. O gate pesado usa a mesma trava, no mesmo pedido único, com N vagas por máquina, N vindo de `capacidade --calibrar`. Base: 2 pesados simultâneos deram carga 53 a 62 e 2 falsos vermelhos (GM-14, P17).

**REQ-PLN-1** Plano corrigido por comando (#93 #104 #115). `emenda propor` aceita `--arquivos`, `--teste-afetado` e `--mutacoes`. `emenda aplicar` grava no `plano.json` da base, valida, commita e registra, inclusive quando a spec não muda. `plano corrigir <task>` faz o mesmo para correção técnica sem mudança de aceite, com decisão da Sombra.
- O código já revisado continua valendo se o commit não mudou. Se a mudança amplia arquivos ou troca a prova, só o gate roda de novo, e o revisor confere apenas a diferença do plano.
- Retirar ou enfraquecer prova nunca é correção técnica: é emenda. Regra mecânica: `teste_afetado` novo que não é o antigo inteiro, seguido no máximo de `&&` e outro comando, mutação removida, ou mutação com `de`, `para` ou `teste` trocado. Nesses casos `plano corrigir` recusa e indica `emenda propor`.
- Quem implementa a task não corrige o plano dela (REQ-SEG-1).

**REQ-FLX-1** Checagem rápida antes do review (#153, item 1). O `concluir` roda os comandos de `gates.rapidos` (`{nome, cmd}`, lidos do mesmo commit que `gates.suites`) na worktree da task, antes de gravar. Falhou ⇒ recusa com o nome e o fim da saída; nada é gravado e a rodada não conta. Arquivo rastreado modificado e não commitado recusa antes de rodar: o que se confere é o commit que o revisor recebe. Teto de 60 s por comando e 90 s no total; estourou ⇒ recusa, nunca passa calado. Sem a chave, nada muda. Não há como pular. Fonte: 2 voltas de 20 a 40 min por erro de lint de 1 linha depois do review aprovado.
- Fora daqui: rodar no `concluir` as mutações prescritas, que espera a medição S-A (15 % das reprovações de 1ª rodada), e o review só do delta, que espera a S-N4.

**REQ-FLX-2** Categoria no veredito (#136, item 1). `veredito … REPROVADO` aceita `--categorias`, de lista fechada: `teste_ausente`, `teste_passa_por_acidente`, `regra_de_acesso`, `regra_de_negocio`, `contrato`, `concorrencia`, `escopo`, `documento`, `outro`. Grava o tipo novo `review.categorias {task, rodada, categorias}`; a forma do `review.veredito` não muda. Na 2.9.0 a falta da categoria com BLOCKER ou MAJOR só avisa; a recusa vem na versão seguinte. Categoria fora da lista recusa antes de gravar. A lista é revista se "outro" passar de 30 % em 30 vereditos.

**REQ-MET-1** Métricas do diário (#134, item 1). `loop.mjs metricas [--entrega <id>] [--json]`, só leitura: tempo com agente, tempo parado por causa (dono, teto, espera declarada por motivo, pouso, emenda aberta, sem causa), rodadas até aprovar, reprovação na 1ª rodada, tempo de aprovada a integrada e reprovações por categoria. Por item, nunca por pessoa nem por sessão. Evento repetido entre clones conta 1 vez. Diário ilegível ou fora de ordem ⇒ "não sei", nunca 0.
- Dado um diário com parada de 3 h por teto, então a causa "teto" soma 3 h.
- Fora daqui: a linha de fluxo no painel e o aviso de ociosidade (#134, itens 2 e 3).

**REQ-APR-6** Lições na correção (#226). O item de despacho de uma correção leva as regras vigentes de destino `brief:correcao` e as de `brief:implementador`, sem repetir. `brief:revisor` não entra. Vale para os diários já gravados, sem evento novo. O doctor avisa quando um papel tem zero regras e outro tem alguma.
- Dado aprendizados só com `brief:implementador`, quando o `proxima` despacha uma correção, então o item traz essas regras.
- Fora daqui, na #227: teto de tamanho do brief, relevância, causa como chave e reincidência.

### GM-29 (2.10.0) — Escalar

**REQ-ESP-2** Dependência entre entregas (#118). O plano aceita `deps_externas: [{entrega, task}]`. A task dependente só é liberada quando o commit integrado da outra entrega é **ancestral da base** desta.
- O CLI confere a integração no diário da outra entrega e busca o commit no clone irmão para uma referência própria. Depois aponta o passo que falta: uma task de merge no plano, ou a chegada do commit pela `main`. Ele não mescla sozinho.
- A task de merge é marcada `traz: {entrega, task}`. Ela é liberada pela integração na outra entrega, não pela ancestralidade, que é o que ela produz. No gate, o commit conferido nesse diário, e o que ele alcança, sai do escopo como no REQ-GAT-3.
- O caminho dos clones vem do registro de vagas do REQ-SES-1.
- Ciclo entre entregas é recusado em `plano-executavel` e de novo no `proxima`, porque o outro plano pode mudar.
- Essa espera não tem o prazo de 4 h: dura enquanto a outra entrega estiver viva e andando. Se ela parar, for pausada ou sumir, o item aparece no painel com o motivo.
- Sem achar o diário: espera com motivo, nunca libera.

**REQ-PLN-2** Congelamento explicado (#109). `esperar{emenda}` diz, por task, o motivo: REQ, arquivo ou dependência. A regra só muda se o diário do PBI-2 mostrar congelamento fora dela.

**REQ-MOV-1** Mudar de clone (#102). `loop.mjs exportar|importar <entrega>` leva o diário e confere a cadeia. `proxima` sem diário, mas com commits de task na branch, para e avisa, em vez de despachar a T0.

**REQ-REG-6** Sombra com memória. O brief passa a levar decisões anteriores do mesmo assunto e aprendizados vigentes, com fonte e marcados como contexto. Decisão igual, com a mesma versão da spec, é reaproveitada sem nova consulta. Aprendizado não cria regra de negócio.

**REQ-REG-8** Fila de publicação e numeração (#114). Filhas prontas publicam uma por vez: atualiza com a base, roda o gate, abre a PR, e a política de entrega atual decide o merge. `reservar <serie>` distribui números (decisões, carimbos de migration) sem colisão.

**REQ-SOM-2** Freio de custo justo (#87). Substitui o fator de 3 vezes a mediana da D-G18, item 2 (D-G22 do dono, 2026-12-26); o resto da D-G18 e a D-G17 não mudam. O freio não manda mais a task ao dono: acima do limite, a Sombra decide em modo `replanejar` (REQ-TET-4).
- A task passa do limite quando gastou mais de 4,5 vezes o esperado para o tamanho dela. Esperado = mediana do tempo das tasks já integradas da entrega × raiz quadrada de (arquivos da task ÷ mediana de arquivos dessas mesmas tasks). Arquivos são os do plano, no mínimo 1. Sem task integrada com tempo medido, não há freio, e o `proxima` avisa.
- O tempo é o de cada passada, do início ao fim, menos a parte coberta por vão de mais de 60 min entre dois eventos seguidos do diário da entrega. Vale igual na task e nas integradas da mediana. Medido em 2026-12-30, em 109 tetos: o freio dispara 12 vezes, contra 13 sem o desconto, e 3 decisões mudam (2 tetos de quando o loop ficou parado à noite deixam de estourar; 1 passa a estourar, porque a mediana encolhe). Espera declarada e pausa não entram: a espera é de uma task ou recurso e, descontada só dela, não muda nenhuma decisão (descontada de todas, apaga trabalho real); a pausa, somada ao vão, também não muda nenhuma, e uma pausa sem retomada no diário zeraria as tasks seguintes. Limite: trabalho de mais de 60 min sem nenhum evento da entrega sai da conta. As mutações não entram: o ganho foi de 2 casos em 94, e o núcleo teria de ler arquivo.
- Dado a cena da #87 (37,4 min contra mediana de 5,1 min; 29 arquivos contra 8), então a Sombra é perguntada. Dado a PBI-47 T4 no 3º teto (221 min contra 24,7; 23 arquivos contra 9), então a Sombra decide em modo `replanejar`. Dado um teto com 561 min, dos quais 403 num vão do diário, contra limite de 172, então não passa do limite; com 763 min e o mesmo vão, contra 337, passa.
- Medido em 2026-12-30: o dono liberou todos os tetos que recebeu (32 de 32). Dos 13 tetos liberados com o limite de antes estourado (12 pelo dono), 8 terminaram sem novo teto. O limite não separa quem termina, com o dono ou sem ele. Por isso o freio deixa de escolher quem decide e passa a exigir abordagem nova (D1 do dono, 2026-12-30).

**REQ-CTX-2** Leitor barato, como experimento (F20 a F22). Papel `gabarito-leitor`, em Haiku e só leitura: recebe pergunta e caminhos, devolve fatos com `arquivo:linha`. Cada chamada é independente. Serve a log de suíte, diário, transcript e varredura de vários arquivos.
- Não serve a: edição, veredito de review, causa de defeito, decisão de arquitetura, segredo. Quem vai usar a linha para editar ou decidir confere no arquivo.
- Começa como sugestão. Vira regra cobrada só se, em 10 tasks, o pico do implementador ou do revisor cair ao menos 15 % sem piorar a reprovação. Senão, sai.

### GM-30 — Capacidades novas (specs próprias)

São cinco produtos independentes da orquestração. Ficam aqui só com rumo e critério; cada uma ganha a própria spec.
- **REQ-CAP-1** (#71) Fronteira de módulos: violação nova reprova, e a base existente só diminui. Primeira da fila, por proteger qualidade em trabalho paralelo.
- **REQ-CAP-2** (#68) Navegador por domínio: livre, pergunta e bloqueado; domínio não declarado pergunta.
- **REQ-CAP-3** (#69) Agente cliente independente (D15). Depende da #68 na web. Vale para web, mobile, desktop, API ou CLI; muda só a ferramenta de uso.
  - **Processo próprio (F36, F38):** fontes de config vazias, memória automática desligada, só o MCP da ferramenta de uso, prompt de sistema próprio, pasta vazia fora do repo e ambiente limpo. Sem ferramenta interna, arquivo, shell, git ou mensagem. Nunca subagent, `fork` ou sessão reaproveitada. `--safe-mode` não serve: desliga a ferramenta de uso.
  - **O que recebe:** endereço ou app, conta de teste, perfil de usuário e objetivo de vida real.
  - **Quem escreve a jornada:** um processo isolado do mesmo tipo, que lê só o objetivo de negócio aprovado pelo dono, sem spec, plano nem código. Ela é gravada com hash antes da primeira task e aprovada junto com a spec guarda-chuva, sem clique a mais. Mudou depois ⇒ nova aprovação.
  - **Quem escolhe:** ninguém. O CLI roda todas as jornadas da entrega, e a exploração livre sempre. O modelo do prompt vem de `origin/HEAD`.
  - **Preparação neutra:** endereço, nome da conta e dados vêm de receita fixa em `origin/HEAD`. Nome de branch, task, PR ou defeito neles ⇒ o CLI recusa.
  - **O que nunca recebe:** o que mudou, diff, spec, plano, task, defeito conhecido, resultado esperado, relatório anterior, nem dica. O CLI não tem campo livre.
  - **Sem filtro:** a execução é registrada antes de abrir, então parar ou repetir aparece. O bruto é gravado com hash antes de o orquestrador ler. Descartar, rebaixar, juntar ou mandar ao backlog passa por um triador em processo isolado, que vê o achado bruto e a evidência, ou pelo dono. O painel mostra "brutos N, triados M, por decisão". Orquestrador, implementador e subagent deles não triam.
  - **Achado grave** (dado perdido, acesso indevido, jornada impossível) segura a entrega até correção ou decisão do dono.
  - **Prova do isolamento:** frase falsa plantada em `CLAUDE.md`, memória, plugin, variável, git, endereço, conta e dados, com a ferramenta de uso ligada. 60 execuções, sem nenhum vazamento, a cada versão do Claude Code ou do gabarito; zero em 60 ainda admite cerca de 5 %. O controle precisa vazar, senão o teste não vale. Além da amostra, o CLI compara o que foi enviado ao processo com a lista permitida.
  - **Prova de utilidade:** defeitos semeados que ele não conhece, comparando achados com os do fluxo atual.
  - A medir antes da spec: navegador real nessa configuração, simulador iOS e emulador Android.
- **REQ-CAP-4** (#70) Feedback de uso com triagem. Depende da #69.
- **REQ-CAP-5** Uso da máquina pelo computer use nativo do Claude Code, governado pelo gabarito. Desligado por padrão. Ordem obrigatória: comando, depois navegador (REQ-CAP-2), depois app. Lista de apps em `origin/HEAD`, uma sessão por vez, só a orquestradora, e registro de cada uso.
  - Nunca: pedido de permissão do Claude, terminal, gerenciador de senhas, Ajustes do Sistema.
  - Limites do recurso nativo (documentação oficial, lida em 2026-12-17): aprovação por app a cada sessão, sem forma encontrada de liberar por configuração; não roda com `-p`; usa a tela do dono. Em sessão `--bg`: (M).

## 6. Segurança

- Config que concede poder (molde do `ambiente`, `sombra.aprova_spec`, `regencia` e `regencia.delegacao`) só vale lida de `origin/HEAD`.
- Subagent não ganha nada além do que o REQ-SEG-1 lista: ele nega por padrão todo comando que grave estado, e fecha a falha que já existe hoje (F23).
- Todo comando novo valida caminho resolvido, recusa link simbólico que saia da raiz e grava evento.
- Segredo não entra em brief, diário, mensagem nem painel.
- Limite declarado: sob o mesmo usuário do sistema, um processo pode forjar evento (Q14, já existente). Dono e regência evitam acidente, não ataque local.

## 7. T0: medir antes de construir

| # | Pergunta | Se não |
|---|---|---|
| S1 | Respondida em `--bg` (F34, F37): `id` fica sempre; `sessionId` muda no `/clear`; `pid` muda no `attach`. Respondida em terminal e `-p` em 2026-12-18; desktop não medido | Dono por sessão, com sucessão gravada no pouso |
| S2 | Respondida (F32, F40): mod carrega, limpa e retoma sozinho em `--bg`. O loop inteiro, com uma entrega de ponta a ponta, é aceite do canário | Aba pelo `it2`, com a mesma reserva (D12) |
| S3 | Respondida em `--bg` (F28): `waiting` com `waitingFor`. Falta em sessão de terminal | Pedido some no próximo evento da sessão |
| S4 | Respondida (F29, F41): worktree vizinha abre; clone novo pede confiança do dono uma vez | Vaga preparada uma vez pelo dono |
| S5 | Que saída real fez a #96 não contar vitest? Linha com prefixo de monorepo já se sabe que não conta (review r2) | Só o Playwright e o prefixo |
| S6 | Respondida (D-G22, 2026-12-26): 4,5 vezes o esperado pelo tamanho, com a raiz do número de arquivos. Ver REQ-SOM-2 | |
| S7 | Respondida em boa parte (F43): ~25 mil tokens da base são conectores da conta, não do projeto. Falta separar os outros plugins | Só o REQ-CTX-1 |
| S9 | O teto do REQ-CTX-1 perde informação? Reescrever 20 retornos reais e conferir se a próxima ação muda | Subir o teto até não mudar |
| S8 | Agente retomado por `SendMessage` aparece como em `$.agent.list`? | Gravar a retomada no diário |
| S10 | O mod ou um hook consegue trocar o retorno do agente antes de ele entrar no contexto? | Só a cobrança pelo papel |
| S11 | Respondida (F35): sim, `agent_type` e `agent_id` | — |
| S12 | Respondida em parte (F35): sessão de outra conta não aparece em `ListAgents`, então não é endereçável por nome | Só o relógio do REQ-REG-3 |
| S13 | Respondida (F33, F34, F37) na mesma conta. Conta diferente sai da GM-26 | — |
| S14 | Respondida em `--bg` (F40). No terminal, conferir no canário; sem leitura, vale a porcentagem | Só porcentagem, com aviso |
| S15 | Respondida em `--bg` (F40): o relógio roda ociosa e abre turno | `notify_when_idle` e o `/loop` atual |

A GM-26 não tem mais pergunta aberta que trave o plano. Na GM-31 não há medição aberta (2026-12-18, `docs/aprendizados/gm31-medicoes/`): `--bg` com `--strict-mcp-config` e `--mcp-config`; a lista depois de `claude stop`; o `pid` no `/clear`; o que hook, Bash e mod enxergam do processo em `--bg`; a morte do processo anterior antes do hook da retomada; a cópia aberta com a dona viva; e o token e `bgIsolation` depois de `attach`. Servidor remoto ou com login, e o plugin ligado nessas sessões, ficam para o aceite com sessão real. S3, S5, S7, S8, S9 e S10 travam o requisito que citam na GM-27. Da S1, terminal e `-p` foram respondidos em 2026-12-18; o desktop não foi medido e não trava o REQ-DNO-1: sem processo legível, vale o que o requisito já diz, a dona conta como viva. S12, na GM-29.

## 8. Ordem, aceite e publicação

Ordem: GM-26 → GM-31 → GM-27 → GM-32 → GM-33 → GM-34 → GM-35 → GM-36 → GM-28 → GM-29. A GM-30 pode andar em paralelo, depois da GM-27. A GM-26 entrega primeiro gasto, pouso e onboarding (2.7.1); fila e sessão duplicada vêm na GM-31 (2.7.2), antes da GM-27. Primeiras da GM-27: REQ-SEG-1, REQ-DNO-1 e REQ-GAT-1. Custo aceito da ordem: o clique na config do banco só acaba na GM-29, e cada entrega simultânea precisa do próprio clone até a 2.9.1. A GM-28 é a 2.9.0 de autonomia e fluxo; a regência é a GM-29.

Cada entrega segue o processo atual: teste antes, review adversarial com mutação, gate e veredito de entrega. Cada issue fecha com um teste que a reproduz.

**Canário no projeto piloto**, uma vaga por vez e só entre entregas, porque evento novo não é lido por plugin antigo. Todas as sessões que leem a mesma entrega atualizam juntas.

Cada medida só é cobrada a partir da versão que entrega o requisito: tokens na 2.7.1; vaga e fila na 2.7.2; dono vivo e banco na GM-27; espera na GM-32 (2.8.1); mensagem e pergunta na GM-33 (2.8.2), como cada requisito que a 2.8.2 entrega; config de banco na GM-29 e tempo de entrega na GM-28.

| Medida | Base | Aceite no canário |
|---|---|---|
| Task reaberta com dono vivo | Ocorreu ao menos 5 vezes (#83 #98 #113) | 0 |
| Clique para config de banco, pausa, plano e leitura de remote | 4 numa entrega, numa manhã (#119) | 0 |
| Mutação viva no banco depois do gate | 2 casos (#80) | 0 |
| Espera legítima mostrada como PAROU | 3 casos (#89 #118) | 0 |
| Caracteres por mensagem entre sessões e por prompt do loop | ~3.300 a 4.300 e ~7.500 a 8.900 (F19) | Até 400 e até 300 |
| Tokens equivalentes por task integrada | Transcripts de 14 dias (F24, F30) | Cair, sem piorar review |
| Sessões trabalhando na mesma vaga | Até 4 (F26) | 1 |
| Item da fila do orquestrador sem tratamento por 2 turnos | Sem base | 0 |
| Tempo com vaga livre e task pronta parada, nos dois executores | F31; separar espera legítima na GM-32 | Cair em relação à base |
| Pergunta ao dono fora da D4 | Sem base; medir na GM-32 | 0 |
| Tempo da 1ª task iniciada à entrega pronta | Diários das últimas 5 entregas publicadas | Menor que a base; sem percentual prometido |
| Review reprovado e defeito achado depois | As mesmas 5 | Não pior que a base |

**Volta:** cada entrega é uma versão. Voltar o plugin exige entrega sem task em voo; tipo de evento novo é ignorado com aviso a partir da 2.7.1. Valor novo em tipo conhecido é recusado pela versão antiga (`loop.ts:148`), então origem nova entra sempre como **tipo novo** de evento.

## 9. Cobertura das issues

| Requisito | Issues |
|---|---|
| REQ-SEG-1 e 2 | #83 (refs do clone); F23 não tem issue |
| REQ-DNO-1 a 4 | #83 (parte), #95, #98, #103, #110, #113, #150 (parcial) |
| REQ-GAT-1 a 5 | #80, #96, #106, #117, #121 |
| REQ-AMB-1 | #90, #100 (config), #107, #114 (ambiente) |
| REQ-GRD-1 a 5 | #94, #111, #119, #120 |
| REQ-TOK-1, REQ-FIL-1, REQ-SES-1 a 3, REQ-REL-1, REQ-PNL-2, REQ-CAP-5, REQ-ONB-1 | Sem issue: pedidos do dono de 2026-12-17 e medições F24 a F31 |
| REQ-SOM-1 e 2 | #79, #85, #87, #100 (libera), #101 |
| REQ-TET-1 a 4 | #135 (parcial: faltam dividir a task e a marca `tardio`), #132 (a liberação pelo orquestrador com fonte não entra; o que a motivava, a espera pelo dono, sai pelo REQ-TET-4) |
| REQ-POU-1, REQ-PNL-1, REQ-MIU-1 | #91, #92 · #105 · #75, #84, #86, #97, #99 (sessão auxiliar), #165 |
| REQ-PAR-1 a 3 | #78, #88, #108, #112 |
| REQ-ESP-1 e 2 | #89, #118 |
| REQ-PLN-1 e 2, REQ-MOV-1 | #93, #104, #115 · #109 · #102 |
| REQ-REG-1 a 11 | #83 (resto), #99, #114, #116 |
| REQ-CTX-1 e 2 | #92 (parte); o resto vem do dono e da medição, sem issue |
| REQ-CAP-1 a 4 | #68, #69, #70, #71 |
| REQ-POU-4 | #189 |
| REQ-FLX-1 e 2 | #153 (parcial), #136 (parcial) |
| REQ-MET-1 | #134 (parcial) |
| REQ-DEL-1 (adiado) | #99, #191 |
| REQ-GIT-1, REQ-GRD-7 | Sem issue: limites medidos na 2.9.1 |
| REQ-APR-6 | #226 |
| REQ-ENT-3 | Sem issue: limite medido na 2.9.1 |

Três ajustes em relação ao que as issues pedem: a #99 pede liberar integridade por config, e a D3 resolve pelo CLI; a #92 pede encurtar a skill, e o F15 mostra que isso não basta; a #109 pode já estar dentro da regra, e o REQ-PLN-2 primeiro torna o motivo visível.
