# GM-24 Aviso de update do plugin Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. O loop é o `gabarito-loop` sobre `.harness/entregas/GM-24/plano.json` (8 tasks, 5 ondas). O rascunho validado está em `.claude-tmp/gm24/plano.json`: a guarda negou a escrita do planejador em `.harness/` (integridade, como na GM-21 e na GM-23), e o orquestrador copia o arquivo. Validação: `validarPlano` e `conferirExecutavel` do CLI 2.5.0 dão `ok` (script `.claude-tmp/gm24/validar-plano.mjs`); tirar a dep T6 da T2 faz o `validarPlano` recusar por `instalar.test.sh`.

PBI: GM-24 (Enabler) · Epic: não vinculado · Iniciativa: não vinculado (D-G39, `spec:3`) · Versão 2.6.0 (REQ-VRS-1).

**Goal:** quem roda uma versão do plugin atrás da última release vê 1 linha com o comando exato (escopo e pasta de config certos), o doctor diz o mesmo pelo mesmo cache, e o onboarding oferece ligar o auto-update nativo (`spec:9-11`, `:63-68`).

**Architecture:** uma função de pasta de config (`gates/lib/config-claude.mjs`) usada pelo cartão, pelo `SubagentStop`, pelo aviso, pelo doctor e pela oferta. Um módulo novo `gates/scripts/aviso-update.mjs` com funções puras (escolha da release, semver, cache, instalação em uso, comando) e a CLI `--renovar`, que o cartão dispara destacado (`spawn` com `stdio: 'ignore'`, `unref`). O cartão e o doctor só leem o cache. A oferta é o subcomando `onboarding.mjs autoupdate`, num módulo próprio.

**Tech Stack:** Node ≥ 22.18 (`fetch` global, `node --test`), bash 3.2 no `instalar.sh`. Nenhuma dependência nova.

**Spec:** `docs/superpowers/specs/2026-12-09-gm24-aviso-update-design.md`, r3, sha256 `f78dfde19a389d60c3a32eaa4151d205722bd05f59edc697624a420d91a4fa8f`, APROVADA pela Sombra r2 (`.claude-tmp/gm24/sombra-spec-r2.md` §4). **Ninguém edita a spec:** qualquer byte invalida a aprovação. Os MINOR n1, n2 e n3 da r2 estão neste plano, nas tasks donas (ver "MINOR da Sombra r2").

## Pré-condições (antes da 1ª linha de código)

- O dono digita `/gabarito-mestre:aprovar` sobre a spec no sha acima. O estado se lê no diário (`grep spec.aprovada .harness/entregas/GM-24/events.*`), nunca pelo `proxima`.
- Orquestrador em `enabler/GM-24-aviso-update` antes de todo `abrir` (`git branch --show-current`).
- T0 medida e relatório em `.claude-tmp/gm24/t0-relatorio.md` antes do despacho de T1, T5 e T6. O orquestrador anota no brief de cada uma a variante que vale: **Q5** ⇒ plano A (env) ou plano B (`transcript_path`); **Q3** ⇒ T0-L1 ou T0-L2; **Q1/Q2/Q4** ⇒ frases. Inconclusiva ⇒ lado conservador (`spec:270`).
- Antes do 1º `integrar`: rodar o s6 na base (regra "Golden S6 de repo real", `processo-orquestrador.md`).

## Global Constraints

