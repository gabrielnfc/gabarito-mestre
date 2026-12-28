# Adoção e calibragem

Este arquivo resolve o defeito mais perigoso de um harness: **regra sem gate é intenção**, e num repositório novo quase tudo começa assim. Aqui está como sair do zero sem mentir para si mesmo pelo caminho.

Leia junto com `AGENTS.md §0.2` (Estado deste harness), que é a tabela que você mantém preenchida.

---

## 1. A escada

Adote por níveis. **Nunca declare um nível que os gates não sustentam** — o §0.2 é auditável, e um nível inflado é a mesma mentira que a Regra de Ouro proíbe.

**Medição** — é o doctor, não a memória, que diz em que nível o repo está:

```
node tools/gabarito-gates/scripts/harness-doctor.mjs --explain
```

`--explain` imprime, por checagem, o que foi procurado, onde, e o conserto. `--cache` grava `.harness/doctor-cache.json` (`{ nivel, declarado, em }`, gitignored) — é o que o cartão de sessão lê, recalculando quando passa de 24 h; o CI não usa cache. Linha `warn` (ex.: `modelo-resolvido` vencido) não muda o nível: é aviso com prazo, não falta. Um repo 1.0.1 em nível 2 ou 3 que roda o doctor 1.1.0 **sem onboarding cai para 1** — as checagens novas (fluxo, versionamento, changelog, tamanho do núcleo) são de nível 2 — e a saída diz "checagens novas da 1.1.0: rode o onboarding ou declare o nível medido". Declare o medido; não é vergonha, é o §0.2 funcionando.

### Nível 0 — nenhum gate (ponto de partida honesto)

Todo repo começa aqui. Vale escrever isso no §0.2 em vez de fingir.

- [ ] `AGENTS.md` na raiz, com o Apêndice preenchido.
- [ ] Todas as regras marcadas **(b)** no §0.2, com dono e prazo.
- [ ] Nenhum agente opera sem ter lido o §1 (pare e pergunte).

**O que já funciona sem nenhum gate:** §1 inteiro, §4 (invariantes de raciocínio) e a marcação (a)/(b)/(c). São disciplina de julgamento, não de máquina — e são o que evita os incidentes mais caros.

### Nível 1 — segurança (a prioridade absoluta)

Aqui param os acidentes irreversíveis. **Nenhum projeto deveria operar com agentes abaixo deste nível.**

- [ ] **G3** — guarda de mutação em massa + checagem estrita de `undefined` no client de banco *(R2)*.
- [ ] **Teardown por id** em toda suíte, com `if (!id) return` *(R2, R12)*.
- [ ] **Trava de credencial de produção**: comparação de host que impede a suíte de rodar contra produção, sem imprimir nenhum dos lados *(R3)*.
- [ ] **Segredo fora do repo**: arquivo de exemplo com valores vazios, gitignore conferido, scanner de segredo no CI *(R3)*.
- [ ] **Branch protegida** — nada entra sem PR *(R1)*.
- [ ] **Backup verificado por read-back**: censo de linhas no arquivo gerado, não só a existência do arquivo.

> O incidente que motiva este nível: uma base local sem backup foi apagada por um `where` vazio. G3 sozinho teria impedido; o backup verificado teria tornado irrelevante.

### Nível 2 — processo

Aqui o trabalho passa a ser reproduzível por outro agente ou outra pessoa.

