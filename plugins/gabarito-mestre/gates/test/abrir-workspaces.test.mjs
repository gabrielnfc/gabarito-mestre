// GM-23 T11 (REQ-WKT-1, S7 opção a): `abrir` só AVISA quando o pacote do workspace resolve fora da worktree; o doctor ganha
// `workspaces-na-worktree`. Nada é escrito, linkado nem instalado na worktree (M18).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, symlinkSync, existsSync, realpathSync, readdirSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { ambiente, g } from './_loop-cli-helpers.mjs';
import { repoComGit, SCRIPT as DOCTOR } from './_doctor-helpers.mjs';
import { workspacesForaDaWorktree } from '../scripts/harness-doctor.mjs';

/**
 * GM-27 T5 (REQ-SEG-2): `abrir` avisa quando falta a ref de origem. Estes testes provam o aviso de workspace e a ausência de aviso, então o ambiente nasce com a ref
 * (apontando para o commit base, que tem o `harness.config.json`), e o aviso novo não entra na conta; o aviso da ref tem teste próprio em `loop-refs.test.mjs`.
 */
const comOrigem = (amb) => {
  g(amb.dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  g(amb.dir, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  return amb;
};

const pacote = (dir, workspaces) => {
  mkdirSync(join(dir, 'packages', 'contracts'), { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'raiz', private: true, workspaces }));
  writeFileSync(join(dir, 'packages', 'contracts', 'package.json'), JSON.stringify({ name: '@escopo/contracts', version: '1.0.0' }));
  g(dir, 'add', '-A');
  g(dir, 'commit', '-q', '-m', 'chore: workspaces');
};
/** Repo com workspaces e `node_modules` (fora do git) ligando ao pacote do principal: é o que a worktree enxerga subindo as pastas. */
function comWorkspaces(dir, workspaces = ['packages/*']) {
  pacote(dir, workspaces);
  mkdirSync(join(dir, 'node_modules', '@escopo'), { recursive: true });
  symlinkSync(join('..', '..', 'packages', 'contracts'), join(dir, 'node_modules', '@escopo', 'contracts'));
  appendFileSync(join(dir, '.git', 'info', 'exclude'), 'node_modules/\n');
}

describe('REQ-WKT-1: abrir avisa pacote de workspace que resolve fora da worktree', () => {
  test('abrir-avisa-workspace-fora: aviso com o nome do pacote e o caminho; a worktree segue sem node_modules', () => {
    const amb = comOrigem(ambiente());
    comWorkspaces(amb.dir);
    const r = amb.cli(['abrir', 'T1']);
    assert.equal(r.rc, 0, r.out + r.err);
    assert.equal(r.j.ok, true);
    const fora = realpathSync(join(amb.dir, 'packages', 'contracts'));
    assert.deepEqual(r.j.aviso, [`workspaces: @escopo/contracts resolve fora da worktree (${fora})`]);
    assert.equal(existsSync(join(amb.wt('T1'), 'node_modules')), false, 'S7 (a): nada é linkado nem instalado (M18)');
    assert.deepEqual(readdirSync(join(amb.wt('T1'), 'packages', 'contracts')), ['package.json']);
  });

  test('abrir-avisa-workspace-fora: `workspaces` em forma de objeto ({packages}) também avisa; pacote que não resolve em lugar nenhum não avisa', () => {
    const amb = comOrigem(ambiente());
    comWorkspaces(amb.dir, { packages: ['packages/contracts'] });
    assert.equal(amb.cli(['abrir', 'T1']).j.aviso?.length, 1);
    const sem = comOrigem(ambiente());
    pacote(sem.dir, ['packages/*']); // sem node_modules: não resolve, não é "fora"
    const r = sem.cli(['abrir', 'T1']);
    assert.equal(r.rc, 0, r.out + r.err);
    assert.equal(Object.hasOwn(r.j, 'aviso'), false);
  });

  test('a checagem nunca lança: package.json ilegível ou workspaces torto ⇒ lista vazia', () => {
    const amb = comOrigem(ambiente());
    writeFileSync(join(amb.dir, 'package.json'), '{ não é json');
    assert.deepEqual(workspacesForaDaWorktree(amb.dir), []);
    writeFileSync(join(amb.dir, 'package.json'), JSON.stringify({ workspaces: 7 }));
    assert.deepEqual(workspacesForaDaWorktree(amb.dir), []);
  });

  test('abrir-sem-workspaces-igual (regressão): repo sem workspaces não ganha a chave aviso', () => {
    const amb = comOrigem(ambiente());
    const r = amb.cli(['abrir', 'T1']);
    assert.equal(r.rc, 0, r.out + r.err);
    assert.deepEqual(Object.keys(r.j).sort(), ['banco', 'base', 'bloqueia', 'branch', 'env', 'ok', 'proxima', 'relatorio', 'resultado', 'sha', 'task', 'tmpdir', 'worktree']);
  });
});

/** O contorno `npm install` na worktree: node_modules versionado no commit base, então a worktree tem o próprio e o pacote resolve DENTRO dela. */
function comNodeModulesNaWorktree(dir) {
  pacote(dir, ['packages/*']);
  mkdirSync(join(dir, 'node_modules', '@escopo'), { recursive: true });
  symlinkSync(join('..', '..', 'packages', 'contracts'), join(dir, 'node_modules', '@escopo', 'contracts'));
  g(dir, 'add', '-f', 'node_modules');
  g(dir, 'commit', '-q', '-m', 'chore: node_modules versionado (simula npm install na worktree)');
}

describe('REQ-WKT-1: o outro lado do critério "fora" (resolve DENTRO da worktree não avisa)', () => {
  test('worktree com node_modules próprio: abrir sem aviso e item do doctor sem achado', () => {
    const amb = comOrigem(ambiente());
    comNodeModulesNaWorktree(amb.dir);
    const r = amb.cli(['abrir', 'T1']);
    assert.equal(r.rc, 0, r.out + r.err);
    assert.equal(Object.hasOwn(r.j, 'aviso'), false, JSON.stringify(r.j.aviso));
    assert.ok(existsSync(join(amb.wt('T1'), 'node_modules', '@escopo', 'contracts')), 'a worktree tem o node_modules próprio');
    assert.deepEqual(workspacesForaDaWorktree(amb.wt('T1')), []);
    const j = JSON.parse(spawnSync(process.execPath, [DOCTOR, '--json'], { cwd: amb.dir, encoding: 'utf8' }).stdout);
    assert.equal(j.resultados.find((x) => x.id === 'workspaces-na-worktree').found, true);
    assert.ok(!j.avisos.some((x) => x.startsWith('workspaces-na-worktree')));
  });

  test('realpath: worktree acessada por um caminho com symlink, resolvendo dentro dela ⇒ sem aviso', () => {
    const amb = comOrigem(ambiente());
    comNodeModulesNaWorktree(amb.dir);
    assert.equal(amb.cli(['abrir', 'T1']).rc, 0);
    const atalho = join(amb.dir, 'atalho-wt');
    symlinkSync(amb.wt('T1'), atalho);
    assert.notEqual(realpathSync(atalho), atalho, 'o atalho é de fato um symlink');
    assert.deepEqual(workspacesForaDaWorktree(atalho), [], 'sem realpath, o caminho real do pacote pareceria "fora" do atalho');
  });
});

describe('REQ-WKT-1: doctor, item workspaces-na-worktree', () => {
  const rodar = (dir) => JSON.parse(spawnSync(process.execPath, [DOCTOR, '--json'], { cwd: dir, encoding: 'utf8' }).stdout);
  const doItem = (j) => j.resultados.find((r) => r.id === 'workspaces-na-worktree');

  test('doctor-workspaces-na-worktree: worktree com pacote resolvendo fora ⇒ aviso que nomeia a worktree e o pacote', () => {
    const amb = comOrigem(ambiente());
    comWorkspaces(amb.dir);
    assert.equal(amb.cli(['abrir', 'T1']).rc, 0);
    const j = rodar(amb.dir);
    assert.equal(doItem(j).found, false, JSON.stringify(doItem(j)));
    const a = j.avisos.find((x) => x.startsWith('workspaces-na-worktree'));
    assert.ok(a?.includes('T1: workspaces: @escopo/contracts resolve fora da worktree'), JSON.stringify(j.avisos));
  });

  test('doctor-workspaces-na-worktree: sem workspaces ou sem worktree ⇒ item presente, found true, sem aviso', () => {
    const j = rodar(repoComGit({ 'AGENTS.md': '# a\n' }));
    assert.equal(doItem(j).found, true);
    assert.ok(!j.avisos.some((x) => x.startsWith('workspaces-na-worktree')));
    const amb = comOrigem(ambiente());
    comWorkspaces(amb.dir); // workspaces mas nenhuma worktree aberta
    assert.equal(doItem(rodar(amb.dir)).found, true);
  });
});
