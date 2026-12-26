/**
 * GM-34 T6 (REQ-REL-1): o mod liga o relógio sem modelo, e as camadas se encaixam. O mod é o REAL (`mod/gabarito.mjs`, `register` e as funções do relógio) sobre um `$` de teste;
 * o script é o REAL (`relogio.mjs volta`, em processo próprio), o CLI do loop é o REAL (`loop.mjs`), o Stop é o REAL (`stop-loop.mjs`) e o painel é o REAL (`painel.mjs estado`):
 * nenhum dublê entre eles. Só o `$` (motor de sessão), a hora e os binários `ps` e `claude` são de teste: a hora do script vem de uma variável por um `--import` (nenhuma espera de tempo real
 * e nenhuma sessão real do `claude`).
 *   relogio-ativo-nao-pede-o-loop       o argv real do mod grava o sinal; o Stop e o painel reais não pedem o /loop; com fala false ou parado, voltam a pedir
 *   relogio-atravessa-as-camadas        a saída do script real, com task iniciada pelo CLI real, vira 1 turno no mod; o turno que falha volta ao script e muda o prazo da ficha seguinte
 *   relogio-parada-no-fim-do-turno      o fim de turno real do mod regrava `loop.parar` depois de `guarda.deny`: 60 voltas abrem 1 turno
 *   recarga-stop-pede-o-loop            (GM-35 T6) o mod recarregado devolve o `armado` do relógio na 1ª volta que cala (argv real do leitor e do gravador): o Stop e o painel reais voltam a pedir o /loop; o `armado` de um /loop não é tocado
 * Mutações: gates/test/mutacoes/gm34-t6.json e gm35-t6.json.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import * as diario from '../dist/diario.js';
import { MOTIVO_LIGAR_LOOP } from '../dist/depende.js';
import { pastaDoRelogio } from '../lib/relogio-batida.mjs';
import { executar } from '../scripts/stop-loop.mjs';
import { AQUI, CONFIG_PADRAO, ambiente, escreve, novoTmp, planoDe } from './_loop-cli-helpers.mjs';

const MIN = 60_000;
const HORA = 60 * MIN;
const PLUGIN = join(AQUI, '..', '..');
const MOD_URL = pathToFileURL(join(PLUGIN, 'mod', 'gabarito.mjs')).href;
const PAINEL = join(AQUI, '..', 'scripts', 'painel.mjs');

// ───────────────────────────────────────────────────────────────────────────────── ferramentas falsas e sessões

for (const k of Object.keys(process.env)) if (k.startsWith('GABARITO_') || k === 'CLAUDE_PROJECT_DIR' || k === 'CLAUDE_PID') delete process.env[k];
const FERR = novoTmp('relogio-lig-ferr-');
const ferr = (nome) => join(FERR, nome);
writeFileSync(ferr('ps'), `#!/bin/sh
echo "$PPID $(cat '${ferr('eu')}') Fri Dec 25 09:00:00 2026 node"
cat '${ferr('tabela')}'
`, { mode: 0o755 });
writeFileSync(ferr('claude'), `#!/bin/sh
cat '${ferr('agentes.json')}'
`, { mode: 0o755 });
/** A hora do script: `--import` que fixa `Date` em `RELOGIO_AGORA_FALSA` (ms). */
writeFileSync(ferr('hora-falsa.mjs'), `const base = Number(process.env.RELOGIO_AGORA_FALSA);
if (Number.isFinite(base)) {
  const Real = Date;
  globalThis.Date = class extends Real { constructor(...a) { if (a.length === 0) super(base); else super(...a); } static now() { return base; } };
}
`);
process.env.PATH = `${FERR}:${process.env.PATH}`;
process.env.GABARITO_ESTADO_DIR = ferr('estado');

const R = { id: 'sR', pid: 900001 };
const X = { id: 'sX', pid: 900002 };
const INICIO = (pid) => `Fri Dec 25 10:00:${String(pid % 60).padStart(2, '0')} 2026`;
writeFileSync(ferr('tabela'), [R, X].map((s) => `${s.pid} 1 ${INICIO(s.pid)} claude\n`).join(''));
writeFileSync(ferr('agentes.json'), '[]');
/** As próximas chamadas (CLI, script, Stop) são desta sessão: o `ps` a mostra como o `claude` acima de quem pergunta. */
function como(s) {
  writeFileSync(ferr('eu'), String(s.pid));
  process.env.CLAUDE_CODE_SESSION_ID = s.id;
}
como(R);
after(() => { rmSync(ferr('estado'), { recursive: true, force: true }); });

