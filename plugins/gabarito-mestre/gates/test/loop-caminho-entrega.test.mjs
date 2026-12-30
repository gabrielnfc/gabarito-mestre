// GM-37 T6 (REQ-PAR-1, #108): o `abrir` cria a worktree da task em `.harness/worktrees/<entrega>/<task>`, e o `proxima` aponta para onde ela está. Tudo pelo `loop.mjs` real (processo filho),
// menos as cenas que trocam a pasta no meio do `integrar` (em processo, com o gate injetado). A worktree antiga (`.harness/worktrees/<task>`) é a que versões até a 2.9.0 criaram: aqui é posta à mão.
// MUTAÇÕES PRESCRITAS: `test/mutacoes/gm37-t6.json`.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, rmSync, rmdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { integrarComGate } from '../scripts/loop.mjs';
import { bancosVivos } from '../scripts/db-template.mjs';
import { raizesDeAnel } from '../dist/guarda.js';
import { rodarBruto, sessaoNova } from './_adaptador-helpers.mjs';
import { AQUI, CONFIG_PADRAO, PASTA_DO_ABRIR, ambiente, g, novoTmp, planoDe } from './_loop-cli-helpers.mjs';

const E = 'GM-10';
const DOCTOR = join(AQUI, '..', 'scripts', 'harness-doctor.mjs');
const PLANO = planoDe([
  { id: 'T0', deps: [], arquivos: ['src/t0.txt'] },
  { id: 'T1', deps: [], arquivos: ['src/t1.txt'] },
  { id: 'T2', deps: [], arquivos: ['src/t2.txt'] },
]);
const wts = (amb) => join(amb.dir, '.harness', 'worktrees');
const novo = (amb, t, entrega = E) => join(wts(amb), entrega, t);
const antigo = (amb, t) => join(wts(amb), t);
const ok = (r, rotulo = '') => { assert.equal(r.rc, 0, `${rotulo} ${r.out}${r.err}`); return r; };
const amb3 = (extra = {}) => ambiente({ plano: PLANO, ...extra });
const listaDoGit = (amb) => g(amb.dir, 'worktree', 'list', '--porcelain');
const registrada = (amb, caminho) => listaDoGit(amb).split('\n').includes(`worktree ${caminho}`);
const temBranch = (amb, b) => amb.branches().includes(b);

/** Tudo que há sob `dir`, sem seguir link: caminho → bytes, `dir` ou `link → alvo`. */
function foto(dir) {
  const r = {};
  const anda = (rel) => {
    for (const n of readdirSync(join(dir, rel)).sort()) {
      const p = join(rel, n);
      const st = lstatSync(join(dir, p));
      if (st.isSymbolicLink()) r[p] = `link → ${readlinkSync(join(dir, p))}`;
      else if (st.isDirectory()) { r[p] = 'dir'; anda(p); } else r[p] = readFileSync(join(dir, p), 'utf8');
    }
  };
  anda('');
  return r;
}

/** Worktree antiga da task `t` na branch `wt/<entrega>-<t>`, com um arquivo não commitado: a que uma versão até a 2.9.0 deixou aberta. */
function antigaDe(amb, entrega, t) {
  mkdirSync(wts(amb), { recursive: true });
  g(amb.dir, 'worktree', 'add', '-q', '-b', `wt/${entrega}-${t}`, antigo(amb, t), 'HEAD');
  writeFileSync(join(antigo(amb, t), 'trabalho.txt'), `da ${entrega}\n`);
  return antigo(amb, t);
}
/** `abrir` e a worktree vai para o caminho antigo, com a pasta da entrega (vazia) fora: o estado que a 2.9.0 deixava. */
function abrirNaAntiga(amb, t) {
  ok(amb.cli(['abrir', t]), `abrir ${t}`);
  if (existsSync(novo(amb, t))) {
    g(amb.dir, 'worktree', 'move', novo(amb, t), antigo(amb, t));
    rmdirSync(dirname(novo(amb, t)));
  }
  assert.equal(existsSync(antigo(amb, t)), true, 'a worktree está no caminho antigo');
  assert.equal(existsSync(join(wts(amb), E)), false, 'sem pasta da entrega');
  return antigo(amb, t);
}
/** Recusa `worktree_existe` sem efeito: branch, lista do git e tudo sob `.harness/worktrees` ficam iguais. */
function recusaIntacta(amb, args = ['abrir', 'T1'], opcoes = undefined) {
  const antes = { f: foto(wts(amb)), l: listaDoGit(amb), b: amb.branches() };
  const r = amb.cli(args, opcoes);
  assert.deepEqual([r.rc, r.j?.erro], [1, 'worktree_existe'], r.out + r.err);
  assert.deepEqual({ f: foto(wts(amb)), l: listaDoGit(amb), b: amb.branches() }, antes, 'nada foi criado nem tocado');
  return r.j.mensagem;
}

