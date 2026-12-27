/**
 * GM-36 T2 (#105, REQ-PNL-1): o painel lateral abre com o aviso quando a 1ª leitura da sessão falha. `atualizar` (exportada pelo mod) roda pelo node com um
 * `$` de mentira e um módulo novo por caso (`?caso=n`: o estado `S` do mod recomeça), sem o `claude plugin test` (50 s). O mod em si (hooks, relógio, Pane)
 * tem seus testes em `mod/test/gabarito.test.ts`; aqui só o que decide abrir na falha.
 *
 * Quando abre (TODAS): nenhuma leitura boa nesta carga do mod; a classe não é `sem_loop`; a pasta tem onboarding; local lateral, não aberto, não
 * fechado pelo dono, preferência ligada e a Pane não listada. LIMITE declarado: a consulta do onboarding também roda `node`; sem node, não confirma e não abre.
 *
 * MUTAÇÕES PRESCRITAS: gates/test/mutacoes/gm36-t2.json.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { raizSegura } from './_raiz-segura.mjs';
import { ESTADOS } from './painel-fixtures/estados.ts';

const AQUI = dirname(fileURLToPath(import.meta.url));
const PLUGIN = join(AQUI, '..', '..');
const MOD = join(PLUGIN, 'mod', 'painel.mjs');
const ID = 'gabarito-painel';
const BOM = JSON.stringify({ ok: true, estado: ESTADOS['em-voo-7-12'], avisos: [] });
const ID_DO_ESTADO = ESTADOS['em-voo-7-12'].id;

// o mod usa `h` (o motor o injeta): árvore {tipo, props, filhos}
globalThis.h = (tipo, props, ...filhos) => ({ tipo, props, filhos: filhos.flat() });
const textos = (n) => (typeof n === 'string' ? [n] : Array.isArray(n) ? n.flatMap(textos) : n === null || n === undefined || typeof n !== 'object' ? [] : [...textos(n.filhos)]);

let seq = 0;
const carregar = () => import(`../../mod/painel.mjs?caso=${seq++}`);

const cru = (stdout, exitCode = 0) => ({ exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false });

/**
 * O mundo debaixo do mod. `leituras`: o que cada `estado --agentes` responde, na ordem (a última repete): 'ok' | 'timeout' | 'nao_iniciou' | 'ilegivel' | 'erro' | 'sem_loop'.
 * `onboarding`: 'sim' | 'nao' | 'node_negado'. `todoNodeNegado`: nenhum `node` inicia (leitura, consulta e local). `listarAoAbrir`: o motor passa a listar a Pane aberta.
 */
