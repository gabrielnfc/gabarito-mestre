---
name: encerrar
description: Comando do dono para encerrar uma entrega já publicada, ou várias de uma PR de lote, citando o PR mergeado (`/gabarito-mestre:encerrar <entrega>[,<entrega>…] <PR> [<versão>|parcial]`). Só o humano digita; o modelo não invoca. O evento é gravado por hook, antes deste texto.
disable-model-invocation: true
argument-hint: <entrega>[,<entrega>…] <PR> [<versão>|parcial]
allowed-tools: Read, Bash(node:*)
---

# encerrar

O dono digitou `/gabarito-mestre:encerrar <entrega> <PR> [<versão>]` (ex.: `GM-13 16 2.0.0`) ou a forma de lote `/gabarito-mestre:encerrar <entrega>[,<entrega>…] <PR> [<versão>]` (ex.: `GM-13,GM-14,GM-15 16 2.0.0`). O hook `UserPromptExpansion` já tentou gravar `entrega.encerrada` com origem do dono, depois de conferir pelo `gh` que o PR está mergeado: se foi recusado (entrega inexistente, já encerrada, PR não mergeado ou não conferido, PR sem a entrega, argumento fora da forma), o comando nem chegou aqui, e o motivo apareceu ao dono. **Não afirme que encerrou.** Quem diz o estado é o painel:

```bash
node "${CLAUDE_PLUGIN_ROOT}/gates/scripts/painel.mjs" estado --entrega <entrega>   # sempre com a entrega nomeada
```

1. Rode o comando acima e relate ao dono o que ele mostra: a entrega passa a constar como entregue (com a versão, se o dono a deu) e deixa de aceitar task, sessão e `parar`.
2. Para desfazer, só `/gabarito-mestre:reabrir-entrega <entrega>`; o `encerrar` do dono pode ser repetido depois dela, com o mesmo PR.
3. Com `parcial` no lugar da versão (`/gabarito-mestre:encerrar <entrega> <PR> parcial`), o hook grava `pr.parcial` e **não** encerra: o PR mergeado foi só uma parte da entrega, e o painel deixa de avisar dele (um PR novo mergeado volta a avisar). Relate isso, não "encerrada". Atenção: o aviso é por PR mergeado, não por entrega; marcar como parcial o PR mais novo faz o mergeado anterior (ainda não marcado) voltar a avisar, então várias partes pedem um `parcial` para cada PR. `parcial` só vale com 1 entrega.
4. Acerto de entrega sem diário (neste clone não há `events.*.jsonl`, mas há `plano.json`): a forma de 1 entrega passa a ser aceita e o hook cria o diário com o mesmo `entrega.encerrada`. Nenhuma task vira medida: o painel as dá como estimadas. Sem `plano.json`, segue recusada.
5. Lote: de 2 a 20 entregas distintas, sem espaço na lista, tudo ou nada: se 1 falha, nenhuma é gravada e a resposta diz qual e por quê. Entrega já encerrada pelo mesmo PR é pulada e dita; por outro PR, o lote inteiro é recusado. Se a gravação cair no meio, a resposta diz o que gravou: repita o mesmo comando.
6. No acerto e no lote o hook confere o PR: mergeado na base da entrega, com o commit do merge na base do git local (se faltar, rode `git fetch`) e com o `plano.json` da entrega ou ao menos 1 arquivo do plano dela entre os arquivos do PR; senão recusa com `pr_sem_a_entrega`. Se a base foi reescrita depois do release e o commit do merge saiu dela, vale o conteúdo: o `plano.json` da entrega, ou 1 arquivo dela que nenhum outro plano cite, exatamente como a PR o deixou, entrou na base depois do merge; só arquivo comum, apagado ou vazio não prova (`pr_fora_da_base` ou `pr_sem_a_entrega`, com o nome). Commit que não está no clone: a recusa traz `git fetch origin <sha>` para rodar antes de repetir. A resposta diz qual arquivo provou cada entrega e avisa quando ele é comum a outra entrega do mesmo lote (fora do lote, ou no acerto de 1 entrega, o aviso não existe) ou quando a PR traz o plano de outra entrega e não o dela: confira antes de dar a entrega por encerrada. Limite da prova pelo conteúdo: ela olha se o conteúdo entrou na base depois do merge, não se ainda está; uma release revertida depois segue provando. Clone raso: com o commit ausente ou fora da base, a recusa vem antes de qualquer prova pelo conteúdo e pede `git fetch --unshallow` (o histórico cortado esconde se o merge chegou à base); depois do comando, o resultado é o do clone completo quando a base da entrega é o ramo que o clone trouxe (base de outro ramo, como `next` num clone que só tem a `main`, recusa com "a base não existe": rode antes `git fetch origin <base>:refs/remotes/origin/<base>`), e se o commit ainda faltar a recusa traz o `git fetch origin <sha>`.
7. Não grave nem edite o diário e não tente encerrar por outro meio: o encerramento do dono é só deste comando. O `onboarding.mjs herdar` não acerta task do `plano.json`: ele recusa e manda o dono usar este comando.