describe('abrir no caminho da entrega', () => {
  test('abrir-cria-na-pasta-da-entrega: a worktree nasce em <entrega>/<task>, na branch da task, e o abrir repetido a devolve', () => {
    const amb = amb3();
    const r = ok(amb.cli(['abrir', 'T1']));
    assert.equal(r.j.worktree, novo(amb, 'T1'));
    assert.equal(r.j.branch, 'wt/GM-10-T1');
    assert.equal(registrada(amb, novo(amb, 'T1')), true, listaDoGit(amb));
    assert.equal(g(novo(amb, 'T1'), 'symbolic-ref', '--short', 'HEAD').trim(), 'wt/GM-10-T1');
    assert.deepEqual(readdirSync(wts(amb)), [E], 'nada no caminho antigo');
    assert.equal(PASTA_DO_ABRIR(amb.dir, E, 'T1'), novo(amb, 'T1'), 'a constante do helper diz onde o abrir cria');
    const de = ok(amb.cli(['abrir', 'T1']), 'repetido');
    assert.deepEqual([de.j.ja_aberta, de.j.worktree, de.j.tmpdir], [true, novo(amb, 'T1'), r.j.tmpdir]);
  });

  test('issue-108-na-branch: a T0 da entrega parada, aberta no caminho antigo na branch dela, não impede a T0 da nova; cada uma na sua pasta', () => {
    const amb = amb3();
    const parada = antigaDe(amb, 'GM-9', 'T0');
    const antes = foto(parada);
    const r = ok(amb.cli(['abrir', 'T0']));
    assert.equal(r.j.worktree, novo(amb, 'T0'));
    assert.deepEqual(foto(parada), antes);
    assert.equal(g(parada, 'symbolic-ref', '--short', 'HEAD').trim(), 'wt/GM-9-T0');
    assert.ok(registrada(amb, parada) && registrada(amb, novo(amb, 'T0')), listaDoGit(amb));
    ok(amb.cli(['fechar', 'T0']), 'fechar a da nova');
    assert.deepEqual(foto(parada), antes, 'fechar a da nova não toca a parada');
  });

  test('issue-108-em-head-solto: a T0 parada em HEAD solto, ou com um rebase em conflito, também não impede, e a nova é a achada depois', () => {
    for (const estado of ['solto', 'rebase']) {
      const amb = amb3();
      const parada = antigaDe(amb, 'GM-9', 'T0');
      if (estado === 'solto') g(parada, 'checkout', '-q', '--detach');
      else {
        writeFileSync(join(parada, 'src', 'a.txt'), 'da parada\n');
        g(parada, 'commit', '-qam', 'feat(GM-9): a');
        writeFileSync(join(amb.dir, 'src', 'a.txt'), 'da base\n');
        g(amb.dir, 'commit', '-qam', 'feat(GM-10): b');
        assert.throws(() => g(parada, 'rebase', 'enabler/GM-10-loop'), 'o rebase para em conflito');
      }
      assert.throws(() => g(parada, 'symbolic-ref', '-q', 'HEAD'), 'a cena só vale em HEAD solto');
      const antes = foto(parada);
      assert.equal(ok(amb.cli(['abrir', 'T0']), estado).j.worktree, novo(amb, 'T0'));
      assert.deepEqual(foto(parada), antes, estado);
      assert.equal(ok(amb.cli(['fechar', 'T0']), estado).j.worktree, novo(amb, 'T0'), 'a nova é a que se fecha');
      assert.deepEqual(foto(parada), antes, estado);
      assert.ok(registrada(amb, parada), estado);
    }
  });

  test('worktree-antiga-fecha-e-integra: a aberta antes da atualização segue no caminho antigo até fechar', () => {
    const amb = amb3();
    const wt = abrirNaAntiga(amb, 'T1');
    const r = ok(amb.cli(['abrir', 'T1']), 'abrir de novo');
    assert.deepEqual([r.j.ja_aberta, r.j.worktree], [true, wt]);
    assert.deepEqual(readdirSync(wts(amb)), ['T1'], 'nada novo foi criado');
    ok(amb.cli(['iniciar', 'T1', 'implementador']), 'iniciar');
    amb.commitNaWt('T1', 'src/t1.txt');
    ok(amb.cli(['concluir', 'T1']), 'concluir');
    ok(amb.cli(['iniciar', 'T1', 'revisor']), 'revisor');
    ok(amb.cli(['veredito', 'T1', 'APROVADO', '1', '0', '0']), 'veredito');
    const i = ok(amb.cli(['integrar', 'T1']), 'integrar');
    assert.deepEqual([i.j.merge, i.j.evento, i.j.fechada], [true, true, true]);
    assert.ok(existsSync(join(amb.dir, 'src', 't1.txt')), 'o merge entrou');
    assert.equal(existsSync(wt), false, 'a antiga fechou');
    assert.equal(registrada(amb, wt), false);
  });
});

