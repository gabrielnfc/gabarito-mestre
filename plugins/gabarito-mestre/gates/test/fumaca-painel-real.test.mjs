/**
 * GM-35 T19 (REQ-PNL-3, D-G25; #164, #168, #169): a FUMAÇA do painel real, ponta a ponta. A costura das T16 (leitura), T17 (desenho) e T18 (encerrar) pelos scripts
 * REAIS (`painel.mjs`, `comando-dono.mjs`, `loop.mjs`), num repositório descartável em os.tmpdir() (apagado no fim), sem LLM, com `gh` sempre falso (script em mkdtemp
 * no PATH do subprocesso) e git real com remoto bare local. Não muda arquivo de produto: se a costura cair, o defeito volta para a task dona.
 *
 * Cena pequena (as 5 entregas da #164 mais F): A (PBI-1) plano de 3 sem diário · B (PBI-2) título de 41 colunas, 2 integradas · C (PBI-3) controle, 3 integradas ·
 * D (PBI-4) 2 tasks, a 2ª integrada no teto (#168) · E (PBI-5) só o card · F (PBI-6) card em "Preparado", plano de 4 e nenhum evento · 2 worktrees de outras branches.
 *
 * Mutações (gates/test/mutacoes/gm35-t19.json; no dist e no hook, nunca em src): T19a projeto.js conta as não medidas como restantes ⇒ fumaca-cena-da-164 ·
 * T19b painel-esquadrao.js some com "sem medição" ⇒ fumaca-texto-80-e-120 · T19c comando-dono.mjs grava o acerto sem prova da entrega na PR ⇒ fumaca-acerto-do-dono ·
 * mais as de cláusula (ver o JSON).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, realpathSync, rmSync, chmodSync, existsSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as diario from '../dist/diario.js';

const GATES = join(dirname(fileURLToPath(import.meta.url)), '..');
const PAINEL = join(GATES, 'scripts', 'painel.mjs');
const HOOK = join(GATES, 'scripts', 'comando-dono.mjs');
const LOOP = join(GATES, 'scripts', 'loop.mjs');
const ONBOARDING = join(GATES, 'scripts', 'onboarding.mjs');
const FIXTURE_ANTIGA = join(GATES, 'test', 'fixtures', 'painel-real', 'diario-antigo.jsonl');
const MERGED_AT = '2026-12-20T10:00:00Z';
/** sha256 da fixture gravada no formato da 2.8.2: mudou um byte, o teste cai (e o diário antigo deixa de ser o que a 2.8.2 gravou). */
const SHA256_DA_FIXTURE = '63c9b1e2d3ff99280fa96608b3e4dbdd94f3f22922e57b63c32c093ae804d86a';

