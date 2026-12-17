# GM-26: medições da T0

Data: 2026-12-17 · Claude Code 2.1.351 · macOS · sondas em Haiku, em pasta própria, com as sessões removidas ao fim. Roteiros em `docs/aprendizados/gm26-t0/`. No projeto piloto, só leitura de transcripts e diários.

| Pergunta | Resultado | Roteiro |
|---|---|---|
| Sessão `--bg` informa nome e estado? | Sim: `idle`, `busy`, `waiting` com `waitingFor: "permission prompt"`. Nomes iguais são aceitos | Comandos abaixo |
| Mensagem acorda sessão ociosa? | Sim, 1 de 1, e o aviso nativo de ociosidade chegou | `SendMessage` com `notify_when_idle` |
| Pasta nunca confiada abre? | Não: "Workspace not trusted" | Comandos abaixo |
| Variável do shell identifica a sessão? | Não: com `tok1` e `tok2`, as duas receberam `tok1` | Comandos abaixo |
| Variável por `--settings` identifica? | Sim, 2 de 2, e continua após `/clear` | Comandos abaixo |
| Editar muda de worktree? | Sim, 2 de 2; com `bgIsolation: "none"`, 0 de 2 | Comandos abaixo |
| O que muda em `/clear`? | `sessionId`. Ficam `id`, `pid` e nome (1 sessão) | Comandos abaixo |
| O que muda em `stop` e `attach`? | `pid`. Ficam `id` e `sessionId` (1 sessão) | `sessao.sh` |
| Três aberturas iguais deixam quantas trabalhando? | 1; as outras 2 tiveram Write e Bash negados | `sessao.sh` |
| Comando filho herda o token? | Sim | `sessao.sh` |
| Subagent recebe contexto do projeto? | Sim, 3 de 3 | Frase plantada, `Agent` general-purpose |
| `--safe-mode` mantém a ferramenta de uso? | Não: 0 de 5. Vazamento 0 de 5 | `vazamento.sh` |
| Fontes vazias, sem memória automática, mantêm? | Sim: 10 de 10. Vazamento 0 de 10. Controle vazou 5 de 5 | `vazamento.sh` |
| Fontes vazias, com a memória automática ligada? | 1 de 3 trouxe memória do projeto | Mesma pergunta, sem a variável |
| O mod do gabarito carrega em `--bg`? | Sim, com `isInteractive: true` | `sonda-mod/`, com `--debug-file` |
| O mod lê tokens e janela? | Sim: 53.532 de 1.000.000. Antes do 1º turno, `tokens` vem ausente | `sonda-mod/` |
| Ociosa, o mod limpa e abre turno? | Sim: relógio, `clear` e `prompt.submit`; caiu para 34.477 tokens | `sonda-mod/` |
| Worktree vizinha de repo confiado abre? | Sim. Clone novo é recusado até o dono confiar | `claude --bg` em cada pasta |
| No `/clear`, o mod lê tokens no `tool.call`? | Sim, 3 de 3, mas parcial: ~35 mil no 1º comando e ~77 mil no fim do turno | `sonda-clear/` |
| No `/clear`, o `pid` do hook é o do início? | Sim, 3 de 3 | `sonda-clear/`, hook que grava `$PPID` |
| No `/clear`, o Bash vê o `sessionId` novo? | Sim, 3 de 3 | `sonda-clear/` |
| Quanto pesam os conectores da conta? | ~25 mil tokens por conversa: 63,7 mil com eles, 38,2 mil sem (Opus, 2 de 2) | `base.sh` |
| Na retomada por `attach`, o mod já lê tokens no início? | Sim: 53.914, igual ao fim do turno anterior (1 sessão) | `sonda-res/` |
| `/compact` dispara o hook de início? | Sim, com `source: "compact"` e o mesmo `sessionId` | `sonda-res/` |
| `--mcp-config` antes da instrução funciona? | Não: trata a instrução como arquivo | `claude -p --mcp-config mcp.json "..."` |
| No terminal, `tokens` ausente separa conversa nova de retomada? | Sim: ausente em 1 de 1 nova, preenchido em 2 de 2 (`--continue`, `--resume`) | `sonda-term/` |
| O que o mod grava no `tool.call` já é lido por aquele comando? | Sim, 5 de 5 | `sonda-term/` |
| O hook de início grava antes do primeiro comando? | Sim, 5 de 5 | `sonda-term/` |
| Quanto tem o primeiro turno real do loop? | 99 conversas: mediana 104 mil, p90 135 mil, máximo 182 mil | Roteiro interno |

Comandos: `claude --bg --name <nome> --model haiku --settings <arquivo> "<instrução>"`, com um hook em `SessionStart`, `PreToolUse` e `SubagentStop` que grava o que recebe; estado por `claude agents --json --all`; `/clear` digitado por `script -q <saida> claude attach <id>` na própria sessão de teste.

Custo e contexto (14 dias; roteiros internos, não publicados, porque leem os dados do projeto piloto): números nos fatos F24, F25, F30 e F31 da spec. O efeito do limite de 200 mil é simulação.

**Limites:** amostras pequenas; guarda de teste, não a do gabarito; sem terminal, desktop ou conta diferente; o loop completo não rodou, só as peças dele; a ferramenta de uso era um servidor mínimo, não um navegador. Conta diferente saiu da GM-26. O loop de ponta a ponta é aceite do canário.
