# Fila do orquestrador e vagas

Complemento da skill `gabarito-loop`: o que ela remete a esta pasta. O estado é sempre o do diário; o CLI decide, você executa.

## Pedidos do dono no começo

Antes do 1º `iniciar` da entrega (o diário ainda sem `task.iniciada`), simule os despachos: leia o `plano.json` e, task a task, o que o agente vai precisar decidir. O que só o dono decide você grava de uma vez, 1 `anotar` por item, e então segue no que não depende dele:

`node "${CLAUDE_PLUGIN_ROOT}/gates/scripts/loop.mjs" anotar --tipo duvida --categoria <categoria> --task <task> --texto "<a pergunta, em 1 linha>" --opcao "<rótulo>" --opcao "<rótulo>" --sessao <id>`

As categorias deste pedido são cinco: `custo`, `credencial`, `producao`, `apagar_dado` e `regra_negocio`. `tecnica` não entra: vai à Sombra. De 2 a 4 `--opcao`, a sua recomendação com "(recomendado)"; cada uma tem até 60 caracteres, contando o " (recomendado)", e nenhuma repete outra (fora disso o CLI recusa com `forma_invalida`). `--texto` e `--opcao` vão entre aspas, e o `--texto` tem até 160 caracteres (acima disso o CLI recusa com `forma_invalida`; sem aspas, com espaço, recusa com `uso`). O comando é o da fila (`fila listar` e o painel mostram os itens). Dúvida que só nasce no meio da entrega segue o `anotar` de sempre, na hora.

O `--task <task>` vai em 1 dúvida por task que depende da resposta: o `proxima` não despacha essa task até o dono responder, e o resto segue, cobrado pelo Stop e pelo relógio. A task tem de estar no plano (senão `task_fora_do_plano`, e nada se grava); a que ainda não está livre fica segurada quando livrar. Sem `--task` nada fica segurado: o `proxima` despacha tudo, e o Stop e o relógio calam até o dono responder. Por isso só fica sem task o que vale para a entrega inteira. Depois de gravar, rode `proxima` de novo e despache só o que ele devolver.

## O `encerrar` segue do dono

Nesta versão quem encerra a entrega é o dono, digitando `/gabarito-mestre:encerrar <ID> <PR>`; a skill `encerrar` não mudou, e você não grava o encerramento. Antes de pedi-lo, confira no diário se já existe `entrega.encerrada` vigente (sem `entrega.reaberta` depois): `painel.mjs estado --entrega <ID>` traz `estado.entregue` preenchido (`{id, versao}`; `null` se não encerrada) e o `proxima` devolve `esperar` com `motivo: entrega_encerrada`.
- Já encerrada: não peça nada. Com `esperar{entrega_encerrada}` não há o que esperar: encerre o turno.
- Não encerrada: com a PR mesclada e nenhuma task aberta, peça numa linha só, com o comando pronto e o que você conferiu: `/gabarito-mestre:encerrar <ID> <PR>`. Sem isso, não peça ainda.

## `resolver`

`acao.tipo: resolver` traz `itens[]` e `junto`. Cada item tem `id`, `tipo` (`duvida`, `emenda`, `teto` ou `operacao`), `responsavel`, `tasks`, `texto`, `etapa` e `comando`. A `mensagem` do dono sem aprendizado não vem em `itens[]` (é o `aprender`). Trate cada item pelo `comando` dele e, no mesmo turno, siga `junto` (a ação que o `proxima` teria dado sem a fila); depois de todos, rode `proxima`.

Item com `comando: null` traz `alternativas` e não se escolhe de cabeça:
- Emenda da Sombra com decisão antiga, sem `julgamento`: o item traz a `resposta` dela. Leia-a, rode a alternativa (`emenda julgar <seq> aprovar` ou `rejeitar`) que ela decidiu e, se a `resposta` não decide, leve a dúvida ao dono (`anotar --tipo duvida --categoria regra_negocio`).
- Operação que falhou: a 1ª alternativa repete a operação (ou `fechar <task>`); feito o que cabe, `fila resolver <id> --resultado <o que foi feito>` fecha o item.

Item de `responsavel: dono` não é seu e só sai por resposta do dono. Dúvida e operação do dono não vêm em `itens[]` nem no `lote`: aparecem em `loop.mjs fila listar` e no painel; teto e emenda do dono saem também no `lote`. `esperar` com `motivo: fila` quer dizer isso: rode `fila listar`, leve ao dono e siga o que estiver livre. O registro diz `orquestrador` ou `Sombra`, nunca `dono`.

## Pergunta ao dono (`AskUserQuestion`)

