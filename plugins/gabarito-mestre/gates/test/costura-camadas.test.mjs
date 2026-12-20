/**
 * Costura das camadas (GM-31 T13, REQ-FIL-1, REQ-SES-1, REQ-POU-1): o mesmo diário, ou o mesmo processo, passa pelas camadas reais e elas concordam.
 * Cada teste roda os programas de verdade (`loop.mjs`, `stop-loop.mjs`, `painel.mjs`, `sombra.mjs`, `dist/guarda.js`, o cartão e a ponte do mod) como processos filhos.
 * SESSÃO REAL NUNCA: as "sessões" são processos node com nome `claude-*` (link para o node), com teto de vida, e o `claude` que cabe no PATH é o falso (`fixtures/gm31/claude`).
 *
 *   camadas-concordam-na-fila         8 cenários da fila: `loop.mjs proxima`/`fila listar`, o Stop, o painel e o núcleo (`dist/fila.js` + `proximaAcao`, o que o mod importa)
 *   camadas-concordam-na-copia        cópia sem posse recusada em 7 camadas; a dona passa; cópia de mesmo `sessionId` com a dona viva (2 processos reais)
 *   camadas-concordam-na-base-alta    base 205 mil e 150 mil com dúvida técnica aberta: `proxima`, Stop e `consultarRegraBaseAlta` (o programa real do mod)
 *   camadas-concordam-no-subcomando   todo subcomando novo, com a flag antes e depois: o que o CLI aceita como escrita a guarda nega a subagent
 *
 * MUTAÇÃO PRESCRITA: `test/mutacoes/gm31-t13.json` (T13c: `quemSeFora` deixa de mandar o `fora_da_regra` ao dono, em `dist/fila.js`).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as diario from '../dist/diario.js';
import * as fila from '../dist/fila.js';
import * as nucleo from '../dist/loop.js';
import { codigoPonte, contextoDaDecisao } from '../dist/pouso.js';
import { CONTEXTO_PADRAO } from '../dist/limite-contexto.js';
import * as V from '../dist/vaga.js';
import { ESPEC_DO_CLI } from '../scripts/loop.mjs';
import { consultarRegraBaseAlta } from '../../mod/gabarito.mjs';
import { montar, rodar } from './_adaptador-helpers.mjs';
import { CAPACIDADE_PADRAO, CONFIG_PADRAO, ambiente, comOrigin, grava, gravarBase, gravarContexto, proporArgs, relogioDe } from './_loop-cli-helpers.mjs';

const GATES = join(dirname(fileURLToPath(import.meta.url)), '..');
const PLUGIN = join(GATES, '..');
const LOOP = join(GATES, 'scripts', 'loop.mjs');
const STOP = join(GATES, 'scripts', 'stop-loop.mjs');
const PAINEL = join(GATES, 'scripts', 'painel.mjs');
const SOMBRA = join(GATES, 'scripts', 'sombra.mjs');
const GUARDA = join(GATES, 'dist', 'guarda.js');
const CARTAO = join(GATES, 'scripts', 'cartao-sessao.mjs');
const FAKE_BIN = join(GATES, 'test', 'fixtures', 'gm31');
const FAKE_GH = join(GATES, 'test', 'fixtures', 'gh');
const URL_DIARIO = pathToFileURL(join(GATES, 'dist', 'diario.js')).href;
const H = (c) => c.repeat(64);
const SHA = (n) => String(n).repeat(40).slice(0, 40);

// ═══ A fila: o mesmo diário nas quatro camadas ═══════════════════════════════════════════════════════════════════════════════════

const PLANO_COM_T4 = {
  entrega: 'GM-10', spec: 'docs/spec.md',
  tasks: [
    { id: 'T1', deps: [], arquivos: ['src/t1.txt'], reqs: ['REQ-A-1'] },
    { id: 'T2', deps: [], arquivos: ['src/t2.txt'], reqs: ['REQ-B-1'] },
    { id: 'T3', deps: [], arquivos: ['src/t3.txt'], reqs: ['REQ-C-1'] },
    { id: 'T4', deps: ['T3'], arquivos: ['src/t4.txt'], reqs: ['REQ-C-1'] },
  ],
};
const PLANO_SEM_T4 = { ...PLANO_COM_T4, tasks: PLANO_COM_T4.tasks.filter((t) => t.id !== 'T4') };
const SPEC = '# Spec\n\n**REQ-A-1** a.\n\n**REQ-B-1** b.\n\n**REQ-C-1** c.\n';

function novoAmb({ plano = PLANO_COM_T4, origin = null } = {}) {
  const amb = ambiente({ plano, config: { ...CONFIG_PADRAO, loop: { slots: 4 } }, capacidade: { ...CAPACIDADE_PADRAO, slots_max: 4 } });
  mkdirSync(join(amb.dir, 'docs'), { recursive: true });
  writeFileSync(join(amb.dir, 'docs', 'spec.md'), SPEC);
  if (origin !== null) comOrigin(amb, origin);
  return amb;
}
const TECNICA = (task = 'T3') => ['duvida.aberta', { texto: 'qual biblioteca de datas?', categoria: 'tecnica', opcoes: ['a', 'b'], task }];
const integrada = (t) => [['task.iniciada', { task: t, papel: 'implementador' }], ['task.concluida', { task: t, sha: SHA(1) }], ['task.iniciada', { task: t, papel: 'revisor' }],
  ['review.veredito', { task: t, veredito: 'APROVADO', rodada: 1, major: 0, blocker: 0 }], ['task.integrada', { task: t, sha: SHA(2) }]];
const aoTeto = (t, sha = 3) => [['task.iniciada', { task: t, papel: 'implementador' }], ['task.concluida', { task: t, sha: SHA(sha) }], ['task.iniciada', { task: t, papel: 'revisor' }],
  ['review.veredito', { task: t, veredito: 'REPROVADO', rodada: 1, major: 1, blocker: 0 }], ['task.iniciada', { task: t, papel: 'correcao' }], ['task.concluida', { task: t, sha: SHA(sha + 1) }],
  ['task.iniciada', { task: t, papel: 'revisor' }], ['review.veredito', { task: t, veredito: 'REPROVADO', rodada: 2, major: 1, blocker: 0 }]];
const ok = (amb, args) => {
  const r = amb.cli(args);
  assert.equal(r.rc, 0, `${args.join(' ')}: ${r.out}${r.err}`);
  return r;
};

/**
 * Os 8 cenários da spec. `esperado`: o item que a fila tem de ter, em TODAS as camadas (`resp`: quem decide; `tasks`: o que o item segura; `motivo`: por que é do dono, quando é).
 * `libera`/`julga`: as flags de `origin/HEAD` que o núcleo recebe, as mesmas que a config do cenário põe lá.
 */
