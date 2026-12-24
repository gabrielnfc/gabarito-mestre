/**
 * GM-33 T25 (REQ-REL-1): o relógio sem modelo. `decidirVolta` (pura) e `relogio.mjs volta` (CLI real, com diário, pausa e `claude agents` montados no disco).
 * Mutações: gates/test/mutacoes/gm33-t25.json (T25a a T25f).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { projetoDe, usarVaga } from '../lib/restauro.mjs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { raizSegura } from './_raiz-segura.mjs';
import * as diario from '../dist/diario.js';
import { MOTIVO_LIGAR_LOOP } from '../dist/depende.js';
import { estadoDoPainel } from '../scripts/painel.mjs';
import { situacaoDoStop } from '../scripts/stop-loop.mjs';
import { validarPlano } from '../dist/plano.js';
import { gravarSinalLoop, sinalComRelogio, sinalDoLoop } from '../../mod/gabarito.mjs';
import {
  CAUSAS_DE_CONTEXTO, INTERVALO_MS, JANELA_AVISO_MS, PARADO_MS, REPETE_ACAO_MS, REPETE_ESCALAR_MS, SEM_PROGRESSO_MAX, decidirVolta, envDaConta, estadoInicial, lerFatos, relogioParado, sessoesPorConta, testeEmCurso,
  volta as voltaDoRelogio,
} from '../scripts/relogio.mjs';

const AQUI = dirname(fileURLToPath(import.meta.url));
const PLUGIN = join(AQUI, '..', '..');
const RELOGIO = join(AQUI, '..', 'scripts', 'relogio.mjs');
const PAINEL = join(AQUI, '..', 'scripts', 'painel.mjs');
const STOP = join(AQUI, '..', 'scripts', 'stop-loop.mjs');
const ENTREGA = 'GM-12';
const T0 = Date.parse('2026-12-24T10:00:00Z');

// ─────────────────────────────────────────────────────────────── a decisão pura

const DESPACHAR = { tipo: 'despachar', itens: [{ task: 'T1', papel: 'implementador' }] };
const fatos = (o = {}) => ({
  agoraMs: T0, entregas: [{ id: ENTREGA, acao: DESPACHAR, parada: null }], pausa: false, vivos: 0, testeEmCurso: false, sessoes: [], propria: 'regente', nativo: false, ...o,
});
/** n voltas de 1 min, o estado de uma alimentando a seguinte; devolve as decisões. */
function voltas(n, f0, estado0 = null, passo = (i) => ({ agoraMs: T0 + i * INTERVALO_MS })) {
  const out = [];
  let estado = estado0;
  for (let i = 0; i < n; i++) {
    const r = decidirVolta({ ...f0, ...passo(i) }, estado);
    estado = r.estado;
    out.push(r);
  }
  return out;
}

test('sessenta-voltas-sem-mudanca-0-turnos (aceite 1): a ação nova abre 1 turno; as 60 voltas seguintes, iguais, abrem 0', () => {
  const rs = voltas(61, fatos());
  assert.equal(rs[0].abrir, true);
  assert.match(rs[0].linhas.join('\n'), /GM-12: despachar .*T1/);
  assert.equal(rs.slice(1).filter((r) => r.abrir).length, 0, 'nenhuma das 60 voltas seguintes abre turno');
  assert.ok(rs.slice(1).every((r) => r.chave === null && r.linhas.length === 0));
});

test('acao-nova-reabre: mudou a ação (outra task) ⇒ chave nova ⇒ 1 turno; voltar ao que já foi dito e mudou entre as duas diz de novo', () => {
  const A = fatos();
  const B = fatos({ entregas: [{ id: ENTREGA, acao: { tipo: 'integrar', tasks: ['T1'] }, parada: null }] });
  const r1 = decidirVolta(A, null);
  const r2 = decidirVolta({ ...B, agoraMs: T0 + 60_000 }, r1.estado);
  assert.equal(r2.abrir, true);
  assert.match(r2.linhas[0], /integrar T1/);
  const r3 = decidirVolta({ ...A, agoraMs: T0 + 120_000 }, r2.estado);
  assert.equal(r3.abrir, true, 'A voltou depois de B: é ação nova de novo');
});

test('varios-avisos-viram-um (aceite): duas entregas com ação e uma parada na mesma volta ⇒ 1 turno só, com as 3 linhas', () => {
  const f = fatos({ entregas: [
    { id: 'GM-1', acao: DESPACHAR, parada: null },
    { id: 'GM-2', acao: { tipo: 'integrar', tasks: ['T9'] }, parada: null },
    { id: 'GM-3', acao: null, parada: { motivo: 'smoke', id: 'loop:4' } },
  ] });
  const r = decidirVolta(f, null);
  assert.equal(r.abrir, true);
  assert.equal(r.linhas.length, 3);
  assert.equal(typeof r.chave, 'string');
});

test('ociosidade (aceite 2): espera da entrega, pausa, agente vivo e teste em curso calam a ação; sai de cada um e ela abre UMA vez', () => {
  const casos = [
    ['espera', { entregas: [{ id: ENTREGA, acao: { tipo: 'esperar', motivo: 'espera_declarada' }, parada: null }] }, { entregas: [{ id: ENTREGA, acao: DESPACHAR, parada: null }] }],
    ['pausa', { pausa: true }, { pausa: false }],
    ['agente-vivo', { vivos: 1 }, { vivos: 0 }],
    ['teste-em-curso', { testeEmCurso: true }, { testeEmCurso: false }],
  ];
  for (const [nome, preso, solto] of casos) {
    const presos = voltas(5, fatos(preso));
    assert.equal(presos.filter((r) => r.abrir).length, 0, `${nome}: calado enquanto preso`);
    const livre = decidirVolta(fatos({ ...solto, agoraMs: T0 + 10 * 60_000 }), presos[4].estado);
    assert.equal(livre.abrir, true, `${nome}: solto, a ação abre`);
    assert.equal(decidirVolta(fatos({ ...solto, agoraMs: T0 + 11 * 60_000 }), livre.estado).abrir, false, `${nome}: e só uma vez`);
  }
});

test('concluir-nao-abre: a ação `concluir` (entrega pronta para a decisão) não é ação nova do relógio', () => {
  assert.equal(decidirVolta(fatos({ entregas: [{ id: ENTREGA, acao: { tipo: 'concluir' }, parada: null }] }), null).abrir, false);
});

test('parada-do-nucleo-fura-a-espera (aceite): cada parada do diário e a parada do núcleo abrem sob espera, pausa, agente vivo e teste em curso', () => {
  const presos = [
    ['espera', (e) => ({ entregas: [e] })],
    ['pausa', (e) => ({ entregas: [e], pausa: true })],
    ['vivo', (e) => ({ entregas: [e], vivos: 2 })],
    ['teste', (e) => ({ entregas: [e], testeEmCurso: true })],
  ];
  for (const motivo of ['sem_progresso', 'rollback', 'smoke', 'sem_pouso', 'ci_vermelho']) {
    for (const [nome, monta] of presos) {
      const acao = nome === 'espera' ? { tipo: 'esperar', motivo: 'espera_declarada' } : DESPACHAR;
      const r = decidirVolta(fatos(monta({ id: ENTREGA, acao, parada: { motivo, id: 'loop:7' } })), null);
      assert.equal(r.abrir, true, `${motivo} sob ${nome}`);
      assert.match(r.linhas.join('\n'), new RegExp(`parada ${motivo}`));
      // a mesma parada aberta, na volta seguinte, já foi dita
      assert.equal(decidirVolta(fatos({ ...monta({ id: ENTREGA, acao, parada: { motivo, id: 'loop:7' } }), agoraMs: T0 + 60_000 }), r.estado).abrir, false, `${motivo} sob ${nome}: 1 vez só`);
      // outra parada (outro evento) abre de novo
      assert.equal(decidirVolta(fatos({ ...monta({ id: ENTREGA, acao, parada: { motivo, id: 'loop:9' } }), agoraMs: T0 + 120_000 }), r.estado).abrir, true, `${motivo} sob ${nome}: parada nova`);
    }
  }
  // a mesma parada vista no diário e no núcleo é uma só
  const dupla = decidirVolta(fatos({ entregas: [{ id: ENTREGA, acao: { tipo: 'parar', motivo: 'smoke' }, parada: { motivo: 'smoke', id: 'loop:7' } }] }), null);
  assert.equal(dupla.linhas.length, 1);
});

test('agente-vivo-nao-e-ociosidade-sob-parada-nenhuma: sem parada nem ação, nada abre mesmo ocioso', () => {
  assert.equal(decidirVolta(fatos({ entregas: [{ id: ENTREGA, acao: null, parada: null }] }), null).abrir, false);
});

// ─────────────────────────────────────────────────────────────── avisos às sessões

const sessao = (o) => ({ name: 'vaga', cwd: '/w', state: 'idle', pid: 100, sessionId: 'sess-1', ...o });
const leitura = (conta, sessoes, ok = true) => ({ conta, ok, sessoes });

test('waiting-nunca-recebe-mensagem (aceite): sessão em `waiting` (permissão) não recebe aviso; a ociosa recebe; a que trabalha e a sem pid também não', () => {
  const f = fatos({ sessoes: [leitura('/c/a', [
    sessao({ sessionId: 'ociosa', pid: 1 }),
    sessao({ sessionId: 'espera-permissao', pid: 2, state: 'waiting' }),
    sessao({ sessionId: 'trabalhando', pid: 3, state: 'working' }),
    sessao({ sessionId: 'morta', pid: undefined }),
    sessao({ sessionId: 'regente', pid: 5 }),
  ])] });
  const r = decidirVolta(f, null);
  assert.deepEqual(r.avisos.map((a) => a.sessionId), ['ociosa'], 'só a ociosa; a regente segue pelo turno');
  assert.match(r.avisos[0].texto, /ação pronta/);
});

test('aviso-1-por-5-min-3-seguidos-depois-fila (aceite): 1 aviso, cala 5 min, repete até 3, o 4º momento escala 1 vez e cala', () => {
  const f0 = fatos({ sessoes: [leitura('/c/a', [sessao({ sessionId: 'ociosa', pid: 1 })])] });
  const rs = voltas(21, f0);
  const avisosEm = rs.map((r, i) => (r.avisos.length > 0 ? i : null)).filter((i) => i !== null);
  assert.deepEqual(avisosEm, [0, 5, 10], '1 aviso por 5 min, no máximo 3 seguidos');
  assert.equal(JANELA_AVISO_MS, 5 * INTERVALO_MS);
  assert.equal(SEM_PROGRESSO_MAX, 3);
  const escaladas = rs.map((r, i) => (r.escalar.length > 0 ? i : null)).filter((i) => i !== null);
  assert.deepEqual(escaladas, [15], 'depois dos 3, 1 item para a fila e nada mais');
  assert.equal(rs[15].escalar[0].avisos, 3);
  assert.deepEqual(rs[15].escalar[0].sessionId, 'ociosa');
});

