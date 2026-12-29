/**
 * GM-37 T7 (REQ-PAR-1): os 3 leitores de produção do caminho da worktree que moram fora do CLI do loop (db-template, harness-doctor, stop-loop) aceitam
 * os dois caminhos (`.harness/worktrees/<entrega>/<task>`, novo, e `.harness/worktrees/<task>`, antigo). Cada estado do `acharWorktree` (achada, ausente,
 * git_falhou) de cada leitor tem 1 cena pelo comando real. As cenas montam a worktree nova à mão (`git worktree add`).
 * Mutações: test/mutacoes/gm37-t7.json.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync, symlinkSync, appendFileSync, realpathSync, readFileSync, renameSync, readdirSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, relative } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { bancosVivos } from '../scripts/db-template.mjs';
import { saidaParaAcao, ondeEstaATask } from '../scripts/stop-loop.mjs';
import * as diario from '../dist/diario.js';
import { esquecerWorktrees, acharWorktree } from '../lib/base-entrega.mjs';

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

/**
 * Um `git` que roda o de verdade, menos nos subcomandos de `quebra` (saem 128 com `boom`) e de `trava` (ficam parados 30 s; o `exec` não deixa filho, para o prazo matar o processo certo);
 * `lento`: responde depois de 2,5 s; `dormir`: trava 5 s em tudo; `registro`: arquivo onde cada chamada deixa uma linha com os argumentos, antes de tudo (as cenas contam chamadas, nunca tempo).
 * Devolve a pasta que vai no PATH.
 */
function gitFalso({ quebra = [], trava = [], lento = [], dormir = false, registro = null } = {}) {
  const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  const bin = tmp('lce-gitfalso-');
  const casos = [
    // o subcomando pode vir depois de uma opção (`git --no-replace-objects for-each-ref`): casa em qualquer posição dos argumentos
    ...quebra.map((q) => `case " $* " in *" ${q} "*) echo boom >&2; exit 128;; esac`),
    ...trava.map((q) => `case " $* " in *" ${q} "*) exec sleep 30;; esac`),
    ...lento.map((q) => `case " $* " in *" ${q} "*) sleep 2.5;; esac`), // responde, mas só depois de 2,5 s
  ].join('\n');
  arq(bin, 'git', `#!/bin/sh\n${registro === null ? '' : `echo "$*" >> ${registro}\n`}${dormir ? 'sleep 5\n' : ''}${casos}\nexec ${real} "$@"\n`);
  chmodSync(join(bin, 'git'), 0o755);
  return bin;
}
const comGit = (bin) => ({ PATH: `${bin}:${process.env.PATH}` });
/** Arquivo novo para o `registro` do `gitFalso`; `lerRegistro` devolve as chamadas, uma por linha (as de `-C`/opções ficam como vieram). */
const novoRegistro = () => { const f = join(tmp('lce-reg-'), 'chamadas.txt'); writeFileSync(f, ''); return f; };
const lerRegistro = (f) => readFileSync(f, 'utf8').split('\n').filter((l) => l !== '');

// ───────────────────────────────────────────────────────────────────────────── banco

const FAKE_PSQL = String.raw`
const q = process.argv[process.argv.indexOf('-c') + 1] ?? '';
if (process.env.FAKE_FALHA) { process.stderr.write('ERROR: falha injetada\n'); process.exit(1); }
if (q.includes('prep')) process.exit(0);
process.stdout.write(JSON.parse(process.env.FAKE_NOMES ?? '[]').join('\n') + '\n');
`;