const limpar = [];
after(() => { for (const d of limpar) { try { chmodSync(d, 0o755); } catch { /* já se foi */ } rmSync(d, { recursive: true, force: true }); } });
const tmp = (p) => { const d = realpathSync(mkdtempSync(join(tmpdir(), p))); limpar.push(d); return d; };
const g = (dir, ...a) => execFileSync('git', ['-c', 'user.name=F', '-c', 'user.email=f@example.invalid', '-c', 'user.useConfigOnly=true', '-c', 'commit.gpgsign=false', '-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const envLimpo = (extra = {}) => { const e = { ...process.env }; delete e.GABARITO_VAGA_TOKEN; delete e.GABARITO_VAGA; return { ...e, ...extra }; };

let relogio = Date.parse('2026-12-11T10:00:00.000Z');
function gravador(repo, id, sessao) {
  const dir = join(repo, '.harness', 'entregas', id);
  mkdirSync(dir, { recursive: true });
  return (tipo, dados) => {
    relogio += 60_000;
    const r = diario.append(dir, sessao, { ts: new Date(relogio).toISOString(), autor: 'f@example.invalid', sessao, agente: 'orquestrador', tipo, dados });
    assert.ok(r.ok && r.gravado === 'evento', `append ${tipo}: ${JSON.stringify(r)}`);
  };
}
const integrar = (ev, task) => { ev('task.iniciada', { task, papel: 'implementador' }); ev('task.concluida', { task }); ev('task.iniciada', { task, papel: 'revisor' }); ev('review.veredito', { task, veredito: 'APROVADO', rodada: 1, major: 0, blocker: 0 }); ev('task.integrada', { task }); };
const aoTeto = (ev, task) => { ev('task.iniciada', { task, papel: 'implementador' }); ev('task.concluida', { task }); ev('review.veredito', { task, veredito: 'REPROVADO', rodada: 1, major: 1, blocker: 0 }); ev('task.iniciada', { task, papel: 'correcao' }); ev('task.concluida', { task }); ev('review.veredito', { task, veredito: 'REPROVADO', rodada: 2, major: 1, blocker: 0 }); };
const plano = (repo, id, n, titulo = (i) => `Task ${i}`) => {
  const dir = join(repo, '.harness', 'entregas', id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'plano.json'), `${JSON.stringify({ entrega: id, spec: 'docs/spec.md', tasks: Array.from({ length: n }, (_, i) => ({ id: `T${i + 1}`, titulo: titulo(i + 1), deps: [], arquivos: [`src/${id}-${i + 1}.ts`] })) }, null, 2)}\n`);
};
const card = (repo, id, status) => writeFileSync(join(repo, 'docs', 'cards', `${id}.md`), `---\nid: ${id}\nstatus: ${status}\natualizadoEm: 2026-12-20\n---\n# ${id} titulo\n`);

/** Repositório em `main` com a config e a pasta de cards, e o remoto bare (a config vale pelo origin/HEAD). Ainda sem commit de entregas. */
function repoBase() {
  const repo = tmp('gm35-fumaca-');
  g(repo, 'init', '-q', '-b', 'main');
  mkdirSync(join(repo, 'docs', 'cards'), { recursive: true });
  writeFileSync(join(repo, 'harness.config.json'), `${JSON.stringify({ fluxo: { mapeamento: { FL1: 'docs/cards' } } })}\n`);
  writeFileSync(join(repo, 'docs', 'spec.md'), '# spec\n');
  return repo;
}
/** Commita tudo, publica `main` no bare e fixa origin/HEAD. */
function publicar(repo, msg = 'cena') {
  g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', msg);
  const bare = tmp('gm35-origin-');
  g(bare, 'init', '-q', '--bare', '-b', 'main');
  g(repo, 'remote', 'add', 'origin', bare); g(repo, 'push', '-q', 'origin', 'main'); g(repo, 'remote', 'set-head', 'origin', 'main');
}
/** A cena pequena, no disco, com as 3 árvores (a principal e 2 worktrees de outras branches). */
function cena() {
  const repo = repoBase();
  card(repo, 'PBI-1', 'Revisão e teste'); card(repo, 'PBI-2', 'Revisão e teste'); card(repo, 'PBI-3', 'Em execução'); card(repo, 'PBI-4', 'Em execução'); card(repo, 'PBI-5', 'Revisão e teste'); card(repo, 'PBI-6', 'Preparado');
  plano(repo, 'PBI-1', 3);
  plano(repo, 'PBI-2', 2, (i) => (i === 1 ? 'x'.repeat(41) : 'Task 2'));
  plano(repo, 'PBI-3', 3);
  plano(repo, 'PBI-4', 2);
  plano(repo, 'PBI-6', 4);
  const b = gravador(repo, 'PBI-2', 'sB'); integrar(b, 'T1'); integrar(b, 'T2');
  const c = gravador(repo, 'PBI-3', 'sC'); integrar(c, 'T1'); integrar(c, 'T2'); integrar(c, 'T3');
  const d = gravador(repo, 'PBI-4', 'sD'); integrar(d, 'T1'); aoTeto(d, 'T2'); d('task.integrada', { task: 'T2' }); // o append aceita: a tabela é da borda do loop
  publicar(repo);
  const wts = tmp('gm35-wts-');
  g(repo, 'worktree', 'add', '-q', '-b', 'feat/a', join(wts, 'a')); g(repo, 'worktree', 'add', '-q', '-b', 'feat/b', join(wts, 'b'));
  return repo;
}

function painel(repo, sub, extra = [], env = {}) {
  const t0 = process.hrtime.bigint();
  const r = spawnSync(process.execPath, [PAINEL, sub, ...extra], { cwd: repo, encoding: 'utf8', timeout: 60_000, env: envLimpo(env), maxBuffer: 64 * 1024 * 1024 });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  let j = null; if (sub === 'estado') { try { j = JSON.parse(r.stdout).estado.projeto; } catch { /* fica null */ } }
  return { rc: r.status, out: r.stdout, err: r.stderr, projeto: j, ms };
}
const estado = (repo, env) => { const r = painel(repo, 'estado', [], env); assert.equal(r.rc, 0, r.err); assert.ok(r.projeto, r.out.slice(0, 300)); return r; };
const texto = (repo, largura, extra = []) => { const r = painel(repo, 'texto', ['--largura', String(largura), ...extra]); assert.equal(r.rc, 0, r.out + r.err); return r.out; };
const linhaDe = (p, id) => { const l = p.linhas.find((x) => x.id === id); assert.ok(l, `linha ${id} ausente`); return l; };

// ───────────── gh falso completo e PRs mescladas de verdade no git local (molde: encerrar-acerto.test.mjs) ─────────────

const OID = (c) => c.repeat(40);
/** Squash: 1 commit na main (1 pai), publicado no bare. */
function squash(dir, caminhos) {
  for (const c of caminhos) { mkdirSync(dirname(join(dir, c)), { recursive: true }); writeFileSync(join(dir, c), `squash ${c}\n`); }
  g(dir, 'add', '--', ...caminhos); g(dir, 'commit', '-q', '-m', 'squash'); g(dir, 'push', '-q', 'origin', 'main');
  return { oid: g(dir, 'rev-parse', 'HEAD'), caminhos, commits: 1 };
}
/** O que `gh pr view <n> --json …` devolve, com os 8 campos que a prova da T18 pede. */
function prJson(numero, pr, { state = 'MERGED', base = 'main' } = {}) {
  return { number: numero, state, mergedAt: MERGED_AT, baseRefName: base, mergeCommit: { oid: pr.oid }, changedFiles: pr.caminhos.length, files: pr.caminhos.map((path) => ({ path, additions: 1, deletions: 0 })), commits: Array.from({ length: pr.commits }, (_, i) => ({ oid: OID('abcdef'[i % 6]) })) };
}
function ghFalso(prs) {
  const dir = tmp('gm35-gh-');
  for (const [n, j] of Object.entries(prs)) writeFileSync(join(dir, `pr-${n}.json`), JSON.stringify(j));
  const casos = Object.keys(prs).map((n) => `  ${n}) cat "${dir}/pr-${n}.json";;`).join('\n');
  writeFileSync(join(dir, 'gh'), `#!/bin/sh\n[ "$1 $2" = "pr view" ] || exit 2\ncase "$3" in\n${casos}\n  *) exit 1;;\nesac\n`, { mode: 0o755 });
  return dir;
}
/** O hook REAL do comando que o dono digita (`UserPromptExpansion`), com o `gh` falso na frente do PATH. */
function encerrar(repo, args, gh) {
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ session_id: 'S-dono', cwd: repo, hook_event_name: 'UserPromptExpansion', command_name: 'gabarito-mestre:encerrar', command_args: args, command_source: 'plugin' }), encoding: 'utf8', cwd: repo, env: envLimpo({ PATH: `${gh}:${process.env.PATH}` }) });
  let j = null; try { j = r.stdout.trim() === '' ? null : JSON.parse(r.stdout); } catch { /* fica null */ }
  return { rc: r.status, j, out: r.stdout, err: r.stderr };
}
const arquivosDe = (id, ...ns) => ns.map((n) => `src/${id}-${n}.ts`);
const bytesDe = (repo, id) => { const d = join(repo, '.harness', 'entregas', id); return Object.fromEntries(readdirSync(d).sort().map((n) => [n, readFileSync(join(d, n), 'utf8')])); };
const eventosDe = (repo, id) => { const l = diario.lerEstrito(join(repo, '.harness', 'entregas', id)); assert.ok(l.ok, JSON.stringify(l)); return l.eventos; };

