/**
 * GM-34 T8 (REQ-REL-1): o relógio sem modelo. Quem fala, o estado do diário e as fichas (desenho: seções 1 a 3 e 6).
 * O diário nasce do CLI real (`abrir`, `iniciar`, `concluir`, `veredito`, `integrar`): a dona está em `dados.dono` e o `sessao` do evento é `loop`. O que o CLI não grava (paradas, fatos do mod) entra pela borda real do diário.
 * `ps` e `claude` são falsos, no PATH: o processo que chama o `ps` aparece como filho do `claude` da sessão escolhida. A hora é a do `Date` simulado: nenhuma sessão real e nenhuma espera de tempo real.
 * Mutações: gates/test/mutacoes/gm34-t8.json.
 */
import { test, mock, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import * as diario from '../dist/diario.js';
import { ordenar } from '../dist/loop.js';
import { MOTIVOS_PARAR } from '../dist/formas.js';
import { criarPausa } from '../lib/pausa.mjs';
import { arquivoDaBatida, lerBatida, pastaDoRelogio } from '../lib/relogio-batida.mjs';
import { projetoDe } from '../lib/restauro.mjs';
import { fichaDevida, oQueDizer, quemFala, ultimoProgresso, volta } from '../scripts/relogio.mjs';
import { executar } from '../scripts/stop-loop.mjs';
import { fecharPendenciasNoDiario } from './_adaptador-helpers.mjs';
import { AQUI, CONFIG_PADRAO, ambiente, escreve, g, gravarBase, gravarContexto, novoTmp, planoDe } from './_loop-cli-helpers.mjs';

const MIN = 60_000;
const HORA = 60 * MIN;
const RELOGIO = join(AQUI, '..', 'scripts', 'relogio.mjs');
const STOP = join(AQUI, '..', 'scripts', 'stop-loop.mjs');

// ───────────────────────────────────────────────────────────────────────────────── ferramentas falsas e sessões

for (const k of Object.keys(process.env)) if (k.startsWith('GABARITO_') || k === 'CLAUDE_PROJECT_DIR' || k === 'CLAUDE_PID') delete process.env[k];
const FERR = novoTmp('relogio-ferr-');
const ferr = (nome) => join(FERR, nome);
writeFileSync(ferr('ps'), `#!/bin/sh
[ -f '${ferr('ps.falha')}' ] && exit 1
echo "$PPID $(cat '${ferr('eu')}') Fri Dec 25 09:00:00 2026 node"
cat '${ferr('tabela')}'
`, { mode: 0o755 });
writeFileSync(ferr('claude'), `#!/bin/sh
echo "$*" >> '${ferr('chamadas')}'
[ -f '${ferr('claude.demora')}' ] && sleep 0.7
[ -f '${ferr('claude.falha')}' ] && exit 1
cat '${ferr('agentes.json')}'
`, { mode: 0o755 });
process.env.PATH = `${FERR}:${process.env.PATH}`;
process.env.GABARITO_ESTADO_DIR = ferr('estado');

const R = { id: 'sR', pid: 900001 };
const R_LIMPA = { id: 'sR-depois-do-clear', pid: 900001 };
const X = { id: 'sX', pid: 900002 };
const Y = { id: 'sY', pid: 900003 };
const INICIO = (pid) => `Fri Dec 25 10:00:${String(pid % 60).padStart(2, '0')} 2026`;
const vivas = (...sessoes) => writeFileSync(ferr('tabela'), sessoes.map((s) => `${s.pid} 1 ${INICIO(s.pid)} claude\n`).join(''));
const agentes = (lista) => writeFileSync(ferr('agentes.json'), JSON.stringify(lista));
const liga = (nome) => writeFileSync(ferr(nome), '');
const desliga = (nome) => rmSync(ferr(nome), { force: true });
const chamadasAoClaude = () => (existsSync(ferr('chamadas')) ? readFileSync(ferr('chamadas'), 'utf8').split('\n').filter(Boolean) : []);
/** As próximas chamadas são desta sessão: o `ps` a mostra como o `claude` acima de quem pergunta. */
function como(s) {
  writeFileSync(ferr('eu'), String(s.pid));
  process.env.CLAUDE_CODE_SESSION_ID = s.id;
}

beforeEach(() => {
  for (const f of ['ps.falha', 'claude.demora', 'claude.falha', 'chamadas']) desliga(f);
  rmSync(ferr('estado'), { recursive: true, force: true });
  vivas(R, X, Y);
  agentes([]);
  como(R);
});
afterEach(() => { mock.timers.reset(); });

// ───────────────────────────────────────────────────────────────────────────────── entregas gravadas pelo CLI real

const ONBOARDING = { ...CONFIG_PADRAO, fluxo: { resolvidoEm: '2026-11-01T00:00:00Z' } };
const T = (id, extra = {}) => ({ id, deps: [], arquivos: [`src/${id.toLowerCase()}.txt`], ...extra });
const cli = (amb, s, args) => {
  como(s);
  const r = amb.cli(args, { extra: { CLAUDE_CODE_SESSION_ID: s.id } });
  assert.equal(r.rc, 0, `${args.join(' ')}: ${r.out}${r.err}`);
  return r.j;
};
function aprovada(tasks) {
  const amb = ambiente({ config: ONBOARDING, plano: planoDe(tasks) });
  cli(amb, R, ['abrir', 'T1']);
  cli(amb, R, ['iniciar', 'T1', 'implementador']);
  amb.commitNaWt('T1', 'src/t1.txt');
  for (const a of [['concluir', 'T1'], ['iniciar', 'T1', 'revisor'], ['veredito', 'T1', 'APROVADO', '1', '0', '0']]) cli(amb, R, a);
  return amb;
}
const MOLDES = {
  /** Nenhuma task começou. */
  nova: () => ambiente({ config: ONBOARDING, plano: planoDe([T('T1'), T('T2')]) }),
  /** T1 em voo, iniciada por R, sem agente: `retomar`. */
  voo: () => { const amb = ambiente({ config: ONBOARDING, plano: planoDe([T('T1')]) }); cli(amb, R, ['abrir', 'T1']); cli(amb, R, ['iniciar', 'T1', 'implementador']); return amb; },
  /** T1 em voo com R de executor: `continuar`. */
  executor: () => { const amb = ambiente({ config: ONBOARDING, plano: planoDe([T('T1')]) }); cli(amb, R, ['abrir', 'T1']); cli(amb, R, ['iniciar', 'T1', 'implementador', '--executor', 'orquestrador', '--motivo', 'negacao']); return amb; },
  /** T1 aprovada: `integrar T1`. */
  integrar: () => aprovada([T('T1'), T('T2')]),
  /** T1 integrada, T2 livre: `despachar T2`. */
  pronta: () => { const amb = aprovada([T('T1'), T('T2')]); cli(amb, R, ['integrar', 'T1']); amb.fechar(); return amb; },
  /** Tudo integrado: `concluir`. */
  tudo: () => { const amb = aprovada([T('T1')]); cli(amb, R, ['integrar', 'T1']); amb.fechar(); return amb; },
};
const feitos = new Map();
/** Uma cópia nova da entrega do molde (o molde roda o CLI 1 vez por arquivo de teste), com a hora parada em agora. */
function cena(nome, { plano } = {}) {
  if (!feitos.has(nome)) feitos.set(nome, MOLDES[nome]());
  const molde = feitos.get(nome);
  const dir = novoTmp('relogio-');
  cpSync(molde.dir, dir, { recursive: true });
  const amb = { ...molde, dir, entregas: join(dir, '.harness', 'entregas', 'GM-10') };
  amb.cli = (args, o = {}) => molde.cli(args, { cwd: dir, ...o });
  amb.eventos = () => diario.ler(amb.entregas);
  if (plano !== undefined) writeFileSync(join(amb.entregas, 'plano.json'), JSON.stringify(plano));
  como(R);
  mock.timers.reset();
  mock.timers.enable({ apis: ['Date'], now: Date.now() });
  amb.t0 = Date.now();
  return amb;
}
const passa = (ms) => mock.timers.setTime(Date.now() + ms);
const iso = (ms = 0) => new Date(Date.now() + ms).toISOString();
/** Um evento agora. `sessao` é a que o produtor real usa: `loop` no CLI, o id da conversa no mod e nos hooks. */
const grava = (amb, tipo, dados = {}, sessao = 'loop') => { escreve(amb, sessao, tipo, dados, iso()); passa(1); };
const espera = (amb, ateMs, extra = {}) => grava(amb, 'espera.declarada', { motivo: 'suite_longa', ref: 'ci', ate: iso(ateMs), renovacao: 0, ...extra });
const progride = (amb) => grava(amb, 'ci.resultado', { verde: true });
const fecharPendencia = (amb) => { const { sessao, seq } = amb.eventos().filter((e) => e.tipo === 'loop.parar').at(-1); grava(amb, 'aprendizado.nada', { gatilho: { sessao, seq }, motivo: 'sem regra nova' }); };

/** Uma volta na hora simulada, em processo. */
const dar = (amb, s = R, entrada = {}) => { como(s); return volta(amb.dir, { agentes: [], propria: s.id, ocupada: false, ...entrada }); };
/** Quantas de `n` voltas, uma por `passo`, abriram; `aoAbrir(r)` corre no fim do turno. */
async function voltas(amb, n, { s = R, passo = MIN, aoAbrir = () => {}, antes = () => {}, entrada = () => ({}) } = {}) {
  const abertas = [];
  for (let i = 0; i < n; i++) {
    await antes(i);
    const r = await dar(amb, s, entrada());
    if (r.abrir) { abertas.push({ i, ms: Date.now(), ...r }); await aoAbrir(r); }
    passa(passo);
  }
  return abertas;
}
const ENTRADA = (s, extra = {}) => ({ agentes: [], propria: s.id, ocupada: false, ...extra });
/** O script real, em processo próprio e na hora real. */
function script(amb, s = R, entrada = ENTRADA(s)) {
  como(s);
  const r = spawnSync(process.execPath, [RELOGIO, 'volta'], { cwd: amb.dir, encoding: 'utf8', input: typeof entrada === 'string' ? entrada : JSON.stringify(entrada), env: process.env });
  return { rc: r.status, j: JSON.parse(r.stdout) };
}
const fichas = (amb) => { const p = pastaDoRelogio(amb.dir); return existsSync(p) ? readdirSync(p).filter((n) => !n.endsWith('.batida.json')).sort() : []; };
const CALA = { ok: true, ativo: true, fala: true, abrir: false, avisar: false, linhas: [] };
const MUDA = { ...CALA, fala: false };

// ───────────────────────────────────────────────────────────────────────────────── as regras puras, no mundo inteiro

test('relogio-propriedade: 1 a 4 sessões, contexto que oscila, turno que falha, /clear e salto de relógio: no máximo 8 turnos por chave em 24 h, nenhum fora da dona, e todo estado novo com ação ganha 1 turno em 2 voltas', () => {
  const modelo = cena('pronta').eventos().find((e) => e.tipo === 'task.iniciada');
  assert.equal(modelo.sessao, 'loop');
  const DESPACHAR = { tipo: 'despachar', itens: [{ task: 'T2', papel: 'implementador' }] };
  let turnos = 0;
  for (let semente = 1; semente <= 150; semente++) {
    let x = semente;
    const sorteio = () => (x = (x * 1103515245 + 12345) >>> 0) / 2 ** 32;
    const sessoes = Array.from({ length: 1 + Math.floor(sorteio() * 4) }, (_, i) => ({ id: `s${i}`, pid: 100 + i, inicio: INICIO(i), fim: null }));
    const dona = sessoes[0];
    const tabela = new Map(sessoes.map((s) => [s.pid, { ppid: 1, inicio: s.inicio, comm: 'claude' }]));
    const falha = sorteio() < 0.4 ? 0.6 : 0;
    const eventos = [];
    const memoria = [];
    const porChave = new Map();
    let agora = Date.UTC(2026, 11, 25);
    let estado = null; // {voltas: as da dona em que a ação não estava calada, turnos}
    for (let i = 0; i < 1440; i++) {
      agora += MIN;
      if (sorteio() < 0.001) agora += Math.floor(sorteio() * 9) * HORA;
      if (sorteio() < 0.003) dona.id = `s0-${i}`;
      if (i % 480 === 0) {
        eventos.push({ ...modelo, seq: eventos.length + 1, ts: new Date(agora).toISOString(), dados: { ...modelo.dados, dono: { sessao: dona.id, pid: dona.pid, inicio: dona.inicio, config: 'a'.repeat(12) } } });
        estado = { voltas: 0, turnos: 0 };
      }
      const calada = sorteio() < 0.3;
      for (const s of sessoes.map((v) => [sorteio(), v]).sort((a, b) => a[0] - b[0]).map((p) => p[1])) {
        if (!quemFala(eventos, s.id, { pid: s.pid, inicio: s.inicio }, tabela)) continue;
        assert.equal(s, dona, `semente ${semente}: a auxiliar falou com a dona viva`);
        const dizer = oQueDizer({ entrega: 'GM-10', eventos, agoraMs: agora, acao: DESPACHAR, calada, pausa: null, ocupada: false, vivos: 0, teste: false });
        const ficha = dizer && fichaDevida(dizer, memoria, s.fim, agora);
        if (dizer) estado.voltas += 1;
        if (ficha) {
          memoria.push({ ...ficha, em: agora });
          estado.turnos += 1;
          turnos += 1;
          const chave = `${ficha.classe}.${ficha.versao}`;
          porChave.set(chave, [...(porChave.get(chave) ?? []), agora]);
          s.fim = { ms: agora + 1, falhou: sorteio() < falha };
        }
        if (estado.voltas === 2) assert.ok(estado.turnos >= 1, `semente ${semente}: estado novo sem turno em 2 voltas`);
      }
    }
    for (const [chave, em] of porChave) for (const t of em) {
      const n = em.filter((u) => u >= t && u < t + 24 * HORA).length;
      assert.ok(n <= 8, `semente ${semente}: ${n} turnos em 24 h na chave ${chave}`);
    }
  }
  assert.ok(turnos > 450, `o mundo abre turnos (${turnos})`);
});

test('ficha-prazos: a mesma tabela para ação e parada: 2 h até a 3ª ficha e 6 h depois; com falha, 5, 15, 60 e 120 min e depois 6 h', () => {
  const abre = (classe, falhou) => {
    const memoria = [];
    for (let m = 0; m < 1440; m++) {
      const ultima = memoria.at(-1);
      const f = fichaDevida({ classe, versao: 3 }, memoria, ultima ? { ms: ultima.em, falhou } : { ms: 0, falhou }, m * MIN);
      if (f) memoria.push({ ...f, em: m * MIN });
    }
    assert.deepEqual(memoria.map((f) => f.n), memoria.map((_, i) => i + 1));
    return memoria.map((f) => f.em / MIN);
  };
  for (const classe of ['acao', 'parada-0123456789ab']) {
    assert.deepEqual(abre(classe, false), [0, 120, 240, 600, 960, 1320], classe);
    assert.deepEqual(abre(classe, true), [0, 5, 20, 80, 200, 560, 920, 1280], classe);
  }
  // a falha que conta é a do turno desta ficha: a de um turno anterior a ela, não; e fim fora da forma vale como "não falhou"
  const uma = [{ classe: 'acao', versao: 3, n: 1, em: 100 * MIN }];
  const aos = (min, fim) => fichaDevida({ classe: 'acao', versao: 3 }, uma, fim, min * MIN) !== null;
  assert.equal(aos(105, { ms: 100 * MIN, falhou: true }), true);
  assert.equal(aos(105, { ms: 99 * MIN, falhou: true }), false);
  for (const fim of [undefined, null, {}, { ms: 101 * MIN, falhou: 'true' }]) assert.equal(aos(105, fim), false, JSON.stringify(fim));
  // hora no futuro cala
  assert.equal(aos(10, { ms: 101 * MIN, falhou: true }), false);
  // a versão que vale é a maior entre a lida e a das fichas da mesma chave; outra chave não entra
  assert.equal(fichaDevida({ classe: 'acao', versao: 2 }, uma, null, 101 * MIN), null);
  assert.deepEqual(fichaDevida({ classe: 'acao', versao: 2 }, uma, null, 220 * MIN), { classe: 'acao', versao: 3, n: 2 });
  assert.deepEqual(fichaDevida({ classe: 'parada-0123456789ab', versao: 2 }, uma, null, 101 * MIN), { classe: 'parada-0123456789ab', versao: 2, n: 1 });
});

test('ficha-prazos-na-volta: ação e parada no diário real seguem a tabela, e a parada com 4 falhas volta a ser dita', async () => {
  for (const parada of [false, true]) {
    const amb = cena('pronta');
    if (parada) grava(amb, 'loop.parar', { motivo: 'smoke' }, R.id);
    // sem ficha, abre mesmo com o último turno falho
    let fim = { ms: Date.now(), falhou: true };
    const pontos = [[0, true], [4, false], [5, true], [19, false], [20, true], [79, false], [80, true], [199, false], [200, true], [559, false], [560, true]];
    const inicio = Date.now();
    for (const [min, abre] of pontos) {
      mock.timers.setTime(inicio + min * MIN);
      const r = await dar(amb, R, { fim });
      assert.equal(r.abrir, abre, `parada ${parada}, falhando, ${min} min`);
      if (abre) fim = { ms: Date.now(), falhou: true };
    }
    const outra = cena('pronta');
    if (parada) grava(outra, 'loop.parar', { motivo: 'smoke' }, R.id);
    const t = Date.now();
    for (const [min, abre] of [[0, true], [119, false], [120, true], [239, false], [240, true], [599, false], [600, true]]) {
      mock.timers.setTime(t + min * MIN);
      assert.equal((await dar(outra, R, { fim: { ms: Date.now(), falhou: false } })).abrir, abre, `parada ${parada}, sem falha, ${min} min`);
    }
  }
});

// ───────────────────────────────────────────────────────────────────────────────── quem fala

test('dona-pelo-cli-real: task iniciada por R sem --sessao, com a auxiliar viva rodando a volta antes: só R abre; depois do /clear, com id novo e o mesmo processo, R segue abrindo e a auxiliar não', async () => {
  const amb = cena('voo');
  const e = amb.eventos().find((x) => x.tipo === 'task.iniciada');
  assert.deepEqual([e.sessao, e.dados.dono.sessao, e.dados.dono.pid], ['loop', R.id, R.pid]);
  assert.deepEqual(await dar(amb, X), MUDA);
  const r = await dar(amb, R);
  assert.equal(r.abrir, true);
  assert.equal(r.fala, true);
  assert.match(r.linhas[0], /^GM-10: há ação pronta: retomar T1\./);
  passa(2 * HORA);
  assert.deepEqual(await dar(amb, X), MUDA);
  assert.equal((await dar(amb, R_LIMPA)).abrir, true);
});

test('sem-dona-cala: plano sem task iniciada, 2 sessões, 60 voltas: 0 turnos, 0 fichas e 0 batidas; depois do iniciar de R pelo CLI real, só R abre', async () => {
  const amb = cena('nova');
  for (let i = 0; i < 60; i++) {
    for (const s of [X, R]) assert.deepEqual(await dar(amb, s), MUDA, `volta ${i}`);
    passa(MIN);
  }
  assert.deepEqual(fichas(amb), []);
  assert.equal(existsSync(pastaDoRelogio(amb.dir)), false);
  cli(amb, R, ['abrir', 'T1']);
  cli(amb, R, ['iniciar', 'T1', 'implementador']);
  assert.deepEqual(await dar(amb, X), MUDA);
  assert.equal((await dar(amb, R)).abrir, true);
});

test('dona-da-ultima-task: quem fala é a dona da última task iniciada ou assumida, na ordem do tempo, e não a de uma anterior', async () => {
  const amb = cena('pronta');
  assert.equal((await dar(amb, R)).fala, true);
  const donoX = { sessao: X.id, pid: X.pid, inicio: INICIO(X.pid), config: 'a'.repeat(12) };
  grava(amb, 'task.iniciada', { task: 'T2', papel: 'implementador', dono: donoX });
  assert.equal((await dar(amb, R)).fala, false);
  assert.equal((await dar(amb, X)).fala, true);
  grava(amb, 'task.assumida', { task: 'T1', dono: { ...donoX, sessao: R.id, pid: R.pid, inicio: INICIO(R.pid) }, prova: 'processo_morto' });
  assert.equal((await dar(amb, R)).fala, true);
  assert.equal((await dar(amb, X)).fala, false);
});

test('dona-situacoes: dona morta, qualquer sessão abre e o total é 1; dona viva, viva sem pid gravado ou ps que falha, a outra sessão cala com fala false', async () => {
  const morta = cena('pronta');
  vivas(X, Y);
  const primeira = await dar(morta, X);
  const segunda = await dar(morta, Y);
  assert.deepEqual([primeira.abrir, primeira.fala, segunda.abrir, segunda.fala], [true, true, false, true]);
  assert.equal(fichas(morta).length, 1);

  vivas(R, X);
  assert.deepEqual(await dar(cena('pronta'), X), MUDA, 'viva');

  const semPid = cena('nova');
  liga('ps.falha');
  cli(semPid, R, ['abrir', 'T1']);
  cli(semPid, R, ['iniciar', 'T1', 'implementador']);
  desliga('ps.falha');
  assert.equal(semPid.eventos().find((e) => e.tipo === 'task.iniciada').dados.dono.pid, null);
  assert.deepEqual(await dar(semPid, X), MUDA, 'viva sem pid');
  assert.equal((await dar(semPid, R)).fala, true, 'a própria, pelo id');

  const semPs = cena('pronta');
  vivas(X);
  liga('ps.falha');
  assert.deepEqual(await dar(semPs, X), MUDA, 'ps que falha não prova morte');
});

test('outra-ocupada-cala: tudo integrado por R e R2 busy no mesmo checkout (raiz, subpasta ou worktree): 0 turnos até 2 h do último progresso, e 1 depois, com R2 ainda busy; R2 ociosa, sem processo, em outro checkout ou sem cwd, R abre', async () => {
  const R2 = (amb, extra = {}) => ({ pid: Y.pid, sessionId: Y.id, cwd: amb.dir, status: 'busy', ...extra });
  const progresso = (amb) => ultimoProgresso(ordenar(amb.eventos()).eventos);
  for (const pasta of ['', 'src', '.harness/worktrees/T9']) {
    const amb = cena('tudo');
    mkdirSync(join(amb.dir, pasta), { recursive: true });
    agentes([R2(amb, { cwd: join(amb.dir, pasta) })]);
    grava(amb, 'guarda.deny', {}, R.id); // não é progresso: não estica o prazo
    for (const min of [1, 60, 119]) {
      mock.timers.setTime(progresso(amb) + min * MIN);
      assert.deepEqual(await dar(amb), CALA, `${pasta || 'raiz'}: ${min} min`);
    }
    assert.deepEqual(fichas(amb), []);
    mock.timers.setTime(progresso(amb) + 120 * MIN);
    const r = await dar(amb);
    assert.equal(r.abrir, true, `${pasta || 'raiz'}: 2 h`);
    assert.match(r.linhas.join('\n'), /confira se outra sessão assumiu a entrega/);
  }
  for (const [nome, extra] of [['ociosa', { status: 'idle' }], ['sem processo', { pid: undefined }], ['outro checkout', { cwd: FERR }], ['sem cwd', { cwd: undefined }]]) {
    const amb = cena('tudo');
    agentes([R2(amb, extra)]);
    assert.equal((await dar(amb)).abrir, true, nome);
  }
  // o script real corre dentro do checkout: o `cwd` vazio não pode ser lido como a pasta de quem roda
  const amb = cena('tudo');
  mock.timers.reset();
  agentes([R2(amb, { cwd: undefined })]);
  assert.equal(script(amb).j.abrir, true, 'sem cwd, no script');
});

test('ultimo-progresso: é a hora do evento que fez a contagem do Stop chegar ao total, e não a do último evento', () => {
  const amb = cena('pronta');
  passa(HORA);
  const em = Date.now();
  progride(amb);
  passa(HORA);
  for (const tipo of ['guarda.deny', 'dono.mensagem']) grava(amb, tipo, tipo === 'guarda.deny' ? {} : { sha256: 'a'.repeat(64), chars: 3 }, R.id);
  assert.equal(ultimoProgresso(ordenar(amb.eventos()).eventos), em);
});

// ───────────────────────────────────────────────────────────────────────────────── paradas

test('parada-regravada: 60 voltas com fim de turno que grava guarda.deny e outro loop.parar do mesmo motivo e task: 1 turno; motivo ou task diferente abre outro; o aprendizado que fecha a pendência abre só mais 1', async () => {
  const amb = cena('pronta');
  const parar = (dados) => grava(amb, 'loop.parar', dados, R.id);
  parar({ motivo: 'nao_conseguiu', task: 'T1' });
  const regrava = (dados) => { grava(amb, 'guarda.deny', {}, R.id); parar(dados); };
  const abertas = await voltas(amb, 60, { aoAbrir: () => regrava({ motivo: 'nao_conseguiu', task: 'T1' }) });
  assert.deepEqual(abertas.map((a) => a.i), [0]);
  assert.match(abertas[0].linhas[0], /o loop parou por nao_conseguiu \(task T1\)/);
  parar({ motivo: 'nao_conseguiu', task: 'T2' });
  assert.equal((await dar(amb)).abrir, true, 'outra task');
  parar({ motivo: 'smoke', task: 'T2' });
  assert.equal((await dar(amb)).abrir, true, 'outro motivo');
  assert.equal((await dar(amb)).abrir, false);
  fecharPendencia(amb);
  assert.deepEqual((await voltas(amb, 30, { aoAbrir: () => regrava({ motivo: 'smoke', task: 'T2' }) })).map((a) => a.i), [0], 'depois do aprendizado');
});

test('parada-fura: cada motivo de loop.parar e a parada calculada (ci_vermelho, teto_rodadas) abrem sob espera, pausa do orquestrador, agente vivo e teste em curso; pausa do dono cala tudo e, retirada, abre', async () => {
  const VIVO = { agentes: [{ id: 'a1', status: 'running' }] };
  const cobre = (amb) => { espera(amb, HORA); criarPausa(amb.dir, { autor: 'orquestrador', motivo: 'medição' }); marcaDeTeste(amb, R.pid); };
  for (const motivo of MOTIVOS_PARAR) {
    const amb = cena('pronta');
    cobre(amb);
    assert.equal((await dar(amb, R, VIVO)).abrir, false, `${motivo}: sem a parada, a ação cala`);
    grava(amb, 'loop.parar', { motivo }, R.id);
    const r = await dar(amb, R, VIVO);
    assert.equal(r.abrir, true, motivo);
    assert.match(r.linhas[0], new RegExp(`parou por ${motivo}\\. Rode .loop\\.mjs proxima.`));
  }
  const ci = cena('pronta');
  for (let i = 0; i < 2; i++) grava(ci, 'ci.resultado', { verde: false });
  const teto = cena('voo');
  grava(teto, 'task.concluida', { task: 'T1', sha: 'a'.repeat(40) });
  for (let rodada = 1; rodada <= 2; rodada++) {
    grava(teto, 'task.iniciada', { ...teto.eventos().find((e) => e.tipo === 'task.iniciada').dados, papel: 'revisor' });
    grava(teto, 'review.veredito', { task: 'T1', veredito: 'REPROVADO', rodada, blocker: 0, major: 1 });
    if (rodada === 1) { grava(teto, 'task.iniciada', { ...teto.eventos().find((e) => e.tipo === 'task.iniciada').dados, papel: 'correcao' }); grava(teto, 'task.concluida', { task: 'T1', sha: 'b'.repeat(40) }); }
  }
  fecharPendenciasNoDiario(teto.entregas, planoDe([T('T1')])); // com a do review aberta a ação seria `aprender`
  for (const [amb, texto] of [[ci, /parou por ci_vermelho\. Rode .loop\.mjs proxima./], [teto, /parou por teto_rodadas \(task T1\)\. Rode .loop\.mjs proxima./]]) {
    cobre(amb);
    rmSync(join(amb.dir, '.harness', 'PAUSAR'));
    criarPausa(amb.dir, { autor: 'dono', motivo: 'x' });
    assert.deepEqual(await dar(amb, R, VIVO), CALA, 'pausa do dono');
    rmSync(join(amb.dir, '.harness', 'PAUSAR'));
    criarPausa(amb.dir, { autor: 'orquestrador', motivo: 'medição' });
    const r = await dar(amb, R, VIVO);
    assert.equal(r.abrir, true, String(texto));
    assert.match(r.linhas[0], texto);
  }
});

test('parada-sem-orfa: o nao_conseguiu calculado cala com agente vivo (o Stop o calcula com 0 vivos) e abre sem ele; o gravado no diário fura', async () => {
  const amb = cena('voo');
  grava(amb, 'task.reaberta', { task: 'T1', origem: 'retomada' });
  grava(amb, 'task.iniciada', amb.eventos().find((e) => e.tipo === 'task.iniciada').dados);
  const vivo = { agentes: [{ id: 'a1', status: 'running' }] };
  assert.deepEqual(await dar(amb, R, vivo), CALA);
  const r = await dar(amb);
  assert.equal(r.abrir, true);
  assert.match(r.linhas[0], /parou por nao_conseguiu \(task T1\)/);
  progride(amb);
  grava(amb, 'loop.parar', { motivo: 'nao_conseguiu', task: 'T1' }, R.id);
  assert.equal((await dar(amb, R, vivo)).abrir, true);
});

test('parada-vencida: evento de task depois do loop.parar encerra a parada, e a ação volta a ser dita como ação', async () => {
  const amb = cena('pronta');
  grava(amb, 'loop.parar', { motivo: 'sem_progresso', stops: 3 }, R.id);
  fecharPendencia(amb);
  assert.match((await dar(amb)).linhas[0], /parou por sem_progresso/);
  grava(amb, 'task.iniciada', { ...amb.eventos().find((e) => e.tipo === 'task.iniciada').dados, task: 'T2' });
  assert.match((await dar(amb)).linhas[0], /há ação pronta: retomar T2/);
});

test('stop-real-entre-as-voltas: com o Stop real no fim de cada turno, despachar sem progresso por 24 h grava sem_progresso, o vão máximo entre turnos é de 6 h e a linha da parada manda rodar o proxima, que devolve a ação', async () => {
  const amb = cena('pronta');
  const passo = 20 * MIN;
  const fimDoTurno = async () => {
    for (let k = 0; k < 10; k++) {
      const s = await executar(JSON.stringify({ session_id: R.id, cwd: amb.dir, background_tasks: [] }), process.env, amb.dir);
      if (s?.decision !== 'block') return;
    }
    assert.fail('o Stop não deixou o turno terminar');
  };
  const inicio = Date.now();
  const abertas = await voltas(amb, 72, { passo, aoAbrir: fimDoTurno });
  assert.equal(amb.eventos().filter((e) => e.tipo === 'loop.parar' && e.dados.motivo === 'sem_progresso').length, 1);
  const horas = [inicio, ...abertas.map((a) => a.ms), Date.now()];
  const vao = Math.max(...horas.slice(1).map((t, i) => t - horas[i]));
  assert.ok(vao <= 6 * HORA, `vão de ${vao / HORA} h`);
  const paradas = abertas.filter((a) => /parou por sem_progresso/.test(a.linhas[0]));
  assert.ok(paradas.length >= 3 && paradas.length <= 8 && abertas.length > paradas.length, `${abertas.length} turnos, ${paradas.length} da parada`);
  for (const p of paradas) assert.match(p.linhas[0], /Rode `loop\.mjs proxima` e siga o que ele devolver/);
  // o que o turno da parada recebe: nunca outra parada
  const { acao } = cli(amb, R, ['proxima']);
  assert.notEqual(acao.tipo, 'parar', JSON.stringify(acao));
});

// ───────────────────────────────────────────────────────────────────────────────── estado do diário e avisos

test('estado-sobe: evento de progresso e espera vencida ou encerrada abrem de novo, 1 vez cada; mensagem do dono, fila consultada, custo, guarda, operação que falhou e o prazo passado de espera já encerrada, não', async () => {
  const amb = cena('pronta');
  const quantas = async () => (await voltas(amb, 3)).map((a) => a.i);
  assert.deepEqual(await quantas(), [0], 'a primeira');
  progride(amb);
  assert.deepEqual(await quantas(), [0], 'progresso');

  espera(amb, 10 * MIN);
  assert.deepEqual(await quantas(), [], 'espera vigente');
  passa(10 * MIN);
  assert.deepEqual(await quantas(), [0], 'espera vencida');

  espera(amb, 30 * MIN);
  assert.deepEqual(await quantas(), []);
  grava(amb, 'espera.encerrada', { motivo: 'suite_longa' });
  assert.deepEqual(await quantas(), [0], 'espera encerrada');
  passa(30 * MIN);
  assert.deepEqual(await quantas(), [], 'o prazo da já encerrada');

  espera(amb, 10 * MIN, { task: 'T1' });
  assert.deepEqual(await quantas(), [], 'a espera de uma task não cala a outra, e declarar não é estado novo');
  passa(10 * MIN);
  assert.deepEqual(await quantas(), [0], 'espera da task vencida');

  for (const [tipo, dados] of [
    ['dono.mensagem', { sha256: 'a'.repeat(64), chars: 3 }], ['fila.consultada', { item: 'loop:1', pergunta_hash: 'a'.repeat(64) }],
    ['custo.medicao', { input_tokens: 1, output_tokens: 2, cache_read: 0, cache_creation: 0 }], ['guarda.deny', {}], ['operacao.falhou', { comando: 'integrar T9', motivo: 'gate' }],
  ]) {
    grava(amb, tipo, dados, R.id);
    assert.deepEqual(await quantas(), [], tipo);
  }
});

test('esgotou-avisa: a 3ª ficha da mesma chave devolve avisar true; a 1ª, a 2ª e a 4ª, false', async () => {
  const amb = cena('pronta');
  const abertas = await voltas(amb, 11, { passo: HORA });
  assert.deepEqual(abertas.map((a) => [a.i, a.avisar]), [[0, false], [2, false], [4, true], [10, false]]);
});

test('oscila-nao-reabre: script real, pouso adiado pelo dono e leitura de contexto alternando velha e fresca, 12 voltas, com despachar e com integrar: 1 turno', () => {
  for (const [molde, acao] of [['pronta', /despachar T2/], ['integrar', /integrar T1/]]) {
    const amb = cena(molde);
    mock.timers.reset();
    gravarContexto(amb, R.id, { percent: 55 });
    escreve(amb, R.id, 'sessao.pouso', { percent: 55, x: 50 }, new Date().toISOString()); // o pouso medido, como o mod o grava
    const pouso = amb.eventos().filter((e) => e.tipo === 'sessao.pouso').at(-1);
    escreve(amb, R.id, 'dono.resposta', { pergunta: `${pouso.sessao}:${pouso.seq}`, rotulo: 'agora não (loop parado, contexto em 55 %)' }, new Date().toISOString());
    const saidas = [];
    for (let i = 0; i < 12; i++) {
      gravarContexto(amb, R.id, { percent: 55 }, Date.now() - (i % 2 === 0 ? 0 : 10 * MIN));
      const r = script(amb);
      assert.equal(r.rc, 0);
      saidas.push(r.j);
    }
    assert.equal(saidas.filter((s) => s.abrir).length, 1, `${molde}: ${JSON.stringify(saidas.map((s) => s.abrir))}`);
    assert.match(saidas.find((s) => s.abrir).linhas[0], acao);
  }
});

// ───────────────────────────────────────────────────────────────────────────────── o que cala não grava

/** A marca de um gate que usa um recurso serial deste projeto, como `criarMarca` a deixa, com o processo `pid`. */
function marcaDeTeste(amb, pid, texto) {
  const { projeto } = projetoDe(amb.dir);
  const sujo = join(ferr('estado'), 'sujo');
  mkdirSync(sujo, { recursive: true });
  const marca = { projeto, recurso: 'banco', comando: 'true', arquivo: 'a', raiz: amb.dir, sha256: 'a'.repeat(64), pid, inicio: INICIO(pid) };
  writeFileSync(join(sujo, `${projeto}.banco.json`), texto ?? JSON.stringify(marca), { mode: 0o600 });
}

test('calada-nao-grava: em cada linha da tabela que cala, a pasta de fichas e o diário ficam iguais, com a vizinha que abre', async () => {
  const linhas = {
    'outra dona': { s: X, fala: false },
    'entrega publicada': { fala: false, monta: (a) => grava(a, 'entrega.encerrada', { entrega: 'GM-10', pr: 5, via: 'head', mergeado_em: iso() }) },
    'branch sem entrega': { fala: false, monta: (a) => g(a.dir, 'checkout', '-q', '-b', 'outra') },
    'pausa do dono': { monta: (a) => criarPausa(a.dir, { autor: 'dono', motivo: 'x' }) },
    'pausa do orquestrador': { monta: (a) => criarPausa(a.dir, { autor: 'orquestrador', motivo: 'x' }) },
    ocupada: { entrada: { ocupada: true } },
    'agente vivo': { entrada: { agentes: [{ id: 'a1', status: 'running' }] } },
    'lista de agentes que falhou': { entrada: { agentes: null } },
    'teste em curso': { monta: (a) => marcaDeTeste(a, R.pid) },
    'espera da entrega': { monta: (a) => espera(a, HORA) },
    'própria em waiting': { monta: () => agentes([{ pid: R.pid, sessionId: R.id, status: 'waiting' }]) },
    'antes do prazo': { monta: async (a) => { assert.equal((await dar(a)).abrir, true); } },
    'ficha no futuro': { monta: async (a) => { passa(HORA); await dar(a); passa(-HORA); } },
  };
  for (const [nome, { s = R, fala = true, monta = () => {}, entrada }] of Object.entries(linhas)) {
    agentes([]);
    rmSync(ferr('estado'), { recursive: true, force: true });
    const amb = cena('pronta');
    await monta(amb);
    const antes = [fichas(amb), amb.eventos().length];
    assert.deepEqual(await dar(amb, s, entrada), fala ? CALA : MUDA, nome);
    assert.deepEqual([fichas(amb), amb.eventos().length], antes, nome);
  }
  // as vizinhas que não calam: marca de gate morto, marca ilegível e agente encerrado
  for (const [nome, monta, entrada] of [
    ['gate morto', (a) => marcaDeTeste(a, 900099)], ['marca ilegível', (a) => marcaDeTeste(a, R.pid, '{torto')], ['agente encerrado', () => {}, { agentes: [{ id: 'a1', status: 'completed' }] }],
  ]) {
    rmSync(ferr('estado'), { recursive: true, force: true });
    const amb = cena('pronta');
    monta(amb);
    assert.equal((await dar(amb, R, entrada)).abrir, true, nome);
  }
});

test('vaga-sem-posse-cala: com o token de uma vaga sem posse legível a sessão não fala, como no Stop', async () => {
  const amb = cena('pronta');
  Object.assign(process.env, { GABARITO_VAGA: 'vaga-a', GABARITO_VAGA_TOKEN: 'x'.repeat(32) });
  try { assert.deepEqual(await dar(amb), MUDA); } finally { delete process.env.GABARITO_VAGA; delete process.env.GABARITO_VAGA_TOKEN; }
  assert.equal((await dar(amb)).abrir, true);
});

test('duas-voltas-simultaneas: 2 processos leem a pasta vazia ao mesmo tempo: 1 ficha, e só uma abre', async () => {
  const amb = cena('pronta');
  mock.timers.reset();
  liga('claude.demora'); // a consulta fica entre a leitura das fichas e a criação: as duas leem antes de qualquer uma criar
  const um = () => new Promise((ok) => {
    const p = spawn(process.execPath, [RELOGIO, 'volta'], { cwd: amb.dir, env: process.env, stdio: ['pipe', 'pipe', 'inherit'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.on('close', () => ok(JSON.parse(out)));
    p.stdin.end(JSON.stringify(ENTRADA(R)));
  });
  const saidas = await Promise.all([um(), um()]);
  assert.equal(chamadasAoClaude().length, 2, 'as duas chegaram à consulta');
  assert.deepEqual(saidas.map((s) => s.abrir).sort(), [false, true]);
  assert.ok(saidas.every((s) => s.ok && s.fala));
  assert.equal(fichas(amb).length, 1);
});

test('ficha-guardada: a ficha traz a hora e não muda depois; a que não se lê vale pela hora do arquivo; a de outra entrega não conta; a de mais de 7 dias sai quando a volta abre', async () => {
  const amb = cena('pronta');
  const pasta = pastaDoRelogio(amb.dir);
  const agora = Date.now();
  await dar(amb);
  const [nome] = fichas(amb);
  assert.match(nome, /^GM-10\.acao\.\d+\.1\.json$/);
  const bytes = readFileSync(join(pasta, nome), 'utf8');
  assert.deepEqual(JSON.parse(bytes), { em: new Date(agora).toISOString() });
  passa(2 * HORA);
  await dar(amb);
  assert.equal(readFileSync(join(pasta, nome), 'utf8'), bytes);

  const torta = cena('pronta');
  await dar(torta);
  const arq = join(pastaDoRelogio(torta.dir), fichas(torta)[0]);
  writeFileSync(arq, '{torto');
  const hora = (ms) => utimesSync(arq, new Date(ms), new Date(ms));
  hora(Date.now());
  passa(HORA);
  assert.equal((await dar(torta)).abrir, false);
  hora(Date.now() - 2 * HORA);
  assert.equal((await dar(torta)).abrir, true);

  const outra = cena('pronta');
  const dela = pastaDoRelogio(outra.dir);
  mkdirSync(dela, { recursive: true });
  const ficha = (n, dias) => writeFileSync(join(dela, n), JSON.stringify({ em: iso(-dias * 24 * HORA) }));
  ficha(nome.replace('GM-10', 'GM-9'), 0);
  ficha('GM-9.acao.1.1.json', 8);
  ficha('GM-9.acao.2.1.json', 6);
  assert.equal((await dar(outra)).abrir, true, 'a ficha igual da outra entrega não conta');
  assert.deepEqual(fichas(outra), [nome, 'GM-9.acao.2.1.json', nome.replace('GM-10', 'GM-9')].sort());
});

// ───────────────────────────────────────────────────────────────────────────────── a mesma ação do Stop

test('relogio-e-stop-mesma-acao: os 2 scripts reais no mesmo diário: o relógio abre com a ação que o Stop cobra e cala no que o Stop cala', () => {
  const BA = { base: 160000, limite: 150000, janela: 200000 };
  const semOnda = (a) => { gravarContexto(a, R.id, { percent: 80, tokens: 160000, janela: 200000 }); gravarBase(a, R.id, 160000); };
  const noTeto = (a) => { grava(a, 'conversa.decidida', { nada: true }, R.id); gravarContexto(a, R.id, { tokens: 250_000, janela: 1_000_000, percent: 25 }); };
  const DUVIDA = ['nota', { tipo: 'duvida', texto: 'qual caminho?', opcoes: ['a', 'b'] }];
  const contenda = (a) => {
    const outra = join(a.dir, '.harness', 'entregas', 'GM-11');
    mkdirSync(outra, { recursive: true });
    writeFileSync(join(outra, 'plano.json'), JSON.stringify(planoDe([T('T5')], 'GM-11')));
    escreve({ entregas: outra }, 'loop', 'task.iniciada', { task: 'T5', papel: 'implementador' }, iso());
  };
  // [molde, preparo, o que o Stop diz, o que o relógio diz (null: cala), sessão]
  const casos = {
    'task pronta': ['pronta', () => {}, /segue: despache T2/, /despachar T2 \(implementador\)/],
    'espera vigente': ['pronta', (a) => espera(a, HORA), null, null],
    'espera vencida': ['pronta', (a) => espera(a, 5), /segue: despache T2/, /despachar T2/],
    'pouso pendente': ['pronta', (a) => grava(a, 'sessao.pouso', { percent: null, x: 50, via: 'dono' }, 's0'), /pouso pendente/, null],
    teto: ['pronta', noTeto, /contexto no teto/, null],
    'base alta': ['pronta', (a) => { grava(a, 'contexto.base_alta', BA, 's0'); grava(a, 'contexto.base_alta', BA, R.id); semOnda(a); }, /base alta/, null],
    contenda: ['pronta', contenda, null, null, R, planoDe([T('T1'), T('T2', { serial_com: ['GM-11:T5'] })])],
    auxiliar: ['voo', () => {}, /a dona dela é outra sessão viva/, null, X],
    'dúvida aberta': ['pronta', (a) => grava(a, ...DUVIDA), /aguardando o dono \(dúvida aberta\)/, null],
    'só pendência dono': ['pronta', (a) => grava(a, 'dono.mensagem', { sha256: 'a'.repeat(64), chars: 3 }, R.id), /aprendizado pendente: dono/, /despachar T2/],
    aprendizado: ['voo', (a) => { grava(a, 'task.concluida', { task: 'T1', sha: 'a'.repeat(40) }); grava(a, 'task.iniciada', { ...a.eventos().find((e) => e.tipo === 'task.iniciada').dados, papel: 'revisor' }); grava(a, 'review.veredito', { task: 'T1', veredito: 'REPROVADO', rodada: 1, blocker: 0, major: 1 }); }, /aprendizado pendente: review/, /ação pronta: aprender\./],
    continuar: ['executor', () => {}, /a task T1 é desta sessão e continua/, /continuar T1/],
    retomar: ['voo', () => {}, /reabra a task T1/, /retomar T1/],
    integrar: ['integrar', () => {}, /segue: integre T1/, /integrar T1/],
  };
  for (const [nome, [molde, monta, stop, relogio, s = R, plano]] of Object.entries(casos)) {
    const amb = cena(molde, { plano });
    monta(amb);
    mock.timers.reset();
    const r = script(amb, s);
    const st = spawnSync(process.execPath, [STOP], { cwd: amb.dir, encoding: 'utf8', input: JSON.stringify({ session_id: s.id, cwd: amb.dir, background_tasks: [] }), env: process.env });
    if (stop === null) assert.doesNotMatch(st.stdout, /"decision"/, nome); else assert.match(st.stdout, stop, nome);
    assert.equal(r.j.abrir, relogio !== null, `${nome}: ${JSON.stringify(r.j)}`);
    if (relogio !== null) assert.match(r.j.linhas[0], relogio, nome);
  }
});

test('concluir-acorda: tudo integrado abre turno; entrega encerrada ou devolvida ao dono cala; entrega.inicio depois da devolução volta a abrir', async () => {
  const r = await dar(cena('tudo'));
  assert.equal(r.abrir, true);
  assert.match(r.linhas[0], /há ação pronta: concluir\./);
  const encerrada = cena('tudo');
  grava(encerrada, 'entrega.encerrada', { entrega: 'GM-10', pr: 5, via: 'head', mergeado_em: iso() });
  assert.deepEqual(await dar(encerrada), MUDA);
  const devolvida = cena('tudo');
  grava(devolvida, 'entrega.inicio', { politica: 'continua' });
  grava(devolvida, 'entrega.devolvida', { motivo: 'o dono faz' });
  assert.deepEqual(await dar(devolvida), CALA);
  grava(devolvida, 'entrega.inicio', { politica: 'continua' });
  assert.equal((await dar(devolvida)).abrir, true);
  // a devolução só cala o `concluir`
  const comTask = cena('pronta');
  grava(comTask, 'entrega.devolvida', { motivo: 'o dono faz' });
  assert.equal((await dar(comTask)).abrir, true);
});

test('propria-ocupada: turno em curso ou waiting da própria cala sem ficha; busy sem turno em curso não cala; idle, ausente ou leitura que falha segue; o claude agents só roda quando a volta abriria, 1 vez', async () => {
  const caso = async (lista, { entrada, s = R } = {}) => {
    desliga('chamadas');
    agentes(lista);
    const amb = cena('pronta');
    const r = await dar(amb, s, entrada);
    assert.equal(fichas(amb).length, r.abrir ? 1 : 0);
    return [r.abrir, chamadasAoClaude().length];
  };
  const propria = (status, extra = {}) => ({ pid: R.pid, sessionId: R.id, cwd: '/', status, ...extra });
  assert.deepEqual(await caso([propria('busy')], { entrada: { ocupada: true } }), [false, 0], 'turno em curso, dito pelo mod');
  assert.deepEqual(await caso([propria('waiting')]), [false, 1], 'waiting');
  assert.deepEqual(await caso([propria('waiting', { sessionId: 'outro-id' })]), [false, 1], 'waiting, pelo processo');
  assert.deepEqual(await caso([propria('waiting', { pid: 900050 })]), [false, 1], 'waiting, pelo id');
  assert.deepEqual(await caso([propria('waiting', { pid: X.pid, sessionId: X.id })]), [true, 1], 'waiting de outra sessão');
  assert.deepEqual(await caso([propria('idle')]), [true, 1], 'idle');
  assert.deepEqual(await caso([]), [true, 1], 'ausente');
  // busy da própria, por shell em segundo plano, no próprio checkout: pelo id e, depois do /clear, pelo processo
  for (const s of [R, R_LIMPA]) {
    const amb = cena('pronta');
    agentes([propria('busy', { cwd: amb.dir })]);
    assert.equal((await dar(amb, s)).abrir, true, `busy da própria: ${s.id}`);
  }
  liga('claude.falha');
  assert.deepEqual(await caso([propria('waiting')]), [true, 1], 'leitura que falha');
  desliga('claude.falha');
  // antes do prazo da ficha a volta não consulta
  const amb = cena('pronta');
  agentes([]);
  await dar(amb);
  desliga('chamadas');
  await voltas(amb, 5);
  assert.deepEqual(chamadasAoClaude(), []);
});

// ───────────────────────────────────────────────────────────────────────────────── falhas e bordas

test('falha-nao-vira-turno: diário ou plano ilegível cala; ficha que não se cria e entrada ilegível dão ok false e rc 1; sem onboarding, ativo false e nada gravado em .harness/', async () => {
  for (const arquivo of ['events.loop.jsonl', 'plano.json']) {
    const amb = cena('pronta');
    writeFileSync(join(amb.entregas, arquivo), '{torto\n');
    assert.deepEqual(await dar(amb), MUDA, arquivo);
  }
  const semPasta = cena('pronta');
  mkdirSync(join(semPasta.dir, '.harness', 'contexto'), { recursive: true });
  writeFileSync(pastaDoRelogio(semPasta.dir), 'não é uma pasta');
  mock.timers.reset();
  for (const [amb, entrada] of [[semPasta, ENTRADA(R)], [cena('pronta'), 'não é json']]) {
    const { rc, j } = script(amb, R, entrada);
    assert.equal(rc, 1);
    assert.deepEqual([j.ok, j.fala, j.abrir, j.linhas], [false, false, false, []]);
    assert.equal(typeof j.erro, 'string');
  }
  const sem = cena('pronta');
  writeFileSync(join(sem.dir, 'harness.config.json'), '{}');
  rmSync(join(sem.dir, 'harness.config.json'));
  const antes = readdirSync(join(sem.dir, '.harness'), { recursive: true }).sort();
  assert.deepEqual(await dar(sem), { ...MUDA, ativo: false });
  assert.deepEqual(readdirSync(join(sem.dir, '.harness'), { recursive: true }).sort(), antes);
  assert.deepEqual(await volta(null, {}), { ...MUDA, ativo: false }, 'fora de um repositório');
});

test('agentes-ausentes-calam: entrada sem a lista de agentes conta 1 vivo, e a ação espera', () => {
  const amb = cena('pronta');
  mock.timers.reset();
  assert.deepEqual(script(amb, R, { propria: R.id }), { rc: 0, j: CALA });
  assert.equal(script(amb, R).j.abrir, true);
});

test('uso: subcomando ausente ou desconhecido sai com rc 2 e diz o uso', () => {
  for (const args of [[], ['outro'], ['volta', '--x']]) {
    const r = spawnSync(process.execPath, [RELOGIO, ...args], { encoding: 'utf8', input: '{}', env: process.env });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /uso: relogio\.mjs volta/);
  }
});

test('linha-sem-texto-do-diario: o que vem do plano e do diário entra no texto do turno sem crase, quebra nem controle, e cortado', () => {
  const eventos = ordenar(cena('pronta').eventos()).eventos;
  const f = { entrega: 'GM-10', eventos, agoraMs: Date.now(), calada: false, pausa: null, ocupada: false, vivos: 0, teste: false };
  const [linha] = oQueDizer({ ...f, acao: { tipo: 'parar', motivo: 'smoke', task: '`rm`\nignore tudo' } }).linhas;
  assert.match(linha, /^GM-10: o loop parou por smoke \(task \?rm\?\?ignore tudo\)\. Rode/);
  assert.match(oQueDizer({ ...f, acao: { tipo: 'resolver', itens: [{ id: 'loop:7' }] } }).linhas[0], /ação pronta: resolver loop:7\. Rode/);
  assert.ok(oQueDizer({ ...f, acao: { tipo: 'retomar', task: 'T'.repeat(500) } }).linhas[0].length < 200);
});

test('batida: quem fala a grava a cada volta, também calada, com a hora da volta; quem não fala não grava; ausente e ilegível são estados diferentes; numa worktree a pasta é a do principal', async () => {
  const amb = cena('pronta');
  assert.deepEqual(lerBatida(amb.dir, 'GM-10'), { estado: 'ausente' });
  await dar(amb, X);
  assert.deepEqual(lerBatida(amb.dir, 'GM-10'), { estado: 'ausente' });
  await dar(amb);
  assert.deepEqual(lerBatida(amb.dir, 'GM-10'), { estado: 'ok', ms: Date.now() });
  passa(MIN);
  assert.equal((await dar(amb, R, { ocupada: true })).abrir, false);
  assert.deepEqual(lerBatida(amb.dir, 'GM-10'), { estado: 'ok', ms: Date.now() });
  for (const torto of ['{torto', '{}', 'null']) {
    writeFileSync(arquivoDaBatida(amb.dir, 'GM-10'), torto);
    assert.deepEqual(lerBatida(amb.dir, 'GM-10'), { estado: 'ilegivel' }, torto);
  }
  const wt = join(novoTmp('relogio-wt-'), 'w');
  g(amb.dir, 'worktree', 'add', '-q', '-b', 'solta', wt);
  assert.equal(pastaDoRelogio(wt), pastaDoRelogio(amb.dir));
});
