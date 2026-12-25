// GM-33 T24 (emenda 1): o SCRIPT_RELATORIO real da ponte do mod contra pastas montadas no TMPDIR.
// O runner do mod não roda processo (o mock só prova o contrato), por isso o teste da ponte mora aqui (node:test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SCRIPT_RELATORIO } from '../../mod/gabarito.mjs';

/** Monta `<base>/.harness/entregas/GM-X` e devolve as pastas; `base` já em realpath. */
function montar() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'gm33-t24-')));
  const dir = join(base, '.harness', 'entregas', 'GM-X');
  mkdirSync(dir, { recursive: true });
  return { base, dir, fora: join(base, 'fora') };
}
function rodar(entrada) {
  const r = spawnSync('node', ['-e', SCRIPT_RELATORIO], { input: JSON.stringify(entrada), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

test('relatorio-grava-e-rele: grava o texto inteiro em <entrega>/relatorios/<agente>.md, relê e confere', () => {
  const { dir } = montar();
  const texto = 'linha 1\n\nlinha 2 com acento: ação\n' + 'x'.repeat(5000);
  const o = rodar({ dir, nome: 'ag-1', texto });
  assert.deepEqual(o, { ok: true, arquivo: join(dir, 'relatorios', 'ag-1.md') });
  assert.equal(readFileSync(o.arquivo, 'utf8'), texto);
});
test('relatorio-nunca-sobrescreve: a 2ª vez do mesmo agente vira -2, a 3ª -3, e o 1º arquivo segue intacto', () => {
  const { dir } = montar();
  const a = rodar({ dir, nome: 'ag', texto: 'primeiro' });
  const b = rodar({ dir, nome: 'ag', texto: 'segundo' });
  const c = rodar({ dir, nome: 'ag', texto: 'terceiro' });
  assert.equal(b.arquivo, join(dir, 'relatorios', 'ag-2.md'));
  assert.equal(c.arquivo, join(dir, 'relatorios', 'ag-3.md'));
  assert.equal(readFileSync(a.arquivo, 'utf8'), 'primeiro');
  assert.equal(readFileSync(b.arquivo, 'utf8'), 'segundo');
});
test('relatorio-confere-a-releitura: texto que o disco não devolve igual (substituto solto vira U+FFFD) dá ok:false, para o mod manter o texto', () => {
  const { dir } = montar();
  const o = rodar({ dir, nome: 'v', texto: 'ab\ud800cd' });
  assert.equal(o.ok, false);
});
test('relatorio-recusa-pasta-fora-de-entregas: dir fora de .harness/entregas, relativo ou com nome inválido => ok:false e nada gravado', () => {
  const { base, fora } = montar();
  mkdirSync(fora);
  assert.deepEqual(rodar({ dir: fora, nome: 'a', texto: 't' }), { ok: false });
  assert.equal(existsSync(join(fora, 'relatorios')), false);
  assert.deepEqual(rodar({ dir: '.harness/entregas/GM-X', nome: 'a', texto: 't' }), { ok: false });
  assert.deepEqual(rodar({ dir: join(base, '.harness', 'entregas', 'GM-X'), nome: '../a', texto: 't' }), { ok: false });
  assert.deepEqual(rodar({ dir: join(base, '.harness', 'entregas', 'GM-X'), nome: 'a', texto: 5 }), { ok: false });
});
test('relatorio-recusa-travessia: <...>/.harness/entregas/GM-X/../../../../fora resolve para fora e recusa, sem gravar', () => {
  const { dir, fora } = montar();
  mkdirSync(fora);
  // concatenado, não `join` (que normalizaria o `..`): o texto traz .harness/entregas/ no meio, o caso que o `includes` deixava passar
  const o = rodar({ dir: dir + '/../../../fora', nome: 'a', texto: 't' });
  assert.deepEqual(o, { ok: false });
  assert.equal(existsSync(join(fora, 'relatorios')), false);
});
test('relatorio-recusa-link-para-fora: relatorios como link para fora da entrega recusa, sem gravar lá', () => {
  const { dir, fora } = montar();
  mkdirSync(fora);
  symlinkSync(fora, join(dir, 'relatorios'));
  assert.deepEqual(rodar({ dir, nome: 'a', texto: 't' }), { ok: false });
  assert.equal(existsSync(join(fora, 'a.md')), false);
});
test('relatorio-recusa-entregas-sem-harness: <x>/entregas/GM-X sem a pasta .harness antes de entregas dá ok:false e não cria relatorios', () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'gm33-t50-')));
  const dir = join(base, 'entregas', 'GM-X');
  mkdirSync(dir, { recursive: true });
  assert.deepEqual(rodar({ dir, nome: 'a', texto: 't' }), { ok: false });
  assert.equal(existsSync(join(dir, 'relatorios')), false);
});
