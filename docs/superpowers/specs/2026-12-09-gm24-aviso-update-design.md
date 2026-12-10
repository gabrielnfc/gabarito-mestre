# GM-24: aviso de update do plugin (auto-update nativo + aviso no cartão)

Iniciativa: não vinculado · Epic: não vinculado (regra da GM-19, D-G39, herdada) · PBI: GM-24 (Enabler) · Versão: **2.6.0 (REQ-VRS-1)** · Data: 2026-12-09 · Base: `main` 92e3eeb7 (plugin 2.5.0) · Branch: `enabler/GM-24-aviso-update`

**STATUS: r3. A r3 aplica o parecer r1 da Sombra (`.claude-tmp/gm24/sombra-spec-r1.md`: MAJOR-1, MAJOR-2 e os MINOR m1 a m12). A r2 fechou as 3 lacunas do builder check com decisões do orquestrador (T1 depende da T0-Q5; o doctor obedece aos interruptores do cartão; T0 inconclusiva ⇒ caminho conservador). Nada foi executado.**
- **O que o sistema faz hoje:** a tabela "Fatos medidos".
- **O que está escrito que fará:** tudo a partir de "Decisões do dono".

**Objetivo (dono, 2026-12-09):** hoje nenhum usuário do plugin é avisado de versão nova, e `claude plugin update` sem `--scope` pega só 1 instalação. O dono tem o plugin em 2 contas (`CLAUDE_CONFIG_DIR` padrão e uma 2ª pasta de config), no escopo user e em vários `--scope project`. Meta: **o usuário sabe que está atrás e sabe o comando exato.**

**Desenho em uma frase:** o auto-update nativo do Claude Code é o caminho principal, e o onboarding oferece ligá-lo; o cartão de sessão é a rede de segurança. Ele compara a versão em uso com a última release, lida de um cache local que um processo destacado renova 1 vez por dia, e mostra 1 linha com o comando exato. Falha não mostra nada.

Fontes: decisões do dono no brief desta entrega (2026-12-09); `docs/aprendizados/processo-orquestrador.md` (P9, P15, P19, "Plugin local atualiza por `claude plugin update --scope`"); spec modelo `docs/superpowers/specs/2026-12-08-gm23-issues-design.md`.

Legenda: **(a, medido)** número de execução nesta redação · **(a, lido)** conferido no arquivo nesta redação · **(b)** dito por terceiro, por spike anterior ou deduzido sem execução · **(c)** escolha do redator, reversível · **(M, a medir)** falta medir. Requisitos são (c), salvo marca. Caminhos relativos a `plugins/gabarito-mestre/`, salvo `docs/`, `README.md`, `CHANGELOG.md` e `.claude-plugin/` da raiz.

## Fatos medidos (2026-12-09)

| # | Fato | Fonte | Marca |
|---|---|---|---|
| F1 | O cartão lê a lista de plugins instalados em `join(homedir(), '.claude', 'plugins', 'installed_plugins.json')`, sem olhar `CLAUDE_CONFIG_DIR`. A única saída hoje é `Plugins: superpowers presente/ausente`. Na 2ª conta, o cartão lê a lista da outra conta | `gates/scripts/cartao-sessao.mjs:288`, `:154-158`, `:311`, `:362` | (a, lido) |
| F2 | O mesmo caminho fixo aparece em mais 2 pontos de `gates/`. (i) `uso-subagent.mjs` só aceita transcript dentro de `~/.claude/projects`. Na 2ª conta, o transcript fica sob a outra pasta de config, `caminhoValido` devolve `null` e o hook `SubagentStop` não grava `custo.medicao`. (ii) `lerAutonomia` lê `~/.claude/gabarito-autonomia.json`, que é arquivo do gabarito, documentado como "interruptor da máquina". `harness-doctor.mjs:1472` e `onboarding-config.mjs:175` usam `<raiz do projeto>/.claude`, e isso está certo | `gates/scripts/uso-subagent.mjs:11-12`, `:73-83`; `gates/src/guarda.ts:338`; `harness-doctor.mjs:127`, `:1700`; `git grep` desta redação | (a, lido) |
| F3 | O cartão já monta `Harness: instalado <tools/gabarito-gates> · plugin <pluginRoot/.claude-plugin/plugin.json>` e acrescenta ` · rode instalar.sh --atualizar` quando as duas diferem. Linha com `\brode\b` é "pendente" e é a última a sair no corte | `cartao-sessao.mjs:286-287`, `:360-361`, `:401` | (a, lido) |
| F4 | Orçamento do cartão: `MAX_LINHAS = 40`; `LIMITE_CONTEXTO = 4329` caracteres (cartão + instantâneo); `systemMessage` com ≤ 3 linhas de ≤ 160 caracteres. O hook tem `timeout 30` e o doctor em cache gasta até 20 s **síncrono** | `cartao-sessao.mjs:30`, `:38-40`, `:43`, `:161-195`; `hooks/hooks.json` (SessionStart, `timeout: 30`) | (a, lido) |
| F5 | A 3ª linha da `systemMessage` é `Modelo <alias> · slots <n>` com onboarding e `Cartão completo no contexto da sessão` sem ele. Sem onboarding, `coletar` sai cedo (`semOnboarding: true`) e o `additionalContext` tem 1 linha só (G9) | `cartao-sessao.mjs:212-213`, `:664-667`; `hooks/test/sessao.test.mjs` | (a, lido) |
| F6 | `session-card.sh` captura a saída do node com `SAIDA=$(… node "$SCRIPT" --hook …)`. A substituição de comando espera fechar o stdout: um filho que herde o stdout prende o hook | `hooks/session-card.sh:29` | (a, lido) |
| F7 | Formato de `installed_plugins.json` (`version: 2`): `plugins["<nome>@<marketplace>"]` é uma lista de `{scope, projectPath?, installPath, version, installedAt, lastUpdated, gitCommitSha, entryDeclarations}`. `projectPath` só existe em `scope: project`. **O `installPath` é compartilhado por versão** (conta 2: 10 entradas, 2 `installPath`; conta padrão: 5 entradas, 1 `installPath`). O `pluginRoot` diz a versão em uso, mas **não diz o escopo** | leitura por `python3 -I` das 2 contas, só chaves e contagens | (a, medido) |
| F8 | Conta 2, depois da release 2.5.0: 10 instalações do gabarito; **7 em `scope: project` seguem na 2.4.0**. Das 9 de projeto, só 4 têm o `projectPath` existente. Conta padrão: 5 instalações, todas 2.5.0, 4 de 4 `projectPath` existentes | idem | (a, medido) |
| F9 | Releases do repo: 14. Todas têm tag `gabarito-mestre--v<semver>`; 2 são prerelease (`2.1.0-alpha.1`, `2.1.0-alpha.2`); a `Latest` é 2.5.0 (`gabarito-mestre--v2.5.0`) | `gh release list -R gabrielnfc/gabarito-mestre --limit 40` | (a, medido) |
| F10 | CLI 2.1.340: `claude plugin update [--scope user\|project\|local\|managed] <plugin>`, com padrão `auto-detect`, e a atualização pede reinício. Nenhum subcomando de `plugin` ou `plugin marketplace` liga o auto-update | `claude plugin update --help`, `claude plugin marketplace --help`, `… add --help` | (a, medido) |
| F11 | O binário 2.1.340 tem estes textos: um `autoUpdate` por marketplace ("Auto-update is on for this marketplace and its installed plugins", "in extraKnownMarketplaces, the entry … sets autoUpdate to false. Claude Code reads that entry only from A…", com o resto cortado) e "the auto-updater is off, so plugins update only with FORCE_AUTOUPDATE_PLUGINS=1 and \"autoUpdate\": true". Também há um interruptor em `/plugin` > marketplaces. **Não se sabe** onde a chave é lida (user, project, managed), nem se ela cobre o escopo project | `strings` do binário, em arquivo temporário apagado depois | (b); (M) na T0 |
| F12 | Nenhuma das 2 contas tem `autoUpdate` na entrada `gabarito-mestre` de `extraKnownMarketplaces` (`settings.json`) nem em `plugins/known_marketplaces.json`. Hoje o auto-update está desligado nas duas | leitura das chaves por `python3 -I` | (a, medido) |
| F13 | O README já diz "Auto-update está desligado por padrão em marketplaces não-Anthropic: `claude plugin update gabarito-mestre` ou ligue em `/plugin`", sem dizer como e sem `--scope`. E diz que o cartão lê `~/.claude/plugins/installed_plugins.json` | `README.md:29`, `:126` | (a, lido) |
| F14 | Atualizar a instalação de projeto pede `claude plugin update … --scope project` rodado com o cwd no projeto. Foi medido 8 de 8 na GM-18 | `docs/aprendizados/processo-orquestrador.md`, linha "Plugin local atualiza por `claude plugin update --scope`" | (b, medido na GM-18) |
| F15 | O doctor declara itens em `CHECKS` (`{id, rule, level, kind, label, fix, detect}`). Item `level: 'warn'` "não muda o nível nem quebra o CI". O doctor roda no CI do consumidor pela cópia em `tools/gabarito-gates/`, que não tem `.claude-plugin/plugin.json` | `gates/scripts/harness-doctor.mjs:511`, `:1004-1019`, `:1137-1153`, `:1383`, `:1727-1734` | (a, lido) |
| F16 | Para oferecer algo no onboarding, o padrão é um subcomando de `onboarding.mjs`. Sem `--sim`, ele só lê e devolve `{ok, oferecer, texto, opcoes, default}`. Com `--sim`, grava 1 arquivo por merge de chave. A skill faz as ofertas depois do `gravar`, uma de cada vez, com o padrão "não" em 1º, e nenhuma em modo headless | `gates/scripts/onboarding.mjs:25-26`, `:996-1009`; `gates/scripts/onboarding-foco.mjs:1-25`; `skills/gabarito-instalar/SKILL.md:70-80` | (a, lido) |
| F17 | `instalar.sh --atualizar` termina com avisos `── …` e `exit 0`, sem dizer nada sobre a versão do plugin | `scripts/instalar.sh:127-135` | (a, lido) |
| F18 | Os testes repassam o ambiente inteiro aos filhos (`{ ...process.env, HOME: c.home, … }`). Corrigido o F2, um `CLAUDE_CONFIG_DIR` da máquina de quem roda os testes vazaria para eles | `gates/test/uso-subagent.test.mjs:39`, `:69`, `:172`, `:260`; `gates/test/cartao-sessao.test.mjs:458`, `:507`, `:944` | (a, lido) |
| F19 | Versão nos manifestos: `.claude-plugin/plugin.json` e `gates/package.json` estão em 2.5.0, conferidos por `gates/test/package.test.mjs:49-50` e `scripts/test/texto.test.sh:279`, `:318-323`. O `marketplace.json` da raiz não tem `version` | leitura | (a, lido) |