/** Projeto com fake psql que lista, em qualquer consulta de órfãos, os nomes de `FAKE_NOMES`; `comGit: false` = pasta que não é repositório. */
function projetoDb({ comGit = true, commitar = false } = {}) {
  const dir = comGit ? repo('main', 'lce-db-') : tmp('lce-db-');
  arq(dir, 'bin/package.json', '{"type":"module"}');
  arq(dir, 'bin/psql', FAKE_PSQL);
  arq(dir, 'harness.config.json', JSON.stringify({ db: { psql: [process.execPath, join(dir, 'bin', 'psql')], template: 'gm_tpl', migrar: ['x'] } }));
  if (commitar) { git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'chore: projeto'); } // as worktrees e os checkouts nascem com o config
  const orfaos = (entrega, nomes, extra = {}, cwd = dir) => {
    const r = spawnSync(process.execPath, [DB, 'orfaos', '--entrega', entrega], { cwd, encoding: 'utf8', env: ambiente({ FAKE_NOMES: JSON.stringify(nomes), ...extra }) });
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

  test('banco-de-dentro-da-worktree: rodado na GM-1/T1 ou num checkout secundário, o banco da T1 viva também não sai como órfão (posição worktree e secundário, git ok)', () => {
    const p = projetoDb({ commitar: true });
    const wt = worktree(p.dir, '.harness/worktrees/GM-1/T1', 'wt/GM-1-T1');
    const sec = worktree(p.dir, join(tmp('lce-dbsec-'), 'checkout'), 'feat/GM-1-x');
    assert.deepEqual(p.orfaos('GM-1', ['gm_gm1_t1', 'gm_gm1_t2'], {}, wt).lista, ['gm_gm1_t2'], 'de dentro da worktree');
    assert.deepEqual(p.orfaos('GM-1', ['gm_gm1_t1', 'gm_gm1_t2'], {}, sec).lista, ['gm_gm1_t2'], 'de dentro do secundário');
  });

  test('banco-de-dentro-da-worktree: com o git que não lista, de dentro da worktree, é erro com a causa e nada na saída (posição worktree, git com erro)', () => {
    const p = projetoDb({ commitar: true });
    const wt = worktree(p.dir, '.harness/worktrees/GM-1/T1', 'wt/GM-1-T1');
    const r = p.orfaos('GM-1', ['gm_gm1_t1'], comGit(gitFalso({ quebra: ['worktree'] })), wt);
    assert.equal(r.rc, 1);
    assert.match(r.err, /git worktree list falhou/);
    assert.equal(r.out.trim(), '');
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

  // O que o módulo (`dirDoPlano`) diz sobre a leitura do plano chega ao dono, nos 3 casos em que ele devolve `aviso`.
  const PRINCIPAL_COM_AGENTS = (prefixo) => {
    const dir = repo('main', prefixo);
    arq(dir, 'AGENTS.md', '# AGENTS.md\n\n**Nível de adoção declarado: `1`**\n');
    return dir;
  };

  test('doctor-aviso-do-modulo: 2 checkouts da entrega ⇒ o aviso com a lista chega a `avisos` (varios)', () => {
    const dir = PRINCIPAL_COM_AGENTS('lce-var-');
    worktree(dir, join(tmp('lce-v1-'), 'checkout'), 'feat/GM-9-a');
    worktree(dir, join(tmp('lce-v2-'), 'checkout'), 'feat/GM-9-b');
    planoEm(dir, 'GM-9');
    integrada(dir, 'GM-9');
    const a = avisos(doctor(dir), 'aprendizado-sem-destino').filter((x) => /a entrega GM-9 está em 2 checkouts/.test(x));
    assert.equal(a.length, 1, JSON.stringify(a));
    assert.match(a[0], /^aprendizado-sem-destino: aprendizados: GM-9: a entrega GM-9 está em 2 checkouts/, 'com o nome da entrega que o aviso descreve');
    assert.match(a[0], /leio da raiz principal/);
  });

  test('doctor-aviso-do-modulo: git com erro ⇒ o aviso com a causa chega a `avisos` e o plano segue lido da raiz (git com erro)', () => {
    const dir = PRINCIPAL_COM_AGENTS('lce-err-');
    planoEm(dir, 'GM-9');
    integrada(dir, 'GM-9');
    const j = doctor(dir, comGit(gitFalso({ quebra: ['worktree'] })));
    const a = avisos(j, 'aprendizado-sem-destino');
    assert.equal(a.filter((x) => /git worktree list falhou.*: leio os planos da raiz/.test(x)).length, 1, JSON.stringify(a));
    assert.ok(a.some((x) => AVISO_PENDENCIA.test(x)), 'o plano da raiz foi lido: a pendência aparece');
  });

  test('doctor-aviso-do-modulo: sem entrega com diário o git que falha não gera aviso de aprendizados (sem entrega)', () => {
    const dir = PRINCIPAL_COM_AGENTS('lce-sent-');
    const j = doctor(dir, comGit(gitFalso({ quebra: ['worktree'] })));
    assert.deepEqual(avisos(j, 'aprendizado-sem-destino'), []);
  });

  test('doctor-aviso-do-modulo: empate entre o plano da raiz e o do secundário ⇒ o aviso diz qual foi lido (empate)', () => {
    const dir = PRINCIPAL_COM_AGENTS('lce-emp-');
    const sec = worktree(dir, join(tmp('lce-e1-'), 'checkout'), 'feat/GM-9-x');
    planoEm(dir, 'GM-9');
    arq(sec, '.harness/entregas/GM-9/plano.json', JSON.stringify({ entrega: 'GM-9', tasks: [{ id: 'T1', deps: [], arquivos: ['T1.ts', 'outro.ts'], reqs: ['REQ-APR-4'] }] }));
    integrada(dir, 'GM-9');
    const a = avisos(doctor(dir), 'aprendizado-sem-destino').filter((x) => /plano lido: o de /.test(x));
    assert.equal(a.length, 1, JSON.stringify(a));
    assert.match(a[0], /difere e tem mudança sem commit/);
  });

  test('doctor-aviso-do-modulo: sem aviso do módulo (um checkout só) nenhuma linha dele sai (sem aviso)', () => {
    const dir = PRINCIPAL_COM_AGENTS('lce-sem-');
    planoEm(dir, 'GM-9');
    integrada(dir, 'GM-9');
    const a = avisos(doctor(dir), 'aprendizado-sem-destino');
    assert.deepEqual(a.filter((x) => !AVISO_PENDENCIA.test(x)), []);
  });

  // Doctor sem lib/base-entrega.mjs (a cópia do plugin tem o módulo quebrado; o produto nunca é tocado): cada ramo diz que não conferiu.
  describe('doctor sem o módulo da T2', () => {
    let copia;
    const semModulo = (dir) => {
      if (copia === undefined) {
        copia = tmp('lce-doc-semmod-');
        cpSync(GATES, copia, { recursive: true, filter: (s) => !/^(node_modules|test|\.tmp-gabarito)(\/|$)/.test(relative(GATES, s)) });
        writeFileSync(join(copia, 'lib', 'base-entrega.mjs'), 'export const = ;\n');
      }
      const r = spawnSync(process.execPath, [join(copia, 'scripts', 'harness-doctor.mjs'), '--json'], { cwd: dir, encoding: 'utf8', env: ambiente() });
      return JSON.parse(r.stdout);
    };
    const MODULO = /lib\/base-entrega\.mjs não carregou: [^)\s]/;

    test('doctor-sem-modulo: com pasta de worktrees o check diz que não conferiu, nunca "sem worktrees do loop" (workspaces-na-worktree)', () => {
      const dir = tmp('lce-doc-sm1-');
      arq(dir, 'AGENTS.md', '# AGENTS.md\n\n**Nível de adoção declarado: `1`**\n');
      mkdirSync(join(dir, '.harness', 'worktrees', 'GM-1', 'T1'), { recursive: true });
      const it = item(semModulo(dir), 'workspaces-na-worktree');
      assert.equal(it.found, false, JSON.stringify(it));
      assert.match(it.evidence, /^worktrees do loop não conferidas \(lib\/base-entrega\.mjs não carregou: [^)\s]/);
      assert.doesNotMatch(it.evidence, /sem worktrees do loop/);
    });

    test('doctor-sem-modulo: com entrega de diário o aviso de aprendizados diz que o plano foi lido da raiz sem conferir os outros checkouts (aprendizado-sem-destino)', () => {
      const dir = tmp('lce-doc-sm2-');
      arq(dir, 'AGENTS.md', '# AGENTS.md\n\n**Nível de adoção declarado: `1`**\n');
      planoEm(dir, 'GM-9');
      integrada(dir, 'GM-9');
      const a = avisos(semModulo(dir), 'aprendizado-sem-destino');
      assert.ok(a.some((x) => /^aprendizado-sem-destino: aprendizados: o plano de cada entrega foi lido da raiz, sem conferir os outros checkouts/.test(x) && MODULO.test(x)), JSON.stringify(a));
      assert.ok(a.some((x) => AVISO_PENDENCIA.test(x)), 'o plano da raiz segue lido');
    });

    test('doctor-sem-modulo: sem entrega com diário o aviso de aprendizados não sai (nada a conferir)', () => {
      const dir = tmp('lce-doc-sm3-');
      arq(dir, 'AGENTS.md', '# AGENTS.md\n\n**Nível de adoção declarado: `1`**\n');
      assert.deepEqual(avisos(semModulo(dir), 'aprendizado-sem-destino').filter((x) => MODULO.test(x)), []);
    });
  });

  // Doctor rodado de dentro da worktree e de um checkout secundário: a pasta das worktrees é a do principal.
  describe('doctor de dentro da worktree e de um checkout secundário', () => {
    const emRaiz = (dir) => {
      worktree(dir, '.harness/worktrees/GM-1/T1', 'wt/GM-1-T1');
      return join(dir, '.harness', 'worktrees', 'GM-1', 'T1');
    };
    const REGISTRADA = /^workspaces-na-worktree: GM-1\/T1: workspaces: @escopo\/contracts resolve fora da worktree/;

    test('doctor-de-dentro-da-worktree: rodado na GM-1/T1 ele ainda vê a GM-1/T1 do principal (posição worktree, git ok)', () => {
      const dir = comWorkspaces();
      const wt = emRaiz(dir);
      const j = doctor(wt);
      assert.equal(item(j, 'workspaces-na-worktree').found, false, JSON.stringify(item(j, 'workspaces-na-worktree')));
      const a = avisos(j, 'workspaces-na-worktree');
      assert.equal(a.length, 1, JSON.stringify(a));
      assert.match(a[0], REGISTRADA);
    });

    test('doctor-de-dentro-da-worktree: rodado num checkout secundário comum ele vê as worktrees do principal (posição secundário, git ok)', () => {
      const dir = comWorkspaces();
      emRaiz(dir);
      const sec = worktree(dir, join(tmp('lce-sec4-'), 'checkout'), 'feat/GM-1-x');
      const a = avisos(doctor(sec), 'workspaces-na-worktree');
      assert.equal(a.length, 1, JSON.stringify(a));
      assert.match(a[0], REGISTRADA);
    });

    test('doctor-de-dentro-da-worktree: com o git falhando ele diz que não conferiu, nunca "sem worktrees do loop" (posição worktree, git com erro)', () => {
      const dir = comWorkspaces();
      const wt = emRaiz(dir);
      const it = item(doctor(wt, comGit(gitFalso({ quebra: ['worktree'] }))), 'workspaces-na-worktree');
      assert.equal(it.found, false, JSON.stringify(it));
      assert.match(it.evidence, /worktrees do loop não conferidas: este checkout é secundário e o git não listou o principal/);
      assert.doesNotMatch(it.evidence, /sem worktrees do loop/);
    });

    test('doctor-de-dentro-da-worktree: o plano da entrega é lido do principal mesmo quando o módulo devolve a raiz como veio (config de origin ilegível)', () => {
      const dir = PRINCIPAL_COM_AGENTS('lce-raizp-');
      planoEm(dir, 'GM-9'); // o plano só existe no principal
      const wt = worktree(dir, '.harness/worktrees/GM-9/T1', 'wt/GM-9-T1');
      integrada(wt, 'GM-9'); // o diário que o doctor lê, na raiz de onde ele roda
      const a = avisos(doctor(wt, comGit(gitFalso({ quebra: ['for-each-ref'] }))), 'aprendizado-sem-destino');
      assert.ok(a.some((x) => AVISO_PENDENCIA.test(x)), JSON.stringify(a));
    });

    test('doctor-git-travado: importar o doctor não encurta o prazo do módulo (o cartão e o Stop importam este arquivo; git lento, em processo)', async () => {
      const dir = comWorkspaces();
      emRaiz(dir);
      await import('../scripts/harness-doctor.mjs');
      const antes = process.env.PATH;
      process.env.PATH = `${gitFalso({ lento: ['worktree'] })}:${antes}`;
      try {
        esquecerWorktrees();
        assert.equal(acharWorktree(dir, 'GM-1', 'T1').estado, 'achada', 'o git responde em 2,5 s; o prazo padrão do módulo é 5 s');
      } finally {
        process.env.PATH = antes;
        esquecerWorktrees();
      }
    });

    test('doctor-git-travado: o prazo do git no processo do doctor é 2 s: um `worktree list` que responde em 2,5 s vira "não conferiu" (git lento, principal)', () => {
      const dir = comWorkspaces();
      emRaiz(dir);
      const it = item(doctor(dir, comGit(gitFalso({ lento: ['worktree'] }))), 'workspaces-na-worktree');
      assert.equal(it.found, false, JSON.stringify(it));
      assert.match(it.evidence, /worktrees do loop não conferidas: git worktree list falhou \(ETIMEDOUT\)/);
    });

    test('doctor-git-travado: com o `worktree list` parado e 12 entregas com diário o doctor pergunta a lista ao git 1 vez e dá 1 aviso com a causa (git travado, 12 entregas)', () => {
      const dir = comWorkspaces();
      emRaiz(dir);
      for (let i = 1; i <= 12; i += 1) { planoEm(dir, `GM-${i}`); integrada(dir, `GM-${i}`); }
      const reg = novoRegistro();
      const j = doctor(dir, comGit(gitFalso({ trava: ['worktree'], registro: reg })));
      const lista = lerRegistro(reg).filter((l) => l.startsWith('worktree '));
      assert.equal(lista.length, 1, `perguntas ao git: ${lista.join(' | ')}`);
      const avisoDaCausa = avisos(j, 'aprendizado-sem-destino').filter((x) => /leio os planos da raiz/.test(x));
      assert.equal(avisoDaCausa.length, 1, JSON.stringify(avisoDaCausa));
      assert.match(avisoDaCausa[0], /^aprendizado-sem-destino: aprendizados: git worktree list falhou \(ETIMEDOUT\): leio os planos da raiz$/);
      const pendencias = avisos(j, 'aprendizado-sem-destino').filter((x) => /todas as tasks integradas e pendência de aprendizado aberta/.test(x));
      assert.equal(pendencias.length, 12, 'os 12 planos foram lidos da raiz');
      assert.match(item(j, 'workspaces-na-worktree').evidence, /worktrees do loop não conferidas: git worktree list falhou \(ETIMEDOUT\)/);
    });

    test('doctor-git-travado: a lista do git ok e a leitura das refs falhando (for-each-ref com erro): o doctor pergunta 1 vez e dá 1 aviso, com 12 entregas como com 1 (contagem de chamadas)', () => {
      const medir = (n) => {
        const dir = comWorkspaces();
        emRaiz(dir);
        for (let i = 1; i <= n; i += 1) { planoEm(dir, `GM-${i}`); integrada(dir, `GM-${i}`); }
        const reg = novoRegistro();
        const j = doctor(dir, comGit(gitFalso({ quebra: ['for-each-ref'], registro: reg })));
        return { j, refs: lerRegistro(reg).filter((l) => l.includes('for-each-ref')).length, listas: lerRegistro(reg).filter((l) => l.startsWith('worktree ')).length };
      };
      const um = medir(1);
      const doze = medir(12);
      assert.ok(um.refs >= 1, 'a cena só vale se o git das refs foi perguntado');
      assert.equal(doze.refs, um.refs, 'as chamadas das refs não crescem com as entregas');
      assert.equal(doze.listas, 1);
      const causa = avisos(doze.j, 'aprendizado-sem-destino').filter((x) => /: leio da raiz$/.test(x));
      assert.equal(causa.length, 1, JSON.stringify(causa));
      assert.equal(avisos(doze.j, 'aprendizado-sem-destino').filter((x) => /todas as tasks integradas e pendência de aprendizado aberta/.test(x)).length, 12, 'os 12 planos foram lidos da raiz');
    });

    test('doctor-git-travado: cada rodada pergunta de novo ao git: a falha de uma não vale para a seguinte (duas rodadas, em processo)', async () => {
      const dir = comWorkspaces();
      emRaiz(dir);
      const { run } = await import('../scripts/harness-doctor.mjs');
      const antes = process.env.PATH;
      let falha;
      try {
        process.env.PATH = `${gitFalso({ quebra: ['worktree'] })}:${antes}`;
        esquecerWorktrees();
        falha = run(dir, {});
      } finally { process.env.PATH = antes; }
      assert.match(item(falha, 'workspaces-na-worktree').evidence, /worktrees do loop não conferidas: git worktree list falhou/);
      esquecerWorktrees();
      const sã = run(dir, {});
      assert.equal(item(sã, 'workspaces-na-worktree').found, false);
      assert.match(avisos(sã, 'workspaces-na-worktree')[0] ?? '', /^workspaces-na-worktree: GM-1\/T1: workspaces:/, 'o git respondeu na rodada seguinte');
    });

    test('doctor-de-dentro-da-worktree: no principal com o git falhando o aviso é o de sempre (posição principal, git com erro)', () => {
      const dir = comWorkspaces();
      emRaiz(dir);
      const it = item(doctor(dir, comGit(gitFalso({ quebra: ['worktree'] }))), 'workspaces-na-worktree');
      assert.equal(it.found, false, JSON.stringify(it));
      assert.match(it.evidence, /worktrees do loop não conferidas: git worktree list falhou/);
    });
  });
});

