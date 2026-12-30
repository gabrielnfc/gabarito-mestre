// GM-37 T8 (REQ-PAR-1, #78, #112): de que checkout a entrega é lida e em qual `abrir`, `integrar` e `fechar` escrevem. Pelo `loop.mjs` real, git real, secundário com espaço no caminho.
// A = GM-10 (a entrega do checkout principal), B = GM-20 (a do secundário). O diário das duas fica na raiz principal. O `registro` tem suíte própria: `registro-base-entrega.test.mjs`.
// MUTAÇÕES PRESCRITAS: `test/mutacoes/gm37-t8.json`.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import * as diario from '../dist/diario.js';
import { carregarPlano, integrarComGate } from '../scripts/loop.mjs';
import { estadoDoPainel } from '../scripts/painel.mjs';
import { marcaPronto } from '../scripts/db-template.mjs';
import { esquecerWorktrees } from '../lib/base-entrega.mjs';
import { AQUI, CONFIG_PADRAO, GIT_REAL, ambiente, comOrigin, g, novoTmp, planoDe } from './_loop-cli-helpers.mjs';

const B = 'GM-20';
const RAMO_A = 'enabler/GM-10-loop';
const RAMO_B = 'enabler/GM-20-b';
const REL_B = join('.harness', 'entregas', B, 'plano.json');
const MUT_FORA = '.harness/mut-T1.json';
const TASKS = [{ id: 'T1', deps: [], arquivos: ['src/b1.txt'] }, { id: 'T2', deps: [], arquivos: ['src/b2.txt'] }];
const PLANO_B = planoDe(TASKS, B);
const comRapidos = (cmd) => ({ ...CONFIG_PADRAO, gates: { ...CONFIG_PADRAO.gates, rapidos: [{ nome: 'marca', cmd }] } });
const SEM_SUITES = { loop: { slots: 2 } };

const ok = (r, rotulo = '') => { assert.equal(r.rc, 0, `${rotulo} ${r.out}${r.err}`); return r.j; };
const recusa = (r, erro) => { assert.deepEqual([r.rc, r.j?.ok, r.j?.erro], [1, false, erro], r.out + r.err); return r.j.mensagem; };
const tem = (m, ...partes) => { for (const p of partes) assert.ok(m.includes(p), `faltou "${p}" em: ${m}`); };
const topo = (dir, ref = 'HEAD') => g(dir, 'rev-parse', ref).trim();
/** HEAD, branch, índice, árvore e status de um checkout: o que não pode mudar no de A. */
const foto = (dir) => ({
  head: topo(dir), branch: g(dir, 'rev-parse', '--abbrev-ref', 'HEAD'), indice: g(dir, 'ls-files', '-s'), diff: g(dir, 'diff', 'HEAD'),
  status: g(dir, 'status', '--porcelain', '--untracked-files=all'),
});
const escreverJson = (arq, v) => { mkdirSync(dirname(arq), { recursive: true }); writeFileSync(arq, typeof v === 'string' ? v : JSON.stringify(v)); };

/**
 * A no principal e B em `n` secundários (o 1º em RAMO_B). `plano`: 'b' (só no secundário, linha 2a), 'raiz' (só na raiz, 2b). `configB`: commitada em B, a de A é `configA`.
 * B tem sempre 1 commit que A não tem, então `git branch -d` de uma branch de B recusa no principal.
 */
function cena({ configA = CONFIG_PADRAO, configB = CONFIG_PADRAO, plano = PLANO_B, onde = 'b', n = 1, dentro = false, gitignore = true } = {}) {
  const amb = ambiente({ config: configA, gitignore });
  const base = novoTmp('t8 b-');
  const c = { amb, base, b: dentro ? join(amb.dir, '.harness', 'worktrees', 'wt b') : join(base, 'wt b'), dirB: join(amb.dir, dirname(REL_B)) };
  if (n > 0) {
    g(amb.dir, 'worktree', 'add', '-q', '-b', RAMO_B, c.b);
    escreverJson(join(c.b, 'harness.config.json'), configB);
    writeFileSync(join(c.b, 'src', 'so-em-b.txt'), 'b\n');
    g(c.b, 'add', '-A');
    g(c.b, 'commit', '-q', '-m', 'chore(GM-20): base de B');
  }
  if (n > 1) { c.b2 = join(base, 'wt b2'); g(amb.dir, 'worktree', 'add', '-q', '-b', 'fix/GM-20-c', c.b2); }
  c.dirPlano = join(onde === 'b' ? c.b : amb.dir, dirname(REL_B));
  escreverJson(join(c.dirPlano, 'plano.json'), plano);
  mkdirSync(c.dirB, { recursive: true });
  c.cli = (args, o = {}) => amb.cli([...args, '--entrega', B], o);
  c.eventos = () => diario.ler(c.dirB);
  c.tipos = () => c.eventos().map((e) => e.tipo);
  c.wt = (t) => join(amb.dir, '.harness', 'worktrees', B, t);
  c.commit = (t, arquivo = `src/b${t.slice(1)}.txt`, texto = 'x\n') => { escreverJson(join(c.wt(t), arquivo), texto); g(c.wt(t), 'add', arquivo); g(c.wt(t), 'commit', '-q', '-m', 'feat(GM-20): trabalho'); };
  c.temBranch = (t) => amb.branches().includes(`wt/${B}-${t}`);
  c.concluir = (t, o = {}) => {
    ok(c.cli(['abrir', t], o), `abrir ${t}`);
    ok(c.cli(['iniciar', t, 'implementador'], o), `iniciar ${t}`);
    c.commit(t);
    ok(c.cli(['concluir', t], o), `concluir ${t}`);
  };
  c.aprovar = (t, o = {}) => {
    c.concluir(t, o);
    ok(c.cli(['iniciar', t, 'revisor'], o), `revisor ${t}`);
    ok(c.cli(['veredito', t, 'APROVADO', '1', '0', '0'], o), `veredito ${t}`);
  };
  return c;
}
/** Commita o `plano.json` em `dir` com a data `quando` (o `.gitignore` do ambiente ignora a pasta). */
function commitarPlano(dir, plano, quando) {
  escreverJson(join(dir, REL_B), plano);
  g(dir, 'add', '-f', REL_B);
  const r = spawnSync('git', ['-C', dir, 'commit', '-q', '-m', 'docs(GM-20): plano'], { encoding: 'utf8', env: { ...process.env, GIT_COMMITTER_DATE: quando, GIT_AUTHOR_DATE: quando } });
  assert.equal(r.status, 0, r.stderr);
}
/** Nada mudou nos dois checkouts, nas branches, nas worktrees nem no diário de B, menos `operacao.falhou` (o registro da própria recusa). */
const estado = (c) => ({
  a: foto(c.amb.dir), b: existsSync(join(c.b, '.git')) ? foto(c.b) : null, refs: g(c.amb.dir, 'for-each-ref', '--format=%(refname) %(objectname)'),
  wts: g(c.amb.dir, 'worktree', 'list', '--porcelain'), eventos: c.tipos().filter((t) => t !== 'operacao.falhou'),
});
/** `integrar` em processo com o gate trocado por `durante` (roda no lugar da suíte) e o resultado verde; `env` do ambiente, restaurado no fim. */
async function integrarNoMeio(c, durante) {
  const antes = { ...process.env };
  Object.assign(process.env, c.amb.env);
  let usos = 0;
  const avaliar = async () => { usos += 1; durante(); return { reprova: 0, alertas: 0, relato: [], suites: 1, testes: 1, mutacoes: 0, semContagem: 0 }; };
  try {
    esquecerWorktrees();
    const r = await integrarComGate(c.amb.dir, 'T1', { avaliar, entrega: B });
    assert.equal(usos, 1, `o gate rodou 1 vez: ${JSON.stringify(r)}`);
    return r;
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in antes)) delete process.env[k];
    Object.assign(process.env, antes);
    esquecerWorktrees();
  }
}

describe('duas entregas no mesmo repositório', () => {
  test('issue-78: A no principal e B num secundário com o plano só nele ⇒ as duas abrem, integram e registram, cada commit só na branch da sua entrega', () => {
    const c = cena({ gitignore: false });
    const { amb } = c;
    const [a0, b0] = [topo(amb.dir, RAMO_A), topo(amb.dir, RAMO_B)];
    assert.equal(existsSync(join(c.dirB, 'plano.json')), false, 'o plano de B não está na raiz');
    amb.aprovar('T1');
    c.aprovar('T1');
    ok(amb.cli(['integrar', 'T1']), 'integrar A');
    const i = ok(c.cli(['integrar', 'T1']), 'integrar B');
    assert.deepEqual([i.base, i.merge, i.fechada], [RAMO_B, true, true]);
    const so = (ramo, desde) => g(amb.dir, 'diff', '--name-only', desde, ramo).trim().split('\n').filter(Boolean);
    assert.deepEqual(so(RAMO_A, a0), ['src/t1.txt']);
    assert.deepEqual(so(RAMO_B, b0), ['src/b1.txt']);
    assert.equal(g(c.b, 'diff', 'HEAD'), '', 'o merge também atualizou a árvore de B');
    assert.ok(diario.append(c.dirB, 'loop', { ts: new Date().toISOString(), autor: 't@t', sessao: 'loop', agente: 'orquestrador', tipo: 'desvio', dados: { task: 'T1', req: 'REQ-B-1', evidencia: 'o desvio de B', arquivos: ['src/b1.txt'], causa: 'tecnica' } }).ok);
    const r = ok(c.cli(['registro']), 'registro B');
    assert.equal(r.checkout, c.b);
    assert.deepEqual(so(RAMO_A, a0), ['src/t1.txt'], 'o registro de B não entrou em A');
    const texto = g(amb.dir, 'show', `${RAMO_B}:.harness/entregas/${B}/registro.md`);
    assert.match(texto, /o desvio de B/);
    assert.equal(c.eventos().filter((e) => e.tipo === 'task.integrada').length, 1);
    assert.equal(existsSync(join(c.b, '.harness', 'entregas', B, 'events.loop.jsonl')), false, 'o diário fica na raiz principal');
    ok(amb.cli(['registro']), 'registro A');
    assert.deepEqual(so(RAMO_B, b0).sort(), ['.harness/entregas/GM-20/registro.md', 'src/b1.txt'], 'o registro de A não entrou em B');
  });

  for (const [nome, opcoes, antes] of [
    ['plano só no secundário', {}, () => {}],
    ['plano só na raiz (2b)', { onde: 'raiz' }, () => {}],
    ['principal em HEAD solto', {}, (c) => g(c.amb.dir, 'checkout', '-q', '--detach')],
  ]) {
    test(`issue-112: sessão dentro do secundário, ${nome} ⇒ abre e integra lá; o principal fica igual`, () => {
      const c = cena(opcoes);
      antes(c);
      const a = foto(c.amb.dir);
      const b0 = topo(c.b);
      c.cli = (args, o = {}) => c.amb.cli(args, { cwd: c.b, ...o }); // a entrega sai da branch do checkout, sem --entrega
      const ab = ok(c.cli(['abrir', 'T1']));
      assert.deepEqual([ab.base, ab.worktree, topo(c.wt('T1'))], [RAMO_B, c.wt('T1'), b0]);
      assert.equal((ab.aviso ?? []).some((x) => x.includes('plano')), false, JSON.stringify(ab));
      ok(c.cli(['fechar', 'T1']));
      assert.equal(c.temBranch('T1'), false, 'sem commit próprio a branch sai');
      c.aprovar('T1');
      const i = ok(c.cli(['integrar', 'T1']));
      assert.deepEqual([i.base, i.sha, topo(c.b)], [RAMO_B, topo(c.b), i.sha]);
      assert.notEqual(i.sha, b0);
      assert.equal(readFileSync(join(c.b, 'src', 'b1.txt'), 'utf8'), 'x\n');
      assert.deepEqual(foto(c.amb.dir), a, 'HEAD, árvore e índice de A iguais');
    });
  }

  test('branch-auxiliar-nao-muda-nada: o principal carrega A e outra worktree tem uma branch com o mesmo id ⇒ plano, base e merge no principal', () => {
    const amb = ambiente();
    const aux = join(novoTmp('t8 aux-'), 'wt aux');
    g(amb.dir, 'worktree', 'add', '-q', '-b', 'fix/GM-10-aux', aux);
    escreverJson(join(aux, '.harness/entregas/GM-10/plano.json'), planoDe([{ id: 'T9', deps: [], arquivos: ['z'] }]));
    const antes = foto(aux);
    amb.aprovar('T1');
    const i = ok(amb.cli(['integrar', 'T1']));
    assert.deepEqual([i.base, 'aviso' in i, topo(amb.dir)], [RAMO_A, false, i.sha]);
    assert.deepEqual(foto(aux), antes);
  });
});