const CENARIOS = [
  { nome: 'tecnica-na-t3', plano: PLANO_SEM_T4, monta: (a) => a.semear([TECNICA()]), esperado: { tipo: 'duvida', resp: 'sombra', tasks: ['T3'] } },
  { nome: 'tecnica-na-t3-com-t4-dependente', plano: PLANO_COM_T4, monta: (a) => a.semear([TECNICA()]), esperado: { tipo: 'duvida', resp: 'sombra', tasks: ['T3'] }, dependente: true },
  {
    nome: 'fora-da-regra', monta: (a) => a.semear([TECNICA(), ['fila.consultada', { item: 'loop:1', pergunta_hash: H('a') }],
      ['decisao.sombra', { pergunta_hash: H('a'), task: 'T3', resposta: 'a spec não cobre', arquivo: 'x.md', pergunta_enviesada: false, fora_da_regra: true }]]),
    esperado: { tipo: 'duvida', resp: 'dono', tasks: ['T3'], motivo: 'fora_da_regra' },
  },
  {
    nome: 'duas-falhas-da-sombra', monta: (a) => a.semear([TECNICA(), ['fila.consultada', { item: 'loop:1', pergunta_hash: H('a') }], ['sombra.falhou', { pergunta_hash: H('a'), motivo: 'sem resposta' }],
      ['fila.consultada', { item: 'loop:1', pergunta_hash: H('b') }], ['sombra.falhou', { pergunta_hash: H('b'), motivo: 'sem resposta' }]]),
    esperado: { tipo: 'duvida', resp: 'dono', tasks: ['T3'], motivo: 'sombra_falhou' },
  },
  {
    nome: 'teto-com-a-sombra', origin: { sombra: { libera_teto: true } }, libera: true,
    monta: (a) => a.semear([...integrada('T1'), ...integrada('T2'), ...aoTeto('T3')]), esperado: { tipo: 'teto', resp: 'sombra', tasks: ['T3'] },
  },
  {
    nome: 'operacao-falhada', monta: (a) => a.semear([['operacao.falhou', { comando: 'abrir T3', motivo: 'worktree_falhou: x', task: 'T3' }]]),
    esperado: { tipo: 'operacao', resp: 'orquestrador', tasks: ['T3'] },
  },
  {
    nome: 'emenda-com-rejeitar', origin: { sombra: { julga_emendas: true } }, julga: true,
    monta: (a) => {
      ok(a, proporArgs(a));
      a.semear([['fila.consultada', { item: 'emendas:1', pergunta_hash: H('e') }],
        ['decisao.sombra', { pergunta_hash: H('e'), req: 'REQ-A-1', resposta: 'rejeitar', arquivo: 'e.md', pergunta_enviesada: false, fontes: ['docs/spec.md:3'], emenda_seq: 1, julgamento: 'rejeitar' }]]);
    },
    esperado: { tipo: 'emenda', resp: 'sombra', tasks: ['T1'], comando: 'loop.mjs emenda julgar 1 rejeitar' },
  },
  {
    nome: 'duvida-recategorizada', monta: (a) => a.semear([['duvida.aberta', { texto: 'qual regra vale?', categoria: 'regra_negocio', opcoes: ['sim', 'não'], task: 'T3' }],
      ['decisao.sombra', { pergunta_hash: H('a'), task: 'T3', resposta: 'a dúvida é técnica', arquivo: 'r.md', pergunta_enviesada: false, fontes: ['docs/spec.md:3'], categoria_errada: true }],
      ['duvida.recategorizada', { duvida: 'loop:1', pergunta_hash: H('a'), categoria: 'tecnica' }]]),
    esperado: { tipo: 'duvida', resp: 'sombra', tasks: ['T3'] },
  },
];

const stopDe = (amb, sessao = 'S1') => {
  const r = spawnSync(process.execPath, [STOP], { cwd: amb.dir, input: JSON.stringify({ session_id: sessao, cwd: amb.dir, background_tasks: [] }), encoding: 'utf8', env: { ...amb.env, CLAUDE_PROJECT_DIR: amb.dir } });
  assert.equal(r.status, 0, r.stderr);
  const j = r.stdout.trim() === '' ? {} : JSON.parse(r.stdout);
  return { ...j, texto: `${j.reason ?? ''}\n${j.systemMessage ?? ''}` };
};
const painelDe = (amb) => {
  const r = spawnSync(process.execPath, [PAINEL, 'estado'], { cwd: amb.dir, encoding: 'utf8', env: { ...amb.env, CLAUDE_PROJECT_DIR: amb.dir } });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout).estado;
};
/** Quem age num comando do Stop: o da Sombra, ou o orquestrador (com a Sombra, só quando ele executa a decisão dela). */
const quemDoComando = (cmd) => (/^sombra\.mjs /.test(cmd) || /^loop\.mjs (emenda julgar|liberar) /.test(cmd) ? 'sombra' : 'orquestrador');

