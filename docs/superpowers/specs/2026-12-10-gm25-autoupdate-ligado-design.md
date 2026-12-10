# GM-25: o onboarding liga o auto-update do plugin

Iniciativa: não vinculado · Epic: não vinculado (regra da GM-19, D-G39, herdada) · PBI: GM-25 (Enabler) · Versão: **2.7.0 (REQ-VRS-1)** · Data: 2026-12-10 · Base: `next` 5a0c9172 (plugin 2.6.0) · Branch: `enabler/GM-25-autoupdate-ligado`

**STATUS: r3. Aplica o parecer r2 da Sombra (`.claude-tmp/gm25/sombra-spec-r2.md`, REPROVADO com 0 BLOCKER, 1 MAJOR e 5 MINOR): a MAJOR-1 e os MINOR m1 a m5 entraram. A r2 tinha aplicado o parecer r1 (`.claude-tmp/gm25/sombra-spec-r1.md`): MAJOR-1 a MAJOR-3 e os MINOR m1, m2, m3, m4, m7 e m9; m5, m6 e m8 da r1 estão em "MINOR → backlog". Nada foi executado. Falta a T0 (Q1 e Q4).**
- **O que o sistema faz hoje:** a tabela "Fatos medidos".
- **O que está escrito que fará:** tudo a partir de "Decisões do dono".

**Objetivo (dono, 2026-12-10):** a GM-24 entregou a oferta de auto-update em modo "só instrui" porque o efeito da chave não estava medido. O spike de 2026-12-10 mediu: a chave funciona, também para `--scope project`. Meta: **com um "sim" no onboarding, o plugin passa a subir sozinho nesta pasta de config**, e o README diz o que foi medido.

**Desenho em uma frase:** o `--sim` da oferta `autoupdate` grava 1 chave no `settings.json` da pasta de config em uso, por merge, só quando a pasta é certa; o aviso do cartão (GM-24) segue como rede de segurança.

Fontes: decisões do dono no brief (2026-12-10); spike em `.claude-tmp/au-spike/` (Claude Code 2.1.341); spec modelo `docs/superpowers/specs/2026-12-09-gm24-aviso-update-design.md`.

Legenda: **(a, medido)** número de execução, com arquivo:linha do log · **(a, lido)** conferido no arquivo nesta redação · **(b)** dito por terceiro ou deduzido sem execução · **(c)** escolha do redator, reversível · **(M, a medir)** falta medir. Requisitos são (c), salvo marca. Caminhos relativos a `plugins/gabarito-mestre/`, salvo `docs/`, `README.md`, `CHANGELOG.md` e `.claude-tmp/`.

## Fatos medidos (2026-12-10)

Spike: marketplace local `gm-teste-au`, plugin `gm-teste` 1.0.0 → 1.0.1 → 1.0.2, chave `extraKnownMarketplaces.gm-teste-au` com `source` e `autoUpdate: true` no `settings.json` da pasta de config, `DISABLE_AUTOUPDATER=1` em todas as rodadas (`run.sh:4`, `runi.sh:4`). O marcador é um hook `SessionStart` que grava a versão carregada.