// ───────────── a cena pequena ─────────────

test('fumaca-cena-da-164: painel.mjs estado dá B 2 de 2, C 3 de 3 e D 2 de 2 (7 integradas), A "sem medição aqui (3 tasks)", E sem plano e F "0 % (0 de 4)"; totais: tasks 11, integradas 7, restantes 4 (só as de F), semMedicao 3', () => {
  const repo = cena();
  const { projeto: p } = estado(repo);
  assert.equal(linhaDe(p, 'PBI-1').texto, 'sem medição aqui (3 tasks)');
  assert.doesNotMatch(linhaDe(p, 'PBI-1').texto, /%/, 'A não diz 0 %');
  assert.equal(linhaDe(p, 'PBI-2').texto, '100 % (2 de 2)', 'B: o título de 41 colunas não apaga a entrega');
  assert.equal(linhaDe(p, 'PBI-3').texto, '100 % (3 de 3)');
  assert.equal(linhaDe(p, 'PBI-4').texto, '100 % (2 de 2)', 'D: a integrada no teto conta (#168)');
  assert.equal(linhaDe(p, 'PBI-5').texto, 'sem plano');
  assert.equal(linhaDe(p, 'PBI-6').texto, '0 % (0 de 4)', 'F: "Preparado" sem evento segue 0 % (não regride)');
  const t = p.totais;
  assert.equal(t.tasks, 11);
  assert.equal(t.integradas, 7);
  assert.equal(t.restantes, 4, 'restantes são só as 4 de F: as 3 de A não são "restantes"');
  assert.equal(t.semMedicao, 3);
  assert.equal(t.previsao.semMedicao, 3, 'a previsão diz as mesmas 3');
  const prev = t.previsao.medida;
  assert.ok(prev !== null && t.previsao.ritmoS > 0, `a previsão tem ritmo e hora medidos: ${JSON.stringify(t.previsao)}`);
  assert.equal(prev.restanteS, t.previsao.ritmoS * 4, '#164-5: a previsão vale as 4 restantes de F, sem as 3 de A nem a integrada no teto de D');
  assert.ok(p.avisos.some((a) => /PBI-4 T2: estado inválido no diário \(task\.integrada em no_teto\)/.test(a)), `aviso do #168: ${JSON.stringify(p.avisos)}`);
  assert.ok(p.avisos.some((a) => /^PBI-2: task T1: `titulo` com 41 colunas/.test(a)), `aviso do título longo: ${JSON.stringify(p.avisos)}`);
});

