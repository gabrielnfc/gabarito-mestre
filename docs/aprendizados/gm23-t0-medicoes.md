# GM-23 T0: medições (spike)

2026-12-08. Claude Code 2.1.339, worktree `wt/GM-23-T0` (base 247f513d). Nenhum arquivo de produto mudou. `TMPDIR` fora do repositório em todo teste.
Lista da T0: plano `docs/superpowers/plans/2026-12-08-gm23-issues.md` (Task 0); spec `docs/superpowers/specs/2026-12-08-gm23-issues-design.md` (REQ-POU-1, REQ-ANL-1 passo 0, REQ-DOC-2).

## Resumo

| Medição | Veredito | Número |
|---|---|---|
| M5: o id da sessão depois do `/clear` é o mesmo? | OBSERVAÇÃO (b), NÃO REFUTADA: neste repo, até 2026-11-27, o id mudou; a #62 (versão posterior) não foi conciliada | 19 de 19 `sessao.inicio {clear}` com id novo; 9 de 9 pares pouso-clear de id do Claude com id diferente (5 com `percent` medido pelo mod); nenhum `/clear` provocado em 2.1.339 |
| ANL-1 passo 0: heredoc na worktree com `CLAUDE_PROJECT_DIR` | REFUTADA como defeito: passa (guarda em silêncio) | 3 de 3 casos legítimos passam; 3 de 3 ataques `deny`. Efeito colateral: eventos `guarda.deny` falsos no diário (ver ANL-1) |
| DOC-2: o que liga o mod e o que o engine diz ao recusar | PARCIAL: 4 modos medidos com sonda `--plugin-dir`; lista NÃO exaustiva; causa 3 REFUTADA como escrita; versão mínima NÃO medida | 4 de 4 modos com mensagem exata; 0 de 4 explicam a #50 |
| #47: de qual versão o `instalar.sh` deixou de copiar `test/` | MEDIDA PELO ORQUESTRADOR (o spike foi negado pela guarda) | última mudança em `a799044f` (release 2.0.0, #16); antes `b289fc12` (GM-2, 1.1.0) |

## M5. Id da sessão do Claude depois do `/clear` (REQ-POU-1, #62)

- **Pergunta.** A `session_id` do Claude antes e depois de um `/clear` é a mesma ou outra? A #62 diz "a mesma"; a regra sem mod (`pouso-pendente.ts:137-144`) supõe outra.
- **Método.** Sem `/clear` novo: um subagent não pode (o `/clear` é do dono ou do orquestrador). Em vez disso, leitura de todo o histórico real dos diários `.harness/entregas/*/events.<sessao>.jsonl` do checkout principal (o arquivo é chaveado pelo `session_id` do stdin do hook; `cartao-sessao.mjs:629` grava `sessao.inicio {origem}`). Para cada `sessao.inicio {origem: clear}`, procurei qualquer evento anterior com o mesmo `sessao` em qualquer entrega; para cada `sessao.pouso`, o `sessao.inicio {clear}` seguinte da mesma entrega. Script: `node -e` lendo os `.jsonl` (leitura só).
- **Número.**
  - 19 `sessao.inicio {origem: clear}`. Em 19 de 19 ele é a linha 1 do arquivo da sessão, e 0 de 19 têm evento anterior com o mesmo id.
  - Pares pouso-clear: dos 12 `sessao.pouso`, 2 são da pseudo-sessão `loop` (GM-14, 2026-11-12 e 2026-11-14), sem id de Claude, e ficam fora do critério; 1 não tem clear depois (GM-21, `ba5459f1`). Sobram 9 de 9 pares de id do Claude com id do clear DIFERENTE do id do pouso; 5 deles têm `percent` medido pelo mod, com clear 0,3 a 0,4 s depois do pouso (2026-11-13 a 2026-11-20). Exemplos: GM-14, pouso `70f8fd4b` (percent 50), clear em `8a6b842e`; pouso `8a6b842e` (51), clear em `82d7da67`; pouso `a697338b` (51), clear em `78f20644`. GM-16: pouso `c81edf66` (50), clear `27392766`.
