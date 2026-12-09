# Processo do orquestrador: otimizações em vigor

Vale para toda sessão, a partir de 2026-11-03. Ler ao retomar, antes de escrever brief. Processo do orquestrador não é escopo de produto: mudar aqui não espera entrega. O que virar regra do produto segue `loop-e1.md` (D com medição, M sem).

## Base medida na E2 (2026-11-03, até 17:35)

`python3 docs/aprendizados/medir-fases.py`, separação por palavra no prompt, aproximada.

- 25 de 35 reviews reprovados; 1ª rodada aprovada em 0 de 12. 35 reviews para 11 tasks.
- Tempo somado de agente: implementação 405 min, review 405, spike 128, Sombra 112, outros 15. Gate 90 min, script.
- É observação, não causa provada. Cada mudança abaixo tem métrica; o número decide manter ou cortar.

## Em vigor

| # | Mudança | Por quê | Métrica | Estado |
|---|---|---|---|---|
| P1 | Antes de despachar task com estado, contrato de falha ou aceite: Sombra em Opus lê o brief e devolve tabela de transições, saída de cada estado e ataques. Só depois o implementador | MAJOR nascido de contrato ou regra: T2 (E23), T6 r4, T7 r4 | 1ª rodada aprovada, base 0 de 12; custo da Sombra, mediana 5,5 min | Experimento desde T13 |
| P2 | Todo brief de implementador aponta para a seção "Antes do commit" abaixo | Mesmas classes de MAJOR voltam em tasks diferentes | Achados do review nas classes da lista, na mesma task | Experimento desde T13 |
| P3 | Dependente não espera review da dependência: abre sobre o commit dela e rebaseia depois. Só integra após a dependência | T12 esperava T11; `A9` já permite até o commit | Tempo parado de task pronta para abrir | Em uso desde T12 |
| P4 | Revisão na 2ª rodada reprovada: Sombra antes de nova rodada, pergunta aberta sobre a abordagem (E16). Nada de 3ª rodada por inércia | T6 e T7 foram a 5 | Rodadas por task, base 3,2 | Em vigor |
| P5 | Medição pesada (calibração, escada, `npm test` repetido) só com máquina sem agente em teste; brief proíbe | Load 88–95 na calibração; Sombra subiu a ~33 durante T6 e T7 | Falha por tempo em gate | Em vigor |
| P6 | Mutação viva declarada equivalente exige o caso que prova; sem o caso, conta como viva (E28) | N5 e K10 refutadas | Viva declarada equivalente e refutada, base 2 | Em vigor |
| P8 | Todo brief proíbe `env` e dump de variável; lê só a variável pelo nome (E30) | Token de mensageria exposto em saída de Sombra | Exposição em transcript, base 1 | Em vigor |
| P9 | Task que cria recurso usado por outra camada nomeia 1 teste que atravessa as duas pelo adaptador real. Fumaça sem LLM entra em `npm test` assim que o esqueleto existe; com LLM, antes da última task. Revisor recebe: "qual camada consome o que esta task produz, e há teste que passa pelas duas?"; não ⇒ MAJOR | T13 r2: 1ª composição real só na última task (E31) | Defeito de costura achado só no aceite, base 1 | Em vigor |
| P10 | Sessão real parada em defeito de costura: antes de repetir, Sombra percorre o caminho inteiro por script, pelos adaptadores reais, sem LLM, e lista todos os defeitos de uma vez | T13 parou 3 vezes no aceite 0, cada uma num defeito diferente; r3 custou ~12 min de agente e 5 medições de sessão | Sessões reais por defeito achado, base 3 sessões para 3 defeitos | Experimento desde T13 r3 |
| P11 | Orquestrador mede o próprio contexto a cada marco com `medir-contexto.py <sessão>`; 50 % = pouso | Sem medidor, o limiar de pouso dependia do dono avisar | Diferença para o painel, base 35,6 × 36 | Em vigor |
| P12 | Fim de entrega em paralelo: PR e CI ao integrar o último código; aceites independentes juntos após a fumaça real; review final após o aceite 0 | Trecho final era sequencial sem necessidade | Tempo do fim da T19 ao merge, sem base | Experimento desde T13 r4 |
| P13 | Sessão real não espera review: com os commits das tasks de produto, sobe em branch de junção descartável, junto dos reviews e do delta do review final. Review que mudar produto repete só o aceite afetado. Pouso não para o que não depende do dono | Dono cobrou lentidão, 2026-11-04. T26 ficou parada no 3º pouso sem depender dele; 1.356 min somados de agente, com fim de entrega sequencial | Tempo do último commit de produto ao merge, sem base | Experimento desde T13 r7 |
| P14 | Push sem CI na PR com `mergeable_state` unknown, status do GitHub normal: fechar e reabrir a PR dispara o `pull_request`. Conferir `gh run list` a cada push, sem esperar o fim da entrega | 152 commits sem CI de 8c6dd8d a 5881657, cerca de 3 h; só vi no fim; reabrir resolveu em 20 s | Tempo entre push e 1ª execução, base 3 h | Em vigor |
| P15 | Brief comum exige asserção que lê cada campo produzido e teste para cada cláusula negativa ("sem tocar X"), com troca de valor antes do commit | E3 onda 1: 4 de 4 reprovações com MAJOR de campo ou cláusula sem asserção (T1 r1 e r2, T2 parcial, T3, T5) | MAJOR dessa classe por review, base 4 em 5 reviews | Experimento desde T3 r2 |
| P7 | Otimização achada entra aqui na hora, com métrica. Nunca "da próxima entrega em diante" sem motivo medido (E29) | Dono cobrou | | Em vigor |