describe('le-tudo-do-checkout-da-entrega: nada de B vem da árvore de A', () => {
  test('le-tudo-do-checkout-da-entrega: o proxima e o abrir conferem com a config do commit de B; sem gates.suites em A, B despacha e abre', () => {
    const c = cena({ configA: SEM_SUITES });
    const p = ok(c.cli(['proxima', '--vivos', '0']));
    assert.deepEqual([p.acao.tipo, p.acao.itens?.map((i) => i.task)], ['despachar', ['T1', 'T2']], JSON.stringify(p));
    ok(c.cli(['abrir', 'T1']));
  });

  test('le-tudo-do-checkout-da-entrega: o contrário (B sem gates.suites) ⇒ o proxima não despacha e o abrir recusa, os dois dizendo em que checkout conferiram', () => {
    const c = cena({ configB: SEM_SUITES });
    const p = ok(c.cli(['proxima', '--vivos', '0']));
    assert.deepEqual(p.acao, { tipo: 'esperar', motivo: 'plano_nao_executavel' });
    tem(p.aviso.find((x) => x.startsWith('plano_nao_executavel')) ?? '', `no checkout ${c.b}`);
    const falta = 'config gates.suites: ausente em harness.config.json: o gate não roda nada sem suíte; declare gates.suites, ex.: [{"nome":"unit","cmd":"npm test"}]';
    assert.equal(recusa(c.cli(['abrir', 'T1']), 'plano_nao_executavel'), `o plano não é executável no checkout ${c.b}: ${falta}; nada foi criado`);
    assert.equal(c.temBranch('T1'), false);
    assert.equal(recusa(ambiente({ config: SEM_SUITES }).cli(['abrir', 'T1']), 'plano_nao_executavel'), `o plano não é executável: ${falta}; nada foi criado`);
  });

  test('le-tudo-do-checkout-da-entrega: a conferência procura os arquivos do plano no checkout de B (mutações fora do escopo só nele)', () => {
    const plano = planoDe([{ ...TASKS[0], mutacoes: 'docs/mut.json' }], B);
    const c = cena({ plano });
    escreverJson(join(c.b, 'docs/mut.json'), [{ nome: 'm', arquivo: 'src/b1.txt', de: 'x', para: 'y', teste: 'grep -q x src/b1.txt' }]);
    assert.equal(ok(c.cli(['proxima', '--vivos', '0'])).acao.tipo, 'despachar');
    ok(c.cli(['abrir', 'T1']));
  });

  test('le-tudo-do-checkout-da-entrega: o modelo do papel no proxima e no iniciar é o da config de B', () => {
    const c = cena({ configA: { ...CONFIG_PADRAO, orquestracao: { modelos: { implementador: 'opus' } } }, configB: { ...CONFIG_PADRAO, orquestracao: { modelos: { implementador: 'haiku' } } } });
    assert.equal(JSON.stringify(ok(c.cli(['proxima', '--vivos', '0'])).acao.itens[0].modelo).includes('haiku'), true);
    ok(c.cli(['abrir', 'T1']));
    ok(c.cli(['iniciar', 'T1', 'implementador']));
    assert.equal(c.eventos().find((e) => e.tipo === 'task.iniciada').dados.modelo, 'haiku');
  });

  test('le-tudo-do-checkout-da-entrega: a config de B que não se lê recusa dizendo o checkout', () => {
    for (const [texto, diz] of [['{', 'inválido'], ['[]', 'a raiz não é um objeto']]) {
      const c = cena();
      writeFileSync(join(c.b, 'harness.config.json'), texto);
      tem(recusa(c.cli(['proxima', '--vivos', '0']), 'config_invalida'), `harness.config.json no checkout ${c.b}`, diz);
    }
    const c = cena();
    rmSync(join(c.b, 'harness.config.json'));
    mkdirSync(join(c.b, 'harness.config.json'));
    tem(recusa(c.cli(['proxima', '--vivos', '0']), 'config_invalida'), `harness.config.json no checkout ${c.b} ilegível`);
  });

  test('le-tudo-do-checkout-da-entrega: o concluir roda os gates.rapidos de B, não os de A', () => {
    const c = cena({ configA: comRapidos('exit 7'), configB: comRapidos('echo b >> "$TMPDIR/rapido-de-b"') });
    c.concluir('T1');
    const d = cena({ configA: CONFIG_PADRAO, configB: comRapidos('exit 7') });
    ok(d.cli(['abrir', 'T1']));
    ok(d.cli(['iniciar', 'T1', 'implementador']));
    d.commit('T1');
    recusa(d.cli(['concluir', 'T1']), 'rapido_vermelho');
  });

  test('le-tudo-do-checkout-da-entrega: o abrir clona e o fechar solta o banco da config de B', () => {
    const c = cena();
    escreverJson(join(c.b, 'harness.config.json'), { ...CONFIG_PADRAO, db: { psql: [process.execPath, c.amb.psql], template: 'gm_tpl' } });
    g(c.b, 'commit', '-qam', 'chore(GM-20): db');
    writeFileSync(c.amb.estado, JSON.stringify({ dbs: { postgres: {}, gm_tpl: { comment: marcaPronto('S1'), template: true } } }));
    const antes = c.amb.bancos();
    const { banco } = ok(c.cli(['abrir', 'T1']));
    assert.deepEqual(c.amb.bancos().filter((x) => !antes.includes(x)), [banco]);
    assert.notEqual(ok(c.cli(['fechar', 'T1'])).banco, 'n/a');
    assert.deepEqual(c.amb.bancos(), antes, 'o banco clonado saiu');
  });

  test('le-tudo-do-checkout-da-entrega: o iniciar revisor acha os merges da task contra a branch de B', () => {
    const c = cena();
    ok(c.cli(['abrir', 'T1']));
    ok(c.cli(['iniciar', 'T1', 'implementador']));
    // A ganha um merge que B já tem: contra a base certa (B) a task não tem merge próprio; contra a de A teria o de B
    g(c.b, 'checkout', '-q', '-b', 'lado', 'HEAD~1');
    writeFileSync(join(c.b, 'src', 'lado.txt'), 'l\n');
    g(c.b, 'add', '-A');
    g(c.b, 'commit', '-q', '-m', 'chore(GM-20): lado');
    g(c.b, 'checkout', '-q', RAMO_B);
    g(c.b, 'merge', '-q', '--no-ff', '-m', 'merge(GM-20): lado', 'lado');
    g(c.wt('T1'), 'merge', '-q', '--ff-only', RAMO_B);
    c.commit('T1');
    ok(c.cli(['concluir', 'T1']));
    const r = ok(c.cli(['iniciar', 'T1', 'revisor']));
    assert.equal('merges' in r, false, JSON.stringify(r));
    assert.doesNotMatch(JSON.stringify(r.aviso ?? []), /merges da task não conferidos/);
  });

  test('le-tudo-do-checkout-da-entrega: a emenda com REQ fora da spec de B sai ancorada na task, no proxima e no fila listar', () => {
    const plano = { ...planoDe([{ ...TASKS[0], reqs: ['REQ-B-9'] }, TASKS[1]], B), spec: 'docs/spec.md' };
    const c = cena({ plano });
    escreverJson(join(c.b, 'docs/spec.md'), '# Spec\n\n**REQ-B-1** só este.\n');
    escreverJson(join(c.amb.dir, 'docs/spec.md'), '# Spec\n\n**REQ-B-9** a de A tem.\n');
    comOrigin(c.amb, { sombra: { julga_emendas: true } });
    const r = diario.append(c.dirB, 'emendas', { ts: '2026-01-01T00:00:01.000Z', autor: 't@t', sessao: 'emendas', agente: 'orquestrador', tipo: 'emenda.proposta', dados: { req: 'REQ-B-9', task: 'T1', diff: 'd', fato: 'f', alternativa: 'a', evidencia: 'e', causa: 'tecnica', arquivos: ['docs/x.md'] } });
    assert.ok(r.ok, JSON.stringify(r));
    for (const [cmd, itens] of [[['proxima', '--vivos', '0'], (j) => j.acao.itens], [['fila', 'listar'], (j) => j.itens]]) {
      const item = itens(ok(c.cli(cmd))).find((i) => i.tipo === 'emenda');
      assert.match(item?.comando ?? '', /perguntar --task T1 /, cmd.join(' '));
    }
  });
});

describe('o abrir segue como era onde a pergunta do checkout não muda a resposta', () => {
  test('req-sem-trecho-pela-spec-de-b: o abrir de B, rodado do principal, procura o REQ na spec do checkout de B, não na de A', () => {
    const plano = { ...planoDe([{ ...TASKS[0], reqs: ['REQ-B-1'] }, { ...TASKS[1], reqs: ['REQ-A-1'] }], B), spec: 'docs/spec.md' };
    const c = cena({ plano });
    escreverJson(join(c.b, 'docs/spec.md'), '# Spec\n\n**REQ-B-1** só em B.\n');
    escreverJson(join(c.amb.dir, 'docs/spec.md'), '# Spec\n\n**REQ-A-1** só em A.\n');
    const avisos = (t) => (ok(c.cli(['abrir', t])).aviso ?? []).filter((a) => a.includes('sem parágrafo na spec'));
    assert.deepEqual(avisos('T1'), []);
    assert.equal(avisos('T2').length, 1);
  });

  test('contenda-antes-de-branch-existe: a branch da task existe sem worktree e a task espera outra entrega ⇒ contenda_externa; sem a espera, branch_existe', () => {
    for (const [segura, erro] of [[true, 'contenda_externa'], [false, 'branch_existe']]) {
      const c = cena();
      escreverJson(join(c.amb.entregas, 'plano.json'), planoDe([{ id: 'T1', deps: [], arquivos: ['src/t1.txt'], serial_com: [`${B}:T1`] }]));
      escreverJson(join(c.dirB, 'plano.json'), PLANO_B);
      ok(c.cli(['abrir', 'T1']));
      if (segura) ok(c.cli(['iniciar', 'T1', 'implementador']));
      g(c.amb.dir, 'branch', 'wt/GM-10-T1');
      const m = recusa(c.amb.cli(['abrir', 'T1']), erro);
      if (segura) tem(m, `${B}:T1`);
    }
  });

  test('contenda-antes-de-branch-existe: a task já aberta no principal, e a outra entrega que ela espera começa depois ⇒ o abrir repetido segue ok, ja_aberta', () => {
    const c = cena();
    escreverJson(join(c.amb.entregas, 'plano.json'), planoDe([{ id: 'T1', deps: [], arquivos: ['src/t1.txt'], serial_com: [`${B}:T1`] }, { id: 'T2', deps: [], arquivos: ['src/t2.txt'], serial_com: [`${B}:T1`] }]));
    escreverJson(join(c.dirB, 'plano.json'), PLANO_B);
    const um = ok(c.amb.cli(['abrir', 'T1']));
    ok(c.cli(['abrir', 'T1']));
    ok(c.cli(['iniciar', 'T1', 'implementador']));
    tem(recusa(c.amb.cli(['abrir', 'T2']), 'contenda_externa'), `${B}:T1`);
    const dois = ok(c.amb.cli(['abrir', 'T1']));
    assert.deepEqual([um.ja_aberta, dois.ja_aberta, dois.worktree], [undefined, true, um.worktree]);
  });
});

describe('mutacoes-fora-do-escopo: um arquivo só, no checkout da entrega', () => {
  const MUT = [{ nome: 'm1', arquivo: 'src/b1.txt', de: 'x', para: 'y', teste: 'grep -q x src/b1.txt' }];
  const planoMut = (id = B, arquivo = 'src/b1.txt') => planoDe([{ id: 'T1', deps: [], arquivos: [arquivo], mutacoes: MUT_FORA }], id);
  const preparar = (c) => { ok(c.cli(['abrir', 'T1'])); ok(c.cli(['iniciar', 'T1', 'implementador'])); };
  const de = (c, lista) => { const f = join(c.amb.tmpSistema, 'de.json'); escreverJson(f, lista); return f; };
  const cenaMut = (o = {}) => { const c = cena({ plano: planoMut(), ...o }); escreverJson(join(c.b, MUT_FORA), MUT); return c; };

  test('mutacoes-fora-do-escopo: o comando grava em B e nada em A; o revisor, o mutar e o integrar leem de lá', () => {
    const c = cenaMut();
    const outra = { ...MUT[0], nome: 'm2', para: 'z' };
    escreverJson(join(c.amb.dir, MUT_FORA), [{ ...MUT[0], de: 'nao existe' }]); // o da raiz reprovaria o gate
    const naRaiz = readFileSync(join(c.amb.dir, MUT_FORA), 'utf8');
    preparar(c);
    const r = ok(c.cli(['mutacoes', 'T1', '--de', de(c, [...MUT, outra])]));
    assert.deepEqual([r.gravado_em, r.checkout, r.total], ['checkout', c.b, 2]);
    assert.deepEqual(JSON.parse(readFileSync(join(c.b, MUT_FORA), 'utf8')), [...MUT, outra]);
    assert.equal(readFileSync(join(c.amb.dir, MUT_FORA), 'utf8'), naRaiz);
    c.commit('T1');
    ok(c.cli(['concluir', 'T1']));
    ok(c.cli(['iniciar', 'T1', 'revisor']));
    const m = ok(c.cli(['mutar', 'T1', 'm2']));
    assert.equal(m.resultados[0].resultado, 'morta');
    ok(c.cli(['veredito', 'T1', 'APROVADO', '1', '0', '0']));
    assert.deepEqual(ok(c.cli(['integrar', 'T1'])).mutacoes, { total: 2, mortas: 2 });
  });

  test('mutacoes-fora-do-escopo: sem o arquivo em B, o revisor e o mutar recusam dizendo o checkout, mesmo com um na raiz', () => {
    const c = cenaMut();
    escreverJson(join(c.amb.dir, MUT_FORA), MUT);
    c.concluir('T1');
    rmSync(join(c.b, MUT_FORA));
    tem(recusa(c.cli(['iniciar', 'T1', 'revisor']), 'mutacoes_invalidas'), `no checkout ${c.b}`);
    tem(recusa(c.cli(['mutar', 'T1', 'm1']), 'mutacoes_invalidas'), `no checkout ${c.b}`);
  });

  test('mutacoes-fora-do-escopo: a config que confere a lista é a de B (a recusa por banco sem restauro sai só com ela)', () => {
    const banco = { ...CONFIG_PADRAO, gates: { ...CONFIG_PADRAO.gates, banco: ['src/b1.txt'] } };
    const c = cenaMut({ configB: banco });
    escreverJson(join(c.b, 'harness.config.json'), CONFIG_PADRAO); // o abrir confere pela do commit e pela local: solta só para abrir
    const d = cenaMut({ configA: banco });
    preparar(d);
    ok(d.cli(['mutacoes', 'T1', '--de', de(d, [...MUT, { ...MUT[0], nome: 'm2' }])]), 'a de A não vale');
    escreverJson(join(c.b, 'harness.config.json'), banco);
    const m = recusa(c.cli(['mutacoes', 'T1', '--de', de(c, [...MUT, { ...MUT[0], nome: 'm2' }])]), 'mutacoes_invalidas');
    assert.match(m, /banco/);
  });

  test('mutacoes-fora-do-escopo: link no checkout de B que sai dele recusa, também se cai na raiz principal', () => {
    const c = cena({ plano: planoDe([{ ...TASKS[0], mutacoes: 'lig/mut.json' }], B) });
    mkdirSync(join(c.amb.dir, 'fora de b'));
    assert.equal(spawnSync('ln', ['-s', join(c.amb.dir, 'fora de b'), join(c.b, 'lig')]).status, 0);
    recusa(c.cli(['mutacoes', 'T1', '--de', de(c, MUT)]), 'caminho_fora_da_raiz');
    assert.equal(existsSync(join(c.amb.dir, 'fora de b', 'mut.json')), false);
  });

  test('mutacoes-fora-do-escopo: com a entrega no principal grava na raiz, como hoje, sem o campo checkout', () => {
    const amb = ambiente({ plano: planoMut('GM-10', 'src/t1.txt') });
    const lista = [{ ...MUT[0], arquivo: 'src/t1.txt', teste: 'grep -q x src/t1.txt' }];
    const r = ok(amb.cli(['mutacoes', 'T1', '--de', de({ amb }, lista)]));
    assert.deepEqual([r.gravado_em, 'checkout' in r], ['raiz', false]);
    assert.deepEqual(JSON.parse(readFileSync(join(amb.dir, MUT_FORA), 'utf8')), lista);
  });
});

