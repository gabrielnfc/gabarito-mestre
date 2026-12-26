# Relógio da 2.8.3 numa sessão real (GM-35, 2026-12-26)

Claude Code 2.1.358, macOS, Haiku, plugin 2.8.3 instalado, repositório descartável com onboarding e entrega de 2 tasks, 1 sessão interativa em terminal próprio, sem `/loop`. Horas em UTC; prova: diário, fichas em `.harness/contexto/relogio/` e tela. N = 1 sessão.

| Item | Esperado | Medido |
|---|---|---|
| Sem dona (nenhuma task iniciada), 1 min 26 s | cala | 0 turnos, 0 fichas |
| Ação pronta, sessão ociosa desde 12:37:01 | 1 turno | 1 turno às 12:37:21 (`GM-10.acao.2.1`), sinal `armado` |
| Mais 11 min 40 s sem mudança de estado | 0 turnos | 0 |
| Turno em curso por 2 min 24 s (12:49:18 a 12:51:43) | não abre por cima | 0 turnos (sem mudança de estado antes do turno: prova fraca) |
| O Stop pede o `/loop`? | não | não, nas 5 vezes lidas; antes da 1ª task o painel pede |
| Estado novo com rascunho digitado e não enviado | 1 turno, rascunho intacto | 1 turno às 12:54:22; o Enter depois enviou os 27 caracteres do rascunho |
| `/clear` às 12:55:47 e estado novo | a sessão nova segue dona | 1 turno às 12:56:22 na sessão nova; ela seguiu o `proxima` e despachou o revisor da T1 sozinha |

## Defeito achado
O turno do relógio grava `dono.prompt` na sessão, como se o dono tivesse digitado (3 de 3, mesmo sha256, 179 caracteres). O hook `prompt-dono.sh` filtra os prompts do pouso e o `/loop`, e não o prefixo `gabarito (relógio):` (`gates/src/guarda.ts`, `registrarMarcaDoDono`; o texto nasce em `mod/gabarito.mjs:183`). Pelo código, `conversaDoDono` passa a valer nesse turno e a guarda deixa `AskUserQuestion` sem motivo (REQ-REG-5); esse efeito foi lido, não medido.

## Não medido
Janela de Desktop ou VS Code, vaga em `--bg`, pouso real em 50 %, falha de API, mais de uma sessão no checkout.
