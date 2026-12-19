# Fila do orquestrador e vagas

Complemento da skill `gabarito-loop`: o que ela remete a esta pasta. O estado é sempre o do diário; o CLI decide, você executa.

## `resolver`

`acao.tipo: resolver` traz `itens[]` e `junto`. Cada item tem `id`, `tipo` (`duvida`, `emenda`, `teto` ou `operacao`), `responsavel`, `tasks`, `texto`, `etapa` e `comando`. A `mensagem` do dono sem aprendizado não vem em `itens[]` (é o `aprender`). Trate cada item pelo `comando` dele e, no mesmo turno, siga `junto` (a ação que o `proxima` teria dado sem a fila); depois de todos, rode `proxima`.

Item com `comando: null` traz `alternativas` e não se escolhe de cabeça:
- Emenda da Sombra com decisão antiga, sem `julgamento`: o item traz a `resposta` dela. Leia-a, rode a alternativa (`emenda julgar <seq> aprovar` ou `rejeitar`) que ela decidiu e, se a `resposta` não decide, leve a dúvida ao dono (`anotar --tipo duvida --categoria regra_negocio`).
- Operação que falhou: a 1ª alternativa repete a operação (ou `fechar <task>`); feito o que cabe, `fila resolver <id> --resultado <o que foi feito>` fecha o item.

Item de `responsavel: dono` não é seu e só sai por resposta do dono. Dúvida e operação do dono não vêm em `itens[]` nem no `lote`: aparecem em `loop.mjs fila listar` e no painel; teto e emenda do dono saem também no `lote`. `esperar` com `motivo: fila` quer dizer isso: rode `fila listar`, leve ao dono e siga o que estiver livre. O registro diz `orquestrador` ou `Sombra`, nunca `dono`.

## `sombra_recusou`

`sombra_recusou`: a Sombra já recusou a liberação desta task e nada mudou depois (nenhum veredito, reabertura nem emenda da task): só um fato novo reabre a pergunta; até lá a task é do dono.

## Liberação do teto: o detalhe

- Motivos de `acao.liberacao` com `oferecer: false`: `libera_teto_desligado`, `abordagens_esgotadas`, `sombra_recusou`, `sombra_falhou` (2 falhas da Sombra na pergunta), `fora_da_regra` (a Sombra não achou a regra na spec) e `orcamento_estourado`. Nesses a task está no `lote` do dono.
- `liberar` recusa, sem gravar nada, com os mesmos seis motivos e mais `sem_progresso_sem_abordagem`, `fora_do_teto`, `hash_invalido` e `sombra_nao_liberou`.
- Sem progresso medido (`exigeAbordagem: true`), só com uma abordagem nova (replanejar, dividir a task ou emenda proposta) que a Sombra escreve em `texto`: acrescente `--abordagem-nova "<1 linha, até 500 caracteres>"`.
- O painel mostra "N decisões da Sombra desde a sua última resposta"; `painel.mjs texto --sombra` as lista com o comando de reverter.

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