// ───────────────────────────────────────────────────────────────────────────────── a entrega, gravada pelo CLI real

const ONBOARDING = { ...CONFIG_PADRAO, fluxo: { resolvidoEm: '2026-11-01T00:00:00Z' } };
const T = (id) => ({ id, deps: [], arquivos: [`src/${id.toLowerCase()}.txt`] });
const cli = (amb, s, args) => {
  como(s);
  const r = amb.cli(args, { extra: { CLAUDE_CODE_SESSION_ID: s.id } });
  assert.equal(r.rc, 0, `${args.join(' ')}: ${r.out}${r.err}`);
  return r.j;
};
/** T1 integrada pela dona R e T2 livre: o Stop e o relógio dizem `despachar T2`. */
function pronta() {
  const amb = ambiente({ config: ONBOARDING, plano: planoDe([T('T1'), T('T2')]) });
  cli(amb, R, ['abrir', 'T1']);
  cli(amb, R, ['iniciar', 'T1', 'implementador']);
  amb.commitNaWt('T1', 'src/t1.txt');
  for (const a of [['concluir', 'T1'], ['iniciar', 'T1', 'revisor'], ['veredito', 'T1', 'APROVADO', '1', '0', '0'], ['integrar', 'T1']]) cli(amb, R, a);
  amb.fechar();
  return amb;
}

// ───────────────────────────────────────────────────────────────────────────────── o `$` de teste e o mod real

const drena = async () => { for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r)); };

/**
 * O mod real (todos os hooks de `register`) sobre um `$` de teste: relógio de timers falso (a hora é nossa), processos de verdade (o `relogio.mjs` com a hora falsa), a tela e o
 * `prompt.submit` gravados. `sessao` é a conversa; `recusa` faz o motor recusar o `prompt.submit`.
 */