describe('que plano vale', () => {
  const SO = (id) => planoDe([{ id, deps: [], arquivos: [`src/${id.toLowerCase()}.txt`] }], B);
  const despacha = (j) => { assert.equal(j.acao.tipo, 'despachar', JSON.stringify(j)); return j.acao.itens.map((i) => i.task); };
  const avisoDoPlano = (j) => (j.aviso ?? []).filter((a) => a.startsWith('plano lido'));

  for (const vence of ['b', 'raiz']) {
    test(`plano-mais-recente: plano.json diferente nos dois, o de ${vence} commitado depois ⇒ vale ele, com 1 aviso, no proxima, no abrir e na recusa`, () => {
      const c = cena();
      const [novo, velho] = ['2026-03-01T00:00:00Z', '2026-02-01T00:00:00Z'];
      commitarPlano(c.b, SO('T7'), vence === 'b' ? novo : velho);
      commitarPlano(c.amb.dir, SO('T8'), vence === 'b' ? velho : novo);
      const [certa, errada] = vence === 'b' ? ['T7', 'T8'] : ['T8', 'T7'];
      const [lido, outro] = vence === 'b' ? [c.b, c.amb.dir] : [c.amb.dir, c.b];
      const aviso = `plano lido: o de ${lido}, de commit mais recente; o plano.json de ${outro} difere`;
      const p = ok(c.cli(['proxima', '--vivos', '0']));
      assert.deepEqual(despacha(p), [certa]);
      assert.deepEqual(avisoDoPlano(p), [aviso]);
      const r = c.cli(['abrir', errada]);
      recusa(r, 'task_fora_do_plano');
      assert.deepEqual(avisoDoPlano(r.j), [aviso], 'a recusa por outro motivo também diz que plano leu');
      const ab = ok(c.cli(['abrir', certa]));
      assert.deepEqual(avisoDoPlano(ab), [aviso]);
      assert.equal(ab.base, RAMO_B, 'o plano da raiz não muda onde a task abre');
    });
  }

  test('plano-mais-recente: o escopo do gate é o do plano lido: o arquivo que só o outro plano permite reprova, o do lido entra', () => {
    const plano = (arquivo) => planoDe([{ id: 'T1', deps: [], arquivos: [arquivo] }], B);
    for (const [doLido, passa] of [['src/b1.txt', true], ['src/outro.txt', false]]) {
      const c = cena();
      commitarPlano(c.b, plano(doLido), '2026-03-01T00:00:00Z');
      commitarPlano(c.amb.dir, plano(passa ? 'src/outro.txt' : 'src/b1.txt'), '2026-02-01T00:00:00Z');
      c.aprovar('T1');
      const r = c.cli(['integrar', 'T1']);
      if (passa) ok(r); else recusa(r, 'gate_reprovado');
    }
  });

  test('plano-mais-recente: empate (o de B sem commit) ⇒ o da raiz, com o aviso da leitura', () => {
    const c = cena({ plano: SO('T7') });
    escreverJson(join(c.dirB, 'plano.json'), SO('T8'));
    const p = ok(c.cli(['proxima', '--vivos', '0']));
    assert.deepEqual(despacha(p), ['T8']);
    assert.equal(avisoDoPlano(p).length, 1);
    tem(avisoDoPlano(p)[0], `plano lido: o de ${c.amb.dir}`, c.b);
  });

  test('plano-mais-recente: toda recusa do plano lido de B diz o checkout; igual nos dois, nenhum aviso', () => {
    const t = (x) => planoDe([{ ...TASKS[0], ...x }], B);
    const planos = ['{', { entrega: B }, planoDe(TASKS, 'GM-21'), t({ id: 'T 1' }), planoDe([TASKS[0], { ...TASKS[1], id: 't1' }], B), planoDe([TASKS[0], { ...TASKS[1], id: 'T-1' }], B), t({ arquivos: [] }), t({ arquivos: ['src/*.txt'] })];
    const ditos = planos.map((plano) => recusa(cena({ plano }).cli(['proxima', '--vivos', '0']), 'plano_invalido'));
    for (const m of ditos) assert.match(m, / no checkout .*wt b$/, m);
    tem(ditos[5], 'tasks T1 e T-1 colidem (mesmo nome de banco)');
    for (const m of ditos.slice(0, 3)) assert.ok(m.startsWith(REL_B), `o caminho é o de dentro do checkout de B: ${m}`);
    const c = cena();
    rmSync(join(c.dirPlano, 'plano.json'));
    mkdirSync(join(c.dirPlano, 'plano.json'));
    const ausente = recusa(c.cli(['proxima', '--vivos', '0']), 'plano_ausente');
    if (process.getuid?.() !== 0) {
      const fechado = cena();
      chmodSync(join(fechado.dirPlano, 'plano.json'), 0o000);
      assert.equal(recusa(fechado.cli(['proxima', '--vivos', '0']), 'plano_invalido'), `${REL_B} ilegível (EACCES) no checkout ${fechado.b}`);
    }
    assert.ok(ausente.startsWith(`${REL_B} não existe`), ausente);
    const iguais = cena();
    escreverJson(join(iguais.dirB, 'plano.json'), PLANO_B);
    assert.deepEqual(avisoDoPlano(ok(iguais.cli(['proxima', '--vivos', '0']))), []);
  });

  test('proxima-com-plano-so-na-raiz: rodado do secundário responde despachar, como hoje, sem aviso', () => {
    const c = cena({ onde: 'raiz' });
    const p = ok(c.amb.cli(['proxima', '--vivos', '0'], { cwd: c.b }));
    assert.deepEqual([despacha(p), 'aviso' in p], [['T1', 'T2'], false], JSON.stringify(p.aviso));
  });

  test('id-fora-da-forma-nao-vira-caminho: com a pasta do diário em _sem-id o plano é o dela, nunca o do caminho que o id formaria', () => {
    const amb = ambiente({ plano: null });
    escreverJson(join(amb.dir, 'plano.json'), planoDe(TASKS, '../..'));
    const c = { raiz: amb.dir, entrega: '../..', dirEntrega: diario.dirEntrega(amb.dir, '../..') };
    assert.throws(() => carregarPlano(c), (e) => e.erro === 'plano_ausente' && e.message.startsWith('.harness/entregas/_sem-id/plano.json'));
  });
});

describe('sem checkout único', () => {
  const DIZ = `nenhum checkout tem a branch da entrega ${B}`;

  test('sem-checkout-le-e-nao-abre: nenhum checkout tem B ⇒ proxima lê a raiz sem aviso; abrir e integrar recusam com os códigos de hoje e a saída, que seguida funciona', () => {
    const c = cena({ onde: 'raiz' });
    c.aprovar('T1');
    g(c.amb.dir, 'worktree', 'remove', c.b);
    const p = ok(c.cli(['proxima', '--vivos', '0']));
    assert.equal(p.acao.tipo, 'integrar', JSON.stringify(p));
    assert.equal('aviso' in p, false, JSON.stringify(p.aviso));
    const antes = estado(c);
    const saida = `ponha a branch da ${B} num checkout (git worktree add <pasta> ${RAMO_B}) e repita`;
    tem(recusa(c.cli(['abrir', 'T2']), 'base_fora_da_entrega'), DIZ, `o principal está em ${RAMO_A}`, saida);
    const i = c.cli(['integrar', 'T1']);
    tem(recusa(i, 'base_divergente'), DIZ, saida);
    assert.deepEqual([i.j.merge, i.j.evento], [false, false]);
    tem(recusa(c.cli(['integrar', 'T1'], { extra: { GIT_FALHAR: '--format=%(refname:short)' } }), 'base_divergente'), `<branch da ${B}>`); // o git que não lista as branches não muda o código
    assert.deepEqual(estado(c), antes);
    g(c.amb.dir, 'worktree', 'add', '-q', c.b, RAMO_B);
    ok(c.cli(['abrir', 'T2']), 'a saída da mensagem');
    ok(c.cli(['integrar', 'T1']), 'a saída da mensagem');
  });

  test('sem-checkout-le-e-nao-abre: o responder lê o plano de B no secundário (2a) e na raiz: com plano a entrega é identificada e a nota de assunto não vira pergunta', () => {
    const responder = (c, cwd) => {
      const r = spawnSync(process.execPath, [join(AQUI, '..', 'scripts', 'responder.mjs')], {
        encoding: 'utf8', cwd, env: { ...c.amb.env, CLAUDE_CODE_SESSION_ID: undefined },
        input: JSON.stringify({ session_id: 'S-dono', cwd, hook_event_name: 'UserPromptExpansion', command_name: 'gabarito-mestre:responder', command_args: 'loop:1 1', command_source: 'plugin' }),
      });
      assert.equal(r.status, 0, r.stderr);
      return r.stdout.trim() === '' ? {} : JSON.parse(r.stdout);
    };
    const nota = (c) => assert.ok(diario.append(c.dirB, 'loop', { ts: '2026-01-01T00:00:01.000Z', autor: 't@t', sessao: 'loop', agente: 'orquestrador', tipo: 'nota', dados: { tipo: 'assunto', texto: 'assunto de B' } }).ok);
    for (const onde of ['b', 'raiz']) {
      const c = cena({ onde });
      nota(c);
      const r = responder(c, c.b);
      assert.equal(r.decision, 'block', JSON.stringify(r));
      assert.match(r.reason, /inexistente: não há pergunta aberta loop:1/);
      rmSync(join(c.dirPlano, 'plano.json'));
      assert.doesNotMatch(String(responder(c, c.b).reason), /inexistente/, 'controle: sem plano a nota é pergunta');
    }
  });

  test('entrega-terminada-pelo-plano-do-secundario: o aprovar sem argumento conta B como terminada pelo plano que só está no secundário', () => {
    const c = cena({ plano: planoDe([TASKS[0]], B) });
    const sha = 'a'.repeat(40);
    [['task.iniciada', { task: 'T1', papel: 'implementador' }], ['task.concluida', { task: 'T1', sha }], ['review.veredito', { task: 'T1', veredito: 'APROVADO', rodada: 1, blocker: 0, major: 0 }], ['task.integrada', { task: 'T1', sha }]]
      .forEach(([tipo, dados], i) => assert.ok(diario.append(c.dirB, 'loop', { ts: `2026-01-01T00:00:0${i}.000Z`, autor: 't@t', sessao: 'loop', agente: 'orquestrador', tipo, dados }).ok));
    g(c.amb.dir, 'checkout', '-q', '-b', 'sem-entrega');
    const r = spawnSync(process.execPath, [join(AQUI, '..', 'scripts', 'aprovar-spec.mjs')], {
      encoding: 'utf8', cwd: c.amb.dir, env: c.amb.env,
      input: JSON.stringify({ session_id: 'S-dono', cwd: c.amb.dir, hook_event_name: 'UserPromptExpansion', command_name: 'gabarito-mestre:aprovar', command_args: '', command_source: 'plugin' }),
    });
    const { reason } = JSON.parse(r.stdout);
    assert.doesNotMatch(reason, /GM-20/, reason);
    assert.match(reason, /1 já terminada/);
  });

  test('dois-secundarios: B em 2 secundários ⇒ proxima lê a raiz com aviso da lista; abrir e integrar recusam com a lista; com um só, funciona', () => {
    const c = cena({ onde: 'raiz' });
    c.aprovar('T1');
    c.b2 = join(c.base, 'wt b2');
    g(c.amb.dir, 'worktree', 'add', '-q', '-b', 'fix/GM-20-c', c.b2, RAMO_B);
    const lista = [`em 2 checkouts`, `${c.b} em ${RAMO_B}`, `${c.b2} em fix/GM-20-c`];
    const p = ok(c.cli(['proxima', '--vivos', '0']));
    assert.equal(p.acao.tipo, 'integrar');
    assert.equal(p.aviso?.length, 1, JSON.stringify(p.aviso));
    tem(p.aviso[0], ...lista, 'leio da raiz principal');
    const antes = estado(c);
    const r = c.cli(['abrir', 'T2']);
    tem(recusa(r, 'base_fora_da_entrega'), ...lista, 'deixe a branch dela em um só', 'e repita');
    assert.doesNotMatch(JSON.stringify(r.j.aviso ?? []), /em 2 checkouts/, 'a lista sai 1 vez');
    tem(recusa(c.cli(['integrar', 'T1']), 'base_divergente'), ...lista, 'e repita');
    assert.deepEqual(estado(c), antes);
    g(c.amb.dir, 'worktree', 'remove', c.b2);
    ok(c.cli(['integrar', 'T1']), 'a saída da mensagem');
  });

  test('dois-secundarios: o plano que falta na raiz recusa plano_ausente com a lista', () => {
    const c = cena({ n: 2 });
    tem(recusa(c.cli(['proxima', '--vivos', '0']), 'plano_ausente'), 'em 2 checkouts', c.b, c.b2);
  });

  for (const n of [0, 2]) {
    test(`principal-em-head-solto: ${n === 0 ? 'nenhum secundário' : '2 secundários, com a lista'} ⇒ abrir e integrar dão principal_sem_branch, sem efeito`, () => {
      const c = cena({ onde: 'raiz' });
      c.aprovar('T1');
      if (n === 0) g(c.amb.dir, 'worktree', 'remove', c.b);
      else g(c.amb.dir, 'worktree', 'add', '-q', '-b', 'fix/GM-20-c', join(c.base, 'wt b2'), RAMO_B);
      g(c.amb.dir, 'checkout', '-q', '--detach');
      const antes = estado(c);
      const partes = n === 0 ? ['HEAD solto', DIZ] : ['HEAD solto', 'em 2 checkouts', c.b];
      tem(recusa(c.cli(['abrir', 'T2']), 'principal_sem_branch'), ...partes);
      const i = c.cli(['integrar', 'T1']);
      tem(recusa(i, 'principal_sem_branch'), ...partes);
      assert.deepEqual([i.j.merge, i.j.evento], [false, false]);
      assert.deepEqual(estado(c), antes);
    });
  }

  test('secundario-em-head-solto: o único checkout de B parado num rebase ⇒ abrir recusa base_fora_da_entrega e diz onde ele está', () => {
    const c = cena({ onde: 'raiz' });
    g(c.b, 'checkout', '-q', '--detach');
    tem(recusa(c.cli(['abrir', 'T1']), 'base_fora_da_entrega'), `em HEAD solto (rebase parado?): ${c.b}`);
  });

  for (const n of [0, 2]) {
    test(`fechar-entrega-sem-checkout: ${n} secundários com B ⇒ fecha, worktree e branch fora, como hoje`, () => {
      const c = cena({ onde: 'raiz' });
      ok(c.cli(['abrir', 'T1']));
      if (n === 0) g(c.amb.dir, 'worktree', 'remove', c.b);
      else g(c.amb.dir, 'worktree', 'add', '-q', '-b', 'fix/GM-20-c', join(c.base, 'wt b2'), RAMO_B);
      g(c.amb.dir, 'merge', '-q', '--ff-only', RAMO_B); // B mesclada no principal
      const a = foto(c.amb.dir);
      const f = ok(c.cli(['fechar', 'T1']));
      assert.deepEqual([f.removida, f.branch_removida, existsSync(c.wt('T1')), c.temBranch('T1')], [true, true, false, false], JSON.stringify(f));
      assert.deepEqual(foto(c.amb.dir), a);
    });
  }
});