describe('abrir-recusa-colisao', () => {
  test('abrir-recusa-colisao-caixa-da-entrega: gm-10 ao lado de GM-10 recusa citando a pasta que existe', () => {
    const amb = amb3();
    mkdirSync(join(wts(amb), 'gm-10'), { recursive: true });
    const m = recusaIntacta(amb);
    assert.match(m, /\.harness\/worktrees\/gm-10 /);
    assert.match(m, /caixa/);
    assert.equal(temBranch(amb, 'wt/GM-10-T1'), false);
  });

  test('abrir-recusa-colisao-caixa-da-task: <entrega>/t1 ao abrir a T1 recusa; o mesmo nome fora da pasta da entrega não', () => {
    const amb = amb3();
    mkdirSync(novo(amb, 't1'), { recursive: true });
    assert.match(recusaIntacta(amb), /\.harness\/worktrees\/GM-10\/t1 /);
    const igual = amb3();
    mkdirSync(novo(igual, 'T1'), { recursive: true });
    writeFileSync(join(novo(igual, 'T1'), 'meu.txt'), 'importa');
    assert.match(recusaIntacta(igual), /\.harness\/worktrees\/GM-10\/T1 /);
    const fora = amb3();
    mkdirSync(antigo(fora, 't1'), { recursive: true });
    mkdirSync(novo(fora, 'T1', 'GM-9'), { recursive: true });
    ok(fora.cli(['abrir', 'T1']), 't1 no caminho antigo e T1 na pasta de outra entrega');
  });

  test('abrir-recusa-colisao-worktree-com-nome-da-entrega: a antiga de uma task de id GM-10 recusa sem perguntar ao git, e fechar a que a mensagem diz libera o abrir', () => {
    const amb = amb3();
    const outra = join(amb.dir, '.harness', 'entregas', 'GM-9');
    mkdirSync(outra, { recursive: true });
    writeFileSync(join(outra, 'plano.json'), JSON.stringify(planoDe([{ id: E, deps: [], arquivos: ['src/x.txt'] }], 'GM-9')));
    mkdirSync(wts(amb), { recursive: true });
    g(amb.dir, 'worktree', 'add', '-q', '-b', 'wt/GM-9-GM-10', antigo(amb, E), 'HEAD');
    const m = recusaIntacta(amb);
    assert.match(m, /\.harness\/worktrees\/GM-10 é a worktree/);
    assert.match(m, /fechar GM-10 --entrega <a entrega dela>/);
    recusaIntacta(amb, ['abrir', 'T1'], { extra: { GIT_FALHAR: 'worktree list' } });
    ok(amb.cli(['fechar', E, '--entrega', 'GM-9']), 'a saída que a mensagem diz');
    assert.equal(ok(amb.cli(['abrir', 'T1']), 'abrir depois').j.worktree, novo(amb, 'T1'));
  });

  test('abrir-recusa-colisao-arquivo: a pasta da entrega é um arquivo', () => {
    const amb = amb3();
    mkdirSync(wts(amb), { recursive: true });
    writeFileSync(join(wts(amb), E), 'importa');
    assert.match(recusaIntacta(amb), /\.harness\/worktrees\/GM-10 .*não é uma pasta comum/);
  });

  test('abrir-recusa-colisao-link: a pasta da entrega é um link (para pasta, para worktree ou pendurado); nada é escrito do outro lado', () => {
    for (const lado of ['pasta', 'worktree', 'pendurado']) {
      const amb = amb3();
      const fora = join(novoTmp('t6-fora-'), 'alvo');
      if (lado !== 'pendurado') mkdirSync(fora);
      if (lado === 'worktree') writeFileSync(join(fora, '.git'), 'gitdir: /nada\n');
      const antes = foto(dirname(fora));
      mkdirSync(wts(amb), { recursive: true });
      symlinkSync(fora, join(wts(amb), E));
      assert.match(recusaIntacta(amb), /\.harness\/worktrees\/GM-10 .*não é uma pasta comum/, lado);
      assert.deepEqual(foto(dirname(fora)), antes, lado);
    }
  });
});

