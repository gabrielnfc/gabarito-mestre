// GM-32 T14 (REQ-GAT-1, REQ-GAT-3, REQ-GAT-4): o `integrar` com merge, com mutações divergentes, com recursos e com mutação de banco que nasce com a task.
// Repositório git REAL por caso (helper `ambiente`), origem de verdade (repositório nu) e o CLI de verdade (`amb.cli`); nada simulado.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { ambiente, planoDe, g, gOk, novoTmp, H } from './_loop-cli-helpers.mjs';
import { diferencaDeListas, estrategiaDeRebase, versaoDoGitServe } from '../scripts/loop-integrar.mjs';
import { projetoDe } from '../lib/restauro.mjs';
import { lerProcesso } from '../dist/vaga.js';

const MSG = 'chore(GM-10): traz a base da entrega';
const BRANCH = 'enabler/GM-10-loop';
const vivos = [];
after(() => { for (const p of vivos) { try { p.kill('SIGKILL'); } catch { /* já saiu */ } } });

/** `main` numa origem de verdade (repositório nu): a linha principal. Chamar ANTES de qualquer outro commit no repositório do teste. */
function origem(amb) {
  const bare = novoTmp('loop-origem-');
  g(bare, 'init', '-q', '--bare', '-b', 'main');
  g(amb.dir, 'branch', 'main');
  g(amb.dir, 'remote', 'add', 'origin', bare);
  g(amb.dir, 'push', '-q', 'origin', 'main');
  return {
    bare,
    /** Um commit novo na `main` da origem, por um clone à parte. Devolve o sha. */
    avanca(arquivo, conteudo, msg = 'chore: main avanca') {
      const clone = novoTmp('loop-clone-');
      g(clone, 'clone', '-q', bare, '.');
      for (const [k, v] of [['user.email', 't@t'], ['user.name', 't'], ['commit.gpgsign', 'false']]) g(clone, 'config', k, v);
      mkdirSync(dirname(join(clone, arquivo)), { recursive: true });
      writeFileSync(join(clone, arquivo), conteudo);
      g(clone, 'add', arquivo);
      g(clone, 'commit', '-q', '-m', msg);
      g(clone, 'push', '-q', 'origin', 'main');
      return g(clone, 'rev-parse', 'HEAD').trim();
    },
  };
}

/** Commit direto na branch da entrega (a worktree principal), como outra task integrada ou o orquestrador. */
function naEntrega(amb, arquivo, conteudo, msg = 'chore(GM-10): avanca a entrega') {
  mkdirSync(dirname(join(amb.dir, arquivo)), { recursive: true });
  writeFileSync(join(amb.dir, arquivo), conteudo);
  g(amb.dir, 'add', arquivo);
  g(amb.dir, 'commit', '-q', '-m', msg);
}

/** A task traz a linha principal por 1 merge. `resolver(wt)` escreve a resolução do conflito, se houver. */
function trazMain(wt, resolver) {
  g(wt, 'fetch', '-q', 'origin');
  const r = gOk(wt, 'merge', '-q', '-m', MSG, 'origin/main');
  if (r.status === 0) return;
  assert.ok(resolver, `merge com conflito sem resolver: ${r.stdout}${r.stderr}`);
  resolver(wt);
  g(wt, 'add', '-A');
  g(wt, 'commit', '-q', '-m', MSG);
}

const abrirEIniciar = (amb, t = 'T1') => { for (const a of [['abrir', t], ['iniciar', t, 'implementador']]) assert.equal(amb.cli(a).rc, 0, a.join(' ')); };
/** concluir → iniciar revisor → APROVADO; devolve a saída do `iniciar revisor`. */
function aprovarTask(amb, t = 'T1', rodada = '1') {
  const saidas = [['concluir', t], ['iniciar', t, 'revisor'], ['veredito', t, 'APROVADO', rodada, '0', '0']].map((a) => {
    const r = amb.cli(a);
    assert.equal(r.rc, 0, `${a.join(' ')} ${r.out}${r.err}`);
    return r;
  });
  return saidas[1];
}
const planoT1 = (arquivos, extra = {}) => planoDe([{ id: 'T1', deps: [], arquivos, ...extra }]);
const chamadas = (amb, re) => amb.gitChamadas().filter((l) => re.test(l));
const REBASE = / rebase( |$)/;

/** Mutações do arquivo da task: todas sobre `src/t1.txt` (conteúdo `x`), todas mortas pelo teste. */
const muts = (n, { mudar = {} } = {}) => Array.from({ length: n }, (_, i) => ({ nome: `m${i + 1}`, arquivo: 'src/t1.txt', de: 'x', para: 'y', teste: 'grep -q x src/t1.txt', ...(mudar[`m${i + 1}`] ?? {}) }));
const MUTS = 'src/muts.json';
const ESC_MUTS = ['src/t1.txt', MUTS];