| # | Fato | Fonte | Marca |
|---|---|---|---|
| F1 | Sem a chave, nada sobe (sessões headless A1, A2: 1.0.0 nas duas) | `.claude-tmp/au-spike/marker.log:1-4` | (a, medido) |
| F2 | `claude -p` (headless) não dispara o update, mesmo com chave e `FORCE_AUTOUPDATE_PLUGINS=1` (B2, B3 seguem 1.0.0); o log da B3 não tem linha `Plugin autoupdate` | `marker.log:7-11`; `debug-B3-debug-FORCE.log` (0 ocorrências) | (a, medido) |
| F3 | Sessão interativa com chave sobe **as 2 instalações** (user e project) da mesma conta: 2 linhas `updated gm-teste@gm-teste-au` por passe | `debug-B7-interativa-FORCE.log:782`, `:787` (1.0.0→1.0.1); `debug-C3-…-200s.log:748`, `:753` (1.0.1→1.0.2) | (a, medido) |
| F4 | O passe entra depois do início: 13,5 s na B7 (17:46:11.979 → 17:46:25.520) e 24,5 s na C3 (17:52:16.519 → 17:52:41.041). Em 2 de 4 sessões interativas válidas (C1, C2, 60 s cada) não houve passe | logs B7, C3 (1ª linha e linhas do F3); `debug-C1…`, `debug-C2…` (0 linhas `Plugin autoupdate`) | (a, medido) |
| F5 | A sessão em que o update acontece segue na versão velha. A UI diz `Plugin updated: gm-teste · Run /reload-plugins to apply`. `/reload-plugins` recarrega (`Reloaded: … 25 hooks …`), mas o `SessionStart` não roda de novo: a C3 tem 1 marca só. A sessão seguinte já abre na nova (B8 abre em 1.0.1) | `tty-B7-…txt`, `tty-C3-…txt`, `tty-C1-…txt` (texto sem ANSI); `marker.log:15-18`, `:23-24` | (a, medido) |
| F6 | Com `DISABLE_AUTOUPDATER=1` e sem `FORCE_AUTOUPDATE_PLUGINS=1`, o passe é pulado: `Plugin autoupdate: skipped (auto-updater disabled)`. O binário diz "the auto-updater is off, so plugins update only with FORCE_AUTOUPDATE_PLUGINS=1 and \"autoUpdate\": true" | `debug-B8-interativa-SEM-force.log:371`; `strings.txt:165173` | (a, medido) |
| F7 | A C3 ("chave só no projeto") subiu, mas o `known_marketplaces.json` já tinha `autoUpdate: true`, gravado pelo próprio Claude Code numa rodada anterior. A C3 **não isola** se a chave no settings do projeto basta | `debug-C3…:748`; relato do spike no brief | (b) |
| F8 | Hoje o `--sim` nunca grava: `instruirAutoupdate` devolve `gravado: false` e uma frase com "efeito não medido". A oferta só vê "já ligado" pela chave no `settings.json` | `gates/scripts/onboarding-autoupdate.mjs:41-56` | (a, lido) |
| F9 | `dirConfigClaude` só dá `certo: true` com `CLAUDE_CONFIG_DIR` absoluto ou com `transcriptPath` (que só os hooks têm). Na CLI sem o env: `HOME/.claude`, `certo: false` | `gates/lib/config-claude.mjs:36-47` | (a, lido) |
| F10 | Precedente de escrita: `onboarding-foco.mjs` lê JSON estrito (`lerSettings`), faz merge de chave, preserva a indentação e grava por tmp + `rename`; falha fecha | `gates/scripts/onboarding-foco.mjs:35-52`, `:65-69`, `:91-101` | (a, lido) |
| F11 | A skill diz que o `--sim` "só instrui" e proíbe editar o `settings.json` do usuário. O README diz "efeito não medido", e o `texto.test.sh` exige essa marca e proíbe `FORCE_AUTOUPDATE_PLUGINS` no README | `skills/gabarito-instalar/SKILL.md:81`; `README.md:66`; `scripts/test/texto.test.sh:509-510` | (a, lido) |
| F12 | Num Bash de subagent desta sessão (aberta com `CLAUDE_CONFIG_DIR`), a variável chega ao comando | `echo "${CLAUDE_CONFIG_DIR:-<ausente>}"` ⇒ caminho da 2ª pasta de config | (a, medido) |
| F14 | O `installPath` é compartilhado por versão **dentro de uma conta**, entre os escopos user e project (conta 2: 10 entradas e 2 `installPath`; conta padrão: 5 entradas e 1 `installPath`). Cada pasta de config tem o próprio cache, `<pasta>/plugins/cache/<m>/<p>/<v>` (`marker.log:2`) | spec GM-24, F7; `marker.log:2` | (b, medido na GM-24) |
| F13 | Versão: `.claude-plugin/plugin.json:4` e `gates/package.json:3` em 2.6.0, fixados por `gates/test/package.test.mjs:49-50` e `scripts/test/texto.test.sh:279`; CHANGELOG com ordem conferida em `texto.test.sh:324-328` | leitura | (a, lido) |

