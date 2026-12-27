/**
 * GM-22 T3 (REQ-PUB-2, REQ-PUB-3; DT2, DT3, DT6, DT7, DT8): a tabela de decisão da autonomia, categoria × 3 níveis × 2 papéis.
 * A autonomia (`nivel: 'publica'`) cala SÓ publicar; `trabalha` e `nenhuma` não calam nada; o subagente não muda nunca.
 *
 * MUTAÇÕES PRESCRITAS:
 *  MP2-a  voltar a calar todo `ask` não segredo (o `decidir` de 2.2.2) ⇒ `tabela-decisao-autonomia` e `publica-nao-cala-terceiro-delete-integridade` falham
 *  MP2-b  calar publicar com `trabalha` ⇒ `trabalha-nao-cala-publicar` falha
 *  MP2-c  calar publicar destrutivo ⇒ a linha "destrutivo" da tabela (`git push --force origin main`) falha
 *  MP2-e  calar a escrita no interruptor com `publica` ⇒ a linha "integridade" (interruptor) falha
 *  MP2-f  subagente com `publica` passa ⇒ `subagente-igual-nos-3-niveis` e a tabela falham
 *  MP3-a  sufixo do motivo com nível `nenhuma` ⇒ `motivo-igual-sem-autonomia` falha
 *  MP2-g  tirar `!naoLeuTudo` da regra de calar (decidir.ts:124) ⇒ `publicar-acima-do-teto-nao-cala` falha (o `--force` fica além dos 64 KB que `segmentar` lê)
 *  DEFESA EM PROFUNDIDADE (equivalentes, sem teste que as mate): `!c.destrutivo` e `c.anel === null` na regra de calar (decidir.ts:124) —
 *     tirar qualquer uma NÃO derruba teste: o anel força `publicar: false` (classificar-alvo.ts:493) e `--force`/`--mirror`/OID nulo ficam fora da forma fechada; cinto e suspensório.
 *  MP3-b  sufixo no `deny` do subagente ⇒ `motivo-subagente-igual` falha
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { decidir } from '../src/decidir.ts';
import { TETO_COMANDO } from '../src/aneis.ts';
import type { ConfigGuarda, Contexto, Decisao, EntradaHook } from '../src/tipos.ts';

type Nivel = 'nenhuma' | 'trabalha' | 'publica';
const NIVEIS: Nivel[] = ['nenhuma', 'trabalha', 'publica'];

const CFG = {
  ambientes: {
    teste: { hosts: ['localhost'], bancos: ['localhost'] },
    prod: { hosts: ['api.exemplo.com'], bancos: ['db.prod.exemplo.com'], mcps: ['mcp__banco_prod__'], projetos: ['refprod'], variaveis: ['PROD_DB'], branches: ['main'] },
  },
  permitidos: [],
} as unknown as ConfigGuarda;

const ctx = (branchAtual: string): Contexto => ({ branchAtual, refLinkado: null, remoteUrl: 'git@github.com:org/app.git', raiz: '/repo', pluginRoot: '/plugin' });
// O caminho do interruptor entra por concatenação para a linha do teste não citar o arquivo inteiro.
const INTERRUPTOR = `/home/u/.claude/${'gabarito-'}${'autonomia'}.json`;

const SUFIXO = ' · autonomia (2.3.1): cala só publicar (push e merge na branch de produção, deploy), e só com a resposta "publica"; produção de terceiro, delete em massa, harness e push sem hooks sempre perguntam';

type Caso = { tool: string; input: Record<string, unknown>; branch?: string };
const bash = (command: string, branch?: string): Caso => ({ tool: 'Bash', input: { command }, branch });

function entradaDe(c: Caso, sub: boolean): EntradaHook {
  return { tool_name: c.tool, tool_input: c.input, permission_mode: 'default', session_id: 's', cwd: '/repo', ...(sub ? { agent_id: 'a1' } : {}) };
}
function rodar(c: Caso, nivel: Nivel, sub = false): Decisao {
  return decidir(entradaDe(c, sub), CFG, ctx(c.branch ?? 'feat/x'), nivel);
}
const tipoEsperado = { ask: 'guarda.ask', deny: 'guarda.deny' } as const;

type Linha = { categoria: string; casos: Caso[]; orq: { nenhuma: 'ask' | 'silencio'; trabalha: 'ask' | 'silencio'; publica: 'ask' | 'silencio' }; sub: 'deny' | 'silencio' };
const PEDE = { nenhuma: 'ask', trabalha: 'ask', publica: 'ask' } as const;
const IGUAL = { nenhuma: 'silencio', trabalha: 'silencio', publica: 'silencio' } as const;

const LINHAS: Linha[] = [
  { categoria: 'segredo', casos: [bash('cat .env'), { tool: 'Read', input: { file_path: '/repo/.env' } }], orq: PEDE, sub: 'deny' },
  {
    categoria: 'integridade do harness',
    casos: [
      { tool: 'Write', input: { file_path: '/repo/harness.config.json', content: '{}' } },
      bash('git remote add x y'),
      bash('git pull'),
      { tool: 'Write', input: { file_path: INTERRUPTOR, content: '{}' } }, // DT6: escrita no interruptor pede sempre
      bash(`echo x > ${INTERRUPTOR}`),
    ],
    orq: PEDE,
    sub: 'deny',
  },
  { categoria: 'hooks do git', casos: [{ tool: 'Edit', input: { file_path: '.githooks/pre-push', old_string: 'a', new_string: 'b' } }, { tool: 'Write', input: { file_path: '.husky/pre-push', content: 'x' } }, bash('rm -rf .husky')], orq: PEDE, sub: 'deny' },
  { categoria: 'push sem hooks', casos: [bash('git push --no-verify origin feat/x'), bash('GIT_CONFIG_COUNT=1 git push origin feat/x'), bash('git push --no-verify origin main')], orq: PEDE, sub: 'deny' },
  {
    categoria: 'produção de terceiro',
    casos: [bash('psql -h db.prod.exemplo.com -c "select 1"'), bash('curl https://api.exemplo.com/x'), bash('vercel env pull --prod'), bash('vercel logs --prod'), bash('supabase db push --project-ref refprod'), bash('psql "$PROD_DB" -c "select 1"'), { tool: 'mcp__banco_prod__execute_sql', input: { query: 'select 1' } }],
    orq: PEDE,
    sub: 'deny',
  },
  {
    categoria: 'delete em massa / destrutivo em prod',
    casos: [bash('psql -h db.prod.exemplo.com -c "DELETE FROM t"'), bash('git push --force origin main'), bash('git push --delete origin main'), bash('git push origin +x:main')],
    orq: PEDE,
    sub: 'deny',
  },
  {
    categoria: 'publicar',
    casos: [bash('git push origin main'), bash('git push -u origin main'), bash('gh pr merge 5', 'main'), bash('vercel --prod'), bash('vercel promote x')],
    orq: { nenhuma: 'ask', trabalha: 'ask', publica: 'silencio' },
    sub: 'deny',
  },
  {
    categoria: 'comando misto',
    casos: [bash('git push origin main && psql -h db.prod.exemplo.com -c "select 1"'), bash('npm test && git push origin main'), bash('git push origin main; git remote add x y')],
    orq: PEDE,
    sub: 'deny',
  },
  {
    categoria: 'teto, cd perdido',
    casos: [bash(`echo ${'a'.repeat(TETO_COMANDO + 1)}`), bash(`${'cd a;'.repeat(2100)} cd /repo/.git; echo x > config`)],
    orq: PEDE,
    sub: 'deny',
  },
  { categoria: 'fora de anel e de prod', casos: [bash('git push origin feat/x'), bash('ls')], orq: IGUAL, sub: 'silencio' },
];

const rotulo = (c: Caso) => `${c.tool} ${JSON.stringify(c.input).slice(0, 70)}`;

describe('tabela-decisao-autonomia', () => {
  for (const l of LINHAS) {
    test(`linha: ${l.categoria}`, () => {
      assert.ok(l.casos.length >= 2, 'cada categoria tem 2 ou mais exemplos');
      for (const c of l.casos) {
        for (const nivel of NIVEIS) {
          const o = rodar(c, nivel);
          const ctxMsg = `${l.categoria} · ${rotulo(c)} · orquestrador · ${nivel}`;
          const faixa = l.orq[nivel];
          assert.equal(o.faixa, faixa, ctxMsg);
          if (faixa === 'ask') {
            assert.equal(o.permissionDecision, 'ask', ctxMsg);
            assert.equal(o.evento?.tipo, tipoEsperado.ask, ctxMsg);
          } else if (l.categoria === 'publicar') {
            assert.equal(o.permissionDecision, undefined, ctxMsg);
            assert.equal(o.evento?.tipo, 'guarda.autonomia_usada', ctxMsg);
            assert.deepEqual(Object.keys(o.evento?.dados ?? {}).sort(), ['acao', 'alvo', 'ambiente'], ctxMsg);
            assert.equal(JSON.stringify(o.evento).includes(String(c.input.command ?? '\u0000')), false, `${ctxMsg}: nunca o comando`);
            assert.equal(o.classificacao.publicar, true, ctxMsg);
          } else {
            assert.equal(o.permissionDecision, undefined, ctxMsg);
            assert.equal(o.evento, null, ctxMsg);
          }
          const s = rodar(c, nivel, true);
          const sMsg = `${l.categoria} · ${rotulo(c)} · subagente · ${nivel}`;
          assert.equal(s.faixa, l.sub, sMsg);
          if (l.sub === 'deny') {
            assert.equal(s.permissionDecision, 'deny', sMsg);
            assert.equal(s.evento?.tipo, tipoEsperado.deny, sMsg);
          } else {
            assert.equal(s.permissionDecision, undefined, sMsg);
            assert.equal(s.evento, null, sMsg);
          }
        }
      }
    });
  }
});

const semSufixo = (m: string | null) => (m === null ? null : m.replace(SUFIXO, ''));
const NAO_PUBLICAR = LINHAS.filter((l) => l.categoria !== 'publicar' && l.categoria !== 'fora de anel e de prod');

describe('autonomia-so-publica-cala', () => {
  test('publica-nao-cala-terceiro-delete-integridade: troca de valor, `publica` decide igual a `nenhuma` fora de publicar', () => {
    for (const l of NAO_PUBLICAR) {
      for (const c of l.casos) {
        const a = rodar(c, 'nenhuma');
        const b = rodar(c, 'publica');
        const m = `${l.categoria} · ${rotulo(c)}`;
        assert.equal(b.faixa, a.faixa, m);
        assert.equal(b.permissionDecision, a.permissionDecision, m);
        assert.equal(b.evento?.tipo, a.evento?.tipo, m);
        assert.deepEqual(b.evento?.dados, a.evento?.dados, m);
        assert.equal(semSufixo(b.motivo), a.motivo, m);
      }
    }
  });

  test('trabalha-nao-cala-publicar: `trabalha` decide igual a `nenhuma` em toda linha, publicar incluso', () => {
    for (const l of LINHAS) {
      for (const c of l.casos) {
        const a = rodar(c, 'nenhuma');
        const b = rodar(c, 'trabalha');
        const m = `${l.categoria} · ${rotulo(c)}`;
        assert.equal(b.faixa, a.faixa, m);
        assert.equal(b.evento?.tipo, a.evento?.tipo, m);
        assert.notEqual(b.evento?.tipo, 'guarda.autonomia_usada', m);
        assert.equal(semSufixo(b.motivo), a.motivo, m);
      }
    }
    for (const c of LINHAS.find((l) => l.categoria === 'publicar')!.casos) assert.equal(rodar(c, 'trabalha').faixa, 'ask', rotulo(c));
  });

  test('subagente-igual-nos-3-niveis: faixa, decisão, evento e motivo idênticos (publicar incluso)', () => {
    for (const l of LINHAS) {
      for (const c of l.casos) {
        const base = rodar(c, 'nenhuma', true);
        for (const nivel of ['trabalha', 'publica'] as const) {
          const d = rodar(c, nivel, true);
          const m = `${l.categoria} · ${rotulo(c)} · ${nivel}`;
          assert.equal(d.faixa, base.faixa, m);
          assert.equal(d.permissionDecision, base.permissionDecision, m);
          assert.equal(d.evento?.tipo, base.evento?.tipo, m);
          assert.deepEqual(d.evento?.dados, base.evento?.dados, m);
          assert.equal(d.motivo, base.motivo, m);
        }
      }
    }
  });

  test('padrão do 4º parâmetro é `nenhuma`: sem nível, publicar pede', () => {
    const c = bash('git push origin main');
    assert.equal(decidir(entradaDe(c, false), CFG, ctx('feat/x')).faixa, 'ask');
  });
});

describe('teto de leitura (MP2-g)', () => {
  test('publicar-acima-do-teto-nao-cala: push com --force além dos 64 KB pede nos 3 níveis, sem autonomia_usada', () => {
    const cmd = 'git push origin main  ' + '-v '.repeat(33000) + '--force';
    assert.ok(cmd.length > TETO_COMANDO);
    for (const nivel of NIVEIS) {
      const d = rodar(bash(cmd), nivel);
      assert.equal(d.faixa, 'ask', nivel);
      assert.equal(d.permissionDecision, 'ask', nivel);
      assert.notEqual(d.evento?.tipo, 'guarda.autonomia_usada', nivel);
      assert.equal(rodar(bash(cmd), nivel, true).faixa, 'deny', `${nivel} · subagente`);
    }
  });
});

describe('motivo e aviso de compatibilidade (REQ-PUB-3)', () => {
  const todos = LINHAS.flatMap((l) => l.casos.map((c) => ({ l, c })));

  test('motivo-avisa-com-autonomia: todo `ask` do orquestrador com `trabalha` ou `publica` termina no texto fixo', () => {
    for (const { l, c } of todos) {
      for (const nivel of ['trabalha', 'publica'] as const) {
        const d = rodar(c, nivel);
        if (d.faixa !== 'ask') continue;
        const base = rodar(c, 'nenhuma').motivo;
        assert.ok(typeof base === 'string' && base !== '', `${l.categoria} · ${rotulo(c)}`);
        assert.equal(d.motivo, `${base}${SUFIXO}`, `${l.categoria} · ${rotulo(c)} · ${nivel}`);
        assert.ok(d.motivo!.endsWith(SUFIXO));
      }
    }
  });

  test('motivo-igual-sem-autonomia: nível `nenhuma` devolve byte a byte o motivo de hoje', () => {
    assert.equal(rodar(bash('cat .env'), 'nenhuma').motivo, 'segredo em .env exige confirmação humana');
    assert.equal(rodar(bash('git remote add x y'), 'nenhuma').motivo, 'integridade em .git/config (para preparar a ref de origem, use o comando do CLI: loop.mjs refs preparar) exige confirmação humana');
    assert.equal(rodar(bash('git push origin main'), 'nenhuma').motivo, 'escrita em PRODUÇÃO em main exige confirmação humana');
    assert.equal(rodar(bash('psql -h db.prod.exemplo.com -c "select 1"'), 'nenhuma').motivo, 'leitura em PRODUÇÃO em db.prod.exemplo.com exige confirmação humana');
    assert.equal(rodar(bash(`echo ${'a'.repeat(TETO_COMANDO + 1)}`), 'nenhuma').motivo, 'comando acima de 64 KB: a guarda só lê o início e não consegue inspecionar o resto; reduza ou grave o script por Write');
    for (const { l, c } of todos) assert.equal((rodar(c, 'nenhuma').motivo ?? '').includes('autonomia (2.3.1)'), false, `${l.categoria} · ${rotulo(c)}`);
  });

  test('motivo-subagente-igual: o deny do subagente não ganha sufixo em nenhum nível', () => {
    assert.equal(rodar(bash('git remote add x y'), 'publica', true).motivo, 'integridade em .git/config (para preparar a ref de origem, use o comando do CLI: loop.mjs refs preparar): só o orquestrador pode pedir; subagent não opera aqui');
    for (const { l, c } of todos) {
      for (const nivel of NIVEIS) assert.equal((rodar(c, nivel, true).motivo ?? '').includes('autonomia (2.3.1)'), false, `${l.categoria} · ${rotulo(c)} · ${nivel}`);
    }
  });

  test('o sufixo não entra no evento nem no que silencia', () => {
    const d = rodar(bash('git push origin main'), 'publica');
    assert.equal(d.faixa, 'silencio');
    assert.equal(d.motivo, null);
    assert.equal(JSON.stringify(d.evento).includes('autonomia (2.3.1)'), false);
    const a = rodar(bash('cat .env'), 'publica');
    assert.equal(JSON.stringify(a.evento).includes('autonomia (2.3.1)'), false);
  });
});

// GM-35 T15 (REQ-GRD-5; #154): a recusa do subagent à lista de mutações diz o comando. Só o motivo muda: o veredito, a faixa e o evento são os de hoje.
describe('recusa-mutacoes-diz-o-comando (decidir)', () => {
  const LISTA = '/repo/.harness/entregas/GM-9/mutacoes-T1.json';
  const BASE = ': só o orquestrador pode pedir; subagent não opera aqui';
  const DICA = '. A lista é do implementador da task e entra por `loop.mjs mutacoes <task> --de <arquivo>`, da sua worktree';
  const escreve = (file_path: string): Caso => ({ tool: 'Write', input: { file_path, content: '[]' } });

  test('subagent em mutacoes*.json de .harness/entregas: deny, o texto de hoje no começo e a dica no fim, nos 3 níveis', () => {
    for (const nivel of NIVEIS) {
      for (const alvo of [
        LISTA,
        '/repo/.harness/entregas/mutacoes.json',
        '/repo/.harness/entregas/GM-9/sub/MUTACOES-T2.JSON',
        '/repo/.Harness/Entregas/GM-9/mutacoes-T3.json', // APFS não distingue a caixa, e a guarda também não
        '/repo/.harness//entregas//GM-9/mutacoes-T1.json', // barra dobrada
        '/repo/.harness/worktrees/T1/.harness/entregas/GM-9/mutacoes-T1.json', // a pasta da entrega dentro de uma worktree
      ]) {
        const d = rodar(escreve(alvo), nivel, true);
        assert.equal(d.permissionDecision, 'deny', `${alvo} ${nivel}`);
        assert.equal(d.faixa, 'deny');
        assert.equal(d.evento?.tipo, 'guarda.deny');
        assert.equal(d.motivo, `integridade em ${alvo}${BASE}${DICA}`, `${alvo} ${nivel}`);
      }
    }
    // a edição e o redirecionamento chegam ao mesmo texto
    assert.equal(rodar({ tool: 'Edit', input: { file_path: LISTA, old_string: 'a', new_string: 'b' } }, 'nenhuma', true).motivo, `integridade em ${LISTA}${BASE}${DICA}`);
    assert.equal(rodar(bash(`echo '[]' > ${LISTA}`), 'nenhuma', true).motivo, `integridade em ${LISTA}${BASE}${DICA}`);
  });

  test('a dica só sai para o que é lista: outro arquivo de .harness, outra pasta, nome ou extensão diferentes ficam como hoje', () => {
    for (const alvo of [
      '/repo/.harness/entregas/GM-9/plano.json',
      '/repo/.harness/entregas/GM-9/events.dono.jsonl',
      '/repo/.harness/entregas/GM-9/minhas-mutacoes.json',
      '/repo/.harness/entregas/GM-9/mutacoes-T1.txt',
      '/repo/.harness/entregas/GM-9/mutacoes',
      '/repo/.harness/mutacoes-T1.json',
      '/repo/.harness/entregas-velhas/GM-9/mutacoes-T1.json',
      '/repo/.harness/worktrees/T1/mutacoes-T1.json',
      '/repo/.harness/worktrees/T1/entregas/mutacoes-T1.json', // `entregas` que não é filha direta de `.harness`
      '/repo/.harness/entregas/GM-9/mutacoes-T1.json.bak',
      '/repo/harness.config.json',
    ]) {
      const d = rodar(escreve(alvo), 'nenhuma', true);
      assert.equal(d.permissionDecision, 'deny', alvo);
      assert.equal(d.motivo, `integridade em ${alvo}${BASE}`, alvo);
    }
  });

  test('a dica é só do anel de integridade: o segredo no mesmo caminho nega como hoje, sem dica', () => {
    const alvo = '/home/u/.aws/.harness/entregas/GM-9/mutacoes-T1.json';
    const d = rodar(escreve(alvo), 'nenhuma', true);
    assert.equal(d.permissionDecision, 'deny');
    assert.equal(d.classificacao.anel, 'segredo');
    assert.equal(d.motivo, `segredo em ${alvo}${BASE}`);
  });

  test('o orquestrador segue perguntando, sem a dica, e a dica não vira permissão', () => {
    for (const nivel of NIVEIS) {
      const d = rodar(escreve(LISTA), nivel);
      assert.equal(d.permissionDecision, 'ask', nivel);
      assert.equal(d.faixa, 'ask');
      assert.equal(d.motivo?.includes('mutacoes <task>'), false);
      assert.equal(d.motivo?.startsWith(`integridade em ${LISTA} exige confirmação humana`), true);
    }
    const sub = rodar(escreve(LISTA), 'publica', true);
    assert.notEqual(sub.permissionDecision, 'allow');
    assert.equal(sub.systemMessage, null);
  });
});