describe('abrir-nao-recusa', () => {
  test('abrir-nao-recusa-registro-podre-com-nome-da-entrega: a antiga de nome GM-10 com a pasta apagada à mão (prunable)', () => {
    const amb = amb3();
    mkdirSync(wts(amb), { recursive: true });
    g(amb.dir, 'worktree', 'add', '-q', '-b', 'wt/GM-9-GM-10', antigo(amb, E), 'HEAD');
    rmSync(antigo(amb, E), { recursive: true });
    assert.match(listaDoGit(amb), /worktrees\/GM-10\n[\s\S]*prunable/);
    assert.equal(ok(amb.cli(['abrir', 'T1'])).j.worktree, novo(amb, 'T1'));
    assert.ok(registrada(amb, novo(amb, 'T1')));
  });

  test('abrir-nao-recusa-registro-podre-da-task: a T0 antiga de outra entrega com a pasta apagada à mão (prunable)', () => {
    const amb = amb3();
    rmSync(antigaDe(amb, 'GM-9', 'T0'), { recursive: true });
    assert.match(listaDoGit(amb), /worktrees\/T0\n[\s\S]*prunable/);
    assert.equal(ok(amb.cli(['abrir', 'T0'])).j.worktree, novo(amb, 'T0'));
    assert.ok(temBranch(amb, 'wt/GM-9-T0'), 'a branch da outra fica');
  });

  test('abrir-nao-recusa-sobra: pasta comum em worktrees/T1 e sobra na pasta da entrega, sem .git, ficam iguais em bytes', () => {
    const amb = amb3();
    mkdirSync(join(antigo(amb, 'T1'), 'sub'), { recursive: true });
    writeFileSync(join(antigo(amb, 'T1'), 'sub', 'resto.txt'), 'resto\u0000\n');
    mkdirSync(join(wts(amb), E, 'notas'), { recursive: true });
    writeFileSync(join(wts(amb), E, 'notas', 'n.txt'), 'nota');
    const antes = [foto(antigo(amb, 'T1')), foto(join(wts(amb), E, 'notas'))];
    assert.equal(ok(amb.cli(['abrir', 'T1'])).j.worktree, novo(amb, 'T1'));
    assert.deepEqual([foto(antigo(amb, 'T1')), foto(join(wts(amb), E, 'notas'))], antes);
    ok(amb.cli(['fechar', 'T1']), 'fechar com sobra na pasta da entrega');
    assert.deepEqual([foto(antigo(amb, 'T1')), foto(join(wts(amb), E, 'notas'))], antes, 'a pasta da entrega não vazia fica');
  });
});