describe('a branch da task sai pelo checkout de B', () => {
  test('fechar-sem-commit-solta-a-branch: a branch de B sem commit próprio sai, e reabrir não dá branch_existe', () => {
    const c = cena();
    ok(c.cli(['abrir', 'T1']));
    const f = ok(c.cli(['fechar', 'T1']));
    assert.deepEqual([f.branch_removida, c.temBranch('T1')], [true, false], JSON.stringify(f));
    ok(c.cli(['abrir', 'T1']), 'reabrir');
  });

  test('abrir-desfaz-no-secundario: o banco que falha depois do worktree add ⇒ a branch criada sai, e abrir de novo passa', () => {
    const c = cena();
    escreverJson(join(c.b, 'harness.config.json'), { ...CONFIG_PADRAO, db: { psql: [process.execPath, c.amb.psql], template: 'gm_tpl' } });
    g(c.b, 'commit', '-qam', 'chore(GM-20): db');
    writeFileSync(c.amb.estado, JSON.stringify({ dbs: { postgres: {}, gm_tpl: { comment: marcaPronto('S1'), template: true } } }));
    const antes = estado(c);
    const r = c.cli(['abrir', 'T1'], { extra: { FAKE_FAIL: '^CREATE DATABASE' } });
    recusa(r, 'banco_falhou');
    assert.deepEqual([r.j.desfeito, r.j.restos], [true, []], r.out);
    assert.deepEqual(estado(c), antes);
    ok(c.cli(['abrir', 'T1']));
  });
});

/** `NODE_OPTIONS` que anota em `$VISTO` o prazo pedido em cada `git worktree list` (`undefined`: sem prazo). */
const ANOTA_PRAZOS = `--import=data:text/javascript,${encodeURIComponent(`import cp from 'node:child_process'; import fs from 'node:fs'; import { syncBuiltinESMExports } from 'node:module';
const real = cp.execFileSync;
cp.execFileSync = (cmd, args, o) => { if (Array.isArray(args) && args.includes('list')) fs.appendFileSync(process.env.VISTO, String(o?.timeout) + '\\n'); return real(cmd, args, o); };
syncBuiltinESMExports();`)}`;

describe('hooks-do-dono-no-prazo: a lista de worktrees lenta', () => {
  const AVISO = 'git worktree list falhou (ETIMEDOUT): leio da raiz';
  const FACA = 'confira o git e, se há plano da entrega em outro checkout, confira o resultado.';
  const VALEU = `o comando valeu com o plano da raiz; ${FACA}`;
  const id = (i) => `GM-${20 + i}`;
  /** Principal fora de qualquer entrega e `n` entregas com o plano na raiz. O git de mentira demora 2 s em `worktree list` (sem `SA`) e o resto responde na hora. `loop:1` é dúvida na 1ª entrega e um desvio nas outras. */
  function lenta(n) {
    const amb = ambiente({ branch: 'sem-entrega', plano: null });
    escreverJson(join(amb.dir, 'docs/spec.md'), '# Spec\n');
    const dir = (i) => join(amb.dir, '.harness', 'entregas', id(i));
    for (let i = 0; i < n; i += 1) {
      escreverJson(join(dir(i), 'plano.json'), { ...planoDe(TASKS, id(i)), spec: 'docs/spec.md' });
      const [tipo, dados] = i === 0 ? ['nota', { tipo: 'duvida', texto: 'Qual?', opcoes: ['um aqui', 'dois aqui'] }] : ['desvio', { task: 'T1', req: 'REQ-B-1', evidencia: 'e', arquivos: ['src/b1.txt'], causa: 'tecnica' }];
      assert.ok(diario.append(dir(i), 'loop', { ts: '2026-01-01T00:00:01.000Z', autor: 't@t', sessao: 'loop', agente: 'orquestrador', tipo, dados }).ok);
    }
    const base = novoTmp('t8 h-');
    const bin = join(base, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'git'), `#!/bin/bash\nif [[ "$*" == *"worktree list"* && -z "$SA" ]]; then sleep 2; fi\nexec "${GIT_REAL}" "$@"\n`, { mode: 0o755 });
    const visto = join(base, 'prazos');
    const env = { ...amb.env, PATH: `${bin}:${amb.env.PATH}`, NODE_OPTIONS: ANOTA_PRAZOS, VISTO: visto, CLAUDE_CODE_SESSION_ID: undefined };
    const hook = (script, comando, args, extra = {}) => {
      writeFileSync(visto, '');
      const r = spawnSync(process.execPath, [join(AQUI, '..', 'scripts', script)], {
        encoding: 'utf8', cwd: amb.dir, env: { ...env, ...extra },
        input: JSON.stringify({ session_id: 'S-dono', cwd: amb.dir, hook_event_name: 'UserPromptExpansion', command_name: `gabarito-mestre:${comando}`, command_args: args, command_source: 'plugin' }),
      });
      assert.equal(r.status, 0, r.stderr);
      return { j: JSON.parse(r.stdout), prazos: readFileSync(visto, 'utf8').trim().split('\n') };
    };
    return { amb, dir, env, visto, hook, tipos: (i) => diario.ler(dir(i)).map((e) => e.tipo).sort() };
  }

  for (const n of [1, 3, 6]) {
    test(`hooks-do-dono-no-prazo: responder com ${n} entrega(s) ⇒ 1 pergunta de 1 s, a resposta gravada pelo plano da raiz, com o aviso`, () => {
      const h = lenta(n);
      const { j, prazos } = h.hook('responder.mjs', 'responder', 'loop:1 1');
      assert.deepEqual(prazos, ['1000'], JSON.stringify(j));
      assert.deepEqual(j, { systemMessage: `Resposta registrada na GM-20: um aqui (pergunta: "Qual?"). Aviso: ${AVISO}; ${VALEU}` });
      assert.deepEqual(h.tipos(0), ['dono.resposta', 'nota']);
      const outra = h.hook('responder.mjs', 'responder', 'loop:1 1');
      assert.deepEqual([outra.prazos, outra.j.decision], [['1000'], 'block']);
      tem(outra.j.reason, 'já foi respondida', `. Aviso: ${AVISO}; ${FACA}`);
    });

    test(`hooks-do-dono-no-prazo: aprovar sem argumento com ${n} entrega(s) ⇒ 1 pergunta de 1 s, a lista inteira, com o aviso`, () => {
      const { j, prazos } = lenta(n).hook('aprovar-spec.mjs', 'aprovar', '');
      assert.deepEqual(prazos, ['1000'], JSON.stringify(j));
      tem(j.reason, 'entrega_nao_inferida', ...Array.from({ length: n }, (_, i) => `${id(i)} (/gabarito-mestre:aprovar ${id(i)})`));
      assert.ok(j.reason.endsWith(`. Aviso: ${AVISO}; ${FACA}`), j.reason);
    });

    test(`hooks-do-dono-no-prazo: aprovar <id> com ${n} entrega(s) ⇒ a pergunta do checkout da spec, como antes, e 1 de 1 s; aprova pelo plano da raiz, com o aviso`, () => {
      const h = lenta(n);
      const { j, prazos } = h.hook('aprovar-spec.mjs', 'aprovar', 'GM-20');
      assert.deepEqual(prazos, ['undefined', '1000'], JSON.stringify(j));
      assert.ok(j.systemMessage?.startsWith('Spec docs/spec.md aprovada pelo dono [entrega GM-20') && j.systemMessage.endsWith(`]. Aviso: ${AVISO}; ${VALEU}`), JSON.stringify(j));
      assert.deepEqual(h.tipos(0), ['nota', 'spec.aprovada']);
    });
  }

  test('hooks-do-dono-no-prazo: sem secundário com o id da entrega na branch, a leitura do plano só soma a lista; com um, também o config de origin', () => {
    const conta = (preparar) => {
      const c = cena({ onde: 'raiz', n: 0 });
      g(c.amb.dir, 'worktree', 'add', '-q', '-b', `wt/${B}-T1`, c.wt('T1'));
      preparar(c);
      const antes = { ...process.env };
      Object.assign(process.env, c.amb.env);
      writeFileSync(c.amb.gitLog, '');
      esquecerWorktrees();
      try { assert.equal(carregarPlano({ raiz: c.amb.dir, entrega: B, dirEntrega: c.dirB }).entrega, B); } finally {
        for (const k of Object.keys(process.env)) if (!(k in antes)) delete process.env[k];
        Object.assign(process.env, antes);
        esquecerWorktrees();
      }
      return c.amb.gitChamadas().map((l) => (l.includes('worktree list') ? 'lista' : 'origin'));
    };
    assert.deepEqual(conta(() => {}), ['lista']);
    assert.deepEqual(conta((c) => g(c.amb.dir, 'worktree', 'add', '-q', '--detach', c.b)), ['lista']);
    const comBranch = (nome) => conta((c) => g(c.amb.dir, 'worktree', 'add', '-q', '-b', nome, c.b));
    for (const nome of ['solta', 'fix/GM-201-x', 'GM-20/outra', 'fix/x-GM-20']) assert.deepEqual(comBranch(nome), ['lista'], nome);
    for (const nome of ['fix/GM-20-c', 'GM-20', 'a/b/GM-20']) assert.deepEqual(comBranch(nome), ['lista', 'origin'], nome);
  });

  test('hooks-do-dono-no-prazo: com o git são, nenhum aviso; a recusa que já traz a causa não a repete', () => {
    const h = lenta(1);
    const sa = h.hook('aprovar-spec.mjs', 'aprovar', '', { SA: '1' });
    assert.deepEqual([sa.prazos, sa.j.reason.includes('Aviso')], [['1000'], false], sa.j.reason);
    assert.deepEqual(h.hook('responder.mjs', 'responder', 'loop:1 1', { SA: '1' }).j, { systemMessage: 'Resposta registrada na GM-20: um aqui (pergunta: "Qual?").' });
    writeFileSync(join(h.dir(0), 'plano.json'), '{');
    const { j } = h.hook('aprovar-spec.mjs', 'aprovar', 'GM-20');
    assert.equal(j.reason.split('git worktree list falhou').length, 2, j.reason);
    assert.ok(j.reason.endsWith(`]. Aviso: ${FACA}`), j.reason);
    tem(j.reason, 'plano_invalido');
  });

  test('hooks-do-dono-no-prazo: importados em processo, o responder e o aprovar não mudam o prazo de ninguém, e a falha de uma chamada não passa à seguinte', () => {
    for (const [script, comando, args, bom] of [['responder.mjs', 'responder', 'loop:1 9', 'opcao_fora'], ['aprovar-spec.mjs', 'aprovar', '', 'entrega_nao_inferida']]) {
      const h = lenta(3);
      writeFileSync(h.visto, '');
      const codigo = `const { decidir } = await import(${JSON.stringify(new URL(`../scripts/${script}`, import.meta.url).href)});
const { esquecerWorktrees } = await import(${JSON.stringify(new URL('../lib/base-entrega.mjs', import.meta.url).href)});
const pede = async () => { esquecerWorktrees(); process.stdout.write(JSON.stringify(await decidir(process.env.PEDIDO)) + String.fromCharCode(10)); };
await pede(); delete process.env.GIT_FALHAR; await pede();
esquecerWorktrees(); await decidir(process.env.PEDIDO, undefined, { orcamentoMs: 60000 }); await pede();`;
      const pedido = JSON.stringify({ session_id: 'S-dono', cwd: h.amb.dir, command_name: `gabarito-mestre:${comando}`, command_args: args });
      const r = spawnSync(process.execPath, ['--input-type=module', '-e', codigo], { encoding: 'utf8', cwd: h.amb.dir, env: { ...h.env, PATH: h.amb.env.PATH, GIT_FALHAR: 'worktree list', PEDIDO: pedido } });
      assert.equal(r.status, 0, r.stderr);
      const [um, dois] = r.stdout.trim().split('\n').map((l) => JSON.parse(l).reason);
      tem(um, bom, 'Aviso: git worktree list falhou');
      tem(dois, bom);
      assert.equal(dois.includes('Aviso'), false, dois);
      assert.deepEqual(readFileSync(h.visto, 'utf8').trim().split('\n'), ['5000', '5000', '60000', '5000'], 'o orçamento de uma chamada não passa à seguinte');
    }
  });

  test('hooks-do-dono-no-prazo: a falha lembrada é de uma raiz só, e a resposta boa a apaga', () => {
    const [um, dois] = [cena(), cena()];
    const c = (x) => ({ raiz: x.amb.dir, entrega: B, dirEntrega: x.dirB });
    const antes = { ...process.env };
    const mudo = (e) => e.erro === 'plano_ausente' && e.message.includes('git worktree list falhou');
    Object.assign(process.env, um.amb.env, { GIT_FALHAR: 'worktree list' });
    try {
      esquecerWorktrees();
      assert.throws(() => carregarPlano(c(um)), mudo);
      delete process.env.GIT_FALHAR;
      writeFileSync(um.amb.gitLog, '');
      assert.throws(() => carregarPlano(c(um), { lembrar: true }), mudo);
      assert.throws(() => carregarPlano({ raiz: um.amb.dir, entrega: 'GM-21', dirEntrega: join(dirname(um.dirB), 'GM-21') }, { lembrar: true }), mudo, 'nem para outra entrega');
      assert.equal(um.amb.gitChamadas().some((l) => l.includes('worktree list')), false, 'a falha lembrada não pergunta');
      const entrega = (x, o) => { try { return carregarPlano(c(x), o).entrega; } catch (e) { return e.erro; } };
      assert.equal(entrega(dois, { lembrar: true }), B, 'outra raiz pergunta');
      assert.equal(entrega(um), B, 'quem não pede a lembrança pergunta');
      assert.equal(entrega(um, { lembrar: true }), B);
    } finally {
      for (const k of Object.keys(process.env)) if (!(k in antes)) delete process.env[k];
      Object.assign(process.env, antes);
      esquecerWorktrees();
    }
  });

  test('hooks-do-dono-no-prazo: a falha que outra leitura do processo guardou durante o gate se apaga antes do merge ⇒ pergunta de novo e integra', async () => {
    const c = cena();
    c.aprovar('T1');
    const r = await integrarNoMeio(c, () => {
      process.env.GIT_FALHAR = 'worktree list';
      esquecerWorktrees();
      assert.throws(() => carregarPlano({ raiz: c.amb.dir, entrega: B, dirEntrega: c.dirB }), (e) => e.erro === 'plano_ausente');
      delete process.env.GIT_FALHAR;
    });
    assert.equal(r.ok, true, JSON.stringify(r));
  });
});

