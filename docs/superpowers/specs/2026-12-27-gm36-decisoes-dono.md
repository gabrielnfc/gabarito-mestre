# GM-36: decisões do dono

Fonte: página da versão mostrada na sessão do orquestrador em 2026-12-27, com o risco de cada item. Pergunta: "Você aprova a versão 2.8.5 com 'sim' nas três, ou quer mudar alguma?" Dono, literal: "Sim".

- **D-G26 (2026-12-27):** retirar a regra que calaria o pedido do `/loop` antes da 1ª task (REQ-REL-1). O pedido continua aparecendo.
- **D-G27 (2026-12-27):** o `responder` grava na entrega em que a pergunta está, mesmo fora da branch, se só 1 a tiver e ela estiver aberta. Risco dito: resposta na entrega errada, que não se desfaz.
- **D-G28 (2026-12-27):** com a base reescrita depois do release, o `encerrar` aceita a prova pelo conteúdo de 1 arquivo que seja só da entrega. Risco dito: entrega publicada pela metade pode passar.
