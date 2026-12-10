# GM-25 Auto-update ligado pelo onboarding Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. O loop é o `gabarito-loop` sobre `.harness/entregas/GM-25/plano.json` (4 tasks, 3 ondas). O rascunho está em `.claude-tmp/gm25/plano.json` e foi validado por `validarPlano` (`dist/plano.js`), com resultado `ok: true`. A guarda negou ao subagent a escrita em `.harness/entregas/GM-25/plano.json` ("só o orquestrador"): o orquestrador copia o rascunho para lá e roda `loop.mjs proxima`.

PBI: GM-25 (Enabler) · Epic: não vinculado · Iniciativa: não vinculado (D-G39, `spec:3`) · Versão 2.7.0 (REQ-VRS-1).

**Goal:** com o "sim" na 3ª oferta do onboarding, o `onboarding.mjs autoupdate --sim` grava `extraKnownMarketplaces.<m>.autoUpdate: true` no `settings.json` da pasta de config em uso, só quando essa pasta é provada, e o README passa a dizer o efeito medido (`spec:9-11`).

**Architecture:** a mudança fica toda em `gates/scripts/onboarding-autoupdate.mjs`. `ligarAutoupdate` substitui `instruirAutoupdate`. A prova da pasta é local ao módulo (env, ou `installed_plugins.json` de `HOME/.claude` casando `realpath(installPath)` com `realpath(pluginRoot)` sob `HOME/.claude/plugins/`). A escrita é merge de chave sobre o `realpath` do alvo, com `chmod` e `rename`. Reaproveita `lerSettings` de `onboarding-foco.mjs` (passa a ser exportada) e `instalacaoEmUso` de `aviso-update.mjs`. `dirConfigClaude`, o cartão e o doctor não mudam (`spec:78`, D-25-3).

**Tech Stack:** Node ≥ 22.18 (`node --test`), bash 3.2 nos `scripts/test/*.sh`. Nenhuma dependência nova.

**Spec:** `docs/superpowers/specs/2026-12-10-gm25-autoupdate-ligado-design.md`, r3, sha256 `a78df0d521bee9945f4e89e45ad81cd4603ffb2725644f0c5972eac84e6d34d1`, aprovada pelo dono em 2026-12-10T18:10Z. **Ninguém edita a spec.** Mudança só por `loop.mjs emenda`.

## Pré-condições

- Orquestrador em `enabler/GM-25-autoupdate-ligado` antes de todo `abrir` (`git branch --show-current`).
- T0 medida e relatório em `.claude-tmp/gm25/t0-relatorio.md` antes do despacho da T1 e da T2. O brief de cada uma diz a variante: **Q1** ⇒ `GRAVA_SO_AUTOUPDATE` `true` (CONFIRMADA) ou `false` (REFUTADA ou inconclusiva); **Q4** ⇒ README sem ressalva (CONFIRMADA) ou com ela (`spec:156-159`).

## Global Constraints

