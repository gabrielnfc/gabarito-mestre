// GM-23 T7 (REQ-MUT-1, S4, N5): o arquivo de mutações mora no escopo da task (fora de `.harness/`) e vale o da branch revisada; a guarda NÃO muda.
// Costura (P9): `abrir`/`iniciar`/`integrar` reais com gate real (sem `opcoes.avaliar`), guarda real por stdin.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ambiente, planoDe, g, PROPOSTA, grava, relogioDe } from './_loop-cli-helpers.mjs';
import { rodarBruto, sessaoNova } from './_adaptador-helpers.mjs';

const MUT = 'test/mutacoes/T1.json';
const LEGADO = '.harness/entregas/GM-10/mutacoes-T1.json';
const CONFIG = { gates: { suites: ["echo '# pass 1'"] }, loop: { slots: 2 } };
// `sleep` mantém a mutação fora do ALERTA de "morreu em tempo ~zero" (não conta como morta).
const MORTA = { nome: 'morta', arquivo: 'src/t1.txt', de: 'x', para: 'y', teste: 'sleep 0.4; test "$(cat src/t1.txt)" = x' };
const DECOY = [{ nome: 'isca1', arquivo: 'src/t1.txt', de: 'x', para: 'y', teste: 'true' }, { nome: 'isca2', arquivo: 'src/t1.txt', de: 'x', para: 'z', teste: 'true' }];
const json = (v) => JSON.stringify(v);

const amb = (task = {}) => ambiente({ config: CONFIG, plano: planoDe([{ id: 'T1', deps: [], arquivos: ['src/t1.txt', MUT], mutacoes: MUT, ...task }]) });
const naPrincipal = (a, rel, conteudo) => { mkdirSync(dirname(join(a.dir, rel)), { recursive: true }); writeFileSync(join(a.dir, rel), conteudo); };
/** abrir → iniciar impl → commit (src + extras) → concluir; devolve o ambiente pronto para `iniciar revisor`. */
const ateConcluir = (a, extras = []) => {
  for (const x of [['abrir', 'T1'], ['iniciar', 'T1', 'implementador']]) { const rr = a.cli(x); assert.equal(rr.rc, 0, x.join(' ') + rr.out + rr.err); }
  a.commitNaWt('T1', 'src/t1.txt');
  for (const [f, c] of extras) a.commitNaWt('T1', f, c);
  const r = a.cli(['concluir', 'T1']);
  assert.equal(r.rc, 0, r.out + r.err);
};
const aprovar = (a) => {
  for (const x of [['iniciar', 'T1', 'revisor'], ['veredito', 'T1', 'APROVADO', '1', '0', '0']]) {
    const r = a.cli(x);
    assert.equal(r.rc, 0, `${x.join(' ')} ${r.out}${r.err}`);
  }
};
const integradaDe = (a) => a.eventos().find((e) => e.tipo === 'task.integrada');

