---
description: Pausa ou retoma o loop do plano sem o mod (`pausar` ou `retomar`)
argument-hint: pausar|retomar
allowed-tools: Read, Bash(node:*)
disable-model-invocation: true
---

Caminho **sem mod** do kill switch (com o mod, `/gabarito pausar|retomar` faz o mesmo e grava `loop.pausa` no diário).
Argumento recebido: `$ARGUMENTS`. Aceite só `pausar` ou `retomar`; qualquer outra coisa (inclusive vazio): responda só com estas linhas e pare.

```
Uso sem o mod:
/gabarito pausar   para o trabalho automático da entrega
/gabarito retomar  continua de onde parou
O painel precisa do mod; sem ele não há o painel.
```

A pausa é o arquivo `.harness/PAUSAR` na raiz do checkout principal (JSON `{autor, motivo, em}`). Com ele, a guarda nega `Agent` a todos e toda
ferramenta a subagent ("pausado"). Uma ferramenta já em curso termina; a pausa vale do próximo despacho em diante.
Na pausa do **orquestrador** (a que ele grava pelo CLI de pausa, autor `orquestrador`) a Sombra ainda roda e lê o brief; na do **dono** nada roda.

**Quem grava o arquivo é o hook deste comando, antes deste texto** (autor `dono`; recusa sessão `-p`): você não escreve nem remove nada. Escrever ou remover
`.harness/PAUSAR` pelo modelo, fora do CLI, cai no anel de integridade da guarda, que responde `ask`; aqui nem é preciso. O que o hook fez está na linha
dele ("Pausado" ou "Retomado"); hook que recusou (`-p`, subagent, ponteiro ilegível) bloqueia o comando e este texto nem chega.

**Não calcule raiz nem use caminho relativo.** O estado vem do CLI, que usa as mesmas funções da guarda e sem argumento só lê:
`node "${CLAUDE_PLUGIN_ROOT}/gates/scripts/pausa.mjs"`. Ele imprime `{pausado, ilegivel, alvo, existentes}` (`alvo`: checkout principal
onde o arquivo vale; `existentes`: raízes onde o arquivo existe) e sai 0, ou 2 fora de repositório ("Fora de repositório: nada alterado", pare). Outro rc,
ou saída que não é esse JSON: "Não sei o estado: nada alterado", e pare. Limite: o CLI parte do cwd, não da raiz da sessão.
**Se `alvo` não é o repositório desta sessão, pare e diga.** Sessão aberta em worktree com `cd` ao principal: a pausa gravada na raiz da sessão não aparece aqui; a guarda
nega e o usuário vê "pausado" na negação.

A reconsulta decide o que você relata: reconsulte o CLI antes de relatar, sempre com o caminho absoluto de `alvo` (o arquivo é `<alvo>/.harness/PAUSAR`). `ilegivel:true`, ou `alvo` nulo com `pausado:false`: "não sei", sem mais nada.
- `pausar`: "Pausado" só com `pausado:true` e `alvo` em `existentes`. `pausado:false`: "não está pausado" (o hook falhou: diga e pare).
- `retomar`: "Retomado" só com `pausado:false`. `pausado:true`: "Continua pausado" e a causa; nada de remover pelo modelo.
  Remover o arquivo **não recomeça nada**: task em voo continua em voo, e o `proxima` pula uma task `implementando`, `corrigindo`
  ou `em_revisao` sem agente (devolve a seguinte, ou `parar nao_conseguiu`). Quem recomeça é a retomada, assim:
  - **Com o mod**, `/gabarito retomar` faz tudo: com 0 agentes vivos reabre cada task em voo (`task.reaberta`, origem `retomada`),
    grava `loop.pausa` e abre o turno do loop sem ninguém digitar. Com agentes vivos não reabre nada: eles terminam e a notificação
    retoma. Diário, plano ou lista de agentes ilegíveis: não reabre e diz a causa.
  - **Sem o mod**, é você quem reabre. Depois de o hook remover o arquivo, com 0 agentes seus vivos, leia o diário
    (`.harness/entregas/<id>/events.*.jsonl`) e chame, para cada task em voo,
    `node "${CLAUDE_PLUGIN_ROOT}/gates/scripts/loop.mjs" reabrir <task>` (grava `task.reaberta`, origem `retomada`); só então
    `loop.mjs proxima --vivos 0 --sessao <id>` (o id do cartão do `SessionStart`) e siga o ciclo da skill `gabarito-loop`. Com agente vivo, **não reabra**: dois implementadores na
    mesma worktree não existem; espere o hand-back. Diário ilegível: não reabra e diga a causa.

## O que só o mod entende (não passa por este comando)

Com o mod, o mesmo `/gabarito` aceita mais: `painel ocultar|mostrar` (menos o PAROU e a pergunta aberta, que ficam), `painel lateral|acima` (onde o painel fica), `painel nomes` (lista os pacotes de nomes da equipe, de fábrica e do repo, com botão por pacote; `painel nomes <pacote>` troca e `painel nomes sortear` volta ao sorteio por sessão), `painel depende` (o "depende de você" mostra até 5 itens, cada um com os próprios botões, e o resto em "mais N itens"; alterna entre esses 5 e todos) e `chat cru|natural` (as linhas de ferramenta do chat em linguagem natural, ou cruas). Sem o mod, nada disto existe.

Local do painel, com o limite da plataforma: Pane (lateral): a plataforma só a põe sozinha com ≥ 144 colunas (ao lado em tela cheia, acima da linha de digitar nas outras); abaixo disso o painel avisa e a Pane abre quando você pede /gabarito painel, em qualquer largura — sempre um só local. O mod nunca troca de local sozinho pela largura; o padrão é `lateral`.

Limites declarados (cada item diz o que foi medido e o que não foi):
- S1c NÃO MEDIDO: `hasSurvey` não teve teste real (0 renders de pesquisa em 19,5 min); a faixa devolve o render padrão quando há pesquisa.
- S2b: o `ToolUse` solo chegou como grupo de 1 em 6/6 medições, mas só a leitura (`Read`) foi medida; outra ferramenta solo pode aparecer crua.
- N11: o contexto do orquestrador no mod depende de `usage.context.percent` (spike S10 a medir); se vier nulo, o painel diz "estimado" ou "?", nunca um número inventado.
- S13 (fim de subagente), medido em 6/6: o `SubagentStop` chega com o agente ainda `running` (a lista diz `completed` ~210 ms depois) e há stops intermediários (agente que só espera trabalho em segundo plano; `SendMessage` retoma um `completed`). O AGORA só encerra um agente pela lista, nunca pelo `SubagentStop` sozinho.
- S14 (segundo plano), fim de tarefa de subagente: a notificação do fim não chegou ao mod em 0/3; o fim só se vê pelo sumiço em `background_tasks` (no orquestrador a notificação chegou em 3/3). Fonte de S12 a S14 (S12 9/9 e S14 no orquestrador confirmadas; o segundo plano já aparece no painel): `.superpowers/sdd/2026-11-11-proxima/t0b-relatorio.md`.
- `onboarding.mjs herdar` é o passo de adoção do `--atualizar`: acha entregas concluídas sem plano, planos no formato anterior e status fora do quadro, e só lê; `--gravar` grava só `fluxo.planosLegados` e `fluxo.status.terminais`; nenhum card é escrito. A herança das regras da 1.x nunca foi feita e está no backlog.