/** Camada 1: `loop.mjs proxima` e `fila listar`. Item do dono não vem em `itens[]` do `resolver`: vem em `fila listar`, e a task dele fica fora do despacho. */
function viaCli(amb) {
  const p = ok(amb, ['proxima', '--sessao', 'S1', '--vivos', '0']).j;
  const l = ok(amb, ['fila', 'listar']).j;
  const daSombraOuDoOrq = p.acao.tipo === 'resolver' ? p.acao.itens : [];
  const doDono = l.itens.filter((i) => i.responsavel === 'dono');
  const itens = [...daSombraOuDoOrq, ...doDono].map((i) => ({ id: i.id, tipo: i.tipo, resp: i.responsavel, tasks: [...i.tasks], comando: i.comando, motivo: i.motivo }));
  const oferecidas = new Set([...(p.acao.itens ?? []).map((i) => i.task), ...(p.acao.junto?.itens ?? []).map((i) => i.task)].filter(Boolean));
  return { itens, oferecidas, tipo: p.acao.tipo, junto: p.acao.junto?.tipo ?? null, lote: p.lote };
}
/** Camada 2: o texto do Stop. Item da Sombra e do orquestrador vêm com o comando; o do dono não é cobrado do orquestrador (nem a task dele). */
function viaStop(amb) {
  const s = stopDe(amb);
  const linhas = [...s.texto.matchAll(/(loop:\d+|emendas:\d+) \((\w+) ([^,)]*), (\w+)\): ([^\n]*?)(?:\.(?:\s|$))/g)];
  const itens = linhas.map((m) => {
    const cmd = m[5].split(' ou ')[0];
    return { id: m[1], tipo: m[2], tasks: m[3].split(' ').filter(Boolean), resp: quemDoComando(cmd), comando: cmd };
  });
  return { itens, decision: s.decision, texto: s.texto };
}
/** Camada 3: o painel. `fila.orquestrador` conta os itens da Sombra e do orquestrador; o item do dono vira a `pergunta` com o motivo. */
function viaPainel(amb) {
  const e = painelDe(amb);
  assert.ok(e.fila !== undefined && e.fila !== null, 'o painel traz a fila');
  return { orquestrador: e.fila.orquestrador, pergunta: e.pergunta, perguntasMais: e.perguntasMais };
}
/** Camada 4: o núcleo que o mod importa (`dist/loop.js`) e a fila pura (`dist/fila.js`) sobre o mesmo diário. */
function viaNucleo(amb, plano, c) {
  const evs = diario.ler(amb.entregas);
  const itens = fila.filaDe(plano, evs, { liberaTeto: c.libera === true, julgaEmendas: c.julga === true, vivos: 0, sessao: 'S1' })
    .map((i) => ({ id: i.id, tipo: i.tipo, resp: i.responsavel, tasks: [...i.tasks], comando: i.comando, motivo: i.motivo }));
  const ord = nucleo.ordenar(evs);
  assert.equal(ord.ok, true, 'o diário do cenário está em ordem');
  const acao = nucleo.proximaAcao(plano, ord.eventos, { slots: 4, percent: null, x: 50, pausado: false, vivos: 0, tokens: null, tetoTokens: null, podePousar: true, pousoPendente: false });
  return { itens, acao };
}

test('camadas-concordam-na-fila: 8 cenários no mesmo diário; `proxima`, Stop, painel e o núcleo dão o mesmo responsável, a mesma task segurada e o mesmo "quem decide"', () => {
  assert.equal(CENARIOS.length, 8);
  for (const c of CENARIOS) {
    const plano = c.plano ?? PLANO_COM_T4;
    const amb = novoAmb({ plano, origin: c.origin ?? null });
    c.monta(amb);
    const e = c.esperado;
    const donoDoItem = e.resp === 'dono';
    const rotulo = c.nome;
    // o núcleo: 1 item, com a tabela do cenário
    const nu = viaNucleo(amb, plano, c);
    assert.equal(nu.itens.length, 1, `${rotulo}: núcleo ${JSON.stringify(nu.itens)}`);
    const [item] = nu.itens;
    assert.deepEqual([item.tipo, item.resp, item.tasks], [e.tipo, e.resp, e.tasks], `${rotulo}: núcleo`);
    if (e.motivo !== undefined) assert.equal(item.motivo, e.motivo, `${rotulo}: motivo no núcleo`);
    const cli = viaCli(amb);
    const stop = viaStop(amb);
    const painel = viaPainel(amb);
    // `loop.mjs`: o mesmo item, o mesmo id, o mesmo responsável e a mesma task segurada
    assert.equal(cli.itens.length, 1, `${rotulo}: loop.mjs ${JSON.stringify(cli.itens)}`);
    assert.deepEqual([cli.itens[0].id, cli.itens[0].tipo, cli.itens[0].resp, cli.itens[0].tasks], [item.id, e.tipo, e.resp, e.tasks], `${rotulo}: proxima/fila listar`);
    if (e.motivo !== undefined) assert.equal(cli.itens[0].motivo, e.motivo, `${rotulo}: motivo no CLI`);
    for (const t of e.tasks) assert.equal(cli.oferecidas.has(t), false, `${rotulo}: a task segurada ${t} não é despachada`);
    // o Stop: item da Sombra e do orquestrador é cobrado com o comando e o mesmo responsável; o do dono nunca é cobrado dele
    if (donoDoItem) {
      assert.deepEqual(stop.itens, [], `${rotulo}: o Stop não cobra o item do dono`);
      assert.doesNotMatch(stop.texto, new RegExp(`${item.id}|sombra\\.mjs perguntar`), `${rotulo}: nem pede a Sombra`);
      assert.equal(stop.decision, 'block', `${rotulo}: o resto do loop segue`);
      for (const t of e.tasks) assert.doesNotMatch(stop.reason ?? stop.texto, new RegExp(`despache ${t}\\b`), `${rotulo}: o Stop não manda despachar a task segurada`);
    } else {
      assert.equal(stop.itens.length, 1, `${rotulo}: Stop ${stop.texto}`);
      assert.deepEqual([stop.itens[0].id, stop.itens[0].tipo, stop.itens[0].resp, stop.itens[0].tasks], [item.id, e.tipo, e.resp, e.tasks], `${rotulo}: Stop`);
      if (e.comando !== undefined) assert.equal(stop.itens[0].comando, e.comando, `${rotulo}: o Stop traz o comando exato`);
      assert.equal(stop.decision, 'block', `${rotulo}: a fila do orquestrador bloqueia 1 vez`);
    }
    // o painel
    if (donoDoItem) {
      assert.equal(painel.orquestrador, 0, `${rotulo}: nada para o orquestrador`);
      assert.deepEqual([painel.pergunta?.id, painel.pergunta?.motivo], [item.id, e.motivo], `${rotulo}: o painel mostra ao dono o mesmo item`);
    } else {
      assert.equal(painel.orquestrador, 1, `${rotulo}: o painel conta o item`);
      assert.equal(painel.pergunta, null, `${rotulo}: nada é do dono`);
    }
    // o núcleo que o mod importa não oferece a task segurada nem para o loop por causa dela
    const oferecidas = nu.acao.tipo === 'despachar' ? nu.acao.itens.map((i) => i.task) : [];
    if (e.tipo === 'teto') {
      // o núcleo puro ainda para no teto; quem diz que a Sombra decide é `sombraDecideOTeto`, a regra que o mod e o Stop consultam (gabarito.mjs:639): ela concorda com a fila
      assert.deepEqual([nu.acao.tipo, nu.acao.motivo, nu.acao.task], ['parar', 'teto_rodadas', e.tasks[0]], `${rotulo}: ${JSON.stringify(nu.acao).slice(0, 200)}`);
      assert.equal(nucleo.sombraDecideOTeto(plano, nucleo.ordenar(diario.ler(amb.entregas)).eventos, e.tasks[0], c.libera === true), e.resp === 'sombra', `${rotulo}: sombraDecideOTeto`);
    } else assert.notEqual(nu.acao.tipo, 'parar', `${rotulo}: ${JSON.stringify(nu.acao).slice(0, 200)}`);
    if (['duvida'].includes(e.tipo)) for (const t of e.tasks) assert.equal(oferecidas.includes(t), false, `${rotulo}: proximaAcao não despacha ${t}`);
    // com a T4 dependente da T3 segurada: ninguém despacha a T4 nem para o loop por `nao_conseguiu`
    if (c.dependente === true) {
      assert.equal(oferecidas.includes('T4'), false, `${rotulo}: núcleo`);
      assert.equal(cli.oferecidas.has('T4'), false, `${rotulo}: CLI`);
      assert.ok(cli.tipo !== 'parar' && cli.junto !== 'parar', `${rotulo}: o CLI não para`);
      assert.doesNotMatch(stop.texto, /T4|parou|nao_conseguiu/, `${rotulo}: Stop`);
    }
  }
});

