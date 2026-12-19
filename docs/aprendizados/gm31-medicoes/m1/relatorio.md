# GM-31: medição M1

2026-12-18 · Claude Code 2.1.352 · macOS · Haiku · 10 sessões `--bg` (limite 10), no máximo 3 ao mesmo tempo · tudo em `.claude-tmp/gm31/m1/`

| Parte | Veredito | Número |
|---|---|---|
| 1. `--strict-mcp-config` sem servidor: abre sem os conectores da conta, também nos subagents | CONFIRMADA | 2 de 2 sessões, 2 de 2 subagents |
| 2. Com `--mcp-config`: o servidor declarado carrega, sem os conectores da conta | CONFIRMADA | 5 de 5 sessões, 2 de 2 subagents |
| 2. "Só o declarado carrega" | REFUTADA ao pé da letra | `claude-in-chrome` e `easel` ficam em 7 de 7 |
| 2. `--mcp-config` colado na instrução a engole (F44) | CONFIRMADA em `--bg` | 2 de 2 |
| 3. Depois de `stop`, some de `agents --json` e fica em `--all` | CONFIRMADA | 8 de 8 |
| 4. `/clear` no terminal mantém o `pid` | CONFIRMADA (citada, não repetida) | 3 de 3, `gm27-t0/relatorio-s1-s9.md` |

## Partes 1 e 2
Método: presença lida na lista de ferramentas que o Claude Code gravou no transcript de cada sessão e subagent (prefixo `mcp__<servidor>`, inclusive as adiadas). Para o servidor local, também o log dele (`srv.jsonl`). Nenhuma ferramenta de conector foi chamada.

| Sessões | Conectores da conta (`claude_ai_*`) | MCP de plugin (vercel) | `sonda` (local) | `claude-in-chrome`, `easel` |
|---|---|---|---|---|
| Controle, sem `strict` (1) | 17 | Sim | Não | Sim |
| `strict` sem servidor (2) | 0 | Não | Não | Sim |
| `strict` + `--mcp-config` (5) | 0 | Não | Sim | Sim |

- Nas sessões com subagent (controle, 2 e 2), ele viu os mesmos servidores que o principal.
- `sonda` respondeu a 7 chamadas: 5 do principal e 2 de subagent. O subagent usou o mesmo processo do servidor, não abriu outro.
- `easel` é registrado por um mod, não por config de MCP. De onde vem o `claude-in-chrome` não foi medido.

### Ordem dos argumentos
Todas com `--bg --model haiku --name <nome> --strict-mcp-config`.

| Final da linha | Resultado |
|---|---|
| `--mcp-config <arq> --settings <arq> "<instrução>"` (a do plano) | Funciona, 2 de 2 |
| `--settings <arq> "<instrução>" --mcp-config <arq>` | Funciona, 1 de 1 |
| `--settings <arq> --mcp-config <arq> -- "<instrução>"` | Funciona, 1 de 1 |
| `--settings <arq> --mcp-config=<arq> "<instrução>"` | Funciona, 1 de 1 |
| `--settings <arq> --mcp-config <arq> "<instrução>"` | Falha, 2 de 2 |

**A falha sai com rc=0 e com `id`.** Na lista, a sessão fica `state: failed`, sem `status`. O aviso ("was read as a value of --mcp-config, not as a prompt") foi visto na saída do comando na 2ª vez; na 1ª o roteiro não guardou a saída. `claude logs` não achou a sessão (2 de 2). Quem abre não pode confiar no rc.

## Parte 3
- **3 sessões minhas, cronometradas:** `claude stop` levou ~0,6 s. Na 1ª leitura depois dele (~0,2 s) as 3 já tinham saído de `agents --json` e estavam em `--all`.
- **5 paradas pela GM-27:** fora da lista e presentes em `--all` às 15:18:59 e às 15:19:20. O relatório de lá, gravado às 15:10, já as dava como paradas.
- Campos em `--all`: `id`, `cwd`, `kind`, `startedAt`, `sessionId`, `name`, `state` (`done`). Sem `pid` e sem `status`. Antes do `stop`, a sessão ociosa tem os dois, e o `state` já é `done`: o que muda é `pid` e `status` sumirem.

## Reproduzir
Em `m1/w/`, abre sessões reais:
- Controle, 1ª rodada: `claude --bg --model haiku --name <nome> [--strict-mcp-config [--mcp-config ../mcp.json]] --settings ../s.json "$(cat ../instr.txt)"`
- Repetição e ordens: `node ../lotes.mjs <caminho de m1>` (6 sessões, encerra cada lote)
- Ler listas: `node ../tx.mjs <id>...` · Parar e cronometrar: `node ../parar.mjs <id>...`

## O que não responde
- Por quanto tempo a sessão parada fica em `--all`.
- Servidor remoto (HTTP) ou com login em `--mcp-config`; arquivo inválido ou servidor que não sobe.
- Outros tipos de subagent além de `general-purpose`, e sessão retomada por `attach` ou `--resume`.
- Com o plugin gabarito-mestre ligado: ficou desligado nas sondas, por `--settings`.

## Isolamento e sobras
- Config normal da máquina, autorizada pelo orquestrador; ajuste só por argumento. O modo de permissão foi fixado em `default` no `s.json`, que só libera `mcp__sonda__ping`.
- Não editei `~/.claude`, plugins nem confiança de pastas. A pasta `m1/w` abriu sem pedir confiança. O Claude Code gravou os transcripts de costume.
- Nenhuma sessão minha viva e, conferido após a 9ª, nenhum processo da sonda; a 10ª não a iniciou. Nenhum arquivo rastreado alterado. Seguem em `--all`, não removidas: `cf19d5e7`, `41e6150a`, `9c29a298`, `70a70dfd`, `11979250`, `7dfe3616`, `ffd80e67`, `034f9a8f`, `5e6c2b34`, `d6035dfb`.
- A tentativa anterior, em config isolada, foi recusada (sem login, pasta não confiada) e deixou `cfg/`. `todas.json`, `ativas.json` e `l.json` têm nomes e caminhos locais de outras sessões.