test('escalar-volta-a-pedir (T25 r1): item da fila que ninguém abriu é pedido de novo a cada 15 min, nunca a cada volta; ação nova recomeça a conta', () => {
  const f0 = fatos({ sessoes: [leitura('/c/a', [sessao({ sessionId: 'ociosa', pid: 1 })])] });
  const rs = voltas(50, f0);
  const escaladas = rs.map((r, i) => (r.escalar.length > 0 ? i : null)).filter((i) => i !== null);
  assert.deepEqual(escaladas, [15, 30, 45], 'escala, e repete a cada 15 min enquanto a sessão segue ociosa com a mesma ação');
  assert.equal(REPETE_ESCALAR_MS, 15 * INTERVALO_MS);
});

test('aviso-recomeca-com-acao-nova: a ação mudou ⇒ a conta de avisos da sessão recomeça', () => {
  const f0 = fatos({ sessoes: [leitura('/c/a', [sessao({ sessionId: 'ociosa', pid: 1 })])] });
  const rs = voltas(3, f0);
  const outra = decidirVolta({ ...f0, entregas: [{ id: ENTREGA, acao: { tipo: 'integrar', tasks: ['T1'] }, parada: null }], agoraMs: T0 + 3 * 60_000 }, rs[2].estado);
  assert.equal(outra.avisos.length, 1, 'ação nova avisa já, sem esperar os 5 min');
});

test('aviso-nativo-dispensa (aceite 3): com o aviso nativo, nenhuma mensagem à sessão; o turno da regente segue; sem ele vale o relógio', () => {
  const f = fatos({ sessoes: [leitura('/c/a', [sessao({ sessionId: 'ociosa', pid: 1 })])] });
  const com = decidirVolta({ ...f, nativo: true }, null);
  assert.deepEqual(com.avisos, []);
  assert.equal(com.abrir, true);
  assert.equal(decidirVolta({ ...f, nativo: false }, null).avisos.length, 1);
});

test('aviso-so-com-ociosidade: sessão ociosa não é avisada sob pausa, agente vivo, teste em curso nem sem ação', () => {
  const s = [leitura('/c/a', [sessao({ sessionId: 'ociosa', pid: 1 })])];
  for (const preso of [{ pausa: true }, { vivos: 1 }, { testeEmCurso: true }, { entregas: [{ id: ENTREGA, acao: null, parada: null }] }]) {
    assert.deepEqual(decidirVolta(fatos({ sessoes: s, ...preso }), null).avisos, [], JSON.stringify(preso));
  }
});

test('conta-ilegivel-nao-avisa: conta que não leu (ok falso) não vira "nenhuma sessão" nem aviso', () => {
  const r = decidirVolta(fatos({ sessoes: [leitura('/c/a', [], false), leitura('/c/b', [sessao({ sessionId: 'x', pid: 9 })], false)] }), null);
  assert.deepEqual(r.avisos, []);
});

// ─────────────────────────────────────────────────────────────── a leitura dos fatos

function fakeClaude(raizTmp) {
  const bin = join(raizTmp, 'bin');
  mkdirSync(bin, { recursive: true });
  const f = join(bin, 'claude');
  writeFileSync(f, '#!/bin/sh\necho "$CLAUDE_CONFIG_DIR" >> "$LOG_CLAUDE"\ncat "$CLAUDE_CONFIG_DIR/agents.json"\n');
  chmodSync(f, 0o755);
  return bin;
}
function conta(raizTmp, nome, sessoes) {
  const d = join(raizTmp, nome);
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, 'agents.json'), JSON.stringify(sessoes));
  return d;
}

test('duas-contas-duas-leituras (aceite 5, função): 2 contas ⇒ 2 leituras, a 1ª com o ambiente da sessão e a 2ª com a SUA conta; conta que falha é ok:false', async () => {
  const chamadas = [];
  const rodar = async (cmd, args, { cwd, env }) => {
    chamadas.push({ cmd, args, cwd, conta: env.CLAUDE_CONFIG_DIR });
    return env.CLAUDE_CONFIG_DIR === '/c/b' ? { rc: 1, stdout: '', stderr: '' } : { rc: 0, stdout: JSON.stringify([{ name: 'x', cwd: '/w', state: 'idle', pid: 4, sessionId: 'a1' }]), stderr: '' };
  };
  const out = await sessoesPorConta({ rodar, env: { PATH: '/bin', CLAUDE_CONFIG_DIR: '/c/a', GABARITO_VAGA_TOKEN: 'segredo' }, contas: [{ conta: '/c/a', raiz: '/r/a' }, { conta: '/c/b', raiz: '/r/b' }] });
  assert.equal(chamadas.length, 2);
  assert.deepEqual(chamadas.map((c) => [c.cmd, c.args.join(' '), c.cwd, c.conta]), [['claude', 'agents --json --all', '/r/a', '/c/a'], ['claude', 'agents --json --all', '/r/b', '/c/b']]);
  assert.deepEqual(out.map((l) => [l.conta, l.ok]), [['/c/a', true], ['/c/b', false]]);
  // sessão na conta padrão (sem CLAUDE_CONFIG_DIR): a 1ª leitura não ganha a variável (ela muda a pasta do .claude.json), a da outra conta ganha a sua
  const envs = [];
  await sessoesPorConta({ rodar: async (_c, _a, { env }) => { envs.push(env.CLAUDE_CONFIG_DIR); return { rc: 0, stdout: '[]', stderr: '' }; }, env: { PATH: '/bin' }, contas: [{ conta: '/home/.claude', raiz: '/r/a' }, { conta: '/c/b', raiz: '/r/b' }] });
  assert.deepEqual(envs, [undefined, '/c/b']);
  assert.equal(envDaConta({ GABARITO_VAGA_TOKEN: 'x', A: '1' }, '/c/b', true).GABARITO_VAGA_TOKEN, undefined, 'sem a posse da vaga');
  assert.equal(envDaConta({ A: '1' }, '/c/a', true).CLAUDE_CONFIG_DIR, undefined, 'a conta da própria sessão não ganha variável');
});

