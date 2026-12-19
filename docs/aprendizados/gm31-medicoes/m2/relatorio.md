# GM-31: medição M2

2026-12-18 · Claude Code 2.1.352 · macOS · Haiku · 8 sessões `--bg` abertas, mais 2 `--resume` recusados (10 de 10 no teto) · no máximo 2 ao mesmo tempo · tudo em `.claude-tmp/gm31/m2/`

| # | Veredito | Número |
|---|---|---|
| A. Hooks e Bash veem `CLAUDE_PID`, igual ao `pid` da lista | CONFIRMADA | 50 de 50 leituras: SessionStart 12, PreToolUse 17, Stop 10, Bash 11. 8 sessões (Stop em 6) |
| B. Filho de `$.process.run` vê `CLAUDE_PID` **e** a variável de teste | REFUTADA | `CLAUDE_PID` 0 de 24; variável de teste 24 de 24 (8 sessões) |
| B. `$.env.get` vê | `CLAUDE_PID` não, variável de teste sim | 0 de 24; 24 de 24 |
| B, fora da pergunta. Filho com `env: await $.process.hookEnv()` | Vê as duas, com o pid certo | 24 de 24 |
| C. Na retomada, o pid antigo já morreu quando o SessionStart roda | CONFIRMADA | 4 de 4 retomadas, 3 sessões |
| D. `claude --resume <sessionId>` no terminal, dona viva, abre outro processo com a sessão | REFUTADA: recusa, rc=1 | 2 de 2 recusas (rc lido em 1), nenhum hook rodou |
| D. `claude --bg --resume <sessionId>`, dona viva | Abre outro processo, com **outro** `sessionId` | 2 de 2 |
| D. A dona segue viva, com o mesmo pid | CONFIRMADA | 2 de 2 donas |
| D. A dona responde depois | CONFIRMADA em 1 dona só | 2 de 2 perguntas na D1; D2 não medida |
| E. A variável de `--settings` continua após `stop` + `attach` | CONFIRMADA | SessionStart 4 de 4; PreToolUse, Stop e Bash em 2 de 2 sessões |
| E. `worktree.bgIsolation: "none"` continua após `stop` + `attach` | CONFIRMADA | 2 de 2 editaram na própria pasta |

## Saída da tabela do plano
- **A, sim:** `processoDaSessao` usa a variável.
- **B, não, e pela letra "nem ele vê":** o cartão `processos/<pid>.json`. Só falta o `CLAUDE_PID`; a variável de `--settings` chega ao filho sem ajuda. Há 2 caminhos medidos que a tabela não lista: passar `env: await $.process.hookEnv()` no `$.process.run`, ou usar o `ppid` do filho, que foi o processo da sessão em 24 de 24. A escolha é do orquestrador.
- **C, sim:** nada muda.
- **D e E** não têm linha na tabela.

## C: tempos
Em ms, contados da chamada do `stop`, salvo a última coluna.

| Retomada | `stop` voltou | Antigo morreu | Hook rodou depois da morte |
|---|---|---|---|
| S1, `attach` imediato | 601 | 1134 | 383 |
| S1, `attach` 2 s depois | 598 | 1371 | 1599 |
| S2, `attach` imediato | 579 | 1173 | 308 |
| S3, `attach` imediato, parada com um Bash de 25 s no ar | 596 | 1222 | 359 |

- **`claude stop` volta com o processo ainda vivo, 4 de 4.** Ele morre 0,5 a 0,8 s depois. Quem lê o pid logo após o `stop` ainda o encontra.
- A folga menor foi de 308 ms. Não medi se o `attach` espera a morte por garantia ou por acaso de tempo.
- O pid novo pode ser **menor** que o antigo (79682 para 79681; 19315 para 19314). Ordem de pid não indica ordem de sessão.

## D: detalhes
- **No terminal:** "That session is running in the background (…). Run `claude attach` … or `claude stop` … Add --fork-session to branch off a copy instead."
- **Com `--bg --resume`:** rc=0 e aviso "already running in the background, so this started a copy as …". O SessionStart vem com `source: fork`, `sessionId` novo, `CLAUDE_PID` próprio (igual ao da lista) e a variável de teste, porque o `--settings` foi repassado na linha de comando.
- **D2, falha da sonda:** o Haiku pôs aspas no comando, fora do liberado, e a dona e a cópia ficaram `waiting` na permissão. A dona seguiu viva, com o mesmo pid, mas não deu para ver resposta.

## E: controle
Sem `bgIsolation`, o `Write` na mesma pasta foi recusado, 1 de 1: "This background session hasn't isolated its changes yet". A sonda distingue os dois casos. O número de worktrees do repo ficou em 3.

## Método
`ver.sh` roda como hook, como Bash e como filho do mod. O 1º passo dele é `kill -0` em cada pid antigo; depois lê `CLAUDE_PID` e `M2_TESTE` pelo nome. O roteiro vigia a morte do pid antigo a cada 3 ms e compara com `claude agents --json`. `attach` e `--resume` usam pseudo-terminal do Python.

## Reproduzir
Em `m2/`, abre sessões reais. `lib.py` recusa passar de 10 linhas em `ids.txt`.
- Mod: `claude plugin validate mod`, carregado só por `--plugin-dir`
- A, B e C: `python3 rodar.py S1 0 2` (segundos entre `stop` e `attach`)
- C e E: `python3 ce.py S2 ocioso`, `python3 ce.py S3 ocupado`; controle: `python3 ce.py K ocioso sem-iso`
- D: `python3 d.py D1` (tire as aspas do comando em `B` antes de repetir)
- Dados: `log.jsonl`, `mod-*.json`, `ce.out`, `d1.out`, `d2.out`

## O que não responde
- Dois processos vivos com o **mesmo** `sessionId`: não surgiram por estes 2 caminhos. `claude -p --resume`, `--continue` e dona em terminal não foram medidos.
- Retomada por `--resume` depois de `stop`, por `respawn`, ou com a máquina carregada.
- `--bg --resume` sem repetir o `--settings`.
- Com o plugin gabarito-mestre ligado: ficou desligado nas sondas, por `--settings`.

## Isolamento e sobras
- Modo `default`, liberando só `ver.sh` e edição em `m2/w`. Nenhuma pasta pediu confiança.
- **Criado fora de `m2`:** a pasta vazia `~/.claude/plugins/data/sonda-gm31-m2-inline`, efeito do `hookEnv()`, que cria a pasta de dados do plugin. Não removi, falta autorização. O Claude Code também gravou os transcripts de costume.
- Nenhuma sessão minha viva, conferido na lista e por pid. Seguem em `--all`: `06cb555b`, `c200050d`, `8d266fca`, `8a490a95`, `2fd35e07`, `6bf53c1e`, `78517ca1`, `8d8d00d5`.
