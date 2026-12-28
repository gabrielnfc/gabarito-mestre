/**
 * GM-37 T7 (REQ-PAR-1): os 3 leitores de produção do caminho da worktree que moram fora do CLI do loop (db-template, harness-doctor, stop-loop) aceitam
 * os dois caminhos (`.harness/worktrees/<entrega>/<task>`, novo, e `.harness/worktrees/<task>`, antigo). Cada estado do `acharWorktree` (achada, ausente,
 * git_falhou) de cada leitor tem 1 cena pelo comando real. As cenas montam a worktree nova à mão (`git worktree add`): o `abrir` ainda cria no caminho antigo.
 * Mutações: test/mutacoes/gm37-t7.json.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync, symlinkSync, appendFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { bancosVivos } from '../scripts/db-template.mjs';
import { saidaParaAcao, ondeEstaATask } from '../scripts/stop-loop.mjs';
import * as diario from '../dist/diario.js';

const GATES = join(dirname(fileURLToPath(import.meta.url)), '..');
const DB = join(GATES, 'scripts', 'db-template.mjs');
const DOCTOR = join(GATES, 'scripts', 'harness-doctor.mjs');
const STOP = join(GATES, 'scripts', 'stop-loop.mjs');

/** Ambiente sem as variáveis que redirecionam o git nem as do loop. */
const ambiente = (extra = {}) => {
  const e = { ...process.env };
  for (const k of Object.keys(e)) if (k.startsWith('GIT_') || k.startsWith('GABARITO_') || k === 'CLAUDE_PROJECT_DIR') delete e[k];
  return { ...e, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', ...extra };
};
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe', env: ambiente() });
const tmp = (p) => realpathSync(mkdtempSync(join(tmpdir(), p)));
const arq = (dir, rel, texto) => { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), texto); };

/** Repo com 1 commit na branch dada. */
function repo(branch = 'main', prefixo = 'lce-') {
  const dir = tmp(prefixo);
  git(dir, 'init', '-q', '-b', branch);
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'chore: base');
  return dir;
}
/** Worktree à mão em `rel` (relativo ao repo) ou em caminho absoluto, na branch nova `branch`. */
function worktree(dir, rel, branch) {
  const alvo = rel.startsWith('/') ? rel : join(dir, rel);
  mkdirSync(dirname(alvo), { recursive: true });
  git(dir, 'worktree', 'add', '-q', '-b', branch, alvo);
  return alvo;
}

// ───────────────────────────────────────────────────────────────────────────── banco

const FAKE_PSQL = String.raw`
const q = process.argv[process.argv.indexOf('-c') + 1] ?? '';
if (process.env.FAKE_FALHA) { process.stderr.write('ERROR: falha injetada\n'); process.exit(1); }
if (q.includes('prep')) process.exit(0);
process.stdout.write(JSON.parse(process.env.FAKE_NOMES ?? '[]').join('\n') + '\n');
`;

/** Projeto com fake psql que lista, em qualquer consulta de órfãos, os nomes de `FAKE_NOMES`; `comGit: false` = pasta que não é repositório. */
function projetoDb({ comGit = true } = {}) {
  const dir = comGit ? repo('main', 'lce-db-') : tmp('lce-db-');
  arq(dir, 'bin/package.json', '{"type":"module"}');
  arq(dir, 'bin/psql', FAKE_PSQL);
  arq(dir, 'harness.config.json', JSON.stringify({ db: { psql: [process.execPath, join(dir, 'bin', 'psql')], template: 'gm_tpl', migrar: ['x'] } }));
  const orfaos = (entrega, nomes, extra = {}) => {
    const r = spawnSync(process.execPath, [DB, 'orfaos', '--entrega', entrega], { cwd: dir, encoding: 'utf8', env: ambiente({ FAKE_NOMES: JSON.stringify(nomes), ...extra }) });
    return { rc: r.status, out: r.stdout, err: r.stderr, lista: r.status === 0 ? JSON.parse(r.stdout).orfaos : null };
  };
  return { dir, orfaos };
}

