# Pouso da conversa sem loop, em sessão real (GM-28 T0b, 2026-12-27; corrigido na r2, 2026-12-28)

Claude Code 2.1.358, macOS, plugin 2.8.5 (c26025ed). Cada cena é uma sessão interativa em terminal próprio (pty), com HOME próprio, chave falsa e a API trocada por um servidor local que só responde em `127.0.0.1` (porta efêmera) e devolve os `tool_use` que a cena pede. Do plugin 2.8.5 rodam os hooks de comando reais (guarda, Stop, cartão de sessão); o mod dele não carrega. O protótipo do caminho é um mod à parte, fora do repositório, que só mede e decide. Modelo da sessão: o padrão do motor (janela de 1 milhão); o contexto de 230 mil tokens vem do `usage` que o servidor devolve, contra um limite de 200 mil do protótipo. N = 1 sessão por cena (a das duas sessões tem 2), 65 pastas de cena com dados. Marcas: (a) lido ou medido, (b) inferido.

## Veredito
**Forma da T6b: reduzida.** Motivo: a pergunta feita em texto não tem sinal (a), e o dono aprovou a limpeza só se desse para detectar pergunta dele em aberto. O que foi medido a favor da forma inteira fica abaixo como base para outra versão, com o que faltaria medir.
1. Fluxo inteiro, sem entrega e com 0 agentes: o mod lê o contexto, abre 1 turno, confere o arquivo, limpa e submete a retomada (a). 3 tentativas em 3; nas demais cenas com `/clear` e o arquivo dentro da pasta da sessão, 8 de 8 terminaram com a conversa nova lendo as 3 seções. As 2 que gravaram fora da pasta pararam na pergunta do Claude Code.
2. Caminho: a guarda deixa o orquestrador gravar sem pergunta em `.claude-tmp/` e na raiz do repositório; em `.harness/` (inclusive `.harness/contexto/`) ela pergunta, com e sem entrega (a). O mod grava `.harness/contexto/` sem pergunta com `$.fs.write`, que não passa pela guarda (a).
3. Comando em segundo plano: o `classic.Stop` traz `background_tasks` (a). Pergunta aberta ao dono: o diálogo aparece como `tool.call` de `AskUserQuestion` pendente e `classic.PermissionRequest` (a), e nele o turno nem termina; a pergunta feita em texto não tem sinal e o protótipo limpou nessa cena (a).
4. O teto de 3 tentativas por conversa não atravessa o `/clear` (a, cena `x-contagem`): ver "Falhas em silêncio".
5. O que a T6b usa está em "Entradas para a T6b".

## Pergunta 1: o caminho inteiro, 3 tentativas
| Tentativa | Cena | Medido |
|---|---|---|
| A1 | sem entrega, branch avulsa; o modelo grava com Write em `.claude-tmp/` | decisão "limpa" no fim do turno; 1 turno de pedido; arquivo conferido (mais novo que o pedido, da sessão, 3 seções); `/clear` (id novo); `leia <arquivo> e continue` submetido 0,8 s depois da decisão; a conversa nova leu o arquivo (`tool_result` com as 3 seções e o id da sessão antiga) |
| A2 | entrega identificada (branch `feat/GM-9-x`, pasta da entrega sem `plano.json`), mesmo caminho | idêntico, 0,8 s |
| A3 | sem entrega; o mod grava em `.harness/contexto/` a resposta em texto do turno de pedido | idêntico, 0,6 s; a guarda não perguntou |

Das 3 tentativas, só 1 é com o mod gravando (A3); A1 e A2 gravam por Write em `.claude-tmp/`. A cena do mod gravando em `.harness/contexto/` rodou 2 vezes (a 1ª e a repetição com o protótipo final) e passou nas 2. Com o mod gravando, "mais novo que o pedido" e "da sessão" valem por construção; a conferência recai só no texto (as 3 seções e o id da sessão).

