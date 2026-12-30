# M9: hook que vence o `timeout` no `claude` real

Medição de 30/12/2026. Sem produto: nada do plugin real foi alterado, nenhum arquivo do repositório real foi tocado.

## Ambiente

- `claude` versão 2.1.358 (Claude Code), modelo haiku, `claude -p` com prompt de 1 linha.
- `--permission-mode bypassPermissions` (não pergunta), `--setting-sources project` (só a configuração da pasta de brinquedo, sem hooks do usuário), `--disable-slash-commands`, plugin de brinquedo por `--plugin-dir`.
- Pasta de brinquedo fora do repositório, sem git, com 1 arquivo. Cada chamada pede à ferramenta Bash: `touch <arquivo-prova>`.
- Carga da máquina (uptime) no início: 7,75 / 8,12 / 12,27.

## Hook de brinquedo (PreToolUse, matcher Bash)

```json
{"hooks":{"PreToolUse":[{"matcher":"Bash","hooks":[{"type":"command","command":"bash ${CLAUDE_PLUGIN_ROOT}/hooks/slow.sh","timeout":2}]}]}}
```

`slow.sh`: grava `start <epoch>` no log, dorme 8 s, grava `end <epoch>` e sai com 0.

## Pergunta 1: hook que dorme mais que o `timeout`, a chamada roda ou é barrada?

5 chamadas, `timeout` declarado 2 s, hook dormindo 8 s:

| chamada | rc do claude | duração total | arquivo-prova | log do hook |
|---|---|---|---|---|
| 1 | 0 | 5 s | criado | só `start` |
| 2 | 0 | 5 s | criado | só `start` |
| 3 | 0 | 5 s | criado | só `start` |
| 4 | 0 | 5 s | criado | só `start` |
| 5 | 0 | 5 s | criado | só `start` |

- Em nenhuma das 5 o hook chegou ao `end`: foi morto no prazo. Uma sexta chamada com o hook gravando um sinal a cada 0,5 s parou no 4º sinal (cerca de 2 s) e o arquivo-prova foi criado.
- Depois das chamadas não ficou processo `sleep` nem `slow.sh` vivo.
- Resultado: 5 de 5, a ferramenta rodou. Hook vencido não barra a chamada.

Controle: o mesmo plugin com um hook que termina antes do prazo negando (`exit 2`, mensagem no stderr). 5 chamadas, rc 0, duração de 5 s cada, hook executado em todas, arquivo-prova criado em 0 de 5. O hook que nega no prazo barra; o que vence o prazo não barra.

## Pergunta 2: guarda real, comando de 600 KB, carga acima de 15

Não respondida. Causa: o modelo não emite um comando de 600 KB.

- Pedido de 300 mil caracteres: o modelo recusou e não chamou a ferramenta.
- Pedido de 20 mil caracteres: o hook de brinquedo (que só mede o tamanho da entrada) recebeu 7540 bytes, e o modelo disse ter escrito 6801 caracteres.
- Quem fixa o tamanho da entrada do hook é o texto que o modelo escreve na chamada; vários prompts em sequência não somam um único comando. O tamanho de 600 KB é de 80 vezes o maior que apareceu.
- As 200 chamadas não foram feitas. Paradas da guarda com 600 KB pelo `claude` real: não medidas. Não vale ler isto como "0 paradas".
- O que existe sobre o tamanho de 600 KB vem de pai que escreve na entrada (`spawnSync`, não o `claude`): 3 em 120 na GM-37 e 2 em 200 em 30/12, com carga de 23 a 29. Com 200 chamadas, uma taxa de 2,5 % daria 0 parada em menos de 1 % das vezes; taxa abaixo de 1 % não se vê com 200.
- A leitura nova da guarda (REQ-GRD-7) vale nos dois resultados desta medição.

## Não medido

- Taxa de parada da guarda no `claude` real com entrada grande.
- Outras versões do `claude`; outros modos de permissão; hooks de outros eventos além do PreToolUse.

hook vencido: a chamada passa
