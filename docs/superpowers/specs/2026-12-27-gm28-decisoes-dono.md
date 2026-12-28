# GM-28: decisões do dono

Fonte: página da versão mostrada na sessão do orquestrador em 2026-12-27, com o risco de cada item e quatro recomendações. Dono, literal: "sim, pode seguir com as quatro".

- **D-G59 (2026-12-27):** as duas entregas no mesmo clone (REQ-PAR-1) ficam para a 2.9.1.
- **D-G60 (2026-12-27):** o encerrar da entrega pelo orquestrador, por delegação, sai da 2.9.0 e volta na 2.10.0. As issues #99 e #191 seguem abertas. A 2.10.0 começa pela brecha achada no review do plano: a aprovação que o próprio orquestrador grava. Até lá, o orquestrador confere o diário, pergunta numa linha e roda com o sim.
- **D-G61 (2026-12-27):** o pouso da conversa sem loop entra na 2.9.0, desligado por padrão e condicionado à medição em sessão real.
- **D-G62 (2026-12-27):** fechar as PRs 19 e 20.

Nota do orquestrador sobre o alcance da D-G60: o "roda com o sim" vale para o orquestrador deste repositório, com a ordem do dono caso a caso. Não vira regra do produto: a skill publicada na 2.9.0 manda conferir o diário e pedir o `encerrar` numa linha, com o comando pronto, e a skill `encerrar` não muda. Ensinar o modelo a gravar o encerramento em toda instalação seria a delegação que esta decisão tirou da versão.

Os números D-G29 a D-G32 já pertencem a decisões de 2026-11-21 (GM-18); por isso estas começam em D-G59.
