# M8: as 3 quedas da suíte inteira, reproduzidas por atraso injetado

Pergunta: três testes caíram na suíte inteira e passaram isolados 3 de 3. Qual ponto de espera de cada um estoura, e qual atraso injetado nesse ponto o derruba em 3 de 3 sem carga? Alimenta a T11 da 2.9.1 (REQ-GAT-5: a prova é o atraso injetado; carga artificial só ajuda a achar a causa).

Estado deste documento: fechado com a FASE A (atraso injetado, sem carga artificial, outros agentes testando na máquina). A fase B (20 voltas de cada arquivo sob carga artificial) NÃO rodou, por decisão de 2026-12-29 (desvio da T0c): o atraso injetado já é a prova que o REQ-GAT-5 pede, e a fase B só diria com que frequência cada teste cai. Por isso "quedas em 20" fica sem número.

## Método

Cópias dos 3 arquivos de teste (e, no caso 3, de `lib/rapidos.mjs`) em pasta temporária fora do checkout; o resto aponta por link para o checkout. Nenhum arquivo do produto nem de teste foi alterado. 1 comando de teste por vez. Cada atraso entra em 1 ponto por vez:

- `ps`: script falso na frente do `PATH` que espera N s e segue ao `ps` real, na chamada de ordem K (ou em todas).
- `gh`: o `gh` falso da cena espera N s antes de responder.
- `git`: script falso na frente do `PATH`, só para o hook (não para a montagem da cena), que espera N s quando o subcomando é um dos pedidos e segue ao `git` real.
- arranque do filho (caso 3): o script que o teste gera espera N ms antes de chamar `rodarRapidos`.
- tratador de sinal (caso 3): a cópia de `rodarRapidos` espera N ms (espera síncrona) antes de matar o grupo.

Máquina durante a fase A: carga 8 a 12 (outros agentes em teste); `ps -A` real leva 20 ms; o arranque do filho do caso 3 leva 32 ms e a morte do grupo depois do sinal leva 2 ms (sonda de 5 voltas). O corte do produto é `PS_LIMITE_MS` = 1500 ms (`gates/src/vaga.ts`) para cada leitura de `ps`; `LIMITES_DA_PROVA` = gh 3000, git 1000, total 6000 ms (`gates/scripts/comando-dono.mjs`).

"Menor atraso" é o menor valor testado que derruba em 3 de 3 voltas; o valor logo abaixo passou 3 de 3 (ou 1 de 1 onde está dito). Como o atraso soma ao tempo real do comando, o limiar é o corte menos esse tempo (da ordem de 50 a 200 ms nesta máquina, e maior sob carga).

## Teste 1: `regente-ps-lento-renova` (`posse-ps-lento.test.mjs`, 3 casos com esse prefixo)

Pontos de espera: cada leitura de `ps` que o produto faz (`tabelaDeProcessos`, corte de 1500 ms; `renovarRegente` lê a tabela 1 vez no início e `identidade` lê outra para julgar a morte da regente; a falha de 1ª leitura repete 1 vez). A montagem do teste (`processoMorto`) espera por repetição até 15 s e não decide nada. O `ps` falso da cena já controla a ordem das chamadas; a leitura marcada `real` é a que o atraso derruba.

| Ponto (chamada K do `ps`, atraso 2 s) | Casos que caem |
|---|---|
| K = 1 (leitura do início) | o da morte (2º) e o da tabela de 1ª (3º) |
| K = 2 | o 1º e o 3º |
| K = 3 | o 1º e o 2º |
| todas as chamadas | os 3 |

Mensagens da asserção (as 3 aparecem conforme o ponto):
- 1º caso: `a 1ª leitura falhou 1 vez: repete, e a regente que fez /clear é renovada` (K = 2) e `a falha, a repetição e a leitura que julga a morte` (K = 3).
- 2º caso: `a 2ª leitura falhou 1 vez: repete e vê a regente antiga morta` (K = 1).
- 3º caso: `o início e a leitura que julga a morte, cada uma lida de 1ª` (K = 1 ou 2).

Menor atraso (todas as leituras, 3 voltas por valor): 1,2 s ⇒ 0 quedas em 3; 1,45 s ⇒ 3 de 3 voltas com queda (2 ou 3 dos casos); 1,5 s ⇒ os 3 casos caem em 3 de 3 voltas. Sem atraso: 3 casos passam. Causa: leitura única de `ps` acima de 1500 ms vira tabela nula; a reserva não muda e o teste conta uma leitura a menos ou a mais. Prazo de parede decide o resultado.

Quedas em 20 sob carga: não medido (a fase B não rodou).

## Teste 2: `encerrar-comum-o-primeiro-da-pr` (`encerrar-acerto.test.mjs`)

Pontos de espera (hook real `comando-dono.mjs`, prova da PR): `gh pr view` (3000 ms), `git cat-file` (1000 ms), `git merge-base` (1000 ms, 1 chamada neste cenário) e o orçamento total de 6000 ms, que já corre quando o hook lê a base da entrega (`git for-each-ref` e `git show`, sem prazo próprio) antes do `gh`. A montagem da cena usa git direto, sem prazo.

