# M5: worktrees de mesmo nome em duas entregas (28/12/2026)

Pergunta: com `.harness/worktrees/A-1/T1` e `.harness/worktrees/B-2/T1` no mesmo clone, o git separa as duas, a guarda acha as duas, e integrar num checkout secundário deixa o principal intacto?

Método: 10 repositórios temporários, cada um com a entrega A no checkout principal e a B num checkout secundário (`git worktree add`), 1 worktree de task `T1` por entrega. Em cada um: commit na T1 da B, `merge --ff-only` no checkout da B e commit de plano lá.

| Medida | Resultado |
|---|---|
| Nomes em `.git/worktrees` | o 1º é `T1`; o 2º vira `T11` (o git acrescenta um número) |
| Ponteiro `gitdir` de cada um | certo: aponta a pasta da própria entrega |
| Principal igual depois (HEAD, `status`, arquivo e índice em bytes) e commits só na branch da B | 10 de 10 |
| Guarda (`raizesDeAnel` do `dist`, 1 repositório) | acha as 2 worktrees pelo `gitdir` (`todas`); a lista de isentas sai vazia, porque hoje só vale filho direto de `.harness/worktrees` |

**Veredito: CONFIRMADA.** O caminho `<entrega>/<task>` serve e o critério de desistência não foi atingido (0 falha em 10; a guarda acha as duas).

O que isso pede do plano:
- A isenção da guarda precisa aceitar um nível a mais (já é a T2 do rascunho). Sem ela, a worktree nova fica dentro do anel do principal.
- O nome em `.git/worktrees` não identifica a task: a `T1` da segunda entrega vira `T11`, igual ao nome de uma task T11. Todo leitor usa o ponteiro `gitdir`, nunca o nome. Na busca feita em `src`, `scripts`, `lib` e `hooks`, só a guarda lê essa pasta, e já usa o ponteiro.

Limite: medido com git local no macOS; Linux e `gate`/`integrar` reais não foram rodados.