Não medido (vai à T0 e a Pendências): F11 (onde o auto-update é ligado e o que ele cobre), se o hook e as CLIs recebem `CLAUDE_CONFIG_DIR`.

## Decisões do dono (decididas; não reabrir sem fato novo)

- **D-24-1 Caminho principal: auto-update NATIVO do Claude Code.** Ele vem desligado por padrão em marketplace de terceiro (F13). O onboarding (skill `gabarito-instalar`) **oferece** ligar, e o README e o `instalar.sh --atualizar` dizem como.
- **D-24-2 Rede de segurança: o cartão de sessão compara a versão do plugin em uso com a última release.**
  - A fonte da última versão é a API de releases do GitHub, consultada **em segundo plano** (abordagem A, escolhida pelo dono em 2026-12-09).
  - O cartão nunca espera rede. Ele lê o cache (validade de 24 h). Com o cache vencido, dispara um refresh destacado, que grava o cache para a próxima sessão.
  - Qualquer falha é silêncio: nenhuma linha.
  - Plugin atrás: 1 linha com o comando exato, com `--scope project` quando a instalação em uso é de projeto e com `CLAUDE_CONFIG_DIR` quando a pasta de config não é a padrão.
- **D-24-3 O doctor (`harness-doctor`) ganha o item "plugin atrás da release"**, que lê o mesmo cache. A forma de falhar está decidida na REQ-UPD-4: sem rede própria, e falha não acusa nada.
- **D-24-4 REJEITADO: hook que roda `claude plugin update` sozinho.** Ele mexe na config e erra o escopo. Ver "Fora de escopo" e "Anti-objetivos".
- **D-24-5 Abordagens descartadas:** B (consulta síncrona com timeout de ~1,5 s) e C (clone local do marketplace, sem rede). Ver "Abordagens".

## Abordagens

| | Abordagem | Custo por sessão | Fica velha? | Veredito |
|---|---|---|---|---|
| **A** | Cache local de 24 h renovado por processo destacado. O cartão só lê o arquivo | leitura de 1 arquivo + `spawn` destacado quando vencido (sem espera) | no máximo 24 h, mais o atraso de 1 sessão: a 1ª sessão depois de vencer ainda mostra o cache velho | **escolhida (dono, 2026-12-09)** |
| B | `fetch` síncrono no hook com timeout de ~1,5 s | até 1,5 s em **toda** sessão (startup, resume, clear, compact); offline paga o timeout inteiro | nunca | descartada: atrasa toda sessão, e o hook já gasta até 20 s no doctor (F4) |
| C | Ler a versão do clone local do marketplace (`plugins/marketplaces/…`), sem rede | ~0 | sim: o clone só anda quando o Claude Code atualiza o marketplace, e isso não acontece justamente com o auto-update desligado, que é o caso que importa | descartada |

## Objetivos

1. Na 1ª sessão depois de o cache ver a release nova (≤ 24 h, mais 1 sessão), quem está atrás vê **1 linha** com a versão em uso, a última e o **comando exato** para a instalação desta sessão: escopo e pasta de config certos.
2. O onboarding oferece ligar o auto-update nativo, com consentimento explícito.
3. O doctor diz "plugin atrás da release" pelo mesmo cache e conta as outras instalações atrás nesta conta.
4. O cartão e o hook `SubagentStop` passam a respeitar `CLAUDE_CONFIG_DIR` (REQ-CFG-1).

## Não-objetivos

- Atualizar o plugin. O gabarito só avisa e diz o comando; quem roda é o usuário.
- Avisar de versão do Claude Code ou de outros plugins (o superpowers incluso).
- Changelog na linha do aviso: o link da release basta, no README.
- Varrer outras pastas de config além da que está em uso.

## Anti-objetivos (nunca)

- **O aviso nunca bloqueia nem atrasa a sessão.** Nenhum `await` de rede no caminho do hook. Falha de qualquer tipo (sem rede, timeout, HTTP ≠ 200, JSON ruim, cache corrompido, versão ilegível, instalação não identificada) não gera linha nem `systemMessage`, e o exit continua 0.
- **Nunca manda dado do usuário.** A requisição é só `GET` público, sem cookie, sem token (`GH_TOKEN`, `GITHUB_TOKEN` e `gh auth` nunca são lidos) e sem query além de `per_page`. O `User-Agent` é genérico e fixo, `gabarito-mestre-aviso-update`, sem versão, conta, caminho ou id de sessão. Nada é gravado em telemetria nem no diário.
- **Nunca roda `claude plugin update`, `claude plugin marketplace update` nem edita settings do usuário sozinho** (D-24-4). A única escrita em settings é a da oferta do onboarding, com "sim" explícito (REQ-UPD-5).
- Nunca mais de 1 consulta por máquina a cada 24 h, mais 1 tentativa por hora depois de falha.
- Nunca deixa processo vivo além do teto do refresh (10 s).

## Restrições

- Node ≥ 22.18 (`fetch` global), bash 3.2 (macOS) no `instalar.sh`, sem dependência nova.
- O orçamento do cartão (F4) não muda: `MAX_LINHAS`, `LIMITE_CONTEXTO`, 3 linhas × 160 na `systemMessage`.
- Os testes não usam rede externa. A fonte é injetada por ambiente e o servidor de teste fica em `127.0.0.1`.
- Rate limit da API sem token: 60 requisições/h por IP **(b, doc pública do GitHub)**. Com cache de 24 h e recuo de 1 h, uma máquina gasta ≤ 24 consultas/dia no pior caso (offline intermitente) e 1/dia no normal.
- Repo público (`github.com/gabrielnfc/gabarito-mestre`). A API de releases responde sem autenticação.

## Requisitos

