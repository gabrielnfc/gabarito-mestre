# Gates executáveis

> **Regra que virou gate para de ser prosa.** Cada gate aqui existe para que a regra
> correspondente não precise ser lida por ninguém — a máquina lembra.
> Esta é a I12 aplicada ao próprio harness.

Código em `tools/gabarito-gates/` (instalado pelo plugin; os imports abaixo são relativos a partir de `src/` — ajuste a profundidade, ou copie os dois `.ts` para o seu `src/`). **Zero dependências** — só builtins do Node ≥ 22.18 (ver "Requisitos" no fim).
Rode `npm test` lá: a contagem é medida a cada versão (1.1.0: 268 testes), incluindo os que reproduzem os incidentes originais.

| Gate | Regra | Forma | O que ele torna impossível |
|---|---|---|---|
| **G3** mutação em massa | R2 | extension de ORM + regra de lint | apagar tabela por filtro que virou `{}` |
| **R3** trava de produção | R3 | guard nos entrypoints de teste | suíte apontando para produção de terceiro |
| **G7** trava de boot | R16 | guard no boot dos dois processos | subir com o marcador de outro ambiente |
| **G8** guarda de migrations | R2 | script de CI | migration destrutiva entrar sem plano de volta |
| **ordem de subida** | §10 | teste sobre o pipeline | subir produtor antes do consumidor |
| **ratchet** | R4 | baseline commitado | cobertura "melhorar" porque o denominador encolheu |
| **doctor** | §0.2 | varredura + veredito | o `AGENTS.md` declarar um nível que os gates não sustentam |

---

## Instalação

### 1. G3 — guarda de mutação em massa

```ts
// onde o client de banco nasce — UM lugar, nunca por chamada
import { massMutationGuard } from '../tools/gabarito-gates/src/mass-mutation-guard.ts';
export const db = new PrismaClient().$extends(massMutationGuard());
```

Ligue também a barreira estática (as duas são independentes de propósito — a estática
não enxerga valor vindo de variável; a de runtime só age depois que o código rodou):

```js
// eslint.config.js
import noUnfilteredMassMutation from './tools/gabarito-gates/eslint/no-unfiltered-mass-mutation.js';
export default [
  {
    plugins: { harness: { rules: { 'no-unfiltered-mass-mutation': noUnfilteredMassMutation } } },
    rules: { 'harness/no-unfiltered-mass-mutation': 'error' },
  },
];
```

Escape hatch, quando a mutação sem filtro é mesmo intencional:

```ts
await db.log.deleteMany(allowFullScan('expurgo mensal de logs (RFC-42)', {}));
```

O motivo é obrigatório e não pode ser vazio — escape hatch silencioso vira o caminho
padrão em duas semanas. Cada uso emite aviso.

### 2. R3 — trava de produção

Nos **dois** entrypoints do runner de testes (setup de env e setup global — meia trava
é a que não protege o caminho que ninguém lembrou):

```ts
import { assertNotProduction } from '../tools/gabarito-gates/src/production-host-guard.ts';
assertNotProduction(process.env.API_BASE_URL, process.env.API_PROD_BASE_URL, 'o ERP');
```

Compara **host**, não URL. Não imprime nenhum dos lados. URL de destino inválida
**reprova**: sem host resolvível não existe prova de que não é produção.

### 3. G7 — trava de boot

Nos dois processos (API e worker):

```ts
import { assertBootEnvironment, hostOf } from '../tools/gabarito-gates/src/production-host-guard.ts';
assertBootEnvironment(
  hostOf(process.env.ERP_BASE_URL),   // host EFETIVO — o discriminador
  ['sandbox', 'localhost', '127.0.0.1'],
  'TF-',                              // marcador que produção deve usar
  prefixoResolvido(),                 // o que este processo resolveu
);
```

O discriminador é o **host**, nunca o `APP_ENV`: resolver o esperado a partir do
`APP_ENV` é circular, porque o `APP_ENV` é exatamente o que o copy-paste de comando de
deploy leva errado junto.

### 4. G8 — guarda de migrations

```yaml
- name: guarda de migrations
  run: node tools/gabarito-gates/scripts/migrations-guard.mjs --base origin/${{ github.base_ref }} --dir prisma/migrations
- name: comentário na PR
  run: node tools/gabarito-gates/scripts/migrations-guard.mjs --base origin/${{ github.base_ref }} --dir prisma/migrations --comment > body.md
```