function mundo(o = {}) {
  const est = { opens: [], closes: [], panes: [...(o.panes ?? [])], estadoPedidos: 0, consultas: 0, now: 1_000_000, logs: [] };
  const leituras = o.leituras ?? ['timeout'];
  let i = 0;
  const run = async (argv) => {
    if (o.todoNodeNegado === true) throw new Error('node não iniciou');
    const alvo = String(argv[1] ?? '');
    if (argv[1] === '-e' && String(argv[2]).includes('gabarito:onboarding')) {
      est.consultas += 1;
      if (o.onboarding === 'node_negado') throw new Error('node não iniciou');
      return cru(`${JSON.stringify({ ok: true, onboarding: o.onboarding !== 'nao' })}\n`);
    }
    if (alvo.endsWith('/gates/scripts/onboarding.mjs') && argv[2] === 'painel') return cru(`${JSON.stringify({ ok: true, oferecer: false, motivo: 'ja_gravado', atual: o.local ?? 'lateral', default: 'lateral' })}\n`);
    if (alvo.endsWith('/gates/scripts/painel.mjs') && argv[2] === 'medir') return cru(`${JSON.stringify({ ok: true, gravados: [], falhas: [] })}\n`);
    if (alvo.endsWith('/gates/scripts/painel.mjs') && argv[2] === 'estado') {
      est.estadoPedidos += 1;
      const k = leituras[Math.min(i, leituras.length - 1)];
      i += 1;
      est.now += k === 'timeout' ? 5000 : 10;
      if (k === 'timeout' || k === 'nao_iniciou') throw new Error(k);
      if (k === 'ok') return cru(`${BOM}\n`);
      if (k === 'ilegivel') return cru('isto não é json');
      if (k === 'sem_loop') return cru(`${JSON.stringify({ ok: false, erro: 'plano_ausente', mensagem: 'sem plano' })}\n`, 1);
      return cru(`${JSON.stringify({ ok: false, erro: 'diario_ilegivel', mensagem: 'o diário da entrega não abre' })}\n`, 1);
    }
    throw new Error(`argv inesperado: ${argv.join(' ')}`);
  };
  const $ = {
    plugin: { root: PLUGIN },
    session: { root: async () => '/repo/gabarito', id: async () => 'sessao-1', usage: async () => null, repo: async () => ({ root: '/repo/gabarito' }), surfaces: async () => ['terminal'] },
    agent: { list: async () => [] },
    env: { get: async () => undefined },
    store: { get: async (k) => (k === 'painel:prefs' ? o.prefs : undefined), set: async () => {}, delete: async () => {} },
    clock: { now: async () => est.now, every: () => ({ cancel() {} }), after: () => {} },
    process: { run: async (argv) => run(argv) },
    ui: {
      panes: async () => est.panes,
      open: async (a) => {
        est.opens.push(a);
        if (o.listarAoAbrir === true) est.panes = [...est.panes, { id: a.id, isPlaced: true, isShown: true }];
        return { isPlaced: true };
      },
      close: async (a) => { est.closes.push(a.id); },
      invalidate: () => {},
      toast: async () => {},
      notify: async () => ({ isSent: true }),
      log: (t) => { est.logs.push(t); },
      resolve: () => ({ Box: 'Box', Text: 'Text', Button: 'Button' }),
    },
  };
  return { $, est };
}

/** O que a Pane desenha agora (o handler registrado por `registrarPainel`). */
async function desenho(M, $) {
  const hooks = new Map();
  M.registrarPainel((nome, a, b) => { hooks.set(typeof a === 'object' && a !== null ? (a.component ?? nome) : nome, b ?? a); });
  const r = await hooks.get('Pane')($, { props: { bodyColumns: 100, scroll: { offset: 0, bodyRows: 20 } } });
  return textos(r).join('\n');
}

const MOTIVO = {
  timeout: 'painel: leitura passou de 5 s',
  nao_iniciou: 'painel: node não iniciou',
  ilegivel: 'painel: resposta ilegível',
  erro: 'painel: diario_ilegivel: o diário da entrega não abre',
};

describe('painel-abre-na-falha', () => {
  for (const falha of ['timeout', 'ilegivel', 'erro', 'nao_iniciou']) {
    test(`painel-abre-na-falha: a 1ª leitura falha (${falha}) com onboarding ⇒ ui.open 1 vez e a linha do painel diz o motivo`, async () => {
      const M = await carregar();
      const { $, est } = mundo({ leituras: [falha], onboarding: 'sim' });
      await M.atualizar($, 'ao-vivo'); // 'ao-vivo' não pede a medição: toda consulta do onboarding é a da decisão de abrir
      assert.equal(est.opens.length, 1, 'abre na falha');
      assert.equal(est.opens[0].id, ID);
      assert.equal(est.opens[0].focus, undefined, 'a abertura do mod não pede o teclado');
      assert.equal(est.consultas, 1, 'confirmou o onboarding uma vez');
      assert.ok((await desenho(M, $)).includes(MOTIVO[falha]), `a linha diz o motivo: ${MOTIVO[falha]}`);
    });
  }

  test('painel-abre-na-falha: 5 falhas seguidas ⇒ ainda 1 abertura (o motor não lista a Pane aberta: só o mod lembra)', async () => {
    const M = await carregar();
    const { $, est } = mundo({ leituras: ['timeout'], onboarding: 'sim', listarAoAbrir: false });
    for (let n = 0; n < 5; n += 1) await M.atualizar($, 'relogio');
    assert.equal(est.estadoPedidos, 5, 'as 5 leituras rodaram');
    assert.equal(est.opens.length, 1);
  });

  test('painel-abre-na-falha: 5 falhas seguidas com a Pane listada depois de aberta ⇒ ainda 1 abertura', async () => {
    const M = await carregar();
    const { $, est } = mundo({ leituras: ['erro'], onboarding: 'sim', listarAoAbrir: true });
    for (let n = 0; n < 5; n += 1) await M.atualizar($, 'relogio');
    assert.equal(est.opens.length, 1);
  });
});