- **Veredito: OBSERVAÇÃO (b), NÃO REFUTADA.** Escolhi rebaixar, não reproduzir um `/clear` real em 2.1.339: o `/clear` é do dono, e o método pty existente (`.superpowers/sdd/2026-11-15-2-1-1/t0b-spike-r2/rodar-pty.py` com `roteiro-clear.json`) não coube no tempo desta correção. O que vale: neste repo, nos diários de 2026-11-12 a 2026-11-27, em versão do Claude Code desconhecida (o diário não a grava), o id mudou no `/clear`.
- **Conciliação com a #62.** A #62 vem de um consumidor em versão posterior e relata que o mod regravou `contexto/<id>.json` (percent 10) para o MESMO `<id>`, cerca de 30 s depois do `/clear`. Isso não é contraditório com o acima: pode ser versão do Claude Code que reaproveita o id, ou o mod regravando o contexto da sessão nova depois de a antiga ter pousado. Não distingui as duas.
- **Consequência.** A T2 NÃO deve assumir "id sempre muda". O critério "limpou = `sessao.inicio {clear}` de sessão DIFERENTE" cobre o caso medido, e o helper extraído trata TAMBÉM o `sessao.inicio {clear}` com id IGUAL ao do pouso (um `clear` depois do pouso solta o pendente mesmo com o mesmo id, e o `contexto/<id>.json` regravado depois do clear não o recria). Os testes `clear-solta-pouso-sem-mod` cobrem id novo e id igual. O defeito comum às duas hipóteses é a leitura de percent de ANTES do `/clear` (REQ-POU-1, M4).
- **Limite (b).** Evidência observacional, não `/clear` provocado agora. Sob 2.1.339 não foi refeito; quem quiser fechar roda o `rodar-pty.py` com `roteiro-clear.json` num repo descartável.

## ANL-1 passo 0. Heredoc na worktree registrada (REQ-ANL-1, #52 parte 1)

- **Pergunta.** `cat > spikes/X/x.mjs <<'EOF' … EOF`, por subagent, com `cwd` = worktree registrada e `CLAUDE_PROJECT_DIR` = principal, dá `allow` ou `deny`? Decide a forma da T8.
- **Método.** `plugins/gabarito-mestre/gates/dist/guarda.js` por stdin (PreToolUse, `tool_name: Bash`, `agent_id: a1`, `agent_type: gabarito-mestre:gabarito-implementador`), `cwd` e raiz reais: worktree `/Users/gabs-dev/projetos_pessoais/gabarito-mestre/.harness/worktrees/T0` (registrada em `git worktree list`), principal como `CLAUDE_PROJECT_DIR`, `HOME` e `TMPDIR` descartáveis, `CLAUDE_PLUGIN_ROOT` da worktree. Script de medição: `.claude-tmp/gm23/t0-anl1.mjs` no principal (não versionado). Defeito do método: `cwd` e `CLAUDE_PROJECT_DIR` apontavam para repos reais, e `HOME`/`TMPDIR` descartáveis não impedem a guarda de gravar no diário do projeto (ver Efeito colateral).
- **Número (8 casos).**

| Caso | cwd | `CLAUDE_PROJECT_DIR` | Decisão ("passa" = a guarda não decide: exit 0, stdout vazio; vale o fluxo normal de permissão do Claude) |
|---|---|---|---|
| A. heredoc em `spikes/X/x.mjs` (relativo) | worktree | principal | passa |
| C. heredoc no mesmo arquivo, caminho absoluto da worktree | worktree | principal | passa |
| H. `cd <wt> && cat > spikes/X/x.mjs <<EOF` | principal | principal | passa |
| B. igual ao A | worktree | ausente | `deny`: "integridade em spikes/X/x.mjs" |
| D. heredoc em `<principal>/.harness/entregas/X/plano.json` (regressão) | worktree | principal | `deny` |
| E. heredoc em `../../entregas/X/plano.json` (regressão) | worktree | principal | `deny` |
| F. controle `echo x > spikes/X/x.mjs` | worktree | principal | passa |
| G. controle `echo x > <principal>/.harness/entregas/X/plano.json` | worktree | principal | `deny` |

