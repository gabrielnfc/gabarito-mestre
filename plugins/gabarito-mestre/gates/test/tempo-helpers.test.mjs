/**
 * menorDe (GM-35 T3, REQ-GAT-5): teto de tempo que é a regra (custo quadrático, regex sem limite) mede n vezes e usa a menor.
 * Disputa de CPU com a suíte em paralelo só aumenta o tempo; custo que cresce com a entrada não some na menor das n.
 * Relógio injetado: nenhum caso lê o relógio real nem espera.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { menorDe } from './_tempo-helpers.mjs';

/** Relógio que mede, a cada chamada de `fn`, a duração da vez correspondente: leitura par = início, ímpar = fim. */
function relogioDe(duracoes) {
  let leituras = 0;
  let base = 0;
  return () => {
    const i = leituras++;
    if (i % 2 === 0) return base;
    const d = duracoes[Math.min((i - 1) / 2, duracoes.length - 1)];
    base += 1000;
    return base - 1000 + d;
  };
}

test('menor-de-ignora-pico: 600 ms na 1ª amostra e 5 ms nas outras dá 5; todas em 600 dão 600', () => {
  let chamadas = 0;
  assert.equal(menorDe(5, () => { chamadas++; }, relogioDe([600, 5, 5, 5, 5])), 5);
  assert.equal(chamadas, 5, 'mede n vezes');
  assert.equal(menorDe(5, () => {}, relogioDe([600, 600, 600, 600, 600])), 600);
  // pico em qualquer posição, inclusive a última
  assert.equal(menorDe(5, () => {}, relogioDe([5, 5, 5, 5, 600])), 5);
  assert.equal(menorDe(3, () => {}, relogioDe([40, 5, 700])), 5);
});

test('menor-de-n-1-mede-uma-vez: n=1 devolve a única medida', () => {
  let chamadas = 0;
  assert.equal(menorDe(1, () => { chamadas++; }, relogioDe([37])), 37);
  assert.equal(chamadas, 1);
});

test('menor-de-n-invalido: n < 1 ou fracionário lança, e nada roda', () => {
  for (const n of [0, -1, 2.5, NaN]) {
    let chamadas = 0;
    assert.throws(() => menorDe(n, () => { chamadas++; }), /n/, String(n));
    assert.equal(chamadas, 0, String(n));
  }
});

test('menor-de-fn-que-lanca: o erro de fn sobe, sem engolir', () => {
  assert.throws(() => menorDe(3, () => { throw new Error('boom'); }, relogioDe([1])), /boom/);
});

test('menor-de-relogio-real: sem relógio injetado devolve um número finito >= 0', () => {
  const ms = menorDe(2, () => {});
  assert.ok(Number.isFinite(ms) && ms >= 0, String(ms));
});