describe('painel-falha-sem-onboarding', () => {
  test('painel-falha-sem-onboarding: a mesma falha em pasta sem onboarding ⇒ 0 aberturas, em 3 leituras', async () => {
    const M = await carregar();
    const { $, est } = mundo({ leituras: ['timeout'], onboarding: 'nao' });
    for (let n = 0; n < 3; n += 1) await M.atualizar($, 'ao-vivo');
    assert.equal(est.opens.length, 0);
    assert.equal(est.consultas, 3, 'a consulta é refeita a cada leitura: o "não" nunca fica');
  });

  test('painel-falha-sem-onboarding: sem_loop ⇒ 0 aberturas, nem a consulta do onboarding roda por causa da falha', async () => {
    const M = await carregar();
    const { $, est } = mundo({ leituras: ['sem_loop'], onboarding: 'sim' });
    await M.atualizar($, 'ao-vivo');
    assert.equal(est.opens.length, 0);
    assert.equal(est.consultas, 0, 'sem_loop encerra a decisão antes da consulta');
  });

  test('painel-falha-sem-onboarding: sem_loop e depois o plano aparece ⇒ a leitura boa abre 1 vez (como antes)', async () => {
    const M = await carregar();
    const { $, est } = mundo({ leituras: ['sem_loop', 'ok'], onboarding: 'sim' });
    await M.atualizar($, 'inicio');
    assert.equal(est.opens.length, 0);
    await M.atualizar($, 'turno');
    assert.equal(est.opens.length, 1);
  });

  test('painel-falha-sem-onboarding: a consulta do onboarding que falha (node negado só nela) ⇒ 0 aberturas', async () => {
    const M = await carregar();
    const { $, est } = mundo({ leituras: ['timeout'], onboarding: 'node_negado' });
    await M.atualizar($, 'ao-vivo');
    assert.equal(est.opens.length, 0);
    assert.equal(est.consultas, 1, 'a consulta rodou e não confirmou');
  });

  test('painel-falha-sem-onboarding: todo node negado (leitura e consulta) ⇒ 0 aberturas (o limite declarado); a leitura boa seguinte abre 1 vez', async () => {
    const M = await carregar();
    const w = mundo({ leituras: ['ok'], onboarding: 'sim', todoNodeNegado: true });
    await M.atualizar(w.$, 'inicio');
    await M.atualizar(w.$, 'relogio');
    assert.equal(w.est.opens.length, 0, 'sem node a consulta não confirma');
    // o node volta: o mesmo módulo (mesmo `S`), outro mundo só no que responde
    const volta = mundo({ leituras: ['ok'], onboarding: 'sim' });
    await M.atualizar(volta.$, 'relogio');
    assert.equal(volta.est.opens.length, 1, 'a leitura boa abre como antes');
    await M.atualizar(volta.$, 'relogio');
    assert.equal(volta.est.opens.length, 1, 'e só 1 vez');
  });
});