test('fumaca-texto-80-e-120: painel.mjs texto em 80 e em 120 colunas traz "3 tasks sem medição", não traz "0 %" na linha de A, e o percentual bate com a fração nas duas larguras', () => {
  const repo = cena();
  const { projeto: p } = estado(repo);
  assert.ok(Number.isInteger(p.totais.semMedicao) && p.totais.semMedicao === p.totais.previsao.semMedicao, 'os 2 campos saem iguais e inteiros');
  const pcts = [];
  for (const largura of [80, 120]) {
    const t = texto(repo, largura);
    for (const l of t.split('\n')) assert.ok([...l].length <= largura, `${largura} col: a linha passa da largura: ${l}`);
    const todas = [...t.matchAll(/(\S+) tasks? sem medição/g)];
    assert.ok(todas.length >= 1, `${largura} col: sem "N tasks sem medição":\n${t}`);
    for (const m of todas) assert.equal(m[1], String(p.totais.semMedicao), `${largura} col: o número é o total inteiro (${m[0]})`);
    assert.match(t, /3 tasks sem medição/);
    assert.match(t, /\n {2}previsão [^\n]*3 tasks sem medição não entram nela\n/, `${largura} col: a previsão diz quantas ficaram de fora`);
    if (largura === 120) assert.match(t.split('\n')[0], / · 3 tasks sem medição$/, '120 col: o cabeçalho leva o total');
    assert.match(t.split('\n').find((l) => /PBI-1\b/.test(l)) ?? '', /sem medição aqui \(3 tasks\)$/, `${largura} col: a linha de A diz o que é`);
    const linhaA = t.split('\n').find((l) => /PBI-1\b/.test(l));
    assert.ok(linhaA, `${largura} col: linha de A ausente`);
    assert.doesNotMatch(linhaA, /0 ?%/, `${largura} col: a linha de A diz 0 %: ${linhaA}`);
    const m = /(\d+)% das tasks \((\d+) de (\d+)([^)]*)\)/.exec(t);
    assert.ok(m, `${largura} col: cabeçalho sem "N% das tasks (a de b)":\n${t.split('\n').slice(0, 3).join('\n')}`);
    const extras = [...m[4].matchAll(/\+(\d+)/g)].reduce((s, x) => s + Number(x[1]), 0);
    assert.equal(Number(m[1]), Math.round(((Number(m[2]) + extras) / Number(m[3])) * 100), `${largura} col: o percentual não bate com a fração: ${m[0]}`);
    assert.equal(Number(m[3]), 11, `${largura} col: a fração tem as 11 tasks medidas, sem as 3 de A`);
    pcts.push(m[1]);
  }
  assert.equal(pcts[0], pcts[1], 'o percentual não muda com a largura');
});