Retomadas perdidas: 0 de 3; nas demais cenas com `/clear`, 8 de 8 leram o arquivo e 2 de 2 com o arquivo fora da pasta da sessão ficaram paradas na pergunta de leitura (a). Depois do `/clear`: o id da sessão muda e `usage().context` volta sem `tokens` (só `window`) (a).

Entrada ruim, o protótipo deve recusar e recusou (cada uma em cena própria): modelo que não grava (`sem_arquivo`), arquivo de outra sessão (`outra_sessao`), sem a seção "Próximo passo" (`sem_secao`), arquivo velho de antes do pedido (`anterior_ao_pedido`). Nas 4 não houve `/clear` (a).

## Pergunta 2: caminho gravável sem pergunta da guarda
Hook real `guarda.js`, 156 chamadas (4 repositórios, mais 1 sessão em worktree, 9 caminhos candidatos, 4 ferramentas), em 5 situações: sem onboarding, sem entrega, entrega sem `plano.json`, entrega com `plano.json`, worktree da entrega.

| Caminho | Write, Edit, Bash `printf >` | Read |
|---|---|---|
| `.harness/contexto/`, `.harness/`, `.harness/entregas/<id>/` (raiz principal ou worktree) | ask em todas as situações medidas (42 chamadas) | silêncio |
| `.claude-tmp/`, raiz do repositório, `~/.claude/gabarito/`, `~/.gabarito/`, TMPDIR, `/tmp` | silêncio em todas as situações medidas | silêncio |

Nenhum `deny`. A situação (com ou sem entrega, com ou sem onboarding) não mudou nenhuma resposta (a). O texto do ask é "integridade em <caminho> exige confirmação humana [plugin:gabarito-mestre]".

Na sessão real o Claude Code tem a sua própria pergunta. Uma sessão por caminho (P1 `.harness/contexto/`, P2 `.harness/`, P3 `.harness/entregas/<id>/`, P4 `.claude-tmp/`, P5 raiz, P6 `~/.claude/gabarito/`, P7 `~/.gabarito/`, P8 TMPDIR), `Write` pelo modelo, cada modo em 16 cenas (P1 a P8, sem e com entrega):
| Caminho | `--permission-mode acceptEdits` | `--permission-mode default` |
|---|---|---|
| P1, P2, P3 | pergunta (da guarda), não gravou: 6 de 6 | pergunta: 6 de 6 |
| P4, P5 | sem pergunta, gravou: 4 de 4 | pergunta: 4 de 4 |
| P6, P7, P8 (fora da pasta da sessão) | pergunta (do Claude Code: "allow Claude to edit files in its ~/.claude folder"), não gravou: 6 de 6 | pergunta: 6 de 6 |

Sem a flag (5 cenas, sem entrega: P1, P4, P5, P6, P8), a conta do laboratório abriu em modo auto, sem classificador (a API é falsa): P4 e P5 passaram, P1 perguntou e P6 e P8 pediram escolha. Esse resultado vale pouco (b).

Pelo mod, sem tool: `$.fs.write` gravou em `.harness/contexto/`, em `~/.claude/gabarito/` e no TMPDIR sem pergunta (a). Só que a conversa nova, ao ler com `Read` um arquivo fora da pasta da sessão, abriu a pergunta do Claude Code (2 de 2): o turno da retomada ficou parado (a). Dentro da pasta da sessão, incluindo `.harness/contexto/`, o `Read` passou calado (11 de 11 `/clear`, em `acceptEdits`).