- Caminhos relativos a `plugins/gabarito-mestre/`, salvo `README.md`, `CHANGELOG.md`, `docs/` e `.claude-tmp/` da raiz (`spec:15`). Testes de `gates/` rodam de `gates/`.
- **Anti-objetivos (`spec:79-83`), valem em toda task:** nenhum `await` de rede no caminho do hook; toda falha é silêncio (sem linha, sem `systemMessage`, exit 0); o GET não leva `Authorization`, `Cookie` nem query além de `per_page`; `GH_TOKEN`, `GITHUB_TOKEN` e `gh auth` nunca são lidos; `User-Agent` exatamente `gabarito-mestre-aviso-update`; nada vai a telemetria nem ao diário; nada roda `claude plugin update` nem `claude plugin marketplace update`; a única escrita em settings do usuário é a da T5 com `--sim`.
- **Orçamento do cartão não muda:** `MAX_LINHAS = 40`, `LIMITE_CONTEXTO = 4329`, `systemMessage` ≤ 3 linhas × 160 (`spec:88`).
- **Fixtures genéricas** (`spec:96`): `gabarito-mestre@gabarito-mestre`, projeto `<tmp>/proj`, pasta de config `<tmp>/cfg-b`. Nenhum caminho pessoal.
- **Testes sem rede:** servidor `node:http` em `127.0.0.1` no próprio teste; cache em `tmp`. Teste que liga o aviso passa ao filho `GABARITO_AVISO_UPDATE` ausente ou `1`, `GABARITO_RELEASES_URL`, `GABARITO_CACHE_RELEASE`, e **apaga `CI` do env do filho** (m2 e n2). Todo o resto da suíte roda com `GABARITO_AVISO_UPDATE=0` (T2).
- **Testes que ligam `CLAUDE_CONFIG_DIR`** fixam o valor; testes que não o querem passam `CLAUDE_CONFIG_DIR: ''` ao filho (F18).
- **Reproduz × regressão (P15):** reproduz falha na base `bf34b16f` e passa com a mudança; o implementador cola o vermelho no relato. Regressão: cada cláusula negativa tem teste, com troca de valor antes do commit. Asserção lê cada campo produzido.
- **P19:** os leitores que fixam o comportamento antigo estão no escopo, marcados "só fixture" ou "muda asserção". Mudança de asserção é nomeada no commit com o REQ que a autoriza.
- **P9:** cada task nomeia 1 teste pelo adaptador real (coluna P9 de `spec:276-284`).
- **P16:** implementador roda os testes dos arquivos tocados, os que leem esses arquivos (`git grep -l <nome> gates/test hooks/test`), `bash scripts/test/texto.test.sh` e `bash scripts/test/mod-test.sh` (rc 0, `processo-orquestrador.md`, "Suíte do mod no brief"). A suíte inteira roda 1× no `integrar`. Nenhuma task muda pouso, teto, emenda ou estado do loop: `claude plugin test .` fora do `mod-test.sh` não é exigido.
- TMPDIR de teste em `$(getconf DARWIN_USER_TEMP_DIR)`, nunca em `.claude-tmp/`. Ninguém roda `env`, `printenv` ou `set`; variável se lê pelo nome. Documento por Write/Edit, nunca heredoc.
- Commits `tipo(GM-24): …` (Conventional Commits; WIP como `feat(GM-24): WIP …`), com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`, `git add` por caminho, sem `git stash`, sem push.

## Review Focus

Entradas que a spec implica e que nenhum teste de REQ fixa sozinho; cada uma tem o teste na task dona.

1. **Hook disparado em rajada (startup + clear + compact em segundos) com o cache vencido:** espera-se no máximo 2 GETs e nenhum processo vivo além de 12 s. Teste `rajada-de-cartoes-um-refresh` na T3.
2. **Cache gravado por versão futura do gabarito (`formato: 2`) ou com campos extras:** espera-se silêncio, não crash nem aviso falso. Teste `cache-formato-desconhecido-vale-ausente` na T2.
3. **`installed_plugins.json` ausente, ilegível, ou com `plugins[<chave>]` que não é lista:** espera-se silêncio no cartão e `não conferido: instalação não identificada` no doctor. Teste `installed-ilegivel-silencio` na T2 e `doctor-installed-ilegivel` na T4.
4. **Projeto com espaço, acento ou symlink no caminho (`/tmp/x y/proj`, `/var` × `/private/var`):** espera-se o escopo `project` achado por `realpath`. Teste `escopo-project-caminho-com-espaco-e-symlink` na T2.
5. **Versão em uso `2.10.0` contra `ultima` `2.9.0` e prerelease em uso (`2.6.0-alpha.1` × `2.6.0`):** espera-se silêncio no 1º e aviso no 2º. Teste `semver-numerico-e-prerelease-atras-da-final` na T2.

## MINOR da Sombra r2 (onde entraram)

| MINOR | Task | Como |
|---|---|---|
| n1: ordem dos interruptores | T2 (função), T4 (doctor) | `avaliarUpdate` confere `GABARITO_AVISO_UPDATE=0` **antes** de `CI`. Com os dois, o motivo é `aviso desligado`. Testes `interruptor-desligado-vence-ci` (T2) e `doctor-desligado-e-ci-diz-desligado` (T4) |
| n2: apagar `CI` do filho também no cartão e no doctor | T3, T4 | Helper de env dos testes novos de T3 e T4 faz `delete env.CI`. Teste-sentinela `reproduz-com-ci-no-pai` em cada task: roda o reproduz principal com `CI=true` no `process.env` do teste e confere que a linha (T3) ou `found: false` (T4) aparece |
| n3: plano A sem env ⇒ conta padrão, `certo: true` | T1 (função), T5 (oferta) | `dirConfigClaude({})` ⇒ `{ dir: HOME/.claude, certo: true }` no plano A. Testes `config-dir-ausente-plano-a-certo` (T1) e `autoupdate-conta-padrao-grava` (T5, só em T0-L1) |

## Mapa REQ → task

| REQ | Task | Spec (r3) |
|---|---|---|
| Q1 a Q5 (medição) | T0 | `:258-272` |
| REQ-CFG-1 | T1 | `:103-120` |
| REQ-UPD-1, UPD-2 | T2 | `:124-176` |
| REQ-UPD-3 | T3 | `:180-194` |
| REQ-UPD-4 | T4 | `:198-213` |
| REQ-UPD-5 | T5 | `:217-230` |
| REQ-UPD-6, DOC-1 | T6 | `:232-246` |
| REQ-VRS-1 | T7 | `:250-254` |

## Grafo

| Onda | Task (deps) | Observação |
|---|---|---|
| 0 | T0 (—) | só mede, `.claude-tmp/gm24/` |
| 1 | T1 (T0), T6 (T0) | disjuntas |
| 2 | T2 (T1, T6) | `instalar.test.sh` depois da T6 |
| 3 | T3 (T0, T1, T2), T4 (T2), T5 (T0, T1, T2) | disjuntas |
| 4 | T7 (todas) | manifestos, CHANGELOG, backlog |

Diferenças contra a tabela da spec (`spec:292-311`), todas de escopo (P19), sem REQ novo, sem mudar onda:
- **T2 depende também da T6** e ganha `scripts/test/instalar.test.sh`: o `instalar.sh` roda o doctor (`instalar.sh:142`), e o CI roda `instalar.test.sh` direto (`ci.yml:75`). A T2 exporta `GABARITO_AVISO_UPDATE=0` nele. O `texto.test.sh` não roda cartão nem doctor (`git grep -n "harness-doctor\|cartao" scripts/test/texto.test.sh` = só leitura de arquivo), então não muda na T2.
- **T5 depende também da T2:** a oferta usa `instalacaoEmUso` para achar o nome do marketplace (`<chave>` depois do `@`). Não muda a onda.
- **T5 não toca `entrypoint-guard.test.mjs`:** `onboarding-autoupdate.mjs` não tem CLI própria (entra pelo `onboarding.mjs`, como o `onboarding-foco.mjs`). Assim só a T2 é dona dele.
- **T3** ganha `gates/test/cartao-entrega-branch.test.mjs` (só confere: roda o hook com `...process.env`, `:46`). **T4** ganha `harness-doctor-loop.test.mjs` e `harness-doctor-nivel.test.mjs` (só confere: `doctor-fix-sem-comando` `:763-768` proíbe `.mjs`, `node `, `--set` no `fix` estático; integridade `:231-244`).
- **Goldens do doctor e do onboarding:** `git grep -n "CHECKS\|resultados.length" gates/test/harness-doctor-*.test.mjs` mostra só busca por `id` e integridade; nenhum teste conta itens. `s6-gabarito.json` e `golden-perguntas-2.0.0.json` não rodam o doctor. A T4 não os toca. Se precisar, entra por emenda **depois da T5** (m10).

**Gate de fase (contagem):**
- T0: 5 vereditos com número, ou "inconclusiva" com o motivo.
- T1: 7 testes (2 reproduz, 5 regressão, com n3) + P9 + MC1-a, b, c.
- T2: 26 testes (16 reproduz, 10 regressão, com n1 e Review Focus 2-5) + P9 + MU1-a a e, MU2-a a d + prova sem rede.
- T3: 12 testes (8 reproduz, sentinela n2, 3 regressão, com Review Focus 1) + 2 cenários P9 + MU3-a, b, c, MU1-e.
- T4: 12 testes (3 reproduz, 9 regressão, com n1, n2 e Review Focus 3) + P9 + MU4-a, b.
- T5: 8 testes (3 reproduz, n3, 4 regressão) + P9 + MU5-a, b.
- T6: 4 checagens (`instalar.test.sh` 2, `texto.test.sh` 2).
- T7: versões, `[2.6.0]`, MV1-a, prova sem rede final.

**Entrega completa** = 8 tasks + fumaça de `spec:286` colada no PR + CI verde no PR para `next`.

**Modelo:** T0 `gabarito-spike` (Sonnet). Opus 5.5: T2 (rede, processo destacado, segurança), T3 (tempo do hook), T5 (escrita em settings do usuário). Sonnet: T1, T4. Haiku ou Sonnet: T6, T7. Review de task: Opus 5.5, instância nova. Review final: Fable.

**Estimativa (hipótese):** 8 tasks, 5 ondas, até 3 frentes na onda 3. Base GM-21: mediana ~39 min por task, faixa 9–109 min. A faixa vai ao dono depois da onda 1.

---

### Task 0: Spike Q1 a Q5

**Onda 0. Depende de:** nada. **Agente:** `gabarito-spike`, config isolada (`CLAUDE_CONFIG_DIR` e `HOME` temporários, nunca as pastas do dono). **Saída:** `.claude-tmp/gm24/t0-relatorio.md` (não versionado), veredito CONFIRMADA, REFUTADA ou INCONCLUSIVA com número por pergunta.

**Files:** nenhum do repo. `plano.json` T0: só `.claude-tmp/gm24/t0-relatorio.md`. A T0 fecha sem commit, pelo caminho das spikes anteriores (`iniciar --executor orquestrador`), registrado no diário.

- [ ] **Montar:** marketplace local (`git init` em `tmp`) com o plugin de teste em 2 versões (`1.0.0` e `1.0.1`), instalado em `--scope user` e em `--scope project` num projeto `tmp`.
- [ ] **Q1:** auto-update ligado; publicar `1.0.1`; abrir sessão dentro e fora do projeto; anotar a versão de cada instalação em `installed_plugins.json` depois.
- [ ] **Q2:** ligar em `CLAUDE_CONFIG_DIR=A`; conferir em `B` (chave e comportamento).
- [ ] **Q3:** onde se liga e a chave exata (hipótese `extraKnownMarketplaces.<m>.autoUpdate: true` no `settings.json` da pasta de config); se for só `/plugin`, o caminho exato na interface e o arquivo que ela grava.
- [ ] **Q4:** com o auto-updater do Claude Code desligado, o plugin atualiza sem `FORCE_AUTOUPDATE_PLUGINS=1`?
- [ ] **Q5:** hook `SessionStart` e `SubagentStop` de teste que grava `process.env.CLAUDE_CONFIG_DIR` (só se está definido e se é igual ao esperado, nunca o valor de outra variável) com a sessão aberta por `CLAUDE_CONFIG_DIR=<tmp>/cfg-b claude`; o mesmo para um comando Bash da sessão e para um filho `spawn` do hook.
- [ ] **Registrar** no relatório a variante que cada pergunta escolhe (`spec:262-270`). INCONCLUSIVA ⇒ lado conservador, e a pergunta vai a `docs/backlog.md` na T7.

### Task 1: Pasta de config do Claude Code (REQ-CFG-1)

**Onda 1. Depende de:** T0 (Q5).
**Files:**
- Create: `gates/lib/config-claude.mjs`, `gates/test/config-claude.test.mjs`
- Modify: `gates/scripts/cartao-sessao.mjs:288` (e, no plano B, `interpretarEntrada` `:380-392` e `montarSaidaHook` `:529-533` para repassar `transcriptPath` a `coletar`); `gates/scripts/uso-subagent.mjs:73-83`
- Test (muda): `gates/test/uso-subagent.test.mjs` (só fixture: `:69` `rodar` passa `CLAUDE_CONFIG_DIR: ''` antes do `...env`; `:172`, `:260` idem; `comHome` `:133-137` zera e restaura `CLAUDE_CONFIG_DIR` junto com `HOME`); `gates/test/cartao-sessao.test.mjs` (só os casos novos; os `spawnSync` com `GABARITO_INSTALLED_PLUGINS` ficam como estão)

**Interfaces:**
- Produces: `dirConfigClaude(env = process.env, { transcriptPath } = {}) => { dir: string, certo: boolean }`.
  - Plano A: `env.CLAUDE_CONFIG_DIR` absoluto, sem `\0` ⇒ `{ dir: env, certo: true }`. Ausente ou `''` ⇒ `{ dir: join(homedir(), '.claude'), certo: true }` (**n3**). Relativo ou com `\0` ⇒ `{ dir: HOME/.claude, certo: false }` (c, do planejador: não se sabe onde o Claude Code lê).
  - Plano B: env válido ⇒ como no A. Senão, `transcriptPath` cujo `realpath` tem um ancestral `<X>/projects/` e `<X>/plugins/installed_plugins.json` existe ⇒ `{ dir: X, certo: true }`. Senão `{ dir: HOME/.claude, certo: false }`. CLIs (doctor, onboarding) não passam `transcriptPath`.
  - Nunca lança.
- Produces: `ehConfigPadrao(dir: string, home = homedir()) => boolean` (`realpath` quando existir; senão comparação textual de `resolve`).
- Produces (só plano B): `interpretarEntrada(texto)` ganha o campo `transcriptPath: string | null` (de `transcript_path`); `coletar(cwd, pluginRoot, opts)` aceita `opts.transcriptPath`.

- [ ] **Step 1: testes que falham** em `config-claude.test.mjs` e nos dois arquivos de teste:
  - `config-dir-installed-plugins`: `CLAUDE_CONFIG_DIR=<tmp>/cfg-b` com `superpowers@x` no `installed_plugins.json` de lá e `HOME` sem ele; `coletar` sem `opts.installedPlugins` ⇒ `ctx.superpowers === 'presente (c)'` (no plano B: `opts.transcriptPath = <tmp>/cfg-b/projects/p/x.jsonl`).
  - `subagent-transcript-config-dir`: `uso-subagent.mjs` real por stdin, `CLAUDE_CONFIG_DIR=<tmp>/cfg-b`, transcript em `<tmp>/cfg-b/projects/p/x.jsonl` ⇒ diário lido por `dist/diario.js` tem `custo.medicao` (é a P9).
  - `config-dir-vazio-usa-home`: `{CLAUDE_CONFIG_DIR: ''}` ⇒ `dir === join(HOME, '.claude')`.
  - `config-dir-relativo-usa-home`: `'cfg-b'` ⇒ `dir === join(HOME, '.claude')` e `certo === false`.
  - `config-dir-ausente-plano-a-certo` (**n3**): `{}` ⇒ `{ dir: join(HOME, '.claude'), certo: true }` (plano A). No plano B o mesmo teste afirma `certo: false` sem `transcriptPath` e `certo: true` com um válido.
  - `subagent-fora-do-config-dir-recusa`: mesmo transcript sob `HOME/.claude/projects` com `CLAUDE_CONFIG_DIR=<tmp>/cfg-b` ⇒ sem `custo.medicao`.
  - `installed-plugins-env-precede`: `GABARITO_INSTALLED_PLUGINS` e `opts.installedPlugins` vencem `CLAUDE_CONFIG_DIR`.
- [ ] **Step 2:** rodar `node --test test/config-claude.test.mjs test/uso-subagent.test.mjs test/cartao-sessao.test.mjs`; esperado: os 2 reproduz em vermelho, as regressões verdes. Colar o vermelho no relato.
- [ ] **Step 3:** implementar `dirConfigClaude` e `ehConfigPadrao`; trocar `cartao-sessao.mjs:288` por `join(dirConfigClaude(process.env, { transcriptPath: opts.transcriptPath }).dir, 'plugins', 'installed_plugins.json')`; `caminhoValido` de `uso-subagent.mjs` usa `realpath(join(dirConfigClaude(process.env, { transcriptPath: <agent_transcript_path> }).dir, 'projects'))`, mesma regra de separador.
- [ ] **Step 4:** os 3 arquivos verdes; `bash scripts/test/texto.test.sh` e `bash scripts/test/mod-test.sh` rc 0.
- [ ] **Step 5:** mutações MC1-a (ignorar o env), MC1-b (aceitar relativo), MC1-c (`uso-subagent` volta ao caminho fixo), mais `n3-a` (ausente ⇒ `certo: false` no plano A ⇒ cai `config-dir-ausente-plano-a-certo`); cada uma derruba o teste nomeado.
- [ ] **Step 6:** commit `fix(GM-24): CLAUDE_CONFIG_DIR no cartão e no SubagentStop (REQ-CFG-1)`.

### Task 2: Última release, cache e comando (REQ-UPD-1, UPD-2)

**Onda 2. Depende de:** T1, T6.
**Files:**
- Create: `gates/scripts/aviso-update.mjs`, `gates/test/aviso-update.test.mjs`
- Modify: `gates/package.json` (só `scripts.test`, `test:mjs`, `test:ts`: prefixo `GABARITO_AVISO_UPDATE=0`), `scripts/test/mod-test.sh` (`export GABARITO_AVISO_UPDATE=0` antes do comando), `hooks/test/_comum.mjs` (`cleanEnv` põe `GABARITO_AVISO_UPDATE: '0'` antes do `...env` do chamador), `scripts/test/instalar.test.sh` (`export GABARITO_AVISO_UPDATE=0` no topo), `gates/test/entrypoint-guard.test.mjs` (entrada nova para `aviso-update.mjs`)
- Modify (Emenda 1, Sombra): `gates/test/package.test.mjs:136` (asserção exata de `scripts.test` passa a esperar o prefixo; `:192` intocado salvo falha medida). Arquivo segue T2 → T7.

**Interfaces:**
- Consumes: `dirConfigClaude`, `ehConfigPadrao` (T1); `ehEntrypoint` de `gates/lib/cli.mjs:18`; `resolverRaiz` de `cartao-sessao.mjs:65` (ou `raizDoRepo` de `lib/git.mjs`).
- Produces (todas exportadas de `aviso-update.mjs`):
  - `compararSemver(a: string, b: string) => -1 | 0 | 1`, precedência de prerelease do SemVer (`2.6.0-alpha.1 < 2.6.0`), comparação numérica.
  - `escolherUltima(releases: unknown, nome: string) => { ultima, tag, url } | null` (regra de `spec:130`).
  - `caminhoCache(env) => string` (`GABARITO_CACHE_RELEASE` ou `${XDG_CACHE_HOME:-$HOME/.cache}/gabarito-mestre/ultima-release.json`).
  - `lerCache(arquivo) => Cache | null` (`Cache = { formato: 1, ultima, tag, url, consultadoEm, tentativaEm }`; qualquer outro `formato`, JSON ruim, forma errada, `ultima` fora de `^\d+\.\d+\.\d+$` e não `null` ⇒ `null`).
  - `precisaRenovar(cache: Cache | null, agoraMs: number) => boolean` (24 h / 1 h / futuro > 1 h = ausente).
  - `urlDaFonte(pluginJson: object, env) => string | null` (`repository` `https://github.com/<a>/<b>`; override `GABARITO_RELEASES_URL` só nas 3 formas de `spec:127`).
  - `renovar({ arquivo, url, nome, timeoutMs, agora }) => Promise<void>` (corpo do `--renovar`: `tentativaEm` antes do GET, `AbortSignal.timeout`, stream com teto de 1 MiB, tmp + `rename`).
  - `dispararRenovacao({ spawner = spawn, env = process.env }) => void` (env do filho só com `PATH`, `HOME`, `XDG_CACHE_HOME`, `GABARITO_CACHE_RELEASE`, `GABARITO_RELEASES_URL`, e `GABARITO_RELEASE_TIMEOUT_MS` só quando a URL é loopback; `detached: true`, `stdio: 'ignore'`, `.unref()`; exceção engolida).
  - `raizesDoProjeto(cwd) => string[]` (`resolverRaiz(cwd)` e `dirname(realpath(git rev-parse --git-common-dir))`, sem repetidos; sem git, só a 1ª).
  - `instalacaoEmUso({ installed: unknown, nome: string, pluginRoot: string, raizes: string[] }) => { chave, escopo: 'user'|'project'|'local', projectPath: string|null, versao: string } | null` (regra de `spec:161-165`; `project` vence `user`).
  - `montarComando({ chave, escopo, config: { dir, certo }, home }) => { comando: string, ondeRodar: 'conta'|'projeto', configIncerta: boolean } | null` (`--scope` sempre; prefixo só quando `!ehConfigPadrao(dir)` e `certo`; caracteres proibidos ⇒ `null`).
  - `avaliarUpdate({ pluginRoot, cwd, agora = Date.now(), env = process.env, renovar = false, spawner, installedPlugins, transcriptPath }) => Avaliacao`, com `Avaliacao` = `{ estado: 'nao-conferido', motivo }` | `{ estado: 'em-dia', emUso, ultima }` | `{ estado: 'atras', emUso, ultima, horasCache, chave, escopo, comando, ondeRodar, configIncerta, installed }`. Ordem dos interruptores (**n1**): `GABARITO_AVISO_UPDATE === '0'` ⇒ `motivo: 'aviso desligado'`; depois `CI` definido ⇒ `'CI'`; depois `sem plugin.json`, `versão ilegível`, `sem cache de release` (com `renovar` ⇒ `dispararRenovacao`), `sem release válida`, `instalação não identificada`. Cache vencido mas legível segue avaliando e dispara a renovação. Nunca lança.
  - `instalacoesAtras({ installed, nome, ultima, excluirChave, excluirInstallPath }) => Array<{ escopo, projectPath, versao, existe: boolean }>` (para a T4).
  - CLI: `node aviso-update.mjs --renovar`, guardada por `ehEntrypoint`; 1ª instrução arma `setTimeout(() => process.exit(0), 12_000)` sem `unref`; nunca imprime.