Não medido: (i) usuário padrão, **sem** `DISABLE_AUTOUPDATER` (esperado igual ao F3, (b)) ⇒ T0-Q4; (ii) chave só no settings do projeto (F7) ⇒ fora de escopo; (iii) `extraKnownMarketplaces.<m>` com **só** `autoUpdate`, sem `source`, quando o marketplace veio de `claude plugin marketplace add` ⇒ T0-Q1; (iv) o que o toggle do menu `/plugin` grava ⇒ cortado (Sombra r1, m9: quem ligou pelo `/plugin` e ouve a oferta de novo só regrava `true`, o que é inofensivo).

Lido pela Sombra r1 (não reconferido aqui): o binário tem "Invalid marketplace entry was ignored" (`strings.txt:150447`) e "its source doesn't match its extraKnownMarketplaces entry" (`:161470`) (b).

## Decisões do dono (2026-12-10; não reabrir sem fato novo)

- **D-25-1** O onboarding passa a **ligar** o auto-update com o "sim". Grava no `settings.json` da pasta de config em uso (`dirConfigClaude`); sem pasta certa, não grava e instrui. Merge que preserva todo o resto, padrão "não", nada em headless, idempotente, nunca troca um `autoUpdate: false` explícito sem novo "sim". A frase diz que é preciso repetir em cada pasta de config.
- **D-25-2** O README troca "efeito não medido" pelo medido: user e project sobem; só em sessão interativa; com atraso; vale depois de `/reload-plugins` ou na próxima sessão; `DISABLE_AUTOUPDATER` desliga, salvo `FORCE_AUTOUPDATE_PLUGINS=1`; `instalar.sh --atualizar` segue necessário para o `tools/gabarito-gates/` do repo.
- **D-25-3** O aviso de versão no cartão (GM-24) fica, como rede de segurança.
- **D-25-4 REJEITADO de novo:** hook que roda `claude plugin update`.

## Abordagens

| | Abordagem | Veredito |
|---|---|---|
| **A** | `--sim` grava a chave no `settings.json` da pasta de config em uso | **escolhida (D-25-1)** |
| B | Manter "só instrui" (GM-24) | descartada: o efeito agora está medido (F3), e o usuário teria de editar JSON à mão |
| C | Hook que roda `claude plugin update` | rejeitada (D-25-4, D-24-4) |
| D | Gravar `autoUpdate` no `plugins/known_marketplaces.json` | descartada: é estado interno do Claude Code, que ele mesmo reescreve (F7) |

## Anti-objetivos (nunca)

- Gravar sem o "sim" explícito, em headless ou fora da pasta de config certa.
- Gravar em `known_marketplaces.json`, `installed_plugins.json` ou outro arquivo do Claude Code além do `settings.json` da pasta em uso.
- Trocar um `autoUpdate: false` explícito sem a pergunta e o "sim" desta oferta.
- Rodar `claude plugin update` ou `claude plugin marketplace update` (D-25-4).
- Mexer no aviso do cartão ou no item `plugin-atras-da-release` do doctor (D-25-3).

## Requisitos