## Pergunta 3: comando em segundo plano
Campo: `background_tasks` do `classic.Stop`, antes do `turn.complete` (cerca de 100 ms).
- Com comando rodando: `[{id, type: "shell", status: "running", description, command}]` (a). O `tool.call` de Bash traz `run_in_background: true`.
- Com subagente em segundo plano: `{type: "subagent", status: "running", agent_type}` no mesmo campo, e `$.agent.list()` o mostra `running` (a). `$.agent.list()` não mostra comando de shell (a, lista vazia com o comando vivo).
- Sem nada em voo: `[]`. Campo ausente não foi visto; o protótipo trata como "não conferido" e não limpa (b).
- Cena `q3-bg-curto` (comando de 9 s; o servidor só devolve texto no turno que o motor abre ao fim do comando): no 1º fim de turno, com o comando rodando, o protótipo recusou (`comando_em_segundo_plano`); o comando terminou, o motor abriu um turno sozinho, o `Stop` desse turno trouxe `[]`, a decisão deu "limpa" e o fluxo foi até o `/clear` e a retomada lida na conversa nova (a). Rodada de 1 sessão.
- Recusas por campo preenchido, sem `/clear`: `q3-bg-longo` (`comando_em_segundo_plano`) e `q3-agente` (`agente_vivo` e `comando_em_segundo_plano`) (a).

## Pergunta 4: pergunta aberta ao dono
- Diálogo de `AskUserQuestion` aberto por 10 s: o `tool.call` entrou e não saiu, o `classic.PermissionRequest` disparou na abertura, o `classic.Notification` `permission_prompt` veio 6,5 s depois, e **nenhum `turn.complete`** (0 em 10 s). Respondida a pergunta: `ask_resposta`, `Stop` e `turn.complete` (a).
- Pedido de permissão (Write que a guarda manda perguntar): mesmos sinais, sem `turn.complete` (a). O `PermissionRequest` não tem evento de fechamento; vale o fim do `tool.call` (a).
- Pergunta feita em texto no fim do turno ("... Quer A ou B?"): nenhum evento de pergunta. O que existe é `last_assistant_message` no `Stop` (a). O protótipo limpou nessa cena (a). Recusar quando a fala termina em `?` é regra que o campo permite, não testada, e não cobre "Quer A ou B? Recomendo A." (b).

## Falhas em silêncio
| Achado | Evidência |
|---|---|
| O teto de 3 por conversa não atravessa o `/clear`: o `/clear` troca o id da sessão e o protótipo zera o contador. Com a conversa nova sempre acima do limite, limpou 8 vezes seguidas (parei a cena em 8), 8 ids distintos, nunca `tentativas_esgotadas`. O revisor viu 39 numa cena dele | cena `x-contagem` (a) |
| `/clear` com comando em segundo plano vivo **não o mata**; a conversa nova herda o mesmo id de tarefa no `Stop` e recebe o aviso de término sem saber o que era | cena com a recusa desligada: processo vivo depois do `/clear`, mesmo `background_tasks` na sessão nova (a) |
| Idem com subagente em segundo plano: segue `running` na conversa nova e acaba nela (`SubagentStop` na sessão nova) | (a) |
| Turno de pedido que grava em `.harness/` fica preso na pergunta da guarda; nada limpa, e o dono só vê um diálogo | 1 de 1 (a) |
| Rascunho do dono digitado e não enviado sobrevive ao `/clear` e à retomada (`$.prompt.read` igual antes e depois) | 1 de 1 (a) |
| 2 sessões no mesmo checkout, as duas acima do limite: arquivos `retomada.<sessão>.md` distintos, cada conversa leu o seu | 1 de 1 (a); o estado do protótipo é por sessão (módulo, chave = id) |
| A mensagem do mod chega ao modelo com o prefixo "The <plugin> plugin sent a message:" nos 2 envios (pedido e retomada) | (a) |
| 1ª tentativa de 2 sessões: a 2ª nunca decidiu. Causa provável: o laboratório não drenava a tela dela e `$.prompt.read` esperou; com as duas telas lidas, passou | (b) |