Regras transversais (iguais às da GM-23):
- Fixtures genéricas: `gabarito-mestre@gabarito-mestre`, projeto `/tmp/…/proj`, pasta de config `<tmp>/cfg-b`. Nenhum caminho pessoal.
- Os testes de cada REQ vêm em 2 grupos: **reproduz** (falha hoje e passa com a mudança) e **regressão** (cláusula negativa, com troca de valor antes do commit, P15).
- **P19:** "Fixam o antigo" lista os testes que afirmam o comportamento de hoje.
- **P9:** cada REQ que cruza camada nomeia 1 teste pelo adaptador real.

### Pasta de config do Claude Code

**REQ-CFG-1 `CLAUDE_CONFIG_DIR` vale em todo lugar que lê estado do Claude Code (defeito achado, F1, F2).** Novo `gates/lib/config-claude.mjs`; `gates/scripts/cartao-sessao.mjs:288`; `gates/scripts/uso-subagent.mjs:73-83`.
- Uma função só: `dirConfigClaude(env = process.env)` ⇒ `env.CLAUDE_CONFIG_DIR` quando é caminho absoluto não vazio; senão, `join(homedir(), '.claude')`. Caminho relativo, vazio ou com `\0` cai no padrão (fail-safe, sem lançar).
- O cartão lê `installed_plugins.json` em `join(dirConfigClaude(), 'plugins', 'installed_plugins.json')`. `opts.installedPlugins` e `GABARITO_INSTALLED_PLUGINS` seguem com precedência (os testes dependem disso).
- `uso-subagent.mjs` aceita transcript dentro de `realpath(join(dirConfigClaude(), 'projects'))`, com a mesma regra de separador.
- **`lerAutonomia` (`guarda.ts:338`) NÃO muda (c).** O arquivo é do gabarito, não do Claude Code, e está documentado como interruptor **da máquina** (`harness-doctor.mjs:127`, `:1700`). Movê-lo por conta muda quem liga a autonomia, e isso é regra de permissão. Fica em "Fora de escopo", com gatilho.
- **Fonte da pasta depende da T0-Q5 (decisão do orquestrador):** CONFIRMADA ⇒ o env, como acima; REFUTADA ou inconclusiva ⇒ o plano B da T0 (pasta derivada do `transcript_path` do stdin). A T1 só começa depois da T0, e as REQ-UPD-2, UPD-3 e UPD-5 (T2, T3, T5) usam a mesma `dirConfigClaude`, sem 2ª regra. No plano B, os cenários abaixo trocam "env" por "`transcript_path` sob `<tmp>/cfg-b/projects/`".
- **CLIs no plano B (Sombra r1, MAJOR-1):** `onboarding.mjs autoupdate` (rodado pela skill por Bash) e `harness-doctor.mjs` não têm o stdin do hook. Nelas, `dirConfigClaude` usa **só o env**. Sem o env, a pasta da conta é **desconhecida**: a função devolve `{ dir: HOME/.claude, certo: false }`, e quem a chama decide. A REQ-UPD-5 fica obrigatoriamente em T0-L2 (não grava). O doctor omite o prefixo, diz "na pasta de config em uso" e não lista outras instalações (REQ-UPD-4). Com o env presente, vale o env, com `certo: true`.
- No plano B, o `--hook` do `cartao-sessao.mjs` repassa o `transcript_path` do stdin (`interpretarEntrada`) até `coletar`, e o `uso-subagent.mjs` usa o `agent_transcript_path` que já lê.
- Dado `CLAUDE_CONFIG_DIR=<tmp>/cfg-b` com `installed_plugins.json` que tem `superpowers@x`, e um `HOME` cujo `.claude/plugins/installed_plugins.json` não tem o superpowers, Quando `coletar` roda sem `opts.installedPlugins`, Então `superpowers` = `presente (c)`.
- Dado `CLAUDE_CONFIG_DIR` vazio ou relativo, Então vale `HOME/.claude` (regressão).
- Dado `CLAUDE_CONFIG_DIR=<tmp>/cfg-b` e transcript em `<tmp>/cfg-b/projects/p/x.jsonl`, Quando o hook `SubagentStop` roda, Então grava `custo.medicao`. O mesmo transcript sob `HOME/.claude/projects` **não** vale com `CLAUDE_CONFIG_DIR` definido.
- Reproduz: `config-dir-installed-plugins`, `subagent-transcript-config-dir`. Regressão: `config-dir-vazio-usa-home`, `config-dir-relativo-usa-home`, `subagent-fora-do-config-dir-recusa`, `installed-plugins-env-precede`.
- Fixam o antigo (só fixture, sem mudar asserção):
  - `gates/test/uso-subagent.test.mjs:69`, `:172`, `:260`: passam `CLAUDE_CONFIG_DIR: ''` ao filho (F18);
  - `:133-137` (`comHome`): zera e restaura `CLAUDE_CONFIG_DIR` junto com `HOME`;
  - os `spawnSync` de `cartao-sessao.test.mjs` que já passam `GABARITO_INSTALLED_PLUGINS`: sem mudança.
- Mutações: MC1-a (`dirConfigClaude` ignora o env) ⇒ cai `config-dir-installed-plugins`. MC1-b (aceita env relativo) ⇒ cai `config-dir-relativo-usa-home`. MC1-c (`uso-subagent` volta ao caminho fixo) ⇒ cai `subagent-transcript-config-dir`.
- P9: `uso-subagent.mjs` real por stdin, com `CLAUDE_CONFIG_DIR` no env do filho ⇒ diário lido pelo `dist/diario.js` real.

### Última release e comando de update

**REQ-UPD-1 Cache da última release, renovado em segundo plano (D-24-2).** Novo `gates/scripts/aviso-update.mjs` (nome: ver "Deixado ao construtor").
- **Fonte.** `GET https://api.github.com/repos/<dono>/<repo>/releases?per_page=100`.
  - `<dono>/<repo>` vem do campo `repository` do `plugin.json` do `pluginRoot` (hoje `https://github.com/gabrielnfc/gabarito-mestre`). Campo ausente ou fora da forma `https://github.com/<a>/<b>` ⇒ silêncio.
  - `GABARITO_RELEASES_URL` substitui a URL inteira (testes; aceita só `http://127.0.0.1:<porta>/…`, `http://localhost:<porta>/…` ou `https://api.github.com/…`).
  - Cabeçalhos: só `Accept: application/vnd.github+json` e `User-Agent: gabarito-mestre-aviso-update`.
  - Prazo do GET: 10 s. `GABARITO_RELEASE_TIMEOUT_MS` só vale quando `GABARITO_RELEASES_URL` é de loopback (mesma lista), para os testes de servidor mudo não custarem 10 s cada (Sombra r1, m4). Fora disso, é ignorado.
- **Escolha.** Das releases, só valem as que têm `draft !== true`, `prerelease !== true` e `tag_name` que casa `^<nome>--v(\d+\.\d+\.\d+)$`, em que `<nome>` é o `name` do `plugin.json` (`gabarito-mestre`). A "última" é o maior semver entre elas, **não** o campo `Latest` nem a ordem da API. Tag com sufixo (`-alpha.1`), sem prefixo ou com semver inválido fica de fora. Nenhuma válida ⇒ grava `ultima: null` (silêncio).
- **Cache por máquina (c):** `${XDG_CACHE_HOME:-$HOME/.cache}/gabarito-mestre/ultima-release.json`, com `GABARITO_CACHE_RELEASE` como override. Motivo: o dado é público e igual para todas as contas e projetos. Por máquina, as duas contas fazem 1 consulta, e nada vai ao repo do usuário (`.harness/` ficaria sujo e multiplicaria as consultas por projeto).
- **Forma:** `{ formato: 1, ultima: "2.6.0" | null, tag: "<tag>" | null, url: "<html_url>" | null, consultadoEm: ISO | null, tentativaEm: ISO }`. Escrita por tmp + `rename`. Leitura que falha no `JSON.parse`, com forma errada ou `ultima` fora de `^\d+\.\d+\.\d+$` ⇒ cache ausente.
- **Quando renovar:**
  - `consultadoEm` ausente ou > 24 h, **e** `tentativaEm` ausente ou > 1 h (recuo depois de falha);
  - data no futuro (> 1 h) vale como ausente;
  - `CI` definido ou `GABARITO_AVISO_UPDATE=0` ⇒ nunca renova (e o aviso some, REQ-UPD-3).