describe('banco: bancosVivos conta só a worktree da entrega pedida (nova) e as antigas', () => {
  const principal = 'worktree /r\nHEAD aaa\nbranch refs/heads/main';
  const bloco = (caminho, branch = 'wt/x') => `worktree ${caminho}\nHEAD bbb\nbranch refs/heads/${branch}`;
  const lista = (...blocos) => [principal, ...blocos].join('\n\n');
  const sempre = () => true;

  test('bancos-vivos-caminho-novo: a T1 de OUTRA entrega não protege o banco desta (outra entrega)', () => {
    const so2 = lista(bloco('/r/.harness/worktrees/GM-2/T1'));
    assert.deepEqual([...bancosVivos('GM-1', so2, sempre)], [], 'só a GM-2/T1 aberta: nada protege o banco da GM-1/T1');
    assert.deepEqual([...bancosVivos('GM-2', so2, sempre)], ['gm_gm2_t1']);
    const as2 = lista(bloco('/r/.harness/worktrees/GM-1/T1'), bloco('/r/.harness/worktrees/GM-2/T1'));
    assert.deepEqual([...bancosVivos('GM-1', as2, sempre)], ['gm_gm1_t1'], 'com as duas abertas, os bancos vivos de GM-1 são só os dela');
    assert.deepEqual([...bancosVivos('GM-2', as2, sempre)], ['gm_gm2_t1']);
  });

  test('bancos-vivos-caminho-novo: só a pasta exata protege: a viva no caminho novo, e a antiga em branch de outra entrega (limite do caminho)', () => {
    const l = lista(
      bloco('/r/.harness/worktrees/GM-1/T1'), // novo, desta entrega: protege
      bloco('/r/.harness/worktrees/GM-1/T2/fundo'), // fundo demais: não protege
      bloco('/r/.harness/worktrees/GM-1x/T3'), // pasta de outra entrega de nome parecido: não protege
      bloco('/r/.harness/worktrees/T4', 'wt/GM-9-T4'), // antigo, em branch de outra entrega: protege (erra para o lado de não listar)
      bloco('/r/outro/.harness/worktrees/GM-1/T5'), // outro principal: não protege
    );
    assert.deepEqual([...bancosVivos('GM-1', l, sempre)].sort(), ['gm_gm1_t1', 'gm_gm1_t4']);
  });

  test('bancos-vivos-caminho-novo: entrega pedida com barra ou ponto não abre caminho para fora da pasta (entrega hostil)', () => {
    assert.equal([...bancosVivos('a/b', lista(bloco('/r/.harness/worktrees/a/b/T2')), sempre)].length, 0, 'entrega com barra nunca casa o caminho novo');
    assert.deepEqual([...bancosVivos('a', lista(bloco('/r/.harness/worktrees/a/T2')), sempre)], ['gm_a_t2'], 'a mesma forma sem barra casa');
  });

  test('banco-achada: o banco da GM-1/T1 viva (caminho novo, pelo comando real) não sai como órfão; a T1 só da GM-2 não o protege (viva no caminho novo)', () => {
    const p = projetoDb();
    worktree(p.dir, '.harness/worktrees/GM-1/T1', 'wt/GM-1-T1');
    worktree(p.dir, '.harness/worktrees/GM-2/T1', 'wt/GM-2-T1');
    const r = p.orfaos('GM-1', ['gm_gm1_t1', 'gm_gm1_t2']);
    assert.equal(r.rc, 0, r.err);
    assert.deepEqual(r.lista, ['gm_gm1_t2'], 'a T1 está viva; a T2 não tem worktree');
    const q = projetoDb();
    worktree(q.dir, '.harness/worktrees/GM-2/T1', 'wt/GM-2-T1');
    assert.deepEqual(q.orfaos('GM-1', ['gm_gm1_t1']).lista, ['gm_gm1_t1'], 'só a GM-2/T1 aberta: o banco da GM-1/T1 é órfão (outra entrega)');
  });

  test('banco-achada: a worktree no caminho antigo, mesmo em branch de outra entrega, protege o banco (acharWorktree daria ausente)', () => {
    const p = projetoDb();
    worktree(p.dir, '.harness/worktrees/T1', 'wt/GM-9-T1');
    assert.deepEqual(p.orfaos('GM-1', ['gm_gm1_t1', 'gm_gm1_t2']).lista, ['gm_gm1_t2']);
  });

  test('banco-ausente: sem worktree da task o banco é listado como órfão', () => {
    const p = projetoDb();
    assert.deepEqual(p.orfaos('GM-1', ['gm_gm1_t1']).lista, ['gm_gm1_t1']);
  });

  test('banco-git-falhou: git que não lista é erro com a causa e stdout vazio, nunca lista vazia', () => {
    const p = projetoDb({ comGit: false });
    const r = p.orfaos('GM-1', ['gm_gm1_t1']);
    assert.equal(r.rc, 1);
    assert.match(r.err, /git worktree list falhou/);
    assert.equal(r.out.trim(), '');
  });

  test('banco-ambiente-limpo: GIT_DIR de outro repositório não troca a lista de worktrees (ambiente limpo)', () => {
    const p = projetoDb();
    const outro = repo('main', 'lce-outro-');
    worktree(outro, '.harness/worktrees/GM-1/T1', 'wt/GM-1-T1'); // viva só NO OUTRO repositório
    const r = p.orfaos('GM-1', ['gm_gm1_t1'], { GIT_DIR: join(outro, '.git') });
    assert.equal(r.rc, 0, r.err);
    assert.deepEqual(r.lista, ['gm_gm1_t1'], 'o git deste projeto não tem worktree: o banco é órfão');
  });

  test('banco-ordem: os bancos são lidos antes das worktrees (a falha do banco vem antes da do git)', () => {
    const p = projetoDb({ comGit: false });
    const r = p.orfaos('GM-1', ['gm_gm1_t1'], { FAKE_FALHA: '1' });
    assert.equal(r.rc, 1);
    assert.doesNotMatch(r.err, /git worktree list/, r.err);
    assert.match(r.err, /psql|falha injetada/i);
  });
});