test('fumaca-acerto-do-dono: pelo hook real, /encerrar de A com a PR mesclada ⇒ A vira feita com 3 estimadas; totais.semMedicao some; nenhuma task de A sai como medida; PR que não toca A e PR aberta recusam sem gravar', () => {
  const repo = cena();
  const antes = estado(repo).projeto;
  assert.equal(linhaDe(antes, 'PBI-1').feito, false);
  assert.equal(antes.totais.semMedicao, 3);
  const semA = squash(repo, ['src/outro.ts']);
  const bytes = bytesDe(repo, 'PBI-1');
  let r = encerrar(repo, 'PBI-1 10', ghFalso({ 10: prJson(10, semA) }));
  assert.equal(r.j?.decision, 'block', r.out);
  assert.match(String(r.j.reason), /pr_sem_a_entrega/);
  assert.deepEqual(bytesDe(repo, 'PBI-1'), bytes, 'recusa: nada gravado em A');
  const comA = squash(repo, [...arquivosDe('PBI-1', 2), 'src/mais.ts']);
  r = encerrar(repo, 'PBI-1 10', ghFalso({ 10: prJson(10, comA, { state: 'OPEN' }) }));
  assert.equal(r.j?.decision, 'block', r.out);
  assert.match(String(r.j.reason), /pr_nao_mergeado/);
  assert.deepEqual(bytesDe(repo, 'PBI-1'), bytes, 'PR aberta: nada gravado em A');
  r = encerrar(repo, 'PBI-1 10', ghFalso({ 10: prJson(10, comA) }));
  assert.equal(r.rc, 0, r.err);
  assert.notEqual(r.j?.decision, 'block', r.out);
  assert.match(String(r.j?.systemMessage), /PBI-1.*PR #10/);
  assert.deepEqual(eventosDe(repo, 'PBI-1').map((e) => e.tipo), ['entrega.encerrada'], 'só entrega.encerrada: o acerto não grava task nenhuma');
  const depois = estado(repo).projeto;
  const a = linhaDe(depois, 'PBI-1');
  assert.equal(a.feito, true, `A vira feita: ${a.texto}`);
  assert.equal(a.tasks.estimadas, 3, 'as 3 tasks sem registro saem como estimadas');
  assert.equal(a.tasks.integradas, 0, 'nenhuma task de A sai como medida');
  assert.equal(depois.totais.semMedicao, undefined, 'totais.semMedicao some');
  assert.equal(depois.totais.previsao.semMedicao, undefined, 'previsao.semMedicao some');
  assert.equal(depois.totais.integradas, 7, 'as integradas seguem as 7 de B, C e D');
  assert.equal(depois.totais.estimadas, 3);
  assert.equal(depois.totais.feitos, antes.totais.feitos + 1);
  assert.doesNotMatch(texto(repo, 120), /sem medição/, 'o painel não diz mais "sem medição"');
});

/** A cena com 10 herdadas FORA do plano em PBI-3 e A encerrada pelo hook real (PR mesclada que toca A): as parcelas medidas, herdadas e estimadas existem ao mesmo tempo. */
function cenaComHerdadasEEstimadas() {
  const repo = cena();
  const h = gravador(repo, 'PBI-3', 'sH');
  for (let i = 1; i <= 10; i++) h('task.herdada', { task: `H${i}`, origem: { tipo: 'pr', ref: '10' } });
  const pr = squash(repo, arquivosDe('PBI-1', 2));
  const r = encerrar(repo, 'PBI-1 10', ghFalso({ 10: prJson(10, pr) }));
  assert.equal(r.rc, 0, r.err);
  assert.notEqual(r.j?.decision, 'block', r.out);
  return repo;
}

test('fumaca-percentual-e-fracao (#169-1): com 7 medidas, 10 herdadas e 3 estimadas de 24, o cabeçalho de 80 colunas diz "83% das tasks (20 de 24)" e o de 120 "(7 de 24, +10 herdadas, +3 estimadas)"; a fração soma as parcelas em toda largura', () => {
  const repo = cenaComHerdadasEEstimadas();
  const { projeto: p } = estado(repo);
  assert.equal(p.totais.tasks, 24, '11 do plano + 3 estimadas de A + 10 herdadas');
  assert.equal(p.totais.integradas, 7);
  assert.equal(p.totais.herdadas, 10);
  assert.equal(p.totais.estimadas, 3);
  assert.equal(p.totais.pctComEstimadas, 83);
  const cab = {};
  for (const largura of [80, 120]) {
    const t = texto(repo, largura);
    const m = /(\d+)% das tasks \((\d+) de (\d+)([^)]*)\)/.exec(t);
    assert.ok(m, `${largura} col: cabeçalho sem "N% das tasks (a de b)":\n${t.split('\n').slice(0, 3).join('\n')}`);
    const extras = [...m[4].matchAll(/\+(\d+)/g)].reduce((s, x) => s + Number(x[1]), 0);
    assert.equal(Number(m[1]), Math.round(((Number(m[2]) + extras) / Number(m[3])) * 100), `${largura} col: o percentual não bate com a fração: ${m[0]}`);
    assert.equal(Number(m[1]), 83, `${largura} col: o percentual é o mesmo em toda largura`);
    assert.equal(Number(m[3]), 24);
    cab[largura] = m[0];
  }
  assert.equal(cab[80], '83% das tasks (20 de 24)', '80 col: a variante mais curta soma herdadas e estimadas na fração');
  assert.equal(cab[120], '83% das tasks (7 de 24, +10 herdadas, +3 estimadas)');
});

