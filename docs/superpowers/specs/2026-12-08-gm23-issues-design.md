# GM-23: as issues abertas do gabarito (loop, Stop, teto, emenda, painel, gates e instalação)

Iniciativa: não vinculado · Epic: não vinculado (regra da GM-19, D-G39, herdada) · PBI: GM-23 (Bug, com melhorias) · Versão: **2.5.0 (D-23-3)** · Data: 2026-12-08 · Base: `next` cbd6136a (plugin 2.4.0, igual a `main`) · Branch: `enabler/GM-23-issues`

**Tipo Bug.** As 28 issues abertas (#39 a #67, menos #44, que é PR) são comportamento errado com reprodução: o loop prende, o Stop esconde a resposta, o painel mente, o gate dá falso positivo. A #39 entra só pelo item 1. Os itens 2 a 5 dela viraram as issues #68 a #71 (D-23-4). (c)

**STATUS: r4, emenda final do redator.**
- Histórico: a r2 corrigiu o review r1 (REPROVADO, 1 BLOCKER, 9 MAJOR, 14 MINOR; `.claude-tmp/gm23/review-spec-r1.md`); a r3 aplicou as decisões S1 a S19 da Sombra (`.claude-tmp/gm23/sombra-decisoes.md`).
- A r4 aplica a Sombra no teto (`.claude-tmp/gm23/sombra-teto-spec.md` §1 a §3, N1 a N5, e os MINOR da §4 como aceite de task) e a D-23-7 (REQ-APR-1 e REQ-APR-2).
- Aprovação: pela Sombra (D-23-6), depois de conferir o diff da r4. Não há outro review. Falta só a S20.
- **O que o sistema faz hoje:** a tabela "Fatos medidos".
- **O que está escrito que fará:** tudo a partir de "Decisões". Nada foi executado.

**Objetivo (dono, D-23-1):** "Vamos atacar todas as issues registradas, o nosso goal vai ser o gabarito corrigido e rodando em prod." Escopo: as 28 issues abertas e o PR #44 (corrige a #41). Autorização até produção: D-23-2.
**Desenho em uma frase:** o Stop só bloqueia o que o orquestrador pode fazer agora; a saída do teto (Sombra ou dono) sempre tem caminho; a emenda ancora na task quando ela não tem REQ; as mutações vêm da branch revisada; o painel diz o motivo e não convida a encerrar entrega em curso; gates e doctor deixam de dar falso positivo.
Fontes: `docs/superpowers/specs/2026-12-08-gm23-decisoes-dono.md` (D-23-1 a D-23-5); issues #39 a #67 (`.claude-tmp/gm23/issue-<n>.md`, não versionado); `.claude-tmp/gm23/triagem.md`; `.claude-tmp/gm23/review-spec-r1.md`; review r2 do PR #44 (`../gabarito-mestre-wt/aprovar-entrega/.tmp-review-r2.md`); `docs/aprendizados/processo-orquestrador.md` (P9, P15, P19).

Legenda: **(a, medido)** número de execução nesta redação · **(a, lido)** conferido no arquivo nesta redação · **(b)** dito pela issue, por spike ou terceiro e não reconferido aqui · **(c)** escolha do redator, reversível · **(M, a medir)** falta medir. Decisões e requisitos são (c), salvo marca. Caminhos relativos a `plugins/gabarito-mestre/`, salvo `docs/`, `.claude-tmp/`, `.harness/` e `CHANGELOG.md`.

## Fatos medidos (2026-12-08)

| # | Fato | Fonte | Marca |
|---|---|---|---|
| M1 | Pendência `dono` (`dono.mensagem` sem fechador) entra em `pendenciasAprendizado`; o Stop dá `block` 1 vez por gatilho, como decidiu a GM-14 FIEL-2 (b). Fora do Stop, a pendência `dono` não barra o `Agent` (`pendenciasQueBarram`) e só pesa no `aprender` de `proximaAcao` antes de `pousar` e de `concluir` | `gates/src/pendencias.ts:79-92`; `gates/scripts/stop-loop.mjs:278-290`, `:599`; `gates/src/pouso.ts:282-289`; `docs/superpowers/specs/2026-11-11-gm14-clareza-design.md:33`, `:94`; `gates/test/stop-loop.test.mjs:1158-1172` | (a, lido) |
| M2 | Com pouso pendente o Stop só abranda `despachar`, `integrar`, `pousar` e `parar sem_pouso`; `parar teto_rodadas` com a Sombra decidindo vira `sombra_decide_teto` e dá `block`. O mod nega todo `Agent` com pouso pendente | `stop-loop.mjs:612`, `:630-637`; `mod/gabarito.mjs:890-893` | (a, lido) |
| M3 | `pedidoDeClear` devolve "nenhum" sem leitura própria do mod (D-P13, r.12). O `proxima` e o Stop passam esse resultado a `proximaAcao` como `pousoPendente`, então `pousar` gravado sem mod (`percent: null`) não faz nenhum dos dois esperar | `gates/src/pouso.ts:447-458`; `gates/scripts/loop.mjs:1506-1508`; `stop-loop.mjs:558-577` | (a, lido) |
| M4 | `percentDaSessao` aceita a leitura com `em` de até 120 s, sem olhar `sessao.inicio {origem: clear}`. A regra sem mod só fecha o pouso com `sessao.inicio {clear}` de sessão DIFERENTE da que pousou | `loop.mjs:1349`, `:1367-1377`; `gates/src/pouso-pendente.ts:137-144` | (a, lido) |
| M5 | Id da sessão do Claude depois do `/clear`: a #62 diz que é o mesmo; o código da regra sem mod supõe outro | issue #62 | (b); (M, a medir) na T0 |
| M6 | `freioDaLiberacao` só conhece `abordagens_esgotadas` e `orcamento_estourado`; `decisao.sombra` com `libera: false` não freia. `freioDaLiberacao` e `sombraDecideOTeto` são puras, sem `raiz`, e o painel e o lote as chamam assim. `hashDaLiberacao` mora em `scripts/loop.mjs` e lê os achados do disco | `gates/src/loop.ts:579-613`; `gates/src/painel.ts:596`, `:1049`; `gates/src/depende.ts:15`, `:368`; `loop.mjs:1465-1473`, `:2368`, `:2387` | (a, lido; linhas de `painel.ts`/`depende.ts` do review r1) |
| M7 | `trechoDoReq` só começa em `**<REQ> ` ou `**<REQ>**` e termina em qualquer linha que começa com `#`; `reqNaSpec` do `emenda propor` usa a mesma função | `gates/src/sombra.ts:73-83`; `loop.mjs:1733-1741` | (a, lido) |
| M8 | `concluir` recusa `sha_igual` contra o último `task.concluida` da task, sem olhar `task.reaberta` posterior | `loop.mjs:2141-2151` | (a, lido) |
| M9 | A retomada é 1 por task e só `origem: retomada` a gasta. Órfã com a retomada gasta e 0 vivos ⇒ `parar nao_conseguiu`. Em voo, `reaberta.dono` deixa no mesmo estado (`implementando`, `em_revisao`, `corrigindo`), e `reaberta.retomada` volta a `pendente`, `concluida` e `reprovada`. `implementando` não aceita `iniciada.implementador`: `gravar` recusa `transicao_invalida` | `gates/src/loop.ts:97-102`, `:386-391`, `:408`, `:447-450`; `loop.mjs:636-641` | (a, lido) |
| M10 | `iniciar --executor orquestrador --motivo` já existe (GM-20 DT12, 1 por vez por entrega). Vale só onde a tabela aceita `iniciada.<papel>` | `loop.mjs:2123-2139` | (a, lido) |
| M11 | A forma de `emenda.proposta` exige `req` (`exigirReq`). `validarProposta` recusa `req fora da task` e `arquivos exigem task`. O congelamento casa proposta com task por `req` ou por `arquivos`; `versaoDoReq`, `reqsCongelados` e `quemRedigeNaAncora` indexam por `req`. `registrar` com `fora_da_regra` exige `emenda_seq` de proposta de REQ da âncora (task sem `reqs` ⇒ sempre recusa) | `gates/src/formas.ts:565-575`; `gates/src/emenda.ts:128-152`, `:167-168`; `gates/src/loop.ts:285-292`; `gates/scripts/sombra.mjs:488-496` | (a, lido) |
| M12 | O formato documenta `mutacoes` em `.harness/entregas/<id>/mutacoes-<task>.json`. `.harness` é área de integridade em toda raiz, inclusive o `.harness/` de dentro da worktree. O `integrar` lê as mutações de `c.raiz` (árvore principal) na l.1108, antes do rebase (l.1112) | `reference/fluxo.md:374`; `gates/src/aneis.ts:492`, `:524-529`; `loop.mjs:946-962`, `:1108-1112` | (a, lido) |
| M13 | A worktree `.harness/worktrees/<n>` registrada é isenta do anel do principal quando `ancora` = `CLAUDE_PROJECT_DIR`. O teste de costura cobre `echo x > abs` e `cd wt && >`, mas não heredoc | `aneis.ts:461-472`; `gates/src/guarda.ts:513-535`, `:692`; `gates/test/anel-worktree.test.mjs:94-102`, `:123` | (a, lido) |
| M14 | `SEGREDO` casa JSON minificado: `{"base":"https://exemplo.dev","conta":"teste@exemplo.dev"}` ⇒ `true`. Com `"`, `'`, `,`, `{`, `}` fora das 2 classes ⇒ `false`, e `https://user:pass@host` segue `true` | `gates/scripts/gate-task.mjs:32`; `node -e` desta redação | (a, medido) |
| M15 | `calibrarCapacidade` usa `npm test` por padrão e não lê `gates.suites`. O `proxima` lê os slots de `capacidade.mjs --medido` | `gates/scripts/capacidade.mjs:509`, `:543`; `loop.mjs:1264-1281` | (a, lido) |
| M16 | `GLOB = /[*?[\]{}]/` recusa colchete em `arquivos`; o gate compara o escopo literalmente (igual ou prefixo de diretório) | `loop.mjs:111`, `:527-528`; `gate-task.mjs:285`; `gates/scripts/plano-executavel.mjs:12-16` | (a, lido) |
| M17 | A contenda só é conferida dentro do mesmo plano | `gates/src/plano.ts:188-196` | (a, lido) |
| M18 | `abrir` não toca `node_modules` nem workspaces (0 ocorrências em `loop.mjs` e `plano-executavel.mjs`) | `grep` desta redação | (a, medido) |
| M19 | `avisoDePlanoAberto` usa o último PR mergeado de `prs()` (qualquer `via`, inclusive `titulo`) e dispara a cada leitura enquanto o plano tem task aberta (GM-21 DT1, emenda 6) | `gates/src/trilha.ts:206-212`; `gates/scripts/painel.mjs:795`; `gates/scripts/painel-medir.mjs:348-374` | (a, lido) |
| M20 | A linha do PROJETO com plano inválido tem texto fixo `? plano inválido`. O motivo já fica em `linha.motivo` e o painel o mostra na linha FASE, mas não vai a `avisos`. A GM-14 REQ-LNG-1 proíbe nome técnico no render (`\.(json\|mjs\|md)\b`) e o teste diz "o motivo vai à parte" | `gates/src/projeto.ts:353-361`, `:400`; `gates/test/projeto.test.ts:172-173`; `gates/test/painel.test.ts:1699`; `docs/superpowers/specs/2026-11-11-gm14-clareza-design.md:63` | (a, lido) |
| M21 | `task.herdada` de task que está no plano não conta (GM-21 DT10); o `herdar` só recusa task de `plano.json`, não de plano `.md` (GM-21 DT9). Hoje `total = taskIds.length - fora + herdadas` | `projeto.ts:380-392`; `gates/scripts/onboarding-herdar.mjs:116`, `:276-285`, `:325`; `docs/superpowers/specs/2026-11-26-gm21-relato-consumidor-design.md:75-76` | (a, lido) |
| M22 | Os títulos de Epic vêm só da árvore atual; os cards vêm de todas as worktrees | `painel.mjs:367-379`, `:423`; `projeto.ts:96-108`, `:300` | (a, lido) |
| M23 | `modelo-resolvido` avisa por igualdade estrita entre o alias gravado e o papel `orquestrador`, como pediu a GM-21 REQ-ORQ-1 | `gates/scripts/harness-doctor.mjs:871-876`; spec GM-21 l.112 | (a, lido) |
| M24 | O doctor diz só `loop: sem mod` e `mod não carregado nesta sessão`, sem causa | `harness-doctor.mjs:1294`, `:1585` | (a, lido) |
| M25 | `fluxo-status-fl1` é `warn`; não há checagem de `epic:` ausente ou de Epic inexistente; o doctor não tem `--strict` | `harness-doctor.mjs:932-951`; `grep strict` | (a, lido) |
| M26 | `instalar.sh` não copia `gates/test/` (nem no `--atualizar`). Quem instalou com versão que copiava fica com testes do plugin que quebram (`package.test.mjs:135-146` espera `e2e/repo-exemplo`) | `scripts/instalar.sh:5`, `:99-104`; `gates/test/package.test.mjs:135-146` | (a, lido); de qual versão o instalador deixou de copiar: (M) |
| M27 | PR #44: base `main` (não `next`), 4 commits. O CI `texto — invariantes da 1.1.0` falha em 2 checagens de CHANGELOG ("sem [Unreleased]"). Review r2: 1 MAJOR (sem argumento, o texto mudou em 5 de 5 cenários) e 1 MINOR (o CHANGELOG diz o contrário). O PR altera `aprovar-spec.mjs`, `loop.mjs`, `skills/aprovar/SKILL.md`, `CHANGELOG.md` e os testes `aprovar-spec`, `fumaca-e4`, `fumaca-gm14.test.mjs`, `loop-cli-4`, `painel-cli` | `gh pr view 44`, `gh pr checks 44`, log do run 46925257718; `.tmp-review-r2.md` | (a, medido) |
| M28 | O Stop dá `block` em `despachar`/`integrar` sempre que há ação. O contador de Stops sem progresso só anda no caminho do `block`, e com 3 grava `loop.parar {sem_progresso}`. O Stop não lê `nota {tipo: duvida}` aberta | `stop-loop.mjs:83-98`, `:635-677`; `loop.mjs:2024-2062` (`anotar --tipo duvida`) | (a, lido) |

Não medido (vai a Pendências): M5. Também:
- o deny de escrita por heredoc na worktree (#52 parte 1) com `CLAUDE_PROJECT_DIR` presente;
- a causa de o mod não carregar no consumidor (#50).

## Decisões (não reabrir sem fato novo)

Do dono (`2026-12-08-gm23-decisoes-dono.md`):
- **D-23-1** Escopo: todas as issues abertas (#39 a #67) e o PR #44; meta: gabarito corrigido e em produção. Correção genérica: nada do projeto consumidor no plugin (D-G41).
- **D-23-2** Autorização até produção (`next ⇒ main`, tag/release, plugin local, no molde da GM-21). Qualquer vermelho ⇒ parar antes do merge.
- **D-23-3** Versão 2.5.0.
- **D-23-4** Os itens 2 a 5 da #39 viram as issues #68 a #71, fora da GM-23. A #39 fecha com o item 1.
- **D-23-6** Aprovação da spec delegada à Sombra, depois do review adversarial (teto de 2 rodadas).
- **D-23-7** Defeitos achados no caminho entram direto na GM-23, sem issue. São dois: A1 (REQ-APR-1) e A2 (REQ-APR-2).
- **D-23-5** As mudanças de segurança estão autorizadas: REQ-SEG-1, REQ-ANL-1 (se T0 = deny) e REQ-TETO-4. Condição: os casos de ataque existentes seguem pegos, com review adversarial. A REQ-MUT-1 opção (b) também foi autorizada, mas não entra: a Sombra escolheu S4 = (a), e a guarda não muda para as mutações.

Técnicas (c), cada uma com a alternativa rejeitada:
- **DT1 O Stop só bloqueia o que o orquestrador pode executar agora.** Uma função pura nova, `stopPodeBloquear(acao, contexto)` em `gates/src/stop.ts` (com `dist/stop.js`). Ela recebe a ação já calculada e devolve `block` ou `aviso`. Viram aviso:
  - a pendência `dono` (REQ-STP-1, S15);
  - qualquer ação que exige despacho com pouso pendente ou contexto no teto (REQ-STP-3);
  - a ação já bloqueada sem progresso (REQ-STP-2, S1).

  Rejeitado: tirar todo `block` do Stop, porque o `block` é o que mantém o loop autônomo andando entre turnos.
- **DT2 A recusa da Sombra é freio sobre o diário.** `freioDaLiberacao` ganha o motivo `sombra_recusou`, calculado só do diário, sem `raiz`. Há `decisao.sombra` com `libera: false` na consulta de liberação da task. Depois dela não há `review.veredito`, `task.reaberta` nem `spec.emendada` da task. A assinatura de `freioDaLiberacao` e `sombraDecideOTeto` não muda, e os 4 leitores a herdam sem mudar código (`proxima`, lote, painel, Stop). Rejeitado: o hash vigente (`hashDaLiberacao`), porque lê o disco e exigiria mudar a assinatura nos 4 leitores, inclusive no mod (S16).
- **DT3 Emenda ancorada na task.** Chave da âncora = `req` quando há, senão `task:<id>`. A forma de `emenda.proposta` aceita `req` ausente com `task` presente. `versaoDoReq`, `reqsCongelados`, `quemRedigeNaAncora` e as rejeitadas por âncora passam a indexar pela chave. O congelamento casa a proposta sem `req` pela própria task. Ver S3.
- **DT4 As mutações que valem são as da branch revisada.** O `integrar` lê `t.mutacoes` com `git show <sha aprovado>:<caminho>` quando o arquivo está no escopo da task. Fora do escopo, lê da árvore principal como hoje. O `iniciar revisor` exige o arquivo no sha do último `task.concluida` (`git show <sha>:<caminho>`). O `abrir` não exige o arquivo de task ainda não implementada. Ver S4.
- **DT5 Colchete não é glob.** `GLOB` passa a `/[*?{}]/`. Todos os leitores de `arquivos` lidos comparam o texto literal (M16).
- **DT6 O painel diz o motivo sem nome técnico na linha.** A linha mostra o rótulo curto do motivo, dentro da REQ-LNG-1. O motivo detalhado vai a `avisos` (S18). Nenhum progresso é inferido por diff (I4/I6).
- **DT7 Regra única para o pouso aceito sem mod.** `pousoAceitoSemMod(eventos, onboarding, medicao)` nova em `gates/src/pouso-pendente.ts`.
  - Vale só para `sessao.pouso` com `percent: null`.
  - Reusa o critério de fechamento de `pousoPendente`, sem copiá-lo: o "limpou" de `pouso-pendente.ts:137-144` é extraído para um helper que as duas chamam, já corrigido por M5.
  - O `proxima` e o Stop a usam ao lado de `pedidoDeClear` (`pousoPendente: clear.pendente || clear.adiado || aceito`).
  - O pedido de `/clear` do painel não a usa (D-P13 intacta).
  - Ver S2.

Da Sombra (`.claude-tmp/gm23/sombra-decisoes.md`, 2026-12-08): S1 a S19 decididas, nenhuma `fora_da_regra`. Cada uma está no REQ dela, no formato "Decidido (Sombra, 2026-12-08)".

ADRs: nenhuma. Revogação de decisão anterior, só uma: a cláusula "block 1× por gatilho" da GM-14 FIEL-2 (b), na S15, com fonte nova (D-23-1, D-23-4, defeito medido). Segundo a Sombra, D-P13 (S2), REQ-LNG-1 (S18), GM-21 REQ-ORQ-1 (S9) e DT9/DT10 (S13) ficam de pé.

## Requisitos

Regra transversal: fixtures genéricas (`PBI-7`, `GM-99`, branches `feat/PBI-7-loop`); nenhum nome do consumidor.
- Os testes de cada REQ vêm em 2 grupos: **reproduz** (falha hoje e passa com a mudança) e **regressão** (cláusula negativa, com troca de valor antes do commit, P15).
- **P15:** todo cenário que produz contagem lê cada campo produzido (`total`, `pct`, `restantes` e os `totais`), não só o campo novo.
- **P19:** cada REQ que muda contrato de comando ou estado lista em "Fixam o antigo" os testes que afirmam o comportamento de hoje (`git grep` em `gates/test/`). Eles entram no escopo da task, marcados "só fixture" ou "muda asserção", e a mudança de asserção é nomeada no commit.
- **P9:** cada REQ que cruza camada nomeia 1 teste que atravessa as duas pelo adaptador real.

### G1 Stop hook

**REQ-STP-1 Mensagem do dono não bloqueia o fim do turno (#39 item 1, #66).** `gates/scripts/stop-loop.mjs:278-290`, `:599`; `gates/src/stop.ts` (novo).
- Dado loop ativo e só a pendência `dono dono:1` aberta, Quando o Stop roda, Então devolve `systemMessage` com o texto de hoje e **sem** `decision: block`, na 1ª vez e nas seguintes.
- Dado pendência `review s:3` ou `parar mod:1` (não-dono) nova, Então `block` como hoje (regressão).
- Dado `dono:1` e `review s:3` abertas, Então `block` (há pendência não-dono nova) e o texto lista as duas.
- Dado `dono:1` aberta e o loop pronto para `pousar` ou `concluir`, Quando `loop.mjs proxima` roda, Então `acao = aprender` como hoje: a cobrança da pendência `dono` fica no `aprender` de `proximaAcao` antes de `pousar` e de `concluir` e em "depende de você" (FIEL-2 b) (regressão).
- **Decidido (Sombra, 2026-12-08) S15: opção (a).**
  - Motivo: reverte só a cláusula "block 1× por gatilho" da GM-14 FIEL-2 (b), com fonte nova (a ordem do dono de fechar a #39 pelo item 1 e o defeito medido 4 vezes seguidas). O resto da FIEL-2 (b) fica: a cobrança no `aprender` antes de `pousar`/`concluir` e em "depende de você".
  - Fontes: spec GM-14 `:30`, `:94`; D-23-1, D-23-4; issue-39.md:11-13.
- Reproduz: `stop-dono-so-avisa`, `stop-dono-e-review-bloqueia`. Regressão: `stop-review-bloqueia-igual`, `stop-parar-mod-bloqueia-igual`, `proxima-dono-aprender-antes-de-pousar-igual`.
- Fixam o antigo:
  - `test/stop-loop.test.mjs:1158-1172`: a mutação M-F2c e o `bloqueia(r1, /aprendizado pendente: dono dono:1/)` mudam de asserção para `avisa`, e o commit cita S15;
  - `:1116-1154`: sem mudança;
  - `test/loop.test.ts`: os casos de `aprender` com `dono`, sem mudança.
- Mutações: MS1-a (voltar a `block` para `dono`) ⇒ cai `stop-dono-so-avisa`. MS1-b (tratar toda pendência como aviso) ⇒ cai `stop-review-bloqueia-igual`.
- P9: 1 caso pelo `stop-loop.mjs` real por stdin, sobre o diário que o gatilho de mensagem grava.

**REQ-STP-2 O Stop não esconde a resposta que espera o dono (#66).** `stop-loop.mjs:635-677`; `loop.mjs` (`anotar --tipo duvida`, só leitura).
- Dado `nota {tipo: 'duvida'}` aberta (sem `--fechar`) nesta entrega, Quando o Stop roda com ação `despachar` ou `integrar`, Então `systemMessage` com a ação e "aguardando o dono", sem `block`. O contador de Stops sem progresso **anda** (grava como no `block`), então o `loop.parar {sem_progresso}` segue saindo no 3º Stop sem progresso.
- Dado a mesma ação (mesmo `tipo`, mesmos itens) já bloqueada 1 vez, sem evento de progresso entre os dois Stops, Então a 2ª vira aviso. O contador anda nos dois caminhos: o 3º Stop sem progresso grava `loop.parar {sem_progresso}` como hoje.
- Dado a dúvida fechada, Então o Stop volta a bloquear como hoje (regressão).
- **Decidido (Sombra, 2026-12-08) S1: opção (a)**, 1 `block` por (ação, nº de eventos de progresso), aviso depois, contador andando nos dois caminhos.
  - Motivo: é o que a #66 pede ("só bloquear 1 vez por ação/sha"); mantém o `block` da 1ª vez e o `sem_progresso` e não depende de medir se o wakeup do `/loop` grava `dono.mensagem`.
  - Fontes: issue-66.md:15-16; `gates/scripts/stop-loop.mjs:640-675`.
- Reproduz: `stop-duvida-aberta-avisa`, `stop-mesma-acao-bloqueia-uma-vez`, `stop-aviso-conta-sem-progresso` (3 Stops, o 2º e o 3º em aviso, ⇒ `loop.parar sem_progresso` gravado). Regressão: `stop-duvida-fechada-bloqueia`, `stop-sem-progresso-3-igual`.
- Fixam o antigo: `test/stop-loop.test.mjs`. O plano roda `git grep -n "bloqueia(" test/stop-loop.test.mjs` e lista os casos que repetem a mesma ação sem progresso. Eles mudam a asserção do 2º Stop para `avisa`, e o commit cita S1.

**REQ-STP-3 Com pouso pendente ou contexto no teto, o Stop não pede despacho nenhum (#45).** `stop-loop.mjs:612-637`.
- Dado pouso pendente (`pedidoDeClear` pendente) e `parar teto_rodadas` com a Sombra decidindo, Quando o Stop roda, Então `systemMessage` "a liberação pela Sombra fica para depois do /clear", sem `block`.
- Dado o mesmo sem pouso pendente, Então `block` pedindo a Sombra, como hoje (regressão).
- Dado contexto no teto (`noTeto`) sem pouso gravado e `sombra_decide_teto`, Então aviso (o mod nega também o `Agent` da Sombra).
- Reproduz: `stop-pouso-teto-sombra-avisa`, `stop-noteto-sombra-avisa`. Regressão: `stop-teto-sombra-bloqueia-igual`.
- Fixam o antigo: `test/stop-loop.test.mjs:2140-2230` (casos `sombra_decide_teto`, linhas 2155 e 2223). Só mudam os casos com pouso pendente, se houver; o plano confere.
- P9: `stop-loop.mjs` real com `.harness/contexto/<sessao>.json` (fonte `mod`, ≥ X) e `sessao.pouso` gravado pelo `loop.mjs pousar` real.
- Mutação MS3-a: checar o pouso só em `despachar` ⇒ cai `stop-pouso-teto-sombra-avisa`.
- O `instantaneo` do pouso citar a task no teto (proposta 2 da #45) mexe em `gates/src/pouso.ts` e entra na REQ-POU-3 (T2).

### G2 Pouso e `/clear`

**REQ-POU-1 Leitura de antes do `/clear` não vale (#62).** `loop.mjs:1351-1377` (`medicaoDoPouso`, `percentDaSessao`); `stop-loop.mjs:553-558` (mesma leitura).
- Dado `sessao.inicio {origem: 'clear'}` da sessão S1 com `ts` T e `.harness/contexto/S1.json` com `em` < T (dentro dos 120 s), Quando `proxima --sessao S1` roda, Então `sinais.percent = null` e a ação não é `pousar`. O Stop ignora a mesma leitura.
- Dado a leitura com `em` > T, Então o `percent` dela (regressão).
- Dado `sessao.inicio {clear}` de outra sessão, Então a leitura de S1 não muda (regressão).
- Reproduz: `percent-anterior-ao-clear-ignorado`, `stop-ignora-leitura-anterior-ao-clear`. Regressão: `percent-posterior-ao-clear-vale`, `clear-de-outra-sessao-nao-apaga`.
- Fixam o antigo: `test/loop-cli-5.test.mjs:41-47` (sem mudança); casos de `test/stop-loop.test.mjs` com `gravarCtx` (só fixture, se algum grava `sessao.inicio clear` antes da leitura).
  - Emenda 5: `mod/test/gabarito.test.ts:5457` (`pura-sem-mod-o-evento-vale`): o clear da própria sessão que pousou passa a fechar o pouso (M5, #62); só essa asserção muda de `true` para `false`, com comentário citando M5 e #62. `:5455` (startup não fecha), `:5456` (clear de outra sessão fecha) e os casos de sessão paralela `:5430-5442` ficam iguais.
- P9: `loop.mjs proxima` real com o diário escrito pelo `cartao-sessao.mjs` (quem grava `sessao.inicio`).
- Mutação MP1-a: comparar com o 1º `clear` em vez do último ⇒ cai.

**REQ-POU-2 `pousar` aceito sem mod faz `proxima` e Stop esperarem até o `/clear` (#45 comentário) (DT7).** `gates/src/pouso-pendente.ts` (`pousoAceitoSemMod`, nova); `loop.mjs:1506-1509`; `stop-loop.mjs:558-577`.
- Dado `sessao.pouso` gravado pelo `loop.mjs pousar --sessao S1` (`via: 'dono'`, `percent: null`), sem leitura do mod, com onboarding e tasks a despachar:
  - Quando `proxima --sessao S1` roda, Então `acao = {tipo: 'esperar', motivo: 'pouso_pendente'}`.
  - Quando o Stop roda, Então aviso, sem `block`.
- Dado o mesmo, Quando o painel calcula o pedido de `/clear` (`pedidoDeClear`), Então "nenhum", como hoje (D-P13; regressão).
- Dado depois `sessao.inicio {origem: 'clear'}` (de S1 se M5 confirmar o mesmo id; de outra sessão se refutar), Então `proxima` volta a `despachar` e o Stop volta a bloquear.
- Dado sem onboarding, Então a regra de hoje (regressão, FIEL-14 h).
- **Decidido (Sombra, 2026-12-08) S2: opção (a), com ajuste.**
  - Decisão: `pousoAceitoSemMod` vale só para `sessao.pouso` com `percent: null` e usa o MESMO critério de fechamento de `pousoPendente` (o "limpou", extraído para um helper e já corrigido por M5), sem copiá-lo. O pedido de `/clear` segue a D-P13.
  - Motivo: o `pousar` gravado é fato registrado, então a D-P13 continua cumprida e `pedidoDeClear` não muda.
  - Fontes: `gates/src/pouso.ts:447-453`; `gates/src/pouso-pendente.ts:133-146`; `gates/scripts/loop.mjs:1502-1508`; issue-45.md (comentário).
- Dado `sessao.pouso` com `percent` numérico (pouso do mod), sem leitura própria, Então `pousoAceitoSemMod` = `false` e vale a regra de hoje (regressão).
- **N1 (Sombra, `sombra-teto-spec.md` §3):** com `pousoPendente` ativo, 0 vivos e trabalho restante, `proximaAcao` devolve `pousar` (`gates/src/loop.ts:401-413`); só há espera com vivos (`:403`). Correção mínima em `loop.mjs:1509`: a condição passa a `(clear.adiado || aceito) && acaoNucleo.tipo === 'pousar'` ⇒ `{tipo: 'esperar', motivo: clear.adiado ? 'pouso_adiado' : 'pouso_pendente'}`.
  - O mesmo vale onde o Stop e o mod calculam a ação sem passar pelo `proxima`. O plano confere em `stop-loop.mjs` (`:576-577`) e aplica a mesma conversão ali.
  - Dado `pousar` aceito sem mod, 0 vivos e tasks a despachar, Quando `proxima` roda, Então `esperar {pouso_pendente}`, nunca `pousar` de novo. Teste `pouso-aceito-sem-mod-espera`, que falha sem a linha.
  - Mutação MP2-d: tirar `|| aceito` ⇒ cai `pouso-aceito-sem-mod-espera`.
- Mutação MP2-c: `pousoAceitoSemMod` com critério de fechamento próprio (ex.: só clear de outra sessão) ⇒ cai `clear-solta-pouso-sem-mod`.
- Reproduz: `pousar-sem-mod-proxima-espera`, `pouso-aceito-sem-mod-espera`, `pousar-sem-mod-stop-avisa`, `clear-solta-pouso-sem-mod` (a forma depende de M5). Regressão: `pedido-de-clear-sem-leitura-nenhum-igual`, `sem-onboarding-igual`, `com-mod-regra-da-leitura-igual`.
- Fixam o antigo:
  - `test/pouso.test.ts`: casos de `pedidoDeClear` sem leitura própria, sem mudança;
  - `test/stop-loop.test.mjs`: casos com `sessao.pouso` sem leitura que esperam `despachar`/`block`;
  - `test/fumaca-pouso.test.mjs`, `test/painel-pouso.test.mjs`, `test/loop.test.ts`: casos que gravam `sessao.pouso` sem leitura e afirmam `despachar`/`pousar`, ou que gravam `sessao.inicio {clear}` da mesma sessão. O plano os nomeia depois da M5 (T0), um por um, com o `git grep -n "sessao.pouso" test/painel-pouso.test.mjs test/fumaca-pouso.test.mjs test/loop.test.ts`.

  Os que mudam de asserção citam S2 no commit (MINOR 4 da Sombra).
- P9: `loop.mjs pousar` real ⇒ diário ⇒ `proxima` real e `stop-loop.mjs` real.
- Mutação MP2-a: o Stop não usar `pousoAceitoSemMod` ⇒ cai `pousar-sem-mod-stop-avisa`. MP2-b: `pedidoDeClear` usar a regra nova ⇒ cai `pedido-de-clear-sem-leitura-nenhum-igual`.

**REQ-POU-3 O instantâneo do pouso cita a task no teto (#45, proposta 2).** `gates/src/pouso.ts` (`instantaneo`).
- Dado pouso com task em `parar teto_rodadas` e a Sombra decidindo, Então o texto de retomada traz "<task> no teto, liberação pela Sombra oferecida".
- Dado sem task no teto, Então o texto byte a byte igual (regressão).
- Reproduz: `instantaneo-cita-teto`. Regressão: `instantaneo-sem-teto-igual`. Arquivo: `test/pouso.test.ts`.

### G3 Teto de rodadas e liberação

**REQ-TETO-1 Recusa da Sombra tira a oferta e passa ao dono (#59) (DT2).** `gates/src/loop.ts:579-613`.
- Dado task no teto, `sombra.libera_teto: true` em origin e `decisao.sombra {libera: false}` gravada na consulta de liberação dela, sem `review.veredito`, `task.reaberta` nem `spec.emendada` da task depois:
  - Quando `proxima` roda, Então `acao.liberacao = {oferecer: false, motivo: 'sombra_recusou', resumo}`, pelo `freio.motivo` que `loop.mjs:1470` já repassa, sem mudar `loop.mjs`;
  - o `lote` traz `/gabarito-mestre:liberar <task>` (o lote chama `sombraDecideOTeto` em `gates/src/depende.ts:368`; o painel em `gates/src/painel.ts:596` e `:1049`; nenhum dos 3 muda de código);
  - o Stop dá o aviso da parada do dono, sem `block` e sem citar a Sombra;
  - o DEPENDE do painel lista a liberação do dono.
- Dado novo `review.veredito` da task depois da recusa, Então `oferecer: true` de novo.
- Dado `libera: true` registrado e a liberação aplicada, Então a regra de hoje (regressão).
- **Decidido (Sombra, 2026-12-08) S16: opção (a)**, a recusa vale sobre o diário até o próximo `review.veredito`, `task.reaberta` ou `spec.emendada` da task (DT2).
  - Motivo: aproxima o "mesmo veredito/achados" da #59 sem `raiz` e sem mudar a assinatura nos 4 leitores.
  - Limite declarado: achado reescrito sem veredito novo não reabre a oferta. O orquestrador grava um veredito novo, ou o dono libera.
  - Fontes: issue-59.md:17; `gates/src/loop.ts:579-613`; DT2.
- `spec.emendada` "da task" (MINOR 3 da Sombra): a ligação passa pela proposta. O `proposta_seq` da `spec.emendada` leva à `emenda.proposta`, e esta é da task quando `daAncora(p, task, reqs)` é verdadeira. O helper `daAncora` nasce em `gates/src/emenda.ts` nesta REQ (T3) e é o mesmo que a REQ-EME-1 (T6) usa (N2).
- Dado `spec.emendada` de proposta de outra task (nem `p.task === T` nem `p.req` nos `reqs` de T) depois da recusa, Então a recusa segue valendo. Teste `emendada-de-outra-task-nao-reabre`; mutação MT1-b (qualquer `spec.emendada` reabre) ⇒ cai.
- Emenda 6: a vigência da `decisao.sombra` (substitui em cadeia; vence a mais recente pela ordem do diário) mora numa função pura exportada de `gates/src/loop.ts`, que `sombraRecusou` e `vigentes` (`gates/src/diario-puro.ts`) chamam; `vigentes` mantém assinatura e comportamento (suítes do diário, Sombra, painel e `liberarComoSombra` sem mudar o que esperam); `dist/diario-puro.js` rebuildado, sem `node:*`. Uma regra, uma implementação.
- Reproduz: `recusa-da-sombra-freia`, `veredito-novo-reabre-oferta`, `stop-apos-recusa-aponta-lote`. Este é o P9: `sombra.mjs registrar` real ⇒ diário ⇒ `loop.mjs proxima` real ⇒ `stop-loop.mjs` real. Também `depende-apos-recusa-lista-dono`. Regressão: `libera-true-igual`, `abordagens-esgotadas-igual`.
- Fixam o antigo:
  - `test/loop.test.ts`: os casos de `freioDaLiberacao`/`sombraDecideOTeto` e o `deepEqual` dos motivos, que ganham `sombra_recusou`;
  - `test/loop-cli-3.test.mjs:1531`, `test/loop-cli-4.test.mjs:644`, `test/aceite-gm15.test.mjs:365-366`: oferta, sem mudança esperada; o plano confere;
  - `test/stop-loop.test.mjs:2155`, `:2223`;
  - `test/depende.test.ts`.
- Mutação MT1-a: a recusa valer para sempre ⇒ cai `veredito-novo-reabre-oferta`.

**REQ-TETO-2 REQ em cabeçalho markdown é achado (#67, e talvez #54 passo 3).** `gates/src/sombra.ts:73-83`.
- Dado spec com `### REQ-X-1 — título` e corpo, Quando `trechoDoReq(spec, 'REQ-X-1')` roda, Então o trecho vai do cabeçalho até a linha antes do 1º destes: o próximo cabeçalho de nível igual ou superior, ou o próximo `**REQ-` ou cabeçalho com `REQ-`.
- Dado `### REQ-X-10`, Então `REQ-X-1` não casa (id inteiro, regressão do M-S5).
- Dado o formato `**REQ-A-1 …**` de hoje, Então o trecho byte a byte igual (`test/sombra.test.ts:214`).
- Dado `#### Subtítulo` dentro do trecho de um `### REQ-X-1`, Então o trecho segue (nível inferior não termina).
- Reproduz: `trecho-req-cabecalho`, `trecho-cabecalho-nao-pega-prefixo`. Também 2 casos P9:
  - `sombra-perguntar-libera-teto-cabecalho`: `sombra.mjs perguntar --libera-teto` real, em `test/sombra-cli.test.mjs`;
  - `emenda-propor-req-cabecalho`: `loop.mjs emenda propor` real, sem `--task`, acha o REQ pela spec, em `test/loop-cli-3.test.mjs`.

  Regressão: `trecho-negrito-igual`.
- Fixam o antigo: `test/sombra.test.ts:9` (M-S5) e `:214`, sem mudança.
- Mutações: MT2-a (aceitar cabeçalho sem checar o fim do id) ⇒ cai `trecho-cabecalho-nao-pega-prefixo`. MT2-b (terminar em qualquer `#`) ⇒ cai o subtítulo.

**REQ-TETO-3 `concluir` com o mesmo sha depois de liberar (#64).** `loop.mjs:2141-2151`.
- Dado `task.concluida {sha: X}`, depois `task.reaberta {origem: 'dono'}` (ou `sombra`) e `iniciar implementador`, e o sha da branch ainda X, Quando `concluir T` roda, Então grava `task.concluida {sha: X}` e o `proxima` despacha o revisor.
- Dado `task.concluida {sha: X}` sem reabertura posterior, Então `sha_igual` (regressão).
- Dado reabertura `origem: 'retomada'`, Então `sha_igual` (a retomada não é liberação).
- **Decidido (Sombra, 2026-12-08) S5: opção (a)**, aceitar o mesmo sha depois de `task.reaberta` do dono ou da Sombra.
  - Motivo: é a 1ª opção da #64 e não cria ação nova no `proxima`. A liberação concede rodada nova, o mesmo sha volta ao revisor, e o `integrar` segue exigindo aprovação.
  - Fontes: issue-64.md:28; `gates/scripts/loop.mjs:2145-2150` (FIEL-8 b5, PROVISÓRIO), `:2252-2263`.
- Reproduz: `concluir-mesmo-sha-apos-liberar`. Regressão: `reentrega-mesmo-sha-recusa` (existente), `concluir-mesmo-sha-apos-retomada-recusa`.
- Fixam o antigo: `test/loop-cli-3.test.mjs:1632-1639`, sem mudança.
- Mutação MT3-a: aceitar qualquer reabertura ⇒ cai `…-apos-retomada-recusa`.

**REQ-TETO-4 Bloqueio por regra não é agente morto, e o dono tira a órfã (#40) (D-23-5).** `gates/src/loop.ts:96-115` (`TRANSICOES`), `:386-391`, `:447-450`; `gates/src/formas.ts`, `gates/src/tipos.ts`, `gates/src/origem.ts` (`task.bloqueada`); `loop.mjs:110` (`MOTIVOS`), comando `bloqueio`; `gates/scripts/liberar-teto.mjs`.

O bloqueio tira a task de voo:
- Dado task em `implementando` e 0 vivos, Quando o orquestrador grava `loop.mjs bloqueio T --negacao "<texto>"`, Então:
  - entra o evento novo `task.bloqueada {task, negacao}`, de `TIPOS_DE_TASK`, com a aresta nova `implementando + bloqueada ⇒ pendente`;
  - a retomada não é gasta (`retomadas` segue contando só `origem: retomada`);
  - o próximo `proxima` devolve `{tipo: 'parar', motivo: 'bloqueio_guarda', task: 'T', sugestao: 'iniciar T implementador --executor orquestrador --motivo <negacao>'}`.
- Dado `iniciar T implementador --executor orquestrador` depois do bloqueio, Então grava (`pendente + iniciada.implementador ⇒ implementando`, aresta que já existe; M10). O `proxima` seguinte não para por `bloqueio_guarda`, porque a regra lê só o último evento da task.
- Dado `bloqueio` com a task fora de `implementando` ou `corrigindo`, Então `transicao_invalida`. Em `corrigindo`, a aresta é `corrigindo + bloqueada ⇒ reprovada`, e o `parar bloqueio_guarda` sai SEM `sugestao` (emenda 8: a D-G44 e a REQ-EXE-1 da GM-20 limitam `--executor` a `implementador`; o CLI recusa `correcao`). O próprio `parar` é a escalação ao dono, sem item novo no lote (`depende.ts` não muda): `TABELA_PARAR` (`gates/src/painel.ts`) e `MOTIVO` (`gates/scripts/stop-loop.mjs`) mostram `bloqueio_guarda` em linguagem natural (REQ-LNG-1); sem `sugestao`, o texto diz que a guarda barrou a correção da task e que a decisão é do dono (reescrever o comando, adiar ou cortar), sem oferecer comando. Com `sugestao` (em `implementando`), o texto cita o comando como hoje. Teste `bloqueio-em-corrigindo-escala-ao-dono` (`proxima` real: `parar bloqueio_guarda` sem `sugestao`; painel e Stop sem `--executor` e com o texto de decisão do dono). Mutação MT4-d (sugerir `--executor` em correcao) ⇒ cai. Registro (backlog, fora desta entrega): depois de `iniciar T implementador --executor orquestrador`, o `proxima` com 0 vivos devolve `retomar` (o núcleo não lê o executor); cumpre a l.237.
- Precedência (MINOR 2 da Sombra): enquanto o último evento da task for `task.bloqueada`, `proximaAcao` não a põe em `novas` nem em `correcoes`, e o `parar bloqueio_guarda` vence o `despachar` das outras. Dado T1 bloqueada (`pendente`) e T2 pendente livre, Então `parar bloqueio_guarda` com T1, e T1 não é despachada de novo. Teste `bloqueada-nao-redespacha`; mutação MT4-a (tirar o filtro) ⇒ a T1 volta a `despachar`, cai.
- Texto do motivo novo `bloqueio_guarda` (MINOR 1 da Sombra), nas 2 tabelas de motivo de parada:
  - `gates/src/painel.ts` (`TABELA_PARAR`, `:104`), em linguagem natural (REQ-LNG-1);
  - `gates/scripts/stop-loop.mjs` (`MOTIVO`, `:52-60`).

  Teste `painel-parar-bloqueio-texto` e `stop-parar-bloqueio-texto`. Mutação MT4-b: motivo sem entrada na tabela ⇒ cai.

O dono libera a órfã em voo. **N4 (Sombra, `sombra-teto-spec.md` §2): o `/liberar` lê só o diário.** O hook não sabe dos agentes vivos (`gates/scripts/liberar-teto.mjs:44`, `loop.mjs:1330`), e `parar nao_conseguiu` não é gravado com task (`loop.mjs:2092`; a ação é calculada, `gates/src/loop.ts:407-408`).
- **Órfã** = task em `EM_VOO` com `retomadas(T) >= 1`. A contagem e o predicado vêm de uma função exportada de `gates/src/loop.ts` (ex.: `orfaComRetomadaGasta(eventos, task)`), a mesma que `proximaAcao` usa em `:385-390`, nunca cópia.
- `liberarTeto` (`loop.mjs:2243`) aceita a task em `no_teto` (como hoje) ou órfã.
- Dado task órfã (em voo, retomada gasta), Quando o dono roda `/gabarito-mestre:liberar T`, Então:
  - grava `task.reaberta {origem: 'dono'}`;
  - a task volta ao mesmo destino da retomada, rodada mantida: `implementando ⇒ pendente`, `em_revisao ⇒ concluida`, `corrigindo ⇒ reprovada` (hoje fica no mesmo estado);
  - a mensagem de sucesso diz "se ainda há agente desta task vivo, pare-o".
- Dado task em voo **sem** retomada gasta, Então recusa `nao_orfa` e 0 bytes gravados.
- Dado task no teto, Então `/liberar` como hoje (regressão).
- O agente vivo fica a cargo do dono (só ele digita o comando; `liberar-teto.mjs:44` nega subagent; o painel mostra os vivos). Agente atrasado não corrompe o diário:
  - `concluir` tardio depois de liberar `implementando`/`corrigindo` é recusado, porque `pendente` e `reprovada` não aceitam `task.concluida` (`gates/src/loop.ts:97`, `:101`). Teste `liberar-orfa-concluir-tardio-recusa`.
  - veredito tardio depois de liberar `em_revisao ⇒ concluida` é aceito (`:99`), e isso é legítimo: é o mesmo sha. Teste `liberar-orfa-em-revisao-veredito-tardio-aceito`.
- Item 3 da #40: a skill `gabarito-conformidade` ganha 1 linha, "task que lê arquivo de ambiente: marque a parte com `executor: orquestrador`".

- **Decidido (Sombra, 2026-12-08) S17: opção (a)**, `task.bloqueada` em `TIPOS_DE_TASK` com as arestas `implementando/corrigindo + bloqueada ⇒ pendente/reprovada`.
  - Motivo: o evento próprio não gasta a retomada, como pede a #40. Não abre o `iniciar` em voo e não falseia a origem.
  - Fontes: issue-40.md:24-26; `gates/src/loop.ts:97-102`; D-23-5.
- **Decidido (Sombra, 2026-12-08) S6: opção (a)**, `reaberta.dono` em voo vai ao destino da `reaberta.retomada` nos 3 estados em voo.
  - Motivo: dá o efeito que o dono pediu (a liberação vale como retomada) com a origem certa.
  - Condição, corrigida pela N4: o `/liberar` só aceita task no teto ou órfã, isto é, em `EM_VOO` com `retomadas(T) >= 1`, lido só do diário. O "0 vivos" sai: o diário não sabe dos vivos.
  - Isto **muda 3 arestas existentes** (`implementando`, `em_revisao` e `corrigindo` + `reaberta.dono`, hoje autotransição), não só acrescenta. O `replay-diarios-do-repo-igual` é obrigatório: há 16 `reaberta` de origem dono no diário do repo (medido pela Sombra).
  - Fontes: issue-40.md (comentário do dono); `gates/src/loop.ts:97-102`; `gates/scripts/loop.mjs:1941`, `:2252-2263`.
- Dado o `replay-diarios-do-repo-igual` sobre os diários de `.harness/entregas/*/` deste repo, Então nenhum `reaberta.dono` gravado em voo muda o estado final de uma task. Se mudar, a T5 para e o orquestrador leva o caso à Sombra.
- Reproduz:
  - `bloqueio-nao-gasta-retomada`, `bloqueio-sugere-executor`;
  - `bloqueio-depois-executor-inicia`: `loop.mjs bloqueio` real ⇒ `iniciar --executor orquestrador` real ⇒ `proxima` real;
  - `liberar-orfa-volta-pendente`, `liberar-orfa-em-revisao-volta-concluida`, `liberar-orfa-corrigindo-volta-reprovada`: estes são o P9, `liberar-teto.mjs` real ⇒ diário ⇒ `proxima` real;
  - `liberar-orfa-concluir-tardio-recusa`, `liberar-orfa-em-revisao-veredito-tardio-aceito`, `bloqueada-nao-redespacha`, `painel-parar-bloqueio-texto`, `stop-parar-bloqueio-texto`.

  Regressão: `liberar-teto-igual`, `orfa-sem-bloqueio-para-nao-conseguiu`, `liberar-em-voo-sem-retomada-gasta-recusa`, `replay-diarios-do-repo-igual` (obrigatório, S6).
- Mutação MT4-c: `liberarTeto` com contagem própria em vez da função exportada de `loop.ts` (ex.: conta também `origem: dono`) ⇒ cai `liberar-em-voo-sem-retomada-gasta-recusa`.
- Fixam o antigo:
  - `test/loop.test.ts:659-726` (`ARESTAS`, o oráculo da tabela): ganha as arestas novas, e o commit cita S17 e S6;
  - `test/loop.test.ts`: os casos `implementando/em_revisao/corrigindo + reaberta.dono`, que mudam de asserção;
  - `test/liberar-teto.test.mjs`: a recusa fora do teto, se houver;
  - `test/loop-cli-5.test.mjs`, `test/fumaca-loop.test.mjs`: `nao_conseguiu`, sem mudança;
  - `test/origem.test.ts:45`: só o mapa `esperado` ganha `'task.bloqueada'`;
  - `test/formas.test.ts`: a forma nova;
  - `test/painel.test.ts`: o `deepEqual` de `TABELA_PARAR`, se houver; ganha `bloqueio_guarda`;
  - `test/stop-loop.test.mjs`: textos de `MOTIVO`, sem mudança nos existentes.
  - Emenda 7: `test/painel-equipe.test.ts:1274-1277` (`painel-orquestrador-acaba-quando-sai-de-implementando`): pela S6 a reaberta dono em `implementando` leva a `pendente`; só o comentário de :1274 e as 2 asserções do bloco `volta` mudam (glifo `○`; sem 'T07 sem agente trabalhando' nem 'com o orquestrador' em `atencao`). Os 4 casos do laço (:1263-1273) ficam iguais.

### G4 Emenda de task sem REQ

**REQ-EME-1 Emenda ancorada na task e Sombra `fora_da_regra` registrável (#46, #54) (DT3).** `gates/src/formas.ts:565-575` (`emenda.proposta`, `decisaoSombra`); `gates/src/emenda.ts:128-170`; `gates/src/loop.ts:285-292` (congelamento); `loop.mjs:324-382`, `:1743-1772`; `gates/scripts/sombra.mjs:488-496`.
- Dado task `T6` sem o campo `reqs` (`reqs: []` já é recusado por `gates/src/plano.ts:123`), Quando `emenda propor --task T6 --diff … --fato … --alternativa … --evidencia … --causa … [--arquivos …]` roda sem `--req`, Então grava `emenda.proposta {task: 'T6', …}` sem `req` (a forma aceita).
- Dado essa proposta aberta, Então a T6 fica congelada, mesmo sem `--arquivos` (casa pela própria task).
- Dado `emenda julgar <seq> aprovar` e `emenda aplicar <seq>`, Então:
  - `versaoDoReq` / `reqsCongelados` / `quemRedigeNaAncora` usam a chave `task:T6`;
  - a 2ª rejeição do orquestrador na âncora passa a redação à Sombra, como para REQ;
  - o `concluir` da T6 aceita o aceite emendado.
- Dado task com `reqs` e `--task` sem `--req`, Então recusa `req_obrigatorio` (regressão de contrato).
- Dado `--req` fora da task com `reqs`, Então `req fora da task` (regressão).
- Dado consulta da Sombra ancorada em `task:T6` sem proposta aberta na âncora, Quando `registrar` recebe `fora_da_regra: true` sem `emenda_seq`, Então:
  - grava `decisao.sombra {fora_da_regra: true}`, cuja forma passa a aceitar `emenda_seq` ausente só nesse caso;
  - fecha a consulta;
  - devolve `proximo: "emenda propor --task T6 …"`.
- Dado proposta aberta da âncora, Então `emenda_seq` segue obrigatório (regressão).
- **Decidido (Sombra, 2026-12-08) S3: opção (a)**, âncora `task:<id>` com a chave acima.
  - Motivo: é a 1ª proposta das 2 issues e segue o padrão da liberação do teto. Recusar task sem `reqs` quebraria planos válidos, e criar REQ pelo diff mudaria a spec sem julgamento.
  - Fontes: issue-46.md:17; issue-54.md:13; `gates/src/plano.ts:119-125`.
- Dado task U cujo estado derivado (máquina de `TRANSICOES`, `gates/src/loop.ts`) é `integrada`, Quando `emenda propor --task T --arquivos <arquivo do escopo de U>` roda, Então a colisão com U não recusa (`integrada` é terminal e o arquivo já está na base; sem disputa de worktree). U aberta, pendente, adiada ou cortada (cortada volta a pendente por `reaberta.fora`) segue recusando. Emenda 4: defeito achado no loop da GM-23 (T10 × T1 integrada, `emenda.ts:186-192`; D-23-7). Reproduz `emenda-nao-colide-com-integrada`; regressões `colide-sem-dependencia-igual` (U pendente) e `colide-com-cortada-igual`. Mutação ME1-f (voltar a contar a integrada) ⇒ cai `emenda-nao-colide-com-integrada`.
- Reproduz: `emenda-task-sem-reqs`, `emenda-task-congela-sem-arquivos`, `chave-da-ancora-task`, `sombra-fora-da-regra-sem-proposta`. Também `emenda-task-sem-reqs-ponta-a-ponta`, que é o P9: propor ⇒ julgar ⇒ aplicar ⇒ `concluir`. Regressão: `req-fora-da-task-igual`, `arquivos-exigem-task-igual`, `fora-da-regra-com-proposta-exige-seq`.
- Fixam o antigo:
  - `test/emenda.test.ts:239`, `:250`, `:256`;
  - `test/loop-cli-3.test.mjs:781`;
  - `test/sombra-cli.test.mjs:636`, `:672`: o caso sem proposta muda de asserção só para âncora `task:` sem `reqs`;
  - `test/formas.test.ts`: `emenda.proposta` sem `req` passa a valer com `task`; `decisao.sombra` sem `emenda_seq`;
  - `test/loop.test.ts`: os casos de congelamento.
- Mutações: ME1-a (aceitar `--task` sem `--req` também em task com `reqs`) ⇒ cai `req_obrigatorio`. ME1-b (`registrar` sem `emenda_seq` com proposta aberta) ⇒ cai. ME1-c (congelamento sem o caso de `task`) ⇒ cai `emenda-task-congela-sem-arquivos`.
- **N2 (Sombra, `sombra-teto-spec.md` §3): leitores que comparam só `p.req`.** Todos passam a usar 2 helpers de `gates/src/emenda.ts`:
  - `daAncora(p, task, reqs)`: `p.task === task || (p.req !== undefined && reqs.includes(p.req))`. Nasce na T3 (REQ-TETO-1).
  - `rotuloDaAncora(p)`: `p.req ?? 'task:' + p.task`.

  Os 6 pontos que mudam:
  - `gates/scripts/loop.mjs:1616`: as `emendas` do brief do implementador e do revisor;
  - `gates/scripts/loop.mjs:2374`: `hashDaLiberacao`;
  - `gates/scripts/sombra.mjs:248`: `versaoDe`, para a versão da âncora de task mudar e o brief não ficar velho;
  - `gates/src/painel.ts:732`: hoje imprime "em undefined";
  - `gates/src/depende.ts:382`: hoje `/^[A-Za-z0-9._-]{1,60}$/.test(undefined)` testa a string "undefined" e dá `true`;
  - o uso de `p.req` em `gates/src/emenda.ts` coberto pela DT3.
- Dado emenda aprovada `task:T6`, Quando `proxima` real despacha implementador ou revisor da T6, Então `emendas` do item traz a emenda com rótulo `task:T6`. Teste P9 `emenda-task-no-brief`.
- Dado o mesmo, Então o painel e o DEPENDE mostram `task:T6`, nunca "undefined". Testes `painel-emenda-task-rotulo` e `depende-emenda-task-rotulo`.
- Dado o mesmo, Então `sombra.mjs perguntar --task T6` dá versão nova depois da emenda aplicada. Teste `sombra-versao-ancora-task`.
- Mutação ME1-d: o leitor de `loop.mjs:1616` sem o helper ⇒ cai `emenda-task-no-brief`. ME1-e: `depende.ts:382` sem `rotuloDaAncora` ⇒ cai `depende-emenda-task-rotulo`.
- Fixam o antigo (N2): `test/painel.test.ts` e `test/depende.test.ts` (itens de emenda com `req`, sem mudança); `test/sombra-cli.test.mjs` (versão por REQ, sem mudança); `test/loop-cli-4.test.mjs` (`hashDaLiberacao`, sem mudança).

### G5 Arquivo de mutações e anel

**REQ-MUT-1 Mutações da branch revisada, sem gravar em área de integridade (#60, #52 comentários 2 a 4) (DT4, D-23-5).** `loop.mjs:946-962`, `:1108-1134`, `iniciar` (`:2123-2139`); `gates/scripts/plano-executavel.mjs`; `reference/fluxo.md:374`.
- Dado task cujo `mutacoes` está no escopo dela e foi alterado na branch (sha aprovado A), Quando `integrar` roda, Então:
  - o gate recebe a lista lida de `git show A:<caminho>`, nunca a da árvore principal;
  - o `merge --ff-only` não falha por arquivo não rastreado de mesmo caminho na principal.
- Dado `mutacoes` fora do escopo da task, Então lê da árvore principal como hoje (regressão).
- Dado `abrir` de task cujo arquivo de mutações ainda não existe e está no escopo, Então não recusa.
- **N5 (Sombra, `sombra-teto-spec.md` §3):** hoje o `iniciar` não lê mutações (`loop.mjs:2123-2139`). O `iniciar T revisor` passa a ler com a mesma regra do `integrar`:
  - caminho no escopo da task ⇒ `git show <sha do último task.concluida>:<caminho>`;
  - fora do escopo ⇒ árvore principal, como o `integrar` (`loop.mjs:946-962`, `:1108`).

  Ausente ou inválido ⇒ `mutacoes_inexistente`/`mutacoes_invalidas`, com a mensagem de hoje. Assim o arquivo legado em `.harness/` (não rastreado, fora do escopo) segue valendo, como diz a "Janela".
- Dado task com `mutacoes` legado em `.harness/entregas/<id>/` (fora do escopo, só na árvore principal), Quando `iniciar T revisor` roda, Então aceita. Teste de regressão `revisor-mutacoes-legado-fora-do-escopo-igual`. Mutação MU1-b: `git show` em todo caso ⇒ cai.
- Dado a doc, Então `reference/fluxo.md` manda pôr o arquivo de mutações fora de `.harness/` (exemplo: `test/mutacoes/<task>.json`), na lista `arquivos` da task e no git, e o exemplo de `.harness/entregas/<id>/mutacoes-<task>.json` sai.
- Dado o implementador (subagent) gravando `test/mutacoes/T1.json` na worktree da task, Então a guarda permite, como qualquer arquivo do escopo. Dado o mesmo em `.harness/entregas/<id>/mutacoes-T1.json`, Então nega como hoje (regressão: a guarda não muda).
- **Decidido (Sombra, 2026-12-08) S4: opção (a)**, o arquivo mora fora de `.harness/`, e a guarda não muda.
  - Motivo: resolve sem afrouxar a guarda, que é o caminho que falha fechado. A isenção na guarda, embora autorizada pela D-23-5, fica sem necessidade.
  - Fontes: issue-52.md (comentários 2 e 3, "ou mover o arquivo para fora de .harness/"); `reference/fluxo.md:374`; D-23-5.
- Reproduz: `integrar-le-mutacoes-do-sha-aprovado`, `integrar-mutacoes-versionadas-sem-conflito`, `abrir-aceita-mutacoes-ainda-ausentes`, `revisor-le-mutacoes-do-sha`, `implementador-grava-mutacoes-fora-do-harness` (guarda real por stdin, em `test/mutacoes-fora-harness.test.mjs`, novo). Regressão: `integrar-mutacoes-fora-do-escopo-igual`, `mutacoes-fora-da-raiz-recusa` (existente), `mutacoes-no-harness-segue-negado` (mesmo arquivo novo).
- Fixam o antigo:
  - `test/plano-executavel.test.mjs`: os casos `mutacoes_inexistente` mudam de asserção para task sem implementação;
  - `test/loop-cli.test.mjs`: `integrar-mutacoes-fora-da-raiz-recusa`, sem mudança;
  - `test/aceite-gm16.test.mjs`, `test/fumaca-loop.test.mjs`: mutações na raiz, só fixture se quebrarem;
  - `scripts/test/texto.test.sh`: literais de `reference/fluxo.md` §4.5.
- P9: `integrar` real com gate real (sem `opcoes.avaliar`) e mutação que só casa no código da task.
- Mutação MU1-a: ler da principal ⇒ cai `integrar-le-mutacoes-do-sha-aprovado`.

**REQ-ANL-1 Escrita por shell dentro da worktree do loop (#52 parte 1) (D-23-5).** `gates/src/aneis.ts:458-472`; `gates/src/guarda.ts:513-535`.
- Passo 0 (T0, medição): rodar `dist/guarda.js` por stdin com `agent_id`, `cwd` = worktree registrada, `CLAUDE_PROJECT_DIR` = principal, e o comando `cat > spikes/X/x.mjs <<'EOF' … EOF`.
  - Se `allow`: a #52 parte 1 é artefato da simulação (sem `CLAUDE_PROJECT_DIR`). O REQ vira só o caso de regressão, e a issue recebe a resposta.
  - Se `deny`: o parser do heredoc perde o alvo (relacionado ao backlog l.148), e o REQ corrige o caminho do alvo do heredoc.
- Dado o comando acima com `CLAUDE_PROJECT_DIR`, Então `allow`. Dado o mesmo alvo em `<principal>/.harness/entregas/X/plano.json`, Então `deny` (regressão).
- Reproduz (se T0 = deny): `heredoc-na-worktree-passa`. Regressão: `heredoc-no-harness-do-principal-nega` e os 32 ataques de `test/anel-worktree.test.mjs:123`, sem mudança.
- Fixam o antigo: `test/anel-worktree.test.mjs:94-102` (ganha o caso heredoc em `legitimos`).

### Plano e gates

**REQ-PLN-1 Colchete em `arquivos` é caminho, não glob (#49) (DT5).** `loop.mjs:111`, `:527-528`.
- Dado `arquivos: ["apps/web/src/app/s/[slug]/page.tsx"]`, Quando `aprovar`/`abrir` validam o plano, Então aceitam.
- Dado `src/*.ts`, `src/a?.ts` ou `src/{a,b}.ts`, Então `plano_invalido`, como hoje.
- Dado o gate com `files` contendo `app/s/[slug]/page.tsx`: se o diff toca esse arquivo, está dentro do escopo; se toca `app/s/x/page.tsx`, está fora (sem semântica de glob).
- Reproduz: `arquivos-com-colchete-aceitos`, `gate-colchete-literal` (P9: `abrir` real ⇒ `integrar` real). Regressão: `arquivos-com-glob-recusa-antes-do-efeito` (`test/loop-cli.test.mjs:285`, usa `src/*.txt`; sem mudança).
- Fixam o antigo: nenhum teste afirma a recusa de `[` (`git grep "não aceita glob" test/` = 0).
- Mutação MPL1-a: voltar `[` ao regex ⇒ cai.

**REQ-PLN-2 Contenda entre entregas (#58).** `gates/src/plano.ts` (campo novo opcional `serial_com: ["<ENTREGA>:<task>"]`); `loop.mjs` (`abrir`, `proxima`).
- Dado task `T2` de `PBI-7` com `serial_com: ["PBI-8:T5"]` e `PBI-8/T5` iniciada sem `task.integrada` nem `task.fora` no diário de `PBI-8`, Então:
  - quando `proxima` da `PBI-7` roda, a `T2` sai de `acao.itens` com aviso `serial_com: PBI-8:T5 em voo`;
  - `abrir T2` recusa `contenda_externa`.
- Dado `PBI-8/T5` integrada, fora ou nunca iniciada, Então despacha (texto da #58: "enquanto a task citada estiver iniciada sem integrar").
- Dado diário de `PBI-8` **ausente**, Então despacha com aviso `serial_com: entrega PBI-8 sem diário; confira o id` (S19).
- Dado diário **ilegível**, Então não despacha (falha fechada), com aviso.
- Dado `serial_com` com forma inválida, Então `plano_invalido`.
- **Decidido (Sombra, 2026-12-08) S19: opção (a)**, diário ausente despacha com aviso.
  - Motivo: entrega sem diário não tem task iniciada, e a falha fechada prenderia a outra entrega legítima que ainda não começou. A falha fechada fica para diário ilegível, com aviso de id.
  - Fonte: issue-58.md:13.
- Reproduz: `serial-com-externo-espera`, `serial-com-externo-integrado-solta`, `serial-com-nao-iniciada-solta`, `serial-com-diario-ausente-avisa-e-despacha`, `serial-com-diario-ilegivel-espera`, `serial-com-forma-invalida`. Regressão: `plano-sem-serial-com-igual`.
- Fixam o antigo: `test/plano.test.ts` (forma do plano; só acrescenta) e `test/plano-executavel.test.mjs`.
- P9: 2 diários reais com `loop.mjs` real em cada entrega, em `test/serial-com-cli.test.mjs` (novo).

- Emenda 9 (costura, princípio da l.15 e da REQ-POU-2 l.162): o Stop (`gates/scripts/stop-loop.mjs`) e o painel (`gates/src/painel.ts`) aplicam a MESMA contenda `serial_com` do `proxima`, por uma função só reusada: com a task segurada por `contenda_externa`, o Stop não dá `block` mandando despachá-la nem conta `sem_progresso` (M28), e o painel não a mostra como próxima. Regressão: com a task da outra entrega integrada, fora ou nunca iniciada, o Stop volta a dar `block` para a task; com outra task despachável, o `block` continua para ela. Teste com o `stop-loop.mjs` real e 2 diários. `skills/gabarito-loop/SKILL.md` cita `esperar{contenda_externa}` (≤ 80 linhas).
- Emenda 10 (costura da emenda 9, M6): a leitura do diário da outra entrega fica no adaptador `gates/scripts/painel.mjs`, que passa `leiturasOutras` ao `acaoLoop` (+2/-2); `painel.ts` segue puro, sem raiz. O teste da emenda 9 com 2 diários cobre o painel.
**REQ-SEG-1 Credencial em URL sem falso positivo em JSON (#42) (D-23-5).** `gates/scripts/gate-task.mjs:32`.
- Dado a linha `{"base":"https://exemplo.dev","conta":"teste@exemplo.dev"}` adicionada fora de teste, Quando o gate roda, Então não acusa segredo (M14).
- Dado `https://user:pass@host`, `postgres://u:p@db.local.exemplo:5432/x` ou a URL com credencial dentro de JSON (`{"url":"https://u:p@host"}`), Então acusa (regressão).
- Custo declarado (D-23-5, emenda 2): para o M14 deixar de casar, a aspa dupla sai das classes de usuário e senha. Deixa de ser pega só a aspa dupla crua na userinfo, que a RFC 3986 não permite sem escape (%22). Todo outro caractere que a base pegava segue pego, incluindo apóstrofo e vírgula (sub-delims legais) e chaves.
- Dado URL com credencial cujo usuário ou senha contém apóstrofo, vírgula ou chave (casos montados no teste por concatenação), Então acusa (regressão, emenda 2).
- Dado a falha, Então a mensagem diz o tipo do padrão e a coluna, sem o valor (proposta 3 da #42).
- Reproduz: `segredo-json-minificado-nao-casa`. Regressão: `segredo-url-com-credencial-casa`, `segredo-url-em-json-casa`, `gate-segredo` existente (`test/gate-task.test.mjs:265-281`).
- Mutação MSG1-a: tirar o padrão inteiro ⇒ cai `segredo-url-com-credencial-casa`.

**REQ-CAP-1 Calibração com as suítes do gate (#43).** `gates/scripts/capacidade.mjs:509`, `:543`; `gates/scripts/cartao-sessao.mjs` (linha de slots); `loop.mjs:1264-1281` (aviso do `proxima`, na T11).
- Dado `harness.config.json` com `gates.suites` e sem `--suite`, Quando `capacidade.mjs --calibrar` roda, Então:
  - cada slot roda as suítes de `gates.suites`, com a mesma normalização do gate (`normalizarSuites`);
  - `normalizarSuites` mora em `gates/lib/suites.mjs` (emenda 3); `gate-task.mjs` a reexporta com o mesmo nome e assinatura, e `capacidade.mjs` importa da lib, nunca de `gate-task.mjs` (o teste do Stop copia `lib/` inteira e só parte de `scripts/`).
  - o resultado grava `suite: "gates.suites"` e a data.
- Dado sem `gates.suites`, Então `npm test`, como hoje (regressão).
- Dado falha em N=2 com `npm test`, Então a mensagem sugere `--suite "<cmd>"` ou declarar `gates.suites`.
- Dado o cartão de sessão (T10) e o `proxima` (T11), Então os dois citam a origem dos slots: `calibrado com <suite> em <data>`.
- Reproduz: `calibrar-usa-gates-suites`, `calibrar-falha-n2-sugere-suite`, `cartao-cita-origem-dos-slots`, `proxima-cita-origem-dos-slots` (T11). Regressão: `calibrar-sem-suites-npm-test` e os testes de `test/capacidade.test.mjs:533-556`, que passam `suite` explícita (sem mudança).
- Fixam o antigo: `test/cartao-sessao.test.mjs` (linha de slots: muda asserção, se fixar o texto).
- Emenda 12 (costura CAP-1, cartão × proxima): o texto da origem dos slots vem de UMA função exportada por `gates/scripts/cartao-sessao.mjs`, usada pelo cartão e pelo `proxima` (`slots_origem`). O cartão sai byte a byte igual (sem origem, não escreve nada; "sem calibração" só no `proxima`). Teste pelas duas camadas com o mesmo texto.

**REQ-WKT-1 Worktree que resolve pacote do workspace fora dela (#63).** `loop.mjs` (`abrir`); `gates/scripts/harness-doctor.mjs`.
- Dado repo com `package.json` `workspaces` e pacote `@escopo/contracts` em `packages/contracts`, Quando `abrir T` cria a worktree, Então a saída traz, para cada pacote cujo `require.resolve` a partir da worktree cai fora dela: `aviso: workspaces: @escopo/contracts resolve fora da worktree (<caminho>)`.
- Dado repo sem `workspaces`, Então nada muda (regressão).
- **Decidido (Sombra, 2026-12-08) S7: opção (a)**, só avisar no `abrir` e no doctor (item `workspaces-na-worktree`) e documentar o contorno.
  - Motivo: atende o "doctor/gate avisam" da #63 sem escrever nem instalar nada na worktree. Links ou `npm install` ficam para o gatilho de "Fora de escopo".
  - Fontes: issue-63.md:24; D-23-1 (D-G41).
- Reproduz: `abrir-avisa-workspace-fora`, `doctor-workspaces-na-worktree`. Regressão: `abrir-sem-workspaces-igual`. Arquivo: `test/abrir-workspaces.test.mjs` (novo).
- Fixam o antigo: nenhum. O `abrir` só acrescenta `aviso`; os testes de `abrir` em `test/loop-cli*.test.mjs` não afirmam a ausência dele (o plano confere com `git grep -n "aviso" test/loop-cli*.test.mjs`).

### `/aprovar`, instalação e doctor

**REQ-APV-1 `/aprovar <ENTREGA>` (#41, PR #44).** Arquivos do PR #44 (M27).

O PR #44 é a implementação. Esta spec só fixa o que falta para ele entrar:
1. Sem argumento, os textos de ok e de toda recusa são byte a byte os de `main` (MAJOR r2). O sufixo `[entrega … · spec … (lida de …)]` e o corpo novo de `ja_aprovada` só aparecem com argumento.
2. O CHANGELOG não usa `[Unreleased]` e não afirma o que a medição desmente (MINOR r2).
3. O PR passa a apontar para `next`, ou é refeito sobre a branch da GM-23.

Cenários:
- Dado `/gabarito-mestre:aprovar` sem argumento nos 5 cenários do `probe-s4.mjs` do revisor r2, Então o texto é igual ao de `main`.
- Dado `/gabarito-mestre:aprovar GM-99` com a spec de GM-99 não aprovada e o checkout em outra entrega, Então aprova GM-99, e a mensagem nomeia entrega e spec.
- Dado 2 entregas com spec não aprovada e sem argumento, Então a recusa lista as entregas e o comando de cada uma.

Fixam o antigo: `test/aprovar-spec.test.mjs` (`command_args` não vazio ⇒ block: muda asserção), `test/loop-cli-4.test.mjs`, `test/fumaca-e4.test.mjs`, `test/fumaca-gm14.test.mjs`, `test/painel-cli.test.mjs` (os do PR).
P9: o hook real `aprovar-spec.mjs` por stdin ⇒ `loop.mjs` ⇒ diário.

**REQ-APR-1 O dono vê que a aprovação sem `plano.json` foi gravada e o próximo passo (D-23-7, A1).** `gates/scripts/loop.mjs:501-510` (`carregarPlano`), `:2102` (o `proxima` carrega o plano antes do `switch`); `skills/aprovar/SKILL.md:10-18`; `gates/scripts/aprovar-spec.mjs:52` (a mensagem do hook).

Causa (a, lido):
- O hook grava `spec.aprovada` sem `plano.json` (`loop.mjs:2563-2593`, T15 REQ-TRI-1) e devolve só `systemMessage` (`aprovar-spec.mjs:52`), que no modo foco pode não ficar visível (b, relato do dono).
- A skill manda rodar `proxima` e proíbe dizer que gravou (`SKILL.md:12-14`).
- O `proxima` morre em `plano_ausente` antes de olhar o diário (`loop.mjs:2102` ⇒ `:508`), sem citar a aprovação.

Cenários:
- Dado `spec.aprovada` gravada para a spec atual (mesmo sha256) e sem `plano.json`, Quando `loop.mjs proxima` roda, Então:
  - devolve `{ok: false, erro: 'plano_ausente', aprovacao: {spec, sha256, em}, proximo: 'escrever o plano.json da entrega e rodar proxima de novo'}`;
  - a `mensagem` diz em 1 linha `spec <caminho> aprovada em <em> (sha256 <12>…); próximo passo: o plano`.

  O `erro` e o rc ficam os de hoje.
- Dado sem `spec.aprovada`, ou aprovada com sha256 diferente do atual, Então `aprovacao: null` e a mensagem de hoje mais `spec não aprovada` ou `spec mudou depois da aprovação` (regressão do `erro`).
- Dado a skill `aprovar`, Então o passo 1 diz que, com `plano_ausente` e `aprovacao` preenchida, o orquestrador relata ao dono "aprovação gravada (spec, sha)" e o `proximo`. Esse relato é o fato que o CLI devolveu, não uma afirmação do modelo. A frase "Não afirme que aprovou nem que gravou" passa a "não afirme sem o CLI".
- Reproduz:
  - `proxima-sem-plano-cita-aprovacao`, P9: o hook real `aprovar-spec.mjs` por stdin ⇒ diário ⇒ `loop.mjs proxima` real;
  - `proxima-sem-plano-spec-mudou`;
  - `skill-aprovar-relata-aprovacao`, checagem de texto.

  Regressão: `proxima-sem-plano-sem-aprovacao-erro-igual`.
- Fixam o antigo:
  - `test/loop-cli-3.test.mjs:1923-1925`: `erro` `plano_ausente`, sem mudança;
  - `test/aprovar-spec.test.mjs:425` (`/Não afirme que (aprovou|gravou)/`): muda asserção para a frase nova, e o commit cita D-23-7;
  - `test/entrega-cli.test.mjs:813`, `:1555`, `:1735`: `plano_ausente` de outros comandos, sem mudança.
- Mutação MA1-a: o `proxima` sem `aprovacao` ⇒ cai `proxima-sem-plano-cita-aprovacao`. MA1-b: citar aprovação de sha antigo como vigente ⇒ cai `proxima-sem-plano-spec-mudou`.

**REQ-APR-2 O painel não pede aprovar a versão nova a cada edição da spec (D-23-7, A2).** `gates/src/trilha.ts:355-363` (`mudouDepois`); `gates/src/depende.ts:290-301` (o item "aprovar a versão nova da spec", com botão).

Causa (a, lido): `mudouDepois` é verdadeiro sempre que o sha atual não é o último aceito. O DEPENDE põe o item com botão `/gabarito-mestre:aprovar` a cada edição, inclusive antes de o loop começar, enquanto a spec ainda está em review. Medido pelo orquestrador: 5 `spec.aprovada` em 16 min, um a cada edição do redator (b). O painel não sabe da delegação à Sombra (D-23-6): ela não está no diário.

Regra proposta, a mais conservadora (só tira o botão repetido, não tira a informação nem a aprovação final):
- Dado spec aprovada e editada depois, e **nenhum** `task.iniciada` no diário da entrega (o loop não começou), Quando o painel projeta o DEPENDE, Então:
  - o item vira informativo, **sem botão**: `a spec mudou depois da aprovação: aprove a versão final antes do 1º despacho`;
  - sai 1 item só, por mais edições que haja.
- Dado o mesmo com `task.iniciada` no diário, Então o item com botão `aprovar a versão nova`, como hoje (regressão: no loop, spec mudada é sinal real).
- Dado spec nunca aprovada (marca `●`), Então `aprovar a spec` com botão, como hoje (regressão).
- **DECISÃO A JULGAR (Sombra) S20.** Regra nova sobre o pedido de reaprovação. Opções:
  - (a) antes do 1º `task.iniciada`, o item fica informativo e sem botão (acima);
  - (b) evento novo `spec.delegada {a: 'sombra'}`, gravado por comando do dono, com o qual o painel troca o pedido por "aprovação delegada à Sombra";
  - (c) manter o pedido e só esperar N minutos sem edição para mostrá-lo.

  Mais conservadora: **(a)**. Não cria evento, comando nem relógio, e a aprovação da versão final segue pedida antes do loop. Com (a), a delegação à Sombra (D-23-6) segue fora do diário. Se a Sombra escolher (b), o desenho do evento e do comando volta ao dono, porque é contrato novo de comando dele.
- Reproduz: `depende-spec-mudou-antes-do-loop-sem-botao`, `depende-spec-mudou-varias-edicoes-um-item`. Regressão: `depende-spec-mudou-com-loop-igual`, `depende-spec-nunca-aprovada-igual`.
- Fixam o antigo: `test/depende.test.ts:110-111`, `:117`, `:142`, `:316`. Os casos `MUDOU` sem `task.iniciada` mudam de asserção (item informativo, sem botão), e o commit cita S20; os com `task.iniciada` não mudam. O plano confere fixture a fixture.
- P9: `aprovar-spec.mjs` real ⇒ spec editada ⇒ `painel.mjs estado` real, sem `task.iniciada`. Teste `painel-spec-editada-antes-do-loop`.
- Mutação MA2-a: ignorar `task.iniciada` (sempre sem botão) ⇒ cai `depende-spec-mudou-com-loop-igual`. MA2-b: manter o botão antes do loop ⇒ cai `depende-spec-mudou-antes-do-loop-sem-botao`.

**REQ-INS-1 Testes legados do consumidor (#47).** `scripts/instalar.sh:99-104`, `:126-129`; `gates/scripts/harness-doctor.mjs`.
- Dado `tools/gabarito-gates/test/` presente no consumidor, Quando `instalar.sh --atualizar` roda, Então avisa: `tools/gabarito-gates/test/ é de uma versão antiga do instalador: a suíte vive no plugin e não é atualizada; N arquivos; remova-a ou tire-a de gates.suites`. Nada é apagado (R2).
- Dado `gates.suites` com comando que cita `tools/gabarito-gates/test`, Quando o doctor roda, Então o item `suites-de-teste-do-plugin` avisa (warn).
- Dado consumidor sem `test/`, Então nada muda (regressão).
- **Decidido (Sombra, 2026-12-08) S8: opção (a)**, só avisar.
  - Motivo: é a 2ª forma do "Esperado" da #47 ("ou diz que não os atualiza e quais vão quebrar"), coerente com o instalador, que não copia `test/`. Nada é apagado (R2).
  - Fontes: `scripts/instalar.sh:5`; issue-47.md:12.
- Reproduz: `atualizar-avisa-test-legado`, `doctor-suites-do-plugin`. Regressão: `atualizar-sem-test-igual` e a fixture 1.0.1 do CI.
- Fixam o antigo: os testes do instalador em `scripts/test/`. O plano lista com `git grep -ln "atualizar" scripts/test/`.

**REQ-DOC-1 Modelo do orquestrador acima do papel (#48).** `gates/scripts/harness-doctor.mjs:871-876`.
- Dado `orquestracao.modelo.alias: "fable"`, perfil `padrao`, sem `modelos.orquestrador`, Quando o doctor roda, Então o aviso troca o remédio: `modelo do orquestrador gravado fable ≠ opus do papel orquestrador: se foi escolha do projeto, declare orquestracao.modelos.orquestrador: "fable"; senão, rode o onboarding de novo`.
- Dado `modelos.orquestrador: "fable"` declarado, Então sem aviso (regressão: o papel resolve para `fable`).
- **Decidido (Sombra, 2026-12-08) S9: opção (a)**, só trocar o remédio.
  - Motivo: mantém a divergência visível que a GM-21 REQ-ORQ-1 pede. É a 2ª forma do "Esperado" da #48. Calar o aviso reverteria a REQ-ORQ-1 sem fonte nova.
  - Fontes: spec GM-21 `:112`; `gates/scripts/harness-doctor.mjs:874`; issue-48.md:16.
- Reproduz: `doctor-alias-acima-remedio-declarar`. Regressão: `doctor-alias-divergente` (muda só o fim da mensagem), `doctor-explicito-sem-aviso`.
- Fixam o antigo: `test/harness-doctor-loop.test.mjs:274`, `test/harness-doctor-110.test.mjs:140`.

**REQ-DOC-2 O doctor diz por que o mod não carregou (#50).** `harness-doctor.mjs:1280-1296`, `:1585`; `reference/` (doc do mod) na T13; `stop-loop.mjs:621` (pedido de `/clear`) na T1.
- Dado sem prova do mod hoje, Quando o doctor roda, Então a linha lista as causas prováveis, na ordem em que se conferem:
  1. sessão aberta antes da instalação ou da atualização (reabrir o CLI);
  2. mods desligados na sessão (como ligar);
  3. erro de carga (rodar `claude --debug` e procurar `mod/gabarito.mjs`);
  4. versão mínima do Claude Code que carrega `modules` (M).
- Dado o Stop pedindo `/clear` ao dono sem mod, Então a mensagem traz 1 linha de como ligar o mod (T1).
- Dado a doc, Então `reference/` explica como o mod é ligado, com o que a T0 mediu. Sem a medição, as causas aparecem como hipóteses marcadas.
- Reproduz: `doctor-sem-mod-lista-causas` (T13), `stop-clear-sem-mod-diz-como-ligar` (T1). Regressão: `doctor-com-mod-igual`.
- Fixam o antigo:
  - `test/harness-doctor-loop.test.mjs` e `test/harness-doctor-mod-versao.test.mjs`: textos `sem mod (sem pouso automático)` e `mod não carregado nesta sessão`, que mudam de asserção;
  - `test/stop-loop.test.mjs`: texto `digite /clear para retomar`, que muda de asserção na T1.

**REQ-DOC-3 Card com status inválido ou sem Epic (#53).** `harness-doctor.mjs:932-951` (item novo `fluxo-cards-validos`, flag `--strict`).
- Dado card PBI com `status: Inventado` (fora de `fluxo.status.FL1`), Quando `harness-doctor --strict` roda, Então rc ≠ 0 e o item lista o card. Sem `--strict`, aviso como hoje.
- Dado card PBI sem a chave de Epic (`fluxo.vinculoPbiEpic`) ou com Epic sem arquivo em `fluxo.mapeamento.FL2`, Então o mesmo.
- Dado repo sem `fluxo.vinculoPbiEpic`, Então a checagem de Epic não se aplica.
- **Decidido (Sombra, 2026-12-08) S10: opção (a)**, `--strict` opcional.
  - Motivo: atende a #53 sem mudar o nível de quem já instalou; um item `fail` reprovaria consumidores sem aviso prévio.
  - Fonte: issue-53.md:13.
- Reproduz: `doctor-strict-status-invalido`, `doctor-strict-sem-epic`, `doctor-strict-epic-inexistente`. Regressão: `doctor-sem-strict-rc-igual`, `doctor-status-invalido-avisa` (`test/harness-doctor-fluxo.test.mjs:88-105`, sem mudança).

### G6 Aviso de encerrar

**REQ-PNL-1 PR que não é da entrega, ou que é parcial, não convida a encerrar (#61, #65).** `gates/src/trilha.ts:206-212`; `gates/scripts/painel.mjs:795`; `gates/scripts/comando-dono.mjs` (`encerrar`); `gates/src/formas.ts`, `gates/src/tipos.ts`, `gates/src/origem.ts` (`pr.parcial`, `pr.mergeado_em`); `gates/scripts/painel-medir.mjs:398-404`.
- Dado PR `docs(PBI-7): planos` mergeado de branch que não é a da entrega, antes do 1º evento da entrega (`spec.aprovada` ou o 1º do diário), e com tasks abertas, Quando `painel.mjs estado` roda, Então nenhum aviso "não encerra" sai para esse PR. O fato `pr` segue gravado e na trilha.
- Dado o PR da branch da entrega mergeado com tasks abertas, Então o aviso aparece. O dono pode reconhecê-lo com `/gabarito-mestre:encerrar PBI-7 <n> parcial`, que grava `pr.parcial {entrega, pr}` sem encerrar. Depois disso, o aviso daquele PR some.
- Dado PR novo mergeado depois do reconhecimento, Então sai aviso para ele.
- Dado `entrega.encerrada` do dono, Então como hoje (regressão).
- Dado a virada `next ⇒ main` (head `next`, mergeada depois do 1º evento da entrega) com tasks abertas, Então o aviso aparece: o filtro exige as 2 condições, branch alheia **e** anterior ao 1º evento (regressão da emenda 6 para PR legítimo).
- Dado `/gabarito-mestre:encerrar PBI-7 10` sem `parcial`, Então as recusas de hoje (regressão).
- **Decidido (Sombra, 2026-12-08) S11: opção (a)**, filtro de branch e tempo mais reconhecimento por `/gabarito-mestre:encerrar <ID> <n> parcial`.
  - Motivo: o filtro exige as 2 condições, então a virada `next ⇒ main` segue com aviso e a emenda 6 vale para PR legítimo. Reusar o `encerrar … parcial` é a proposta da #65, e o aviso já aponta para esse comando, então não nasce comando novo.
  - Fontes: issue-61.md:27; issue-65.md:15-16; spec GM-21 `:65-66` (DT1, emenda 6); `gates/scripts/painel-medir.mjs:357` (o fato `pr` já guarda `branch`).
- **N3 (Sombra, `sombra-teto-spec.md` §1): de onde vem o "antes do 1º evento".** O fato `pr` grava `mergeado_em` (opcional, `quando`).
  - O dado já existe em memória: `mergedAt` em `CAMPOS_PR` (`gates/scripts/painel-medir.mjs:36`), normalizado como `mergeado_em` (`:54-56`), presente em cada PR achado (`:357`, `:385`). Hoje só o fato gravado o descarta (`:398-404`).
  - Precedente de nome e validação: `entrega.encerrada` grava `mergeado_em` (`gates/src/formas.ts:512-514`).
  - Gravado só quando o gh o devolve (PR mergeado). A forma entra em `gates/src/formas.ts:383-393`. Como o valor muda, os PRs já medidos ganham a data na próxima medição como fato novo, sem reescrever o diário (`painel-medir.mjs:402`).
  - O filtro compara o `mergeado_em` do fato mais recente daquele PR com o `ts` do 1º evento da entrega.
  - Fato sem `mergeado_em` (antigo, ou PR não mergeado) ⇒ o filtro não se aplica e o aviso sai como hoje. Isso falha para o lado seguro, e o `encerrar <ID> <n> parcial` resolve o resto.
- Dado fato `pr` mergeado gravado antes da 2.5.0 (sem `mergeado_em`), de branch alheia, Então o aviso sai como hoje. Teste `aviso-pr-sem-mergeado-em-segue-avisando` (regressão).
- Dado o gh falso com `mergedAt`, Quando `medir()` grava, Então o fato `pr` tem `mergeado_em`. Teste `fato-pr-grava-mergeado-em`.
- Mutação MPN1-a: filtro sem o teste de tempo ⇒ cai `aviso-pr-novo-apos-parcial` ou a regressão da virada `next ⇒ main`. MPN1-b: não gravar `mergeado_em` ⇒ cai `fato-pr-grava-mergeado-em`.
- Reproduz: `aviso-ignora-pr-de-docs-anterior`, `aviso-pr-parcial-reconhecido-some`, `aviso-pr-novo-apos-parcial`. Este é o P9: `painel-medir` com gh falso ⇒ diário ⇒ `comando-dono` real ⇒ `painel.mjs estado`. Também `fato-pr-grava-mergeado-em`. Regressão: `aviso-no-estado-some-ao-encerrar-ou-fechar` (GM-21), `encerra-com-task-fora` (GM-21), `aviso-pr-sem-mergeado-em-segue-avisando`.
- Fixam o antigo:
  - `test/painel-medir.test.mjs`: o valor do fato `pr` comparado byte a byte ganha `mergeado_em` nos PRs mergeados; muda asserção, e o commit cita N3;
  - `test/fixtures/gh-encerramento/gh`: só fixture, se não devolver `mergedAt`;
  - `test/entrega-encerrada-cli.test.mjs:430-472`: muda asserção só para PR de branch alheia anterior ao loop;
  - `test/comando-dono.test.mjs`: `encerrar` com argumento extra hoje; o plano confere se recusa;
  - `test/origem.test.ts:45`: só o mapa `esperado` ganha `'pr.parcial'`;
  - `test/formas.test.ts`: a forma nova;
  - `test/trilha.test.ts`: não tem caso de `avisoDePlanoAberto` hoje; ganha os unitários.

### G7 Painel do projeto

**REQ-PNL-2 Motivo do plano inválido (#55) (DT6).** `gates/src/projeto.ts:353-361`, `:400`.
- Dado card com `Plano: docs/x/plano.md` ausente, Quando `projetarProjeto` roda, Então:
  - `texto = '? plano não encontrado'`;
  - `linha.motivo` continua o de hoje;
  - `avisos` tem `PBI-7: plano docs/x/plano.md não encontrado` (com o caminho, S18).
- Dado `plano.json` ilegível ou que não passa em `validarPlano`, Então `texto = '? plano ilegível'` e o aviso com o motivo.
- Dado qualquer dos dois, Então a linha do render não casa o padrão da REQ-LNG-1.
- **Decidido (Sombra, 2026-12-08) S18: opção (a)**, rótulos `? plano não encontrado` / `? plano ilegível` na linha, dentro da LNG-1, e o caminho no aviso, como pede a #55.
  - Motivo: o canal `avisos` já carrega caminho e comando por decisão registrada (GM-21 DT1), e o render da LNG-1 (`painel.ts`) não lê `avisos`. Não precisa da T0.
  - Fontes: spec GM-14 `:63`; `gates/src/projeto.ts:330`; `gates/scripts/painel.mjs:370-379`; spec GM-21 `:65`; `mod/painel.mjs:281-284`; `grep -c avisos gates/src/painel.ts` = 0.
- Reproduz: `linha-plano-nao-encontrado`, `linha-plano-ilegivel`, `render-sem-nome-tecnico`. Regressão: `motivo-no-estado-igual`, `fase-mostra-motivo-igual` (`test/painel.test.ts:1699`).
- Fixam o antigo: `test/painel-projeto.test.ts:159`, `:185-187`, `:517`, `:543` (`? plano inválido`: muda asserção); `test/projeto.test.ts:172-173` (sem mudança na regra; confere o rótulo novo).

**REQ-PNL-3 Aviso de tasks de antes do loop (#56).** `projeto.ts:369-408`.
- Dado PBI com plano `.md`, 0 integradas, 0 herdadas e status FL1 de execução ou adiante, Quando `projetarProjeto` roda, Então `avisos` tem `PBI-7: 0 % com status "<status>": tasks de antes do loop? herde com onboarding.mjs herdar --tasks --entrega PBI-7`.
- Dado o mesmo com 1 integrada ou 1 herdada, ou com status de entrada, ou com `plano.json`, Então sem aviso.
- **Decidido (Sombra, 2026-12-08) S12: opção (a)**, "execução ou adiante" são os status que `ehFeito` não dá e que não são a 1ª coluna de `fluxo.status.FL1`.
  - Motivo: deriva da config que já existe, sem chave nova.
  - Fontes: `gates/src/projeto.ts:244`; issue-56.md:10.
- Reproduz: `aviso-pbi-md-zero-em-execucao`. Regressão: `sem-aviso-com-integrada`, `sem-aviso-plano-json`, `sem-aviso-primeira-coluna`. Arquivo: `test/projeto.test.ts`.

**REQ-PNL-4 Herdada de task do plano `.md` (#57).** `projeto.ts:380-392`.
- Dado plano `.md` com T0 a T12 (13 tasks) e 14 `task.herdada` de T0 a T13 (T13 fora do plano), sem `task.integrada`, Quando `projetarProjeto` roda, Então a linha tem:
  - `tasks = {total: 14, integradas: 0, herdadas: 14, estimadas: 0, restantes: 0, fora: 0}`;
  - `pct = 100`;
  - texto `100 % (14 feitas: 14 herdadas, 0 medidas)`.

  Os `totais` do topo também têm `tasks: 14, herdadas: 14, restantes: 0, pct: 100`. O total conta cada task 1 vez: as do plano mais as herdadas fora dele.
- Dado `task.herdada` e `task.integrada` da mesma task do plano, Então conta 1 vez, como medida (regressão de MH3-b).
- Dado `plano.json`, Então nada muda (o `herdar` recusa).
- **Decidido (Sombra, 2026-12-08) S13: opção (a)**, contar `task.herdada` de task do plano `.md` como feita (herdada) quando não há `task.integrada` dela.
  - Motivo: não revoga a GM-21. A DT9 recusa a herdada de task do `plano.json` porque lá o loop mede, e no plano `.md` não há loop. A DT10 manda contar a herdada como feita. Recusar no `herdar` deixaria órfãos os eventos já gravados.
  - Fontes: spec GM-21 `:75-76`; `gates/src/projeto.ts:380-387`; issue-57.md:16.
- Reproduz: `herdada-do-plano-md-conta`, `totais-herdada-do-plano-md`. Regressão: `herdada-e-integrada-conta-uma` (existente), `projeto-sem-herdada-igual` (`test/projeto.test.ts:974`), `herdada-plano-json-igual`.
- Fixam o antigo: `test/projeto.test.ts:912-1000` (casos de herdada do plano: muda asserção só para plano `.md`); `test/painel-projeto.test.ts:1181`.
- P9: `onboarding.mjs herdar --tasks --gravar` real ⇒ `painel.mjs estado` real.
- Mutação MPN4-a: somar as herdadas do plano ao total ⇒ `total = 27`, `pct = 52`, cai.

**REQ-PNL-5 Epic de worktree não mesclada (#51).** `gates/scripts/painel.mjs:367-379`, `:423`; `projeto.ts:300`, `:436`.
- Dado `EPIC-8.md` só numa worktree não mesclada e PBIs com `epic: EPIC-8`, Quando o painel projeta, Então o grupo `EPIC-8` tem título, lido da mesma varredura dos cards (a árvore atual vence), e a marca `(só em <branch>)`.
- Dado PBI cujo card só existe em worktree não mesclada, Então a linha leva a mesma marca e os totais mostram à parte `N de outras branches`.
- **Decidido (Sombra, 2026-12-08) S14: opção (a)**, marcar e contar à parte.
  - Motivo: a queixa medida é o total que mistura trabalho não mesclado; só marcar não corrige o número.
  - Fonte: issue-51.md:10, `:15`.
- Reproduz: `titulo-epic-de-outra-worktree`, `pbi-so-em-branch-marcado`, `totais-separam-outras-branches`. Regressão: `titulos-epic-arvore-atual-igual`.
- Fixam o antigo: `test/projeto.test.ts:191-212` (`worktrees-varridas`, `diario-uniao-sem-repetir`: confere se os totais mudam); `test/painel-projeto.test.ts` (`titulosEpic`).

### Versão

**REQ-VRS-1 2.5.0 (D-23-3).**
- `.claude-plugin/plugin.json`, `gates/package.json`, `gates/test/package.test.mjs` e `scripts/test/texto.test.sh` passam a `2.5.0`, com a ordem `[2.5.0] > [2.4.0]` conferida.
- O CHANGELOG ganha `[2.5.0]` datada, sem `[Unreleased]` (M27), citando cada issue pelo número.
- A #39 é citada só pelo item 1. Os itens 2 a 5 apontam para #68 a #71.
- Mutação MV1-a: versão só num manifesto ⇒ cai.

Permissão: REQ-ANL-1 (se T0 = deny), REQ-SEG-1 e REQ-TETO-4 mudam o que a guarda ou o gate deixam passar. As três estão autorizadas pela D-23-5, com a condição de os casos de ataque existentes seguirem pegos e de haver review adversarial. A REQ-MUT-1 não muda a guarda (S4 = a). Nenhum outro REQ toca `aneis.ts`, `decidir.ts` ou a classificação.

## Testes e gates

| REQ | Task | Prova (P9) | Mutações |
|---|---|---|---|
| STP-1, STP-2, STP-3, DOC-2 (Stop) | T1 | `stop-loop.mjs` real por stdin sobre diário do `loop.mjs` real | MS1-a, b, MS3-a |
| POU-1, POU-2, POU-3 | T2 | `pousar`/`proxima` reais e `stop-loop.mjs` real | MP1-a, MP2-a, b, c, d |
| TETO-1 | T3 | `sombra.mjs registrar` ⇒ `proxima` ⇒ Stop | MT1-a, b |
| TETO-2 | T4 | `sombra.mjs perguntar --libera-teto` e `emenda propor` reais | MT2-a, b |
| TETO-3, TETO-4 | T5 | `bloqueio` ⇒ `iniciar --executor` ⇒ `proxima`; `liberar-teto.mjs` ⇒ `proxima` | MT3-a, MT4-a, b, c e as do plano |
| EME-1 | T6 | propor ⇒ julgar ⇒ aplicar ⇒ `concluir`; `proxima` real com emenda `task:` no brief | ME1-a a e |
| MUT-1 | T7 | `integrar` real com gate real; `iniciar revisor` real | MU1-a, b |
| ANL-1 | T0 + T8 | `dist/guarda.js` por stdin | as de `anel-worktree` |
| PLN-1, PLN-2 | T9 | `abrir` ⇒ `integrar`; 2 diários reais | MPL1-a e as do plano |
| SEG-1, CAP-1 (calibração e cartão) | T10 | gate real; `capacidade.mjs` real | MSG1-a |
| WKT-1, CAP-1 (`proxima`) | T11 | `abrir` real em repo com `workspaces` | as do plano |
| APV-1, APR-1 | T12 (PR #44) | hook real por stdin ⇒ diário ⇒ `proxima` real | as do PR, MA1-a, b |
| APR-2 | T17 | `aprovar-spec.mjs` real ⇒ spec editada ⇒ `painel.mjs estado` | MA2-a, b |
| INS-1, DOC-1, DOC-2 (doctor), DOC-3 | T13 | `instalar.sh --atualizar` real; doctor real | as do plano |
| PNL-1 | T14 | gh falso ⇒ diário ⇒ `comando-dono` ⇒ `painel.mjs estado` | MPN1-a, b e as do plano |
| PNL-2 a PNL-5 | T15 | `herdar --gravar` ⇒ `painel.mjs estado` | MPN4-a e as do plano |
| VRS-1 | T16 | testes de versão | MV1-a |

Fumaça (orquestrador, antes do PR): reproduzir pelo CLI real, num repo tmp, o roteiro "Reproduzir" de cada issue de G1 a G5, e colar no PR a saída de antes e de depois.

## Tasks propostas

O plano vem depois; isto é a decomposição sugerida. Os arquivos de teste ficam no escopo da task que os cita no REQ (P19). Cada `dist/` listado é o build do `src/` da mesma task.

| Task | REQs | Escopo (arquivos) | Depende de |
|---|---|---|---|
| T0 Medições | M5, ANL-1 passo 0, DOC-2 (M) | `.claude-tmp/gm23/` (não versionado) | — |
| T1 Stop | STP-1, 2, 3; DOC-2 (linha do `/clear`) | `gates/scripts/stop-loop.mjs`, `gates/src/stop.ts` (novo), `gates/dist/stop.js` (novo), `gates/test/stop-loop.test.mjs` | T0 |
| T2 Pouso | POU-1, 2, 3 | `gates/scripts/loop.mjs` (`medicaoDoPouso`, `percentDaSessao`, `proxima`), `gates/src/pouso.ts`, `gates/src/pouso-pendente.ts`, `gates/dist/pouso.js`, `gates/dist/pouso-pendente.js`, `gates/scripts/stop-loop.mjs`, `gates/test/stop-loop.test.mjs`, `gates/test/loop-cli-5.test.mjs`, `gates/test/pouso.test.ts`, `gates/test/fumaca-pouso.test.mjs`, `gates/test/painel-pouso.test.mjs`, `gates/test/loop.test.ts` (N1 e MINOR 4) | T0, T1, T12 |
| T3 Recusa da Sombra | TETO-1 | `gates/src/loop.ts` (`freioDaLiberacao`), `gates/dist/loop.js`, `gates/src/emenda.ts` (helper `daAncora`, MINOR 3), `gates/dist/emenda.js`, `gates/test/emenda.test.ts` (só o helper), `gates/test/loop.test.ts`, `gates/test/loop-cli-4.test.mjs`, `gates/test/depende.test.ts`, `gates/test/stop-loop.test.mjs` | T2, T12, T17 |
| T4 REQ em cabeçalho | TETO-2 | `gates/src/sombra.ts`, `gates/dist/sombra.js`, `gates/test/sombra.test.ts`, `gates/test/sombra-cli.test.mjs`, `gates/test/loop-cli-3.test.mjs` | — |
| T5 Saída da órfã e sha | TETO-3, 4 | `gates/src/loop.ts` (`TRANSICOES`, `proximaAcao`), `gates/src/formas.ts` (`task.bloqueada`), `gates/src/tipos.ts`, `gates/src/origem.ts`, `gates/dist/loop.js`, `gates/dist/formas.js`, `gates/dist/origem.js`, `gates/scripts/loop.mjs` (`concluir`, `bloqueio`, `MOTIVOS`), `gates/scripts/liberar-teto.mjs`, `skills/gabarito-loop/SKILL.md`, `skills/gabarito-conformidade/SKILL.md`, `gates/test/loop.test.ts`, `gates/test/loop-cli-3.test.mjs`, `gates/test/loop-cli-5.test.mjs`, `gates/test/fumaca-loop.test.mjs`, `gates/test/liberar-teto.test.mjs`, `gates/test/origem.test.ts` (só o mapa `esperado`), `gates/test/formas.test.ts`, `gates/src/painel.ts` (`TABELA_PARAR`, `:104`), `gates/dist/painel.js`, `gates/test/painel.test.ts`, `gates/scripts/stop-loop.mjs` (`MOTIVO`, `:52-60`), `gates/test/stop-loop.test.mjs` (MINOR 1) | T2, T3, T4, T14, T15 |
| T6 Emenda sem REQ | EME-1 | `gates/src/emenda.ts`, `gates/src/formas.ts` (`emenda.proposta`, `decisaoSombra`), `gates/src/loop.ts` (congelamento), `gates/src/painel.ts` (`:732`), `gates/src/depende.ts` (`:382`), `gates/dist/emenda.js`, `gates/dist/formas.js`, `gates/dist/loop.js`, `gates/dist/painel.js`, `gates/dist/depende.js`, `gates/scripts/loop.mjs` (forma, `propor`, `:1616`, `:2374`), `gates/scripts/sombra.mjs` (`registrar`, `versaoDe` `:248`), `gates/test/emenda.test.ts`, `gates/test/loop-cli-3.test.mjs`, `gates/test/loop-cli-4.test.mjs` (`hashDaLiberacao`, sem mudança esperada), `gates/test/sombra-cli.test.mjs`, `gates/test/formas.test.ts`, `gates/test/loop.test.ts`, `gates/test/painel.test.ts`, `gates/test/depende.test.ts` (N2) | T5, T17 |
| T7 Mutações | MUT-1 | `gates/scripts/loop.mjs` (`carregarMutacoes`, `integrar`, `iniciar`), `gates/scripts/plano-executavel.mjs`, `reference/fluxo.md`, `scripts/test/texto.test.sh`, `gates/test/plano-executavel.test.mjs`, `gates/test/loop-cli.test.mjs`, `gates/test/aceite-gm16.test.mjs` (só fixture), `gates/test/mutacoes-fora-harness.test.mjs` (novo) | T6 |
| T8 Heredoc na worktree | ANL-1 | `gates/src/aneis.ts` (se T0 = deny), `gates/dist/aneis.js`, `gates/test/anel-worktree.test.mjs` | T0 |
| T9 Plano | PLN-1, 2 | `gates/scripts/loop.mjs` (`GLOB`, `abrir`, `proxima`), `gates/src/plano.ts`, `gates/dist/plano.js`, `gates/test/loop-cli.test.mjs`, `gates/test/plano.test.ts`, `gates/test/plano-executavel.test.mjs`, `gates/test/serial-com-cli.test.mjs` (novo) | T7 |
| T10 Segredo e calibração | SEG-1, CAP-1 (calibração, cartão) | `gates/scripts/gate-task.mjs`, `gates/scripts/capacidade.mjs`, `gates/scripts/cartao-sessao.mjs`, `gates/test/gate-task.test.mjs`, `gates/test/capacidade.test.mjs`, `gates/test/cartao-sessao.test.mjs` | — |
| T11 Workspaces e slots no `proxima` | WKT-1, CAP-1 (`proxima`) | `gates/scripts/loop.mjs` (`abrir`, `sinaisDe`), `gates/scripts/harness-doctor.mjs` (item `workspaces-na-worktree`), `gates/test/abrir-workspaces.test.mjs` (novo), `gates/test/proxima-slots.test.mjs` (novo) | T9, T10, T13 |
| T12 PR #44 e aprovação sem plano | APV-1, APR-1 | `gates/scripts/aprovar-spec.mjs`, `gates/scripts/loop.mjs` (PR #44 e o `plano_ausente` do `proxima`), `skills/aprovar/SKILL.md`, `CHANGELOG.md`, `gates/test/aprovar-spec.test.mjs`, `gates/test/fumaca-e4.test.mjs`, `gates/test/fumaca-gm14.test.mjs`, `gates/test/loop-cli-4.test.mjs`, `gates/test/painel-cli.test.mjs`, `gates/test/aprovar-sem-plano.test.mjs` (novo, APR-1) | — (rebase sobre a branch da GM-23) |
| T13 Instalar e doctor | INS-1, DOC-1, DOC-2 (doctor e doc), DOC-3 | `scripts/instalar.sh`, `scripts/test/` (teste do instalador), `gates/scripts/harness-doctor.mjs`, `reference/` (doc do mod), `gates/test/harness-doctor-loop.test.mjs`, `gates/test/harness-doctor-mod-versao.test.mjs`, `gates/test/harness-doctor-fluxo.test.mjs`, `gates/test/harness-doctor-110.test.mjs` | T0 |
| T14 Aviso de encerrar | PNL-1 | `gates/src/trilha.ts`, `gates/src/formas.ts` (`pr.parcial`), `gates/src/tipos.ts`, `gates/src/origem.ts`, `gates/dist/trilha.js`, `gates/dist/formas.js`, `gates/dist/origem.js`, `gates/scripts/painel.mjs` (`:795`), `gates/scripts/painel-medir.mjs` (`:398-404`, N3), `gates/scripts/comando-dono.mjs`, `gates/test/entrega-encerrada-cli.test.mjs`, `gates/test/painel-medir.test.mjs`, `gates/test/fixtures/gh-encerramento/gh` (só fixture), `gates/test/trilha.test.ts`, `gates/test/comando-dono.test.mjs`, `gates/test/origem.test.ts`, `gates/test/formas.test.ts` | T15 (`painel.mjs`) |
| T15 Painel do projeto | PNL-2 a 5 | `gates/src/projeto.ts`, `gates/dist/projeto.js`, `gates/scripts/painel.mjs` (`titulosDosEpics`, `:423`), `gates/test/projeto.test.ts`, `gates/test/painel-projeto.test.ts`, `gates/test/painel.test.ts` (só a regressão `:1699`) | — |
| T16 Versão e CHANGELOG | VRS-1 | `.claude-plugin/plugin.json`, `gates/package.json`, `gates/test/package.test.mjs`, `scripts/test/texto.test.sh`, `CHANGELOG.md` | todas |
| T17 Reaprovação da spec | APR-2 | `gates/src/depende.ts` (`:290-301`), `gates/dist/depende.js`, `gates/test/depende.test.ts`, `gates/test/painel-reaprovacao-cli.test.mjs` (novo, P9) | — (S20) |

**Ondas.** Nenhum arquivo é compartilhado entre tasks da mesma onda. O `dist/` de cada task regrava só o seu escopo (conferir `git diff --stat` no review).

| Onda | Tasks | Por que não colidem |
|---|---|---|
| 0 | T0 | só medições |
| 1 | T1, T4, T8, T10, T12, T13, T15, T17 | T1: `stop-loop.*`, `stop.ts`. T4: `sombra.ts`, `sombra-cli`, `loop-cli-3`. T8: `aneis.ts`. T10: `gate-task`, `capacidade`, `cartao-sessao`. T12: `aprovar-spec`, `loop.mjs`, `skills/aprovar`, `loop-cli-4`, `painel-cli`, `fumaca-e4`, `fumaca-gm14`, `aprovar-sem-plano`, `CHANGELOG`. T13: `instalar.sh`, `harness-doctor.mjs`, `harness-doctor-*`, `reference/` (doc do mod). T15: `projeto.ts`, `painel.mjs`, `painel-projeto`, `painel.test.ts`. T17: `depende.ts`, `depende.test`, `painel-reaprovacao-cli`. Disjuntos |
| 2 | T2, T14 | T2: `loop.mjs`, `pouso*.ts`, `stop-loop.*`, `loop-cli-5`, `fumaca-pouso`, `painel-pouso`, `loop.test.ts`, `pouso.test.ts`. T14: `trilha.ts`, `formas.ts`, `tipos.ts`, `origem.ts`, `painel.mjs`, `painel-medir.mjs`, `comando-dono`, `entrega-encerrada-cli`, `painel-medir.test`, `gh-encerramento/gh`, `trilha.test`, `origem.test`, `formas.test`. Disjuntos |
| 3 | T3 | `loop.ts`, `emenda.ts`, `emenda.test`, `loop.test.ts`, `loop-cli-4`, `depende.test`, `stop-loop.test` (depois de T1, T2, T12, T17) |
| 4 | T5 | `loop.ts`, `formas.ts`, `tipos.ts`, `origem.ts`, `painel.ts`, `stop-loop.mjs`, `loop.mjs`, `loop-cli-3`, `loop-cli-5`, `painel.test`, `stop-loop.test` (depois de T2, T3, T4, T14, T15). Fora da onda 1: `stop-loop.mjs` é de T1 e T2 |
| 5 | T6 | `emenda.ts`, `formas.ts`, `loop.ts`, `painel.ts`, `depende.ts`, `loop.mjs`, `sombra.mjs`, `loop-cli-3`, `loop-cli-4`, `sombra-cli`, `painel.test`, `depende.test` (depois de T5, T17) |
| 6 | T7 | `loop.mjs`, `plano-executavel.mjs`, `reference/fluxo.md`, `texto.test.sh`, `loop-cli.test` |
| 7 | T9 | `loop.mjs`, `plano.ts`, `loop-cli.test`, `plano-executavel.test` |
| 8 | T11 | `loop.mjs`, `harness-doctor.mjs` (depois de T13, T10) |
| 9 | T16 | manifestos, `CHANGELOG.md` (depois de T12), `texto.test.sh` (depois de T7) |

Quem é dono de quê, em sequência (cada seta cruza onda):
- `loop.mjs`: T12 → T2 → T5 → T6 → T7 → T9 → T11;
- `loop.ts`/`dist/loop.js`: T3 → T5 → T6;
- `emenda.ts`/`emenda.test.ts`: T3 → T6;
- `formas.ts`/`tipos.ts`/`origem.ts`: T14 → T5 → T6;
- `painel.ts`/`dist/painel.js`: T5 → T6;
- `depende.ts`/`dist/depende.js`: T17 → T6;
- `depende.test.ts`: T17 → T3 → T6;
- `stop-loop.mjs`: T1 → T2 → T5;
- `stop-loop.test.mjs`: T1 → T2 → T3 → T5;
- `loop.test.ts`: T2 → T3 → T5 → T6;
- `painel.test.ts`: T15 → T5 → T6;
- `loop-cli-3.test.mjs`: T4 → T5 → T6;
- `loop-cli-4.test.mjs`: T12 → T3 → T6;
- `loop-cli.test.mjs`: T7 → T9;
- `painel.mjs`: T15 → T14;
- `harness-doctor.mjs`: T13 → T11;
- `texto.test.sh`: T7 → T16;
- `CHANGELOG.md`: T12 → T16;
- `formas.test.ts`/`origem.test.ts`: T14 → T5 → T6.

Total: 18 tasks (T0 a T17), 10 ondas (0 a 9).

## Riscos

| Risco | Onde | Mitigação |
|---|---|---|
| O Stop deixar de bloquear e o loop autônomo parar de andar entre turnos | REQ-STP-1, 2, 3 | o `block` continua para ação executável; o contador de `sem_progresso` anda também no aviso (STP-2); cada REQ tem teste de regressão do `block` |
| Revogar decisão anterior sem fonte | STP-1 (FIEL-2 b) | a Sombra decidiu com fonte nova (S15); as outras decisões citadas (D-P13, REQ-LNG-1, REQ-ORQ-1, DT9/DT10, DT1 emenda 6) ficam de pé |
| Afrouxar a guarda ou o detector de segredo | REQ-SEG-1, ANL-1, TETO-4 | D-23-5: os ataques existentes seguem pegos; review adversarial. A guarda não muda para as mutações (S4 = a) |
| Mudar `TRANSICOES` quebra diários antigos | REQ-TETO-4 (S17, S6) | a S17 acrescenta as arestas de `bloqueada`. A S6 **muda 3 arestas existentes**: `implementando`, `em_revisao` e `corrigindo` + `reaberta.dono` deixam de ser autotransição. Há 16 `reaberta` de origem dono no diário do repo; o `replay-diarios-do-repo-igual` sobre `.harness/entregas/*` é obrigatório, e o `/liberar` só aceita órfã ou teto |
| `id` da sessão depois do `/clear` diferente do que a #62 diz | REQ-POU-1, POU-2 | T0 mede antes; os cenários seguem o medido |
| Escopo grande (28 issues + 2 defeitos da D-23-7, 18 tasks, `loop.mjs` em 7 tasks seriais) | toda a entrega | ondas acima; o que trava o loop (G1 a G5) vem primeiro |
| PR #44 divergir da branch da GM-23 | REQ-APV-1 | T12 na onda 1, antes de qualquer outra task em `loop.mjs` |

## Rollout

1. Decisões da Sombra S1 a S19: feitas (2026-12-08).
2. T0 (medições).
3. Aprovação da spec (`/gabarito-mestre:aprovar`).
4. Orquestrador na branch `enabler/GM-23-issues` antes do `abrir`.
5. Ondas da seção "Tasks propostas".
6. PR `enabler/GM-23-issues ⇒ next`. Depois a virada `next ⇒ main`, tag `v2.5.0`, release e plugin local, autorizados pela D-23-2; qualquer vermelho ⇒ parar antes do merge.

Janela:
- Quem tem `mutacoes-*.json` em `.harness/` segue funcionando: fora do escopo da task, a leitura é a de hoje.
- O Stop passa a avisar em vez de bloquear nos casos de G1.
- O aviso de PR de docs anterior ao loop some.
- Diários antigos continuam válidos: as arestas de `bloqueada` são novas. Já o `reaberta.dono` em voo muda de destino (S6), então um diário antigo com `reaberta.dono` gravado em voo passaria a outro estado. O `replay-diarios-do-repo-igual` confere os 16 casos do repo antes do merge.
- O exemplo de mutações em `.harness/entregas/<id>/` sai da doc; quem já usa esse caminho segue lendo da árvore principal, como hoje.

Volta: reverter o merge; nenhuma config é regravada.

## Fora de escopo (dono: Gabriel)

| Item | Motivo | Gatilho |
|---|---|---|
| #39 itens 2 a 5 (guarda de navegador, agente cliente, feedback de uso, fronteira de módulos) | D-23-4: viraram as issues #68 a #71; a #39 fecha com o item 1 | as issues #68 a #71 |
| "Orquestrador ocupado" (#66: processo pesado na worktree) | sem sinal no diário; inventar um seria regra sem fonte | 2º caso medido |
| `npm install` ou links na worktree (#63 b, c) | S7 escolhe só avisar | gate medir código da base num caso real depois do aviso |
| Calibração sob a própria carga (#43, load medido) | vira aviso, sem mudar a escada | slots errados medidos |

## MINOR → backlog

Todos os 14 MINOR do review r1 foram fechados nesta r2 (M20, "Fixam o antigo" de PLN-1, PNL-1 e PNL-2, escopos de T1, T4, T5, T10/T11, T13, T14, citação do PR #44, órfã em voo em S6, leitura das mutações no `iniciar revisor`, e #39 itens 3 a 5 pela D-23-4). Nenhum vai ao backlog.

## Pendências

- **Decisões da Sombra:** S1 a S19 decididas em 2026-12-08 (`.claude-tmp/gm23/sombra-decisoes.md`), todas na opção (a) e nenhuma `fora_da_regra`. Cada decisão está registrada no seu REQ.

  | Id | REQ | Decidido |
  |---|---|---|
  | S1 | STP-2 | (a) 1 `block` por ação sem progresso; o contador anda no aviso |
  | S2 | POU-2 | (a) `pousoAceitoSemMod`, só para `percent: null`, reusando o fechamento de `pousoPendente` |
  | S3 | EME-1 | (a) âncora `task:<id>` |
  | S4 | MUT-1 | (a) arquivo fora de `.harness/`; a guarda não muda |
  | S5 | TETO-3 | (a) mesmo sha aceito depois de liberação do dono ou da Sombra |
  | S6 | TETO-4 | (a) `reaberta.dono` em voo vai ao destino da retomada; só órfã ou teto; replay obrigatório |
  | S7 | WKT-1 | (a) só avisar |
  | S8 | INS-1 | (a) só avisar |
  | S9 | DOC-1 | (a) só trocar o remédio |
  | S10 | DOC-3 | (a) `--strict` opcional |
  | S11 | PNL-1 | (a) filtro de branch e tempo, mais `encerrar <ID> <n> parcial` |
  | S12 | PNL-3 | (a) derivado de `fluxo.status.FL1` |
  | S13 | PNL-4 | (a) herdada do plano `.md` conta como feita |
  | S14 | PNL-5 | (a) marcar e contar à parte |
  | S15 | STP-1 | (a) a pendência `dono` só avisa no Stop |
  | S16 | TETO-1 | (a) a recusa vale até o próximo veredito, `reaberta` ou `emendada` |
  | S17 | TETO-4 | (a) `task.bloqueada` com arestas próprias |
  | S18 | PNL-2 | (a) rótulo dentro da LNG-1, caminho no aviso |
  | S19 | PLN-2 | (a) diário ausente despacha com aviso |
- **DECISÃO A JULGAR (Sombra) S20**, na REQ-APR-2: o pedido de reaprovação antes do loop. A opção mais conservadora, (a), está marcada lá. Se a escolha for (b), vai ao dono.
- **Sombra no teto (N1 a N5):** aplicados na r4 (POU-2, EME-1, PNL-1, TETO-4, MUT-1), com os MINOR 1 a 5 como aceite nas T2, T3, T5 e TETO-1.
- **(orquestrador) PR #44:** base `main` em vez de `next`; CI vermelho por `[Unreleased]`; r2 com 1 MAJOR e 1 MINOR. Entra como T12.
- **(M, a medir)** M5: id da sessão depois do `/clear` (T0).
- **(M, a medir)** #52 parte 1: heredoc na worktree com `CLAUDE_PROJECT_DIR` (T0).
- **(M, a medir)** #50: o que liga o mod num CLI limpo e a mensagem de recusa do engine (T0).
- **(M, a medir)** #47: de qual versão o `instalar.sh` deixou de copiar `test/` (o `git log -S` foi negado pela guarda na redação r1; o orquestrador mede).