// ───────────────────────────────────────────────────────────────────────────── doctor

describe('doctor: workspaces-na-worktree e o plano da entrega', () => {
  /** Repo com workspaces e node_modules (fora do git) ligando ao pacote do principal: a worktree sobe e acha o pacote lá. */
  function comWorkspaces() {
    const dir = repo('main', 'lce-doc-');
    arq(dir, 'AGENTS.md', '# AGENTS.md\n\n**Nível de adoção declarado: `1`**\n');
    arq(dir, 'package.json', JSON.stringify({ name: 'raiz', private: true, workspaces: ['packages/*'] }));
    arq(dir, 'packages/contracts/package.json', JSON.stringify({ name: '@escopo/contracts', version: '1.0.0' }));
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'chore: workspaces');
    mkdirSync(join(dir, 'node_modules', '@escopo'), { recursive: true });
    symlinkSync(join('..', '..', 'packages', 'contracts'), join(dir, 'node_modules', '@escopo', 'contracts'));
    appendFileSync(join(dir, '.git', 'info', 'exclude'), 'node_modules/\n');
    return dir;
  }
  const doctor = (dir, extra = {}) => {
    const r = spawnSync(process.execPath, [DOCTOR, '--json'], { cwd: dir, encoding: 'utf8', env: ambiente(extra) });
    return JSON.parse(r.stdout);
  };
  const item = (j, id) => j.resultados.find((x) => x.id === id);
  const avisos = (j, id) => j.avisos.filter((a) => a.startsWith(`${id}: `));

  test('doctor-caminho-novo: worktree em GM-1/T1 sem node_modules ⇒ o aviso cita GM-1/T1, e a pasta GM-1 não vira worktree (pasta da entrega)', () => {
    const dir = comWorkspaces();
    worktree(dir, '.harness/worktrees/GM-1/T1', 'wt/GM-1-T1');
    const j = doctor(dir);
    assert.equal(item(j, 'workspaces-na-worktree').found, false, JSON.stringify(item(j, 'workspaces-na-worktree')));
    const a = avisos(j, 'workspaces-na-worktree');
    assert.equal(a.length, 1, JSON.stringify(a));
    assert.match(a[0], /^workspaces-na-worktree: GM-1\/T1: workspaces: @escopo\/contracts resolve fora da worktree/);
    assert.ok(!a[0].split('\n').some((l) => /^(workspaces-na-worktree: )?GM-1: /.test(l)), 'a pasta GM-1 não é worktree');
  });

  test('doctor-achada: a worktree no caminho antigo segue citada pelo nome da task', () => {
    const dir = comWorkspaces();
    worktree(dir, '.harness/worktrees/T1', 'wt/GM-1-T1');
    const a = avisos(doctor(dir), 'workspaces-na-worktree');
    assert.match(a[0] ?? '', /^workspaces-na-worktree: T1: workspaces: @escopo\/contracts/);
  });

  test('doctor-ausente: a pasta da entrega sem nenhuma worktree registrada não conta (pasta da entrega vazia)', () => {
    const dir = comWorkspaces();
    mkdirSync(join(dir, '.harness', 'worktrees', 'GM-1', 'T1'), { recursive: true }); // pasta à mão, sem registro no git
    const j = doctor(dir);
    assert.equal(item(j, 'workspaces-na-worktree').found, true);
    assert.equal(item(j, 'workspaces-na-worktree').evidence, 'sem worktrees do loop');
    assert.deepEqual(avisos(j, 'workspaces-na-worktree'), []);
  });

  test('doctor-git-falhou: com pasta de worktrees e sem git o aviso diz que não conferiu (nunca "sem worktrees")', () => {
    const dir = tmp('lce-doc-nogit-');
    arq(dir, 'AGENTS.md', '# AGENTS.md\n\n**Nível de adoção declarado: `1`**\n');
    mkdirSync(join(dir, '.harness', 'worktrees', 'GM-1', 'T1'), { recursive: true });
    const j = doctor(dir);
    const it = item(j, 'workspaces-na-worktree');
    assert.equal(it.found, false);
    assert.match(it.evidence, /worktrees do loop não conferidas: git worktree list falhou/);
    assert.doesNotMatch(it.evidence, /sem worktrees do loop/);
  });

  const hora = (min) => new Date(Date.UTC(2026, 10, 10, 10, min, 0)).toISOString();
  const grava = (dir, entrega, tipo, dados, min) => {
    const r = diario.append(join(dir, '.harness', 'entregas', entrega), 'loop', { ts: hora(min), autor: 'a@x', sessao: 'loop', agente: 'orquestrador', tipo, dados });
    assert.equal(r.ok, true, JSON.stringify(r));
  };
  const integrada = (dir, entrega) => {
    grava(dir, entrega, 'task.iniciada', { task: 'T1', papel: 'implementador' }, 1);
    grava(dir, entrega, 'task.concluida', { task: 'T1' }, 2);
    grava(dir, entrega, 'task.iniciada', { task: 'T1', papel: 'revisor' }, 3);
    grava(dir, entrega, 'review.veredito', { task: 'T1', veredito: 'APROVADO', rodada: 1, major: 0, blocker: 0 }, 4);
    grava(dir, entrega, 'task.integrada', { task: 'T1' }, 5);
  };
  const planoEm = (dir, entrega) => arq(dir, `.harness/entregas/${entrega}/plano.json`, JSON.stringify({ entrega, tasks: [{ id: 'T1', deps: [], arquivos: ['T1.ts'], reqs: ['REQ-APR-4'] }] }));
  const AVISO_PENDENCIA = /^aprendizado-sem-destino: aprendizados: entrega GM-9 com todas as tasks integradas e pendência de aprendizado aberta/;

  test('doctor-plano-da-entrega: aprendizados de uma entrega cujo plano está num checkout secundário são conferidos', () => {
    const dir = repo('main', 'lce-plano-');
    arq(dir, 'AGENTS.md', '# AGENTS.md\n\n**Nível de adoção declarado: `1`**\n');
    const sec = worktree(dir, join(tmp('lce-sec-'), 'checkout'), 'feat/GM-9-x');
    planoEm(sec, 'GM-9'); // o plano só existe no checkout dela
    integrada(dir, 'GM-9'); // o diário fica na raiz
    const a = avisos(doctor(dir), 'aprendizado-sem-destino');
    assert.equal(a.length, 1, JSON.stringify(a));
    assert.match(a[0], AVISO_PENDENCIA);
  });

  test('doctor-plano-da-entrega: entrega sem checkout segue lida da raiz (sem checkout)', () => {
    const dir = repo('main', 'lce-plano-raiz-');
    arq(dir, 'AGENTS.md', '# AGENTS.md\n\n**Nível de adoção declarado: `1`**\n');
    planoEm(dir, 'GM-9');
    integrada(dir, 'GM-9');
    const a = avisos(doctor(dir), 'aprendizado-sem-destino');
    assert.equal(a.length, 1, JSON.stringify(a));
    assert.match(a[0], AVISO_PENDENCIA);
  });

  test('doctor-plano-da-entrega: sem plano em lugar nenhum não há âncora e o aviso fica calado (sem plano)', () => {
    const dir = repo('main', 'lce-plano-nada-');
    arq(dir, 'AGENTS.md', '# AGENTS.md\n\n**Nível de adoção declarado: `1`**\n');
    worktree(dir, join(tmp('lce-sec2-'), 'checkout'), 'feat/GM-9-x');
    integrada(dir, 'GM-9');
    assert.deepEqual(avisos(doctor(dir), 'aprendizado-sem-destino'), []);
  });
});