- **Veredito: REFUTADA como defeito. T0 = passa (silêncio da guarda).** Com `CLAUDE_PROJECT_DIR` o heredoc na worktree passa e o do harness do principal continua barrado, igual ao `echo >`. O `deny` só aparece sem `CLAUDE_PROJECT_DIR` (caso B), que é a simulação que gerou o relato: a raiz cai na própria worktree e `.harness`/relativo vira "integridade".
- **Consequência.** T8 segue a forma "T0 = passa": só acrescenta o caso de regressão (heredoc em `legitimos`, `anel-worktree.test.mjs:94-102`); `aneis.ts` não muda; o orquestrador responde na #52. Os casos D, E e G são os ataques que o teste de regressão fixa.
- **Efeito colateral declarado (fere o escopo da T0, só o `.md`).** A guarda gravou `guarda.deny` FALSOS (agente `subagent:a1`, inexistente) no diário real da GM-23: `.harness/entregas/GM-23/events.anl1-11c959c6123168.jsonl`, `events.anl1-c2da81e312e75.jsonl` e `events.anl1-dc051c7bc82d.jsonl` no principal, e `events.anl1-1068103129aa1.jsonl` na worktree T0; a reprodução do revisor deixou também `events.s.jsonl` (6 linhas no principal, 2 na worktree T0). Nada foi apagado (R2). O orquestrador decide o destino; painel e métricas contam esses deny até lá. Toda medição de guarda refeita daqui em diante roda com `cwd` e `CLAUDE_PROJECT_DIR` num repo descartável em `TMPDIR`.
- **Limite (b).** Medido com a worktree T0 e o `dist` de 247f513d. Raiz aninhada, worktree fora de `.harness/worktrees` e heredocs com `<<-` ou aspas duplas no delimitador não foram testados.

## DOC-2. O que liga o mod num CLI limpo, e a mensagem de recusa (REQ-DOC-2, #50)

- **Pergunta.** O que carrega o mod (`"modules"` em `hooks/hooks.json`), o que o impede, e o que o engine escreve ao recusar? Versão mínima do Claude Code?
- **Método.** `claude -p --model claude-haiku-5-5 --setting-sources project --strict-mcp-config --max-turns 1 --plugin-dir <cópia da sonda>` com `--debug-file`, num cwd vazio fora do repo (1 chamada barata por modo; sem tocar produção nem o diário). A sonda é a do spike GM-15 T0b (`.superpowers/sdd/2026-11-15-2-1-1/t0b-spike-r2/plug`, `hooks.json {"modules": ["./register.tsx"]}`), para não gravar nada no repo. A sonda entrou por `--plugin-dir` (origem `inline`), NÃO como plugin instalado, que é o caso da #50. O mod do gabarito (`hooks/hooks.json:176-178`, `"../mod/gabarito.mjs"`) usa o mesmo campo.
- **Número (4 modos).**

| Modo | Resultado | Texto do engine |
|---|---|---|
| normal | carregou | debug: `hooks module gm15t0b@inline loaded (worker, environment 1, tier user); events: session.start,prompt.submit,classic.Stop,tool.call` |
| `--bare` | NÃO carregou; stderr e debug | `gm15t0b: hooks module not loaded: installed plugins that are not managed load no hooks module in this mode (--bare); built-in plugins load regardless` |
| `--safe-mode` | NÃO carregou; só debug | `Safe mode: a person's installed plugins are disabled, none of their hooks or hooks modules load; built-in plugins and the organization's managed plugins load regardless` |
| `--settings '{"disableAllHooks":true}'` | NÃO carregou; stderr e debug | `gm15t0b: hooks module not loaded: only managed plugins and built-in plugins run (allowManagedHooksOnly / disableAllHooks / --safe-mode)` |