describe('painel-fechado-fica-fechado', () => {
  test('painel-fechado-fica-fechado: fechado pelo dono (ui.close de pessoa) ⇒ a falha não abre, nem a consulta roda', async () => {
    const M = await carregar();
    const { $, est } = mundo({ leituras: ['timeout'], onboarding: 'sim' });
    const hooks = new Map();
    M.registrarPainel((nome, a, b) => { hooks.set(typeof a === 'object' && a !== null ? (a.component ?? nome) : nome, b ?? a); });
    let passou = false;
    await hooks.get('ui.close')($, { id: ID, origin: { kind: 'person' } }, async () => { passou = true; });
    assert.equal(passou, true, 'o hook segue a cadeia');
    await M.atualizar($, 'ao-vivo');
    await M.atualizar($, 'ao-vivo');
    assert.equal(est.opens.length, 0);
    assert.equal(est.consultas, 0, 'a decisão barra antes de gastar o node');
  });

  test('painel-fechado-fica-fechado: ui.close que NÃO é de pessoa não conta como fechado pelo dono', async () => {
    const M = await carregar();
    const { $, est } = mundo({ leituras: ['timeout'], onboarding: 'sim' });
    const hooks = new Map();
    M.registrarPainel((nome, a, b) => { hooks.set(typeof a === 'object' && a !== null ? (a.component ?? nome) : nome, b ?? a); });
    await hooks.get('ui.close')($, { id: ID, origin: { kind: 'plugin' } }, async () => {});
    await M.atualizar($, 'inicio');
    assert.equal(est.opens.length, 1);
  });

  test('painel-fechado-fica-fechado: desligado na preferência (ligado false) ⇒ a falha não abre', async () => {
    const M = await carregar();
    const { $, est } = mundo({ leituras: ['timeout'], onboarding: 'sim', prefs: { ligado: false } });
    await M.atualizar($, 'ao-vivo');
    await M.atualizar($, 'ao-vivo');
    assert.equal(est.opens.length, 0);
    assert.equal(est.consultas, 0);
  });

  test('painel-fechado-fica-fechado: local acima ⇒ a falha não abre', async () => {
    const M = await carregar();
    const { $, est } = mundo({ leituras: ['timeout'], onboarding: 'sim', local: 'acima' });
    await M.atualizar($, 'ao-vivo');
    await M.atualizar($, 'ao-vivo');
    assert.equal(est.opens.length, 0);
    assert.equal(est.consultas, 0);
  });

  test('painel-fechado-fica-fechado: a Pane já listada (módulo recarregado com a Pane de pé) ⇒ a falha não abre', async () => {
    const M = await carregar();
    const { $, est } = mundo({ leituras: ['timeout'], onboarding: 'sim', panes: [{ id: ID, isPlaced: true, isShown: true }] });
    await M.atualizar($, 'inicio');
    await M.atualizar($, 'relogio');
    assert.equal(est.opens.length, 0);
  });

  test('painel-fechado-fica-fechado: outra Pane listada (outro id) não impede a abertura', async () => {
    const M = await carregar();
    const { $, est } = mundo({ leituras: ['timeout'], onboarding: 'sim', panes: [{ id: 'outra-pane', isPlaced: true, isShown: true }] });
    await M.atualizar($, 'inicio');
    assert.equal(est.opens.length, 1);
  });
});