Regras transversais (iguais às da GM-24): fixtures genéricas (`gabarito-mestre@gabarito-mestre`, `<tmp>/cfg-b`); testes em 2 grupos, **reproduz** e **regressão** (P15); **P19** "Fixam o antigo"; **P9** 1 teste pelo adaptador real.
- **Isolamento do `--sim` (Sombra r1, MAJOR-3).** Agora o `--sim` grava, e a sessão de dev tem `CLAUDE_CONFIG_DIR` apontando para a pasta real (F12). Regras:
  - todo teste que chama `ligarAutoupdate` ou a CLI com `--sim` passa `env` explícito, sem herdar `CLAUDE_CONFIG_DIR`, e usa `HOME` temporário (`comHome`);
  - o `spawnSync` dos casos "sem env" faz `delete env.CLAUDE_CONFIG_DIR` depois do `...process.env`;
  - todo resultado é afirmado com `r.arquivo.startsWith(realpathSync(tmpdir()))`, também quando `gravado: false` e `arquivo` vier preenchido;
  - **hermético no nível do processo (Sombra r2, MAJOR-1):** no topo do arquivo de teste, **antes** de importar o módulo, `delete process.env.CLAUDE_CONFIG_DIR` e `process.env.HOME = <tmp>`. Assim, um caminho que esqueça o `env` cai em pasta temporária, nunca na real;
  - o revisor roda as mutações com `env -u CLAUDE_CONFIG_DIR HOME=<tmp> …`;
  - mutação MT-a: tirar o `env` de um teste ⇒ o código cai no `HOME` temporário, sem instalação, devolve `gravado: false` e cai o assert do `tmpdir`, sem dano.

**REQ-AU-1 O "sim" liga o auto-update (D-25-1).** `gates/scripts/onboarding-autoupdate.mjs` (nova `ligarAutoupdate` no lugar de `instruirAutoupdate`); `gates/scripts/onboarding.mjs:1010-1011` (despacho).
- **Pasta certa (Sombra r1, MAJOR-1).** A prova fica **dentro do módulo**, e `dirConfigClaude` não muda (cartão, doctor e `uso-subagent` seguem iguais). A pasta é certa quando vale (1) ou (2):
  1. `dirConfigClaude().certo === true` (env `CLAUDE_CONFIG_DIR` válido);
  2. sem env, o `HOME/.claude/plugins/installed_plugins.json` tem uma entrada do plugin cujo `realpath(installPath)` é igual a `realpath(pluginRoot)`, **e** `realpath(pluginRoot)` fica sob `realpath(HOME/.claude)/plugins/` (Sombra r2, m2: fecha o caso de cache compartilhado por `CLAUDE_CODE_PLUGIN_CACHE_DIR`, que o binário conhece e não foi medido). A CLI roda do cache dessa pasta, então foi ela que carregou o plugin (F14). `contexto()` já calcula a 1ª parte: `uso !== null` com `config.dir = HOME/.claude`.

  **Nos 2 caminhos, grava só com `uso !== null`** (instalação identificada na pasta), e o marketplace vem só do `uso` (Sombra r2, MAJOR-1). O fallback `marketplace ?? 'gabarito-mestre'` de hoje (`onboarding-autoupdate.mjs:54`) não vale para gravar: sem `uso`, só instrui.

  Sem correspondência (2ª conta sem env, `--plugin-dir`), não grava e devolve a instrução, com o texto medido (D-25-2).
- **O quê:** a forma depende da T0-Q1. CONFIRMADA ⇒ só `extraKnownMarketplaces.<m>.autoUpdate: true`. REFUTADA ou inconclusiva ⇒ a forma medida no spike: `{ source, autoUpdate: true }`, com `source` copiado literalmente da entrada `<m>` do `plugins/known_marketplaces.json` (só leitura). A cópia literal é igual ao `source` do known, que o binário compara (`strings.txt:161470`, (b)). Entrada já presente em `extraKnownMarketplaces.<m>` ⇒ só `autoUpdate` muda, e o `source` dela fica. Sem `source` legível ⇒ não grava e instrui.
- **Como (Sombra r1, MAJOR-2):** merge de chave que preserva as outras chaves e a indentação. Settings ilegível, com comentário ou que não é objeto ⇒ nada gravado, instrução com `motivo: 'settings_ilegivel'`. Arquivo ausente ⇒ criado só com a chave. Escrita:
  - alvo existente ⇒ `realpath` dele (o `settings.json` pode ser symlink para dotfiles). Symlink pendente (o `realpath` lança) ⇒ não grava, instrui, `motivo: 'settings_ilegivel'` (Sombra r2, m4);
  - tmp no `dirname` do alvo real, `chmod` com o `mode` do alvo antes do `rename`, e `rename` sobre o alvo real. Assim o link segue link, e o modo (ex.: 0600) se mantém.