- [ ] `docs/specs/` · `docs/plans/` · `docs/backlog.md` · ledger **versionado**.
- [ ] Convenções de nome de spec, plano, ledger e branch **escritas** no Apêndice (na maioria dos projetos elas são (c) tácitas).
- [ ] Template de PR: requisito que fecha · migration compatível com a versão no ar · plano de volta se destrutiva · janela de deploy declarada · teardown conferido.
- [ ] Prompts de papel versionados (`prompts.md`), não improvisados por sessão.
- [ ] Lanes de teste declaradas, com a partição hermética × não-hermética em **fonte única**, e quais são obrigatórias.
- [ ] Jobs obrigatórios no ruleset, incluindo a **guarda de migrations** (G8).
- [ ] Ciclo RED→GREEN registrado no ledger *(R13)*.
- [ ] **Onboarding feito**: `harness.config.json` com `fluxo.resolvidoEm` e `versionamento.resolvidoEm` (`gabarito-instalar`; doctor `fluxo-configurado`, `versionamento`). `orquestracao.modelo.resolvidoEm` vencido (> `validadeDias`) é **`warn` (`modelo-resolvido`), não conta nível** — revalide com `gabarito-instalar (trocar orquestracao)`.
- [ ] **Iniciativa ativa** atestada em `.harness/attest.json` (`iniciativa-resolvida`, 180 d) — existe ≠ ativa (I10).
- [ ] `CHANGELOG.md` em Keep a Changelog com `[Unreleased]` (doctor `changelog`); ruleset com squash de título CC **atestado** em `.harness/attest.json` (`squash-titulo-pr`) — atestado, sem checagem automática (b) *(R20)*.
- [ ] Núcleo do `AGENTS.md` ≤ 17.291 B e Apêndice ≤ 4.096 B (doctor `agents-tamanho`; ADR-CTX-1).
- [ ] Tag SemVer no repositório (`tag-semver`, **opcional** — repo sem release não perde o nível por ela).

### Nível 3 — completo

- [ ] **G1, G2, G4, G5, G6, G7, G9** implementadas ou **declaradas ausentes com dono**.
- [ ] Pacote de contratos compartilhado + teste do barril.
- [ ] Ratchet de qualidade com baseline commitado e guarda fail-closed do universo de cobertura.
- [ ] Teste que trava a ordem de subida (não um teste que confere se o comentário existe).
- [ ] Endpoint de saúde com commit e versão + smoke que **mede** o bundle servido.
- [ ] Identidade federada, pool por ambiente, sem chave estática.
- [ ] Teste que congela o estado de RLS, com sweep dinâmico do catálogo.
- [ ] **Paralelismo calibrado** na máquina que orquestra: `orquestracao.paralelismo.calibradoEm` ≤ 180 d, `teto ≥ simultaneos ≥ 1` (`capacidade.mjs --sugerir`; doctor `paralelismo-calibrado`).
- [ ] Revisão do harness com dono e cadência *(AGENTS.md §8)*.

---

## 2. Ordem de implantação sugerida

Se você tem pouco tempo, esta é a ordem por retorno sobre risco:

1. **G3 + teardown por id** — impede o acidente irreversível.
2. **Trava de produção** — impede o acidente que atinge terceiros.
3. **Guarda de migrations (G8)** — impede o acidente que o rollback de imagem não desfaz.
4. **Ordem de subida travada por teste** — impede o erro silencioso, que é o pior de todos.
5. **Ratchet** — impede a erosão lenta.
6. O resto.

---

## 3. Calibragem — meça antes de ligar

Os parâmetros da `referencia.md §5` vieram de um projeto real. **Copiar sem medir é herdar a calibragem de outra pessoa.**

| Parâmetro | Valor de partida | Como calibrar |
|---|---|---|
| Massa suspeita (G4) | ≥20% **e** ≥5 registros | rode a guarda em modo relatório sobre o histórico real; ajuste até não disparar em passada legítima |
| Teto de páginas (G1) | 200 | maior censo real × 3 |
| Corte temporal da guarda de migrations (G8) | data em que a guarda entrou | rode contra todas as migrations existentes **antes de ligar** e conte falsos positivos; sem corte, a primeira PR de integração trava para sempre |
| Padrão destrutivo (G8) | `DROP TABLE\|COLUMN\|TYPE\|SCHEMA\|SEQUENCE\|DATABASE`, `TRUNCATE`, `UPDATE`, `DELETE`, isentando ação referencial de FK | sem a isenção de FK, 11 de 36 migrations davam falso-positivo no projeto de origem |
| Tolerância do ratchet | 0,5 ponto percentual | ruído natural entre runs; meça o seu |
| Teto de duplicação | medição atual + folga pequena | teto fixo, sem aceite |
| Tamanho de PR que dispara pergunta | ~15 arquivos de produção | é sinal para pensar, não regra dura |
| Teto de tempo por lane | medido, nunca ausente | pior caso observado × 2 |