**P1, 1º uso (T13, 2026-11-03):** Sombra, 6,5 min, 2 defeitos de produto (linha K, `/gabarito retomar`) e 1 erro de brief (`CLAUDE_CONFIG_DIR` zera a medição) antes de sessão real. Se os defeitos teriam aparecido só na T13: leitura, não medição do custo evitado.

## Antes do commit (implementador)

Rode cada item como sonda sua e relate o resultado:

1. **Siga a saída até o fim.** Toda mensagem que manda fazer algo: faça e confira o estado final. T6 r4 perdeu commit obedecendo à própria mensagem.
2. **Falha não vira sucesso.** Dado ausente, corrompido, ferramenta com erro, cada um dá qual saída? Ausente e corrompido são coisas diferentes (T4).
3. **Quem chama isto?** Mudou nome, flag, campo ou texto: `git grep` em skills, reference, README, doctor, CI. T11 quebrou o instalador em silêncio.
4. **Vizinhos do caso.** Corrigiu um caso, teste os adjacentes: caixa, espaço no caminho, aspas, relativo e absoluto, worktree e principal (T7, E12).
5. **O teste distingue?** Troque a regra por outra plausível: o teste precisa falhar. Ele não pode depender de carga ou relógio da máquina.

## Descartado

- X7, mutação mecânica sem LLM antes do review: REFUTADA. Backtest em T3 e T4: 0 de 13 MAJOR apontados, mínimo era 5; 38 vivas, 25 % equivalentes na amostra de 20; 0 tokens, ~10 min por task. Os MAJOR são checagem ausente ou caso não testado, que troca textual não cria. Relatório: `.superpowers/sdd/2026-11-03-e2-loop/spike-X7-relatorio.md`. Não entra no gate.

## Fila

- Contexto inicial de subagent: mediana 41.532 tokens no 1º turno (R13), pago por agente. Medir o que entra nele.
- X3, mutações em paralelo: gate pesa pouco (90 min de 7h30). Só depois de X7.

