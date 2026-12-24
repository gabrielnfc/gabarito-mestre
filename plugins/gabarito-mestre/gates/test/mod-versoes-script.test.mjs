// GM-32 T46 r1 (MAJOR 2): o script REAL da ponte de versões do mod contra um installed_plugins.json montado no TMPDIR (CLAUDE_CONFIG_DIR).
// O runner do mod não roda processo, por isso o teste mora aqui (node:test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SCRIPT_VERSOES } from '../../mod/gabarito.mjs';

const ent = (scope, cache, v, projectPath) => ({ scope, installPath: join(cache, v), version: v, ...(projectPath === undefined ? {} : { projectPath }) });

/** Monta cache (2.8.0 e 2.8.1), registro e roda o script; `raiz` = a 2.8.0 que a sessão carregou. */
function rodar(entradas, { ilegivel = false, semPlugin = false, cwdPorLink = false } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'gm32-t46-')));
  const cache = join(base, 'cache'), proj = join(base, 'proj'), outro = join(base, 'outro'), cfg = join(base, 'cfg');
  mkdirSync(proj); mkdirSync(outro);
  mkdirSync(join(cfg, 'plugins'), { recursive: true });
  const link = join(base, 'link-proj'); symlinkSync(proj, link); // mesmo diretorio, string diferente
  for (const v of ['2.8.0', '2.8.1']) { mkdirSync(join(cache, v, '.claude-plugin'), { recursive: true }); writeFileSync(join(cache, v, '.claude-plugin', 'plugin.json'), JSON.stringify({ version: v })); }
  const arq = join(cfg, 'plugins', 'installed_plugins.json');
  if (ilegivel) writeFileSync(arq, '{ nao e json');
  else if (!semPlugin) writeFileSync(arq, JSON.stringify({ version: 2, plugins: { 'gabarito-mestre@gm': entradas(cache, proj, outro, link) } }));
  const r = spawnSync('node', ['-e', SCRIPT_VERSOES], { input: JSON.stringify({ raiz: join(cache, '2.8.0'), cwd: cwdPorLink ? link : proj }), env: { ...process.env, CLAUDE_CONFIG_DIR: cfg }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

test('recarga-registro-user-e-outro-repo-depois: user 2.8.1 + project de outro repo 2.8.0 depois => instalada 2.8.1 (dispara)', () => {
  assert.deepEqual(rodar((c, p, o) => [ent('user', c, '2.8.1'), ent('project', c, '2.8.0', o)]), { carregada: '2.8.0', instalada: '2.8.1' });
});
test('recarga-registro-outro-repo-mais-novo: user 2.8.0 + project de outro repo 2.8.1 => instalada 2.8.0 (nao dispara)', () => {
  assert.deepEqual(rodar((c, p, o) => [ent('user', c, '2.8.0'), ent('project', c, '2.8.1', o)]), { carregada: '2.8.0', instalada: '2.8.0' });
});
test('recarga-registro-project-deste-repo: project deste repo 2.8.1 + user 2.8.0 => instalada 2.8.1, em qualquer ordem', () => {
  assert.equal(rodar((c, p) => [ent('user', c, '2.8.0'), ent('project', c, '2.8.1', p)]).instalada, '2.8.1');
  assert.equal(rodar((c, p) => [ent('project', c, '2.8.1', p), ent('user', c, '2.8.0')]).instalada, '2.8.1');
});
test('recarga-registro-so-user: so user 2.8.1 => instalada 2.8.1', () => {
  assert.equal(rodar((c) => [ent('user', c, '2.8.1')]).instalada, '2.8.1');
});
test('recarga-registro-ilegivel: arquivo ilegivel ou sem a entrada => instalada nula', () => {
  assert.equal(rodar(() => [], { ilegivel: true }).instalada, null);
  assert.equal(rodar(() => [], { semPlugin: true }).instalada, null);
});
test('recarga-registro-ambiguo: duas entradas user ou escopo estranho => instalada nula', () => {
  assert.equal(rodar((c) => [ent('user', c, '2.8.1'), ent('user', c, '2.8.0')]).instalada, null);
  assert.equal(rodar((c) => [ent('local', c, '2.8.1')]).instalada, null);
});
test('recarga-registro-escopo-estranho-junto-de-user: local deste repo 2.8.0 + user 2.8.1, ou escopo desconhecido + user 2.8.1 => instalada nula', () => {
  assert.equal(rodar((c, p) => [ent('local', c, '2.8.0', p), ent('user', c, '2.8.1')]).instalada, null);
  assert.equal(rodar((c, p) => [ent('user', c, '2.8.1'), ent('local', c, '2.8.0', p)]).instalada, null);
  assert.equal(rodar((c) => [ent('managed', c, '2.8.0'), ent('user', c, '2.8.1')]).instalada, null);
});
test('recarga-registro-realpath: projectPath por symlink do cwd (e o cwd por symlink do projectPath) casam; symlink para outro repo nao', () => {
  assert.equal(rodar((c, p, o, l) => [ent('user', c, '2.8.0'), ent('project', c, '2.8.1', l)]).instalada, '2.8.1');
  assert.equal(rodar((c, p) => [ent('user', c, '2.8.0'), ent('project', c, '2.8.1', p)], { cwdPorLink: true }).instalada, '2.8.1');
  assert.equal(rodar((c, p, o) => [ent('user', c, '2.8.0'), ent('project', c, '2.8.1', o)], { cwdPorLink: true }).instalada, '2.8.0');
});
test('recarga-registro-so-outro-repo: so project de outro repo => instalada nula', () => {
  assert.equal(rodar((c, p, o) => [ent('project', c, '2.8.1', o)]).instalada, null);
});
test('recarga-registro-fora-da-cache: entrada com installPath fora da pasta de cache carregada e ignorada', () => {
  assert.equal(rodar((c, p, o) => [ent('user', c, '2.8.1'), { scope: 'user', installPath: join(o, '9.9.9'), version: '9.9.9' }]).instalada, '2.8.1');
});
