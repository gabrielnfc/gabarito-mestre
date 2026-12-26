// bench-guarda: decisão pura sobre medições injetadas (REQ-CI-1). Nenhum teste lê relógio nem roda a guarda.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decidir, resumo } from '../scripts/bench-guarda.mjs';

const r = (p95) => ({ n: 20, p50: p95 / 2, p95, max: p95 });
// fila de medições injetadas; cada chamada consome uma e conta
function fonte(...medicoes) {
  let chamadas = 0;
  const medir = () => {
    const m = medicoes[Math.min(chamadas, medicoes.length - 1)];
    chamadas++;
    return { piso: r(m[0]), guarda: r(m[1]) };
  };
  return { medir, chamadas: () => chamadas };
}

test('bench-desconta-piso: CI reprova pelo excesso, não pelo p95 bruto', () => {
  // guarda 300 passa de qualquer teto bruto, mas o piso do runner é 200: excesso 100 <= 240
  const f = fonte([200, 300]);
  const v = decidir(f.medir, { limiteExcesso: 240 });
  assert.equal(v.ok, true);
  assert.equal(v.excesso, 100);
  assert.equal(v.piso.p95, 200);
  assert.equal(f.chamadas(), 1, 'dentro do limite não repete');
  // e o contrário: p95 bruto baixo, mas excesso acima do limite reprova
  const g = fonte([10, 300]);
  assert.equal(decidir(g.medir, { limiteExcesso: 240 }).ok, false);
});

test('bench-repete-1x: estourou na 1ª, passou na 2ª ⇒ aprova com 2 medições', () => {
  const f = fonte([50, 400], [50, 120]);
  const v = decidir(f.medir, { limiteExcesso: 240 });
  assert.equal(v.ok, true);
  assert.equal(v.tentativas.length, 2);
  assert.equal(v.excesso, 70, 'vale a medição que decidiu');
  assert.equal(f.chamadas(), 2);
});

test('bench-reprova-2-estouros: nunca mede uma 3ª vez', () => {
  const f = fonte([50, 400], [50, 390], [50, 100]);
  const v = decidir(f.medir, { limiteExcesso: 240 });
  assert.equal(v.ok, false);
  assert.equal(v.tentativas.length, 2);
  assert.equal(f.chamadas(), 2, 'repete exatamente 1 vez');
});

test('bench-local-absoluto-60: sem limite de excesso o p95 bruto vale e não repete', () => {
  const f = fonte([40, 61], [40, 10]);
  const v = decidir(f.medir, { limite: 60 });
  assert.equal(v.ok, false);
  assert.equal(f.chamadas(), 1, 'local não repete');
  assert.equal(decidir(fonte([40, 60]).medir, { limite: 60 }).ok, true);
  // piso alto não desconta no modo absoluto
  assert.equal(decidir(fonte([100, 120]).medir, { limite: 60 }).ok, false);
});

test('sem limite nenhum só informa', () => {
  assert.equal(decidir(fonte([1, 999]).medir, {}).ok, true);
});

test('resumo: p95 de 20 amostras é a 19ª ordenada', () => {
  const a = Array.from({ length: 20 }, (_, i) => i + 1);
  assert.equal(resumo(a).p95, 19);
});

// CLI real: o script roda com a flag de verdade e o exit code é o contrato da CI (ci.yml).
const SCRIPT = fileURLToPath(new URL('../scripts/bench-guarda.mjs', import.meta.url));
const roda = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', timeout: 60000 });

test('bench-piso-com-pico: com n=2 um pico no piso deixa o excesso negativo; só limite negativo estoura sempre', () => {
  // piso 50 e guarda 10 nas 2 medições: excesso -40. Com limite 0,001 aprova (a queda de antes: o CLI saía 0 em vez de 1)
  const a = fonte([50, 10], [50, 10]);
  const ok = decidir(a.medir, { limiteExcesso: 0.001 });
  assert.equal(ok.ok, true);
  assert.equal(ok.excesso, -40);
  assert.equal(a.chamadas(), 1, 'dentro do limite não repete');
  // com limite -1000000 estoura nas 2 medições, qualquer que seja o piso
  const b = fonte([50, 10], [50, 10]);
  const reprova = decidir(b.medir, { limiteExcesso: -1000000 });
  assert.equal(reprova.ok, false);
  assert.equal(reprova.tentativas.length, 2);
  assert.equal(b.chamadas(), 2);
});

test('bench-limite-excesso-zero: limite 0 aprova excesso 0 e negativo, reprova excesso positivo (repete 1 vez)', () => {
  const a = fonte([50, 50]);
  assert.equal(decidir(a.medir, { limiteExcesso: 0 }).ok, true);
  assert.equal(a.chamadas(), 1);
  assert.equal(decidir(fonte([50, 10]).medir, { limiteExcesso: 0 }).ok, true);
  const b = fonte([50, 51], [50, 51]);
  const v = decidir(b.medir, { limiteExcesso: 0 });
  assert.equal(v.ok, false);
  assert.equal(b.chamadas(), 2);
});

test('cli: --limite-excesso 0 é aceito (o excesso medido decide: sai 0 ou 1, nunca 2 nem uso)', () => {
  const r = roda('--n', '2', '--limite-excesso', '0');
  assert.ok(r.status === 0 || r.status === 1, `saiu ${r.status}: ${r.stderr}`);
  assert.doesNotMatch(r.stderr, /uso: bench-guarda\.mjs/);
  assert.match(r.stdout, /limite excesso 0 ms: (ok|ESTOUROU)/);
});

test('cli: --limite-excesso estourado sai 1 e repete (limite -1000000 estoura sempre: com n=2 o excesso pode ser negativo, 0,001 não basta)', () => {
  const r = roda('--n', '2', '--limite-excesso', '-1000000');
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stdout, /limite excesso -1000000 ms: ESTOUROU/);
  assert.match(r.stdout, /2 medições/);
});

test('cli: --limite-excesso que não é número sai 2 com o uso, e vazio também', () => {
  for (const v of ['x', '']) {
    const r = roda('--n', '2', '--limite-excesso', v);
    assert.equal(r.status, 2, `${JSON.stringify(v)}: ${r.stdout}`);
    assert.match(r.stderr, /uso: bench-guarda\.mjs/);
    assert.equal(r.stdout, '', 'recusa antes de medir');
  }
});

test('cli: --limite continua recusando zero e negativo (só o excesso aceita negativo)', () => {
  for (const v of ['0', '-5']) {
    const r = roda('--n', '2', '--limite', v);
    assert.equal(r.status, 2, `${v}: ${r.stdout}`);
    assert.match(r.stderr, /uso: bench-guarda\.mjs/);
  }
});

test('cli: --limite-excesso folgado sai 0', () => {
  const r = roda('--n', '2', '--limite-excesso', '1000000');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /limite excesso 1000000 ms: ok/);
});

test('cli: roda por symlink (entrypoint) — --n 0 sai 2', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gm-bench-link-'));
  const link = join(dir, 'bench.mjs');
  symlinkSync(SCRIPT, link);
  const r = spawnSync(process.execPath, [link, '--n', '0'], { encoding: 'utf8', timeout: 30000 });
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /uso:/);
});
