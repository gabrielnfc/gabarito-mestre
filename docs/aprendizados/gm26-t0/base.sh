#!/bin/zsh
# peso fixo: soma de tokens na 1a e na ultima chamada de um turno trivial com 1 Bash, por configuracao
P='Rode no Bash exatamente: printenv HOME. Depois responda so: fim'
m() { n=$1; mod=$2; shift 2; for k in 1 2; do s=$(claude -p "$P" --model $mod --allowedTools "Bash(printenv:*)" --output-format json "$@" </dev/null 2>/dev/null | jq -r .session_id); f=$(ls ~/.claude/projects/*/$s.jsonl); print -r -- "$n | $mod | $(jq -rs '[.[]|select(.type=="assistant" and .message.usage)]|group_by(.message.id)|map(.[0])|sort_by(.timestamp)|map(.message.usage|.input_tokens+.cache_creation_input_tokens+.cache_read_input_tokens)|"primeira \(.[0]) ultima \(.[-1])"' $f)"; done; }
for mod in haiku opus; do m "normal" $mod; m "sem conectores" $mod --strict-mcp-config; done
m "sem conectores nem skills" haiku --strict-mcp-config --disable-slash-commands