Com loop ativo (a entrega da branch tem `plano.json`), a guarda só deixa o `AskUserQuestion` passar se o `header` de cada pergunta traz a categoria do dono da D4 (`regra_negocio`, `custo`, `credencial`, `producao`, `apagar_dado`, `fora_da_regra`, `teto_esgotado`, `comando_falhou`, `dona_ilegivel`) ou `sombra:<8 primeiros do hash>` de uma decisão da Sombra com `fora_da_regra`. Sem isso (e com `tecnica`), a guarda nega e devolve o `sombra.mjs perguntar` montado: rode-o, a dúvida é da Sombra. Conversa que o dono abriu passa sem categoria: a janela é desta sessão e vai do prompt humano dele (o hook `prompt-dono.sh` grava a marca, com ou sem o mod) até o fim do turno que ele abriu (o fim do turno medido pelo mod ou o primeiro trabalho do loop depois do prompt, gravado na sessão ou na sessão `loop`, onde o CLI do loop e o `sombra.mjs` gravam); turno do mod ou do `/loop` depois, ou conversa do dono em outra sessão, não abre. O diário ilegível também passa, com aviso. Cada pergunta que passa com motivo grava `pergunta.dono`, `dona_ilegivel` inclusive. Só o `AskUserQuestion` é barrado: pergunta em texto livre não é.

## `sombra_recusou`

`sombra_recusou`: a Sombra já recusou a liberação desta task e nada mudou depois (nenhum veredito, reabertura nem emenda da task): só um fato novo reabre a pergunta; até lá a task é do dono.

Com `sombra.julga_emendas` ligada em `origin/HEAD` e nenhuma proposta aberta da task, a recusa traz a saída: `acao.liberacao.saida` e, em `aviso`, 1 linha `<task>: …` por task recusada, em qualquer ação. É o `emenda propor` com o `--req` e o `--task` da task; aprovada a emenda, a Sombra é perguntada de novo (outro hash) e a task volta sem `/liberar`. A saída vale 1 vez por teto e a recusa nunca libera: a task segue no `lote` do dono até lá. Sem a saída (flag desligada, proposta aberta, 2ª recusa, âncora que o orquestrador já não redige, outro freio), a task é do dono.

## Liberação do teto: o detalhe

- Motivos de `acao.liberacao` com `oferecer: false`: `libera_teto_desligado`, `abordagens_esgotadas`, `sombra_recusou`, `sombra_falhou` (2 falhas da Sombra na pergunta), `fora_da_regra` (a Sombra não achou a regra na spec) e `orcamento_estourado`. Nesses a task está no `lote` do dono.
- `liberar` recusa, sem gravar nada, com os mesmos seis motivos e mais `sem_progresso_sem_abordagem`, `fora_do_teto`, `hash_invalido` e `sombra_nao_liberou`.
- Sem progresso medido (`exigeAbordagem: true`), só com uma abordagem nova (replanejar, dividir a task ou emenda proposta) que a Sombra escreve em `texto`: acrescente `--abordagem-nova "<1 linha, até 500 caracteres>"`.
- Com reprovação em ciclo anterior (a task voltou do teto ou de fora), `acao.liberacao.reprovacoes` e o item de despachar da task liberada trazem o total de reprovações da vida dela; no 1º teto o campo não existe. É só informação: não muda quem libera nem quando.
- O painel mostra "N decisões da Sombra desde a sua última resposta"; `painel.mjs texto --sombra` as lista com o comando de reverter.

## `assumir` e `continuar`: a saída de cada recusa

`continuar` não reabre nada: a task em voo é sua. Ele sai em dois casos, e cada um fecha de um jeito:
- Agente vivo na task (a mesma sessão depois do `/clear`): não toque na worktree dele. Espere o hand-back e feche com o comando do papel: `concluir <task>` para implementador e correção, `veredito <task> APROVADO|REPROVADO <rodada> <blocker> <major>` para revisor (em `em_revisao` o `concluir` é inválido).
- Executor orquestrador (a task é sua): siga o `ponteiro`, termine e rode `concluir <task>`.

Se o CLI recusar com `dono_vivo`, outra sessão a prendeu depois do `proxima`: espere, o `proxima` seguinte diz.

`assumir <task> --sessao <id>` grava você como a dona de uma task em voo cujo evento não traz dona. Cada recusa não grava nada, e `assumir` recusado não volta em laço: o Stop cobra 1 vez. A saída de cada uma:
- `dono_vivo`: a dona está viva; espere, sem tocar na task. Para esperar declarando: `node "${CLAUDE_PLUGIN_ROOT}/gates/scripts/loop.mjs" esperar --motivo coordenacao --ref <task> --ate <HH:MM>` (até 4 h; a recusa traz o comando pronto).
- `dona_ilegivel`: o processo da dona não pôde ser lido, e ele conta como vivo; nenhuma outra sessão a solta. Dois casos:
  - Dona gravada sem processo (`pid` nulo): só ela a tira daí. Volte à sessão dela (`claude --resume <id>`: o id vem na recusa e no item `dona_ilegivel` de `fila listar`, que é do dono), ou peça ao dono. Se a sessão acabou, só o dono a solta, digitando `/gabarito-mestre:liberar <task>` num terminal (nunca em `claude -p`, nunca por você); ele encerra a sessão antiga e os agentes dela.
  - `pid` gravado e a leitura falhou agora: repita o `assumir` depois. `liberar` recusa nesse caso; não o use.
