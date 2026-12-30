# Corrida na marca de gate morto: medição (GM-37, T0)

VEREDITO: **CONFIRMADA**. Com a pausa entre conferir a impressão e apagar, 10 de 10 voltas têm 2 gates medindo juntos. Com a mesma pausa em 7 outros pontos, 0 de 10 em cada um.

A mesma janela tem um segundo sintoma, mais frequente aqui: um dos gates cai com `ENOENT` (13 de 150 voltas no código intacto, sem pausa).

## Método

- Máquina: macOS, 16 núcleos, Node v24.14.1. A CI que falhou é Ubuntu; nada foi rodado em Linux.
- Cópias de `gates/{dist,lib,scripts}` numa pasta temporária, fora do repositório:
  - `r0`: código intacto (`restauro.mjs` conferido com `cmp`).
  - `r`: com pausas, traço e as 2 formas de correção.
- `filho.mjs` segue o filho do teste da linha 1009: `prepararRecurso`, `abrirMarca`, mede, `retirarMarca`. São processos reais.
- "Juntos" = os 2 com `mediu` e intervalos `ini`-`fim` sobrepostos.
- `HOME` e `GABARITO_ESTADO_DIR` apontavam para pastas da cópia.

## 1 e 2. Reprodução e controle (código de hoje)

B para 1.200 ms no ponto; A começa 500 ms depois.

| Ponto da pausa em B | 2 medem juntos |
|---|---|
| **entre conferir a impressão e o `unlinkSync`** | **10 de 10** |
| antes de ler a marca | 0 de 10 |
| depois de julgar o dono morto, antes do restauro | 0 de 10 |
| depois do restauro, antes de conferir a impressão | 0 de 10 |
| dentro de `impressao`, entre `lstat` e a leitura | 0 de 10 |
| depois do `unlinkSync` | 0 de 10 |
| antes de criar a marca | 0 de 10 |
| já medindo | 0 de 10 |

Sem pausa, 2 processos simultâneos no código intacto (`r0`):

| Condição | Juntos | Um caiu com `ENOENT` |
|---|---|---|
| 50 voltas, 5 em paralelo, mede 1.500 ms (como o teste) | 0 de 50 | 3 |
| 50 voltas, 1 por vez, mede 300 ms | 0 de 50 | 10 |
| 50 voltas, 25 em paralelo, mede 400 ms | 0 de 50 | 0 |

A versão com traço grava em disco dentro da janela e a alarga: 19 `ENOENT` em 50, também 0 juntos. Esse número não vale como taxa natural.

Com 500 ms de pausa nos 2 processos antes do `unlinkSync` (código intacto): 4 de 10 juntos, com inícios a 1, 2, 3 e 3 ms um do outro, e 6 de 10 com `ENOENT`. Os 4 têm a mesma assinatura da CI (3 ms, marca final alheia).

## Intercalação

1. A e B leem a marca morta, julgam o dono morto e restauram.
2. A confere a impressão: igual. B confere a impressão: igual.
3. A apaga a marca morta, cria a dele e mede.
4. B executa o `unlinkSync(arq)` já decidido. O caminho agora é a marca **viva de A**, e ela some.
5. B cria a dele e mede. A lê no disco a marca de B: é o log da CI.

Variante do `ENOENT`: B apaga entre o `unlinkSync` e a criação de A. O arquivo não existe, `retirarMarca` lança e o gate B cai com erro de disco em vez de `recurso_em_uso`. O teste atual também fica vermelho nesse caso.

## Outra intercalação que dê o mesmo log

Busca exaustiva num modelo escrito à mão (`modelo.mjs`, 1 passo por chamada de sistema):

| Modelo | Estados | Com 2 medindo |
|---|---|---|
| código de hoje, 2 processos | 494 | 2 (e 19 com `ENOENT`) |
| conferir e apagar num passo só, 2 processos | 344 | 0 |
| idem, 3 processos e 1 queda | 149.958 | 0 |
| idem, 2 processos, com o `ps` dando um vivo como morto | 462 | 10 |

- No modelo, com o `ps` correto, o intervalo é a única origem.
- **Outra causa possível:** `donoDaMarca` julgar morto um gate vivo, por exemplo se o `lstart` do `ps` variar entre leituras. Daria as mesmas marcas.
- Os 3 ms da CI pesam contra ela: B teria de rodar `ps` e restauro inteiros depois de A criar a marca. Aqui, de ler a marca até medir foram 71 a 81 ms (10 voltas); de conferir até medir, cerca de 1 ms.
- Isso é inferência: não medi o `ps` no Ubuntu nem se o `lstart` varia lá.

