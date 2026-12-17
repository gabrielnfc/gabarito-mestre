/**
 * Testes de `limite-contexto.ts` (GM-26 T1, REQ-TOK-1): a config `contexto.*` e o padrão.
 * Mutações prescritas (test/mutacoes/gm26-t1.json): T1b `if (!valido(nome, v)) {` ⇒ `if (false) {` ⇒ `config-contexto-invalida-avisa` falha.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONTEXTO_PADRAO, lerConfigContexto } from '../src/limite-contexto.ts';

const PADRAO = { max_tokens: 200_000, folga_min: 40_000, margem_base: 60_000, teto_janela_pct: 75 };

test('config-contexto-padrao', () => {
  assert.deepEqual(CONTEXTO_PADRAO, PADRAO);
  // ausente (undefined, {}) ⇒ padrão sem aviso
  for (const cfg of [undefined, {}]) assert.deepEqual(lerConfigContexto(cfg), { config: PADRAO, avisos: [] });
  // chaves válidas valem uma a uma; as outras ficam no padrão; chave que não é nossa (nucleoMaxBytes) é ignorada sem aviso
  assert.deepEqual(lerConfigContexto({ max_tokens: 300_000 }), { config: { ...PADRAO, max_tokens: 300_000 }, avisos: [] });
  assert.deepEqual(lerConfigContexto({ folga_min: 1 }).config, { ...PADRAO, folga_min: 1 });
  assert.deepEqual(lerConfigContexto({ margem_base: 5 }).config, { ...PADRAO, margem_base: 5 });
  assert.deepEqual(lerConfigContexto({ teto_janela_pct: 100 }).config, { ...PADRAO, teto_janela_pct: 100 });
  assert.deepEqual(lerConfigContexto({ teto_janela_pct: 1 }).config, { ...PADRAO, teto_janela_pct: 1 });
  assert.deepEqual(lerConfigContexto({ nucleoMaxBytes: 4000, qualquer: 'x' }), { config: PADRAO, avisos: [] });
  // o padrão devolvido é cópia: alterar a saída não muda o padrão
  const r = lerConfigContexto({});
  r.config.max_tokens = 1;
  assert.equal(CONTEXTO_PADRAO.max_tokens, 200_000);
  assert.ok(Object.isFrozen(CONTEXTO_PADRAO), 'o padrão é congelado');
  assert.equal(lerConfigContexto({}).config.max_tokens, 200_000);
});

test('config-contexto-invalida-avisa', () => {
  const invalidos: unknown[] = [0, -5, 1.5, '200000', null, NaN, Infinity, true, {}, []];
  for (const chave of ['max_tokens', 'folga_min', 'margem_base', 'teto_janela_pct']) {
    for (const v of invalidos) {
      const r = lerConfigContexto({ [chave]: v });
      assert.deepEqual(r.config, PADRAO, `${chave}=${String(v)} cai no padrão`);
      assert.equal(r.avisos.length, 1, `${chave}=${String(v)} avisa uma vez`);
      assert.match(r.avisos[0], new RegExp(`contexto\\.${chave}`), 'o aviso cita a chave');
    }
  }
  // teto_janela_pct vai de 1 a 100
  for (const v of [101, 1000]) {
    const r = lerConfigContexto({ teto_janela_pct: v });
    assert.deepEqual(r.config, PADRAO);
    assert.equal(r.avisos.length, 1);
  }
  // chave inválida não derruba a válida do lado; cada inválida gera o seu aviso
  const mista = lerConfigContexto({ max_tokens: 250_000, folga_min: 0, margem_base: 'x', teto_janela_pct: 50 });
  assert.deepEqual(mista.config, { ...PADRAO, max_tokens: 250_000, teto_janela_pct: 50 });
  assert.equal(mista.avisos.length, 2);
  // `contexto` que não é objeto: padrão com aviso (corrompido ≠ ausente)
  for (const cfg of [null, 'x', 7, [], true]) {
    const r = lerConfigContexto(cfg);
    assert.deepEqual(r.config, PADRAO, JSON.stringify(cfg));
    assert.equal(r.avisos.length, 1, JSON.stringify(cfg));
    assert.match(r.avisos[0], /contexto/);
  }
  // só propriedade própria: o que vem do prototype não conta
  const herdado = Object.create({ max_tokens: 999 });
  assert.deepEqual(lerConfigContexto(herdado), { config: PADRAO, avisos: [] });
});