- **Refresh destacado:** `spawn(process.execPath, [aviso-update.mjs, '--renovar'], { detached: true, stdio: 'ignore', env: <só PATH, HOME, XDG_CACHE_HOME, GABARITO_CACHE_RELEASE, GABARITO_RELEASES_URL> }).unref()`.
  - `stdio: 'ignore'` é obrigatório (F6): o filho não pode herdar o stdout do hook.
  - A 1ª instrução do filho arma um watchdog duro, `setTimeout(() => process.exit(0), 12_000)`, sem `unref` e independente do sinal (Sombra r1, m1).
  - O filho grava `tentativaEm` **antes** do GET e aborta o GET em 10 s (`AbortSignal.timeout`). Ele lê o corpo em stream, com teto de 1 MiB e o mesmo sinal (nunca `res.json()`). Sai sozinho (`process.exit`) em qualquer caminho e nunca imprime nada.
  - O lock (`<cache>.lock`, `O_EXCL`; com mais de 60 s vale como abandonado) é **opcional** (Sombra r1, m5): `tentativaEm` gravado antes do GET, mais o recuo de 1 h, já limita a corrida a ≤ 2 GETs.
  - O teto de 1 MiB cabe: a medição da Sombra deu 91.234 bytes para 14 releases (≈ 6,5 KB cada; 100 releases ≈ 650 KB).
  - Falha (rede, HTTP ≠ 200, corpo > 1 MiB, JSON inválido) não toca `ultima` nem `consultadoEm`.
  - Com o lock (se houver) tomado por outro, sai sem fazer nada.
  - `spawn` que lança ⇒ engolido (silêncio).
- **Entrypoint (Sombra r1, m8):** `aviso-update.mjs` (e o `onboarding-autoupdate.mjs` da REQ-UPD-5, se tiver CLI própria) usam a guarda de entrypoint com `realpath` (`ehEntrypoint` de `lib/cli.mjs`) e entram em `gates/test/entrypoint-guard.test.mjs`. Sem isso, chamados por um symlink do cache do plugin, o `main` não roda, sai 0 e o cache nunca renova: um silêncio indetectável.
- **Testes sem rede:** a suíte (`gates/package.json` `test*`, `scripts/test/mod-test.sh`, `hooks/test`) roda com `GABARITO_AVISO_UPDATE=0`. Os testes desta REQ ligam o aviso e apontam `GABARITO_RELEASES_URL` e `GABARITO_CACHE_RELEASE` para o `127.0.0.1` e o `tmp`. Eles também **apagam `CI` do env do filho**, porque o GitHub Actions define `CI=true` e o `ci-nao-renova` os desligaria só no CI (Sombra r1, m2). O CI roda `hooks/test`, `instalar.test.sh` e `texto.test.sh` direto, fora do `package.json` (`.github/workflows/ci.yml:76`, `:90`, `:102`). Por isso o desligamento vai também no helper comum de `hooks/test` (`hooks/test/_comum.mjs` ou equivalente) e nesses scripts (Sombra r1, m3). O mecanismo é do construtor; o aceite é a prova abaixo.
- Dado releases `[2.5.0, 2.6.0-alpha.1 (prerelease), 2.4.9 (draft), v9.9.9 (sem prefixo), outro--v3.0.0, 2.5.1]`, Então `ultima = "2.5.1"`.
- Dado `Latest` marcada na 2.4.0 e 2.5.0 publicada, Então `ultima = "2.5.0"` (semver, não o campo).
- Dado cache com `consultadoEm` de 23 h, Então não renova. Com 25 h, renova. Com 25 h e `tentativaEm` de 30 min, não renova.
- Dado servidor que responde 500, ou que nunca responde, Então o cache mantém `ultima` e `consultadoEm`, grava `tentativaEm`, e o filho sai em ≤ 15 s.
- Dado servidor que registra cabeçalhos, Então a requisição não tem `Authorization` nem `Cookie`, mesmo com `GH_TOKEN` e `GITHUB_TOKEN` no ambiente do pai, e o `User-Agent` é exatamente `gabarito-mestre-aviso-update`.
- Dado 2 `--renovar` ao mesmo tempo, Então o servidor recebe ≤ 2 GETs (1 com lock).
- **Prova "sem rede":** a suíte inteira roda com `GABARITO_RELEASES_URL` apontando para um servidor local que conta pedidos e `GABARITO_CACHE_RELEASE` num `tmp` vazio. Ao fim, o contador fica igual ao número de GETs esperados pelos testes desta REQ, e nenhum arquivo é criado em `$HOME/.cache/gabarito-mestre/`. A prova cobre **cada comando de teste do `ci.yml`**, não só o `npm test` (m3).
- Reproduz: `release-filtra-prefixo-draft-prerelease`, `release-semver-nao-latest`, `cache-24h-e-recuo-1h`, `renovar-falha-nao-apaga`, `renovar-sem-token-ua-generico`, `renovar-lock-um-get`, `renovar-servidor-mudo-sai`. Regressão: `cache-corrompido-vale-ausente`, `cache-futuro-vale-ausente`, `ci-nao-renova`, `aviso-desligado-nao-renova`.
- Mutações: MU1-a (aceitar prerelease) ⇒ cai `release-filtra-…`. MU1-b (usar o 1º da lista) ⇒ cai `release-semver-nao-latest`. MU1-c (sem recuo de 1 h) ⇒ cai `cache-24h-e-recuo-1h`. MU1-d (repassar o env inteiro ao filho) ⇒ cai `renovar-sem-token-ua-generico`. MU1-e (`stdio: 'inherit'`) ⇒ cai a P9 da REQ-UPD-3.

**REQ-UPD-2 Versão em uso, escopo da instalação e comando exato.** `aviso-update.mjs` (funções puras).
- **Versão em uso:** `version` do `<pluginRoot>/.claude-plugin/plugin.json` (o mesmo de `cartao-sessao.mjs:287`). Fora de `^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$` ⇒ silêncio.
- **Atrás:** semver em uso < `ultima`, com precedência de prerelease. `2.6.0-alpha.1` em uso e `ultima = 2.5.0` ⇒ **não** está atrás. Igual ou à frente ⇒ silêncio.
- **Instalação em uso (F7: `installPath` não diz o escopo):** lê `join(dirConfigClaude(), 'plugins', 'installed_plugins.json')`.
  - Candidatas: as entradas de chave `^<nome>@` cujo `realpath(installPath)` = `realpath(pluginRoot)`. Nenhuma (plugin em `--plugin-dir`, cópia de desenvolvimento) ⇒ silêncio.
  - Entre as candidatas, a de `scope` `project` ou `local` cujo `realpath(projectPath)` = raiz do repo (`resolverRaiz(cwd)`) ⇒ esse escopo; senão a de `scope: user` ⇒ `user`; `managed` ou nenhuma dessas ⇒ silêncio.
  - Quando há `user` e `project` para o mesmo projeto, vence `project` **(c)**. Não há pergunta na T0 (Sombra r1, m5). Com versões diferentes, `realpath(installPath) = pluginRoot` já diz qual carregou; com a mesma versão, as duas recomendações levam à mesma versão nova.
  - **Worktree (Sombra r1, m12):** a raiz comparada com o `projectPath` é a do checkout principal, `dirname(realpath(git rev-parse --git-common-dir))`, e também `resolverRaiz(cwd)`: vale a que casar. Assim, uma sessão numa worktree do loop (`.harness/worktrees/<n>`) acha a instalação project do repo. Sem git, só `resolverRaiz(cwd)`.