- Caminhos relativos a `plugins/gabarito-mestre/`, salvo `README.md`, `CHANGELOG.md`, `docs/` e `.claude-tmp/` da raiz. Testes de `gates/` rodam de `gates/`.
- **Anti-objetivos (`spec:58-64`), valem em toda task:** nada grava sem `--sim`; nada grava em `known_marketplaces.json`, `installed_plugins.json` ou outro arquivo do Claude Code; um `autoUpdate: false` só vira `true` pelo `--sim`; nada roda `claude plugin update` nem `claude plugin marketplace update`; o aviso do cartão (`aviso-update.mjs`, `cartao-sessao.mjs`) e o item `plugin-atras-da-release` do doctor não mudam.
- **Isolamento (`spec:69-75`):** `onboarding-autoupdate.test.mjs` começa, **antes de qualquer import do módulo** (import dinâmico depois do bloco), com `delete process.env.CLAUDE_CONFIG_DIR` e `process.env.HOME = <mkdtemp>`. Todo `ligarAutoupdate` e todo spawn com `--sim` recebe `env` explícito. O spawn "sem env" faz `delete env.CLAUDE_CONFIG_DIR` depois do `...process.env`. Todo resultado com `arquivo` não nulo é afirmado com `r.arquivo.startsWith(realpathSync(tmpdir()))`.
- **Mutações sem tocar a pasta real:** implementador e revisor rodam toda mutação com `env -u CLAUDE_CONFIG_DIR HOME=$(mktemp -d) node --test …`. TMPDIR em `$(getconf DARWIN_USER_TEMP_DIR)`, nunca `.claude-tmp/`.
- Fixtures genéricas: `gabarito-mestre@gabarito-mestre`, `<tmp>/cfg-b`, `<tmp>/home`. Nenhum caminho pessoal.
- **Reproduz × regressão (P15):** reproduz falha na base `5a0c9172` e passa com a mudança, e o vermelho vai colado no relato. Cada regressão tem troca de valor antes do commit.
- **P19:** os leitores que fixam o comportamento antigo estão no escopo da task, marcados "muda asserção" ou "só confere".
- **P16:** cada task roda os testes dos arquivos tocados, os que os leem (`git grep -l <nome> gates/test hooks/test scripts/test`), `bash scripts/test/texto.test.sh` e `bash scripts/test/mod-test.sh` (rc 0). A suíte inteira roda 1× no `integrar`.
- `SKILL.md` da `gabarito-instalar` fica com ≤ 140 linhas (`onboarding-skill.test.mjs:118`, `:425`): a mudança é na linha 81, sem linha nova.
- Ninguém roda `env`, `printenv` nem `set`. Documento por Write/Edit. Commits `tipo(GM-25): …` com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`, `git add` por caminho, sem push.

## Review Focus

1. **`settings.json` vazio (0 bytes ou só espaço):** deve valer `{}` e gravar só a chave. Teste `autoupdate-settings-vazio-grava` na T1.
2. **`extraKnownMarketplaces` que não é objeto (lista, string), ou `extraKnownMarketplaces.<m>` que não é objeto:** nada é gravado, e a resposta traz `motivo: 'settings_ilegivel'`. Teste `autoupdate-extra-nao-objeto-nao-grava` na T1.
3. **Indentação com tab e fim de linha CRLF no settings do usuário:** ambos se mantêm. Teste `autoupdate-preserva-indentacao-tab` na T1.
4. **Pasta de config sem permissão de escrita (EACCES no tmp):** devolve `{ ok: false, erro: 'escrita_falhou' }`, rc 1 na CLI, sem `.tmp` sobrando e com o settings intacto. Teste `autoupdate-escrita-negada-sem-tmp` na T1.
5. **`source` do `known_marketplaces.json` com campos extras ou aninhados** (`{source:'git', url, ref}`): a cópia é profunda e literal (`deepEqual`). Teste `autoupdate-source-copiado-literal` na T1 (só no caminho conservador da Q1).

## Mapa REQ → task

| REQ | Task | Spec (r3) |
|---|---|---|
| Q1, Q4 (medição) | T0 | `:150-159` |
| REQ-AU-1 | T1 | `:77-133` |
| REQ-AU-2, REQ-AU-3 | T2 | `:135-144` |
| REQ-VRS-1, MINOR → backlog | T3 | `:146`, `:206-211` |

## Grafo

| Onda | Task (deps) | Observação |
|---|---|---|
| 0 | T0 (—) | só mede, `.claude-tmp/gm25/` |
| 1 | T1 (T0), T2 (T0) | disjuntas: T1 em `gates/`, T2 em `SKILL.md`, `README.md`, `texto.test.sh` |
| 2 | T3 (T1, T2) | manifestos, CHANGELOG, backlog, `texto.test.sh` depois da T2 |

Diferença contra a tabela da spec (`spec:161-170`), só de escopo e sem REQ novo: **`SKILL.md` sai da T1 e vai para a T2**. O teste da REQ-AU-2 mora no `texto.test.sh` (`spec:137`), que é da T2, e a T1 fica só com o código. Leitores do `SKILL.md` que só conferem e ficam na T2: `gates/test/onboarding-skill.test.mjs` (`:118`, `:171-173`, `:425`) e `scripts/test/texto-nom.test.sh:63`.

**Gate de fase (contagem):**
- T0: 2 vereditos com número, ou INCONCLUSIVA com o motivo.
- T1: 8 reproduz, 12 regressões da spec e 5 do Review Focus, mais P9, MA1-a a MA1-o e MT-a.
- T2: 2 checagens novas no `texto.test.sh`, mais a `:509-510` reescrita e MR-a.
- T3: versões, `[2.7.0]` e MV1-a.

**Entrega completa:** 4 tasks, o aceite de `spec:217` (o orquestrador o roda numa pasta de config temporária e cola no PR) e CI verde no PR para `next`.

**Modelo:** T0 `gabarito-spike` (Sonnet); T1 Opus 5.5 (escrita em settings do usuário); T2 e T3 Sonnet. Review de task: Opus 5.5, instância nova. Review final: Fable.

---

### Task 0: Spike Q1 e Q4

**Onda 0.** **Agente:** `gabarito-spike`, com `CLAUDE_CONFIG_DIR` e `HOME` temporários. Nunca a pasta real: o spike de 2026-12-10 gravou na pasta da 2ª conta (`setkey.py:2`), e isso não se repete. **Saída:** `.claude-tmp/gm25/t0-relatorio.md`, com CONFIRMADA, REFUTADA ou INCONCLUSIVA e o número de cada pergunta. Sem commit; fecha por `iniciar --executor orquestrador`.

- [ ] **Montar:** marketplace local (`git init` em tmp) com o plugin `gm-teste` em 1.0.0. Adicioná-lo por `claude plugin marketplace add <dir>`, sem declarar no settings. Instalar com `--scope user` e com `--scope project` num projeto tmp. Hook `SessionStart` marcador como em `.claude-tmp/au-spike/` (`marker.log`).
- [ ] **Q1:** gravar no `settings.json` da pasta tmp **só** `extraKnownMarketplaces.gm-teste-au.autoUpdate: true`, sem `source`. Publicar 1.0.1 e abrir até 3 sessões interativas de 90 s, com `--debug-file`. Para CONFIRMADA valem as 4 coisas (`spec:156`): (a) linha `Plugin autoupdate: updated` no debug; (b) nenhum erro de settings nem `Invalid marketplace entry was ignored`; (c) as outras chaves do settings seguem valendo; (d) `claude plugin marketplace list` lista o marketplace.
- [ ] **Q4:** sem `DISABLE_AUTOUPDATER` e sem `FORCE_AUTOUPDATE_PLUGINS`, com a forma que valer da Q1. Registrar `claude --version` antes e depois, porque o binário pode se atualizar.
- [ ] **Registrar** a variante: Q1 ⇒ `GRAVA_SO_AUTOUPDATE`; Q4 ⇒ ressalva no README ou não. INCONCLUSIVA ⇒ lado conservador e linha em `docs/backlog.md` na T3.

### Task 1: O "sim" grava a chave (REQ-AU-1)

**Onda 1. Depende de:** T0 (Q1).
**Files:**
- Modify: `gates/scripts/onboarding-autoupdate.mjs` (reescrita: `ofertaAutoupdate`, `ligarAutoupdate`, helpers internos); `gates/scripts/onboarding.mjs:45` (import) e `:1010-1011` (despacho `--sim` ⇒ `ligarAutoupdate`); `gates/scripts/onboarding-foco.mjs:36` (só o `export` de `lerSettings`).
- Test (muda asserção): `gates/test/onboarding-autoupdate.test.mjs`. O cabeçalho `:1-7` sai, junto com o bloco de topo hermético. `:39` e `:46` (oferta: novo `texto`); `:50` (`…-so-instrui` ⇒ `…-grava-a-chave`); `:61-62` (`texto` segue sem `FORCE_AUTOUPDATE_PLUGINS`); `:88` (`settings-invalido`, agora pelo `ligarAutoupdate`); `:115` (invertido ⇒ `conta-padrao-com-instalacao-provada-grava`); `:124` (P9: o `--sim` grava).
- Test (só confere): `gates/test/onboarding-foco.test.mjs` (o `export` não muda o comportamento) e `gates/test/onboarding.test.mjs:754` (uso, rc 2).

**Interfaces:**
- Consumes: `dirConfigClaude(env, {}) => { dir, certo }` (`lib/config-claude.mjs`, sem mudança); `instalacaoEmUso({ installed, nome, pluginRoot, raizes }) => { chave, escopo, projectPath, versao } | null` e `raizesDoProjeto(cwd)` (`aviso-update.mjs`); `lerSettings(caminho) => { ausente } | { obj, texto } | { erro }` (`onboarding-foco.mjs`, agora exportada).
- Produces: `export const GRAVA_SO_AUTOUPDATE: boolean`, valor da T0-Q1 (`true` só se CONFIRMADA).
- Produces: `ofertaAutoupdate(raiz, { env, pluginRoot }) => { ok: true, oferecer: boolean, texto: string, opcoes: ['sim', 'não, obrigado'], default: 'não, obrigado', motivo?: 'instalacao_nao_identificada' | 'ja_ligado' }`. O `oferecer: false` vem só de `uso === null` ou de `autoUpdate === true` no settings da pasta provada.
- Produces: `ligarAutoupdate(raiz, { env, pluginRoot, gravaSoAutoUpdate = GRAVA_SO_AUTOUPDATE }) => { ok: true, gravado: boolean, arquivo: string | null, chave: string | null, anterior: unknown, frase: string, comoVoltar: string, motivo?: 'pasta_incerta' | 'instalacao_nao_identificada' | 'settings_ilegivel' | 'sem_source' | 'ja_ligado' } | { ok: false, erro: 'escrita_falhou', motivo: string }`. `chave` = `extraKnownMarketplaces.<m>.autoUpdate`.
- Interno (c): `pastaProvada(raiz, { env, pluginRoot }) => { dir, marketplace } | null`. (1) `dirConfigClaude(env).certo` e `uso !== null` naquela pasta; (2) sem env: `uso !== null` em `HOME/.claude` **e** `realpath(pluginRoot)` começa com `realpath(HOME/.claude) + '/plugins/'`. O marketplace vem só de `uso.chave` (sem fallback, MA1-m).
- Textos (`spec:200`): `texto` = "Quer que o Claude Code atualize o gabarito-mestre sozinho? Eu gravo 1 chave no settings.json desta pasta de config. Vale para a instalação da conta e as de projeto; a versão nova entra na sessão seguinte." Com `false` explícito, acrescenta " Hoje está desligado de propósito; o sim troca para ligado." A `frase` com gravação diz o `arquivo`, a `chave`, "sobe em sessão interativa; entra na próxima sessão ou após /reload-plugins" e "repita em cada pasta de config que você usa". A `frase` sem gravação é a instrução da chave, com o mesmo efeito medido e sem "efeito não medido".

- [ ] **Step 1: testes que falham** (bloco hermético no topo; fixtures `cenario()` com `cfg-b`, `known_marketplaces.json` com `{"gabarito-mestre": {"source": {"source": "git", "url": "https://example.invalid/m.git"}, "installLocation": "<cfg>/plugins/marketplaces/gabarito-mestre"}}`):
  - Reproduz (`spec:97-98`):
    - `autoupdate-sim-grava-a-chave`: `JSON.parse` do settings tem `extraKnownMarketplaces['gabarito-mestre'].autoUpdate === true` (e `source` igual ao do known quando `gravaSoAutoUpdate: false`); `r.gravado === true`; `r.arquivo` = `join(cfg,'settings.json')`.
    - `autoupdate-false-explicito-so-com-sim`: com `autoUpdate:false`, a oferta não muda o disco; `--sim` ⇒ `true`, `anterior === false`, e o `comoVoltar` contém "volte `autoUpdate` para false".
    - `autoupdate-sim-idempotente`: com `true`, bytes e `mtimeMs` iguais, `gravado === false`, `motivo === 'ja_ligado'`.
    - `autoupdate-sim-cria-settings-ausente`: sem arquivo ⇒ o arquivo tem só `extraKnownMarketplaces`.
    - `conta-padrao-com-instalacao-provada-grava`: sem `CLAUDE_CONFIG_DIR`. `pluginRoot` = `<tmp>/home/.claude/plugins/cache/gabarito-mestre/gabarito-mestre/2.7.0`, com `.claude-plugin/plugin.json` `{name:'gabarito-mestre'}`. O `installPath` da entrada `user` é um **symlink** para ele. Resultado: grava em `<tmp>/home/.claude/settings.json`.
    - `autoupdate-sim-preserva-symlink`: `settings.json` symlink para `<tmp>/dot/settings.json` ⇒ depois do `--sim`, `lstatSync(...).isSymbolicLink()`, e o alvo tem a chave.
    - `autoupdate-sim-preserva-modo`: alvo `0o600` ⇒ `statSync(alvo).mode & 0o777 === 0o600`.
    - `autoupdate-como-voltar-entrada-criada`: sem entrada `<m>` antes ⇒ `comoVoltar` contém "apague `extraKnownMarketplaces.gabarito-mestre`".
  - Regressão (`spec:99-111`):
    - `autoupdate-preserva-outras-chaves`: `{"model":"x","extraKnownMarketplaces":{"outro":{"source":{}}}}` segue igual depois de gravar. Troca de valor: `model` diferente ⇒ falha.
    - `autoupdate-config-incerta-so-instrui`: env relativo ⇒ `gravado === false`.
    - `conta-padrao-sem-instalacao-nao-grava`: sem env e sem entrada casando ⇒ `<tmp>/home/.claude/settings.json` não existe.
    - `autoupdate-env-sem-instalacao-nao-grava`: env válido, `installed_plugins.json` sem o plugin e known com `gabarito-mestre` ⇒ não grava e `motivo === 'instalacao_nao_identificada'`.
    - `conta-padrao-plugin-fora-da-pasta-nao-grava`: o `installPath` casa, mas o `pluginRoot` fica em `<tmp>/fora/` ⇒ não grava.
    - `autoupdate-settings-symlink-pendente-nao-grava`: symlink para um caminho inexistente ⇒ `motivo === 'settings_ilegivel'`, e o link fica intacto.
    - `autoupdate-sem-sim-nada-grava`: `ofertaAutoupdate` nunca cria nem muda o arquivo.
    - `autoupdate-settings-invalido-nada-grava`: settings com comentário ⇒ bytes iguais e `motivo === 'settings_ilegivel'`.
    - `autoupdate-nao-toca-known-marketplaces`: bytes do `known_marketplaces.json` iguais.
    - `autoupdate-sem-source-nao-grava`: só com `gravaSoAutoUpdate: false` e known sem a entrada ⇒ `motivo === 'sem_source'`.
    - `autoupdate-entrada-existente-mantem-source`: com `source` próprio na entrada ⇒ ele fica.
    - `autoupdate-false-explicito-segue-oferecendo`: `oferecer === true`, e o `texto` contém "desligado de propósito".
  - Review Focus 1-5 (acima).
  - P9 `autoupdate-cli-relido`: `spawnSync(node, [CLI, 'autoupdate', '--root', raiz, '--sim'], { env: { ...process.env, CLAUDE_CONFIG_DIR: cfg, HOME: home } })` ⇒ rc 0 e `gravado: true`. A 2ª chamada sem `--sim` ⇒ `oferecer: false`.
  - Todo caso com `arquivo` afirma `startsWith(realpathSync(tmpdir()))`.
- [ ] **Step 2:** `env -u CLAUDE_CONFIG_DIR node --test test/onboarding-autoupdate.test.mjs` ⇒ reproduz em vermelho. Colar no relato.
- [ ] **Step 3:** implementar. A escrita segue `spec:86-88`: `realpath` do alvo quando existe (se lança por link pendente ⇒ `settings_ilegivel`); tmp `<real>.<pid>.tmp` no `dirname(real)`; `chmodSync(tmp, statSync(real).mode & 0o7777)`; `renameSync(tmp, real)`; e, em erro, `unlink` do tmp. Indentação por `indentacaoDe`, como no foco. CRLF se mantém se o texto o tiver.
- [ ] **Step 4:** verdes `onboarding-autoupdate`, `onboarding-foco`, `onboarding`, `onboarding-skill`, mais `texto.test.sh` e `mod-test.sh` rc 0.
- [ ] **Step 5:** mutações (`env -u CLAUDE_CONFIG_DIR HOME=$(mktemp -d)`), cada uma derruba o teste nomeado em `spec:117-132`: MA1-a a MA1-o. MT-a (tirar o `env` de `autoupdate-sim-grava-a-chave`) ⇒ cai o assert do `tmpdir` ou o `gravado`, sem arquivo fora de tmp.
- [ ] **Step 6:** commit `feat(GM-25): o sim do onboarding liga o auto-update (REQ-AU-1)`.

### Task 2: Skill e README com o medido (REQ-AU-2, REQ-AU-3)

**Onda 1. Depende de:** T0 (Q4).
**Files:**
- Modify: `skills/gabarito-instalar/SKILL.md:81` (mesma linha: sai "Ele só instrui: não grava settings"; entra "quem grava é o comando, com o `--sim`; você não edita o `settings.json`"; o `não, obrigado` segue em 1º); `README.md:66` (linha "Auto-update" com o medido, `spec:140`) e uma linha nova depois da `:68` (`instalar.sh --atualizar` segue necessário para `tools/gabarito-gates/`).
- Test (muda asserção): `scripts/test/texto.test.sh:509-510`.
- Test (novo): `scripts/test/texto.test.sh`, checagens `skill-autoupdate-sem-so-instrui` e `readme-autoupdate-medido`.
- Test (só confere): `gates/test/onboarding-skill.test.mjs:118`, `:171-173`, `:425`; `scripts/test/texto-nom.test.sh:63`; `texto.test.sh:503-508` (a `:507` exige `--scope project` antes de `autoUpdate`).

**Interfaces:**
- Produces: na seção `## Atualizar o plugin`, a linha "Auto-update" com os literais `FORCE_AUTOUPDATE_PLUGINS=1`, `DISABLE_AUTOUPDATER`, `/reload-plugins`, `--scope project` (já presente antes) e sem "efeito não medido". Q4 REFUTADA ou inconclusiva ⇒ acrescentar "medido com o auto-updater desligado e `FORCE_AUTOUPDATE_PLUGINS=1`".