// ═══ A cópia: as camadas leem a mesma tabela de identidade ═══════════════════════════════════════════════════════════════════════

const SERVIDOR = `
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
const ttl = setTimeout(() => process.exit(0), 100000);
const rl = createInterface({ input: process.stdin });
rl.on('close', () => process.exit(0));
rl.on('line', (l) => {
  const req = JSON.parse(l);
  const p = spawn(req.cmd, req.args, { env: req.env, cwd: req.cwd, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = ''; let err = '';
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { err += d; });
  p.on('close', (rc) => process.stdout.write(JSON.stringify({ rid: req.rid, rc, out, err: err.slice(0, 3000) }) + '\\n'));
  p.stdin.end(req.input ?? '');
});
void ttl;
`;

/** Uma "sessão claude": processo node com nome `claude-*`; o que roda por `exec` é filho dele. */
class Claude {
  constructor(cen, nome) {
    const link = join(cen.bin, nome);
    if (!existsSync(link)) symlinkSync(process.execPath, link);
    this.p = spawn(link, [cen.servidor], { stdio: ['pipe', 'pipe', 'inherit'], env: { PATH: process.env.PATH } });
    this.pid = this.p.pid;
    this.vivo = true;
    this.pendentes = new Map();
    this.n = 0;
    this.saiu = new Promise((resolve) => this.p.on('exit', () => { this.vivo = false; resolve(); }));
    createInterface({ input: this.p.stdout }).on('line', (l) => {
      const r = JSON.parse(l);
      this.pendentes.get(r.rid)?.(r);
      this.pendentes.delete(r.rid);
    });
    cen.sessoes.push(this);
  }

  async exec({ cmd = process.execPath, args = [], env, input = '', cwd }) {
    const rid = ++this.n;
    return new Promise((resolve, falha) => {
      const t = setTimeout(() => falha(new Error(`sessão sem resposta: ${args.join(' ').slice(0, 120)}`)), 60000);
      this.pendentes.set(rid, (x) => { clearTimeout(t); resolve(x); });
      this.p.stdin.write(`${JSON.stringify({ rid, cmd, args, env, input, cwd })}\n`);
    });
  }
}

const PLANO_DA_COPIA = { entrega: 'GM-10', tasks: [{ id: 'T1', deps: [], arquivos: ['a.ts'] }] };

function cenario() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'gm31-t13c-')));
  const cen = {
    base, estado: join(base, 'estado'), bin: join(base, 'bin'), home: join(base, 'home'), servidor: join(base, 'servidor.mjs'), conta: join(base, 'conta'),
    plugin: join(base, 'plugin'), sessoes: [], repo: montar({ branch: 'wt/GM-10-8' }),
  };
  for (const d of [cen.estado, cen.bin, cen.home, cen.conta, join(cen.plugin, '.claude-plugin'), join(cen.repo, '.harness', 'entregas', 'GM-10')]) mkdirSync(d, { recursive: true });
  writeFileSync(join(cen.plugin, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'gabarito-mestre', version: '1.1.0' }));
  writeFileSync(join(cen.repo, '.harness', 'entregas', 'GM-10', 'plano.json'), JSON.stringify(PLANO_DA_COPIA));
  writeFileSync(cen.servidor, SERVIDOR);
  // o `claude` que cabe no PATH é o falso: sessão real nunca em teste
  assert.equal(`${FAKE_BIN}:${process.env.PATH}`.split(':').find((d) => existsSync(join(d, 'claude'))), FAKE_BIN);
  cen.claude = (nome) => new Claude(cen, nome);
  cen.env = ({ token, extra = {} } = {}) => ({
    PATH: `${FAKE_BIN}:${FAKE_GH}:${process.env.PATH}`, GH_MODO: 'ok', HOME: cen.home, TMPDIR: base, CLAUDE_PLUGIN_ROOT: PLUGIN, CLAUDE_PROJECT_DIR: cen.repo, GABARITO_ESTADO_DIR: cen.estado,
    GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GABARITO_INSTALLED_PLUGINS: '/nao/existe.json',
    ...(token === undefined ? {} : { GABARITO_VAGA: 'vaga-a', GABARITO_VAGA_TOKEN: token }), ...extra,
  });
  cen.limpar = async () => { for (const s of cen.sessoes) { try { process.kill(s.pid, 'SIGKILL'); } catch { /* já saiu */ } } await Promise.all(cen.sessoes.map((s) => s.saiu)); };
  return cen;
}
async function caso(fn) {
  const cen = cenario();
  try { await fn(cen); } finally { await cen.limpar(); }
}