**Antes de ligar, calibre.** Rode contra todo o histórico e conte falsos positivos —
guarda que grita sempre é guarda desligada. Depois fixe `MIGRATION_GUARD_CUTOFF` na
data em que ela entrou; o teste pina a constante, então mudá-la fica visível na PR.

### 5. Ordem de subida

`harness.config.json` na raiz:

```json
{
  "deployOrder": [
    {
      "label": "staging",
      "file": ".github/workflows/deploy-staging.yml",
      "deploy": ["SVC_WORKER", "SVC_API"],
      "rollback": ["SVC_API", "SVC_WORKER"],
      "rollbackSection": "rollback"
    }
  ]
}
```

```yaml
- run: node tools/gabarito-gates/scripts/deploy-order-check.mjs
```

Ele lê a **ordem real das ocorrências**. Um teste que confere se o comentário existe
passa verde com o laço invertido logo abaixo — isso é teatro documentado, e a suíte
deste gate tem um caso que prova a diferença.

### 6. Ratchet de qualidade

Configure em `harness.config.json` os caminhos dos relatórios que você já gera:

```json
{ "quality": {
    "baselineFile": ".quality/baseline.json",
    "coverage": { "api": "apps/api/coverage/coverage-summary.json" },
    "duplication": { "report": ".quality/jscpd.json", "ceiling": 2 },
    "violations": { "report": ".quality/eslint.json" } } }
```

```bash
node .../quality-ratchet.mjs --bootstrap   # cria o baseline; COMMITE
node .../quality-ratchet.mjs               # avalia (rode DEPOIS dos testes)
node .../quality-ratchet.mjs --accept      # sobe o baseline — ato deliberado (R4)
```

**A generalização que importa: o denominador.** A forma clássica de um ratchet de
cobertura mentir é o universo medido encolher — um arquivo sai da conta e a porcentagem
sobe sem ninguém ter escrito um teste. A defesa original era exigir que cada runner
declarasse seu universo explicitamente, o que é específico de cada ferramenta. A defesa
portátil, implementada aqui: **a contagem de arquivos vive no baseline, e cair reprova**,
seja qual for o runner.

Três regras que não têm aceite: teto de duplicação é teto · `errors` de lint reprova
sempre, inclusive com `--accept` · relatório ausente é falha, nunca aprovação por omissão.
E `--accept` é **recusado** enquanto houver erro de lint — run vermelho nunca grava baseline.

### 7. doctor

```yaml
- run: node tools/gabarito-gates/scripts/harness-doctor.mjs
```

Varre o repo, calcula o nível de adoção real, lê o declarado no `AGENTS.md §0.2` e
**reprova quando o declarado é maior**. Rode com `--explain` para receber o conserto de
cada item faltante, `--json` para máquina.

A varredura enxerga o que o **git** enxerga (`git ls-files` + arquivos novos não ignorados): arquivo
ignorado não é evidência. Fora de repo git ela cai para o disco. G8 só aceita **código** como evidência
— um `.md` que cita a guarda não a instala.

**Camada de guarda.** O doctor reporta qual camada da guarda está de pé: `ativa` (há um evento
`guarda.heartbeat` válido, de até 7 dias, em `.harness/entregas/<id>/events.*.jsonl`; o ts precisa ser
ISO e não pode estar no futuro) · `configurada` (`guarda.ambientes` declarados) · `permissions.deny`
(só a 2ª camada do instalador) · `nenhuma`. Mostra a `fonte` da config (`origin` = `origin/HEAD`, a que
vale; `local` = sem remoto) e se a árvore **diverge** do origin, e lista os ambientes declarados. Sem
`guarda.ambientes` é só aviso: os anéis de segredo e integridade agem, nada é negado por ambiente.
Avisos não entram no nível.

**Perfil `repo-sem-app`** (`"perfil": "repo-sem-app"` no `harness.config.json`, valor exato): repo sem
aplicação nem banco. Só `G3-mass-mutation`, `G3-strict-undefined` e `teardown-por-id` viram `n/a`
(contam como cumpridas e aparecem como `n/a`, nunca como `ok`). R3, segredo e os atestados continuam
valendo — o perfil não rebaixa segurança além disso.

**Chaves removidas.** `migrationsDir`, `versionamento.modelo`, `versionamento.commit`,
`orquestracao.sempreSubagente`, `orquestracao.paralelismo.modo` e o atestado `squash-titulo-pr` não são
lidos por nenhum gate; se estiverem no seu repo o doctor avisa (`chaves-mortas`). O
`onboarding-config.mjs` as descarta do patch e diz quais.