- `sessao_viva_no_checkout`: há outra sessão viva neste checkout; feche a outra sessão e repita.
- `conta_nao_consultavel`: a conta da dona, ou alguma conta conhecida, não deu para consultar (conta fora das conhecidas, lista ilegível); `vaga registrar` a partir da outra conta, para ela ficar consultável, e repita.
- `agentes_sem_resposta`: o `claude agents` de alguma conta passou de 2 s ou saiu com erro; é passageiro: repita o `assumir` depois, sem `vaga registrar`. Se repete sempre, avise o dono: o `claude agents` dessa conta não responde.
- `claude_ausente`: o `claude` não está no PATH deste processo; repetir não resolve. Peça ao dono para pôr o `claude` no PATH de quem roda o loop.

Sem nenhuma dessas saídas, espere a dona ou peça ao dono; a espera se declara com `esperar --motivo coordenacao` (acima). Espera do núcleo: `dono_vivo` (a dona da task está viva); siga outra task livre ou pare o turno.

## Vaga e sessão

Só pelo CLI: `vaga registrar|listar` e `sessao abrir|fechar|recuperar|assumir`. Nunca digite em terminal de outra sessão. Pasta sem confiança (`pasta_sem_confianca`) é do dono: ele abre a pasta uma vez e aceita a confiança, e você repete o `sessao abrir`.

Vaga presa:
- Retomada cujo hook falhou: a dona fica só em leitura. A saída é `sessao fechar` e abrir outra, com outro assunto.
- Sessão parada com task em voo: `claude attach <id>`, termine a task e só então `sessao fechar`.
- Regente morta: `sessao assumir`, depois `sessao fechar`.

## O que saiu da skill

- O `abrir` repetido devolve o mesmo caminho do `TMPDIR`: o revisor usa o mesmo do implementador.
- O `Agent` vai logo depois do `iniciar`, mesmo com hand-back no meio (trate-o depois).
- `reabrir <task>` só recomeça a task (origem `retomada`).
- Com o mod, a retomada (`/gabarito retomar`) já reabre a task em voo.
- O Stop também não cobra despacho enquanto a task espera outra entrega.
- Com dependente que não está fora, a recusa de `adiar` e `cortar` lista os dependentes; task fora sai do PRONTO e não segura o `concluir`.
- Trocou de sessão no mesmo checkout: feche a antiga. O relógio acorda quem iniciou a última task.
- Sem o mod, rode a entrega sob `/loop` dinâmico: o wakeup deve retomar o turno depois do `/clear` (ainda em verificação); sem ele ativo, peça ao dono, em 1 linha, que o inicie.
- `--vivos` conta só agente lançado e não devolvido.
- Sem o plugin, o script é `tools/gabarito-gates/scripts/loop.mjs`.
- Task que o orquestrador faz no lugar do `Agent`: 1 por vez, o painel mostra o desvio e o `registro.md` o lista.
- Anote ao acontecer, antes de seguir o ciclo.
- `esperar{plano_nao_executavel}`: mostre o `aviso` ao dono e pare o turno até a correção (config: a que está no commit, a worktree nasce dele).
- Slots: sem calibração, 1 slot e aviso; mostre o aviso e sugira `node "${CLAUDE_PLUGIN_ROOT}/gates/scripts/capacidade.mjs" --calibrar` (é do dono).
- Sem o mod (ou com o relógio parado), o Stop, o painel e o DEPENDE repetem o aviso do `/loop` até o sinal aparecer.
- `abrir` é idempotente: worktree já aberta volta com `ja_aberta:true`.
- Trava parcial não para o loop: o `lote` vai ao dono e a `acao` segue.
- `lote` igual ao da última mensagem ao dono: não o repita se nada mudou.
- `parar{motivo}`: não reabra o que a regra manda escalar.
- `esperar{contenda_externa}`: ao integrar na outra entrega a task que segura a sua, o `proxima` solta; o `aviso` diz qual entrega segura.
- `parar{contexto_base_alto}`: nada fica gravado.
- Sem o mod faltam só o pouso automático, a medição do orquestrador e o `/gabarito` do mod.