describe('abrir-nao-deixa-pasta-vazia', () => {
  test('abrir-nao-deixa-pasta-vazia-no-desfazer: o abrir que falha depois do worktree add tira a pasta da entrega; com outra task nela, fica', () => {
    const amb = amb3();
    const falha = () => {
      const r = amb.cli(['abrir', 'T1'], { extra: { GIT_FALHAR: 'config branch.wt/GM-10-T1.gabaritoBase ' } });
      assert.deepEqual([r.rc, r.j.erro, r.j.desfeito], [1, 'tmpdir_falhou', true], r.out);
      assert.ok(amb.gitChamadas().some((l) => l.includes('worktree add')), 'a worktree chegou a nascer');
      assert.equal(temBranch(amb, 'wt/GM-10-T1'), false);
    };
    falha();
    assert.deepEqual(readdirSync(wts(amb)), []);
    ok(amb.cli(['abrir', 'T2']));
    falha();
    assert.deepEqual(readdirSync(join(wts(amb), E)), ['T2']);
  });

  test('abrir-nao-deixa-pasta-vazia-no-add-que-falha: o worktree add que nem cria também não deixa a pasta da entrega', () => {
    const amb = amb3();
    const r = amb.cli(['abrir', 'T1'], { extra: { GIT_FALHAR: 'worktree add' } });
    assert.deepEqual([r.rc, r.j.erro], [1, 'worktree_falhou'], r.out);
    assert.deepEqual(readdirSync(wts(amb)), []);
  });

  test('abrir-nao-deixa-pasta-vazia-no-fechar: fechar a última task tira a pasta da entrega; com outra aberta nela, fica', () => {
    const amb = amb3();
    ok(amb.cli(['abrir', 'T1']));
    ok(amb.cli(['abrir', 'T2']));
    ok(amb.cli(['fechar', 'T1']));
    assert.ok(existsSync(novo(amb, 'T2')), 'a outra task aberta fica');
    assert.deepEqual(readdirSync(join(wts(amb), E)), ['T2']);
    assert.ok(registrada(amb, novo(amb, 'T2')));
    ok(amb.cli(['fechar', 'T2']));
    assert.deepEqual(readdirSync(wts(amb)), []);
  });
});