- **Comando:** `[CLAUDE_CONFIG_DIR=<dir> ]claude plugin update <chave> --scope <escopo>`.
  - `<chave>` é a chave exata do `installed_plugins.json` (ex.: `gabarito-mestre@gabarito-mestre`), e não um nome fixo, porque o marketplace pode ter outro nome.
  - `--scope` vai **sempre**, inclusive `user` (F10: o padrão `auto-detect` pega 1 instalação).
  - O prefixo só entra quando `dirConfigClaude()` ≠ `join(homedir(), '.claude')`. Dentro de `HOME`, sai `CLAUDE_CONFIG_DIR="$HOME/<relativo>"`; fora, `CLAUDE_CONFIG_DIR='<absoluto>'`. Caminho com `'`, `"`, `$`, `` ` ``, `\` ou controle ⇒ sem comando (silêncio): nada do disco vira shell sem filtro.
  - `project` e `local` rodam com o cwd no projeto (F14). A linha diz "neste projeto" e não leva `cd`.
- Dado as entradas da F7 (user 2.5.0 e project 2.4.0 neste projeto, `pluginRoot` = `installPath` da 2.4.0), Então escopo `project`, em uso 2.4.0.
- Dado `pluginRoot` = `installPath` da 2.5.0, com uma entrada user e uma project de **outro** projeto, Então escopo `user`.
- Dado `CLAUDE_CONFIG_DIR=$HOME/.cfg-b`, Então o comando começa com `CLAUDE_CONFIG_DIR="$HOME/.cfg-b" claude plugin update gabarito-mestre@gabarito-mestre --scope`.
- Dado o padrão (`HOME/.claude`), Então não há prefixo.
- Reproduz: `escopo-project-por-projectPath`, `escopo-user-fora-do-projeto`, `comando-config-dir-home`, `comando-config-dir-fora-home`, `comando-scope-sempre`, `semver-prerelease-nao-atras`. Regressão: `plugin-dir-sem-entrada-silencio`, `managed-silencio`, `caminho-com-aspas-silencio`, `igual-ou-a-frente-silencio`.
- Mutações: MU2-a (escopo pela 1ª entrada) ⇒ cai `escopo-project-por-projectPath`. MU2-b (omitir `--scope user`) ⇒ cai `comando-scope-sempre`. MU2-c (prefixo sempre) ⇒ cai a regressão do padrão. MU2-d (comparação textual de versão, `"2.10.0" < "2.9.0"`) ⇒ cai um caso `2.9.0 × 2.10.0` que o construtor acrescenta.

### Cartão de sessão

**REQ-UPD-3 Uma linha no cartão e na mensagem, sem esperar rede (D-24-2).** `gates/scripts/cartao-sessao.mjs` (`coletar`, `montarCartao`, `montarSaidaHook`).
- `coletar` calcula `aviso = avisoDeUpdate({ pluginRoot, raiz, agora, env })` **também sem onboarding**: o plugin atrás não depende do repo, e a conta vem antes do `return` de `semOnboarding` (F5). A função só lê arquivos e, se o cache venceu (REQ-UPD-1), chama o `spawn` destacado. Qualquer exceção vira `aviso = null`.
- **Com onboarding**, na linha `Harness:` o segmento `plugin <v>` **é trocado** (não acrescentado) por `plugin <em uso> atrás da <ultima> — rode: <comando>` (com ` neste projeto` quando o escopo é `project` ou `local`). Com instalado ≠ plugin, o ` · rode instalar.sh --atualizar` de hoje continua depois, e um teste fixa a convivência dos dois (Sombra r1, m6). A linha continua 1 só e casa `PENDENTE` por `\brode\b` (F3), então é a última a sair no corte. Os índices das outras linhas não mudam.
- **A `systemMessage`** troca a 3ª linha por `Plugin <em uso> atrás da <ultima> · rode: <comando>`, com e sem onboarding. Se passar de 160 caracteres, vira `Plugin <em uso> atrás da <ultima> · comando no cartão da sessão`, e com onboarding o comando inteiro fica na linha `Harness:`. Sem onboarding e acima de 160, `additionalContext` ganha 1 linha `GABARITO: plugin <em uso> atrás da <ultima> — rode: <comando>`, e essa é a única exceção à linha única do G9, sempre na 2ª linha.
- Sem aviso, tudo fica byte a byte igual a hoje.
- Dado cache com `ultima = 2.6.0`, plugin 2.5.0 e escopo user, Então a linha `Harness:` é `Harness: instalado 2.5.0 · plugin 2.5.0 atrás da 2.6.0 — rode: claude plugin update gabarito-mestre@gabarito-mestre --scope user`, e a 3ª linha da `systemMessage` é `Plugin 2.5.0 atrás da 2.6.0 · rode: claude plugin update gabarito-mestre@gabarito-mestre --scope user`.
- Dado o mesmo sem onboarding, Então `additionalContext` segue com 1 linha (`LINHA_SEM_ONBOARDING`) e a `systemMessage` traz o aviso na 3ª linha.
- Dado cache ausente, vencido, corrompido, `ultima: null`, versão igual, `GABARITO_AVISO_UPDATE=0`, `CI=1` ou instalação não identificada, Então cartão e `systemMessage` iguais aos de hoje (regressão, byte a byte com o aviso desligado).
- Dado cache vencido, Então `coletar` chama o `spawn` destacado 1 vez (spawner injetado por `opts`) e **não** o espera. Sessão seguinte com o cache renovado ⇒ a linha aparece.
- Reproduz: `cartao-aviso-user`, `cartao-aviso-project-neste-projeto`, `cartao-aviso-sem-onboarding`, `mensagem-aviso-160-cai-para-cartao`, `cartao-vencido-dispara-sem-esperar`, `harness-aviso-e-instalar-atualizar-juntos` (m6), `aviso-em-worktree-acha-project` (m12). Regressão: `cartao-sem-aviso-igual` (todas as causas de silêncio acima, 1 caso cada), `corte-preserva-linha-harness`.
- Fixam o antigo:
  - `gates/test/cartao-sessao.test.mjs:221`, `:258` (linha `Harness:` exata): sem mudança, rodam com o aviso desligado;
  - `hooks/test/sessao.test.mjs` (G9, 1 linha sem onboarding): sem mudança, com o aviso desligado. O plano roda `git grep -n "systemMessage" gates/test hooks/test` e lista os casos que fixam a 3ª linha; eles rodam com o aviso desligado (só fixture).
- Mutações: MU3-a (aviso só com onboarding) ⇒ cai `cartao-aviso-sem-onboarding`. MU3-b (`await` do refresh no `coletar`) ⇒ cai a P9. MU3-c (aviso sem `\brode\b`, cortável antes) ⇒ cai `corte-preserva-linha-harness`.
- **P9 (obrigatória):** `hooks/session-card.sh` real por stdin, com `GABARITO_RELEASES_URL` num servidor local que **segura a conexão sem responder** e o cache vencido. Com o cache do doctor válido na fixture (o doctor não pesa), o tempo de parede do `session-card.sh` é **≤ 3 s** (Sombra r1, MAJOR-2). O prazo do GET no filho continua no padrão de 10 s, nunca o injetável da m4, para a margem até o abort ficar ≥ 7 s: com `stdio: 'inherit'` (MU1-e) ou `await` (MU3-b), o hook leva ≥ 10 s e a mutação morre sem corrida. O filho destacado sai sozinho em ≤ 15 s (o pid some). Esse número é o critério de "o hook não espera a rede". 2º cenário: o servidor responde a 2.6.0, o 1º hook sai sem a linha, o cache aparece em ≤ 5 s (sondagem) e o 2º hook mostra a linha.

### Doctor

**REQ-UPD-4 Item `plugin-atras-da-release` (D-24-3).** `gates/scripts/harness-doctor.mjs` (`CHECKS`).
- `{ id: 'plugin-atras-da-release', rule: 'REQ-UPD-4', level: 'warn', kind: 'scan' }`: não muda o nível nem o rc, como os outros `warn` (F15).
- **Sem rede própria (decidido aqui, (c)):** o doctor lê o mesmo cache da REQ-UPD-1 e **não** dispara refresh.
  - Motivo: o doctor roda no CI do consumidor e no `instalar.sh`. Rede ali deixa o CI dependente do GitHub e do rate limit compartilhado do runner, e o doctor mede o repo, não a internet.
  - O cache que o cartão renova chega ao doctor na mesma máquina. No CI não há cache, e o item diz isso.
- **Mesmos interruptores do cartão (decisão do orquestrador):** com `GABARITO_AVISO_UPDATE=0`, o item dá `found: true` com `não conferido: aviso desligado`, não falha e não lê o cache. `GABARITO_CACHE_RELEASE` definido ⇒ lê esse caminho, e não o padrão.
- Os testes do doctor e os goldens que rodam o doctor ou o onboarding (s6, `golden-perguntas`, `harness-doctor-*`) rodam com o aviso desligado, para não depender da máquina. A T2 liga isso na suíte e vem antes da T4.
- Sem cache, `ultima: null`, sem `plugin.json` ao lado (cópia em `tools/gabarito-gates`, F15) ou instalação não identificada ⇒ `found: true`, com `evidence` dizendo `não conferido: <motivo>`. Falha não acusa nada.
- Atrás ⇒ `found: false`, com `evidence` `em uso <v> · última <u> (cache de <h> h)` e `fix` com o comando da REQ-UPD-2. Junta `outras N instalações nesta conta atrás da <u>` e até 3 delas (escopo e `projectPath`), mais quantas têm `projectPath` que não existe mais. Os caminhos passam pelo `limpa()` do doctor. Com a pasta de config incerta (plano B sem env, REQ-CFG-1), o `fix` omite o prefixo e diz "na pasta de config em uso", e a evidência não lista outras instalações (Sombra r1, MAJOR-1).
- Dado o cache com 2.6.0 e a instalação em uso 2.5.0 user, mais 2 project na 2.4.0 (1 com `projectPath` inexistente), Então `found: false`, a evidência cita as 2 e `1 com projectPath inexistente`, e o rc do doctor não muda.
- **`CI` (Sombra r1, m9):** com `CI` definido, o doctor faz como o cartão: `found: true`, `não conferido: CI`, sem ler o cache.
- Dado `CI=1` com ou sem cache, Então `found: true`, `não conferido: CI`. Dado sem `CI` e sem cache, Então `found: true`, `não conferido: sem cache de release`.
- Reproduz: `doctor-plugin-atras`, `doctor-outras-instalacoes`. Regressão: `doctor-aviso-desligado`, `doctor-cache-pelo-env`, `doctor-sem-cache-nao-acusa`, `doctor-copia-tools-nao-acusa`, `doctor-atras-nao-muda-rc`, `doctor-nao-abre-rede` (servidor contador = 0).
- Fixam o antigo: os testes que contam itens ou fixam a lista de `CHECKS`. O plano roda `git grep -n "CHECKS\|resultados.length" gates/test/harness-doctor-*.test.mjs`. Se o item novo mexer neles, entram também os goldens do doctor e do onboarding (`gates/test/fixtures/onboarding/s6-gabarito.json`, `golden-perguntas-2.0.0.json` e o teste s6), marcados "só fixture" (aviso desligado) ou "muda asserção", e a mudança de asserção é nomeada no commit.
- Mutações: MU4-a (`level: 'fail'`) ⇒ cai `doctor-atras-nao-muda-rc`. MU4-b (sem cache ⇒ `found: false`) ⇒ cai `doctor-sem-cache-nao-acusa`.
- P9: `harness-doctor.mjs --json` real, com o cache gravado pelo `aviso-update.mjs --renovar` real contra o servidor local.

### Onboarding, README e instalador

**REQ-UPD-5 O onboarding oferece ligar o auto-update nativo (D-24-1).** Novo subcomando `onboarding.mjs autoupdate --root <d> [--sim]` (módulo próprio, como o `onboarding-foco.mjs`); `skills/gabarito-instalar/SKILL.md:70-80`.
- Na skill, a **3ª oferta** do passo 6b vem depois do foco e do painel, com a mesma regra: fora do teto de perguntas, padrão `não, obrigado` em 1º, nenhuma em headless.
- Sem `--sim`, só lê: `{ok, oferecer, texto, opcoes, default}`, com `oferecer: false` quando o auto-update já está ligado onde a T0 diz que se lê.
- Com `--sim`, **depende da T0**:
  - **T0-L1, ligável por settings de escopo user**, e só com `dirConfigClaude().certo === true` (Sombra r1, MAJOR-1; sem pasta certa ⇒ T0-L2): grava só a chave que a T0 medir (hipótese F11: `extraKnownMarketplaces.<marketplace>.autoUpdate: true`) no `settings.json` da pasta de config em uso (`dirConfigClaude()`). A gravação é por merge de chave, com tmp + `rename`. A regra de falha é a do foco: settings ilegível, com comentário ou não objeto ⇒ `Falha` e nada gravado. Devolve `frase` e `comoVoltar`.
  - **T0-L2, só pela interface `/plugin`:** não grava nada e devolve `frase` com o caminho exato no `/plugin`, medido na T0.
- O `texto` diz o que o auto-update cobre, conforme a T0-Q1:
  - **cobre os projetos:** "atualiza este plugin sozinho nesta conta";
  - **não cobre:** "atualiza a instalação da conta; as de projeto seguem pelo aviso do cartão".
- Mais de uma conta: a oferta vale só para a pasta de config em uso. A outra pasta não é procurada (não-objetivo). Se a T0-Q2 for REFUTADA, a `frase` acrescenta o texto genérico "se você usa outra pasta de config, repita lá".
- Reproduz: `autoupdate-oferta-desligado`, `autoupdate-sim-grava-so-a-chave` (T0-L1) ou `autoupdate-sim-so-instrui` (T0-L2), `autoupdate-ja-ligado-nao-oferece`. Regressão: `autoupdate-settings-invalido-nada-grava`, `autoupdate-sem-sim-nada-grava`, `autoupdate-preserva-outras-chaves`.
- Fixam o antigo: `gates/test/onboarding*.test.mjs`, nos casos que fixam a lista de subcomandos (`onboarding.mjs:996`) e a mensagem de uso. Mais o golden de perguntas `gates/test/fixtures/onboarding/golden-perguntas-2.0.0.json`, **sem mudança**: a oferta fica fora do teto.
- Mutações: MU5-a (grava sem `--sim`) ⇒ cai `autoupdate-sem-sim-nada-grava`. MU5-b (sobrescreve o settings em vez do merge) ⇒ cai `autoupdate-preserva-outras-chaves`.
- P9: `onboarding.mjs autoupdate --sim` real num `CLAUDE_CONFIG_DIR` temporário ⇒ `settings.json` relido pelo mesmo leitor que a oferta usa para `oferecer: false`.

**REQ-UPD-6 README e `instalar.sh --atualizar` dizem como atualizar e como ligar (D-24-1).** `README.md:29`, `:126`; `scripts/instalar.sh:127-135`; `scripts/test/instalar.test.sh`.
- O README troca a frase da `:29` por uma seção **"Atualizar o plugin"**, com:
  - (1) como ligar o auto-update, pelo medido na T0, e o que ele cobre;
  - (2) o comando por escopo, `claude plugin update gabarito-mestre@gabarito-mestre --scope user` e `… --scope project` rodado na pasta do projeto;
  - (3) o prefixo `CLAUDE_CONFIG_DIR=…` para quem usa outra pasta de config;
  - (4) o aviso do cartão, com a fonte, o cache por máquina, 1 GET/dia, sem token nem dado do usuário, e como desligar (`GABARITO_AVISO_UPDATE=0`);
  - (5) reabrir o CLI depois de atualizar (F10).
- A `:126` passa a dizer `<pasta de config>/plugins/installed_plugins.json` (`CLAUDE_CONFIG_DIR` ou `~/.claude`) e cita o aviso de update.
- `instalar.sh --atualizar` ganha 1 linha antes do `exit 0`: `── Plugin: atualize cada instalação com claude plugin update gabarito-mestre@gabarito-mestre --scope <user|project>; auto-update: veja "Atualizar o plugin" no README.` (texto final do construtor, ≤ 1 linha). Sem rede e sem node.
- A skill `gabarito-instalar` não repassa essa linha ao usuário (a regra da skill é não pedir que o usuário rode comando e não repassar as linhas do instalador que mandam executar algo, `SKILL.md:11`, `:25`): quem cobre é a oferta da REQ-UPD-5.
- Reproduz: `instalar-atualizar-diz-como-atualizar-plugin` (em `instalar.test.sh`), `readme-secao-atualizar` (em `texto.test.sh`: a seção existe e cita `--scope project` e `CLAUDE_CONFIG_DIR`). Regressão: `instalar-sem-flag-nao-cita` (a linha só sai no `--atualizar`).

**REQ-DOC-1 README:126 diz o limite certo do cartão (defeito achado, Sombra r1, m7).** `README.md:126`.
- Hoje diz "≤ 6.000 caracteres no total", mas `LIMITE_CONTEXTO = 4329` (`cartao-sessao.mjs:38`). A T6, que já edita essa linha, passa a dizer **≤ 4.329 caracteres** (≈ 2.000 tokens).
- Reproduz: `readme-limite-cartao` em `texto.test.sh`, que confere que o número do README é igual ao `LIMITE_CONTEXTO` lido do script (troca de valor no script ⇒ cai).

### Versão

**REQ-VRS-1 2.6.0 (minor) (c).**
- **Por que minor:** a entrega soma comportamento visível e compatível (linha nova no cartão e na `systemMessage`, item novo do doctor, subcomando e oferta nova no onboarding, cache novo fora do repo) sem mudar contrato de comando nem formato do diário. A correção da REQ-CFG-1 sozinha seria patch e vai junto.
- `.claude-plugin/plugin.json`, `gates/package.json`, `gates/test/package.test.mjs:49-50` e `scripts/test/texto.test.sh:279` passam a `2.6.0`.
- O CHANGELOG ganha `[2.6.0]` datada, sem `[Unreleased]`, acima da `[2.5.0]`. O `texto.test.sh` ganha a checagem de ordem `[2.6.0] > [2.5.0]`, como as `:318-323`.
- Mutação MV1-a: versão só num manifesto ⇒ cai.

Permissão: nenhum REQ toca `guarda.ts`, `aneis.ts`, `decidir.ts` ou a classificação. A REQ-UPD-5 escreve em settings do usuário só com `--sim` (consentimento explícito na skill), igual ao precedente do foco (F16). Ela não passa pela guarda como agente: quem roda é a skill, a pedido do dono.

## Task 0: spike (premissas A MEDIR, não são fatos)

Agente `gabarito-spike`, em config isolada (`CLAUDE_CONFIG_DIR` e `HOME` temporários; nunca as pastas reais do dono, regra do `agents/gabarito-spike.md:31`). Plugin de teste num marketplace local (`git` em `tmp`) com 2 versões, para provocar update. Saída em `.claude-tmp/gm24/t0-relatorio.md`, com veredito CONFIRMADA/REFUTADA e número por pergunta.

| Q | Pergunta fechada | Se CONFIRMADA | Se REFUTADA |
|---|---|---|---|
| Q1 | O auto-update nativo, ligado para o marketplace, atualiza uma instalação `--scope project` (além da `user`) ao abrir sessão **dentro** do projeto? E **fora** dele? | aviso do cartão = rede de segurança; o `texto` da oferta diz "atualiza sozinho nesta conta"; o README põe o auto-update em 1º | o aviso do cartão é o **caminho principal para escopo project**; o `texto` da oferta diz que só cobre a instalação da conta; o README põe o comando `--scope project` em 1º para projetos; o item do doctor sobe as instalações de projeto para o início da evidência |
| Q2 | Ligar numa pasta de config (`CLAUDE_CONFIG_DIR=A`) liga também na outra (`B`)? | a `frase` da oferta não pede "repita na outra conta" | a `frase` pede "repita em cada pasta de config", e o README diz o mesmo |
| Q3 | Onde se liga: (a) chave em `settings.json` de escopo user (qual chave exata, `extraKnownMarketplaces.<m>.autoUpdate`?); (b) só em settings managed; (c) só pela interface `/plugin` (e onde ela grava)? | (a) ⇒ REQ-UPD-5 na variante **T0-L1** (grava a chave medida com `--sim`) | (b) ou (c) ⇒ variante **T0-L2** (só instrui, com o caminho medido no `/plugin`); (b) ⇒ o README diz que o usuário comum não liga e fica o aviso |
| Q4 | O auto-update exige o auto-updater do próprio Claude Code ligado (F11: `FORCE_AUTOUPDATE_PLUGINS=1` quando ele está desligado)? | o README cita a variável para quem desliga o auto-updater | nada muda |
| Q5 | Os hooks (`SessionStart`, `SubagentStop`) recebem `CLAUDE_CONFIG_DIR` no ambiente quando a sessão foi aberta com ele? E ele chega ao comando Bash da sessão (o que a skill roda) e ao filho do doctor disparado pelo cartão (Sombra r1, MAJOR-1)? | REQ-CFG-1 e REQ-UPD-2 como escritas (`dirConfigClaude` lê o env) | **plano B (decisão do orquestrador):** `dirConfigClaude` deriva a pasta da conta do `transcript_path` do stdin do hook (o ancestral imediato de `projects/`), validado por `realpath` e pela existência de `plugins/installed_plugins.json` nessa pasta; sem `transcript_path` válido ⇒ `HOME/.claude`. Sem nenhuma fonte, o aviso **omite** o prefixo e diz "na pasta de config em uso", e o README explica. As CLIs (skill e doctor) usam só o env; sem ele, a REQ-UPD-5 fica em T0-L2 e o doctor não lista outras instalações (REQ-CFG-1). T3 e T5 herdam a fonte escolhida na T1, sem 2ª regra |

**Resposta inconclusiva (decisão do orquestrador):** pergunta da T0 sem veredito CONFIRMADA/REFUTADA vale o caminho conservador, sem esperar nova medição. A REQ-UPD-5 fica na variante **T0-L2** (só instrui, não grava setting). Q1 ou Q2 inconclusiva ⇒ o texto e o README usam a frase do lado REFUTADA (a que promete menos). Q5 inconclusiva ⇒ plano B. A pergunta aberta é registrada em `docs/backlog.md` na T7. Só sobe ao dono se a variante conservadora não couber.

O dono não precisa estar presente na T0. Ela não grava nada fora de `tmp` e `.claude-tmp/gm24/`.

## Testes e gates

| REQ | Task | Prova (P9) | Mutações |
|---|---|---|---|
| CFG-1 | T1 | `uso-subagent.mjs` real com `CLAUDE_CONFIG_DIR` ⇒ diário | MC1-a, b, c |
| UPD-1, UPD-2 | T2 | `aviso-update.mjs --renovar` real contra `127.0.0.1` ⇒ cache ⇒ função de comando | MU1-a a e, MU2-a a d |
| UPD-3 | T3 | `session-card.sh` real, servidor mudo e servidor que responde | MU3-a, b, c, MU1-e |
| UPD-4 | T4 | `harness-doctor.mjs --json` real sobre o cache do `--renovar` real | MU4-a, b |
| UPD-5 | T5 | `onboarding.mjs autoupdate --sim` real ⇒ releitura | MU5-a, b |
| UPD-6, DOC-1 | T6 | `instalar.sh --atualizar` real em fixture; `texto.test.sh` | as do plano |
| VRS-1 | T7 | testes de versão | MV1-a |

Fumaça (orquestrador, antes do PR): na máquina do dono, com `GABARITO_CACHE_RELEASE` num `tmp` com `ultima: "9.9.9"` à mão, abrir 1 sessão em cada caso (conta padrão, escopo user; conta 2, projeto com instalação project) e colar no PR a 3ª linha da `systemMessage` de cada uma. Depois rodar o comando da linha **numa config isolada**, nunca nas reais.

## Tasks propostas

O plano vem depois; isto é a decomposição sugerida (P19: os testes citados no REQ estão no escopo da task).

| Task | REQs | Escopo (arquivos) | Depende de |
|---|---|---|---|
| T0 Spike | Q1 a Q5 | `.claude-tmp/gm24/` (não versionado) | — |
| T1 Pasta de config | CFG-1 | `gates/lib/config-claude.mjs` (novo), `gates/scripts/cartao-sessao.mjs` (`:288` e, no plano B, o repasse do `transcript_path` do stdin em `--hook` até `coletar`), `gates/scripts/uso-subagent.mjs`, `gates/test/config-claude.test.mjs` (novo), `gates/test/uso-subagent.test.mjs`, `gates/test/cartao-sessao.test.mjs` (só o caso de `CLAUDE_CONFIG_DIR`) | T0 (Q5) |
| T2 Release e comando | UPD-1, UPD-2 | `gates/scripts/aviso-update.mjs` (novo), `gates/test/aviso-update.test.mjs` (novo), `gates/package.json` (só `scripts.test*`: `GABARITO_AVISO_UPDATE=0`), `gates/test/package.test.mjs` (só a asserção de `scripts.test`, :136; emenda 1), `scripts/test/mod-test.sh` (idem), `hooks/test/_comum.mjs` ou o helper equivalente (m3), `gates/test/entrypoint-guard.test.mjs` (m8) | T1 |
| T3 Cartão | UPD-3 | `gates/scripts/cartao-sessao.mjs`, `gates/test/cartao-sessao.test.mjs`, `gates/test/cartao-aviso-update.test.mjs` (novo, P9 pelo `session-card.sh`), `hooks/test/sessao.test.mjs` (só fixture) | T1, T2, T0 (Q5) |
| T4 Doctor | UPD-4 | `gates/scripts/harness-doctor.mjs`, `gates/test/harness-doctor-aviso-update.test.mjs` (novo), testes de contagem de `CHECKS` e goldens do doctor e do onboarding que o plano listar | T2 |
| T5 Onboarding | UPD-5 | `gates/scripts/onboarding-autoupdate.mjs` (novo), `gates/scripts/onboarding.mjs` (despacho e uso), `skills/gabarito-instalar/SKILL.md`, `gates/test/onboarding-autoupdate.test.mjs` (novo), `gates/test/onboarding*.test.mjs` que fixam a lista de subcomandos, inclusive `onboarding.test.mjs` | T0 (Q1 a Q4), T1 |
| T6 README e instalador | UPD-6, DOC-1 | `README.md`, `scripts/instalar.sh`, `scripts/test/instalar.test.sh`, `scripts/test/texto.test.sh` (só as checagens da seção e do limite) | T0 |
| T7 Versão | VRS-1 | `.claude-plugin/plugin.json`, `gates/package.json` (só `version`), `gates/test/package.test.mjs`, `scripts/test/texto.test.sh`, `CHANGELOG.md`, `docs/backlog.md` (só as perguntas da T0 que ficaram inconclusivas) | todas |

| Onda | Tasks | Por que não colidem |
|---|---|---|
| 0 | T0 | só mede |
| 1 | T1, T6 | T1 (depois da T0-Q5): `config-claude`, `uso-subagent`, `cartao-sessao.mjs:288`. T6: `README.md`, `instalar.sh`, `instalar.test.sh`, `texto.test.sh` |
| 2 | T2 | `aviso-update.*`, `package.json` (scripts), `mod-test.sh` |
| 3 | T3, T4, T5 | T3: `cartao-sessao.*`, `sessao.test`. T4: `harness-doctor.*`, `harness-doctor-*` (sem `onboarding.test.mjs`). T5: `onboarding*`, inclusive `onboarding.test.mjs`, e `SKILL.md`. Disjuntos |
| 4 | T7 | manifestos, `CHANGELOG.md`, `docs/backlog.md`, `texto.test.sh` (depois de T6), `package.json` (depois de T2) |

Donos em sequência: `cartao-sessao.mjs` e `cartao-sessao.test.mjs`: T1 → T3; `gates/package.json`: T2 → T7; `texto.test.sh`: T6 → T7. **`gates/test/onboarding.test.mjs`** (onde mora o teste do golden s6, `:2007`) é da T5. A T4 não o toca na mesma onda. Se precisar, entra depois da T5 (T5 → T4) e o plano registra isso (Sombra r1, m10). Os JSON de golden seguem a mesma regra.

Total: 8 tasks (T0 a T7), 5 ondas. Decisão do orquestrador: a T1 depende da T0 (Q5).

## Riscos

| Risco | Onde | Mitigação |
|---|---|---|
| Filho destacado prende o hook (stdout herdado) e atrasa toda sessão | UPD-1, UPD-3 | `stdio: 'ignore'` obrigatório; P9 com servidor mudo pelo `session-card.sh` real; MU1-e |
| Teste da suíte bater no GitHub ou ler o cache real da máquina, e ficar não determinístico | UPD-1, UPD-3 | `GABARITO_AVISO_UPDATE=0` na suíte; prova do servidor contador e do `$HOME/.cache` intocado |
| `CLAUDE_CONFIG_DIR` da máquina vazar para os testes depois da CFG-1 | CFG-1 | fixtures zeram o env (F18); caso de regressão com o env definido no processo de teste |
| Comando errado (escopo ou pasta) leva o usuário a atualizar a instalação errada | UPD-2 | `--scope` sempre; escopo por `projectPath` (também na worktree, m12); silêncio quando a instalação não é identificada |
| API do GitHub mudar a forma ou o rate limit | UPD-1 | forma validada; falha = silêncio; recuo de 1 h |
| Aviso eterno em quem não pode atualizar (managed) | UPD-2 | `managed` ⇒ silêncio |
| Escrever no settings do usuário errado | UPD-5 | só com `--sim`, só a chave medida, merge com tmp + `rename`, falha fecha; P9 relê |

## Rollout

1. T0 (spike) e aprovação da spec (`/gabarito-mestre:aprovar`), com as variantes de UPD-5 e do README escolhidas pelo resultado da T0 e registradas como emenda.
2. Orquestrador na branch `enabler/GM-24-aviso-update` antes do `abrir`.
3. Ondas da seção "Tasks propostas".
4. PR `enabler/GM-24-aviso-update ⇒ next`, depois a virada `next ⇒ main`, tag `gabarito-mestre--v2.6.0` e release. **A autorização até produção é do dono; esta spec não a dá.**

Janela:
- Quem está na 2.5.0 não vê aviso nenhum (o código do aviso só existe a partir da 2.6.0). O 1º aviso possível sai quando existir uma release > 2.6.0, para quem estiver na 2.6.0.
- Sem auto-update ligado, a 2.6.0 só chega pelo `claude plugin update` de hoje. O CHANGELOG da 2.6.0 traz o comando por escopo.
- Cache novo em `~/.cache/gabarito-mestre/`, fora de qualquer repo. Apagar o arquivo é seguro: ele volta na próxima renovação.

Volta: reverter o merge. O cache órfão fica sem leitor e não faz mal. O settings gravado pela oferta (T0-L1) se desfaz pelo `comoVoltar`.

## Fora de escopo (dono: Gabriel)

| Item | Motivo | Gatilho |
|---|---|---|
| Hook ou script que roda `claude plugin update` sozinho | **D-24-4 (rejeitado pelo dono):** mexe na config e erra o escopo | nenhum: anti-objetivo |
| Consulta síncrona no hook (abordagem B) | D-24-5: atrasa toda sessão | nenhum |
| Clone local do marketplace como fonte (abordagem C) | D-24-5: fica velho justo quando importa | nenhum |
| Mover `gabarito-autonomia.json` para `CLAUDE_CONFIG_DIR` | é arquivo do gabarito, "da máquina"; mudar o local muda quem liga a autonomia (regra de permissão) | o dono pedir autonomia por conta, ou um caso medido em que a 2ª conta precise de outro valor |
| Limpar instalações de projeto com `projectPath` que não existe mais (F8: 5 na conta 2) | o doctor só conta e lista; apagar mexe na config do Claude Code | o dono pedir, ou o Claude Code ganhar comando de limpeza |
| Varrer as outras pastas de config da máquina | não-objetivo; exigiria adivinhar caminhos | pedido do dono |
| Aviso de release prerelease para quem está em prerelease | o dono pediu ignorar prerelease e draft | pedido do dono |

## Deixado ao construtor

- O nome final de `aviso-update.mjs`, `onboarding-autoupdate.mjs` e `config-claude.mjs`, e a divisão interna (puro × CLI), desde que o despacho do `spawn` seja injetável em `coletar` (`opts`).
- O mecanismo exato que liga `GABARITO_AVISO_UPDATE=0` na suíte (script do `package.json`, helper comum, ou os dois). O aceite é a prova do contador.
- Ter ou não o lock e como implementá-lo (m5): o aceite é ≤ 2 GETs na corrida.
- O texto final das linhas, dentro das formas e limites daqui. O comando é sempre literal e copiável.
- Como o servidor local de teste é montado (`node:http` no próprio teste).

## MINOR → backlog

**MINOR da Sombra r1 ⇒ backlog:** nenhum. Os 12 (m1 a m12) entraram na r3 (m7 virou a REQ-DOC-1), e a T7 não tem MINOR da Sombra para levar a `docs/backlog.md`.

## Pendências

- **(M, a medir) T0, Q1 a Q5:** decidem a variante de REQ-UPD-5 (T0-L1 ou T0-L2), o `texto` da oferta, a ordem do README e a fonte da pasta de config (Q5). A precedência user × project está decidida (`project`, m5).
- **(b) Rate limit de 60/h sem token:** é da doc pública do GitHub e não foi medido aqui. O desenho não depende do número exato: 1 GET/dia, mais 1/h só depois de falha.
- **Dúvidas que só o dono responde:** nenhuma aberta. As escolhas (c) desta spec (cache por máquina, aviso também sem onboarding, `project` vence `user`, doctor sem rede, minor 2.6.0) têm motivo escrito e vão à Sombra na aprovação.