/**
 * `NODE_OPTIONS` com o relógio de mentira: `performance.now` só anda com o git, que custa o que `$RITMO` diz (`{ms, so: {<trecho>: ms ou [1ª vez, 2ª, …]}, falha: <trecho>}`) e é cortado no prazo pedido, sem esperar.
 * O git real roda sem prazo: máquina carregada não muda o resultado. Anota cada chamada em `$VISTO`; `procura`: a que acha o plano entre os checkouts.
 */
const RELOGIO = `--import=data:text/javascript,${encodeURIComponent(`import cp from 'node:child_process'; import fs from 'node:fs'; import { syncBuiltinESMExports } from 'node:module';
const ritmo = JSON.parse(process.env.RITMO); const so = Object.entries(ritmo.so ?? {}); const real = cp.execFileSync; let agora = 0;
performance.now = () => agora;
cp.execFileSync = (cmd, args, o) => {
  if (cmd !== 'git') return real(cmd, args, o);
  const linha = args.join(' ');
  let custo = so.find(([trecho]) => linha.includes(trecho))?.[1] ?? ritmo.ms;
  if (Array.isArray(custo)) custo = custo.length > 1 ? custo.shift() : custo[0];
  const prazo = o?.timeout ?? null;
  const cortado = prazo !== null && custo > prazo;
  const ms = cortado ? prazo : custo;
  agora += ms;
  fs.appendFileSync(process.env.VISTO, JSON.stringify({ linha, prazo, ms, cortado, procura: new Error().stack.split(String.fromCharCode(10)).some((x) => !x.includes('data:') && /base-entrega[.]mjs|dataDoPlano/.test(x)) }) + String.fromCharCode(10));
  if (cortado) throw Object.assign(new Error('prazo'), { code: 'ETIMEDOUT' });
  if (ritmo.falha !== undefined && linha.includes(ritmo.falha)) throw Object.assign(new Error('falha'), { status: 1, stderr: 'falha injetada' });
  return real(cmd, args, { ...o, timeout: undefined });
};
syncBuiltinESMExports();`)}`;