describe('REQ-MUT-1: mutações da branch revisada', () => {
  test('integrar-le-mutacoes-do-sha-aprovado (P9): arquivo só na branch (ausente na principal), gate real mede a lista do sha', () => {
    const a = amb();
    ateConcluir(a, [[MUT, json([MORTA])]]);
    aprovar(a);
    const r = a.cli(['integrar', 'T1']);
    assert.equal(r.rc, 0, r.out + r.err);
    assert.deepEqual(r.j.mutacoes, { total: 1, mortas: 1 });
    assert.deepEqual(integradaDe(a).dados.mutacoes, { total: 1, mortas: 1 });
  });

  test('integrar-mutacoes-versionadas-sem-conflito: o arquivo entra no git da base por ff; a principal não fica com cópia solta', () => {
    const a = amb();
    ateConcluir(a, [[MUT, json([MORTA])]]);
    aprovar(a);
    assert.equal(a.cli(['integrar', 'T1']).rc, 0);
    assert.equal(g(a.dir, 'ls-files', MUT).trim(), MUT);
    assert.equal(g(a.dir, 'status', '--porcelain', '--', MUT).trim(), '');
  });

  test('integrar-ignora-copia-da-principal: cópia solta na principal (2 itens vivos) não vale; o gate mede a do sha e só o ff-only recusa a colisão', () => {
    const a = amb();
    ateConcluir(a, [[MUT, json([MORTA])]]);
    aprovar(a);
    naPrincipal(a, MUT, json(DECOY));
    const r = a.cli(['integrar', 'T1']);
    // A lista da principal (isca, `teste: true`) reprovaria no gate com `gate_reprovado`; a do sha passa o gate e o ff-only recusa o arquivo não rastreado.
    assert.equal(r.j.erro, 'merge_falhou', r.out + r.err);
    assert.equal(integradaDe(a), undefined);
  });

  test('integrar-mutacoes-fora-do-escopo-igual: fora do escopo (legado em .harness/, só na principal) segue lido da principal', () => {
    const a = amb({ arquivos: ['src/t1.txt'], mutacoes: LEGADO });
    naPrincipal(a, LEGADO, json([MORTA]));
    a.aprovar('T1');
    const r = a.cli(['integrar', 'T1']);
    assert.equal(r.rc, 0, r.out + r.err);
    assert.deepEqual(r.j.mutacoes, { total: 1, mortas: 1 });
  });

  test('abrir-aceita-mutacoes-ainda-ausentes: no escopo e ausente abre; fora do escopo e ausente, ou prefixo sem barra, segue recusando', () => {
    const ok = amb();
    const r = ok.cli(['abrir', 'T1']);
    assert.equal(r.rc, 0, r.out + r.err);
    const dir = amb({ arquivos: ['src/t1.txt', 'test/mutacoes'] });
    assert.equal(dir.cli(['abrir', 'T1']).rc, 0, 'diretório no escopo casa por prefixo');
    for (const arquivos of [['src/t1.txt'], ['src/t1.txt', 'test/mutaco']]) {
      const fora = amb({ arquivos });
      const x = fora.cli(['abrir', 'T1']);
      assert.equal(x.j.erro, 'plano_nao_executavel', JSON.stringify(arquivos));
      assert.ok(x.out.includes('mutacoes_inexistente'), x.out);
    }
  });

  test('abrir-no-escopo-existente-invalido-recusa: existindo na principal, o conteúdo ainda é conferido', () => {
    const a = amb();
    naPrincipal(a, MUT, '[]');
    assert.equal(a.cli(['abrir', 'T1']).j.erro, 'plano_nao_executavel');
  });

  test('revisor-le-mutacoes-do-sha: arquivo só na branch ⇒ iniciar revisor ok', () => {
    const a = amb();
    ateConcluir(a, [[MUT, json([MORTA])]]);
    const r = a.cli(['iniciar', 'T1', 'revisor']);
    assert.equal(r.rc, 0, r.out + r.err);
  });

  test('revisor-mutacoes-ausentes-ou-invalidas-no-sha: no escopo, sem o arquivo no sha (mesmo com cópia válida na principal) ou lista vazia ⇒ recusa e nada gravado', () => {
    for (const extras of [[], [[MUT, '[]']], [[MUT, '{nao']]]) {
      const a = amb();
      ateConcluir(a, extras);
      naPrincipal(a, MUT, json([MORTA]));
      const antes = a.eventos().length;
      const r = a.cli(['iniciar', 'T1', 'revisor']);
      assert.equal(r.j.erro, 'mutacoes_invalidas', `${JSON.stringify(extras)} ${r.out}${r.err}`);
      assert.equal(a.eventos().length, antes, 'a recusa não grava');
    }
  });

  test('escopo-por-emenda-aprovada: o arquivo de mutações entra no escopo só pela emenda da task ⇒ lido do sha (a lista da branch), não da principal', () => {
    const a = amb({ arquivos: ['src/t1.txt'], mutacoes: MUT });
    grava(a, relogioDe(), [
      ['emendas', 'emenda.proposta', { ...PROPOSTA(), req: undefined, task: 'T1', arquivos: [MUT] }],
      ['dono', 'spec.emendada', { proposta_seq: 1, origem: 'dono' }],
    ]);
    ateConcluir(a, [[MUT, json([MORTA])]]);
    const r = a.cli(['iniciar', 'T1', 'revisor']);
    assert.equal(r.rc, 0, r.out + r.err);
  });

  test('revisor-mutacoes-legado-fora-do-escopo-igual: legado em .harness/ (só na principal) vale; inválido recusa; implementador não confere', () => {
    const a = amb({ arquivos: ['src/t1.txt'], mutacoes: LEGADO });
    naPrincipal(a, LEGADO, json([MORTA]));
    ateConcluir(a);
    assert.equal(a.cli(['iniciar', 'T1', 'revisor']).rc, 0);
    const b = amb({ arquivos: ['src/t1.txt'], mutacoes: LEGADO });
    naPrincipal(b, LEGADO, json([MORTA]));
    ateConcluir(b);
    naPrincipal(b, LEGADO, '[]'); // some do valer: o legado é lido da principal na hora do iniciar
    assert.equal(b.cli(['iniciar', 'T1', 'revisor']).j.erro, 'mutacoes_invalidas');
  });

  test('revisor-sem-mutacoes-no-plano-igual: task sem o campo inicia o revisor como antes; papel implementador não lê mutações', () => {
    const a = ambiente({ config: CONFIG, plano: planoDe([{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }]) });
    ateConcluir(a);
    assert.equal(a.cli(['iniciar', 'T1', 'revisor']).rc, 0);
    const b = amb();
    assert.equal(b.cli(['abrir', 'T1']).rc, 0);
    assert.equal(b.cli(['iniciar', 'T1', 'implementador']).rc, 0, 'mutações ausentes não barram o implementador');
  });
});

describe('REQ-MUT-1: a guarda não muda (S4, opção a)', () => {
  const SUB = { agent_id: 'a1', agent_type: 'gabarito-mestre:gabarito-implementador' };
  const hook = (R, cwd, file_path) => {
    const entrada = { tool_name: 'Write', tool_input: { file_path, content: 'x' }, permission_mode: 'default', session_id: sessaoNova(), cwd, hook_event_name: 'PreToolUse', ...SUB };
    const r = rodarBruto(JSON.stringify(entrada), { repo: R, cwd });
    assert.equal(r.status, 0, r.stderr);
    return r.decisao;
  };

  test('implementador-grava-mutacoes-fora-do-harness: guarda real por stdin permite test/mutacoes/T1.json na worktree da task', () => {
    const a = amb();
    assert.equal(a.cli(['abrir', 'T1']).rc, 0);
    for (const cwd of [a.dir, a.wt('T1')]) assert.equal(hook(a.dir, cwd, join(a.wt('T1'), MUT)), undefined, `cwd ${cwd}`);
  });

  test('mutacoes-no-harness-segue-negado: o mesmo arquivo em .harness/ (worktree e principal) é deny', () => {
    const a = amb();
    assert.equal(a.cli(['abrir', 'T1']).rc, 0);
    for (const alvo of [join(a.wt('T1'), LEGADO), join(a.dir, LEGADO)]) {
      for (const cwd of [a.dir, a.wt('T1')]) assert.equal(hook(a.dir, cwd, alvo), 'deny', `${alvo} cwd ${cwd}`);
    }
  });
});