## E3 → E4 (2026-11-09, medido)
- **Duração da E3:** 1º commit 11:03, merge 18:51 = 7h48 para 16 tasks + T14b + T14c (git log). Única medição confiável de entrega inteira; E1/E2 em squash não mostram início. Base das estimativas da E4/E5.
- **Teste de tempo em runner compartilhado:** `bench-guarda` p95 153,9 ms × teto 150 no macOS do CI, piso do runner lento (p95 75,6 ms); passou no rerun e no commit anterior com o mesmo código. Hipótese M: teto sem folga para o runner; medir N execuções antes de mudar.
- **Fixtures que chamam git real** precisam de identidade explícita: macOS deriva identidade do sistema, Linux do runner não (R44 GM-11). Reproduzir com HOME vazio + `user.useConfigOnly=true`.
- **ALERTA "tempo ~zero" do gate é falso positivo quando a suíte toda é rápida** (T1 E4, 2026-11-09): `formas.test.ts` inteira roda em 65 ms; 12 mutações mortas em 0,09 s dispararam alerta. MUT-T1-F1 aplicada à mão: 2 testes caem (morte real). Hipótese M: limiar do alerta relativo ao tempo da suíte base, não absoluto; medir antes de mudar o gate.
- **Gate da junção pega o que o gate isolado não pega** (E4 onda 1, 2026-11-09): T2 e T3 verdes sozinhas; após rebase da T2 sobre a T3, o fecho `dist/painel.js` passou a importar `pouso.js` (node:*) e `eventos:null` quebrou código da T3. Regra (D, medido): task paralela que toca o mesmo módulo de saída integra com gate sobre a branch já com a irmã, nunca sobre a base antiga.
- **Agente tipo `Plan` é só leitura** (E5 planejador, 2026-11-10): não grava arquivo nem por Bash, mesmo com o brief autorizando; devolveu o plano inline (≈ 400 linhas) e o orquestrador extraiu do transcript por script. Regra (D, medido 1×): planejador/redator que grava arquivo vai como `general-purpose`, nunca `Plan`.
- **ALERTA "tempo ~zero" com suíte rápida, prova em 1 comando** (E5 T1/T3, 2026-11-10): `python3 -I .claude-tmp/provar-mut.py <n>` aplica cada mutação, conta `tests/fail`, sinaliza SyntaxError e restaura. T1 16/16 e T3 16/16 mortas por assert. Custo ~1 min contra ~3 min de leitura manual.
- **P16 Suíte inteira 1× por task, no gate** (E5, 2026-11-10, pedido do dono por velocidade). Medido: suíte (~3.500 testes) rodava 3× por task (implementador, gate, revisor); com 3 frentes, gate 15–18 min contra 3–6 min sozinho (load 20–24/16). (a) Revisor NÃO roda a suíte inteira: usa o resultado do gate no mesmo commit; roda só mutações, sondas e testes dos arquivos tocados. (b) Experimento nas próximas 3 tasks: implementador roda só os testes dos arquivos tocados + build --check + texto.test.sh; suíte inteira só no gate. Métrica: tempo de gate e gates reprovados por quebra fora da task (base: 0 em 8 tasks da E5). Reprovou por isso ⇒ volta (b).
- **Haiku implementador não grava relatório .md** (E5 T12 e T15, 2026-11-10, 2 de 3 despachos Haiku): alega regra do ambiente contra report .md mesmo com o brief autorizando; entrega o relatório no hand-back. O orquestrador grava o arquivo a partir do hand-back (custo ~1 min). Hipótese M: instrução de sistema do agente vence o brief; medir se "devolva o relatório no hand-back" no brief elimina a ida e volta.
- **Testes instáveis sob carga no gate** (E5, 2026-11-10, 2 casos com 2–3 gates paralelos, load 20–40): entrega-cli `cauda-apagada` e mod-test `sombra.test.ts did not load` (medido depois: é o teto de 120 s da suite-3 estourado sob carga — 3 ocorrências com 120,0–120,1 s; isolado 16 s); isolados verdes. Regra (D, medido 2×): gate reprovado só por teste fora dos arquivos da task ⇒ rodar o teste isolado 3× e o gate de novo antes de devolver à task; nunca devolver ao implementador por isso.
- **P17 5 agentes testando por vez** (GM-14, 2026-11-11, autorizado pelo dono por prazo). `.harness/capacidade.json` slots_max 3 ⇒ 5 (backup em .claude-tmp/capacidade.json.bak-3slots). Base E5: 3 frentes ⇒ gate 15–18 min contra 3–6 min sozinho, load 20–40; agora 16 núcleos, load 3,4 antes da onda 1. Métrica: tempo de gate por task e testes instáveis sob carga na onda 1. Gate médio > 18 min ou 2+ falsos vermelhos por carga ⇒ volta a 3.
- P17 resultado (2026-11-11 17:25): 5 vagas ⇒ load 53–62, 2 falsos vermelhos por carga (cauda-apagada na integração da T1; sombra.test 120 s na T7). Critério atingido ⇒ volta a 3. Gates sozinhos com 4–5 agentes: 204 s e 239 s (bom); o gargalo é gate+integrar simultâneos, não agentes. Próximo experimento: 5 agentes mas no máximo 1 gate/integrar por vez.
- **concluir só com gate verde** (D, medido 2× em 2026-11-11: T8 e T7): `loop.mjs concluir` trava a task no sha; gate vermelho ou correção pós-concluir só passa por reprovação registrada. Ordem: hand-back ⇒ gate ⇒ verde ⇒ concluir ⇒ revisor.
- **P17b 5 agentes, 1 teste pesado por vez** (GM-14, 2026-11-11 ~18:50, autorizado pelo dono por prazo). `.harness/capacidade.json` slots_max 3 ⇒ 5; `.claude-tmp/fila-gates.sh` e `integrar-fila.sh` com ocupado ≥ 1 (gate ou integrar). Base: P17 (5 vagas + 2 pesados ⇒ load 53–62, 2 falsos vermelhos). Métrica: falso vermelho por carga e tempo de integrar. 2 falsos vermelhos ⇒ volta a 3.
- **P16 reaplicada (GM-14, 2026-11-11, autorizado pelo dono):** sem gate antes do review. Hand-back ⇒ concluir ⇒ revisor novo na hora (testes dos arquivos tocados + mutações) ⇒ a suíte inteira roda 1× no `integrar`. Medido na sessão: gate pré-review + gate do integrar = suíte 2× por task. Integrar vermelho por quebra da task ⇒ REPROVADO registrado + correção; vermelho fora da task ⇒ regra dos testes instáveis (isolado 3×). Métrica: integrar reprovado por quebra da task (base E5: 0 em 8).
- **P3 em uso de novo:** dependente abre sobre o commit da dependência, sem esperar review/integração (T12 sobre T3). Só a integração respeita a ordem.
- **P17c 7 agentes, 1 teste pesado por vez** (GM-14, 2026-11-11 ~19:05, dono: 'rodar no máximo respeitando o MacBook'). Medido antes: 5 agentes + 1 pesado ⇒ load 17 em 16 núcleos. Critério de volta a 5: load > 32 sustentado em gate ou 2 falsos vermelhos por carga.
- P17c resultado (2026-11-11 ~19:20): load1 42,4 com integrar + 2–3 agentes ⇒ critério (> 32) atingido ⇒ volta a 5.
- P16 (GM-14 23:13, M 1×): revisor sob P16 roda também testes que leem o arquivo tocado (git grep do nome em test/). T14 aprovada r2 quebrou hooks-json.test.mjs só no integrar. Métrica: integrar vermelho por teste de outro arquivo que lê arquivo da task.
- P18 (GM-14 08:32, M 1×): antes de `concluir` correção/reentrega, orquestrador roda 1× os testes dos arquivos tocados. T21 correção relatou verde com 4 vermelhos. Métrica: review reprovado por teste vermelho no HEAD.
- **Não commitar na base durante `integrar`** (GM-14 2026-11-12 22:45, M 1×): commit de plano.json em enabler com integrar T21 em curso ⇒ merge --ff-only falhou, integrar perdido (~15 min). Commits de plano só com `pgrep -f 'loop.mjs integrar'` vazio.