let instancias = 0;
async function modDeTeste(amb, sessao, { recusa = false, percent = 10 } = {}) {
  // uma instância nova do mod por teste: as variáveis do módulo (o relógio ligado, o último fim de turno) recomeçam, como num reload
  const mod = await import(`${MOD_URL}?instancia=${++instancias}`);
  const hooks = new Map();
  mod.register((nome, a, b) => { const fn = typeof a === 'function' ? a : b; hooks.set(nome, [...(hooks.get(nome) ?? []), fn]); });
  const e = {
    now: Date.now(), timers: [], submits: [], toasts: [], notifies: [], store: new Map(), sessao: sessao.id, agentes: [], recusa, voltas: [],
  };
  const emitir = (nome, ev, final = async () => ({})) => {
    const lista = hooks.get(nome) ?? [];
    const passo = (i) => (x) => (i < lista.length ? lista[i]($, x, passo(i + 1)) : final(x));
    return passo(0)(ev);
  };
  const rodar = async (argv, init = {}) => {
    // o que o painel e as pontes de leitura do contexto fariam não é desta prova (e custa um `node` cada): só correm o relógio, a ponte do diário, o gravador e o leitor do sinal e as leituras de origem e base
    const marca = typeof argv[2] === 'string' ? /^\/\*gabarito:(\w+)\*\//.exec(argv[2])?.[1] : undefined;
    const ponte = argv.includes('--input-type=module');
    const relogio = String(argv[1]).endsWith('/gates/scripts/relogio.mjs');
    if (!relogio && !ponte && !['loop', 'lersinal', 'origem', 'lerbase'].includes(marca)) throw new Error('fora desta prova');
    if (relogio) e.voltas.push({ stdin: JSON.parse(init.stdin ?? 'null'), em: e.now });
    const [bin, ...resto] = argv;
    const r = spawnSync(bin === 'node' ? process.execPath : bin, relogio ? ['--import', pathToFileURL(ferr('hora-falsa.mjs')).href, ...resto] : resto, {
      cwd: init.cwd, input: init.stdin, encoding: 'utf8', timeout: init.timeoutMs ?? 30_000, env: { ...process.env, ...(relogio ? { RELOGIO_AGORA_FALSA: String(e.now) } : {}) },
    });
    if (r.error) throw r.error;
    return { exitCode: r.status, stdout: r.stdout, stderr: r.stderr, isStdoutTruncated: false, isStderrTruncated: false };
  };
  const $ = {
    plugin: { root: PLUGIN },
    session: {
      root: async () => amb.dir, id: async () => e.sessao, repo: async () => ({ root: amb.dir, remote: null, internal: false }),
      usage: async () => ({ startedAt: 0, context: { window: 200_000, percent, tokens: Math.round(percent * 2000) }, rateLimits: [] }),
    },
    agent: { list: async () => e.agentes },
    clock: {
      now: async () => e.now,
      after: (ms, fn) => { e.timers.push({ at: e.now + ms, fn, passo: null }); return {}; },
      every: (ms, fn) => { e.timers.push({ at: e.now + ms, fn, passo: ms }); return {}; },
    },
    process: { run: rodar },
    prompt: {
      submit: (a) => emitir('prompt.submit', a, async (x) => {
        if (!x.origin) e.submits.push(x.text);
        if (e.recusa === 'nada') return null; // o motor que recusa sem dizer nada
        return e.recusa ? { drop: 'recusado' } : { text: x.text };
      }),
    },
    ui: { toast: async (t) => { e.toasts.push(t); }, notify: async (t) => { e.notifies.push(t); return { isSent: true }; }, log: () => {} },
    store: { get: async (k) => e.store.get(k), set: async (k, v) => { e.store.set(k, v); }, delete: async (k) => { e.store.delete(k); } },
    fs: { exists: async (p) => existsSync(p), write: async (p, t) => writeFileSync(p, t) },
    env: { get: async (n) => process.env[n] },
    command: { run: async () => ({ text: '' }), register: async () => ({}) },
  };
  return {
    $, e,
    get submits() { return e.submits; },
    get voltas() { return e.voltas; },
    garantir() { mod.garantirRelogioDoGabarito($); },
    /** Anda a hora e dispara o que venceu, um timer por vez; cada volta termina antes da seguinte. */
    async avancar(ms) {
      const alvo = e.now + ms;
      for (;;) {
        e.timers.sort((a, b) => a.at - b.at);
        const t = e.timers.find((x) => x.at <= alvo);
        if (t === undefined) break;
        e.now = Math.max(e.now, t.at);
        if (t.passo === null) e.timers.splice(e.timers.indexOf(t), 1); else t.at += t.passo;
        t.fn();
        await drena();
      }
      e.now = alvo;
      await drena();
    },
    /** Salta a hora sem as voltas do meio (o relógio de 60 s recomeça dali). */
    saltar(ms) { e.now += ms; for (const t of e.timers) if (t.passo !== null) t.at = e.now + t.passo; },
    async fimDoTurno(extra = {}) {
      await emitir('turn.complete', { answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer', ...extra });
      await drena();
    },
    async stopDoMod(sessaoDoHook, crons) {
      await emitir('classic.Stop', { hook_event_name: 'Stop', session_id: sessaoDoHook, session_crons: crons });
      await this.avancar(0); // o mod grava o sinal fora do hook, num timer de 0 ms
    },
  };
}
const fichasDe = (amb) => { const p = pastaDoRelogio(amb.dir); return existsSync(p) ? readdirSync(p).filter((n) => !n.endsWith('.batida.json')).sort() : []; };

// ───────────────────────────────────────────────────────────────────────────────── relogio-ativo-nao-pede-o-loop

/** O Stop real (o mesmo hook do dono) para a sessão `s`: o texto que ele diz. */
async function stopReal(amb, s) {
  como(s);
  rmSync(join(amb.dir, '.harness', 'contexto', `stop-avisos.${s.id}.json`), { force: true }); // o "ligar o loop" é dito 1 vez por sessão: cada conferência parte de uma sessão que ainda não o ouviu
  const r = await executar(JSON.stringify({ session_id: s.id, cwd: amb.dir, background_tasks: [] }), process.env, amb.dir);
  return `${r?.systemMessage ?? ''}\n${r?.reason ?? ''}`;
}
/** O painel real (`painel.mjs estado --sessao`): os motivos do "depende de você". */
function motivosDoPainel(amb, s) {
  como(s);
  const r = spawnSync(process.execPath, [PAINEL, 'estado', '--sessao', s.id], { cwd: amb.dir, encoding: 'utf8', timeout: 60_000, env: process.env });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const j = JSON.parse(r.stdout.trim());
  assert.equal(j.ok, true, r.stdout);
  return j.estado.depende.map((i) => i.motivo);
}
const PEDE = /ligar o loop automático/;
const sinalDe = (amb, s) => { const f = join(amb.dir, '.harness', 'contexto', `loop-dinamico.${s.id}.json`); return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null; };

test('relogio-ativo-nao-pede-o-loop: a dona com o relógio ativo grava `armado` pelo argv real do mod, e o Stop e o painel reais não pedem o /loop; sem o relógio, os dois pedem', async () => {
  const amb = pronta();
  como(R);
  // antes do relógio: sem o sinal, os dois pedem
  assert.match(await stopReal(amb, R), PEDE);
  assert.ok(motivosDoPainel(amb, R).includes(MOTIVO_LIGAR_LOOP));

  // 1ª volta da dona: o script real diz que ela fala; o mod grava `armado` (pelo argv real do gravador de sinal) e abre o turno
  const m = await modDeTeste(amb, R);
  m.garantir();
  await m.avancar(0);
  assert.equal(m.voltas.length, 1);
  assert.equal(sinalDe(amb, R)?.estado, 'armado');
  assert.equal(sinalDe(amb, R)?.sessao, R.id);
  assert.equal(m.submits.length, 1);
  assert.doesNotMatch(await stopReal(amb, R), PEDE, 'o Stop real lê o armado da própria sessão');
  assert.ok(!motivosDoPainel(amb, R).includes(MOTIVO_LIGAR_LOOP), 'o painel real não pede o /loop');
});

test('relogio-ativo-nao-pede-o-loop (fala false): a auxiliar, que o script real cala, não grava armado, e o Stop e o painel reais pedem o /loop dela', async () => {
  const amb = pronta();
  como(X);
  const m = await modDeTeste(amb, X);
  m.garantir();
  await m.avancar(0);
  assert.equal(m.voltas.length, 1);
  assert.equal(sinalDe(amb, X), null, 'nenhum armado: a dona é outra sessão viva');
  assert.equal(m.submits.length, 0);
  await m.stopDoMod(X.id, []); // o Stop do mod grava o que os session_crons dizem: ausente
  assert.equal(sinalDe(amb, X)?.estado, 'ausente');
  assert.match(await stopReal(amb, X), PEDE);
  assert.ok(motivosDoPainel(amb, X).includes(MOTIVO_LIGAR_LOOP));
});

const SAIDA = (exitCode, stdout) => ({ exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false });
const CALA = [
  ['rc 1', () => SAIDA(1, '')],
  ['fala false', () => SAIDA(0, `${JSON.stringify({ ok: true, ativo: true, fala: false, abrir: false, avisar: false, linhas: [] })}\n`)],
  ['saída que não é JSON', () => SAIDA(0, 'não é json')],
  // o motor encerra a chamada que passou de 20 s: a promessa rejeita (d.ts, `$.process.run`: "Rejects when the command cannot start or is still running then")
  ['volta presa além do prazo', () => new Promise((_, rej) => setImmediate(() => rej(new Error('timeout de 20 s'))))],
];
for (const [nome, resposta] of CALA) {
  for (const [visto, crons, estado] of [['nenhum Stop visto', null, 'nao_conferivel'], ['Stop visto sem crons', [], 'ausente']]) {
    test(`relogio-ativo-nao-pede-o-loop (parado, ${nome}, ${visto}): na volta em que o relógio deixa de falar o sinal volta, SEM Stop do mod depois; o Stop e o painel reais, logo em seguida, voltam a pedir o /loop`, async () => {
      const amb = pronta();
      como(R);
      const m = await modDeTeste(amb, R);
      m.garantir();
      await m.avancar(0);
      assert.equal(sinalDe(amb, R)?.estado, 'armado');
      if (crons !== null) await m.stopDoMod(R.id, crons); // o Stop do mod (turno anterior) viu os session_crons
      assert.equal(sinalDe(amb, R)?.estado, 'armado'); // o relógio falava: o Stop também grava armado
      const rodar = m.$.process.run;
      m.$.process.run = (argv, init) => (String(argv[1]).endsWith('/gates/scripts/relogio.mjs') ? resposta() : rodar(argv, init));
      await m.avancar(MIN); // a volta que cala, e nenhum Stop do mod depois dela
      assert.equal(sinalDe(amb, R)?.estado, estado, 'o sinal voltou na mesma volta');
      assert.equal(sinalDe(amb, R)?.sessao, R.id);
      assert.match(await stopReal(amb, R), PEDE, 'o 1º Stop real já pede o /loop');
      assert.ok(motivosDoPainel(amb, R).includes(MOTIVO_LIGAR_LOOP), 'o painel real pede o /loop');
    });
  }
}

// ───────────────────────────────────────────────────────────────────────────────── recarga-stop-pede-o-loop (GM-35 T6)

/** A mesma sessão numa instância NOVA do mod (a recarga) cujo relógio, o script real, o motor não deixa falar: a volta de `relogio.mjs` sai com rc 1. */
async function modRecarregado(amb, s) {
  const m = await modDeTeste(amb, s);
  const rodar = m.$.process.run;
  m.$.process.run = (argv, init) => (String(argv[1]).endsWith('/gates/scripts/relogio.mjs') ? SAIDA(1, '') : rodar(argv, init));
  return m;
}
const arquivoDoSinal = (amb, s) => join(amb.dir, '.harness', 'contexto', `loop-dinamico.${s.id}.json`);

test('recarga-stop-pede-o-loop: o relógio armou, o mod recarregou e a 1ª volta cala ⇒ o sinal volta na mesma volta, pelo argv real do mod, e o Stop e o painel reais voltam a pedir o /loop', async () => {
  const amb = pronta();
  como(R);
  const antes = await modDeTeste(amb, R);
  antes.garantir();
  await antes.avancar(0);
  assert.equal(sinalDe(amb, R)?.estado, 'armado');
  assert.equal(sinalDe(amb, R)?.origem, 'relogio', 'o armado do relógio leva a origem');
  assert.doesNotMatch(await stopReal(amb, R), PEDE, 'com o relógio falando o Stop real não pede o /loop');
  assert.ok(!motivosDoPainel(amb, R).includes(MOTIVO_LIGAR_LOOP));

  const depois = await modRecarregado(amb, R); // a recarga: as variáveis do módulo recomeçam, o arquivo fica
  depois.garantir();
  await depois.avancar(0);
  assert.equal(sinalDe(amb, R)?.estado, 'nao_conferivel', 'a devolução saiu na 1ª volta, sem Stop do mod');
  assert.equal(sinalDe(amb, R)?.origem, undefined);
  assert.match(await stopReal(amb, R), PEDE, 'o 1º Stop real depois da recarga volta a pedir o /loop');
  assert.ok(motivosDoPainel(amb, R).includes(MOTIVO_LIGAR_LOOP), 'o painel real também');
  await depois.avancar(5 * MIN);
  assert.equal(sinalDe(amb, R)?.estado, 'nao_conferivel');
});

test('recarga-stop-pede-o-loop (o /loop do dono): o armado de um /loop com intervalo, que o Stop do mod gravou sem origem, não é devolvido pela recarga: arquivo igual em bytes, e o Stop e o painel reais seguem sem pedir o /loop', async () => {
  const amb = pronta();
  como(R);
  const antes = await modRecarregado(amb, R); // o relógio não fala: quem arma é o /loop do dono
  antes.garantir();
  await antes.avancar(0);
  await antes.stopDoMod(R.id, [{ id: 'c1', schedule: '*/5 * * * *', recurring: true, prompt: '/loop 5m x' }]);
  const gravado = readFileSync(arquivoDoSinal(amb, R), 'utf8');
  const sinal = JSON.parse(gravado);
  assert.equal(sinal.estado, 'armado');
  assert.equal(sinal.intervalo, 1);
  assert.equal(sinal.origem, undefined, 'o /loop não leva origem');
  assert.doesNotMatch(await stopReal(amb, R), PEDE, 'o Stop real lê o /loop como armado');
  assert.ok(!motivosDoPainel(amb, R).includes(MOTIVO_LIGAR_LOOP), 'o painel real também');

  const depois = await modRecarregado(amb, R);
  depois.garantir();
  await depois.avancar(0);
  await depois.avancar(5 * MIN);
  assert.equal(readFileSync(arquivoDoSinal(amb, R), 'utf8'), gravado, 'a recarga não mexeu no arquivo do /loop');
  assert.doesNotMatch(await stopReal(amb, R), PEDE);
  assert.ok(!motivosDoPainel(amb, R).includes(MOTIVO_LIGAR_LOOP));
});

test('recarga-stop-pede-o-loop (leitor real): sem arquivo, com arquivo ilegível ou de outra sessão no conteúdo, a recarga não grava nada', async () => {
  const OUTRA = `${JSON.stringify({ estado: 'armado', intervalo: 1, dinamico: 0, sessao: 'sX', em: new Date().toISOString(), origem: 'relogio' })}\n`;
  for (const [nome, texto] of [['sem arquivo', null], ['ilegível', '{nao json'], ['de outra sessão', OUTRA]]) {
    const amb = pronta();
    como(R);
    if (texto !== null) { mkdirSync(join(amb.dir, '.harness', 'contexto'), { recursive: true }); writeFileSync(arquivoDoSinal(amb, R), texto); }
    const m = await modRecarregado(amb, R);
    m.garantir();
    await m.avancar(0);
    await m.avancar(2 * MIN);
    if (texto === null) assert.equal(existsSync(arquivoDoSinal(amb, R)), false, nome);
    else assert.equal(readFileSync(arquivoDoSinal(amb, R), 'utf8'), texto, nome);
  }
});

test('recarga-stop-pede-o-loop (saída do leitor real): arquivo ausente ⇒ rc 0 e texto null; arquivo lido ⇒ o texto, byte a byte; leitura que falha por outro motivo (o caminho é uma pasta) ⇒ rc 1; sessão fora do padrão ⇒ nenhum pedido', async () => {
  const { lerSinalGravado } = await import(MOD_URL);
  const amb = pronta();
  const ler = (sessao) => { const q = lerSinalGravado({ sessao }); return spawnSync(process.execPath, q.argv.slice(1), { cwd: amb.dir, input: q.stdin, encoding: 'utf8', timeout: 30_000 }); };
  const ausente = ler(R.id);
  assert.equal(ausente.status, 0, ausente.stderr);
  assert.deepEqual(JSON.parse(ausente.stdout), { ok: true, texto: null });
  mkdirSync(join(amb.dir, '.harness', 'contexto'), { recursive: true });
  writeFileSync(arquivoDoSinal(amb, R), '{"x":1}\n');
  const lido = ler(R.id);
  assert.equal(lido.status, 0, lido.stderr);
  assert.deepEqual(JSON.parse(lido.stdout), { ok: true, texto: '{"x":1}\n' });
  mkdirSync(arquivoDoSinal(amb, X));
  const pasta = ler(X.id);
  assert.notEqual(pasta.status, 0, 'EISDIR não é arquivo ausente');
  assert.equal(lerSinalGravado({ sessao: '../x' }), null);
  assert.equal(lerSinalGravado({ sessao: undefined }), null);
});

/** Uma worktree git de verdade do repo `amb` (a sessão do dono pode abrir ali): o sinal da sessão mora no checkout PRINCIPAL. */
function worktreeDe(amb) {
  const dir = join(novoTmp('relogio-lig-wt-'), 'wt');
  const r = spawnSync('git', ['worktree', 'add', '-q', '-b', `wt-${process.pid}-${Math.random().toString(36).slice(2, 8)}`, dir], { cwd: amb.dir, encoding: 'utf8', timeout: 30_000 });
  assert.equal(r.status, 0, r.stderr);
  return dir;
}
const rodarReal = (q, cwd) => spawnSync(process.execPath, q.argv.slice(1), { cwd, input: q.stdin, encoding: 'utf8', timeout: 30_000 });

test('recarga-stop-pede-o-loop (caminho do sinal): o gravador e o leitor reais, a partir da raiz, de uma subpasta e de uma worktree git, escrevem e leem o MESMO arquivo, o da raiz principal; nada é criado no cwd', async () => {
  const { lerSinalGravado, gravarSinalLoop } = await import(MOD_URL);
  const amb = pronta();
  const sub = join(amb.dir, 'src');
  const wt = worktreeDe(amb);
  const wtSub = join(wt, 'src');
  mkdirSync(wtSub, { recursive: true });
  for (const [nome, cwd] of [['raiz', amb.dir], ['subpasta', sub], ['worktree', wt], ['subpasta da worktree', wtSub]]) {
    const sessao = `s-${nome.replace(/[^a-z]/g, '')}`;
    const principal = join(amb.dir, '.harness', 'contexto', `loop-dinamico.${sessao}.json`);
    // leitor primeiro: sem arquivo na raiz principal, ausente
    const vazio = rodarReal(lerSinalGravado({ sessao }), cwd);
    assert.equal(vazio.status, 0, `${nome}: ${vazio.stderr}`);
    assert.deepEqual(JSON.parse(vazio.stdout), { ok: true, texto: null }, nome);
    // gravador: o arquivo nasce na raiz principal
    const g = gravarSinalLoop({ pluginRoot: PLUGIN, estado: 'armado', intervalo: 1, dinamico: 0, sessao, emMs: Date.parse('2026-12-26T10:00:00Z'), origem: 'relogio' });
    const gr = rodarReal(g, cwd);
    assert.equal(gr.status, 0, `${nome}: ${gr.stderr}`);
    assert.equal(existsSync(principal), true, `${nome}: o sinal é gravado na raiz principal`);
    assert.equal(JSON.parse(readFileSync(principal, 'utf8')).sessao, sessao, nome);
    if (cwd !== amb.dir) assert.equal(existsSync(join(cwd, '.harness', 'contexto')), false, `${nome}: nada de .harness/contexto no cwd`);
    // leitor de novo: lê o arquivo da raiz principal, byte a byte
    const lido = rodarReal(lerSinalGravado({ sessao }), cwd);
    assert.equal(lido.status, 0, `${nome}: ${lido.stderr}`);
    assert.deepEqual(JSON.parse(lido.stdout), { ok: true, texto: readFileSync(principal, 'utf8') }, `${nome}: o leitor lê o arquivo da raiz principal`);
  }
});

test('recarga-stop-pede-o-loop (sem repositório): pasta sem git ⇒ o leitor real sai rc 0 com texto null, como arquivo ausente; o gravador real não grava', async () => {
  const { lerSinalGravado, gravarSinalLoop } = await import(MOD_URL);
  const fora = novoTmp('relogio-lig-semgit-');
  const lido = rodarReal(lerSinalGravado({ sessao: R.id }), fora);
  assert.equal(lido.status, 0, lido.stderr);
  assert.deepEqual(JSON.parse(lido.stdout), { ok: true, texto: null });
  const gr = rodarReal(gravarSinalLoop({ pluginRoot: PLUGIN, estado: 'armado', intervalo: 1, dinamico: 0, sessao: R.id, emMs: Date.now(), origem: 'relogio' }), fora);
  const semGit = spawnSync(process.execPath, lerSinalGravado({ sessao: R.id }).argv.slice(1), { cwd: fora, input: lerSinalGravado({ sessao: R.id }).stdin, encoding: 'utf8', timeout: 30_000, env: { ...process.env, PATH: '' } });
  assert.notEqual(semGit.status, 0, 'o git que nem inicia não é pasta fora de repositório: é erro, rc 1');
  assert.notEqual(gr.status, 0, 'sem repositório o gravador não grava');
  assert.equal(existsSync(join(fora, '.harness')), false);
});

// ───────────────────────────────────────────────────────────────────────────────── relogio-atravessa-as-camadas

test('relogio-atravessa-as-camadas: a ação que o CLI real deixou vira 1 turno no mod, com a linha do script real; o turno que falha volta ao script e a ficha seguinte sai em 5 min, não em 2 h', async () => {
  const amb = pronta();
  como(R);
  const m = await modDeTeste(amb, R);
  m.garantir();
  await m.avancar(0);
  assert.equal(m.submits.length, 1);
  assert.match(m.submits[0], /gabarito \(relógio\):\n- GM-10: há ação pronta: despachar T2 \(implementador\)\. Rode `loop\.mjs proxima` e siga o que ele devolver\./);
  assert.match(m.submits[0], /\n- Antes de agir, confira se outra sessão assumiu a entrega\./);
  assert.equal(fichasDe(amb).length, 1);
  assert.match(fichasDe(amb)[0], /^GM-10\.acao\.\d+\.1\.json$/);

  await m.fimDoTurno({ reason: 'error' }); // o turno do relógio falhou (erro de API)
  await m.avancar(4 * MIN); // voltas de 1 a 4 min: ainda dentro dos 5 min da falha
  assert.equal(m.submits.length, 1);
  await m.avancar(MIN); // 5 min
  assert.equal(m.submits.length, 2);
  assert.deepEqual(fichasDe(amb).map((n) => n.replace(/^GM-10\.acao\.\d+\./, '')), ['1.json', '2.json']);
  // o fim do turno chegou ao script nas voltas seguintes ao erro, e ele o contou
  assert.deepEqual(m.voltas.at(-1).stdin.fim, { ms: m.voltas[0].em, falhou: true });
});

test('relogio-atravessa-as-camadas (turno que não falha): a mesma ação, com o turno acabando bem, espera 2 h pela ficha seguinte', async () => {
  const amb = pronta();
  como(R);
  const m = await modDeTeste(amb, R);
  m.garantir();
  await m.avancar(0);
  assert.equal(m.submits.length, 1);
  await m.fimDoTurno(); // fim normal, pelo mod real inteiro (com a decisão do fim de turno): a ação segue sendo despachar T2
  await m.avancar(10 * MIN);
  assert.equal(m.submits.length, 1, 'dentro das 2 h');
  m.saltar(2 * HORA - 10 * MIN - MIN); // a ficha tem 2 h menos 1 min
  await m.avancar(MIN - 1);
  assert.equal(m.submits.length, 1);
  await m.avancar(MIN); // 2 h da ficha
  assert.equal(m.submits.length, 2);
  assert.equal(fichasDe(amb).length, 2);
});

test('relogio-nunca-derruba (clock.now que lança): a hora vem do sistema, o armado é gravado com ela e o turno abre', async () => {
  const amb = pronta();
  como(R);
  const m = await modDeTeste(amb, R);
  m.$.clock.now = async () => { throw new Error('sem relógio'); };
  m.garantir();
  const antes = Date.now();
  await m.avancar(0);
  const sinal = sinalDe(amb, R);
  assert.equal(sinal?.estado, 'armado');
  assert.ok(Date.parse(sinal.em) >= antes - 1000 && Date.parse(sinal.em) <= Date.now() + 1000, sinal.em);
  assert.equal(m.submits.length, 1);
});

for (const [nome, recusa] of [['recusado com drop', true], ['recusado sem dizer nada (null)', 'nada']]) {
  test(`relogio-fim-do-turno (prompt.submit ${nome}): o turno do relógio que o motor recusou vale como falha e não deixa turno em curso; o hook do prompt não lança`, async () => {
    const amb = pronta();
    como(R);
    const m = await modDeTeste(amb, R, { recusa });
    m.garantir();
    await m.avancar(0);
    assert.equal(m.submits.length, 1, 'tentou abrir o turno');
    await m.avancar(MIN);
    assert.deepEqual(m.voltas.at(-1).stdin.fim, { ms: m.voltas[0].em, falhou: true });
    assert.equal(m.voltas.at(-1).stdin.ocupada, false);
    // o hook do prompt devolve o que o motor devolveu, sem lançar
    const r = await m.$.prompt.submit({ text: 'outro', origin: { kind: 'plugin' } });
    assert.deepEqual(r, recusa === true ? { drop: 'recusado' } : null);
  });
}

// ───────────────────────────────────────────────────────────────────────────────── relogio-parada-no-fim-do-turno

test('relogio-parada-no-fim-do-turno: com o fim de turno real do mod regravando loop.parar depois de guarda.deny, 60 voltas abrem 1 turno', async () => {
  const amb = pronta();
  for (let i = 0; i < 2; i++) escreve(amb, 'loop', 'ci.resultado', { verde: false }, new Date().toISOString());
  como(R);
  const m = await modDeTeste(amb, R, { percent: 60 }); // o mod só consulta o núcleo (e só ele grava o `loop.parar`) com o contexto em X (50 %) ou acima
  m.garantir();
  await m.avancar(0);
  assert.equal(m.submits.length, 1);
  assert.match(m.submits[0], /o loop parou por ci_vermelho\. Rode `loop\.mjs proxima`/);
  for (let i = 1; i <= 60; i++) {
    if (i === 1 || i % 12 === 0) {
      // o fim de turno do dono: a guarda nega algo (evento que não é progresso) e o mod, no fim do turno, regrava o `loop.parar` do núcleo
      escreve(amb, 'sR', 'guarda.deny', {}, new Date().toISOString());
      await m.fimDoTurno();
    }
    await m.avancar(MIN);
  }
  const paradas = amb.eventos().filter((e) => e.tipo === 'loop.parar');
  assert.ok(paradas.length >= 5, `o mod regravou o loop.parar (${paradas.length}): ${JSON.stringify(m.e.toasts)} ${amb.eventos().map((e) => e.tipo).join(',')}`);
  assert.ok(paradas.every((p) => p.dados.motivo === 'ci_vermelho' && p.dados.task === undefined));
  assert.ok(m.voltas.length >= 61);
  assert.equal(m.submits.length, 1);
  assert.equal(fichasDe(amb).length, 1);
});