test('fumaca-herdar-recusa-e-diz-o-comando: onboarding.mjs herdar --tasks de task do plano.json de A ⇒ rc 1, nada gravado, e a recusa diz o comando do dono (/gabarito-mestre:encerrar <entrega> <PR>)', () => {
  const repo = cena();
  const lista = join(tmp('gm35-lista-'), 'lista.json');
  writeFileSync(lista, JSON.stringify([1, 2, 3].map((n) => ({ task: `T${n}`, titulo: `Task ${n}`, origem: 'pr:10' }))));
  const bytes = bytesDe(repo, 'PBI-1');
  const gh = ghFalso({ 10: prJson(10, squash(repo, arquivosDe('PBI-1', 2))) });
  const r = spawnSync(process.execPath, [ONBOARDING, 'herdar', '--tasks', '--entrega', 'PBI-1', '--arquivo', lista, '--root', repo, '--gravar'], { encoding: 'utf8', input: '', timeout: 60_000, env: envLimpo({ PATH: `${gh}:${process.env.PATH}` }) });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout + r.stderr, /está no plano\.json da entrega/);
  assert.match(r.stdout + r.stderr, /\/gabarito-mestre:encerrar <entrega> <PR>/, 'a recusa diz o comando que o dono digita');
  assert.deepEqual(bytesDe(repo, 'PBI-1'), bytes, 'recusa: nada gravado em A');
});

test('fumaca-lote: pelo hook real, B, C e D encerradas por 1 PR de lote ⇒ 3 feitas a mais no cabeçalho; uma entrega que a PR não toca derruba o lote inteiro', () => {
  const repo = cena();
  const antes = estado(repo).projeto;
  assert.equal(antes.totais.feitos, 0);
  assert.match(texto(repo, 120), /0 de 6 PBIs feitos/);
  const pr = squash(repo, [...arquivosDe('PBI-2', 1), ...arquivosDe('PBI-3', 1), ...arquivosDe('PBI-4', 1)]);
  const bytes = { 'PBI-2': bytesDe(repo, 'PBI-2'), 'PBI-3': bytesDe(repo, 'PBI-3'), 'PBI-4': bytesDe(repo, 'PBI-4') };
  const gh = ghFalso({ 11: prJson(11, pr) });
  let r = encerrar(repo, 'PBI-2,PBI-3,PBI-4,PBI-6 11', gh);
  assert.equal(r.j?.decision, 'block', r.out);
  assert.match(String(r.j.reason), /pr_sem_a_entrega.*PBI-6/);
  for (const id of ['PBI-2', 'PBI-3', 'PBI-4']) assert.deepEqual(bytesDe(repo, id), bytes[id], `${id}: tudo ou nada, nada gravado`);
  r = encerrar(repo, 'PBI-2,PBI-3,PBI-4 11', gh);
  assert.equal(r.rc, 0, r.err);
  assert.notEqual(r.j?.decision, 'block', r.out);
  assert.match(String(r.j?.systemMessage), /PBI-2.*PBI-3.*PBI-4/);
  const depois = estado(repo).projeto;
  assert.equal(depois.totais.feitos, antes.totais.feitos + 3, '3 feitas a mais');
  for (const id of ['PBI-2', 'PBI-3', 'PBI-4']) assert.equal(linhaDe(depois, id).feito, true, id);
  assert.equal(linhaDe(depois, 'PBI-1').feito, false, 'A segue aberta');
  assert.match(texto(repo, 120), /3 de 6 PBIs feitos/, 'o cabeçalho diz 3 feitas');
});