## Nunca travar a noite (dono, 2026-11-13, após 6 h parados)

- Integrou task que toca `gates/`, `hooks/`, `mod/` ou o diário ⇒ `bash .claude-tmp/atualizar-plugin-local.sh` na hora (autorizado, D-V2) e pedir `/reload-plugins` ao dono enquanto ele está presente.
- Nunca gravar no diário evento de tipo ou origem nova com o CLI da branch antes de o plugin instalado conhecê-lo.
- Antes de o dono sair: simular os próximos despachos e listar em 1 lote tudo que só ele destrava nas próximas horas.
- Despacho barrado ⇒ seguir com o permitido (review, Sombra, emenda, plano); bloqueio > 30 min ⇒ 1 aviso com o comando pronto.
- 2026-11-15 (GM-14 review final r2, medido): Fable gastou ~55 min lendo antes de testar (09:20→10:14) e roda loop-cli (~5 min) por mutação. Brief do review final leva: lista de mutações prescritas por achado, arquivos de teste por mutação com tempo medido, e teto de tempo por fase (leitura ≤ 20 min); teste lento só na mutação que o toca.
- **Orquestrador na branch da entrega antes do `abrir`** (GM-15 2026-11-15, medido 1×): `abrir` grava a branch atual como base (`branch.<wt>.gabaritoBase`); aberto no checkout do hotfix (já mesclado), 4 worktrees nasceram com base errada e `fechar` não apaga a branch. Conserto sem apagar nada: ff do enabler até o hotfix, `git config branch.wt/<ID>-T<n>.gabaritoBase <enabler>`, `git worktree add` da branch e `abrir` (ja_aberta). Regra: `git branch --show-current` = enabler da entrega antes de todo `abrir`.
- ERRO orquestrador: obrigações de task futura gravadas como anotar --tipo pendencia (17) viram itens do dono no painel. Nunca mais; obrigações ficam em retomada/plano.
- ERRO orquestrador: pergunta à Sombra citou a conclusão de outra Sombra como premissa (82ecf147, pergunta_enviesada). Pergunta de julgamento = só 'aprovar ou rejeitar a emenda N', sem dizer o que já tem fonte.
- **Golden S6 de repo real quebra o gate local** (GM-18 T1, 2026-11-21, medido 1×): `s6-gabarito-zero-errado: separatrue` falha na base sem a task (ordem [master,staging] × golden), CI pula; custou 1 integrar (~9 min). Regra (D, medido): antes do 1º `integrar` da entrega, rodar o s6 na base; vermelho fora da task ⇒ `descoberta` + `integrar` com `S6_REPOS_DIR` apontando para pasta vazia (mesmo comportamento do CI), até o golden ser remedido (backlog l.71).
- **Refspec em zsh com sha literal ou `${C}:refs/...`** (GM-18 virada, 2026-11-22, medido 1×): `"$C:refs/heads/next"` virou `<sha>efs/heads/next` (`:r` é modificador) e o push falhou.
- **Plugin local atualiza por `claude plugin update --scope`** depois da release (GM-18, 2026-11-22, medido 8 de 8): escopo project roda com cwd no projeto. `.claude-tmp/atualizar-plugin-local.sh` está fixo na 2.1.0-alpha.2 e não vale para outra versão: substitui o comando da seção "Nunca travar a noite" até o script ser refeito.
- **Fumaça de correção de painel confere o cabeçalho inteiro, com o diário real inteiro** (GM-18, 2026-11-22, medido 1×): a cópia só de GM-13/GM-14 deu 2 de 2 feitos e escondeu "próxima: GM-12" e "84% das tasks", vistos no 1º uso real.
- **Duração derivada por transformação confere contra o bruto antes de ir ao dono** (GM-19, 2026-11-22, medido 1×): o spike dividiu por 2 a duração de 125 arquivos porque 5 vinham dobrados; git-leitores saiu 67,5 em vez de 135,8 s e a previsão de 121–175 s chegou ao dono. Regra (D, medido): modelo de tempo reproduz o medido e a soma por arquivo bate com o JUnit, amostrando também fora do top 3.
- **Brief de redator: documento se grava por Write/Edit, nunca por heredoc** (GM-19, 2026-11-22, medido 1×): a guarda nega a subagente todo comando de shell que contenha o nome do script de entrega (falso positivo declarado em `gates/src/guarda.ts:536-539`, que indica Read/Grep/Edit).
- **Medição de suíte com TMPDIR fora do repositório e carga lida com ponto** (GM-19 T1, 2026-11-23, medido 1×): TMPDIR em `.claude-tmp/` deu 903 falhas falsas (testes de "fora de repo" passam a estar dentro dele). E `sysctl vm.loadavg` sai com vírgula no locale do dono, o que quebrou o `awk` e deixou passar load 14,75. Regra (D): TMPDIR em `$(getconf DARWIN_USER_TEMP_DIR)` e `tr , .` antes de comparar.
- **P19 Escopo do plano inclui os leitores que fixam o comportamento mudado** (GM-21, 2026-11-27, medido 3×: T1 11 testes, T3 11 testes, T4 costura P9 fora do escopo; cada vez 1 emenda + 1 Sombra + 1 rodada de correção, ~20–40 min). Regra (D): ao planejar task que muda regra de estado, contrato de comando ou o que o gate lê, o planejador roda `git grep` do símbolo/comando em `test/` e põe no escopo os arquivos cujas fixtures afirmam o comportamento antigo (marcados "só fixture, sem mudar asserção"). Métrica: emendas de escopo por task, base GM-21 3 em 5 tasks.
- **GM-21 números** (2026-11-27, medido 1×; fonte: diário `.harness/entregas/GM-21/events.*.jsonl` e `registro.md`): 12 de 12 tasks integradas em ~7h26 (1ª `task.iniciada` 02:05Z, última `task.integrada` 09:31Z); mediana por task ~39 min do início à integração (faixa 9–109 min; cálculo à mão sobre os `ts`). 20 vereditos de review: 13 APROVADO, 7 REPROVADO; 5 tasks aprovadas na 1ª rodada, 5 na 2ª (T1, T2, T4, T6, T7), T11 na 3ª, e T12 com 2 APROVADO. Emendas: 14 propostas, 13 aprovadas (todas pela Sombra), 1 rejeitada (#7). A Sombra liberou o teto da T11 1× (decisão 1cfd811cbdaf), com a task reaberta 1× (`origem: sombra`).
- ERRO orquestrador (GM-23, 2026-12-08, medido): disse 5× ao dono que o /aprovar "não gravou" porque o `proxima` dava plano_ausente; o diário tinha 5 `spec.aprovada` (seq 9, 17, 20, 22, 29). O hook aprova pela spec do arquivo, sem plano. Regra: estado da aprovação se lê no diário (`grep spec.aprovada .harness/entregas/<ID>/events.*`), nunca deduzido do `proxima`.