describe('hooks-do-dono-no-prazo: a escolha do plano entre os checkouts', () => {
  const FACA = 'confira o git e, se há plano da entrega em outro checkout, confira o resultado.';
  const NAO_COUBE = 'a procura do plano entre os checkouts não coube em 1 s: leio da raiz';
  const id = (i) => `GM-${20 + i}`;
  const rel = (i) => join('.harness', 'entregas', id(i), 'plano.json');
  const commitar = (dir, i, plano, quando) => {
    escreverJson(join(dir, rel(i)), plano);
    g(dir, 'add', '-f', rel(i));
    const r = spawnSync('git', ['-C', dir, 'commit', '-q', '-m', 'docs: plano'], { encoding: 'utf8', env: { ...process.env, GIT_COMMITTER_DATE: quando, GIT_AUTHOR_DATE: quando } });
    assert.equal(r.status, 0, r.stderr);
  };
  /**
   * Principal fora de qualquer entrega; `n` entregas, cada uma com o plano commitado na raiz (T1 e T2, spec `docs/spec.md`) e, depois, no secundário dela: `difere` (só a T1, spec `docs/spec-b.md`) ou igual.
   * A T1 está cortada no diário: pelo plano do secundário a entrega terminou, pelo da raiz falta a T2. `loop:1` é a dúvida na 1ª entrega.
   */
  function disputa({ n = 1, difere = true, origin = true } = {}) {
    const amb = ambiente({ branch: 'sem-entrega', plano: null });
    rmSync(amb.entregas, { recursive: true }); // a pasta vazia da GM-10 entraria na lista
    if (origin) comOrigin(amb, {});
    for (const s of ['spec.md', 'spec-b.md']) escreverJson(join(amb.dir, 'docs', s), '# Spec\n');
    g(amb.dir, 'add', 'docs');
    g(amb.dir, 'commit', '-q', '-m', 'docs: specs');
    const base = novoTmp('t8 d-');
    for (let i = 0; i < n; i += 1) {
      const daRaiz = { ...planoDe(TASKS, id(i)), spec: 'docs/spec.md' };
      const b = join(base, `wt ${i}`);
      g(amb.dir, 'worktree', 'add', '-q', '-b', `fix/${id(i)}-b`, b);
      commitar(amb.dir, i, daRaiz, '2026-02-01T00:00:00Z');
      commitar(b, i, difere ? { ...planoDe(TASKS.slice(0, 1), id(i)), spec: 'docs/spec-b.md' } : daRaiz, '2026-03-01T00:00:00Z');
      const eventos = [['task.fora', { task: 'T1', como: 'cortada', motivo: 'fica fora', origem: 'dono' }]];
      if (i === 0) eventos.unshift(['nota', { tipo: 'duvida', texto: 'Qual?', opcoes: ['um aqui', 'dois aqui'] }]);
      for (const [k, [tipo, dados]] of eventos.entries()) assert.ok(diario.append(join(amb.dir, dirname(rel(i))), 'loop', { ts: `2026-01-01T00:00:0${k + 1}.000Z`, autor: 't@t', sessao: 'loop', agente: 'orquestrador', tipo, dados }).ok);
    }
    const visto = join(base, 'visto');
    const hook = (comando, args, ritmo, extra = {}, cwd = amb.dir) => {
      writeFileSync(visto, '');
      writeFileSync(amb.gitLog, '');
      const r = spawnSync(process.execPath, [join(AQUI, '..', 'scripts', comando === 'aprovar' ? 'aprovar-spec.mjs' : 'responder.mjs')], {
        encoding: 'utf8', cwd, env: { ...amb.env, NODE_OPTIONS: RELOGIO, RITMO: JSON.stringify(ritmo), VISTO: visto, CLAUDE_CODE_SESSION_ID: undefined, ...extra },
        input: JSON.stringify({ session_id: 'S-dono', cwd, hook_event_name: 'UserPromptExpansion', command_name: `gabarito-mestre:${comando}`, command_args: args, command_source: 'plugin' }),
      });
      assert.equal(r.status, 0, r.stderr);
      const chamadas = readFileSync(visto, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
      const j = JSON.parse(r.stdout);
      const soma = (l) => l.reduce((s, x) => s + x.ms, 0);
      const nome = ({ linha }) => (linha.startsWith('worktree list') ? 'lista' : linha.startsWith('log ') ? 'data' : /for-each-ref|show/.test(linha) ? 'origin' : linha);
      const procura = chamadas.filter((x) => x.procura);
      return { texto: j.systemMessage ?? j.reason, ok: j.systemMessage !== undefined, procura: procura.map((x) => `${nome(x)}:${x.prazo}`), gasto: soma(procura), fora: amb.gitChamadas().length - procura.filter((x) => !x.cortado).length }; // o git que rodou: o cortado no prazo não roda
    };
    return { amb, hook, wt: (i) => join(base, `wt ${i}`) };
  }
  /** As 4 formas do comando, com o que cada uma diz quando o plano é o do secundário e quando é o da raiz. A que grava por último não muda a leitura da anterior. */
  const FORMAS = (n) => {
    const lista = Array.from({ length: n }, (_, i) => `${id(i)} (/gabarito-mestre:aprovar ${id(i)})`).join(', ');
    return [
      ['responder', 'loop:1 9', false, 'opcao_fora', 'opcao_fora'],
      ['aprovar', '', false, `nenhuma em curso; ${n} já terminada${n === 1 ? '' : 's'}`, `entregas sem spec aprovada: ${lista}`],
      ['responder', 'loop:1 1', true, 'Resposta registrada na GM-20: um aqui', 'Resposta registrada na GM-20: um aqui'],
      ['aprovar', 'GM-20', true, 'Spec docs/spec-b.md aprovada', 'Spec docs/spec.md aprovada'],
    ];
  };

  for (const [n, difere, origin] of [[1, true, true], [3, true, false], [6, true, true], [6, true, false], [1, false, false], [3, false, true]]) {
    test(`hooks-do-dono-no-prazo: git de 20 ms, ${n} entrega(s), plano ${difere ? 'diferente' : 'igual'} no secundário, ${origin ? 'com' : 'sem'} config em origin ⇒ 1 lista, 1 leitura de origin e 1 data por checkout, 1 vez por entrega; vale o do secundário, sem aviso`, () => {
      const d = disputa({ n, difere, origin });
      for (const [comando, args, aceito, doSecundario, daRaiz] of FORMAS(n)) {
        const r = d.hook(comando, args, { ms: 20 });
        const esperado = ['lista:1000', ...Array(origin ? 2 : 1).fill('origin:980')];
        let resta = 1000 - 20 * esperado.length;
        for (let i = 0; difere && i < (args === 'GM-20' ? 1 : n); i += 1) { esperado.push(`data:${resta}`, `data:${resta - 20}`); resta -= 40; }
        assert.deepEqual(r.procura, esperado, `${comando} ${args}`);
        assert.equal(r.ok, aceito, r.texto);
        tem(r.texto, difere ? doSecundario : daRaiz);
        assert.equal(r.texto.includes('Aviso'), false, r.texto);
      }
    });
  }

  // cenas do review r2. `fora`: o git do hook que não é da procura, na resposta aceita e na lista do aprovar; na 2.9.0 eram 30 (21 sem origin) e 5 + n (4 + n): a aceita lê o padrão de id 1 vez por decisão, não 3, e a lista não pergunta a raiz 2 vezes
  for (const [ms, n, origin, procura, fora] of [
    [270, 1, true, ['lista:1000', 'origin:730', 'origin:730', 'data:190'], [26, 5]], [400, 1, false, ['lista:1000', 'origin:600', 'data:200'], [19, 4]],
    [800, 3, true, ['lista:1000'], [26, 7]], [500, 6, true, ['lista:1000'], [26, 10]], [800, 6, false, ['lista:1000'], [19, 9]],
  ]) {
    test(`hooks-do-dono-no-prazo: ${ms} ms em todo git, ${n} entrega(s), ${origin ? 'com' : 'sem'} config em origin ⇒ a procura inteira cabe em 1 s, 1 vez por comando, e vale a raiz, com o aviso e o que fazer`, () => {
      const d = disputa({ n, origin });
      for (const [comando, args, aceito, , daRaiz] of FORMAS(n)) {
        const r = d.hook(comando, args, { ms });
        assert.deepEqual(r.procura, procura, `${comando} ${args}`);
        assert.ok(r.gasto <= 1000, `${r.gasto} ms`);
        if (args === 'loop:1 1' || args === '') assert.equal(r.fora, fora[args === '' ? 1 : 0], `${comando} ${args}`);
        assert.equal(r.ok, aceito, r.texto);
        tem(r.texto, daRaiz);
        assert.ok(r.texto.endsWith(`. Aviso: ${NAO_COUBE}; ${aceito ? 'o comando valeu com o plano da raiz; ' : ''}${FACA}`), r.texto);
      }
    });
  }

  test('hooks-do-dono-no-prazo: dentro do orçamento vale o mais recente, com qualquer git lento; o que não cabe não começa, e a entrega já escolhida fica', () => {
    const [uma, tres] = [disputa(), disputa({ n: 3 })];
    const [TODAS, NENHUMA] = [(n) => `nenhuma em curso; ${n} já terminada`, 'entregas sem spec aprovada: GM-20 '];
    const caso = (d, ritmo, procura, texto, aviso, extra) => {
      const r = d.hook('aprovar', '', { ms: 10, ...ritmo }, extra);
      assert.deepEqual(r.procura, procura, JSON.stringify(ritmo));
      tem(r.texto, texto);
      if (aviso === null) assert.equal(r.texto.includes('Aviso'), false, r.texto); else tem(r.texto, `. Aviso: ${aviso}; ${FACA}`);
    };
    const O = ['origin:990', 'origin:990'];
    caso(uma, { so: { 'worktree list': 900 } }, ['lista:1000', 'origin:100', 'origin:100', 'data:80', 'data:70'], TODAS(1), null);
    caso(uma, { so: { 'refs/remotes/origin/HEAD': 600 } }, ['lista:1000', ...O, 'data:380', 'data:370'], TODAS(1), null);
    caso(uma, { so: { 'log -1': 300 } }, ['lista:1000', ...O, 'data:970', 'data:670'], TODAS(1), null);
    caso(uma, {}, ['lista:1000', ...O, 'data:970', 'data:960'], TODAS(1), null, { GIT_DIR: '/nao-existe' }); // a variável que troca o repositório não chega ao git da data
    caso(tres, { so: { 'refs/remotes/origin/HEAD': 600 } }, ['lista:1000', ...O, 'data:380', 'data:370', 'data:360', 'data:350', 'data:340', 'data:330'], TODAS(3), null); // origin custa 1 vez só
    caso(uma, { ms: 0, so: { 'worktree list': 999.5, 'log -1': 5 } }, ['lista:1000', 'origin:1', 'origin:1', 'data:1'], NENHUMA, NAO_COUBE); // 0 seria "sem prazo"
    caso(uma, { so: { 'refs/remotes/origin/HEAD': 980 } }, ['lista:1000'], NENHUMA, NAO_COUBE); // 990 da leitura anterior contra os 990 que restam
    caso(uma, { so: { 'for-each-ref': [10, 3000] } }, ['lista:1000', 'origin:990'], NENHUMA, 'git não leu refs/remotes/origin/HEAD: leio da raiz'); // ficou lento no meio: cortado no que resta, e nenhum outro git
    caso(tres, { so: { 'log -1': 200 } }, ['lista:1000', ...O, 'data:970', 'data:770', 'data:570', 'data:370', 'data:170'], 'entregas sem spec aprovada: GM-22 (/gabarito-mestre:aprovar GM-22), e mais 2 já terminadas', NAO_COUBE);
  });

  for (const [nome, log, segunda, spec] of [
    ['a data da raiz em 600 ms e a do secundário em 10', [600, 10], 370, 'docs/spec-b.md'],
    ['a data da raiz em 10 ms e a do secundário em 600', [10, 600], 960, 'docs/spec-b.md'],
    ['as duas em 600 ms, que somadas não cabem', [600, 600], 370, 'docs/spec.md'],
  ]) {
    test(`hooks-do-dono-no-prazo: cada data recebe tudo o que resta; ${nome} ⇒ a aprovação gravada é a de ${spec}`, () => {
      const d = disputa();
      const coube = spec === 'docs/spec-b.md';
      const O = ['origin:990', 'origin:990'];
      for (const [args, texto] of [['', coube ? 'nenhuma em curso; 1 já terminada' : 'entregas sem spec aprovada: GM-20 '], ['GM-20', `Spec ${spec} aprovada`]]) {
        const r = d.hook('aprovar', args, { ms: 10, so: { 'log -1': log } });
        assert.deepEqual(r.procura, ['lista:1000', ...O, 'data:970', `data:${segunda}`], args);
        tem(r.texto, texto);
        assert.equal(r.gasto, coube ? 640 : 1000, 'o total fica no teto');
        assert.equal(r.texto.includes(`. Aviso: ${NAO_COUBE}; `), !coube, r.texto);
        assert.equal(r.texto.includes('Aviso'), !coube, r.texto);
      }
      const gravadas = diario.ler(join(d.amb.dir, dirname(rel(0)))).filter((e) => e.tipo === 'spec.aprovada');
      assert.deepEqual(gravadas.map((e) => e.dados.spec), [spec]);
    });
  }

  test('hooks-do-dono-no-prazo: a entrega em 2 checkouts, com o plano da raiz inválido ⇒ a recusa diz quais são e o que fazer', () => {
    const d = disputa();
    const outro = `${d.wt(0)} c`;
    g(d.amb.dir, 'worktree', 'add', '-q', '-b', 'fix/GM-20-c', outro);
    writeFileSync(join(d.amb.dir, rel(0)), '{');
    const r = d.hook('aprovar', '', { ms: 10 }, {}, d.wt(0));
    assert.equal(r.ok, false, r.texto);
    assert.equal(r.procura[0], 'lista:1000', 'a procura roda com orçamento');
    tem(r.texto, 'plano_invalido', '(a entrega GM-20 está em 2 checkouts (', `${d.wt(0)} em fix/GM-20-b`, `${outro} em fix/GM-20-c`, '): leio da raiz principal; deixe a branch dela em um só)');
  });

  test('hooks-do-dono-no-prazo: o plano do secundário que não abre, com o da raiz inválido ⇒ a recusa diz qual não abriu, também com orçamento', () => {
    const d = disputa();
    writeFileSync(join(d.amb.dir, rel(0)), '{');
    chmodSync(join(d.wt(0), rel(0)), 0);
    const r = d.hook('aprovar', 'GM-20', { ms: 10 });
    tem(r.texto, 'plano_invalido', `(plano.json ilegível em ${join(d.wt(0), rel(0))} (EACCES): leio da raiz principal)`);
  });

  test('hooks-do-dono-no-prazo: o git que falha na data ou no config de origin ⇒ a raiz, com a causa, e ninguém mais pergunta', () => {
    const d = disputa({ n: 3 });
    const O = ['origin:990', 'origin:990'];
    const data = d.hook('aprovar', '', { ms: 10, falha: 'log -1' });
    assert.deepEqual(data.procura, ['lista:1000', ...O, 'data:970']);
    tem(data.texto, 'entregas sem spec aprovada: GM-20 ', 'GM-22', `. Aviso: git log do plano falhou em ${d.amb.dir} (rc 1): leio da raiz; ${FACA}`);
    const origin = d.hook('aprovar', '', { ms: 10, falha: 'for-each-ref' });
    assert.deepEqual(origin.procura, ['lista:1000', 'origin:990']);
    tem(origin.texto, 'entregas sem spec aprovada: GM-20 ', `. Aviso: git não leu refs/remotes/origin/HEAD: leio da raiz; ${FACA}`);
  });

  /** Lê o plano em processo, com o git do ambiente: as tasks (ou o código e a mensagem da recusa) e as chamadas de git. */
  function ler(amb, entrega, opcoes) {
    const antes = { ...process.env };
    Object.assign(process.env, amb.env);
    writeFileSync(amb.gitLog, '');
    try {
      let r;
      try { r = carregarPlano({ raiz: amb.dir, entrega, dirEntrega: join(amb.dir, '.harness', 'entregas', entrega) }, opcoes).tasks.map((t) => t.id).join(); } catch (e) { r = `${e.erro}: ${e.message}`; }
      return { r, git: amb.gitChamadas().length };
    } finally {
      for (const k of Object.keys(process.env)) if (!(k in antes)) delete process.env[k];
      Object.assign(process.env, antes);
    }
  }

  test('hooks-do-dono-no-prazo: com orçamento de sobra a escolha é a mesma de quem não tem orçamento, em cada estado dos dois planos', () => {
    const [novo, velho] = ['2026-03-01T00:00:00Z', '2026-02-01T00:00:00Z'];
    const so = (t) => planoDe([{ id: t, deps: [], arquivos: ['src/b1.txt'] }], B);
    const [naRaiz, emB] = [so('T8'), so('T7')];
    const estados = {
      '2 secundários': ['T8', (c) => { commitarPlano(c.b, emB, novo); commitarPlano(c.amb.dir, naRaiz, velho); }, { n: 2 }],
      'o idPadrao de origin não vê B': ['T8', (c) => { comOrigin(c.amb, { fluxo: { idPadrao: '[A-Z]+-\\d' } }); commitarPlano(c.b, emB, novo); commitarPlano(c.amb.dir, naRaiz, velho); }],
      'a mesma data': ['T8', (c) => { commitarPlano(c.b, emB, novo); commitarPlano(c.amb.dir, naRaiz, novo); }],
      'o de B sem commit': ['T8', (c) => { escreverJson(join(c.b, REL_B), emB); commitarPlano(c.amb.dir, naRaiz, velho); }],
      'o da raiz é mais novo': ['T8', (c) => { commitarPlano(c.b, emB, velho); commitarPlano(c.amb.dir, naRaiz, novo); }],
      'o da raiz sem commit': ['T8', (c) => { commitarPlano(c.b, emB, novo); escreverJson(join(c.amb.dir, REL_B), naRaiz); }],
      'o de B é mais novo': ['T7', (c) => { commitarPlano(c.b, emB, novo); commitarPlano(c.amb.dir, naRaiz, velho); }],
      'só em B': ['T7', (c) => commitarPlano(c.b, emB, novo)],
      'só na raiz': ['plano_invalido', (c) => { rmSync(join(c.b, REL_B)); commitarPlano(c.amb.dir, '{', velho); }],
      'o de B não é um plano': ['plano_invalido', (c) => { commitarPlano(c.b, '{', novo); commitarPlano(c.amb.dir, naRaiz, velho); }],
      'o de B não abre': ['T8', (c) => { commitarPlano(c.b, emB, novo); commitarPlano(c.amb.dir, naRaiz, velho); chmodSync(join(c.b, REL_B), 0); }],
    };
    for (const [nome, [certo, preparar, opcoes = {}]] of Object.entries(estados)) {
      const c = cena(opcoes);
      preparar(c);
      esquecerWorktrees();
      const sem = ler(c.amb, B, {});
      esquecerWorktrees();
      const com = ler(c.amb, B, { orcamentoMs: 600_000 });
      esquecerWorktrees();
      assert.ok(sem.r.startsWith(certo), `${nome}: ${sem.r}`);
      assert.equal(com.r, sem.r, nome);
    }
  });

  /** A recusa, com orçamento, de quando o plano que vale não é um plano: ela diz de onde leu e por quê. */
  const recusado = (vence, opcoes = {}) => {
    const c = cena();
    if (vence === 'sem commit') escreverJson(join(c.b, REL_B), PLANO_B); else commitarPlano(c.b, vence === 'b' ? '{' : PLANO_B, '2026-04-01T00:00:00Z');
    commitarPlano(c.amb.dir, vence === 'b' ? PLANO_B : '{', { b: '2026-03-01T00:00:00Z', 'mesma data': '2026-04-01T00:00:00Z' }[vence] ?? '2026-05-01T00:00:00Z');
    esquecerWorktrees();
    try { return { a: c.amb.dir, b: c.b, m: ler(c.amb, B, { orcamentoMs: 600_000, ...opcoes }).r }; } finally { esquecerWorktrees(); }
  };

  test('hooks-do-dono-no-prazo: no empate a recusa diz que leu o da raiz e que o outro difere', () => {
    for (const vence of ['mesma data', 'sem commit']) {
      const empate = recusado(vence);
      tem(empate.m, 'plano_invalido: ', `(plano lido: o de ${empate.a}; o plano.json de ${empate.b} difere e tem a mesma data de commit (ou nenhuma))`);
    }
  });

  test('hooks-do-dono-no-prazo: a recusa do plano diz de que checkout leu e por quê, também com orçamento', () => {
    const raiz = recusado('raiz');
    tem(raiz.m, 'plano_invalido: ', `(plano lido: o de ${raiz.a}, de commit mais recente; o plano.json de ${raiz.b} difere)`);
    tem(recusado('raiz', { origemMs: 600_000 }).m, 'plano_invalido: ', '(a procura do plano entre os checkouts não coube em 600 s: leio da raiz)');
    const deB = recusado('b');
    tem(deB.m, 'plano_invalido: ', ` no checkout ${deB.b} (plano lido: o de ${deB.b}, de commit mais recente; o plano.json de ${deB.a} difere)`);
  });

  test('hooks-do-dono-no-prazo: a escolha vale só para quem a pede, na mesma decisão, raiz e entrega; quem não pede pergunta de novo', () => {
    const [d, outra] = [disputa({ n: 2 }), disputa()];
    const L = { lembrar: true };
    esquecerWorktrees();
    try {
      const um = ler(d.amb, id(0), {});
      assert.deepEqual([um.r, um.git > 2], ['T1', true]);
      commitar(d.amb.dir, 0, planoDe(TASKS, id(0)), '2026-04-01T00:00:00Z'); // agora vence o da raiz
      assert.deepEqual(ler(d.amb, id(0), L), { r: 'T1', git: 0 }, 'a 2ª leitura da decisão vale a 1ª escolha');
      assert.deepEqual([ler(d.amb, id(1), L).git > 0, ler(outra.amb, id(0), L).git > 0], [true, true], 'outra entrega e outra raiz perguntam');
      const nova = ler(d.amb, id(0), {});
      assert.deepEqual([nova.r, nova.git > 0], ['T1,T2', true], 'quem não pede a lembrança pergunta');
      assert.equal(ler(d.amb, id(1), { orcamentoMs: 600_000 }).r, 'T1');
      const falha = { ...d.amb, env: { ...d.amb.env, GIT_FALHAR: 'log -1' } };
      assert.equal(ler(falha, id(0), L).r, 'T1,T2');
      assert.deepEqual(ler(d.amb, id(1), L), { r: 'T1', git: 0 }, 'o git que falhou depois não troca a escolha já feita');
    } finally { esquecerWorktrees(); }
  });

  test('hooks-do-dono-no-prazo: o padrão de id de origin/HEAD vale 1 decisão: a chamada seguinte do mesmo processo o lê de novo', async () => {
    const { decidir } = await import('../scripts/responder.mjs');
    const d = disputa();
    g(d.amb.dir, 'checkout', '-q', '-b', 'fix/GM-20-z');
    const digitada = async () => (await decidir(JSON.stringify({ session_id: 'S-dono', cwd: d.amb.dir, command_name: 'gabarito-mestre:responder', command_args: 'loop:1 um texto' }))).reason;
    tem(await digitada(), 'resposta não reconhecida');
    comOrigin(d.amb, { fluxo: { idPadrao: '[A-Z]+-\\d' } }); // a branch passa a ser da GM-2
    tem(await digitada(), 'inexistente');
    esquecerWorktrees();
  });

  test('hooks-do-dono-no-prazo: a releitura antes do merge apaga também a escolha guardada', async () => {
    const c = cena();
    c.aprovar('T1');
    const r = await integrarNoMeio(c, () => { assert.equal(ler(c.amb, B, { lembrar: true }).git, 0, 'a escolha estava guardada'); });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.ok(ler(c.amb, B, { lembrar: true }).git > 0);
    esquecerWorktrees();
  });
});

describe('git sem resposta', () => {
  const FALHA = { GIT_FALHAR: 'worktree list' };
  const ORIGIN = { GIT_FALHAR: 'refs/remotes/origin/HEAD' };

  test('git-sem-resposta: a lista que falha ⇒ abrir de task nova dá git_indisponivel com a causa e a saída, nada criado; integrar segue excecao; abrir repetido, branch_existe', () => {
    const c = cena({ onde: 'raiz' });
    c.aprovar('T1');
    const antes = estado(c);
    writeFileSync(c.amb.gitLog, '');
    tem(recusa(c.cli(['abrir', 'T2'], { extra: FALHA }), 'git_indisponivel'), `não consegui ver em que checkout está a entrega ${B} (`, 'git worktree list falhou', '): confira o git e repita; nada foi feito');
    assert.equal(c.amb.gitChamadas().filter((l) => l.includes('worktree list')).length, 1, 'o git mudo é perguntado 1 vez');
    recusa(c.cli(['integrar', 'T1'], { extra: FALHA }), 'excecao');
    recusa(c.cli(['abrir', 'T1'], { extra: FALHA }), 'branch_existe');
    assert.deepEqual(estado(c), antes);
    ok(c.cli(['abrir', 'T2']), 'a saída da mensagem');
  });

  test('git-sem-resposta: só a config de origin ilegível ⇒ abrir e integrar dão git_indisponivel; fechar fecha e, se a raiz não solta a branch, diz por quê', () => {
    const c = cena({ onde: 'raiz' });
    c.aprovar('T1');
    ok(c.cli(['abrir', 'T2']));
    const antes = estado(c);
    const abrir = cena({ onde: 'raiz' });
    tem(recusa(abrir.cli(['abrir', 'T1'], { extra: ORIGIN }), 'git_indisponivel'), 'git não leu refs/remotes/origin/HEAD');
    const i = c.cli(['integrar', 'T1'], { extra: ORIGIN });
    tem(recusa(i, 'git_indisponivel'), 'git não leu refs/remotes/origin/HEAD');
    assert.deepEqual([i.j.merge, i.j.evento], [false, false]);
    assert.deepEqual(estado(c), antes);
    const f = ok(c.cli(['fechar', 'T2'], { extra: ORIGIN }));
    assert.deepEqual([f.removida, f.branch_removida, c.temBranch('T2')], [true, false, true]);
    assert.match(f.branch_motivo, /git branch -d recusou/);
  });

  test('git-sem-resposta: proxima responde pela raiz, com 1 aviso, e pergunta a lista ao git 1 vez para o plano e a config', () => {
    const c = cena({ onde: 'raiz', configB: SEM_SUITES });
    writeFileSync(c.amb.gitLog, '');
    const p = ok(c.cli(['proxima', '--vivos', '0'], { extra: FALHA }));
    assert.deepEqual([p.acao.tipo, p.aviso?.length], ['despachar', 1], JSON.stringify(p));
    tem(p.aviso[0], 'git worktree list falhou', 'leio da raiz');
    assert.equal(c.amb.gitChamadas().filter((l) => l.includes('worktree list')).length, 1);
    const soEmB = cena();
    tem(recusa(soEmB.cli(['proxima', '--vivos', '0'], { extra: FALHA }), 'plano_ausente'), 'git worktree list falhou');
  });

  test('git-sem-resposta: a falha só na releitura antes do merge ⇒ git_indisponivel, sem merge nem evento, a branch no commit revisado', async () => {
    const c = cena();
    c.aprovar('T1');
    const antes = estado(c);
    const r = await integrarNoMeio(c, () => { process.env.GIT_FALHAR = 'worktree list'; });
    assert.deepEqual([r.ok, r.erro, r.merge, r.evento], [false, 'git_indisponivel', false, false], JSON.stringify(r));
    tem(r.mensagem, 'git worktree list falhou', 'sem merge nem evento');
    assert.deepEqual(estado(c), antes);
    ok(c.cli(['integrar', 'T1']));
  });

  test('prazo-do-git-so-no-cli: no processo do CLI cada git da pergunta do checkout tem 60 s; quem importa o módulo segue com o padrão', () => {
    const c = cena();
    const visto = join(c.base, 'prazos');
    const extra = { NODE_OPTIONS: ANOTA_PRAZOS, VISTO: visto };
    ok(c.cli(['proxima', '--vivos', '0'], { extra }));
    assert.deepEqual([...new Set(readFileSync(visto, 'utf8').trim().split('\n'))], ['60000']);
    rmSync(visto);
    const codigo = `const { main } = await import(${JSON.stringify(new URL('../scripts/loop.mjs', import.meta.url).href)}); await main(['proxima', '--entrega', '${B}'], ${JSON.stringify(c.amb.dir)});`;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', codigo], { encoding: 'utf8', cwd: c.amb.dir, env: { ...c.amb.env, ...extra } });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual([...new Set(readFileSync(visto, 'utf8').trim().split('\n'))], ['5000']);
  });
});

describe('o checkout muda enquanto o integrar roda', () => {
  test('checkout-sai-durante-o-integrar: B deixa a branch durante o gate ⇒ base_divergente, sem merge nem evento; de volta, integra', async () => {
    const c = cena();
    c.aprovar('T1');
    const [b0, refs] = [topo(c.amb.dir, RAMO_B), topo(c.amb.dir, `wt/${B}-T1`)];
    const r = await integrarNoMeio(c, () => g(c.b, 'checkout', '-q', '-b', 'outra-coisa'));
    assert.deepEqual([r.ok, r.erro, r.merge, r.evento], [false, 'base_divergente', false, false], JSON.stringify(r));
    tem(r.mensagem, DIZ_NENHUM, 'sem merge nem evento');
    assert.deepEqual([topo(c.amb.dir, RAMO_B), topo(c.b), topo(c.amb.dir, `wt/${B}-T1`)], [b0, b0, refs]);
    assert.equal(c.tipos().includes('task.integrada'), false);
    g(c.b, 'checkout', '-q', RAMO_B);
    ok(c.cli(['integrar', 'T1']));
  });
  const DIZ_NENHUM = `nenhum checkout tem a branch da entrega ${B}`;

  test('checkout-sai-durante-o-integrar: B passa a outra branch da mesma entrega ⇒ base_divergente, com as duas branches', async () => {
    const c = cena();
    c.aprovar('T1');
    const r = await integrarNoMeio(c, () => g(c.b, 'checkout', '-q', '-b', 'fix/GM-20-outra'));
    assert.deepEqual([r.erro, r.merge, r.evento], ['base_divergente', false, false], JSON.stringify(r));
    tem(r.mensagem, c.b, 'fix/GM-20-outra', RAMO_B);
    assert.equal(topo(c.amb.dir, 'fix/GM-20-outra'), topo(c.amb.dir, RAMO_B));
  });

  test('checkout-muda-de-pasta-durante-o-integrar: a branch de B passa a outra worktree ⇒ o merge é feito nela', async () => {
    const c = cena();
    c.aprovar('T1');
    const nova = join(c.base, 'wt nova');
    const r = await integrarNoMeio(c, () => g(c.amb.dir, 'worktree', 'move', c.b, nova));
    assert.deepEqual([r.ok, r.merge], [true, true], JSON.stringify(r));
    assert.equal(topo(nova), r.sha);
    assert.equal(foto(nova).status, '');
  });

  test('merge-com-arvore-suja: B tem mudança solta no arquivo que o merge toca ⇒ merge_falhou, sem evento, dizendo o checkout; a branch da task no revisado', () => {
    const c = cena();
    c.aprovar('T1');
    const revisado = topo(c.amb.dir, `wt/${B}-T1`);
    writeFileSync(join(c.b, 'src', 'b1.txt'), 'solto\n');
    const antes = estado(c);
    const r = c.cli(['integrar', 'T1']);
    tem(recusa(r, 'merge_falhou'), `no checkout ${c.b}`, 'src/b1.txt');
    assert.deepEqual([r.j.merge, r.j.evento, topo(c.amb.dir, `wt/${B}-T1`)], [false, false, revisado]);
    assert.deepEqual(estado(c), antes);
    rmSync(join(c.b, 'src', 'b1.txt'));
    ok(c.cli(['integrar', 'T1']));
  });
});

describe('prova-antes-de-escrever: a lista do git diz B, a pasta não', () => {
  /** A pasta de B fica dentro do repositório de A: sem o `.git` dela, o git sobe e responde por A. Travada, para o git seguir a listá-la. Cada quebra devolve o conserto. */
  const QUEBRAS = {
    'sem o .git': (c) => { renameSync(join(c.b, '.git'), join(c.base, 'git de b')); return () => g(c.amb.dir, 'worktree', 'repair'); }, // o conserto que a mensagem manda
    'recriada vazia': (c) => {
      const guardada = join(c.base, 'guardada');
      renameSync(c.b, guardada);
      mkdirSync(c.b);
      return () => { rmSync(c.b, { recursive: true }); renameSync(guardada, c.b); };
    },
    'trocada com outra worktree': (c) => {
      const [x, t] = [join(c.base, 'wt x'), join(c.base, 'tmp')];
      g(c.amb.dir, 'worktree', 'add', '-q', '-b', 'fix/GM-30-x', x);
      const troca = () => { renameSync(c.b, t); renameSync(x, c.b); renameSync(t, x); };
      troca();
      return troca;
    },
    'com um .git que é pasta vazia': (c) => {
      renameSync(join(c.b, '.git'), join(c.base, 'git de b'));
      mkdirSync(join(c.b, '.git'));
      return () => { rmSync(join(c.b, '.git'), { recursive: true }); renameSync(join(c.base, 'git de b'), join(c.b, '.git')); };
    },
  };
  const cenaDentro = (o = {}) => { const c = cena({ dentro: true, ...o }); g(c.amb.dir, 'worktree', 'lock', c.b); return c; };
  /** O PATH com um git que, na 1ª `worktree list` do comando, responde a verdade e logo depois põe o checkout de B noutra branch: a lista guardada fica velha. */
  const trocaDepoisDaLista = (c) => {
    const bin = join(c.base, 'bin');
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, 'git'), '#!/bin/bash\n"$REAL" "$@"; rc=$?\nif [[ "$*" == *"worktree list"* && ! -e "$FEITO" ]]; then touch "$FEITO"; "$REAL" -C "$DE_B" checkout -q -b fix/GM-30-no-meio; fi\nexit $rc\n', { mode: 0o755 });
    return { PATH: `${bin}:${c.amb.env.PATH}`, REAL: GIT_REAL, DE_B: c.b, FEITO: join(c.base, 'feito') };
  };
  const refsDe = (c) => g(c.amb.dir, 'for-each-ref', '--format=%(refname) %(objectname)');

  for (const [nome, quebrar] of Object.entries(QUEBRAS)) {
    test(`prova-antes-de-escrever: a pasta de B ${nome} ⇒ abrir e integrar recusam com o código de sem checkout, nada criado nem mesclado; consertada, passam`, () => {
      const c = cenaDentro({ onde: 'raiz' });
      c.aprovar('T1');
      const consertar = quebrar(c);
      const antes = [foto(c.amb.dir), refsDe(c), c.tipos().filter((t) => t !== 'operacao.falhou')];
      const saida = nome.startsWith('trocada') ? 'se as pastas foram trocadas à mão, desfaça a troca' : 'refaça o .git dela (git worktree repair)';
      tem(recusa(c.cli(['abrir', 'T2']), 'base_fora_da_entrega'), c.b, saida, 'e repita');
      const i = c.cli(['integrar', 'T1']);
      tem(recusa(i, 'base_divergente'), c.b, saida, 'e repita');
      assert.deepEqual([i.j.merge, i.j.evento], [false, false]);
      assert.deepEqual([foto(c.amb.dir), refsDe(c), c.tipos().filter((t) => t !== 'operacao.falhou')], antes);
      assert.equal(existsSync(c.wt('T2')), false);
      consertar();
      ok(c.cli(['abrir', 'T2']));
      ok(c.cli(['integrar', 'T1']));
    });

    test(`prova-antes-de-escrever: a pasta de B ${nome} ⇒ fechar fecha e deixa a branch, com a causa e o comando que a solta, que funciona depois do conserto`, () => {
      const c = cenaDentro({ onde: 'raiz' });
      ok(c.cli(['abrir', 'T1']));
      const consertar = quebrar(c);
      const f = ok(c.cli(['fechar', 'T1']));
      assert.deepEqual([f.removida, f.branch_removida, c.temBranch('T1')], [true, false, true], JSON.stringify(f));
      tem(f.branch_motivo, `a branch wt/${B}-T1 ficou: `, c.b, `; com esse checkout consertado, rode git -C '${c.b}' branch -d wt/${B}-T1`);
      consertar();
      assert.equal(spawnSync('/bin/sh', ['-c', f.branch_motivo.split('rode ').at(-1)], { encoding: 'utf8' }).status, 0);
      assert.equal(c.temBranch('T1'), false);
    });

    test(`prova-antes-de-escrever: a pasta de B ${nome} durante o gate ⇒ integrar não mescla em lugar nenhum`, async () => {
      const c = cenaDentro();
      c.aprovar('T1');
      const antes = [refsDe(c), foto(c.amb.dir)];
      let extras = [];
      const r = await integrarNoMeio(c, () => { quebrar(c); extras = refsDe(c).split('\n').filter((l) => !antes[0].includes(l)); });
      assert.deepEqual([r.erro, r.merge, r.evento], ['base_divergente', false, false], JSON.stringify(r));
      assert.deepEqual([refsDe(c).split('\n').filter((l) => !extras.includes(l)).join('\n'), foto(c.amb.dir)], antes);
    });
  }

  for (const [cmd, erro] of [[['abrir', 'T2'], 'base_fora_da_entrega'], [['integrar', 'T1'], 'base_divergente'], [['fechar', 'T2'], null]]) {
    test(`prova-antes-de-escrever: B troca de branch depois da leitura da lista ⇒ ${cmd[0]} ${erro === null ? 'fecha e deixa a branch' : `recusa ${erro}`}, dizendo as branches; de volta a B, passa`, () => {
      const c = cena();
      c.aprovar('T1');
      if (erro === null) ok(c.cli(['abrir', 'T2']));
      const [b0, a] = [topo(c.b), foto(c.amb.dir)];
      const r = c.cli(cmd, { extra: trocaDepoisDaLista(c) });
      assert.equal(existsSync(join(c.base, 'feito')), true, 'a troca aconteceu');
      const m = erro === null ? ok(r).branch_motivo : recusa(r, erro);
      tem(m, `o checkout ${c.b} está em fix/GM-30-no-meio, não numa branch da ${B}`);
      if (erro !== null) tem(m, `ponha esse checkout na branch da ${B}`, 'e repita');
      assert.deepEqual([topo(c.amb.dir, 'fix/GM-30-no-meio'), topo(c.amb.dir, RAMO_B), foto(c.amb.dir), c.temBranch('T2')], [b0, b0, a, erro === null]);
      g(c.b, 'checkout', '-q', RAMO_B);
      if (erro !== null) ok(c.cli(cmd));
    });
  }

  test('prova-antes-de-escrever: o git que falha na prova não é checkout ausente ⇒ git_indisponivel', () => {
    const c = cena();
    tem(recusa(c.cli(['abrir', 'T1'], { extra: { GIT_FALHAR: 'rev-parse --show-toplevel' } }), 'git_indisponivel'), 'nada foi feito');
    assert.equal(c.temBranch('T1'), false);
  });
});