test('fumaca-gravacao-recusa: loop.mjs integrar de task em no_teto sem liberação ⇒ rc 1 nao_integravel, nenhum evento novo (a leitura aceita o diário antigo; a gravação segue recusando)', () => {
  const repo = repoBase();
  plano(repo, 'GM-1', 1);
  const ev = gravador(repo, 'GM-1', 'loop'); aoTeto(ev, 'T1');
  g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'teto');
  const dir = join(repo, '.harness', 'entregas', 'GM-1');
  const antes = readdirSync(dir).sort();
  const eventosAntes = readFileSync(join(dir, 'events.loop.jsonl'), 'utf8');
  const r = spawnSync(process.execPath, [LOOP, 'integrar', 'T1', '--entrega', 'GM-1'], { cwd: repo, encoding: 'utf8', timeout: 60_000, env: envLimpo() });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout + r.stderr, /nao_integravel/);
  const lido = diario.lerEstrito(dir);
  assert.ok(lido.ok && !lido.eventos.some((e) => e.tipo === 'task.integrada'), 'nenhum task.integrada nasceu');
  assert.deepEqual(readdirSync(dir).sort(), antes, 'nenhum arquivo novo');
  assert.equal(readFileSync(join(dir, 'events.loop.jsonl'), 'utf8'), eventosAntes, 'nenhum evento novo');
});

test('fumaca-diario-antigo: a fixture gravada no formato da 2.8.2 é lida sem edição: as 3 tasks contam como integradas, com aviso; lerEstrito ok', () => {
  const bruto = readFileSync(FIXTURE_ANTIGA);
  assert.equal(createHash('sha256').update(bruto).digest('hex'), SHA256_DA_FIXTURE, 'a fixture é a gravada: nenhum byte editado');
  const repo = repoBase();
  card(repo, 'PBI-7', 'Em execução');
  plano(repo, 'PBI-7', 3);
  const dir = join(repo, '.harness', 'entregas', 'PBI-7');
  copyFileSync(FIXTURE_ANTIGA, join(dir, 'events.antigo.jsonl'));
  assert.deepEqual(readFileSync(join(dir, 'events.antigo.jsonl')), bruto, 'a cópia é byte a byte, sem edição');
  publicar(repo);
  const lido = diario.lerEstrito(dir);
  assert.ok(lido.ok, `lerEstrito: ${JSON.stringify(lido)}`);
  assert.equal(lido.eventos.length, 23);
  assert.equal(lido.eventos.filter((e) => e.tipo === 'task.integrada').length, 3);
  const { projeto: p } = estado(repo);
  const l = linhaDe(p, 'PBI-7');
  assert.equal(l.texto, '100 % (3 de 3)', 'as 3 contam como integradas');
  assert.equal(l.tasks.integradas, 3);
  assert.equal(l.tasks.restantes, 0);
  for (const [task, causa] of [['T1', 'task.integrada em no_teto'], ['T2', 'iniciada.correcao em corrigindo'], ['T3', 'concluida.reentrega em no_teto']]) {
    assert.ok(p.avisos.some((a) => a.includes(`PBI-7 ${task}: estado inválido no diário (${causa})`)), `aviso de ${task} (${causa}): ${JSON.stringify(p.avisos)}`);
  }
  assert.equal(p.totais.integradas, 3);
  assert.equal(p.totais.restantes, 0);
  assert.equal(p.totais.semMedicao, undefined);
  assert.deepEqual(readFileSync(join(dir, 'events.antigo.jsonl')), bruto, 'a leitura não regravou o diário');
});

