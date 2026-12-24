/**
 * GM-32 T13 (REQ-GAT-2, #96): contagem do gate. Playwright (`N passed|failed|flaky|skipped`), prefixo de monorepo (`v/a test: `, `pkg:test: `)
 * e a soma de cadeias mistas. Os formatos vêm da medição S5 (GM-27 T0): saída real de vitest 5.1.0 e Playwright 1.64.1; o prefixo do turbo foi
 * simulado sobre saída real (turbo não está instalado), o do pnpm é real. O esperado de cada amostra está em `fixtures/gm32/saidas.json`.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { avaliar, contagem } from '../scripts/gate-task.mjs';

const AQUI = dirname(fileURLToPath(import.meta.url));
const g = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
const amostras = JSON.parse(readFileSync(join(AQUI, 'fixtures/gm32/saidas.json'), 'utf8'));
const texto = (r) => r.relato.join('\n');
const E = String.fromCharCode(27);

function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'gate-contagem-'));
  g(dir, 'init', '-q', '-b', 'main');
  g(dir, 'config', 'user.email', 't@t');
  g(dir, 'config', 'user.name', 't');
  g(dir, 'config', 'commit.gpgsign', 'false');
  mkdirSync(join(dir, 'src'));
  writeFileSync(join(dir, 'src/a.txt'), 'ORIG\n');
  g(dir, 'add', 'src/a.txt');
  g(dir, 'commit', '-q', '-m', 'chore: base');
  const base = g(dir, 'rev-parse', 'HEAD').trim();
  g(dir, 'checkout', '-q', '-b', 'wt/GM-32-13');
  writeFileSync(join(dir, 'src/b.txt'), 'b\n');
  g(dir, 'add', 'src/b.txt');
  g(dir, 'commit', '-q', '-m', 'feat(GM-32): x');
  return { dir, base };
}
/** A suíte é o texto impresso (cat de arquivo fora do repo) com o rc dado. */
const suiteQueImprime = (txt, rc = 0) => {
  const d = mkdtempSync(join(tmpdir(), 'gate-contagem-out-'));
  writeFileSync(join(d, 'saida.txt'), txt);
  return { nome: 's', cmd: `cat ${join(d, 'saida.txt')}; exit ${rc}` };
};
const roda = async (txt, rc = 0) => {
  const { dir, base } = repo();
  return avaliar({ wt: dir, base, suites: [suiteQueImprime(txt, rc)] });
};
const amostra = (nome) => amostras.find((a) => a.nome === nome).saida;
const PW = (linhas) => `\nRunning 4 tests using 1 worker\n\n${linhas.map((l) => `  ${l}`).join('\n')}\n`;