**2ª camada, `--guarda`.** `instalar.sh --guarda` une ao `permissions.deny` de `.claude/settings.json`
`Read(.env*)`, `Read(!.env.example)`, `Edit(.env*)`, `Read(**/*.pem)`, `Edit(**/*.pem)`,
`Read(**/*.key)`, `Edit(**/*.key)` — nunca `Write(…)`, nunca `./`. Nunca substitui o que você já tem;
em dúvida (JSON inválido ou com comentário, symlink, sem permissão de escrita, formato inesperado, sem
`node`) não escreve e imprime a linha para você colar.

O instalador copia `tools/gabarito-gates/` **sem** `test/`, `README.md` nem `.hashes-anteriores` — a
suíte vive no repo do plugin. Não há mais `--gates-substituir` nem manifesto: o que já existe e difere
vira `<arquivo>.novo` com `--atualizar`, e você aplica à mão.

O que nenhuma varredura prova — proteção de branch, backup testado, checks obrigatórios
no ruleset — vive em `.harness/attest.json`:

```json
{
  "branch-protegida": { "confirmado": true, "por": "gabriel", "em": "2026-09-05" },
  "backup-verificado": { "confirmado": true, "por": "gabriel", "em": "2026-09-05" }
}
```

Atestado vence em **180 dias** — depois disso vira "não sei", que é "não". Atestado é
**(c)**, não (a); mas datado e nominal vale muito mais que presumido.

### 8. Checagem rápida antes do review (`gates.rapidos`)

```json
{ "gates": { "rapidos": [{ "nome": "lint", "cmd": "npm run lint" }, { "nome": "tipos", "cmd": "npx tsc --noEmit" }] } }
```

O `concluir` do loop roda cada comando de `gates.rapidos` na worktree da task, em série e com o TMPDIR dela, **antes** de gravar a task como concluída. A lista é lida do commit base (a mesma fonte de `gates.suites`), nunca da árvore de trabalho. Sem a chave (ou com a lista vazia) o `concluir` é o de sempre e não diz nada. Com a chave:

- O que se confere é o commit que o revisor recebe: o HEAD da worktree tem de ser o commit da branch (senão `head_fora_da_branch`) e nenhum arquivo **rastreado** pode estar modificado sem commit (senão `arvore_suja`), antes de rodar qualquer comando. Arquivo não rastreado (também dentro de submódulo) não recusa. Antes de rodar, as recusas do próprio `concluir` (transição inválida, `sha_igual`) valem primeiro: a checagem não roda à toa.
- Comando que sai diferente de 0 ⇒ recusa `rapido_vermelho` com o nome e as últimas 40 linhas da saída (stdout e stderr juntos), no máximo 4 KB do fim.
- Depois dos comandos a conferência se repete: comando que muda arquivo rastreado (`eslint --fix`, `prettier --write`) ou mexe no HEAD ou na branch ⇒ recusa `rapido_mudou_arvore` ("a checagem mudou arquivo: faça o commit e repita"). O sha gravado é o que foi conferido.
- Comando que passa de 60 s, ou a soma que passa de 90 s ⇒ recusa `rapido_lento`, sempre, sem esperar a saída fechar. O comando recebe SIGKILL com o grupo de processos dele. **Limite**: quem sai do grupo (`setsid`, daemon) não é alcançado e pode continuar vivo; a mensagem não afirma o contrário. SIGINT e SIGTERM no `concluir` também matam o grupo.
- Lista que não é lista, item sem `cmd` ou item com `cwd` (só `nome` e `cmd` valem; a checagem roda na raiz da worktree) ⇒ recusa `rapidos_invalidos`. Config do commit base com JSON quebrado ou que o git não leu ⇒ recusa `config_ilegivel` ou `git_indisponivel`; arquivo ausente no commit é sem checagem.

Toda recusa vem antes de gravar: o diário fica igual em bytes e a rodada não conta. Vale também na reentrega (`concluir --motivo`). Não há flag para pular. O que não entra nesta versão: mutações prescritas no `concluir` e o review só do delta.

---

## O que cada gate apagou de prosa

Esta é a métrica que importa: gate implementado **remove** linhas do documento.