- **Idempotente:** já `true` ⇒ `oferecer: false` na oferta, e `--sim` não escreve (bytes e mtime iguais), `gravado: false`.
- **`false` explícito:** a oferta continua (`oferecer: true`) e o `texto` diz que hoje está desligado de propósito. Só o `--sim` troca para `true`.
- **"Já ligado":** só pela chave no `settings.json` (m9).
- **Saída do `--sim`:** `{ ok, gravado, arquivo, chave, anterior, frase, comoVoltar }`. A `frase` diz o arquivo e a chave que mudaram, o que vale (D-25-2: user e project, sessão interativa, entra na próxima sessão ou após `/reload-plugins`) e "repita em cada pasta de config que você usa".
- **`comoVoltar` (Sombra r1, m3):** depende do `anterior`:
  - era `false` ⇒ "volte `autoUpdate` para false";
  - a chave não existia, mas a entrada sim ⇒ "apague `autoUpdate`";
  - a entrada `extraKnownMarketplaces.<m>` foi **criada** por nós ⇒ "apague `extraKnownMarketplaces.<m>`". Uma entrada com `source` declara o marketplace na conta e pode re-adicioná-lo depois que o usuário o remove.
- Reproduz: `autoupdate-sim-grava-a-chave`, `autoupdate-false-explicito-so-com-sim`, `autoupdate-sim-idempotente`, `autoupdate-sim-cria-settings-ausente`, `conta-padrao-com-instalacao-provada-grava`, `autoupdate-sim-preserva-symlink` (o `lstat` segue symlink e o alvo tem a chave), `autoupdate-sim-preserva-modo`, `autoupdate-como-voltar-entrada-criada`.
- Fixture de `conta-padrao-com-instalacao-provada-grava` (Sombra r2, m3): o `installPath` do `installed_plugins.json` é um **symlink** para o `pluginRoot`, que fica sob `<tmp>/home/.claude/plugins/`. Sem o `realpath`, a comparação textual falha.
- Regressão:
  - `autoupdate-preserva-outras-chaves` (agora depois de gravar, com troca de valor);
  - `autoupdate-config-incerta-so-instrui`;
  - `conta-padrao-sem-instalacao-nao-grava`;
  - `autoupdate-env-sem-instalacao-nao-grava` (env válido e `installed_plugins.json` sem o plugin; `known_marketplaces.json` com `gabarito-mestre` legível);
  - `conta-padrao-plugin-fora-da-pasta-nao-grava` (o `installPath` casa, mas o `pluginRoot` fica fora de `HOME/.claude/plugins/`);
  - `autoupdate-settings-symlink-pendente-nao-grava`;
  - `autoupdate-sem-sim-nada-grava`;
  - `autoupdate-settings-invalido-nada-grava`;
  - `autoupdate-nao-toca-known-marketplaces`;
  - `autoupdate-sem-source-nao-grava`;
  - `autoupdate-entrada-existente-mantem-source`;
  - `autoupdate-false-explicito-segue-oferecendo`.
- Fixam o antigo (`gates/test/onboarding-autoupdate.test.mjs`):
  - `:50`: `autoupdate-sim-so-instrui` vira `…-grava-a-chave`;
  - `:61-62`: o `texto` segue sem `FORCE_AUTOUPDATE_PLUGINS`; a `frase` pode citá-lo;
  - `:115`: `conta-padrao-nao-grava` é **invertido** e vira `conta-padrao-com-instalacao-provada-grava` (MAJOR-1);
  - `:124`: no P9 da CLI, o `--sim` passa a gravar.