describe('painel-falha-guarda-o-ultimo', () => {
  test('painel-falha-guarda-o-ultimo: leitura boa e depois falha ⇒ o último estado bom com a idade, sem abrir de novo', async () => {
    const M = await carregar();
    const { $, est } = mundo({ leituras: ['ok', 'timeout'], onboarding: 'sim' });
    await M.atualizar($, 'inicio');
    assert.equal(est.opens.length, 1, 'a leitura boa abre como antes');
    est.panes = []; // o motor não lista a Pane: só o mod sabe que a abriu
    est.now += 125_000; // + 5 s da leitura que estoura = 130 s sem leitura boa, acima dos 120 s do aviso: ceil(130/60) = 3 min
    await M.atualizar($, 'relogio');
    assert.equal(est.opens.length, 1, 'a falha depois da boa não abre de novo');
    const t = await desenho(M, $);
    assert.ok(t.includes(ID_DO_ESTADO), `o último estado bom segue na tela: ${ID_DO_ESTADO}`);
    assert.ok(t.includes(MOTIVO.timeout), 'e a falha aparece');
    assert.ok(t.includes('painel sem ler o diário há 3 min'), 'com a idade da última leitura boa');
  });

  test('painel-falha-guarda-o-ultimo: leitura boa e depois falha, com a Pane que o dono fechou entre as duas ⇒ nem a 2ª leitura reabre (a boa já tinha aberto)', async () => {
    const M = await carregar();
    const { $, est } = mundo({ leituras: ['ok', 'timeout', 'timeout'], onboarding: 'sim' });
    await M.atualizar($, 'inicio');
    est.panes = [];
    await M.atualizar($, 'relogio');
    await M.atualizar($, 'relogio');
    assert.equal(est.opens.length, 1);
  });

  test('painel-falha-guarda-o-ultimo: leitura boa com o painel desligado e, depois de ligado por outra janela (prefs relidas no /clear), uma falha ⇒ 0 aberturas: já houve leitura boa nesta carga', async () => {
    const M = await carregar();
    const opc = { leituras: ['ok', 'timeout'], onboarding: 'sim', prefs: { ligado: false } };
    const { $, est } = mundo(opc);
    await M.atualizar($, 'inicio');
    assert.equal(est.opens.length, 0, 'desligado: a leitura boa não abre');
    opc.prefs = { ligado: true }; // outra janela do mesmo repositório ligou (o store é compartilhado)
    await M.iniciarPainel($, { isInteractive: true, surface: 'terminal' }); // o /clear: novo session.start, prefs relidas na próxima leitura
    await M.atualizar($, 'relogio');
    assert.equal(est.opens.length, 0, 'a falha depois de uma leitura boa nunca abre');
  });

  test('painel-falha-guarda-o-ultimo: falha e depois leitura boa ⇒ o estado aparece, ainda 1 abertura', async () => {
    const M = await carregar();
    const { $, est } = mundo({ leituras: ['timeout', 'ok'], onboarding: 'sim' });
    await M.atualizar($, 'inicio');
    assert.equal(est.opens.length, 1);
    est.panes = [];
    await M.atualizar($, 'relogio');
    assert.equal(est.opens.length, 1, 'a leitura boa não abre de novo');
    const t = await desenho(M, $);
    assert.ok(t.includes(ID_DO_ESTADO), 'o estado aparece');
    assert.ok(!t.includes(MOTIVO.timeout), 'e o aviso da falha sai');
  });
});

describe('painel-sem-o-texto-import', () => {
  test('painel-sem-o-texto-import: mod/painel.mjs não tem `import` seguido de parêntese, nem em comentário', () => {
    const fonte = readFileSync(MOD, 'utf8');
    assert.doesNotMatch(fonte, /\bimport\s*\(/, 'o texto `import(` sai do arquivo (#165: o motor lê o texto, não a sintaxe)');
  });

  test('painel-sem-o-texto-import: o script do onboarding, rodado pelo node real, responde como antes (sem config ⇒ false, com ⇒ true)', async () => {
    const { pedidoOnboarding } = await carregar();
    const base = raizSegura(realpathSync(mkdtempSync(join(tmpdir(), 'gm36 t2 onboarding '))));
    const ler = (dir) => {
      const p = pedidoOnboarding(dir, PLUGIN);
      assert.ok(p !== null);
      const r = spawnSync(p.argv[0], p.argv.slice(1), { input: p.stdin, encoding: 'utf8', cwd: dir });
      assert.equal(r.status, 0, r.stderr);
      return JSON.parse(r.stdout);
    };
    const d = join(base, 'repo');
    mkdirSync(d);
    assert.deepEqual(ler(d), { ok: true, onboarding: false });
    writeFileSync(join(d, 'harness.config.json'), '{}\n');
    assert.deepEqual(ler(d), { ok: true, onboarding: true });
  });
});
