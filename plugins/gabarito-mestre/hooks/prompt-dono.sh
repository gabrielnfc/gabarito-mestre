#!/usr/bin/env bash
# gabarito-mestre · prompt-dono.sh — a fonte da marca do dono SEM o mod (REQ-GRD-3, REQ-REG-5, REQ-REL-1; GM-33 T22).
# UserPromptSubmit, timeout 3. Repassa o JSON do prompt humano à guarda (`gates/dist/guarda.js`), que grava `dono.mensagem {sha256, chars}`
# na sessão de origem, só em repo com loop ativo (plano da entrega da branch). O TEXTO do prompt nunca vai ao diário.
# NUNCA bloqueia o prompt (sai sempre com 0) e NUNCA escreve em stdout (a saída do UserPromptSubmit entra no contexto do modelo).
# Fail-open declarado: sem node, sem a guarda ou com falha, só um aviso em stderr; a pergunta seguinte do orquestrador cai na regra geral
# (sem a marca, `AskUserQuestion` com loop pede o motivo do dono).
set -u
PLUGIN_ROOT="${CLAUDE_PLUGIN_ROOT:-$(cd "$(dirname "$0")/.." && pwd)}"
GUARDA="$PLUGIN_ROOT/gates/dist/guarda.js"
if ! command -v node >/dev/null 2>&1 || [ ! -f "$GUARDA" ]; then
  cat >/dev/null 2>&1 || true
  echo "gabarito-mestre: prompt-dono sem node ou sem a guarda; marca do dono não gravada (fail-open declarado)" >&2
  exit 0
fi
node "$GUARDA" >/dev/null || true
exit 0
