/**
 * Fumaça sem LLM da 2.9.1 (GM-37 T17, REQ-PAR-1, REQ-GAT-1): duas entregas no mesmo clone, pelos SCRIPTS REAIS (`loop.mjs`, `entrega.mjs`, `gate-task.mjs`, `db-template.mjs`, os hooks do Stop,
 * do relógio e do `/encerrar`), em repositório descartável com remoto bare, `gh` e `psql` falsos e nenhuma sessão do `claude`. A = GM-10, no checkout principal; B = GM-20, num secundário (com
 * espaço no caminho) e o plano só nele. O comando seguinte sai da resposta do anterior; a cada passo de uma entrega, HEAD, índice, árvore, refs, diário e bancos da OUTRA são comparados.
 *
 *   fumaca-gm37-duas-entregas         as duas abrem, integram, registram, decidem e encerram, um passo de cada por vez; com uma em voo, o Stop e o relógio de cada checkout falam só da entrega dele.
 *                                     2 vezes: tudo rodado do principal e tudo rodado do secundário
 *   fumaca-gm37-worktree-antiga       aberta no caminho antigo antes da troca: uma conclui, integra e fecha; outra fecha sem integrar; a T1 de B, no caminho novo, não é tocada
 *   fumaca-gm37-dois-gates-uma-marca  2 gates, das worktrees das duas entregas, sobre a mesma marca de gate morto: 1 mede e o outro sai com rc 3 (recurso_em_uso)
 *   volta-2-9-0                       os scripts da tag `gabarito-mestre--v2.9.0` sobre o clone com as duas entregas em voo
 * NÃO COBRE: o `claude` real, o mod, o `gh` e o banco reais. Sem a tag no clone (o CI não traz tags) a `volta-2-9-0` sai como `skip`.
 * Mutações, no produto: `test/mutacoes/gm37-t17.json`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as diario from '../dist/diario.js';
import { marcaPronto } from '../scripts/db-template.mjs';
import { euMesmo, impressao, projetoDe } from '../lib/restauro.mjs';
import { AQUI, CONFIG_PADRAO, FAKE_PSQL, GITIGNORE_RAIZ, ambiente, g, novoTmp, planoDe } from './_loop-cli-helpers.mjs';

const RAIZ = join(AQUI, '..', '..', '..', '..');
const SCRIPTS = join(AQUI, '..', 'scripts');
const GH = join(AQUI, 'fixtures', 'gh-encerramento');
const A = { id: 'GM-10', ramo: 'enabler/GM-10-loop', sessao: 'SA', arquivo: 'src/a1.txt', pr: 901 };
const B = { id: 'GM-20', ramo: 'enabler/GM-20-b', sessao: 'SB', arquivo: 'src/b1.txt', pr: 902 };
/** `claude` falso: o relógio, antes de abrir turno, pergunta as sessões (`claude agents`); a lista vazia, e nenhuma sessão real roda. */
const CLAUDE = novoTmp('gm37-claude-');
writeFileSync(join(CLAUDE, 'claude'), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const rel = (id, nome) => join('.harness', 'entregas', id, nome);
const escrever = (arq, texto) => { mkdirSync(dirname(arq), { recursive: true }); writeFileSync(arq, texto); };
const json = (t) => { try { return JSON.parse(t.trim()); } catch { return null; } };
const sha = (t) => createHash('sha256').update(t).digest('hex');

/** O `psql` falso dos ajudantes mais as consultas do `orfaos` (LIKE no nome e, na dos clones, também na marca). */
const PSQL = `import { readFileSync as ler } from 'node:fs';
const consulta = process.argv[process.argv.indexOf('-c') + 1];
const like = /datname LIKE '(.*?)' ESCAPE '.'(?: AND .*LIKE '(.*?)' ESCAPE)?/.exec(consulta);
if (like !== null) {
  const casa = (padrao, texto) => texto.startsWith(padrao.replace(/%$/, '').replaceAll('\\\\', ''));
  const dbs = JSON.parse(ler(process.env.FAKE_STATE, 'utf8')).dbs;
  for (const n of Object.keys(dbs).sort()) if (casa(like[1], n) && casa(like[2] ?? '', dbs[n].comment ?? '')) console.log(n);
  process.exit(0);
}
${FAKE_PSQL}`;

/** A no principal e B no secundário, os dois com 1 commit próprio (o plano), `main` publicada no remoto e um template de banco. `tasksA`: as tasks de A. */
function repositorio({ tasksA = ['T1'], config = {} } = {}) {
  const amb = ambiente({ gitignore: false, plano: null });
  const { dir } = amb;
  escrever(amb.psql, PSQL);
  escrever(join(dir, '.gitignore'), `${readFileSync(GITIGNORE_RAIZ, 'utf8')}\n.harness/entregas/*/events.*\n`);
  escrever(join(dir, 'harness.config.json'), JSON.stringify({
    ...CONFIG_PADRAO, db: { psql: [process.execPath, amb.psql], template: 'gm_tpl' }, fluxo: { idPadrao: '^[A-Z]+-\\d+$', resolvidoEm: '2026-11-01T00:00:00Z' },
    entrega: { politica: 'sob_demanda', base: 'main' }, ...config,
  }));
  g(dir, 'add', '-A');
  g(dir, 'commit', '-q', '-m', 'chore: config');
  writeFileSync(amb.estado, JSON.stringify({ dbs: { postgres: {}, gm_tpl: { comment: marcaPronto('S1'), template: true } } }));
  g(dir, 'branch', 'main');
  const bare = novoTmp('gm37-origin-');
  g(bare, 'init', '-q', '--bare', '-b', 'main');
  g(dir, 'remote', 'add', 'origin', bare);
  g(dir, 'push', '-q', 'origin', 'main');
  g(dir, 'remote', 'set-head', 'origin', 'main');
  const b = join(novoTmp('gm37 b-'), 'wt b');
  g(dir, 'worktree', 'add', '-q', '-b', B.ramo, b, 'main');
  const commitarPlano = (onde, d, tasks) => {
    escrever(join(onde, rel(d.id, 'plano.json')), JSON.stringify(planoDe(tasks, d.id)));
    g(onde, 'add', '-A');
    g(onde, 'commit', '-q', '-m', `docs(${d.id}): plano`);
  };
  commitarPlano(dir, A, tasksA.map((id, i) => ({ id, deps: [], reqs: ['REQ-X-1'], arquivos: [`src/a${i + 1}.txt`] })));
  commitarPlano(b, B, [{ id: 'T1', deps: [], reqs: ['REQ-X-1'], arquivos: [B.arquivo] }]);
  const prs = [A, B].map((d) => ({ number: d.pr, state: 'MERGED', baseRefName: 'main', headRefName: d.ramo, title: `enabler(${d.id}): entrega`, mergedAt: new Date(Date.now() + 60_000).toISOString() }));
  const r = {
    amb, dir, onde: { [A.id]: dir, [B.id]: b }, estado: join(amb.tmpSistema, 'estado'),
    rodar(script, args, { d, cwd = r.onde[d.id], input } = {}) {
      const env = { ...amb.env, PATH: `${CLAUDE}:${GH}:${amb.env.PATH}`, GH_PRS_EXTRA: JSON.stringify(prs), CLAUDE_CODE_SESSION_ID: d.sessao, GABARITO_ESTADO_DIR: r.estado };
      delete env.CLAUDE_PROJECT_DIR;
      const p = spawnSync(process.execPath, [script.includes('/') ? script : join(SCRIPTS, script), ...args], { cwd, input, encoding: 'utf8', timeout: 120_000, env });
      return { rc: p.status, j: json(p.stdout), out: p.stdout, rotulo: `${d.id}: ${basename(script)} ${args.join(' ')}: ${p.stdout}${p.stderr}` };
    },
    /** Um comando de `d`, com o que é da outra entrega comparado antes e depois. */
    comando(d, script, args, opcoes = {}) {
      const fora = r.foraDe(d);
      const x = r.rodar(script, args, { d, ...opcoes });
      assert.deepEqual(r.foraDe(d), fora, `mexeu na outra entrega: ${x.rotulo}`);
      return x;
    },
    /** O `comando` que tem de sair com rc 0; devolve o JSON. */
    ok(d, script, args, opcoes) { const x = r.comando(d, script, args, opcoes); assert.equal(x.rc, 0, x.rotulo); return x.j; },
    stop: (d, agentes = 0, script = 'stop-loop.mjs') => r.rodar(script, [], { d, input: JSON.stringify({ session_id: d.sessao, cwd: r.onde[d.id], background_tasks: Array.from({ length: agentes }, (_, i) => ({ id: `a${i}`, type: 'subagent', status: 'running' })) }) }),
    relogio: (d, agentes = 0) => r.rodar('relogio.mjs', ['volta'], { d, input: JSON.stringify({ agentes: Array.from({ length: agentes }, (_, i) => ({ id: `a${i}`, status: 'running' })), propria: d.sessao, ocupada: false }) }),
    encerrar(d, cwd) {
      const x = r.comando(d, 'comando-dono.mjs', [], { cwd, input: JSON.stringify({ session_id: d.sessao, cwd, hook_event_name: 'UserPromptExpansion', command_name: 'gabarito-mestre:encerrar', command_args: `${d.id} ${d.pr}`, command_source: 'plugin' }) });
      assert.deepEqual([x.rc, x.j?.decision], [0, undefined], x.rotulo);
      assert.deepEqual(r.eventos(d, 'entrega.encerrada').map((e) => [e.entrega, e.pr, e.via]), [[d.id, d.pr, 'dono']]);
    },
    eventos(d, tipo) { const l = diario.lerEstrito(join(dir, rel(d.id, ''))); assert.ok(l.ok, JSON.stringify(l)); return l.eventos.filter((e) => e.tipo === tipo).map((e) => e.dados); },
    /** O checkout, as refs, as worktrees, o diário e os bancos que NÃO são de `d`: o que um passo de `d` não pode mudar. */
    foraDe(d) {
      const o = d === A ? B : A;
      const pasta = join(dir, rel(o.id, ''));
      const minha = (n) => n.includes(`${d.id}-`);
      return {
        checkout: g(r.onde[o.id], 'status', '--porcelain=v2', '--branch', '--untracked-files=all'),
        refs: g(dir, 'for-each-ref', '--format=%(refname) %(objectname)').split('\n').filter((l) => !minha(l)),
        worktrees: g(dir, 'worktree', 'list').replace(/ {2,}/g, ' ').split('\n').filter((l) => !minha(l)),
        diario: existsSync(pasta) ? readdirSync(pasta).filter((n) => n.startsWith('events.')).sort().map((n) => [n, readFileSync(join(pasta, n), 'utf8')]) : [],
        bancos: amb.bancos().filter((n) => !n.startsWith(bancoDe(d, ''))),
      };
    },
  };
  return r;
}
const bancoDe = (d, t) => `gm_${d.id.toLowerCase().replace('-', '')}_${t.toLowerCase()}`;
const limpo = (r, d) => assert.equal(g(r.onde[d.id], 'status', '--porcelain', '--untracked-files=all'), '', `a árvore de ${d.id} ficou suja`);
const commitarNa = (wt, d) => { escrever(join(wt, d.arquivo), `${d.id}\n`); g(wt, 'add', d.arquivo); g(wt, 'commit', '-q', '-m', `feat(${d.id}): trabalho`); };

/** Uma entrega que anda pelo que os comandos respondem: `passo()` roda o próximo comando e guarda o seguinte, até `fim`. `cwd`: de onde se roda. */
function entrega(r, d, cwd) {
  const e = { trilha: [], seguinte: 'loop.mjs proxima --vivos 0', fim: false, decisoes: [], respostas: {} };
  const base = g(r.dir, 'rev-parse', d.ramo).trim();
  const daAcao = {
    despachar: (a) => { assert.deepEqual(a.itens.map((i) => [i.task, i.papel]), [['T1', 'implementador']]); return 'loop.mjs abrir T1'; },
    integrar: (a) => { assert.deepEqual(a.tasks, ['T1']); return 'loop.mjs integrar T1'; },
    aprender: (a) => { assert.equal(a.pendencias.length, 1); return `loop.mjs aprendizado nada --gatilho ${a.pendencias[0].sessao}:${a.pendencias[0].seq} --motivo nada`; },
    concluir: () => 'entrega.mjs decidir',
  };
  /** O comando que a resposta manda rodar: `proxima` (o que vem depois do "; depois"), com as lacunas do veredito preenchidas. */
  const manda = (j) => {
    if (j.proxima === 'loop.mjs proxima') return 'loop.mjs proxima --vivos 0';
    return `loop.mjs ${j.proxima.replace(/^.*; depois /, '').replace('<APROVADO|REPROVADO> <rodada> <blocker> <major>', 'APROVADO 1 0 0')}`;
  };
  e.passo = () => {
    const [script, ...args] = e.seguinte.split(' ');
    const comando = args.slice(0, args[0] === 'iniciar' ? 3 : 1).join(' ');
    e.trilha.push(comando);
    // o comando que a recusa do decidir manda já traz `--entrega` e roda como veio
    const x = r.comando(d, script, args.includes('--entrega') ? args : [...args, '--entrega', d.id], { cwd });
    limpo(r, d);
    if (script === 'entrega.mjs') {
      e.decisoes.push(x.j?.ok ? x.j.decisao : x.j?.erro);
      e.fim = x.j?.ok === true;
      e.seguinte = /rode `([^`]+)`/.exec(x.j?.mensagem ?? '')?.[1];
      assert.ok(e.fim || e.seguinte, `a recusa do decidir não diz o comando: ${x.rotulo}`);
      return;
    }
    assert.equal(x.rc, 0, x.rotulo);
    e.respostas[args[0]] = x.j;
    if (comando === 'iniciar T1 implementador') {
      commitarNa(e.respostas.abrir.worktree, d);
      r.ok(d, 'loop.mjs', ['desvio', 'T1', '--req', 'REQ-X-1', '--evidencia', `o desvio de ${d.id}`, '--arquivos', d.arquivo, '--causa', 'tecnica', '--entrega', d.id], { cwd });
    }
    e.seguinte = args[0] === 'proxima' ? daAcao[x.j.acao.tipo]?.(x.j.acao) : manda(x.j);
    assert.ok(e.seguinte, `ação sem comando nesta cena: ${x.rotulo}`);
  };
  e.passos = (n) => { for (let i = 0; i < n; i++) e.passo(); };
  /** Os assuntos dos commits e os arquivos que a branch da entrega ganhou desde o começo. */
  e.ganhou = () => ({
    commits: g(r.dir, 'log', '--reverse', '--format=%s', `${base}..${d.ramo}`).trim().split('\n'),
    arquivos: g(r.dir, 'diff', '--name-only', base, d.ramo).trim().split('\n'),
  });
  return e;
}

// ═══ as duas entregas, do abrir ao encerrar ═════════════════════════════════════════════════════════════════════════════════════════

const CICLO = ['abrir', 'iniciar T1 implementador', 'concluir', 'iniciar T1 revisor', 'veredito', 'integrar'];
const TRILHA = ['proxima', ...CICLO, 'proxima', 'aprendizado', 'proxima', 'decidir', 'registro', 'proxima', 'decidir'];

/** O Stop e o relógio reais, cada um no checkout da sua entrega: `emVoo` tem um agente vivo e fica quieta; `pronta` tem a revisão da T1 por despachar, e só ela é dita. */
function ganchos(r, emVoo, pronta) {
  const [stopVoo, relogioVoo] = [r.stop(emVoo, 1), r.relogio(emVoo, 1)];
  assert.deepEqual([stopVoo.rc, stopVoo.out], [0, ''], stopVoo.rotulo);
  assert.deepEqual([relogioVoo.rc, relogioVoo.j?.ok, relogioVoo.j?.abrir, relogioVoo.j?.linhas], [0, true, false, []], relogioVoo.rotulo);
  const relogio = r.relogio(pronta);
  assert.deepEqual([relogio.rc, relogio.j?.abrir], [0, true], relogio.rotulo);
  assert.match(relogio.j.linhas[0], new RegExp(`^${pronta.id}: há ação pronta: despachar T1 \\(revisor\\)`));
  const stop = r.stop(pronta);
  assert.deepEqual([stop.rc, stop.j?.decision], [0, 'block'], stop.rotulo);
  assert.match(stop.j.reason, new RegExp(`^Loop da entrega ${pronta.id} segue: despache T1 \\(revisor\\)`));
  assert.doesNotMatch(relogio.out + stop.out, new RegExp(emVoo.id), 'a outra entrega não é citada');
}

for (const lugar of ['principal', 'secundário']) {
  test(`fumaca-gm37-duas-entregas: A no principal e B num secundário com o plano só nele ⇒ abrem, integram, registram, decidem e encerram, cada commit só na branch da sua entrega (cwd no ${lugar})`, () => {
    const r = repositorio();
    const cwd = r.onde[lugar === 'principal' ? A.id : B.id];
    assert.equal(existsSync(join(r.dir, rel(B.id, 'plano.json'))), false, 'o plano de B não está no principal');
    const bancos = r.amb.bancos();
    const [a, b] = [entrega(r, A, cwd), entrega(r, B, cwd)];

    // cada uma em voo com a outra pronta para o revisor
    b.passos(3);
    a.passos(4);
    ganchos(r, B, A);
    a.passo();
    b.passo();
    ganchos(r, A, B);

    // um passo de cada; B termina e encerra com A no meio, e A termina depois
    while (!b.fim) { b.passo(); if (a.trilha.length < 11) a.passo(); }
    r.encerrar(B, cwd);
    assert.equal(a.fim, false, 'A ainda no meio');
    while (!a.fim) a.passo();
    r.encerrar(A, cwd);

    for (const [e, d] of [[a, A], [b, B]]) {
      const { abrir, integrar } = e.respostas;
      assert.deepEqual(e.trilha, TRILHA, d.id);
      assert.deepEqual([abrir.base, abrir.worktree, abrir.banco], [d.ramo, join(r.dir, '.harness', 'worktrees', d.id, 'T1'), bancoDe(d, 'T1')]);
      assert.deepEqual([integrar.base, integrar.merge, integrar.evento, integrar.fechada, integrar.banco], [d.ramo, true, true, true, 'solto']);
      // o decidir pede o registro, diz o comando, e aceita o que ele gravou no checkout da entrega
      assert.deepEqual(e.decisoes, ['registro_nao_commitado', { tipo: 'release_pr', base: 'main' }], d.id);
      assert.deepEqual(e.ganhou(), { commits: [`feat(${d.id}): trabalho`, `docs(${d.id}): registro da entrega`], arquivos: [rel(d.id, 'registro.md'), d.arquivo] });
      const registro = readFileSync(join(r.onde[d.id], rel(d.id, 'registro.md')), 'utf8');
      assert.match(registro, new RegExp(`\\bT1\\b.*o desvio de ${d.id}`), 'o registro traz a task da entrega');
      assert.doesNotMatch(registro, new RegExp((d === A ? B : A).id), 'e nada da outra');
      assert.equal(readFileSync(join(r.onde[d.id], d.arquivo), 'utf8'), `${d.id}\n`, 'o merge atualizou a árvore do checkout da entrega');
      // encerrada: o Stop e o relógio do checkout dela se calam
      assert.equal(r.stop(d).out, '', d.id);
      const relogio = r.relogio(d);
      assert.deepEqual([relogio.j?.ok, relogio.j?.abrir, relogio.j?.linhas], [true, false, []], relogio.rotulo);
    }
    assert.deepEqual(r.amb.bancos(), bancos, 'nenhum banco de task ficou');
    assert.deepEqual(r.amb.branches(), [A.ramo, B.ramo, 'main', `wt/${A.id}-T1`, `wt/${B.id}-T1`]);
    assert.deepEqual(readdirSync(join(r.dir, '.harness', 'worktrees')), [], 'nenhuma worktree de task ficou');
    assert.deepEqual(readdirSync(join(r.onde[B.id], rel(B.id, ''))).sort(), ['plano.json', 'registro.md'], 'o diário de B é o da raiz principal');
  });
}

// ═══ a worktree aberta no caminho antigo ════════════════════════════════════════════════════════════════════════════════════════════

test('fumaca-gm37-worktree-antiga: aberta no caminho antigo antes da troca ⇒ a T1 conclui, integra e fecha; a T2 fecha sem integrar; a T1 da outra entrega, no caminho novo, fica como estava', () => {
  const r = repositorio({ tasksA: ['T1', 'T2'] });
  const wts = join(r.dir, '.harness', 'worktrees');
  const bancos = r.amb.bancos();
  for (const t of ['T1', 'T2']) {
    r.ok(A, 'loop.mjs', ['abrir', t]);
    g(r.dir, 'worktree', 'move', join(wts, A.id, t), join(wts, t));
  }
  rmdirSync(join(wts, A.id));
  const deB = r.ok(B, 'loop.mjs', ['abrir', 'T1']);
  assert.equal(deB.worktree, join(wts, B.id, 'T1'), 'a T1 antiga de A não impede a T1 de B');

  // uma conclui, integra e fecha, pelo que cada resposta manda
  const a = entrega(r, A, r.dir);
  a.seguinte = 'loop.mjs abrir T1';
  a.passos(CICLO.length);
  assert.deepEqual(a.trilha, CICLO);
  const { abrir, integrar } = a.respostas;
  assert.deepEqual([abrir.ja_aberta, abrir.worktree], [true, join(wts, 'T1')], 'segue no caminho antigo');
  assert.deepEqual([integrar.base, integrar.merge, integrar.evento, integrar.fechada, integrar.banco], [A.ramo, true, true, true, 'solto']);
  assert.deepEqual(a.ganhou(), { commits: [`feat(${A.id}): trabalho`], arquivos: [A.arquivo] });
  assert.equal(existsSync(join(wts, 'T1')), false, 'a antiga fechou');

  // a outra fecha sem integrar
  const f = r.ok(A, 'loop.mjs', ['fechar', 'T2']);
  assert.deepEqual([f.worktree, f.removida, f.banco, f.branch_removida], [join(wts, 'T2'), true, 'solto', true]);
  assert.deepEqual(r.eventos(A, 'task.integrada').map((e) => e.task), ['T1']);

  // só a de B ficou, e fecha por ela
  assert.deepEqual([readdirSync(wts), r.amb.bancos()], [[B.id], [...bancos, deB.banco]]);
  assert.equal(r.ok(B, 'loop.mjs', ['fechar', 'T1']).worktree, deB.worktree);
  assert.deepEqual([readdirSync(wts), r.amb.bancos()], [[], bancos]);
});

// ═══ dois gates sobre a mesma marca ═════════════════════════════════════════════════════════════════════════════════════════════════

/** Repositório com `gates.restaurar` de um banco (um arquivo, já SUJO) e a marca de um gate morto na pasta de estado da máquina. */
function comMarcaMorta(opcoes = {}) {
  const banco = join(novoTmp('gm37-banco-'), 'banco.txt');
  writeFileSync(banco, 'SUJO\n');
  const [comando, conferir] = [`echo LIMPO > ${banco}`, `grep -q LIMPO ${banco}`];
  const r = repositorio({ ...opcoes, config: { gates: { ...CONFIG_PADRAO.gates, restaurar: [{ arquivo: 'src/*.txt', recurso: 'banco', comando, conferir }] } } });
  const { projeto } = projetoDe(r.dir);
  const pasta = join(r.estado, 'sujo');
  mkdirSync(pasta, { recursive: true, mode: 0o700 });
  const marca = join(pasta, `${projeto}.banco.json`);
  writeFileSync(marca, JSON.stringify({ projeto, recurso: 'banco', comando, conferir, arquivo: 'src/a.txt', raiz: r.dir, sha256: sha('ORIG\n'), pid: spawnSync('true').pid, inicio: 'Mon Jan  1 00:00:00 2024', em: 1 }), { mode: 0o600 });
  /** A T1 de `d` aberta e com 1 commit; devolve os argumentos do gate dela, com 1 mutação que o `teste` mata. */
  const gateDe = (d, teste) => {
    const { worktree } = r.ok(d, 'loop.mjs', ['abrir', 'T1']);
    commitarNa(worktree, d);
    const mut = join(novoTmp('gm37-mut-'), 'mut.json');
    writeFileSync(mut, JSON.stringify([{ nome: 'm1', arquivo: 'src/a.txt', de: 'ORIG', para: 'MUTADO', teste }]));
    return [worktree, d.ramo, '--card', d.id, '--suite', "echo '# pass 1'", '--mut', mut];
  };
  return { r, banco, pasta, marca, gateDe };
}

const TETO_S = 60;
/**
 * Carregado nos 2 gates por `--import`. O gate com `GM37_SEGURA` para 1 vez logo antes de apagar a marca, com ela já conferida, até o outro medir ou sair: o ponto da corrida.
 * `ps-cortado` registra a leitura do `ps` que estourou o prazo do produto; só com ela a cena é refeita.
 */
const PRELOAD = `import cp from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const { GM37_SINAIS: S, GM37_MARCA: MARCA, GM37_SEGURA } = process.env;
const { execFileSync } = cp;
const { unlinkSync } = fs;
cp.execFileSync = function (...a) {
  try { return execFileSync.apply(this, a); } catch (e) { if (a[0] === 'ps' && e?.code === 'ETIMEDOUT') fs.writeFileSync(S + '/ps-cortado', ''); throw e; }
};
fs.unlinkSync = (p) => {
  if (GM37_SEGURA !== undefined && p === MARCA && !fs.existsSync(S + '/segurou')) {
    fs.writeFileSync(S + '/segurou', '');
    for (let i = 0; !fs.existsSync(S + '/mede-1') && !fs.existsSync(S + '/saiu-1'); i++) {
      if (i > ${TETO_S * 50}) throw new Error('o outro gate não chegou');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
  return unlinkSync(p);
};
syncBuiltinESMExports();
`;

async function doisGates() {
  const { r, banco, pasta, marca, gateDe } = comMarcaMorta();
  const sinais = novoTmp('gm37-sinais-');
  const sinal = (n) => join(sinais, n);
  const preload = sinal('preload.mjs');
  writeFileSync(preload, PRELOAD);
  // com a mutação aplicada, quem mede avisa e só acaba quando o outro também mediu ou saiu: os 2 nunca passam um depois do outro
  const mede = (eu, outro) => `if grep -q MUTADO src/a.txt; then touch ${sinal(`mede-${eu}`)}; n=0; while [ ! -e ${sinal(`mede-${outro}`)} ] && [ ! -e ${sinal(`saiu-${outro}`)} ] && [ $n -lt ${TETO_S * 10} ]; do sleep 0.1; n=$((n+1)); done; fi; grep -q ORIG src/a.txt`;
  const [args1, args2] = [gateDe(A, mede(1, 2)), gateDe(B, mede(2, 1))];
  const gate = (n, args, extra = {}) => new Promise((fim) => {
    const p = spawn(process.execPath, [join(SCRIPTS, 'gate-task.mjs'), ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...r.amb.env, GABARITO_ESTADO_DIR: r.estado, NODE_OPTIONS: `--import ${pathToFileURL(preload).href}`, GM37_SINAIS: sinais, GM37_MARCA: marca, ...extra },
    });
    let out = '';
    for (const s of [p.stdout, p.stderr]) s.on('data', (x) => { out += x; });
    p.once('close', (rc) => { writeFileSync(sinal(`saiu-${n}`), ''); fim({ rc, out, pid: p.pid }); });
  });
  const segura = gate(2, args2, { GM37_SEGURA: '1' });
  while (!existsSync(sinal('segurou')) && !existsSync(sinal('saiu-2'))) await new Promise((x) => { setTimeout(x, 20); });
  const [um, dois] = await Promise.all([gate(1, args1), segura]);
  return {
    um, dois, segurou: existsSync(sinal('segurou')), cortado: existsSync(sinal('ps-cortado')), mediram: [1, 2].filter((n) => existsSync(sinal(`mede-${n}`))),
    sobrou: readdirSync(pasta), banco: readFileSync(banco, 'utf8'),
  };
}

test('fumaca-gm37-dois-gates-uma-marca: 2 gates reais, das worktrees das duas entregas, sobre a mesma marca de gate morto ⇒ 1 mede e o outro sai com rc 3 (recurso_em_uso)', async () => {
  let o = await doisGates();
  for (let i = 1; i < 5 && o.cortado; i++) o = await doisGates();
  const saida = `${o.um.out}\n---\n${o.dois.out}`;
  assert.equal(o.segurou, true, `o 2º gate não chegou a apagar a marca: ${saida}`);
  assert.deepEqual(o.mediram, [2], `só quem tem a trava mede: ${saida}`);
  assert.deepEqual([o.um.rc, o.dois.rc], [3, 0], saida);
  assert.match(o.um.out, new RegExp(`^GATE RECURSO_EM_USO: recurso_em_uso: .*banco.*pid ${o.dois.pid}\\b`, 'm'));
  assert.match(o.dois.out, /^GATE VERDE \(1 suítes, 1 testes, 1 mutações\)/m);
  assert.deepEqual([o.sobrou, o.banco], [[], 'LIMPO\n'], 'sem marca nem trava no fim, banco restaurado');
});

// ═══ a volta à 2.9.0 ════════════════════════════════════════════════════════════════════════════════════════════════════════════════

const TAG = 'gabarito-mestre--v2.9.0';
/** Os scripts da 2.9.0 numa pasta temporária: `script(nome)`; `null` sem a tag neste clone. */
function gatesDaTag() {
  const base = 'plugins/gabarito-mestre/gates';
  const tar = spawnSync('git', ['archive', '--format=tar', TAG, ...['scripts', 'lib', 'dist', 'package.json'].map((x) => `${base}/${x}`)], { cwd: RAIZ, maxBuffer: 256 * 1024 * 1024 });
  if (tar.status !== 0) return null;
  const pasta = novoTmp('gm37-v290-');
  assert.equal(spawnSync('tar', ['-x', '-C', pasta], { input: tar.stdout }).status, 0);
  return (nome) => join(pasta, base, 'scripts', nome);
}

test('volta-2-9-0: com as duas entregas em voo, a 2.9.0 não derruba nada, não acha a worktree nova, lista o banco dela como órfão e ignora o arquivo de trava', (t) => {
  const v = gatesDaTag();
  if (v === null) return t.skip(`a tag ${TAG} não existe neste clone`);
  const { r, banco, pasta, marca, gateDe } = comMarcaMorta({ tasksA: ['T1', 'T2'] });
  const wts = join(r.dir, '.harness', 'worktrees');
  const da290 = (d, script, args) => r.rodar(v(script), args, { d });
  const recusa = (d, ...args) => { const x = da290(d, 'loop.mjs', args); assert.equal(x.rc, 1, x.rotulo); return x.j; };
  const tudo = () => [r.foraDe(A), r.foraDe(B)];
  const doGate = gateDe(A, 'grep -q ORIG src/a.txt');
  gateDe(B, 'true');
  for (const d of [A, B]) r.ok(d, 'loop.mjs', ['iniciar', 'T1', 'implementador']);
  const antes = tudo();

  // não acha a worktree nova: manda abrir, e o abrir recusa pela branch
  for (const c of ['concluir', 'fechar']) {
    const x = recusa(A, c, 'T1');
    assert.deepEqual([x.erro, x.mensagem], ['worktree_ausente', 'não há worktree em .harness/worktrees/T1; rode abrir T1'], c);
  }
  assert.equal(recusa(A, 'abrir', 'T1').erro, 'branch_existe');
  // lê o diário de hoje: a T1 segue em voo e a T2 é oferecida
  assert.deepEqual(da290(A, 'loop.mjs', ['proxima', '--vivos', '0']).j?.acao?.itens?.map((i) => i.task), ['T2']);
  // B, com o plano só no secundário, não tem loop na 2.9.0
  for (const args of [['proxima', '--vivos', '0'], ['abrir', 'T1'], ['concluir', 'T1'], ['registro']]) assert.equal(recusa(B, ...args).erro, 'plano_ausente', args[0]);
  // o banco de cada worktree nova sai como órfão; na de hoje, não
  for (const d of [A, B]) {
    const orfaos = ['orfaos', '--entrega', d.id];
    assert.deepEqual(da290(d, 'db-template.mjs', orfaos).j?.orfaos, [bancoDe(d, 'T1')], d.id);
    assert.deepEqual(r.rodar('db-template.mjs', orfaos, { d }).j?.orfaos, [], `${d.id}: a de hoje sabe que a worktree existe`);
  }
  assert.deepEqual(tudo(), antes, 'nada disso muda branch, worktree, árvore, diário nem banco');

  // a trava da retirada, de um gate vivo (este processo), ao lado da marca: a de hoje recusa, a 2.9.0 mede sem olhar para ela
  const trava = join(pasta, `${basename(marca)}.trava.${sha(String(impressao(marca))).slice(0, 16)}.1`);
  const dono = JSON.stringify(euMesmo());
  writeFileSync(trava, dono, { mode: 0o600 });
  const hoje = r.rodar('gate-task.mjs', doGate, { d: A });
  assert.equal(hoje.rc, 3, hoje.rotulo);
  const gate = da290(A, 'gate-task.mjs', doGate);
  assert.equal(gate.rc, 0, gate.rotulo);
  assert.deepEqual([readdirSync(pasta), readFileSync(trava, 'utf8'), readFileSync(banco, 'utf8')], [[basename(trava)], dono, 'LIMPO\n'], 'restaurou o banco, tirou a marca e deixou a trava como estava');

  // o Stop da 2.9.0 no secundário não lê o diário da raiz: manda despachar de novo a T1 que está em voo
  assert.match(r.stop(B, 0, v('stop-loop.mjs')).j?.reason ?? '', /^Loop da entrega GM-20 segue: despache T1 \(implementador\)/);

  // com o plano de B também na raiz principal: o abrir recusa pela branch do principal e o registro de B entra na branch de A
  const planoNaRaiz = join(r.dir, rel(B.id, 'plano.json'));
  writeFileSync(planoNaRaiz, readFileSync(join(r.onde[B.id], rel(B.id, 'plano.json'))));
  assert.equal(recusa(B, 'abrir', 'T1').erro, 'base_fora_da_entrega');
  const topoDeB = g(r.dir, 'rev-parse', B.ramo);
  assert.equal(da290(B, 'loop.mjs', ['registro']).rc, 0);
  assert.equal(g(r.dir, 'log', '-1', '--format=%s', A.ramo).trim(), `docs(${B.id}): registro da entrega`);
  assert.equal(g(r.dir, 'rev-parse', B.ramo), topoDeB);
  rmSync(planoNaRaiz);

  // a 2.9.0 abre no caminho antigo, e a task de mesmo nome de outra entrega recusa; a de hoje abre a da outra e fecha a que a 2.9.0 deixou
  const aberta = da290(A, 'loop.mjs', ['abrir', 'T2']);
  assert.equal(aberta.j?.worktree, join(wts, 'T2'), aberta.rotulo);
  const C = { id: 'GM-30', sessao: 'SC' };
  g(r.dir, 'checkout', '-q', '-b', 'enabler/GM-30-c', 'main');
  escrever(join(r.dir, rel(C.id, 'plano.json')), JSON.stringify(planoDe([{ id: 'T2', deps: [], arquivos: ['src/c.txt'] }], C.id)));
  r.onde[C.id] = r.dir;
  assert.equal(recusa(C, 'abrir', 'T2').erro, 'worktree_existe');
  const deC = r.rodar('loop.mjs', ['abrir', 'T2'], { d: C });
  assert.equal(deC.j?.worktree, join(wts, C.id, 'T2'), deC.rotulo);
  g(r.dir, 'checkout', '-q', A.ramo);
  assert.equal(r.ok(A, 'loop.mjs', ['fechar', 'T2']).worktree, join(wts, 'T2'));
  // e as tasks que estavam em voo seguem de onde pararam
  for (const d of [A, B]) r.ok(d, 'loop.mjs', ['concluir', 'T1']);
});