**Toda calibragem entra no Apêndice do `AGENTS.md`**, com a data da medição. Parâmetro sem data é parâmetro herdado.

### Limite de contexto do loop (`contexto.*`)

O loop pousa a conversa (`/clear` com o estado no diário) em `contexto.max_tokens` ou em X % da janela (`GABARITO_POUSO_X`, padrão 50), **o que vier primeiro**; o limite nunca passa de `max_tokens`. As chaves ficam em `harness.config.json`, lidas de `origin/HEAD` (mudar no seu branch não vale antes do merge). Ausente vale o padrão, sem aviso; inválida vale o padrão, com aviso.

| Chave | Padrão | O que faz |
|---|---|---|
| `contexto.max_tokens` | 200000 | teto do limite, com qualquer janela e qualquer base |
| `contexto.folga_min` | 40000 | folga mínima entre a base da conversa e o limite; com menos, a base é alta |
| `contexto.margem_base` | 60000 | com folga menor que a mínima, o limite da sessão vira a base mais esta margem |
| `contexto.teto_janela_pct` | 75 | e nunca passa desta % da janela |
| `contexto.aviso_subagent` | 250000 | o implementador cujo contexto passa disto gera o aviso `subagent.contexto` (o subagent não pousa; a medição guia o corte da task no plano seguinte) |
| `contexto.pouso_sem_entrega` | false | na conversa sem loop (sem entrega, ou entrega ainda sem `plano.json`) liga 1 aviso por conversa, com o motivo e o comando para o dono limpar, quando o contexto passa do limite, sem agente vivo e com o turno encerrado (#189); o mod não limpa a conversa. Só vale em `origin/HEAD`; a árvore local nunca liga. Só `true` ou `false`: outro valor cai em false, com aviso |

**Janela de 1 milhão: limpa em 50 %, 500 mil** (decisão do dono, 2026-12-24). São duas chaves, e **só valem juntas**: `autoCompactWindow: 1000000` no topo de `.claude/settings.json` do projeto (vale para todo modelo) e `contexto.max_tokens: 500000` em `harness.config.json`. Com 500 mil e sem a janela, o Claude Code compacta perto de 367 mil, antes da limpeza. A instalação e o `--atualizar` gravam as duas com `onboarding.mjs janela` (prévia sem `--sim`; settings primeiro; `max_tokens` só entra se nada segura a janela e os dois arquivos vão para o git; valor existente nunca é trocado; os dois arquivos vão no mesmo commit). Segura a janela qualquer `autoCompactWindow` do projeto abaixo de 1000000, ou `auto`, no topo ou no `modelSettings` de qualquer modelo, salvo os que nunca têm 1 milhão (Haiku 4.5 e mais antigos). A saída diz uma de três coisas: limpa em N; compacta antes, com o arquivo, a chave e o valor; ou não dá para garantir, quando o limite fica a menos de 50 mil do ponto de compactação (perto de 967 mil com 1 milhão e de 367 mil com 400 mil, `auto` ou sem a chave). O padrão do código segue em 200 mil: quem só atualiza o plugin limpa em 200 mil, e o cartão da sessão avisa em 1 linha, com o comando, quando o modelo é de 1 milhão e falta uma das duas. Em janela de 200 mil nada muda (100 mil sem base). **Limites declarados:** a variável `CLAUDE_CODE_AUTO_COMPACT_WINDOW` vence o settings, e o comando e o cartão não a leem; o settings do usuário (`~/.claude`) nunca é lido nem escrito, então um `modelSettings` só dele não aparece aqui; o cartão se cala com `max_tokens` e `autoCompactWindow` gravados à mão, qualquer valor.

Números de partida, não medidos neste repositório: (c), de 2026-12-17. Comece pelo padrão e só teste 150 ou 300 mil depois de comparar tokens por task, limpezas por entrega e reprovação em review. A **base** é o que a conversa já carrega antes de trabalhar (prompt do sistema, conectores da conta, ferramentas e skills, hooks de início, `CLAUDE.md` e memória, a skill do loop). Medido em 2026-12-17 (a): uma conversa trivial pesa 63,7 mil tokens com os conectores da conta e 38,2 mil com `--strict-mcp-config` (Opus, 2 de 2; em Haiku, 65 e 39 mil), e os subagents do projeto recebem a mesma lista. Conector que o repositório não usa é peso fixo em toda conversa e em todo subagent.

---

## 4. O que NÃO adotar sem pensar

Nem tudo que funciona num projeto generaliza. Estes itens são calibragem local disfarçada de boa prática:

| Item | Por que é local |
|---|---|
| **Golden fixture byte-a-byte** | só se justifica contra sistema sensível a ordem/bytes. Em projeto normal, snapshot semântico basta. |
| **Proibir mock da fronteira externa** (R7) | depende de existir ambiente real de teste. Sem sandbox, é inaplicável — declare no Apêndice. |
| **Autorização nominal "uma consulta = um pedido"** (R3) | nasce de sistema de terceiro vivo com auditoria própria. O princípio generaliza; esse rigor é calibragem. |
| **100% de cobertura de funções num pacote** | disciplina cara, adotada por decisão. Não é boa prática universal. |
| **Prefixo de namespace por ambiente + trava de boot** (G7) | resolve ambiente de teste **compartilhado** entre estágios. Ambientes isolados não precisam. |
| **Ferramenta pessoal no caminho da medição** | qualquer proxy entre o agente e a medição pode corromper a conclusão em silêncio (I5). Em projeto novo: não coloque. |
| **MCP demais no contexto** | cada servidor MCP conectado injeta a descrição de **todas** as suas ferramentas em **toda** sessão, competindo com regra e estado pela janela (`referencia.md §3.5`). O onboarding diz quantos estão conectados e o que isso custa. Escopo de projeto (`.mcp.json`) só com o que o repo usa; o resto fica no user scope, desligado por padrão. Ferramenta que ninguém chama neste repo é custo sem retorno — e, como qualquer proxy no caminho, pode corromper a conclusão em silêncio (I5). |

---

## 5. O que o harness assume de um time — e quando não serve

Este harness assume **orquestração por pessoa, com ownership por área**: cada pessoa orquestra os próprios agentes sobre a área de que é dona, e o que cruza áreas passa por revisor humano da outra área. A 1.0.1 assumia uma única pessoa sênior; a 1.1.0 não — assume que o Apêndice diz **quem é dono do quê**.

O que ele dá a um time:

- **Áreas e donos** — tabela no Apêndice do `AGENTS.md` e `.github/CODEOWNERS`, gerado por `gabarito-instalar (trocar codeowners)` a partir das áreas informadas (se já existe, não é tocado; `instalar.sh --codeowners` cria o esqueleto se ausente (marcador `# Áreas e donos (TIM-1) — preenchido pelo onboarding`)).
- **Revisor humano obrigatório na PR**, além do review adversarial — campo do `PULL_REQUEST_TEMPLATE.md`; o dono da área revisa o que entra nela. Review adversarial prova o código; o humano responde pela área.
- **Um fluxo compartilhado** (`fluxo.md`): mesmos níveis, mesmos cards, mesmo WIP por coluna; o cartão de sessão mostra a todos o mesmo estado, o ledger é o mesmo handoff para qualquer pessoa.
- **Versionamento como gate** (R20), igual para todo mundo — o hook não sabe quem está no teclado.
- **Settings de projeto versionadas** (`.claude/settings.json`: modelo, plugins, marketplace) — quem clona recebe; cada pessoa instala o plugin uma vez e a partir daí é igual.

O que ele **não** dá, e diz em voz alta:

- **Arbitragem de desacordo entre pessoas.** A ordem de autoridade (`AGENTS.md §0`) resolve conflito entre documentos, não entre donos. Desacordo de produto vai ao dono da Iniciativa; de engenharia, vira ADR datado.
- **Cultura de review.** O template exige revisor humano; o que ele lê, e com que rigor, é do time.
- **Coordenação entre repositórios.** Cada repo tem o seu Apêndice, o seu doctor e a sua Iniciativa padrão (D4: uma por repo, override por card); o fio condutor cruza repos pela ferramenta de planejamento, não pelo harness.

Quando não serve — diga, em vez de adotar pela metade:

- **Protótipo descartável.** §1 continua valendo (delete e produção alheia machucam igual). O resto é custo sem retorno.
- **Repositório sem CI.** Fique no Nível 1 até existir CI; declarar Nível 3 sem pipeline é a mentira que o §0.2 existe para pegar.
- **Repositório sem onboarding.** Sem `versionamento.resolvidoEm`, os hooks git de versionamento (`commit-msg`, `pre-push`) ficam em fail-open declarado (G9); sem `fluxo.resolvidoEm`, o cartão também: nada trava, nada protege, e o doctor marca `FALTA fluxo-configurado`. Não é um nível — é o antes do nível.

---

## 6. Autodiagnóstico trimestral

Sete perguntas. Se alguma resposta for "não sei", a resposta é "não".

1. O §0.2 foi reconferido **por medição** nos últimos 90 dias?
2. Existe alguma regra marcada (a) cujo gate ninguém consegue apontar?
3. Existe algum item no backlog entregue ou revogado que ninguém riscou?
4. O último incidente virou regra, gate ou anti-padrão — ou sumiu?
5. Alguma lane obrigatória está sendo ignorada na prática (vermelha crônica, pulada, ou não-obrigatória sem estar declarada)?
6. O alias em `orquestracao.modelo` foi revalidado nos últimos 90 dias — ou o cartão de sessão está dizendo VENCIDO há semanas?
7. As políticas de fluxo (`fluxo.md`) foram revistas com dado real — envelhecimento, vazão, bloqueios — ou continuam as do dia do onboarding?

---

## 7. Como o mod é ligado

O mod do painel (`mod/gabarito.mjs`) carrega pelo campo `"modules"` de `hooks/hooks.json` do plugin: o Claude Code o lê quando abre a sessão (ou ao recarregar os plugins) e nenhuma ação do projeto o liga. Quando o doctor diz `loop: sem mod` ou `mod não carregado nesta sessão`, o mod não deixou prova nesta sessão. As causas prováveis, na ordem em que se conferem:

1. **Sessão aberta antes de instalar ou atualizar o plugin.** Reabra o CLI. (b) hipótese mais comum, não medida num consumidor.
2. **Mods desligados nesta sessão.** (a) Medido com um plugin de teste em `--plugin-dir`, no Claude Code 2.1.339, o engine recusa o módulo e escreve a razão no stderr (em `-p`) e no `--debug-file`; com `--safe-mode` a razão sai só no debug:
   - `--bare`: `installed plugins that are not managed load no hooks module in this mode (--bare)`;
   - `--safe-mode`: `Safe mode: a person's installed plugins are disabled, none of their hooks or hooks modules load`;
   - `disableAllHooks` ou `allowManagedHooksOnly` nas settings: `only managed plugins and built-in plugins run (allowManagedHooksOnly / disableAllHooks / --safe-mode)`.

   Tire o que desliga e reabra o CLI. Essas mensagens foram vistas com plugin em `--plugin-dir`, não com plugin instalado, e a lista não é exaustiva.
3. **Erro de carga.** Rode `claude --debug` e procure `hooks module gabarito-mestre` (o debug traz `hooks module <nome>@<origem> loaded`, nunca o caminho do módulo; procurar `mod/gabarito.mjs` não acha nada, (a) medido com o plugin de teste). (b) A busca exata com o mod do gabarito instalado não foi medida; o nome do plugin é `gabarito-mestre`.
4. **Versão do Claude Code.** (b) hipótese: o módulo carregou em 2.1.325 e 2.1.339; o mínimo que carrega `modules` não foi medido.

Hipóteses a mais, achadas como texto no binário 2.1.339 e não reproduzidas com plugin instalado: uma flag de rollout ainda não respondida na sessão (`hooks modules not loaded: rollout flag () is not answered yet in this wake`) e um plugin de mesmo nome que carrega antes (`another plugin of that name loads first`). Nenhuma das duas está provada como causa de um consumidor sem prova do mod.

Sem o mod nada do loop deixa de funcionar: o pouso vira `loop.mjs pousar` e o Stop pede o `/clear` ao dono.