describe('gate-task: contagem (GM-32 T13, REQ-GAT-2)', () => {
  test('amostras-da-s5: as 30 amostras medidas dão o resultado esperado por forma', () => {
    assert.equal(amostras.length, 30);
    assert.equal(amostras.filter((a) => a.simulada).length, 4, 'só o prefixo do turbo é simulado');
    assert.equal(amostras.filter((a) => a.esperado.tests === null).length, 7, 'json, junit, tap, tap-flat e github-actions (saída vazia) do vitest e json e junit do Playwright seguem sem contar');
    for (const a of amostras) assert.deepEqual(contagem(a.saida), a.esperado, a.nome);
  });

  test('playwright-com-falha-reprova: 1 failed reprova com rc 0 (declara fail) e com rc 1 (nunca RED conhecido)', async () => {
    const falha = amostra('pw-falha');
    const r0 = await roda(falha, 0);
    assert.ok(r0.reprova > 0, texto(r0));
    assert.match(texto(r0), /rc=0 mas a saída declara fail 1/);
    const r1 = await roda(falha, 1);
    assert.ok(r1.reprova > 0, texto(r1));
    assert.match(texto(r1), /fail 1 declarado pelo resumo/);
    assert.doesNotMatch(texto(r1), /só RED conhecido/);
    const ok = await roda(amostra('pw-puro'), 0);
    assert.equal(ok.reprova, 0, texto(ok));
    assert.equal(ok.testes, 2, 'o verde conta os 2 passed (o pulado não é prova)');
    assert.match(texto(ok), /s verde: 2 teste\(s\)/);
  });

  test('playwright-cada-campo: passed, failed, flaky e skipped contam cada um do seu jeito', () => {
    assert.deepEqual(contagem(PW(['2 passed (1s)'])), { tests: 2, pass: 2, fail: 0, node: false });
    assert.deepEqual(contagem(PW(['2 failed'])), { tests: 2, pass: 0, fail: 2, node: false });
    assert.deepEqual(contagem(PW(['1 flaky'])), { tests: 1, pass: 1, fail: 0, node: false }, 'flaky passou na repetição: conta como passou');
    assert.deepEqual(contagem(PW(['3 skipped'])), { tests: 3, pass: 0, fail: 0, node: false }, 'pulado entra no total e nunca é prova');
    assert.deepEqual(contagem(PW(['1 failed', '1 flaky', '2 skipped', '4 passed (3.2s)'])), { tests: 8, pass: 5, fail: 1, node: false });
    assert.deepEqual(contagem(PW(['1 failed'])).fail, 1);
  });

  test('playwright-so-com-o-cabecalho: linha "N passed" sem "Running N tests using" é texto, não resumo', () => {
    assert.deepEqual(contagem('  2 passed (1s)\n  1 failed\n'), { tests: null, pass: null, fail: null, node: false });
    assert.deepEqual(contagem('Running 2 tests using 1 worker\n'), { tests: null, pass: null, fail: null, node: false }, 'sem linha de resumo não há prova');
    assert.deepEqual(contagem(`${E}[2mRunning ${E}[22m2${E}[2m tests using ${E}[22m1${E}[2m worker${E}[22m\n  2 passed (1s)\n`), { tests: 2, pass: 2, fail: 0, node: false });
  });

  test('cadeia-soma-os-tres: node, vitest e Playwright em cadeia somam os três, em qualquer ordem', () => {
    const node = 'ℹ tests 3\nℹ pass 3\nℹ fail 0\n';
    const vitest = amostra('vitest-puro');
    const pw = amostra('pw-puro');
    const soma = { tests: 9, pass: 7, fail: 0, node: true };
    assert.deepEqual(contagem(node + vitest + pw), soma);
    assert.deepEqual(contagem(pw + vitest + node), soma);
    assert.deepEqual(contagem(vitest + node + pw), soma);
    assert.deepEqual(contagem(vitest + pw), { tests: 6, pass: 4, fail: 0, node: false });
    assert.deepEqual(contagem(vitest + amostra('pw-falha')), { tests: 5, pass: 3, fail: 1, node: false }, 'a falha do Playwright entra na soma da cadeia');
    assert.deepEqual(contagem(node + amostra('pw-falha') + vitest), { tests: 8, pass: 6, fail: 1, node: true });
  });

  test('cadeia-de-dois-vitest-soma-os-dois: dois resumos do mesmo formato somam, não vale só o primeiro', () => {
    const vitest = amostra('vitest-puro');
    assert.deepEqual(contagem(vitest + vitest), { tests: 6, pass: 4, fail: 0, node: false });
    assert.deepEqual(contagem(amostra('pw-puro') + amostra('pw-flaky')), { tests: 5, pass: 4, fail: 0, node: false });
    assert.deepEqual(contagem(' Test Files  1 passed (1)\n      Tests  2 passed (2)\n Test Files  1 failed (1)\n      Tests  1 failed | 1 passed (2)\n'), { tests: 4, pass: 3, fail: 1, node: false });
  });

  test('prefixo-de-monorepo: `v/a test: ` (pnpm) e `pkg:test: ` (turbo), com ou sem cor, contam como a saída pura', () => {
    const esperado = { tests: 3, pass: 2, fail: 0, node: false };
    assert.deepEqual(contagem(' Test Files  1 passed (1)\n      Tests  2 passed | 1 skipped (3)\n'), esperado);
    assert.deepEqual(contagem('v/a test:  Test Files  1 passed (1)\nv/a test:       Tests  2 passed | 1 skipped (3)\n'), esperado);
    assert.deepEqual(contagem('@m/a:test:  Test Files  1 passed (1)\n@m/a:test:       Tests  2 passed | 1 skipped (3)\n'), esperado);
    assert.deepEqual(contagem(`${E}[35m@m/a:test: ${E}[0m Test Files  1 passed (1)\n${E}[35m@m/a:test: ${E}[0m      Tests  2 passed | 1 skipped (3)\n`), esperado);
    assert.deepEqual(contagem('pkg:test: ℹ tests 3\npkg:test: ℹ pass 3\npkg:test: ℹ fail 0\n'), { tests: 3, pass: 3, fail: 0, node: true });
    assert.deepEqual(contagem('web test: Running 3 tests using 1 worker\nweb test:   1 skipped\nweb test:   2 passed (1s)\n'), esperado);
    assert.deepEqual(contagem('@m/a:test: Running 3 tests using 1 worker\n@m/a:test:   1 skipped\n@m/a:test:   2 passed (1s)\n'), esperado);
  });

  test('prefixo-so-de-script-test: `Tests:` do jest e `Test Suites:` não são prefixo, e outro script não conta', () => {
    assert.deepEqual(contagem('Test Suites: 1 passed, 1 total\nTests:       3 passed, 3 total\n'), { tests: 3, pass: 3, fail: 0, node: false });
    assert.deepEqual(contagem('v/a lint: Test Files  1 passed (1)\nv/a lint:       Tests  2 passed (2)\n'), { tests: null, pass: null, fail: null, node: false }, 'prefixo de outro script não é de test: nada é lido');
    assert.deepEqual(contagem('v/a test:unit:  Test Files  1 passed (1)\nv/a test:unit:       Tests  2 passed (2)\n'), { tests: 2, pass: 2, fail: 0, node: false }, 'script que começa por test');
  });

  test('prefixo-entrelacado: dois pacotes em --stream, linha de um no meio do resumo do outro, somam cada um no seu fluxo', () => {
    const entrelacado = [
      'v/a test:  Test Files  1 passed (1)',
      'v/b test:  Test Files  1 passed (1)',
      'v/a test:       Tests  2 passed | 1 skipped (3)',
      'v/b test:       Tests  4 passed (4)',
      'v/a test: Done',
    ].join('\n');
    assert.deepEqual(contagem(entrelacado), { tests: 7, pass: 6, fail: 0, node: false });
    const comNode = entrelacado + '\nv/a test: ℹ tests 1\nv/a test: ℹ pass 1\nv/a test: ℹ fail 0\n';
    assert.deepEqual(contagem(comNode), { tests: 8, pass: 7, fail: 0, node: true });
  });

  test('texto-de-fixture-nao-conta: linha Tests solta na saída de node --test é texto de fixture; só resumo inteiro soma', () => {
    const node = 'ℹ tests 2\nℹ pass 2\nℹ fail 0\n';
    assert.deepEqual(contagem('      Tests  1 failed (fixture)\n' + node), { tests: 2, pass: 2, fail: 0, node: true });
    assert.deepEqual(contagem(node + 'Tests:       5 failed, 5 total\n'), { tests: 2, pass: 2, fail: 0, node: true });
    assert.deepEqual(contagem('  3 failed\n' + node), { tests: 2, pass: 2, fail: 0, node: true }, 'Playwright sem cabeçalho');
    assert.deepEqual(contagem('Test Files  1 failed (1)\n' + node), { tests: 2, pass: 2, fail: 0, node: true }, 'só o Test Files sem o Tests ao lado');
    assert.deepEqual(contagem('      Tests  1 failed (1)\nTest Files  1 failed (1)\n' + node), { tests: 2, pass: 2, fail: 0, node: true }, 'Tests antes do Test Files não é o resumo');
    assert.deepEqual(contagem(node + ' Test Files  1 passed (1)\n      Tests  2 passed (2)\n'), { tests: 4, pass: 4, fail: 0, node: true }, 'o resumo inteiro soma');
  });

  test('reporter-sem-resumo-diz-qual-usar: rc 0 sem contagem reprova e a mensagem nomeia os reporters que contam', async () => {
    for (const nome of ['vitest-rep-json', 'vitest-rep-junit', 'vitest-rep-tap', 'pw-rep-json', 'pw-rep-junit']) {
      const r = await roda(amostra(nome));
      assert.ok(r.reprova > 0, `${nome}: ${texto(r)}`);
      assert.match(texto(r), /rc=0 sem prova: nenhum teste contado/, nome);
      assert.match(texto(r), /json, junit, tap e github-actions não trazem resumo/, nome);
      assert.match(texto(r), /vitest: default, verbose, dot ou agent; Playwright: list, line, dot ou github; node: spec/, nome);
    }
  });

  test('forma-que-conta-segue-verde: Playwright list/line/dot/github e vitest com cada reporter de texto integram', async () => {
    for (const nome of ['pw-rep-list', 'pw-rep-line', 'pw-rep-dot', 'pw-rep-github', 'vitest-rep-dot', 'vitest-rep-minimal', 'vitest-rep-verbose', 'vitest-rep-agent', 'vitest-pnpm-r']) {
      const r = await roda(amostra(nome));
      assert.equal(r.reprova, 0, `${nome}: ${texto(r)}`);
      assert.ok(r.testes >= 2, nome);
    }
  });
});
