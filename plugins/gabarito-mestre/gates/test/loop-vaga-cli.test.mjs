// GM-31 T7 (REQ-SES-1): `vaga` e `sessao` pelo `loop.mjs` real (processo filho) e a posse nos dois CLIs (`loop.mjs` e `entrega.mjs`).
// O módulo (`loop-vaga.mjs`) tem os testes dele em vaga.test.mjs; aqui: a ligação ao CLI, o rastro de `sessao abrir` na fila e os casos que a review da T4 apontou como sem teste.
// SESSÃO REAL NUNCA: todo teste põe `test/fixtures/gm31/claude` em primeiro no PATH, com FAKE_CLAUDE_DIR e GABARITO_ESTADO_DIR temporários, e confere isso antes de rodar.
// Quem roda o CLI é um processo de nome `claude-*` (a "regente" ou a "dona"), para o ancestral que `processoDaSessao` procura existir; processos têm teto de vida e são mortos pelo pid.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import * as diario from '../dist/diario.js';
import * as V from '../dist/vaga.js';
import { contexto, ESPEC_DO_CLI, Falha, lerDiarioEstrito, registrarFalha } from '../scripts/loop.mjs';
import * as lv from '../scripts/loop-vaga.mjs';
import { AQUI, ambiente, bytesDoDiario, g, novoTmp } from './_loop-cli-helpers.mjs';

const GATES = join(AQUI, '..');
const FAKE_BIN = join(AQUI, 'fixtures', 'gm31');
const SCRIPT_LOOP = join(GATES, 'scripts', 'loop.mjs');
const SCRIPT_ENTREGA = join(GATES, 'scripts', 'entrega.mjs');
const VAGA_JS = join(GATES, 'dist', 'vaga.js');
const ASSUNTO = 'validação';
const NOME = `GM-99 ${ASSUNTO}`;

// ── processos `claude-*` que rodam o CLI ──────────────────────────────────────────────────────────────────────────────────────

const SERVIDOR = `
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
setTimeout(() => process.exit(0), 150000);
const rl = createInterface({ input: process.stdin });
rl.on('close', () => process.exit(0));
rl.on('line', (l) => {
  const req = JSON.parse(l);
  const p = spawn(process.execPath, [req.script, ...req.args], { cwd: req.cwd, env: req.env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; let err = '';
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { err += d; });
  p.on('close', (rc) => process.stdout.write(JSON.stringify({ rid: req.rid, rc, out, err }) + '\\n'));
});
`;

const todosOsPais = [];
after(() => { for (const p of todosOsPais) { try { process.kill(p.pid, 'SIGKILL'); } catch { /* já saiu */ } } });

class Pai {
  constructor(a, nome) {
    const link = join(a.bin, nome);
    if (!existsSync(link)) symlinkSync(process.execPath, link);
    const servidor = join(a.base, 'servidor.mjs');
    if (!existsSync(servidor)) writeFileSync(servidor, SERVIDOR);
    this.p = spawn(link, [servidor], { stdio: ['pipe', 'pipe', 'inherit'], env: { PATH: process.env.PATH } });
    this.pid = this.p.pid;
    this.pendentes = new Map();
    this.n = 0;
    this.saiu = new Promise((ok) => this.p.on('exit', ok));
    createInterface({ input: this.p.stdout }).on('line', (l) => {
      const r = JSON.parse(l);
      this.pendentes.get(r.rid)?.(r);
      this.pendentes.delete(r.rid);
    });
    todosOsPais.push(this);
  }

  /** Roda `node <script> <args>` como filho deste processo; devolve `{rc, j, out, err}` (j = o JSON da última linha, ou null). */
  async rodar(script, args, env, cwd) {
    const rid = ++this.n;
    const r = await new Promise((ok, falha) => {
      const t = setTimeout(() => falha(new Error(`sem resposta: ${args.join(' ').slice(0, 120)}`)), 90000);
      this.pendentes.set(rid, (x) => { clearTimeout(t); ok(x); });
      this.p.stdin.write(`${JSON.stringify({ rid, script, args, env, cwd })}\n`);
    });
    let j = null;
    try { j = JSON.parse(r.out.trim().split('\n').at(-1)); } catch { /* fica null */ }
    return { rc: r.rc, j, out: r.out, err: r.err };
  }
}

// ── o ambiente de cada teste ────────────────────────────────────────────────────────────────────────────────────────────────────

function primeiroNoPath(nome, path) {
  for (const d of path.split(':')) {
    const p = join(d, nome);
    try { if (statSync(p).isFile()) return p; } catch { /* próximo */ }
  }
  return null;
}