| Antes (prosa que alguém precisava lembrar) | Agora |
|---|---|
| "teardown só com filtro que restrinja ao que a própria suíte criou, e com `if (!id) return`" | G3 lança; o lint aponta antes |
| "nunca imprima o host ao comparar credenciais" | a trava não tem `console.log` — é impossível vazar por ela |
| "migration destrutiva exige plano de volta, e arquivo vazio não é plano" | G8 reprova, com a razão na mensagem |
| "a ordem é consumidor → produtor, e o motivo fica escrito no YAML" | o teste falha se inverter |
| "nunca declare um nível que os gates não sustentam" | o doctor reprova |

---

## Mutações prescritas

Cada suíte declara, no cabeçalho, as mutações que o revisor deve executar. **Toda uma
delas tem que derrubar a suíte** — a que não derrubar é um achado, não um alívio.

Execução de 05/09/2026, no G3: as quatro prescritas foram mortas.

| Mutação | Resultado |
|---|---|
| M1 checar filtro efetivo **antes** de procurar `undefined` | suíte vermelha |
| M2 `findUndefinedPath` sem recursão | suíte vermelha |
| M3 aceitar `allowFullScan` com motivo vazio | suíte vermelha |
| M4 tratar `OR` como `AND` | suíte vermelha |

### Migration de banco

O `teste` de uma mutação é um comando de shell, então uma mutação em SQL de migration não
precisa de tipo novo de mutação nem de hook de banco. Duas formas, nesta ordem de preferência:

1. **Fonte única (preferida).** Amarre a constante que a migration repete a uma fonte única
   que o teste lê; mudar o valor na migration, ou na fonte, derruba o teste sem tocar em banco.
2. **Banco local e efêmero.** Um `teste` que recria um banco local e efêmero e
   reaplica as migrations antes de rodar a suíte, por exemplo:
   `npm run db:reset:test && npx vitest run test/migrations.test.ts`.

Regra central: o `teste` da mutação só toca banco local e efêmero, nunca banco de produção nem compartilhado. Se o comando
de recriação não garante que o alvo é o banco local, use a forma 1.

---

## Dois defeitos que os próprios testes acharam

Registrados porque são a prova de que a suíte não é teatro:

1. **`teardown-por-id` passava num repo sem nenhum teste** — verde por vacuidade, que é
   exatamente o "verde mentindo" da §9.5. Corrigido: repo sem testes **reprova** a
   checagem, porque não tem teardown nenhum para ser seguro.
2. **A trava de boot resolvia o esperado a partir do `APP_ENV`** — circular, já que o
   `APP_ENV` é o que pode estar errado. Corrigido: o discriminador passou a ser o host.
3. **O ratchet gravava o baseline sem criar o diretório** — quebraria no primeiro
   `--bootstrap` de qualquer projeto. Pego pelo teste de ciclo completo em disco.

---

## Requisitos e verificação de instalação limpa

**Node ≥ 22.18.** É a versão em que o *type stripping* passou a ser ligado por padrão —
abaixo dela, os arquivos `.ts` dos guards precisam de `--experimental-strip-types` (22.6–22.17)
ou de serem compilados. Alternativa sempre válida, e a mais simples: **copiar os dois `.ts`
para dentro do seu `src/`**. Eles não importam nada.

Smoke test executado em projeto novo e vazio (05/09/2026, Node 22.22.2):

| Verificação | Resultado |
|---|---|
| `harness-doctor` em repo virgem | nível 0, exit 0 — honesto, não reclama do que não existe |
| `harness-doctor` com `AGENTS.md` declarando 3 | **exit 1** — reprova o nível inflado |
| `migrations-guard` sem migration | exit 0 |
| `migrations-guard` com `DROP TABLE` sem plano de volta | **exit 1**, com a razão na mensagem |
| `migrations-guard` com plano de volta | exit 0 |
| `deploy-order-check` sem `deployOrder` no config | **exit 1** — gate não declarado é gate ausente |
| regra ESLint sob ESLint 9 real | pegou `deleteMany()`, `where: {}` e `id: undefined`; **não** acusou o filtro válido nem o `allowFullScan` |
| `import` dos guards a partir de projeto consumidor | ok em runtime e sob `tsc --noEmit` |
| suíte completa rodando da cópia do consumidor | 77/77 |

**O limite da regra de lint, medido no mesmo teste:** ela **não** pega
`where: { tenantId }` quando `tenantId` é variável que vale `undefined` — que é
exatamente o incidente original. É por isso que a guarda de runtime é obrigatória, e não
opcional. Duas barreiras independentes, cada uma cobrindo o furo da outra.