## Entradas para a T6b
**Forma reduzida (a que vale).**
1. Quando avisar: no fim normal do turno do principal (`reason: answer`, não abortado), quando a `podeLimparSemLoop` da T6 devolve "limpa" com os campos abaixo preenchidos. Nunca abrir turno, limpar nem submeter.
2. O aviso sai 1 vez por conversa, com o motivo e o comando para o dono limpar (`/clear`). A chave é o id da sessão: o `/clear` do dono troca o id e a conversa nova pode avisar de novo, que é o desejado. Não é o teto de 3 do protótipo, que não vale aqui (ver a falha acima).
3. Campos que o mod preenche: `background_tasks` do último `Stop` (ausente ⇒ não conferido, não limpa; não vazio ⇒ não limpa), `$.agent.list()` (vivos: `running`, `pending`, `waiting`, `idle`), `tool.call` de `AskUserQuestion` ainda sem retorno. A pergunta feita em texto não tem campo; no aviso ela é inofensiva, porque quem limpa é o dono.
4. Decisão "não limpa" por agente, comando em segundo plano ou pergunta aberta: o motivo aparece 1 vez, sem mais nada.
5. O rascunho do dono não precisa bloquear o aviso.

**Base medida para a forma inteira, em outra versão.** Caminho `.harness/contexto/retomada.<sessão>.md` (já ignorado pelo `instalar.sh` junto de `.claude-tmp/`), gravado pelo mod com `$.fs.write` a partir da fala do turno de pedido (A3); o modelo gravar com Write só serve onde a sessão aceita edição e fora de `.harness/` (A1, A2). A conversa nova lê o arquivo dentro da pasta da sessão, nunca fora. O que faltaria medir:
- uma regra que feche a pergunta em texto, inclusive "Quer A ou B? Recomendo A.", com modelo real, ou decisão registrada que restrinja "pergunta aberta" ao diálogo;
- uma contagem que atravesse o `/clear` (hoje o protótipo limpa sem teto, 8 seguidas na cena `x-contagem`, 39 na do revisor);
- o modelo real: qualidade do resumo escrito, se ele responde só em texto como o pedido manda, custo do turno extra.

## Não medido
- Modelo de verdade: a qualidade do resumo escrito, se ele responde só em texto como o pedido manda, o custo do turno extra e o que ele diz com pergunta em aberto.
- `/loop` armado (o `session_crons` só foi visto vazio), Desktop, VS Code, vaga em `--bg`, sessão `-p`, `PAUSAR`, `Esc` durante o turno do pedido, `/clear` do dono no meio do pedido.
- A ponte real (`lerContexto`, `T6`): o protótipo repete a decisão, não chama o código do plugin. Percentual de contexto com tokens reais.
- Subagente que pede permissão, regra de allow do dono, modo `bypassPermissions`.
- A guarda mede o orquestrador; subagente não entrou.

## Desvios
- O plugin 2.8.5 foi copiado sem `dependencies` e sem `modules` no `hooks.json`, para o mod dele não competir com o protótipo; os hooks de comando são os da 2.8.5.
- Escrevi por engano 1 arquivo de teste em `/tmp` (`x.mjs`, só sintaxe do protótipo); nenhum outro arquivo fora da worktree, do TMPDIR recebido e de `.claude-tmp/gm28/t0b/`.
- O servidor falso ganhou, na r2, duas regras: o turno aberto pelo fim do comando só devolve texto, e a conversa nova pode seguir acima do limite. As cenas afetadas rodaram de novo (`q3-bg-curto`, `x-contagem`); as outras ficaram como estavam.
- 0 chamadas a modelo, 0 à API real, nenhuma credencial do dono.

## Repetir
Em `.claude-tmp/gm28/t0b/`, com o TMPDIR do brief, um comando por lote:
- Guarda (hook real, 156 chamadas): `python3 guarda_caminhos.py`
- Pergunta 1: `python3 cenas.py tentativa1 tentativa2 via_texto sem_escrever sessao_errada secao_faltando velha`
- Pergunta 2 em sessão: `python3 q2_lote.py aceita` (16 cenas) · `python3 q2_lote.py padrao` (16) · `python3 q2_lote.py semflag` (5)
- Perguntas 3 e 4 e falhas: `python3 cenas2.py q3_bg_longo q3_bg_ignora q3_bg_curto q3_agente q3_agente_ignora q4_pergunta q4_texto rascunho duas_sessoes via_texto_fora contagem_atravessa_clear`

Dados brutos: `dados/<cena>/{sonda.jsonl,servidor.jsonl,req.*.json}`.

forma da T6b: reduzida
