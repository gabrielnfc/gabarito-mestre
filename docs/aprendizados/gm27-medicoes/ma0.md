# GM-27 MA-0: `agent_type` no PreToolUse de subagent

2026-12-19 · Claude Code 2.1.353 · macOS · Haiku · 3 sessões (limite 4), uma por vez.

## Veredito: CONFIRMADA
Em toda chamada de ferramenta feita por subagent, o envelope do `PreToolUse` trouxe `agent_id` e `agent_type`, com `agent_type` igual ao `subagent_type` despachado. Foram 18 de 18 chamadas de Bash/Read de subagent. Contando as 6 chamadas de `SubagentHandback` (o fim do subagent também passa pelo PreToolUse), 24 de 24.

## Números
| Sessão | Agente | Bash+Read | + SubagentHandback | `agent_id` | `agent_type` (valor exato) |
|---|---|---|---|---|---|
| `-p` | general-purpose (embutido) | 2 | 1 | 3/3 | `general-purpose` |
| `-p` | ma0-sonda (projeto) | 2 | 1 | 3/3 | `ma0-sonda` |
| `--bg` | general-purpose | 2 | 1 | 3/3 | `general-purpose` |
| `--bg` | ma0-sonda | 2 | 1 | 3/3 | `ma0-sonda` |
| `-p` + `--plugin-dir` | general-purpose | 2 | 1 | 3/3 | `general-purpose` |
| `-p` + `--plugin-dir` | plugin ma0p, agente pl-sonda | 2 | 1 | 3/3 | `ma0p:pl-sonda` |

**Forma do valor:** sem prefixo para embutido e para agente de projeto (`ma0-sonda`); COM prefixo `<plugin>:<agente>` para agente de plugin (`ma0p:pl-sonda`). Quem decide por papel deve comparar aceitando as duas formas.

**Controle (sessão principal):** `agent_id` e `agent_type` AUSENTES (chave nem existe no envelope), 3 de 3 chamadas de Bash/Read do principal em cada sessão (`-p`: 3 Bash/Read; bg: 2; plugin: 2). As chamadas `Agent` do principal também vêm sem. Chaves do envelope principal: session_id, transcript_path, cwd, prompt_id, permission_mode, effort, model, context_window, hook_event_name, tool_name, tool_input, tool_use_id. O de subagent acrescenta `agent_id` e `agent_type`.

`agent_id` é um id curto por instância, igual em todas as chamadas daquele subagent e distinto entre os dois agentes de cada sessão.

## Reproduzir
Em `.claude-tmp/gm27/ma0/`: hook de sonda `hook.mjs <tag>` (grava em `out/<tag>.jsonl`: evento, tool, presença/valor de agent_id e agent_type, chaves; nunca `tool_input`); `s-p.json`, `s-bg.json`, `s-pl.json` registram o hook em PreToolUse matcher `*`. Agente de projeto: `.claude/agents/ma0-sonda.md`. Plugin mínimo: `plug/` (nome `ma0p`, agente `pl-sonda`).
- `claude -p --model haiku --settings s-p.json "<despache general-purpose e ma0-sonda; cada um Bash e Read>"`
- `claude --bg --model haiku --settings s-bg.json "<idem>"`
- `claude -p --model haiku --settings s-pl.json --plugin-dir $PWD/plug "<general-purpose e ma0p:pl-sonda>"` (com `< /dev/null`)

## Não medido
- Subagent aninhado (agente que despacha agente), teammates, e o agente de plugin em `--bg`.
- Desktop, SDK, sessão interativa em terminal.
- Agente com `agent_type` omitido/`name` divergente do arquivo, ou despacho por nome sem prefixo de um agente de plugin.
- Se o valor muda quando o plugin é instalado de verdade (não por `--plugin-dir`).
- Que o hook de usuário/projeto reais do gabarito recebam o mesmo (usou-se só o hook de sonda por `--settings`).

Os roteiros e os dados brutos citados ficaram fora do repositório, em `.claude-tmp/` (ignorada pelo git).
