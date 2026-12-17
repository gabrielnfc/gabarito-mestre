/**
 * Testes de `limite-contexto.ts` (GM-26 T1, REQ-TOK-1): a config `contexto.*` e o padrão.
 * Mutações prescritas (test/mutacoes/gm26-t1.json): T1b `if (!valido(nome, v)) {` ⇒ `if (false) {` ⇒ `config-contexto-invalida-avisa` falha.
 * GM-26 T2 (REQ-TOK-1, REQ-POU-1): `limiteDoContexto`, a regra única do limite em tokens. Mutações T2a a T2c: test/mutacoes/gm26-t2.json.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CONTEXTO_PADRAO, lerConfigContexto, lerContextoDeOrigin, limiteDoContexto } from '../src/limite-contexto.ts';
import { lerConfigOrigin } from '../lib/config.mjs';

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

// ---- GM-26 T2: limiteDoContexto ----
const L = (tokens: number | null, janela: number | null, base: number | null = null, percent: number | null = null) => ({ tokens, janela, percent, base });
const K = 1000;

test('limite-o-que-vier-primeiro: 200 mil ou X % da janela, o menor; x e percent saem em % exata da janela', () => {
  // janela 200 mil, X 50 %: 100 mil vem antes dos 200 mil
  let r = limiteDoContexto(L(30 * K, 200 * K), 50);
  assert.equal(r.tokens, 100 * K);
  assert.equal(r.x, 50);
  assert.equal(r.percent, 15);
  // janela 1 milhão, X 50 %: os 200 mil vêm antes dos 500 mil (T2a: max no lugar de min falha aqui)
  r = limiteDoContexto(L(30 * K, 1000 * K), 50);
  assert.equal(r.tokens, 200 * K);
  assert.equal(r.x, 20);
  assert.equal(r.percent, 3);
  assert.equal(r.aviso, null);
  assert.equal(r.baseAlta, null);
  // X pequeno em janela grande: a porcentagem vem primeiro
  r = limiteDoContexto(L(0, 1000 * K), 10);
  assert.equal(r.tokens, 100 * K);
  assert.equal(r.x, 10);
  // percent sai exato, não arredondado: 123.456 de 1 milhão = 12,3456 %
  assert.equal(limiteDoContexto(L(123_456, 1000 * K), 50).percent, 12.3456);
  // config própria vale: 300 mil em 1 milhão
  assert.equal(limiteDoContexto(L(1, 1000 * K), 50, { ...CONTEXTO_PADRAO, max_tokens: 300 * K }).tokens, 300 * K);
});

test('sem-tokens-so-porcentagem: sem tokens na leitura vale só X %, com aviso; o percent é o da leitura', () => {
  const r = limiteDoContexto(L(null, 1000 * K, null, 33), 50);
  assert.equal(r.tokens, null);
  assert.equal(r.x, 50);
  assert.equal(r.percent, 33);
  assert.equal(r.baseAlta, null);
  assert.match(r.aviso ?? '', /sem tokens/i);
  // base não muda nada sem tokens
  assert.deepEqual(limiteDoContexto(L(null, 1000 * K, 190 * K, 33), 50), r);
  // com tokens não há esse aviso
  assert.equal(limiteDoContexto(L(10 * K, 1000 * K), 50).aviso, null);
  // tokens inválidos contam como ausentes
  for (const t of [-1, Number.NaN, Number.POSITIVE_INFINITY]) assert.equal(limiteDoContexto(L(t, 1000 * K, null, 40), 50).tokens, null, String(t));
});

test('sem-janela-so-porcentagem: sem janela (ou janela 0) não há como converter: só X %, com aviso', () => {
  for (const janela of [null, 0, -5, Number.NaN]) {
    const r = limiteDoContexto(L(100 * K, janela, null, 41), 50);
    assert.equal(r.tokens, null, String(janela));
    assert.equal(r.x, 50);
    assert.equal(r.percent, 41);
    assert.match(r.aviso ?? '', /janela/i);
  }
});

test('folga-exata-de-40-mil-serve: base com exatamente 40 mil de folga não sobe o limite; 1 token a menos sobe', () => {
  // janela 1 milhão: bruto 200 mil
  let r = limiteDoContexto(L(160 * K, 1000 * K, 160 * K), 50);
  assert.equal(r.tokens, 200 * K);
  assert.equal(r.baseAlta, null);
  // 39.999 de folga: o limite é ajustado (nunca acima de 200 mil); a folga continua < 40 mil ⇒ base alta
  r = limiteDoContexto(L(160_001, 1000 * K, 160_001), 50);
  assert.equal(r.tokens, 200 * K);
  assert.deepEqual(r.baseAlta, { base: 160_001, limite: 200 * K, janela: 1000 * K });
  // janela 200 mil, X 50 % (bruto 100 mil): base 60 mil dá folga exata (T2b: `>` no lugar de `>=` falha aqui)
  r = limiteDoContexto(L(60 * K, 200 * K, 60 * K), 50);
  assert.equal(r.tokens, 100 * K);
  assert.equal(r.baseAlta, null);
  // base 60.001: o limite sobe a base + 60 mil, e a folga de 60 mil serve
  r = limiteDoContexto(L(60_001, 200 * K, 60_001), 50);
  assert.equal(r.tokens, 120_001);
  assert.equal(r.baseAlta, null);
  // folga_min da config vale
  r = limiteDoContexto(L(160 * K, 1000 * K, 160 * K), 50, { ...CONTEXTO_PADRAO, folga_min: 50 * K });
  assert.equal(r.tokens, 200 * K);
  assert.notEqual(r.baseAlta, null);
});

test('limite-nunca-passa-de-max-tokens (N1 do review): janela de 1 milhão, primeiro turno de 182, 250 e 400 mil, com e sem base, o limite fica em 200 mil', () => {
  for (const tokens of [182 * K, 250 * K, 400 * K]) {
    const comBase = limiteDoContexto(L(tokens, 1000 * K, tokens), 50);
    assert.equal(comBase.tokens, 200 * K, `base ${tokens}`);
    assert.deepEqual(comBase.baseAlta, { base: tokens, limite: 200 * K, janela: 1000 * K }, `base ${tokens}`);
    assert.equal(comBase.x, 20, `base ${tokens}`);
    const semBase = limiteDoContexto(L(tokens, 1000 * K, null), 50);
    assert.equal(semBase.tokens, 200 * K, `sem base ${tokens}`);
    assert.equal(semBase.baseAlta, null);
  }
  // max_tokens da config é o teto, não o 200 mil fixo (T2c: ajuste sem o min com max_tokens falha aqui)
  const cfg = { ...CONTEXTO_PADRAO, max_tokens: 120 * K };
  const r = limiteDoContexto(L(100 * K, 1000 * K, 100 * K), 50, cfg);
  assert.equal(r.tokens, 120 * K);
  assert.deepEqual(r.baseAlta, { base: 100 * K, limite: 120 * K, janela: 1000 * K });
  // teto_janela_pct também corta: 10 % de 1 milhão
  assert.equal(limiteDoContexto(L(170 * K, 1000 * K, 170 * K), 50, { ...CONTEXTO_PADRAO, teto_janela_pct: 10 }).tokens, 100 * K);
});

test('limite-tabela-do-aceite', () => {
  const t = (tokens: number, janela: number, base: number | null) => limiteDoContexto({ tokens, janela, percent: null, base }, 50);
  assert.equal(t(107_000, 200_000, 107_000).tokens, 150_000);
  assert.equal(t(107_000, 1_000_000, 107_000).tokens, 200_000);
  assert.equal(t(400_000, 1_000_000, null).tokens, 200_000);
  assert.deepEqual(t(140_000, 200_000, 140_000).baseAlta, { base: 140_000, limite: 150_000, janela: 200_000 });
  // 107 mil em 200 mil sobe o limite a 150 mil, e a folga de 43 mil serve: sem base alta
  assert.equal(t(107_000, 200_000, 107_000).baseAlta, null);
});

test('base-alta-diz-a-saida (Sombra): o aviso da base alta diz a base e como sair (contexto.max_tokens ou tirar conectores); sem base alta não há aviso', () => {
  const r = limiteDoContexto(L(140 * K, 200 * K, 140 * K), 50);
  assert.match(r.aviso ?? '', /140\.000/);
  assert.match(r.aviso ?? '', /contexto\.max_tokens/);
  assert.match(r.aviso ?? '', /conectores/);
  assert.equal(limiteDoContexto(L(107 * K, 200 * K, 107 * K), 50).aviso, null);
});

// ---- GM-26 T2: a config lida de um harness.config.json real, até o limite ----
function repoComConfig(texto: string | null): string {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 'gm-ctx-')));
  const git = (...a: string[]) => { const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.local', ...a], { cwd: d, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); };
  git('init', '-q');
  writeFileSync(join(d, 'a'), '1');
  if (texto !== null) writeFileSync(join(d, 'harness.config.json'), texto);
  git('add', '.'); git('commit', '-qm', 'i');
  git('update-ref', 'refs/remotes/origin/HEAD', 'HEAD');
  return d;
}

test('contexto-config-real-ate-o-limite: max_tokens de um harness.config.json em origin/HEAD passa por lerConfigOrigin, lerContextoDeOrigin e limiteDoContexto', () => {
  const d = repoComConfig(JSON.stringify({ contexto: { max_tokens: 300_000, folga_min: 10_000 } }));
  const { config, avisos } = lerContextoDeOrigin(lerConfigOrigin(d));
  assert.deepEqual(config, { ...PADRAO, max_tokens: 300_000, folga_min: 10_000 });
  assert.deepEqual(avisos, []);
  const r = limiteDoContexto(L(50 * K, 1000 * K, 50 * K), 50, config);
  assert.equal(r.tokens, 300 * K, 'o max_tokens da config, não o padrão');
  assert.equal(r.x, 30);
  // sem a chave `contexto`: padrão, sem aviso
  assert.deepEqual(lerContextoDeOrigin(lerConfigOrigin(repoComConfig('{}'))), { config: PADRAO, avisos: [] });
  // sem harness.config.json em origin/HEAD (ausente): padrão, sem aviso
  assert.deepEqual(lerContextoDeOrigin(lerConfigOrigin(repoComConfig(null))), { config: PADRAO, avisos: [] });
  // sem origin/HEAD (ausente): padrão, sem aviso
  const sem = realpathSync(mkdtempSync(join(tmpdir(), 'gm-ctx-')));
  spawnSync('git', ['init', '-q'], { cwd: sem });
  assert.deepEqual(lerContextoDeOrigin(lerConfigOrigin(sem)), { config: PADRAO, avisos: [] });
  // chave inválida: padrão dela, com aviso
  const inv = lerContextoDeOrigin(lerConfigOrigin(repoComConfig(JSON.stringify({ contexto: { max_tokens: 'x', folga_min: 5 } }))));
  assert.deepEqual(inv.config, { ...PADRAO, folga_min: 5 });
  assert.equal(inv.avisos.length, 1);
});

test('contexto-config-inteira-corrompida-avisa (REQ-TOK-1): config de origin ilegível não é ausente: vale o padrão, mas COM aviso', () => {
  const r = lerContextoDeOrigin(lerConfigOrigin(repoComConfig('{ nao e json')));
  assert.deepEqual(r.config, PADRAO);
  assert.equal(r.avisos.length, 1);
  assert.match(r.avisos[0], /contexto/);
  assert.match(r.avisos[0], /inválid/);
  // entrada fora da forma: nunca lança
  assert.deepEqual(lerContextoDeOrigin(null as never).config, PADRAO);
  assert.deepEqual(lerContextoDeOrigin(undefined as never).config, PADRAO);
});
