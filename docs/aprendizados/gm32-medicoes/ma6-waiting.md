# MA-6: `waiting` de subagente depois do hand-back (GM-32, Task 0 da T41)

Medido em 2026-12-22 pelo Spike. Só leitura: diários e transcripts. Nada foi despachado nem gravado além deste arquivo.

## Pergunta

No `$.agent.list` do mod, um subagente que já devolveu o relatório (hand-back) fica `waiting`? Por quanto tempo? Algum campo separa "entregou e espera" de "pediu permissão"?

Hipótese julgada: **"um `waiting` depois do hand-back pode ser separado de um `waiting` por permissão"**.

## Método

1. Diários `R/.harness/entregas/*/events.*.jsonl`: 198 arquivos, todos lidos até o fim.
   - `fato.medido` com `chave: agente` é o estado do `$.agent.list`. Quem o grava é `painel-medir.mjs:434-439`, só `{id, papel: type, estado: status}`, e só quando o valor muda (`ultimoValor`, `:157`). A sequência de eventos é, portanto, a sequência de transições.
   - O hand-back é o `custo.medicao` com `agente: subagent:<id>`, gravado quando o subagente devolve o relatório.
   - Para cada `id`: a sequência de estados; para cada `waiting`: o atraso em relação ao hand-back e quanto tempo ele dura até o próximo estado medido.
2. Transcripts `~/.claude/projects/*/*/subagents/agent-<id>.jsonl` dos ids da GM-26, GM-27, GM-31 e GM-32: o agente usou `run_in_background: true` (ou `Monitor`)?
3. Tipo `AgentInfo` e `AgentStatus` da API do mod (`claude-code.d.ts` do build 2.1.352, linhas 189-268 e 916-924).

Não houve medida ao vivo: o diário grava só o `status`, então despachar Haiku não mostraria os outros campos. Ler os outros campos exigiria escrever um mod, e isso está fora do escopo.

## Números

| Recorte | ids | com hand-back | ids com `waiting` depois do hand-back | `waiting` antes do hand-back | duração do `waiting` (s): mediana / máx | n |
|---|---|---|---|---|---|---|
| GM-27 | 132 | 132 | 10 (7,6%) | 0 | 493 / 55.325 | 12 |
| GM-31 | 100 | 100 | 10 (10,0%) | 0 | 401 / 1.380 | 13 |
| Todos os diários | 996 | 794 | 104 (13,1%) | 0 | 198 / 83.369 | 167 |

- O `waiting` aparece de 1 a 8 s depois do hand-back na maioria dos casos (GM-27: 10 de 13; GM-31: 10 de 13). Os demais aparecem horas depois, numa sessão que retomou a mesma lista.
- O que vem depois do `waiting` (todos os diários): `running` 99, `completed` 42, `killed` 10, `waiting` 16 (outra sessão), sem saída medida 10. A volta a `running` é o agente que acorda quando o trabalho em segundo plano termina.
- GM-27: 1 id fica em `running > waiting > waiting > waiting > waiting` e nunca sai. É o caso que prende o pouso (Causa A).
- Há 37 ids em `waiting` sem nenhum `custo.medicao`: 36 na GM-15 e 1 na GM-16. É provável que sejam diários de antes dessa medição; não dá para separar a causa.
- Papel de quem fica em `waiting`: revisor 77, implementador 63, spike 1, Sombra 0. A Sombra não usa Bash.
- **Transcripts:** 30 de 30 ids com `waiting` usaram `run_in_background`/`Monitor`. Entre os 274 que nunca ficaram em `waiting`, 97 usaram e 177 não usaram. Nenhum agente ficou em `waiting` sem ter trabalho em segundo plano.

## O que diz a API do mod (introspecção: prova que o campo existe, não o valor real)

- `AgentStatus`: "`waiting` is on background work it owns, on a plan's approval or, in a background subagent, on an Agent call alone". **Pedido de permissão não está na lista das causas de `waiting`.**
- `AgentInfo.taskStatus` (`'pending'|'running'|'completed'|'failed'|'killed'|'paused'`): "A subagent that ended its turn is `completed` here whatever still holds it". Este campo separa "entregou e espera" (`status: waiting` com `taskStatus: completed`) de "segura o turno" (`taskStatus: running`).
- O diário não guarda `taskStatus`. O `vivosDe` (`pouso.ts:81-93`) lê só `status`.

## Veredito

**CONFIRMADA:** um `waiting` depois do hand-back pode ser separado.

- Pelo diário, de forma medida: em 100% dos `waiting` de ids com hand-back, o `custo.medicao` veio antes (0 de 104 ids tiveram `waiting` antes do hand-back). O `waiting` vem do trabalho em segundo plano que o agente deixou rodando (30 de 30).
- Pela API, sem medição ao vivo: `taskStatus: 'completed'` marca o agente que terminou o turno.
- O `status` sozinho não separa nada.

## Saída recomendada para a T41

1. Primeira saída, a marca própria: no `vivosDe`, um `waiting` com `taskStatus === 'completed'` não conta. Antes de fixar isso em teste, confirmar ao vivo o valor real de `taskStatus` (1 mod de teste ou um caso no `gabarito.test.ts` com a forma documentada).
2. Plano B, pelo diário, medido aqui: um `id` em `waiting` com `custo.medicao subagent:<id>` gravado depois do último `running` dele não conta.
3. Nos dois casos, `running` continua contando. O agente que acorda depois do hand-back (99 transições `waiting > running`) volta a ser vivo.
4. `taskStatus` ausente ou ilegível conta como vivo, como hoje.

## O que esta medição não responde

- Qual o valor real de `taskStatus` ao vivo: só a documentação o mostra (I2).
- Se um subagente que **pede permissão** aparece como `waiting`, `running` ou outro estado: não há nenhum caso identificável nos diários, e a documentação não lista permissão como causa de `waiting`. Os vermelhos `permissao-waiting-conta` da T41 dependem disso.
- A causa dos 37 `waiting` sem `custo.medicao` (GM-15 e GM-16).
- Por quanto tempo o `waiting` dura quando o trabalho em segundo plano não termina: o máximo observado é de 23 h, entre sessões.