- [ ] **Step 1: testes que falham** em `aviso-update.test.mjs` (servidor `node:http` em `127.0.0.1`, env do filho sem `CI`):
  - `release-filtra-prefixo-draft-prerelease`: lista de `spec:148` ⇒ `ultima === '2.5.1'`, `tag === 'gabarito-mestre--v2.5.1'`.
  - `release-semver-nao-latest`: `spec:149` ⇒ `'2.5.0'`.
  - `cache-24h-e-recuo-1h`: 23 h ⇒ `false`; 25 h ⇒ `true`; 25 h com `tentativaEm` de 30 min ⇒ `false`.
  - `renovar-falha-nao-apaga`: servidor 500 ⇒ `ultima` e `consultadoEm` iguais aos de antes, `tentativaEm` novo.
  - `renovar-servidor-mudo-sai`: servidor que segura a conexão, `GABARITO_RELEASE_TIMEOUT_MS=500` ⇒ filho sai em ≤ 15 s com `tentativaEm` gravado.
  - `renovar-sem-token-ua-generico`: pai com `GH_TOKEN=x`, `GITHUB_TOKEN=y`, `dispararRenovacao` real ⇒ servidor registra sem `authorization` nem `cookie`, `user-agent === 'gabarito-mestre-aviso-update'`, `accept === 'application/vnd.github+json'`, path `.../releases?per_page=100`.
  - `renovar-lock-um-get`: 2 `--renovar` simultâneos ⇒ servidor conta ≤ 2.
  - `escopo-project-por-projectPath`, `escopo-user-fora-do-projeto` (F7, `spec:171-172`).
  - `comando-config-dir-home`: `{dir: HOME/.cfg-b, certo: true}` ⇒ começa com `CLAUDE_CONFIG_DIR="$HOME/.cfg-b" claude plugin update gabarito-mestre@gabarito-mestre --scope`.
  - `comando-config-dir-fora-home`: `<tmp>/cfg-b` ⇒ `CLAUDE_CONFIG_DIR='<tmp>/cfg-b' claude plugin update …`.
  - `comando-scope-sempre`: escopo `user` ⇒ termina em `--scope user`.
  - `semver-prerelease-nao-atras`: em uso `2.6.0-alpha.1`, `ultima 2.5.0` ⇒ `em-dia`.
  - `semver-numerico-e-prerelease-atras-da-final` (Review Focus 5): `2.10.0` × `2.9.0` ⇒ `em-dia`; `2.6.0-alpha.1` × `2.6.0` ⇒ `atras` (é o caso de MU2-d).
  - `escopo-project-caminho-com-espaco-e-symlink` (Review Focus 4): projeto em `<tmp>/x y/proj` alcançado por symlink ⇒ `escopo === 'project'`.
  - `interruptor-desligado-vence-ci` (**n1**): `{GABARITO_AVISO_UPDATE: '0', CI: 'true'}` ⇒ `motivo === 'aviso desligado'`; `{CI: 'true'}` ⇒ `'CI'`.
  - Regressão: `cache-corrompido-vale-ausente`, `cache-futuro-vale-ausente`, `cache-formato-desconhecido-vale-ausente` (Review Focus 2: `formato: 2` ⇒ `null`), `ci-nao-renova` (spawner espião chamado 0 vezes), `aviso-desligado-nao-renova`, `plugin-dir-sem-entrada-silencio`, `managed-silencio`, `caminho-com-aspas-silencio` (`dir` com `'`, `"`, `$`, `` ` ``, `\` ⇒ `montarComando === null`), `igual-ou-a-frente-silencio`, `installed-ilegivel-silencio` (Review Focus 3: ausente, JSON ruim, `plugins[k]` não lista ⇒ `instalação não identificada`).
  - P9 `renovar-real-ate-comando`: `node aviso-update.mjs --renovar` real contra o servidor ⇒ `lerCache` ⇒ `avaliarUpdate` ⇒ `comando` exato.
  - `entrypoint-guard.test.mjs`: `{ arquivo: 'aviso-update.mjs', args: ['--renovar'] }` com env `GABARITO_CACHE_RELEASE=<tmp>/c.json` e `GABARITO_RELEASES_URL` para porta fechada; a assinatura (a) é o arquivo de cache com `tentativaEm` (o script não imprime; o teste confere o arquivo em vez da saída). (b) importar não grava nada.
- [ ] **Step 2:** `node --test test/aviso-update.test.mjs test/entrypoint-guard.test.mjs`; esperado vermelho por módulo ausente.
- [ ] **Step 3:** implementar `aviso-update.mjs` pelas interfaces acima. Lock opcional (`<cache>.lock`, `O_EXCL`, > 60 s abandonado); o aceite é `renovar-lock-um-get`.
- [ ] **Step 4:** ligar `GABARITO_AVISO_UPDATE=0` em `package.json`, `mod-test.sh`, `_comum.mjs`, `instalar.test.sh`. Rodar os testes tocados, `node --test ../hooks/test/*.test.mjs`, `bash scripts/test/instalar.test.sh`, `bash scripts/test/texto.test.sh`, `bash scripts/test/mod-test.sh` (rc 0).
- [ ] **Step 5: prova sem rede** (aceite de `spec:154`, não versionada): subir um servidor contador em `127.0.0.1:<p>` (`node -e` com `http.createServer` que soma 1 por pedido e responde o total em `/contagem`); com `GABARITO_RELEASES_URL=http://127.0.0.1:<p>/r` e `GABARITO_CACHE_RELEASE=<tmp>/prova.json` exportados, rodar cada comando de teste do `ci.yml` (`cd gates && npm test`; `node --test hooks/test/*.test.mjs`; `bash scripts/test/instalar.test.sh`; `bash scripts/test/texto.test.sh`; `MOD_TEST_TIMEOUT=300 bash scripts/test/mod-test.sh`). Esperado: contador `0`, `<tmp>/prova.json` inexistente, e `ls -la "$HOME/.cache/gabarito-mestre"` igual antes e depois. Colar os 3 números no relato.
- [ ] **Step 6:** mutações MU1-a (aceitar prerelease), MU1-b (1º da lista), MU1-c (sem recuo), MU1-d (env inteiro ao filho), MU2-a (escopo pela 1ª entrada), MU2-b (sem `--scope user`), MU2-c (prefixo sempre), MU2-d (comparação textual), `n1-a` (`CI` antes do desligado ⇒ cai `interruptor-desligado-vence-ci`). MU1-e fica para a P9 da T3.
- [ ] **Step 7:** commit `feat(GM-24): cache da última release e comando de update (REQ-UPD-1, UPD-2)`.

### Task 3: Linha no cartão e na mensagem (REQ-UPD-3)

**Onda 3. Depende de:** T0 (Q5), T1, T2.
**Files:**
- Modify: `gates/scripts/cartao-sessao.mjs` (`coletar` `:208-216` antes do `return` de `semOnboarding`; `montarCartao` linha `Harness:` `:360-361`; `montarSaidaHook` `:664-667` e o ramo sem onboarding)
- Create: `gates/test/cartao-aviso-update.test.mjs` (P9 pelo `hooks/session-card.sh`)
- Test (muda): `gates/test/cartao-sessao.test.mjs` (casos novos; `:221`, `:258`, `:552`, `:585` ficam iguais e rodam com o aviso desligado pelo `npm test`)
- Test (só confere): `hooks/test/sessao.test.mjs` (G9, `:145`; desligado pelo `cleanEnv` da T2), `gates/test/cartao-entrega-branch.test.mjs` (`:46`)

**Interfaces:**
- Consumes: `avaliarUpdate` (T2) com `renovar: true` e `spawner: opts.spawner`; `opts.transcriptPath` (T1, plano B).
- Produces: `ctx.aviso: { emUso, ultima, comando, ondeRodar, configIncerta } | null` (só quando `estado === 'atras'` e `comando !== null`). Texto fixo (decisão do planejador dentro de `spec:182-183`):
  - `onde` = `''` | ` neste projeto` (escopo `project`/`local`) | ` na pasta de config em uso` (`configIncerta`) | ` neste projeto, na pasta de config em uso`.
  - Linha `Harness:` com onboarding: `plugin <v>` vira `plugin <emUso> atrás da <ultima> — rode<onde>: <comando>`; o ` · rode instalar.sh --atualizar` de hoje vem depois quando instalado ≠ plugin.
  - 3ª linha da `systemMessage`: `Plugin <emUso> atrás da <ultima> · rode<onde>: <comando>`; > 160 ⇒ `Plugin <emUso> atrás da <ultima> · comando no cartão da sessão`.
  - Sem onboarding e > 160: `additionalContext` = `LINHA_SEM_ONBOARDING` + `\n` + `GABARITO: plugin <emUso> atrás da <ultima> — rode<onde>: <comando>`.

- [ ] **Step 1: testes que falham** (helper de env: `{ ...process.env, HOME: <tmp>/home, CLAUDE_CONFIG_DIR: '', GABARITO_AVISO_UPDATE: '1', GABARITO_CACHE_RELEASE, GABARITO_RELEASES_URL }` e `delete env.CI`, **n2**; os casos de outra pasta de config passam `CLAUDE_CONFIG_DIR: <tmp>/cfg-b`):
  - `cartao-aviso-user`: cache `ultima 2.6.0`, plugin `2.5.0`, escopo user ⇒ `linha(L,'Harness:') === 'Harness: instalado 2.5.0 · plugin 2.5.0 atrás da 2.6.0 — rode: claude plugin update gabarito-mestre@gabarito-mestre --scope user'` e 3ª linha da mensagem `Plugin 2.5.0 atrás da 2.6.0 · rode: claude plugin update gabarito-mestre@gabarito-mestre --scope user` (`spec:185`; pasta de config padrão, sem prefixo).
  - `cartao-aviso-project-neste-projeto`: escopo project ⇒ `— rode neste projeto: … --scope project`.
  - `cartao-aviso-sem-onboarding`: sem onboarding ⇒ `additionalContext === LINHA_SEM_ONBOARDING` e mensagem com o aviso na 3ª linha.
  - `mensagem-aviso-160-cai-para-cartao`: pasta de config longa ⇒ 3ª linha `… · comando no cartão da sessão`, comando inteiro na `Harness:`; sem onboarding ⇒ 2ª linha `GABARITO: plugin …` no `additionalContext`.
  - `cartao-vencido-dispara-sem-esperar`: cache vencido ⇒ spawner injetado chamado 1 vez, `coletar` volta sem esperar a promessa.
  - `harness-aviso-e-instalar-atualizar-juntos` (m6): instalado `2.4.0`, plugin `2.5.0`, `ultima 2.6.0` ⇒ `… — rode: <cmd> · rode instalar.sh --atualizar`.
  - `aviso-em-worktree-acha-project` (m12): cwd em `<proj>/.harness/worktrees/1` (worktree git real), `projectPath = <proj>` ⇒ escopo project.
  - `reproduz-com-ci-no-pai` (**n2**): `process.env.CI = 'true'` no teste; o helper apaga do filho ⇒ `cartao-aviso-user` continua passando.
  - `rajada-de-cartoes-um-refresh` (Review Focus 1): 3 `session-card.sh` reais em sequência rápida (startup, clear, compact) com cache vencido e servidor que conta ⇒ contador ≤ 2 e nenhum pid de `aviso-update.mjs --renovar` vivo depois de 15 s.
  - Regressão: `cartao-sem-aviso-igual` (1 caso por causa: ausente, vencido, corrompido, `ultima: null`, igual, `GABARITO_AVISO_UPDATE=0`, `CI=1`, não identificada ⇒ cartão e mensagem byte a byte iguais aos de hoje), `corte-preserva-linha-harness` (60 envelhecidos + aviso ⇒ `Harness:` sobrevive ao corte), `aviso-nunca-com-segredo` (comando passa por `semSegredo`).
- [ ] **Step 2:** vermelho dos 8 reproduz no relato.
- [ ] **Step 3:** implementar; `avaliarUpdate` dentro de `try` em `coletar`, exceção ⇒ `aviso = null`.
- [ ] **Step 4: P9** em `cartao-aviso-update.test.mjs`: `bash hooks/session-card.sh` real por stdin, `.harness/doctor-cache.json` válido (helper `cacheDoctor(1)` de `cartao-sessao.test.mjs:406`), cache vencido, servidor que segura a conexão, **sem** `GABARITO_RELEASE_TIMEOUT_MS` (prazo de 10 s, MAJOR-2) ⇒ parede ≤ 3 s e pid do filho some em ≤ 15 s. 2º cenário: servidor responde `2.6.0` ⇒ 1º hook sem a linha; cache aparece em ≤ 5 s (sondagem de 100 ms); 2º hook com a linha.
- [ ] **Step 5:** verdes os arquivos tocados, `node --test ../hooks/test/*.test.mjs`, `texto.test.sh`, `mod-test.sh` rc 0.
- [ ] **Step 6:** mutações MU3-a (aviso só com onboarding), MU3-b (`await` do refresh ⇒ P9 > 3 s), MU3-c (sem `rode` ⇒ cai o corte), MU1-e (`stdio: 'inherit'` em `dispararRenovacao` ⇒ P9 ≥ 10 s).
- [ ] **Step 7:** commit `feat(GM-24): aviso de plugin atrás no cartão de sessão (REQ-UPD-3)`.

### Task 4: Item do doctor (REQ-UPD-4)

**Onda 3. Depende de:** T2.
**Files:**
- Modify: `gates/scripts/harness-doctor.mjs` (`CHECKS` `:511`, item novo perto dos `warn` `:1137-1190`; `run(root, overrides)` `:1573` aceita `overrides.pluginRoot` e `overrides.env`)
- Create: `gates/test/harness-doctor-aviso-update.test.mjs`
- Test (só confere): `gates/test/harness-doctor-loop.test.mjs` (`doctor-fix-sem-comando`), `gates/test/harness-doctor-nivel.test.mjs` (integridade)

**Interfaces:**
- Consumes: `avaliarUpdate` com `renovar: false` e `instalacoesAtras` (T2); `dirConfigClaude` (T1) sem `transcriptPath`; `limpa` (`:415`).
- Produces: `{ id: 'plugin-atras-da-release', rule: 'REQ-UPD-4', level: 'warn', kind: 'scan', label: 'plugin em uso na última release', fix: 'atualize o plugin com claude plugin update e o --scope da instalação — é aviso: não muda o nível nem quebra o CI', detect }`. O `fix` estático não cita `.mjs`, `node ` nem `--set`. `detect` devolve `found`, `evidence` e, quando atrás, `fix` com o comando.
  - `nao-conferido` ⇒ `{ found: true, evidence: 'não conferido: <motivo>' }`, com os motivos de T2 (ordem n1).
  - `atras` ⇒ `found: false`, `evidence` = `em uso <v> · última <u> (cache de <h> h)` e, com `certo`, `; outras N instalações nesta conta atrás da <u>: <escopo> <projectPath limpa>…` (até 3) e `; <k> com projectPath inexistente`. Sem `certo`: sem lista, e o `fix` diz `… na pasta de config em uso`.
  - Sem `plugin.json` em `pluginRoot` (cópia em `tools/gabarito-gates`) ⇒ `não conferido: sem plugin.json`.

- [ ] **Step 1: testes que falham** (env do filho sem `CI`, **n2**):
  - `doctor-plugin-atras`: cache `2.6.0`, em uso `2.5.0` user ⇒ `found === false`, evidência começa com `em uso 2.5.0 · última 2.6.0`, `fix` contém `claude plugin update gabarito-mestre@gabarito-mestre --scope user`.
  - `doctor-outras-instalacoes`: + 2 project em `2.4.0`, 1 com `projectPath` inexistente ⇒ evidência cita as 2 e `1 com projectPath inexistente`.
  - `reproduz-com-ci-no-pai` (**n2**): `process.env.CI = 'true'` no teste, helper apaga do filho ⇒ `doctor-plugin-atras` passa.
  - Regressão: `doctor-aviso-desligado` (`não conferido: aviso desligado`, cache não lido: arquivo sem permissão de leitura não muda nada), `doctor-desligado-e-ci-diz-desligado` (**n1**: os dois ⇒ `aviso desligado`), `doctor-ci-nao-confere` (só `CI` ⇒ `não conferido: CI`), `doctor-cache-pelo-env`, `doctor-sem-cache-nao-acusa` (`não conferido: sem cache de release`), `doctor-copia-tools-nao-acusa`, `doctor-installed-ilegivel` (Review Focus 3), `doctor-atras-nao-muda-rc` (rc e `alcancado` iguais com e sem o aviso), `doctor-nao-abre-rede` (servidor contador = 0 depois de `--json`).
  - P9 `doctor-json-sobre-renovar-real`: `aviso-update.mjs --renovar` real grava o cache; `harness-doctor.mjs --json` real com `CLAUDE_CONFIG_DIR=<tmp>/cfg-b`, `installed_plugins.json` com `installPath` = `realpath` do plugin do repo ⇒ item `found: false`.
- [ ] **Step 2:** vermelho no relato.
- [ ] **Step 3:** implementar o item.
- [ ] **Step 4:** verdes `harness-doctor-*.test.mjs`, `texto.test.sh`, `mod-test.sh` rc 0.
- [ ] **Step 5:** mutações MU4-a (`level: 'fail'`), MU4-b (sem cache ⇒ `found: false`), `n1-b` (`CI` antes ⇒ cai `doctor-desligado-e-ci-diz-desligado`).
- [ ] **Step 6:** commit `feat(GM-24): doctor avisa plugin atrás da release (REQ-UPD-4)`.

### Task 5: Oferta do auto-update no onboarding (REQ-UPD-5)

**Onda 3. Depende de:** T0 (Q1 a Q4), T1, T2.
**Files:**
- Create: `gates/scripts/onboarding-autoupdate.mjs` (sem CLI própria), `gates/test/onboarding-autoupdate.test.mjs`
- Modify: `gates/scripts/onboarding.mjs:996-1010` (`autoupdate` na lista, no despacho e no texto de uso: `| autoupdate --root <d> [--sim]`), `skills/gabarito-instalar/SKILL.md:70-80` ("duas ofertas" ⇒ "três ofertas"; item 3 depois do painel)
- Test (muda): `gates/test/onboarding-skill.test.mjs` (`:166-178`: checagem nova `autoupdate-fora-de-lugar`, índice de `onboarding.mjs" autoupdate --root` > o do painel)
- Test (só confere): `gates/test/onboarding.test.mjs:754` (rc 2), `gates/test/onboarding-painel.test.mjs:207-212` (uso cita painel), `fixtures/onboarding/golden-perguntas-2.0.0.json` (sem mudança: fora do teto)

**Interfaces:**
- Consumes: `dirConfigClaude` (T1), `instalacaoEmUso` e `raizesDoProjeto` (T2), `Falha` de `onboarding-foco.mjs`.
- Produces: `ofertaAutoupdate(raiz, { env, pluginRoot }) => { ok: true, oferecer: boolean, texto, opcoes: ['sim', 'não, obrigado'], default: 'não, obrigado' }`; `gravarAutoupdate(raiz, { env, pluginRoot }) => { ok: true, gravado: boolean, frase, comoVoltar? }`.
  - Variante pela T0-Q3. **T0-L1** e `certo === true`: merge de `extraKnownMarketplaces.<marketplace>.autoUpdate: true` (ou a chave medida) em `<dir>/settings.json`, tmp + `rename`; settings ilegível, com comentário ou não objeto ⇒ `Falha` e nada gravado. **T0-L2** ou `certo === false`: `gravado: false`, `frase` com o caminho medido no `/plugin`.
  - `oferecer: false` quando a chave já vale `true` (T0-L1) ou quando a instalação não é identificada.
  - `texto` pela Q1 (`spec:223-225`); `frase` com "se você usa outra pasta de config, repita lá" quando Q2 REFUTADA ou inconclusiva.

- [ ] **Step 1: testes que falham** (`CLAUDE_CONFIG_DIR=<tmp>/cfg-b`, `pluginRoot` de fixture com `installed_plugins.json` coerente):
  - `autoupdate-oferta-desligado`: sem a chave ⇒ `oferecer === true`, `default === 'não, obrigado'`, `opcoes` = `['sim', 'não, obrigado']` (a skill mostra o `default` em 1º), settings intacto.
  - T0-L1: `autoupdate-sim-grava-so-a-chave` (diff do JSON = só a chave). T0-L2: `autoupdate-sim-so-instrui` (`gravado === false`, settings intacto byte a byte).
  - `autoupdate-ja-ligado-nao-oferece`.
  - `autoupdate-conta-padrao-grava` (**n3**, só T0-L1 e plano A): `CLAUDE_CONFIG_DIR` ausente, `HOME` em tmp ⇒ grava em `HOME/.claude/settings.json`. No plano B o mesmo teste afirma `gravado: false` (`certo: false`).
  - Regressão: `autoupdate-settings-invalido-nada-grava`, `autoupdate-sem-sim-nada-grava`, `autoupdate-preserva-outras-chaves`, `autoupdate-config-incerta-so-instrui` (relativo ⇒ `gravado: false`).
  - P9 `autoupdate-cli-relido`: `node onboarding.mjs autoupdate --root <r> --sim` real ⇒ `node onboarding.mjs autoupdate --root <r>` devolve `oferecer: false` (T0-L1), ou settings intacto (T0-L2).
- [ ] **Step 2:** vermelho no relato.
- [ ] **Step 3:** implementar o módulo, o despacho e o passo 6b da skill (3ª oferta, mesma regra: fora do teto, `não, obrigado` em 1º, nenhuma em headless; "sim" ⇒ `--sim`, mostrar `frase` e `comoVoltar`).
- [ ] **Step 4:** verdes `onboarding*.test.mjs`, `texto.test.sh` (lê a SKILL, `:198-210`, `:387-410`), `mod-test.sh` rc 0.
- [ ] **Step 5:** mutações MU5-a (grava sem `--sim`), MU5-b (sobrescreve em vez do merge), `n3-b` (grava com `certo: false` ⇒ cai `autoupdate-config-incerta-so-instrui`).
- [ ] **Step 6:** commit `feat(GM-24): onboarding oferece ligar o auto-update (REQ-UPD-5)`.

### Task 6: README e instalador (REQ-UPD-6, DOC-1)

**Onda 1. Depende de:** T0 (Q1 a Q4 para o texto).
**Files:**
- Modify: `README.md:29` (vira a seção "Atualizar o plugin" com os 5 itens de `spec:233-238`), `README.md:126` (`<pasta de config>/plugins/installed_plugins.json`, cita o aviso, `≤ 4.329 caracteres`), `scripts/instalar.sh:127-135` (1 linha antes do `exit 0`)
- Test: `scripts/test/instalar.test.sh`, `scripts/test/texto.test.sh`

**Interfaces:**
- Produces: a linha do `--atualizar`, exata: `── Plugin: atualize cada instalação com claude plugin update gabarito-mestre@gabarito-mestre --scope <user|project>; auto-update: veja "Atualizar o plugin" no README.` (a T7 não a muda).
- Produces: o título `## Atualizar o plugin` no README (âncora que T5 e T7 podem citar).

- [ ] **Step 1: checagens que falham:**
  - `instalar.test.sh` `instalar-atualizar-diz-como-atualizar-plugin`: saída do `--atualizar` contém `claude plugin update gabarito-mestre@gabarito-mestre --scope`.
  - `instalar.test.sh` `instalar-sem-flag-nao-cita`: instalação nova não contém `claude plugin update`.
  - `texto.test.sh` `readme-secao-atualizar`: `^## Atualizar o plugin` existe e a seção cita `--scope project` e `CLAUDE_CONFIG_DIR` e `GABARITO_AVISO_UPDATE=0`.
  - `texto.test.sh` `readme-limite-cartao`: número do README (`≤ N caracteres`, `N` sem ponto) igual a `LIMITE_CONTEXTO` lido de `cartao-sessao.mjs` (como `:184`).
- [ ] **Step 2:** rodar os dois scripts; esperado: as 4 checagens vermelhas.
- [ ] **Step 3:** escrever o README pela T0 (ordem: auto-update 1º se Q1 CONFIRMADA; senão o comando `--scope project` 1º para projetos; Q4 CONFIRMADA ⇒ cita `FORCE_AUTOUPDATE_PLUGINS=1`; Q5 plano B ⇒ explica "na pasta de config em uso"). Linha no `instalar.sh`.
- [ ] **Step 4:** `bash scripts/test/instalar.test.sh` e `bash scripts/test/texto.test.sh` verdes; trocar `4329` no script de fixture ⇒ `readme-limite-cartao` cai.
- [ ] **Step 5:** commit `docs(GM-24): README e instalador dizem como atualizar o plugin (REQ-UPD-6, DOC-1)`.

### Task 7: Versão 2.6.0 e fecho (REQ-VRS-1)

**Onda 4. Depende de:** T1 a T6.
**Files:**
- Modify: `.claude-plugin/plugin.json` (`version`), `gates/package.json` (só `version`), `gates/test/package.test.mjs:49-50`, `scripts/test/texto.test.sh:279` e checagem nova `[2.6.0] > [2.5.0]` (como `:318-322`), `CHANGELOG.md` (`## [2.6.0] — <data>` acima da `[2.5.0]`, com o comando por escopo, `spec:336`), `docs/backlog.md` (só as perguntas da T0 inconclusivas; sem nenhuma, não muda)

- [ ] **Step 1:** trocar `2.5.0` por `2.6.0` nas asserções (`package.test.mjs`, `texto.test.sh:279`) e acrescentar a checagem de ordem; rodar ⇒ vermelho.
- [ ] **Step 2:** subir as versões e escrever a `[2.6.0]`.
- [ ] **Step 3:** verdes `node --test test/package.test.mjs`, `texto.test.sh`, `mod-test.sh` rc 0.
- [ ] **Step 4:** MV1-a (versão só no `plugin.json`) ⇒ cai.
- [ ] **Step 5:** repetir a prova sem rede da T2 Step 5 sobre a branch com T1 a T6 integradas; colar os 3 números.
- [ ] **Step 6:** commit `chore(GM-24): versão 2.6.0 (REQ-VRS-1)`.

---

## Self-review

- **Cobertura:** CFG-1 (T1), UPD-1 e UPD-2 (T2), UPD-3 (T3), UPD-4 (T4), UPD-5 (T5), UPD-6 e DOC-1 (T6), VRS-1 (T7), Q1 a Q5 (T0). Fumaça de `spec:286` é do orquestrador, antes do PR. Rollout e "Fora de escopo" não geram task.
- **Tipos:** `dirConfigClaude` devolve `{dir, certo}` em T1 e é lido assim em T2, T4 e T5. `avaliarUpdate` (T2) é a única fonte de estado para T3 e T4; `instalacaoEmUso` (T2) serve a T5.
- **Interpretações do planejador (c), todas dentro da spec:** `CLAUDE_CONFIG_DIR` relativo ⇒ `certo: false`; texto `rode neste projeto:` e `na pasta de config em uso`; T5 sem CLI própria; T2 depende da T6; `label` e `fix` estático do item do doctor.
