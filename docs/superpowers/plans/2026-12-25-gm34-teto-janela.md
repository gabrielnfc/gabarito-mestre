# GM-34 Teto e janela de 1M: plano de implementação (r4)

PBI: GM-34 (Enabler, a criar) · Versão 2.8.3 · Base: **2.8.2 publicada (GM-33)** · `plano.json` ao lado. Versões anteriores: `plano-r1.*`, `plano-r2.*` e `plano-r3.*`.

(V) lido no código, na doc oficial ou medido nos diários. (H) hipótese. Linhas do checkout `enabler/GM-33-ver` em cd0960bb.

**Objetivo:** a task anda sem o dono quando a saída é técnica, e a conversa em janela de 1M só é limpa em 50 %.

**Spec:** `docs/superpowers/specs/2026-12-15-gm26-regencia-design.md`. Emendas em `emendas-spec.md`, aplicadas antes do primeiro despacho. Perguntas em `perguntas-sombra.md`.

## O que mudou da r3

Desenho, tasks e ondas ficam. Correções da review `review-plano-r3.md`:

| Achado | Onde ficou |
|---|---|
| N1 | T3: `estadoDaJanela` lê o `modelSettings` do projeto; aceite `janela-model-settings-segura`, mutação T3h |
| N2 | T2: a saída em `aviso`; aceites `recusa-saida-com-outra-no-teto` e `recusa-saida-em-qualquer-acao`, mutação T2g |
| MINOR 1 | T2: saída 1 vez por teto; `recusa-sem-saida`, mutação T2h |
| MINOR 2 | T3: `janela-manda-commitar-as-duas` |
| MINOR 3 | T3: limite declarado em `adocao.md` |
| MINOR 4 | T4: mutação T4d, que derruba a fumaça do revisor |

## O que mudou da r2

De 5 para 4 tasks e de 3 para 2 ondas.

- Sai a task da constante. `CONTEXTO_PADRAO.max_tokens` fica em 200 mil, e com isso saem 21 arquivos de fixture e a MA-2.
- O subcomando `janela` grava as duas chaves juntas. É a T3, que junta comando e cartão.
- O cartão avisa quando o modelo é de 1M e falta uma das duas.
- A chave deste repo fica em 500000 (commit ab2b2909, da GM-33: conferir em `origin/HEAD` ao abrir).
- O REQ-SOM-2 sai da 2.8.3; a medição está em `som2-medicao.md`.
- A T5 da r2 é a T4.

## O que a medição mostrou sobre o teto

1. **Task no teto sempre tem BLOCKER ou MAJOR (V).** `loop.ts:166`. "Liberar se a última rodada não tem grave" é uma porta que nunca abre, e era a base do desenho r5 da T48.
2. **Os 3 casos da #132, nos diários do Horizon (V):**

| Caso | O que aconteceu | O que resolve |
|---|---|---|
| PBI-46 T8, 31,7 h | Teto com 1 BLOCKER e 1 MAJOR. A Sombra recusou em 46 s: "faltam decisão e emenda". Ninguém propôs a emenda | T2: o CLI diz a saída |
| PBI-47 T4, 10,5 h | Revisor terminou com sha diferente do HEAD; a retomada tinha sido gasta em outro voo | T1 e T2 |
| PBI-47 T4, 10,2 h e mais 3 paradas | `orcamento_estourado`: 80,7 min contra mediana de 24,7 | REQ-SOM-2, fora daqui |
| PBI-108 T6, 21,6 h | Task do executor orquestrador tratada como órfã; esperava também o ok do dono para gastar US$ 20 | Já resolvido na 2.8.0. O gasto é do dono |

3. **62 liberações do dono em 91 entregas (V):** 26 sem freio, 25 por orçamento, 7 de órfã, 4 por recusa. Nas 7 órfãs, a retomada fora gasta em outro voo. Não medi quantas das 26 são de antes de `libera_teto`.
4. **REPROVADO só com MINOR na rodada 2 é beco (V):** o núcleo dá `nao_conseguiu` e o `/liberar` recusa. 8 casos em 165, todos na ASS-6.

## Desenho do teto

Nenhum `liberar`, evento ou chave de config novos.