describe('integrar com merge na task (REQ-GAT-3)', () => {
  test('task-com-merge-ate-integrada: a T6 do PBI-4, do merge da linha principal até task.integrada, sem contorno', () => {
    const amb = ambiente({ plano: planoT1(['src/t1.txt']) });
    const o = origem(amb);
    const m = o.avanca('docs/m.txt', 'da main\n');
    abrirEIniciar(amb);
    amb.commitNaWt('T1', 'src/t1.txt');
    trazMain(amb.wt('T1'));
    aprovarTask(amb);
    const r = amb.cli(['integrar', 'T1']);
    assert.equal(r.rc, 0, r.out + r.err);
    assert.equal(r.j.merge, true);
    assert.equal(r.j.evento, true);
    assert.ok(amb.tipos().includes('task.integrada'));
    assert.equal(g(amb.dir, 'merge-base', '--is-ancestor', m, 'HEAD') === '', true, 'o commit da main entrou pelo merge, não por cópia');
    assert.ok(existsSync(join(amb.dir, 'docs/m.txt')));
    assert.ok(r.j.relato.some((l) => /^aviso: merge [0-9a-f]{12}: igual ao automático$/.test(l)), r.j.relato.join('\n'));
  });

  test('base-ancestral-sem-rebase: com a base já na task o integrar não rebaseia (o merge e o commit da linha ficam como estão)', () => {
    const amb = ambiente({ plano: planoT1(['src/t1.txt']) });
    const o = origem(amb);
    o.avanca('docs/m.txt', 'da main\n');
    abrirEIniciar(amb);
    amb.commitNaWt('T1', 'src/t1.txt');
    trazMain(amb.wt('T1'));
    aprovarTask(amb);
    const topoDaTask = amb.topo(`wt/GM-10-T1`);
    const r = amb.cli(['integrar', 'T1']);
    assert.equal(r.rc, 0, r.out + r.err);
    assert.deepEqual(chamadas(amb, REBASE), [], 'nenhum git rebase');
    assert.equal(amb.topo(), topoDaTask, 'a entrega andou por fast-forward até o mesmo commit revisado');
  });

  test('rebase-merges-preserva: base que andou depois do merge ⇒ rebase --rebase-merges; o merge continua um merge e o commit da main entra 1 vez (o git o copia: o gate o reconhece pelo patch)', () => {
    const amb = ambiente({ plano: planoT1(['src/t1.txt']) });
    const o = origem(amb);
    o.avanca('docs/m.txt', 'da main\n');
    abrirEIniciar(amb);
    amb.commitNaWt('T1', 'src/t1.txt');
    trazMain(amb.wt('T1'));
    aprovarTask(amb);
    naEntrega(amb, 'src/outra.txt', 'outra task\n');
    const antes = amb.topo();
    const r = amb.cli(['integrar', 'T1']);
    assert.equal(r.rc, 0, r.out + r.err);
    assert.equal(chamadas(amb, /rebase --rebase-merges /).length, 1, amb.gitChamadas().join('\n'));
    assert.equal(g(amb.dir, 'rev-list', '--min-parents=2', '--count', `${antes}..HEAD`).trim(), '1', 'o merge da task continua um merge');
    assert.equal(g(amb.dir, 'rev-list', '--count', `${antes}..HEAD`).trim(), '3', 'o commit da task, o da main e o merge: nada achatado nem duplicado');
    assert.deepEqual(g(amb.dir, 'log', '--no-merges', '--format=%s', `${antes}..HEAD`).trim().split('\n').sort(), ['chore: main avanca', 'feat(GM-10): trabalho']);
    assert.ok(existsSync(join(amb.dir, 'src/outra.txt')) && existsSync(join(amb.dir, 'docs/m.txt')));
  });

  test('sem-merge-igual: task sem merge, com a base andando, rebaseia como antes, sem fetch e sem merge-tree', () => {
    const amb = ambiente({ plano: planoT1(['src/t1.txt']) });
    amb.aprovar('T1');
    naEntrega(amb, 'src/outra.txt', 'outra task\n');
    const r = amb.cli(['integrar', 'T1']);
    assert.equal(r.rc, 0, r.out + r.err);
    assert.equal(chamadas(amb, / rebase refs\/heads\//).length, 1);
    assert.deepEqual(chamadas(amb, /--rebase-merges|fetch|merge-tree/), []);
    assert.deepEqual(r.j.relato, []);
  });

  test('fora-do-escopo-ao-lado-do-merge-reprova: o commit próprio fora do escopo reprova, e o arquivo da main não entra na conta', () => {
    const amb = ambiente({ plano: planoT1(['src/t1.txt']) });
    const o = origem(amb);
    o.avanca('docs/m.txt', 'da main\n');
    abrirEIniciar(amb);
    amb.commitNaWt('T1', 'src/t1.txt');
    trazMain(amb.wt('T1'));
    amb.commitNaWt('T1', 'src/escondido.txt', 'fora\n');
    aprovarTask(amb);
    const topo = amb.topo();
    const r = amb.cli(['integrar', 'T1']);
    assert.equal(r.rc, 1, r.out);
    assert.equal(r.j.erro, 'gate_reprovado');
    const relato = r.j.relato.join('\n');
    assert.match(relato, /fora do escopo: src\/escondido\.txt$/m);
    assert.doesNotMatch(relato, /docs\/m\.txt/);
    assert.equal(amb.topo(), topo);
    assert.ok(!amb.tipos().includes('task.integrada'));
  });

  /** Entrega e main mexem em `src/a.txt` a partir do mesmo ponto; a task, aberta depois, resolve ficando só com a versão da entrega. */
  function comConflito(arquivos) {
    const amb = ambiente({ plano: planoT1(arquivos) });
    const o = origem(amb);
    o.avanca('src/a.txt', 'MAIN\n');
    naEntrega(amb, 'src/a.txt', 'ENTREGA\n');
    abrirEIniciar(amb);
    amb.commitNaWt('T1', 'src/t1.txt');
    trazMain(amb.wt('T1'), (wt) => writeFileSync(join(wt, 'src/a.txt'), 'ENTREGA\n'));
    return { amb, o };
  }

  test('conflito-com-um-lado-aparece: conflito resolvido só com a versão da entrega, dentro do escopo, aparece ao revisor e no relato do integrar', () => {
    const { amb } = comConflito(['src/t1.txt', 'src/a.txt']);
    const rev = aprovarTask(amb);
    assert.equal(rev.j.merges.length, 1, rev.out);
    assert.deepEqual(rev.j.merges[0].arquivos, ['src/a.txt']);
    assert.deepEqual(rev.j.merges[0].conflito, ['src/a.txt']);
    assert.deepEqual(rev.j.merges[0].fora_do_escopo, []);
    assert.ok(rev.j.aviso.some((l) => /resolvido à mão em src\/a\.txt \(conflito: src\/a\.txt\)/.test(l)), rev.out);
    const r = amb.cli(['integrar', 'T1']);
    assert.equal(r.rc, 0, r.out + r.err);
    assert.ok(r.j.relato.some((l) => /^aviso: merge [0-9a-f]{12}: resolvido à mão em src\/a\.txt \(conflito: src\/a\.txt\)$/.test(l)), r.j.relato.join('\n'));
  });

  test('conflito-fora-do-escopo-reprova: o mesmo conflito, com o arquivo fora do escopo, recusa e nada é integrado', () => {
    const { amb } = comConflito(['src/t1.txt']);
    const rev = aprovarTask(amb);
    assert.deepEqual(rev.j.merges[0].fora_do_escopo, ['src/a.txt'], 'o revisor já vê que está fora do escopo');
    const topo = amb.topo();
    const topoTask = amb.topo('wt/GM-10-T1');
    const r = amb.cli(['integrar', 'T1']);
    assert.equal(r.rc, 1, r.out);
    assert.equal(r.j.erro, 'merge_fora_do_escopo');
    assert.match(r.j.mensagem, /src\/a\.txt/);
    assert.equal(r.j.merge, false);
    assert.equal(amb.topo(), topo);
    assert.equal(amb.topo('wt/GM-10-T1'), topoTask);
    assert.ok(!amb.tipos().includes('task.integrada'));
    assert.deepEqual(chamadas(amb, REBASE), [], 'recusou antes de mexer na branch');
  });

  test('merge-com-arquivo-a-mais-fora-do-escopo-reprova: merge sem conflito que leva um arquivo que o automático não traria', () => {
    const amb = ambiente({ plano: planoT1(['src/t1.txt']) });
    const o = origem(amb);
    o.avanca('docs/m.txt', 'da main\n');
    abrirEIniciar(amb);
    amb.commitNaWt('T1', 'src/t1.txt');
    const wt = amb.wt('T1');
    g(wt, 'fetch', '-q', 'origin');
    g(wt, 'merge', '-q', '--no-commit', '--no-ff', 'origin/main');
    writeFileSync(join(wt, 'src/escondido.txt'), 'dentro do merge\n');
    g(wt, 'add', 'src/escondido.txt');
    g(wt, 'commit', '-q', '-m', MSG);
    aprovarTask(amb);
    const r = amb.cli(['integrar', 'T1']);
    assert.equal(r.rc, 1, r.out);
    assert.equal(r.j.erro, 'merge_fora_do_escopo');
    assert.match(r.j.mensagem, /src\/escondido\.txt/);
    assert.doesNotMatch(r.j.mensagem, /docs\/m\.txt/);
  });

  test('fetch-falha-nao-integra: sem ler a linha principal a task com merge não entra', () => {
    const amb = ambiente({ plano: planoT1(['src/t1.txt']) });
    const o = origem(amb);
    o.avanca('docs/m.txt', 'da main\n');
    abrirEIniciar(amb);
    amb.commitNaWt('T1', 'src/t1.txt');
    trazMain(amb.wt('T1'));
    aprovarTask(amb);
    const topo = amb.topo();
    const r = amb.cli(['integrar', 'T1'], { extra: { GIT_FALHAR: 'fetch' } });
    assert.equal(r.rc, 1, r.out);
    assert.equal(r.j.erro, 'linha_principal_ilegivel');
    assert.equal(r.j.merge, false);
    assert.equal(amb.topo(), topo);
    assert.ok(!amb.tipos().includes('task.integrada'));
    assert.deepEqual(chamadas(amb, REBASE), []);
  });

  test('merge-tree-indisponivel-recusa-e-nao-pula: sem a comparação com o automático a task com merge não entra', () => {
    const amb = ambiente({ plano: planoT1(['src/t1.txt']) });
    const o = origem(amb);
    o.avanca('docs/m.txt', 'da main\n');
    abrirEIniciar(amb);
    amb.commitNaWt('T1', 'src/t1.txt');
    trazMain(amb.wt('T1'));
    aprovarTask(amb);
    const r = amb.cli(['integrar', 'T1'], { extra: { GIT_FALHAR: 'merge-tree' } });
    assert.equal(r.rc, 1, r.out);
    assert.equal(r.j.erro, 'merge_tree_indisponivel');
    assert.ok(!amb.tipos().includes('task.integrada'));
  });

  test('merge-de-3-pais-recusa: só conferi merge de 2 pais', () => {
    const amb = ambiente({ plano: planoT1(['src/t1.txt']) });
    const o = origem(amb);
    o.avanca('docs/m.txt', 'da main\n');
    abrirEIniciar(amb);
    amb.commitNaWt('T1', 'src/t1.txt');
    const wt = amb.wt('T1');
    g(wt, 'fetch', '-q', 'origin');
    const lado = g(wt, 'commit-tree', `${amb.topo(BRANCH)}^{tree}`, '-p', amb.topo(BRANCH), '-m', 'lado').trim();
    g(wt, 'merge', '-q', '-m', MSG, 'origin/main', lado);
    assert.equal(g(wt, 'rev-list', '--parents', '-n1', 'HEAD').trim().split(' ').length, 4, 'o merge é de 3 pais');
    aprovarTask(amb);
    const r = amb.cli(['integrar', 'T1']);
    assert.equal(r.rc, 1, r.out);
    assert.equal(r.j.erro, 'merge_nao_conferivel');
    assert.ok(!amb.tipos().includes('task.integrada'));
  });

  /** Merge sem conflito que leva um arquivo a mais (emenda manual) com esse arquivo DENTRO do escopo. */
  function comEmendaManual() {
    const amb = ambiente({ plano: planoT1(['src/t1.txt', 'src/escondido.txt']) });
    const o = origem(amb);
    o.avanca('docs/m.txt', 'da main\n');
    abrirEIniciar(amb);
    amb.commitNaWt('T1', 'src/t1.txt');
    const wt = amb.wt('T1');
    g(wt, 'fetch', '-q', 'origin');
    g(wt, 'merge', '-q', '--no-commit', '--no-ff', 'origin/main');
    writeFileSync(join(wt, 'src/escondido.txt'), 'EVIL\n');
    g(wt, 'add', 'src/escondido.txt');
    g(wt, 'commit', '-q', '-m', MSG);
    return amb;
  }

  test('merge-a-mao-com-base-andando-recusa: a emenda manual do merge, dentro do escopo, se perderia no rebase-merges ⇒ recusa antes do rebase e nada é integrado', () => {
    const amb = comEmendaManual();
    aprovarTask(amb);
    naEntrega(amb, 'src/outra.txt', 'outra task\n');
    const topo = amb.topo();
    const topoTask = amb.topo('wt/GM-10-T1');
    const r = amb.cli(['integrar', 'T1']);
    assert.equal(r.rc, 1, r.out);
    assert.equal(r.j.erro, 'merge_a_mao_sem_base');
    assert.match(r.j.mensagem, /src\/escondido\.txt/);
    assert.match(r.j.mensagem, /concluir T1 --motivo gate/);
    assert.match(r.j.mensagem, /git merge -m "chore\(GM-10\): traz a base da entrega" /, 'a saída leva o -m do padrão do gate');
    assert.equal(r.j.merge, false);
    assert.equal(amb.topo(), topo);
    assert.equal(amb.topo('wt/GM-10-T1'), topoTask);
    assert.ok(!amb.tipos().includes('task.integrada'));
    assert.deepEqual(chamadas(amb, REBASE), [], 'recusou antes de mexer na branch');
  });

  test('merge-a-mao-com-base-parada-integra-e-preserva: sem a base andar não há rebase e a emenda manual chega inteira', () => {
    const amb = comEmendaManual();
    aprovarTask(amb);
    const r = amb.cli(['integrar', 'T1']);
    assert.equal(r.rc, 0, r.out + r.err);
    assert.deepEqual(chamadas(amb, REBASE), []);
    assert.equal(g(amb.dir, 'show', 'HEAD:src/escondido.txt'), 'EVIL\n');
  });

  test('iniciar-revisor-fetch-falha-avisa: sem ler a linha principal o revisor não recebe merges, mas recebe o aviso de que não foram conferidos', () => {
    const amb = ambiente({ plano: planoT1(['src/t1.txt']) });
    const o = origem(amb);
    o.avanca('docs/m.txt', 'da main\n');
    abrirEIniciar(amb);
    amb.commitNaWt('T1', 'src/t1.txt');
    trazMain(amb.wt('T1'));
    assert.equal(amb.cli(['concluir', 'T1']).rc, 0);
    const r = amb.cli(['iniciar', 'T1', 'revisor'], { extra: { GIT_FALHAR: 'fetch' } });
    assert.equal(r.rc, 0, r.out + r.err);
    assert.equal(r.j.merges, undefined);
    assert.ok((r.j.aviso ?? []).some((l) => /merges da task não conferidos para o revisor \(linha_principal_ilegivel\)/.test(l)), r.out);
  });

  /** A main ganha um merge (lado.txt) com a base parada; `aMao` leva um arquivo a mais, na main, fora do escopo da task. A task só traz a main. */
  function comMergeNaMain(aMao) {
    const amb = ambiente({ plano: planoT1(['src/t1.txt']) });
    const o = origem(amb);
    const clone = novoTmp('loop-clone-');
    g(clone, 'clone', '-q', o.bare, '.');
    for (const [k, v] of [['user.email', 't@t'], ['user.name', 't'], ['commit.gpgsign', 'false']]) g(clone, 'config', k, v);
    g(clone, 'checkout', '-q', '-b', 'lado');
    writeFileSync(join(clone, 'lado.txt'), 'lado\n');
    g(clone, 'add', 'lado.txt');
    g(clone, 'commit', '-q', '-m', 'chore: lado');
    g(clone, 'checkout', '-q', 'main');
    writeFileSync(join(clone, 'm2.txt'), 'm2\n');
    g(clone, 'add', 'm2.txt');
    g(clone, 'commit', '-q', '-m', 'chore: m2');
    g(clone, 'merge', '-q', '--no-commit', '--no-ff', 'lado');
    if (aMao) {
      writeFileSync(join(clone, 'docs-extra.txt'), 'a mais, na main\n');
      g(clone, 'add', 'docs-extra.txt');
    }
    g(clone, 'commit', '-q', '-m', 'chore: merge na main');
    g(clone, 'push', '-q', 'origin', 'main');
    abrirEIniciar(amb);
    amb.commitNaWt('T1', 'src/t1.txt');
    trazMain(amb.wt('T1'));
    aprovarTask(amb);
    return amb;
  }

  test('merge-na-propria-main-nao-entra-na-conta: merge resolvido à mão na linha principal, fora do escopo, e a task só o traz ⇒ integra', () => {
    const amb = comMergeNaMain(true);
    const r = amb.cli(['integrar', 'T1']);
    assert.equal(r.rc, 0, r.out + r.err);
    assert.ok(existsSync(join(amb.dir, 'docs-extra.txt')));
  });

  test('merge-a-mao-na-propria-main-com-base-andando-recusa: o rebase-merges refaria o merge da main pelo automático e perderia a resolução ⇒ recusa antes do rebase, nada integrado, topos intactos', () => {
    const amb = comMergeNaMain(true);
    naEntrega(amb, 'src/outra.txt', 'outra task\n');
    const topo = amb.topo();
    const topoTask = amb.topo('wt/GM-10-T1');
    const r = amb.cli(['integrar', 'T1']);
    assert.equal(r.rc, 1, r.out + r.err);
    assert.equal(r.j.erro, 'merge_a_mao_sem_base');
    assert.match(r.j.mensagem, /docs-extra\.txt/);
    assert.equal(r.j.merge, false);
    assert.equal(amb.topo(), topo, 'a branch da entrega não andou');
    assert.equal(amb.topo('wt/GM-10-T1'), topoTask, 'a branch da task não foi reescrita');
    assert.ok(!amb.tipos().includes('task.integrada'));
    assert.deepEqual(chamadas(amb, REBASE), [], 'recusou antes de mexer na branch');
  });

  test('merge-automatico-da-main-com-base-andando-integra: o merge da main igual ao automático sobrevive ao rebase-merges (controle)', () => {
    const amb = comMergeNaMain(false);
    naEntrega(amb, 'src/outra.txt', 'outra task\n');
    const r = amb.cli(['integrar', 'T1']);
    assert.equal(r.rc, 0, r.out + r.err);
    assert.equal(chamadas(amb, REBASE).length, 1, 'rebeaseou de fato');
    assert.equal(g(amb.dir, 'show', 'HEAD:lado.txt'), 'lado\n');
    assert.equal(g(amb.dir, 'show', 'HEAD:src/outra.txt'), 'outra task\n');
    assert.ok(amb.tipos().includes('task.integrada'));
  });
});

describe('integrar com o arquivo de mutações da base (REQ-GAT-4)', () => {
  const comMuts = (lista) => JSON.stringify(lista, null, 1);
  /** A entrega e a task partem de `antes` em src/muts.json; o resto o teste conduz. */
  function ambMuts(antes, extra = {}) {
    const amb = ambiente({ plano: planoT1(ESC_MUTS, { mutacoes: MUTS, ...extra }) });
    origem(amb);
    naEntrega(amb, MUTS, comMuts(antes));
    return amb;
  }
  const trazAEntrega = (wt) => g(wt, 'merge', '-q', '-m', MSG, BRANCH);

  test('base-8-task-5-recusa: a base ganhou 3 depois do ancestral e a task segue com as 5', () => {
    const amb = ambMuts(muts(5));
    abrirEIniciar(amb);
    amb.commitNaWt('T1', 'src/t1.txt');
    naEntrega(amb, MUTS, comMuts(muts(8)));
    aprovarTask(amb);
    const topo = amb.topo();
    const r = amb.cli(['integrar', 'T1']);
    assert.equal(r.rc, 1, r.out);
    assert.equal(r.j.erro, 'mutacoes_divergentes');
    assert.deepEqual(r.j.faltam, ['m6', 'm7', 'm8']);
    assert.deepEqual(r.j.mudaram, []);
    assert.match(r.j.mensagem, /pede o remoto origin com a base da entrega/, 'a saída avisa que trazer a base exige o remoto origin');
    assert.equal(r.j.merge, false);
    assert.equal(amb.topo(), topo);
    assert.ok(!amb.tipos().includes('task.integrada'));
    assert.deepEqual(chamadas(amb, REBASE), [], 'recusou antes de rebasear');
  });

  test('task-8-base-5-antiga-integra: a base parada desde o ancestral não manda; vale o arquivo do commit revisado (#60)', () => {
    const amb = ambMuts(muts(5));
    abrirEIniciar(amb);
    amb.commitNaWt('T1', 'src/t1.txt');
    amb.commitNaWt('T1', MUTS, comMuts(muts(8)));
    naEntrega(amb, 'src/outra.txt', 'outra task\n');
    aprovarTask(amb);
    const r = amb.cli(['integrar', 'T1']);
    assert.equal(r.rc, 0, r.out + r.err);
    assert.equal(r.j.mutacoes.total, 8);
  });

  test('task-trouxe-8-e-acrescentou-1-integra-9: trazer a base anda o ancestral; o que a task acrescentou vale', () => {
    const amb = ambMuts(muts(5));
    abrirEIniciar(amb);
    amb.commitNaWt('T1', 'src/t1.txt');
    naEntrega(amb, MUTS, comMuts(muts(8)));
    trazAEntrega(amb.wt('T1'));
    amb.commitNaWt('T1', MUTS, comMuts(muts(9)));
    aprovarTask(amb);
    const r = amb.cli(['integrar', 'T1']);
    assert.equal(r.rc, 0, r.out + r.err);
    assert.equal(r.j.mutacoes.total, 9);
  });

  test('divergente-lista-faltam-e-mudaram: a recusa diz, por nome, o que falta e o que mudou', () => {
    const amb = ambMuts(muts(5));
    abrirEIniciar(amb);
    amb.commitNaWt('T1', 'src/t1.txt');
    naEntrega(amb, MUTS, comMuts(muts(8, { mudar: { m2: { para: 'z' } } })));
    aprovarTask(amb);
    const r = amb.cli(['integrar', 'T1']);
    assert.equal(r.j.erro, 'mutacoes_divergentes');
    assert.deepEqual(r.j.faltam, ['m6', 'm7', 'm8']);
    assert.deepEqual(r.j.mudaram, ['m2']);
    assert.match(r.j.mensagem, /faltam: m6, m7, m8; mudaram: m2/);
    assert.match(r.j.mensagem, /git merge -m "chore\(GM-10\): traz a base da entrega" enabler\/GM-10-loop/);
    assert.match(r.j.mensagem, /concluir T1 --motivo gate/);
  });

  test('divergente-fora-do-escopo-nao-recusa: arquivo de mutações fora do escopo da task é lido da árvore principal e não diverge', () => {
    const amb = ambiente({ plano: planoT1(['src/t1.txt'], { mutacoes: 'mut.json' }) });
    writeFileSync(join(amb.dir, 'mut.json'), comMuts(muts(3)));
    g(amb.dir, 'add', 'mut.json');
    g(amb.dir, 'commit', '-q', '-m', 'chore(GM-10): mutacoes legado');
    abrirEIniciar(amb);
    amb.commitNaWt('T1', 'src/t1.txt');
    naEntrega(amb, 'mut.json', comMuts(muts(4)));
    aprovarTask(amb);
    const r = amb.cli(['integrar', 'T1']);
    assert.equal(r.rc, 0, r.out + r.err);
    assert.equal(r.j.mutacoes.total, 4, 'o gate leu a árvore principal');
  });

  test('divergente-pela-saida-dita-integra: segue a mensagem (merge da base, concluir --motivo gate, revisor novo) e chega a task.integrada', () => {
    const amb = ambMuts(muts(5));
    abrirEIniciar(amb);
    amb.commitNaWt('T1', 'src/t1.txt');
    naEntrega(amb, MUTS, comMuts(muts(8)));
    aprovarTask(amb);
    const recusa = amb.cli(['integrar', 'T1']);
    assert.equal(recusa.j.erro, 'mutacoes_divergentes');
    const [, assunto, ramoDaEntrega] = /`git merge -m "([^"]+)" ([^`\s]+)`/.exec(recusa.j.mensagem);
    g(amb.wt('T1'), 'merge', '-q', '-m', assunto, ramoDaEntrega);
    const c = amb.cli(['concluir', 'T1', '--motivo', 'gate']);
    assert.equal(c.rc, 0, c.out + c.err);
    aprovarTaskDeNovo(amb);
    const r = amb.cli(['integrar', 'T1']);
    assert.equal(r.rc, 0, r.out + r.err);
    assert.equal(r.j.mutacoes.total, 8);
    assert.ok(amb.tipos().includes('task.integrada'));
  });

  function aprovarTaskDeNovo(amb) {
    for (const a of [['iniciar', 'T1', 'revisor'], ['veredito', 'T1', 'APROVADO', '1', '0', '0']]) {
      const r = amb.cli(a);
      assert.equal(r.rc, 0, `${a.join(' ')} ${r.out}${r.err}`);
    }
  }

  test('diferencaDeListas: faltam e mudaram por nome; JSON ilegível diz que não comparou', () => {
    const lista = (...n) => JSON.stringify(n.map((nome) => ({ nome, de: 'a' })));
    assert.deepEqual(diferencaDeListas(lista('a', 'b', 'c'), lista('a')), { faltam: ['b', 'c'], mudaram: [], ilegivel: false });
    assert.deepEqual(diferencaDeListas(JSON.stringify([{ nome: 'a', de: 'x' }]), lista('a')), { faltam: [], mudaram: ['a'], ilegivel: false });
    assert.deepEqual(diferencaDeListas(null, lista('a')), { faltam: [], mudaram: [], ilegivel: false });
    assert.equal(diferencaDeListas('{torto', lista('a')).ilegivel, true);
  });
});

describe('iniciar revisor traz as mutações acrescentadas pelo CLI (REQ-GAT-4)', () => {
  test('iniciar-revisor-traz-mutacoes: {total, acrescentadas} do último mutacoes.gravadas da task; sem o evento, o campo não existe', () => {
    const semEvento = ambiente({ plano: planoT1(['src/t1.txt']) });
    abrirEIniciar(semEvento);
    semEvento.commitNaWt('T1', 'src/t1.txt');
    assert.equal(semEvento.cli(['concluir', 'T1']).rc, 0);
    const sem = semEvento.cli(['iniciar', 'T1', 'revisor']);
    assert.equal(sem.rc, 0, sem.out);
    assert.equal(Object.hasOwn(sem.j, 'mutacoes'), false);

    const amb = ambiente({ plano: planoT1(['src/t1.txt']) });
    abrirEIniciar(amb);
    amb.commitNaWt('T1', 'src/t1.txt');
    assert.equal(amb.cli(['concluir', 'T1']).rc, 0);
    // dois eventos da MESMA task: vale o último, não o primeiro
    amb.semear([['mutacoes.gravadas', { task: 'T1', sha256: H('a'), total: 6, acrescentadas: 1 }], ['mutacoes.gravadas', { task: 'T1', sha256: H('b'), total: 8, acrescentadas: 3 }]]);
    const com = amb.cli(['iniciar', 'T1', 'revisor']);
    assert.equal(com.rc, 0, com.out);
    assert.deepEqual(com.j.mutacoes, { total: 8, acrescentadas: 3 });
  });
});

describe('integrar passa os recursos da task e confere o banco que nasce com ela (REQ-GAT-1)', () => {
  const sha = (t) => createHash('sha256').update(t).digest('hex');
  test('integrar-passa-os-recursos-da-task: o recurso da task em uso por gate vivo chega ao gate real do integrar e barra', () => {
    const amb = ambiente({ plano: planoT1(['src/t1.txt'], { recursos: ['banco'] }) });
    amb.aprovar('T1');
    const estado = novoTmp('loop-estado-');
    const pasta = join(estado, 'sujo');
    mkdirSync(pasta, { recursive: true, mode: 0o700 });
    const dono = spawn('sleep', ['120'], { stdio: 'ignore' });
    vivos.push(dono);
    const l = lerProcesso(dono.pid);
    assert.equal(l.estado, 'vivo');
    const projeto = projetoDe(amb.dir).projeto;
    writeFileSync(join(pasta, `${projeto}.banco.json`), JSON.stringify({ projeto, recurso: 'banco', comando: 'true', arquivo: 'src/a.txt', raiz: amb.dir, sha256: sha('ORIG\n'), pid: dono.pid, inicio: l.inicio, em: 1 }), { flag: 'wx' });
    const topo = amb.topo();
    const r = amb.cli(['integrar', 'T1'], { extra: { GABARITO_ESTADO_DIR: estado } });
    assert.equal(r.rc, 1, r.out);
    assert.equal(r.j.erro, 'gate_erro');
    assert.match(r.j.mensagem, /recurso_em_uso/);
    assert.equal(amb.topo(), topo);
    assert.ok(!amb.tipos().includes('task.integrada'));
  });

  const BANCO = JSON.stringify([{ nome: 'm1', arquivo: 'src/dados.db', de: 'a', para: 'b', teste: 'true' }]);
  const configBanco = (marca, restaurar) => ({ gates: { suites: [`touch ${marca}; echo '# pass 1'`], banco: ['src/*.db'], ...(restaurar ? { restaurar } : {}) }, loop: { slots: 2 } });
  const planoBanco = planoT1(['src/t1.txt', MUTS, 'src/dados.db'], { mutacoes: MUTS });
  const comBanco = (amb) => amb.aprovar('T1', 'src/t1.txt', [[MUTS, BANCO], ['src/dados.db', 'a\n']]);

  test('mutacao-de-banco-nascida-na-task-recusa-no-integrar: o JSON que o abrir não viu, com mutação em arquivo de banco sem restauro, recusa antes do gate e nada é integrado', () => {
    const marca = join(novoTmp('loop-marca-'), 'gate-rodou');
    const amb = ambiente({ config: configBanco(marca), plano: planoBanco });
    comBanco(amb);
    const topo = amb.topo();
    const r = amb.cli(['integrar', 'T1']);
    assert.equal(r.rc, 1, r.out + r.err);
    assert.equal(r.j.erro, 'mutacao_sem_restauro');
    assert.match(r.j.mensagem, /src\/dados\.db/);
    assert.match(r.j.mensagem, /declare recurso e restaurar/, 'a saída vai na mensagem');
    assert.equal(r.j.merge, false);
    assert.equal(r.j.evento, false);
    assert.equal(existsSync(marca), false, 'o gate não rodou');
    assert.equal(amb.topo(), topo);
    assert.ok(!amb.tipos().includes('task.integrada'));
    assert.deepEqual(chamadas(amb, REBASE), []);
  });

  test('mutacao-de-banco-com-restauro-segue-para-o-gate: a mesma mutação com `gates.restaurar` que casa passa pela conferência e chega ao gate', () => {
    const marca = join(novoTmp('loop-marca-'), 'gate-rodou');
    const amb = ambiente({ config: configBanco(marca, [{ arquivo: 'src/*.db', recurso: 'banco', comando: 'true', conferir: 'true' }]), plano: planoBanco });
    comBanco(amb);
    const r = amb.cli(['integrar', 'T1']);
    assert.notEqual(r.j.erro, 'mutacao_sem_restauro', r.out);
    assert.equal(existsSync(marca), true, 'o gate rodou');
  });
});

describe('funções puras do integrar com merge', () => {
  test('estrategiaDeRebase: ancestral nenhum; senão rebase-merges com merge e rebase sem', () => {
    assert.equal(estrategiaDeRebase({ ancestral: true, merge: false }), 'nenhum');
    assert.equal(estrategiaDeRebase({ ancestral: true, merge: true }), 'nenhum');
    assert.equal(estrategiaDeRebase({ ancestral: false, merge: true }), 'rebase-merges');
    assert.equal(estrategiaDeRebase({ ancestral: false, merge: false }), 'rebase');
  });

  test('versaoDoGitServe: merge-tree --write-tree pede 2.38', () => {
    for (const v of ['git version 2.38.0', 'git version 2.50.1 (Apple Git-155)', 'git version 3.0.0', 'git version 2.100.0']) assert.equal(versaoDoGitServe(v), true, v);
    for (const v of ['git version 2.37.9', 'git version 1.99.0', 'nada', '']) assert.equal(versaoDoGitServe(v), false, v);
  });
});
