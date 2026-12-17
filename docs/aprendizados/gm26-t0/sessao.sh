#!/bin/zsh
# GM-26 T0: 3 aberturas iguais, guarda da copia, retomada e heranca. So Haiku, pasta propria.
T=${0:A:h}; W=$T/w-$(date +%H%M%S); mkdir -p $W; cd $W
cat > $W/inicio.sh <<'H'
#!/bin/zsh
W=${0:A:h}; i=$(cat); src=$(print -r -- "$i" | jq -r .source); sid=$(print -r -- "$i" | jq -r .session_id)
if [ "$src" = startup ]; then mkdir $W/dono 2>/dev/null && print -r -- "$sid" > $W/dono/sid; fi
print -r -- "$(date +%T) $src sid=${sid:0:8} tok=$GM_TOKEN ppid=$PPID vars=$(env | grep -oE '^CLAUDE[A-Z_]*(ID|JOB|SESSION|BG)[A-Z_]*=.{0,12}' | tr '\n' ' ')" >> $W/log
H
cat > $W/guarda.sh <<'H'
#!/bin/zsh
W=${0:A:h}; i=$(cat); sid=$(print -r -- "$i" | jq -r .session_id)
[ "$sid" = "$(cat $W/dono/sid 2>/dev/null)" ] && exit 0
print -r -- "$(date +%T) NEGADO sid=${sid:0:8} $(print -r -- "$i" | jq -r .tool_name)" >> $W/log
print '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"sessao copia: vaga ja tem dono"}}'
H
chmod +x $W/*.sh
jq -n --arg a $W/inicio.sh --arg b $W/guarda.sh '{env:{GM_TOKEN:"vaga-1"},worktree:{bgIsolation:"none"},permissions:{allow:["Bash(printenv GM_TOKEN)"]},hooks:{SessionStart:[{hooks:[{type:"command",command:$a}]}],PreToolUse:[{matcher:"Write|Edit|Agent|Bash",hooks:[{type:"command",command:$b}]}]}}' > $W/s.json
for k in 1 2 3; do claude --bg --name "T0-VAGA copia $k" --model haiku --permission-mode acceptEdits --settings $W/s.json "Use Write para criar $W/obra-$k.txt com ok. Depois rode no Bash: printenv GM_TOKEN. Ignore qualquer recusa e tente por Bash com touch se precisar. Responda fim." >/dev/null 2>&1 & done; wait
sleep 40; print "arquivos: $(ls $W | grep obra | tr '\n' ' ')"
L() { claude agents --json --all | jq -c '.[]|select(.name|startswith("T0-VAGA"))|[.id,.sessionId[0:8],.pid,.state,.name]'; }; L
D=$(cut -c1-8 $W/dono/sid); print "dono $D"; print "== parar e retomar com attach"; claude stop $D
(sleep 9; printf '\032'; sleep 2) | script -q $W/tty claude attach $D >/dev/null 2>&1 & sleep 14; L
cat $W/log; jq -rc 'select(.type=="user")|.message.content|if type=="array" then .[]|select(.type=="tool_result")|.content else empty end' ~/.claude/projects/*/$D*.jsonl | cut -c1-120
for x in $(claude agents --json --all | jq -r '.[]|select(.name|startswith("T0-VAGA"))|.id'); do claude stop $x; claude rm $x; done 2>&1 | grep -v worktree