- Mutações:
  - MA1-a (grava sem pasta certa) ⇒ cai `conta-padrao-sem-instalacao-nao-grava` (m1: no `config-incerta-so-instrui` o código sai antes, por `uso === null`);
  - MA1-b (grava o objeto novo em vez do merge) ⇒ cai `preserva-outras-chaves`;
  - MA1-c (`ofertaAutoupdate` grava) ⇒ cai `sem-sim-nada-grava`;
  - MA1-d (reescreve quando já `true`) ⇒ cai `sim-idempotente`;
  - MA1-e (escreve no `known_marketplaces.json`) ⇒ cai `nao-toca-known-marketplaces`;
  - MA1-f (aceita o `uso` de outra pasta, ou dispensa o `realpath`) ⇒ cai `conta-padrao-sem-instalacao-nao-grava`;
  - MA1-g (`rename` no caminho do link) ⇒ cai `preserva-symlink`;
  - MA1-h (sem `chmod`) ⇒ cai `preserva-modo`;
  - MA1-i (sem `source`, grava só `autoUpdate`) ⇒ cai `sem-source-nao-grava`;
  - MA1-j (sobrescreve o `source` existente) ⇒ cai `entrada-existente-mantem-source`;
  - MA1-k (erro de leitura vira `{}` e grava) ⇒ cai `settings-invalido-nada-grava`;
  - MA1-l (`false` ⇒ `oferecer: false`) ⇒ cai `false-explicito-segue-oferecendo`;
  - MA1-m (fallback `'gabarito-mestre'` quando `uso === null`) ⇒ cai `env-sem-instalacao-nao-grava`;
  - MA1-n (dispensa a checagem "sob `HOME/.claude/plugins/`") ⇒ cai `plugin-fora-da-pasta-nao-grava`;
  - MA1-o (`comoVoltar` sempre "volte para false") ⇒ cai `como-voltar-entrada-criada` (Sombra r2, m5).
- P9: `onboarding.mjs autoupdate --sim` real com `CLAUDE_CONFIG_DIR=<tmp>/cfg-b` ⇒ `settings.json` relido pelo mesmo leitor da oferta ⇒ `oferecer: false`.

**REQ-AU-2 A skill passa a ligar (D-25-1).** `skills/gabarito-instalar/SKILL.md:81`.
- 3ª oferta, mesma posição e regra: `não, obrigado` em 1º, nenhuma em headless. "sim" ⇒ `--sim`, e a skill mostra `frase` e `comoVoltar`. Sai "Ele só instrui"; fica "você não edita o `settings.json`: quem grava é o comando".
- Reproduz: `skill-autoupdate-sem-so-instrui` em `texto.test.sh` (a linha não diz mais "só instrui" e ainda exige o padrão "não" em 1º).

**REQ-AU-3 README com o medido (D-25-2).** `README.md:56-68`; `scripts/test/texto.test.sh:507-510`.
- A linha "Auto-update" passa a dizer: o onboarding liga com o seu "sim" (ou a chave à mão); sobe as instalações user e project da pasta de config, só em sessão interativa, alguns segundos depois de abrir (uma sessão curta pode não pegar); vale depois de `/reload-plugins` ou na próxima sessão; `DISABLE_AUTOUPDATER=1` desliga, salvo `FORCE_AUTOUPDATE_PLUGINS=1`; repita em cada pasta de config.
- Nova linha: `instalar.sh --atualizar` continua necessário para o `tools/gabarito-gates/` do repo; o auto-update só sobe o plugin.
- Os comandos `--scope` seguem antes (a checagem `:507-508` fica).
- Fixam o antigo: `texto.test.sh:509-510` passa a exigir `FORCE_AUTOUPDATE_PLUGINS`, `/reload-plugins` e `instalar.sh --atualizar` na seção, e a **ausência** de "efeito não medido".
- Mutação MR-a (volta "efeito não medido") ⇒ cai `readme-autoupdate-medido`.

**REQ-VRS-1 2.7.0 (minor) (c).** O onboarding passa a gravar settings do usuário: comportamento novo, compatível. Manifestos, `package.test.mjs:49-50`, `texto.test.sh:279`; CHANGELOG `[2.7.0]` datada acima da `[2.6.0]`, com checagem de ordem como `:324-328`. Mutação MV1-a: versão só num manifesto ⇒ cai.