- [ ] **Step 1: checagens que falham** no `texto.test.sh`:
  - `skill-autoupdate-sem-so-instrui`: a linha de `$SI` com `autoupdate --root` não contém `só instrui` e contém `não, obrigado`, antes de `sim`.
  - `readme-autoupdate-medido` (reescreve `:509-510`): `$SEC_UPD` contém `FORCE_AUTOUPDATE_PLUGINS`, `/reload-plugins` e `instalar.sh --atualizar`, e **não** contém `efeito não medido`.
- [ ] **Step 2:** `bash scripts/test/texto.test.sh` ⇒ as 2 vermelhas.
- [ ] **Step 3:** editar a SKILL e o README.
- [ ] **Step 4:** verdes `texto.test.sh`, `texto-nom.test.sh` e `node --test gates/test/onboarding-skill.test.mjs` (SKILL ≤ 140 linhas); `mod-test.sh` rc 0.
- [ ] **Step 5:** MR-a (devolver "efeito não medido" ao README) ⇒ cai `readme-autoupdate-medido`. Devolver "só instrui" à SKILL ⇒ cai `skill-autoupdate-sem-so-instrui`.
- [ ] **Step 6:** commit `docs(GM-25): skill e README dizem o auto-update medido (REQ-AU-2, REQ-AU-3)`.

