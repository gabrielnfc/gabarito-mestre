# Fila do orquestrador e vagas

Complemento da skill `gabarito-loop`: o que ela remete a esta pasta. O estado é sempre o do diário; o CLI decide, você executa.

## `resolver`

`acao.tipo: resolver` traz `itens[]` e `junto`. Cada item tem `id`, `tipo` (`duvida`, `emenda`, `teto`, `operacao` ou `mensagem`), `responsavel`, `tasks`, `texto`, `etapa` e `comando`. Trate cada item pelo `comando` dele e, no mesmo turno, siga `junto` (a ação que o `proxima` teria dado sem a fila). Item com `comando: null` traz `alternativas`: mostre-as, não escolha.

Item de `responsavel: dono` não é seu: ele aparece no `lote` e só sai por resposta do dono. O registro diz `orquestrador` ou `Sombra`, nunca `dono`.

## `sombra_recusou`

`sombra_recusou`: a Sombra já recusou a liberação desta task e nada mudou depois (nenhum veredito, reabertura nem emenda da task): só um fato novo reabre a pergunta; até lá a task é do dono.