Permissão: nenhum REQ toca `guarda.ts`, `aneis.ts`, `decidir.ts` ou a classificação. A escrita em settings do usuário só acontece com `--sim`, pela skill, com o "sim" do dono (precedente F10).

## Task 0: spike (premissas A MEDIR)

Agente `gabarito-spike`, com `CLAUDE_CONFIG_DIR` e `HOME` temporários (nunca as pastas reais), marketplace local por `claude plugin marketplace add`, 2 versões. Saída: `.claude-tmp/gm25/t0-relatorio.md`, CONFIRMADA/REFUTADA com número. O spike de 2026-12-10 gravou na pasta de config real da 2ª conta (`setkey.py:2`); a T0 não repete isso.

| Q | Pergunta fechada | CONFIRMADA | REFUTADA ou inconclusiva (conservador) |
|---|---|---|---|
| Q1 | (iii) `extraKnownMarketplaces.<m>` com **só** `autoUpdate: true`, sem `source`, sobe o plugin numa sessão interativa (até 3 sessões de 90 s)? Só vale CONFIRMADA com mais 3 conferências (Sombra r1, m3): o debug não tem erro de settings nem "Invalid marketplace entry was ignored"; as outras chaves do settings seguem valendo; `claude plugin marketplace list` lista o marketplace | grava só `autoUpdate` | grava `{ source copiado, autoUpdate }` (forma do F3); sem `source` legível ⇒ instrui |
| Q4 | (i) Sem `DISABLE_AUTOUPDATER` e sem `FORCE_AUTOUPDATE_PLUGINS`, a chave sobe o plugin igual ao F3? Roda com `HOME` temporário e registra `claude --version` antes e depois, porque sem `DISABLE_AUTOUPDATER` o binário do Claude Code da máquina pode se atualizar (Sombra r1, m7) | README sem ressalva | README: "medido com o auto-updater desligado e `FORCE_AUTOUPDATE_PLUGINS=1`" |

A Q2 (toggle do `/plugin`) foi cortada (m9), e a Q3 (conta padrão) saiu pela MAJOR-1. Pergunta inconclusiva vai a `docs/backlog.md` na T3.

## Tasks propostas

| Task | REQs | Escopo | Depende de |
|---|---|---|---|
| T0 Spike | Q1, Q4 | `.claude-tmp/gm25/` | — |
| T1 Oferta grava | AU-1, AU-2 | `gates/scripts/onboarding-autoupdate.mjs`, `gates/scripts/onboarding.mjs` (despacho), `gates/scripts/onboarding-foco.mjs` (só o `export` de `lerSettings`, se reusada), `gates/test/onboarding-autoupdate.test.mjs`, `skills/gabarito-instalar/SKILL.md`. `gates/lib/config-claude.mjs` **não** muda | T0 |
| T2 README | AU-3, `texto.test.sh` de AU-2 | `README.md`, `scripts/test/texto.test.sh` | T0 (Q4) |
| T3 Versão | VRS-1 | manifestos, `package.test.mjs`, `texto.test.sh`, `CHANGELOG.md`, `docs/backlog.md` | T1, T2 |

Ondas: 0 = T0; 1 = T1 e T2 (disjuntas); 2 = T3. `texto.test.sh`: T2 → T3.

## Riscos

| Risco | Mitigação |
|---|---|
| Gravar no settings errado (2ª conta) | env válido ou instalação provada por `realpath`; P9 em `<tmp>/cfg-b`; MA1-a, MA1-f |
| Teste gravar na pasta de config real do dev | regra transversal de isolamento; assert `tmpdir`; MT-a |
| `settings.json` symlink vira arquivo comum, ou perde o modo | `rename` sobre o `realpath`, `chmod`; MA1-g, MA1-h |
| Claude Code regravar o settings a partir da cópia em memória e perder a chave | aceite relê o settings depois de fechar a sessão (m4) |
| Apagar configuração do usuário | merge de chave, JSON estrito, falha fecha; MA1-b, MA1-k |
| Usuário acha que "ligou e não subiu" (sessão curta, headless, `DISABLE_AUTOUPDATER`) | a `frase` e o README dizem o medido (F2, F4, F6); o aviso do cartão segue (D-25-3) |
| `source` copiado diverge do que o Claude Code espera | só no caminho conservador da Q1; cópia literal da entrada que o próprio Claude Code gravou |

