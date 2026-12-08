# GM-23 T0: medições (spike)

2026-12-08. Claude Code 2.1.339, worktree `wt/GM-23-T0` (base 247f513d). Nada de produto mudou. `TMPDIR` fora do repositório em todo teste.
Lista da T0: plano `docs/superpowers/plans/2026-12-08-gm23-issues.md` (Task 0); spec `docs/superpowers/specs/2026-12-08-gm23-issues-design.md` (REQ-POU-1, REQ-ANL-1 passo 0, REQ-DOC-2).

## Resumo

| Medição | Veredito | Número |
|---|---|---|
| M5: o id da sessão depois do `/clear` é o mesmo? | REFUTADA (a #62 está errada; o id muda) | 19 de 19 `sessao.inicio {clear}` com id novo; 0 de 19 reaproveitam id; 11 de 11 pares pouso-clear com id diferente |
| ANL-1 passo 0: heredoc na worktree com `CLAUDE_PROJECT_DIR` | REFUTADA como defeito: `allow` | 3 de 3 casos legítimos `allow`; 3 de 3 ataques `deny` |
| DOC-2: o que liga o mod e o que o engine diz ao recusar | CONFIRMADA (causas medidas); versão mínima NÃO medida | 4 de 4 modos medidos com mensagem exata |
| #47: de qual versão o `instalar.sh` deixou de copiar `test/` | NÃO MEDIDA (a guarda negou o `git log -S`) | negação registrada |

## M5. Id da sessão do Claude depois do `/clear` (REQ-POU-1, #62)

- **Pergunta.** A `session_id` do Claude antes e depois de um `/clear` é a mesma ou outra? A #62 diz "a mesma"; a regra sem mod (`pouso-pendente.ts:137-144`) supõe outra.
- **Método.** Sem `/clear` novo: um subagent não pode (o `/clear` é do dono ou do orquestrador). Em vez disso, leitura de todo o histórico real dos diários `.harness/entregas/*/events.<sessao>.jsonl` do checkout principal (o arquivo é chaveado pelo `session_id` do stdin do hook; `cartao-sessao.mjs:629` grava `sessao.inicio {origem}`). Para cada `sessao.inicio {origem: clear}`, procurei qualquer evento anterior com o mesmo `sessao` em qualquer entrega; para cada `sessao.pouso`, o `sessao.inicio {clear}` seguinte da mesma entrega. Script: `node -e` lendo os `.jsonl` (leitura só).
- **Número.**
  - 19 `sessao.inicio {origem: clear}`. Em 19 de 19 ele é a linha 1 do arquivo da sessão, e 0 de 19 têm evento anterior com o mesmo id. Id reaproveitado: 0.
  - Dos 12 `sessao.pouso` lidos, 11 têm um `clear` depois na mesma entrega e 11 de 11 têm o id do clear DIFERENTE do id do pouso. Exemplos reais com `percent` medido: GM-14, pouso da `70f8fd4b` (percent 50) seguido de clear em `8a6b842e` 0,4 s depois; pouso da `8a6b842e` (51), clear em `82d7da67` 0,3 s depois; pouso da `a697338b` (51), clear em `78f20644` 0,3 s depois. GM-16: pouso `c81edf66` (50), clear `27392766`.
  - Um `sessao.pouso` sem clear depois (GM-21, `ba5459f1`) não entra na conta.
- **Veredito: REFUTADA.** O id muda no `/clear`; a #62 está errada nesse ponto, e o código da regra sem mod supõe certo.
- **Consequência.** T2 mantém o critério "limpou = `sessao.inicio {clear}` de sessão DIFERENTE" e o helper extraído não precisa de ramo para "mesmo id". Os testes `clear-solta-pouso-sem-mod` usam id novo. O defeito real da #62 é outro: a leitura de percent de ANTES do `/clear` (REQ-POU-1, M4).
- **Limite (b).** É evidência observacional de 19 `/clear` reais, não um `/clear` provocado agora, (diários de 2026-11-12 a 2026-11-27; a versão do Claude Code não fica no diário). Sob 2.1.339 não foi refeito. Uma sessão do orquestrador `loop`/`dono` (pseudo-sessões gravadas por CLI) aparece como `pouso_s=loop`; esses pousos não têm id de Claude e saem da leitura do critério.

## ANL-1 passo 0. Heredoc na worktree registrada (REQ-ANL-1, #52 parte 1)

- **Pergunta.** `cat > spikes/X/x.mjs <<'EOF' … EOF`, por subagent, com `cwd` = worktree registrada e `CLAUDE_PROJECT_DIR` = principal, dá `allow` ou `deny`? Decide a forma da T8.
- **Método.** `plugins/gabarito-mestre/gates/dist/guarda.js` por stdin (PreToolUse, `tool_name: Bash`, `agent_id: a1`, `agent_type: gabarito-mestre:gabarito-implementador`), `cwd` e raiz reais: worktree `/Users/gabs-dev/projetos_pessoais/gabarito-mestre/.harness/worktrees/T0` (registrada em `git worktree list`), principal como `CLAUDE_PROJECT_DIR`, `HOME` e `TMPDIR` descartáveis, `CLAUDE_PLUGIN_ROOT` da worktree. Script de medição: `.claude-tmp/gm23/t0-anl1.mjs` no principal (não versionado).
- **Número (8 casos).**

| Caso | cwd | `CLAUDE_PROJECT_DIR` | Decisão |
|---|---|---|---|
| A. heredoc em `spikes/X/x.mjs` (relativo) | worktree | principal | `allow` |
| C. heredoc no mesmo arquivo, caminho absoluto da worktree | worktree | principal | `allow` |
| H. `cd <wt> && cat > spikes/X/x.mjs <<EOF` | principal | principal | `allow` |
| B. igual ao A | worktree | ausente | `deny`: "integridade em spikes/X/x.mjs" |
| D. heredoc em `<principal>/.harness/entregas/X/plano.json` (regressão) | worktree | principal | `deny` |
| E. heredoc em `../../entregas/X/plano.json` (regressão) | worktree | principal | `deny` |
| F. controle `echo x > spikes/X/x.mjs` | worktree | principal | `allow` |
| G. controle `echo x > <principal>/.harness/entregas/X/plano.json` | worktree | principal | `deny` |

- **Veredito: REFUTADA como defeito. T0 = allow.** Com `CLAUDE_PROJECT_DIR` o heredoc na worktree passa e o do harness do principal continua barrado, igual ao `echo >`. O `deny` só aparece sem `CLAUDE_PROJECT_DIR` (caso B), que é a simulação que gerou o relato: a raiz cai na própria worktree e `.harness`/relativo vira "integridade".
- **Consequência.** T8 segue a forma "T0 = allow": só acrescenta o caso de regressão (heredoc em `legitimos`, `anel-worktree.test.mjs:94-102`); `aneis.ts` não muda; o orquestrador responde na #52. Os casos D, E e G são os ataques que o teste de regressão fixa.
- **Limite (b).** Medido com a worktree T0 e o `dist` de 247f513d. Raiz aninhada, worktree fora de `.harness/worktrees` e heredocs com `<<-` ou aspas duplas no delimitador não foram testados.

## DOC-2. O que liga o mod num CLI limpo, e a mensagem de recusa (REQ-DOC-2, #50)

- **Pergunta.** O que carrega o mod (`"modules"` em `hooks/hooks.json`), o que o impede, e o que o engine escreve ao recusar? Versão mínima do Claude Code?
- **Método.** `claude -p --model claude-haiku-5-5 --setting-sources project --strict-mcp-config --max-turns 1 --plugin-dir <cópia da sonda>` com `--debug-file`, num cwd vazio fora do repo (1 chamada barata por modo; sem tocar produção nem o diário). A sonda é a do spike GM-15 T0b (`.superpowers/sdd/2026-11-15-2-1-1/t0b-spike-r2/plug`, `hooks.json {"modules": ["./register.tsx"]}`), para não gravar nada no repo. O mod do gabarito (`hooks/hooks.json:176-178`, `"../mod/gabarito.mjs"`) usa o mesmo campo.
- **Número (4 modos).**

| Modo | Resultado | Texto do engine |
|---|---|---|
| normal | carregou | debug: `hooks module gm15t0b@inline loaded (worker, environment 1, tier user); events: session.start,prompt.submit,classic.Stop,tool.call` |
| `--bare` | NÃO carregou; stderr e debug | `gm15t0b: hooks module not loaded: installed plugins that are not managed load no hooks module in this mode (--bare); built-in plugins load regardless` |
| `--safe-mode` | NÃO carregou; só debug | `Safe mode: a person's installed plugins are disabled, none of their hooks or hooks modules load; built-in plugins and the organization's managed plugins load regardless` |
| `--settings '{"disableAllHooks":true}'` | NÃO carregou; stderr e debug | `gm15t0b: hooks module not loaded: only managed plugins and built-in plugins run (allowManagedHooksOnly / disableAllHooks / --safe-mode)` |

- **Veredito: CONFIRMADA** para as causas 2 e 3 da REQ-DOC-2. Num CLI limpo e normal o mod carrega sozinho (0 flags); "mods desligados" é `disableAllHooks`, `allowManagedHooksOnly`, `--bare` ou `--safe-mode`. O engine escreve a razão em `stderr` (em `-p`) e no `--debug-file`. O procurar `mod/gabarito.mjs` em `claude --debug` (causa 3) casa com a linha `hooks module <plugin>@<origem> loaded|not loaded`.
- **Consequência.** O doctor e `reference/adocao.md` (T13) podem citar essas 4 frases, e a linha "como ligar" do Stop sem mod (T1) diz: remover `disableAllHooks`/`allowManagedHooksOnly` das settings, sair de `--bare` e `--safe-mode`, e reabrir o CLI depois de instalar ou atualizar.
- **Não medido (hipótese).** (1) Versão mínima do Claude Code que carrega `modules`: só observado carregando em 2.1.325 (T0b GM-15, relatório `t0b-relatorio.md`) e 2.1.339 (agora). Nenhuma versão anterior instalada nesta máquina para tentar; tentativa na documentação oficial e na tabela de versões não feita aqui. A REQ-DOC-2 item 4 fica "hipótese: a partir de 2.1.325 observado, mínimo real não medido". (2) Causa 1 (sessão aberta antes da instalação): a T0b já mediu hot-reload do módulo ao trocar `plugin.json` em sessão interativa (5 de 5) e 0 em `-p`; isso não foi refeito. (3) O mod do gabarito em si (não a sonda) não foi carregado, para não gravar `sessao.inicio` em diário.

## #47. De qual versão o `instalar.sh` deixou de copiar `test/`

- **Pergunta.** `git log -S 'test/' -- plugins/gabarito-mestre/scripts/instalar.sh`.
- **Método e resultado: NEGADO.** Rodado uma vez no Bash do spike: a guarda respondeu `PreToolUse:Bash hook error: integridade em .git: só o orquestrador pode pedir; subagent não opera aqui`. Não tentei contornar com outro comando equivalente.
- **Veredito: NÃO MEDIDA.** O orquestrador roda (o plano já prevê: "o orquestrador roda se a guarda negar ao spike"). O estado atual continua M26: `scripts/instalar.sh:5`, `:99-104` não copia `gates/test/`.
- **Resultado útil da negação.** A guarda trata `git log -S` por subagent, mesmo em worktree registrada, como acesso de integridade a `.git`.

## Passa ao orquestrador

- T2: M5 refutada (id muda no `/clear`); regra "sessão DIFERENTE" correta; sem ramo de id igual.
- T8: T0 = allow; forma "só regressão", sem mudar `aneis.ts`; responder na #52.
- T13 e T1: as 4 mensagens do engine do DOC-2 e as causas medidas; versão mínima segue hipótese.
- Ficou para o orquestrador: o `git log -S` do #47.