/** A regente é o `ambiente()` de sempre (repositório da entrega GM-10 na branch dela); a vaga é um clone git à parte. */
function montar() {
  const amb = ambiente();
  const base = novoTmp('gm31-t7-');
  const a = { amb, base, estado: join(base, 'estado'), fake: join(base, 'fake'), conta: join(base, 'conta'), home: join(base, 'home'), bin: join(base, 'bin'), clone: join(base, 'clone') };
  for (const d of [a.fake, a.conta, a.home, a.bin, a.clone]) mkdirSync(d, { recursive: true });
  g(a.clone, 'init', '-q', '-b', 'main');
  writeFileSync(join(a.fake, 'modo'), 'normal');
  a.env = (extra = {}) => {
    const PATH = `${FAKE_BIN}:${amb.env.PATH}`;
    assert.equal(primeiroNoPath('claude', PATH), join(FAKE_BIN, 'claude'), 'o primeiro claude do PATH tem de ser o falso: sessão real nunca em teste');
    const base = {
      ...amb.env, PATH, HOME: a.home, GABARITO_ESTADO_DIR: a.estado, FAKE_CLAUDE_DIR: a.fake, FAKE_VAGA_JS: VAGA_JS, FAKE_TTL_MS: '60000',
      CLAUDE_CONFIG_DIR: a.conta, CLAUDE_CODE_SESSION_ID: 'regente-1',
    };
    // GM-33 T26: o terminal de quem roda a suíte nunca vai ao CLI de teste (o `osascript` real abriria aba na tela do dono); só `extra` põe terminal aqui
    for (const k of ['TERM_PROGRAM', 'ITERM_SESSION_ID', 'LC_TERMINAL', 'CURSOR_TRACE_ID']) delete base[k];
    assert.equal(extra.ITERM_SESSION_ID, undefined, 'o CLI de teste nunca roda com iTerm: o osascript real abriria aba na tela do dono');
    return { ...base, ...extra };
  };
  a.pai = (nome = 'claude-r1') => new Pai(a, nome);
  a.loop = (pai, args, extra) => pai.rodar(SCRIPT_LOOP, args, a.env(extra), amb.dir);
  a.entrega = (pai, args, extra) => pai.rodar(SCRIPT_ENTREGA, args, a.env(extra), amb.dir);
  a.modo = (m) => writeFileSync(join(a.fake, 'modo'), m);
  a.chamadas = () => { try { return readFileSync(join(a.fake, 'argv.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
  a.bgs = () => a.chamadas().filter((x) => x.argv.includes('--bg'));
  a.sessoes = () => { try { return JSON.parse(readFileSync(join(a.fake, 'sessoes.json'), 'utf8')); } catch { return []; } };
  /** Registro direto na pasta de estado (para os testes que partem de uma vaga pronta). */
  a.registrarDireto = (apelido = 'vaga-a') => {
    V.garantirPasta(a.estado);
    assert.equal(V.criarExclusivo(V.arqRegistro(a.estado, apelido), { apelido, raiz: a.clone, conta: a.conta, recursos: [], mcp: null, em: Date.now() }), true);
  };
  a.reservar = ({ apelido = 'vaga-a', regente, tentativas = 1, prazoEm = 60000, ids = [], nome = NOME } = {}) => {
    const token = randomBytes(24).toString('hex');
    const reserva = {
      token, nome, entrega: 'GM-99', em: Date.now(), prazo: Date.now() + prazoEm, tentativas, ids,
      regente: regente ?? { sessao: 'regente-1', pid: process.pid, inicio: V.inicioDoProcesso(process.pid), entrega: 'GM-10', repo: amb.dir, conta: a.conta },
    };
    const r = V.mudarReserva(apelido, { GABARITO_ESTADO_DIR: a.estado }, () => reserva);
    assert.equal(r.ok && r.mudou, true);
    return { token, reserva };
  };
  a.reservaVigente = (apelido = 'vaga-a') => V.lerReserva(a.estado, apelido);
  a.limpar = async () => {
    for (const s of a.sessoes()) {
      if (Number.isInteger(s.pid) && s.pid > 1 && s.pid !== process.pid) { try { process.kill(s.pid, 'SIGKILL'); } catch { /* já morreu */ } }
    }
  };
  return a;
}

async function caso(fn) {
  const a = montar();
  try { await fn(a); } finally { await a.limpar(); }
}

const falhas = (amb) => amb.eventos().filter((e) => e.tipo === 'operacao.falhou');
const eventosDeVaga = (amb) => amb.eventos().filter((e) => e.tipo.startsWith('vaga.'));
const ok = (r, rotulo = '') => { assert.equal(r.rc, 0, `${rotulo} ${r.out}${r.err}`); return r.j; };
const ABRIR = ['sessao', 'abrir', 'vaga-a', '--entrega', 'GM-99', '--assunto', ASSUNTO];
const itensDeOperacao = async (a, pai) => ok(await a.loop(pai, ['fila', 'listar']), 'fila listar').itens.filter((i) => i.tipo === 'operacao');

// ── vaga e sessao pelo CLI ──────────────────────────────────────────────────────────────────────────────────────────────────

test('vaga-e-sessao-pelo-cli: registrar, abrir, listar e fechar com o claude falso; os 3 eventos ficam na entrega da regente e nenhum segredo neles', async () => {
  await caso(async (a) => {
    const pai = a.pai();
    const reg = ok(await a.loop(pai, ['vaga', 'registrar', 'vaga-a', '--raiz', a.clone]), 'registrar');
    assert.deepEqual([reg.ok, reg.apelido, reg.mcp], [true, 'vaga-a', false]);
    assert.equal(reg.avisos.length, 1, 'a resposta do registrar avisa dos conectores');
    const abriu = ok(await a.loop(pai, ABRIR), 'abrir');
    assert.deepEqual([abriu.ok, abriu.nome, abriu.tentativa], [true, NOME, 1]);
    assert.match(abriu.id, /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/);
    assert.equal(a.bgs().length, 1, 'um só --bg');
    assert.ok(a.bgs()[0].argv.includes('--strict-mcp-config'));
    const token = a.reservaVigente().reserva.token;
    const viva = ok(await a.loop(pai, ['vaga', 'listar']), 'listar');
    assert.deepEqual(viva.vagas.map((v) => [v.apelido, v.estado, v.nome, v.entrega]), [['vaga-a', 'viva', NOME, 'GM-99']]);
    const fechou = ok(await a.loop(pai, ['sessao', 'fechar', 'vaga-a']), 'fechar');
    assert.deepEqual([fechou.ok, fechou.apelido, fechou.id], [true, 'vaga-a', abriu.id]);
    assert.equal(ok(await a.loop(pai, ['vaga', 'listar']), 'listar 2').vagas[0].estado, 'livre');
    const evs = eventosDeVaga(a.amb);
    assert.deepEqual(evs.map((e) => e.tipo), ['vaga.registrada', 'vaga.aberta', 'vaga.fechada']);
    assert.deepEqual(evs.map((e) => e.dados), [{ apelido: 'vaga-a' }, { apelido: 'vaga-a', entrega: 'GM-99', nome: NOME, id: abriu.id, tentativa: 1 }, { apelido: 'vaga-a', id: abriu.id }]);
    assert.deepEqual([...new Set(evs.map((e) => e.agente))], ['orquestrador']);
    assert.equal(existsSync(join(a.amb.dir, '.harness', 'entregas', 'GM-99')), false, '--entrega do abrir é só a entrega que será aberta: o evento não vai para ela');
    const texto = JSON.stringify(a.amb.eventos());
    for (const segredo of [token, a.clone, a.conta, a.estado]) assert.equal(texto.includes(segredo), false, 'token, clone, conta e pasta de estado nunca entram no diário');
  });
});

test('subcomando-vem-primeiro: vaga e sessao com flag antes do subcomando, sem subcomando ou sem apelido são uso (rc 2); nada é lido nem gravado e o claude falso não é chamado', async () => {
  await caso(async (a) => {
    const pai = a.pai();
    const antes = bytesDoDiario(a.amb);
    const casos = [
      ['vaga', '--raiz', a.clone, 'registrar', 'vaga-a'], ['vaga', '--entrega', 'GM-10', 'listar'], ['vaga'], ['vaga', 'apagar', 'vaga-a'],
      ['sessao', '--entrega', 'GM-99', 'abrir', 'vaga-a', '--assunto', 'x'], ['sessao', '--assunto', 'x', 'fechar', 'vaga-a'], ['sessao'], ['sessao', 'abrir'], ['sessao', 'fechar'], ['sessao', 'sumir', 'vaga-a'],
    ];
    for (const args of casos) {
      const r = await a.loop(pai, args);
      assert.equal(r.rc, 2, `${args.join(' ')}: ${r.out}${r.err}`);
      assert.equal(r.j.erro, 'uso', args.join(' '));
    }
    assert.deepEqual(bytesDoDiario(a.amb), antes);
    assert.deepEqual(a.chamadas(), [], 'o claude falso não foi chamado');
    assert.equal(existsSync(a.estado), false, 'a pasta de estado não nasceu');
  });
});

test('vaga-e-sessao-recusam-a-flag-sessao: com a regente morta, --sessao é uso (rc 2) em todo subcomando; a reserva, o diário e o claude falso ficam como estavam', async () => {
  await caso(async (a) => {
    const pai = a.pai();
    a.registrarDireto();
    const morta = spawn(process.execPath, ['-e', 'process.exit(0)'], { stdio: 'ignore' });
    const mortaPid = morta.pid;
    await new Promise((x) => morta.on('exit', x));
    a.reservar({ regente: { sessao: 'morta-1', pid: mortaPid, inicio: 'Mon Jan  1 00:00:00 2001', entrega: 'GM-10', repo: a.amb.dir, conta: a.conta } });
    const reservaAntes = JSON.stringify(a.reservaVigente());
    const antes = bytesDoDiario(a.amb);
    const casos = [
      ['sessao', 'fechar', 'vaga-a', '--sessao', 'morta-1'], ['sessao', 'assumir', 'vaga-a', '--sessao', 'morta-1'], ['sessao', 'recuperar', 'vaga-a', '--sessao', 'morta-1'],
      ['sessao', 'abrir', 'vaga-a', '--entrega', 'GM-99', '--assunto', 'x', '--sessao', 'morta-1'], ['vaga', 'listar', '--sessao', 'morta-1'], ['vaga', 'registrar', 'vaga-b', '--raiz', a.clone, '--sessao', 'morta-1'],
    ];
    for (const args of casos) {
      const r = await a.loop(pai, args);
      assert.equal(r.rc, 2, `${args.join(' ')}: ${r.out}${r.err}`);
      assert.equal(r.j.erro, 'uso', args.join(' '));
    }
    assert.equal(JSON.stringify(a.reservaVigente()), reservaAntes, 'a reserva não mudou: ninguém assumiu a vaga pela flag');
    assert.deepEqual(bytesDoDiario(a.amb), antes);
    assert.deepEqual(a.chamadas(), []);
  });
});

// ── a posse nos dois CLIs ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Vaga com reserva e posse da `dona` (um processo `claude-dona`): o ambiente dos CLIs de uma sessão da vaga. */
function vagaComDona(a, dona, { apelido = 'vaga-a', comPosse = true } = {}) {
  a.registrarDireto(apelido);
  const { token } = a.reservar({ apelido });
  if (comPosse) {
    const posse = { token, id: 'dona1234', sessao: 'dona-1', pid: dona.pid, inicio: V.inicioDoProcesso(dona.pid) };
    assert.equal(V.criarExclusivo(V.arqPosse(a.estado, apelido, token), posse), true);
  }
  return { GABARITO_VAGA: apelido, GABARITO_VAGA_TOKEN: token };
}

const COMANDOS_DO_LOOP = () => [[], ['xyz'], ...Object.keys(ESPEC_DO_CLI).flatMap((nome) => [[nome], [nome, '--entrega', 'GM-10']]), ['anotar', '--tipo', 'ideia', '--texto', 'x']];
const COMANDOS_DA_ENTREGA = [['decidir'], ['executar'], ['devolver', '--motivo', 'x'], ['decidir', '--entrega', 'GM-10'], []];

test('cli-nega-copia: token sem posse, token que não vale e cópia da dona viva: todo comando do loop e do script de entrega recusa com sessao_sem_posse em JSON (nunca excecao) e o diário fica com os mesmos bytes', async () => {
  await caso(async (a) => {
    const dona = a.pai('claude-dona');
    const copia = a.pai('claude-copia');
    const casos = [
      ['sem posse (a sessão ainda não confirmou)', vagaComDona(a, dona, { apelido: 'vaga-a', comPosse: false })],
      ['cópia: a dona está viva em outro processo, com o mesmo sessionId dela', { ...vagaComDona(a, dona, { apelido: 'vaga-b' }), CLAUDE_CODE_SESSION_ID: 'dona-1' }],
      ['token que não é o da reserva vigente', { GABARITO_VAGA: 'vaga-a', GABARITO_VAGA_TOKEN: randomBytes(24).toString('hex') }],
    ];
    for (const [rotulo, tokenEnv] of casos) {
      const antes = bytesDoDiario(a.amb);
      for (const args of COMANDOS_DO_LOOP()) {
        const r = await a.loop(copia, args, tokenEnv);
        assert.equal(r.j?.erro, 'sessao_sem_posse', `${rotulo}: loop ${args.join(' ')} -> ${r.out}${r.err}`);
        assert.equal(r.rc, 1, `${rotulo}: loop ${args.join(' ')}`);
      }
      for (const args of COMANDOS_DA_ENTREGA) {
        const r = await a.entrega(copia, args, tokenEnv);
        assert.equal(r.j?.erro, 'sessao_sem_posse', `${rotulo}: entrega ${args.join(' ')} -> ${r.out}${r.err}`);
        assert.equal(r.rc, 1, `${rotulo}: entrega ${args.join(' ')}`);
      }
      assert.deepEqual(bytesDoDiario(a.amb), antes, `${rotulo}: nada gravado`);
    }
    assert.deepEqual(a.chamadas(), [], 'o claude falso não foi chamado');
  });
});

test('cli-da-dona-passa: a dona (o processo da posse) roda o loop e o script de entrega; o que a recusa é só o que a vaga nunca faz (abrir, fechar, assumir vagas)', async () => {
  await caso(async (a) => {
    const dona = a.pai('claude-dona');
    const tokenEnv = vagaComDona(a, dona);
    const fila = await a.loop(dona, ['fila', 'listar'], tokenEnv);
    assert.equal(fila.rc, 0, fila.out + fila.err);
    assert.equal(fila.j.ok, true);
    const lista = await a.loop(dona, ['vaga', 'listar'], tokenEnv);
    assert.equal(lista.j?.ok, true, lista.out);
    const decidir = await a.entrega(dona, ['decidir'], tokenEnv);
    assert.notEqual(decidir.j?.erro, 'sessao_sem_posse', decidir.out);
    for (const args of [['sessao', 'fechar', 'vaga-a'], ['sessao', 'abrir', 'vaga-a', '--entrega', 'GM-99', '--assunto', 'x'], ['sessao', 'assumir', 'vaga-a'], ['sessao', 'recuperar', 'vaga-a'], ['vaga', 'registrar', 'vaga-b', '--raiz', a.clone]]) {
      const r = await a.loop(dona, args, tokenEnv);
      assert.equal(r.j?.erro, 'sessao_de_vaga', `${args.join(' ')}: ${r.out}`);
    }
  });
});

test('cli-sem-token-igual: sem token (ou com token vazio) o CLI age como sempre, com ou sem vaga reservada na pasta de estado', async () => {
  await caso(async (a) => {
    const pai = a.pai();
    const semNada = ok(await a.loop(pai, ['fila', 'listar'], { GABARITO_ESTADO_DIR: undefined }), 'sem estado');
    a.registrarDireto();
    a.reservar();
    const comVaga = ok(await a.loop(pai, ['fila', 'listar']), 'com vaga reservada, sem token');
    const vazio = ok(await a.loop(pai, ['fila', 'listar'], { GABARITO_VAGA: '', GABARITO_VAGA_TOKEN: '' }), 'token vazio');
    assert.deepEqual(comVaga, semNada);
    assert.deepEqual(vazio, semNada);
    const proxima = await a.loop(pai, ['proxima']);
    assert.notEqual(proxima.j?.erro, 'sessao_sem_posse', proxima.out);
    assert.equal((await a.entrega(pai, ['decidir'])).j?.erro === 'sessao_sem_posse', false);
  });
});

// ── a fila e o `sessao abrir` ─────────────────────────────────────────────────────────────────────────────────────────────────────

test('abrir-no-teto-vira-item: o teto de aberturas grava operacao.falhou {comando: "sessao abrir vaga-a"} sem task, abre 1 item do orquestrador, e vaga.aberta o fecha', async () => {
  await caso(async (a) => {
    const pai = a.pai();
    ok(await a.loop(pai, ['vaga', 'registrar', 'vaga-a', '--raiz', a.clone]), 'registrar');
    const teto = join(a.estado, 'aberturas.jsonl');
    writeFileSync(teto, `${Array.from({ length: 6 }, () => JSON.stringify({ em: Date.now() })).join('\n')}\n`);
    const r = await a.loop(pai, ABRIR);
    assert.equal(r.rc, 1, r.out);
    assert.equal(r.j.erro, 'teto_de_aberturas');
    const [f] = falhas(a.amb);
    assert.equal(falhas(a.amb).length, 1);
    assert.equal(f.dados.comando, 'sessao abrir vaga-a');
    assert.deepEqual(Object.keys(f.dados).sort(), ['comando', 'motivo'], 'sem task: o apelido está no comando');
    assert.match(f.dados.motivo, /^teto_de_aberturas: /);
    assert.equal(f.dados.motivo.includes('\n'), false, 'motivo em 1 linha');
    const itens = await itensDeOperacao(a, pai);
    assert.equal(itens.length, 1);
    assert.equal(itens[0].responsavel, 'orquestrador');
    assert.equal(a.bgs().length, 0, 'o teto vale: nada foi aberto');
    // repetir a falha não abre outro item
    await a.loop(pai, ABRIR);
    assert.equal((await itensDeOperacao(a, pai)).length, 1);
    // o teto passa (a hora anda): o abrir que dá certo grava vaga.aberta e fecha o item
    writeFileSync(teto, '');
    ok(await a.loop(pai, ABRIR), 'abrir');
    assert.equal(eventosDeVaga(a.amb).filter((e) => e.tipo === 'vaga.aberta').length, 1);
    assert.deepEqual(await itensDeOperacao(a, pai), []);
  });
});

test('sessao-abrir-entrega-publicada-recusa: a entrega que seria aberta já publicada é recusada antes de qualquer efeito; a da regente segue valendo e a não publicada abre', async () => {
  await caso(async (a) => {
    const pai = a.pai();
    ok(await a.loop(pai, ['vaga', 'registrar', 'vaga-a', '--raiz', a.clone]), 'registrar');
    const pasta = join(a.amb.dir, '.harness', 'entregas', 'GM-77');
    mkdirSync(pasta, { recursive: true });
    const r0 = diario.append(pasta, 'loop', { ts: '2026-01-02T00:00:00.000Z', autor: 't@t', sessao: 'loop', agente: 'orquestrador', tipo: 'entrega.encerrada', dados: { entrega: 'GM-77', pr: 5, via: 'head', mergeado_em: '2026-01-02T00:00:00.000Z' } });
    assert.ok(r0.ok && r0.gravado === 'evento', JSON.stringify(r0));
    const antes = bytesDoDiario(a.amb);
    const reservaAntes = JSON.stringify(a.reservaVigente());
    const r = await a.loop(pai, ['sessao', 'abrir', 'vaga-a', '--entrega', 'GM-77', '--assunto', 'x']);
    assert.equal(r.rc, 1, r.out);
    assert.equal(r.j.erro, 'entrega_publicada');
    assert.deepEqual(bytesDoDiario(a.amb), antes, 'nada gravado: a recusa não é erro com rastro');
    assert.equal(JSON.stringify(a.reservaVigente()), reservaAntes, 'a vaga não foi reservada');
    assert.deepEqual(a.bgs(), []);
    ok(await a.loop(pai, ABRIR), 'a entrega não publicada abre');
    assert.equal(a.bgs().length, 1);
  });
});

test('erro-sem-token-nem-caminho: erro de abrir ou de registrar nunca leva token, clone, conta nem pasta de estado à saída ou ao diário; o que o módulo lança fora de Falha vira excecao sem o texto original', async () => {
  await caso(async (a) => {
    const pai = a.pai();
    ok(await a.loop(pai, ['vaga', 'registrar', 'vaga-a', '--raiz', a.clone]), 'registrar');
    const proibidos = () => {
      const l = a.reservaVigente();
      const token = l !== null && l !== 'ilegivel' && V.ocupada(l.reserva) ? [l.reserva.token] : [];
      return [...token, a.clone, a.conta, a.estado, a.base];
    };
    const confere = (rotulo, ...rs) => {
      const texto = `${rs.map((r) => r.out + r.err).join('\n')}\n${JSON.stringify(a.amb.eventos())}`;
      for (const s of proibidos()) assert.equal(texto.includes(s), false, `${rotulo}: "${s.slice(0, 12)}…" vazou`);
    };
    // 1) a abertura que falhou (a reserva fica com o token)
    a.modo('failed');
    const falhou = await a.loop(pai, ABRIR);
    assert.equal(falhou.j.erro, 'abertura_falhou', falhou.out);
    assert.ok(proibidos().length === 5, 'a reserva tem token');
    confere('abertura_falhou', falhou);
    // 2) a pasta sem confiança (a reserva é desfeita para a 2ª tentativa)
    a.modo('nao_confiada');
    const trust = await a.loop(pai, ABRIR);
    assert.equal(trust.j.erro, 'pasta_sem_confianca', trust.out);
    confere('pasta_sem_confianca', trust);
    // 3) o teto
    writeFileSync(join(a.estado, 'aberturas.jsonl'), `${Array.from({ length: 6 }, () => JSON.stringify({ em: Date.now() })).join('\n')}\n`);
    const teto = await a.loop(pai, ABRIR);
    assert.equal(teto.j.erro, 'teto_de_aberturas', teto.out);
    confere('teto_de_aberturas', teto);
    // 4) a exceção: a pasta de estado fica sob um arquivo, o mkdir lança com o caminho na mensagem
    const arquivo = join(a.base, 'arquivo-no-lugar-da-pasta');
    writeFileSync(arquivo, 'x');
    const sob = join(arquivo, 'estado');
    const exc = await a.loop(pai, ['vaga', 'registrar', 'vaga-b', '--raiz', a.clone], { GABARITO_ESTADO_DIR: sob });
    assert.equal(exc.rc, 1, exc.out);
    assert.equal(exc.j.erro, 'excecao', exc.out);
    assert.equal(`${exc.out}${exc.err}`.includes(sob), false, 'o caminho da exceção não sai');
    assert.equal(`${exc.out}${exc.err}`.includes(arquivo), false);
  });
});

// ── o rastro de `sessao abrir` (um teste por erro da lista) ───────────────────────────────────────────────────────────────────

const ERROS_DE_ABRIR = ['teto_de_aberturas', 'teto_de_tentativas', 'abertura_falhou', 'abertura_incerta', 'pasta_sem_confianca', 'settings_nao_gravado', 'aberturas_ilegivel', 'posse_ilegivel', 'reserva_ilegivel'];

describe('operacao-falhou-sessao-abrir: o que a deixa sem sessão grava operacao.falhou com o comando exato', () => {
  for (const erro of ERROS_DE_ABRIR) {
    test(`operacao-falhou-sessao-abrir: ${erro} grava 1 evento "sessao abrir vaga-a" sem task, motivo em 1 linha`, () => {
      const amb = ambiente();
      registrarFalha(contexto(amb.dir, {}), 'sessao abrir vaga-a', undefined, new Falha(erro, 'x\ny'));
      assert.deepEqual(falhas(amb).map((f) => f.dados), [{ comando: 'sessao abrir vaga-a', motivo: `${erro}: x y` }]);
    });
  }

  test('operacao-falhou-sessao-abrir: recusa de uso ou de estado, erro de outro comando e exceção fora de Falha não gravam; o comando de outro comando não aceita erro de abrir', () => {
    const amb = ambiente();
    const c = contexto(amb.dir, {});
    for (const erro of ['uso', 'nome_em_uso', 'vaga_ocupada', 'vaga_inexistente', 'agents_ilegivel', 'vaga_outra_conta', 'ja_aberta', 'abrir_bypass', 'nome_longo', 'merge_falhou', 'vaga_ilegivel', 'diario_ilegivel', 'segredo_no_assunto']) {
      registrarFalha(c, 'sessao abrir vaga-a', undefined, new Falha(erro, 'x'));
    }
    registrarFalha(c, 'sessao abrir vaga-a', undefined, new Error('abertura_falhou'));
    for (const comando of ['abrir', 'integrar']) registrarFalha(c, comando, 'T1', new Falha('abertura_falhou', 'x'));
    registrarFalha(c, 'sessao fechar vaga-a', undefined, new Falha('abertura_falhou', 'x'));
    assert.deepEqual(falhas(amb), []);
  });

  test('operacao-falhou-sessao-abrir: a entrega publicada não recebe o evento e o erro do abrir segue', () => {
    const amb = ambiente();
    amb.semear([['entrega.encerrada', { entrega: 'GM-10', pr: 5, via: 'head', mergeado_em: '2026-01-02T00:00:00.000Z' }]]);
    const antes = bytesDoDiario(amb);
    registrarFalha(contexto(amb.dir, {}), 'sessao abrir vaga-a', undefined, new Falha('teto_de_aberturas', 'x'));
    assert.deepEqual(bytesDoDiario(amb), antes);
  });

  test('operacao-falhou-sessao-abrir: teto_de_tentativas pelo CLI (a vaga gastou as 2 tentativas, prazo vencido, regente a mesma)', async () => {
    await caso(async (a) => {
      const pai = a.pai();
      a.registrarDireto();
      a.reservar({ tentativas: 2, prazoEm: -1000, regente: { sessao: 'regente-1', pid: pai.pid, inicio: V.inicioDoProcesso(pai.pid), entrega: 'GM-10', repo: a.amb.dir, conta: a.conta } });
      const r = await a.loop(pai, ABRIR);
      assert.equal(r.j?.erro, 'teto_de_tentativas', r.out + r.err);
      assert.deepEqual(falhas(a.amb).map((f) => f.dados.comando), ['sessao abrir vaga-a']);
      assert.match(falhas(a.amb)[0].dados.motivo, /^teto_de_tentativas: /);
      assert.equal((await itensDeOperacao(a, pai)).length, 1);
      assert.deepEqual(a.bgs(), []);
    });
  });

  test('operacao-falhou-sessao-abrir: abertura_falhou pelo CLI (a sessão abriu em state failed)', async () => {
    await caso(async (a) => {
      const pai = a.pai();
      ok(await a.loop(pai, ['vaga', 'registrar', 'vaga-a', '--raiz', a.clone]), 'registrar');
      a.modo('failed');
      const r = await a.loop(pai, ABRIR);
      assert.equal(r.j?.erro, 'abertura_falhou', r.out + r.err);
      assert.deepEqual(falhas(a.amb).map((f) => [f.dados.comando, f.dados.motivo.startsWith('abertura_falhou: ')]), [['sessao abrir vaga-a', true]]);
    });
  });

  test('operacao-falhou-sessao-abrir: pasta_sem_confianca pelo CLI (o claude recusa a pasta)', async () => {
    await caso(async (a) => {
      const pai = a.pai();
      ok(await a.loop(pai, ['vaga', 'registrar', 'vaga-a', '--raiz', a.clone]), 'registrar');
      a.modo('nao_confiada');
      const r = await a.loop(pai, ABRIR);
      assert.equal(r.j?.erro, 'pasta_sem_confianca', r.out + r.err);
      assert.deepEqual(falhas(a.amb).map((f) => f.dados.comando), ['sessao abrir vaga-a']);
    });
  });

  test('operacao-falhou-sessao-abrir: settings_nao_gravado pelo CLI (o arquivo de settings da vaga não se grava) e a reserva é desfeita', async () => {
    await caso(async (a) => {
      const pai = a.pai();
      ok(await a.loop(pai, ['vaga', 'registrar', 'vaga-a', '--raiz', a.clone]), 'registrar');
      mkdirSync(join(a.estado, 'vaga-a.settings.json')); // uma pasta no lugar do arquivo: o `wx` não abre
      const r = await a.loop(pai, ABRIR);
      assert.equal(r.j?.erro, 'settings_nao_gravado', r.out + r.err);
      assert.deepEqual(falhas(a.amb).map((f) => f.dados.comando), ['sessao abrir vaga-a']);
      assert.deepEqual(a.bgs(), []);
    });
  });

  test('operacao-falhou-sessao-abrir: aberturas_ilegivel pelo CLI (o registro de aberturas da máquina está torto)', async () => {
    await caso(async (a) => {
      const pai = a.pai();
      ok(await a.loop(pai, ['vaga', 'registrar', 'vaga-a', '--raiz', a.clone]), 'registrar');
      writeFileSync(join(a.estado, 'aberturas.jsonl'), 'torta\n');
      const r = await a.loop(pai, ABRIR);
      assert.equal(r.j?.erro, 'aberturas_ilegivel', r.out + r.err);
      assert.deepEqual(falhas(a.amb).map((f) => f.dados.comando), ['sessao abrir vaga-a']);
      assert.deepEqual(a.bgs(), []);
    });
  });
});

// ── o que o CLI confere antes do efeito (a review da rodada 1) ──────────────────────────────────────────────────────────────────

/** A pasta inteira como `{caminho relativo: texto}` (ou `null` se não existe): a prova de "pasta de estado idêntica antes e depois". */
function arvore(dir) {
  if (!existsSync(dir)) return null;
  const saida = {};
  const anda = (d) => { for (const n of readdirSync(d).sort()) { const p = join(d, n); if (statSync(p).isDirectory()) anda(p); else saida[p.slice(dir.length)] = readFileSync(p, 'utf8'); } };
  anda(dir);
  return saida;
}
const tortoNoDiario = (a) => writeFileSync(join(a.amb.entregas, 'events.torto.jsonl'), 'torta\n');

describe('diario-torto-recusa-antes-do-efeito: todo subcomando que grava lê o diário da regente antes de qualquer efeito', () => {
  const CASOS = [
    ['vaga registrar', (a) => ({ args: ['vaga', 'registrar', 'vaga-b', '--raiz', a.clone] })],
    ['sessao abrir', (a) => { a.registrarDireto(); return { args: ABRIR }; }],
    ['sessao fechar', (a) => { a.registrarDireto(); a.reservar(); return { args: ['sessao', 'fechar', 'vaga-a'] }; }],
    ['sessao recuperar', (a) => { a.registrarDireto(); a.reservar({ prazoEm: -1000 }); return { args: ['sessao', 'recuperar', 'vaga-a'] }; }],
    ['sessao assumir', (a) => { a.registrarDireto(); a.reservar(); return { args: ['sessao', 'assumir', 'vaga-a'] }; }],
  ];
  for (const [rotulo, montarCaso] of CASOS) {
    test(`diario-torto-recusa-antes-do-efeito: ${rotulo} recusa com diario_ilegivel, 0 --bg, 0 stop e a pasta de estado idêntica`, async () => {
      await caso(async (a) => {
        const pai = a.pai();
        const { args } = montarCaso(a);
        tortoNoDiario(a);
        const estadoAntes = arvore(a.estado);
        const diarioAntes = bytesDoDiario(a.amb);
        const r = await a.loop(pai, args);
        assert.equal(r.rc, 1, r.out + r.err);
        assert.equal(r.j?.erro, 'diario_ilegivel', r.out + r.err);
        assert.deepEqual(arvore(a.estado), estadoAntes, 'a pasta de estado ficou como estava');
        assert.deepEqual(bytesDoDiario(a.amb), diarioAntes);
        assert.deepEqual(a.chamadas(), [], 'nenhum claude: 0 --bg, 0 stop, nem a lista de sessões');
      });
    });
  }

  test('diario-torto-recusa-antes-do-efeito: vaga listar só lê e segue valendo com o diário torto', async () => {
    await caso(async (a) => {
      const pai = a.pai();
      a.registrarDireto();
      tortoNoDiario(a);
      assert.equal((await a.loop(pai, ['vaga', 'listar'])).j?.ok, true);
    });
  });
});

test('assunto-com-segredo-recusa-antes-do-efeito: o nome da sessão vai ao evento vaga.aberta; o canário que o diário recusaria depois é recusado antes do --bg', async () => {
  await caso(async (a) => {
    const pai = a.pai();
    a.registrarDireto();
    const estadoAntes = arvore(a.estado);
    const segredo = 'AKIAABCDEFGHIJKLMN';
    const r = await a.loop(pai, ['sessao', 'abrir', 'vaga-a', '--entrega', 'GM-99', '--assunto', segredo]);
    assert.equal(r.rc, 1, r.out + r.err);
    assert.equal(r.j?.erro, 'segredo_no_assunto', r.out + r.err);
    assert.equal((r.out + r.err).includes(segredo), false, 'o segredo não sai na mensagem');
    assert.deepEqual(arvore(a.estado), estadoAntes);
    assert.deepEqual(a.chamadas(), []);
  });
});

test('nome-de-pessoa-da-config-pelo-cli: o user.name e o início do e-mail do .gitconfig do HOME recusam no assunto, também colados, com @ largo e e-mail sem ponto; sem .gitconfig o assunto passa', async () => {
  await caso(async (a) => {
    const pai = a.pai();
    a.registrarDireto();
    const controle = ok(await a.loop(pai, ['sessao', 'abrir', 'vaga-a', '--entrega', 'GM-99', '--assunto', 'análise do plano']), 'controle sem .gitconfig');
    assert.equal(controle.ok, true);
    ok(await a.loop(pai, ['sessao', 'fechar', 'vaga-a']), 'fechar controle');
    writeFileSync(join(a.home, '.gitconfig'), '[user]\n\tname = Gabriel Nascimento\n\temail = fulano.beltrano@example.com\n');
    const antes = a.chamadas().length;
    for (const assunto of ['revisar com Gabriel', 'NASCIMENTO fez', 'GabrielNascimento valida', 'gabrielzinho', 'falar com fulano', 'fulano.beltrano valida', 'x@localhost', 'ana＠ex.com', 'ana@ex.com']) {
      const r = await a.loop(pai, ['sessao', 'abrir', 'vaga-a', '--entrega', 'GM-99', '--assunto', assunto]);
      assert.equal(r.rc, 1, `${assunto}: ${r.out}${r.err}`);
      assert.equal(r.j?.erro, 'dado_pessoal_no_assunto', `${assunto}: ${r.out}${r.err}`);
    }
    assert.equal(a.chamadas().length, antes, 'nenhuma recusa chegou ao claude');
    const limpo = ok(await a.loop(pai, ['sessao', 'abrir', 'vaga-a', '--entrega', 'GM-99', '--assunto', 'análise das tarefas']), 'assunto limpo com .gitconfig');
    assert.equal(limpo.ok, true);
  });
});

test('vaga-nao-aceita-entrega: o evento de vaga vai sempre à entrega da branch da regente; --entrega em vaga é uso (rc 2) e nenhuma pasta nasce', async () => {
  await caso(async (a) => {
    const pai = a.pai();
    const diarioAntes = bytesDoDiario(a.amb);
    for (const args of [['vaga', 'registrar', 'vaga-a', '--raiz', a.clone, '--entrega', 'GM-77'], ['vaga', 'listar', '--entrega', 'GM-10']]) {
      const r = await a.loop(pai, args);
      assert.equal(r.rc, 2, `${args.join(' ')}: ${r.out}${r.err}`);
      assert.equal(r.j?.erro, 'uso');
    }
    assert.equal(existsSync(join(a.amb.dir, '.harness', 'entregas', 'GM-77')), false, 'a entrega GM-77 não nasceu');
    assert.equal(existsSync(a.estado), false, 'nada foi registrado');
    assert.deepEqual(bytesDoDiario(a.amb), diarioAntes);
    assert.equal(ESPEC_DO_CLI.vaga.flags.includes('entrega'), false);
  });
});

test('flag-que-nao-vale-e-uso: --entrega e --assunto em fechar, recuperar e assumir são uso (rc 2), sem efeito e sem chamar o claude', async () => {
  await caso(async (a) => {
    const pai = a.pai();
    a.registrarDireto();
    a.reservar();
    const estadoAntes = arvore(a.estado);
    const diarioAntes = bytesDoDiario(a.amb);
    for (const sub of ['fechar', 'recuperar', 'assumir']) {
      for (const extra of [['--entrega', 'GM-1'], ['--assunto', 'z'], ['--entrega', 'GM-1', '--assunto', 'z']]) {
        const args = ['sessao', sub, 'vaga-a', ...extra];
        const r = await a.loop(pai, args);
        assert.equal(r.rc, 2, `${args.join(' ')}: ${r.out}${r.err}`);
        assert.equal(r.j?.erro, 'uso', args.join(' '));
      }
    }
    assert.deepEqual(arvore(a.estado), estadoAntes, 'a reserva e a pasta de estado ficaram como estavam');
    assert.deepEqual(bytesDoDiario(a.amb), diarioAntes);
    assert.deepEqual(a.chamadas(), []);
  });
});

// ── o rastro do que dá errado DEPOIS do --bg (a sessão já existe) ───────────────────────────────────────────────────────────────

/** Um `claude` na frente do falso no PATH: no `--bg`, estraga a posse (antes) ou a reserva (depois) e entrega o resto ao falso. Só mexe em arquivo da pasta de estado do teste. */
function claudeQueEstraga(a, modo) {
  const dir = join(a.base, 'embrulho');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'claude'), `#!${process.execPath}
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const fs = require('node:fs');
const argv = process.argv.slice(2);
const bg = argv.includes('--bg');
(async () => {
  const V = await import(pathToFileURL(process.env.FAKE_VAGA_JS).href);
  const estado = process.env.GABARITO_ESTADO_DIR;
  const s = bg ? JSON.parse(fs.readFileSync(argv[argv.indexOf('--settings') + 1], 'utf8')) : null;
  const estraga = (arq) => { try { fs.unlinkSync(arq); } catch {} fs.writeFileSync(arq, 'torta\\n'); };
  if (bg && process.env.EMBRULHO === 'posse') estraga(V.arqPosse(estado, s.env.GABARITO_VAGA, s.env.GABARITO_VAGA_TOKEN));
  const r = spawnSync(${JSON.stringify(join(FAKE_BIN, 'claude'))}, argv, { stdio: 'inherit' });
  if (bg && process.env.EMBRULHO === 'reserva') estraga(estado + '/' + s.env.GABARITO_VAGA + '.reserva.' + V.maiorGeracao(estado, s.env.GABARITO_VAGA) + '.json');
  process.exit(r.status ?? 1);
})();
`, { mode: 0o755 });
  return { PATH: `${dir}:${FAKE_BIN}:${a.amb.env.PATH}`, EMBRULHO: modo };
}

for (const [erro, modo] of [['posse_ilegivel', 'posse'], ['reserva_ilegivel', 'reserva']]) {
  test(`operacao-falhou-sessao-abrir: ${erro} pelo CLI (a sessão já abriu e ${modo} da vaga ficou ilegível): rastro na fila, vaga ocupada`, async () => {
    await caso(async (a) => {
      const pai = a.pai();
      ok(await a.loop(pai, ['vaga', 'registrar', 'vaga-a', '--raiz', a.clone]), 'registrar');
      const r = await a.loop(pai, ABRIR, claudeQueEstraga(a, modo));
      assert.equal(r.j?.erro, erro, r.out + r.err);
      assert.equal(a.bgs().length, 1, 'a sessão abriu: o erro é de depois do --bg');
      assert.deepEqual(falhas(a.amb).map((f) => f.dados.comando), ['sessao abrir vaga-a']);
      assert.match(falhas(a.amb)[0].dados.motivo, new RegExp(`^${erro}: `));
      assert.equal((await itensDeOperacao(a, pai)).length, 1);
    });
  });
}

test('operacao-falhou-sessao-abrir: reserva ilegível ANTES do --bg é recusa de estado (vaga_ilegivel), sem rastro e sem --bg', async () => {
  await caso(async (a) => {
    const pai = a.pai();
    ok(await a.loop(pai, ['vaga', 'registrar', 'vaga-a', '--raiz', a.clone]), 'registrar');
    writeFileSync(join(a.estado, 'vaga-a.reserva.1.json'), 'torta\n');
    const r = await a.loop(pai, ABRIR);
    assert.equal(r.j?.erro, 'vaga_ilegivel', r.out + r.err);
    assert.deepEqual(falhas(a.amb), []);
    assert.deepEqual(a.bgs(), []);
  });
});

// ── os casos que a review da T4 apontou sem teste (em processo, com ganchos no `rodar` e no relógio) ──────────────────────────

/** `deps` do módulo, como o `loop.mjs` os monta, com os ganchos de teste (`rodar`, `agora`) e as esperas curtas. */
function emProcesso(a, { rodar = lv.rodarProcesso, agora = Date.now } = {}) {
  const env = a.env({ CLAUDE_PID: String(process.pid) });
  const c = { cwd: a.amb.dir, raiz: a.amb.dir, entrega: 'GM-10', dirEntrega: a.amb.entregas, sessao: 'loop' };
  const gravar = (cc, _plano, tipo, dados) => {
    const r = diario.append(cc.dirEntrega, cc.sessao, { ts: new Date().toISOString(), autor: 't@t', sessao: cc.sessao, agente: 'orquestrador', tipo, dados });
    assert.ok(r.ok && r.gravado === 'evento', JSON.stringify(r));
  };
  const proc = V.processoDaSessao(env);
  assert.notEqual(proc, null, 'o processo da regente se acha (ancestral claude ou CLAUDE_PID)');
  return { env, proc, deps: { c, gravar, lerDiarioEstrito, Falha, rodar, agora, env, passo: 20, esperaPosse: 600 } };
}
const abrirEmProcesso = (e) => lv.sessao(e.deps, ['abrir', 'vaga-a'], { entrega: 'GM-99', assunto: ASSUNTO });
const rejeitaCom = (p, erro) => assert.rejects(p, (e) => e instanceof Falha && e.erro === erro, erro);

test('devolve-a-reserva-mantendo-a-regente-atual: a recusa por confiança na 2ª tentativa devolve a 1ª (contagem e ids) e fica com a regente que o renovarRegente gravou no meio do abrir', async () => {
  await caso(async (a) => {
    a.registrarDireto();
    a.modo('failed');
    const e1 = emProcesso(a);
    await rejeitaCom(abrirEmProcesso(e1), 'abertura_falhou');
    const depoisDa1 = a.reservaVigente().reserva;
    assert.deepEqual([depoisDa1.tentativas, depoisDa1.ids.length, depoisDa1.regente.sessao], [1, 1, 'regente-1']);
    a.modo('nao_confiada');
    const rodar = async (cmd, args, o) => {
      const r = await lv.rodarProcesso(cmd, args, o);
      if (args.includes('--bg')) assert.equal(V.renovarRegente({ env: e1.env, sessao: 'regente-2', pid: e1.proc.pid }), 1, 'a regente fez /clear no meio do abrir');
      return r;
    };
    await rejeitaCom(abrirEmProcesso(emProcesso(a, { rodar })), 'pasta_sem_confianca');
    const volta = a.reservaVigente().reserva;
    assert.equal(V.ocupada(volta), true, 'a vaga volta à reserva da 1ª tentativa, não a livre');
    assert.deepEqual([volta.tentativas, volta.ids, volta.token], [1, depoisDa1.ids, depoisDa1.token], 'contagem, ids e token da 1ª');
    assert.equal(volta.regente.sessao, 'regente-2', 'a regente vigente (a do /clear) fica');
  });
});

test('abrir-recusa-na-2a-devolve-a-reserva-anterior: o registro de aberturas torto depois da reserva (aberturas_ilegivel) devolve a 1ª tentativa e não abre outra sessão', async () => {
  await caso(async (a) => {
    a.registrarDireto();
    a.modo('failed');
    await rejeitaCom(abrirEmProcesso(emProcesso(a)), 'abertura_falhou');
    const antes = a.reservaVigente().reserva;
    a.modo('normal');
    let leituras = 0;
    // a 2ª leitura do relógio do `abrir` vem depois da conferência do teto e antes da reserva: outro processo deixa uma linha torta nesse intervalo
    const agora = () => { if (++leituras === 2) appendFileSync(V.arqAberturas(a.estado), 'torta\n'); return Date.now(); };
    await rejeitaCom(abrirEmProcesso(emProcesso(a, { agora })), 'aberturas_ilegivel');
    const volta = a.reservaVigente().reserva;
    assert.equal(V.ocupada(volta), true, 'a 2ª tentativa recusada não zera a contagem');
    assert.deepEqual([volta.tentativas, volta.ids, volta.token], [1, antes.ids, antes.token]);
    assert.equal(a.bgs().length, 1, 'nenhum novo --bg');
  });
});

test('abrir-trust-no-texto-nao-e-recusa: rc de tempo (-1) com "not trusted" na saída não prova recusa: a vaga fica incerta e não solta', async () => {
  await caso(async (a) => {
    a.registrarDireto();
    // o `--bg` estourou o tempo (rc -1) e a saída cita a confiança; nada abriu. Só rc > 0 com o texto é a recusa provada.
    const rodar = async (cmd, args, o) => (args.includes('--bg') ? { rc: -1, stdout: '', stderr: 'Workspace not trusted' } : lv.rodarProcesso(cmd, args, o));
    await rejeitaCom(abrirEmProcesso(emProcesso(a, { rodar })), 'abertura_incerta');
    assert.equal(V.ocupada(a.reservaVigente().reserva), true, 'a vaga segue reservada');
  });
});

test('abrir-trust-no-texto-nao-e-recusa: sessão de mesmo nome em outro cwd não impede a recusa por confiança (só a entrada com o nome e o cwd da vaga prova que abriu)', async () => {
  await caso(async (a) => {
    a.registrarDireto();
    a.modo('nao_confiada');
    const rodar = async (cmd, args, o) => {
      if (args.includes('--bg')) {
        writeFileSync(join(a.fake, 'sessoes.json'), JSON.stringify([...a.sessoes(), { id: 'foraa001', sessionId: randomBytes(16).toString('hex'), name: NOME, cwd: '/outra-pasta', startedAt: Date.now() }]));
      }
      return lv.rodarProcesso(cmd, args, o);
    };
    await rejeitaCom(abrirEmProcesso(emProcesso(a, { rodar })), 'pasta_sem_confianca');
    const l = a.reservaVigente();
    assert.equal(l === null || V.ocupada(l.reserva) === false, true, 'a recusa provada solta a vaga');
  });
});

// ── GM-33 T26 (REQ-SES-2, REQ-SES-3): pelo CLI real, com o diário relido. Nunca iTerm aqui: o terminal de quem roda a suíte é removido do ambiente (ver `montar`) ─────────

test('mostrar-pelo-cli: terminal sem medição imprime o comando (rc 0) e nada é gravado; flag e vaga livre são recusadas pelo CLI', async () => {
  await caso(async (a) => {
    const pai = a.pai();
    ok(await a.loop(pai, ['vaga', 'registrar', 'vaga-a', '--raiz', a.clone]), 'registrar');
    assert.equal((await a.loop(pai, ['sessao', 'mostrar', 'vaga-a'], { TERM_PROGRAM: 'Apple_Terminal' })).j?.erro, 'vaga_livre');
    const abriu = ok(await a.loop(pai, ABRIR), 'abrir');
    const antes = bytesDoDiario(a.amb);
    const reservaAntes = JSON.stringify(a.reservaVigente());
    const r = ok(await a.loop(pai, ['sessao', 'mostrar', 'vaga-a'], { TERM_PROGRAM: 'Apple_Terminal' }), 'mostrar');
    assert.deepEqual([r.ok, r.apelido, r.nome, r.id, r.estado, r.aba, r.comando], [true, 'vaga-a', NOME, abriu.id, 'viva', false, `claude attach ${abriu.id}`]);
    assert.match(r.aviso, /não deu para mirar a janela/);
    assert.deepEqual(bytesDoDiario(a.amb), antes, 'mostrar não grava no diário');
    assert.equal(JSON.stringify(a.reservaVigente()), reservaAntes);
    assert.deepEqual(a.chamadas().map((x) => x.argv[0]).filter((x) => x !== 'agents' && x !== '--bg'), [], 'nenhum stop nem outra ordem: só leitura');
    const flag = await a.loop(pai, ['sessao', 'mostrar', 'vaga-a', '--assunto', 'x']);
    assert.deepEqual([flag.rc, flag.j?.erro], [2, 'uso'], flag.out + flag.err);
    assert.deepEqual(bytesDoDiario(a.amb), antes);
  });
});

test('vaga-reaproveitada-pelo-cli: fechar e abrir a mesma vaga para outra entrega abre OUTRA sessão (id e nome novos); o diário relido tem as 2 aberturas e a antiga não é renomeada', async () => {
  await caso(async (a) => {
    const pai = a.pai();
    ok(await a.loop(pai, ['vaga', 'registrar', 'vaga-a', '--raiz', a.clone]), 'registrar');
    const primeira = ok(await a.loop(pai, ABRIR), 'abrir 1');
    ok(await a.loop(pai, ['sessao', 'fechar', 'vaga-a']), 'fechar');
    const segunda = ok(await a.loop(pai, ['sessao', 'abrir', 'vaga-a', '--entrega', 'GM-98', '--assunto', 'nova']), 'abrir 2');
    assert.notEqual(segunda.id, primeira.id);
    assert.equal(segunda.nome, 'GM-98 nova');
    const evs = eventosDeVaga(a.amb);
    assert.deepEqual(evs.map((e) => e.tipo), ['vaga.registrada', 'vaga.aberta', 'vaga.fechada', 'vaga.aberta']);
    assert.deepEqual(evs.filter((e) => e.tipo === 'vaga.aberta').map((e) => [e.dados.entrega, e.dados.nome, e.dados.id, e.dados.tentativa]), [['GM-99', NOME, primeira.id, 1], ['GM-98', 'GM-98 nova', segunda.id, 1]]);
    const todas = a.sessoes();
    assert.equal(todas.find((s) => s.id === primeira.id).name, NOME, 'a antiga não é renomeada');
    assert.equal(todas.find((s) => s.id === segunda.id).name, 'GM-98 nova');
    assert.equal(a.bgs().length, 2);
    assert.equal(a.chamadas().filter((x) => x.argv[0] === 'stop').length, 1, 'só a 1ª sessão foi parada (no fechar), e pelo id');
    const mostrada = ok(await a.loop(pai, ['sessao', 'mostrar', 'vaga-a']), 'mostrar');
    assert.deepEqual([mostrada.id, mostrada.nome], [segunda.id, 'GM-98 nova'], 'a vaga mostra a sessão da entrega nova');
  });
});

test('vaga-ocupada-em-failed-pelo-cli: a sessão da própria vaga em failed, sem o id na reserva, é vaga_ocupada; em outro cwd é nome_em_uso; nenhum grava evento nem abre sessão', async () => {
  for (const [cwd, prazoEm, erro] of [['vaga', 60000, 'vaga_ocupada'], ['vaga', -1000, 'vaga_ocupada'], ['/outra-pasta', -1000, 'nome_em_uso']]) {
    await caso(async (a) => {
      const pai = a.pai();
      a.registrarDireto();
      a.reservar({ ids: [], prazoEm, regente: { sessao: 'regente-1', pid: pai.pid, inicio: V.inicioDoProcesso(pai.pid), entrega: 'GM-10', repo: a.amb.dir, conta: a.conta } });
      writeFileSync(join(a.fake, 'sessoes.json'), JSON.stringify([{ id: 'fail1111', sessionId: 'fail1111-x', name: NOME, cwd: cwd === 'vaga' ? a.clone : cwd, falhou: true, startedAt: 1 }]));
      const antes = bytesDoDiario(a.amb);
      const r = await a.loop(pai, ABRIR);
      assert.equal(r.j?.erro, erro, r.out + r.err);
      assert.deepEqual(bytesDoDiario(a.amb), antes, 'o diário relido não mudou');
      assert.deepEqual(a.bgs(), []);
    });
  }
});
