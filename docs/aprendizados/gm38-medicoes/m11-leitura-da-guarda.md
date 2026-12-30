# Leitura da entrada pela guarda: medição (GM-38, T5, REQ-GRD-7)

VEREDITO: **a leitura por eventos não ficou presa nem negou entrada entregue em 400 de 400 rodadas com carga, no `dist/guarda.js` real.** A leitura antiga, com o `dist` da 2.9.1, também não ficou presa nas 200 rodadas desta medição: o defeito só apareceu no protótipo, 2 vezes em 200.

Medido em 30/12/2026, macOS, 16 núcleos, Node v24.14.1. Nada foi medido em Linux.

## Método

- A guarda roda como processo filho, com entrada `PreToolUse` de `Bash` pedida por subagent. O comando lê um banco de produção de mentira, então a decisão pelo conteúdo é `deny` com motivo próprio, diferente do motivo do estouro.
- Classes: DECIDE (o `deny` do conteúdo), ESTOURO (o `deny` por entrada que parou de chegar), PRESO (cortado pelo pai).
- Carga: 30 processos próprios de CPU por até 115 s, parados pelo pid. As rodadas só começam com a carga de 1 min acima de 15. Outros agentes usavam a máquina.
- "Estouro": 2 s sem dado novo, confirmados depois de uma volta do laço de eventos, com o que foi lido sem ser JSON completo.

## 1. Com carga, `dist` real, entrada de 1,2 MB (comando de 600 mil caracteres)

Cada linha tem 200 rodadas; o pai corta em 20 s.

| Guarda | Pai | Carga | Decide | Presas | Negadas por estouro | Mediana | p99 | Máximo |
|---|---|---|---|---|---|---|---|---|
| 2.9.2 (eventos) | `spawnSync` | 17,3 a 41,4 | 200 | 0 | 0 | 365 ms | 654 ms | 761 ms |
| 2.9.2 (eventos) | assíncrono | 37,8 a 57,2 | 200 | 0 | 0 | 540 ms | 1.020 ms | 1.116 ms |
| 2.9.1 (`readFileSync(0)`) | `spawnSync` | 47,6 a 56,9 | 200 | 0 | não existe | 449 ms | 791 ms | 824 ms |

As três linhas têm cargas diferentes, então os tempos não comparam as versões.

## 2. Processo parado com a entrada já entregue e fechada, `dist` real

O pai espera a guarda armar o prazo, manda `SIGSTOP`, escreve e fecha a entrada, espera e manda `SIGCONT`. 10 rodadas por parada.

| Parada | Decide | Estouro |
|---|---|---|
| 0,5 s | 10 | 0 |
| 1,5 s | 10 | 0 |
| 2,3 s | 10 | 0 |
| 3 s | 10 | 0 |
| 6 s | 10 | 0 |

## 3. O pai nunca fecha a entrada, `dist` real

5 rodadas de cada.

| O que chegou | Resultado | Mediana | Máximo |
|---|---|---|---|
| Entrada inteira | 5 decidem pelo conteúdo | 2.088 ms | 2.091 ms |
| Metade | 5 estouros | 2.044 ms | 2.047 ms |
| Nada | 5 estouros | 2.055 ms | 2.056 ms |

Com `readFileSync(0)`, o processo não volta nessas três cenas: os testes `cena-3`, `cena-4` e `cena-5` de `guarda-leitura.test.mjs`, rodados com o `dist` da 2.9.1, foram cortados em 15 s.

## 4. Protótipo, antes da mudança

Leitores mínimos, sem o resto da guarda; comando de 600 mil caracteres, carga 23 a 29, 200 rodadas por linha.

| Leitura | Pai | Decide | Presas em 20 s | Mediana | p99 | Máximo |
|---|---|---|---|---|---|---|
| eventos | `spawnSync` | 200 | 0 | 35 ms | 58 ms | 70 ms |
| eventos | assíncrono | 200 | 0 | 39 ms | 64 ms | 64 ms |
| `readFileSync(0)` | `spawnSync` | 198 | 2 | 45 ms | 20.005 ms | 20.008 ms |
| `readFileSync(0)` | assíncrono | 200 | 0 | 50 ms | 111 ms | 139 ms |

As cenas 2 e 3 no protótipo deram o mesmo resultado: 50 de 50 decididas com o processo parado, e 5 de 5 em cada caso sem fechar, entre 2.032 e 2.094 ms.

## O que esta medição não prova

- Que a leitura antiga prende no `dist` real sob carga: 0 em 200 aqui. A prova que não depende de sorte é a da entrada que nunca fecha.
- O caso em que é o pai que fica 2 s sem CPU no meio da escrita: a guarda vê a entrada parada e dá o estouro. Não apareceu nas 400 rodadas.
- O que o `claude` faz quando o hook vence o prazo dele: é a medição M9 (T0a).
- Os outros scripts que leem a entrada com `readFileSync(0)`: ficaram fora desta task.
