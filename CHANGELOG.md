# Changelog

Formato: [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/). Versionamento: [SemVer](https://semver.org/lang/pt-BR/).
Usuários do plugin só recebem atualização quando `version` muda.

## [2.9.1] — 2026-12-30

Duas entregas no mesmo clone (GM-37): cada task abre a worktree dela numa pasta com o nome da entrega, o `abrir` e o `integrar` funcionam numa sessão que está em outro checkout, o `registro` deixa de commitar na branch de outra entrega, e um gate deixa de tirar a marca de outro. O relato do gate passa a trazer a mensagem do teste que caiu. Fecha as #78, #108 e #112; o que a [2.9.0] deixou para esta versão e não entrou está em "Adiado", cada item com o destino.

### Muda

- **A worktree da task fica na pasta da entrega** (REQ-PAR-1, #108): o `abrir` cria a worktree em `.harness/worktrees/<entrega>/<task>`. Duas entregas no mesmo clone podem ter a mesma task (`T1`) abertas ao mesmo tempo, cada uma na sua pasta, e uma entrega parada com a `T0` aberta não impede a `T0` da outra. A worktree aberta antes da atualização, no caminho antigo (`.harness/worktrees/<task>`), segue valendo: o `abrir` repetido responde `ja_aberta` e `concluir`, `veredito`, `integrar` e `fechar` a acham. O `proxima` aponta a pasta onde a worktree está. Testes: `issue-108-na-branch` e `issue-108-em-head-solto` (`loop-caminho-entrega.test.mjs`), `worktree-antiga-fecha-e-integra` e `continuar-aponta-onde-esta-nova`.
- **O `abrir` recusa nome que colide, com `worktree_existe`**: a entrega que só difere na caixa de outra (`gm-1` ao lado de `GM-1`), a task que só difere na caixa dentro da pasta da entrega, a pasta da entrega que é uma worktree antiga de task com o mesmo nome (a recusa diz qual fechar) e a pasta da entrega que é arquivo ou link. Nada é criado numa recusa. Deixam de barrar o `abrir`: a pasta solta em `.harness/worktrees/<task>` e o registro de worktree cuja pasta já foi apagada à mão. A pasta da entrega que fica vazia, depois de um `abrir` que falha ou do `fechar` da última task, é tirada. Testes: `abrir-recusa-colisao-caixa-da-entrega`, `abrir-recusa-colisao-caixa-da-task`, `abrir-recusa-colisao-worktree-com-nome-da-entrega`, `abrir-recusa-colisao-arquivo`, `abrir-recusa-colisao-link`, `abrir-nao-recusa-registro-podre-com-nome-da-entrega`, `abrir-nao-recusa-registro-podre-da-task`, `abrir-nao-recusa-sobra` e `abrir-nao-deixa-pasta-vazia-no-desfazer` (`loop-caminho-entrega.test.mjs`).
- **Entrega em outro checkout** (REQ-PAR-1, #78, #112): o `abrir`, o `integrar` e os comandos que leem o plano, a config e as mutações usam o checkout da entrega, não o principal. Com a entrega A no checkout principal e a B em outro checkout, com o plano só nele, as duas abrem, integram e registram, e cada commit entra só na branch da sua entrega. Numa sessão com a pasta de trabalho no outro checkout, o `abrir` e o `integrar` passam lá, sem mudar HEAD, árvore nem índice do principal. Entrega sem checkout próprio, ou com 2, segue recusada: o `abrir` responde `base_fora_da_entrega` e o `integrar`, `base_divergente`, com o comando ou a lista; com o git sem resposta, o `abrir` responde `git_indisponivel`, com a causa, e não cria nada. Testes: `issue-78`, `issue-112`, `le-tudo-do-checkout-da-entrega`, `mutacoes-fora-do-escopo`, `sem-checkout-le-e-nao-abre` e `git-sem-resposta` (`loop-base-entrega.test.mjs`).
- **De qual `plano.json` cada comando lê** (REQ-PAR-1). Aqui, "raiz" é o checkout principal do clone, e "checkout da entrega" é o que está numa branch dela. A regra vale para os comandos do `loop.mjs`, o `decidir` e o `devolver` do `entrega.mjs`, a Sombra, o estado e a medição da entrega no painel, o fechamento da vaga, as pendências de aprendizado no doctor, o Stop, o relógio, o `/responder` e o `/aprovar`, nesta ordem:
  1. O principal está na branch da entrega, ou nenhum checkout está: vale o plano da raiz, mesmo que outro checkout tenha um mais novo, e o comando não avisa da diferença.
  2. A entrega está em 2 ou mais outros checkouts: vale o da raiz, com um aviso que lista os checkouts.
  3. A entrega está em um só outro checkout: se só um dos dois lugares tem plano, vale ele; se os dois têm e são diferentes, vale o de commit mais recente. Com a mesma data, ou se um deles não tem commit, vale o da raiz, com aviso.
  4. O git não responde (nos hooks, que têm prazo: não responde a tempo), ou um dos dois planos existe e não abre: vale o da raiz, com aviso. O plano que abre mas não é JSON válido não entra aqui: a data decide, e o comando recusa se o escolhido for ele.

  A vaga segue a mesma regra, menos em 2 casos, em que recusa fechar (`diario_ilegivel`) em vez de usar o plano da raiz: o git não lista as worktrees (dá erro ou passa de 1 s), ou um dos dois planos não abre. Se o que falha é a leitura do `origin/HEAD`, a do config dele ou a data de commit dos dois planos, ela usa o plano da raiz: sem task em voo, fecha, com o aviso; recusa se a raiz não tem o plano e o diário tem eventos, ou se o diário cita task que o plano da raiz não tem. A leitura do `origin/HEAD` e a do config não têm prazo: com o git parado ali, a vaga espera.

  O `abrir`, a conferência do escopo e o gate usam o mesmo plano. Quando a data decide, os comandos do `loop.mjs` dizem em `aviso` qual leram; o `decidir`, a Sombra e o Stop não dizem. Com o plano válido, o estado do painel não mostra nenhum desses avisos; o `/responder` e o `/aprovar` só mostram o do git que não respondeu.

  Não seguem a regra:
  - o `executar` do `entrega.mjs`, que roda o deploy: lê sempre o da raiz, também quando só o outro checkout tem plano, e não avisa (ver "Limites declarados");
  - o `/encerrar` e a guarda: usam o da raiz sempre que ele existe, sem comparar datas; sem ele, o do outro checkout da entrega, se for um só;
  - a visão de projeto do painel, que lista todas as entregas: usa o de commit mais recente entre todos os checkouts do clone, de qualquer branch, também com o principal na branch da entrega; com a mesma data, ou se um deles não tem commit, usa o do checkout da sessão;
  - o mod e o texto "N de M tasks integradas" do painel: só o da raiz; o `onboarding.mjs herdar --tasks`: o do checkout em que roda (ver "Limites declarados");
  - o Stop e o relógio de uma sessão com a pasta numa worktree de task: o da própria worktree (ver "Limites declarados").

  Testes: `plano-mais-recente` (`loop-base-entrega.test.mjs`), `principal-ganha-o-plano` (`leitores-sessao-checkout.test.mjs`) e `decidir-dois-secundarios-le-a-raiz-com-aviso` (`leitores-plano-checkout.test.mjs`).
- **O `registro` não commita na branch de outra entrega** (REQ-PAR-1): grava e commita no checkout da entrega, e o texto traz os eventos dela. Sem checkout próprio, e com o principal numa branch que não é de entrega (a `main`, por exemplo), commita nela, com aviso. Com o principal na branch de outra entrega ou em HEAD solto, e sem checkout próprio da entrega, o arquivo é gravado e não commitado, e o comando responde `registro_nao_commitado`, com a branch e o que fazer. Se o `registro.md` já está commitado na branch da entrega ou rastreado no principal, responde `registro_nao_gravado` e não grava: ponha a branch da entrega num checkout e repita. Com o git sem resposta, também `registro_nao_gravado`, com a causa. Antes de gravar, o comando confere que a pasta é a raiz do checkout e que a branch é a da entrega. Testes: `registro-de-b-commita-em-b`, `registro-traz-os-eventos-de-b`, `registro-sem-checkout-igual`, `registro-nao-commita-em-outra-entrega`, `registro-ja-commitado-em-b`, `registro-git-sem-resposta` e `registro-prova-o-checkout` (`registro-base-entrega.test.mjs`).
- **Os leitores acham o plano no checkout da entrega** (REQ-PAR-1): o `entrega.mjs decidir` (que confere também o `registro.md` commitado no checkout), a Sombra, o `encerrar` do dono, a medição do painel e a vaga leem o plano do checkout da entrega; o diário segue na raiz principal. Só sem o plano da entrega na raiz o `encerrar` procura o checkout dela, dentro de 1 prazo para o comando inteiro, e o que não cabe nele segue como na 2.9.0, com a causa no aviso. Com o plano na raiz ele decide como na 2.9.0, salvo quando a base foi reescrita depois do merge (ver "Para quem já usa"). Testes: `decidir-le-plano-e-registro-do-checkout`, `sombra-le-plano-do-checkout`, `encerrar-2c-a-raiz-vale` e `encerrar-orcamento-do-plano` (`leitores-plano-checkout.test.mjs`).
- **O Stop, o relógio, a guarda e o cartão acham o plano numa sessão em outro checkout** (REQ-PAR-1): com o plano só no outro checkout, o Stop e o relógio falam da task de lá e dizem a mesma ação que o `proxima`, em vez de ficarem mudos. A entrega com PR da spec mesclado e task aberta no plano de lá deixa de ser dada por publicada, e a entrega encerrada só no diário da raiz principal não conta como em andamento. Testes: `relogio-e-stop-acham-o-plano`, `stop-diz-a-mesma-acao-do-proxima`, `guarda-nao-da-b-por-publicada` e `entrega-encerrada-na-raiz-nao-conta-como-em-andamento` (`leitores-sessao-checkout.test.mjs`).
- **Aviso do plano aberto em outro checkout**: se o plano que o Stop e o relógio leram está fechado e outro checkout da entrega tem plano com task aberta, os dois avisam onde ele está, em que branch, por que conta e o que fazer, e a entrega não é dada por publicada. Cada aviso só fala; não conta para o `sem_progresso`, não grava evento e nenhuma pergunta a mais vai ao git. Teste: `stop-e-relogio-dizem-o-plano-aberto-em-outro-checkout` (`leitores-sessao-checkout.test.mjs`).
- **A guarda, o doctor, o banco e o Stop conhecem a pasta nova** (REQ-PAR-1): a guarda isenta a worktree de `.harness/worktrees/<entrega>/<task>` como isentava a antiga, também numa sessão em outro checkout; o banco da worktree viva no caminho novo não sai como órfão, e a task de mesmo nome de outra entrega não o protege; o doctor confere a worktree nova e cita a pasta dela; o Stop cita a pasta onde a worktree está. Testes: `isencao-um-nivel-a-mais` e `ancora-no-secundario` (`guarda-worktree-entrega.test.mjs`), `bancos-vivos-caminho-novo`, `doctor-caminho-novo` e `stop-cita-a-pasta-que-existe` (`leitores-caminho-entrega.test.mjs`).
- **Um gate não tira a marca do outro** (REQ-GAT-1): quem vai tirar a marca de um gate morto toma antes uma trava, e só o dono da trava confere e apaga. Dois gates que chegam à mesma marca morta: um mede e o outro recusa com `recurso_em_uso` (rc 3), e a marca de quem mediu não muda. A trava de quem morreu não segura o gate seguinte. O relato do gate não diz "restaurado e conferido" quando a retirada estava em uso. O `recurso limpar` com a trava de outro gate vivo recusa e não grava `recurso.limpo`. Testes: `corrida-pausa-antes-de-apagar`, `corrida-dois-seguram-juntos`, `corrida-tres-processos`, `morte-com-a-trava`, `gate-retirada-em-uso-nao-diz-restaurado` e `limpar-em-uso-nao-grava` (`restauro-marca-atomica.test.mjs`).
- **O relato do gate traz a mensagem do teste que caiu** (REQ-GAT-6): abaixo da linha `FALHA`, até 8 falhas, cada uma com a mensagem e o arquivo e a linha do teste, com até 30 linhas e 2 KB; uma linha diz quantas ficaram de fora. A saída sem resumo de falhas traz as últimas 40 linhas, no lugar das 6 de antes. O resultado do gate, o código de saída e a linha `FALHA` não mudam, e nada é repetido. Testes: `gate-vermelho-traz-a-mensagem`, `gate-vermelho-corta-no-teto` e `gate-sem-resumo-traz-40-linhas` (`gate-falha-mensagem.test.mjs`).
- **Checagem rápida** (REQ-GAT-5): o comando que sai a tempo não é dado como lento por causa de um processo filho que segura a saída (com rc 0 passa, com rc diferente de 0 é vermelho com o rc, morto por sinal é vermelho com o sinal), e o comando que passa do teto segue lento. Os ouvintes de Ctrl-C e de término passam a ser registrados antes de o comando partir, de modo que um sinal logo depois da partida mata o grupo do comando. Testes: `rapido-que-saiu-a-tempo-nao-e-lento`, `rapido-que-estourou-segue-lento` e `rapido-sinal-logo-depois-do-spawn` (`concluir-rapidos.test.mjs`).
- **`/responder` e `/aprovar` com git lento** (REQ-PAR-1): a procura do plano em outro checkout tem 1 segundo no total por comando, não por chamada ao git. O aviso de que o tempo acabou, ou de que o git falhou, diz o que conferir. Teste: `hooks-do-dono-no-prazo` (`loop-base-entrega.test.mjs`).
- **Dois avisos que faltavam**: com o git parado e loop ativo, o Stop deixa de sair mudo e diz a causa, sem bloquear (em 2 casos ele ainda sai mudo: ver "Limites declarados"); e um comando do loop rodado de uma pasta apagada (a worktree que o `integrar` acabou de fechar) diz que a pasta não existe, em vez de mandar rodar um comando que não existe. Testes: `stop-git-parado-diz-a-causa` (`leitores-caminho-entrega.test.mjs`) e `cwd-apagado-diz-a-pasta` (`loop-dois-caminhos.test.mjs`).
- **A Sombra do teto lê a worktree da entrega**: a pergunta de liberação lê achados e progresso na worktree do `abrir` real, e a liberação aceita o hash. Com só a worktree antiga de outra entrega, as rodadas saem ilegíveis com a causa e nada da outra entra no brief. Teste: `sombra-libera-no-caminho-novo` (`sombra-cli.test.mjs`).
- **Fumaça da versão**: `fumaca-gm37-duas-entregas` roda, com as duas entregas no mesmo clone, abrir, integrar, registrar, decidir e encerrar, e confere que cada commit, também o do registro, entrou só na branch da sua entrega, também com a pasta de trabalho no outro checkout. `fumaca-gm37-worktree-antiga` conclui, integra e fecha a worktree aberta no caminho antigo. `fumaca-gm37-dois-gates-uma-marca` roda 2 gates reais sobre a mesma marca morta. `volta-2-9-0` roda o `loop.mjs` da tag da 2.9.0 sobre o mesmo clone. Testes: `fumaca-gm37-duas-entregas`, `fumaca-gm37-worktree-antiga`, `fumaca-gm37-dois-gates-uma-marca` e `volta-2-9-0` (`fumaca-gm37.test.mjs`).
- **Testes da suíte que caíam por espera curta**: `regente-ps-lento-renova`, `encerrar-comum-o-primeiro-da-pr` e a releitura do `ps` em `gate-restauro.test.mjs` passam a injetar o `ps`, o `gh` e o `git` de mentira, em vez de depender do tempo da máquina. É só teste; o produto não muda.
- **Medições da entrega**: `docs/aprendizados/gm37-medicoes/` traz a corrida da marca (`corrida-marca.md`), as worktrees de mesmo nome (`m5-worktrees.md`), quem lê o plano (`m7-leitores-do-plano.md`) e as quedas por carga (`m8-quedas-sob-carga.md`).

### Para quem já usa

- **A worktree nova fica em `.harness/worktrees/<entrega>/<task>`.** Rotina ou script próprio que monta `.harness/worktrees/<task>` passa a procurar nos dois lugares, ou a ler o campo `worktree` que o `abrir` devolve. As worktrees abertas antes da atualização ficam onde estão e seguem até o `fechar`.
- **A pasta solta em `.harness/worktrees/<task>` não barra mais o `abrir`.** Quem a mantém para guardar algo pode continuar, e o `abrir` não toca nela.
- **O `abrir` passa a recusar `worktree_existe`** quando a pasta da entrega é uma worktree antiga de task com o mesmo nome, e quando o nome só difere na caixa. A recusa diz o caminho que colide e, no 1º caso, qual worktree fechar.
- **Com planos diferentes em dois lugares, o plano lido pode mudar.** Na 2.9.0 os comandos do loop liam sempre o da raiz; o Stop, o relógio e a pergunta da guarda "esta entrega já foi publicada?" liam o do checkout da sessão. A regra de agora está em "Muda", item "De qual `plano.json` cada comando lê".
- **O `/encerrar` recusa em 2 situações novas, só quando a base foi reescrita depois do merge** (o commit do merge da PR não está mais nela). Vale para entrega sem diário e para 2 ou mais entregas no mesmo comando, se o `plano.json` da entrega não chegou à base pela PR. A prova ali é um arquivo do plano que nenhum outro plano cita, e agora contam também os planos das entregas que só existem em outros checkouts. A 2.9.0 encerrava; a 2.9.1 responde `pr_sem_a_entrega` e nada é gravado:
  1. há uma sobra em `.git/worktrees`: uma pasta sem o arquivo `gitdir` ou um arquivo solto, como o `.DS_Store` do macOS. Rode `git worktree prune`, que a apaga, e repita o comando;
  2. o plano de uma entrega de outro checkout cita o mesmo arquivo, ou não se lê. A recusa diz o arquivo ou a entrega. Conserte o plano que não se lê; se os dois citam o mesmo arquivo, o comando só passa quando aquele checkout for retirado (`git worktree remove`).

  Teste: `encerrar-base-reescrita-recusa-e-a-saida` (`skills-shell.test.mjs`).
- **O `registro` não commita na branch de outra entrega nem em HEAD solto.** Quem rodava o `registro` com o principal na branch de outra entrega recebe `registro_nao_commitado` ou `registro_nao_gravado`, com o que fazer, em vez de um commit na branch errada.
- **O Stop e o relógio de uma sessão em outro checkout passam a falar** da entrega que antes davam por sem plano: quem lê a saída em script deixa de ver o silêncio ali.
- **Atualize o plugin em todos os escopos em que ele está instalado**, e feche ou integre as tasks abertas antes de voltar de versão (ver "Volta").

### Volta

A 2.9.0 lê o diário da 2.9.1: nenhum tipo e nenhum campo novo entra nele. O que a 2.9.0 faz com o clone da 2.9.1, medido por `volta-2-9-0` (`fumaca-gm37.test.mjs`, só no clone local: ver "Limites declarados"):

- não derruba nada, mas não acha a worktree nova: `concluir` e `fechar` respondem `worktree_ausente` e mandam rodar `abrir T1`, e o `abrir T1` responde `branch_existe`; o conselho não tem saída na 2.9.0;
- lista o banco da worktree nova como órfão;
- com o plano da entrega só no outro checkout, o `proxima`, o `abrir`, o `concluir` e o `registro` respondem `plano_ausente`, e o Stop de lá manda despachar de novo a task que já está em voo. O `base_fora_da_entrega` no `abrir` e o `registro` commitado na branch de outra entrega só voltam com o plano também na raiz principal;
- abre a worktree no caminho antigo, e a task de mesmo nome de outra entrega recusa com `worktree_existe`;
- com a marca morta e a trava de um gate vivo ao lado, mede sem olhar a trava e deixa o arquivo dela como estava.

Antes de voltar, integre ou feche as tasks abertas: a 2.9.0 não acha a worktree nova, e o conselho dela termina em `branch_existe`. Na 2.9.1 o `concluir`, o `veredito`, o `integrar` e o `fechar` acham a worktree nova: `nova-a-mao-conclui-e-fecha` e `nova-a-mao-veredito-e-integra` (`loop-dois-caminhos.test.mjs`).

### Limites declarados

- **O `executar` do `entrega.mjs` lê o plano e o `registro.md` da raiz; o `decidir`, os do checkout da entrega.** É um limite conhecido desta versão: quando os dois lugares diferem, os dois comandos podem discordar, e o `executar` não avisa. Medido pelos comandos reais, com deploy de mentira:
  1. a raiz tem um plano velho, já fechado (tasks integradas, aprendizado respondido, homologação verde), e o plano mais novo, no checkout da entrega, ganhou uma task ainda aberta: o `decidir` recusa com `entrega_incompleta`, e o `executar` responde ok e roda o deploy e o smoke. Se o aprendizado do plano velho ainda não foi respondido, o `executar` também recusa. Na 2.9.0 os dois liam a raiz, e os dois subiam;
  2. só o checkout da entrega tem plano: o `decidir` diz `subir`, e o `executar` recusa com `plano_ausente`, diz em que checkout a entrega está e não roda nada. Copiar só o `plano.json` para a raiz não basta: o `executar` passa a recusar com `registro_nao_commitado`, e o `registro` que a mensagem manda rodar commita no checkout da entrega, não na raiz.

  O `executar` também não confere em que branch a raiz está: roda o deploy e o smoke com o código que estiver ali, sem aviso. Medido com a entrega A no checkout principal, na branch dela e com código pela metade, e a B em outro checkout: na cena 1, o `executar` da B sobe com o código da A (na 2.9.0 também); na cena 2, ele recusa, mas passa a subir com o código da A se a branch da B entra na da A. Mudança sem commit em arquivo rastreado, na raiz, ele recusa com `checkout_sujo`; arquivo não rastreado, HEAD solto e branch de outra entrega não o fazem recusar.

  Antes de rodar o `executar`, nesta ordem:
  1. ponha a raiz na branch da base (a `main`, por exemplo), atualizada com o remoto e sem mudança pendente;
  2. na raiz, faça o merge da branch da entrega, para que o `plano.json` e o `registro.md` cheguem juntos;
  3. rode o `decidir`;
  4. só se ele disser `subir`, rode o `executar`, com a raiz ainda na branch da base.

  Medido passo a passo, com a raiz começando na branch da A: na cena 1 o `decidir` recusa com `entrega_incompleta`, e o `executar`, se rodado, também; na cena 2 o `decidir` diz `subir`, e o `executar` sobe sem o código da A. Testes do que o `executar` lê: `executar-2a-recusa-antes-de-rodar` e `executar-2b-e-2c-leem-o-registro-na-raiz` (`leitores-plano-checkout.test.mjs`). Destino: 2.9.2.
- O Stop de uma sessão com a pasta numa worktree de task (branch `wt/…`), sem a variável `CLAUDE_PROJECT_DIR`, lê o plano e o diário da própria worktree, não os da entrega: com o plano commitado na branch, manda despachar a task que já está em voo; com o plano só na raiz, sai mudo. Com `CLAUDE_PROJECT_DIR` no checkout da entrega, manda a task certa. Medido, e igual na 2.9.0. O relógio usa a mesma leitura a partir da pasta em que roda: só lido no código.
- A trava da marca só protege a retirada da marca: o restauro do gate lento ainda pode rodar enquanto outro gate mede (a trava do recurso inteiro é da 2.10.0). Medido na função: com a trava de outro gate vivo, ou com ela ilegível, o comando de restauro roda e só depois o gate recusa com `recurso_em_uso`; nesse caso a mensagem diz "não foi restaurado nem medido", e a parte do restauro é falsa. O efeito do restauro sobre a medição do outro gate, não medido. O arquivo da trava fica na pasta de estado depois de uma queda, e o gate seguinte segue (`morte-com-a-trava`); ninguém o varre nesta versão.
- A corrida da marca foi medida e consertada no macOS. No Linux a causa não está excluída: se o `ps` der um gate vivo como morto, a marca dele pode ser tirada. Os testes da marca passam no CI do Linux, mas esse caso do `ps` não foi medido lá.
- O teste que interrompe a checagem rápida com um sinal (`concluir-rapidos.test.mjs`) caiu em 5 execuções do CI do Linux em 28 e 29/12, porque o comando seguia vivo depois do sinal (4 com SIGINT, 1 com SIGTERM). O conserto foi medido no macOS. Nas 8 execuções do CI que já o traziam, até 30/12, o teste não caiu; é pouco para dar a causa por fechada no Linux.
- A worktree antiga em HEAD solto é dada a qualquer entrega que pergunte pela mesma task, porque nada nela diz de quem é; e a da própria entrega fica sem dono se a branch foi apagada. Teste da 1ª parte: `antiga-de-head-solto-e-achada` (`base-entrega.test.mjs`). A 2ª parte, não medida.
- O `abrir` morto entre criar a worktree e gravar a base pede fechar e apagar a branch à mão, como antes. Não medido.
- No caminho dos achados do revisor, a worktree antiga de task com id de forma de entrega (`GM-2`) corta o caminho `GM-2/src/a.ts` e `GM-2/test/a.ts` para o mesmo `a.ts`, e o progresso do review dá "o achado reapareceu" para achados de arquivos diferentes. Medido no produto; só vale para task antiga com esse id.
- O painel mostra "integrando T5" para um comando `gate-task` rodado de dentro de `.harness/worktrees/GM-2/T5`, e conta isso como atividade no aviso "parado há N min". Medido no produto.
- A 2.8.5 não foi medida: a volta de 2 versões não tem prova.
- A guarda e o `/encerrar` leem o plano da raiz mesmo que o do outro checkout seja mais novo (estão entre os que não seguem a regra, em "Muda"). Só para responder "esta entrega já foi publicada?" a guarda olha o plano de todos os checkouts, e basta task aberta em um deles para a resposta ser não: um plano velho em outro checkout, com task que saiu do plano, mantém a entrega como não publicada até ser encerrada. Testes: `encerrar-2c-a-raiz-vale` (`leitores-plano-checkout.test.mjs`) e `guarda-nao-da-b-por-publicada` (`leitores-sessao-checkout.test.mjs`).
- O Stop ainda sai mudo em 2 casos de git parado: se só o `git rev-parse` ou só o `git for-each-ref` não responde, ele passa dos 5 s do hook e é cortado sem dizer nada. Medido, e igual na 2.9.0.
- Se o git não responde ao listar as worktrees, o `/liberar`, o `/emenda`, o `/cortar`, o `/adiar` e o `/reabrir` levam 5 s a mais que na 2.9.0: medido, 5,3 s contra 0,3 s, num hook de 10 s. Se o git responde com erro, não há demora: medido no `/liberar` e no `/reabrir`.
- Com o diário da raiz com a cadeia de hash quebrada, o Stop e o relógio ficam calados mesmo com outro plano aberto (o `proxima` recusa com `diario_ilegivel`). O relógio fica mudo em `esperar` e numa entrega sem dona, com o Stop falando. A entrega devolvida ao dono volta a acordar a sessão quando outro plano conta. Não medido.
- Nos hooks `/responder` e `/aprovar`, o limite de 1 s vale para a procura do plano; o config de `origin` é lido sem prazo. Se for lento já na 1ª leitura, a procura nem começa e vale a raiz, com aviso; se for rápido na 1ª e lento depois, o comando passa do orçamento. Medido durante o desenvolvimento, com atraso posto em cada chamada ao git: o `/aprovar` com 6 entregas e 0,8 s por git ficou em 9 a 10 s, como na 2.9.0, e o `/responder` que recusa, com 0,8 s em todo git e config em `origin`, em 9,9 a 11,5 s contra 9,1 s (prazo do hook: 10 s). Nem todas essas medidas foram repetidas na versão final. Destino: 2.9.2 (ler o config 1 vez, com prazo).
- O `for-each-ref` e o `show` do config, na procura do `encerrar`, não têm prazo: com o git travado ali, o hook morre em 10 s, como na 2.9.0 quando a prova roda. Não medido.
- O `mutacoes`, rodado de dentro de uma worktree antiga em HEAD solto, com `--entrega` de outra entrega, grava na entrega pedida: a antiga sem branch de task não diz de quem é. Teste que mostra a regra: `mutacoes-antiga-sem-branch-de-task-passa` (`loop-dois-caminhos.test.mjs`).
- Um `.git` que é link simbólico direto para `.git/worktrees/<registro>`, montado à mão, é lido pelo Stop como outra pasta que não a raiz. Medido só na função, não no Stop real.
- O `registro` tem 3 limites, medidos: (1) ele confere a branch do checkout logo antes de gravar; se ela mudar entre essa conferência e o commit, o commit sai na branch nova, que pode ser a de outra entrega, sem aviso; (2) branch com o id da entrega em minúsculas (`enabler/gm-1-a`) não é vista como branch de entrega: com o principal nela, o registro de uma entrega sem checkout próprio é commitado ali, com aviso (a 2.9.0 também commitava, sem aviso); (3) ele lê o diário da raiz: se o diário da entrega só existe no outro checkout, o registro sai todo em "nenhum", sem aviso.
- O mod não acompanha a entrega cujo plano só existe em outro checkout. A parte dele que procura o plano (a ponte) responde que não há entrega ali: isso foi medido. Por isso o `loopAtivo` dá o loop por inexistente, e o mod não faz o pouso nem reabre task: isso foi lido no código. O `guarda.heartbeat` e o marcador do cartão de início ficam no checkout da sessão, e o doctor diz "mod não carregado" ali, porque a medição de custo que prova o mod está no diário da raiz: medido. O texto "N de M tasks integradas" do painel some sem plano na raiz, e o `herdarTasks`, rodado de dentro de outro checkout, lê e grava nele: só lido no código. As medidas estão em `docs/aprendizados/gm37-medicoes/m7-leitores-do-plano.md` e são de antes das mudanças desta versão; a ponte, o mod, aquele texto do painel, o `herdarTasks` e a prova do mod no doctor não mudaram depois delas, e o cartão, que mudou, segue gravando os dois ali: `heartbeat-fica-na-arvore-da-sessao` (`leitores-sessao-checkout.test.mjs`). As medidas da ponte e do doctor não foram feitas no Linux.
- Não medidos nesta versão: a spec que a fila do orquestrador confere é lida da raiz, pelo Stop e pelo painel; o `abrir` e o `integrar` com gitdir relativo ou formato reftable num outro checkout.
- A `volta-2-9-0` precisa da tag `gabarito-mestre--v2.9.0` no clone: o job `gates` do CI faz checkout sem tags, então lá ela sai `skip`.
- A fumaça roda os scripts do CLI e os hooks, no macOS e no CI do Linux; o `claude`, o mod e o `gh` real ficam de fora. Na sessão real da #112 (1 task de ponta a ponta com a sessão em outro checkout, medida no commit `0838c2f7`, antes do último ajuste de prazo do `/responder` e do `/aprovar`) o `abrir` e o `integrar` passaram, e o principal ficou igual em HEAD, árvore, índice e refs. O commit do `registro` não foi medido nela, porque o repositório de exemplo ignora `.harness`; a fumaça o cobre sem modelo.

### Issues que fecham

- #78: o `abrir`, o `integrar` e o `registro` de uma entrega em outro checkout usam o checkout dela, com o teste que reproduz o relato: `issue-78` (`loop-base-entrega.test.mjs`).
- #108: a task de mesmo nome em duas entregas abre, cada uma na sua pasta, com o teste que reproduz o relato: `issue-108-na-branch` (`loop-caminho-entrega.test.mjs`).
- #112: uma sessão com a pasta de trabalho em outro checkout abre e integra lá, com o teste que reproduz o relato: `issue-112` (`loop-base-entrega.test.mjs`), e a sessão real, sem a prova do commit do `registro` (ver "Limites declarados").

### Parcial

Nenhuma issue entra só em parte nesta versão.

### Adiado

Nada disso é dado como entregue; cada item tem o destino que a medição desta versão deixou.

- Para a 2.9.2: `REQ-PLN-1` (#93, #104, #115) e o resto da #154; `REQ-PLN-2` (#109); `REQ-GRD-2` (#111); o plano largo (#137); a ação `replanejar` (#135); a guarda que julga MCP só pelo nome e deixa o `WebFetch` passar sem conferência (#209).
- Para a 2.9.2: o agente retomado (`REQ-DNO-3`, #103). A medição que faltava foi feita: o agente retomado por mensagem volta a aparecer como em execução na lista de agentes do mod? Voltou, nas 2 retomadas observadas (2 de 2). O diário não registra a mensagem em si, só que o mesmo agente voltou a rodar sem novo despacho; a causa vem do pedido, não do diário. A #103 segue aberta.
- Sem versão marcada: rodar no `concluir` as mutações prescritas no plano (#136, item 2). A medição perguntou quantas reprovações na 1ª rodada do review isso teria evitado, e a resposta não sustenta a mudança: das 213 reprovações de 1ª rodada nos diários, só 30 têm relatório legível, e nenhuma delas teria sido evitada pelas mutações prescritas (0 de 30; 4 de 55 achados BLOCKER ou MAJOR). O critério era 15 %. As 183 sem relatório legível ficam sem resposta: a medição não as cobre.
- Para a 2.9.2, com 30 vereditos com categoria no diário (senão 2.10.0): a lista de ataque no brief (#136, item 3).
- Para a 2.9.2, depois do estudo pedido pelo dono: o freio de custo que manda a task ao dono (#132; estava na 2.10.0) e as outras paradas que só esperam um "sim".
- Para a 2.9.2, com a entrada do Stop capturada: o Stop que grava `sem_progresso` com o integrar vivo e a espera `suite_longa` declarada.
- Para a 2.10.0, com o `REQ-PAR-2`: o restauro do gate lento rodando enquanto outro gate mede. Para a 2.9.2: o `veredito-entrega` rodado na worktree de uma task grava o sha dela.
- Sem versão marcada: a regra do teste alheio (integrar com o gate vermelho por teste que passa isolado). A medição que ela pedia, nos relatos dos gates já gravados, não foi feita nesta versão; só a mensagem do teste que caiu entrou (`REQ-GAT-6`), para se medir depois. Duas medições que a [2.9.0] deixou pendentes também não foram feitas aqui: quanto do tempo parado vem de falta de coordenação entre sessões, e a prova do relógio depois da cota, em sessão real.
- Para a 2.10.0, como na [2.9.0]: o `encerrar` pelo orquestrador (#99, #191), o `REQ-AMB-1` (#90, #100, #107), aprovar spec por delegação, o orçamento pela Sombra (#132) e o resto da lista da [2.9.0].
- Os MINOR dos reviews desta versão que não entram aqui estão em `docs/backlog.md`.

## [2.9.0] — 2026-12-28

Autonomia e fluxo (GM-28): a conversa sem loop ganha o aviso de pouso (desligado até o dono ligar), o `proxima` deixa de mandar trabalhar numa entrega já encerrada, o git parado diz a causa, o `concluir` pode rodar uma checagem rápida antes do review, o `veredito` aceita a categoria do achado, o review da entrega ganha comando próprio e o diário ganha o comando `metricas`. Fecha a #116; as parciais estão em "Parcial" e o que ficou para depois, em "Adiado".

### Muda

- **Aviso de pouso na conversa sem loop** (REQ-POU-4, #189): com `contexto.pouso_sem_entrega` ligada, a conversa sem loop (sem entrega, ou entrega ainda sem `plano.json`) recebe 1 aviso quando o contexto chega ao limite do pouso, sem agente vivo e com o turno encerrado, em repositório com onboarding (sem onboarding o mod se cala, sem dizer nada). O aviso diz o motivo e o comando `/clear`, para o dono digitar, e pede que guarde antes o que precisar continuar, porque a conversa se perde. Só avisa onde o dono pode digitar: sessão interativa ou app desktop; em `claude -p` o mod se cala. O mod não limpa a conversa, não abre turno e não envia nada: ele não enxerga comando em segundo plano nem pergunta aberta, e por isso o aviso pede ao dono que os confira antes. Com agente vivo ou `.harness/PAUSAR` o aviso diz o motivo em vez de mandar limpar (a pausa vem dita como pausa). Cada aviso vale 1 vez por conversa; o `/clear` abre outra conversa, que avisa de novo. Testes: `pode-limpar-tudo-certo` (`pouso-sem-loop.test.ts`), `pouso-reduzido-avisa-1-vez`, `pouso-reduzido-calado` e `pouso-reduzido-sem-plano` (`gabarito.test.ts`). Com loop ativo nada muda.
- **A entrega encerrada não pede nada** (REQ-DNO-4): com `entrega.encerrada` vigente, o `proxima` responde `esperar` com o motivo `entrega_encerrada`. O aviso diz o PR, a via (`dono`, `head` ou `titulo`) e o comando `/gabarito-mestre:reabrir-entrega <ID>`. Não manda concluir, despachar nem integrar. Depois do `reabrir-entrega` do dono, volta a despachar. Testes: `encerrada-tudo-integrado-espera` e `aviso-segue-ate-o-fim` (`proxima-encerrada.test.mjs`).
- **Git parado diz a causa** (REQ-MIU-1): quando o git não executa (licença do Xcode pendente, executável ausente) ou sai sem dizer que a pasta não é um repositório, os comandos do dono, a Sombra e o `/responder` respondem `git_indisponivel`, com a causa em 1 linha e o comando que conserta. Antes diziam "não é um repositório". A pasta que não é repositório segue `fora_de_repo`. O painel não cai: abre com o que consegue mostrar e põe a causa no aviso. Testes: `git-indisponivel-diz-a-causa` e `liberar-do-dono-com-git-parado` (`git-indisponivel.test.mjs`), e `fumaca-gm28-git-parado` (`fumaca-gm28.test.mjs`).
- **Checagem rápida antes do review** (REQ-FLX-1, #153 item 1): o projeto pode declarar `gates.rapidos`, uma lista de `{nome, cmd}`, no mesmo lugar de `gates.suites`. O `concluir` roda cada comando na worktree da task antes de gravar. Comando que falha recusa o `concluir`, com o nome e o fim da saída (até 40 linhas e 4 KB), e nada é gravado. Antes de rodar, o HEAD da worktree tem de ser o commit da branch e nenhum arquivo rastreado pode estar sem commit; depois, a conferência se repete, e comando que muda arquivo rastreado (como `eslint --fix`) recusa, porque o revisor só recebe o que está no commit. Os tetos (60 s por comando, 90 s no total) valem sempre: o comando que passa deles é interrompido e a checagem recusa por lentidão. Item da lista com `cwd` recusa; a config do commit base que não se lê recusa. Sem a chave, o `concluir` é o de antes. Este repositório não declara a chave. As recusas e os limites estão em `reference/gates.md`. Testes: `concluir-rapido-vermelho`, `concluir-sem-rapidos-igual` e `issue-153-lint-antes-do-review` (`concluir-rapidos.test.mjs`).
- **Categoria no veredito** (REQ-FLX-2, #136 item 1): `veredito <task> REPROVADO <rodada> <blocker> <major> --categorias a,b` aceita de 1 a 5 categorias da lista fechada (`teste_ausente`, `teste_passa_por_acidente`, `regra_de_acesso`, `regra_de_negocio`, `contrato`, `concorrencia`, `escopo`, `documento`, `outro`) e grava o evento novo `review.categorias`. Categoria fora da lista recusa antes de gravar. Sem a flag, o REPROVADO com BLOCKER ou MAJOR é gravado e o comando avisa que o veredito não se repete e que a categoria passa a ser exigida na versão seguinte, então vale passá-la já no próximo REPROVADO. O papel do revisor pede a categoria de cada BLOCKER e MAJOR. Testes: `veredito-com-categoria`, `veredito-sem-categoria-avisa` e `veredito-categoria-invalida` (`veredito-categorias.test.mjs`).
- **Review da entrega registrado** (REQ-REG-7, #116): `loop.mjs veredito-entrega APROVADO|REPROVADO --sha <sha> --rodada <n> --blocker <n> --major <n> --relatorio <arquivo>` grava o evento novo `veredito.entrega`. O sha é o HEAD do checkout onde o comando roda, e o relatório é um arquivo do repositório, não vazio e sem link. APROVADO com BLOCKER ou MAJOR recusa. O `entrega.mjs decidir` soma `aviso_review` à saída quando o HEAD não tem APROVADO; a decisão e o código de saída são os de antes. A ordem é `registro`, depois `veredito-entrega`, depois `decidir`. Testes: `veredito-entrega-grava` e `veredito-entrega-sha-errado` (`veredito-entrega.test.mjs`), `decidir-avisa-sem-review` e `issue-116` (`entrega-cli.test.mjs`).
- **Métricas do diário** (REQ-MET-1, #134 item 1): `loop.mjs metricas [--entrega <ID>] [--json]` só lê. Por entrega, a partir do diário, mostra o tempo com agente, o tempo parado por causa (dono, teto, espera declarada por motivo, pouso, emenda aberta, sem causa), o que esperou o dono, as rodadas até aprovar, a reprovação na 1ª rodada, o tempo de aprovada a integrada e as reprovações por categoria. Evento repetido entre clones conta 1 vez. Diário que não se lê vira "não sei", nunca 0. Não traz pessoa nem sessão. Testes: `metricas-teto-3h` (`metricas.test.ts`) e `metricas-cli` (`metricas-cli.test.mjs`).
- **Pedidos do dono no começo** (REQ-DNO-5): a skill do loop manda, antes da 1ª task iniciada, simular os despachos e anotar de uma vez o que só o dono decide, 1 dúvida por item com a categoria. A dúvida que trava uma task leva `--task`: o `proxima` não despacha essa task até o dono responder e o resto segue; sem `--task` nada fica segurado. Antes de pedir o `encerrar`, manda conferir no diário se a entrega já tem `entrega.encerrada` vigente: se tem, não pede e encerra o turno; se não, só pede, numa linha e com o comando pronto, quando a PR está mesclada e nenhuma task está aberta. O `encerrar` segue do dono e a skill `encerrar` não muda. Testes: `skill-pedidos-no-comeco` e `skill-encerrar-confere-o-diario` (`skill-gm28.test.mjs`).
- **Dois tipos novos no diário** (REQ-REG-7, REQ-FLX-2): `review.categorias` e `veredito.entrega`. Nenhum campo novo entra em tipo que já existia. Testes: `tipos-novos-na-forma` e `origem-dos-tipos-novos` (`contratos-gm28.test.mjs`).
- **Fumaça da versão**: `fumaca-gm28-fluxo` roda, numa entrega só e nesta ordem, `concluir` com `gates.rapidos` vermelho e depois verde, `veredito --categorias`, `veredito-entrega` e `metricas`, e confere que o `metricas` leu a categoria, as rodadas e o tempo de aprovada a integrada; o `veredito-entrega` se prova pelo diário, na ordem dos eventos. `fumaca-gm28-encerrada-e-reaberta` e `fumaca-gm28-git-parado` rodam os hooks do dono. `nenhum-comando-vazio` confere pelo CLI que nenhum comando responde `nao_implementado`. `volta-2-8-5` roda o `loop.mjs` da tag da 2.8.5 sobre os diários das cenas. Testes: `fumaca-gm28-fluxo`, `fumaca-gm28-encerrada-e-reaberta`, `fumaca-gm28-git-parado`, `volta-2-8-5` e `nenhum-comando-vazio` (`fumaca-gm28.test.mjs`).

### Para quem já usa

- **O aviso de pouso sem loop vem desligado.** Para ligar, ponha `"contexto": { "pouso_sem_entrega": true }` no `harness.config.json` que chega a `origin/HEAD`; a config só da árvore local nunca liga. Para desligar, volte a `false` ou tire a chave. A chave só aceita `true` ou `false`; outro valor vale `false`, com aviso.
- **`gates.rapidos` só vale onde for declarado.** Quem não a declara não vê mudança no `concluir`. Quem a declara passa a ter o `concluir` recusado quando um comando da lista falha: declare só o que roda rápido (lint, tipos).
- **Sem `--categorias` o veredito segue sendo gravado**, com aviso, e o `decidir` sem review da entrega só avisa. Nesta versão nenhum dos dois recusa.
- **O `proxima` de uma entrega encerrada passa a esperar** (`esperar`, motivo `entrega_encerrada`), no 1º dia e sem ligar nada: quem lê a resposta em script ou em rotina própria, esperando `concluir` ou `despachar` ali, passa a ler `esperar` e a mandar o dono reabrir, se for o caso.
- **Com o git parado o código da recusa passa de `fora_de_repo` a `git_indisponivel`**, também sem ligar nada: quem casa esse código em script próprio acrescenta o novo (o `entrega.mjs` segue com o antigo, ver Limites declarados). A pasta que não é repositório segue `fora_de_repo`.
- **Atualize o plugin em todos os escopos em que ele está instalado.** Uma sessão que segue na 2.8.5 não entende os 2 tipos novos do diário e pede ao dono atualizar o plugin (ver "Volta").

### Volta

A 2.8.5 lê o diário da 2.9.0: os 2 tipos novos não derrubam nada (nenhum `diario_invalido`), e o `proxima` dela põe no lote do dono o pedido "atualizar o plugin (instalado: 2.8.5): o diário tem evento de uma versão mais nova" (`volta-2-8-5`, `fumaca-gm28.test.mjs`, só no clone local: ver "Limites declarados"). Voltam, na 2.8.5:

- o `proxima` que manda despachar ou concluir numa entrega já encerrada;
- a mensagem `fora_de_repo` ("não é um repositório") quando o git está parado;
- o `concluir` sem a checagem rápida, que grava a task mesmo com o lint vermelho;
- o `veredito` sem a flag `--categorias` e sem os comandos `veredito-entrega` e `metricas`: a 2.8.5 trata os três como uso errado e não grava nada;
- a conversa sem loop sem o aviso de pouso (o mod da 2.8.5 não o tem; essa parte não está na fumaça, e sim em `mod/test`).

### Limites declarados

- O aviso de pouso sem loop não enxerga comando em segundo plano nem pergunta aberta ao dono: por isso só avisa e não limpa. A #189 pedia que o gabarito pousasse sozinho; isso não entra nesta versão (ver "Parcial").
- Com o git parado, o `entrega.mjs` (`decidir`, `executar` e `devolver`) segue respondendo `fora_de_repo`, com a causa do git entre parênteses: a troca por `git_indisponivel` não chegou a ele.
- `retomadaValida` e `SECOES_DA_RETOMADA` (`gates/src/pouso.ts`) existem e têm teste, mas nenhum código de produção as chama nesta versão: a retomada em arquivo ficou de fora com o pouso que limpa.
- O `metricas` fica lento em diário grande: medido, cerca de 6 s de CPU com 3.013 eventos. Só o dono ou o orquestrador o chamam; nenhum hook nem o painel o chamam, e nenhum deve chamá-lo antes de o cálculo ser refeito.
- No `metricas`, o início da espera pela aprovação da spec só aparece em 14 das 139 aprovações medidas no spike; onde não aparece, o tempo cai em "sem causa".
- O `veredito-entrega` não prova quem fez o review; a ligação com o agente revisor fica para a 2.10.0. Rodado na worktree de uma task, grava o sha daquela worktree, e o `decidir` de lá deixa de avisar; o aviso só vale no checkout da branch da entrega.
- A categoria do achado é opcional e o `decidir` sem review só avisa: nenhum dos dois recusa nesta versão. A lista de categorias deve ser revista se `outro` passar de 30 % em 30 vereditos.
- O `metricas` conta "sem categoria" a menos quando a task volta à rodada 1 depois de o dono liberar o teto: ele casa a categoria com a reprovação pela task e pela rodada, e a rodada recomeça em 1. Medido: 2 reprovações com categoria, a liberação do teto e 2 sem categoria dão `total: 4` e `sem_categoria: 0`, quando o certo é 2; com a rodada 2 repetida no teto (r1, r2 e r2 de novo), `total: 3` e `sem_categoria: 0`. O `por_categoria` sai certo.
- A conversa numa entrega encerrada que tem `plano.json` só fica sem o aviso de pouso enquanto a última PR dela no diário (a de maior número, o fato `pr`) não está mesclada, ou há PR dela aberta: sem PR no diário, com a última fechada sem merge ou com PR aberta, a ponte devolve a entrega com `plano.json` e o mod a lê como loop ativo; com a última mesclada e nenhuma aberta, devolve `entrega: null` e o mod a lê como conversa sem loop e avisa. Medido em cena de teste, com o plano todo integrado, nas 4 situações.
- A `volta-2-8-5` precisa da tag `gabarito-mestre--v2.8.5` no clone: o job `gates` do CI faz checkout sem tags (`.github/workflows/ci.yml`), então lá ela sai `skip`, e a prova da volta só roda no clone local.
- A fumaça roda os scripts do CLI e os hooks do dono; o `claude`, o mod, o `gh` real e o Linux ficam de fora. O aviso de pouso é provado em `mod/test`.

### Issues que fecham

- #116: o comando `veredito-entrega` registra o review da entrega e o `decidir` avisa quando falta, com o teste que reproduz o relato: `issue-116` (`entrega-cli.test.mjs`).

### Parcial

- #189 (parcial): entra o aviso de pouso na conversa sem loop, acima, desligado por padrão; o gabarito não limpa a conversa sozinho, porque o mod não enxerga comando em segundo plano nem pergunta aberta, e a issue segue aberta. Teste: `issue-189` (`gabarito.test.ts`).
- #153 (parcial): entra a checagem rápida no `concluir` (item 1 da issue), acima; ficam o review só do delta, a suíte marcada como cedo no `concluir` e a volta do delta não contar no teto de rodadas (item 3), e a issue segue aberta. Teste: `issue-153-lint-antes-do-review` (`concluir-rapidos.test.mjs`).
- #136 (parcial): entra a categoria no veredito (item 1), acima; ficam as mutações prescritas no `concluir` (item 2), a lista de ataque no brief (item 3), o review por lentes (item 4) e a rodada 2 proporcional ao que mudou, e a issue segue aberta. Teste: `veredito-com-categoria` (`veredito-categorias.test.mjs`).
- #134 (parcial): entra o comando `metricas` (item 1), acima, sem o paralelismo médio que o item pede; ficam a linha de fluxo no painel e o aviso de ociosidade, e a issue segue aberta. Teste: `metricas-teto-3h` (`metricas.test.ts`).
- #150 (parcial): entra o `proxima` que espera na entrega encerrada, acima; o que a 2.8.5 deixou de fora segue em "Adiado" da [2.8.5], e a issue segue aberta. Teste: `encerrada-tudo-integrado-espera` (`proxima-encerrada.test.mjs`).

### Adiado

Nada disso é dado como entregue; cada item entra numa entrega própria.

- Para a 2.10.0, depois da medição já feita (a regra acertou 5 de 9 casos do dono e 18 de 21 nos diários deste repositório, sem nenhum par errado): o `encerrar` pelo orquestrador (#99 e #191 seguem abertas). A brecha a fechar primeiro é a aprovação de emenda que o próprio orquestrador grava. Com ele vão o painel "por delegação", a regra mais dura no comando do dono e os 6 MINOR do review do plano. Até lá o `encerrar` é do dono, e o orquestrador confere o diário e pede numa linha.
- Para a 2.10.0, com medição nova: o orçamento estourado decidido pela Sombra (#132, que segue aberta); 6 das 12 liberações medidas, em 7 tasks, integraram sem novo teto, e nenhum limite de custo separou quem termina de quem não termina.
- Para a 2.10.0: o `REQ-AMB-1` (#90, #100, #107); aprovar spec por delegação; `responder` e `reabrir-entrega` por delegação; task órfã; `medir` de lote; a linha de fluxo no painel e o aviso de ociosidade (#134, itens 2 e 3); o review só do delta; o resto do relógio; `REQ-REG-1`, `2`, `3`, `4`, `10` e `11`.
- Para a 2.9.1: a regra de duas entregas no mesmo clone (`REQ-PAR-1`: #78, #108, #112, por decisão do dono); `REQ-PLN-1` (#93, #104, #115) e o resto da #154; `REQ-PLN-2` (#109); `REQ-GRD-2` (#111); o plano largo (#137); a lista de ataque no brief (#136, item 3); a ação `replanejar` (#135); e a medição das mutações prescritas no `concluir` (#136, item 2). O `REQ-DNO-3` (#103) vai para a 2.9.1, atrás da medição que a spec pede.
- Sem versão marcada: o review por lentes (#136, item 4), por falta de medida; o campo de pedidos do dono no plano, porque a amostra é mínima (3 de 4 pedidos, em 2 entregas); e a mudança das mutações prescritas no `concluir` (#136, item 2), cujo critério de medição é 15 % das reprovações.
- A prova do relógio depois da cota, em sessão real, é medição desta entrega e não código novo.
- As PRs #19 e #20 são fechadas, com agradecimento: o conteúdo delas já entrou na [2.1.0], e a regra da #19 entrou alterada.

## [2.8.5] — 2026-12-27

Ajustes (GM-36): o plugin deixa de pedir o reload sem fim, o painel abre e diz o motivo quando a 1ª leitura falha, o freio de custo da liberação do teto pesa o tamanho da task, o total de reprovações fica à vista, o `/aprovar` sem argumento e o `/responder` leem o que o painel mostra, o merge da release não some do painel quando a PR entrou só em `next`, e o `/encerrar` prova pelo conteúdo quando a base foi reescrita. Fecham as #165, #105, #87 e #190; as parciais estão em "Parcial" e o que ficou sem medida, em "Limites declarados".

### Muda

- **Reload do plugin só para versão maior** (REQ-MIU-1, #165): o mod pede `/reload-plugins` só quando a versão instalada é maior que a carregada, pela ordem do SemVer 2.0 (a pré-versão conta, o metadado de build não, e texto fora da forma, como `2.8` ou `latest`, nunca pede), no máximo 1 vez por versão instalada e por processo do Claude Code. A marca do pedido (`recarga:<pid>@<início do processo>:<versão>`) é gravada no `$.store` do mod e relida antes do pedido; sem conseguir gravá-la, ou sem ler o processo, o mod não pede o reload e avisa 1 vez que o dono digite `/reload-plugins`. Se depois do pedido a carregada segue menor, sai 1 aviso de sessão nova, e depois silêncio. O aviso do pedido diz só o que foi feito ("pedi o reload do plugin: instalada X, carregada Y") e não afirma a troca. Ao gravar uma marca nova saem as `recarga:` com mais de 30 dias. Causa, medida no Claude Code 2.1.358 com o plugin da 2.8.2 inteiro (10 reloads em 10 fins de turno, no mesmo processo): o texto `import(` em algum arquivo do mod, até em comentário, faz o Claude Code recriar o módulo a cada reload, e a memória do mod zera. Por isso nenhum arquivo do fecho de imports do mod traz mais esse texto (os scripts que o mod roda pelo `node` escrevem o parêntese como `\x28`) e a decisão do reload mora em `gates/src/recarga.ts`, com `gates/dist/recarga.js` no `build.mjs`. Com o código final, 10 turnos por processo, no mesmo Claude Code: instalada mais velha que a carregada, 0 reload e 0 aviso; instalada mais nova, 1 reload por processo e, se a carregada não muda, 1 aviso de sessão nova; atualização de verdade, 1 reload e a carregada chega à nova, sem aviso. Provas: `reload-nunca-para-tras`, `reload-1-vez-com-modulo-novo`, `reload-por-processo`, `reload-ordem-semver`, `reload-pede-sessao-nova`, `reload-marca-falha`, `reload-limpa-as-velhas` e `build-cobre-recarga` (`recarga.test.ts`), `mod-sem-import` e `mod-scripts-iguais` (`mod-sem-import.test.mjs`).
- **Painel abre e diz o motivo quando a 1ª leitura falha** (REQ-PNL-1, #105): quando a leitura do estado falha (tempo esgotado, resposta ilegível ou erro do CLI), o mod abre o painel lateral com o aviso do motivo, 1 vez; antes só o abria com leitura boa. Só abre quando nenhuma leitura boa houve nesta carga do mod, a falha não é `sem_loop` (projeto sem entrega), o local é o lateral, o dono não o fechou, a preferência está ligada, o painel ainda não está aberto nem listado e a pasta tem onboarding. Cinco falhas seguidas abrem 1 vez; a leitura boa depois da falha mostra o estado sem abrir de novo; a falha depois de leitura boa mostra o último estado bom com a idade. Provas: `painel-abre-na-falha`, `painel-falha-sem-onboarding`, `painel-fechado-fica-fechado`, `painel-falha-guarda-o-ultimo` e `painel-sem-o-texto-import` (`painel-abre-na-falha.test.mjs`).
- **Freio de custo pelo tamanho da task** (REQ-SOM-2, #87, D-G22): o limite do orçamento da liberação do teto deixa de ser 3 vezes a mediana das integradas e passa a ser 4,5 vezes o esperado pelo tamanho: a mediana de tempo (ou de tokens), só das integradas medidas, vezes a raiz de (arquivos da task ÷ mediana de arquivos dessas mesmas integradas). Os arquivos são os do `plano.json`, no mínimo 1. Com arquivos iguais o limite é 4,5 vezes a mediana, e no limite exato não freia. Acima do limite sai `orcamento_estourado` e a parada segue com o dono, com o resumo que diz o gasto, a mediana, os arquivos e o limite; abaixo, a Sombra segue podendo decidir. O caso da #87, a task de 37,4 min e 29 arquivos contra a mediana de 5,1 min e 8 arquivos, que o 3× freava, passa; o estouro real de 221 min e 23 arquivos contra 24,7 min e 9 arquivos segue freado. A skill do loop diz o 4,5× pelo tamanho. Provas: `orcamento-solta-a-87`, `orcamento-pega-o-estouro`, `orcamento-mesmo-tamanho`, `orcamento-task-menor` e `orcamento-mediana-das-mesmas` (`loop.test.ts`) e `skill-orcamento-pelo-tamanho` (`skills-shell.test.mjs`).
- **Total de reprovações à vista** (REQ-TET-3, #135, em parte): quando a task volta ao fluxo depois de reprovação em ciclo anterior (saiu do teto ou de fora), o total de reprovações da vida dela aparece no `proxima` (`acao.liberacao.reprovacoes`, em toda saída da oferta, e `reprovacoes` no item de despachar da task liberada), no item do lote do dono e do DEPENDE ("N reprovações no total", antes do freio), na ATENÇÃO do painel (some com a task integrada, adiada ou cortada), na resposta do `liberar` do dono e da Sombra e na seção "Progresso medido" do brief da Sombra, fora do texto da pergunta: o hash não muda. A conta é a de cada REPROVADO fora do teto, na ordem do diário; liberação do dono ou da Sombra, retomada e volta de fora não a zeram, e o REPROVADO gravado com a task já no teto não conta. No 1º teto nada aparece, porque o total repetiria a rodada. É só informação: não muda quem libera nem quando. Provas: `total-conta-a-vida`, `total-ignora-avulso`, `total-so-com-ciclo-anterior`, `total-no-proxima`, `total-no-lote-e-no-painel`, `total-no-liberar`, `total-no-brief-da-sombra` e `total-nao-freia` (`total-reprovacoes.test.mjs`).
- **`/aprovar` sem argumento lista só o que está em curso** (REQ-DNO-4, #150, em parte): fora de uma entrega, a recusa `entrega_nao_inferida` lista só as entregas em curso sem spec aprovada, com o comando de cada uma, e termina com "e mais N já terminadas" (ou "nenhuma em curso; N já terminadas"). Terminada é a entrega de plano válido, com task, em que toda task está integrada, adiada ou cortada no diário, ou a que tem `registro.md` e nenhum evento de task nem `entrega.reaberta` no diário deste clone; sem `registro.md`, plano que não se lê, plano sem task ou diário fora da tabela não prova término, e na dúvida a entrega fica na lista. Entrega encerrada e diário ilegível seguem fora da lista e da conta, como antes. `/aprovar <ID>` vale para qualquer uma. Medido por contagem em 13 clones (alguns do mesmo projeto): 220 das 333 linhas da lista eram de entrega terminada por essa regra. Provas: `aprovar-lista-so-as-em-curso`, `aprovar-so-registro`, `aprovar-registro-sem-diario`, `aprovar-na-duvida-lista` e `aprovar-terminada-com-id` (`aprovar-spec.test.mjs`).
- **`/responder` lê o que o painel lê e acha a pergunta de outra entrega** (REQ-DNO-4, #150, em parte; D-G27): o hook lê o padrão de id de `origin/HEAD`, a base da entrega, as specs do checkout da sessão e o `gh` de `.harness/painel-medir.json` pelas mesmas funções do painel, e a entrega da branch vem primeiro. A dúvida que não está nela é procurada nas outras entregas do mesmo repositório: se só 1 tem ou já teve uma pergunta com aquele id, e ela está aberta, a resposta grava nela e a mensagem diz a entrega e o texto da pergunta. Recusa sem gravar quando o id já foi respondido ou adiado em alguma, quando está aberto em 2 ou mais (a mensagem diz os nomes) ou quando algum diário não se lê. Só dúvida e item da fila se gravam fora da branch; as perguntas (a), (b) e (c), a pendência e a ideia nunca, e `lote` e `agora` não olham fora. Entrega encerrada é pulada, id já respondido na entrega da branch não é procurado fora, a sessão de vaga nunca procura fora e o diário ruim de outra entrega não derruba a resposta da entrega da branch. A resposta não tem desfazer. Provas: `responder-de-outra-branch`, `responder-idpadrao-da-origem`, `responder-specs-do-checkout`, `responder-diario-alheio-ruim`, `responder-2-achadas-recusa`, `responder-respondida-nao-procura-fora`, `responder-fora-conta-as-respondidas`, `responder-fora-pula-encerrada`, `responder-vaga-nao-busca-fora`, `responder-fora-so-duvida`, `responder-painel-mesma-leitura`, `responder-com-pr-na-next` e `responder-gh-do-painel` (`responder-leitura.test.mjs`).
- **O merge da release não some do painel quando a PR entrou só em `next`** (REQ-DNO-4, #150, em parte): com a base da entrega declarada em `main` (`entrega.base`), a PR da branch mesclada em outra base que não a da entrega nem `main`, o caso da `next`, não cumpre a fase PR: o item "merge da release para main" e a entrega identificada seguem no painel, e sai 1 aviso ("PR #N da entrega X entrou em next, falta main; depois do merge, rode /gabarito-mestre:encerrar X <PR do merge>"). O item sai quando a PR entra na base ou quando o dono encerra a entrega com o comando. Só o painel muda: `entregaPublicada`, que a guarda e o relógio leem, segue com a regra de antes. Sem `entrega.base` declarada, ou com o fato de PR sem base, nada muda em relação à 2.8.4. Provas: `release-so-na-next`, `release-na-base-some`, `release-encerrada-pelo-dono`, `release-fato-antigo`, `release-publicada-igual` e `release-perguntas` (`release-so-na-next.test.mjs`).
- **`/encerrar` prova pelo conteúdo quando a base foi reescrita** (REQ-PNL-3, D-G28): no acerto e no lote, se o commit do merge saiu da base (a release a reescreve), vale o conteúdo: o `plano.json` da entrega, ou 1 arquivo dela que nenhum outro plano cite, com o mesmo caminho e o mesmo conteúdo que a PR deixou, ter entrado na linha principal da base (1º pai) desde 5 minutos antes do merge. Arquivo comum a outro plano, apagado ou vazio não prova. A conferência segue tudo ou nada, e a resposta diz o arquivo que provou cada entrega e avisa quando a PR traz o `plano.json` de outra entrega e não o dela; na prova com o commit do merge na base, avisa também quando o arquivo é comum a outra entrega do lote. Commit do merge que não está no clone: a recusa diz `git fetch origin <sha>`; clone raso: diz `git fetch --unshallow`, antes de olhar o conteúdo. A prova inteira cabe no orçamento de 6 s das chamadas externas, e o `git` travado recusa com `pr_nao_conferido`. Provas: `encerrar-base-reescrita`, `encerrar-base-que-perdeu-a-pr`, `encerrar-hotfix-nao-prova`, `encerrar-conteudo-por-entrega`, `encerrar-arquivo-so-dela`, `encerrar-prova-fraca-nao-vale`, `encerrar-commit-ausente`, `encerrar-diz-a-prova`, `encerrar-100-com-rename`, `encerrar-pasta-no-plano` e `encerrar-plano-de-outra` (`encerrar-acerto.test.mjs`).
- **O aviso do acerto some depois que a entrega é encerrada** (REQ-PNL-3, #190): a task cuja sequência no diário a gravação recusa, mas que acaba em `task.integrada`, conta como integrada com o aviso que manda o dono rodar `/gabarito-mestre:encerrar <entrega> <PR>`. Com a entrega já encerrada (`entrega.encerrada` vigente) o aviso não sai, e a task segue contada: a contagem de feitas e o total são os mesmos. Se a entrega é reaberta depois, o aviso volta; o aviso de sequência inválida que não acaba em `task.integrada` segue com a entrega encerrada. Provas: `projeto-aviso-do-acerto-some-ao-encerrar`, `projeto-aviso-do-acerto-volta-ao-reabrir` e `projeto-invalido-sem-integrada-segue-avisado` (`painel-real.test.ts`).
- **A regra única do `/loop` antes da 1ª task foi retirada** (REQ-REL-1, D-G26): a 2.8.4 a deixou para esta versão, e o dono decidiu não fazê-la. O pedido segue como na 2.8.3: antes da 1ª task iniciada o relógio cala, porque não há dona, e o Stop e o painel pedem o `/loop`. Medido nos diários reais, a regra pouparia no máximo 1 pedido em 35 das 83 entregas, e o risco que 2 reviews acharam foi ninguém acordar a sessão.
- **A skill do loop diz a exceção da retomada**: a linha do `retomar` diz que a reentrega `gate` com sha novo também devolve a vez, como o núcleo e o mod já faziam desde a 2.8.4. Prova: `skill-retomada-excecao` (`skills-shell.test.mjs`).
- **Fumaça sem `claude` real** (GM-36): `fumaca-gm36.test.mjs` roda os scripts reais num repositório descartável, com `gh` falso e nenhuma sessão do `claude`. A 1ª cena prova, pelos hooks, no mesmo repositório, o `/aprovar` sem argumento (lista só a entrega em curso e diz "e mais 1 já terminada") e o `/responder` de outra branch (grava a dúvida que o painel mostrava na entrega dela e em nenhuma outra). A 2ª, com a base `main` e a PR só em `next`, prova que o painel mantém o merge pendente e o aviso até o dono encerrar com a PR do release; com a base `next` reescrita, que o lote do dono prova pelo conteúdo e as entregas saem como entregues. A 3ª, com `sombra.libera_teto` em `origin/HEAD`, 2 tetos com progresso medido entre eles e a task acima de 3 vezes a mediana e abaixo do limite pelo tamanho, prova que o `proxima` oferece à Sombra e traz o total (4), e que a mesma task com 1 arquivo é freada. A 4ª prova a volta à 2.8.4. Provas: `fumaca-gm36-aprovar-e-responder`, `fumaca-gm36-release-ate-o-encerrar`, `fumaca-gm36-teto-com-total` e `volta-2-8-4` (`fumaca-gm36.test.mjs`).
- Nenhum evento novo nem campo novo no diário.

### Para quem já usa

- Nada a configurar. A sessão que já está aberta na 2.8.4 roda o mod antigo e segue com o defeito do reload até trocar de versão uma vez: o reload que carrega a 2.8.5, ou uma sessão nova, já usa a regra nova.
- O `/aprovar` sem argumento deixa de listar as entregas terminadas e diz quantas ficaram de fora; para aprovar a spec de uma delas, digite `/aprovar <ID>`.
- O `/responder` pode gravar a resposta na entrega que não é a da branch; a mensagem diz em qual, e a resposta não tem desfazer.
- Depois de uma release que reescreve a base, o `/gabarito-mestre:encerrar <entrega>[,<entrega>…] <PR>` aceita o que a 2.8.4 recusava com `pr_fora_da_base`, e a resposta diz o arquivo que provou cada entrega. Se a recusa pedir `git fetch origin <sha>` ou `git fetch --unshallow`, rode o comando e repita.
- Com a base da entrega em `main` e a PR só em `next`, o painel mantém "merge da release para main" e avisa com o comando; o item sai quando a PR entra em `main` ou depois do `/gabarito-mestre:encerrar`.

### Volta

- Voltar à 2.8.4 não pede nada ao diário: nenhum evento novo nem campo novo, e a 2.8.4 lê o diário das fumaças sem `diario_invalido` (`volta-2-8-4`, `fumaca-gm36.test.mjs`, só no clone local: ver "Limites declarados"). As marcas `recarga:` ficam no store do mod, sem uso. Voltam o reload repetido, o painel que não abre quando a 1ª leitura falha, o freio de 3 vezes a mediana, o total de reprovações fora da vista, o `/aprovar` com a lista inteira, a recusa do `/responder` fora da branch, o item da release que some quando a PR entrou só em `next`, a recusa do `/encerrar` com a base reescrita e o aviso do acerto depois do encerrar.

### Limites declarados

- Base `main` com a PR só em `next`: o painel mostra o merge pendente até o dono encerrar a entrega com a PR do release; a guarda e o relógio não o veem, porque seguem com a regra de antes, e o `/aprovar` sem argumento, na `main`, nesse estado (tudo integrado e a spec sem aprovação) não entra na lista nem na conta das terminadas; se não houver outra entrega sem aprovação, responde só `entrega_nao_inferida` (`/aprovar <ID>` vale).
- Entrega cuja PR antiga foi mesclada em `main` e cuja PR nova, de número maior, entrou só em `next`: o item da release some e nenhum aviso diz que a PR nova falta em `main`, como na 2.8.4.
- Com o local gravado `acima`, se a leitura do local falha junto com a do estado, o mod cai em `lateral` (a queda já existia) e a abertura na falha abre a Pane lateral com o aviso.
- O painel que abre na falha depende do `node`: se o `node` não inicia, a consulta do onboarding também não confirma e o painel não abre, como antes.
- A marca do reload vale 30 dias: a sessão aberta há mais tempo pode perdê-la e, se o módulo for recriado, pedir 1 reload a mais; o mesmo vale se a marca sumir do store ou o início do processo mudar e o módulo for recriado depois (2 reloads e até 4 avisos, porque o aviso pela memória do módulo não regrava a marca). Módulo recriado depois de um reload que não pegou, com o `ps` ilegível nesse turno, perde a memória: sai o aviso de digitar `/reload-plugins` depois do "pedi o reload". As versões do Claude Code medidas na #165 são só a 2.1.358; a atualização feita em segundo plano pelo próprio Claude Code não foi medida, nem o turno com resposta de modelo, o loop ativo, o Desktop, o store que nega, o processo ilegível e a limpeza das marcas de 30 dias.
- O freio de custo conta o tempo do diário, com a máquina em repouso: a task que atravessa o repouso do computador parece mais lenta (nesta entrega, uma task de 146,6 min teve cerca de 70 min com o computador em repouso).
- `/aprovar`: a entrega reaberta (`entrega.reaberta`) cujo plano segue todo integrado conta como terminada e fica fora da lista; só o ramo do `registro.md` ressalva a reabertura. `/aprovar <ID>` vale.
- `/responder`: spec que não se lê faz o hook recusar também a dúvida da branch, que o painel mostra (`responder-specs-ilegiveis`, `responder-leitura.test.mjs`); a pergunta que o dono viu pode ser de outro clone, e o hook só olha as entregas do clone em que roda.
- Encerrar com a base reescrita: 1 arquivo só da entrega já prova, e a entrega publicada pela metade pode passar; os planos comparados são os do checkout da raiz (a entrega que outra branch criou e a raiz não tem fica fora da comparação, e um arquivo comum a ela pode parecer só da entrega); a PR mesclada por rebase pode ser recusada, porque a prova lê só o último commit; a prova olha se o conteúdo entrou na base depois do merge, não se ainda está (release revertida depois segue provando).
- A `volta-2-8-4` precisa da tag `gabarito-mestre--v2.8.4` no clone: o job `gates` do CI faz checkout sem tags (`.github/workflows/ci.yml`), então lá ela sai `skip`, e a prova da volta só roda no clone local.
- Os testes que leem processo ou fazem clone (a prova pelo conteúdo e a fumaça) não foram rodados no Linux nesta máquina: o CI roda os testes de gates só no ubuntu, no PR e nos pushes para `main` e `next`.
- As quedas por máquina da suíte de gates que a 2.8.4 listou seguem como estavam.

### Issues que fecham

Cada issue fecha só com o teste que a reproduz verde.

- #165: o `/reload-plugins` pedido a cada turno, até para versão mais velha. Teste: `reload-1-vez-com-modulo-novo` (`recarga.test.ts`).
- #105: o painel não abre quando a 1ª leitura falha (as datas dos planos entraram na 2.8.4). Teste: `painel-abre-na-falha` (`painel-abre-na-falha.test.mjs`).
- #87: o freio de custo de 3 vezes a mediana, que parava a task grande. Teste: `orcamento-solta-a-87` (`loop.test.ts`).
- #190: o aviso do acerto segue depois que a entrega é encerrada. Teste: `projeto-aviso-do-acerto-some-ao-encerrar` (`painel-real.test.ts`).

### Parcial

- #135 (parcial): entra o total de reprovações à vista (REQ-TET-3), acima; ficam a ação própria `replanejar` e a marca `tardio` no achado novo em trecho antigo, e a issue segue aberta. Teste: `total-no-proxima` (`total-reprovacoes.test.mjs`).
- #150 (parcial): entram a lista do `/aprovar` só com o que está em curso, o `/responder` que acha a pergunta do painel e o merge da release que não some quando a PR entrou só em `next`, acima; o que ficou de fora está em "Adiado", e a issue segue aberta. Testes: `aprovar-lista-so-as-em-curso` (`aprovar-spec.test.mjs`), `responder-de-outra-branch` (`responder-leitura.test.mjs`) e `release-so-na-next` (`release-so-na-next.test.mjs`).

### Adiado

Nada disso é dado como entregue; cada item entra numa entrega própria.

- A #132 segue aberta: com `sombra.libera_teto` ligada, a Sombra já decide abaixo do limite de custo da #87 e, acima dele, a parada por `orcamento_estourado` segue com o dono.
- Na #135, sem versão marcada: a ação própria `replanejar` e a marca `tardio` no achado novo em trecho antigo.
- Na #150, sem versão marcada: fechar a dúvida só porque a task dela integrou (0 casos reais com o campo `task`); esconder "spec aguardando aprovação" com tudo integrado (16 de 17 casos são spec mudada depois de aprovada, e o item é verdadeiro); tirar o merge da release pela ancestralidade do git (0 de 26 casos a provam) ou pela virada que não cita a entrega; responder de outro clone; e a guarda e o relógio contarem a PR só em `next` como publicada.
- Como na 2.8.4, sem versão marcada: na #153, rodar no `concluir` a suíte marcada como cedo e dar ao revisor só o delta do commit novo; na #154, o `integrar` comparar a lista de mutações do commit com a gravada.

## [2.8.4] — 2026-12-26

Firme (GM-35): as quedas por máquina conhecidas da suíte de gates, corrigidas (as que restam estão em "Limites declarados"), a vaga que lê o `ps` lento, o turno do relógio que deixa de ser conversa do dono, a retomada que volta quando há commit novo, o painel mais rápido e mais fiel ao real (REQ-PNL-1 em parte e REQ-PNL-3) e a recusa da guarda que diz o caminho. O que ficou para a 2.8.5 está em "Adiado".

### Muda

- **Suíte de gates: as quedas por máquina conhecidas** (REQ-GAT-5): o `claude` falso dos testes espera a própria entrada em `sessoes.json` e a grava por troca de arquivo; o prazo curto do `painel-medir` vale só para o `gh`, e a injeção do `loop-dono` não sobe `node` dentro do `ps`; `load_medido` e os tetos de relógio de até 1,5 s de `diario.test.ts`, `robustez-guarda.test.ts` e `guarda-adaptador-diario.test.mjs` passam a contar sem relógio de parede, ou pela menor de algumas medidas (`menorDe`), e o teste do CLI do `bench-guarda` usa um limite negativo, que sempre estoura, em vez de depender da medição. Dessas correções, o único arquivo de produto que muda é `gates/scripts/bench-guarda.mjs`: `--limite-excesso` aceita número negativo, porque o excesso (guarda menos piso) também pode ser negativo; o `ci.yml` usa 240 e não muda. As correções de teste não mudam o plugin de quem usa, e a frequência das quedas depois delas não foi medida; as quedas que restam estão em "Limites declarados". Provas: `falso-espera-a-entrada`, `falso-grava-por-troca` e `falso-sem-entrada-nao-trava` (`claude-falso.test.mjs`), `abrir-failed-conta-e-nao-prende` (`vaga.test.mjs`), `gh-ausente-x-timeout-git-lento` (`painel-medir.test.mjs`), `injecao-sem-node` (`loop-dono.test.mjs`), `load-medido-com-ps-lento` (`capacidade.test.mjs`), `bench-piso-com-pico` (`bench-guarda.test.mjs`), `menor-de-ignora-pico` (`tempo-helpers.test.mjs`) e `lock-symlink-pendente` (`diario.test.ts`).
- **`ps` lento no início da vaga** (REQ-SES-1): `tomarOuRenovarPosse` e `renovarRegente`, no hook de início, leem a tabela de processos mais 1 vez quando ela sai nula (o `ps` falhou ou passou de 1,5 s); a leitura que julga a morte da dona também repete 1 vez, e se seguir nula o motivo é `processo_ilegivel`, nunca `copia`. Tabela lida sem o pid procurado não se repete, e o caminho da guarda (`situacaoDaVaga`) não repete: o hook dela vence em 5 s, e o de início tem 30. O cartão da sessão recusada por `processo_ilegivel` diz "sessão recusada: não deu para ler o processo desta sessão; a vaga <apelido> não foi tomada; encerre", sem falar em dona; os outros motivos seguem com "já tem dona". Provas: `posse-ps-lento-repete`, `posse-ps-travado-repete`, `posse-ps-duas-falhas`, `posse-segunda-leitura`, `posse-pid-ausente-nao-repete`, `guarda-nao-repete-o-ps`, `cartao-diz-processo-ilegivel` e `regente-ps-lento-renova` (`posse-ps-lento.test.mjs`).
- **O turno do relógio não é conversa do dono** (REQ-REG-5, REQ-REL-1): o começo do texto do turno do relógio (`gabarito (relógio):`) vive num lugar só, `PREFIXO_RELOGIO` em `pouso.ts`, dentro de `PREFIXOS_DO_MOD`; o mod monta o texto com ele, e a guarda (que o `prompt-dono.sh` chama) e `ehMensagemDoDono` o reconhecem pela lista. O turno do relógio deixa de gravar `dono.prompt`, e a pergunta sem motivo segue negada nele; o prompt humano seguinte a libera. Provas: `prompt-dono-relogio-do-mod-nao-abre`, `prompt-dono-relogio-do-mod-fecha-nada`, `prompt-dono-relogio-do-mod-citado-grava` e `prefixo-num-lugar-so` (`prompt-dono.test.mjs`) e `mensagem-do-dono-sem-relogio` (`pouso.test.ts`).
- **Relógio: recarga do mod e retomada do pouso** (REQ-REL-1): o sinal que o relógio grava (`.harness/contexto/loop-dinamico.<sessao>.json`) leva a origem `relogio`; o do `/loop` e o do Stop seguem sem ela, e o leitor do Stop e do painel lê os dois como `armado`. Depois que o mod recarrega, na 1ª volta que cala ele lê o sinal da própria sessão (1 vez por sessão; só repete se a leitura falha) e só devolve o `armado` com a origem do relógio: devolve na mesma volta o sinal que os últimos `session_crons` dizem, ou `nao_conferivel`, em vez de o `armado` do relógio valer por até 2 h para o Stop e o painel. A retomada do pouso cujo `prompt.submit` falha depois do `/clear` marca o fim do turno como falha, e o aviso passa a dizer "o relógio ou sua próxima mensagem reabre o turno". Provas: `relogio-recarga-devolve-o-armado`, `relogio-recarga-so-o-seu`, `relogio-recarga-le-1-vez`, `pouso-submit-falho-marca-falha`, `submit-pos-clear-falha-sem-parar` e `sinal-com-origem` (`gabarito.test.ts`) e `recarga-stop-pede-o-loop` (`relogio-ligacao.test.mjs`).
- **Reentrega por commit novo devolve a vez** (REQ-TET-2): a reentrega `concluir --motivo gate` cujo `sha` é diferente do que o último `iniciar` do revisor recebeu devolve a vez da retomada: o `reabrir` da saída do `sha_diferente` a gasta, e o revisor novo que morre 1 vez já não para o loop em `nao_conseguiu`. Reentrega com o mesmo sha, sem sha ou com outro motivo (`sombra`, `dono`) segue sem devolver, e uma 2ª morte sem commit novo para como antes. Provas: `retomada-reentrega-com-sha-novo-devolve`, `retomada-reentrega-mesmo-sha-nao-devolve` e `retomada-reentrega-outro-motivo` (`loop.test.ts`) e `retomada-cli-saida-do-sha-diferente` (`retomada-cli.test.mjs`).
- **Painel: as datas dos planos numa leitura** (REQ-PNL-1, #105, em parte): `painel.mjs estado` lê as datas dos planos com 1 `git log` por HEAD, e não 1 por plano e por pasta de trabalho (o plano de id fora da forma segura, ou a pasta sem HEAD legível, segue com o git por plano), e guarda cada data por sha do HEAD em `gabarito-painel-datas.json`, dentro do diretório do git (o git nunca o versiona; gravado por troca de arquivo). HEAD e plano já guardados não abrem processo, e a data é a mesma de `git log -1 --format=%ct -- <plano>`, inclusive em histórico com merge. Cache ausente, corrompido, de forma errada ou em pasta sem escrita: recalcula, rc 0, sem inventar data. As datas têm orçamento de 2,5 s por leitura (o mod mata o `estado` aos 5 s): passou, vale o que já foi lido, o resto fica sem data (vale a árvore atual), sai 1 aviso, e a leitura seguinte continua de onde parou. Medido num projeto piloto, só leitura, com 8 pastas de trabalho e a máquina com carga de cerca de 2,5 em 16 núcleos, no mesmo minuto antes e depois (o antes é a leitura da 2.8.3; o depois, a da 2.8.4 inteira): a 1ª leitura de `painel.mjs estado` foi de 2,21 s para 1,22 s (sem datas guardadas) e as seguintes, de 1,42 e 1,45 s para 0,63 a 0,71 s; os processos do git só para as datas foram de 398 para 8 na 1ª leitura (1 por HEAD) e 0 com as datas guardadas. Provas: `datas-1-leitura-por-head`, `datas-iguais-ao-git-log-1`, `datas-guardadas-por-head`, `datas-cache-ruim` e `datas-teto-da-leitura` (`painel-datas-plano.test.mjs`).
- **Painel real** (REQ-PNL-3, #164, #168 e #169): o painel diz "sem medição aqui" onde antes dizia "não feito", nos casos abaixo. Entrega com plano válido, ainda não feita, sem nenhum evento de task (nem `task.herdada`) neste clone e com o card em coluna do quadro que não é a 1ª sai como "sem medição aqui (N tasks)": fora do percentual, de restantes e da previsão, e o total diz quantas tasks estão assim ("N tasks sem medição" no bloco PROJETO e a previsão diz que elas ficaram de fora, com 80 colunas ou mais; em largura menor o texto entra inteiro ou não entra); entrega com card na 1ª coluna e sem evento segue em 0 %. Plano cujo único defeito é título acima de 40 colunas é lido pelo painel, com aviso; gravar ou executar o plano assim segue recusado (#164). Task cujo último evento é `task.integrada`, em sequência que a gravação recusa, conta como integrada, com o aviso que traz o comando do dono (`/gabarito-mestre:encerrar <entrega> <PR>`); a gravação segue recusando integrar sem liberação (#168). Na variante mais curta do cabeçalho a fração soma herdadas e estimadas, a mesma conta do percentual, e a CI sem registro no diário diz "CI não acompanhada por este painel", com 100 colunas ou mais, e só o `?` abaixo disso (#169). No mesmo projeto piloto, só leitura: tasks na conta de 536 para 459; as 77 sem medição, que contavam como não feitas, saem ditas à parte; integradas de 336 para 339 (3 integradas por versão antiga do diário); restantes de 167 para 87; percentual, com herdadas e estimadas, de 69 % para 81 %; PBIs feitos seguem 88 de 142, porque o acerto desta versão só grava com o `/gabarito-mestre:encerrar` do dono. Provas: `sem-medicao-card-adiante`, `sem-medicao-nao-regride`, `sem-medicao-so-sem-evento`, `sem-medicao-diario-ilegivel`, `titulo-longo-le`, `titulo-longo-so-na-leitura`, `integrada-antiga-conta`, `invalida-sem-integrada-fica`, `gravacao-segue-recusando` e `previsao-sem-as-nao-medidas` (`painel-real.test.ts`) e `projeto-diz-sem-medicao`, `projeto-sem-a-chave-igual`, `previsao-diz-o-que-ficou-de-fora`, `pct-e-fracao-da-mesma-conta` e `ci-nao-acompanhada` (`painel-conta.test.ts`).
- **Encerrar: acerto sem diário e lote** (REQ-PNL-3, #164): `/gabarito-mestre:encerrar <entrega>[,<entrega>…] <PR> [<versão>|parcial]` aceita a entrega que tem `plano.json` e nenhum diário, e de 2 a 20 entregas distintas de uma PR de lote (sem espaço na lista; `parcial` só vale com 1 e pede o diário). O evento é o mesmo de hoje, `entrega.encerrada` via dono, sem campo nem tipo novo: o acerto cria o diário, e as tasks saem como estimadas, e não como medidas. No acerto e no lote o hook confere a PR: o `gh` diz MERGED na base da entrega; o commit do merge existe no git local e é ancestral da base; e a PR mudou o `plano.json` da entrega ou ao menos 1 arquivo do plano dela (senão `pr_sem_a_entrega`). A conferência é tudo ou nada: se 1 entrega falha, nenhuma é gravada, e a resposta diz qual e por quê (se a gravação cair no meio, a resposta diz o que gravou, e o mesmo comando repetido pula as gravadas); entrega já encerrada pelo mesmo PR é pulada e dita, e por outro PR o lote inteiro é recusado. O caminho de 1 entrega com diário não muda. O `onboarding.mjs herdar` segue recusando task do `plano.json` e passa a dizer o comando do dono. Provas: `acerto-sem-diario-grava`, `acerto-exige-a-entrega-na-pr`, `acerto-exige-o-merge-na-base`, `acerto-so-o-dono`, `lote-encerra-as-5`, `lote-tudo-ou-nada`, `lote-repete-sem-dano`, `lote-forma`, `herdar-aponta-o-comando` e `volta-le-o-acerto` (`encerrar-acerto.test.mjs`).
- **Recusa da guarda diz o caminho** (REQ-GRD-5, #154, e a parte de texto da #153): quando o subagent grava em `.harness/entregas/` um arquivo `mutacoes*.json`, a recusa termina com "A lista é do implementador da task e entra por `loop.mjs mutacoes <task> --de <arquivo>`, da sua worktree"; outro arquivo de `.harness` não leva a frase. A recusa do papel (comando que cita script coberto) diz o que casou, o nome do script citado com a saída pela ferramenta de escrita (Write ou Edit), ou o curinga na posição do script. Só os textos mudam: a decisão é a mesma em cada cena, e o corpo do heredoc segue julgado. O brief do implementador (`agents/gabarito-implementador.md`) diz as duas saídas e manda rodar, antes de devolver, o lint e a checagem de tipos do projeto na worktree. Provas: `recusa-mutacoes-diz-o-comando`, `recusa-papel-nomeia-o-script`, `recusa-decisao-igual` e `brief-lint-antes` (`guarda-sombra.test.mjs`).
- **Fumaça sem `claude` real**: `fumaca-gm35.test.mjs` roda os scripts reais num repositório descartável, com `ps` e `claude` de mentira: `fumaca-gm35-relogio-nao-e-dono`, `fumaca-gm35-vaga-com-ps-lento`, `fumaca-gm35-revisor-morre-depois-do-sha` e `volta-2-8-3` (`fumaca-gm35.test.mjs`); a do painel real roda `painel.mjs`, o hook do `encerrar` e o `loop.mjs`, com `gh` falso: `fumaca-cena-da-164`, `fumaca-texto-80-e-120`, `fumaca-acerto-do-dono`, `fumaca-lote`, `fumaca-gravacao-recusa`, `fumaca-diario-antigo` e `fumaca-tempo-de-leitura` (`fumaca-painel-real.test.mjs`).
- Nenhum evento novo nem campo novo no diário.

### Para quem já usa

- Nada a configurar. O código novo do mod entra no reload que troca a versão carregada do plugin instalado (medido no spike da #165, que segue para a 2.8.5, em cópia reduzida do mod, não no plugin inteiro) ou numa sessão nova: a recarga do relógio e o aviso novo do pouso valem a partir daí.
- O painel passa a mostrar "sem medição aqui (N tasks)" onde mostrava 0 % para a entrega com o card adiante: é a entrega sem nenhum evento de task neste clone: o diário pode estar em outro clone, estar ilegível, ou nenhuma task ter começado. Para a entrega já mesclada que não tem diário aqui, o dono digita `/gabarito-mestre:encerrar <entrega> <PR>` (ou a lista de entregas de uma PR de lote); rode `git fetch` antes, para o commit do merge estar no clone. O agente não digita esse comando, e nenhum argumento do CLI do loop grava o evento.
- O `gabarito-painel-datas.json`, dentro do diretório do git, é só cache: pode ser apagado, e o painel recalcula.

### Volta

- Voltar à 2.8.3 não pede nada ao diário: nenhum evento novo, e a 2.8.3 lê o diário das fumaças sem `diario_invalido` (`volta-2-8-3`, `fumaca-gm35.test.mjs`, só no clone local: ver "Limites declarados"). O diário que o acerto cria tem as mesmas chaves de evento de um `encerrar` de hoje (`volta-le-o-acerto`, `encerrar-acerto.test.mjs`). Voltam: a reentrega `gate` com commit novo não devolve a vez (o revisor novo que morre 1 vez para em `nao_conseguiu`); o turno do relógio volta a gravar `dono.prompt` e a liberar a pergunta sem motivo; o `ps` lento no início da vaga volta a recusar sem repetir, com "já tem dona"; o painel volta a abrir 1 processo do git por plano e por pasta de trabalho, a dar 0 % para a entrega sem evento de task aqui (com o card adiante da 1ª coluna), a recusar título acima de 40 colunas e a contar a integrada de sequência inválida como restante, e o `encerrar` volta a recusar a pasta sem diário e a lista de entregas; a recusa da guarda volta sem o comando `mutacoes` e sem o nome do script. O cache `gabarito-painel-datas.json` fica no disco, sem uso, e o sinal com a origem `relogio` é lido pela 2.8.3 como `armado`.

### Limites declarados

- Prompt do dono que começa exatamente por `gabarito (relógio):` não conta como dele: não grava a marca e não libera a pergunta sem motivo (a citação no meio da frase conta).
- Antes da 1ª task iniciada o relógio cala (sem dona ele cala: `sem-dona-cala` (`relogio.test.mjs`)), e o Stop e o painel pedem o `/loop`, como na 2.8.3. A regra única para não pedi-lo fica para a 2.8.5 (ver "Adiado").
- O sinal gravado pela 2.8.3 (sem origem) não é devolvido na recarga do mod; e com o `/loop` e o relógio ligados juntos vale o último que gravou, e a recarga pode perder o do `/loop`.
- Painel: um HEAD cujo `git log` sozinho passa do orçamento de 2,5 s das datas não guarda data nenhuma, e o painel abre com o aviso "tempo esgotado sem guardar nenhuma data nova" e vale a árvore atual; o plano que o histórico nunca teve não confere o orçamento (medido: 600 desses em 2 HEADs levaram 4,29 s, e o mod mata o `estado` aos 5 s). Clone raso que vira completo pode manter a data antiga até o HEAD mudar. A leitura do log usa `--diff-merges=first-parent`; foi medida só com o git 2.54.0 (Apple Git-157), e o git anterior ao 2.31 é suspeita não medida: o painel não promete as versões antigas. Com a previsão medida, a estimada e as tasks sem medição, a linha da previsão pode perder a hora estimada para caber o aviso.
- Entrega com o diário pela metade neste clone (ao menos 1 evento de task) segue medida pelo que existe, e não sai como "sem medição aqui".
- Encerrar com prova: a PR com 100 arquivos ou mais pode ser recusada por segurança (`pr_nao_conferido`), porque o `gh` lista só 100 e a prova refaz a lista pelo `git diff` do commit do merge (1 s por chamada, 6 s no total). O repositório que reescreve a base depois do release tem o acerto sem diário e o lote recusados, porque o commit do merge sai da base (`pr_fora_da_base`, ou `pr_nao_conferido` se esse commit já não existe no git local). A prova pede só 1 arquivo do plano na PR: arquivo comum a várias entregas prova todas, então confira os ids antes de digitar o lote.
- A regente com várias vagas e o `ps` bom na 1ª leitura e travado depois gasta até 3 s por vaga (2 leituras de até 1,5 s): o hook de início, que tem 30 s, pode estourar com muitas vagas. A 2.8.3 gastava até 1,5 s por vaga. Com o onboarding feito e o `ps` travado, o hook leva ainda 33 a 37 s (a 2.8.3, 32 a 34 s), porque o `ps` de `capacidade.mjs` não tem limite; o número é o do backlog, não remedido.
- O prompt de papel espelhado em `reference/prompts.md` não ganhou as frases novas do brief do implementador.
- A `volta-2-8-3` precisa da tag `gabarito-mestre--v2.8.3` no clone: o job `gates` do CI faz checkout sem tags (`.github/workflows/ci.yml`), então lá ela sai `skip`, e a prova da volta só roda no clone local.
- Quedas por máquina que a suíte de gates ainda pode ter, e que ficam no backlog: os tetos de relógio de 2 s ou mais de `diario.test.ts` e `guarda-adaptador-diario.test.mjs`; `lerguarda-custo` (`lib.test.mjs`), com o maior de 20 medidas abaixo de 500 ms; o prazo de 300 ms do `gh` falso que responde em `painel-medir.test.mjs`; o 2º injetor de `ps` de `releitura-na-trava-liberar` (`loop-dono.test.mjs`); e `abrir-teto-linha-de-quem-morreu` (`vaga.test.mjs`), que caiu no CI do PR 167 sem causa provada.
- Os testes que leem processo ou fazem clone não foram rodados no Linux nesta máquina: o CI roda os testes de gates só no ubuntu, no PR e nos pushes para `main` e `next`.

### Parcial

- #132 (parcial): a 2.8.4 soma a reentrega por commit novo (REQ-TET-2), acima; a parada por `orcamento_estourado` segue com o dono até o REQ-SOM-2 (#87), que fica para a 2.8.5, e a issue segue aberta. Teste: `retomada-reentrega-com-sha-novo-devolve` (`loop.test.ts`).
- #105 (parcial): entra a consulta única das datas dos planos (REQ-PNL-1), acima; a abertura do painel quando a 1ª leitura falha fica para a 2.8.5, e a issue segue aberta. Teste: `datas-1-leitura-por-head` (`painel-datas-plano.test.mjs`).
- #154 e #153 (parciais): entram as mensagens da recusa e a frase do brief; o resto fica para depois (ver "Adiado"), e as duas issues seguem abertas. Teste: `recusa-mutacoes-diz-o-comando` (`guarda-sombra.test.mjs`).

### Adiado

Nada disso é dado como entregue; cada item entra numa entrega própria.

- Adiado para a 2.8.5 (a 2.8.4 sai em partes para o painel real publicar antes): o REQ-SOM-2 (#87, o orçamento pelo tamanho da task); o REQ-TET-3 (#135, o total de reprovações à vista); a #165 (REQ-MIU-1, o reload repetido do plugin); a abertura do painel quando a 1ª leitura falha (REQ-PNL-1, parte da #105); e a regra única do Stop e do painel para não pedir o `/loop` antes da 1ª task (REQ-REL-1, o MINOR do review final da GM-34).
- Fora da 2.8.5, ainda na #135: a ação própria `replanejar` e a marca `tardio` no achado novo em trecho antigo; sem versão marcada.
- Sem versão marcada, porque pedem regra nova ou têm causa sem prova: a #150 (itens vencidos em "DEPENDE DE VOCÊ", com spike antes), o que a #153 pede no código (a suíte marcada como cedo rodar no `concluir` e o delta ao revisor) e o item da #154 em que o `integrar` compara a lista de mutações do commit com a gravada.
- Fora desta entrega: o diário viajar com a branch (#102); o encerramento automático por PR de lote (a #97 segue valendo).
- O que o CHANGELOG [2.8.3] listava como adiado segue adiado, sem mudança.

## [2.8.3] — 2026-12-26

Trabalho sem beco (GM-34): a limpeza em 50 % da janela de 1M, a retomada que volta com progresso, as saídas do teto ditas pelo CLI, a guarda que nega a leitura redirecionada para um script e o relógio sem modelo (REQ-REL-1). O que o relógio deixa para a GM-28 está em "Adiado".

### Muda

- **Janela de 1 milhão, limpeza em 50 %** (REQ-TOK-1): duas chaves que só valem juntas, `autoCompactWindow: 1000000` no topo de `.claude/settings.json` do projeto e `contexto.max_tokens: 500000` no `harness.config.json`. Com 500 mil e sem a janela o Claude Code compacta perto de 367 mil, antes da limpeza (número da documentação do Claude Code, não medido aqui). `onboarding.mjs janela --root <d> [--sim]` mostra a prévia, sem mudar nenhum arquivo, e com `--sim` grava o que falta, o settings primeiro, e imprime o `git add` dos dois arquivos; roda na instalação e no `--atualizar` (passo 6c da skill `gabarito-instalar`), não no `gravar` comum nem em `Trocar um item`. Valor que já existe fica como está. Com `autoCompactWindow` menor que 1000000 (ou `auto`) no topo ou em `modelSettings` do projeto, o `max_tokens` não entra e a saída diz o arquivo e a chave que seguram. O padrão do código segue em 200 mil. O cartão da sessão avisa, em 1 linha, quem tem modelo de 1M e falta uma das duas chaves. Provas: `janela-so-le-sem-sim`, `janela-grava-as-duas`, `janela-valor-existente-fica`, `gravar-nao-escreve-a-janela` e `janela-limpa-em-50-por-cento` (`onboarding-janela.test.mjs`) e `cartao-falta-chave-avisa` (`cartao-sessao.test.mjs`).
- **Retomada por progresso** (REQ-TET-2, #132 item 3): a retomada de task em voo sem agente vale 1 vez por trecho sem progresso, e não mais 1 vez por task. O `review.veredito` da task e o `task.concluida` sem `--motivo` devolvem a vez; `task.iniciada` e a reentrega (`concluir --motivo`) não. Duas mortes sem progresso entre elas seguem em `parar nao_conseguiu`, e os perdões de antes (despacho negado, espera declarada, bloqueio, dono e Sombra) não mudam. Provas: `retomada-volta-depois-de-concluida`, `retomada-volta-depois-de-veredito`, `retomada-iniciada-nao-devolve`, `retomada-duas-mortes-no-mesmo-trecho` e `retomada-perdoes-iguais` (`loop.test.ts`) e `retomada-cli-segue-o-proxima` (`retomada-cli.test.mjs`).
- **Saídas do teto ditas pelo CLI** (REQ-TET-1, #132 itens 1 e 2): com `sombra.julga_emendas` ligada em `origin/HEAD` e nenhuma proposta aberta da task, a recusa da Sombra no teto traz a saída (o `emenda propor` com o `--task` e o `--req` da task) em `liberacao.saida` e numa linha `<task>: …` do `aviso`, em qualquer ação do `proxima`; a recusa não libera e a task segue no lote do dono até a emenda ser aprovada, quando a Sombra é perguntada de novo. A saída vale 1 vez por teto; sem ela, a task é do dono. O REPROVADO sem BLOCKER nem MAJOR deixa de valer da rodada 2 em diante: `veredito` recusa com `reprovado_sem_grave`, sem gravar, e a mensagem traz as duas saídas (o revisor aprova com os MINOR no backlog ou reclassifica o achado); na rodada 1 segue aceito. A recusa `sha_diferente` do APROVADO, com a task em revisão, traz a saída em 3 comandos (`reabrir`, `concluir --motivo gate` e `iniciar revisor`), e o revisor revê o commit novo. Provas: `recusa-diz-a-saida` e `recusa-saida-em-qualquer-acao` (`recusa-emenda-cli.test.mjs`), `reprovado-so-com-minor-na-r2-recusa`, `reprovado-so-com-minor-na-r1-aceita` e `sha-diferente-saida-funciona` (`loop-cli-3.test.mjs`).
- **Guarda: leitura redirecionada para script** (REQ-SEG-1): a guarda nega a subagent a leitura que cita um script coberto e redireciona a saída para um arquivo que o node roda (`.js`, `.mjs`, `.cjs`, `.ts`, `.mts` ou `.cts`, em qualquer caixa) ou para um nome sem extensão: sobrescrever o script e criar uma cópia executável. Seguem passando o redirecionamento para arquivo de texto (`.txt`, `.patch`, por exemplo), para `/dev/null` e `2>&1`, e o orquestrador não muda. Provas: `redir-sobrescreve-script-nega`, `redir-copia-executavel-nega`, `redir-leitura-legitima-passa` e `redir-orquestrador-nao-muda` (`guarda-comandos.test.mjs`).
- **Relógio sem modelo** (REQ-REL-1): com o mod ativo, a cada minuto `gates/scripts/relogio.mjs volta` confere o diário e os prazos, sem chamar o modelo, e só abre um turno quando há ação: a do Stop ou uma parada do núcleo. Só a dona da última task iniciada ou assumida é acordada (dona morta: qualquer sessão do checkout; sem dona, ninguém). A memória é 1 ficha por turno aberto, em `.harness/contexto/relogio/`: o mesmo estado volta a abrir um turno 2 h depois, até a 3ª ficha, e a cada 6 h daí em diante; turno que falhou repete em 5, 15, 60 e 120 min, depois a cada 6 h; para o mesmo estado do diário, no máximo 8 turnos em 24 h por ação ou parada; estado novo recomeça a conta, e a 3ª ficha avisa o dono na tela e por notificação. Tudo integrado também é ação: o relógio acorda a entrega até ela ser publicada, encerrada ou devolvida ao dono. O relógio substitui o `/loop` com o mod ativo, e o Stop e o painel não pedem o `/loop` enquanto ele fala. O cartão da sessão diz desde quando o relógio está parado. Sem o mod nada muda: o `/loop` segue como na 2.8.2. Provas: `relogio-propriedade`, `dona-pelo-cli-real`, `sem-dona-cala`, `outra-ocupada-cala`, `parada-fura`, `ficha-prazos`, `esgotou-avisa` e `concluir-acorda` (`relogio.test.mjs`), `relogio-ativo-nao-pede-o-loop` (`relogio-ligacao.test.mjs`) e `relogio-parado-no-cartao` (`cartao-sessao.test.mjs`).
- **Skill do loop**: a retomada volta com progresso e, no teto, o orquestrador segue a saída da recusa (`liberacao.saida` ou o `aviso`) antes de escalar ao dono; a skill pede o `/loop` só sem o mod, ou quando o Stop ou o painel pedirem, e a espera da CI da `main` usa `gh run watch <run>` em segundo plano. O anexo `fila-e-vaga.md` manda fechar a sessão antiga ao trocar de sessão no mesmo checkout: o relógio acorda quem iniciou a última task. Provas: `skill-retomar-volta-com-progresso`, `skill-teto-segue-a-saida-da-recusa`, `skill-loop-so-sem-o-mod` e `skill-entrega-diz-quem-acorda` (`skills-shell.test.mjs`).
- **Fumaça sem `claude` real**: `fumaca-gm34.test.mjs` roda os scripts reais num repositório descartável, sem LLM; a do relógio usa `ps` e `claude` de mentira: `fumaca-gm34-revisor-de-sha-antigo` (`fumaca-gm34.test.mjs`), `fumaca-gm34-executor` (`fumaca-gm34.test.mjs`), `fumaca-gm34-relogio-na-entrega` (`fumaca-gm34.test.mjs`) e `volta-2-8-2` (`fumaca-gm34.test.mjs`).
- Nenhum evento novo no diário.

### Para quem já usa

- A janela de 1M não vem sozinha: sem rodar `gabarito-instalar --atualizar`, a limpeza segue em 200 mil (o padrão do código, onde o projeto não tem `contexto.max_tokens`); com ele, e depois do merge das duas chaves em `origin/HEAD`, a limpeza fica em 500 mil em janela de 1M. Quem só atualizou o plugin vê a linha do cartão da sessão com a chave que falta. O settings do usuário não é lido: quem tem 1M só lá segue com a linha até registrar a janela no projeto.
- O relógio liga com o mod, sem configurar nada, mas o código do mod só muda numa sessão nova (medido na GM-32, `docs/aprendizados/gm32-spike-reload.md`): o relógio liga nas sessões abertas depois da atualização.
- O revisor que terminou num sha diferente do HEAD não precisa do `/liberar`: a recusa do `veredito` diz os 3 comandos, e `fumaca-gm34-revisor-de-sha-antigo` os segue até o APROVADO. A recusa da Sombra no teto não libera: a task segue no lote do dono até a emenda ser aprovada (`recusa-nunca-libera` (`recusa-emenda-cli.test.mjs`)).

### Parcial

- #132 (parcial): entram a retomada por progresso e as saídas do teto com a Sombra, acima; a parada por `orcamento_estourado` segue com o dono até o REQ-SOM-2 (#87), e a issue segue aberta. Testes: `retomada-cli-segue-o-proxima` (`retomada-cli.test.mjs`) e `recusa-diz-a-saida` (`recusa-emenda-cli.test.mjs`).

### Adiado

Nada disso é dado como entregue; cada item entra numa entrega própria.

- Adiado para a GM-28 (REQ-REL-1, com o REQ-REG-3): a mensagem entre sessões (à sessão do registro `idle` com ação pronta), a leitura por conta de vaga e o aviso nativo de ociosidade. Até lá cada sessão de vaga é acordada pelo relógio do próprio mod.
- Adiado para a 2.9.x: o que o CHANGELOG [2.8.2] já listava como adiado, sem mudança.

### Volta

- Voltar à 2.8.2 não pede nada ao diário: nenhum evento novo, e a 2.8.2 lê o diário das fumaças e o da recusa do teto sem `diario_invalido` (`volta-2-8-2`, `fumaca-gm34.test.mjs`; só local, ver "Limites declarados"). Voltam 1 retomada por task em voo e o "escale ao dono" da skill: a task em voo sem agente, com a retomada gasta antes do último `concluir`, para em `nao_conseguiu` e só o dono a solta, com `/gabarito-mestre:liberar`. A recusa da Sombra no teto volta sem a saída (a task é do dono), o REPROVADO só com MINOR da rodada 2 volta a ser aceito, a recusa do `sha_diferente` volta sem os 3 comandos e a leitura redirecionada para script volta a passar a subagent. O relógio some, e o `/loop` volta a ser o que retoma. As duas chaves da janela ficam e continuam valendo: a 2.8.2 já lê `contexto.max_tokens`, e o `autoCompactWindow` é do Claude Code. As fichas em `.harness/contexto/relogio/` ficam no disco, sem uso.

### Limites declarados

- Seguem passando a subagent a cópia do script em arquivo de outra extensão (`.txt`, por exemplo), renomeada depois em outra chamada, e a cópia que não cita o nome do script: a guarda lê o comando que cita o script, não o que vem depois. Os 109 bloqueios indevidos do CHANGELOG [2.8.2] seguem como estavam.
- A `volta-2-8-2` precisa da tag `gabarito-mestre--v2.8.2` no clone: o job `gates` do CI faz checkout sem tags (`.github/workflows/ci.yml`), então lá ela sai `skip` e a prova da volta roda só no clone local.
- O relógio não rodou de ponta a ponta numa sessão `claude` real (o `prompt.submit` em terminal ocioso foi medido à parte): o aceite com sessão real segue por fazer, e a fumaça usa `ps` e `claude` de mentira. A sessão `waiting` por permissão não recebe turno, e a ida dela à fila fica para a GM-28. Outra sessão do mesmo checkout em `busy` cala o relógio até 2 h depois do último progresso, porque `busy` também aparece com um shell em segundo plano.
- Os 367 mil da compactação são o número da documentação do Claude Code, e o par exato projeto × settings do usuário não foi medido.
- Os testes que leem processo ou fazem clone não foram rodados no Linux nesta máquina: o CI roda os testes de gates só no ubuntu, no PR e nos pushes para `main` e `next`.

## [2.8.2] — 2026-12-24

Ver, o que cabe (GM-33): o retorno do agente vira recibo e o resto do relatório vai para arquivo da entrega, a saída do CLI ganha uma forma fixa, a pergunta ao dono pede o motivo, o dono vê a sessão da vaga, a sessão auxiliar não recebe a pergunta (b), o PR de planejamento não publica a entrega e a guarda nega menos o que nunca foi execução (parte segue negada, em "Limites declarados"). O relógio (REQ-REL-1) fica para a 2.8.3; o resto do "Ver" fica para a 2.9.x (seção "Adiado").

### Muda

- **Recibo no lugar do retorno** (REQ-CTX-1): `loop.mjs recibo --de <json> [--mensagem]` valida o recibo `{resultado, sha, bloqueia, proxima, relatorio, faltou}` que o implementador ou o revisor gravou em `.tmp-gabarito/` da própria worktree e imprime o texto que o papel devolve no lugar do relatório de 25 linhas (até 1.200 caracteres quando não há BLOCKER nem MAJOR; com achado não há teto; `--mensagem` gera a de até 400 entre sessões, também sem contar o `bloqueia`, e só o orquestrador a pede). Não grava nada. BLOCKER e MAJOR vão por inteiro, nunca cortados. `concluir` e `veredito` copiam `relatorio-<papel>-r<n>.md` e `recibo-<papel>-r<n>.json` para `.harness/entregas/<id>/relatorios/`, gravam `recibo.gravado` (quando o relatório está lá) e avisam o que faltar (arquivo ausente, recibo inválido, revisor sem `sha`); a falta é aviso, nunca recusa. Com o mod e com loop ativo na entrega da branch (a entrega tem `plano.json`), o retorno (`agent.report`) de qualquer agente, também o que não é do loop, tem o texto inteiro gravado em `relatorios/<id do agente>.md` e o principal recebe o recibo e o caminho; sem loop ativo, se a gravação falha, se há segredo no texto ou se o retorno já é um recibo válido, o texto original segue intacto. Provas: `loop-ciclo-da-task` (`saida-cli.test.mjs`), `relatorio-grava-e-rele` (`mod-relatorio-script.test.mjs`) e `fumaca-gm33-recibo` (`fumaca-gm33.test.mjs`).
- **Saída do CLI em forma fixa** (REQ-CTX-1): todo comando do `loop.mjs`, do `sombra.mjs` e do script de entrega, no sucesso e na recusa, traz `{resultado, sha, bloqueia, proxima, relatorio}` junto dos campos de sempre; nenhum campo de antes some, e o comando que já tinha um campo com um desses nomes mantém o dele (no comando `recibo` o número de achados sai em `bloqueia_total`). O gate reprovado do `integrar` grava o relato inteiro em `relatorios/<task>-gate.txt` e a saída traz 1 linha por falha em `bloqueia` (o `relato` fica como estava). Provas: `loop-gate-reprovado` (`saida-cli.test.mjs`) e `fumaca-gm33-recibo-na-saida` (`fumaca-gm33.test.mjs`).
- **Pergunta ao dono com motivo** (REQ-REG-5): com loop ativo (a entrega da branch tem `plano.json`), a guarda só deixa o `AskUserQuestion` passar se o `header` traz a categoria do dono da D4 (agora com `dona_ilegivel`) ou `sombra:<8 do hash>` de uma decisão `fora_da_regra`; sem isso nega e devolve o `sombra.mjs perguntar` pronto. A conversa que o dono abriu passa sem motivo, na janela do turno dele, e a marca vem do hook novo `prompt-dono.sh` (`UserPromptSubmit`, com ou sem o mod, só com loop ativo; grava só `{sha256, chars}`, nunca o texto, e nunca bloqueia o prompt). Cada pergunta que passa com motivo grava `pergunta.dono`; a conversa do dono, o diário ilegível e o repositório sem plano passam sem gravar. Prova: `sem-categoria-nega-com-o-comando` (`guarda-pergunta.test.mjs`).
- **Ver a sessão da vaga** (REQ-SES-2; REQ-SES-3 em parte): `loop.mjs sessao mostrar <apelido>` abre a aba do `claude attach` na janela da regente só no iTerm, o único terminal que o código aceita (a medição por terminal não foi feita e a aba na janela certa ainda não foi vista em sessão real); nos outros terminais, com a regente em `--bg` ou sem achar a janela, imprime o comando. Uma tentativa por pedido, sem gravar nada, e a sessão da mesma entrega fora do registro (até 5) aparece marcada, só com o comando. O nome que a abertura aplica é `<entrega> <assunto>` (`sessao abrir --entrega <ID> --assunto <t>`) e recusa e-mail, token e nome de pessoa da config; os nomes da regente (`<guarda-chuva> orquestrador`) e do subagent (`<entrega> <task> <papel>`, com ` r<n>` da 2ª rodada em diante) existem como função pronta, ainda sem ligação (REQ-SES-3, parcial). A vaga fechada e aberta de novo para outra entrega abre outra sessão; a sessão da própria vaga em `failed`, sem o id na reserva, sai `vaga_ocupada`, não `nome_em_uso`. Provas: `mostrar-pelo-cli` (`loop-vaga-cli.test.mjs`), `vaga-reaproveitada-pelo-cli` (`loop-vaga-cli.test.mjs`), `vaga-ocupada-em-failed-pelo-cli` (`loop-vaga-cli.test.mjs`) e `iterm-abre-1-aba` (`terminal.test.mjs`).
- **PR de planejamento não publica** (REQ-MIU-1, #97): o PR casado só pelo título da entrega não encerra nem publica; vira aviso no `medir` e no `estado` do painel (com task aberta no plano, o aviso é o de plano aberto, que traz o mesmo comando; com PR da branch da entrega já publicando, não há aviso), com o comando `/gabarito-mestre:encerrar <ID> <n>` que o dono confirma. `/gabarito-mestre:reabrir-entrega` aceita a entrega dada como publicada sem `entrega.encerrada`, e a reabertura faz o PR mergeado antes dela deixar de publicar a entrega. Provas: ver "Issues que fecham" e `titulo-vira-aviso` (`encerramento.test.ts`), que cobre o aviso e o PR da branch que já publica.
- **Sessão auxiliar** (REQ-MIU-1, #99, parcial): a sessão iniciada com `GABARITO_SESSAO_AUXILIAR=1` ganha `auxiliar: true` no `sessao.inicio` e não recebe nem aceita a pergunta (b), pelo painel e pelo `responder`, em qualquer diário (troca de branch, entrega encerrada). Sem a variável, ou com outro valor, a pergunta (b) é a de sempre: `claude -p` sem a variável é sessão comum (ver "Limites declarados"). Provas: `auxiliar-atravessa-as-camadas` (`cartao-sessao.test.mjs`) e `fumaca-gm33-sessao-auxiliar` (`fumaca-gm33.test.mjs`).
- **Guarda sem falso positivo no subagent** (REQ-SEG-1): o revisor roda `mutar` e o implementador roda `mutacoes` pelas formas que a skill ensina; leitura que cita o script do loop ou o de entrega passa, com filtro depois do pipe (lista fechada: `cut`, `sort`, `uniq`, `tr`, `jq`), glob nu e aspas (com o comando inteiro em leitura), `git grep` e `git ls-files`; a palavra "entrega" em texto passa. Seguem negados: rodar o script de entrega em qualquer forma, `liberar` por subagent, papel trocado, outra worktree, leitura ligada a shell ou a execução, `tee`, `sed -i`, `sort -o` e `cp`. Medido (MA-5): dos 454 bloqueios reais a subagent, 297 eram indevidos; depois da T47, 188 passam e 109 seguem negados por engano (ver "Limites declarados"). Provas: `mutar-do-revisor-passa` e `rodar-entrega-nega` (`guarda-falso-positivo.test.mjs`).
- **Fumaça sem `claude` real**: `fumaca-gm33.test.mjs` roda os scripts reais num repositório descartável: `fumaca-gm33-espera` (`fumaca-gm33.test.mjs`), `fumaca-gm33-recibo` (`fumaca-gm33.test.mjs`), `fumaca-gm33-recibo-na-saida` (`fumaca-gm33.test.mjs`) e `fumaca-gm33-sessao-auxiliar` (`fumaca-gm33.test.mjs`).
- Evento novo, ignorado com aviso pela 2.8.1: `dono.prompt` (a marca do prompt do dono; não conta como progresso do loop nem abre a pendência de aprendizado).

### Para quem já usa

- O agente que devolvia o relatório inteiro devolve o recibo: grave `.tmp-gabarito/relatorio-<papel>-r<n>.md` e `recibo-<papel>-r<n>.json` e valide com `recibo --de`. Os agentes e `reference/prompts.md` já pedem isso. Com o mod e loop ativo na entrega da branch, o retorno de qualquer agente (também o que não é do loop) vira recibo: o texto inteiro fica em `.harness/entregas/<id>/relatorios/<id do agente>.md` (`-2`, `-3` se o mesmo agente volta).
- Com loop ativo, o `AskUserQuestion` sem categoria do dono é negado e a mensagem traz o comando da Sombra. Em repositório sem plano da entrega nada muda.
- O hook `UserPromptSubmit` novo (`prompt-dono.sh`) vem no `hooks.json` do plugin; sem `node` ou sem a guarda ele só avisa em `stderr` e o prompt segue.
- O PR de planejamento com o ID no título deixa de encerrar a entrega sozinho: o aviso diz o comando `encerrar` para confirmar quando o PR for mesmo o dela.

### Issues que fecham

Cada issue fecha só com o teste que a reproduz verde.

- #97: o PR casado só pelo título (planejamento) não publica a entrega, e o `parar` não recusa `entrega_publicada`. Testes: `pr-de-planejamento-nao-publica` (`encerramento.test.ts`) e `pr-de-planejamento-nao-publica` (`entrega-encerrada-cli.test.mjs`).

### Parcial

- #99 (parcial): só a sessão auxiliar sem a pergunta (b) entra na 2.8.2. Teste: `auxiliar-sem-pergunta` (`perguntas.test.ts`). Ficam REQ-REG-3 e REQ-REG-4 (o caminho oficial do comando do dono), para a 2.9.x; a issue segue aberta.

### Adiado

Nada disso é dado como fechado; cada item entra numa entrega própria.

- Adiado para a 2.8.3: o relógio (REQ-REL-1), com a retomada automática por ele. Até lá a retomada segue pelo `/loop` dinâmico, como na 2.8.1.
- Adiado para a 2.9.x: o pedido de permissão visível (REQ-GRD-2; #111 e #114, em parte), o painel rápido (REQ-PNL-1; #105), o agente retomado e esquecido (REQ-DNO-3; #103), o painel de progresso geral (REQ-PNL-2) e, do REQ-MIU-1, a entrada da primeira coluna (#75) e o `herdar` (#86).
- Adiado para a 2.9.x: o resto da regência (REQ-REG-1, REQ-REG-3, REQ-REG-4, REQ-REG-8, REQ-REG-9 e REQ-AMB-1), que fica nas issues #99 e #114.

### Volta

- Voltar à 2.8.1 só sem task em voo. O evento `dono.prompt` é ignorado com aviso (a 2.8.1 o lê como evento de versão mais nova e pede para atualizar o plugin), e sem ele a pergunta ao dono volta à regra de antes, sem o motivo. A categoria `dona_ilegivel` é nova: um `pergunta.dono` com ela já gravado tem forma inválida para a 2.8.1, que não a conhece. O recibo some da saída do CLI e os campos de antes ficam. `sessao.inicio.dados.auxiliar` passa a ser ignorado e a pergunta (b) volta à sessão auxiliar. O mod volta a entregar o texto inteiro do retorno do agente; o que já está em `relatorios/` fica no disco, sem uso. O PR só de título volta a publicar a entrega. A guarda volta a negar as leituras de antes. O `/loop` não muda: a 2.8.2 não traz o relógio.

### Limites declarados

- Os 109 bloqueios indevidos que seguem: comando com `export`, atribuição, `time`, `timeout`, `find`, `echo`, `$VAR`, `${…}`, `$(…)`, crase ou heredoc junto da citação do script continua negado a subagent (limite declarado na guarda).
- A guarda ainda não barra o redirecionamento da saída de uma leitura para um arquivo fora das áreas de integridade (`.harness/**`, `tools/gabarito-gates/**` e a raiz do plugin, onde segue negado). Fica para corrigir na próxima versão. Isto é um furo, diferente dos 109 acima, que são negações a mais.
- `claude -p` sem a variável `GABARITO_SESSAO_AUXILIAR=1` segue como sessão comum: o SessionStart não mostra o `-p` (não medido), então a marca é só a variável.
- `sessao mostrar` abre a aba só no iTerm; os outros terminais recebem o comando impresso. A medição por terminal não foi feita, nem a da aba na janela certa em sessão real.
- Os nomes da regente e do subagent (REQ-SES-3) existem como função, sem ligação: a abertura só aplica `<entrega> <assunto>`. A ligação está no backlog, sem versão prometida.
- Com o mod e loop ativo, a resposta da Sombra também chega ao principal como recibo, com o JSON cortado: o `resposta.json` sai do arquivo em `relatorios/`, como a skill do loop ensina. Prova: `sombra-pelo-recibo-registra` (`skills-shell.test.mjs`).
- A fumaça roda sem o `claude` real. O aceite com sessão real (a conversa do dono sem motivo no turno dele, o retorno de agente chegando como recibo, a aba abrindo na janela certa) segue por fazer.
- O hook `prompt-dono.sh` é fail-open: sem `node` ou sem a guarda a marca não grava, e a pergunta seguinte cai na regra geral, que pede o motivo.
- Os testes que leem processo ou fazem clone não foram rodados no Linux nesta máquina: o CI roda os testes de gates só no ubuntu (o macos cobre o instalador e os hooks), no PR e nos pushes para `main` e `next`.

## [2.8.1] — 2026-12-23

Confiar, o resto (GM-32): a pausa e a espera pelo CLI, o `mutar` e o `mutacoes`, o `integrar` com merge e com os recursos da task, o gate que conta o Playwright, a saída para a dona sem processo legível e o pouso que limpa com subagente já entregue. "Ver" (REQ-DNO-3, GRD-2, REG-5, REL-1, CTX-1, SES-2 e 3, PNL-1 e 2 e o resto do MIU-1) chega na 2.8.2.

### Muda

- **Pausa pelo CLI** (REQ-GRD-3): `node "${CLAUDE_PLUGIN_ROOT}/gates/scripts/pausa.mjs" pausar --motivo <t>` e `pausa.mjs retomar`. O autor que o CLI grava é sempre `orquestrador`; `dono` só sai do mod e do hook de `/gabarito pausar` (sem o mod, `/gabarito-mestre:gabarito pausar`). Sob a pausa do orquestrador a Sombra segue lendo (`Agent`, `Read`, `Grep`, `Glob`) e nenhum outro papel roda; sob a do dono nada passa. O CLI nunca desfaz nem troca a pausa do dono: `pausar` diz "já pausado pelo dono" e `retomar` recusa `pausa_do_dono`. O painel mostra `PAUSADO` e a pausa do orquestrador não vai a "depende de você".
- **Espera declarada** (REQ-ESP-1): `loop.mjs esperar --motivo <recurso|dependencia|coordenacao|suite_longa> --ref <r> --ate <HH:MM|ISO> [--task <T>]`, no máximo 4 h, e `loop.mjs esperar --encerrar <motivo> [--task <T>]`. Espera não é parada: o `proxima` devolve `esperar` com `espera_declarada`, o Stop cala e o painel mostra `AGUARDANDO` com o prazo; ela vence sozinha. O mesmo motivo renova até 2 vezes; a 3ª renovação vai à Sombra (`--decisao <hash>`). A espera da entrega, com nenhuma task em voo (T1 pendente ou concluída), não segura a ação livre: o `proxima` segue devolvendo `despachar` (implementador ou revisor), o Stop cala e o painel mostra `AGUARDANDO`. Nunca cala uma parada do dono: sob a espera ou a pausa do orquestrador o `loop.parar` vigente sai do rótulo `PAROU` (que fica em `AGUARDANDO` ou `PAUSADO`) mas segue em "depende de você" e no ATENÇÃO como "parado há N min", qualquer que seja o motivo; só some com progresso depois dele, com a pausa do dono ou quando o próprio painel vê a cura.
- **`mutar` e `mutacoes`** (REQ-GRD-4, REQ-GRD-5): `loop.mjs mutar <task> (<nome> | --arquivo <json>)` roda a mutação num espelho descartável, no sha do último `task.concluida`, depois do teste basal e com o restauro de banco; só `morta` conta como prova (`viva`, `nao_provada` e `basal_vermelho` saem com rc 1). O revisor deixa de editar arquivo protegido (um workflow, por exemplo). `loop.mjs mutacoes <task> --de <arquivo>` grava a lista inteira da task; só cria ou acrescenta, e trocar ou remover é emenda. A guarda libera o `mutar` ao revisor e o `mutacoes` ao implementador, só da worktree da própria task; os agentes, o `reference/prompts.md` e a skill de review o ensinam.
- **`integrar`** (REQ-GAT-1, REQ-GAT-3, REQ-GAT-4): task com merge da linha principal integra com `--rebase-merges` (ou sem rebase, se a base já é ancestral) e recusa o merge à mão que o rebase refaria; `mutacoes_divergentes` recusa quando a lista de mutações da base mudou e difere da revisada, e o revisor vê o que entrou por `mutacoes`; os `recursos` da task chegam ao gate, que restaura antes de medir o recurso que um gate morto deixou sujo (gate vivo: `recurso_em_uso`); mutação de banco que nasce com a task, sem restauro, recusa (`mutacao_sem_restauro`).
- **Plano e gate** (REQ-GAT-1, REQ-GAT-2): `gates.banco` e `recursos` da task entram no `plano-executavel`, que também recusa título de task acima de 40 colunas; o gate conta o resumo do Playwright e a linha com prefixo de monorepo, soma a cadeia e guarda a suíte verde por árvore, comando, recursos e ambiente.
- **Dona sem processo legível** (REQ-DNO-1): o item `dona_ilegivel` aparece em `loop.mjs fila listar` e no painel, do dono e nunca da própria dona; o dono digita `/gabarito-mestre:liberar <task>` e a task volta ao destino dela, e o aviso do Stop e as recusas citam a sessão da dona (`claude --resume <id>`). `assumir` separa `claude agents` lento ou com erro (`agentes_sem_resposta`: repita) de `claude` fora do PATH (`claude_ausente`), e a recusa `dono_vivo` oferece `esperar --motivo coordenacao`.
- **Pouso** (backlog 394): o subagente `waiting` que já entregou não segura mais o `/clear` automático (vale `taskStatus: completed`, ou o hand-back depois do último `running`), e a conta de tentativas só zera com a limpeza confirmada pela base abaixo de `x` (evento novo `sessao.limpa`).
- **Fila**: a consulta que já tem decisão do mesmo hash não conta como pergunta aberta; `abrir` e `fechar` refeitos resolvem a operação que falhou; emenda que cria o REQ pergunta à Sombra por `--task`, não por `--req`.
- **Skill `gabarito-loop`**: ensina a declarar e encerrar a espera (com `--ref` e `--ate`) e a pausar e retomar pelo CLI.
- **Recarga do plugin pelo mod** (REQ-POU-1): depois de um `claude plugin update`, o mod roda `reload-plugins` sozinho, uma vez por versão em cada processo (a marca é do processo, não da conversa: o `/clear` não refaz; duas sessões são dois processos, e a recarga de uma não cala a outra nem a falha numa cala as demais; o `$.store` não guarda marca), quando a sessão está interativa, sem task em voo e sem pouso pendente (a versão instalada é a da entrada do registro que vale para a sessão: a project deste repo, senão a user; ambígua ⇒ não recarrega; o aviso "recarregado" só sai se a releitura confirmar a versão nova; falha ⇒ aviso com `/reload-plugins`, sem repetir). Skills, agentes e hooks passam à versão nova sem o dono digitar o comando; o código do próprio mod só muda numa sessão nova (medido, `docs/aprendizados/gm32-spike-reload.md`).
- Eventos novos, ignorados com aviso pela 2.8.0: `pergunta.dono`, `recibo.gravado`, `aviso.sessao` e `sessao.limpa`.

### Para quem já usa

- `gates.banco` (padrões de arquivo de banco) e `recursos` na task são chaves novas e opcionais: sem elas o `abrir` e o `integrar` se comportam como na 2.8.0. Com elas, mutação em arquivo de banco sem `restaurar` recusa já no `abrir`.
- Subagent que precisava gravar mutações da task passa a usar `mutacoes`; o revisor roda `mutar` em vez de editar o arquivo.
- `.harness/PAUSAR` sem autor, antigo ou ilegível continua sendo do dono: o CLI não o retoma. Para pausar de dentro do loop use `pausa.mjs pausar --motivo <t>`.
- A espera vigente do dono ou do orquestrador mostra `AGUARDANDO`; ela nunca esconde uma parada do núcleo que pede o dono.

### Issues que fecham

Cada issue fecha só com o teste que a reproduz verde.

- #80: a mutação suja o banco e o gate o devolve limpo, com 2 mutações do mesmo arquivo em seguida. Testes: `cadeia-sql` (`gate-restauro.test.mjs`) e `fumaca-gm27-integra-e-restaura` (`fumaca-gm27.test.mjs`).
- #84: o `plano-executavel` recusa o título longo de task. Teste: `titulo-41-colunas-recusa` (`plano-executavel.test.mjs`).
- #89: a espera declarada vale igual no `proxima`, no Stop, no mod e no painel, e vence sozinha. Testes: `espera-igual-nas-4-camadas` (`costura-camadas.test.mjs`) e `fumaca-gm32-espera` (`fumaca-gm32.test.mjs`).
- #96: o gate conta o Playwright e soma a cadeia. Testes: `playwright-cada-campo` (`gate-contagem.test.mjs`) e `cadeia-soma-os-tres` (`gate-contagem.test.mjs`).
- #106: o recurso que um gate morto deixou sujo é restaurado pelos `recursos` da task no `integrar`. Testes: `recursos-da-task-no-integrar` (`costura-camadas.test.mjs`) e `fumaca-gm32-recursos` (`fumaca-gm32.test.mjs`).
- #117: a task com merge integra sem perder o commit da linha principal. Teste: `task-com-merge-ate-integrada` (`loop-integrar.test.mjs`).
- #118: a pausa do orquestrador pelo CLI, com a Sombra lendo e o `PAUSADO` no painel, e a do dono que o CLI não desfaz. Testes: `fumaca-gm32-pausa` (`fumaca-gm32.test.mjs`) e `cli-pausar-nao-troca-o-autor-do-dono` (`pausa.test.mjs`).
- #119: o revisor muta pelo CLI, num espelho, e a worktree não muda. Testes: `mutar-morta-pelo-cli` (`loop-mutacoes.test.mjs`) e `fumaca-gm32-mutar-workflow` (`fumaca-gm32.test.mjs`).
- #120: o implementador grava as mutações da task pelo CLI, só criando ou acrescentando. Teste: `mutacoes-cria` (`loop-mutacoes.test.mjs`).
- #121: o `integrar` recusa mutações que divergem da base e diz quais faltam ou mudaram. Teste: `divergente-lista-faltam-e-mudaram` (`loop-integrar.test.mjs`).
- #124: a fila só monta `--req` quando a spec já tem o REQ; a emenda que o cria pergunta à Sombra por `--task` (T43). Teste: `reancorar-emenda-fora-da-spec` (`fila.test.ts`).

### Volta

- Voltar à 2.8.0 só sem task em voo, sem pausa do orquestrador, sem espera vigente e sem recurso sujo. Os eventos novos (`pergunta.dono`, `recibo.gravado`, `aviso.sessao`, `sessao.limpa`) são ignorados com aviso. A pausa nova é lida como pausa e só o dono a tira. A 2.8.0 lê `espera.declarada`, mas não tem `esperar --encerrar`: a espera vigente segura até vencer, por isso a volta exige "sem espera vigente". `gates.banco` e `recursos` da task voltam a ser ignorados no `abrir`, e o pouso volta a contar o subagente `waiting` que já entregou.

### Limites declarados

- O hand-back que o pouso lê não vê subagente que entregou fora do loop: o pouso pode limpar enquanto um subagente entregue ainda tem trabalho em 2º plano, e o 2º relatório chega a uma conversa limpa (o 1º já está no diário). O valor real de `taskStatus` ao vivo não foi medido; sem ele a marca do hand-back sustenta a regra.
- `agentes_sem_resposta` manda repetir: com `claude agents` sempre lento o `assumir` nunca anda; o dono vê o comando e a causa.
- Suspeita, não medida: a recusa de `-p`, `--print` e sessão de SDK nos hooks do dono (`/gabarito pausar|retomar`, `/gabarito-mestre:liberar`). Se o aplicativo desktop rodar como SDK, o dono no desktop não pausa pelo hook nem libera dona ilegível: a saída é o terminal (MA-5, sem medida).
- Os hooks do dono `emenda`, `aprovar`, `responder` e `comando-dono` não recusam `-p` (da 2.8.0); fica para a MA-5.
- O corte do nome do processo em 15 caracteres vale só para o Linux; no macOS o nome vem inteiro.
- Sob o mesmo usuário do sistema, um `node -e` com o script do hook do dono e um JSON falso grava a mesma pausa: o núcleo não distingue (evita acidente, não ataque).
- Restauro e conferência continuam sendo comandos do projeto: o gate confere o código de saída e a repetição, não o conteúdo do banco. A trava de recurso entre gates simultâneos (REQ-PAR-2) é da GM-29.
- A costura e a fumaça rodam sem o `claude` real. Pausa e retomada sem clique, `mutar` de workflow pelo revisor real, pouso com subagente entregue e a medida da espera no projeto piloto são o aceite com sessão real, ainda por fazer.

## [2.8.0] — 2026-12-21

Confiar (GM-27, recorte de 21/12): o subagent só roda o que a lista do papel permite, cada task em voo tem uma dona e só ela mexe nela, e o gate devolve limpo o recurso que a mutação suja. A pausa e a espera pelo CLI, o `mutar` e o `mutacoes` e o resto da lista chegam na 2.8.1.

### Muda

- **Guarda por papel** (REQ-SEG-1): subagent só roda dos scripts de estado o que a lista do papel diz (consultas como `loop.mjs aprendizados`, `fila listar` e `vaga listar`); comando vazio, nome desconhecido, `$` ou glob nega. Citar o comando em `git commit -m "<texto>"`, em `ls <caminho>` ou em `grep`/`rg` já não nega por engano. Flag antes do subcomando (`vercel --scope t promote x`, `gh -R o/r pr merge 1`) tem o mesmo veredito que sem a flag, e `git remote -v` e `get-url` são leitura.
- **Posse nos comandos do dono** (REQ-SEG-1): `responder`, `comando-dono`, `aprovar-spec`, `emenda-dono` e `liberar-teto` recusam a cópia da conversa (sessão sem a posse da vaga); o diário não muda.
- **Ref de origem** (REQ-SEG-2): `loop.mjs refs preparar` cria só a ref de origem que falta e nunca move uma que existe. O cartão da sessão, o doctor e o `abrir` avisam quando ela falta, com o comando.
- **Dona da task** (REQ-DNO-1, REQ-DNO-2): `iniciar` grava em `task.iniciada` a dona (`dono`: sessão, `pid`, início e os 12 primeiros dígitos do sha256 da pasta de config, nunca o caminho). `proxima`, o Stop, o mod e o painel leem a mesma dona pela mesma regra: a sessão que não é a dona (um `claude -p` auxiliar no mesmo clone) só avisa, não reabre, não para e não grava; a dona segue pelo `continuar` depois do `/clear`. `loop.mjs assumir <task>` troca a dona quando ela morreu ou o evento não a traz, com a prova no diário (`task.assumida`).
- **Recurso restaurado pelo gate** (REQ-GAT-1): `gates.restaurar` (arquivo, recurso, comando, conferir) e, na mutação, `recurso` e `restaurar`; o gate restaura o recurso depois de cada mutação e confere. Se não restaurar, marca o recurso como sujo na pasta de estado, e `loop.mjs recurso limpar <nome>` tira a marca depois da conferência. A mutação só se aplica com o teste basal verde.
- **Skill `gabarito-loop`**: ensina `continuar` e `assumir` e a saída de cada recusa do `assumir` (`fila-e-vaga.md`); sem saída, espere a dona ou peça ao dono.

### Para quem já usa

- `task.iniciada` antiga, sem `dono`, passa a pedir `assumir <task>`: o `proxima` e o Stop o pedem, o mod não reabre nem para por ela, e o painel a conta como em voo, sem trava. Rode `assumir` na sessão que vai seguir a task.
- `iniciar` pede a sessão (`--sessao` ou `CLAUDE_CODE_SESSION_ID`); sem ela recusa `sessao_ausente` e nada é gravado. Passe a sessão em todo comando.
- Subagent perde comandos: o que não está na lista do papel é negado. Quem precisava do `loop.mjs` de dentro do agente passa a fazê-lo pelo orquestrador.
- `continuar` dá 1 `block` no Stop e nunca conta para o `loop.parar`; `assumir` conta.
- `gates.restaurar`, `recurso` e `restaurar` são chaves novas e opcionais: sem elas o gate é o de antes.

### Volta

- Voltar à 2.7.3 só sem task em voo e sem recurso sujo: a 2.7.3 não conhece `assumir`, não lê a marca de sujo e ignora `gates.restaurar`, `recurso` e `restaurar` (o banco volta a ficar mutante: tire as mutações de banco antes de voltar). Os tipos novos de evento são ignorados com aviso e o `dono` de `task.iniciada` também; o estado por task do diário novo é o mesmo sem eles.

### Limites declarados

- A 2.8.1 traz o resto da lista: pausa, espera declarada, `mutar`, `mutacoes`, recursos da task no `integrar` e a saída para dona ilegível. Na 2.8.0, task em voo com dona sem processo legível só sai pela própria dona: volte à sessão dela (`--resume`) ou peça ao dono.
- O `/clear` automático do mod falha em 2 casos medidos (agente `waiting` contado como vivo, e a conta de tentativas que soma pousos que já limparam): está no backlog (MAJOR GM-27, pouso). Nesses casos peça o `/clear` à mão.
- Evita acidente, não ataque do mesmo usuário. Nome de script montado por variável ou glob segue sem ser visto pela guarda.
- Desktop não foi medido (MA-5): sem processo legível a dona conta como viva e só o mesmo `sessionId` a reconhece. Um `pid` legível que mude com a sessão viva daria falsa prova de morte; não medido.
- Entre tasks, sem nada em voo, o Stop de uma sessão auxiliar ainda conta.
- `assumir` sobre evento sem `dono` recusa quando há `claude` vivo de conta desconhecida, mesmo em outro projeto.
- Projetos nascidos do mesmo modelo ou fork têm o mesmo commit raiz: se também derem o mesmo nome ao recurso, dividem a marca de sujo.
- O nome do script é casado pelo arquivo: um `loop.mjs` do próprio projeto também é negado a subagent quando seguido de subcomando. `claude --bg --resume` sem o `--settings` da vaga continua parecendo sessão comum.
- Restauro e conferência são comandos do projeto: o gate confere o código de saída e a repetição, não o conteúdo do banco. A trava de recurso entre gates simultâneos não é desta versão.

## [2.7.3] — 2026-12-20

Painel mais rápido com a máquina ocupada.

### Corrige

- **Painel** (`gates/scripts/painel.mjs`): o estado rodava 1 `git log` por entrega e por worktree só para datar o `plano.json` (102 de 111 chamadas do git) e passava dos 5 s que o mod espera com a máquina ocupada. A data agora só é consultada quando as versões do `plano.json` diferem entre worktrees, o único caso em que ela desempata. Medido com carga 34: 4,7 a 5,6 s antes, 1,0 a 1,4 s depois.

### Para quem já usa

- Nada muda de uso. Com versões iguais do plano em todas as árvores, `linhas[].origem` aponta para a árvore atual; nenhum consumidor lê esse campo.

## [2.7.2] — 2026-12-19

Fila do orquestrador, sessão aberta uma vez só e aviso de implementador grande (GM-31). O `proxima` passa a pôr na fila o que hoje se perdia (dúvida técnica, emenda, teto de rodadas, operação que falhou), a Sombra trata o que é dela, e `sessao abrir` vira o único caminho para abrir uma sessão auxiliar.

### Muda

- **Fila do orquestrador** (REQ-FIL-1): cada item tem id, tipo (`duvida`, `emenda`, `teto`, `operacao`), responsável efetivo (`orquestrador`, `Sombra` ou `dono`), as tasks que segura e o evento que o fecha. `proxima` devolve `resolver {itens, junto}` com o que é do orquestrador e da Sombra e, no mesmo retorno, o que o `proxima` teria dado sem a fila (revisão, correção, tasks livres): a fila nunca congela o resto. Dúvida e operação do dono aparecem em `loop.mjs fila listar` e no painel, não no `lote` (`esperar` com motivo `fila` quer dizer isso); teto e emenda do dono saem também no `lote`. Comandos novos: `loop.mjs fila listar` e `loop.mjs fila resolver <sessao>:<seq> --resultado <t>` (recusa item do dono e item da Sombra).
- **Dúvida com categoria** (REQ-FIL-1): `anotar --tipo duvida` aceita `--categoria` (`tecnica`, `regra_negocio`, `custo`, `credencial`, `producao`, `apagar_dado`) e `--task`; `tecnica` exige `--task` e vai à Sombra, as outras ao dono. O evento novo é `duvida.aberta`. Também são novos `operacao.falhou`, `sombra.falhou`, `duvida.recategorizada`, `fila.consultada` e `fila.resolvida`.
- **A Sombra no teto e na emenda** (REQ-FIL-1): com a Sombra ligada, `proxima` devolve `resolver` em vez de `parar teto_rodadas`, e a Sombra decide o teto e a emenda pela mesma fila. Resposta `fora_da_regra` ou 2 falhas da Sombra no mesmo item passam o item ao dono, que segura só a task citada. A decisão da Sombra sobre emenda traz `julgamento` (`aprovar` ou `rejeitar`) em campo próprio; o comando nunca é deduzido do texto.
- **Stop e REQ-STP-3 da GM-23** (decisão da Sombra 45e59319): a 3ª cláusula do REQ-STP-3 (no teto, o Stop só avisa) foi substituída pelo REQ-FIL-1. No teto o Stop agora pede a pergunta à Sombra: bloqueia na 1ª vez e só avisa na repetição sem mudança; fechar um item conta como progresso. O mod deixa o `Agent` da Sombra passar acima do limite de contexto só quando não há pouso possível.
- **Painel** (REQ-FIL-1): "fila do orquestrador: N" e "só você decide: N" numa linha própria, depois do ATENÇÃO e da reserva da decisão e antes do RECENTE; o item do dono traz opções, recomendação e idade.
- **Sessão auxiliar aberta uma vez só** (REQ-SES-1): `loop.mjs vaga registrar|listar` guarda clone, conta e recursos na pasta de estado da máquina (`XDG_STATE_HOME` ou `~/.local/state`); `loop.mjs sessao abrir|fechar|recuperar|assumir` é o único caminho. Reserva exclusiva da vaga com token e prazo; a sessão só vale pelo estado em `claude agents --json --all`, nunca pelo código de saída. Máximo de 2 tentativas por vaga e 6 aberturas por hora na máquina. Com o token da vaga, cópia, `claude -p` filho ou sessão sem posse não trabalha: a guarda nega escrita, Agent e Bash fora de uma lista de leitura, o CLI nega todo comando que grava estado, e o Stop e o mod não gravam por ela. Pasta sem confiança recusa com o passo (o CLI nunca edita a confiança). `fila`, `vaga` e `sessao` nascem negados a subagent.
- **Aviso de implementador grande** (REQ-TOK-1): o implementador cujo contexto passa de `contexto.aviso_subagent` (250 mil tokens, em `harness.config.json`) grava `subagent.contexto`; o subagent não pousa, e a medição guia o corte da task no plano seguinte.
- **Skill `gabarito-loop`**: ensina o `resolver`, o `--categoria` e a vaga; o detalhe do teto, da vaga presa e 6 trechos cortados na 2.7.1 foram para `skills/gabarito-loop/fila-e-vaga.md`. Continua com 80 linhas e até 20.945 bytes.

### Para quem já usa

- Nenhum comando atual muda de uso. `anotar --tipo duvida` aceita `--categoria`; sem ela, avisa e a dúvida fica com o dono, como antes. Dúvida antiga, sem categoria, continua com o dono e não segura task.
- Com a Sombra ligada, `proxima` devolve `resolver` em vez de `parar teto_rodadas`; a fila aparece no painel.
- Mesmo sem a Sombra, `integrar` ou `abrir` que falha agora entra na fila: segura a task citada e o `proxima` devolve `resolver`. Se repetir o comando deu certo e o item continua lá, feche-o com `loop.mjs fila resolver`.
- `contexto.aviso_subagent` 250000 é chave nova de config, lida de `origin/HEAD` como as outras `contexto.*`.

### Volta

- Voltar à 2.7.1 só sem task em voo **e** com a fila vazia. A 2.7.1 não mostra `duvida.aberta` e pode repetir um `loop.parar`. Feche as vagas antes (`sessao fechar`): a 2.7.1 não conhece a pasta de estado da vaga.

### Limites declarados

- A vaga evita acidente, não ataque do mesmo usuário; vale só na mesma conta; conta diferente é recusada até ser medida.
- Medida em `--bg`: a sessão aberta perde os conectores da conta, mas não `claude-in-chrome` nem `easel`.
- Nome de sessão parada continua ocupado.
- A recusa de cópia vale para sessão que carrega o token da vaga. `claude --bg --resume` da dona sem o `--settings` da vaga cria uma cópia que a guarda trata como sessão comum: ela trabalha e grava no diário da entrega (medido no aceite). Não abra cópia da dona à mão.
- `--mcp` da vaga com servidor remoto que exige login não foi medido: confira o login desse servidor antes de depender dele na vaga.
- Config de permissão administrada não é conferida.
- 60 s de espera da posse, 2 tentativas por vaga e 6 aberturas por hora são escolha, sem medida.
- Com 2 ou mais tasks em voo, o `subagent.contexto` é gravado sem a task e o `proxima` não avisa do implementador grande.
- A comparação de tokens por task, limpezas por entrega e reprovação na 2.7.1 não é código desta entrega; segue como medição de uso. Os achados MINOR dos reviews estão em `docs/backlog.md`.

## [2.7.1] — 2026-12-18

Estanca o desperdício de contexto e de tempo do loop (GM-26). O pouso passa a medir a conversa em tokens, o `iniciar` deixa de abrir task com o `/clear` pendente, a conversa suja registra o que decidiu antes de ser limpa, a Sombra deixa de travar por detalhe de formato e o onboarding deixa de adotar conector sem pedido. O release e a virada `next ⇒ main` seguem sob ordem do dono.

### Muda

- **Limite de contexto em tokens** (REQ-TOK-1; `limite-contexto.ts`, uma função só para o mod, o `proxima`, o Stop, o painel e o `responder`): o pouso dispara em `contexto.max_tokens` (padrão 200 mil) ou em X % da janela (`GABARITO_POUSO_X`, padrão 50), o que vier primeiro, e o limite nunca passa de `max_tokens`. Chaves novas em `harness.config.json`: `contexto.max_tokens` 200000, `contexto.folga_min` 40000, `contexto.margem_base` 60000 e `contexto.teto_janela_pct` 75. Ausente vale o padrão, sem aviso; valor inválido vale o padrão com aviso. Só vale a config de `origin/HEAD`. Sem tokens na leitura do contexto, vale só a porcentagem, com aviso.
- **Base medida no fim do primeiro turno** (REQ-POU-1; mod): depois de um `/clear` (ou de início sem conversa anterior), o mod grava `.harness/contexto/base.<sessao>.json` `{tokens, janela, em}` no fim normal do primeiro turno em que rodou `proxima`. Leitura no meio desse turno é parcial: grava `aguardando: true`, o painel mostra "medindo" e nada pousa nem vira zero. Retomada e `compact` não são conversa limpa. Com folga menor que `folga_min`, o limite da sessão vira a base mais `margem_base`, até `teto_janela_pct` % da janela e nunca acima de `max_tokens`.
- **Base alta** (REQ-POU-1): sem despacho, a conversa limpa uma vez; se a seguinte repetir sem evento de task entre as duas, `proxima` devolve `parar` com `motivo: contexto_base_alto`, `base`, `limite`, `janela`, `compoe` e `saida`. Revisão, correção e integração seguem; só task nova espera. A `saida` diz o que destrava (a chave e o valor que bastam, ou reduzir a base) e vale só para a config de `origin/HEAD`: mudar `contexto.*` no seu branch não destrava. O Stop e o painel mostram o mesmo texto.
- **`iniciar` confere o pouso** (REQ-POU-1; #91, #92): recusa `pouso_pendente` (todo papel), `contexto_acima_do_limite` (menos o revisor) e `contexto_base_alto` (só o implementador), antes de gravar. Despacho negado depois do `iniciar` grava `despacho.negado` e a retomada seguinte da task não conta.
- **Conversa suja pousa só depois do `decidido`** (REQ-POU-1): sem base medida e acima do limite, `proxima` devolve `{pousar, antes: "decidido"}` e `pousar` recusa `decidido_pendente`. Comando novo `loop.mjs decidido (--texto <t> | --nada) [--sessao <id>]` grava `conversa.decidida` (1 linha, até 1000 caracteres); a linha "Decidido nesta conversa" entra no instantâneo. A guarda nega o comando a subagent. O Stop pede o comando em vez de esperar o mod.
- **Prompt do `/loop` vira ponteiro** (REQ-TOK-1): `pousar` devolve `prompt_loop` (até 300 caracteres: a entrega e o comando `proxima`); o estado vem do `proxima`, não do instantâneo.
- **Painel e `responder`** (REQ-TOK-1): o painel mostra "pouso em N%" com o limite em tokens, "medindo" na leitura parcial, o motivo da base alta em ATENÇÃO e o teto no DEPENDE; "adiar" no `responder` adia em pontos do limite em tokens.
- **Sombra sem beco** (REQ-SOM-1; #79, #85, #100, #101): REQ em item de lista (`-`, `*`, `+`) acha o trecho; `registrar` recusa liberação sem `libera` booleano; a liberação de teto não exige o texto do REQ; REQ da task sem parágrafo na spec vira aviso (`abrir` e `perguntar --task`), não recusa.
- **O planejamento fica no repositório** (REQ-ONB-1): o padrão é `fluxo.ferramenta: "arquivos"` com `mcp: null`; conector da conta ou do `.mcp.json` nunca é adotado nem vira pergunta, e a prévia só diz em 1 linha que há conector. Ferramenta externa entra por `trocar planejamento`. Config já gravada não muda; o `--atualizar` avisa em 1 linha como trocar quando uma ferramenta externa foi adotada sem escolha registrada.
- **Skill `gabarito-loop`**: ensina o `prompt_loop`, o `decidido` antes do pouso, o `contexto_base_alto` e as recusas do `iniciar`. Não passa dos 20.945 bytes da 2.7.0. `reference/adocao.md` ganha a tabela `contexto.*` e o peso medido dos conectores (63,7 mil tokens numa conversa trivial com os conectores da conta, 38,2 mil com `--strict-mcp-config`).

### Para quem já usa

- Numa janela grande o pouso passa a 200 mil tokens (antes, 50 % da janela). Para outro valor, `contexto.max_tokens` em `harness.config.json`. Em janela de 200 mil, com a base medida, o limite pode subir de 100 para até 150 mil.
- O planejamento fica no repositório: quem já tinha ferramenta externa gravada não muda; quem rodar o onboarding de novo não recebe mais o conector como padrão.
- Fora o `decidido`, nenhum comando muda de uso. `GABARITO_POUSO_X` segue como porcentagem.

### Volta

- Voltar à 2.7.0 só sem task em voo. O diário da 2.7.1 continua lido (`conversa.decidida`, `despacho.negado` e `contexto.base_alta` são tipos novos que a 2.7.0 ignora) e o estado por task não muda, mas a 2.7.0 pode repetir um `loop.parar`, porque não conhece os tipos novos. Arquivo `.harness/contexto/<sessao>.json` antigo continua válido.

### Limites declarados

- A economia de tokens é simulação (F25) e será comparada depois de publicar: tokens por task integrada, limpezas por entrega e reprovação em review. Só então se testa 150 ou 300 mil.
- Medido em `--bg` e no terminal; no desktop, sem tokens lidos, vale a porcentagem.
- O `/clear` real não roda no CI (a fumaça o simula); a base do primeiro turno inclui o que o turno despachou.
- `decidido` não garante que o texto esteja completo: quem responde é o orquestrador.
- Ficam para a próxima entrega: a fila do orquestrador, a sessão auxiliar, o aviso de implementador acima de 250 mil tokens e a ida da segunda falha da Sombra ao dono. Os achados MINOR dos reviews estão em `docs/backlog.md`.

## [2.7.0] — 2026-12-10

O "sim" do onboarding passa a ligar o auto-update do plugin (GM-25). Na 2.6.0 o onboarding só mostrava a linha para o dono pôr à mão; agora, com o seu "sim", ele grava a chave. O release e a virada `next ⇒ main` seguem sob ordem do dono.

### Adicionado

- **O `sim` do onboarding grava a chave** (`onboarding.mjs autoupdate --sim`, `onboarding-autoupdate.mjs`): grava uma entrada no `settings.json` da pasta de config em uso, `extraKnownMarketplaces.<marketplace>.autoUpdate: true`. A T0 refutou a forma só com `autoUpdate` (Q1): entrada sem `source` é ignorada pelo Claude Code, então a gravação leva sempre `{ source, autoUpdate: true }`. Se a entrada já existe, só acrescenta `autoUpdate` e preserva o `source`; se não existe, copia o `source` literal de `plugins/known_marketplaces.json` (só leitura); sem `source` legível não grava e instrui. O marketplace vem só da instalação em uso.
- **Só grava com a pasta provada.** A pasta provada é `CLAUDE_CONFIG_DIR` válido com a instalação nela, ou, sem a variável, o plugin carregado de `~/.claude/plugins/`. Sem prova (pasta incerta, instalação não identificada, `settings.json` ilegível, entrada fora do formato, escrita impossível) ele não grava e devolve `motivo` e a instrução manual. Escrita por arquivo temporário no mesmo diretório, com o modo do arquivo preservado e rename; nunca fora de `<pasta provada>/settings.json`. Sem `--sim` só lê.
- **Relato de volta:** a saída traz `arquivo`, `chave`, `anterior` (o valor que estava lá), `frase` e `comoVoltar` com o valor anterior exato; chave já ligada vira "nada mudou".
- **README "Atualizar o plugin" e skill `gabarito-instalar`** dizem o efeito medido, sem prometer além dele (abaixo).

### Efeito medido

- Com a chave, o auto-update subiu as instalações user e project da pasta de config, só em sessão interativa; o passe entrou 13,5 s e 24,5 s depois de abrir nas medições, e em 2 de 4 sessões interativas de 60 s não rodou. Vale depois de `/reload-plugins` ou na próxima sessão. Repita em cada pasta de config que você usa. `DISABLE_AUTOUPDATER=1` desliga, salvo com `FORCE_AUTOUPDATE_PLUGINS=1`.
- A medição foi feita com o auto-updater desligado e `FORCE_AUTOUPDATE_PLUGINS=1`. Sem essa variável o efeito não foi medido (Q4 inconclusiva, abaixo).

### Para quem já usa

- Mudança de comportamento: o `sim` da pergunta de auto-update grava uma chave no `settings.json` da pasta de config em uso. Sem o `sim` (ou com `não, obrigado`, o padrão) nada é gravado.
- Para desligar: apague `autoUpdate` da entrada `extraKnownMarketplaces.gabarito-mestre` no `settings.json`, ou ponha `false`.
- Volta: reverter o merge desfaz o código; a chave já gravada no seu `settings.json` fica até você apagá-la.

### Limites declarados

- **Q4 inconclusiva** (T0): o efeito foi medido só com o auto-updater desligado e `FORCE_AUTOUPDATE_PLUGINS=1`; falta medir sem `DISABLE_AUTOUPDATER` em sessão logada.
- A chave só foi medida no `settings.json` da pasta de config; no `settings.json` do projeto não foi medida.
- Conferência visual do painel depois do update fica com o dono.
- Os MINORs de review não corrigidos e o teste intermitente `fechar-tmpdir-limpo` estão no `docs/backlog.md`, na seção da GM-25.

## [2.6.0] — 2026-12-10

Aviso de que o plugin está atrás da última release (GM-24). Antes, quem instalou o plugin só descobria a versão nova por acaso: o auto-update vem desligado em marketplace que não é da Anthropic e nada avisava. O release e a virada `next ⇒ main` seguem sob ordem do dono.

### Adicionado

- **Aviso no cartão de sessão** (`cartao-sessao.mjs`, `aviso-update.mjs`): quando a versão em uso é menor que a última release publicada, o cartão traz `plugin <em uso> atrás da <última> — rode: <comando>` na linha `Harness:` e na mensagem do SessionStart. O comando é o exato da instalação em uso, com o escopo: `claude plugin update <chave> --scope user` ou `--scope project` (este leva "neste projeto"); fora da pasta de config padrão o comando vem prefixado com `CLAUDE_CONFIG_DIR=<pasta>`, e pasta que o hook não consegue provar vira "na pasta de config em uso". Caminho com caractere de shell impede montar o comando e, nesse caso, o cartão não avisa. Sem onboarding o aviso aparece mesmo assim, em 1 linha extra quando o aviso não cabe na mensagem.
- **Cache por máquina, 1 consulta por dia, sem esperar rede.** A última release vem da API pública de releases do GitHub do plugin (GET sem token, User-Agent genérico, nenhum dado seu sai). O cache é por máquina; consulta vencida (mais de 24 h) e tentativa vencida (mais de 1 h) disparam o refresh num processo destacado em segundo plano, e o cartão nunca espera. Considera só release publicada, final (sem draft nem prerelease) e com tag do plugin. Desligue com `GABARITO_AVISO_UPDATE=0` (o aviso também fica desligado sob `CI`); sem cache, JSON ruim, instalação não identificada ou comando indisponível é "não conferido" e o cartão fica como antes. Com cache vencido o cartão ainda avisa com a última release que o cache guarda e dispara a renovação; sem rede, a renovação falha em silêncio e o cache velho segue valendo.
- **Doctor: item `plugin-atras-da-release`** (`harness-doctor`, nível `warn`): acusa o plugin atrás da release com o comando por escopo, lista as outras instalações da conta também atrás (só quando `CLAUDE_CONFIG_DIR` está definido, que prova a conta; sem a variável, a evidência traz só a instalação em uso), e diz que é aviso (não muda o nível de adoção nem quebra o CI). Ferramenta de aviso ausente nesta cópia ou com erro de carga vira "não conferido" com a causa, sem acusar.
- **Onboarding oferece o auto-update, só instrui** (`onboarding.mjs autoupdate`, `gabarito-instalar`): mostra a linha `extraKnownMarketplaces.<marketplace>.autoUpdate: true` para pôr no `settings.json` da pasta de config em uso (repetir por pasta). O harness nunca grava essa configuração, nem com `--sim`. O efeito dessa chave não foi medido (T0, Q1, Q2 e Q4 abaixo): o texto diz que ela cobre a instalação da conta e que as de projeto seguem pelo aviso do cartão.
- **README, seção "Atualizar o plugin"**: o comando por escopo (`--scope project` e `--scope user`), o que fazer com mais de uma pasta de config, o aviso do cartão e como desligá-lo, e reabrir o CLI depois de atualizar. O README não promete atualização automática de instalação de projeto.

### Corrigido

- **`CLAUDE_CONFIG_DIR` é respeitado** (`lib/config-claude.mjs`, plano B da T0): o cartão (leitura do `installed_plugins.json`) e o SubagentStop (`uso-subagent.mjs`, que confere se o transcript está sob `<pasta de config>/projects`) liam `~/.claude` fixo e erravam para quem usa outra pasta. A pasta vem do `CLAUDE_CONFIG_DIR` absoluto; sem ele, do `transcript_path` do hook quando o caminho prova a pasta; senão `~/.claude` marcada como incerta.
- **README: o limite do cartão é 4.329 caracteres** (valor real do código, `LIMITE_CONTEXTO`), não os 6.000 antigos.

### Para quem já usa

- Mudança de comportamento: o texto do cartão, o doctor, a pergunta nova do onboarding (`onboarding.mjs autoupdate`, só instrui) e o SubagentStop, que passa a ler a pasta de config em uso (`uso-subagent.mjs`). Nenhuma config é regravada e nenhum arquivo é criado fora do cache do aviso, na pasta de cache do usuário.
- Para não ver o aviso: `GABARITO_AVISO_UPDATE=0`.
- Volta: reverter o merge.

### Limites declarados

- A T0 não fechou 4 perguntas sobre o auto-update nativo do Claude Code (marketplace `directory`, sem sessão autenticada); a entrega assumiu o lado conservador em todas e registrou o que fecharia cada uma no `docs/backlog.md`: Q1 (o auto-update cobre instalação `--scope project`?), Q2 (ligar numa pasta de config liga noutra?), Q4 (exige o auto-updater ligado?) e Q5 (o `CLAUDE_CONFIG_DIR` chega ao SubagentStop e ao Bash tool?). Por isso a oferta do onboarding só instrui e o README não promete atualização sozinha.
- O cartão só mostra o aviso na próxima sessão depois do refresh em segundo plano; a primeira sessão sem cache não avisa.
- A spec REQ-CFG-1 (`spec:104`) descreve só o plano A (variável vista pelo hook e pelo Bash tool); valeu o plano B (variável, depois `transcript_path`), porque a Q5 ficou inconclusiva. A spec é fixa; o desvio está registrado no `docs/backlog.md`.
- Os MINORs de review não corrigidos estão no `docs/backlog.md`, na seção da GM-24.

## [2.5.0] — 2026-12-09

Todas as issues abertas até 2026-12-08 (#39 a #67, o PR #44 e as quatro que a #39 gerou, #68, #69, #70 e #71), em uma entrega só (GM-23, D-23-1 a D-23-5). A #39 fecha só pelo item 1 (o Stop e a mensagem do dono); os itens 2 a 5 dela viraram as issues #68 (navegador), #69 (agente cliente), #70 (feedback de uso) e #71 (fronteira de módulos), que seguem abertas e fora desta versão (D-23-4). O release e a virada `next ⇒ main` seguem sob ordem do dono.

### Corrigido

- **O Stop não bloqueia o turno por mensagem do dono nem esconde a resposta que espera por ele** (#39 item 1, #66). Só a pendência `dono` aberta vira aviso, sem `decision: block`; pendência de outro papel (`review`, `parar`) continua bloqueando. Dúvida aberta (`anotar --tipo duvida`) com ação `despachar` ou `integrar` bloqueia 1 vez por (ação, eventos de progresso) e depois avisa "aguardando o dono"; o contador de Stops sem progresso anda nos dois caminhos, então o `loop.parar {sem_progresso}` segue saindo no 3º.
- **Com pouso pendente ou contexto no teto, o Stop não pede despacho nem a Sombra** (#45). `pousar` aceito sem mod faz o `proxima` e o Stop esperarem o `/clear`; o instantâneo do pouso cita a task no teto.
- **A leitura de contexto de antes do `/clear` não vale** (#62): o `proxima` e o Stop ignoram o `percent` cujo `em` é anterior ao `sessao.inicio {clear}` da mesma sessão.
- **A recusa da Sombra tira a oferta de liberar o teto e passa ao dono** (#59). A recusa vale até o próximo `review.veredito`, `task.reaberta` ou `spec.emendada` da própria task; a emenda de outra task não reabre.
- **`concluir` aceita o mesmo sha depois de liberar a task** (#64), quando a reabertura é do dono ou da Sombra; a reabertura da retomada e a falta de reabertura seguem em `sha_igual`.
- **Bloqueio por regra da guarda não é agente morto** (#40). Novo evento `task.bloqueada` (`loop.mjs bloqueio <T> --negacao "<texto>"`) e `parar bloqueio_guarda` em vez de `nao_conseguiu` na 2ª retomada; o dono tira a task órfã (em voo, retomada gasta) com `/gabarito-mestre:liberar`. Task em `corrigindo` escala ao dono, sem `--executor` (limite da GM-20).
- **`trechoDoReq` reconhece REQ declarado como cabeçalho markdown** (`### REQ-…`) (#67).
- **Emenda ancorada na task, sem REQ** (#46, #54): `emenda propor --task <T>` sem `--req` para task sem `reqs`, congelando a task; a Sombra `fora_da_regra` é registrável sem `emenda_seq` na âncora `task:<id>`. A colisão de escopo ignora task já integrada.
- **As mutações vêm da branch revisada** (#60), do sha aprovado, e não da base antes do rebase; o `iniciar revisor` lê com a mesma regra. O arquivo de mutações mora fora de `.harness/` (ex.: `test/mutacoes/<task>.json`); a guarda não mudou. A #52 (escrita do subagente na worktree do loop): o heredoc na worktree é permitido e o caso virou teste de regressão; o `.harness/` do checkout principal segue negado.
- **Colchete em `arquivos` do plano é caminho, não glob** (#49): `app/s/[slug]/page.tsx` é aceito; `*`, `?` e `{a,b}` seguem recusados.
- **Contenda entre entregas** (#58): campo opcional `serial_com: ["<ENTREGA>:<task>"]` na task; enquanto a citada estiver iniciada sem integrar nem sair, a task não começa (só segura o início; a retomada não é segurada). Diário ausente despacha com aviso; ilegível não despacha. O `proxima`, o Stop e o painel aplicam a mesma regra.
- **O gate não acusa credencial em URL dentro de JSON minificado** (#42), e a mensagem diz o tipo do padrão e a coluna, nunca o valor. URL http(s) e postgres com usuário e senha embutidos, inclusive dentro de JSON, segue acusada.
- **A calibração de slots usa as suítes do gate** (#43): `capacidade.mjs --calibrar` roda `gates.suites` quando não há `--suite`; sem `gates.suites`, `npm test` como antes. A falha em N=2 sugere `--suite` ou declarar `gates.suites`, e o cartão de sessão e o `proxima` citam a origem dos slots.
- **O `abrir` e o doctor avisam quando um pacote do workspace resolve fora da worktree** (#63): `aviso: workspaces: <pacote> resolve fora da worktree (<caminho>)`; só avisa, não instala nem cria links.
- **`/gabarito-mestre:aprovar <ENTREGA>`** (#41, PR #44): aceita a entrega como argumento, e a mensagem nomeia entrega e spec. Sem argumento, os textos são os de antes. O CHANGELOG do PR não usa `[Unreleased]`. A aprovação sem `plano.json` agora aparece no `proxima` (`aprovacao`, com o próximo passo), e o painel não pede aprovar a versão nova a cada edição da spec antes do 1º `task.iniciada`: o item vira informativo, sem botão.
- **Painel** (#51, #55, #56, #57, #61, #65): PR de branch alheia (nenhuma das branches medidas da entrega) mergeado antes do 1º evento da entrega não gera aviso "não encerra" (#61); sem branch medida ou sem `mergeado_em` no fato `pr` (fato de antes da 2.5.0) nada é filtrado; o PR parcial se reconhece com `/gabarito-mestre:encerrar <ID> <n> parcial` (`pr.parcial`) e o aviso daquele PR some (#65); plano inexistente ou ilegível mostra `? plano não encontrado` / `? plano ilegível` com o caminho no aviso (#55); PBI com status de execução, sem task medida nem herdada, avisa para herdar com `onboarding.mjs herdar` (#56); `task.herdada` de task do plano `.md` conta como feita (#57); Epic e PBI que só existem em worktree não mesclada levam a marca `(só em <branch>)` e entram à parte nos totais como `N de outras branches` (#51).
- **Doctor** (#47, #48, #50, #53): avisa quando `gates.suites` cita `tools/gabarito-gates/test` e o `instalar.sh --atualizar` avisa do `test/` legado, sem apagar nada (#47); o aviso de modelo do orquestrador acima do papel passa a dizer o remédio certo (declarar `orquestracao.modelos.orquestrador`, ou regravar o alias) (#48); sem prova do mod, lista as causas prováveis e o Stop diz como ligar o mod (#50); `harness-doctor --strict` acusa card com status fora de `fluxo.status.FL1` ou sem Epic válido, e sem `--strict` segue aviso (#53).

### Para quem já usa

- `mutacoes` da task: o arquivo dentro do escopo da task é lido do commit revisado; o que está fora do escopo (legado, como `.harness/entregas/<id>/mutacoes-<task>.json`) segue lido da árvore principal. O `reference/fluxo.md` manda pôr o arquivo fora de `.harness/`, na lista `arquivos` da task e no git (ex.: `test/mutacoes/<task>.json`).
- `serial_com`, `task.bloqueada` e `pr.parcial` são campos e eventos novos e opcionais; diário e plano de antes seguem válidos.
- Volta: reverter o merge; nenhuma config é regravada.

### Limites declarados

- Fora desta versão, no `docs/backlog.md`: #39 itens 2 a 5 (#68, #69, #70 e #71), "orquestrador ocupado" (#66, processo pesado na worktree), `npm install` ou links na worktree (#63) e a calibração sob a própria carga (#43).
- O `iniciar` de 2 entregas ao mesmo tempo lê o diário da outra sem lock (`serial_com`, `leiturasOutras`): as duas podem passar juntas, e linha pela metade lida vira diário ilegível passageiro (falha fechada).
- Os MINORs de review que não foram corrigidos estão no `docs/backlog.md`, na seção da GM-23.

## [2.4.0] — 2026-11-27

Resto do relato de um repo consumidor que veio da 2.1.0-alpha.1 (GM-21, D-G49, D-G50, D-G56). Os itens 1 e 6 do relato saíram na 2.3.1; o que a guarda ainda deixa passar fica em PBI próprio (D-G57). O release e a virada `next ⇒ main` seguem sob ordem do dono.

### Corrigido

- **O painel não encerra mais a entrega por um PR antigo (ex.: o PR só do plano), e o loop não a trata como publicada** (item 2). Com `plano.json` válido e alguma task aberta (nem integrada, nem adiada ou cortada), PR mergeado não publica a entrega nem a encerra sozinho, por nenhuma via (salvo o lado seguro abaixo): o painel `estado` avisa (`PR #N mergeado não encerra a <ID>: tasks abertas …`) e o dono encerra com `/gabarito-mestre:encerrar <ID> <PR>`. O encerramento do dono (`entrega.encerrada`) manda e vale mesmo com task aberta. Com o plano fechado, só o encerramento automático exige PR mergeado depois da última integração (margem de 5 min de relógio); a regra de "publicada" do loop não compara datas, e PR mergeado antes da última integração ainda publica. Segue a regra de antes (publica e encerra com o PR mergeado) em 3 casos de lado seguro: `plano.json` ausente, ilegível ou inválido; diário que não ordena; diário com evento de task que a tabela recusa (transição fora da tabela, ex.: `task.concluida` sem `task.iniciada`, ou dados fora do contrato: papel, motivo, como, veredito, contagem ou rodada fora de sequência), em que a task não se projeta e o plano conta como fechado.
- **O modelo do orquestrador vem do papel `orquestrador` (opus nos 3 perfis), não do `revisor_final`** (item 3). O onboarding grava o alias por esse papel e o doctor avisa quando o alias gravado diverge dele.
- **Plano no formato antigo e config sem `gates.suites` (lida do commit HEAD: config só no working tree é recusada) são recusados no `abrir`, antes de criar worktree, branch ou banco** (item 4). A recusa (`plano_nao_executavel`) cita a task, o campo e o que migrar; o `proxima` não despacha a task com problema e põe o motivo em `aviso`. Antes, só quebravam no `integrar`, depois do review. O formato das tasks (`mutacoes` como caminho de arquivo JSON, `teste_afetado` como comando de shell) está em `reference/fluxo.md` §4.5.
- **O gate conta os resumos do vitest e do jest** (item 5): `Tests  N failed | N passed | N skipped (N)` e `Tests:  N failed, N passed, N total`, sem cores; `Test Files` e `Test Suites` não contam e pulados não são prova. Com contagem node/TAP na saída, uma linha `Tests …` é texto de fixture e não conta.
- **O `teste_afetado` e as suítes com `serial: true` rodam sozinhos** (item 11): primeiro as paralelas juntas, depois cada serial, na ordem declarada, e por fim a do mod (a spec dizia "por último"; no código a do mod segue por último, e o `teste_afetado` roda antes da suíte do mod). A medição da base usa a mesma ordem.

### Novo

- **`onboarding.mjs herdar --tasks --entrega <ID> --arquivo <lista.json> [--gravar [--dry-run]]`** (item 7): importa tasks de antes do gabarito como `task.herdada`, cada uma com a origem conferida (`commit:<sha>` ancestral de HEAD, `pr:<n>` MERGED pelo `gh`, `ledger:<arquivo>:<linha>` versionado e com a linha). Tudo ou nada: 1 recusada e nada é gravado. Task que já está no `plano.json` é recusada (o loop mede) e task já herdada é pulada. Sem `--gravar` só lê. Nunca grava `task.integrada` falso. O painel mostra herdadas separadas das medidas e na entrega com plano, as herdadas entram no total e no %, nunca na previsão.
- **O onboarding detecta `gates.suites`** de `package.json` (`scripts.test` ⇒ `npm test`) e a prévia mostra; nunca sobrescreve `gates` que o dono já declarou, e o placeholder do `npm init` não vale. O doctor ganha o aviso `suites-declaradas` (aviso: não muda o nível) quando falta `gates.suites`.

### Mudado

- **Previsão do projeto só com 5 tasks medidas ou mais; com 1 a 4 tasks medidas diz "sem ritmo: N de 5 tasks medidas"; com nenhuma, "sem ritmo medido: nenhuma task integrada no projeto"** (item 8). A amostra é a do ritmo (diário que tem ritmo, task integrada com `ts` válido, 1 vez por task). O piso `AMOSTRA_MINIMA_PROJETO = 5` foi confirmado pelo dono.
- **O DEPENDE não pede "revisar e aceitar" o PR em rascunho nem quando a entrega tem `autonomia: true`** (item 9). O PR de rascunho (`isDraft` do `gh`) e o de entrega com autonomia saem só desse item; os outros itens do DEPENDE ficam. Fato `pr` de diário da 2.3.1, sem `rascunho`, vale como não rascunho.
- **O título da entrega no painel vem do card do PBI** (item 12): o `# ` do card em `fluxo.mapeamento.FL1` cujo `id` é o da entrega; sem pasta, sem card ou card sem título vale o título de antes, e 2 cards com o mesmo `id` valem o título de antes com aviso.
- **Mutação de migration de banco** (item 10): orientação em `reference/gates.md` ("Migration de banco"), sem tipo novo de mutação: fonte única que o teste lê, ou `teste` que recria banco local e efêmero e reaplica as migrations; nunca banco de produção nem compartilhado.

### Para quem já usa

- Entrega com task aberta e PR mergeado deixa de ser encerrada sozinha e o loop deixa de recusar com `entrega_publicada`; encerre com `/gabarito-mestre:encerrar <ID> <PR>`. Entrega já encerrada por engano antes da 2.4.0 segue encerrada até `/gabarito-mestre:reabrir-entrega`.
- Repo sem `gates.suites` passa a ver o `abrir` recusar antes, em vez do `integrar` depois; rode o onboarding ou declare `gates.suites` em `harness.config.json` e commite (o `abrir` lê a config do commit, a mesma que a worktree recebe).
- O alias do orquestrador gravado antes da 2.4.0 (ex.: `fable`) só muda quando o onboarding roda de novo; o doctor avisa a divergência.
- Volta: reverter o merge; nenhuma config é regravada sem o onboarding.

### Limites declarados

- "RED conhecido" (falha pré-existente declarada) só para node --test/TAP; vitest e jest com falha reprovam.
- O resumo do jest foi lido da documentação, sem jest real; outros runners sem resumo reconhecido (mocha etc.) seguem em "sem prova" ou `semContagem`. Saída de monorepo com prefixo de pacote (`pnpm -r`, `turbo`) também segue em "sem prova".
- Teste de vitest ou jest que imprime no formato do node (`ℹ tests N`, `# pass N`) faz o gate descartar o resumo real: o jest com rc 0 vira falso vermelho e o vitest detalhado conta a fixture. Não vira falso verde.
- A DT2 (só encerra PR mergeado depois da última integração) não vale na regra antiga de publicada antes de o PR final abrir: com o plano fechado e só o PR antigo mergeado, a entrega segue publicada pelo PR antigo (o loop recusa `pousar` e `parar` e o Stop silencia). Já era assim e não piora; a regra só muda se o dono pedir.
- `herdar --tasks` com erro de E/S no meio da gravação deixa gravadas as entradas anteriores (o erro `evento_nao_gravado` diz quantas), e não há trava entre ler as já herdadas e gravar.
- Medido (plugin 2.3.1 do cache instalado, lendo diário gravado pela 2.4.0): lê `pr.rascunho: true` e `task.herdada` sem rejeitar; `proxima` e `painel estado` respondem normais (com `task.herdada`, o lote pede para atualizar o plugin). Não medido: a 2.3.1 gravando (`append`) no mesmo arquivo de sessão que a 2.4.0.
- Falsos negativos da guarda e o resto do backlog da GM-22 ficam fora (D-G57); o sufixo `autonomia (2.3.1)` do `ask` é a versão da regra e não muda.

## [2.3.1] — 2026-11-26

Hotfix de segurança da guarda (GM-22, D-G51, D-G52).

### Corrigido

- **A autonomia cala só publicar.** Com a resposta "publica" (e o interruptor da máquina), passa calado só o pedido de publicar, e só se for comando de 1 segmento, com os caracteres `[A-Za-z0-9 ._/@:,=-]`, sem preparo de ambiente, numa destas formas fechadas (medidas no código integrado): `git push` sem refspec, na branch de produção, ou com 1 refspec não nulo para ela (por exemplo `git push origin main`, `git push -u origin main`), com remoto `origin` ou omitido e só as flags `-u`, `--set-upstream`, `-q`, `--quiet`, `-v`, `--verbose`, `--follow-tags`, `--atomic`, `--porcelain`, `-n`, `--dry-run` (2 refspecs, outro remoto, `--force`, `--no-verify` e `-o` perguntam); `gh pr merge` com ou sem número (no máximo 1), na branch de produção, e só as flags `--merge`, `-m`, `--squash`, `-s`, `--rebase`, `-r`, `--auto`, `--delete-branch`, `-d` (`--admin`, URL e 2 números perguntam); `vercel` ou `vc` com `--prod` ou `--production` (`vercel --prod`, `vercel deploy --prod`, `vc --prod`), `promote` ou `rollback` com ou sem id e `redeploy --prod` com ou sem id (nas duas grafias, `vercel` e `vc`), só com as flags `--prod`, `--production`, `--yes`, `-y` e id de deploy só com letras, dígitos, `_` e `-` (`dpl_abc`, `abc123`; URL, caminho com `/` ou `.`, `:`, `--scope`, `--cwd` e `--token` perguntam). `npm test && git push origin main` pergunta. Origem de 4 ou mais zeros no refspec (`0000:main`) é destrutiva e pergunta; com menos zeros (`0:main`, `000:main`) o git não lê como id de objeto e o comando passa como publicar. Produção de terceiro, `push --force` para produção, arquivos do harness, hooks do git e push sem hooks perguntam ao orquestrador e são negados ao subagente só quando o comando começa pelo programa que a guarda reconhece (por exemplo `rm`, `mv`, `cp`, `tee`, `sed -i`, redireção `>`, `git push`, `git config`, `psql`, `curl`, `ssh`); outro caminho para as mesmas pastas e destinos não é visto (ver Limites declarados). `rm -rf` em pasta comum (`rm -rf src`) não é alvo desta guarda e segue como antes (registrado, sem pergunta). Com "trabalha", a autonomia não cala nada: o que pergunta com "publica" pergunta também com "trabalha".
- **Hooks do git no anel de integridade.** Comando que começa por `rm`, `mv`, `cp`, `tee`, `sed -i` ou redireção `>` com alvo em `.githooks/` ou `.husky/` na raiz do projeto pede ao orquestrador e é negado ao subagente; outras vias para essas pastas não são vistas (ver Limites declarados).
- **Push sem hooks**: `git push` com `--no-verify`, com `GIT_CONFIG_COUNT`/`GIT_CONFIG_PARAMETERS` ou com `git -c core.hooksPath=…` pede ao orquestrador e é negado ao subagente, em qualquer branch.

### Mudado

- A pergunta de autonomia do onboarding passa a dizer o que cada resposta cala, e a prévia diz "autonomia para publicar". O que continua perguntando é o que está descrito acima; este changelog não promete mais do que a guarda vê.
- A escrita no interruptor da máquina (`~/.claude/gabarito-autonomia.json`), por Write, Edit ou comando que começa por `cp`, `mv`, `rm`, `tee`, `sed -i` ou redireção `>`, pede mesmo com a autonomia ligada.
- Config da 2.2.2 com `guarda.autonomia: "orquestrador"` segue válida e só cala menos; o `ask` avisa o que a autonomia cala.
- O evento `guarda.autonomia_usada` de publicar não traz `anel`; o campo `anel` é opcional.

### Limites declarados

- `promote`, `rollback` ou `redeploy` com id de deploy de outro projeto não é detectado (exigiria I/O).
- `cd ../outro && …` não é publicar: pergunta.
- O diretório de hooks é fixo (`.githooks`, `.husky`, `.git/hooks`); outro `core.hooksPath` não é protegido.
- A guarda lê o comando pelo programa que o abre; qualquer outra via (wrapper como `nice`/`timeout`/`xargs`/`exec`/`eval`, subcomando do git como `git rm`/`mv`/`checkout`/`restore`, interpretador como `python3 -c`/`node -e`/`perl -i`, `rsync`, `find -delete`, variáveis como `GIT_CONFIG_GLOBAL`/`HUSKY=0`) não é vista e passa calada nos 2 papéis, com qualquer resposta de autonomia; FN anteriores à 2.3.1, no backlog.
- `export GIT_CONFIG_…` em comando anterior e `git commit --no-verify` também não são vistos.

## [2.3.0] — 2026-11-26

Projeto que adotou o gabarito com entregas antigas (GM-20, D-G41 a D-G46).

### Corrigido

- % das tasks: PBI concluído sem `plano.json` sai das duas pontas; a tela mostra o % com as estimadas. "N sem plano" conta só abertos.
- Plano antigo: `fluxo.planosLegados` liga planos `.md` por padrão com `{PBI}`; plano sem task contável aparece "plano (formato anterior)".
- Status terminal (`Superado`, `Cancelado`, `Descartado`, ou `fluxo.status.terminais`) sai das contas: "N encerrados sem entrega".
- Entrega encerra pela base configurada (`entrega.base`), não só por `main`.
- Entrega encerrada com card fora de "concluído": conta como feita e o painel avisa "card desatualizado".
- Agente com hand-back em outra entrega, ou sem atividade há mais de 60 min, sai da EQUIPE; agente de outra entrega não marca task pendente como em curso.
- Uma linha de previsão; separadores mantidos com o projeto na tela.
- A "próxima" não aponta spec mais antiga que a última entrega encerrada.

### Adicionado

- `loop.mjs iniciar <task> implementador --executor orquestrador --motivo "…"`: tira o alerta "sem agente", mostra o desvio no painel e no registro; 1 por vez.
- Passo de adoção no `gabarito-instalar --atualizar` (`onboarding.mjs herdar`): acha PBIs entregues sem `plano.json`, propõe o padrão de planos antigos e os status terminais. Só grava com "sim".

### Limites declarados

- O plugin não atualiza o status do card: "card desatualizado" é só aviso; quem move o card é o time.
- Teste rodado numa worktree ainda grava no diário do checkout principal (backlog, prioridade alta).

## [2.2.2] — 2026-11-23

Patch interno (GM-19, D-G40): testes mais rápidos e sem repetição. Nada muda no comportamento do plugin para quem usa.

### Mudado

- **Suíte local de ~490 s para 264 s de mediana** (3 rodadas: 271, 263, 264 s) e job `gates` da CI de 701 s para 549 s de mediana. O arquivo `loop-cli` foi dividido em 5 partes com helpers comuns (`_loop-cli-helpers.mjs`).
- **Mesma cobertura, 5783 testes.** Entraram 3 que fecham furos (cabeçalho do mod-test de outra pasta, `texto-nom` no `texto.test.sh`, globs). Saíram 3 repetidos, cada corte provado por mutação.
- **Ruleset da `main` exige 10 checks** (antes 8): `mod` e `dist em dia` passaram a ser obrigatórios (D-G37).

### Limites declarados

- Teste rodado numa worktree ainda grava no diário do checkout principal (`.harness/entregas`): está no backlog como prioridade alta.
- O golden `s6-gabarito-zero-errado: separatrue` segue vermelho na base; os gates locais rodam com `S6_REPOS_DIR` vazio.

## [2.2.1] — 2026-11-21

Patch sobre a 2.2.0 (GM-18, D-G30): o dono encerra por comando a entrega já publicada e passa a apontar a entrega em cortar, adiar e reabrir. Tag, release e o PR `next` para `main` só o dono publica.

### Adicionado

- **`/gabarito-mestre:encerrar <entrega> <PR> [<versão>]`.** Grava `entrega.encerrada` com `via: 'dono'` e origem do dono, no diário da entrega nomeada. A visão de projeto e o `entregueDe` passam a tratar a entrega como feita; `<versão>` (opcional) vira o campo `versao`.
- **`[<entrega>]` em `cortar`, `adiar` e `reabrir`.** O 1º token que casa o formato de entrega (ex. `GM-14`) é sempre a entrega; sem ele vale a entrega da branch, como na 2.2.0. Com 2 entregas com a mesma task, o comando acerta a pretendida.
- **Efeitos do encerrar.** A entrega encerrada pelo dono deixa de aceitar task, sessão e `parar`. Depois de `/gabarito-mestre:reabrir-entrega <entrega>`, o dono pode encerrar de novo com o mesmo PR.

### Limites declarados

- O PR é obrigatório no encerramento do dono. A release entra só pelo campo `versao`, junto com o PR (D-G32); encerrar só pela release, sem PR, fica no backlog.
- O 2º encerrar sem `<versão>` deixa a versão exibida vazia: o dono deve repetir a versão.
- O comando exige `gh` no momento em que roda e confere só "PR mergeado" (`mergeado_em` recebe o `mergedAt`), sem base nem ID no título (D-G34).
- Task com id no formato de entrega exige a entrega escrita no comando.
- A visão de projeto tem regra própria de encerrada (não exige `pr` nem `mergeado_em`): com `via: 'dono'` as duas regras concordam, um evento automático fora da regra ainda divergiria (backlog).

## [2.2.0] — 2026-11-20

Painel de projeto mais curto e doctor que confere o quadro contra o git (GM-16, versão minor, D-G24). Tag, release e o PR `next` para `main` só o dono publica. A 2.1.1 segue reservada ao encerramento da GM-14 (D-G20, D-G21).

### Muda para quem já usa

Tudo abaixo vale por padrão, sem chave nova. O painel lê `fluxo.status.FL1`, `fluxo.vinculoPbiEpic` e `painel.projeto.opcoesComoContagem` do `harness.config.json` de `origin/HEAD`: editar só o arquivo local não tem efeito até o commit chegar à origem. Foi conferido comparando o código de produto da 2.1.0 (`origin/main`) com o desta versão: o painel de projeto (`gates/src/projeto.ts`, `gates/src/painel-esquadrao.ts`, `gates/scripts/painel.mjs`) e o doctor (`gates/scripts/harness-doctor.mjs`).

- **O leitor do plano `.md` mudou, e os números do projeto mudam com ele.** Na 2.1.0 só valia `### Task N:` no começo da linha, em qualquer lugar do arquivo. Agora valem os cabeçalhos descritos em "Adicionado" e um cabeçalho dentro de bloco cercado deixa de contar. Efeito para quem atualiza, sem mexer em nada: as tasks, a porcentagem, o "N sem plano" e as previsões do painel de projeto podem mudar. A contagem de um plano pode subir (cabeçalhos antes ignorados passam a contar) e pode cair (cabeçalho dentro de bloco cercado deixa de contar); se o plano de um PBI ficar sem nenhuma task contada, o PBI passa a "sem plano" e sai da conta de tasks.
- **PBIs feitos saem do desenho.** No painel de projeto, as linhas dos PBIs feitos deixam de ser desenhadas e entra uma linha só, "✓ N feitos" (singular "✓ 1 feito"), logo abaixo dos totais. Isso só acontece com 72 colunas ou mais (abaixo disso o painel já não desenhava linhas de PBI). Sem PBI feito, a linha "✓ N feitos" não aparece. O JSON da visão de projeto segue trazendo a linha de cada feito, só o desenho as recolhe; ele ganha 3 campos: `epic` em cada linha, `grupos` e `totais.opcoes`.
- **O `concluido` de `fluxo.status.FL1` conta como feito.** Antes só o status "concluido" fixo valia; agora o valor que o seu `fluxo.status.FL1` dá a `concluido` (por exemplo "Done") também. O `concluido` fixo continua valendo, e a entrega encerrada também marca o PBI como feito. Medido rodando o núcleo nos mesmos cards (um PBI com status "Done" e outro aberto, cada um com plano de 2 tasks), sem e com `{"concluido": "Done"}`: o desenho muda em "N de M PBIs feitos" (0 para 1), em "+N estimadas" (0 para 2), em "restantes" (4 para 2, ou 3 para 1 quando já há uma task integrada) e na previsão medida (que parte dos restantes; no caso com ritmo, o tempo restante cai de 150 para 50 minutos), e o "✓ N feitos" passa a incluir o PBI. A porcentagem desenhada (integradas sobre o total de tasks, `totais.pct`) não muda: 0% nos dois casos sem task integrada, 25% nos dois com uma. Se o `fluxo.status.FL1` não for um objeto, o painel avisa "fluxo.status.FL1 ilegível: vale o quadro padrão" e usa o quadro padrão.
- **Painel estreito (abaixo de 72 colunas): o "sem plano" sai inteiro.** Antes a linha única de totais era cortada no fim; agora, se ela não cabe, "sem plano" sai da linha por inteiro, nunca pela metade (com a opção `opcoesComoContagem` ligada, "opções" sai depois dele).
- **Painel agrupado por Epic, sem chave nova.** Se o seu `harness.config.json` já tem `fluxo.vinculoPbiEpic.tipo` igual a `frontmatter` (é o que o onboarding grava no fluxo por arquivos), o painel de projeto passa a agrupar os PBIs abertos por Epic e desenha uma linha de cabeçalho por grupo, com 72 colunas ou mais (abaixo disso o painel não desenha linhas de PBI nem cabeçalhos). As condições estão em "Projeto agrupado por Epic", abaixo.
- **Nenhum card some do painel sem a chave nova.** Com o padrão, todo card legível continua sendo uma linha (ou entra em "✓ N feitos" se estiver feito).
- **Como ligar as opções.** Quem quer que o card com status fora do quadro FL1 (por exemplo "Backlog") deixe de contar como trabalho põe, no `harness.config.json` (o da `origin/HEAD`, veja acima):

  ```json
  { "painel": { "projeto": { "opcoesComoContagem": true } } }
  ```

  Só o valor `true` liga; ausente, `false` ou qualquer outro valor deixa desligada. Ligada, esse card não vira linha, não entra nos totais, na porcentagem nem na previsão, e aparece como "N opções" na linha de totais (só quando N é maior que 0). Card sem status nunca é opção, e card cuja entrega já tem plano, eventos de task ou diário ilegível continua linha, porque o loop está trabalhando nele. O onboarding não grava essa chave: é escolha de quem usa, à mão.
- **Dois avisos novos no doctor, sem mudar o nível.** `fluxo-status-fl1` lista cards do quadro FL1 com status que não é coluna, e `pbi-mergeado-aberto` lista PBI ainda aberto no quadro que já tem commit de PBI no 1º pai da base da entrega (título `tipo(ID): ...`, com `tipo` entre os que levam escopo de PBI, e o ID inteiro igual). Os dois são avisos: não mudam o nível de adoção nem o exit code do CI. Sem git ou sem a base da entrega, `pbi-mergeado-aberto` diz "não conferido" quando há PBI aberto no quadro para conferir (git ilegível vale para qualquer quadro); sem PBI aberto não há o que conferir e ele fecha "ok"; card cujo arquivo não abre ou passa de 1 MB entra como "não conferido" nos dois. Card cujo nome é um ID válido mas cujo frontmatter não dá um `id` válido não é "não conferido" nem some: entra nos dois avisos numa linha própria, `N cards ilegíveis; 3 primeiros: <arquivo>` (veja "Adicionado").

### Adicionado

- **O plano `.md` conta as tasks nos cabeçalhos usuais.** `##` ou `###` com `Task N` ou `TN` (e id com 1 letra minúscula, como `0b`), seguido de `:`, `—` ou `–` (com espaço opcional antes) ou de ` - `, fora de bloco cercado (a cerca é só a que começa a linha com três crases ou três til e fecha com o mesmo caractere; as diferenças para o CommonMark estão em "Limites declarados"). Na forma `Task N` vale 1 anotação entre parênteses depois do id (`## Task 4 (x) —`, também com `_` ou `*` em volta); título com ponto (`Task 1.1`), `####` e texto livre entre o id e o separador não contam.
- **Projeto agrupado por Epic.** Com `fluxo.vinculoPbiEpic.tipo` igual a `frontmatter`, os PBIs abertos são agrupados pelo Epic do frontmatter do card, com cabeçalho `EPIC-n título · a abertos` (o título é o 1º `# ` do card do Epic na pasta de `fluxo.mapeamento.FL2`; sem a pasta ou sem título, só o ID; pasta de Epics com caminho inválido ou ilegível, ou card de Epic que não abre, soma um aviso no painel: "fluxo.mapeamento.FL2 inválido: os Epics saem só com o ID", "fluxo.mapeamento.FL2 ilegível (código): os Epics saem só com o ID" e "Epic <arquivo> ilegível: sai só com o ID"); só quando os PBIs abertos caem em 2 grupos ou mais, e "sem Epic" conta como grupo (o PBI aberto sem Epic entra no grupo "sem Epic", sempre o último). O desenho do agrupamento vale de 72 colunas para cima.
- **Card FL1 ilegível é listado nos dois avisos do doctor.** Arquivo da pasta de `fluxo.mapeamento.FL1` cujo nome (sem `.md`) casa o `idPadrao` (o de `fluxo.idPadrao` na `origin/HEAD`, ou o padrão) mas cujo frontmatter não dá um `id` válido (sem frontmatter, sem `id`, ou `id` que não casa) entra em `fluxo-status-fl1` e em `pbi-mergeado-aberto` numa linha própria: `N cards ilegíveis; 3 primeiros: <arquivo>`. O resto do aviso segue conferido: o card com status fora do quadro e o PBI mergeado continuam listados. Se há só cards ilegíveis e nenhum outro achado, o aviso sai `found: false` com essa linha, e não "ok". Arquivo cujo nome não é um ID (como `README.md`) não entra. Segue aviso: não muda o nível nem o exit code.
- **Altura curta do painel de projeto: uma prioridade nova no meio.** Com pouca altura saem primeiro as linhas de PBI, depois a linha "✓ N feitos" e os cabeçalhos de Epic, por último os totais. Na 2.1.0 só havia 2 níveis (linhas de PBI e totais).

### Limites declarados

- O leitor do plano `.md` difere do CommonMark em cercas: não guarda o comprimento (4 crases fecham com 3), uma linha de cerca com texto depois da cerca também fecha o bloco, e cerca indentada não é reconhecida; a anotação entre parênteses aceita marcas trocadas (`_(x)*`). Registrado em `docs/backlog.md`.
- O vínculo PBI para Epic por MCP não agrupa: só o vínculo por frontmatter agrupa (a leitura por MCP fica sem agrupamento).
- A pendência P1 (opção sem plano entrar ou não na previsão estimada) está resolvida (D-G23): com a chave ligada, a opção fica fora da previsão medida e da estimada; com a chave desligada vale a regra de antes.
- O item 5 da D-G22 segue na GM-17.
- A chave `painel.projeto.opcoesComoContagem` não tem pergunta no onboarding; fica para o 1º pedido de usuário ou a 2ª entrega que a ligar à mão.

## [2.1.0] — 2026-11-17

Versão estável da 2.1.0 (GM-15, fluidez do loop e clareza para quem usa). Tag e release só o dono publica (`next` para `main`). Data da alpha.1 conferida pela data do commit da tag `gabarito-mestre--v2.1.0-alpha.1` (2026-11-15).

### Resumo da GM-15 (por tema)

- **Fluidez do loop**: o loop segue sozinho, lê a CI da main pelo sha do push, retoma depois do `/clear` e o painel/DEPENDE avisam trava de mais de 30 min, contexto alto sem pouso e loop desligado (régua do Stop); nunca pedem `/clear` com o loop desligado.
- **Entrega encerrada e reaberta**: o encerramento vem do merge na main; PR de virada de pré-versão não encerra a entrega, e a visão do que foi entregue usa a versão inteira (nunca truncada).
- **Adiar e cortar**: tasks adiadas e cortadas aparecem no painel; task com reabertura de origem inválida aparece como `?` nomeando a causa e não derruba pouso nem trilha.
- **Visão de projeto**: render e CLI da visão de projeto, com o rótulo único "agente fora do loop".
- **ETA**: previsão em faixa, com motivo.
- **Painel**: o painel da entrega atual não traz item de entrega anterior.
- **Robustez do loop (T34)**: o mod relê o id da sessão após `/clear`; `loop.mjs abrir` recusa base fora da entrega e `fechar` apaga só branch sem commit próprio; o dono reverte o julgamento da Sombra por `/emenda aprovar|rejeitar`; a suíte do mod roda depois dos gates, com teto de 3x a mediana medida.
- **Sombra libera por progresso (T36)**: sem limite numérico de liberações; a decisão do teto é uma função só (progresso medido, abordagem nova, freios por abordagens esgotadas e orçamento); o dono pode reverter emenda já aplicada e a spec fica divergente (`?` no painel).
- **Contribuições do Allan**: PRs #19 (autonomia do orquestrador na guarda, agora "projeto E máquina") e #20 incorporadas.

### Limites declarados

- Pré-versão não encerra a entrega: a GM-14 continua não encerrada até a 2.1.1 (D-G20, D-G21); o painel da GM-14 é limite até lá.
- Só 1 emenda é desfeita por edição (T36).
- Tokens por task seguem sem produtor (T36): o orçamento por task não usa tokens medidos.
- Pré-versão com versão no título: o PR de virada de pré-versão não encerra a entrega, mas um PR de virada **sem a versão no título** cuja release é prerelease ainda encerra (`guarda.ts:218`, "release prerelease não é medido"); vai à 2.1.1.
- Encerramento antecipado: um hotfix com o ID da entrega no título, mergeado na `main` no meio da entrega, a encerra; o dono reabre com `reabrir-entrega`.
- O PROJETO do painel ainda mostra a GM-14 em 98 % (57 de 58), porque ela não encerra até a 2.1.1 (D-G20, D-G21).
- S1 REFUTADA (medida): a busca por título no `gh` tem recall 1/2 na GM-13/GM-14 e precisão 8/15; o critério com ID exato e fronteira tem precisão 8/8. Efeito: o PR da virada precisa levar o ID da entrega no título; PR de virada sem o ID no título não é achado e a entrega não encerra por ele.
- S4 REFUTADA (medida, T20): o mod não consegue ler a própria versão carregada. Efeito: o `harness-doctor` diz "versão do painel carregado: não conferível" e manda reabrir o CLI depois de atualizar; nunca diz "ok".
- S8 REFUTADA (medida, T20): não dá para rodar um `/clear` real no CI. Efeito: a fumaça do pouso no CI simula o par `sessao.pouso` seguido de `sessao.inicio {origem: 'clear'}` e confere a retomada pelo `proxima`; o `/clear` real não é provado no CI e fica provado 1 vez por release, numa sessão local, com evidência anexada.
- R5 da guarda (PR #19, é grep, não sandbox): nome do interruptor montado por variável ou concatenação não é pego; abreviação de opção do git e execução por config ou ambiente (`core.pager`, `GIT_EDITOR`, `sequence.editor`) não são classificadas; falta no corpus o caso de alias do git com `!` que cita as áreas protegidas. Só o orquestrador passa, e cada passagem fica no diário.
- Aceites A2 e A1 **pendentes, não medidos**: a alpha.1 prometeu que a 2.1.0 só sairia depois do aceite A2 (quem nunca programou) e a alpha.2 deixou regravar o A1 no aceite da final. Não achei registro de A2 nem de regravação do A1 nas specs, decisões e commits da GM-15 (só o avaliador do A1 foi ajustado ao desenho do E4, T29). Por isso a 2.1.0 não declara A1 8/8 nem A2 feito; ficam como pendência explícita para o dono decidir antes de publicar.

### Adicionado (autonomia e guarda)
- **Autonomia do orquestrador na guarda: precisa do projeto E da máquina (GM-15 T15, REQ-AUT-2 b).** A guarda só deixa o `ask` do orquestrador passar quando as duas coisas valem: `guarda.autonomia` = `"orquestrador"` no `harness.config.json` lido de `origin/HEAD` (o projeto pede; exige merge) **e** o interruptor por máquina `~/.claude/gabarito-autonomia.json` (`{"orquestrador": true}`, protegido pelo anel integridade). Só um dos dois não basta: continua `ask`. A pergunta que grava `guarda.autonomia` é a única de autonomia do onboarding (3 respostas, 4 chaves; GM-15 T14).
  - Com os dois ligados, todo `ask` do orquestrador passa em silêncio e grava o evento `guarda.autonomia_usada` no diário (só anel, alvo, ação e ambiente; nunca o comando).
  - Continuam pedindo, mesmo com os dois ligados: anel `segredo`, exceção de classificação, comando acima do teto (65.536) e `cd` perdido.
  - Subagente continua `deny`.
  - O `harness-doctor` mostra as 4 chaves de autonomia, a "autonomia mista" e o descompasso nos dois sentidos (o projeto pede e a máquina não liga; a máquina liga e o projeto não pede).
  - Mudança sobre a PR #19 (Allan): a regra era "um ou outro" (`||`) e passou a "os dois" (`&&`); o evento `guarda.autonomia` virou `guarda.autonomia_usada`.

### Mudado
- `git fetch` comum do orquestrador (remoto de nome simples, sem refspec com `:`/`+`/`refs/`, flags de uma allowlist) não pede mais confirmação.

### Segurança
- Viram anel integridade (`deny` para subagente):
  - escrita no interruptor por qualquer caminho (Write, Edit, redirecionamento, `tee`, `cp`, `mv`, interpretadores, glob);
  - escrita em `refs/remotes`/`packed-refs` por interpretador;
  - `git branch -d/-D -r` e `-m` sobre ref remota;
  - `git rebase -x` e `-c alias.*=!` que citam essas áreas.
- Os testes que sobem `dist/guarda.js` usam `HOME` próprio em tmp e não dependem mais do `$HOME` real.

## [2.1.0-alpha.2] — 2026-11-15

Hotfix do painel (GM-15, decisões do dono D-G1, D-G1a, D-G1b, D-G1c e D-G4).

### Corrigido

- **Painel volta à cara da 2.0.0 com a regra da 2.1**: o desenho de 5 blocos da 2.1.0-alpha.1 deixou de mostrar dados que o painel da 2.0.0 mostrava, sem decisão do dono. Voltam o PLANO com a fila de tasks e a faixa de progresso, a EQUIPE em árvore com a barra de contexto da sessão, as barras dos limites de 5 h e de 7 dias, contexto e tokens de cada agente, a narração e as cores (por agente, por estado da task, do CI e das barras). Continuam valendo as regras da 2.1: só agentes vivos de verdade, "?" quando não há medição (nunca número inventado), "depende de você" e atenção verdadeiros, histórico com a origem e o mais novo no topo, "hora de pousar" nunca cortada. Os itens de ATENÇÃO que não cabem numa linha passam para a seguinte sem sumir. Botões só nos itens de "depende de você". Teste de paridade com a 2.0.0, validação em 120/100/80/60/44 colunas e 33 mutações.
- **Painel no app desktop**: ficava em "painel: lendo…" para sempre, porque o app hospeda o Claude Code via SDK (`session.start` com `isInteractive: false` e sem superfície). O painel agora passa a ler quando uma superfície se anexa (`session.attach`), quando a Pane é desenhada ou o `session.start` já enxerga uma superfície (`$.session.surfaces()`), ou quando a pessoa digita `/gabarito painel`. Em `-p` sem superfície nada muda: não lê. Contribuição de Allan Rolli (PR #20).
- **"Limpar a conversa" que não sumia**: em branch fora do padrão de tipos (ex.: `hotfix/GM-15-alpha2`), o cartão de sessão não reconhecia a entrega e gravava o `/clear` fora do diário dela; o pouso nunca fechava e o painel e o `loop.mjs proxima` pediam `/clear` para sempre. O cartão e o hook Stop agora inferem a entrega pela mesma regra do loop (`idDaBranch` + `idPadraoDe`).

### Limites

- A comparação do aceite A1 com a gravação da sessão real feita no desenho de 5 blocos fica pendente: regravar no aceite da 2.1.0 final.
- A 2.1.0 final segue em construção (GM-15): fechamento da entrega pelo merge na main, tasks adiadas, previsão exata, visão de projeto e chat em linguagem natural.

## [2.1.0-alpha.1] — 2026-11-15

Pré-versão da 2.1.0 (clareza para quem usa). Não é a versão estável: a 2.1.0 só sai depois do aceite de quem nunca programou (A2) e da publicação pelo dono (`next` para `main`).

### Adicionado

- **Onboarding em linguagem simples**: as perguntas da instalação usam palavras do dia a dia e explicam cada opção. Inclui a oferta do **modo foco**, que deixa o chat mais limpo e pode ser recusada (o foco só liga com sua resposta, em `.claude/settings.local.json`, e se desfaz).
- **Um painel só, acima do input ou ao lado**, em toda fase (spec, plano, execução, revisão) e fora de entrega. Mostra a trilha da fase e o progresso, o que depende de você (com botão que põe o comando no input sem enviar), os agentes vivos com nome, descrição e task, e a decisão da Sombra registrada. Em janela estreita (abaixo de 144 colunas, ao lado) o painel avisa de quantas colunas precisa e `/gabarito painel` o abre dentro do chat.
- **Linguagem natural no chat e no painel**: as linhas de ferramenta viram frases ("lendo o arquivo X") e todo evento do diário mostra a origem (você, agente, medição).
- **Perguntas com botões**: mudança de assunto e ideia nova do dono viram pergunta com botões; a resposta chega ao diário (`dono.resposta`). `loop.mjs anotar` registra ideias sem despachar.
- **Pouso de contexto no teto, sem depender do dono**: o mod limpa a conversa sozinho quando o contexto passa do limite e só dá o pouso por bom quando a sessão nova mede abaixo do limite; se o `/clear` não aconteceu, repete (até 3 tentativas por fronteira, registradas no diário).
- **Loop mais fluido**: `iniciar --modelo`, recusa clara do papel de spike, reentrega com motivo, `integrar` com sha já na base, aprendizado que sobrevive a update, entrega publicada não recebe gravações, Sombra pode liberar o teto de rodadas uma vez por task, spec lida do checkout da sessão.
- **Aceite A1 automático** (`gates/test/e2e/conversa-2026-11-11/rodar-a1.mjs`): refaz a conversa de 11/11 numa cópia isolada, em 8 combinações (local do painel × 80x24 ou 180x50 × tela cheia ou não), lendo a TELA da sessão real, mais 2 conversas completas e replay offline. O agente da célula nunca vê o repositório real; o runner prova antes e depois que ele ficou intocado.
- **Fixture do A1 em entrega ativa (T55)**: a conversa roda numa entrega GM-13 ativa; a publicada fica vigiada pela asserção 8c, em outra entrega, e o `gh` da célula não vê PR na branch da conversa.
- **Aviso sozinho na linha única do painel (T56)**: sem botão do topo, e o aviso sai inteiro em 80 colunas.
- **Runner do A1 recusa diálogo de permissão (T57)**: detecta o diálogo no tty real, nunca sai com ele aberto, e valida cada fala 1:1 com o `dono.mensagem` gravado (uma por janela de 120 s do mesmo texto).

- **Medição e escrita só com onboarding (T60, REQ-DIA-1)**: o mod e o painel só gravam em `.harness/` (`contexto/<sessao>.json`, `painel-medir.json`, `fato.medido` no diário, inclusive `_sem-id`) e só chamam `gh` (`pr list`, `release list`) em repositório com onboarding, o mesmo critério da guarda (`harness.config.json` em `origin/HEAD` ou na árvore local; uma função só, `temOnboarding`). Sem onboarding o painel só lê, como na 2.0.0: nenhuma escrita em `.harness/`, nenhuma chamada a `gh`, e o resto do painel segue visível. Sem onboarding não há `.harness/contexto`, então o loop não recebe percent de contexto, como na 2.0. Corrige o MAJOR-2 do review final.

### Aceite A1 (spec:154): REPROVADA

A 2.1.0-alpha.1 **foi reprovada no aceite A1 completo** e sai como **A1 parcial declarado**, por decisão do dono em 2026-11-15 (anotado pelo orquestrador; emenda 65 aprovada pela Sombra com condições). Ela **não** é declarada aceita pelo A1; o A1 8/8 continua sendo o aceite da 2.1.0 final. Resultado da 3ª matriz, por grupo:

- **Sessões curtas (asserção 12, placement da Pane): 8/8.**
- **Conversa lateral 180x50 cheia: falha 3, 4, 5, 6, 8b, 8d, 8e, 8f, 9 e 11.**
- **Conversa acima 180x50 cheia: falha as mesmas e também a 10; a célula morreu no teto de tempo.**
- **Replay: sem medida válida.**
- **Asserção 2: "RECENTE 0" na avaliação offline.**

Classe de cada falha, caminho da evidência, tabela e veredito do diagnóstico: `docs/ledgers/GM-14.md`, seção "T25: aceite A1, 3ª matriz". O que fica para a 2.1.1 (redesenho do A1, asserções 6 e 11) está lá também. As condições da spec:155 seguem valendo para a alpha.1: CI 100 % verde, review final (Fable) e PR da alpha.1 para `next`; a 2.1.0 em `main` só o dono publica.

### Limites declarados

- **Herança da 1.x** (leitura das regras antigas, A3) e a coleta correspondente (T8): adiadas para a 2.2.
- T41 (fluidez adicional do loop): vai para a 2.1.1.
- **Pedido de confirmação falso da guarda em git só de leitura**: consultar o e-mail configurado no git (`config --get`, `--get-all`, `--show-origin`) e listar remotos (`remote`, `remote -v`) pedem confirmação como se fossem escrita no `.git/config` (`gates/src/aneis.ts:578,771-773`). Cortou 4 turnos na conversa lateral do A1. Correção na 2.1.1.
- **Pergunta com botões do condutor** (`AskUserQuestion`) é registrada como pedido de permissão (achado MINOR da T57). Correção na 2.1.1.
- A1 isolado (T49): o plugin observador não enxerga a Pane de outro plugin, então o local lateral é medido pela tela, não por propriedade do mod; o resultado vale para o commit em que rodou e para a versão do Claude Code medida.
- A1 em 80 colunas (T52): com PAROU ou pergunta aberta, o aviso do painel lateral não aparece inteiro; ele só aparece depois que a pergunta é respondida (decisão do dono).
- Pouso automático (T53): a confirmação depende de a sessão nova medir o contexto em até 120 s; sem leitura, o mod mede de novo e não confirma.
- Push e PR no modo `auto` e o redesenho do painel após 30 s sem byte novo continuam sem medição própria.

## [2.0.0] — 2026-11-11

Versão estável da 2.0. Quem está na 1.1.x: leia `docs/virada-2.0.md` (como atualizar, o que rodar de novo e como voltar). Resumo do que muda para quem usa:

### Adicionado

- **Fluxo Gabarito**: é o nome da organização do trabalho (Iniciativa, Epic e PBI) em todos os textos. A conformidade confere cards e specs contra esse fluxo.
- **Instalação e onboarding em uma fase só**: `gabarito-instalar` detecta o que o repositório já mostra, faz uma prévia e pergunta no máximo cinco coisas (política de entrega, autonomia em produção, perfil de modelos e até duas dúvidas que a detecção não resolveu). Não há mais passos a colar no terminal. Quem veio da 1.1.x roda de novo.
- **Perfis de modelo**: o perfil escolhido na instalação (economia, padrão ou qualidade) define o modelo de cada papel (implementador, revisor etc.). O doctor avisa quando um papel fica abaixo do recomendado.
- **Entrega conduzida em loop** (skill `gabarito-loop`): a partir de um plano (`plano.json`), o agente despacha uma task por vez em uma worktree própria, exige review adversarial com mutações, integra e confere o CI, e registra tudo num diário da entrega. O número de tasks em paralelo vem da medição da máquina (`capacidade.mjs`); sem medição, 1.
- **Sombra**: um agente que responde às dúvidas do loop só a partir da spec, citando a fonte, para não interromper o dono. Regra de negócio sem fonte na spec não é inventada: vira proposta de emenda, que o dono aprova ou rejeita.
- **Spec aprovada pelo dono**: `/gabarito-mestre:aprovar` grava a aprovação (com o sha da spec; se a spec mudar, aprova de novo). Mudança de spec no meio da entrega entra por emenda (`/gabarito-mestre:emenda aprovar|rejeitar <n>`), e o limite de rodadas de review só o dono libera (`/gabarito-mestre:liberar <task>`).
- **Painel no terminal** (precisa do mod do Claude Code): abre sozinho ao lado, em terminal largo, quando uma entrega começa. Mostra o plano, a equipe (contexto e tokens de cada agente) e o histórico, e a faixa acima do prompt traz o que depende do dono, com o comando inteiro. O que não foi medido aparece como `—`, nunca como zero. `/gabarito` lista as opções: `painel esquadrao` (detalhado), `painel executivo` (resumido), `color`/`mono`, `narracao on|off`, `nomes <pacote>`, `ligar`/`desligar`, `pausar` e `retomar`. Sem o mod, `pausar` e `retomar` continuam valendo e o painel não existe.
- **Pouso de contexto**: o agente marca o ponto em que dá para limpar o contexto; depois do `/clear`, o resumo de início de sessão traz a linha de retomada e o loop segue de onde parou. Com o painel, isso é automático; sem ele, o agente pede ao dono, em uma linha, que digite `/clear`.
- **Aprendizado do agente**: ao fim de um erro ou de um acerto, o agente registra a regra (ou registra que não há regra a tirar). Regras comprovadas voltam sozinhas ao resumo de início de sessão, às instruções do papel a que se destinam e à conferência de spec nova. O doctor avisa de aprendizado pendente, de papel que não existe mais e de hipótese velha.
- **Registro de decisões**: `loop.mjs registro` gera o `registro.md` da entrega (aprovação da spec, decisões da Sombra, emendas, liberações do dono, desvios, descobertas e aprendizados), sempre igual para o mesmo histórico.
- **Catálogo de ferramentas de planejamento**: entrada da **Mesa**, gerenciador local de projetos com servidor MCP (`mcp__mesa__*`), com card de Iniciativa e de Epic e busca do card pelo `cardTaskId`. Contribuição de Allan Rolli (PR #12).
- **Doctor**: linhas `loop: mod ativo | sem mod` e `db: declarado | n/a`; "mod ativo" exige prova da sessão, não basta o mod existir.
- **Base do PR da entrega**: o PR vai para a base escolhida no onboarding. Se a `main` remota ainda não tem essa escolha, a base é lida do `harness.config.json` commitado na branch, e a entrega avisa de onde ela veio. Só a base é lida da branch: as regras de produção continuam vindo da `main` remota.
- **Push e PR sem pedir de novo**: a regra R1 do `AGENTS.md` ganha uma exceção. Com entrega por PR, a spec aprovada vale como ok para o push da branch e para abrir o PR. Merge, deploy, release e tag continuam pedindo ok. Limite: um repositório com o `AGENTS.md` da 1.1.0 só ganha a exceção ao aplicar o `AGENTS.md.novo` da 2.0.0; até lá o loop para antes do push e do PR e dá ao dono os comandos. Push e PR no modo `auto` não foram medidos.

### Alterado (quebra de comportamento em relação à 1.1)

- **Hook único da guarda** (`gates/dist/guarda.js`) substitui `guard-destructive.sh` e `guard-production.sh`. Ele só pede confirmação (`ask`) ou nega (`deny`) em segredo, integridade do harness e escrita em produção; comando destrutivo local vira evento no diário, sem barrar. Nunca devolve `allow`.
- **Escape hatch removido**: as variáveis `GABARITO_ALLOW_*` deixaram de existir e nenhuma mensagem explica contorno. Para rotina de produção autorizada, use `guarda.producao.permitidos` em `harness.config.json` (lido de `origin/HEAD`).
- **`gate-task.mjs`** confere a árvore de trabalho com arquivos novos e ignorados, independente da configuração local do git.
- **Nome do catálogo**: o catálogo é `gabarito-mestre` (na pré-versão era `gabarito-mestre-next`). Quem testou a pré-versão deve remover o catálogo antigo (veja `docs/virada-2.0.md`).
- Versão `2.0.0` no plugin e em `gates/package.json`.

### Limites conhecidos

- Os aprendizados e o `registro.md` ficam no repositório local; não chegam a um clone novo (previsto para a próxima versão).
- A integração com ClickUp e o modo automático não foram ensaiados de ponta a ponta antes desta versão.
- Quando 1.1.x e 2.0 ficam instaladas ao mesmo tempo com o mesmo nome, a documentação do Claude Code diz que os hooks de um deles são deixados de fora, sem dizer qual: deixe uma só.

## [1.1.0] — 2026-09-25

Camada de fluxo (Workflow TRUE: Flight Levels + Kanban), onboarding na instalação, versionamento trunk-based como gate,
orquestração por subagente com paralelismo medido e contexto em camadas. **Aditiva sobre a 1.0.1**: nenhuma regra, gate,
hook, skill ou agente removido (ADR-CTX-1: texto do núcleo do `AGENTS.md` migrou para a referência; regra não sumiu).
Repos 1.0.x não mudam até rodarem `instalar.sh --atualizar`.

> **Aviso:** um repositório já em nível 2 ou 3 com o harness 1.0.1 **cai para nível 1** assim que
> `harness-doctor` 1.1.0 rodar, até o onboarding ser refeito — as checagens novas (fluxo, versionamento,
> changelog, tamanho do `AGENTS.md`) contam para o nível 2. Não é regressão do harness: é o doctor medindo
> em vez de presumir. Rode o onboarding para recuperar o nível.

### Adicionado
- **Fluxo** — `reference/fluxo.md` (7 seções: níveis · 8 tipos de card · políticas · movimento · propagação ·
  compromisso/WIP/vazão · métricas medem item, nunca pessoa), instalado em `docs/harness/fluxo.md`; `templates/fluxo/`
  com os 8 cards; `reference/ferramentas-mcp.json`; seção `fluxo` do `harness.config.json` — gravada pelo onboarding,
  nunca pelo template. Regra **R19 — fio condutor obrigatório** (`AGENTS.md §7`).
- **Onboarding** — `gabarito-instalar` em 4 fases (instalação · fluxo · versionamento · orquestração), gatilho por
  `resolvidoEm` de cada fase, detecção da ferramenta de planejamento por MCP (`claude mcp list` + tools visíveis),
  leitura da Iniciativa só com ok em uma linha (I10: existe ≠ ativa; I4: vazio não é prova), escrita na ferramenta
  desligada por default (ADR-FLX-2), `CODEOWNERS` a partir de "Áreas e donos", `docs/fluxo/` quando não há ferramenta,
  modo `--vincular <PBI>`; `gates/scripts/onboarding-config.mjs` (merge chave a chave, `_comment` preservado, `--settings`).
- **Versionamento** — regra **R20** (`AGENTS.md §3`, detalhe em `referencia.md §10`); hook `guard-versioning.sh`
  (branch `tipo/<PBI>-slug` · `wt/<PBI>-<n>` · commit `tipo(PBI): assunto`, inclusive `-m "$(cat <<'EOF' …)"`, `-F`,
  `-am`), escape hatch `GABARITO_ALLOW_VERSIONING` (hatches não cruzam), fail-open sem onboarding;
  `gates/scripts/versionamento-check.mjs` (ignora merge commits; CI com `fetch-depth: 0`); templates
  `PULL_REQUEST_TEMPLATE.md` (fio condutor, banco e deploy, prova, revisor humano), `CHANGELOG.md`, `backlog.md` —
  instalados pelo onboarding só se ausentes; atestado `squash-titulo-pr`.
- **Orquestração** — regra **R21 — orquestrador despacha, não implementa** (`AGENTS.md §6`; velocidade nunca compra
  concorrência); hook `session-card.sh` (SessionStart: cartão ≤ 40 linhas via `cartao-sessao.mjs` — modelo e validade,
  PBI/Epic/Iniciativa, PBIs em voo, slots, doctor em cache, envelhecidos, LER PRIMEIRO, versão instalada × plugin,
  superpowers); hook `remind-orchestrator.sh` (UserPromptSubmit, `lembretePorPrompt`, desligado por default, nunca
  bloqueia); `.harness/fluxo-cache.json`; política de modelo por alias com validade de 90 dias (ADR-ORQ-1).
- **Paralelismo** — `gates/scripts/capacidade.mjs` (cores, load, memória disponível via `vm_stat`/`MemAvailable`,
  disco, processos pesados excluindo a árvore do Claude Code; `slots`; `--calibrar`; `GABARITO_PARALELISMO`);
  `arquivosDeContenda` (serial sem override); `isolamentoWorktree` resolvido no prompt do implementador
  ("Isolamento: porta · schema · namespace — não use outro"); escalada ao usuário após `rodadasAntesDeEscalar`.
- **Doctor** — checagens `fluxo-configurado`, `iniciativa-resolvida` (atestado), `versionamento`, `changelog`,
  `tag-semver` (opcional), `agents-tamanho` (núcleo ≤ 17.291 B, Apêndice ≤ 4.096 B), `paralelismo-calibrado` e
  `warn modelo-resolvido` (aviso, não entra no nível); `--cache` (24 h); linha "checagens novas da 1.1.0: rode o
  onboarding ou declare o nível medido".
- **Instalador** — `--atualizar` (`.novo` + `diff --stat`, aviso de que R19–R21 agora são do harness e as regras de
  projeto passam a R30+, com renumeração no Apêndice), `--atualizar --gates-substituir` (ADR-TIM-1: só `tools/gabarito-gates/`, `.bak`, recusa por hash divergente),
  `--codeowners`; `tools/gabarito-gates/.instalado.json`; emenda do `.gitignore` (`.harness/doctor-cache.json`,
  `.harness/fluxo-cache.json`, `*.novo`, `*.bak`); `scripts/test/instalar.test.sh`.
- **Conformidade** — checklists por tipo de card (Iniciativa, Epic com lista de PBIs, US, Enabler, TechDebt, Tarefa,
  Spike, Bug) citando `fluxo.md §2`; fio condutor no design (`Iniciativa:`/`Epic:` + PBIs) e no plano (`PBI:` único,
  `Epic:`, tipo por task); contenda serial no grafo; fail-open declarado — sem `fluxo.resolvidoEm`, fio condutor é AVISO.
- **Referência** — `referencia.md §3.5` "Camadas de contexto" (orquestrador não lê saída bruta que um subagente possa
  resumir) e `§10` "Versionamento"; `adocao.md §4` "MCP demais no contexto" e `§5` reescrito (orquestração por pessoa
  **com** ownership por área); `prompts.md` com "Isolamento" (Implementador) e "Antes de despachar" (Orquestrador);
  `AGENTS.md §6` com a tabela de 5 camadas de contexto e Apêndice com Fluxo · Versionamento · Modelo · Paralelismo ·
  Isolamento · Áreas e donos.
- CI deste repositório: job `instalador` (`instalar.test.sh`, Ubuntu + macOS) e job `texto` (7 seções de `fluxo.md`;
  R19/R20/R21/R30+ e `§3.7` = 0 no `AGENTS.md`; `§3.5` e "Versionamento" em `referencia.md`; "MCP demais" em
  `adocao.md`; `AskUserQuestion` e nenhum `mcp__` no `allowed-tools` da skill; três `version` iguais; sem `"hooks"`
  em `plugin.json`; sem "77 testes"; lista de nomes da 1.0.1 presente).

### Alterado
- `AGENTS.md`: núcleo com teto de **17.291 bytes** (ADR-CTX-1) — os blocos "Motivo"/"Gate" de R2/R3, os "dois
  incidentes" do §6, "Consequência prática", "Fronteira com UI/UX" e a lista de limites dos hooks do §9 e o comando do
  §0.2 migraram para `referencia.md §5/§11/§12/§3.1`, `adocao.md §1` e README; §7 reescrito (Iniciativa → Epic → PBI,
  **um plano por PBI** — ADR-FLX-1; Ready/Done por altitude); papéis do orquestrador/implementador/revisor; ponteiro
  `§3.7` corrigido para `§3.4`; §8 ganha a revisão das políticas de fluxo.
- **Numeração das regras de projeto (quebra para quem já adotou):** as regras específicas do projeto, no Apêndice do
  `AGENTS.md`, passam de `R19+` a **`R30+`**, porque R19–R21 agora são regras do núcleo. Quem já adotou a 1.0.x e tem
  R19+ no Apêndice precisa renumerar para R30+ e atualizar as referências a elas (`instalar.sh --atualizar` avisa).
- `referencia.md §3.1` (worktree `wt/<PBI>-<n>`) e `§3.4` ("unidade da PR é o PBI"; WIP por nível em `fluxo.md`;
  "Sem sprint, sem timebox, sem WIP formal" removido).
- `adocao.md`: escada de níveis de adoção alinhada ao que o doctor mede de fato; a orientação deixa de assumir uma
  pessoa sênior orquestrando sozinha.
- `hooks/_common.sh`: `gabarito_escape_hatch <ROTULO> <VAR>` (R2 e R3 continuam aceitando uma pela outra — comportamento
  medido da 1.0.1; R20 não cruza), `gabarito_repo_root` (`git rev-parse --show-toplevel`, monorepo em subpasta),
  `gabarito_config_get`.
- `templates/gabarito.yml`: `fetch-depth: 0`, job `versionamento` (Conventional Commits com escopo do PBI e nome de
  branch contra o histórico da PR), nome do job de testes sem número.
- `templates/attest.json`: chaves `iniciativa-resolvida` e `squash-titulo-pr`. `templates/harness.config.json`: só o
  `_comment` (as seções novas nascem no onboarding).
- `gates/package.json`: versão alinhada ao plugin (era `1.0.0`, M12) e `bin` novos.
- `/gabarito-doctor`: explica `warn` (≠ `FALTA` ≠ `--`), a linha "checagens novas da 1.1.0" e `--cache`.
- `gabarito-implementador`: bloco "Isolamento", idêntico ao de `prompts.md`.
- `gabarito-instalar`: `allowed-tools` com `AskUserQuestion`, `Edit`, `Bash(claude mcp list:*)` — nenhum `mcp__*`
  (permissão por chamada, R3).
- `.github/PULL_REQUEST_TEMPLATE.md` deste repositório passa a ser o `templates/PULL_REQUEST_TEMPLATE.md` do plugin.
- README: seções Fluxo, Onboarding, Versionamento, Orquestração e modelo, Paralelismo medido, Contexto em camadas,
  Atualizar de 1.0.x e a tabela "Medições da 1.1.0" (M14/M15); limites declarados novos (hooks de versionamento, raiz
  por cwd em 3 gates da 1.0.1, falso positivo de `ledger-versionado`); contagem de testes medida nesta versão — gates
  268 (241 mjs + 27 ts), hooks 271, instalador 70 casos.

## [1.0.1] — 2026-09-05

Correções do review adversarial independente (2 Critical, 7 Important, 14 Minor).

### Corrigido
- **Hooks — bypass por heredoc sem aspas** (C1): `cat > x <<EOF` + `$(rm -rf …)` passava; agora o corpo só é
  ignorado quando o terminador é citado (`'EOF'`), e linhas com `$(`, crase ou `${` são mantidas.
- **Gates — scripts mudos em caminho com espaço ou acento** (C2): o guard de entrypoint usava `file://` cru e
  `main()` não rodava (exit 0 silencioso). Agora usa `fileURLToPath` + `resolve`.
- **Hooks — falsos negativos** (I1): `{ rm -rf; }`, `then`/`do`, `\rm`, `nohup`, `timeout N`, `bash -c`, `eval`,
  `<<<`, `fs.rmSync(…recursive)`, `shutil.rmtree`, `find -delete|-exec rm`, `rimraf`, `git rm -r`,
  `git reset --hard`, `git worktree remove --force`, `rsync --delete`, `docker rm -f`, `aws s3 rm --recursive`,
  `gsutil rm -r`.
- **Hooks — host com sufixo `-prod` fora de URL** (I2): `psql -h db-prod.example.com`, `prod.internal`.
- **Hooks — menção ≠ acesso** (I3): `grep`, `rg`, `sed`, `echo`, `git log/commit -m` e heredoc de anotação não
  bloqueiam mais; o que vem depois de `|`/`;`/`&&` continua varrido.
- **Escape hatch** (I6): só no início do comando ou no ambiente; motivo ≥ 8 caracteres e ≥ 2 palavras;
  alias `GABARITO_ALLOW_PRODUCTION` para R3.
- JSON do aviso válido com TAB/controles no motivo (M1); stdin vazio/malformado avisa em stderr (M2);
  hooks invocados via `bash "…"` para não depender do bit +x (M3); `instalar.sh` sem `|| true` mascarando o
  doctor, sem `.DS_Store`, com padrão citado (M5); contagem de testes unificada em 77 (I5).

### Alterado
- Pacote de gates renomeado para `gabarito-gates`; exemplos de import em `gates.md` usam caminho relativo (M6).
- Template de CI não liga mais a guarda de migrations por padrão — calibre antes (I7).
- `/gabarito-doctor` prefere a cópia instalada em `tools/gabarito-gates/` (M11).
- `gabarito-review`: `allowed-tools` restrito a `git checkout -- *` (M10).

### Adicionado
- Suíte de testes dos hooks (`hooks/test/guards.test.mjs`, 148 casos) com os corpora do README.
- Seção "Limites declarados" no README e no `AGENTS.md §9`.
- Arquivos de comunidade: CONTRIBUTING, CODE_OF_CONDUCT, SECURITY, templates de issue/PR, CODEOWNERS, CI.

## [1.0.0] — 2026-09-05

Primeira publicação: marketplace + plugin com hooks R2/R3, 4 skills, 3 agents, `/gabarito-doctor`, 7 gates
(77 testes), instalador, templates e README com as 13 medições.

[1.1.0]: https://github.com/gabrielnfc/gabarito-mestre/compare/gabarito-mestre--v1.0.1...gabarito-mestre--v1.1.0
[1.0.1]: https://github.com/gabrielnfc/gabarito-mestre/compare/gabarito-mestre--v1.0.0...gabarito-mestre--v1.0.1
[1.0.0]: https://github.com/gabrielnfc/gabarito-mestre/releases/tag/gabarito-mestre--v1.0.0