### Task 3: Versão 2.7.0, CHANGELOG e backlog (REQ-VRS-1)

**Onda 2. Depende de:** T1, T2.
**Files:**
- Modify: `.claude-plugin/plugin.json:4` e `gates/package.json:3` (`2.7.0`); `gates/test/package.test.mjs:49-50`; `scripts/test/texto.test.sh:279` e checagem nova `[2.7.0] > [2.6.0]`, datada e não futura (como `:324-328`); `CHANGELOG.md` (`## [2.7.0] — <data>` acima da `[2.6.0]`: o onboarding liga o auto-update; o efeito medido; como voltar); `docs/backlog.md` (nova seção `## GM-25 (2.7.0, auto-update ligado)`).
- Backlog, linhas da seção: m5, m6 e m8 da Sombra r1 (`spec:206-211`); cada pergunta da T0 que ficou INCONCLUSIVA; e os MINOR das reviews de task da GM-25. Formato `| Item | Origem | Gatilho |`, dono Gabriel.

- [ ] **Step 1:** trocar `2.6.0` por `2.7.0` nas asserções e acrescentar a checagem de ordem ⇒ vermelho.
- [ ] **Step 2:** subir as versões, escrever a `[2.7.0]` e o backlog.
- [ ] **Step 3:** verdes `node --test test/package.test.mjs`, `texto.test.sh` e `mod-test.sh` rc 0.
- [ ] **Step 4:** MV1-a (versão só no `plugin.json`) ⇒ cai.
- [ ] **Step 5:** commit `chore(GM-25): versão 2.7.0 (REQ-VRS-1)`.

---

## Self-review

- **Cobertura:** AU-1 (T1), AU-2 e AU-3 (T2), VRS-1 e "MINOR → backlog" (T3), Q1 e Q4 (T0). O aceite de `spec:217` (sessão real e release de teste) é do orquestrador, antes do PR. Rollout e "Fora de escopo" não geram task.
- **Tipos:** `GRAVA_SO_AUTOUPDATE` e `ligarAutoupdate` só na T1. A T2 cita os textos, não as funções. O despacho do `onboarding.mjs` chama `ligarAutoupdate` com a mesma assinatura da `instruirAutoupdate` de hoje (`raiz, { env, pluginRoot }`).
- **Escolhas do planejador (c):** `SKILL.md` na T2; nomes de `motivo`; `erro: 'escrita_falhou'`; `pastaProvada` como helper interno; os 5 testes do Review Focus.