## 3. Forma da correção (protótipo)

**R, renomear antes de decidir:** renomeia para um nome próprio, confere e, se era de outro, devolve com `linkSync`.

**G, trava por geração:** antes de conferir, cria com `criarExclusivo` o arquivo `<marca>.trava.<sha da impressão lida>.<n>` com `{pid, inicio}`. Só o dono da maior geração confere e apaga. Dono vivo: `recurso_em_uso` com o pid dele. Dono morto: cria a geração `n+1`. As travas saem depois da marca.

| Cenário | R | G |
|---|---|---|
| mesma pausa, 2 processos | 0 de 10 falham | 0 de 10 falham |
| 50 voltas alinhadas, sem pausa | 0 juntos, 0 `ENOENT` | 0 juntos, 0 `ENOENT` |
| 3 processos, B parado no meio da retirada, C chega | **10 de 10 falham** | 0 de 10 falham |
| modelo, 3 processos sem queda | 990 estados com 2 medindo | 0 em 212.813 |
| modelo, 3 processos com 1 queda | não rodado | 0 em 940.622 |

R falha porque, entre renomear e devolver, a marca viva de A não está no disco: C vê "ausente" e mede.

Morte de B (`SIGKILL`) em cada passo; A chega depois:

| Forma | Passo da morte | Resultado |
|---|---|---|
| hoje | antes de apagar; depois de apagar | A mede sozinho (3 de 3 em cada); nada sobra |
| R | antes de renomear; depois de apagar | A mede sozinho (3 de 3 em cada); nada sobra |
| R | depois de renomear a marca morta | A mede sozinho (3 de 3); sobra 1 `.tomada` |
| R | depois de renomear a marca **viva** de A | C mede junto com A: **10 de 10 falham** |
| G | antes da trava; com a trava; antes de apagar | A mede sozinho (3 de 3 em cada); nada sobra |
| G | depois de apagar, antes de limpar a trava | A mede sozinho (3 de 3); sobra 1 arquivo de trava |
| G | com a trava, e A e C chegam juntos | 1 mede e 1 recusa (10 de 10); nada sobra |

## Recomendação: G

- Usa o que já existe: `criarExclusivo`, `donoDaMarca` e a ideia de gerações da reserva em `vaga.ts`.
- `retirarMarca` precisa receber `eu` e ganha um 3º retorno (em uso por pid X). Os chamadores hoje tratam só `true`/`false`: `gate-task.mjs`, `loop-mutacoes.mjs` e `loop-recurso.mjs`.
- A sobra de trava após uma queda é inerte, porque a impressão inclui pid, início e hora, e não se repete. O plano decide se alguém a varre.
- O nome da trava não termina em `.json`, então a varredura de `relogio.mjs:161` não a confunde com marca.
- `trocarMarca` tem a mesma forma (confere, depois troca), mas age sobre a própria marca viva. Com G ninguém tira marca viva, salvo erro do `ps`. Não a medi à parte.

## Teste que prende a correção

Não exige gancho no produto. O filho roda com `node --import pre.mjs`, que troca `fs.unlinkSync` por uma versão que espera antes do 1º `unlinkSync` da marca e chama `syncBuiltinESMExports()`.

| Teste | Código de hoje | Com G |
|---|---|---|
| B espera 1.200 ms; A começa em 500 ms | vermelho 10 de 10 (2 medem) | verde 10 de 10 |
| A e B esperam 500 ms, simultâneos | vermelho 10 de 10 (4 juntos, 6 `ENOENT`) | verde 10 de 10 |

- Asserção: exatamente 1 `mediu`, 1 `recurso_em_uso`, e a marca lida no fim da medição é de quem mediu.
- Falta um 3º teste, com 3 processos: os 2 acima não reprovam a forma R, que espera em `renameSync`, não em `unlinkSync`. O cenário `t3-rename` serve de base, com a pausa em `renameSync`; esse teste não foi escrito.

## O que a medição não responde

- A taxa natural na CI (Ubuntu) e se o `lstart` varia lá.
- O restauro do gate lento rodando enquanto o outro já mede. O código declara isso como "sem trava" (REQ-PAR-2), e G só protege a retirada da marca.
- A suíte existente com G aplicado: não foi rodada.

## O que ficou

As cópias, os scripts e as voltas (16 MB) ficaram fora do repositório, numa pasta temporária, e não foram publicados. O conserto e os testes que nasceram desta medição estão em `gates/lib/restauro.mjs` e `gates/test/restauro-marca-atomica.test.mjs`.