describe('cláusulas de cada regra', () => {
  test('abrir-parte-da-branch-de-b: com o principal em HEAD solto e 1 secundário, a task nasce no commit de B e a base gravada é a branch dele', () => {
    const c = cena();
    g(c.amb.dir, 'checkout', '-q', '--detach');
    ok(c.cli(['proxima', '--vivos', '0']));
    const ab = ok(c.cli(['abrir', 'T1']));
    const gravado = (k) => g(c.amb.dir, 'config', '--get', `branch.wt/${B}-T1.${k}`).trim();
    assert.deepEqual([ab.base, topo(c.wt('T1')), gravado('gabaritoBase'), gravado('gabaritoBaseSha')], [RAMO_B, topo(c.b), RAMO_B, topo(c.b)]);
  });

  test('fechar-diz-o-banco-que-ficou: o checkout de B some depois do abrir e a config da raiz não tem db ⇒ fecha com o aviso, e o comando dele solta o banco; sem db, nenhum aviso', () => {
    const c = cena({ onde: 'raiz' });
    escreverJson(join(c.b, 'harness.config.json'), { ...CONFIG_PADRAO, db: { psql: [process.execPath, c.amb.psql], template: 'gm_tpl' } });
    g(c.b, 'commit', '-qam', 'chore(GM-20): db');
    writeFileSync(c.amb.estado, JSON.stringify({ dbs: { postgres: {}, gm_tpl: { comment: marcaPronto('S1'), template: true } } }));
    const { banco } = ok(c.cli(['abrir', 'T1']));
    g(c.amb.dir, 'worktree', 'remove', c.b);
    const f = ok(c.cli(['fechar', 'T1']));
    const sem = cena();
    ok(sem.cli(['abrir', 'T1']));
    const semAviso = ok(sem.cli(['fechar', 'T1']));
    assert.deepEqual([f.banco, f.aviso?.length, c.amb.bancos().includes(banco)], ['n/a', 1, true], JSON.stringify(f));
    tem(f.aviso[0], `o banco ${banco} pode ter ficado`, 'na raiz principal', `; numa pasta com a config da entrega, rode db-template.mjs soltar T1 --entrega ${B}`);
    assert.equal('aviso' in semAviso, false);
    g(c.amb.dir, 'worktree', 'add', '-q', c.b, RAMO_B);
    const r = spawnSync(process.execPath, [join(AQUI, '..', 'scripts', 'db-template.mjs'), 'soltar', 'T1', '--entrega', B], { cwd: c.b, encoding: 'utf8', env: c.amb.env });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(c.amb.bancos().includes(banco), false);
  });

  test('fechar-diz-o-banco-que-ficou: a config lida tem outro db e o banco não está lá ⇒ fecha com o aviso; com o mesmo db, ausente não avisa; com outro db e o banco lá, também não', () => {
    const db = (c, template = 'gm_tpl') => ({ ...CONFIG_PADRAO, db: { psql: [process.execPath, c.amb.psql], template } });
    const aberta = () => {
      const c = cena({ onde: 'raiz' });
      escreverJson(join(c.b, 'harness.config.json'), db(c));
      g(c.b, 'commit', '-qam', 'chore(GM-20): db');
      writeFileSync(c.amb.estado, JSON.stringify({ dbs: { postgres: {}, gm_tpl: { comment: marcaPronto('S1'), template: true } } }));
      c.banco = ok(c.cli(['abrir', 'T1'])).banco;
      return c;
    };
    const semBanco = (c) => writeFileSync(c.amb.estado, JSON.stringify({ dbs: { postgres: {} } }));
    const soComOutroDb = (c) => { escreverJson(join(c.amb.dir, 'harness.config.json'), db(c, 'outro_tpl')); g(c.amb.dir, 'worktree', 'remove', c.b); };
    const outro = aberta();
    soComOutroDb(outro);
    semBanco(outro); // o servidor da config de A não tem o banco de B
    const f = ok(outro.cli(['fechar', 'T1']));
    assert.deepEqual([f.banco, f.aviso?.length], ['ausente', 1], JSON.stringify(f));
    tem(f.aviso[0], `o banco ${outro.banco} pode ter ficado`, 'tem db, e a lida agora na raiz principal tem outro;', `; numa pasta com a config da entrega, rode db-template.mjs soltar T1 --entrega ${B}`);
    const mesmo = aberta();
    semBanco(mesmo);
    const m = ok(mesmo.cli(['fechar', 'T1']));
    assert.deepEqual([m.banco, 'aviso' in m], ['ausente', false], JSON.stringify(m));
    const la = aberta();
    soComOutroDb(la);
    const l = ok(la.cli(['fechar', 'T1']));
    assert.deepEqual([l.banco === 'ausente', 'aviso' in l, la.amb.bancos().includes(la.banco)], [false, false, false], JSON.stringify(l));
  });

  test('mutacoes-no-escopo-de-b: o arquivo no escopo da task de B grava na worktree dela, sem o campo checkout', () => {
    const c = cena({ plano: planoDe([{ id: 'T1', deps: [], arquivos: ['src/b1.txt', 'src/mut.json'], mutacoes: 'src/mut.json' }], B) });
    ok(c.cli(['abrir', 'T1']));
    ok(c.cli(['iniciar', 'T1', 'implementador']));
    const lista = [{ nome: 'm1', arquivo: 'src/b1.txt', de: 'x', para: 'y', teste: 'grep -q x src/b1.txt' }];
    const de = join(c.amb.tmpSistema, 'de.json');
    escreverJson(de, lista);
    const r = ok(c.cli(['mutacoes', 'T1', '--de', de]));
    assert.deepEqual([r.gravado_em, 'checkout' in r], ['worktree', false]);
    assert.deepEqual(JSON.parse(readFileSync(join(c.wt('T1'), 'src/mut.json'), 'utf8')), lista);
  });

  test('escopo-pelo-checkout-de-b: arquivo do escopo que em A é pasta de mesmo nome segue no escopo, no mutacoes, no mutar e no integrar', () => {
    const c = cena({ plano: planoDe([{ id: 'T1', deps: [], arquivos: ['dado', 'mut.json'], mutacoes: 'mut.json' }], B) });
    for (const p of ['dado', 'mut.json']) mkdirSync(join(c.amb.dir, p)); // na árvore de A são pastas
    ok(c.cli(['abrir', 'T1']));
    ok(c.cli(['iniciar', 'T1', 'implementador']));
    const de = join(c.amb.tmpSistema, 'de.json');
    escreverJson(de, [{ nome: 'm1', arquivo: 'dado', de: 'y', para: 'z', teste: 'grep -q y dado' }]);
    assert.equal(ok(c.cli(['mutacoes', 'T1', '--de', de])).gravado_em, 'worktree');
    c.commit('T1', 'dado', 'y\n');
    c.commit('T1', 'mut.json', readFileSync(de, 'utf8'));
    ok(c.cli(['concluir', 'T1']));
    ok(c.cli(['iniciar', 'T1', 'revisor']));
    assert.equal(ok(c.cli(['mutar', 'T1', 'm1'])).mortas, 1);
    ok(c.cli(['veredito', 'T1', 'APROVADO', '1', '0', '0']));
    assert.deepEqual(ok(c.cli(['integrar', 'T1'])).mutacoes, { total: 1, mortas: 1 });
  });

  test('abrir-repetido-sem-checkout: a task já aberta e B sem checkout ⇒ base_fora_da_entrega, como antes; com ele, ja_aberta', () => {
    const c = cena({ onde: 'raiz' });
    ok(c.cli(['abrir', 'T1']));
    g(c.b, 'checkout', '-q', '-b', 'outra-coisa');
    recusa(c.cli(['abrir', 'T1']), 'base_fora_da_entrega');
    g(c.amb.dir, 'checkout', '-q', '-b', 'wt/GM-10-T1');
    recusa(c.cli(['abrir', 'T1']), 'base_fora_da_entrega'); // a branch de task é de outra entrega
    g(c.b, 'checkout', '-q', RAMO_B);
    assert.equal(ok(c.cli(['abrir', 'T1'])).ja_aberta, true);
  });

  test('config-de-origin-ilegivel-e-a-task-ja-criada: já aberta segue ja_aberta; branch sem worktree, branch_existe; pasta no caminho, worktree_existe', () => {
    const extra = { GIT_FALHAR: 'refs/remotes/origin/HEAD' };
    const c = cena({ onde: 'raiz' });
    ok(c.cli(['abrir', 'T1']));
    assert.equal(ok(c.cli(['abrir', 'T1'], { extra })).ja_aberta, true);
    g(c.amb.dir, 'branch', `wt/${B}-T2`, RAMO_B);
    recusa(c.cli(['abrir', 'T2'], { extra }), 'branch_existe');
    g(c.amb.dir, 'branch', '-D', `wt/${B}-T2`);
    mkdirSync(c.wt('T2'));
    recusa(c.cli(['abrir', 'T2'], { extra }), 'worktree_existe');
  });

  test('base-gravada-e-outra-branch-de-b: a task aberta sobre uma branch de B e o checkout noutra dela ⇒ base_divergente com as duas e o checkout; de volta, integra', () => {
    const c = cena();
    c.aprovar('T1');
    g(c.b, 'checkout', '-q', '-b', 'fix/GM-20-outra');
    const antes = estado(c);
    const i = c.cli(['integrar', 'T1']);
    tem(recusa(i, 'base_divergente'), `o checkout ${c.b} está em fix/GM-20-outra`, `aberta sobre ${RAMO_B}: volte a ${RAMO_B} nele e repita`);
    assert.deepEqual([i.j.merge, i.j.evento], [false, false]);
    assert.deepEqual(estado(c), antes);
    g(c.b, 'checkout', '-q', RAMO_B);
    ok(c.cli(['integrar', 'T1']));
  });

  test('sem-checkout-e-sem-branch: nenhuma branch local de B ⇒ a saída traz o nome a preencher', () => {
    const c = cena({ onde: 'raiz' });
    g(c.amb.dir, 'worktree', 'remove', c.b);
    g(c.amb.dir, 'branch', '-D', RAMO_B);
    const r = c.cli(['abrir', 'T1']);
    tem(recusa(r, 'base_fora_da_entrega'), `git worktree add <pasta> <branch da ${B}>)`);
    assert.equal(r.j.entrega, B);
    for (const nome of [RAMO_B, 'fix/GM-20-c']) g(c.amb.dir, 'branch', nome);
    tem(recusa(c.cli(['abrir', 'T1']), 'base_fora_da_entrega'), `git worktree add <pasta> ${RAMO_B} ou fix/GM-20-c)`);
  });

  test('prova-no-comeco-do-integrar: a pasta de B sem o .git recusa antes de rodar o gate', async () => {
    const c = cena();
    c.aprovar('T1');
    g(c.amb.dir, 'worktree', 'lock', c.b);
    renameSync(join(c.b, '.git'), join(c.base, 'git de b'));
    esquecerWorktrees();
    const r = await integrarComGate(c.amb.dir, 'T1', { entrega: B, avaliar: () => assert.fail('o gate rodou') });
    assert.deepEqual([r.erro, r.merge], ['base_divergente', false], JSON.stringify(r));
    esquecerWorktrees();
  });

  test('fechar-prova-o-principal: o principal que troca de branch depois da leitura da lista ⇒ fecha e deixa a branch, com a causa', () => {
    const amb = ambiente();
    ok(amb.cli(['abrir', 'T1']));
    const base = novoTmp('t8 p-');
    const bin = join(base, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'git'), '#!/bin/bash\n"$REAL" "$@"; rc=$?\nif [[ "$*" == *"worktree list"* && ! -e "$FEITO" ]]; then touch "$FEITO"; "$REAL" -C "$DIR_A" checkout -q -b fix/GM-30-x; fi\nexit $rc\n', { mode: 0o755 });
    const f = ok(amb.cli(['fechar', 'T1'], { extra: { PATH: `${bin}:${amb.env.PATH}`, REAL: GIT_REAL, DIR_A: amb.dir, FEITO: join(base, 'feito') } }));
    assert.equal(f.branch_removida, false, JSON.stringify(f));
    tem(f.branch_motivo, `o checkout ${amb.dir} está em fix/GM-30-x`);
  });

  test('git-sem-resposta: o fechar pergunta a config de origin 1 vez, também quando ela falha', () => {
    const c = cena({ onde: 'raiz' });
    ok(c.cli(['abrir', 'T1']));
    writeFileSync(c.amb.gitLog, '');
    ok(c.cli(['fechar', 'T1'], { extra: { GIT_FALHAR: 'refs/remotes/origin/HEAD' } }));
    assert.equal(c.amb.gitChamadas().filter((l) => l.includes('for-each-ref') && l.includes('refs/remotes/origin/HEAD')).length, 1);
  });

  test('uma-causa-um-aviso: a causa do git que falhou sai em 1 aviso só, que diz também que o plano é o da raiz', () => {
    const amb = ambiente({ plano: planoDe([{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }]) });
    ok(amb.cli(['abrir', 'T1']));
    ok(amb.cli(['iniciar', 'T1', 'implementador', '--executor', 'orquestrador', '--motivo', 'uma linha']));
    const p = ok(amb.cli(['proxima', '--vivos', '0'], { extra: { GIT_FALHAR: 'worktree list' } }));
    assert.equal(p.acao.tipo, 'continuar', JSON.stringify(p.acao));
    const a = p.aviso.filter((x) => x.includes('git worktree list falhou'));
    assert.equal(a.length, 1, JSON.stringify(p.aviso));
    tem(a[0], 'não conferi onde está a worktree de T1', '; o plano foi lido da raiz');
  });

  test('aviso-nao-passa-ao-comando-seguinte: no mesmo processo, o aviso do plano de um comando não sai no próximo', () => {
    const c = cena();
    escreverJson(join(c.dirB, 'plano.json'), planoDe([TASKS[1]], B));
    const codigo = `const { main } = await import(${JSON.stringify(new URL('../scripts/loop.mjs', import.meta.url).href)});
await main(['proxima', '--vivos', '0', '--entrega', '${B}'], ${JSON.stringify(c.amb.dir)}); await main(['refs'], ${JSON.stringify(c.amb.dir)});`;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', codigo], { encoding: 'utf8', cwd: c.amb.dir, env: c.amb.env });
    const [um, dois] = r.stdout.trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(um.aviso?.some((a) => a.startsWith('plano lido')), true, r.stdout + r.stderr);
    assert.equal((dois.aviso ?? []).some((a) => a.startsWith('plano lido')), false, r.stdout);
  });
});