function reservar(cen) {
  const token = randomBytes(24).toString('hex');
  const r = V.mudarReserva('vaga-a', { GABARITO_ESTADO_DIR: cen.estado }, () => ({
    token, nome: 'GM-99 validação', entrega: 'GM-99', em: Date.now(), prazo: Date.now() + 600000, tentativas: 1, ids: [],
    regente: { sessao: 'regente-1', pid: process.pid, inicio: V.inicioDoProcesso(process.pid), entrega: 'GM-99', repo: cen.repo, conta: cen.conta },
  }));
  assert.equal(r.ok && r.mudou, true);
  return token;
}
const json = (txt) => {
  const linhas = txt.split('\n').filter((l) => l.startsWith('{'));
  return linhas.length === 0 ? null : JSON.parse(linhas[0]);
};
const sentido = (cen, S, token, args, input = '', extra = {}) => S.exec({ args, cwd: cen.repo, env: cen.env({ token, extra }), input });
let nGuarda = 0;

/** As 7 camadas, uma por programa, rodadas como filhas de `S`. Cada uma devolve `{recusada, ...}` pela regra própria dela. */
async function sete(cen, S, token, sessao) {
  const guarda = await sentido(cen, S, token, [GUARDA], JSON.stringify({ tool_name: 'Write', tool_input: { file_path: join(cen.repo, 'x.txt'), content: 'x' }, permission_mode: 'default', session_id: `t13-${process.pid}-${++nGuarda}`, cwd: cen.repo }));
  const g = json(guarda.out);
  const loop = await sentido(cen, S, token, [LOOP, 'proxima', '--vivos', '0']);
  const sombra = await sentido(cen, S, token, [SOMBRA, 'perguntar', '--duvida', 'loop:1']);
  const stop = await sentido(cen, S, token, [STOP], JSON.stringify({ session_id: 'S1', cwd: cen.repo, background_tasks: [] }));
  const cartao = await sentido(cen, S, token, [CARTAO, '--hook', '--root', cen.repo, '--plugin-root', cen.plugin, '--agora', '2026-12-18T12:00:00Z'], JSON.stringify({ session_id: sessao, source: 'resume' }), { GABARITO_PID_RAIZ: String(S.pid) });
  const medir = await sentido(cen, S, token, [PAINEL, 'medir', '--agentes'], JSON.stringify({ session_id: sessao, agentes: [] }));
  const ponte = await sentido(cen, S, token, ['--input-type=module', '-e', codigoPonte(URL_DIARIO)], JSON.stringify({ op: 'dir', cwd: cen.repo, sessao: 'p13-1' }));
  return {
    guarda: { recusada: g?.hookSpecificOutput?.permissionDecision === 'deny' && /sessão de vaga sem posse/.test(g.hookSpecificOutput.permissionDecisionReason) },
    loop: { recusada: json(loop.out)?.erro === 'sessao_sem_posse', j: json(loop.out) },
    sombra: { recusada: json(sombra.out)?.erro === 'sessao_sem_posse', j: json(sombra.out) },
    stop: { recusada: /sem posse/.test(json(stop.out)?.systemMessage ?? '') && json(stop.out)?.decision === undefined, j: json(stop.out) },
    cartao: { recusada: /^sessão recusada: a vaga vaga-a já tem dona; encerre$/.test(json(cartao.out)?.hookSpecificOutput?.additionalContext?.split('\n')[0] ?? ''), j: json(cartao.out) },
    medir: { recusada: JSON.stringify(json(medir.out)?.falhas) === '["sessao_sem_posse"]', j: json(medir.out) },
    ponte: { recusada: json(ponte.out)?.recusada === true && json(ponte.out)?.identificada === false, j: json(ponte.out) },
    saidas: [guarda, loop, sombra, stop, cartao, medir, ponte].map((x) => x.out + x.err).join('\n'),
  };
}
const CAMADAS = ['guarda', 'loop', 'sombra', 'stop', 'cartao', 'medir', 'ponte'];
const todasRecusam = (r, rotulo, token) => {
  for (const k of CAMADAS) assert.equal(r[k].recusada, true, `${rotulo}: ${k} deveria recusar: ${JSON.stringify(r[k].j ?? r[k]).slice(0, 300)}`);
  assert.ok(!r.saidas.includes(token), `${rotulo}: o token nunca sai`);
};
const nenhumaRecusa = (r, rotulo) => {
  for (const k of CAMADAS) assert.equal(r[k].recusada, false, `${rotulo}: ${k} não deveria recusar a dona: ${JSON.stringify(r[k].j ?? r[k]).slice(0, 300)}`);
  // a dona trabalha de verdade: o Stop dela segue a regra normal e a ponte identifica a entrega
  assert.equal(r.stop.j?.decision, 'block', `${rotulo}: o Stop da dona bloqueia`);
  assert.deepEqual([r.ponte.j.ok, r.ponte.j.identificada, r.ponte.j.entrega], [true, true, 'GM-10'], `${rotulo}: ponte`);
  assert.notEqual(r.loop.j?.erro, 'sessao_sem_posse', `${rotulo}: loop.mjs`);
  assert.notEqual(r.sombra.j?.erro, 'sessao_sem_posse', `${rotulo}: sombra.mjs`);
};
/** Tudo o que há em `.harness` (caminho relativo → bytes). */
function fotografia(raiz) {
  const dir = join(raiz, '.harness');
  const out = {};
  const anda = (d) => { for (const nome of readdirSync(d)) { const p = join(d, nome); if (statSync(p).isDirectory()) anda(p); else out[p.slice(dir.length)] = readFileSync(p, 'utf8'); } };
  if (existsSync(dir)) anda(dir);
  return out;
}