function repoComVolta({ comOnboarding = true, branch = `feat/${ENTREGA}-relogio` } = {}) {
  const base = raizSegura(realpathSync(mkdtempSync(join(tmpdir(), 'relogio '))));
  const repo = join(base, 'repo');
  mkdirSync(repo);
  const g = (...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  g('init', '-q', '-b', branch);
  g('config', 'user.email', 't@t.test');
  g('config', 'user.name', 't');
  g('config', 'commit.gpgsign', 'false');
  writeFileSync(join(repo, 'README.md'), 'x\n');
  if (comOnboarding) writeFileSync(join(repo, 'harness.config.json'), '{}\n');
  g('add', '.');
  g('commit', '-q', '-m', 'inicio');
  const dir = join(repo, '.harness', 'entregas', ENTREGA);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'plano.json'), JSON.stringify({ entrega: ENTREGA, tasks: [{ id: 'T1', titulo: 'Um', deps: [], arquivos: ['a.txt'] }, { id: 'T2', titulo: 'Dois', deps: ['T1'], arquivos: ['b.txt'] }] }));
  mkdirSync(join(base, 'estado'));
  mkdirSync(join(base, 'home'));
  return { base, repo, dir, estado: join(base, 'estado') };
}
function ev(m, tipo, dados, ms, sessao = 'loop') {
  const r = diario.append(m.dir, sessao, { ts: new Date(ms).toISOString(), autor: 't@t.test', sessao, agente: 'orquestrador', tipo, dados });
  assert.ok(r.ok && r.gravado === 'evento', `preparo: ${tipo} ${JSON.stringify(r)}`);
}
function ambiente(m, extra = {}) {
  const env = { ...process.env, HOME: join(m.base, 'home'), GABARITO_ESTADO_DIR: m.estado, GABARITO_AVISO_UPDATE: '0', ...extra };
  for (const k of ['GABARITO_VAGA_TOKEN', 'CLAUDE_PROJECT_DIR']) delete env[k];
  return env;
}
function volta(m, { stdin = {}, env = {} } = {}) {
  const r = spawnSync(process.execPath, [RELOGIO, 'volta'], { cwd: m.repo, input: JSON.stringify(stdin), encoding: 'utf8', env: ambiente(m, env), timeout: 60_000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const j = JSON.parse(r.stdout.trim());
  assert.equal(j.ok, true, r.stdout);
  return j;
}
const pausar = (m) => {
  mkdirSync(join(m.repo, '.harness'), { recursive: true });
  writeFileSync(join(m.repo, '.harness', 'PAUSAR'), JSON.stringify({ autor: 'orquestrador', motivo: 'teste', em: new Date().toISOString() }));
};

test('relogio-cli-real: o diário real vira a ação; a 2ª volta, igual, não abre; o estado fica em .harness/contexto/relogio.json', () => {
  const m = repoComVolta();
  const v1 = volta(m);
  assert.equal(v1.abrir, true);
  assert.match(v1.linhas.join('\n'), /GM-12: despachar .*T1/);
  const arq = join(m.repo, '.harness', 'contexto', 'relogio.json');
  assert.ok(existsSync(arq));
  const g = JSON.parse(readFileSync(arq, 'utf8'));
  assert.equal(g.ativo, true);
  assert.ok(Date.now() - Date.parse(g.em) < 120_000);
  assert.equal(volta(m).abrir, false, 'a mesma ação, na volta seguinte, não abre');
  // a ação muda por evento real do diário ⇒ abre de novo
  ev(m, 'task.iniciada', { task: 'T1', papel: 'implementador' }, Date.now() - 5000);
  ev(m, 'task.concluida', { task: 'T1', sha: 'a'.repeat(40) }, Date.now() - 4000);
  const v3 = volta(m);
  assert.equal(v3.abrir, true);
  assert.doesNotMatch(v3.linhas.join('\n'), /despachar.*T1 \(implementador\)/);
});

test('relogio-cli-real-fora-de-entrega: numa branch sem entrega o relógio não inventa ação, mas segue ativo', () => {
  const m = repoComVolta({ branch: 'main' });
  const v = volta(m);
  assert.equal(v.abrir, false);
  assert.equal(v.ativo, true);
  assert.deepEqual(v.linhas, []);
});

test('relogio-cli-real-sem-onboarding: sem onboarding o relógio não liga e nada é gravado em .harness/ (o mod volta a gravar o /loop)', () => {
  const m = repoComVolta({ comOnboarding: false });
  const v = volta(m);
  assert.equal(v.ativo, false);
  assert.equal(v.abrir, false);
  assert.equal(existsSync(join(m.repo, '.harness', 'contexto')), false);
});

test('parada-do-nucleo-fura-a-espera-cli-real (aceite): sob pausa real, cada loop.parar gravado abre turno; parada com task depois já não está aberta', () => {
  for (const motivo of ['sem_progresso', 'rollback', 'smoke', 'sem_pouso']) {
    const m = repoComVolta();
    pausar(m);
    assert.equal(volta(m).abrir, false, `${motivo}: sob pausa a ação calada`);
    ev(m, 'loop.parar', { motivo }, Date.now() - 3000);
    const v = volta(m);
    assert.equal(v.abrir, true, `${motivo}: a parada fura a pausa`);
    assert.match(v.linhas.join('\n'), new RegExp(`parada ${motivo}`));
    assert.equal(volta(m).abrir, false, `${motivo}: dita uma vez`);
  }
  const m = repoComVolta();
  pausar(m);
  ev(m, 'loop.parar', { motivo: 'sem_progresso' }, Date.now() - 6000);
  ev(m, 'task.iniciada', { task: 'T1', papel: 'implementador' }, Date.now() - 3000);
  assert.doesNotMatch(volta(m).linhas.join('\n'), /parada/, 'task depois da parada ⇒ parada fechada');
});

const DONA_MORTA = { sessao: 'outra-sessao', pid: 2147483646, inicio: 'Thu Dec 24 09:00:00 2026', config: 'a'.repeat(12) };
const emHoras = (h) => new Date(Date.now() + h * 3600_000).toISOString();

test('espera-declarada-gravada-cli-real (T25 c2, aceite 2): espera.declarada GRAVADA no diário (da entrega e da task) cala a ação enquanto vale; passado o `ate`, abre', () => {
  // a ação do núcleo é a `esperar espera_declarada` só com `agora` nos sinais: pelo CLI real, nunca à mão
  for (const [nome, comTask] of [['entrega', false], ['task', true]]) {
    const m = repoComVolta();
    // a espera da entrega cobre a órfã (dona morta: retomaria); a da task cobre a task em voo
    ev(m, 'task.iniciada', { task: 'T1', papel: 'implementador', dono: DONA_MORTA }, Date.now() - 10_000);
    const vivo = { motivo: 'suite_longa', ref: 'ci', ate: emHoras(1), renovacao: 0, ...(comTask ? { task: 'T1' } : {}) };
    ev(m, 'espera.declarada', vivo, Date.now() - 9000);
    assert.equal(volta(m).abrir, false, `${nome}: espera vigente ⇒ 0 turnos`);
    assert.equal(volta(m).abrir, false, `${nome}: e na volta seguinte`);
    // passou o `ate`: espera nova e já vencida (a vigente é a última por escopo)
    const m2 = repoComVolta();
    ev(m2, 'task.iniciada', { task: 'T1', papel: 'implementador', dono: DONA_MORTA }, Date.now() - 30_000);
    ev(m2, 'espera.declarada', { ...vivo, ate: new Date(Date.now() - 5000).toISOString() }, Date.now() - 20_000);
    const v = volta(m2);
    assert.equal(v.abrir, true, `${nome}: espera vencida ⇒ a ação abre`);
    assert.match(v.linhas.join('\n'), /retomar T1/);
  }
});

test('dona-viva-em-outra-sessao-cli-real (T25 c2): task em voo cuja dona é um processo vivo de outra sessão não é retomada pelo relógio (os `donos` vão ao núcleo, como no Stop)', () => {
  const filho = spawn('sleep', ['30'], { stdio: 'ignore' });
  try {
    const inicio = execFileSync('ps', ['-o', 'lstart=', '-p', String(filho.pid)], { encoding: 'utf8' }).trim().replace(/\s+/g, ' ');
    const m = repoComVolta();
    ev(m, 'task.iniciada', { task: 'T1', papel: 'implementador', dono: { sessao: 'outra-sessao', pid: filho.pid, inicio, config: 'a'.repeat(12) } }, Date.now() - 10_000);
    const v = volta(m);
    assert.equal(v.abrir, false, 'dona viva ⇒ o núcleo espera (dono_vivo), nada de retomar');
    assert.doesNotMatch(v.linhas.join('\n'), /retomar/);
  } finally { filho.kill(); }
});

const VIVO = [{ id: 'ag1', status: 'running' }];
const ciVermelhos = (m) => { ev(m, 'ci.resultado', { verde: false }, Date.now() - 9000); ev(m, 'ci.resultado', { verde: false }, Date.now() - 8000); };
function noTeto(m) {
  let t = Date.now() - 20_000;
  const e = (tipo, dados) => ev(m, tipo, dados, (t += 500));
  e('task.iniciada', { task: 'T1', papel: 'implementador' }); e('task.concluida', { task: 'T1', sha: 'a'.repeat(40) });
  e('task.iniciada', { task: 'T1', papel: 'revisor' }); e('review.veredito', { task: 'T1', veredito: 'REPROVADO', rodada: 1, blocker: 0, major: 1 });
  e('task.iniciada', { task: 'T1', papel: 'correcao' }); e('task.concluida', { task: 'T1', sha: 'b'.repeat(40) });
  e('task.iniciada', { task: 'T1', papel: 'revisor' }); e('review.veredito', { task: 'T1', veredito: 'REPROVADO', rodada: 2, blocker: 0, major: 1 });
  // as pendências de aprendizado das 2 reprovações (seq 4 e 8 da sessão `loop`) fechadas: senão o núcleo diz `aprender`, não a parada
  for (const s of [4, 8]) ev(m, 'aprendizado.nada', { gatilho: { sessao: 'loop', seq: s }, motivo: 'teste' }, (t += 500), 'ap');
}

test('parada-calculada-pelo-nucleo-fura-pausa-e-agente-vivo-cli-real (T25 r1): ci_vermelho sob pausa real e sob agente vivo, teto_rodadas sob agente vivo, pelo diário, abrem turno; dita uma vez', () => {
  const casos = [
    ['ci_vermelho sob pausa', ciVermelhos, 'ci_vermelho', (m) => { pausar(m); return {}; }],
    ['ci_vermelho sob agente vivo', ciVermelhos, 'ci_vermelho', () => ({ agentes: VIVO })],
    ['teto_rodadas sob agente vivo', noTeto, 'teto_rodadas', () => ({ agentes: VIVO })],
    ['teto_rodadas sob pausa', noTeto, 'teto_rodadas', (m) => { pausar(m); return {}; }],
  ];
  for (const [nome, prepara, motivo, preso] of casos) {
    const m = repoComVolta();
    const stdin = preso(m);
    prepara(m);
    const v = volta(m, { stdin });
    assert.equal(v.abrir, true, nome);
    assert.match(v.linhas.join('\n'), new RegExp(`parar ${motivo}`), nome);
    assert.equal(volta(m, { stdin }).abrir, false, `${nome}: dita uma vez`);
  }
  // sem parada, a espera segue calando a ação (a parada só fura quando existe)
  const m = repoComVolta();
  pausar(m);
  assert.equal(volta(m).abrir, false);
});

test('sessoes-por-conta-cli-real (aceite 5): 2 vagas em 2 contas ⇒ `claude agents` roda 2 vezes, cada uma com a sua conta, e a sessão ociosa de CADA conta é avisada', () => {
  const m = repoComVolta();
  const contaA = conta(m.base, 'contaA', [{ name: 'regente', cwd: m.repo, state: 'idle', pid: 11, sessionId: 'regente-1' }, { name: 'a', cwd: '/w', state: 'idle', pid: 12, sessionId: 'a-1' }]);
  const contaB = conta(m.base, 'contaB', [{ name: 'b', cwd: '/w', state: 'idle', pid: 13, sessionId: 'b-1' }, { name: 'b2', cwd: '/w', state: 'waiting', pid: 14, sessionId: 'b-2' }]);
  writeFileSync(join(m.estado, 'vaga-b.json'), JSON.stringify({ apelido: 'vaga-b', raiz: m.repo, conta: contaB, recursos: [], mcp: null }));
  const log = join(m.base, 'claude.log');
  const v = volta(m, { stdin: { propria: 'regente-1' }, env: { PATH: `${fakeClaude(m.base)}:${process.env.PATH}`, LOG_CLAUDE: log, CLAUDE_CONFIG_DIR: contaA } });
  assert.deepEqual(readFileSync(log, 'utf8').trim().split('\n').sort(), [contaA, contaB].sort(), '2 leituras, uma por conta');
  assert.deepEqual(v.avisos.map((a) => [a.conta, a.sessionId]).sort(), [[contaA, 'a-1'], [contaB, 'b-1']].sort());
});

test('agente-vivo-e-o-vivosDe-do-nucleo (aceite 6): `waiting` entregue conta como vivo e segura a ociosidade; lista vazia ou só encerrados não', async () => {
  const m = repoComVolta();
  const entregue = [{ id: 'ag1', status: 'waiting', taskStatus: 'completed' }];
  assert.equal((await lerFatos(m.repo, { agentes: entregue, contas: [] })).vivos, 1);
  assert.equal((await lerFatos(m.repo, { agentes: [{ id: 'ag1', status: 'completed' }, { id: 'ag2', status: 'failed' }], contas: [] })).vivos, 0);
  assert.equal((await lerFatos(m.repo, { agentes: [{ id: 'ag1', status: 'waiting' }], contas: [] })).vivos, 1);
  // pelo CLI: o agente `waiting` entregue (stdin) segura a ação
  assert.equal(volta(m, { stdin: { agentes: entregue } }).abrir, false);
  assert.equal(volta(m, { stdin: { agentes: [] } }).abrir, true);
});

test('teste-em-curso-lido-da-marca-viva (aceite 2): marca de recurso serial de gate vivo para este projeto segura a ação; marca de morto, de outro projeto ou ilegível não', async () => {
  const m = repoComVolta();
  const env = ambiente(m);
  assert.equal(testeEmCurso(m.repo, env), false, 'sem marcas');
  const proj = projetoDe(m.repo).projeto;
  assert.match(proj, /^[0-9a-f]{12}$/);
  const sujo = join(m.estado, 'sujo');
  mkdirSync(sujo, { recursive: true });
  const inicioDe = (pid) => usarVaga().vaga.lerProcesso(pid).inicio;
  const marca = (o) => ({ projeto: proj, recurso: 'banco', comando: 'x', arquivo: 'a', raiz: m.repo, sha256: 'a'.repeat(64), pid: process.ppid, inicio: inicioDe(process.ppid), ...o });
  writeFileSync(join(sujo, `${proj}.banco.json`), '{torto');
  assert.equal(testeEmCurso(m.repo, env), false, 'marca ilegível não é teste em curso');
  writeFileSync(join(sujo, `${proj}.banco.json`), JSON.stringify(marca({ pid: 999999, inicio: 'nunca' })));
  assert.equal(testeEmCurso(m.repo, env), false, 'marca de gate morto');
  writeFileSync(join(sujo, `${proj}.banco.json`), JSON.stringify(marca({ inicio: 'outro início' })));
  assert.equal(testeEmCurso(m.repo, env), false, 'pid reaproveitado (outro início)');
  rmSync(join(sujo, `${proj}.banco.json`));
  writeFileSync(join(sujo, 'aaaaaaaaaaaa.banco.json'), JSON.stringify(marca({ projeto: 'aaaaaaaaaaaa' })));
  assert.equal(testeEmCurso(m.repo, env), false, 'marca de outro projeto');
  writeFileSync(join(sujo, `${proj}.banco.json`), JSON.stringify(marca({})));
  assert.equal(testeEmCurso(m.repo, env), true, 'marca de gate vivo');
  // pelo CLI real: o gate vivo é este processo de teste (pai do CLI)
  writeFileSync(join(sujo, `${proj}.banco.json`), JSON.stringify(marca({ pid: process.pid, inicio: inicioDe(process.pid) })));
  assert.equal(volta(m).abrir, false, 'pelo CLI: o teste em curso segura a ação');
  rmSync(join(sujo, `${proj}.banco.json`));
  assert.equal(volta(m).abrir, true, 'sem a marca, a ação abre');
});

// ─────────────────────────────────────────────────────────────── relógio parado e o sinal do loop

test('relogio-parado-aparece-no-proximo-cartao (aceite 4): ausente ⇒ nada; volta recente ⇒ não; velho (> 5 min) ou ilegível ⇒ parado, com a hora da última volta', () => {
  const m = repoComVolta();
  assert.equal(relogioParado(m.repo, T0), null, 'o relógio nunca rodou aqui: nada a dizer');
  const arq = join(m.repo, '.harness', 'contexto', 'relogio.json');
  mkdirSync(dirname(arq), { recursive: true });
  writeFileSync(arq, JSON.stringify({ ativo: true, em: new Date(T0 - 4 * 60_000).toISOString() }));
  assert.deepEqual(relogioParado(m.repo, T0), { parado: false, desde: null });
  writeFileSync(arq, JSON.stringify({ ativo: true, em: new Date(T0 - PARADO_MS - 1000).toISOString() }));
  assert.deepEqual(relogioParado(m.repo, T0), { parado: true, desde: new Date(T0 - PARADO_MS - 1000).toISOString() });
  writeFileSync(arq, '{torto');
  assert.deepEqual(relogioParado(m.repo, T0), { parado: true, desde: null });
  writeFileSync(arq, JSON.stringify({ ativo: true, em: 'ontem' }));
  assert.deepEqual(relogioParado(m.repo, T0), { parado: true, desde: null });
});

/** O gravador do mod pelo argv REAL (`node -e`), na raiz da sessão, como o `$.process.run` o roda. */
function gravarSinal(m, sessao, e, relogioAtivo) {
  const q = gravarSinalLoop({ pluginRoot: PLUGIN, ...sinalComRelogio(e, relogioAtivo), sessao, emMs: Date.now() });
  assert.ok(q !== null);
  const r = spawnSync(process.execPath, q.argv.slice(1), { cwd: m.repo, input: q.stdin, encoding: 'utf8', timeout: 30_000 });
  assert.equal(r.status, 0, r.stderr);
}
const stopReal = (m, sessao) => {
  const r = spawnSync(process.execPath, [STOP], { cwd: m.repo, input: JSON.stringify({ session_id: sessao, cwd: m.repo, background_tasks: [] }), encoding: 'utf8', env: ambiente(m, { CLAUDE_PROJECT_DIR: m.repo }), timeout: 60_000 });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim() === '' ? {} : JSON.parse(r.stdout);
};
const painelPede = (m, sessao) => {
  const r = spawnSync(process.execPath, [PAINEL, 'estado', '--sessao', sessao], { cwd: m.repo, encoding: 'utf8', env: ambiente(m), timeout: 60_000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return JSON.parse(r.stdout.trim()).estado.depende.some((i) => i.motivo === MOTIVO_LIGAR_LOOP);
};

test('relogio-ativo-nao-pede-o-loop (aceite 7): o argv real do mod grava `armado` com o relógio; o Stop e o painel reais não pedem o /loop; parado, voltam a pedir', () => {
  assert.equal(typeof estadoDoPainel, 'function');
  const m = repoComVolta();
  const vazio = { session_crons: [] };
  // o Stop pede 1 vez por sessão: a sessão S0 mostra o pedido sem relógio; S1 é a do relógio
  gravarSinal(m, 'S0', vazio, false);
  assert.match(stopReal(m, 'S0').systemMessage ?? '', /ligar o loop automático/, 'sem relógio e sem /loop: o Stop pede');
  gravarSinal(m, 'S1', vazio, false);
  assert.equal(painelPede(m, 'S1'), true, 'e o painel também');
  gravarSinal(m, 'S1', vazio, true);
  const sinal = JSON.parse(readFileSync(join(m.repo, '.harness', 'contexto', 'loop-dinamico.S1.json'), 'utf8'));
  assert.equal(sinal.estado, 'armado');
  assert.doesNotMatch(stopReal(m, 'S1').systemMessage ?? '', /ligar o loop automático/, 'relógio ativo: o Stop não pede');
  assert.equal(painelPede(m, 'S1'), false, 'e o painel não pede');
  gravarSinal(m, 'S1', vazio, false); // o relógio parou: volta a gravar o que os session_crons dizem
  assert.match(stopReal(m, 'S1').systemMessage ?? '', /ligar o loop automático/, 'parado, o Stop volta a pedir');
  assert.equal(painelPede(m, 'S1'), true);
  assert.deepEqual(sinalComRelogio({ session_crons: [{ recurring: false }] }, false), sinalDoLoop({ session_crons: [{ recurring: false }] }), 'sem relógio vale o /loop');
  assert.equal(sinalComRelogio({ session_crons: undefined }, true).estado, 'armado', 'o relógio vale mesmo sem session_crons legível');
});

test('dona-da-propria-sessao-cli-real (T25 c2 r1): task em voo cuja dona é a PRÓPRIA sessão (pid nulo; ou processo antigo morto, --resume) ⇒ o relógio diz a mesma ação que o Stop', () => {
  for (const [nome, dona] of [
    ['pid nulo', { sessao: 'S1', pid: null, inicio: null, config: 'a'.repeat(12) }],
    ['--resume, processo antigo morto', { sessao: 'S1', pid: 2147483646, inicio: 'Thu Dec 24 09:00:00 2026', config: 'a'.repeat(12) }],
  ]) {
    const m = repoComVolta();
    ev(m, 'task.iniciada', { task: 'T1', papel: 'implementador', executor: 'orquestrador', motivo: 'x', dono: dona }, Date.now() - 10_000);
    const stop = stopReal(m, 'S1');
    // o Stop (a regra de referência) cobra a task da própria sessão: segue nela
    assert.equal(stop.decision, 'block', `${nome}: o Stop cobra a task da própria sessão`);
    assert.match(stop.reason ?? '', /é desta sessão e continua/, `${nome}: o Stop diz que a task é desta sessão`);
    const v = volta(m, { stdin: { propria: 'S1' } });
    assert.equal(v.abrir, true, `${nome}: o relógio abre turno, como o Stop cobra (nunca silêncio: a órfã da regente seria esquecida)`);
    assert.match(v.linhas.join('\n'), /GM-12: continuar T1/, `${nome}: e diz a ação que o Stop diz (continuar a task da própria sessão)`);
  }
});

// ─────────────────────────────────────────────────────────────── o relógio e o Stop leem a MESMA ação (T25 c3)

/** Os dois scripts reais no MESMO diário: o Stop cobra a ação (`block`)? o relógio abre turno por ela? */
function osDois(m, { sessao = 'S1', stdin = {} } = {}) {
  const stop = stopReal(m, sessao);
  const v = volta(m, { stdin: { propria: sessao, ...stdin } });
  return { stopCobra: stop.decision === 'block', stop, abre: v.abrir, linhas: v.linhas.join('\n') };
}
const ORFA = (m) => ev(m, 'task.iniciada', { task: 'T1', papel: 'implementador', dono: DONA_MORTA }, Date.now() - 10_000);
const esperaDaEntrega = (m, ate) => ev(m, 'espera.declarada', { motivo: 'suite_longa', ref: 'ci', ate, renovacao: 0 }, Date.now() - 9000);

test('relogio-e-stop-mesma-acao-espera-da-entrega (T25 c3): espera da ENTREGA vigente, com nada em voo e com T1 órfã: nem o Stop cobra nem o relógio abre; vencida, os dois agem', () => {
  for (const [nome, prepara] of [['nada em voo', () => {}], ['T1 em voo sem dona viva', ORFA]]) {
    const m = repoComVolta();
    prepara(m);
    esperaDaEntrega(m, emHoras(1));
    const r = osDois(m);
    assert.equal(r.stopCobra, false, `${nome}: o Stop não cobra sob a espera da entrega`);
    assert.equal(r.abre, false, `${nome}: o relógio não abre onde o Stop cala (${r.linhas})`);
    const v = repoComVolta();
    prepara(v);
    esperaDaEntrega(v, new Date(Date.now() - 5000).toISOString());
    const s = osDois(v);
    // a órfã é `retomar`: o Stop a DIZ (aviso "reabra a task T1", sem block); a task pronta é `despachar`: o Stop a cobra (block). Nos dois, a ação sai da fala do Stop.
    assert.ok(s.stopCobra || /reabra a task T1/.test(s.stop.systemMessage ?? ''), `${nome}: vencida, o Stop diz a ação (${JSON.stringify(s.stop)})`);
    assert.equal(s.abre, true, `${nome}: vencida, o relógio abre`);
  }
});

test('relogio-e-stop-mesma-acao-pouso-pendente (T25 c3): pouso aceito sem o mod (nada novo é despachado antes): o Stop cala e o relógio não manda despachar', () => {
  const m = repoComVolta();
  ev(m, 'sessao.pouso', { percent: null }, Date.now() - 9000);
  const r = osDois(m);
  assert.equal(r.stopCobra, false, 'o Stop só espera a conversa ser limpa');
  assert.match(r.stop.systemMessage ?? '', /pouso pendente/);
  assert.equal(r.abre, false, `o relógio não abre despacho com o pouso pendente (${r.linhas})`);
});

test('relogio-e-stop-mesma-acao-dona-viva-de-outra-sessao (T25 c3): só há task em voo de outra dona viva: o Stop só avisa e o relógio não abre', () => {
  const filho = spawn('sleep', ['30'], { stdio: 'ignore' });
  try {
    const inicio = execFileSync('ps', ['-o', 'lstart=', '-p', String(filho.pid)], { encoding: 'utf8' }).trim().replace(/\s+/g, ' ');
    const m = repoComVolta();
    ev(m, 'task.iniciada', { task: 'T1', papel: 'implementador', dono: { sessao: 'outra-sessao', pid: filho.pid, inicio, config: 'a'.repeat(12) } }, Date.now() - 10_000);
    const r = osDois(m);
    assert.equal(r.stopCobra, false);
    assert.match(r.stop.systemMessage ?? '', /dona dela é outra sessão viva/);
    assert.equal(r.abre, false, `o relógio não abre (${r.linhas})`);
  } finally { filho.kill(); }
});

test('relogio-e-stop-mesma-acao-contenda-serial-com (T25 c3): task segurada por task em voo de OUTRA entrega não é despachável: o Stop não cobra e o relógio não abre; a task livre do mesmo plano, sim, nos dois', () => {
  for (const [nome, livre] of [['só a segurada', false], ['com uma task livre', true]]) {
    const m = repoComVolta();
    const tasks = [{ id: 'T2', titulo: 'Dois', deps: [], arquivos: ['b.txt'], serial_com: ['GM-11:T5'] }, ...(livre ? [{ id: 'T3', titulo: 'Tres', deps: [], arquivos: ['c.txt'] }] : [])];
    writeFileSync(join(m.dir, 'plano.json'), JSON.stringify({ entrega: ENTREGA, tasks }));
    const outra = join(m.repo, '.harness', 'entregas', 'GM-11');
    mkdirSync(outra, { recursive: true });
    writeFileSync(join(outra, 'plano.json'), JSON.stringify({ entrega: 'GM-11', tasks: [{ id: 'T5', titulo: 'Cinco', deps: [], arquivos: ['e.txt'] }] }));
    const r = diario.append(outra, 'loop', { ts: new Date(Date.now() - 8000).toISOString(), autor: 't@t.test', sessao: 'loop', agente: 'orquestrador', tipo: 'task.iniciada', dados: { task: 'T5', papel: 'implementador' } });
    assert.ok(r.ok && r.gravado === 'evento', JSON.stringify(r));
    const d = osDois(m);
    assert.equal(d.stopCobra, livre, `${nome}: o Stop cobra só quando há task livre`);
    assert.equal(d.abre, livre, `${nome}: o relógio concorda com o Stop (${d.linhas})`);
    if (livre) { assert.match(d.linhas, /T3/); assert.doesNotMatch(d.linhas, /T2/, 'a segurada não entra na ação'); }
  }
});

test('relogio-e-stop-mesma-acao-task-pronta (T25 c3): task pronta para despachar: o Stop cobra e o relógio abre, com a mesma task', () => {
  const m = repoComVolta();
  const r = osDois(m);
  assert.equal(r.stopCobra, true);
  assert.match(r.stop.reason ?? '', /T1/);
  assert.equal(r.abre, true);
  assert.match(r.linhas, /T1/);
});

const lerTudo = (m) => {
  const out = {};
  const anda = (d, rel) => {
    for (const n of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, n.name);
      if (n.isDirectory()) anda(p, `${rel}${n.name}/`);
      else if (n.name !== 'relogio.json') out[`${rel}${n.name}`] = readFileSync(p, 'utf8');
    }
  };
  anda(join(m.repo, '.harness'), '');
  return out;
};

test('relogio-volta-sem-efeito-colateral (T25 c3): a volta não grava loop.parar, stop-contador.json nem turno da fila; o Stop, sobre o mesmo diário, grava', () => {
  const m = repoComVolta();
  // o estado dos turnos da fila só é anotado onde já existe (`marcarTurno`): semeado, a volta que o somasse apareceria
  mkdirSync(join(m.repo, '.harness', 'contexto'), { recursive: true });
  const estadoDaFila = join(m.repo, '.harness', 'contexto', `fila.${ENTREGA}.json`);
  writeFileSync(estadoDaFila, `${JSON.stringify({ turno: 7, itens: {} })}\n`);
  const antes = lerTudo(m);
  for (let i = 0; i < 3; i++) volta(m, { stdin: { propria: 'S1' } });
  assert.deepEqual(lerTudo(m), antes, 'depois de 3 voltas: nenhum arquivo de .harness mudou (nem loop.parar, nem contador, nem o turno da fila), fora o estado do próprio relógio');
  assert.equal(JSON.parse(readFileSync(estadoDaFila, 'utf8')).turno, 7);
  stopReal(m, 'S1');
  const depois = lerTudo(m);
  assert.notDeepEqual(depois, antes, 'controle: o Stop real grava, então a comparação enxerga a gravação');
  assert.ok(Object.keys(depois).some((k) => /stop-contador\.json$/.test(k)), 'o contador é um dos que o Stop grava');
  assert.equal(JSON.parse(readFileSync(estadoDaFila, 'utf8')).turno, 8, 'e soma 1 turno à fila');
});

// ─────────────────────────────────────────────────────────────── ciclo 3 r1: aprendizado, parada, entrega publicada, vaga sem posse, ação calada que segue presente

/** Eventos com o relógio andando de 300 ms em 300 ms: `e(tipo, dados)`. */
const seq = (m) => { let t = Date.now() - 30_000; return (tipo, dados) => ev(m, tipo, dados, (t += 300)); };
const reprovada = (e, rodada, papel = 'implementador') => {
  e('task.iniciada', { task: 'T1', papel }); e('task.concluida', { task: 'T1', sha: 'a'.repeat(40) });
  e('task.iniciada', { task: 'T1', papel: 'revisor' }); e('review.veredito', { task: 'T1', veredito: 'REPROVADO', rodada, blocker: 0, major: 1 });
};
const ci2 = (e) => { e('ci.resultado', { verde: false }); e('ci.resultado', { verde: false }); };

test('relogio-e-stop-mesma-acao-aprendizado (T25 c3 r1, A1 e K2): pendência de aprendizado aberta: o Stop cobra e o relógio abre `aprender`, também na 2ª reprovação', () => {
  const m = repoComVolta();
  const e = seq(m);
  reprovada(e, 1);
  const a1 = osDois(m);
  assert.equal(a1.stopCobra, true, 'A1: o Stop cobra o aprendizado');
  assert.equal(a1.abre, true, `A1: o relógio abre onde o Stop cobra (${a1.linhas})`);
  assert.match(a1.linhas, /GM-12: aprender/);
  // 2ª reprovação (teto de rodadas) com a pendência da 1ª ainda aberta: o núcleo diz `aprender`, o Stop cobra, e o relógio não pode ficar mudo (K2)
  e('task.iniciada', { task: 'T1', papel: 'correcao' }); e('task.concluida', { task: 'T1', sha: 'b'.repeat(40) });
  e('task.iniciada', { task: 'T1', papel: 'revisor' }); e('review.veredito', { task: 'T1', veredito: 'REPROVADO', rodada: 2, blocker: 0, major: 1 });
  const k2 = osDois(m);
  assert.equal(k2.stopCobra, true, 'K2: o Stop cobra');
  assert.equal(k2.abre, true, `K2: o relógio abre (${k2.linhas})`);
  assert.match(k2.linhas, /GM-12: aprender/);
});

test('relogio-e-stop-mesma-acao-aprendizado-e-parada (T25 c3 r1, A3): a parada do núcleo passa MESMO com aprendizado pendente (o relógio diz `parar ci_vermelho`)', () => {
  const m = repoComVolta();
  const e = seq(m);
  reprovada(e, 1);
  ci2(e);
  const v = volta(m, { stdin: { propria: 'S1' } });
  assert.equal(v.abrir, true, 'a parada passa sempre');
  assert.match(v.linhas.join('\n'), /parar ci_vermelho/);
  assert.doesNotMatch(v.linhas.join('\n'), /aprender/, 'a parada vence o aprendizado (o núcleo, loop.ts 4/4c)');
});

test('relogio-e-stop-mesma-acao-aprendizado-dono (T25 c3 r1, A4): só pendência `dono` (mensagem do dono) NÃO trava o despacho (loop.ts 4c): o relógio abre a ação normal, e as caladas de sempre seguem valendo', () => {
  const m = repoComVolta();
  const e = seq(m);
  e('dono.mensagem', { sha256: 'a'.repeat(64), chars: 10 });
  const r = osDois(m);
  assert.equal(r.abre, true, `a mensagem do dono não cala o relógio (${r.linhas})`);
  assert.match(r.linhas, /despachar .*T1/);
  assert.doesNotMatch(r.linhas, /aprender/, 'a ação é a normal: só `pousar` e `concluir` esperam a pendência `dono`');
  // as caladas de sempre: a espera vigente da ENTREGA cala o relógio mesmo com a pendência `dono`
  const c = repoComVolta();
  const ec = seq(c);
  ec('dono.mensagem', { sha256: 'a'.repeat(64), chars: 10 });
  esperaDaEntrega(c, emHoras(1));
  assert.equal(volta(c, { stdin: { propria: 'S1' } }).abrir, false, 'espera vigente da entrega: calada, também com a pendência `dono`');
});

test('relogio-e-stop-mesma-acao-aprendizado-depois-do-parar (T25 c3 r1): `loop.parar` já dito + pendência `parar` aberta: o Stop cobra o aprendizado e o relógio o abre (a parada dita não cala o aprendizado)', () => {
  const m = repoComVolta();
  const e = seq(m);
  e('loop.parar', { motivo: 'smoke' });
  const r = osDois(m);
  assert.equal(r.stopCobra, true, 'o Stop cobra o aprendizado da parada');
  assert.match(r.linhas, /GM-12: aprender/, 'o relógio também (além da parada aberta)');
});

test('relogio-e-stop-mesma-acao-parar-ja-dito (T25 c3 r1, return pós-`loop.parar`): `loop.parar` do Stop (sem_progresso, sem pendência) já dita e a ação é despachar: o Stop não cobra de novo e o relógio não abre o despacho', () => {
  const m = repoComVolta();
  const e = seq(m);
  e('loop.parar', { motivo: 'sem_progresso', stops: 3 });
  const r = osDois(m);
  assert.equal(r.stopCobra, false, 'o Stop já disse a parada e só ela');
  assert.doesNotMatch(r.linhas, /despachar/, 'o relógio diz a parada aberta, nunca o despacho que o Stop cala');
});

test('relogio-e-stop-mesma-acao-teto-de-contexto (T25 c3 r1, return do teto): contexto no teto com a leitura fresca: o Stop não cobra o despacho e o relógio não o abre', () => {
  const m = repoComVolta();
  mkdirSync(join(m.repo, '.harness', 'contexto'), { recursive: true });
  writeFileSync(join(m.repo, '.harness', 'contexto', 'S1.json'), JSON.stringify({ percent: 90, fonte: 'mod', em: new Date().toISOString() }));
  const r = osDois(m);
  assert.equal(r.stopCobra, false);
  assert.match(r.stop.systemMessage ?? '', /contexto no teto/);
  assert.equal(r.abre, false, `o relógio não abre despacho no teto (${r.linhas})`);
});

test('relogio-e-stop-mesma-acao-parada-com-dona-alheia (T25 c3 r1, C2): só task de outra dona viva + 2 CI vermelhos: o Stop só avisa e a parada do núcleo passa no relógio', () => {
  const filho = spawn('sleep', ['30'], { stdio: 'ignore' });
  try {
    const inicio = execFileSync('ps', ['-o', 'lstart=', '-p', String(filho.pid)], { encoding: 'utf8' }).trim().replace(/\s+/g, ' ');
    const dona = { sessao: 'outra-sessao', pid: filho.pid, inicio, config: 'a'.repeat(12) };
    const m = repoComVolta();
    ev(m, 'task.iniciada', { task: 'T1', papel: 'implementador', dono: dona }, Date.now() - 10_000);
    ciVermelhos(m);
    const r = osDois(m);
    assert.equal(r.stopCobra, false, 'o Stop só avisa (a dona dela é outra sessão viva)');
    assert.match(r.stop.systemMessage ?? '', /dona dela é outra sessão viva/);
    assert.equal(r.abre, true, `a parada do núcleo passa no relógio (${r.linhas})`);
    assert.match(r.linhas, /parar ci_vermelho/);
  } finally { filho.kill(); }
});

test('relogio-e-stop-mesma-acao-entrega-publicada (T25 c3 r1, G1): entrega encerrada com T1 pendente: o Stop é vazio e o relógio não abre (nem ação nem parada)', () => {
  const m = repoComVolta();
  const e = seq(m);
  e('entrega.encerrada', { entrega: ENTREGA, pr: 7, via: 'dono', mergeado_em: '2026-12-20T00:00:00Z' });
  const r = osDois(m);
  assert.deepEqual(r.stop, {}, 'o Stop não é loop');
  assert.equal(r.abre, false, `o relógio também não (${r.linhas})`);
});

test('relogio-e-stop-mesma-acao-vaga-sem-posse (T25 c3 r1, V): sessão de vaga sem posse (token inválido): o Stop só avisa e o relógio não abre; sem o token, abre', () => {
  const m = repoComVolta();
  const env = { ...ambiente(m), GABARITO_VAGA_TOKEN: 'x'.repeat(32) };
  const stop = spawnSync(process.execPath, [STOP], { cwd: m.repo, input: JSON.stringify({ session_id: 'S1', cwd: m.repo, background_tasks: [] }), encoding: 'utf8', env: { ...env, CLAUDE_PROJECT_DIR: m.repo }, timeout: 60_000 });
  assert.equal(stop.status, 0, stop.stderr);
  assert.match(JSON.parse(stop.stdout.trim()).systemMessage ?? '', /sem posse/, 'o Stop só avisa');
  const r = spawnSync(process.execPath, [RELOGIO, 'volta'], { cwd: m.repo, input: JSON.stringify({ propria: 'S1' }), encoding: 'utf8', env, timeout: 60_000 });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout.trim()).abrir, false, 'sem posse o relógio não abre');
  assert.equal(volta(m, { stdin: { propria: 'S1' } }).abrir, true, 'controle: sem o token a mesma ação abre');
});

test('acao-calada-segue-presente-sem-reabrir (T25 c3 r1, X): a leitura do contexto alternando velha e fresca (teto) abre UMA vez, nunca a cada volta', () => {
  const m = repoComVolta();
  mkdirSync(join(m.repo, '.harness', 'contexto'), { recursive: true });
  const arq = join(m.repo, '.harness', 'contexto', 'S1.json');
  const abriu = [];
  for (let i = 0; i < 6; i++) {
    const em = i % 2 === 0 ? new Date(Date.now() - 180_000).toISOString() : new Date().toISOString();
    writeFileSync(arq, JSON.stringify({ percent: 90, fonte: 'mod', em }));
    abriu.push(volta(m, { stdin: { propria: 'S1' } }).abrir);
  }
  assert.deepEqual(abriu, [true, false, false, false, false, false], 'abre na 1ª volta (leitura velha: sem teto) e nunca de novo');
});

test('situacaoDoStop-saida-que-cobra-nunca-e-calada (T25 c3 r1, A1 A3 A4 K2): a saída de aprendizado pendente (o Stop cobra por outro caminho) devolve a ação do núcleo e `calada: false`; no relógio (`paraRelogio`) a conta segue adiante, sem `aprender` do Stop', async () => {
  const casos = [
    ['A1 pendência de review', (e) => reprovada(e, 1), 'aprender'],
    ['A3 pendência + 2 CI vermelhos', (e) => { reprovada(e, 1); ci2(e); }, 'parar'],
    ['A4 só pendência `dono`', (e) => e('dono.mensagem', { sha256: 'a'.repeat(64), chars: 10 }), 'despachar'],
    ['K2 2ª reprovação', (e) => { reprovada(e, 1); e('task.iniciada', { task: 'T1', papel: 'correcao' }); e('task.concluida', { task: 'T1', sha: 'b'.repeat(40) }); e('task.iniciada', { task: 'T1', papel: 'revisor' }); e('review.veredito', { task: 'T1', veredito: 'REPROVADO', rodada: 2, blocker: 0, major: 1 }); }, 'aprender'],
  ];
  for (const [nome, prepara, tipo] of casos) {
    const m = repoComVolta();
    prepara(seq(m));
    const p = { raiz: m.repo, entrega: ENTREGA, dir: m.dir, plano: validarPlano(JSON.parse(readFileSync(join(m.dir, 'plano.json'), 'utf8'))).plano, sessaoAtual: 'S1' };
    const s = await situacaoDoStop(p, {}, {});
    assert.equal(s.fim, true, nome);
    assert.ok(Array.isArray(s.aprender) && s.aprender.length > 0, `${nome}: o Stop cobra o aprendizado`);
    assert.equal(s.acao?.tipo, tipo, `${nome}: a ação é a do núcleo`);
    assert.equal(s.calada, false, `${nome}: saída em que o Stop cobra não é calada`);
    const r = await situacaoDoStop(p, {}, { paraRelogio: true });
    assert.equal(r.aprender, undefined, `${nome}: o relógio não encerra no aprendizado do Stop`);
    assert.equal(r.acao?.tipo, tipo,`${nome}: a ação do relógio é a mesma do núcleo`);
    assert.notEqual(r.calada, true, `${nome}: e não calada`);
  }
});

test('situacaoDoStop-soAlheia-so-a-parada-passa-no-relogio (T25 c3 r1, C2): task de outra dona viva: no Stop a saída é aviso calado; no relógio, só a parada do núcleo não é calada', async () => {
  const filho = spawn('sleep', ['30'], { stdio: 'ignore' });
  try {
    const inicio = execFileSync('ps', ['-o', 'lstart=', '-p', String(filho.pid)], { encoding: 'utf8' }).trim().replace(/\s+/g, ' ');
    for (const [nome, comCi] of [['sem CI', false], ['com 2 CI vermelhos', true]]) {
      const m = repoComVolta();
      ev(m, 'task.iniciada', { task: 'T1', papel: 'implementador', dono: { sessao: 'outra-sessao', pid: filho.pid, inicio, config: 'a'.repeat(12) } }, Date.now() - 10_000);
      if (comCi) ciVermelhos(m);
      const p = { raiz: m.repo, entrega: ENTREGA, dir: m.dir, plano: validarPlano(JSON.parse(readFileSync(join(m.dir, 'plano.json'), 'utf8'))).plano, sessaoAtual: 'S1' };
      const s = await situacaoDoStop(p, {}, {});
      assert.equal(s.calada, true, `${nome}: no Stop segue calada`);
      assert.match(s.saida?.systemMessage ?? '', /dona dela é outra sessão viva/, `${nome}: e só avisa`);
      const r = await situacaoDoStop(p, {}, { paraRelogio: true });
      assert.equal(r.calada, !comCi, `${nome}: no relógio só a parada passa`);
      assert.equal(r.acao?.tipo === 'parar', comCi, nome);
    }
  } finally { filho.kill(); }
});

test('decidirVolta-acao-calada-mantem-a-chave(T25 c3 r1, X puro): a ação calada pelo Stop não abre, mas a chave que já foi dita continua dita quando ela volta a valer; calada desde o início nunca abre', () => {
  const POUSAR = { tipo: 'pousar' }; // o que o Stop diz no teto de contexto, no lugar do despacho
  for (const [nome, acaoCalada] of [['a mesma ação', DESPACHAR], ['outra ação (o pouso do teto)', POUSAR]]) {
    const calada = fatos({ entregas: [{ id: ENTREGA, acao: acaoCalada, calada: true, parada: null }] });
    const r1 = decidirVolta(fatos(), null);
    assert.equal(r1.abrir, true, nome);
    const r2 = decidirVolta({ ...calada, agoraMs: T0 + 60_000 }, r1.estado);
    assert.equal(r2.abrir, false, `${nome}: calada não abre`);
    assert.deepEqual(r2.avisos, [], `${nome}: nem avisa as outras sessões`);
    assert.ok(r2.estado.notificadas.some((k) => k === r1.estado.notificadas[0]), `${nome}: e a chave dita segue guardada`);
    assert.equal(decidirVolta({ ...fatos(), agoraMs: T0 + 120_000 }, r2.estado).abrir, false, `${nome}: voltou a valer: já foi dita, não reabre`);
    assert.equal(decidirVolta(calada, null).abrir, false, `${nome}: calada desde o início nunca abre`);
  }
  // o silêncio é POR entrega: o que se disse de outra entrega e já não está presente é esquecido como sempre
  const r1 = decidirVolta(fatos({ entregas: [{ id: 'GM-1', acao: DESPACHAR, parada: null }, { id: 'GM-12', acao: DESPACHAR, parada: null }] }), null);
  const r2 = decidirVolta(fatos({ entregas: [{ id: 'GM-12', acao: POUSAR, calada: true, parada: null }] }), r1.estado);
  assert.equal(r2.estado.notificadas.filter((k) => k.startsWith('acao:GM-1:')).length, 0, 'a chave de GM-1 (sem presença) é esquecida; a de GM-12 não');
  assert.equal(r2.estado.notificadas.filter((k) => k.startsWith('acao:GM-12:')).length, 1, 'a de GM-12 segue dita');
});

// ─────────────────────────────────────────────────────────────── ciclo 4: a memória expira, por sessão, e a tabela causa por causa

test('memoria-expira (T25 c4): a chave dita vale REPETE_ACAO_MS; 6 voltas sem mudança dentro do prazo abrem 0; vencida, abre 1 vez e a repetição não vira laço', () => {
  const r1 = decidirVolta(fatos(), null);
  assert.equal(r1.abrir, true);
  const dentro = voltas(6, fatos(), r1.estado, (i) => ({ agoraMs: T0 + (i + 1) * INTERVALO_MS }));
  assert.equal(dentro.filter((r) => r.abrir).length, 0, '6 voltas sem mudança dentro do prazo: nenhuma abre');
  assert.equal(decidirVolta(fatos({ agoraMs: T0 + REPETE_ACAO_MS - 1 }), r1.estado).abrir, false, '1 ms antes do prazo ainda cala');
  // a hora é a de quando foi DITA: voltas no meio do prazo não a renovam
  const meio = decidirVolta(fatos({ agoraMs: T0 + REPETE_ACAO_MS / 2 }), r1.estado);
  assert.equal(meio.abrir, false);
  assert.equal(decidirVolta(fatos({ agoraMs: T0 + REPETE_ACAO_MS }), meio.estado).abrir, true, 'voltas sem mudança não renovam a hora da chave');
  const venceu = decidirVolta(fatos({ agoraMs: T0 + REPETE_ACAO_MS }), r1.estado);
  assert.equal(venceu.abrir, true, 'no prazo a ação ainda pendente volta a ser dita');
  assert.match(venceu.linhas.join('\n'), /despachar .*T1/);
  const depois = voltas(6, fatos(), venceu.estado, (i) => ({ agoraMs: T0 + REPETE_ACAO_MS + (i + 1) * INTERVALO_MS }));
  assert.equal(depois.filter((r) => r.abrir).length, 0, 'e em seguida volta a calar: 1 turno por prazo');
  // a parada aberta também: nenhum silêncio é permanente
  const parada = fatos({ entregas: [{ id: ENTREGA, acao: null, parada: { motivo: 'smoke', id: 'loop:7' } }] });
  const p1 = decidirVolta(parada, null);
  assert.equal(p1.abrir, true);
  assert.equal(decidirVolta({ ...parada, agoraMs: T0 + REPETE_ACAO_MS - 1 }, p1.estado).abrir, false);
  assert.equal(decidirVolta({ ...parada, agoraMs: T0 + REPETE_ACAO_MS }, p1.estado).abrir, true);
  // sob ocupação a chave segue expirando: ao ficar ociosa depois do prazo, a ação é dita
  const r2 = decidirVolta(fatos({ pausa: true, agoraMs: T0 + INTERVALO_MS }), r1.estado);
  assert.equal(r2.abrir, false);
  assert.equal(decidirVolta(fatos({ agoraMs: T0 + REPETE_ACAO_MS + INTERVALO_MS }), r2.estado).abrir, true);
});

test('estado-sem-hora-da-chave (T25 c4): o estado de uma versão anterior (sem a hora, sem a sessão) é lido sem quebrar e não cala nada para sempre', () => {
  const r1 = decidirVolta(fatos(), null);
  const chave = r1.estado.notificadas[0];
  const antigo = { notificadas: [chave], avisos: {} };
  assert.deepEqual(estadoInicial(antigo).ditas, {}, 'sem hora');
  const r2 = decidirVolta(fatos({ agoraMs: T0 + 5 * INTERVALO_MS }), antigo);
  assert.equal(r2.abrir, false, 'a chave sem hora vale como dita na volta que a lê: não reabre agora');
  assert.equal(r2.estado.ditas[chave], T0 + 5 * INTERVALO_MS, 'e passa a ter a hora');
  assert.equal(decidirVolta(fatos({ agoraMs: T0 + 5 * INTERVALO_MS + REPETE_ACAO_MS - 1 }), r2.estado).abrir, false);
  assert.equal(decidirVolta(fatos({ agoraMs: T0 + 5 * INTERVALO_MS + REPETE_ACAO_MS }), r2.estado).abrir, true, 'e expira como as outras');
  for (const [lixo, abre] of [[{ notificadas: ['x'], ditas: 'texto' }, true], [{ notificadas: [1, null, chave], ditas: { [chave]: 'b' }, outras: 3, sessao: 7 }, false], [{ notificadas: [chave], ditas: { [chave]: Number.NaN }, outras: { s: 1 } }, false], ['texto', true], [[], true], [7, true]]) {
    let r;
    assert.doesNotThrow(() => { r = decidirVolta(fatos(), lixo); }, JSON.stringify(lixo));
    assert.equal(r.abrir, abre, `estado defeituoso ${JSON.stringify(lixo).slice(0, 50)}`);
  }
  // hora no futuro (o relógio de parede andou para trás) já venceu
  const futuro = { notificadas: [chave], ditas: { [chave]: T0 + 10 * REPETE_ACAO_MS }, sessao: 'regente', outras: {}, avisos: {} };
  assert.equal(decidirVolta(fatos(), futuro).abrir, true);
});

test('estado-sem-hora-da-chave-cli-real (T25 c4): o relogio.json de antes (só `notificadas`) é lido pelo script real: não quebra, não reabre na hora e, vencido o prazo, abre', async () => {
  const m = repoComVolta();
  assert.equal(volta(m, { stdin: { propria: 'S1' } }).abrir, true);
  const arq = join(m.repo, '.harness', 'contexto', 'relogio.json');
  const gravado = JSON.parse(readFileSync(arq, 'utf8'));
  assert.ok(gravado.notificadas.length === 1 && typeof gravado.ditas[gravado.notificadas[0]] === 'number' && gravado.sessao === 'S1');
  writeFileSync(arq, `${JSON.stringify({ ativo: true, em: gravado.em, notificadas: gravado.notificadas, avisos: {} })}\n`); // como gravava a versão anterior
  assert.equal(volta(m, { stdin: { propria: 'S1' } }).abrir, false, 'lido sem quebrar e sem repetir');
  const t = Date.now();
  const r = await voltaDoRelogio(m.repo, { agoraMs: t + REPETE_ACAO_MS + INTERVALO_MS, propria: 'S1', contas: [], env: ambiente(m) });
  assert.equal(r.abrir, true, 'o prazo vence: a chave sem hora não cala para sempre');
});

test('memoria-por-sessao (T25 c4, Z3 e Z5): sessão nova da regente ouve de novo; a auxiliar não consome a parada da dona; a que volta não repete', () => {
  const S1 = fatos({ propria: 'S1' });
  const a1 = decidirVolta(S1, null);
  assert.equal(a1.abrir, true);
  const b1 = decidirVolta({ ...fatos({ propria: 'S2' }), agoraMs: T0 + INTERVALO_MS }, a1.estado);
  assert.equal(b1.abrir, true, 'conversa nova (outra sessão) com a mesma ação: ouve de novo');
  assert.equal(decidirVolta({ ...S1, agoraMs: T0 + 2 * INTERVALO_MS }, b1.estado).abrir, false, 'a S1 que volta já ouviu');
  assert.equal(decidirVolta({ ...fatos({ propria: 'S2' }), agoraMs: T0 + 3 * INTERVALO_MS }, b1.estado).abrir, false, 'e a S2 também');
  // Z5: a parada que a auxiliar ouviu primeiro ainda é dita à dona
  const pr = (p) => fatos({ propria: p, entregas: [{ id: ENTREGA, acao: null, parada: { motivo: 'ci_vermelho', id: 'loop:3' } }] });
  const aux = decidirVolta(pr('aux'), null);
  assert.equal(aux.abrir, true);
  const dona = decidirVolta({ ...pr('dona'), agoraMs: T0 + INTERVALO_MS }, aux.estado);
  assert.equal(dona.abrir, true, 'a dona ouve a parada, mesmo depois da auxiliar');
  assert.equal(decidirVolta({ ...pr('aux'), agoraMs: T0 + 2 * INTERVALO_MS }, dona.estado).abrir, false);
  assert.equal(decidirVolta({ ...pr('dona'), agoraMs: T0 + 3 * INTERVALO_MS }, dona.estado).abrir, false);
  // a lista de sessões lembradas é limitada
  let estado = null;
  for (let i = 0; i < 20; i++) estado = decidirVolta({ ...fatos({ propria: `S${i}` }), agoraMs: T0 + i * INTERVALO_MS }, estado).estado;
  assert.ok(Object.keys(estado.outras).length <= 8, 'no máximo 8 sessões lembradas');
});

test('chave-de-aprender-sem-dono (T25 c4, Z6): a pendência `dono` não entra na chave quando há outra; com só `dono` a mensagem nova segue mudando a chave', () => {
  const rev = { sessao: 'S', seq: 3, tipo: 'review' };
  const dono = (seq) => ({ sessao: 'S', seq, tipo: 'dono' });
  const com = (pendencias) => fatos({ entregas: [{ id: ENTREGA, acao: { tipo: 'aprender', pendencias }, parada: null }] });
  const r1 = decidirVolta(com([rev, dono(5)]), null);
  assert.equal(r1.abrir, true);
  assert.equal(decidirVolta({ ...com([rev, dono(5), dono(9)]), agoraMs: T0 + INTERVALO_MS }, r1.estado).abrir, false, 'mensagem nova do dono com aprendizado aberto: a mesma linha, sem outro turno');
  assert.equal(decidirVolta({ ...com([dono(5), dono(9), rev]), agoraMs: T0 + INTERVALO_MS }, r1.estado).abrir, false);
  const outra = decidirVolta({ ...com([{ ...rev, seq: 11 }, dono(5)]), agoraMs: T0 + INTERVALO_MS }, r1.estado);
  assert.equal(outra.abrir, true, 'pendência nova que não é do dono: outra chave');
  const s1 = decidirVolta(com([dono(5)]), null);
  assert.equal(decidirVolta({ ...com([dono(5), dono(9)]), agoraMs: T0 + INTERVALO_MS }, s1.estado).abrir, true, 'só `dono`: a regra de antes');
});

test('linha-de-resolver-diz-o-id-do-item (T25 c4): o item da fila não tem `task`, tem `id` e `tasks`; a linha não sai com `?`', () => {
  const acao = { tipo: 'resolver', itens: [{ id: 'it-7', tasks: ['T2'] }, { id: 'it-8', tasks: [] }], junto: null };
  const r = decidirVolta(fatos({ entregas: [{ id: ENTREGA, acao, parada: null }] }), null);
  assert.equal(r.abrir, true);
  assert.match(r.linhas.join('\n'), /GM-12: resolver it-7, it-8/);
  assert.doesNotMatch(r.linhas.join('\n'), /\?/);
});

// os retornos de situacaoDoStop que a revisão da c3 achou sem caso (RV2 e RV3): pelos dois scripts reais, no mesmo diário

test('relogio-e-stop-mesma-acao-item-depois-do-parar (T25 c4, RV2): `loop.parar` já dito e item da fila aberto DEPOIS dele: o Stop fala e o relógio abre a ação `resolver`', () => {
  const m = repoComVolta();
  const e = seq(m);
  e('loop.parar', { motivo: 'sem_progresso', stops: 3 });
  e('duvida.aberta', { texto: 'q', categoria: 'tecnica', opcoes: ['a', 'b'], task: 'T2' });
  const r = osDois(m);
  assert.equal(r.stopCobra, true, 'o Stop cobra o item novo');
  assert.equal(r.abre, true, `o relógio abre onde o Stop cobra (${r.linhas})`);
  assert.match(r.linhas, /resolver/);
});

test('relogio-e-stop-mesma-acao-base-alta (T25 c4, RV3): base alta repetida e só implementador: o Stop só avisa (parado por base alta) e o relógio não abre', () => {
  const m = repoComVolta();
  baseAlta(m);
  const r = osDois(m);
  assert.equal(r.stopCobra, false);
  assert.match(r.stop.systemMessage ?? '', /base alta/);
  assert.equal(r.abre, false, `o relógio não abre o despacho que a base alta segura (${r.linhas})`);
});

const BA = { base: 140000, limite: 150000, janela: 200000 };
function baseAlta(m) {
  ev(m, 'contexto.base_alta', BA, Date.now() - 20_000, 'S0');
  ev(m, 'contexto.base_alta', BA, Date.now() - 19_000, 'S1');
  contexto(m, { percent: 70, tokens: 140000, janela: 200000 });
  gravarBase(m, 140000);
}
function contexto(m, o = {}, sess = 'S1') {
  mkdirSync(join(m.repo, '.harness', 'contexto'), { recursive: true });
  writeFileSync(join(m.repo, '.harness', 'contexto', `${sess}.json`), JSON.stringify({ percent: 90, fonte: 'mod', em: new Date().toISOString(), ...o }));
}
function gravarBase(m, tokens, sess = 'S1', em = new Date().toISOString()) {
  mkdirSync(join(m.repo, '.harness', 'contexto'), { recursive: true });
  writeFileSync(join(m.repo, '.harness', 'contexto', `base.${sess}.json`), JSON.stringify({ tokens, janela: 200000, em }));
}

// A TABELA (prova central): para cada causa de silêncio, pelos dois scripts reais no mesmo diário, a ação é dita, calada e volta;
// o que volta de uma causa que oscila (a leitura do contexto) não reabre dentro do prazo, e o que volta de uma causa que acabou (espera, dona, contenda) é dito de novo.
// Em todas: 6 voltas sem mudança abrem no máximo 1 vez, e vencido o prazo a ação pendente abre 1 vez e cala de novo. O relógio de parede entra por `agoraMs` (o prazo não se espera).
const dorme = (ms) => new Promise((r) => setTimeout(r, ms));
const stopDiz = (s) => s.decision === 'block' || /reabra a task|despach/.test(s.systemMessage ?? '');
function viva() {
  const filho = spawn('sleep', ['60'], { stdio: 'ignore' });
  const inicio = execFileSync('ps', ['-o', 'lstart=', '-p', String(filho.pid)], { encoding: 'utf8' }).trim().replace(/\s+/g, ' ');
  return { filho, dono: { sessao: 'outra-sessao', pid: filho.pid, inicio, config: 'a'.repeat(12) } };
}
const LINHAS = [
  {
    nome: 'espera da entrega vencida', causa: 'espera_entrega', reabre: true,
    calar(m, x) { x.ate = Date.now() + 5000; esperaDaEntrega(m, new Date(x.ate).toISOString()); },
    async voltar(m, x) { await dorme(Math.max(0, x.ate - Date.now()) + 300); },
  },
  {
    nome: 'espera da entrega encerrada', causa: 'espera_entrega', reabre: true,
    calar(m) { esperaDaEntrega(m, emHoras(1)); },
    voltar(m) { ev(m, 'espera.encerrada', { motivo: 'suite_longa' }, Date.now()); },
  },
  {
    nome: 'task em voo de outra dona viva', causa: 'dona_alheia', reabre: true,
    calar(m, x) { x.v = viva(); ev(m, 'task.iniciada', { task: 'T1', papel: 'implementador', dono: x.v.dono }, Date.now() - 5000); },
    async voltar(m, x) {
      x.v.filho.kill();
      for (let i = 0; i < 50 && spawnSync('ps', ['-p', String(x.v.filho.pid)]).status === 0; i++) await dorme(100);
      ev(m, 'task.reaberta', { task: 'T1', origem: 'retomada' }, Date.now());
    },
    fim(x) { x.v?.filho.kill(); },
  },
  {
    nome: 'contenda serial_com', causa: 'sem_saida', reabre: true,
    calar(m) {
      const tasks = [{ id: 'T1', titulo: 'Um', deps: [], arquivos: ['a.txt'], serial_com: ['GM-11:T5'] }, { id: 'T2', titulo: 'Dois', deps: ['T1'], arquivos: ['b.txt'] }];
      writeFileSync(join(m.dir, 'plano.json'), JSON.stringify({ entrega: ENTREGA, tasks }));
      const outra = join(m.repo, '.harness', 'entregas', 'GM-11');
      mkdirSync(outra, { recursive: true });
      writeFileSync(join(outra, 'plano.json'), JSON.stringify({ entrega: 'GM-11', tasks: [{ id: 'T5', titulo: 'Cinco', deps: [], arquivos: ['e.txt'] }] }));
      const r = diario.append(outra, 'loop', { ts: new Date(Date.now() - 8000).toISOString(), autor: 't@t.test', sessao: 'loop', agente: 'orquestrador', tipo: 'task.iniciada', dados: { task: 'T5', papel: 'implementador' } });
      assert.ok(r.ok && r.gravado === 'evento', JSON.stringify(r));
    },
    voltar(m) {
      writeFileSync(join(m.dir, 'plano.json'), JSON.stringify({ entrega: ENTREGA, tasks: [{ id: 'T1', titulo: 'Um', deps: [], arquivos: ['a.txt'] }, { id: 'T2', titulo: 'Dois', deps: ['T1'], arquivos: ['b.txt'] }] }));
    },
  },
  {
    nome: 'pouso pendente', causa: 'pouso_pendente', reabre: false,
    calar(m) { ev(m, 'sessao.pouso', { percent: null }, Date.now() - 4000); },
    voltar(m) { ev(m, 'sessao.inicio', { origem: 'clear' }, Date.now()); },
  },
  {
    nome: 'pouso pendente com o loop armado', causa: 'pouso_pendente', reabre: false,
    calar(m) { gravarSinal(m, 'S1', { session_crons: [] }, true); ev(m, 'sessao.pouso', { percent: null }, Date.now() - 4000); },
    voltar(m) { ev(m, 'sessao.inicio', { origem: 'clear' }, Date.now()); },
  },
  {
    nome: 'integrar pronta no teto de contexto (o núcleo diz `pousar`, outra ação que a dita)', causa: 'teto', reabre: false,
    antes(m) {
      const e = seq(m);
      e('task.iniciada', { task: 'T1', papel: 'implementador' }); e('task.concluida', { task: 'T1', sha: 'a'.repeat(40) });
      e('task.iniciada', { task: 'T1', papel: 'revisor' }); e('review.veredito', { task: 'T1', veredito: 'APROVADO', rodada: 1, blocker: 0, major: 0 });
    },
    calar(m) { ev(m, 'conversa.decidida', { nada: true }, Date.now() - 3000, 'S1'); contexto(m, { percent: 90, tokens: 180000, janela: 200000 }); }, // com a conversa já registrada (decidida) ela não é suja: o que cala é o teto
    voltar(m) { contexto(m, { percent: 5 }); },
  },
  {
    nome: 'teto de contexto', causa: 'teto', reabre: false,
    calar(m) { ev(m, 'conversa.decidida', { nada: true }, Date.now() - 3000, 'S1'); contexto(m, { percent: 90, tokens: 180000, janela: 200000 }); },
    voltar(m) { contexto(m, { percent: 5 }); },
  },
  {
    nome: 'base alta', causa: 'base_alta', reabre: false,
    calar(m) { baseAlta(m); },
    voltar(m) { contexto(m, { percent: 70, tokens: 140000, janela: 200000, em: new Date(Date.now() - 180_000).toISOString() }); gravarBase(m, 140000, 'S1', new Date(Date.now() - 180_000).toISOString()); },
  },
  {
    nome: 'conversa suja no teto', causa: 'conversa_suja', reabre: false,
    calar(m) { contexto(m, { percent: 90, tokens: 180000, janela: 200000 }); },
    voltar(m) { contexto(m, { percent: 5, tokens: 10000, janela: 200000 }); },
  },
];

test('tabela-causa-por-causa-pelos-dois-scripts (T25 c4): dita, calada, volta, vencida e encerrada, por causa de silêncio; nenhum silêncio é permanente e 6 voltas sem mudança abrem no máximo 1 vez', async () => {
  const ouvidas = new Set();
  for (const l of LINHAS) {
    const m = repoComVolta();
    const x = {};
    const t0 = Date.now();
    let k = 0;
    const v = async (extra = 0) => (await voltaDoRelogio(m.repo, { agoraMs: t0 + (k++) * INTERVALO_MS + extra, propria: 'S1', contas: [], env: ambiente(m) })).abrir;
    try {
      l.antes?.(m);
      assert.equal(await v(), true, `${l.nome}: dita (a ação pronta)`);
      await l.calar(m, x);
      const calada = stopReal(m, 'S1');
      assert.equal(calada.decision === 'block', false, `${l.nome}: o Stop também cala (${JSON.stringify(calada).slice(0, 160)})`);
      assert.deepEqual([await v(), await v()], [false, false], `${l.nome}: calada, o relógio não abre`);
      await l.voltar(m, x);
      assert.ok(stopDiz(stopReal(m, 'S1')), `${l.nome}: voltou: o Stop diz a ação de novo`);
      const seis = [];
      for (let i = 0; i < 6; i++) seis.push(await v());
      assert.deepEqual(seis, l.reabre ? [true, false, false, false, false, false] : [false, false, false, false, false, false], `${l.nome}: ${l.reabre ? 'a causa acabou: a ação é dita de novo 1 vez' : 'a causa oscila: o que já foi dito não reabre'}; 6 voltas abrem no máximo 1 vez`);
      const venceu = [];
      for (let i = 0; i < 3; i++) venceu.push(await v(REPETE_ACAO_MS + 120_000));
      assert.deepEqual(venceu, [true, false, false], `${l.nome}: vencido o prazo, a ação pendente abre 1 vez e cala de novo`);
      ouvidas.add(l.causa);
    } finally { l.fim?.(x); }
  }
  assert.ok(['espera_entrega', 'dona_alheia', 'sem_saida'].every((c) => ouvidas.has(c) && !CAUSAS_DE_CONTEXTO.has(c)), 'as causas que acabam');
  assert.deepEqual([...CAUSAS_DE_CONTEXTO].sort(), ['base_alta', 'conversa_suja', 'pouso_pendente', 'teto'], 'e as da leitura do contexto');
  assert.ok([...CAUSAS_DE_CONTEXTO].every((c) => ouvidas.has(c)), 'cada causa de contexto tem linha na tabela');
});
