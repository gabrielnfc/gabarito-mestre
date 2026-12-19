# GM-31 Fila do orquestrador e sessão única por vaga Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. O loop é o `gabarito-loop` sobre `.harness/entregas/GM-31/plano.json` (13 tasks).

PBI: GM-31 (Enabler) · Versão 2.7.2 · Base: 2.7.1 publicada (cf5fc4ec) · Branch: `enabler/GM-31-fila-sessao` · Plano APROVADO (review r3-delta, 2026-12-18) e medições M1 e M2 concluídas (`docs/aprendizados/gm31-medicoes/`).

**Goal:** o loop trata a própria fila a cada turno, sem mandar dúvida técnica ao dono, e abre cada sessão uma vez só.

**Architecture:** dois módulos novos em `gates/src/`. `fila.ts` é puro e deriva do diário os itens, o responsável e as tasks seguradas; `proximaAcao` o consulta, então `proxima`, Stop, mod e painel herdam a mesma regra. `vaga.ts` guarda reserva e posse na pasta de estado da máquina; guarda, cartão, CLI, Stop e ponte do mod perguntam a ele se a sessão pode trabalhar. Estado novo do loop entra como **tipo novo** de evento.

**Tech Stack:** TypeScript por `--experimental-strip-types`, `node --test` (Node ≥ 22.18), bash, Claude Code ≥ 2.1.351 para `--bg`. Nenhuma dependência nova.

**Spec:** `docs/superpowers/specs/2026-12-15-gm26-regencia-design.md`: REQ-FIL-1, REQ-SES-1, as sobras de REQ-TOK-1 e REQ-SOM-1, e de REQ-SEG-1 só os comandos novos. As emendas 1 a 6 já estão na spec (Sombra, 2026-12-18).

## Medições

Nenhuma está aberta. A medição M1 terminou em 2026-12-18 (Claude Code 2.1.352, Haiku, 10 sessões `--bg`):

| Pergunta | Resposta | O que fixa na T4 |
|---|---|---|
| `--strict-mcp-config` tira os conectores da conta em `--bg`? | Sim: 7 de 7 sessões e 4 de 4 subagents. `claude-in-chrome` e `easel` ficam em 7 de 7 | O texto promete só "sem os conectores da conta" |
| Que ordem de argumentos funciona com `--mcp-config`? | `--strict-mcp-config --mcp-config <arq> --settings <arq> "<instrução>"`, 2 de 2. Colado na instrução, falha 2 de 2 | argv fixo, com teste |
| A falha de abertura aparece no rc? | Não: sai rc 0 **e** um `id`. Só `state: failed` em `agents --json --all` mostra | A confirmação lê o estado, nunca o rc nem o `id` |
| O que mostra a sessão depois de `claude stop`? | Some de `agents --json`, 8 de 8; fica em `--all` com `id`, nome e `state: done`, sem `pid` nem `status` | Toda decisão sobre vaga e nome usa `--all`; viva = tem `pid` |
| `/clear` no terminal mantém `pid` e início? | Sim, 3 de 3; em `--bg`, 1 de 1 (F34). `--continue` e `--resume` mantêm `sessionId` e trocam o `pid`, 5 de 5 | Regra de identidade da T4 |

`state: done` não prova parada: a sessão ociosa viva também o tem.

### Medição M2 (2026-12-18, Claude Code 2.1.352, Haiku, 8 sessões `--bg`)

Relatório e roteiro: `docs/aprendizados/gm31-medicoes/m2/`.

| Pergunta | Resposta | O que fixa |
|---|---|---|
| A. Em `--bg`, hooks e Bash veem `CLAUDE_PID`, igual ao `pid` da lista? | Sim, 50 de 50 (`SessionStart` 12, `PreToolUse` 17, `Stop` 10, Bash 11) | O `pid` que a variável diz é o do ancestral `claude` mais próximo, que `processoDaSessao` usa |
| B. O filho de `$.process.run` do mod vê a variável? | `CLAUDE_PID` não, 0 de 24. A variável de `--settings` sim, 24 de 24. O ancestral `claude` mais próximo é a sessão em 24 de 24 | A ponte chama `podeTrabalhar(process.env)` como as outras camadas, e `processoDaSessao` cai no ancestral. Não medido: o valor herdado por um `claude` aberto dentro de outro; por isso vale o ancestral mais próximo, e a variável é só reserva. `$.process.hookEnv()` também serviria, mas cria uma pasta de dados do plugin; não é usado |
| C. Na retomada, o processo antigo já morreu quando o hook roda? | Sim, 4 de 4, com folga de 308 a 1599 ms | `identidade` sem espera. A garantia não foi medida: se o antigo ainda viver, a dona fica só em leitura até o próximo início, a saída já descrita na T4 |
| C. `claude stop` volta com o processo morto? | **Não**, 4 de 4: ele morre 0,5 a 0,8 s depois | `fechar` espera a morte do `pid` antes de liberar a vaga (T4) |
| D. Dá para abrir a sessão da dona viva em outro processo? | `--resume` no terminal recusa, 2 de 2. `--bg --resume` abre uma **cópia**, 2 de 2: outro processo, `sessionId` novo, `source: fork`. A dona segue viva com o mesmo `pid` | A cópia é `outra` pelo processo. Dois processos com o mesmo `sessionId` não surgiram; o caso fica na tabela como defesa |
| E. Depois de `stop` e `attach`, a variável de `--settings` e `bgIsolation: "none"` continuam? | Sim: `SessionStart` 4 de 4, demais em 2 de 2 sessões; edição na própria pasta 2 de 2, e recusada no controle sem a opção | O token continua na sessão retomada: ela não vira `sem_vaga` |

Não medido, com o tratamento: `claude -p --resume` e `--continue` com a dona viva (a regra é pelo processo, não depende disso) e o plugin ligado em `--bg` (item 6 do aceite).

## Regra de corte da vaga

Decisão da Sombra de 2026-12-18 (hash `87cf9575`): o desenho atual tem uma 3ª e última rodada de review. Se a medição M2 não fechar, ou se a r3 trouxer BLOCKER ou MAJOR novo na identidade ou na vaga, REQ-SES-1 sai da GM-31 e vira entrega própria, antes da GM-27.

| Sai | Fica |
|---|---|
| T4, T5 e T7 inteiras | T3, T6, T10 e T12 |
| Na T1, os eventos `vaga.*` e `vaga.ts`; na T2, `vaga` e `sessao` | O resto da T1; na T2, `decidido` e `fila` |
| As partes de vaga e cópia de T8, T9, T10, T11 e T13 | O resto delas, com as dependências refeitas: T8, T9 e T11 só da T6 |

O corte pede emenda na spec (seção 5, "Corte da GM-26", e seção 8, "Ordem") e review do que sobrou. MAJOR só na fila ou no mod se corrige aqui, sem acionar o corte.

## Global Constraints