// ───────────────────────────────────────────────────────────────────────────── Stop

describe('stop: a pasta que existe e o git parado', () => {
  const PLANO = (task = 'T1') => ({ entrega: 'GM-10', tasks: [{ id: task, deps: [], arquivos: ['a.ts'] }] });
  let relogio = Date.parse('2026-11-03T10:00:00Z');
  const ev = (seq, tipo, dados) => ({ seq, ts: new Date((relogio += 1000)).toISOString(), autor: 'a', sessao: 's', agente: 'orquestrador', tipo, dados, hash_anterior: null });
  const DONA = { sessao: 'S1', pid: null, inicio: null, config: 'a'.repeat(12) };

  /** Repo na branch `wt/GM-10-8` com plano e a task em voo, do executor orquestrador e desta sessão: a ação do núcleo é `continuar`. */
  function emVoo(task = 'T1') {
    const raiz = repo('wt/GM-10-8', 'lce-stop-');
    arq(raiz, '.harness/entregas/GM-10/plano.json', JSON.stringify(PLANO(task)));
    const inicia = (seq) => ev(seq, 'task.iniciada', { task, papel: 'implementador', dono: DONA, executor: 'orquestrador', motivo: 'a guarda barrou' });
    const linhas = [inicia(1), ev(2, 'task.reaberta', { task, origem: 'retomada' }), inicia(3)];
    arq(raiz, '.harness/entregas/GM-10/events.s.jsonl', `${linhas.map((l) => JSON.stringify(l)).join('\n')}\n`);
    return raiz;
  }
  /** Um `git` que roda o de verdade, menos nos subcomandos de `quebra` (saem 128 com `boom`); `dormir`: trava 5 s em tudo. */
  function gitFalso({ quebra = [], dormir = false } = {}) {
    const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
    const bin = tmp('lce-gitfalso-');
    const casos = quebra.map((q) => `[ "$1" = "${q}" ] && { echo boom >&2; exit 128; }`).join('\n');
    arq(bin, 'git', `#!/bin/sh\n${dormir ? 'sleep 5\n' : ''}${casos}\nexec ${real} "$@"\n`);
    chmodSync(join(bin, 'git'), 0o755);
    return bin;
  }
  const stop = (raiz, { cwd = raiz, path } = {}) => {
    const extra = {};
    if (path !== undefined) extra.PATH = path;
    const r = spawnSync(process.execPath, [STOP], { cwd, input: JSON.stringify({ session_id: 'S1', cwd, background_tasks: [] }), encoding: 'utf8', env: ambiente({ CLAUDE_PROJECT_DIR: raiz, ...extra }) });
    let json = null;
    try { json = r.stdout.trim() === '' ? null : JSON.parse(r.stdout); } catch { /* fica null */ }
    return { rc: r.status, out: r.stdout, err: r.stderr, json };
  };
  const bloqueia = (r) => { assert.equal(r.rc, 0, r.err); assert.equal(r.json?.decision, 'block', r.out); return r.json.reason; };
  const soAvisa = (r) => { assert.equal(r.rc, 0, r.err); assert.ok(r.json, r.out); assert.equal(r.json.decision, undefined, 'aviso nunca é block'); return r.json.systemMessage; };

  test('stop-cita-a-pasta-que-existe: worktree aberta no caminho novo ⇒ o Stop cita o novo (e não o ponteiro do núcleo)', () => {
    const raiz = emVoo();
    worktree(raiz, '.harness/worktrees/GM-10/T1', 'wt/GM-10-T1');
    const motivo = bloqueia(stop(raiz));
    assert.match(motivo, /continua em \.harness\/worktrees\/GM-10\/T1;/);
  });

  test('stop-cita-a-pasta-que-existe: ponteiro do núcleo no caminho novo e worktree aberta no antigo ⇒ o Stop cita o antigo (caminho antigo)', async () => {
    const raiz = emVoo();
    worktree(raiz, '.harness/worktrees/T1', 'wt/GM-10-T1');
    const onde = await ondeEstaATask(raiz, 'GM-10', 'T1');
    assert.deepEqual(onde, { estado: 'achada', caminho: '.harness/worktrees/T1' });
    const s = saidaParaAcao({ tipo: 'continuar', task: 'T1', ponteiro: '.harness/worktrees/GM-10/T1' }, 'GM-10', onde);
    assert.equal(s.decision, 'block');
    assert.match(s.reason, /continua em \.harness\/worktrees\/T1;/);
    assert.doesNotMatch(s.reason, /GM-10\/T1/);
  });

  test('stop-cita-a-pasta-que-existe: sem worktree ⇒ o ponteiro do núcleo (ausente), e sem ponteiro o texto de reserva', async () => {
    const raiz = emVoo();
    const onde = await ondeEstaATask(raiz, 'GM-10', 'T1');
    assert.equal(onde.estado, 'ausente');
    const comPonteiro = saidaParaAcao({ tipo: 'continuar', task: 'T1', ponteiro: '.harness/worktrees/GM-10/T1' }, 'GM-10', onde);
    assert.match(comPonteiro.reason, /continua em \.harness\/worktrees\/GM-10\/T1;/);
    const reserva = saidaParaAcao({ tipo: 'continuar', task: 'T1' }, 'GM-10', onde);
    assert.match(reserva.reason, /continua em \.harness\/worktrees\/T1;/);
    assert.match(bloqueia(stop(raiz)), /continua em \.harness\/worktrees\/T1;/, 'pelo comando real');
  });

  test('stop-cita-a-pasta-que-existe: sem o resultado da busca o texto é o de sempre (puro, 2 argumentos)', () => {
    assert.match(saidaParaAcao({ tipo: 'continuar', task: 'T1', ponteiro: '.harness/worktrees/X' }, 'GM-10').reason, /continua em \.harness\/worktrees\/X;/);
  });

  test('stop-cita-a-pasta-que-existe: o caminho longo sai inteiro, relativo à raiz principal (corte de 60 caracteres)', () => {
    const task = 'TAREFA-COM-NOME-BEM-LONGO-DE-TESTE-1';
    const raiz = emVoo(task);
    worktree(raiz, `.harness/worktrees/GM-10/${task}`, `wt/GM-10-${task}`);
    const motivo = bloqueia(stop(raiz));
    const rel = `.harness/worktrees/GM-10/${task}`;
    assert.ok(rel.length > 60, 'a cena só vale se o caminho passa de 60');
    assert.ok(motivo.includes(`continua em ${rel};`), motivo);
    assert.ok(!motivo.includes(raiz), 'nunca o caminho absoluto');
  });

  test('stop-cita-a-pasta-que-existe: de dentro da worktree da entrega o caminho sai relativo à raiz principal', () => {
    const raiz = emVoo();
    const wt = worktree(raiz, '.harness/worktrees/GM-10/T1', 'wt/GM-10-T1');
    const motivo = bloqueia(stop(raiz, { cwd: wt }));
    assert.match(motivo, /continua em \.harness\/worktrees\/GM-10\/T1;/);
  });

  test('stop-git-falhou-na-pasta: o git que não lista worktrees ⇒ aviso com a causa, sem block, e a pasta não é citada como conferida', () => {
    const raiz = emVoo();
    worktree(raiz, '.harness/worktrees/GM-10/T1', 'wt/GM-10-T1');
    const bin = gitFalso({ quebra: ['worktree'] });
    const msg = soAvisa(stop(raiz, { path: `${bin}:${process.env.PATH}` }));
    assert.match(msg, /não consegui conferir a pasta da worktree/);
    assert.match(msg, /git worktree list falhou/);
    assert.doesNotMatch(msg, /continua em \.harness/);
  });

  test('stop-git-parado-diz-a-causa: loop ativo e git que não roda (sai com erro) ⇒ systemMessage com a causa, rc 0, sem block', () => {
    const raiz = emVoo();
    const bin = gitFalso({ quebra: ['symbolic-ref', 'rev-parse', 'worktree', 'config', 'show', 'rev-list', 'log', 'status', 'for-each-ref', 'ls-files', 'diff'] });
    const r = stop(raiz, { path: `${bin}:${process.env.PATH}` });
    const msg = soAvisa(r);
    assert.match(msg, /^Loop da entrega GM-10: o git saiu com 128: boom; não consegui conferir se há ação pendente/);
    assert.equal(r.out.includes('"block"'), false);
  });

  test('stop-git-parado-diz-a-causa: git que estoura o prazo ou que nem existe também diz a causa', () => {
    const raiz = emVoo();
    const trava = gitFalso({ dormir: true });
    assert.match(soAvisa(stop(raiz, { path: `${trava}:${process.env.PATH}` })), /o git não respondeu em 2 s/);
    assert.match(soAvisa(stop(raiz, { path: dirname(process.execPath).replace(/[^/]*$/, 'inexistente') })), /o git não rodou \(ENOENT\)/);
  });

  test('stop-git-parado-diz-a-causa: dentro de worktree (.git é arquivo) o loop também é achado pelo HEAD do ponteiro', () => {
    const raiz = emVoo();
    const wt = worktree(raiz, '.harness/worktrees/GM-10/T1', 'wt/GM-10-T1');
    arq(wt, '.harness/entregas/GM-10/plano.json', JSON.stringify(PLANO()));
    const bin = gitFalso({ quebra: ['symbolic-ref', 'rev-parse', 'worktree'] });
    const msg = soAvisa(stop(wt, { path: `${bin}:${process.env.PATH}` }));
    assert.match(msg, /^Loop da entrega GM-10: o git saiu com 128/);
  });

  test('stop-git-parado-diz-a-causa: sem loop o git parado segue em silêncio (HEAD solto, sem plano, branch sem entrega, fora de repositório)', () => {
    const quebra = ['symbolic-ref', 'rev-parse', 'worktree', 'config', 'show'];
    const mudo = (r) => { assert.equal(r.rc, 0, r.err); assert.equal(r.out, ''); assert.equal(r.err, ''); };
    // sem plano
    const semPlano = repo('wt/GM-10-8', 'lce-sp-');
    mudo(stop(semPlano, { path: `${gitFalso({ quebra })}:${process.env.PATH}` }));
    // branch que não é de entrega
    const main = repo('main', 'lce-main-');
    arq(main, '.harness/entregas/GM-10/plano.json', JSON.stringify(PLANO()));
    mudo(stop(main, { path: `${gitFalso({ quebra })}:${process.env.PATH}` }));
    // HEAD solto, com o git de verdade (symbolic-ref -q sai 1, sem texto)
    const solto = emVoo();
    git(solto, 'checkout', '-q', '--detach');
    mudo(stop(solto));
    // HEAD solto com o git parado: o arquivo HEAD não traz branch
    mudo(stop(solto, { path: `${gitFalso({ quebra })}:${process.env.PATH}` }));
    // fora de repositório
    const fora = tmp('lce-fora-');
    arq(fora, '.harness/entregas/GM-10/plano.json', JSON.stringify(PLANO()));
    mudo(stop(fora, { path: `${gitFalso({ quebra })}:${process.env.PATH}` }));
  });
});