// ───────────────────────────────────────────────────────────────────────────── Stop

describe('stop: a pasta que existe e o git parado', () => {
  const PLANO = (task = 'T1') => ({ entrega: 'GM-10', tasks: [{ id: task, deps: [], arquivos: ['a.ts'] }] });
  let relogio = Date.parse('2026-11-03T10:00:00Z');
  const ev = (tipo, dados) => ({ ts: new Date((relogio += 1000)).toISOString(), autor: 'a', sessao: 's', agente: 'orquestrador', tipo, dados });
  const DONA = { sessao: 'S1', pid: null, inicio: null, config: 'a'.repeat(12) };
  /** Grava pelo gravador do diário (cadeia de hash válida) e confere com o leitor estrito: cena de silêncio ou de ausência com diário inválido passa por acidente. */
  const grava = (raiz, e, sessao = 's') => {
    const pasta = join(raiz, '.harness', 'entregas', 'GM-10');
    const r = diario.append(pasta, sessao, e);
    assert.equal(r.ok, true, JSON.stringify(r));
    const lido = diario.lerEstrito(pasta);
    assert.equal(lido.ok, true, JSON.stringify(lido));
  };

  /** Repo na branch `wt/GM-10-8` com plano e a task em voo, do executor orquestrador e desta sessão: a ação do núcleo é `continuar`. O diário é cadeia válida (conferida). */
  function emVoo(task = 'T1') {
    const raiz = repo('wt/GM-10-8', 'lce-stop-');
    arq(raiz, '.harness/entregas/GM-10/plano.json', JSON.stringify(PLANO(task)));
    const inicia = () => ev('task.iniciada', { task, papel: 'implementador', dono: DONA, executor: 'orquestrador', motivo: 'a guarda barrou' });
    grava(raiz, inicia());
    grava(raiz, ev('task.reaberta', { task, origem: 'retomada' }));
    grava(raiz, inicia());
    return raiz;
  }
  /** `projeto`: o CLAUDE_PROJECT_DIR (padrão: `raiz`); `tarefas`: o `background_tasks` da entrada. */
  const stop = (raiz, { cwd = raiz, path, projeto = raiz, tarefas = [] } = {}) => {
    const extra = {};
    if (path !== undefined) extra.PATH = path;
    const r = spawnSync(process.execPath, [STOP], { cwd, input: JSON.stringify({ session_id: 'S1', cwd, background_tasks: tarefas }), encoding: 'utf8', env: ambiente({ CLAUDE_PROJECT_DIR: projeto, ...extra }) });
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
    assert.match(bloqueia(stop(raiz)), /continua em \.harness\/worktrees\/GM-10\/T1;/, 'pelo comando real');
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

  test('stop-cita-a-pasta-que-existe: a pasta entra no texto com o caractere estranho trocado por ? e cortada em 200 (limite exato)', () => {
    const ate = (caminho) => saidaParaAcao({ tipo: 'continuar', task: 'T1', ponteiro: 'x' }, 'GM-10', { estado: 'achada', caminho }).reason;
    assert.match(ate('.harness/worktrees/a\nb$c'), /continua em \.harness\/worktrees\/a\?b\?c;/);
    const base = '.harness/worktrees/';
    const l199 = base + 'a'.repeat(199 - base.length);
    const l200 = base + 'a'.repeat(200 - base.length);
    const l201 = base + 'a'.repeat(201 - base.length);
    assert.ok(ate(l199).includes(`continua em ${l199};`), '199 caracteres sai inteiro');
    assert.ok(ate(l200).includes(`continua em ${l200};`), '200 caracteres sai inteiro');
    assert.ok(ate(l201).includes(`continua em ${l200};`), '201 caracteres perde o último');
    assert.ok(!ate(l201).includes(l201));
  });

  test('stop-cita-a-pasta-que-existe: de dentro da worktree da entrega o caminho sai relativo à raiz principal', () => {
    const raiz = emVoo();
    const wt = worktree(raiz, '.harness/worktrees/GM-10/T1', 'wt/GM-10-T1');
    const motivo = bloqueia(stop(raiz, { cwd: wt }));
    assert.match(motivo, /continua em \.harness\/worktrees\/GM-10\/T1;/);
  });

  /** O git de mentira registrou chamadas (0 chamadas seria prova vazia) e alguma delas foi `worktree list`? */
  const chamouWorktree = (f) => {
    assert.ok(lerRegistro(f).length > 0, 'o git de mentira não foi usado: a prova seria vazia');
    return lerRegistro(f).some((l) => l.startsWith('worktree '));
  };

  test('stop-git-falhou-na-pasta: o git que não lista worktrees (sai com erro) não muda o Stop: o block cita a pasta lida do registro e o git nem é perguntado', () => {
    const raiz = emVoo();
    worktree(raiz, '.harness/worktrees/GM-10/T1', 'wt/GM-10-T1');
    const reg = novoRegistro();
    const motivo = bloqueia(stop(raiz, { path: `${gitFalso({ quebra: ['worktree'], registro: reg })}:${process.env.PATH}` }));
    assert.match(motivo, /continua em \.harness\/worktrees\/GM-10\/T1;/);
    assert.equal(chamouWorktree(reg), false, lerRegistro(reg).join(' | '));
  });

  test('stop-git-falhou-na-pasta: o git que não lista worktrees (parado) também não prende o Stop: o block cita a pasta e `worktree list` não roda', () => {
    const raiz = emVoo();
    worktree(raiz, '.harness/worktrees/GM-10/T1', 'wt/GM-10-T1');
    const reg = novoRegistro();
    const motivo = bloqueia(stop(raiz, { path: `${gitFalso({ trava: ['worktree'], registro: reg })}:${process.env.PATH}` }));
    assert.match(motivo, /continua em \.harness\/worktrees\/GM-10\/T1;/, 'a pasta nova, que só o registro diz (sem perguntar ao git)');
    assert.equal(chamouWorktree(reg), false, lerRegistro(reg).join(' | '));
  });

  test('stop-git-falhou-na-pasta: registro ilegível (sem o arquivo gitdir) ⇒ o ponteiro do núcleo, com block (leitura que falha)', () => {
    const raiz = emVoo();
    worktree(raiz, '.harness/worktrees/GM-10/T1', 'wt/GM-10-T1');
    const reg = join(raiz, '.git', 'worktrees');
    for (const n of readdirSync(reg)) renameSync(join(reg, n, 'gitdir'), join(reg, n, 'gitdir.fora'));
    assert.match(bloqueia(stop(raiz)), /continua em \.harness\/worktrees\/GM-10\/T1;/, 'sem ler o registro vale o ponteiro do núcleo, que é a pasta nova');
    assert.deepEqual(ondeEstaATask(raiz, 'GM-10', 'T1'), { estado: 'ausente' });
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

  test('stop-git-parado-diz-a-causa: gitdir relativo no .git do checkout, processo fora dele ⇒ o aviso sai com a causa', () => {
    const raiz = emVoo();
    const wt = worktree(raiz, '.harness/worktrees/GM-10/T1', 'wt/GM-10-T1');
    arq(wt, '.harness/entregas/GM-10/plano.json', JSON.stringify(PLANO()));
    const apontado = /^gitdir:\s*(.+)$/m.exec(readFileSync(join(wt, '.git'), 'utf8'))[1];
    writeFileSync(join(wt, '.git'), `gitdir: ${relative(wt, apontado)}\n`);
    assert.ok(!/^gitdir:\s*\//.test(readFileSync(join(wt, '.git'), 'utf8')), 'a cena só vale com o ponteiro relativo');
    const fora = tmp('lce-cwd-parado-'); // o relativo se resolve a partir do checkout, nunca da pasta do processo
    const bin = gitFalso({ quebra: ['symbolic-ref', 'rev-parse', 'worktree'] });
    const msg = soAvisa(stop(wt, { cwd: fora, projeto: wt, path: `${bin}:${process.env.PATH}` }));
    assert.match(msg, /^Loop da entrega GM-10: o git saiu com 128/);
  });

  test('stop-git-parado-diz-a-causa: .git do checkout que é arquivo sem ponteiro gitdir (ilegível) segue em silêncio', () => {
    const raiz = emVoo();
    const wt = worktree(raiz, '.harness/worktrees/GM-10/T1', 'wt/GM-10-T1');
    arq(wt, '.harness/entregas/GM-10/plano.json', JSON.stringify(PLANO()));
    writeFileSync(join(wt, '.git'), 'lixo sem ponteiro\n');
    const r = stop(wt, { projeto: wt, path: `${gitFalso({ quebra: ['symbolic-ref', 'rev-parse', 'worktree'] })}:${process.env.PATH}` });
    assert.equal(r.rc, 0, r.err);
    assert.equal(r.out, '');
  });

  test('stop-git-parado-diz-a-causa: limite do reftable: com o git parado o Stop sai mudo (o HEAD traz refs/heads/.invalid), e com o git bom ele age', () => {
    const raiz = tmp('lce-reftable-stop-');
    git(raiz, 'init', '-q', '-b', 'main', '--ref-format=reftable');
    git(raiz, 'commit', '-q', '--allow-empty', '-m', 'chore: base');
    git(raiz, 'checkout', '-q', '-b', 'wt/GM-10-8');
    assert.match(readFileSync(join(raiz, '.git', 'HEAD'), 'utf8'), /refs\/heads\/\.invalid/, 'a cena só vale se o HEAD é o do reftable');
    arq(raiz, '.harness/entregas/GM-10/plano.json', JSON.stringify(PLANO()));
    const r = stop(raiz, { path: `${gitFalso({ quebra: ['symbolic-ref', 'rev-parse', 'worktree'] })}:${process.env.PATH}` });
    assert.equal(r.rc, 0, r.err);
    assert.equal(r.out, '', 'o limite: mudo');
    assert.match(bloqueia(stop(raiz)), /despache T1 \(implementador\)/, 'com o git bom o loop é achado pela branch');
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

  describe('stop-git-parado-diz-a-causa: depois da 1ª chamada que falha nenhum git roda de novo (o registro das chamadas tem só o `symbolic-ref`)', () => {
    const SO_O_PRIMEIRO = ['symbolic-ref --short HEAD'];
    const semDiario = () => { const r = repo('wt/GM-10-8', 'lce-sd-'); arq(r, '.harness/entregas/GM-10/plano.json', JSON.stringify(PLANO())); return r; };
    const umEvento = () => { const r = semDiario(); grava(r, ev('task.iniciada', { task: 'T1', papel: 'implementador' })); return r; };
    for (const [nome, monta] of [['diário em cadeia válida (a task em voo)', emVoo], ['sem diário', semDiario], ['1 evento', umEvento]]) {
      test(`git que sai com erro, ${nome}`, () => {
        const raiz = monta();
        const reg = novoRegistro();
        const msg = soAvisa(stop(raiz, { path: `${gitFalso({ quebra: ['symbolic-ref'], registro: reg })}:${process.env.PATH}` }));
        assert.match(msg, /^Loop da entrega GM-10: o git saiu com 128: boom/);
        assert.deepEqual(lerRegistro(reg), SO_O_PRIMEIRO);
      });
    }
    test('git travado no `symbolic-ref` (prazo estourado), diário em cadeia válida', () => {
      const raiz = emVoo();
      const reg = novoRegistro();
      const msg = soAvisa(stop(raiz, { path: `${gitFalso({ trava: ['symbolic-ref'], registro: reg })}:${process.env.PATH}` }));
      assert.match(msg, /o git não respondeu em 2 s/);
      assert.deepEqual(lerRegistro(reg), SO_O_PRIMEIRO);
    });
  });

  // As chamadas de git do Stop da 2.9.0 (o código do commit 33e5c061, sem a T7), medidas com este mesmo git de mentira e o diário em cadeia válida (com cadeia inválida a regra de
  // entrega publicada sai antes do ledger e some 1 `show`), sem a pergunta repetida: o `rev-parse --git-common-dir` sai 1 vez por processo, e não 4 (T13). Nada a mais se pergunta ao git.
  const FOREACH = '--no-replace-objects for-each-ref --format=%(refname) %(objectname) refs/remotes/origin/HEAD';
  const SHOW = 'show refs/remotes/origin/HEAD:harness.config.json';
  const COMUM = 'rev-parse --git-common-dir';
  const CHAMADAS_CONTINUAR = ['symbolic-ref --short HEAD', FOREACH, SHOW, COMUM, SHOW, FOREACH, FOREACH];
  const CHAMADAS_DESPACHAR = ['symbolic-ref --short HEAD', FOREACH, SHOW, COMUM, SHOW, FOREACH, FOREACH];

  test('stop-chamadas-de-git: `continuar` faz as chamadas de git da 2.9.0 sem repetir o rev-parse, com a worktree achada ou não', () => {
    const achada = emVoo();
    worktree(achada, '.harness/worktrees/T1', 'wt/GM-10-T1');
    const ausente = emVoo();
    for (const raiz of [achada, ausente]) {
      const reg = novoRegistro();
      bloqueia(stop(raiz, { path: `${gitFalso({ registro: reg })}:${process.env.PATH}` }));
      // a worktree à mão faz o `git worktree add` antes do registro: o registro só tem o que o Stop pediu
      assert.deepEqual(lerRegistro(reg), CHAMADAS_CONTINUAR);
    }
  });

  test('stop-chamadas-de-git: `despachar` faz as chamadas de git da 2.9.0 sem repetir o rev-parse', () => {
    const raiz = repo('wt/GM-10-8', 'lce-desp-');
    arq(raiz, '.harness/entregas/GM-10/plano.json', JSON.stringify(PLANO()));
    const reg = novoRegistro();
    assert.match(bloqueia(stop(raiz, { path: `${gitFalso({ registro: reg })}:${process.env.PATH}` })), /despache T1 \(implementador\)/);
    assert.deepEqual(lerRegistro(reg), CHAMADAS_DESPACHAR);
  });

  // `ondeEstaATask` (por arquivo) e `acharWorktree` (da T2, pelo `git worktree list`) escolhem a mesma pasta nas mesmas cenas.
  describe('stop: a pasta lida do registro é a que o `acharWorktree` acha', () => {
    const NOVO = '.harness/worktrees/GM-10/T1';
    const ANTIGO = '.harness/worktrees/T1';
    const base = () => repo('main', 'lce-cmp-');
    /** `worktree.useRelativePaths` (git 2.48+): o ponteiro `gitdir` do registro nasce relativo à pasta do registro. */
    const relativos = (d) => git(d, 'config', 'worktree.useRelativePaths', 'true');
    const rebaseParado = (dir) => {
      arq(dir, 'f', 'a\n'); git(dir, 'add', 'f'); git(dir, 'commit', '-q', '-m', 'a');
      const wt = worktree(dir, ANTIGO, 'wt/GM-99-T1');
      arq(wt, 'f', 'b\n'); git(wt, 'commit', '-q', '-am', 'b');
      arq(dir, 'f', 'c\n'); git(dir, 'commit', '-q', '-am', 'c');
      assert.throws(() => git(wt, 'rebase', 'main'));
    };
    const CENAS = [
      ['nova, qualquer branch', (d) => { worktree(d, NOVO, 'wt/GM-10-T1'); }, NOVO],
      ['nova em branch de outra entrega', (d) => { worktree(d, NOVO, 'wt/GM-99-T1'); }, NOVO],
      ['antiga na branch da entrega', (d) => { worktree(d, ANTIGO, 'wt/GM-10-T1'); }, ANTIGO],
      ['antiga em branch que não é wt/', (d) => { worktree(d, ANTIGO, 'feat/GM-99-T1'); }, ANTIGO],
      ['antiga em branch de task com outro nome', (d) => { worktree(d, ANTIGO, 'wt/GM-99-T2'); }, ANTIGO],
      ['antiga em branch de outra entrega', (d) => { worktree(d, ANTIGO, 'wt/GM-99-T1'); }, null],
      ['as duas', (d) => { worktree(d, ANTIGO, 'wt/GM-10-T1'); worktree(d, NOVO, 'wt/GM-10-T1b'); }, NOVO],
      ['as duas, a nova apagada', (d) => { worktree(d, ANTIGO, 'wt/GM-10-T1'); const n = worktree(d, NOVO, 'wt/GM-10-T1b'); renameSync(n, `${n}.fora`); }, ANTIGO],
      ['as duas, a antiga em branch de outra entrega', (d) => { worktree(d, ANTIGO, 'wt/GM-99-T1'); worktree(d, NOVO, 'wt/GM-10-T1'); }, NOVO],
      ['HEAD solto na antiga', (d) => { git(worktree(d, ANTIGO, 'wt/GM-99-T1'), 'checkout', '-q', '--detach'); }, ANTIGO],
      ['HEAD solto na nova', (d) => { git(worktree(d, NOVO, 'wt/GM-10-T1'), 'checkout', '-q', '--detach'); }, NOVO],
      ['rebase parado na antiga (branch de outra entrega)', rebaseParado, ANTIGO],
      ['pasta apagada', (d) => { const n = worktree(d, NOVO, 'wt/GM-10-T1'); renameSync(n, `${n}.fora`); }, null],
      ['pasta sem registro', (d) => { mkdirSync(join(d, NOVO), { recursive: true }); }, null],
      ['registro com o nome trocado', (d) => { worktree(d, NOVO, 'wt/GM-10-T1'); const r = join(d, '.git', 'worktrees'); for (const n of readdirSync(r)) renameSync(join(r, n), join(r, `trocado-${n}`)); }, NOVO],
      ['o registro com o nome da task é de outra pasta', (d) => { worktree(d, join(tmp('lce-cmp-fora-'), 'T1'), 'feat/outra'); worktree(d, NOVO, 'wt/GM-10-T1'); }, NOVO],
      ['um registro sem gitdir não esconde o da task', (d) => { worktree(d, NOVO, 'wt/GM-10-T1'); worktree(d, '.harness/worktrees/GM-10/T2', 'wt/GM-10-T2'); const r = join(d, '.git', 'worktrees'); renameSync(join(r, 'T2', 'gitdir'), join(r, 'T2', 'gitdir.fora')); }, NOVO],
      ['o .git da worktree apagado', (d) => { const n = worktree(d, NOVO, 'wt/GM-10-T1'); renameSync(join(n, '.git'), join(n, '.git.fora')); }, null],
      ['só a worktree de outra task', (d) => { worktree(d, '.harness/worktrees/GM-10/T10', 'wt/GM-10-T10'); }, null],
      ['nenhuma worktree', () => {}, null],
      ['gitdir relativo na nova', (d) => { relativos(d); worktree(d, NOVO, 'wt/GM-10-T1'); }, NOVO],
      ['gitdir relativo na antiga', (d) => { relativos(d); worktree(d, ANTIGO, 'wt/GM-10-T1'); }, ANTIGO],
      ['gitdir relativo, as duas', (d) => { relativos(d); worktree(d, ANTIGO, 'wt/GM-10-T1'); worktree(d, NOVO, 'wt/GM-10-T1b'); }, NOVO],
      ['gitdir relativo, HEAD solto na antiga', (d) => { relativos(d); git(worktree(d, ANTIGO, 'wt/GM-99-T1'), 'checkout', '-q', '--detach'); }, ANTIGO],
      ['gitdir relativo, HEAD solto na nova e a antiga de outra entrega', (d) => { relativos(d); git(worktree(d, NOVO, 'wt/GM-10-T1'), 'checkout', '-q', '--detach'); worktree(d, ANTIGO, 'wt/GM-99-T1'); }, NOVO],
      ['gitdir relativo, antiga em branch de outra entrega', (d) => { relativos(d); worktree(d, ANTIGO, 'wt/GM-99-T1'); }, null],
      ['gitdir relativo, nova apagada', (d) => { relativos(d); const n = worktree(d, NOVO, 'wt/GM-10-T1'); renameSync(n, `${n}.fora`); }, null],
      ['registro da antiga sem o arquivo HEAD', (d) => { worktree(d, ANTIGO, 'wt/GM-10-T1'); const r = join(d, '.git', 'worktrees'); for (const n of readdirSync(r)) renameSync(join(r, n, 'HEAD'), join(r, n, 'HEAD.fora')); }, ANTIGO],
    ];
    for (const [nome, monta, esperado] of CENAS) {
      test(`stop-pasta-igual-ao-acharWorktree: ${nome}`, () => {
        const dir = base();
        monta(dir);
        esquecerWorktrees(dir);
        const t2 = acharWorktree(dir, 'GM-10', 'T1');
        const onde = ondeEstaATask(dir, 'GM-10', 'T1');
        assert.equal(t2.estado, esperado === null ? 'ausente' : 'achada', `a T2 diz ${JSON.stringify(t2)}`);
        assert.equal(onde.estado, t2.estado);
        assert.equal(onde.estado === 'achada' ? onde.caminho : null, esperado);
        if (t2.estado === 'achada') assert.equal(relative(realpathSync(dir), realpathSync(t2.caminho)), onde.caminho);
      });
    }

    test('stop-pasta-igual-ao-acharWorktree: a cena "gitdir relativo" tem de fato o ponteiro relativo no registro, e o do git de sempre é absoluto', () => {
      const lido = (d) => readFileSync(join(d, '.git', 'worktrees', readdirSync(join(d, '.git', 'worktrees'))[0], 'gitdir'), 'utf8').trim();
      const rel = base();
      relativos(rel);
      worktree(rel, NOVO, 'wt/GM-10-T1');
      assert.ok(!lido(rel).startsWith('/'), lido(rel));
      const abs = base();
      worktree(abs, NOVO, 'wt/GM-10-T1');
      assert.ok(lido(abs).startsWith('/'), lido(abs));
    });

    test('stop-pasta-igual-ao-acharWorktree: repositório reftable, antiga de OUTRA entrega ⇒ ausente nas duas (o HEAD do registro traz `.invalid`)', () => {
      const dir = tmp('lce-reftable-');
      git(dir, 'init', '-q', '-b', 'main', '--ref-format=reftable');
      git(dir, 'commit', '-q', '--allow-empty', '-m', 'chore: base');
      worktree(dir, ANTIGO, 'wt/GM-99-T1');
      const reg = join(dir, '.git', 'worktrees');
      assert.match(readFileSync(join(reg, readdirSync(reg)[0], 'HEAD'), 'utf8'), /\.invalid/, 'a cena só vale se o HEAD do registro é o do reftable');
      esquecerWorktrees(dir);
      assert.equal(acharWorktree(dir, 'GM-10', 'T1').estado, 'ausente');
      assert.equal(ondeEstaATask(dir, 'GM-10', 'T1').estado, 'ausente');
    });

    test('stop-pasta-igual-ao-acharWorktree: limite declarado: reftable com a antiga da PRÓPRIA entrega o Stop dá ausente e o módulo acha; com a nova registrada os dois acham', () => {
      const dir = tmp('lce-reftable2-');
      git(dir, 'init', '-q', '-b', 'main', '--ref-format=reftable');
      git(dir, 'commit', '-q', '--allow-empty', '-m', 'chore: base');
      worktree(dir, ANTIGO, 'wt/GM-10-T1');
      esquecerWorktrees(dir);
      assert.equal(acharWorktree(dir, 'GM-10', 'T1').estado, 'achada');
      assert.equal(ondeEstaATask(dir, 'GM-10', 'T1').estado, 'ausente');
      worktree(dir, NOVO, 'wt/GM-10-T1b');
      esquecerWorktrees(dir);
      assert.equal(ondeEstaATask(dir, 'GM-10', 'T1').caminho, NOVO);
      assert.equal(relative(realpathSync(dir), realpathSync(acharWorktree(dir, 'GM-10', 'T1').caminho)), NOVO);
    });
  });

  const NOVA = '.harness/worktrees/GM-10/T1';
  const ANTIGA = '.harness/worktrees/T1'; // o ponteiro do núcleo é a nova: à antiga só o registro do git leva
  /** Repo com a task em voo e a worktree da T1 em `pasta`; `onde` é o checkout em que o Stop roda (a própria worktree ou um secundário comum), com plano e diário copiados. */
  function deDentro(onde, pasta = NOVA) {
    const raiz = emVoo();
    const wt = worktree(raiz, pasta, 'wt/GM-10-T1');
    const dentro = onde === 'worktree' ? wt : worktree(raiz, join(tmp('lce sec3 com espaço-'), 'checkout'), 'wt/GM-10-9');
    arq(dentro, '.harness/entregas/GM-10/plano.json', JSON.stringify(PLANO()));
    arq(dentro, '.harness/entregas/GM-10/events.s.jsonl', execFileSync('cat', [join(raiz, '.harness/entregas/GM-10/events.s.jsonl')], { encoding: 'utf8' }));
    return dentro;
  }

  test('stop-pasta-igual-ao-acharWorktree: raiz com espaço no nome, e a mesma raiz por um link simbólico, citam a mesma pasta relativa', () => {
    const dir = repo('main', 'lce cmp com espaço-');
    worktree(dir, '.harness/worktrees/GM-10/T1', 'wt/GM-10-T1');
    const elo = join(tmp('lce-elo-'), 'raiz');
    symlinkSync(dir, elo);
    for (const raiz of [dir, elo]) assert.deepEqual(ondeEstaATask(raiz, 'GM-10', 'T1'), { estado: 'achada', caminho: '.harness/worktrees/GM-10/T1' }, raiz);
  });

  test('stop-pasta-igual-ao-acharWorktree: o módulo recebe a raiz PRINCIPAL: de uma raiz cujo .git é arquivo (checkout secundário) a resposta é ausente (.git arquivo)', () => {
    const raiz = emVoo();
    const wt = worktree(raiz, '.harness/worktrees/GM-10/T1', 'wt/GM-10-T1');
    assert.equal(ondeEstaATask(raiz, 'GM-10', 'T1').estado, 'achada');
    assert.deepEqual(ondeEstaATask(wt, 'GM-10', 'T1'), { estado: 'ausente' });
    assert.deepEqual(ondeEstaATask(tmp('lce-semgit-'), 'GM-10', 'T1'), { estado: 'ausente' }, '.git ausente');
  });

  test('stop-de-dentro-da-worktree: o .git do checkout com o gitdir relativo também leva à pasta da task (posição secundário, caminho relativo)', () => {
    for (const pasta of [NOVA, ANTIGA]) {
      const dentro = deDentro('secundário', pasta);
      const apontado = /^gitdir:\s*(.+)$/m.exec(readFileSync(join(dentro, '.git'), 'utf8'))[1];
      writeFileSync(join(dentro, '.git'), `gitdir: ${relative(dentro, apontado)}\n`);
      // o processo roda numa pasta que não é o checkout: o caminho relativo do `.git` se resolve a partir do checkout, nunca da pasta do processo
      const fora = tmp('lce-cwd-');
      assert.ok(bloqueia(stop(dentro, { cwd: fora, projeto: dentro })).includes(`continua em ${pasta};`), pasta);
    }
  });

  for (const onde of ['worktree', 'secundário']) {
    test(`stop-de-dentro-da-worktree: rodado de dentro do checkout (${onde}) a pasta citada é a da task, relativa à raiz principal, com o git bom e com o git quebrado`, () => {
      for (const pasta of [NOVA, ANTIGA]) {
        const dentro = deDentro(onde, pasta);
        assert.ok(bloqueia(stop(dentro, { cwd: dentro, projeto: dentro })).includes(`continua em ${pasta};`), `git bom, ${pasta}`);
        const quebrado = deDentro(onde, pasta);
        const reg = novoRegistro();
        assert.ok(bloqueia(stop(quebrado, { cwd: quebrado, projeto: quebrado, path: `${gitFalso({ quebra: ['worktree', 'rev-parse'], registro: reg })}:${process.env.PATH}` })).includes(`continua em ${pasta};`), `git quebrado, ${pasta}`);
        assert.equal(chamouWorktree(reg), false);
      }
    });
  }

  describe('git parado com o silêncio da 2.9.0 (PAUSAR, subagente vivo, entrega publicada)', () => {
    const parado = () => `${gitFalso({ quebra: ['symbolic-ref', 'rev-parse', 'worktree'] })}:${process.env.PATH}`;
    const mudo = (r) => { assert.equal(r.rc, 0, r.err); assert.equal(r.out, ''); };

    test('com loop ativo e sem esses sinais o aviso sai (linha de base das 3 cenas abaixo)', () => {
      assert.match(soAvisa(stop(emVoo(), { path: parado() })), /^Loop da entrega GM-10: o git saiu com 128/);
    });

    test('.harness/PAUSAR ⇒ silêncio', () => {
      const raiz = emVoo();
      arq(raiz, '.harness/PAUSAR', '');
      mudo(stop(raiz, { path: parado() }));
    });

    test('subagente vivo ⇒ silêncio', () => {
      mudo(stop(emVoo(), { path: parado(), tarefas: [{ type: 'subagent', status: 'running' }] }));
    });

    const encerrada = (entrega = 'GM-10') => ev('entrega.encerrada', { entrega, pr: 7, via: 'head', mergeado_em: '2026-11-03T08:00:00.000Z' });
    /** Entrega com loop ativo e plano, e o diário que `monta` grava (cadeia válida, conferida em `grava`). */
    const comDiario = (monta) => {
      const raiz = repo('wt/GM-10-8', 'lce-pub-');
      arq(raiz, '.harness/entregas/GM-10/plano.json', JSON.stringify(PLANO()));
      mkdirSync(join(raiz, '.harness', 'entregas', 'GM-10', 'sombra'), { recursive: true }); // a pasta da entrega traz subpasta (a da Sombra): só `events.*.jsonl` precisa ser arquivo regular
      monta(raiz);
      return raiz;
    };

    test('entrega publicada ⇒ silêncio', () => {
      const raiz = comDiario((r) => grava(r, encerrada(), 'pub'));
      mudo(stop(raiz)); // a cena é de entrega publicada de verdade: com o git bom o Stop também cala
      mudo(stop(raiz, { path: parado() }));
    });

    test('entrega publicada: o que o diário não prova sem o git avisa a causa (encerrada de outra entrega, reaberta depois)', () => {
      const outra = comDiario((r) => grava(r, encerrada('GM-99'), 'pub'));
      assert.match(soAvisa(stop(outra, { path: parado() })), /^Loop da entrega GM-10: o git saiu com 128/);
      const reaberta = comDiario((r) => { grava(r, encerrada(), 'pub'); grava(r, ev('entrega.reaberta', { entrega: 'GM-10', em: '2026-11-03T09:00:00.000Z' }), 'pub'); });
      assert.match(soAvisa(stop(reaberta, { path: parado() })), /^Loop da entrega GM-10: o git saiu com 128/);
    });

    test('entrega publicada: diário que não é cadeia válida, ou arquivo de evento que não é regular, não cala o aviso', () => {
      const torto = comDiario((r) => grava(r, encerrada(), 'pub'));
      const arquivoTorto = join(torto, '.harness', 'entregas', 'GM-10', 'events.pub.jsonl');
      writeFileSync(arquivoTorto, readFileSync(arquivoTorto, 'utf8').replace('"hash_anterior":null', '"hash_anterior":"x"'));
      assert.equal(diario.lerEstrito(join(torto, '.harness', 'entregas', 'GM-10')).ok, false, 'a cena só vale com a cadeia quebrada');
      assert.match(soAvisa(stop(torto, { path: parado() })), /^Loop da entrega GM-10: o git saiu com 128/);
      const elo = comDiario((r) => grava(r, encerrada(), 'pub'));
      const pasta = join(elo, '.harness', 'entregas', 'GM-10');
      const fora = join(tmp('lce-fora-'), 'events.pub.jsonl');
      renameSync(join(pasta, 'events.pub.jsonl'), fora);
      symlinkSync(fora, join(pasta, 'events.pub.jsonl')); // o alvo é uma cadeia válida com o encerramento: só a regra do arquivo regular o mantém fora
      assert.equal(diario.lerEstrito(pasta).ok, true, 'a cadeia lida pelo elo é válida');
      assert.match(soAvisa(stop(elo, { path: parado() })), /^Loop da entrega GM-10: o git saiu com 128/);
    });

    for (const sem of ['diario.js', 'trilha.js']) {
      test(`entrega publicada: com dist/${sem} que não carrega o Stop não sabe que a entrega encerrou e avisa a causa (módulo que não carrega)`, () => {
        const raiz = comDiario((r) => grava(r, encerrada(), 'pub'));
        const copia = tmp('lce-semdist-');
        cpSync(GATES, copia, { recursive: true, filter: (s) => !/^(node_modules|test|\.tmp-gabarito)(\/|$)/.test(relative(GATES, s)) });
        writeFileSync(join(copia, 'dist', sem), 'export const = ;\n'); // a cópia, nunca o dist do produto
        const r = spawnSync(process.execPath, [join(copia, 'scripts', 'stop-loop.mjs')], { cwd: raiz, input: JSON.stringify({ session_id: 'S1', cwd: raiz, background_tasks: [] }), encoding: 'utf8', env: ambiente({ CLAUDE_PROJECT_DIR: raiz, PATH: parado() }) });
        assert.equal(r.status, 0, r.stderr);
        assert.match(JSON.parse(r.stdout).systemMessage, /^Loop da entrega GM-10: o git saiu com 128/);
        assert.equal(r.stdout.includes('"block"'), false);
      });
    }
  });
});