## Rollout

T0 ⇒ emenda com as variantes ⇒ aprovação da Sombra ⇒ ondas ⇒ PR `enabler/GM-25-autoupdate-ligado ⇒ next`. A virada para `main`, a tag `gabarito-mestre--v2.7.0` e a release são do dono; esta spec não as autoriza. Quem está na 2.6.0 recebe a 2.7.0 pelo caminho de hoje (aviso do cartão ou comando). Volta: reverter o merge; a chave já gravada se desfaz pelo `comoVoltar`.

## Fora de escopo (dono: Gabriel)

| Item | Motivo | Gatilho |
|---|---|---|
| Hook que roda `claude plugin update` | D-25-4 | nenhum: anti-objetivo |
| Painel e leitura de planos depois do update | não é medível por agente | conferência do dono (Pendências) |
| "corrupted installLocation" dos marketplaces oficiais na 2ª conta (`debug-B7…:716`, `:718`) | máquina do dono, não produto | nenhum |
| Chave no settings do projeto (F7, (ii)) | a oferta grava na pasta de config; o projeto não entra | pedido do dono |
| Cartão dizer "versão nova no disco, rode /reload-plugins" quando a versão instalada > a em uso | escopo pequeno; a UI do Claude Code já diz (F5) | caso medido de usuário que não viu a UI |

## Escolhas do redator (c)

- **Texto da oferta:** "Quer que o Claude Code atualize o gabarito-mestre sozinho? Eu gravo 1 chave no settings.json desta pasta de config. Vale para a instalação da conta e as de projeto; a versão nova entra na sessão seguinte." Com `false` explícito, acrescenta: "Hoje está desligado de propósito; o sim troca para ligado."
- **Backup e relato:** sem arquivo de backup na pasta de config (evita lixo lá). O relato fica na saída do `--sim` (`arquivo`, `chave`, `anterior`), e a skill mostra `frase` e `comoVoltar` com o valor anterior exato.
- **Q1 inconclusiva:** grava a forma medida (`source` + `autoUpdate`), em vez de voltar a "só instrui". É a única forma com efeito medido.
- **Versão 2.7.0 minor**, conforme o brief.
- **Cartão com versão no disco > em uso:** fora de escopo (acima), com gatilho.

## MINOR → backlog

Da Sombra r1, para a T3 levar a `docs/backlog.md` (o plano pode absorver):
- **m5:** `autoUpdate: false` em managed settings vence a chave do usuário (`strings.txt:165173`). Falta 1 frase no README e na `frase`: "política da organização pode desligar".
- **m6 (P19; atualizado pela Sombra r2, m1):** os testes da oferta e do `settings-invalido` (hoje `:39`/`:46` e `:88`) mudam de nome e de função na T1. A T1 cobre o P19 deles. O `export` de `lerSettings` já está no escopo da T1.
- **m8:** "nada em headless" vive só na skill; o `--sim` da CLI não confere. Fica registrado como decisão (igual à GM-24), não como garantia de código.

## Pendências

- **(M, a medir) T0 Q1 e Q4:** decidem a forma gravada e a ressalva do README.
- **Conferência do dono depois da release:** painel e leitura de planos funcionando após um auto-update real.
- **Aceite:** o "sim" no onboarding, numa pasta de config temporária, grava só a chave (P9). Relido o `settings.json` **depois de fechar** a sessão em que o `--sim` rodou, a chave segue lá (m4). Uma release de teste sobe as instalações user e project na 1ª sessão interativa seguinte (repete o F3 com o caminho do produto). O README não diz mais "efeito não medido". A suíte e o `texto.test.sh` ficam verdes.