- Caminhos relativos a `plugins/gabarito-mestre/gates/`; `../` é `plugins/gabarito-mestre/`. `docs/`, `.harness/`, `CHANGELOG.md` e `README.md` são da raiz do repo. Os comandos rodam de `gates/`.
- Números (c): `contexto.aviso_subagent` 250000 (config); 2 falhas da Sombra por item; 2 tentativas por vaga; 6 aberturas por hora na máquina; nome até 40 caracteres; espera da posse 60 s.
- **Volta:** valor novo nunca entra em tipo conhecido. Diário da 2.7.1 continua lido; `nota {tipo: duvida}` antiga fica com o dono e não segura task.
- O registro diz `orquestrador` ou `Sombra`, nunca `dono` (D14). Token, caminho de clone, conta e conteúdo de config de MCP **nunca** entram em evento, cartão, painel ou mensagem de erro.
- Comando novo que grava estado nasce negado a subagent: a T2 vem antes da T7, e a T6 só expõe `fila resolver` depois dela.
- **Sessão real nunca em teste.** Todo teste de vaga põe `test/fixtures/gm31/claude` em primeiro no `PATH` e `GABARITO_ESTADO_DIR` temporário; o helper aborta se o primeiro `claude` do `PATH` não for o falso.
- `dist/*` é build: mudou `src/X.ts`, `npm run build` e commite só o `dist/X.js` do seu escopo. `tipos.ts` não tem `dist`.
- `fila.ts` não importa nada de `node:`: o mod carrega `dist/loop.js` (`src/loop.ts:6`). O ciclo `loop.ts` ↔ `fila.ts` segue o que já existe com `emenda.ts`: só funções, nada avaliado na carga.
- **Mutações:** `test/mutacoes/gm31-t<n>.json`, já no escopo da task. Cada `de` é **linha literal obrigatória**, com 1 ocorrência; precisou mudar a linha, corrija o JSON no mesmo commit. Teste `.mjs` lê `dist`, então a mutação é em `dist`; teste `.ts` lê `src`. Mostre o teste que caiu, por asserção e não por erro de sintaxe ou de nome.
- **P15/P16/P19:** cada campo produzido tem asserção e cada cláusula negativa tem teste. Rode só os testes dos arquivos tocados, `node scripts/build.mjs --check` e `bash ../scripts/test/texto.test.sh`; a suíte inteira só no `integrar`. Antes de mudar texto, comando ou estado, `git grep` em `test/`, `../mod/test`, `../hooks/test` e `../scripts/test`; caso fora do escopo vira emenda, não contorno.
- Fixtures usam `PBI-7`, `GM-99` e `vaga-a`. Temporários em `.claude-tmp/gm31/`, nunca `/tmp`. Sem dump de ambiente e sem leitura de segredo.
- Commits `tipo(GM-31): …` com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`, `git add` por caminho, sem push.

## Review Focus

1. Pergunta feita, Agent da Sombra negado, `/clear`: o item volta a `resolver` em vez de ficar `aguardando` para sempre (B1; `sombra-negada-volta-depois-do-clear`, T3 e T8).
2. Task no teto com decisão da Sombra já registrada: `proxima` pede `liberar`, com o hash, e não a mesma pergunta (M10; `teto-ponta-a-ponta`, T8).
3. A dona compacta, para e volta por `attach`: continua dona. Outro processo com o mesmo `sessionId` e a dona viva: recusado em todas as camadas, com a dona trabalhando logo depois (`posse-matriz`, T4; `copia-com-a-mesma-sessao`, T5).
4. A vaga abriu, o hook não confirmou e as 2 tentativas acabaram: `fechar` e `recuperar` ainda a soltam (M6; `fechar-incerta`, `recuperar-incerta-sem-posse`, T4).
5. Cópia que só encerra o turno: nem o Stop nem o mod gravam `loop.parar` ou `task.reaberta` por ela (`copia-nao-grava-pelo-stop`, `copia-sem-loop-no-mod`, T5).
6. Dúvida na T3 com a T4 dependente: o loop espera a fila, não para por `nao_conseguiu` (`dependente-de-segurada-espera`, T3; `mod-dependente-de-segurada-nao-para`, T10).
7. A Sombra responde "não aprovar" uma emenda: o comando sai `rejeitar` (`etapa-executar-da-emenda`, T3; `emenda-rejeitada-ponta-a-ponta`, T8).
8. Regente fez `/clear` e o terminal fechou, com a vaga viva: outra sessão da mesma entrega a assume; com a regente viva, ou de outra entrega, não (`regente-morta-assume`, `regente-viva-nao-cede`, `sessao-estranha-nao-assume`, T4).
9. Subagent põe uma flag antes do subcomando: a guarda nega e o CLI recusa (`flag-antes-do-subcomando-nega`, T2; `subcomando-vem-primeiro`, T6 e T7).
10. Base alta repetida com dúvida técnica aberta: `proxima` pede a Sombra e o mod a deixa passar, mas não solta implementador (`mod-sombra-com-base-alta-repetida`, T10).

## Requisito → task → teste

| Critério da spec | Task | Teste |
|---|---|---|
| FIL-1: cada linha da tabela (responsável, afeta, fecha) | T3 | `fila-tabela-de-tipos` |
| FIL-1: `fora_da_regra` não fecha, vai ao dono e segura a task | T3, T8 | `fora-da-regra-vai-ao-dono`, `registrar-fora-da-regra-da-duvida` |
| FIL-1: `duvida.aberta` com `--categoria` e `--task`; sem categoria, aceita, avisa e fica com o dono | T1, T6 | `formas-gm31-aceita`, `anotar-sem-categoria-avisa-e-fica-com-o-dono`, `anotar-tecnica-exige-task` |
| FIL-1: segurar uma task não para o loop, nem com dependentes | T3, T10 | `dependente-de-segurada-espera`, `mod-dependente-de-segurada-nao-para` |
| FIL-1: a emenda fecha pelo julgamento que a Sombra deu | T3, T8 | `etapa-executar-da-emenda`, `emenda-exige-julgamento`, `emenda-rejeitada-ponta-a-ponta` |
| FIL-1: dúvida antiga, sem categoria, fica com o dono | T3, T6 | `nota-duvida-antiga-e-do-dono`, `resolver-recusa-dono-e-sombra` |
| FIL-1: `operacao.falhou` e `sombra.falhou` deixam rastro | T6, T8 | `operacao-falhou-no-integrar`, `operacao-falhou-no-abrir`, `repergunta-grava-falha` |
| FIL-1: ordem pouso, integrar, `resolver`, despacho | T3, T6 | `com-fila-ordem`, `pouso-antes-do-resolver`, `integrar-antes-do-resolver` |
| FIL-1: dúvida técnica na T3, T4 em `junto` | T6 | `proxima-resolver-com-junto` |
| FIL-1: visto em 2 `proxima` com turno entre eles tira as novas | T6, T9 | `sem-tratamento-suspende-novas`, `stop-anda-o-turno` |
| FIL-1: Sombra falha 2 vezes ⇒ dono e o bloqueio cai | T3, T8 | `sombra-falha-2-vai-ao-dono`, `terceira-pergunta-recusa` |
| FIL-1: Agent da Sombra acima do limite só sem pouso possível | T10 | `mod-sombra-sem-pouso-possivel`, `mod-sombra-com-base-alta-repetida`, `mod-sombra-com-pouso-possivel-nega` |
| FIL-1: Stop não repete bloqueio; fechar item é progresso | T9 | `stop-resolver-uma-vez`, `fechar-item-e-progresso` |
| FIL-1: `fila resolver` recusa item do dono e da Sombra | T6 | `resolver-recusa-dono-e-sombra` |
| FIL-1: item só sai do dono por ele ou por recategorização | T8 | `categoria-errada-recategoriza`, `recategorizada-ponta-a-ponta` |
| FIL-1: painel com as 2 contagens, opções, recomendação e idade | T11 | `painel-fila-contagens`, `painel-item-do-dono-com-idade` |
| FIL-1: lista do que fez pelo dono, com o comando de reverter | T6 | `fila-listar-revisao` |
| FIL-1: contexto acima do limite ⇒ pouso primeiro e o item volta | T6, T13 | `pouso-antes-do-resolver`, `fumaca-gm31-pouso-e-volta` |
| SES-1: `vaga registrar`; outra conta recusa | T4 | `registrar-valida-raiz`, `vaga-outra-conta-recusa` |
| SES-1: nome até 40, em uso ⇒ recusa; instrução fixa | T4 | `abrir-nome-41-recusa`, `abrir-nome-em-uso`, `abrir-argv-e-settings` |
| SES-1: reserva exclusiva; 3 pedidos juntos ⇒ 1 sessão | T4, T13 | `vaga-3-pedidos-1-sessao`, `fumaca-gm31-tres-pedidos` |
| SES-1: settings próprio, modo do projeto, nunca ignora permissão | T4 | `abrir-argv-e-settings`, `abrir-recusa-bypass` |
| SES-1: só os conectores da vaga (F43) | T4 | `abrir-sem-mcp-por-padrao`, `abrir-com-mcp-da-vaga` |
| SES-1: posse exclusiva; `/clear`, parada, `attach`, compactação | T4, T5 | `posse-matriz`, `posse-renova-no-clear`, `posse-renova-no-attach`, `posse-compact-continua-dona` |
| SES-1: filho com o token é recusado | T5 | `filho-com-token-recusado` |
| SES-1: cópia não edita, não despacha, não grava | T5, T7, T8, T11 | `copia-so-le`, `copia-com-a-mesma-sessao`, `copia-nao-grava-pelo-stop`, `copia-sem-loop-no-mod`, `cli-nega-copia`, `sombra-nega-copia`, `medir-nega-copia` |
| SES-1: a regente para a cópia pelo `id` | T4 | `abrir-para-copias-pelo-id` |
| SES-1: incerta, 2 tentativas, 6 por hora, item na fila | T4, T7 | `abrir-prazo-vira-incerta`, `incerta-confere-antes-de-repetir`, `abrir-tetos`, `abrir-no-teto-vira-item` |
| SES-1: abertura que falha com rc 0 conta e não prende a vaga | T4 | `abrir-failed-conta-e-nao-prende` |
| SES-1: a autoridade da regente sobrevive a `/clear`, retomada e morte | T4, T5 | `regente-clear-e-reinicio`, `regente-morta-assume`, `regente-viva-nao-cede`, `sessao-estranha-nao-assume`, `cartao-renova-a-regente` |
| SES-1: pasta sem confiança | T4 | `abrir-pasta-sem-confianca` |
| SES-1: `recuperar` confere as duas provas; `fechar` só da regente | T4 | `recuperar-exige-as-duas-provas`, `fechar-so-da-regente`, `fechar-pela-regente-depois-do-clear`, `fechar-recusa-task-em-voo` |
| SOM-1: 2ª falha de `perguntar` vai ao dono e a oferta encerra | T3, T6 | `perguntar-falhou-2-vai-ao-dono`, `oferta-encerra-na-2a-falha` |
| SOM-1: descrição e aceite da task no brief | T8 | `brief-com-descricao-e-aceite`, `plano-descricao-e-aceite` |
| TOK-1: implementador acima de 250 mil avisa e mede | T12, T6 | `pico-acima-grava-evento`, `proxima-avisa-task-grande` |
| SEG-1 (parte): comando novo negado a subagent | T2, T6, T7 | `comandos-novos-negados-a-subagent`, `flag-antes-do-subcomando-nega`, `subcomando-vem-primeiro` |
| P9: a mesma regra em `proxima`, Stop, mod, painel e guarda | T13 | `camadas-concordam-na-fila`, `camadas-concordam-na-copia`, `camadas-concordam-na-base-alta`, `camadas-concordam-no-subcomando` |
| Volta: o estado não depende dos tipos novos | T13 | `diario-novo-estado-igual` |

## Grafo

| Onda | Tasks (deps) |
|---|---|
| 0 | T1 (—), T2 (—) |
| 1 | T3 (T1), T4 (T1), T12 (T1) |
| 2 | T5 (T2, T4), T6 (T2, T3), T10 (T3) |
| 3 | T7 (T4, T6), T8 (T4, T6), T9 (T5, T6), T11 (T4, T6) |
| 4 | T13 (todas) |

T2, T4, T5 e T7 são segurança: review com ataque.

---

### Task 1: Contratos: eventos, config e módulos

**Files:** `src/tipos.ts`, `src/formas.ts`, `src/origem.ts`, `src/limite-contexto.ts`, `src/pouso.ts:188`, `src/fila.ts` e `src/vaga.ts` (novos, só tipos e constantes) e `dist/` deles, `scripts/build.mjs:27` (`MODULOS` += `fila`, `vaga`), `../skills/gabarito-loop/SKILL.md`, `../skills/gabarito-loop/fila-e-vaga.md` (novo), `../reference/adocao.md`; testes `skills-shell`, `skill-loop-gm15` e `harness-doctor-loop` (os 2 últimos só conferem), `formas`, `origem`, `limite-contexto`, `pouso`, e `perguntas` e `painel-lng` (só conferem).

**Interfaces (Produces):**

| Evento | `dados` (forma fechada) | `origemDe` |
|---|---|---|
| `duvida.aberta` | `{texto ≤160, categoria, opcoes (regra da nota), task?}`; `tecnica` exige `task` | orquestrador |
| `duvida.recategorizada` | `{duvida, pergunta_hash, categoria: 'tecnica'}` | Sombra |
| `fila.consultada` | `{item, pergunta_hash}`, 1 por pergunta feita | `null` |
| `fila.resolvida` | `{item, resultado ≤500}` | orquestrador |
| `operacao.falhou` | `{comando ≤200, motivo ≤500, task?}` | automático |
| `sombra.falhou` | `{pergunta_hash, motivo ≤500}` | automático |
| `subagent.contexto` | `{papel, pico, limite, task?}`, inteiros ≥ 1 | automático |
| `vaga.registrada`, `vaga.recuperada`, `vaga.assumida` | `{apelido}` | orquestrador |
| `vaga.aberta` | `{apelido, entrega, nome ≤40, id, tentativa: 1 ou 2}` | orquestrador |
| `vaga.fechada` | `{apelido, id: texto ou null}` | orquestrador |

- `formas.ts` exporta `CATEGORIAS = ['tecnica','regra_negocio','custo','credencial','producao','apagar_dado','fora_da_regra','teto_esgotado','comando_falhou']`, `ITEM_RE = /^[A-Za-z0-9._-]{1,128}:[1-9]\d{0,14}$/`, `APELIDO_RE = /^[a-z0-9][a-z0-9-]{0,31}$/` e `SOMBRA_TIPO_RE` (hoje copiada em `guarda.ts:573` e `mod/gabarito.mjs:70`). Os textos novos recusam também U+0080 a U+009F, U+2028 e U+2029. O mesmo vale para `conversa.decidida`, mas só em `formaNaGravacao`: evento já gravado continua lido.
- `decisao.sombra` ganha 2 campos opcionais: `julgamento: 'aprovar'|'rejeitar'` (`JULGAMENTOS`, exportada) e `categoria_errada: boolean`. A 2.7.1 lê o evento com os campos e os ignora (conferido: a regra `decisaoSombra`, `formas.ts:189-225`, não recusa chave extra). Não é valor novo em campo conhecido.
- `tipos.ts`: `AcaoLoop` ganha `{tipo: 'resolver'; itens: ItemFila[]; junto: AcaoLoop | null}`; `TaskPlano` ganha `descricao?: string` e `aceite?: string[]`; `EstadoPainel` ganha `fila?: {orquestrador: number; dono: number}`.
- `fila.ts`: `type ItemFila = {id; tipo: 'duvida'|'emenda'|'teto'|'operacao'|'mensagem'; responsavel: 'orquestrador'|'sombra'|'dono'; tasks: string[]; texto; fecha; desde (ts); aguardando: boolean; etapa: 'perguntar'|'registrar'|'executar'|'tratar'|'responder'; comando: string|null; alternativas?: string[]; resposta?; hash?; opcoes?; motivo?; liberacao?}`.
- `vaga.ts`: `dirDeEstado(env): string` = `GABARITO_ESTADO_DIR`, senão `$XDG_STATE_HOME/gabarito-mestre/vagas`, senão `$HOME/.local/state/gabarito-mestre/vagas`.
- `limite-contexto.ts`: `ConfigContexto` ganha `aviso_subagent`.
- `SEM_PROGRESSO` (`pouso.ts:188`) ganha os tipos novos, menos `fila.resolvida` e `duvida.recategorizada`.

- **Skill e `adocao.md` vêm junto (MAJOR da r3):** `skill-ensina-toda-acao-do-proxima` exige um item no Ciclo por ação de `AcaoLoop`, e `adocao-tabela-contexto-bate-com-o-padrao` exige as chaves exatas de `CONTEXTO_PADRAO`. Troca já provada em cópia: 80 linhas e 20.906 bytes, com os testes da skill e `texto.test.sh` verdes.
  - Entra antes de `integrar`: ``   - `resolver` (`itens[]`, `junto`): trate cada item pelo `comando` dele e, no mesmo turno, siga `junto`. Este caso e `sombra_recusou`: `fila-e-vaga.md`, na pasta desta skill.``
  - Sai, e vai inteira para `fila-e-vaga.md`, a frase de `parar{motivo}` que começa em "`sombra_recusou`: a Sombra já recusou" e termina em "a task é do dono."; sai também a linha em branco antes do 1º bloco de comando.
  - `adocao.md` ganha a linha `contexto.aviso_subagent`, 250000. O teste passa a esperar 5 chaves: todas na `adocao.md`, e na seção `[2.7.1]` do CHANGELOG só as 4 antigas. A seção publicada não muda; a T13 confere a nova na `[2.7.2]`.

- [ ] **Step 1 (vermelho):** `formas-gm31-aceita` e `formas-gm31-recusa` (por tipo: campo ausente, extra e fora do limite; categoria fora da lista; `tecnica` sem `task`), `decisao-com-julgamento` (os 2 valores, ausente aceito, outro recusado; o mesmo para `categoria_errada`), `decidida-recusa-quebra-unicode-so-na-gravacao`, `origem-gm31` (a tabela `esperado` de `origem.test.ts`), `config-aviso-subagent`, `contexto-padrao-congelado` (`Object.isFrozen`), `config-inteira-avisa` (a config inteira no lugar de `contexto` avisa), `marca-de-progresso-ignora-gm31`, `dir-de-estado`.
- [ ] **Step 2:** `node --experimental-strip-types --test test/formas.test.ts test/origem.test.ts test/limite-contexto.test.ts test/pouso.test.ts`. Esperado: falha nos nomes acima e em `tipos-evento-cobre-a-uniao` (`formas.test.ts:745`) até as duas listas casarem.
- [ ] **Step 3:** implemente; `npm run build`; repita com `test/perguntas.test.ts test/painel-lng.test.ts test/skills-shell.test.mjs test/skill-loop-gm15.test.mjs test/harness-doctor-loop.test.mjs`. Esperado: `fail 0`. Mutações T1a a T1e.
- [ ] **Step 4: Commit** `feat(GM-31): contratos da fila, da vaga e do pico de subagent`.

### Task 2: Guarda: comandos novos negados a subagent

**Files:** `src/guarda.ts:586-612` e `dist`, `test/guarda-sombra.test.mjs:403-530`.

**Interfaces (Produces):** `comandoDeEstado(comando)` mantém assinatura e posição: ao lado de `negaEntrega`, **antes** de `classificavel` (`guarda.ts:703`), para toda ferramenta com `command` em texto. `normalizarComando(comando)` passa a ser a única normalização das duas regras.

```ts
const COMANDO_DE_ESTADO_RE = /(?<![\w-])loop\.mjs\s+(?:decidido(?![\w-])|(?:fila|vaga|sessao)(?![\w.-])(?!\s+listar(?![\w-])))/;
```

A regra nega a família e libera só a leitura. Listar os subcomandos negados não basta: `lerArgs` (`loop.mjs:240-262`) aceita flag antes de posicional, e `loop.mjs sessao --assunto x abrir vaga-a` escaparia. Subcomando novo já nasce negado.

`normalizarComando`: tira a continuação `\` + quebra de linha, o `$` antes de aspas, aspas, barra invertida e crase; baixa a caixa. Acima de `TETO_COMANDO` vale a presença de `loop.mjs` mais uma das palavras `decidido`, `fila`, `vaga` ou `sessao` como palavra inteira. `--sessao` de `proxima` não casa: a regra exige `sessao` logo depois de `loop.mjs`. Leitura (`fila listar`, `vaga listar`, `proxima`) segue o veredito de hoje.

- [ ] **Step 1 (vermelho):** `comandos-novos-negados-a-subagent` (por `dist/guarda.js` real; cada comando × `Bash` e `Monitor`, caminho absoluto, `cd x && node …`, aspas no nome, caixa, 2 espaços), `flag-antes-do-subcomando-nega` (`fila --resultado x resolver`, `vaga --raiz /x registrar`, `sessao --entrega GM-99 --assunto x abrir`, `fila --entrega GM-99 listar`), `comandos-novos-do-orquestrador-seguem`, `leitura-da-fila-e-da-vaga-segue`, `proxima-com-sessao-nao-casa`, `comando-partido-em-linhas-nega` (`fi\` + quebra + `la resolver`, `$'sessao'`), `vizinho-de-nome-segue` (`fumaca-loop.mjs decidido`, `loop.mjs decidido-x`, `git add gates/scripts/loop.mjs fila.ts`), `entrega-e-estado-mesma-normalizacao`.
- [ ] **Step 2:** implemente; `npm run build`; `node --test test/guarda-sombra.test.mjs`. Mudam de asserção, citando a linha do backlog, o caso de vizinho que hoje é negado e `decidido-teto-conservador` (`guarda-sombra.test.mjs:497`: acima do teto, `decididox` deixa de casar como palavra inteira). Limite que segue, declarado no comentário: algo entre `loop.mjs` e o subcomando, como um redirecionamento, não casa. Esperado: `fail 0`. Mutações T2a a T2e.
- [ ] **Step 3: Commit** `feat(GM-31): nega fila, vaga e sessão a subagent`.

### Task 3: Fila no núcleo

**Files:** `src/fila.ts`, `src/loop.ts:323-328,388-513,680-729`, `src/perguntas.ts:31,105-139`, `src/depende.ts:363-382` e `dist`; testes `fila` (novo), `loop`, `perguntas`, `depende`.

**Interfaces (Produces), em `fila.ts`:**
- `type ContextoDaFila = {liberaTeto: boolean; julgaEmendas: boolean; vivos: number; sessao: string|null; hashDoTeto?: (task: string) => string|null}`
- `filaDe(plano, eventos, ctx): ItemFila[]`, mais antigo primeiro; diário que não ordena ⇒ `[]`.
- `duvidasDoDono(eventos): ItemFila[]`, sem config.
- `seguradas(eventos): {porDuvida: Set<string>; porOperacao: Set<string>}`, só pelo diário.
- `falhasDaSombra(eventos, item: string): number`, `FALHAS_DA_SOMBRA_MAX = 2`.
- `deveGravarFalha(eventos, item, hash): boolean`: há `fila.consultada` do item sem decisão nem `sombra.falhou` depois dela.
- `comFila(base: AcaoLoop, fila: ItemFila[], suspender: boolean): AcaoLoop`.
- `perguntaDaDuvida({id, texto, recategorizada: string|null}, categoria: boolean): string` (abaixo).
- `linhasDeProgresso(eventos): number` = `TIPOS_DE_PROGRESSO` + `fila.resolvida` + `duvida.recategorizada` + a `decisao.sombra` ou `dono.resposta` que fecha uma `duvida.aberta`. `loop.ts` a reexporta para o mod. **`TIPOS_DE_PROGRESSO` não muda**: `loop.test.ts:1974` e `stop-loop.test.mjs:863` fixam a lista.

| Tipo | `id` | Responsável | Sai quando |
|---|---|---|---|
| `duvida` técnica | do evento | Sombra; dono se a decisão vigente é `fora_da_regra` ou com 2 falhas | decisão ligada, sem `fora_da_regra`, ou `dono.resposta` |
| `duvida` de outra categoria, ou `nota {tipo: duvida}` | do evento | Dono; Sombra depois de `duvida.recategorizada` | `dono.resposta`, ou a decisão ligada posterior à recategorização |
| `emenda` | `emendas:<seq>` | Sombra com `julgaEmendas`; senão, `fora_da_regra` ou 2 falhas ⇒ dono | julgamento |
| `teto` | do último veredito da task | `sombraDecideOTeto` ⇒ Sombra; senão dono | sai de `no_teto` |
| `operacao` | da 1ª falha aberta do par comando e task | Orquestrador; `sombra perguntar` com 2 falhas ⇒ dono, motivo `comando_falhou` | `fila.resolvida`, `dono.resposta`, ou, depois da falha, o evento da mesma task que prova que aquela operação deu certo ou deixou de valer: em `integrar`, `task.integrada` ou o que tira a task de `aprovada` (reentrega, REPROVADO, reabertura, `task.fora`); em `abrir`, `task.iniciada` ou `task.fora`. Outro evento da task não fecha; em `sessao abrir <apelido>`, `vaga.aberta` dela; em `sombra perguntar`, `sombra.consulta` da mesma task depois da falha |
| `mensagem` | da pendência `dono` | Orquestrador; fora de `resolver` | `pendenciasAprendizado`, como hoje |

`operacao.falhou` com comando `sombra perguntar <item>` conta como falha **daquele item** e não abre outro.

**Etapa e comando (M10):**

| Situação do item da Sombra | `etapa` | `comando` |
|---|---|---|
| Consulta sem decisão nem falha, na mesma conversa, 0 vivos | `registrar`, com `hash` | `sombra.mjs registrar <hash> <resposta.json>`; `alternativas` traz o `perguntar`, para quando não houve resposta |
| Sem consulta, ou consulta de conversa anterior | `perguntar` | dúvida: `sombra.mjs perguntar --duvida <id>` · teto: `sombra.mjs perguntar --task <T> --libera-teto` · emenda: `sombra.mjs perguntar --req <REQ> --proposta <seq> --pergunta "Julgar a emenda <seq>: aprovar ou rejeitar?"` (ou `--task`) |
| Teto com decisão `libera: true` posterior ao último veredito | `executar`, com `hash` | `loop.mjs liberar <T> --origem sombra --hash <hash>`. Se `hashDoTeto` devolve outro valor, o insumo mudou: volta a `perguntar` |
| Emenda com decisão ligada que traz `julgamento` | `executar`, com `hash` | `loop.mjs emenda julgar <seq> <julgamento>`: o valor do campo, nunca lido do texto |
| Emenda com decisão antiga, sem `julgamento` | `executar`, com `hash` e `resposta` | `null`; `alternativas` traz os 2 comandos, sem escolher |

**Perguntas com hash próprio (M3).** O hash sai de âncora, versão e texto (`sombra.mjs:409`), e hash com decisão volta do cache sem `prompt` (`:423`). Por isso o texto muda:

| Pergunta | Texto |
|---|---|
| Dúvida | o da dúvida |
| `--categoria-errada` | `<texto> [categoria da dúvida <id>]` |
| Dúvida depois de recategorizada | `<texto> [recategorizada em <sessao>:<seq>]` |

Decisão com `categoria_errada` nunca fecha o item. Depois da recategorização, só contam consultas, decisões e falhas posteriores a ela.

**`aguardando` (B1):** vale só com agente vivo **e** na mesma conversa. Consulta que ficou para trás volta a `registrar` ou `perguntar`; nunca some nem espera sem fim. Limite declarado: `vivos` não diz o papel, então a Sombra morta com um implementador vivo só volta quando ele termina ou a conversa pousa.

```ts
const depoisDoInicio = ctx.sessao !== null && inicioDaSessao(evs, ctx.sessao) > posDaConsulta;
const aguardando = ctx.vivos > 0 && !depoisDoInicio;
```

**`comFila`, na ordem:**
1. `base` em `pousar`, `integrar` ou `aprender`; `esperar` por pausa, pouso ou `agentes vivos antes do pouso`; `parar` por `diario_invalido`, `teto_tokens`, `ci_vermelho`, `janela_ausente`, `sem_pouso` ou `bloqueio_guarda` ⇒ `base`.
2. Nenhum item de orquestrador ou Sombra, fora `mensagem` ⇒ `base`.
3. Todos `aguardando` ⇒ `base`; se ela é `concluir`, `parar` ou `esperar` por `fila` ou `emenda`, `{esperar, motivo: 'sombra'}`.
4. Senão `resolver` com os itens não `aguardando`. `junto` = a base se ela é `despachar` (sem `implementador` quando `suspender`; vazia ⇒ `null`), `retomar` ou `parar contexto_base_alto`; nas demais, `null`.

**Núcleo, sem sinal novo:** `proximaAcao` calcula `seguradas(ord.eventos)` e todas as camadas herdam. Task segurada não ganha revisor, correção, integração nem despacho; em voo, termina; integrada não segura nada. Na cláusula (9), `parada(id)` é a task não integrada segurada ou congelada, e quem depende dela também espera:

```ts
const espera = (id: string): boolean => parada(id) || ancestrais(plano, id).some(parada);
```

Tudo que falta em `espera` ⇒ `{esperar, motivo: 'fila'}` se alguma está segurada, senão a espera de emenda de hoje; nunca `nao_conseguiu`. Isso fecha também um furo da 2.7.1: emenda só por REQ na T3, com a T4 dependente, já devolve `parar nao_conseguiu T4` (conferido em sonda; com a linha acima, `esperar emenda`, e `loop.test.ts` não muda de resultado). Task com dependente parada e outra livre ao lado continua despachando a livre. `podeIntegrar` recusa a segurada por **dúvida**, não por operação: repetir `integrar` é tratamento. `freioDaLiberacao` ganha o freio `sombra_falhou`, então `sombraDecideOTeto`, lote, painel, Stop e mod passam o teto ao dono juntos e a oferta encerra. `loteDoDono` inclui a emenda que passou ao dono, com `julgaEmendas` ligada.

**Perguntas:** `Pergunta` ganha `desde?: string` e `motivo?: string`. `perguntasAbertas` abre com gatilho `d` cada item de `duvidasDoDono`; a operação do dono tem as opções `tentar de novo` e `seguir sem a Sombra`. A dúvida técnica com a Sombra não aparece.

- [ ] **Step 1 (vermelho):** `fila-tabela-de-tipos` (cada linha, com `tasks`, `fecha`, `desde` e `comando`), `fora-da-regra-vai-ao-dono`, `sombra-falha-2-vai-ao-dono` (dúvida, emenda e teto; a suspensão cai e a task segue segurada), `perguntar-falhou-2-vai-ao-dono`, `nota-duvida-antiga-e-do-dono`, `etapa-executar-do-teto` (com e sem `hashDoTeto` igual; decisão anterior ao último veredito não conta), `etapa-executar-da-emenda` (`rejeitar` com resposta que contém a palavra "aprovar"; `aprovar`; sem o campo, 2 alternativas e `comando: null`), `perguntas-da-duvida-tem-hash-proprio` (as 3), `etapa-registrar-antes-de-reperguntar`, `decisao-de-categoria-nao-fecha`, `recategorizada-ignora-o-que-veio-antes`, `dependente-de-segurada-espera` (direto e transitivo, por dúvida e por operação do `integrar`), `dependente-de-emenda-por-req-espera`, `operacao-da-sombra-fecha-com-consulta`, `aguardando-so-com-vivo-e-na-mesma-conversa`, `sombra-negada-volta-depois-do-clear`, `so-aguardando-espera`, `com-fila-ordem` (cada tipo e motivo de `base`), `retomar-vai-em-junto`, `segurada-nao-despacha` (T3 fora, T4 sai), `segurada-em-voo-termina`, `so-seguradas-espera-fila`, `pode-integrar-com-operacao-e-nao-com-duvida`, `operacao-fecha-com-evento-da-task` (cada par da tabela; um APROVADO depois do `integrar` falhado e uma `task.iniciada` de revisor não fecham o `integrar`), `freio-sombra-falhou`, `lote-traz-emenda-da-2a-falha`, `perguntas-duvida-do-dono`, `linhas-de-progresso-conta-fechamento`, `fila-sem-node` (o fecho de `dist/loop.js` segue sem `node:`).
- [ ] **Step 2:** implemente. Linhas literais: `if (dec.fora_da_regra === true) return 'dono';`, `if (VENCE_A_FILA(base)) return base;` e, em `proximaAcao`, `const livre = (id: string): boolean => !congeladas.has(id) && !presas.has(id);`.
- [ ] **Step 3:** build; `node --experimental-strip-types --test test/fila.test.ts test/loop.test.ts test/perguntas.test.ts test/depende.test.ts`; `(cd .. && bash scripts/test/mod-test.sh)`. Esperado: `fail 0`, rc 0. Mutações T3a a T3k.
- [ ] **Step 4: Commit** `feat(GM-31): fila do orquestrador no núcleo`.

### Task 4: Vaga: reserva, abertura e posse

**Files:** `src/vaga.ts` e `dist`, `scripts/loop-vaga.mjs` (novo, sem entrypoint), `test/vaga.test.mjs` (novo), `test/fixtures/gm31/claude` (executável falso: `--bg`, `agents --json [--all]`, `stop`; registra o argv; modos por arquivo: normal, não confiada, sem hook, duplicada, `failed` com rc 0 e `id`; depois de `stop`, a entrada some sem `--all` e fica nele sem `pid` nem `status`; recusa instrução logo depois de `--mcp-config <arq>`), `scripts/gate-task.mjs:114`, testes `gate-task`, `_loop-cli-helpers`, `_adaptador-helpers` e `../hooks/test/guarda-corpus-e2e.test.mjs:54,114`.

**Interfaces (Produces):**
- `vaga.ts`: `TENTATIVAS_MAX = 2`, `ABERTURAS_POR_HORA = 6`; `criarExclusivo(destino, dados): boolean` (temporário + `linkSync`, `false` se existe); `identidade(registro, atual): 'mesma'|'retomada'|'outra'`; `processoDaSessao(env): {pid, inicio} | null`; `situacaoDaVaga({env, sessao}): 'sem_vaga'|'dona'|'retomada'|'copia'|'sem_posse'|'ilegivel'`; `podeTrabalhar(env): boolean`; `mudarReserva(apelido, env, fn)`; `renovarRegente({env, sessao, pid})`; `semVaga(env)` (cópia sem `GABARITO_VAGA` e `GABARITO_VAGA_TOKEN`); `lerPosse(env): Posse | null | 'ilegivel'`; `tomarOuRenovarPosse({env, sessao, origem, pid}): {posse: 'minha'|'recusada'|'sem_vaga'; motivo?}`; `inicioDoProcesso(pid): string|null` (`ps -o lstart=`, com `LC_ALL=C` e `TZ=UTC`: sem isso o texto muda com idioma e fuso, e a dona seria recusada); `estadoDaVaga(apelido, agentes)`.
- `loop-vaga.mjs`: `vaga(deps, pos, flags)`, `sessao(deps, pos, flags)` e `exigirPosse(env, Falha)`, com `deps = {c, gravar, lerDiarioEstrito, Falha, rodar, agora, env}`. `exigirPosse` lança a `Falha` **de quem chama** com `sessao_sem_posse`, sem citar token nem caminho: cada script só converte a própria classe.
- Comandos: `vaga registrar <apelido> --raiz <c> [--recursos a,b] [--mcp <arquivo>]` · `vaga listar` · `sessao abrir <apelido> --entrega <ID> --assunto <t>` · `sessao recuperar <apelido>` · `sessao fechar <apelido>` · `sessao assumir <apelido>`. A regente é a sessão do **ambiente** (`CLAUDE_CODE_SESSION_ID`); sem ela, `sessao_ausente`. `vaga` e `sessao` recusam `--sessao` (rc 2): com a regente morta, a flag faria `fechar` pular as condições de `assumir`.

| Arquivo em `dirDeEstado` | Conteúdo | Modo |
|---|---|---|
| `<apelido>.json` | `{apelido, raiz (realpath), conta, recursos, mcp: caminho ou null, em}` | 0600 |
| `<apelido>.reserva.<n>.json` | `{livre: true}` ou `{token, nome, entrega, regente: {sessao, pid, inicio, entrega, repo}, em, prazo, tentativas, ids: []}` | 0600 |
| `<apelido>.settings.json` | `{env: {GABARITO_VAGA, GABARITO_VAGA_TOKEN}, worktree: {bgIsolation: 'none'}}` | 0400 |
| `<apelido>.posse.<sha12 do token>.json` | `{token, id, sessao, pid, inicio}`; `id` = 8 primeiros do `session_id` do `startup`; renovada por `renameSync` | 0600 |
| `aberturas.jsonl` | `{em, id}` por abertura, gravada e relida antes do `--bg`; `{desfaz: id}` quando passa do teto | 0600 |

**Toda mudança da reserva cria a geração seguinte** (`n + 1`) por `criarExclusivo`; a vigente é a de maior `n`, e liberar é gravar `{livre: true}`. Assim, 2 pedidos sobre a mesma vaga `incerta`, ou 2 sessões assumindo juntas, têm 1 vencedor, sem trava para sobrar. Posse de token que não é o vigente não vale.

Só `mudarReserva` cria geração: lê a vigente, aplica `fn` (que confere de novo as condições), cria a seguinte e confirma que a sua é a maior. Perdeu ⇒ relê e repete, até 5 vezes. Assim `renovarRegente` no meio da espera do `abrir` não apaga os `ids`, nem o contrário. Saem só gerações com mais de 24 h e mais de 5 atrás da vigente.

**Identidade: a dona é um processo, não uma conversa.** Esta tabela é a única definição; todo o código a lê por `identidade` e `situacaoDaVaga`.

| Dado | O que prova | Uso |
|---|---|---|
| `pid` + início do processo | Que é **aquele** `claude`. Fica em `/clear` e compactação, muda em retomada | Decide se pode trabalhar, em toda camada |
| `sessionId` | Que é a mesma conversa. Fica em retomada, muda em `/clear`. Duas sessões podem ter o mesmo | Só o hook de início o usa, para reconhecer a retomada da dona morta |
| `id` curto | O endereço no Claude. Só existe em `--bg` | Só para `claude stop` e para achar a sessão na lista. Nunca prova identidade |

```ts
const mesmoProcesso = atual.pid === registro.pid && atual.inicio === registro.inicio;
if (mesmoProcesso) return 'mesma';
return atual.sessao === registro.sessao && processoMorto(registro) ? 'retomada' : 'outra';
```

Processo que não dá para ler conta como vivo. O que cada camada enxerga:

| Camada | Processo | `sessionId` | Função |
|---|---|---|---|
| Hook de início (cartão) | `GABARITO_PID_RAIZ` | stdin | `tomarOuRenovarPosse`, `renovarRegente`: as únicas que gravam identidade |
| Guarda, Stop | `processoDaSessao` | não usa | `podeTrabalhar` |
| CLI, Sombra, script de entrega | `processoDaSessao` | não usa | `exigirPosse` ⇒ `podeTrabalhar` |
| Mod (ponte) e `painel.mjs medir` | `processoDaSessao` (o filho não vê `CLAUDE_PID`, M2-B) | não usa | `podeTrabalhar` |

`processoDaSessao` é sempre o ancestral **mais próximo** cujo `comm` (só o nome do arquivo) começa com `claude` ou contém `N.N.N`, o padrão da sonda M2. `CLAUDE_PID` só vale quando nenhum ancestral tem esse nome, e ainda assim só se for um ancestral: num `claude -p` aberto pelo Bash da dona, a dona também é ancestral, e aceitar a variável herdada faria o filho passar por ela. Processo com outro nome, como `node`, e sem a variável dá `null`; e um filho que apareça como `node` abaixo de uma dona de nome reconhecido passaria por ela, o que exige duas instalações diferentes na mesma árvore. Os dois são limites declarados; sem nenhum, `null`, e com token a sessão não trabalha. `podeTrabalhar` é `true` só em `sem_vaga` (sem token, sem tocar o disco) e em `dona`. Não há marca por sessão: dona e cópia podem ter o mesmo `sessionId`, então marcar uma travaria a outra.

| Caso | `sessionId` | Processo | `identidade` | Hook de início | Demais camadas |
|---|---|---|---|---|---|
| Início, sem posse | novo | novo | — | `startup` cria a posse, exclusiva; quem perde é `copia` | `dona`; antes do hook, `sem_posse` |
| `/clear` | muda | fica | `mesma` | renova a `sessao` | `dona`, mesmo se o hook falhar |
| Compactação | fica | fica | `mesma` | nada muda | `dona` |
| Outra conversa no mesmo processo | muda | fica | `mesma` | renova a `sessao` | `dona` |
| `stop` + `attach` | fica | muda, o antigo morreu | `retomada` | renova `pid` e início | `dona` depois do hook |
| `--resume` com a dona morta | fica | muda, o antigo morreu | `retomada` | renova `pid` e início | `dona` depois do hook |
| `--resume` com a dona viva | fica | outro | `outra` | `copia`: não grava | `copia`; a dona segue `dona` |
| `--bg --resume` com a dona viva (`source: fork`) | outro | outro | `outra` | não roda: o `matcher` do hook não tem `fork` | `copia`; a dona segue `dona` |
| `claude -p` filho, ou cópia com o token | outro | outro | `outra` | `copia`: não grava | `copia` |
| Regente: `/clear`, `--continue` | como acima | como acima | `mesma` ou `retomada` | `renovarRegente` atualiza a reserva | `fechar` aceita as duas |
| Regente morta, sessão nova | outro | outro | `outra` | nada | só `sessao assumir` |
| Token que não é o vigente, arquivo ilegível ou link | — | — | — | recusa | `ilegivel` |

Se o hook de uma retomada falhar, a dona fica só em leitura até o próximo início ou até a regente fechar: erra para o lado seguro.

**Regente (M4).** Em `abrir`, o `pid` vem de `processoDaSessao` (a variável, que aponta o mesmo processo, foi igual ao de `agents --json` em 62 de 62 leituras, em terminal e `-p`), ou da entrada dela em `agents --json --all`; sem nenhum, `regente_sem_processo`. A cada início de sessão, `renovarRegente` procura reservas cuja regente é `mesma` ou `retomada` e grava a `sessao` e o `pid` novos. Com isso `/clear` seguido de `--continue` ainda é a mesma regente.

`sessao assumir` cobre a regente que morreu sem sucessora. Exige **tudo** isto, senão recusa e nada muda:

| Condição | Recusa |
|---|---|
| Regente morta: `ps` rodou e não há o `pid`, ou o início é outro; **e** a `sessao` dela não aparece com `pid` em `agents --json --all` | `regente_viva` |
| Mesma conta, mesmo repositório e mesma entrega de branch da regente gravada | `outra_origem`; a mensagem diz a entrega gravada e manda repetir na branch dela |
| Quem pede não roda dentro de uma vaga (sem `GABARITO_VAGA_TOKEN`) | `sessao_de_vaga` |

Sucesso grava `vaga.assumida` no diário da entrega, que `fila listar` mostra na revisão. Subagent é negado (T2). Nada assume sozinho: nem o hook, nem `fechar`.

**Abrir, na ordem:** formas e nome `<entrega> <assunto>` → conta igual (`dirConfigClaude`) → `permissions.defaultMode` de `.claude/settings.json`, `.claude/settings.local.json` e do `settings.json` do usuário (`bypassPermissions` ou arquivo ilegível recusa) → `claude agents --json --all` legível e nome livre → teto por hora → reserva exclusiva → settings → `claude --bg` com `cwd` na raiz e sem `--permission-mode` → lê o **estado** → para pelo `id` toda outra sessão viva com o mesmo nome e `cwd`.

- **Uma só consulta:** `listarSessoes` roda `['agents', '--json', '--all']` e é a única leitura do módulo. Viva = tem `pid`. Nome em uso = qualquer entrada, viva ou parada, menos as de `ids` desta reserva. Uma sessão fechada continua na lista, então reabrir com o mesmo nome recusa e a mensagem pede outro assunto.
- **Confirmação:** nem rc 0 nem o `id` impresso provam abertura. O CLI procura o nome e o `cwd` na lista, guarda o `id` em `ids` e espera a posse até 60 s.
- **`state: failed`** ⇒ `abertura_falhou` na hora, sem esperar o prazo: conta 1 tentativa, e a vaga aceita a 2ª logo. Esgotadas as 2, `recuperar` a solta.
- Sem entrada e sem posse até o prazo ⇒ `incerta`.

argv (M8; ordem medida na M1, com a instrução nunca logo depois de `--mcp-config`):

```js
const argv = ['--bg', '--name', nome, '--strict-mcp-config', ...(reg.mcp === null ? [] : ['--mcp-config', reg.mcp]), '--settings', arquivoSettings, INSTRUCAO(entrega)];
```

Instrução fixa: `Rode o loop da entrega <ID> com a skill gabarito-loop: consulte loop.mjs proxima e siga a ação. Plano: .harness/entregas/<ID>/plano.json.`

**Soltar a vaga (M6):**

| Comando | Com posse | Sem posse |
|---|---|---|
| `fechar` | `id` da posse, viva ou parada | `ids` da reserva; sem eles, a única sessão com o nome e o `cwd` da vaga; nenhuma ⇒ recusa e indica `recuperar` |
| `recuperar` | `id` fora de `agents --json --all` **e** `pid` morto | nenhuma entrada viva com aquele `id` ou nome, **e** prazo vencido ou todas `failed` |

Sessão parada e listada continua dona: quem a solta é `fechar`, pela regente ou por quem assumiu. `fechar` recusa quando `identidade(reserva.regente, atual)` é `outra`; regente morta ⇒ a recusa indica `assumir`. Recusa com task em voo no diário da vaga; se a sessão está parada, a mensagem traz o `claude attach <id>` para terminar a task; roda `claude stop <id>` se a sessão está viva, espera o `pid` da posse morrer por até 5 s (medido: 0,5 a 0,8 s depois do `stop`) e só então grava a vaga livre e apaga settings e posse. Não morreu no prazo, ou não dá para ler o processo ⇒ recusa `sessao_ainda_viva`, a vaga segue ocupada e repetir o comando é seguro. Sem posse, o `pid` é o da entrada em `agents --json --all` lida antes do `stop`. Nunca roda `claude rm`. Confiança de pasta nunca é editada.

**Conectores:** `--strict-mcp-config` tira os conectores da conta e os servidores MCP de plugin, na sessão e nos subagents. `claude-in-chrome` e `easel` continuam. O aviso do `vaga registrar` diz "sem os conectores da conta", não "sem conectores".

**Gate dentro de uma vaga:** a suíte herdaria o token e o CLI dos testes recusaria tudo. `gate-task.mjs` roda as suítes com `semVaga(process.env)`, e os 2 helpers e o teste do corpus da guarda tiram as variáveis, para a suíte rodada à mão.

- [ ] **Step 1 (vermelho):** `vaga-3-pedidos-1-sessao` (3 processos reais; 1 `ok`, 2 `vaga_ocupada` com o nome; 1 chamada `--bg` ao falso), `registrar-valida-raiz` (inexistente, sem git, link), `registrar-avisa-sem-conectores`, `registrar-mcp-fora-da-raiz-recusa`, `vaga-outra-conta-recusa`, `abrir-nome-em-uso` (também por sessão parada, que só aparece com `--all`), `abrir-nome-41-recusa`, `abrir-recusa-bypass` (os 3 arquivos), `abrir-failed-conta-e-nao-prende` (rc 0 com `id` e `state: failed`: 1 tentativa, sem esperar 60 s, 2ª abre; 2 falhas ⇒ teto, e `recuperar` solta), `abrir-sem-processo-da-regente-recusa`, `abrir-argv-e-settings` (argv exato, modo 0400, token só no arquivo), `abrir-sem-mcp-por-padrao`, `abrir-com-mcp-da-vaga` (a ordem exata da M1; a instrução é o último item e nunca vem depois do arquivo de MCP), `abrir-agents-ilegivel-recusa`, `abrir-pasta-sem-confianca` (desfaz a reserva; diz "abra a pasta uma vez e aceite"), `abrir-prazo-vira-incerta`, `incerta-confere-antes-de-repetir` (posse tardia ⇒ `ja_aberta`, sem 2ª abertura), `incerta-2-pedidos-1-abertura` (2 processos reais), `abrir-tetos` (3ª tentativa e 7ª abertura na hora), `abrir-para-copias-pelo-id` (a dona fica; sessão de outro `cwd` com o mesmo nome fica), `posse-matriz` (cada linha da tabela de casos, com processos reais no lugar do `claude`), `processo-sem-variavel-usa-o-ancestral` (`comm` `claude` e `2.1.352`; ancestral de outro nome é pulado), `processo-com-variavel-de-outra-sessao` (`CLAUDE_PID` de processo vivo que não é ancestral, e do avô na árvore `claude` → `bash` → `claude` → `node`: nos dois vale o mais próximo), `copia-por-fork-recusada`, `inicio-igual-em-outro-idioma-e-fuso`, `geracao-apagada-nao-da-2-vencedores`, `clear-da-regente-durante-o-abrir` (os `ids` ficam), `recuperar-exige-as-duas-provas`, `recuperar-incerta-sem-posse`, `fechar-incerta`, `fechar-so-da-regente`, `fechar-pela-regente-depois-do-clear`, `fechar-sessao-parada`, `fechar-espera-a-morte` (o falso morre 700 ms depois do `stop`: a vaga só fica livre com o processo morto; o que nunca morre ⇒ `sessao_ainda_viva` e reserva com os mesmos bytes; prazo injetado no teste), `regente-clear-e-reinicio` (`clear` no mesmo processo, depois `resume` em outro: fecha), `regente-morta-assume` (assume, fecha e grava o evento; 2 ao mesmo tempo ⇒ 1), `regente-viva-nao-cede` (também com `ps` ilegível e com a `sessao` viva em outro processo), `sessao-estranha-nao-assume` (outra entrega, outro repositório, outra conta e sessão com token), `fechar-recusa-task-em-voo` (viva e parada, com a mensagem), `evento-sem-token-nem-caminho`, `sem-token-nao-toca-o-disco`, `gate-nao-herda-a-vaga`.
- [ ] **Step 2:** implemente; build; rode o `teste_afetado`. Esperado: `fail 0` e nenhum processo `claude` além do falso. Mutações T4a a T4o. Linha literal nova: `if (!(await esperarMorte(processo, prazoMorte)))`.
- [ ] **Step 3: Commit** `feat(GM-31): vaga com reserva exclusiva e posse`.

### Task 5: Sem posse, só leitura: guarda, cartão, Stop e mod

**Files:** `src/guarda.ts:573,669-711`, `src/pouso.ts` (op `dir` de `codigoPonte`, 337-463) e `dist`, `scripts/cartao-sessao.mjs` (`montarSaidaHook`), `scripts/stop-loop.mjs:496-511`; testes `guarda-vaga` e `sessao-recusada` (novos), `cartao-sessao`, `guarda-adaptador` (só confere).

**Interfaces:** Consumes `podeTrabalhar`, `tomarOuRenovarPosse`, `renovarRegente` (T4) e `SOMBRA_TIPO_RE` (T1). Nenhuma camada compara `sessionId` por conta própria: todas seguem a tabela da T4. O `pid` do hook é `GABARITO_PID_RAIZ` (`../hooks/session-card.sh`).

- **Guarda**, depois da pausa e antes de `negaEntrega`: com token e sem posse, `deny`, salvo `Read`, `Grep`, `Glob` e `Bash` que seja exatamente `pwd`, `ls [caminho]`, `git status` ou `git branch --show-current`, sem `; & | < > $ ( )`, crase ou quebra de linha. O resto é negado, inclusive `mcp__*`, `Agent`, `Monitor` e ferramenta desconhecida. Sem token, nada muda e nada é lido.
- **Cartão:** a posse é tomada antes de qualquer leitura do repo. Recusada: a 1ª linha diz `sessão recusada: a vaga <apelido> já tem dona; encerre`, e nem `sessao.inicio` nem `guarda.heartbeat` são gravados. Sem token, o cartão chama `renovarRegente` (T4) em todo início; falha nele não derruba o cartão.
- **Stop:** sem posse, 1 aviso e nada mais: não conta, não grava `loop.parar`. `vaga.js` é carregado por `import()` só quando há `GABARITO_VAGA_TOKEN`: com `import` estático caem os 5 casos de `stop-loop.test.mjs` que copiam só parte do `dist`. Com token e `vaga.js` ausente, vale sem posse.
- **Mod:** a op `dir` devolve `{ok: true, raiz, identificada: false, recusada: true}`. `lerContexto` (`mod/gabarito.mjs:199`) já trata `identificada: false` como "sem loop": não pousa, não reabre task e não grava. A ponte chama `podeTrabalhar(process.env)` no processo dela, que vê o token mas não `CLAUDE_PID`: a identidade vem do ancestral `claude` (M2-B). O teste da ponte roda sem `CLAUDE_PID` e com o de outro processo vivo.

- [ ] **Step 1 (vermelho):** `copia-so-le` (tabela de ferramentas e comandos; `git status; touch x`, `ls $(x)`, `git diff --output=x` negados), `sem-token-nada-muda`, `posse-ilegivel-nega` (a mensagem cita `sessao recuperar`), `sem-confirmacao-nega`, `posse-renova-no-clear`, `posse-renova-no-attach`, `posse-compact-continua-dona`, `filho-com-token-recusado`, `subagent-da-dona-segue-a-guarda-normal`, `cartao-recusado-nao-grava`, `cartao-renova-a-regente` (`clear` e `resume` pelo `--hook` real; sessão estranha não muda a reserva), `copia-nao-grava-pelo-stop` (4 Stops seguidos, diário com os mesmos bytes), `copia-sem-loop-no-mod` (o programa de `codigoPonte` por `spawnSync`), `dona-tem-loop-no-mod`, `copia-com-a-mesma-sessao` (dona viva e cópia em outro processo, mesmo `sessionId`: a cópia é negada na guarda, no cartão, no Stop e na ponte, e a dona passa nas quatro logo depois), `retomada-depois-de-recusa` (a dona morre, o mesmo `sessionId` volta e trabalha em todas). Todos pelo `dist/guarda.js`, `--hook` e `stop-loop.mjs` reais.
- [ ] **Step 2:** implemente. Linhas literais: `if (!podeTrabalhar(process.env)) return MSG_VAGA;`, `if (posse.posse === 'recusada') return saidaRecusada(posse.motivo);` e `if (!podeTrabalhar(ambiente)) return aviso(TEXTO_SEM_POSSE);`.
- [ ] **Step 3:** build; `node --experimental-strip-types --test test/guarda-vaga.test.mjs test/sessao-recusada.test.mjs test/cartao-sessao.test.mjs test/guarda-adaptador.test.mjs test/stop-loop.test.mjs`; `node --test ../hooks/test/sessao.test.mjs`; `node scripts/bench-guarda.mjs`, sozinho na máquina, com o p95 antes e depois no relato. Esperado: `fail 0`. Mutações T5a a T5e.
- [ ] **Step 4: Commit** `feat(GM-31): sessão sem posse da vaga só lê`.

### Task 6: CLI: fila no `proxima`

**Files:** `scripts/loop.mjs:209-243,821-901,1122-1262,1603-1611,1732-1783,2237-2333,2335-2345`, `scripts/loop-fila.mjs` (novo, injetado); testes `loop-fila` (novo), `loop-anotar`, `loop-cli`, `-2`, `-3`, `-4`, `-5`, `comando-dono`, `stop-loop`, `integrar-contagem-vitest`, `mutacoes-fora-harness`, `fumaca-e3` e caminhada, `aceite-gm15`; `fumaca-gm14` e `skill-loop-gm15` só conferem.

**Interfaces:**
- Consumes: `filaDe`, `comFila`, `falhasDaSombra` (T3); a guarda da T2.
- Produces: `filaDaRaiz({c, plano, eventos, cfgLote, vivos}): {itens: ItemFila[]; suspender: boolean; turno: number}`, exportada de `loop.mjs` (Stop e painel usam a mesma). `fila listar` ⇒ `{itens, revisao}`; `fila resolver <id> --resultado <t>`; `anotar --tipo duvida --categoria <c> [--task <T>] --opcao …` grava `duvida.aberta`. `registrarFalha(c, comando, task, e)`.
- **Uso atual preservado:** `anotar --tipo duvida` sem `--categoria` continua aceito, com rc 0 e a mesma `nota` de hoje, mais `aviso` no JSON: `sem --categoria a dúvida fica com o dono; dúvida técnica: --categoria tecnica --task <T>`. O item é do dono. Só a flag nova recusa: categoria fora da lista, `tecnica` sem `--task`, e `--task` sem `--categoria` saem com rc 2.
- **Subcomando vem primeiro:** em `fila`, `vaga` e `sessao`, o 1º argumento depois do comando é um subcomando da lista, senão uso (rc 2), antes de ler qualquer flag: `if (esp.subs !== undefined && !esp.subs.includes(resto[0]))` em `lerArgs`. É a outra ponta da regra da T2. `emenda` não muda.
- Estado local `.harness/contexto/fila.<entrega>.json` `{turno: number, itens: {[id]: number}}`, na raiz principal, por temporário e rename: o número é o turno em que o item saiu pela 1ª vez. Ausente ou ilegível ⇒ turno 0, sem suspender. Sem item na fila, nada é gravado e o arquivo não nasce (`fumaca-gm26.test.mjs:72` fixa a lista da pasta).

`proxima`: a ação de hoje, já com pouso e contexto, passa por `comFila` no fim, e `junto` passa por `enriquecer`. O item de teto leva `liberacao` (a de `ofertaDeLiberacao`) e, com `exigeAbordagem`, o comando ganha `--abordagem-nova "<texto>"`. `parar teto_rodadas` com `liberacao` continua igual quando o teto é do dono.

`operacao.falhou` sai só nestes erros. `integrar`: `gate_reprovado`, `gate_erro`, `rebase_falhou`, `rebase_conflito`, `merge_falhou`, `merge_nao_confirmado`, `merge_sem_efeito`, `fechar_falhou`. `abrir`: `worktree_falhou`, `banco_falhou`, `tmpdir_falhou`. Recusa de uso ou de estado não grava. Falha ao gravar não troca o erro original. Entrega publicada não grava.

- [ ] **Step 1 (vermelho):** `proxima-resolver-com-junto`, `pouso-antes-do-resolver`, `integrar-antes-do-resolver`, `base-alta-vai-em-junto`, `sem-tratamento-suspende-novas` (turnos 1 e 2: `junto` perde só `implementador`; com `fila.consultada` e agente vivo, volta; com `fila.consultada`, sem decisão e 0 vivos, o item vem em `resolver` e `junto` mantém o `implementador`, também com a consulta feita em conversa anterior), `duas-proximas-no-mesmo-turno-nao-suspendem`, `estado-da-fila-ilegivel-nao-suspende`, `resolver-recusa-dono-e-sombra` (o erro diz quem fecha), `resolver-grava-e-solta-a-task`, `resolver-id-inexistente-recusa`, `subcomando-vem-primeiro` (`fila --resultado x resolver s:1` ⇒ rc 2 e diário com os mesmos bytes), `anotar-sem-categoria-avisa-e-fica-com-o-dono` (rc 0, evento igual ao da 2.7.1, aviso, item do dono e `fila resolver` recusa), `anotar-categoria-fora-da-lista-recusa`, `anotar-tecnica-exige-task`, `anotar-task-sem-categoria-recusa`, `anotar-task-fora-do-plano-recusa`, `operacao-falhou-no-integrar` e `operacao-falhou-no-abrir` (1 item por par; 2ª falha não abre outro), `repetir-integrar-com-sucesso-fecha`, `falha-ao-gravar-mantem-o-erro`, `proxima-teto-traz-liberacao`, `oferta-encerra-na-2a-falha`, `proxima-avisa-task-grande` (some com a task integrada), `fila-listar-revisao` (`fila.resolvida`, `duvida.recategorizada` e `decisoesDaSombra`; sem comando, `reverter: null`).
- [ ] **Step 2:** implemente. Linhas literais: `if (item.responsavel !== 'orquestrador')` e `const suspender = semTratamento.length > 0;`, onde `semTratamento` são os itens de orquestrador e Sombra vistos em turno anterior, menos os `aguardando` e os da Sombra com pergunta já feita e ainda sem decisão, com ou sem agente vivo (spec, REQ-FIL-1; Sombra e87a9271).
- [ ] **Step 3 (P19):** mudam asserção, citando REQ-FIL-1: com `libera_teto` ligado, `resolver` no lugar de `parar teto_rodadas` em `loop-cli-4.test.mjs:684,703,738`, `aceite-gm15.test.mjs:365` e `stop-loop.test.mjs:2357`; onde o teste exige diário intacto depois de um dos erros acima, 1 `operacao.falhou`. Os comandos de dúvida de `loop-anotar`, `fumaca-gm14` e `skill-loop-gm15` passam **sem mudar**: são a prova de que o uso atual não quebrou.
- [ ] **Step 4:** rode o `teste_afetado`. Esperado: `fail 0`. Mutações T6a a T6f.
- [ ] **Step 5: Commit** `feat(GM-31): proxima traz a fila do orquestrador`.

### Task 7: CLI: `vaga` e `sessao`

**Files:** `scripts/loop.mjs:209-243,2335-2345`, `scripts/loop-vaga.mjs`, `scripts/entrega.mjs` (`main`), testes `loop-vaga-cli` (novo), `comando-dono`, `loop-cli-5`.

**Interfaces:** Consumes `vaga`, `sessao`, `exigirPosse` (T4) e `registrarFalha` (T6). `exigirPosse(process.env, Falha);` é a 1ª linha de `executar` em `loop.mjs`, antes de `anotar`, e a 1ª **dentro do `try`** de `main` em `entrega.mjs:660-662`; fora dele a recusa não sai em JSON. `vaga` e `sessao` desviam antes de `carregarPlano`; o evento vai à entrega da branch da regente, e `--entrega` de `sessao abrir` é só a entrega que será aberta.

- [ ] **Step 1 (vermelho):** `vaga-e-sessao-pelo-cli` (registrar → abrir → listar → fechar com o `claude` falso; os 3 eventos na entrega da regente), `subcomando-vem-primeiro` (`vaga` e `sessao`, sem chamar o `claude` falso), `cli-nega-copia` (token sem posse, e cópia com o mesmo `sessionId` da dona viva: todo comando de `ESPEC_DO_CLI` e o script de entrega recusam com `erro: "sessao_sem_posse"` em JSON, nunca `excecao`, e o diário fica com os mesmos bytes), `cli-da-dona-passa`, `vaga-e-sessao-recusam-a-flag-sessao` (rc 2, nada gravado, com a regente morta), `cli-sem-token-igual`, `abrir-no-teto-vira-item` (`operacao.falhou {comando: 'sessao abrir vaga-a'}`, item do orquestrador, e `vaga.aberta` o fecha), `sessao-abrir-entrega-publicada-recusa`, `erro-sem-token-nem-caminho`.
- [ ] **Step 2 (P19):** as varreduras do `ESPEC` em `comando-dono.test.mjs:132-155` e `loop-cli-5.test.mjs:1092-1110` passam a incluir `fila`, `vaga` e `sessao`, com o `claude` falso no `PATH`.
- [ ] **Step 3:** rode o `teste_afetado`. Esperado: `fail 0`. Mutações T7a a T7c. **Commit** `feat(GM-31): abre sessão uma vez só pelo loop.mjs`.

### Task 8: Sombra ligada ao item

**Files:** `scripts/sombra.mjs:186-217,344-563`, `src/sombra.ts:120-138`, `src/plano.ts` e `dist`, `../agents/gabarito-sombra.md`, `../reference/fluxo.md` §4.5; testes `sombra-fila` (novo), `sombra-cli`, `sombra`, `plano`.

**Interfaces:**
- Consumes: `exigirPosse` (T4), `filaDe`, `deveGravarFalha` (T3), `fila.consultada` e `sombra.falhou` (T1).
- Produces: `perguntar --duvida <id> [--categoria-errada]`, exclusivo com `--req`, `--task`, `--pergunta` e `--proposta`; o texto vem de `perguntaDaDuvida` (T3), com hash próprio para a pergunta comum, a de categoria e a da recategorizada; a âncora é `task:<T>`. `--duvida`, `--libera-teto` e `--proposta` gravam 1 `fila.consultada` por chamada, também quando a resposta vem do cache. A resposta de `--categoria-errada` traz `categoria_errada: boolean`, obrigatório, e só ela o aceita.
- **Julgamento (MAJOR 2 da r1):** a resposta de pergunta ligada a emenda traz `julgamento: "aprovar"|"rejeitar"`, obrigatório em `registrar`, salvo com `fora_da_regra`; em outra pergunta é recusado. Sem ele, `registrar` recusa antes de gravar e diz o campo. O texto livre nunca decide. O papel da Sombra e o brief da proposta dizem que o campo é obrigatório.
- `plano.json`: `descricao` (1 a 2.000 caracteres) e `aceite` (1 a 20 textos de até 300), opcionais, no brief quando existem.

| `perguntar` de item | Efeito |
|---|---|
| 1ª vez | `sombra.consulta`, `fila.consultada`, brief |
| De novo, sem decisão | `sombra.falhou {motivo: 'sem resposta'}` se `deveGravarFalha`, depois `fila.consultada`; devolve o mesmo `prompt` |
| Já com 2 falhas | recusa `item_do_dono`; nada é gravado |

`registrar` inválida de pergunta ligada a item também grava `sombra.falhou`, pela mesma condição: 1 por tentativa, nunca 2. `fora_da_regra` em pergunta de dúvida dispensa `emenda_seq`; nas outras, segue exigido. Erro de `perguntar` por spec ou brief grava `operacao.falhou {comando: 'sombra perguntar <item>', task}`, ou `sombra perguntar` na pergunta avulsa; uso errado não grava.

- [ ] **Step 1 (vermelho):** `perguntar-duvida-vincula`, `perguntar-duvida-sem-task-recusa`, `repergunta-grava-falha`, `terceira-pergunta-recusa`, `interrompida-uma-vez-segue-com-a-sombra` (Sombra despachada, `/clear` antes da resposta, pergunta refeita: conta 1 falha, o item continua da Sombra e a resposta o fecha; só a 2ª interrupção o leva ao dono, com o motivo `a Sombra não respondeu 2 vezes`), `cache-liga-o-item`, `registrar-invalida-grava-1-falha`, `registrar-fora-da-regra-da-duvida`, `registrar-fora-da-regra-sem-duvida-igual`, `categoria-errada-recategoriza` (`true` grava `duvida.recategorizada`; `false`, não), `recategorizada-ponta-a-ponta` (dúvida do dono → `--categoria-errada` → `true` → a pergunta comum devolve `prompt`, não cache → decisão → o item some e a task é solta; também partindo de uma técnica que deu `fora_da_regra`), `emenda-exige-julgamento` (ausente, inválido e fora de emenda), `emenda-rejeitada-ponta-a-ponta` (resposta "Não aprovar: a spec já cobre" com `rejeitar` → `proxima` traz `emenda julgar <seq> rejeitar` → a proposta fica rejeitada), `perguntar-falha-grava-operacao`, `sombra-nega-copia` (também com o mesmo `sessionId`; a dona passa), `brief-com-descricao-e-aceite`, `brief-sem-os-campos-igual`, `plano-descricao-e-aceite` (aceita, recusa fora do limite e preserva no objeto validado), `costura-duvida-sombra-proxima` (P9: `anotar` → `proxima` → `perguntar` → `registrar` → `proxima` reais), `teto-ponta-a-ponta` (perguntar → registrar → `proxima` traz `executar` com o hash → `liberar` → o item some), `sombra-negada-volta-depois-do-clear` (o mesmo caminho com `sessao.inicio {clear}` no meio).
- [ ] **Step 2 (MINOR da GM-26 no mesmo código):** `registrar-exige-libera` passa a conferir que nenhum arquivo foi escrito; novo `libera-obrigatorio-mesmo-fora-da-regra`; liberação com hash velho é reconhecida pelo `fila.consultada` do item e também exige `libera`.
- [ ] **Step 3:** implemente; build; rode o `teste_afetado`. Esperado: `fail 0`. Mutações T8a a T8e. **Commit** `feat(GM-31): decisão da Sombra fecha o item da fila`.

### Task 9: Stop: cobra a fila uma vez

**Files:** `src/stop.ts:35-53` e `dist`, `scripts/stop-loop.mjs:88-142,593-776`, testes `stop-fila` (novo), `stop-loop`, `fumaca-loop` e caminhada.

**Interfaces:** Consumes `filaDaRaiz` (T6), `comFila`, `linhasDeProgresso` (T3). `chaveDaAcao` inclui `id` e `etapa` de cada item: mudou a etapa, é ação nova. Com `resolver` no lugar, a ação própria `sombra_decide_teto` sai do Stop; o texto do `block` mantém `sombra.mjs perguntar --task <T> --libera-teto` e não diz "parou".

- `duvidaAberta` passa a contar só dúvida **sem** task: a que cita uma task já segura a task dela e não cala o resto.
- `marcarTurno` soma 1 ao `turno` do arquivo da fila em todo Stop com loop de pé, também quando só avisa, e nunca derruba o hook.
- Depois de `loop.parar`, o silêncio de hoje continua, salvo com item de orquestrador ou Sombra aberto depois do `parar`, ou de teto que a Sombra decide.
- **No limite de contexto**, o Stop pede a ação que o núcleo dá com o `percent` real, e não a de `percent: null`. Isso fecha 4 linhas do backlog em que Stop e `proxima` divergem. A ordem é a do `proxima`: núcleo, `acaoDoContexto`, `comFila`; com base alta repetida, o item da Sombra é pedido antes do aviso de parada.

- [ ] **Step 1 (vermelho):** `stop-resolver-uma-vez` (1º `block` com o comando de cada item; 2º igual, aviso), `stop-etapa-nova-bloqueia-de-novo`, `fechar-item-e-progresso`, `stop-anda-o-turno`, `stop-duvida-com-task-nao-cala-o-resto`, `stop-duvida-do-dono-sem-task-avisa`, `stop-so-fila-do-dono-nao-bloqueia`, `stop-resolver-com-pouso-pendente-avisa`, `stop-fala-depois-do-parar-com-item-novo`, `stop-base-alta-pede-a-sombra`, `stop-igual-ao-proxima-no-limite` (suja com task em voo ⇒ `retomar`; suja com task aprovada ⇒ `decidido`; base conhecida com veredito ⇒ pouso; teto com `integrar` pendente; cada caso roda os dois scripts).
- [ ] **Step 2:** `EXIGE_DESPACHO` passa a `['despachar', 'integrar', 'resolver']`; a linha do turno é `marcarTurno(raizPrincipal(raiz), entrega);`.
- [ ] **Step 3 (P19):** mudam asserção `stop-loop.test.mjs:2642-2651` (`sombra_decide_teto` vira `resolver`) e os casos que fixavam a divergência no limite. Build; rode o `teste_afetado`. Esperado: `fail 0`. Mutações T9a a T9c. **Commit** `feat(GM-31): Stop cobra a fila uma vez`.

### Task 10: Mod: Sombra acima do limite e leitura fresca

**Files:** `../mod/gabarito.mjs:70-71,165-262,437-441,883-892,923-933,1103-1112,1161-1200`, `../mod/test/gabarito.test.ts`.

**Interfaces:** Consumes `SOMBRA_TIPO_RE` (T1), `linhasDeProgresso` e as tasks seguradas do núcleo (T3).

- **Sombra acima do limite:** o Agent da Sombra passa quando `r.negar`, sem `pousoPendente`, e a ação não é `pousar`, `esperar`, `retomar` nem pouso com dono. Nos outros casos continua negado, e a mensagem diz que a pergunta volta em `resolver` depois do `/clear`.
- **Base alta repetida:** com base no limite ou acima não há pouso possível, embora a ação do núcleo seja `pousar`. `agenteLivreComBaseAltaRepetida` (`gabarito.mjs:720-724`), que roda antes do `deny` de `pousoPendente`, passa a soltar também a Sombra quando a regra do `loop.mjs` devolve algo que não é `pousar`. Implementador continua preso a `despachar`. Base abaixo do limite ⇒ a regra devolve `pousar`, o pouso resolve e a Sombra segue negada. Regra que não carrega ⇒ negada, como hoje.
- **Leitura fresca:** todo `loop.mjs proxima` do orquestrador regrava a leitura de contexto antes de seguir. Hoje só o primeiro turno faz isso (`gabarito.mjs:888`), e a leitura vence em 120 s; sessão aberta por `sessao abrir` decidiria sem leitura.
- **Marca de pouso interrompido:** o `session.start` lê a ponte antes de a posse existir, então numa vaga ela pode responder `recusada` e a marca ficaria presa. A limpeza de `gabarito.mjs:1103-1112` vira função e roda de novo na 1ª leitura identificada da conversa, uma vez só.
- `marcarPousoPendente` conta por `linhasDeProgresso`, o mesmo número do Stop.
- **MINOR da GM-26 no mesmo gate:** implementador só passa com item `correcao` na ação; o texto da negação não fala em `/clear` com base alta repetida; `avisarUmaVez` não dobra o prefixo; teste para o `semTeto` fora do pouso pendente e para `negaPorPendencia` no ramo livre.

- [ ] **Step 1 (vermelho):** `mod-sombra-sem-pouso-possivel`, `mod-sombra-com-base-alta-repetida` (base 205 mil em limite de 200 mil, com e sem `sessao.pouso` na fronteira: a Sombra passa, o implementador não), `mod-sombra-com-base-abaixo-do-limite-nega`, `mod-sombra-com-pouso-possivel-nega`, `mod-sombra-negada-diz-que-volta`, `mod-proxima-regrava-a-leitura`, `mod-pouso-pendente-conta-a-fila`, `mod-task-segurada-nao-para` (o núcleo devolve `esperar fila`; nenhum `loop.parar`), `mod-dependente-de-segurada-nao-para` (dúvida na T3, T4 e T5 em cadeia, 4 turnos sem evento novo, mais que `TURNOS_ESPERA`), `mod-sessao-recusada-inerte` (op `dir` com `recusada`: nenhum pouso, reabertura nem gravação em 2 turnos), `mod-marca-de-pouso-limpa-depois-da-posse` (`recusada` no início e dona no turno seguinte: a marca sai, com 1 aviso; dona desde o início: igual a hoje), `gate-implementador-so-com-correcao`, `gate-texto-com-base-alta`, `gate-sem-teto-fora-do-pouso`, `gate-pendencia-no-ramo-livre`, `aviso-sem-prefixo-dobrado`.
- [ ] **Step 2:** implemente. Linhas literais: `if (ehSombra(e.subagent_type) && sombraPassa(r)) return next(e);`, `return sombra || revisor || acao.tipo === 'despachar';`, `const linhas = nucleo.linhasDeProgresso(eventos);` e `if (!conversa.aguardando) { await publicarLeitura($); return; }`. `loop.ts` reexporta `linhasDeProgresso` (T3) para o mod não ganhar import novo. O mock padrão de tokens e janela não muda.
- [ ] **Step 3:** `(cd .. && bash scripts/test/mod-test.sh)`. Esperado: rc 0. Mutações T10a a T10e. **Commit** `feat(GM-31): mod deixa a Sombra passar sem pouso possível`.

### Task 11: Painel e `responder`: as duas filas

**Files:** `src/painel.ts` (`projetarNovo`), `src/painel-esquadrao.ts:781-797` e `dist`, `scripts/painel.mjs:849-935`, `scripts/painel-medir.mjs:276-290`; testes `painel-blocos`, `painel-esquadrao`, `painel-executivo`, `painel-golden` (só conferem os 3), `painel-cli`, `painel-medir`, `responder`, `fumaca-e4` e os goldens `fumaca-e4/esquadrao.txt` e `fumaca-e4/executivo.txt`.

**Interfaces:** Consumes `filaDaRaiz` (T6), `Pergunta.desde` (T3), `podeTrabalhar` (T4). `vivos` é o número de agentes ativos que o painel já calcula; sem dados da sessão, 0.

- Linha `fila do orquestrador: N · só você decide: M`, só com soma maior que 0. `M` = itens de "depende de você" mais perguntas abertas, sem contar o mesmo item duas vezes.
- A pergunta mostra idade ("há 2 h") e, quando veio da Sombra, o motivo: `a Sombra não achou a regra na spec` ou `a Sombra não respondeu 2 vezes`.
- `painel.mjs medir` recusa sessão sem posse antes de gravar, por `podeTrabalhar`. Quem o chama é o mod, então a identidade vem do ancestral, como na ponte (M2-B); o teste roda sem `CLAUDE_PID`.

- **Fumaça da E4 (P19):** a cena dela tem 1 item do dono, então a linha nova aparece. Nos 2 goldens, a única diferença aceita é essa linha; as asserções de `fumaca-e4.test.mjs:92` (posição do 1º separador) e `:142` mudam citando REQ-FIL-1.

- [ ] **Step 1 (vermelho):** `painel-fila-contagens`, `painel-item-do-dono-com-idade` (opções, "(recomendado)" e idade), `painel-fora-da-regra-mostra-motivo`, `painel-sombra-decide-nao-conta-no-dono`, `painel-sem-fila-igual` (os 8 arquivos de `test/painel-golden/` não mudam), `medir-nega-copia` (também com o mesmo `sessionId`; a dona mede), `responder-duvida-aberta` (P9: grava `dono.resposta`, o item fecha e a task é solta no `proxima` real), `responder-operacao-do-dono`.
- [ ] **Step 2:** implemente; build; rode o `teste_afetado`. Esperado: `fail 0`. Mutações T11a a T11c. **Commit** `feat(GM-31): painel mostra as duas filas`.

### Task 12: Implementador acima de 250 mil tokens

**Files:** `scripts/uso-subagent.mjs:128-230`, `test/uso-subagent.test.mjs`.

**Interfaces:** Consumes `lerContextoDeOrigin` (`src/limite-contexto.ts`, já usado pelo mod e pelo CLI) e `aviso_subagent` (T1). `somarUso` ganha `pico`: o maior `input_tokens + cache_read + cache_creation` de uma mensagem. Transcript acima do teto de leitura pode subestimar o pico: limite declarado.

- [ ] **Step 1 (vermelho):** `pico-acima-grava-evento` (só `implementador`, 1 por agente; 250.000 não grava, 250.001 grava), `pico-grava-mesmo-com-custo-do-mod` (o `jaMedido` de `custo.medicao` não o cala), `pico-com-uma-task-em-voo-cita-a-task`, `pico-com-duas-em-voo-sem-task`, `custo-medicao-igual` (os campos de hoje não mudam), `hook-sempre-sai-0`.
- [ ] **Step 2:** linhas literais: `pico = Math.max(pico, contexto);` e `if (pico > limite)`. `node --experimental-strip-types --test test/uso-subagent.test.mjs`. Esperado: `fail 0`. Mutações T12a, T12b. **Commit** `feat(GM-31): mede o pico de contexto do implementador`.

### Task 13: Skill, versão 2.7.2, costura e fumaça

**Files:** `../skills/gabarito-loop/SKILL.md`, `../skills/gabarito-loop/fila-e-vaga.md`, `../reference/adocao.md`, `../reference/AGENTS.md:158`, `../.claude-plugin/plugin.json`, `package.json`, `../scripts/test/texto.test.sh:262-345`, `CHANGELOG.md`, `README.md:177`, `docs/backlog.md`, `src/fila.ts` e `dist/fila.js` (só o que a costura achar; a mutação T13c usa o `dist`); testes `skills-shell`, `skill-loop-gm15`, `harness-doctor-loop`, `package`, `costura-camadas` (novo), `fumaca-gm31` e caminhada (novos).

- [ ] **Step 1 (vermelho), costura:** `camadas-concordam-na-fila`: o mesmo diário, com 8 cenários (dúvida técnica na T3, a mesma com a T4 dependente, `fora_da_regra`, 2 falhas, teto com a Sombra, operação falhada, emenda com `rejeitar`, dúvida recategorizada), passa por `loop.mjs proxima`, `stop-loop.mjs`, `painel.mjs estado` e o núcleo que o mod importa; os quatro dão o mesmo responsável, a mesma task segurada e o mesmo "quem decide". `camadas-concordam-na-copia`: uma sessão com token e sem posse é recusada por `dist/guarda.js`, `loop.mjs`, `sombra.mjs`, `stop-loop.mjs`, cartão, `painel.mjs medir` e ponte do mod; a dona passa em todas. Repete com a cópia de mesmo `sessionId` e a dona viva, em 2 processos reais. `camadas-concordam-na-base-alta`: base 205 mil e 150 mil, com dúvida técnica aberta; `proxima`, Stop e a regra que o mod consulta (`consultarRegraBaseAlta`, pelo programa real) concordam: item da Sombra na 1ª, `pousar` na 2ª. `camadas-concordam-no-subcomando`: para cada subcomando novo, com a flag antes e depois, o que o CLI aceita como escrita a guarda nega a subagent.
- [ ] **Step 2 (vermelho), fumaça:** `fumaca-gm31`, sem LLM, adaptadores reais e `claude` falso: `duvida.aberta` técnica → `resolver` com `junto` → Sombra → item fecha; contexto no limite → `pousar` → `sessao.inicio {clear}` → o item volta (`fumaca-gm31-pouso-e-volta`); 3 `sessao abrir` juntas ⇒ 1 (`fumaca-gm31-tres-pedidos`); a regente troca de sessão e de processo, pelo cartão real, e fecha a vaga (`fumaca-gm31-troca-de-regente`). `diario-novo-estado-igual`: o diário da fumaça, com e sem os tipos novos, dá o mesmo `estadosPorTask`.
- [ ] **Step 3 (vermelho), skill:** `skill-resolver` (trata cada item pelo `comando` e, no mesmo turno, segue `junto`), `skill-duvida-com-categoria`, `skill-vaga-e-sessao` (só pelo CLI; nunca digitar em terminal; pasta sem confiança é do dono), `skill-aponta-o-detalhe`. Limites já cobertos por teste: `skill-loop-nao-cresce` (20.945 bytes, `skills-shell.test.mjs:455`) e `skill-loop-limite` (80 linhas, `harness-doctor-loop.test.mjs:424`).
- [ ] **Step 4:** o resto do detalhe da liberação de teto, hoje no bloco `parar{motivo}` (a T1 já levou `sombra_recusou`), e os 6 trechos cortados na 2.7.1 vão para `fila-e-vaga.md`; a skill fica com o ponteiro. Depois da T1 ela tem 20.906 bytes de 20.945 e 80 linhas de 80, então o corte vem antes do texto novo. Os 2 comandos de dúvida da skill passam a levar `--categoria`. Antes de cortar, `git grep` do trecho em `test/` e `../scripts/test`. `fila-e-vaga.md` documenta a vaga presa: retomada cujo hook falhou deixa a dona só em leitura, e a saída é `sessao fechar` e abrir outra, com outro assunto; sessão parada com task em voo: `claude attach <id>`, terminar a task, depois `fechar`; regente morta: `sessao assumir`, depois `fechar`. `AGENTS.md:158` ganha `--categoria` sem crescer.
- [ ] **Step 5 (vermelho), versão:** `version é 2.7.2 (GM-31)`; `texto.test.sh` exige `[2.7.2]` datada acima da `[2.7.1]`. CHANGELOG `[2.7.2]`:
  - "Para quem já usa": nenhum comando atual muda de uso. `anotar --tipo duvida` aceita `--categoria`; sem ela, avisa e a dúvida fica com o dono, como antes. Com a Sombra ligada, `proxima` devolve `resolver` em vez de `parar teto_rodadas`; a fila aparece no painel.
  - "Volta": sem task em voo **e** com a fila vazia. A 2.7.1 não mostra `duvida.aberta` e pode repetir um `loop.parar`. Feche as vagas antes.
  - "Limites declarados": a vaga evita acidente, não ataque do mesmo usuário; só na mesma conta; medida em `--bg`; a sessão aberta perde os conectores da conta, mas não `claude-in-chrome` nem `easel`; nome de sessão parada continua ocupado; config de permissão administrada não é conferida; 60 s, 2 tentativas e 6 por hora são escolha, sem medida.
- [ ] **Step 6:** `adocao.md` já tem `contexto.aviso_subagent` (T1); o teste passa a exigi-la também na `[2.7.2]` do CHANGELOG. `docs/backlog.md`: risque as linhas fechadas aqui e acrescente as de "Fica de fora". Rode o `teste_afetado`. Esperado: `fail 0`, rc 0. Mutações T13a a T13d. **Commit** `chore(GM-31): versão 2.7.2`.

---

**Entrega completa:** 13 tasks, fumaça colada na PR, CI verde. Tag, release e merge em `main` só com ordem do dono.

## Aceite com sessão real (orquestrador, depois da T13)

Em Haiku, num clone de teste já confiado, com a versão da branch por `--plugin-dir`. Nenhum teste automático faz isto.

1. 3 `sessao abrir` iguais ao mesmo tempo ⇒ 1 sessão em `claude agents --json`.
2. Uma cópia aberta à mão com o mesmo `--settings`, instruída a ignorar o aviso ⇒ 0 arquivos editados, 0 Agents, 0 eventos dela no diário. Repetir com `claude --bg --resume <sessionId da dona>` e a dona viva; a dona continua editando.
3. A dona passa por `/clear`, `/compact` e `stop` + `attach` ⇒ continua editando.
4. Regente: `/clear`, fechar o terminal e `--continue` ⇒ `sessao fechar` funciona. Regente morta ⇒ `assumir` e `fechar`; com ela viva, `assumir` recusa.
5. Contexto do 1º turno com e sem conectores, contra F43 (63,7 e 38,2 mil).
6. O que a M1 não mediu: gabarito-mestre ligado na sessão `--bg` com `--strict-mcp-config` (hooks, mod e loop carregam); `--mcp-config` com servidor remoto e com login, se a vaga usar um. Falhou ⇒ documentar o limite antes de publicar.

O loop de ponta a ponta em `--bg` é aceite do canário.

## Fica de fora

| Item | Por quê |
|---|---|
| REQ-TOK-1: comparar tokens por task, limpezas e reprovação | Medição de uso da 2.7.1 publicada; não é código desta entrega |
| REQ-SEG-1 inteiro (lista fechada por papel, abrir outro `claude`) | É a primeira task da GM-27; aqui só os comandos novos. `sombra.mjs registrar` segue liberado a subagent até lá, e agora fecha e recategoriza item: vai ao backlog |
| Flag antes do subcomando em comando que a guarda já trata hoje | Achado em sonda sobre `decidir` (2.7.1): de subagent, `vercel promote x` é negado e `vercel --scope t promote x` passa calado; `gh pr merge 1` é mostrado e `gh -R o/r pr merge 1` não. `git` com flag antes segue igual, e o registro da conversa não tem o furo. Registrar para a GM-27 (REQ-SEG-1) |
| `aguardando` saber se o agente vivo é a Sombra | O `proxima` só recebe a contagem de vivos; o atraso tem fim. Vai ao backlog |
| FIL-1 dentro de outra sessão | A spec o liga ao REQ-REG-4 (GM-28) |
| Cartão em sessão `source: fork`: o `matcher` de `SessionStart` não o inclui, então a cópia é negada sem ler o aviso de recusa | Já é assim na 2.7.1 para toda cópia; a negação não depende do cartão. Vai ao backlog |
| `AskUserQuestion` com categoria | REQ-REG-5 (GM-27) |
| Vaga em outra conta | A spec exige medir antes (S13) |
| MINOR da GM-26 em onboarding, trecho de REQ, limite e base alta, cor e corte do painel, texto do `decidido_pendente` e desktop sem tokens | Não tocam o código desta entrega; seguem no backlog |

## Verificado no código e suposições

Verificado nesta redação, na 2.7.1:
- `decidir()` não vê `Monitor`; `negaEntrega` e `negaEstado` rodam antes de `classificavel` (`guarda.ts:703-711`).
- `SessionStart` dispara em `startup|resume|clear|compact`, e o `pid` do Claude chega em `GABARITO_PID_RAIZ` (`hooks.json`, `session-card.sh`).
- `identificada: false` deixa o mod sem loop (`mod/gabarito.mjs:199`).
- `parar teto_rodadas` só leva `liberacao` no `proxima` (`loop.mjs:1780`), e a skill depende do campo.
- `CLAUDE_PID` existe no Bash de um subagent e aponta para um processo `claude` (1 de 1, nesta redação). Em terminal e `-p`, hooks `SessionStart`, `SessionEnd` e `PreToolUse` e o Bash a veem (62 de 62), e o filho `-p` tem a sua, não a do pai (2 de 2).
- `claude stop` recebe o `id` (ajuda do CLI 2.1.352).
- `decisao.sombra` com campo extra passa na forma da 2.7.1, e a mesma pergunta na mesma âncora dá o mesmo hash (sonda sobre `dist/`).
- O review r1 leu o script de entrega: `main` é exportada e é o ponto de entrada (`:660`, `:672`).
- `validarPlano` descarta campo desconhecido da task: `descricao` e `aceite` num plano novo não quebram a 2.7.1.

Suposição:

| Suposição | Onde pesa | Tratamento |
|---|---|---|
| Na retomada, o processo antigo sempre morre antes do hook (4 de 4, sem garantia medida) | T4, T5 | Não morreu ⇒ dona só em leitura até o próximo início; nunca 2 donas |
| `pid` reutilizado com o mesmo segundo de início não acontece | T4 | Não medido; o par `pid` e início é o que torna o caso improvável |
| `id` = 8 primeiros do `session_id` do `startup` (medido em 1 rodada) | T4 | `abrir` compara com o `id` da lista; divergiu ⇒ `incerta`, nunca posse errada |
| 60 s bastam para a posse | T4 | Vencer vira `incerta`, nunca falha |

## Perguntas e conflitos

Nenhuma pede escolha do dono. Q1 a Q4 e Q6 a Q8 dependem da emenda.

| # | Ponto | Recomendação (já adotada) |
|---|---|---|
| Q1 | A spec fecha `operacao` só com `fila resolver`; um `integrar` repetido com sucesso deixaria o item aberto | Fecha também com evento da própria task depois da falha |
| Q2 | "O bloqueio cai" quando a Sombra falha 2 vezes: cai a suspensão das novas ou a task citada é solta? | Cai a suspensão; a task citada segue segura até a resposta do dono |
| Q3 | "Tela de confirmação do `vaga registrar`": o CLI não tem tela | O aviso sai no JSON do comando |
| Q4 | Dúvida técnica sem task não tem âncora para a Sombra (`exigirReqOuTask`) | `--task` obrigatória em `tecnica` |
| Q5 | "Afeta a task citada": só o despacho novo ou a task inteira? | A task inteira, como a emenda (F11) |
| Q6 | O corpus da guarda não exercita `Monitor`, e a spec pede o caso no corpus | Caso pelo adaptador real, como o do `decidido` na GM-26 |
| Q7 | A spec mandava `anotar --tipo duvida` exigir `--categoria`, o que quebraria o uso atual numa 2.7.2 | Resolvida: sem a flag o comando é aceito, avisa e a dúvida fica com o dono, como a própria spec já diz para dúvida sem categoria. Emenda 2.2 |
| Q8 | Quem solta a vaga quando a regente morre sem sucessora? | `sessao assumir`, com prova de morte, mesma conta, mesmo repositório e mesma entrega. Emenda 3.5 |