describe('continuar-aponta-onde-esta', () => {
  /** A T1 em voo com o executor orquestrador: a ação do `proxima` é `continuar`. */
  const emVoo = (abre) => {
    const amb = ambiente({ plano: planoDe([{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }, { id: 'T2', deps: ['T1'], arquivos: ['src/t2.txt'] }]) }); // a T2 espera: nada a despachar
    abre(amb);
    ok(amb.cli(['iniciar', 'T1', 'implementador', '--executor', 'orquestrador', '--motivo', 'a regra barrou o agente']), 'iniciar');
    return amb;
  };
  const abreNova = (amb) => ok(amb.cli(['abrir', 'T1']));
  const proxima = (amb, opcoes) => ok(amb.cli(['proxima', '--vivos', '0'], opcoes), 'proxima').j;
  const continua = (ponteiro) => ({ tipo: 'continuar', task: 'T1', ponteiro });
  const semAviso = (p) => assert.ok(!(p.aviso ?? []).some((a) => /worktree/.test(a)), JSON.stringify(p.aviso));

  test('continuar-aponta-onde-esta-nova: o ponteiro é <entrega>/<task>, também rodado de dentro da worktree', () => {
    const amb = emVoo(abreNova);
    for (const cwd of [amb.dir, novo(amb, 'T1'), join(amb.dir, 'src')]) {
      const p = proxima(amb, { cwd });
      assert.deepEqual(p.acao, continua('.harness/worktrees/GM-10/T1'), cwd);
      semAviso(p);
    }
  });

  test('continuar-aponta-onde-esta-antiga: a aberta antes da atualização é apontada no caminho antigo, também no `junto` da fila', () => {
    const amb = emVoo((a) => abrirNaAntiga(a, 'T1'));
    const p = proxima(amb);
    assert.deepEqual(p.acao, continua('.harness/worktrees/T1'));
    semAviso(p);
    amb.semear([['duvida.aberta', { texto: 'qual biblioteca?', categoria: 'tecnica', opcoes: ['a', 'b'], task: 'T2' }]]);
    const f = proxima(amb);
    assert.equal(f.acao.tipo, 'resolver', JSON.stringify(f.acao));
    assert.deepEqual(f.acao.junto, continua('.harness/worktrees/T1'));
  });

  test('continuar-aponta-onde-esta-nenhuma: sem worktree da entrega (nenhuma, ou só a antiga de outra) fica o do núcleo, sem aviso', () => {
    const amb = emVoo(abreNova);
    g(amb.dir, 'worktree', 'remove', '--force', novo(amb, 'T1'));
    const p = proxima(amb);
    assert.deepEqual(p.acao, continua('.harness/worktrees/GM-10/T1'));
    semAviso(p);
    antigaDe(amb, 'GM-9', 'T1');
    assert.deepEqual(proxima(amb).acao, continua('.harness/worktrees/GM-10/T1'), 'a de outra entrega nunca é apontada');
  });

  test('continuar-aponta-onde-esta-git-falha: o git worktree list que falha deixa o do núcleo, com a causa em aviso e rc 0', () => {
    const amb = emVoo((a) => abrirNaAntiga(a, 'T1'));
    const p = proxima(amb, { extra: { GIT_FALHAR: 'worktree list' } });
    assert.deepEqual(p.acao, continua('.harness/worktrees/GM-10/T1'));
    const a = (p.aviso ?? []).filter((x) => /worktree/.test(x));
    assert.equal(a.length, 1, JSON.stringify(p.aviso));
    assert.match(a[0], /não conferi onde está a worktree de T1 \(git worktree list falhou/);
  });
});

describe('costura com a guarda, o banco e o doctor', () => {
  test('guarda-aceita-a-worktree-do-abrir: a worktree que o abrir cria é isenta no dist/guarda.js, e o Write do implementador nela passa', () => {
    const amb = amb3();
    const wt = ok(amb.cli(['abrir', 'T1'])).j.worktree;
    assert.deepEqual(raizesDeAnel([amb.dir], amb.dir).isentas, [wt]);
    const escreve = (alvo) => {
      const entrada = { tool_name: 'Write', tool_input: { file_path: alvo, content: 'x' }, permission_mode: 'default', session_id: sessaoNova(), cwd: wt, hook_event_name: 'PreToolUse', agent_id: 'a1', agent_type: 'gabarito-mestre:gabarito-implementador' };
      const r = rodarBruto(JSON.stringify(entrada), { repo: amb.dir, cwd: amb.dir });
      assert.equal(r.status, 0, r.stderr);
      return r.decisao;
    };
    assert.notEqual(escreve(join(wt, 'src', 't1.txt')), 'deny');
    assert.equal(escreve(join(dirname(wt), 'plano.json')), 'deny', 'a pasta da entrega segue no anel do principal');
  });

  test('banco-e-doctor-no-caminho-novo: os bancos vivos e o doctor contam a worktree do abrir', () => {
    const amb = amb3({ config: { ...CONFIG_PADRAO } });
    writeFileSync(join(amb.dir, 'AGENTS.md'), '# AGENTS.md\n\n**Nível de adoção declarado: `1`**\n');
    writeFileSync(join(amb.dir, 'package.json'), JSON.stringify({ name: 'raiz', private: true, workspaces: ['packages/*'] }));
    mkdirSync(join(amb.dir, 'packages', 'contracts'), { recursive: true });
    writeFileSync(join(amb.dir, 'packages', 'contracts', 'package.json'), JSON.stringify({ name: '@escopo/contracts', version: '1.0.0' }));
    g(amb.dir, 'add', 'AGENTS.md', 'package.json', 'packages');
    g(amb.dir, 'commit', '-q', '-m', 'chore: workspaces');
    mkdirSync(join(amb.dir, 'node_modules', '@escopo'), { recursive: true });
    symlinkSync(join('..', '..', 'packages', 'contracts'), join(amb.dir, 'node_modules', '@escopo', 'contracts'));
    appendFileSync(join(amb.dir, '.git', 'info', 'exclude'), 'node_modules/\n');
    ok(amb.cli(['abrir', 'T1']));
    assert.deepEqual([...bancosVivos(E, listaDoGit(amb))], ['gm_gm10_t1']);
    assert.deepEqual([...bancosVivos('GM-9', listaDoGit(amb))], [], 'a de outra entrega não é protegida por ela');
    const r = spawnSync(process.execPath, [DOCTOR, '--json'], { cwd: amb.dir, encoding: 'utf8', env: { ...amb.env, CLAUDE_PROJECT_DIR: amb.dir } });
    const a = JSON.parse(r.stdout).avisos.filter((x) => x.startsWith('workspaces-na-worktree: '));
    assert.equal(a.length, 1, JSON.stringify(a));
    assert.match(a[0], /^workspaces-na-worktree: GM-10\/T1: workspaces: @escopo\/contracts resolve fora da worktree/);
    assert.doesNotMatch(a[0], /(^|\s)GM-10: /, 'a pasta da entrega não é worktree');
  });
});

describe('integrar-nao-fecha-a-de-outra', () => {
  /** A T1 aprovada na worktree antiga; `trocar` a passa à branch de outra entrega. */
  const aprovadaNaAntiga = () => {
    const amb = amb3();
    const wt = abrirNaAntiga(amb, 'T1');
    ok(amb.cli(['iniciar', 'T1', 'implementador']));
    amb.commitNaWt('T1', 'src/t1.txt');
    ok(amb.cli(['concluir', 'T1']));
    ok(amb.cli(['iniciar', 'T1', 'revisor']));
    ok(amb.cli(['veredito', 'T1', 'APROVADO', '1', '0', '0']));
    return { amb, wt, trocar: () => g(wt, 'checkout', '-q', '-b', 'wt/GM-9-T1') };
  };
  const ficou = (amb, wt) => {
    assert.equal(existsSync(join(wt, 'src', 't1.txt')), true, 'a pasta ficou no lugar');
    assert.ok(registrada(amb, wt));
    assert.equal(g(wt, 'symbolic-ref', '--short', 'HEAD').trim(), 'wt/GM-9-T1');
    assert.equal(amb.eventos().at(-1).tipo, 'task.integrada');
  };

  test('integrar-nao-fecha-a-de-outra-no-gate: a pasta antiga que passa à branch de outra entrega durante o gate não é fechada', async () => {
    const { amb, wt, trocar } = aprovadaNaAntiga();
    let usos = 0;
    const avaliar = async () => { usos += 1; trocar(); return { reprova: 0, alertas: 0, relato: [], suites: 1, testes: 1, mutacoes: 0, semContagem: 0 }; };
    const r = await integrarComGate(amb.dir, 'T1', { avaliar });
    assert.equal(usos, 1);
    assert.deepEqual([r.ok, r.erro, r.causa, r.merge, r.evento], [false, 'fechar_falhou', 'worktree_ausente', true, true], JSON.stringify(r));
    ficou(amb, wt);
  });

  test('integrar-nao-fecha-a-de-outra-ja-na-base: o mesmo no caminho do commit que já está na base', async () => {
    const { amb, wt, trocar } = aprovadaNaAntiga();
    let usos = 0;
    // 1ª pergunta: o commit já está na base (0); 2ª: tem commit próprio desde a base do abrir (1)
    const ancestral = () => { usos += 1; if (usos === 1) trocar(); return usos === 1 ? 0 : 1; };
    const r = await integrarComGate(amb.dir, 'T1', { ancestral });
    assert.equal(usos, 2);
    assert.deepEqual([r.ok, r.erro, r.causa, r.merge, r.evento], [false, 'fechar_falhou', 'worktree_ausente', false, true], JSON.stringify(r));
    ficou(amb, wt);
  });
});

describe('mensagem-sem-fila', () => {
  test('mensagem-sem-fila-o-abrir-que-ela-manda-funciona: a antiga de outra entrega dá worktree_ausente, manda rodar abrir, e o abrir passa', () => {
    const amb = amb3();
    const parada = antigaDe(amb, 'GM-9', 'T1');
    const antes = foto(parada);
    const r = amb.cli(['iniciar', 'T1', 'implementador']);
    assert.deepEqual([r.rc, r.j.erro], [1, 'worktree_ausente'], r.out);
    assert.match(r.j.mensagem, /não tem a dela; rode abrir T1$/);
    assert.doesNotMatch(r.j.mensagem, /antes de esta/);
    ok(amb.cli(['abrir', 'T1']), 'o que a mensagem manda');
    ok(amb.cli(['iniciar', 'T1', 'implementador']), 'e o comando que recusou passa');
    assert.deepEqual(foto(parada), antes);
  });
});