Mensagem da asserção (a de `passou`, que imprime a resposta do hook): `{"decision":"block","reason":"Comando /gabarito-mestre:encerrar recusado: pr_nao_conferido: o gh expirou em 3 s; nada foi gravado"}`; com o git: `... o git expirou em 1 s ...`; com o orçamento: `... o orçamento de tempo da prova (gh e git) acabou antes de conferir tudo ...`.

| Ponto | Atraso que derruba 3 de 3 | Valor logo abaixo (3 voltas) |
|---|---|---|
| `gh` | 3,0 s | 2,5 s ⇒ 0 de 3 (2,8 s ⇒ 0 de 1; 2,9 s ⇒ 1 de 1) |
| `git cat-file` | 1,0 s | 0,9 s nos dois subcomandos juntos ⇒ 0 de 3 |
| `git merge-base` | 1,0 s | 0,9 s (junto) ⇒ 0 de 3 |
| orçamento (`git for-each-ref`, que corre dentro dele) | 5,8 s | 5,6 s ⇒ 0 de 1; 7 s no `git show` da config também esgota |

`git rev-parse` do início não derruba (7 s, 0 de 1): corre antes do orçamento. Causa: 3 prazos de parede curtos e 1 orçamento somado que contam o tempo de um processo externo que pode demorar sob carga; a asserção é a de "passou", e cai com uma resposta de recusa por tempo, não por regra. Sem atraso: passa.

Quedas em 20 sob carga: não medido (a fase B não rodou).

## Teste 3: o dos sinais (`concluir-rapidos.test.mjs`, `rodarRapidos: SIGTERM e SIGINT ...`)

A linha 659 é a de abertura do caso, não de uma asserção: o relato da queda da integração não trouxe a mensagem. Pontos de espera do caso (cada um 1 vez por sinal): (a) `espera(arquivo do pid existe)`, 4000 ms: o filho precisa carregar o módulo, criar o shell e gravar o pid; (b) `Promise.race` de 8000 ms para o processo sair pelo sinal; (c) `espera(!vivo(shell))`, 4000 ms para o grupo sumir. O trecho final (`rodarRapidos` com `true` e `exit 2`, tetos de 5000 ms) não tem asserção sobre o resultado, só sobre ouvintes: não decide.

| Ponto | Mensagem da asserção | Menor atraso que derruba 3 de 3 | Valor abaixo (3 voltas) |
|---|---|---|---|
| (a) arranque do filho | `o comando começou` | 4000 ms | 3800 ms ⇒ 0 de 3 (3900 ms ⇒ 0 de 1) |
| (b) tratador de sinal lento | `o processo sai pelo sinal` | 8000 ms | 7800 ms ⇒ 0 de 3 |
| (c) grupo some depois do sinal | `o grupo do comando morreu (SIGTERM)` ou `(SIGINT)` | não injetável sem mudar o produto; medido 2 ms contra 4000 ms | |

Causa mais provável de uma queda na suíte inteira: (a), o arranque do filho (medido 32 ms sem carga; precisaria de 125 vezes isso). (b) e (c) pedem mais de 3000 vezes a medida. Medido depois, em 2026-12-29, no macOS: há um 4º ponto, no produto. Os ouvintes de SIGINT e SIGTERM só eram registrados depois do `spawn`; com o `process.on` atrasado em 100 ms, o grupo sobrevive em 3 de 3. Que essa seja a causa no CI Linux é suposto.

Quedas em 20 sob carga: não medido (a fase B não rodou).

## Achado fora dos 3 testes: `processoVivo` de `gate-restauro.test.mjs`

`gate-restauro.test.mjs:83` (a review da T1 citou a linha 82) abre um `sleep` e lê o início dele com 1 única leitura de `ps` (`lerProcesso`, corte de 1500 ms) e `assert.equal(l.estado, 'vivo')`. Atraso injetado na 1ª leitura de `ps`, caso `marca-de-gate-vivo-nao-se-toca`: 1,4 s ⇒ 0 de 3; 1,5 s ⇒ cai 3 de 3, com `actual: 'ilegivel'`, `expected: 'vivo'`. O arquivo chama `processoVivo()` em 20 pontos, todos com a mesma exposição. Está fora dos arquivos da T11 (`gate-restauro.test.mjs` não consta na lista dela): entrar na T11 pede emenda de escopo (acrescentar o arquivo ao escopo e repetir a leitura até 15 s, como o `processoMorto` do teste 1 já faz, ou usar `ps` de mentira).

## Critério de desistência

Fase A, por teste: os três têm atraso injetado que os derruba em 3 de 3 (teste 1: 1,5 s em `ps`; teste 2: 3,0 s em `gh`, 1,0 s em `git`, 5,8 s no orçamento; teste 3: 4000 ms no arranque, 8000 ms no sinal). Nenhum sai da T11 por desistência. O teste 3 e o defeito do produto são da T11; os testes 1 e 2 e o `processoVivo` de `gate-restauro.test.mjs` são da T16, criada na divisão da T11.

## Não medido

- Quedas em 20 sob carga e a mensagem de cada uma: a fase B não rodou.
- Teste 3, ponto (c): sem injeção possível sem mudar o produto.
- Linux: os testes leem `ps`, git e sinais; a macOS desta medição não prova o limiar no CI.

testes da T11: concluir-rapidos.test.mjs; e, na T16: posse-ps-lento.test.mjs, encerrar-acerto.test.mjs, gate-restauro.test.mjs