test('camadas-concordam-na-copia: sem posse ⇒ recusada pela guarda, `loop.mjs`, `sombra.mjs`, o Stop, o cartão, `painel.mjs medir` e a ponte do mod; a dona passa em todas; a cópia de mesmo sessionId com a dona viva (2 processos) também', async () => {
  await caso(async (cen) => {
    const token = reservar(cen);
    const SESSAO = 'dona1111-aaaa';
    // a dona: o hook de início (cartão, `startup`) cria a posse; o processo `claude-d1` é ela
    const D = cen.claude('claude-d1');
    const ini = await sentido(cen, D, token, [CARTAO, '--hook', '--root', cen.repo, '--plugin-root', cen.plugin, '--agora', '2026-12-18T12:00:00Z'], JSON.stringify({ session_id: SESSAO, source: 'startup' }), { GABARITO_PID_RAIZ: String(D.pid) });
    assert.match(json(ini.out).hookSpecificOutput.additionalContext, /^GABARITO/, 'a dona recebe o cartão');
    // 1) token sem posse: outro processo, outra conversa, com a dona ainda viva
    const antes = fotografia(cen.repo);
    const posse = readFileSync(join(cen.estado, readdirSync(cen.estado).find((n) => /\.posse\./.test(n))), 'utf8');
    const C = cen.claude('claude-c1');
    todasRecusam(await sete(cen, C, token, 'estranha5-eeee'), 'token sem posse', token);
    // 2) a cópia com o MESMO sessionId da dona, a dona viva: recusada em todas, sem mexer na posse nem no repositório
    todasRecusam(await sete(cen, C, token, SESSAO), 'cópia de mesmo sessionId', token);
    assert.equal(readFileSync(join(cen.estado, readdirSync(cen.estado).find((n) => /\.posse\./.test(n))), 'utf8'), posse, 'a cópia não mexe na posse');
    assert.deepEqual(fotografia(cen.repo), antes, 'a cópia não grava nada no repositório (diário, contador, painel-medir)');
    // 3) a dona, logo depois: passa nas 7
    nenhumaRecusa(await sete(cen, D, token, SESSAO), 'dona');
    // 4) sem token (sem vaga) nada muda de comportamento, ainda que o processo seja o da cópia
    const livre = await sentido(cen, C, undefined, [LOOP, 'proxima', '--vivos', '0']);
    assert.notEqual(json(livre.out)?.erro, 'sessao_sem_posse');
  });
});

// ═══ A base alta: a fila e o pouso concordam ═════════════════════════════════════════════════════════════════════════════════════

