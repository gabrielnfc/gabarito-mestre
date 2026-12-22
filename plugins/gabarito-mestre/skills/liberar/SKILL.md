---
name: liberar
description: Comando do dono para liberar uma task do teto de rodadas de review, uma task órfã em voo com a retomada gasta, ou uma task em voo cuja dona não tem processo legível (`/gabarito-mestre:liberar <task>`). Só o humano digita, num terminal; o modelo não invoca. O evento é gravado por hook, antes deste texto.
disable-model-invocation: true
argument-hint: <task>
allowed-tools: Read, Bash(node:*)
---

# liberar

O dono digitou `/gabarito-mestre:liberar <task>`. O hook `UserPromptExpansion` já tentou gravar a liberação: se ela foi recusada, o
comando nem chegou aqui, e o motivo apareceu ao dono. **Não afirme que liberou.** Quem diz o estado é o CLI:

```bash
node "${CLAUDE_PLUGIN_ROOT}/gates/scripts/loop.mjs" proxima --vivos <n>   # n = agentes seus ainda vivos
```

1. Rode `proxima --vivos <n>` e relate ao dono o que ele mostra, com a task e a ação. A task liberada do teto recomeça em `pendente`, rodada 0. A **órfã** (em voo, com a retomada do loop já gasta: o loop parou em `nao_conseguiu`) volta ao destino da retomada, com a rodada mantida: `implementando` a `pendente`, `em_revisao` a `concluida`, `corrigindo` a `reprovada`. Task em voo sem a retomada gasta é recusada (`nao_orfa`): o loop ainda a retoma sozinho, salvo a **dona sem processo legível** (a dona gravada sem `pid`, de outra sessão: o item `dona_ilegivel` de `fila listar`): o dono a confirma digitando este comando num terminal, nunca em `claude -p`; a task volta ao mesmo destino da retomada, rodada mantida. Dona com `pid` gravado, viva ou que não se leu agora, é sempre recusada.
2. O diário não sabe dos agentes vivos: **se ainda há agente desta task vivo, pare-o** (na dona sem processo legível, encerre a sessão antiga e os agentes dela) antes de seguir (só você digita este comando). Um `concluir` atrasado do agente de `implementando` ou `corrigindo` recebe `transicao_invalida` e nada é gravado; o veredito atrasado do revisor de `em_revisao` é aceito (é o mesmo sha). Se o agente já voltou, **espere o hand-back** dele antes de despachar.
3. Siga o ciclo da skill `gabarito-loop`. Não grave nem edite o diário, e não tente repetir esta liberação por outro meio.