- **Recusa da Sombra.** A emenda aprovada já derruba a recusa hoje (`loop.ts:851`). O que travou a PBI-46 T8 foi a instrução: a skill manda "escale ao dono". O `proxima` passa a trazer `liberacao.saida`, com o `emenda propor`, e a skill manda segui-la antes de escalar.
- **Segurança.** O orquestrador só propõe; a Sombra julga a emenda e libera. Só o dono ou a Sombra tiram do teto. BLOCKER e MAJOR nunca são dispensados.
- **Em qualquer ação.** `liberacao` só existe para a primeira task no teto. Por isso a mesma saída sai também em `aviso`, 1 linha por task recusada, com o loop parado ou andando.
- **Sem laço.** 1 retomada por trecho com progresso. A saída da recusa vale 1 vez por teto: com uma emenda da task aprovada depois do veredito do teto, a nova recusa é do dono.
- **Limite declarado.** A saída da recusa é instrução, não barreira: se o orquestrador não a seguir, a task espera o dono, como hoje.

**Fica de fora:** `liberar --origem orquestrador` e `--origem automatica`, e os outros 4 freios, inclusive o de orçamento. A **#132 fecha só em parte**.

## Janela de 1M

**As duas chaves só valem juntas:**

| `autoCompactWindow` (settings do projeto) | `contexto.max_tokens` (`origin/HEAD`) | O que acontece em modelo de 1M |
|---|---|---|
| 1000000 | 500000 | Limpa em 500 mil, 50 %. É o pedido do dono |
| 1000000 | ausente | Limpa em 200 mil. Seguro |
| ausente | ausente | Limpa em 200 mil, antes da compactação. Seguro, e é a situação de quem só atualiza o plugin |
| ausente | 500000 | **Ruim:** o Claude Code compacta perto de 367 mil, e a limpeza nunca chega |

A última linha é a que o comando nunca pode criar. Por isso o settings é gravado primeiro, e o `max_tokens` só entra se a janela de 1M vale e o arquivo vai para o git.

**O que já existe não é trocado:**
- `max_tokens` já gravado: entra só a janela, e a saída diz em quantos tokens a conversa limpa.
- `autoCompactWindow` abaixo de 1000000: nada muda, e a saída diz que segue o limite de 200 mil, ou o `max_tokens` que houver.
- `modelSettings.<modelo>.autoCompactWindow` do projeto abaixo de 1000000, ou `auto`, em modelo de 1M: vence a chave do topo no mesmo arquivo (V, doc). O `max_tokens` não entra, e a saída diz qual modelo e qual arquivo seguram. Vale para `settings.json` e `settings.local.json`.

**Commit.** As duas chaves vão no mesmo commit, senão quem clona recebe 500 mil sem a janela. A saída do `--sim` traz o `git add` dos dois arquivos.

**Limite declarado:** a variável `CLAUDE_CODE_AUTO_COMPACT_WINDOW` vence o settings (V, doc). O comando e o cartão não a leem; o `adocao.md` diz isso.

**Cartão da sessão (T3).** 1 linha, com a chave que falta e o comando `--atualizar`, quando o modelo é de 1M e falta uma das duas. O modelo vem do campo `model` do SessionStart, que é opcional: a doc diz que ele pode faltar depois do `/clear` (V, doc). Sem ele o cartão se cala; o aviso sai no início da sessão. Modelo desconhecido conta como de 1M, para o aviso valer para modelo novo.

**Janela de 200 mil não muda (V, pela fórmula):** com 500 mil gravado, valem 50 %, 100 mil, e o teto de 75 %.

## Travas

| Id | Pergunta | Trava |
|---|---|---|
| P3 | REPROVADO só com MINOR pode ser recusado na rodada 2? | T2, só o item 2 |
| MA-1 | A chave no projeto vence `modelSettings.<modelo>.autoCompactWindow: 400000` do usuário? A doc `model-config` diz que sim | Nenhuma task. Conferir numa sessão real antes de publicar; se não vencer, a T3 ganha correção |

Tudo pode ser despachado assim que a 2.8.2 sair e as emendas entrarem; só o item 2 da T2 espera a P3.

## Ondas

| Onda | Tasks |
|---|---|
| 0 | T1, T2, T3 |
| 1 | T4 (T1 T2 T3) · **publica a 2.8.3** |

Nenhum arquivo é compartilhado na onda 0.