const regraDoMod = (amb, plano, base, tokens) => {
  const evs = diario.ler(amb.entregas);
  const ord = nucleo.ordenar(evs);
  const leitura = { percent: (tokens * 100) / 1_000_000, tokens, janela: 1_000_000, base };
  const dec = contextoDaDecisao(ord.eventos, 'S2', leitura, 50, CONTEXTO_PADRAO);
  const sinais = { slots: 4, percent: dec.percent, x: dec.x, pausado: false, vivos: 0, tokens: null, tetoTokens: null, podePousar: true, pousoPendente: false };
  const acao = nucleo.proximaAcao(plano, ord.eventos, sinais);
  const semTeto = nucleo.proximaAcao(plano, ord.eventos, { ...sinais, percent: null });
  const consulta = consultarRegraBaseAlta({ pluginRoot: PLUGIN, acao, semTeto, baseAlta: dec.baseAlta, config: CONTEXTO_PADRAO });
  assert.notEqual(consulta, null, 'a consulta da regra monta');
  const r = spawnSync(process.execPath, consulta.argv.slice(1), { input: consulta.stdin, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return { acaoDoMod: acao, regra: JSON.parse(r.stdout.trim()).acao };
};

test('camadas-concordam-na-base-alta: base 205 mil (no limite) e 150 mil, com dúvida técnica aberta; `proxima`, Stop e a regra que o mod consulta concordam: item da Sombra na 1ª, `pousar` na 2ª', () => {
  const plano = { entrega: 'GM-10', tasks: [{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }, { id: 'T3', deps: [], arquivos: ['src/t3.txt'] }] };
  for (const base of [205_000, 150_000]) {
    const amb = ambiente({ plano, config: { ...CONFIG_PADRAO, loop: { slots: 4 } }, capacidade: { ...CAPACIDADE_PADRAO, slots_max: 4 } });
    amb.semear([...integrada('T1'), TECNICA('T3')]);
    // duas conversas seguidas com base alta, sem task entre elas (a fronteira repetida); a base de agora é a do caso
    grava(amb, relogioDe(), [['S1', 'contexto.base_alta', { base, limite: 200_000, janela: 1_000_000 }], ['S2', 'contexto.base_alta', { base, limite: 200_000, janela: 1_000_000 }]]);
    gravarContexto(amb, 'S2', { tokens: 205_000, janela: 1_000_000 });
    gravarBase(amb, 'S2', base, 1_000_000);
    const p = ok(amb, ['proxima', '--sessao', 'S2', '--vivos', '0']).j.acao;
    const stop = stopDe(amb, 'S2');
    const mod = regraDoMod(amb, plano, base, 205_000);
    if (base === 205_000) {
      // base no limite: pousar de novo não resolve. A pergunta à Sombra vem primeiro, e a task nova (implementador) fica parada nas três camadas
      assert.equal(p.tipo, 'resolver', `base ${base}: ${JSON.stringify(p).slice(0, 300)}`);
      assert.deepEqual([p.itens[0].responsavel, p.itens[0].tasks, p.itens[0].comando], ['sombra', ['T3'], `sombra.mjs perguntar --duvida ${p.itens[0].id}`]);
      assert.equal(p.junto.tipo, 'parar');
      assert.equal(p.junto.motivo, 'contexto_base_alto');
      assert.equal(stop.decision, 'block', `base ${base}: ${stop.texto}`);
      assert.match(stop.reason, new RegExp(`sombra\\.mjs perguntar --duvida ${p.itens[0].id}`));
      assert.deepEqual([mod.regra.tipo, mod.regra.motivo], ['parar', 'contexto_base_alto'], 'a regra do mod também não solta implementador');
    } else {
      // base abaixo do limite: o pouso resolve, e ele vem antes da fila nas três camadas
      assert.equal(p.tipo, 'pousar', `base ${base}: ${JSON.stringify(p).slice(0, 300)}`);
      assert.match(stop.systemMessage ?? '', /aguardando o pouso do mod/, `base ${base}: ${stop.texto}`);
      assert.doesNotMatch(stop.texto, /sombra\.mjs perguntar/, 'o Stop não pede a Sombra antes do pouso');
      assert.equal(mod.regra.tipo, 'pousar', 'a regra do mod pousa');
      assert.equal(mod.acaoDoMod.tipo, 'pousar');
    }
  }
});

// ═══ O subcomando: o que o CLI aceita como escrita, a guarda nega a subagent ═════════════════════════════════════════════════════════

test('camadas-concordam-no-subcomando: para cada subcomando novo de `fila`, `vaga` e `sessao`, com a flag antes e depois, tudo o que o CLI aceita como escrita a guarda nega a subagent', () => {
  const repo = montar({ branch: 'feat/GM-99-x' });
  const estado = mkdtempSync(join(tmpdir(), 'gm31-t13s-'));
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'gm31-t13r-')));
  const subs = [['fila', ESPEC_DO_CLI.fila.subs], ['vaga', ESPEC_DO_CLI.vaga.subs], ['sessao', ESPEC_DO_CLI.sessao.subs]];
  assert.deepEqual(subs.map(([c, l]) => [c, [...l].sort()]), [['fila', ['listar', 'resolver']], ['vaga', ['listar', 'registrar']], ['sessao', ['abrir', 'assumir', 'fechar', 'recuperar']]], 'a lista de subcomandos do CLI é a da spec');
  const LEITURAS = new Set(['fila listar', 'vaga listar']);
  const escrita = (cmd, sub) => !LEITURAS.has(`${cmd} ${sub}`);
  const env = { ...process.env, PATH: `${FAKE_BIN}:${process.env.PATH}`, GABARITO_ESTADO_DIR: estado, FAKE_CLAUDE_DIR: mkdtempSync(join(tmpdir(), 'gm31-t13f-')), HOME: dir, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' };
  delete env.GABARITO_VAGA_TOKEN;
  delete env.GABARITO_VAGA;
  assert.equal(env.PATH.split(':').find((d) => existsSync(join(d, 'claude'))), FAKE_BIN);
  const cliAceita = (args) => {
    const r = spawnSync(process.execPath, [LOOP, ...args], { cwd: dir, encoding: 'utf8', env });
    let j = null;
    try { j = JSON.parse(r.stdout.trim().split('\n').at(-1)); } catch { /* fica null */ }
    return { uso: r.status === 2 && j?.erro === 'uso', rc: r.status, j };
  };
  const guardaNega = (command) => {
    const r = rodar(repo, 'Bash', { command }, { agent_id: 'sub1' });
    return r.decisao === 'deny' && /registro da conversa só pelo orquestrador/.test(r.motivo);
  };
  // argumentos mínimos por subcomando; a flag `--entrega` é de todos (ESPEC)
  const ARGS = { 'fila listar': [], 'fila resolver': ['loop:1', '--resultado', 'x'], 'vaga listar': [], 'vaga registrar': ['vaga-a', '--raiz', dir], 'sessao abrir': ['vaga-a', '--entrega', 'GM-99', '--assunto', 'x'], 'sessao recuperar': ['vaga-a'], 'sessao fechar': ['vaga-a'], 'sessao assumir': ['vaga-a'] };
  let vistos = 0;
  for (const [cmd, lista] of subs) {
    for (const sub of lista) {
      const resto = ARGS[`${cmd} ${sub}`];
      assert.ok(resto !== undefined, `${cmd} ${sub}: sem argumentos de teste`);
      const flag = ['--entrega', 'GM-99'];
      const formas = {
        depois: [cmd, sub, ...resto, ...(resto.includes('--entrega') ? [] : flag)],
        antes: [cmd, ...flag, sub, ...resto.filter((x, i) => !(resto[i - 1] === '--entrega' || x === '--entrega'))],
      };
      for (const [posicao, args] of Object.entries(formas)) {
        const r = cliAceita(args);
        const aceitaComoEscrita = !r.uso && escrita(cmd, sub);
        const nega = guardaNega(`node scripts/loop.mjs ${args.join(' ')}`);
        vistos += 1;
        if (posicao === 'antes') {
          assert.equal(r.uso, true, `${cmd} ${sub}: o subcomando vem primeiro, a flag antes é uso (rc 2): ${JSON.stringify(r.j)}`);
          assert.equal(nega, true, `${cmd} ${sub} com a flag antes: a guarda nega mesmo assim (a flag não esconde o subcomando)`);
        }
        if (aceitaComoEscrita) assert.equal(nega, true, `${cmd} ${sub} (flag ${posicao}): o CLI aceita como escrita (${JSON.stringify(r.j)?.slice(0, 120)}) e a guarda tem de negar`);
        if (!escrita(cmd, sub) && posicao === 'depois') assert.equal(nega, false, `${cmd} ${sub}: a leitura segue liberada`);
      }
    }
  }
  assert.equal(vistos, 16, 'os 8 subcomandos, com a flag antes e depois');
  // GM-27 T1 (REQ-SEG-1): a lista fechada do papel vale para TODO comando do CLI, não só as 3 famílias da GM-31: o que o CLI tem e não é consulta, a guarda nega
  const negaOuLe = (command) => {
    const r = rodar(repo, 'Bash', { command }, { agent_id: 'sub1' });
    return r.decisao === 'deny' && /registro da conversa só pelo orquestrador|fora da lista do papel/.test(r.motivo);
  };
  for (const cmd of Object.keys(ESPEC_DO_CLI)) {
    const consulta = cmd === 'aprendizados';
    assert.equal(negaOuLe(`node scripts/loop.mjs ${cmd}`), !consulta, `${cmd}: ${consulta ? 'consulta segue' : 'a guarda nega a subagent'}`);
  }
  assert.equal(negaOuLe('node scripts/loop.mjs aprendizados --exportar'), true, 'aprendizados --exportar regrava o arquivo: negado');
});