test('fumaca-ci-nao-acompanhada: entrega sem ci.resultado ⇒ em 120 colunas o rodapé diz "CI não acompanhada por este painel"', () => {
  const repo = cena();
  const t = texto(repo, 120, ['--entrega', 'PBI-3']);
  const rodape = t.split('\n').find((l) => /^CI /.test(l));
  assert.ok(rodape, `rodapé de CI ausente:\n${t}`);
  assert.match(rodape, /CI não acompanhada por este painel/);
  assert.doesNotMatch(t, /CI sem execução/);
});

// ───────────── a cena grande: tempo e processos git ─────────────

/** 150 entregas com plano, card e diário, 12 worktrees: gerada aqui, num repositório descartável (apagado no `after`). */
function cenaGrande() {
  const repo = repoBase();
  const status = ['Preparado', 'Em execução', 'Revisão e teste', 'Concluído'];
  for (let i = 1; i <= 150; i++) {
    const id = `PBI-${i}`;
    card(repo, id, status[i % status.length]);
    plano(repo, id, 4);
    if (i % 5 === 0) continue; // 1 em 5 sem diário (sem medição ou 0 %)
    const ev = gravador(repo, id, `s${i}`);
    const n = 1 + (i % 4);
    for (let t = 1; t <= n; t++) integrar(ev, `T${t}`);
  }
  publicar(repo, 'cena grande');
  const wts = tmp('gm35-wts-grande-');
  for (let w = 1; w <= 12; w++) g(repo, 'worktree', 'add', '-q', '-b', `feat/w${w}`, join(wts, `w${w}`));
  // o diário de outro clone: cada worktree traz as 2 integradas da entrega PBI-<5w> (que na principal não tem diário), numa sessão só dela
  for (let w = 1; w <= 12; w++) { const ev = gravador(join(wts, `w${w}`), `PBI-${5 * w}`, `w${w}`); integrar(ev, 'T1'); integrar(ev, 'T2'); }
  let integradas = 24;
  for (let i = 1; i <= 150; i++) if (i % 5 !== 0) integradas += 1 + (i % 4);
  return { repo, integradas };
}
/** `git` que conta e repassa: cada chamada acrescenta 1 linha em `log`; o PATH do subprocesso o põe na frente. */
function gitQueConta() {
  const dir = tmp('gm35-gitconta-');
  const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  const log = join(dir, 'chamadas.log');
  writeFileSync(join(dir, 'git'), `#!/bin/sh\necho x >> "${log}"\nexec "${real}" "$@"\n`, { mode: 0o755 });
  return { dir, chamadas: () => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter((l) => l !== '').length : 0) };
}

test('fumaca-tempo-de-leitura: 150 entregas e 12 worktrees ⇒ painel.mjs estado responde em menos de 5 s (menor de 3 medidas); o número e a contagem de processos git saem na linha GM35-T19-MEDIDA', () => {
  const { repo, integradas } = cenaGrande();
  const wt = g(repo, 'worktree', 'list', '--porcelain').split('\n').filter((l) => l.startsWith('worktree ')).length;
  assert.equal(wt, 13, '12 worktrees além da principal');
  const medidas = [];
  let totais = null;
  for (let i = 0; i < 3; i++) {
    const r = estado(repo);
    medidas.push(Number((r.ms / 1000).toFixed(2)));
    totais = r.projeto.totais;
  }
  assert.equal(totais.pbis, 150, 'a resposta é a das 150 entregas, não uma resposta vazia e rápida');
  assert.equal(totais.integradas, integradas, 'a leitura somou os diários das 13 árvores');
  const conta = gitQueConta();
  const contado = estado(repo, { PATH: `${conta.dir}:${process.env.PATH}` });
  assert.equal(contado.projeto.totais.pbis, 150);
  const processosGit = conta.chamadas();
  assert.ok(processosGit > 0, 'o git que conta foi o que o painel chamou');
  const menor = Math.min(...medidas);
  console.log(`GM35-T19-MEDIDA ${JSON.stringify({ entregas: 150, worktrees: wt, medidasSegundos: medidas, menorSegundos: menor, processosGit, totais: { pbis: totais.pbis, tasks: totais.tasks, integradas: totais.integradas, restantes: totais.restantes, semMedicao: totais.semMedicao ?? 0, feitos: totais.feitos } })}`);
  assert.ok(menor < 5, `o menor de 3 medidas passou de 5 s: ${JSON.stringify(medidas)}`);
});