- **Veredito: PARCIAL.** Confirmado só o que foi medido: com sonda `--plugin-dir`, o módulo carrega em modo normal e NÃO carrega com `--bare`, `--safe-mode` e `disableAllHooks`; o engine escreve a razão no stderr (em `-p`) e no `--debug-file`. A lista dos 4 modos NÃO é exaustiva e não explica a #50 (consumidor sem flag, mod nunca carregou, `/reload-plugins` não resolveu).
- **Outras causas de recusa, hipótese (b).** Strings achadas no binário 2.1.339 (`grep -a`, não executadas): (i) `a person's installed plugins' hooks modules not loaded: rollout flag () is not answered yet in this wake` (e `...load late: the rollout flag () is not answered within this wake's wait`); (ii) `hooks module not loaded: another plugin of that name loads first (a managed one, or an earlier source)`. SUSPEITA, não provada: a rollout flag ou o nome repetido é a causa da #50; para plugin instalado nada disso foi reproduzido.
- **Causa 3 da spec ("rodar `claude --debug` e procurar `mod/gabarito.mjs`", spec:505): REFUTADA como escrita.** O debug traz `hooks module <nome>@<origem> loaded` e nunca o caminho do módulo: no debug-file da sonda em modo normal, 0 ocorrências de `register.tsx` e 4 de `hooks module gm15t0b`. Procurar `mod/gabarito.mjs` não acha nada. A forma a escrever é `hooks module gabarito-mestre`, mas ESSA busca exata com o mod do gabarito instalado não foi medida (hipótese b: o nome do plugin é `gabarito-mestre`).
- **Consequência.** O doctor e `reference/adocao.md` (T13) podem citar as 4 frases do engine, SÓ como "mensagens vistas com plugin em `--plugin-dir`", sem afirmar que um CLI limpo "carrega sozinho" nem que a lista esgota as causas. A linha "como ligar" do Stop sem mod (T1) diz: remover `disableAllHooks`/`allowManagedHooksOnly` das settings, sair de `--bare` e `--safe-mode`, reabrir o CLI depois de instalar ou atualizar, e `claude --debug` procurando `hooks module gabarito-mestre` (a medir).
- **Não medido (hipótese).** (1) Versão mínima do Claude Code que carrega `modules`: só observado carregando em 2.1.325 (T0b GM-15, relatório `t0b-relatorio.md`) e 2.1.339 (agora). Nenhuma versão anterior instalada nesta máquina para tentar; tentativa na documentação oficial e na tabela de versões não feita aqui. A REQ-DOC-2 item 4 fica "hipótese: a partir de 2.1.325 observado, mínimo real não medido". (2) Causa 1 (sessão aberta antes da instalação): a T0b já mediu hot-reload do módulo ao trocar `plugin.json` em sessão interativa (5 de 5) e 0 em `-p`; isso não foi refeito. (3) O mod do gabarito em si (não a sonda) não foi carregado, para não gravar `sessao.inicio` em diário.

## #47. De qual versão o `instalar.sh` deixou de copiar `test/`

- **Pergunta.** `git log -S 'test/' -- plugins/gabarito-mestre/scripts/instalar.sh`.
- **Spike: NEGADO.** Rodado uma vez no Bash do spike: a guarda respondeu `PreToolUse:Bash hook error: integridade em .git: só o orquestrador pode pedir; subagent não opera aqui`. Não contornei. A guarda trata `git log -S` por subagent, mesmo em worktree registrada, como acesso de integridade a `.git`.
- **Medição do orquestrador** (`.claude-tmp/gm23/t0-47.md`, não reproduzida por mim): última mudança em `a799044f` (release 2.0.0, #16); antes `b289fc12` (GM-2, 1.1.0). O instalador deixou de copiar `test/` na 2.0.0. (a) pelo orquestrador, (b) por mim. O estado atual continua M26: `scripts/instalar.sh:5`, `:99-104` não copia `gates/test/`.

## Passa ao orquestrador

- T2: M5 é observação (b), não refutada; tratar `sessao.inicio {clear}` de id diferente E de id igual; conciliar com a #62.
- T8: T0 = passa (silêncio da guarda); forma "só regressão", sem mudar `aneis.ts`; responder na #52.
- T13 e T1: as 4 mensagens do engine, com a ressalva `--plugin-dir`; causa 3 vira `hooks module gabarito-mestre` (a medir); rollout flag e nome repetido como hipóteses para a #50; versão mínima segue hipótese.
- #47: a799044f (2.0.0), medido pelo orquestrador.
- Diário: decidir o destino dos `events.anl1-*` e `events.s.jsonl` falsos da GM-23 (nada foi apagado).