// ═══ O item do dono: onde aparece e o que o texto diz (T13 r1, MAJOR) ════════════════════════════════════════════════════════════

/** Plano de 1 task só: com a T3 segurada nada mais despacha, e o `acao` do `proxima` mostra o que o item causa. */
const PLANO_SO_T3 = { entrega: 'GM-10', spec: 'docs/spec.md', tasks: [{ id: 'T3', deps: [], arquivos: ['src/t3.txt'], reqs: ['REQ-C-1'] }] };
const FRASE_ANEXO_ONDE = 'Dúvida e operação do dono não vêm em `itens[]` nem no `lote`: aparecem em `loop.mjs fila listar` e no painel; teto e emenda do dono saem também no `lote`.';
const FRASE_ANEXO_ESPERAR = '`esperar` com `motivo: fila` quer dizer isso: rode `fila listar`, leve ao dono e siga o que estiver livre.';
const FRASE_CHANGELOG_ONDE = 'Dúvida e operação do dono aparecem em `loop.mjs fila listar` e no painel, não no `lote` (`esperar` com motivo `fila` quer dizer isso); teto e emenda do dono saem também no `lote`.';

test('fila-item-do-dono-onde-aparece: pelo `loop.mjs` real, a dúvida (custo e técnica com fora_da_regra) e a operação do dono só saem em `fila listar` e `esperar{fila}`; teto e emenda do dono saem também no `lote`; o anexo e o CHANGELOG dizem isso', () => {
  const casos = [
    { nome: 'duvida-custo', monta: (a) => a.semear([['duvida.aberta', { texto: 'quanto custa?', categoria: 'custo', opcoes: ['a', 'b'], task: 'T3' }]]), tipo: 'duvida', motivo: 'custo', noLote: false, acao: ['esperar', 'fila'] },
    { nome: 'tecnica-fora-da-regra', monta: (a) => a.semear([TECNICA(), ['fila.consultada', { item: 'loop:1', pergunta_hash: H('a') }],
      ['decisao.sombra', { pergunta_hash: H('a'), task: 'T3', resposta: 'a spec não cobre', arquivo: 'x.md', pergunta_enviesada: false, fora_da_regra: true }]]), tipo: 'duvida', motivo: 'fora_da_regra', noLote: false, acao: ['esperar', 'fila'] },
    { nome: 'operacao-2-falhas', monta: (a) => a.semear([['operacao.falhou', { comando: 'sombra perguntar T3', motivo: 'rc 1', task: 'T3' }],
      ['operacao.falhou', { comando: 'sombra perguntar T3', motivo: 'rc 1', task: 'T3' }]]), tipo: 'operacao', motivo: 'comando_falhou', noLote: false, acao: ['esperar', 'fila'] },
    { nome: 'teto', monta: (a) => a.semear(aoTeto('T3')), tipo: 'teto', motivo: 'teto_esgotado', noLote: true, acao: ['parar', 'teto_rodadas'] },
    { nome: 'emenda', monta: (a) => ok(a, proporArgs(a, { req: 'REQ-C-1' })), tipo: 'emenda', motivo: 'julga_emendas_desligado', noLote: true, acao: ['esperar', 'emenda'] },
  ];
  for (const c of casos) {
    const amb = novoAmb({ plano: PLANO_SO_T3 });
    c.monta(amb);
    const p = ok(amb, ['proxima', '--sessao', 'S1', '--vivos', '0']).j;
    const l = ok(amb, ['fila', 'listar']).j;
    assert.deepEqual([p.acao.tipo, p.acao.motivo], c.acao, `${c.nome}: a ação do proxima`);
    const doDono = l.itens.filter((i) => i.responsavel === 'dono');
    assert.deepEqual(doDono.map((i) => [i.tipo, i.motivo]), [[c.tipo, c.motivo]], `${c.nome}: fila listar mostra o item do dono`);
    assert.equal(p.lote.length, c.noLote ? 1 : 0, `${c.nome}: o lote ${JSON.stringify(p.lote)}`);
    assert.equal((p.acao.itens ?? []).length, 0, `${c.nome}: nem em itens[]`);
    assert.equal(p.aviso, undefined, `${c.nome}: sem aviso`);
  }
  const anexo = readFileSync(join(PLUGIN, 'skills', 'gabarito-loop', 'fila-e-vaga.md'), 'utf8');
  assert.equal(anexo.split(FRASE_ANEXO_ONDE).length - 1, 1, 'o anexo diz onde aparece o item do dono');
  assert.equal(anexo.split(FRASE_ANEXO_ESPERAR).length - 1, 1, 'o anexo diz o que fazer no `esperar{fila}`');
  assert.doesNotMatch(anexo, /aparece no `lote`|vai ao `lote`/, 'o anexo não põe o item do dono no lote');
  const log = readFileSync(join(PLUGIN, '..', '..', 'CHANGELOG.md'), 'utf8');
  const sec = log.slice(log.indexOf('## [2.7.2]'), log.indexOf('## [', log.indexOf('## [2.7.2]') + 5));
  assert.equal(sec.split(FRASE_CHANGELOG_ONDE).length - 1, 1, 'o CHANGELOG diz onde aparece o item do dono');
  assert.doesNotMatch(sec, /Item do dono vai ao `lote`|vai ao `lote`/, 'o CHANGELOG não põe a dúvida do dono no lote');
});