**Depende da GM-33:** T25 (`mod/gabarito.mjs`), T30 (`cartao-sessao.mjs`) e T32 (versão, skill). Reconferir as linhas ao abrir.

## Costura (P9)

| Produz | Task | Quem lê | Teste |
|---|---|---|---|
| Vez da retomada | T1 | `proxima`, `/liberar`, mod | `retomada-cli-segue-o-proxima` |
| `liberacao.saida` e `sha_diferente` | T2 | orquestrador, pela skill | `recusa-emenda-cli-segue-o-proxima`, `sha-diferente-saida-funciona` |
| As duas chaves | T3 | `limiteDoContexto`, pela leitura real de `origin/HEAD` | `janela-limpa-em-50-por-cento` |
| `estadoDaJanela` | T3 | comando e cartão, a mesma função | `cartao-falta-chave-avisa` |

## Notas por task

O corpo, os aceites e as mutações estão no `plano.json`.

- **T1.** A regra tem um dono, `orfaComRetomadaGasta` (`loop.ts:361`). Conferi as fixtures de retomada dos testes de Stop, painel, costura e `/liberar`: só o caso do mod `:2322` tem progresso entre as mortes (V, leitura). Os outros entram só no `teste_afetado`.
- **T2.** Não toca o núcleo. Diário antigo já no beco do item 2 sai com `iniciar <task> correcao` (V, a tabela aceita). Se a P3 vier contra, saem o item 2, as mutações T2a e T2b e a frase do revisor.
- **T3.** O `--atualizar` seguir o mesmo Fluxo da skill é (H): conferir no passo 1. A escrita do settings sai de `aplicarDenyGuarda` (`onboarding-config.mjs:174`) para uma função que os dois chamam.
- **T4.** `SKILL.md` do loop está perto do limite de bytes: as frases novas entram no lugar das antigas.

Processo: mutação no teste mais estreito, com `--test-name-pattern`. `mod-test.sh` em T1 e T4. Integrar com a máquina quieta.

## Riscos

- **Adoção.** Quem ignora o aviso do cartão segue em 200 mil. É o preço de não quebrar ninguém na atualização.
- **Custo.** O F25 simulou releitura 42 % menor com teto de 200 mil, e a doc recomenda `auto` por custo. O dono decidiu 1M e 50 %. Medir tokens por task e reprovação antes e depois.
- **Chaves versionadas.** Valem para o time todo do repo. A prévia sai antes de gravar.
- **T8 real (H).** Não está provado que uma emenda bastaria: a recusa citava também decisões próprias do Horizon.

## Volta à 2.8.2

Nenhum evento novo; o diário segue válido (a tabela já aceita mais de uma retomada). Voltam 1 retomada por task e "escale ao dono". As duas chaves ficam e continuam valendo: a 2.8.2 já lê `max_tokens`.

## Aceite com sessão real

- MA-1 respondida.
- Uma conversa em 1M pousa em 500 mil sem compactar antes.
- **Neste repo**, rodar `janela --sim` e commitar `.claude/settings.json` antes de publicar. Hoje ele tem os 500 mil sem a janela no projeto, a linha ruim da tabela: quem segura é só o `modelSettings` da máquina do dono. `.claude/` ainda não está no git aqui.

## Backlog

- T3: `JSON.stringify` abre listas de uma linha e troca CRLF por LF. Nenhum valor se perde (review r1, MINOR 6).
- T3: comando e cartão não leem o settings do usuário, nem o `modelSettings` dele; quem tem 1M só lá recebe a linha até registrar no projeto (review r1, MINOR 8).
- T3: o cartão se cala com `max_tokens` alto e `autoCompactWindow` pequeno, os dois gravados à mão.
- T1: a reentrega (`concluir --motivo`) não devolve a vez; revisor que morre de novo logo depois dela para o loop.

## Validação

`node .claude-tmp/gm34/validar.mjs` (só leitura; a suíte não rodou):

```
GM-34: validarPlano ok, 4 tasks; conferirExecutavel ok=true problemas=0 []
ondas {"0":["T1","T2","T3"],"1":["T4"]}
pares com arquivo comum sem ordem: 0; testes citados sem origem: 0; fora do fim (T4): 0; mutações fora do prefixo: 0
3 REQ: REQ-TET-1 REQ-TET-2 REQ-TOK-1
```
