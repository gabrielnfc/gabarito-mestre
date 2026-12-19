#!/bin/zsh -f
# 1o passo: no instante em que roda, algum pid antigo ainda existe? Depois, so as 2 variaveis, pelo nome.
zmodload zsh/datetime; t=$EPOCHREALTIME; M=${0:A:h}; ant=()
for f in $M/antigos/*(N); do p=${f:t}; if kill -0 $p 2>/dev/null; then ant+=("$p:vivo:$(ps -o stat= -p $p | tr -d ' ')"); else ant+=("$p:morto"); fi; done
onde=$1; src=; sid=; ev=; full=
if [ "$onde" = hook ]; then i=$(cat); ev=$(print -r -- "$i" | jq -r .hook_event_name); src=$(print -r -- "$i" | jq -r '.source // .tool_name // ""'); full=$(print -r -- "$i" | jq -r .session_id); sid=${full[1,8]}; fi
a=$PPID; anc=; for k in 1 2 3 4 5 6 7 8; do [ -z "$a" -o "$a" -le 1 ] && break; c=$(ps -o comm= -p $a); case "${c:t}" in claude*|[0-9]*.[0-9]*.[0-9]*) anc=$a; break;; esac; a=$(ps -o ppid= -p $a | tr -d ' '); done
l=$(jq -nc --arg t $t --arg onde $onde --arg ev "$ev" --arg src "$src" --arg sid "$sid" --arg full "$full" --arg cp "${CLAUDE_PID-AUSENTE}" --arg v "${M2_TESTE-AUSENTE}" --arg ppid $PPID --arg anc "$anc" --arg ant "${(j:,:)ant}" '{t:($t|tonumber),onde:$onde,ev:$ev,src:$src,sid:$sid,sessionId:$full,CLAUDE_PID:$cp,M2_TESTE:$v,ppid:$ppid,ancestral:$anc,antigos:$ant}')
print -r -- "$l" >> $M/log.jsonl
[ "$onde" = hook ] || print -r -- "$l"
[ "$2" = lento ] && sleep 25
exit 0