describe('custo do painel', () => {
  test('custo-do-painel: com a entrega no principal o git a mais é fixo, não cresce com planos nem worktrees; git que falha ⇒ o plano da raiz, painel de pé', () => {
    const contar = (amb, extra = {}) => {
      const antes = { ...process.env };
      Object.assign(process.env, amb.env, extra);
      writeFileSync(amb.gitLog, '');
      esquecerWorktrees();
      try {
        const r = estadoDoPainel(amb.dir, { agoraMs: Date.UTC(2026, 5, 1), env: process.env });
        assert.equal(r.ok, true, JSON.stringify(r));
        return { r, git: amb.gitChamadas() };
      } finally {
        for (const k of Object.keys(process.env)) if (!(k in antes)) delete process.env[k];
        Object.assign(process.env, antes);
        esquecerWorktrees();
      }
    };
    const lista = (x) => x.git.filter((l) => l.includes('worktree list --porcelain')).length;
    const amb = ambiente();
    const um = contar(amb);
    for (const id of ['GM-11', 'GM-12', 'GM-13']) escreverJson(join(amb.dir, '.harness/entregas', id, 'plano.json'), planoDe(TASKS, id));
    for (const t of ['T1', 'T3']) ok(amb.cli(['abrir', t]));
    const muitos = contar(amb);
    assert.equal(muitos.git.length, um.git.length, `${um.git.length} contra ${muitos.git.length}`);
    assert.equal(lista(muitos), lista(um));
    const falha = contar(amb, { GIT_FALHAR: 'worktree list' });
    assert.deepEqual(falha.r.estado.plano ?? null, muitos.r.estado.plano ?? null);
    assert.equal(JSON.stringify(falha.r.estado.tasks ?? null), JSON.stringify(muitos.r.estado.tasks ?? null));
    if (process.env.T8_CONTAGEM) console.log(`git do painel: ${um.git.length}\n${um.git.join('\n')}`);
  });
});

test('a constante do git real existe (o invólucro o chama)', () => assert.ok(existsSync(GIT_REAL)));
