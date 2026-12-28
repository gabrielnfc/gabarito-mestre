/**
 * GM-33 T37 (REQ-CTX-1): a saída dos três CLIs (`loop.mjs`, `sombra.mjs` e o script de entrega) tem forma fixa: o recibo
 * `{resultado, sha, bloqueia, proxima, relatorio}` junto dos campos de sempre. Tudo pelo CLI real, numa CÓPIA de `scripts/` com `lib/` e `dist/` ligados
 * (padrão de `loop-dono.test.mjs`), e o diário relido: o recibo diz o que o diário tem (o `sha` do evento, o que não gravou), nunca um `gravar` falso.
 * O que o teste NÃO prova: o `liberar` (não muda) e o texto de cada `proxima`, que só precisa ser uma linha que diga o que fazer.
 */
import { test, describe, after } from 'node:test';
import { createHash, randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline';
import * as V from '../dist/vaga.js';
import { projetoDe } from '../lib/restauro.mjs';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, symlinkSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { AQUI, CONFIG_PADRAO, IMPL_E, ambReq, ambiente, comOrigin, novoTmp, planoDe, proporArgs, semEfeito } from './_loop-cli-helpers.mjs';
import { ESPEC_DO_CLI, Falha, aprovarSpec, julgarEmendaDono } from '../scripts/loop.mjs';
import * as loopMetricas from '../scripts/loop-metricas.mjs';
import * as loopVeredito from '../scripts/loop-veredito.mjs';
import * as diario from '../dist/diario.js';
import { comRecibo, falhasDoGate, gravarRelatoDoGate } from '../scripts/loop-recibo.mjs';
import { fecharPendenciasNoDiario } from './_adaptador-helpers.mjs';

const CAMPOS = ['resultado', 'sha', 'bloqueia', 'proxima', 'relatorio'];
const GATES = join(AQUI, '..');

/** A cópia de `scripts/` com `dist/` e `lib/` ligados: o CLI que roda é o do disco, de outro caminho. */
const COPIA = (() => {
  const copia = novoTmp('saida-cli-copia-');
  cpSync(join(GATES, 'scripts'), join(copia, 'scripts'), { recursive: true });
  for (const d of ['dist', 'lib']) symlinkSync(join(GATES, d), join(copia, d));
  cpSync(join(GATES, 'package.json'), join(copia, 'package.json'));
  return copia;
})();

function rodar(script, args, cwd, env) {
  const r = spawnSync(process.execPath, [join(COPIA, 'scripts', script), ...args], { cwd, encoding: 'utf8', env });
  const linhas = r.stdout.split('\n').filter(Boolean);
  assert.equal(linhas.length, 1, `stdout deve ser UMA linha JSON, veio: ${JSON.stringify(r.stdout)} (stderr: ${r.stderr})`);
  return { rc: r.status, j: JSON.parse(linhas[0]), out: r.stdout };
}

const umaLinha = (s, max) => typeof s === 'string' && s.trim() !== '' && !/[\r\n]/.test(s) && Array.from(s).length <= max;

/** Os 5 campos, cada um com a forma que o dono lê: o que vale para o sucesso e para a recusa. */
function conferirForma(j, rotulo) {
  for (const k of CAMPOS) assert.ok(Object.hasOwn(j, k), `${rotulo}: falta o campo ${k} em ${JSON.stringify(j)}`);
  assert.ok(umaLinha(j.resultado, 60), `${rotulo}: resultado em 1 linha até 60 caracteres: ${JSON.stringify(j.resultado)}`);
  assert.ok(j.sha === null || /^[0-9a-f]{40}$/.test(j.sha), `${rotulo}: sha é null ou 40 hex: ${JSON.stringify(j.sha)}`);
  assert.ok(Array.isArray(j.bloqueia) && j.bloqueia.every((l) => umaLinha(l, 240)), `${rotulo}: bloqueia é lista de linhas únicas: ${JSON.stringify(j.bloqueia)}`);
  assert.ok(umaLinha(j.proxima, 300), `${rotulo}: proxima é UMA linha: ${JSON.stringify(j.proxima)}`);
  assert.ok(j.relatorio === null || umaLinha(j.relatorio, 200), `${rotulo}: relatorio é null ou um caminho: ${JSON.stringify(j.relatorio)}`);
}
function sucesso(r, rotulo) {
  assert.equal(r.rc, 0, `${rotulo}: ${r.out}`);
  assert.equal(r.j.ok, true, rotulo);
  conferirForma(r.j, rotulo);
  assert.equal(r.j.resultado, 'ok', rotulo);
  assert.deepEqual(r.j.bloqueia, [], `${rotulo}: sucesso não bloqueia`);
}
function recusa(r, erro, rotulo, rc = 1, { porFalha = false } = {}) {
  assert.equal(r.rc, rc, `${rotulo}: ${r.out}`);
  assert.equal(r.j.ok, false, rotulo);
  assert.equal(r.j.erro, erro, rotulo);
  conferirForma(r.j, rotulo);
  assert.equal(r.j.resultado, `recusado: ${erro}`, rotulo);
  if (porFalha) return; // o gate reprovado bloqueia por UMA linha de cada falha (conferido no caso dele)
  assert.equal(r.j.bloqueia.length, 1, `${rotulo}: a recusa bloqueia por UMA linha: ${JSON.stringify(r.j.bloqueia)}`);
  assert.ok(r.j.bloqueia[0].startsWith(`${erro}: `), `${rotulo}: a linha diz a causa: ${r.j.bloqueia[0]}`);
}

describe('loop.mjs: recibo no sucesso e na recusa, com o diário relido', () => {
  const amb = ambiente();
  const cli = (args, extra = {}) => rodar('loop.mjs', args, amb.dir, { ...amb.env, ...extra });
  const ultimo = (tipo) => amb.eventos().filter((e) => e.tipo === tipo).at(-1);

  test('loop-ciclo-da-task: abrir, iniciar, concluir, iniciar revisor, veredito e integrar trazem o recibo e o sha do diário', () => {
    // abrir: não grava no diário; sem sha (nenhum commit novo)
    const n0 = amb.eventos().length;
    const a = cli(['abrir', 'T1']);
    sucesso(a, 'abrir');
    assert.equal(a.j.sha, null);
    assert.match(a.j.proxima, /iniciar T1 implementador/);
    assert.equal(amb.eventos().length, n0, 'abrir não grava evento');
    // iniciar: o evento é o da task
    const i = cli(['iniciar', 'T1', 'implementador']);
    sucesso(i, 'iniciar');
    assert.equal(ultimo('task.iniciada').dados.task, 'T1');
    assert.match(i.j.proxima, /concluir T1/);
    // concluir: o sha do recibo é o do evento
    amb.commitNaWt('T1', 'src/t1.txt');
    const c = cli(['concluir', 'T1']);
    sucesso(c, 'concluir');
    assert.equal(c.j.sha, ultimo('task.concluida').dados.sha, 'o sha do recibo é o do diário');
    assert.equal(c.j.sha, amb.topo('wt/GM-10-T1'));
    assert.match(c.j.proxima, /iniciar T1 revisor/);
    assert.ok(c.j.evento && c.j.aviso.length > 0, 'nenhum campo de antes some (evento, aviso)');
    // revisor e veredito
    const r = cli(['iniciar', 'T1', 'revisor']);
    sucesso(r, 'iniciar revisor');
    assert.match(r.j.proxima, /veredito T1/);
    const v = cli(['veredito', 'T1', 'APROVADO', '1', '0', '0']);
    sucesso(v, 'veredito');
    assert.equal(v.j.sha, ultimo('review.veredito').dados.sha);
    assert.match(v.j.proxima, /integrar T1/);
    // integrar: o sha é o do task.integrada e o topo da base
    const g = cli(['integrar', 'T1']);
    sucesso(g, 'integrar');
    assert.equal(g.j.sha, ultimo('task.integrada').dados.sha);
    assert.equal(g.j.sha, amb.topo('enabler/GM-10-loop'), 'o sha é o que entrou na base');
    assert.equal(g.j.merge, true);
    assert.deepEqual(g.j.relato, [], 'nenhum campo de antes some (relato)');
  });

  test('loop-estado: proxima, ci, anotar e fila listar trazem o recibo; proxima e fila não gravam', () => {
    const n0 = amb.eventos().length;
    const p = cli(['proxima']);
    sucesso(p, 'proxima');
    assert.ok(p.j.acao && p.j.sinais, 'nenhum campo de antes some (acao, sinais)');
    assert.ok(p.j.proxima.includes(p.j.acao.tipo), `a proxima diz a ação do núcleo: ${p.j.proxima}`);
    sucesso(cli(['fila', 'listar']), 'fila listar');
    assert.equal(amb.eventos().length, n0, 'ler não grava');
    const ci = cli(['ci', 'verde']);
    sucesso(ci, 'ci');
    assert.equal(ultimo('ci.resultado').dados.verde, true);
    const an = cli(['anotar', '--tipo', 'ideia', '--texto', 'uma ideia']);
    sucesso(an, 'anotar');
    assert.equal(ultimo('nota').dados.texto, 'uma ideia');
    assert.equal(amb.eventos().length, n0 + 2);
  });

  test('loop-recusas: task fora do plano, uso e sessão ausente trazem o recibo e não gravam nada', () => {
    const antes = semEfeito(amb);
    recusa(cli(['abrir', 'TX']), 'task_fora_do_plano', 'abrir fora do plano');
    recusa(cli(['abrir']), 'uso', 'uso', 2);
    recusa(cli(['iniciar', 'T3', 'implementador'], { CLAUDE_CODE_SESSION_ID: undefined }), 'sessao_ausente', 'iniciar sem sessão');
    recusa(cli(['integrar', 'T3']), 'nao_integravel', 'integrar sem aprovação');
    assert.deepEqual(semEfeito(amb), antes, 'a recusa não grava nem move nada');
    // a recusa com `proximo` do próprio comando devolve o `proximo` como proxima: a mensagem diz o que fazer
    const r = cli(['concluir', 'T3']);
    assert.equal(r.j.ok, false);
    conferirForma(r.j, 'concluir recusado');
  });

  test('loop-veredito-reprovado: o recibo manda corrigir; o integrar que já está na base traz o sha dele', () => {
    const r = ambiente();
    for (const a of [['abrir', 'T1'], ['iniciar', 'T1', 'implementador']]) assert.equal(r.cli(a).rc, 0);
    r.commitNaWt('T1', 'src/t1.txt');
    for (const a of [['concluir', 'T1'], ['iniciar', 'T1', 'revisor']]) assert.equal(r.cli(a).rc, 0);
    mkdirSync(join(r.wt('T1'), '.tmp-gabarito'), { recursive: true });
    writeFileSync(join(r.wt('T1'), '.tmp-gabarito', 'review-r1.md'), '- MAJOR a.txt:1 achado\n');
    const v = rodar('loop.mjs', ['veredito', 'T1', 'REPROVADO', '1', '0', '1'], r.dir, r.env);
    sucesso(v, 'veredito reprovado');
    assert.match(v.j.proxima, /loop\.mjs proxima.*correção de T1/);
    assert.equal(r.eventos().filter((e) => e.tipo === 'review.veredito').at(-1).dados.veredito, 'REPROVADO');
    // o commit aprovado que já está na base: integrada sem merge, e o sha é o do commit
    const j = ambiente();
    j.aprovar('T1');
    g(j.dir, 'merge', '--ff-only', 'wt/GM-10-T1');
    const i = rodar('loop.mjs', ['integrar', 'T1'], j.dir, j.env);
    sucesso(i, 'integrar já na base');
    assert.equal(i.j.ja_na_base, true);
    assert.equal(i.j.sha, j.topo(), 'o sha é o do commit que já estava na base');
    assert.equal(i.j.sha, j.eventos().filter((e) => e.tipo === 'task.integrada').at(-1).dados.sha);
  });

  test('loop-gate-reprovado: o relato inteiro vai a arquivo da entrega e a saída traz 1 linha por falha', () => {
    const g = ambiente({ config: { gates: { suites: ['test ! -f src/t1.txt'] }, loop: { slots: 2 } } });
    g.aprovar('T1');
    const antes = semEfeito(g);
    const r = rodar('loop.mjs', ['integrar', 'T1'], g.dir, g.env);
    recusa(r, 'gate_reprovado', 'integrar reprovado', 1, { porFalha: true });
    assert.equal(r.j.merge, false);
    // o arquivo
    assert.equal(typeof r.j.relatorio, 'string');
    assert.equal(r.j.relatorio, 'relatorios/T1-gate.txt');
    const arq = join(g.entregas, r.j.relatorio);
    assert.ok(existsSync(arq), 'o relato foi gravado em arquivo da entrega');
    const texto = readFileSync(arq, 'utf8');
    assert.equal(texto.trimEnd(), r.j.relato.join('\n'), 'o arquivo guarda o relato inteiro');
    assert.ok(/^ok {5}/m.test(texto), 'com as linhas ok também');
    // 1 linha por falha na saída
    const falhas = r.j.relato.filter((l) => /^FALHA /.test(l));
    assert.ok(falhas.length >= 1);
    assert.equal(r.j.bloqueia.length, falhas.length, 'uma linha por falha');
    r.j.bloqueia.forEach((l, k) => assert.ok(l.startsWith('FALHA ') && falhas[k].startsWith(l.slice(0, 40)), `a linha ${k} é a falha ${k}: ${l}`));
    // nenhum campo de antes some
    for (const k of ['erro', 'mensagem', 'merge', 'evento', 'relato']) assert.ok(Object.hasOwn(r.j, k), `campo ${k}`);
    const dep = semEfeito(g);
    assert.equal(dep.topo, antes.topo, 'a base não se moveu');
    assert.ok(!g.tipos().includes('task.integrada'), 'sem evento de integração');
  });

  test('loop-gate-verde-sem-arquivo: o integrar verde não cria arquivo de relato', () => {
    const g = ambiente();
    g.aprovar('T1');
    const r = rodar('loop.mjs', ['integrar', 'T1'], g.dir, g.env);
    sucesso(r, 'integrar verde');
    assert.equal(r.j.relatorio, null);
    assert.ok(!existsSync(join(g.entregas, 'relatorios', 'T1-gate.txt')));
  });

  test('loop-relatorio-do-papel: o relatorio que o concluir já devolvia segue o mesmo, e o recibo o usa', () => {
    const g = ambiente();
    for (const a of [['abrir', 'T1'], ['iniciar', 'T1', 'implementador']]) assert.equal(g.cli(a).rc, 0);
    g.commitNaWt('T1', 'src/t1.txt');
    mkdirSync(join(g.wt('T1'), '.tmp-gabarito'), { recursive: true });
    writeFileSync(join(g.wt('T1'), '.tmp-gabarito', 'relatorio-implementador-r1.md'), 'detalhe\n');
    const r = rodar('loop.mjs', ['concluir', 'T1'], g.dir, g.env);
    sucesso(r, 'concluir com relatório');
    assert.equal(r.j.relatorio, 'relatorios/T1-implementador-r1.md');
    assert.ok(existsSync(join(g.entregas, r.j.relatorio)));
  });
});

describe('sombra.mjs: recibo no sucesso e na recusa', () => {
  const amb = ambiente({ plano: { entrega: 'GM-10', spec: 'docs/spec.md', tasks: [{ id: 'T1', deps: [], arquivos: ['src/t1.txt'], reqs: ['REQ-A-1'] }] } });
  mkdirSync(join(amb.dir, 'docs'), { recursive: true });
  writeFileSync(join(amb.dir, 'docs', 'spec.md'), '# Spec\n\n**REQ-A-1 Limite.** texto do REQ A1\n');
  const cli = (args, extra = {}) => rodar('sombra.mjs', args, amb.dir, { ...amb.env, ...extra });

  test('sombra-perguntar-e-registrar: o brief é o relatorio, a decisão grava no diário', () => {
    const p = cli(['perguntar', '--task', 'T1', '--pergunta', 'qual o limite?']);
    sucesso(p, 'perguntar');
    assert.ok(Object.hasOwn(p.j, 'hash') && Object.hasOwn(p.j, 'brief') && Object.hasOwn(p.j, 'prompt'), 'nenhum campo de antes some');
    assert.equal(p.j.relatorio, p.j.brief, 'o brief é o arquivo com o detalhe');
    assert.ok(existsSync(join(amb.dir, p.j.relatorio)));
    assert.ok(amb.tipos().includes('sombra.consulta'));
    assert.match(p.j.proxima, /Agent|despach/i);
    const resposta = join(amb.dir, 'resposta.json');
    writeFileSync(resposta, JSON.stringify({ resposta: 'R curta', texto: 'texto inteiro da resposta', pergunta_enviesada: false, fontes: ['src/a.txt:1'] }));
    const n0 = amb.eventos().length;
    const g = cli(['registrar', p.j.hash, resposta]);
    sucesso(g, 'registrar');
    assert.ok(amb.eventos().length > n0, 'registrar grava a decisão');
    assert.equal(amb.eventos().at(-1).tipo, 'decisao.sombra');
    assert.ok(Object.hasOwn(g.j, 'evento'), 'nenhum campo de antes some');
  });

  test('sombra-recusas: uso e hash sem consulta trazem o recibo e não gravam nada', () => {
    const antes = semEfeito(amb);
    recusa(cli(['perguntar']), 'uso', 'perguntar sem argumentos', 2);
    recusa(cli(['registrar']), 'uso', 'registrar sem argumentos', 2);
    const resposta = join(amb.dir, 'resposta2.json');
    writeFileSync(resposta, JSON.stringify({ resposta: 'R', texto: 't', pergunta_enviesada: false, fontes: ['src/a.txt:1'] }));
    const r = cli(['registrar', 'f'.repeat(64), resposta]);
    assert.equal(r.j.ok, false);
    conferirForma(r.j, 'registrar sem consulta');
    assert.ok(r.j.resultado.startsWith('recusado: '));
    assert.deepEqual(semEfeito(amb), antes);
  });
});

// ------------------------------------------------------------------------------------------ entrega

const ENTREGA = 'GM-10';
const g = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

/** Repositório descartável da entrega: `origin` local, comandos que só terminam bem, a esteira da T1 completa e o registro commitado. */
function montarEntrega({ integrada = true } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'saida-entrega-')));
  const repo = join(base, 'repo');
  mkdirSync(repo);
  g(repo, 'init', '-q', '-b', 'main');
  g(repo, 'config', 'user.email', 't@t.test');
  g(repo, 'config', 'user.name', 't');
  const ok = { argv: [process.execPath, '-e', '0'], timeout_s: 20 };
  writeFileSync(join(repo, 'harness.config.json'), JSON.stringify({ entrega: { politica: 'continua', autonomia: true, base: 'main', comandos: { deploy: ok, smoke: ok, rollback: ok } } }));
  writeFileSync(join(repo, 'README.md'), 'x\n');
  g(repo, 'add', '.');
  g(repo, 'commit', '-q', '-m', 'inicio');
  const bare = join(base, 'origin.git');
  mkdirSync(bare);
  g(bare, 'init', '-q', '--bare', '-b', 'main');
  g(repo, 'remote', 'add', 'origin', bare);
  g(repo, 'push', '-q', 'origin', 'main');
  g(repo, 'remote', 'set-head', 'origin', 'main');
  const dir = join(repo, '.harness', 'entregas', ENTREGA);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'plano.json'), JSON.stringify({ entrega: ENTREGA, tasks: [{ id: 'T1', deps: [], arquivos: ['src/T1.txt'] }] }));
  const ev = (tipo, dados) => {
    const r = diario.append(dir, 'loop', { ts: new Date().toISOString(), autor: 't', sessao: 'loop', agente: 'orquestrador', tipo, dados });
    assert.equal(r.ok, true, `${tipo}: ${r.erro}`);
  };
  if (integrada) {
    ev('task.iniciada', { task: 'T1', papel: 'implementador' });
    ev('task.concluida', { task: 'T1', sha: 'a'.repeat(40) });
    ev('review.veredito', { task: 'T1', veredito: 'APROVADO', rodada: 1, blocker: 0, major: 0 });
    ev('task.integrada', { task: 'T1', sha: 'b'.repeat(40) });
    fecharPendenciasNoDiario(dir, JSON.parse(readFileSync(join(dir, 'plano.json'), 'utf8')));
    writeFileSync(join(dir, 'registro.md'), 'registro de fixture\n');
    g(repo, 'add', '--', `.harness/entregas/${ENTREGA}/registro.md`);
    g(repo, 'commit', '-q', '-m', 'docs(GM-10): registro da entrega', '--', `.harness/entregas/${ENTREGA}/registro.md`);
    ev('ci.resultado', { verde: true, alvo: 'homolog' });
  }
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^(GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR))/i.test(k) || k === 'GABARITO_VAGA' || k === 'GABARITO_VAGA_TOKEN') delete env[k];
  env.CLAUDE_CODE_SESSION_ID = 'S1';
  return { repo, dir, env, eventos: () => diario.ler(dir) };
}

describe('script da entrega: recibo no sucesso e na recusa', () => {
  const cli = (m, args) => rodar('entrega.mjs', [...args, '--entrega', ENTREGA], m.repo, m.env);

  test('entrega-decidir: ok com a decisão e recusa com a causa; nenhuma grava', () => {
    const m = montarEntrega();
    const n0 = m.eventos().length;
    const d = cli(m, ['decidir']);
    sucesso(d, 'decidir');
    assert.deepEqual(d.j.decisao, { tipo: 'subir' }, 'nenhum campo de antes some');
    assert.match(d.j.proxima, /executar/);
    assert.equal(m.eventos().length, n0, 'decidir não grava');
    const incompleta = montarEntrega({ integrada: false });
    const n1 = incompleta.eventos().length;
    const r = cli(incompleta, ['decidir']);
    recusa(r, 'entrega_incompleta', 'decidir sem a esteira');
    assert.ok(r.j.acao, 'nenhum campo de antes some (acao)');
    assert.equal(incompleta.eventos().length, n1);
  });

  test('entrega-executar: o deploy grava o fim e o sha do repositório vai no recibo; a recusa não roda nada', () => {
    const m = montarEntrega();
    const topo = g(m.repo, 'rev-parse', 'HEAD').trim();
    const r = cli(m, ['executar']);
    sucesso(r, 'executar');
    assert.equal(r.j.sha, topo, 'o sha é o do commit que subiu');
    assert.ok(Array.isArray(r.j.etapas) && typeof r.j.systemMessage === 'string', 'nenhum campo de antes some (etapas, systemMessage)');
    const tipos = m.eventos().map((e) => e.tipo);
    assert.ok(tipos.includes('entrega.fim'), 'o diário relido tem o fim');
    assert.equal(m.eventos().filter((e) => e.tipo === 'entrega.fim').at(-1).dados.ok, true);
    const incompleta = montarEntrega({ integrada: false });
    const n = incompleta.eventos().length;
    recusa(cli(incompleta, ['executar']), 'entrega_incompleta', 'executar sem a esteira');
    assert.equal(incompleta.eventos().length, n);
  });

  test('entrega-devolver: ok grava o pedido; sem motivo e fora de subir recusam sem gravar', () => {
    const m = montarEntrega();
    const n0 = m.eventos().length;
    const d = cli(m, ['devolver', '--motivo', 'conferir antes']);
    sucesso(d, 'devolver');
    assert.equal(d.j.gravado, true, 'nenhum campo de antes some');
    assert.equal(m.eventos().length, n0 + 1);
    assert.equal(m.eventos().at(-1).tipo, 'entrega.devolvida');
    recusa(rodar('entrega.mjs', ['devolver'], m.repo, m.env), 'uso', 'devolver sem motivo', 2);
    const incompleta = montarEntrega({ integrada: false });
    const n1 = incompleta.eventos().length;
    recusa(cli(incompleta, ['devolver', '--motivo', 'x']), 'entrega_incompleta', 'devolver sem a esteira');
    assert.equal(incompleta.eventos().length, n1);
  });

  test('entrega-uso: sem comando é uso, rc 2', () => {
    const m = montarEntrega();
    recusa(rodar('entrega.mjs', [], m.repo, m.env), 'uso', 'sem comando', 2);
  });
});

describe('recusa sem plano e a regra do recibo (pela função, onde o CLI não alcança)', () => {
  test('plano-ausente: a recusa do proxima sem plano traz o recibo e não grava', () => {
    const amb = ambiente({ plano: null });
    const r = rodar('loop.mjs', ['proxima'], amb.dir, amb.env);
    recusa(r, 'plano_ausente', 'proxima sem plano');
    assert.ok(Object.hasOwn(r.j, 'aprovacao'), 'nenhum campo de antes some');
    assert.equal(amb.eventos().length, 0);
  });

  test('proximo-do-comando-vence: com `proximo` na saída, a `proxima` do recibo é ele, no sucesso e na recusa', () => {
    const ok = comRecibo({ ok: true, proximo: 'rodar o comando X' }, { cli: 'loop', argv: ['proxima'] });
    assert.equal(ok.proxima, 'rodar o comando X');
    const nao = comRecibo({ ok: false, erro: 'e', mensagem: 'm', proximo: 'escrever o plano e repetir\nsegunda linha' }, { cli: 'loop', argv: ['proxima'] });
    assert.equal(nao.proxima, 'escrever o plano e repetir');
  });

  test('campo-de-antes-vale: o que a saída já tem com o nome de um campo do recibo não é trocado', () => {
    const j = comRecibo({ ok: true, sha: 'a'.repeat(40), relatorio: 'relatorios/x.md', bloqueia: ['uma'], evento: { sha: 'b'.repeat(40) } }, { cli: 'loop', argv: ['concluir', 'T1'], sha: 'c'.repeat(40) });
    assert.equal(j.sha, 'a'.repeat(40));
    assert.equal(j.relatorio, 'relatorios/x.md');
    assert.deepEqual(j.bloqueia, ['uma']);
    assert.equal(comRecibo({ ok: true, evento: { sha: 'b'.repeat(40) } }, { cli: 'loop', argv: ['concluir', 'T1'], sha: 'c'.repeat(40) }).sha, 'b'.repeat(40), 'o sha do evento vence o do chamador');
    assert.equal(comRecibo({ ok: true }, { cli: 'entrega', argv: ['executar'], sha: 'c'.repeat(40) }).sha, 'c'.repeat(40));
    assert.equal(comRecibo({ ok: true }, { cli: 'entrega', argv: ['executar'], sha: 'curto' }).sha, null, 'sha que não é de commit vira null, nunca passa torto');
  });

  test('mensagem-longa: a causa da recusa sai em 1 linha de até 240 caracteres', () => {
    const j = comRecibo({ ok: false, erro: 'x', mensagem: `${'a'.repeat(500)}\noutra linha` }, { cli: 'loop', argv: ['y'] });
    assert.equal(j.bloqueia.length, 1);
    assert.ok(Array.from(j.bloqueia[0]).length <= 240 && !j.bloqueia[0].includes('\n'));
    assert.ok(j.bloqueia[0].endsWith('…'));
  });

  test('falhas-do-gate: 1 linha por falha, a 1ª linha de cada; o que não é FALHA fica no arquivo', () => {
    assert.deepEqual(falhasDoGate(['ok     suite a', 'FALHA  suite b\nsegunda linha', 'ALERTA x', 'FALHA c', 42]), ['FALHA  suite b', 'FALHA c']);
    assert.deepEqual(falhasDoGate(undefined), []);
  });

  test('relato-do-gate-nao-grava: pasta relatorios que é arquivo ⇒ aviso e sem caminho; a recusa do gate segue com o relato no campo', () => {
    const dirEntrega = join(novoTmp('saida-gate-'), 'entrega');
    mkdirSync(dirEntrega);
    writeFileSync(join(dirEntrega, 'relatorios'), 'arquivo no lugar da pasta');
    const r = gravarRelatoDoGate({ dirEntrega }, 'T1', ['FALHA  x']);
    assert.equal(r.relatorio, undefined);
    assert.match(r.aviso, /não foi gravado/);
    // e a gravação que dá certo sobrescreve o relato anterior da mesma task
    const ok = join(novoTmp('saida-gate-'), 'entrega');
    mkdirSync(ok);
    assert.equal(gravarRelatoDoGate({ dirEntrega: ok }, 'T1', ['FALHA  a']).relatorio, 'relatorios/T1-gate.txt');
    assert.equal(gravarRelatoDoGate({ dirEntrega: ok }, 'T1', ['FALHA  b']).relatorio, 'relatorios/T1-gate.txt');
    assert.equal(readFileSync(join(ok, 'relatorios', 'T1-gate.txt'), 'utf8'), 'FALHA  b\n');
    assert.deepEqual(readdirSync(join(ok, 'relatorios')), ['T1-gate.txt'], 'nenhum temporário fica');
  });

  test('nunca-lanca: saída torta volta como veio', () => {
    assert.equal(comRecibo(null, { cli: 'loop' }), null);
  });
});

// ------------------------------------------------------------------------------------------ r1 MAJOR-2: um caso por comando do `uso`, no sucesso e na recusa

/** As chaves que o `uso` do CLI promete: `comando` (sem subcomando) ou `comando sub` (um por subcomando). A fonte é o texto que o próprio CLI imprime. */
function chavesDoUso(uso) {
  const corpo = uso.slice(uso.indexOf('uso: loop.mjs ') + 'uso: loop.mjs '.length);
  // GM-28 T1: o nome do comando pode ter hífen (`veredito-entrega`)
  const nome = '[a-z]+(?:-[a-z]+)*';
  const palavra = new RegExp(`^${nome}(?:\\|${nome})*$`);
  const planas = new Set();
  const subs = new Set();
  for (const seg of corpo.split(' | ')) {
    const [t0, t1] = seg.trim().split(/\s+/);
    if (typeof t0 !== 'string' || !palavra.test(t0)) continue;
    for (const cmd of t0.split('|')) {
      if (typeof t1 === 'string' && !t0.includes('|') && palavra.test(t1)) for (const s of t1.split('|')) subs.add(`${cmd} ${s}`);
      else planas.add(cmd);
    }
  }
  return [...new Set([...planas, ...subs])].sort();
}

const L = (amb, args, { extra = {}, cwd = amb.dir } = {}) => rodar('loop.mjs', args, cwd, { ...amb.env, ...extra });
const feito = (amb, args) => {
  const r = amb.cli(args);
  assert.equal(r.rc, 0, `${args.join(' ')}: ${r.out}${r.err}`);
  return r;
};
const emVoo = (amb, t = 'T1') => { feito(amb, ['abrir', t]); feito(amb, ['iniciar', t, 'implementador']); };
const comJulga = (amb) => comOrigin(amb, { sombra: { julga_emendas: true } });
const emUmaHora = () => new Date(Date.now() + 3600_000).toISOString();
const PLANO_MUT = planoDe([{ id: 'T1', deps: [], arquivos: ['src/t1.txt', 'src/t1-mut.json'], mutacoes: 'src/t1-mut.json' }]);
const MUT = { nome: 'm1', arquivo: 'src/t1.txt', de: 'ORIG', para: 'MUT', teste: 'grep -q ORIG src/t1.txt' };
const arquivoJson = (amb, nome, conteudo) => { const f = join(amb.tmpSistema, nome); writeFileSync(f, typeof conteudo === 'string' ? conteudo : `${JSON.stringify(conteudo, null, 2)}\n`); return f; };

/** Estado das vagas só deste caso: pasta de estado, conta e HOME descartáveis e um clone git para a raiz da vaga; nada do usuário. */
function vagaEnv() {
  const raiz = novoTmp('saida-clone-');
  g(raiz, 'init', '-q', '-b', 'main');
  return { raiz, extra: { GABARITO_ESTADO_DIR: novoTmp('saida-estado-'), CLAUDE_CONFIG_DIR: novoTmp('saida-conta-'), HOME: novoTmp('saida-home-') } };
}

// A sessão, a vaga e o `assumir` rodam como filho de um processo `claude-*` (o ancestral que a regra de dona procura), com o `claude` FALSO da GM-31 na frente do PATH:
// sessão real nunca. O servidor roda `node <script> <args>` por pedido e morre sozinho (teto de vida); `after` mata o que sobrar.
const FAKE_BIN = join(AQUI, 'fixtures', 'gm31');
const SERVIDOR = `
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
setTimeout(() => process.exit(0), 120000);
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
const vivosDoTeste = [];
after(() => { for (const p of vivosDoTeste) { try { process.kill(p, 'SIGKILL'); } catch { /* já saiu */ } } });

class Pai {
  constructor(v, nome) {
    const link = join(v.bin, nome);
    if (!existsSync(link)) symlinkSync(process.execPath, link);
    const servidor = join(v.base, 'servidor.mjs');
    if (!existsSync(servidor)) writeFileSync(servidor, SERVIDOR);
    this.p = spawn(link, [servidor], { stdio: ['pipe', 'pipe', 'inherit'], env: { PATH: process.env.PATH } });
    vivosDoTeste.push(this.p.pid);
    this.pendentes = new Map();
    this.n = 0;
    createInterface({ input: this.p.stdout }).on('line', (l) => {
      const r = JSON.parse(l);
      this.pendentes.get(r.rid)?.(r);
      this.pendentes.delete(r.rid);
    });
  }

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

/** O ambiente da vaga e da dona: tudo (estado, conta, HOME, clone, `claude` falso) numa pasta descartável. `env(extra)` já traz o PATH do falso, conferido. */
function montarVaga(opcoes = {}) {
  const amb = ambiente(opcoes);
  const base = novoTmp('saida-vaga-');
  const v = { amb, base, estado: join(base, 'estado'), fake: join(base, 'fake'), conta: join(base, 'conta'), home: join(base, 'home'), bin: join(base, 'bin'), clone: join(base, 'clone') };
  for (const d of [v.fake, v.conta, v.home, v.bin, v.clone]) mkdirSync(d, { recursive: true });
  g(v.clone, 'init', '-q', '-b', 'main');
  writeFileSync(join(v.fake, 'modo'), 'normal');
  v.env = (extra = {}) => {
    const PATH = `${FAKE_BIN}:${amb.env.PATH}`;
    const primeiro = PATH.split(':').map((d) => join(d, 'claude')).find((f) => { try { return statSync(f).isFile(); } catch { return false; } });
    assert.equal(primeiro, join(FAKE_BIN, 'claude'), 'o primeiro claude do PATH tem de ser o falso: sessão real nunca em teste');
    const e = { ...amb.env, PATH, HOME: v.home, GABARITO_ESTADO_DIR: v.estado, FAKE_CLAUDE_DIR: v.fake, FAKE_VAGA_JS: join(GATES, 'dist', 'vaga.js'), FAKE_TTL_MS: '60000', CLAUDE_CONFIG_DIR: v.conta, CLAUDE_CODE_SESSION_ID: 'regente-1', ...extra };
    for (const k of ['TERM_PROGRAM', 'ITERM_SESSION_ID', 'LC_TERMINAL', 'CURSOR_TRACE_ID']) if (!(k in extra)) delete e[k]; // o terminal de quem roda a suíte nunca chega ao CLI
    return e;
  };
  v.pai = (nome = 'claude-r1') => new Pai(v, nome);
  /** Roda a CÓPIA do `loop.mjs` como filho do `claude-*` e guarda os pids das sessões falsas que ela abrir para o `after` matar. */
  v.recolher = () => {
    try { for (const s of JSON.parse(readFileSync(join(v.fake, 'sessoes.json'), 'utf8'))) if (Number.isInteger(s.pid) && s.pid > 1) vivosDoTeste.push(s.pid); } catch { /* nenhuma sessão ainda */ }
  };
  v.loop = async (pai, args, extra) => {
    const r = await pai.rodar(join(COPIA, 'scripts', 'loop.mjs'), args, v.env(extra), amb.dir);
    v.recolher();
    return r;
  };
  v.registrarDireto = (apelido = 'vaga-a') => {
    V.garantirPasta(v.estado);
    assert.equal(V.criarExclusivo(V.arqRegistro(v.estado, apelido), { apelido, raiz: v.clone, conta: v.conta, recursos: [], mcp: null, em: Date.now() }), true);
  };
  v.reservar = ({ apelido = 'vaga-a', regente, prazoEm = 60000 } = {}) => {
    const reserva = {
      token: randomBytes(24).toString('hex'), nome: 'GM-99 validação', entrega: 'GM-99', em: Date.now(), prazo: Date.now() + prazoEm, tentativas: 1, ids: [],
      regente: regente ?? { sessao: 'regente-1', pid: process.pid, inicio: V.inicioDoProcesso(process.pid), entrega: 'GM-10', repo: amb.dir, conta: v.conta },
    };
    const r = V.mudarReserva(apelido, { GABARITO_ESTADO_DIR: v.estado }, () => reserva);
    assert.equal(r.ok && r.mudou, true);
  };
  return v;
}
const ABRIR = ['sessao', 'abrir', 'vaga-a', '--entrega', 'GM-99', '--assunto', 'validação'];
const okDe = (r, rotulo) => { assert.equal(r.rc, 0, `${rotulo}: ${r.out}${r.err}`); return r.j; };

/** Pelo CLI real: no_teto (2 REPROVADO com achado). */
function aoTeto(amb) {
  const achado = (n) => { mkdirSync(join(amb.wt('T1'), '.tmp-gabarito'), { recursive: true }); writeFileSync(join(amb.wt('T1'), '.tmp-gabarito', `review-r${n}.md`), `achado r${n}\n`); };
  emVoo(amb);
  amb.commitNaWt('T1', 'src/t1.txt', 'a\n');
  feito(amb, ['concluir', 'T1']);
  feito(amb, ['iniciar', 'T1', 'revisor']);
  achado(1);
  feito(amb, ['veredito', 'T1', 'REPROVADO', '1', '1', '0']);
  feito(amb, ['iniciar', 'T1', 'correcao']);
  amb.commitNaWt('T1', 'src/t1.txt', 'b\n');
  feito(amb, ['concluir', 'T1']);
  feito(amb, ['iniciar', 'T1', 'revisor']);
  achado(2);
  feito(amb, ['veredito', 'T1', 'REPROVADO', '2', '1', '0']);
}

/** Um caso por chave do `uso`. `ok()` monta o estado pelo CLI real e devolve `{ amb, args, cwd?, extra?, conferir?(r) }`; o que roda é sempre a cópia do disco. */
const CASOS = {
  abrir: () => { const amb = ambiente(); return { amb, args: ['abrir', 'T1'] }; },
  fechar: () => { const amb = ambiente(); feito(amb, ['abrir', 'T1']); return { amb, args: ['fechar', 'T1'] }; },
  integrar: () => { const amb = ambiente(); amb.aprovar('T1'); return { amb, args: ['integrar', 'T1'] }; },
  iniciar: () => { const amb = ambiente(); feito(amb, ['abrir', 'T1']); return { amb, args: ['iniciar', 'T1', 'implementador'] }; },
  concluir: () => { const amb = ambiente(); emVoo(amb); amb.commitNaWt('T1', 'src/t1.txt'); return { amb, args: ['concluir', 'T1'] }; },
  reabrir: () => { const amb = ambiente(); emVoo(amb); return { amb, args: ['reabrir', 'T1'] }; },
  adiar: () => { const amb = ambReq(); comJulga(amb); return { amb, args: ['adiar', 'T3', '--motivo', 'fica para depois', '--origem', 'sombra', '--fonte', 'decisao.sombra 1'] }; },
  cortar: () => { const amb = ambReq(); comJulga(amb); return { amb, args: ['cortar', 'T3', '--motivo', 'fora do alvo', '--origem', 'sombra', '--fonte', 'decisao.sombra 1'] }; },
  liberar: () => {
    const amb = ambReq();
    comOrigin(amb, { sombra: { libera_teto: true } });
    aoTeto(amb);
    const p = rodar('sombra.mjs', ['perguntar', '--task', 'T1', '--libera-teto'], amb.dir, amb.env);
    assert.equal(p.rc, 0, p.out);
    const resposta = arquivoJson(amb, 'libera.json', { resposta: 'libera mais um ciclo', texto: 'a spec sustenta mais uma rodada', pergunta_enviesada: false, libera: true, fontes: ['docs/spec.md:3'] });
    const g2 = rodar('sombra.mjs', ['registrar', p.j.hash, resposta], amb.dir, amb.env);
    assert.equal(g2.rc, 0, g2.out);
    return { amb, args: ['liberar', 'T1', '--origem', 'sombra', '--hash', p.j.hash] };
  },
  bloqueio: () => { const amb = ambiente(); emVoo(amb); return { amb, args: ['bloqueio', 'T1', '--negacao', 'a regra de segurança barrou o comando'] }; },
  veredito: () => {
    const amb = ambiente();
    emVoo(amb);
    amb.commitNaWt('T1', 'src/t1.txt');
    feito(amb, ['concluir', 'T1']);
    feito(amb, ['iniciar', 'T1', 'revisor']);
    return { amb, args: ['veredito', 'T1', 'APROVADO', '1', '0', '0'] };
  },
  parar: () => ({ amb: ambiente(), args: ['parar', 'smoke'] }),
  ci: () => ({ amb: ambiente(), args: ['ci', 'verde'] }),
  desvio: () => ({ amb: ambReq(), args: ['desvio', 'T1', '--req', 'REQ-A-1', '--evidencia', 'a API não pagina', '--arquivos', 'src/t1.txt', '--causa', 'tecnica'] }),
  descoberta: () => ({ amb: ambiente(), args: ['descoberta', '--evidencia', 'tabela sem índice', '--causa', 'tecnica'] }),
  'emenda propor': () => { const amb = ambReq(); return { amb, args: proporArgs(amb) }; },
  'emenda julgar': () => {
    const amb = ambReq();
    comJulga(amb);
    feito(amb, proporArgs(amb));
    return { amb, args: ['emenda', 'julgar', '1', 'aprovar'] };
  },
  'emenda aplicar': () => {
    const amb = ambReq();
    const texto0 = readFileSync(join(amb.dir, 'docs', 'spec.md'), 'utf8');
    assert.equal(aprovarSpec(amb.dir, 'S-dono').ok, true);
    feito(amb, proporArgs(amb));
    assert.equal(julgarEmendaDono(amb.dir, 1, 'aprovar', 'S-dono').ok, true);
    writeFileSync(join(amb.dir, 'docs', 'spec.md'), `${texto0}\nlinha da emenda 1\n`);
    return { amb, args: ['emenda', 'aplicar', '1'] };
  },
  aprendizado: () => ({ amb: ambiente(), args: ['aprendizado', 'E', 'M', '--regra', 'suspeita sem medida', '--entra-em', 'spec'] }),
  'aprendizado nada': () => {
    // a pendência aberta nasce de um `loop.parar` (ci_vermelho) no diário; o `semear` do helper a fecharia, então vai cru
    const amb = ambiente();
    for (const [tipo, dados] of [['ci.resultado', { verde: false }], ['loop.parar', { motivo: 'ci_vermelho' }]]) {
      const r = diario.append(amb.entregas, 'loop', { ts: new Date().toISOString(), autor: 't@t', sessao: 'loop', agente: 'orquestrador', tipo, dados });
      assert.equal(r.ok, true, `${tipo}: ${r.erro}`);
    }
    return { amb, args: ['aprendizado', 'nada', '--gatilho', 'loop:2', '--motivo', 'nada a aprender com a parada'] };
  },
  'vaga listar': () => ({ amb: ambiente(), args: ['vaga', 'listar'], extra: vagaEnv().extra }),
  'vaga registrar': () => { const e = vagaEnv(); return { amb: ambiente(), args: ['vaga', 'registrar', 'vaga-a', '--raiz', e.raiz], extra: e.extra }; },
  'sessao abrir': () => { const v = montarVaga(); v.registrarDireto(); return { amb: v.amb, args: ABRIR, env: v.env(), pai: v.pai(), v }; },
  'sessao mostrar': async () => {
    const v = montarVaga();
    v.registrarDireto();
    const pai = v.pai();
    okDe(await v.loop(pai, ABRIR), 'abrir');
    return { amb: v.amb, args: ['sessao', 'mostrar', 'vaga-a'], env: v.env({ TERM_PROGRAM: 'Apple_Terminal' }), pai, v };
  },
  'sessao fechar': async () => {
    const v = montarVaga();
    v.registrarDireto();
    const pai = v.pai();
    okDe(await v.loop(pai, ABRIR), 'abrir');
    return { amb: v.amb, args: ['sessao', 'fechar', 'vaga-a'], env: v.env(), pai, v };
  },
  'sessao recuperar': () => { const v = montarVaga(); v.registrarDireto(); v.reservar({ prazoEm: -1000 }); return { amb: v.amb, args: ['sessao', 'recuperar', 'vaga-a'], env: v.env(), pai: v.pai(), v }; },
  'sessao assumir': () => {
    const v = montarVaga();
    v.registrarDireto();
    v.reservar({ regente: { sessao: 'regente-morta', pid: spawnSync('true').pid, inicio: 'Mon Jan  1 00:00:00 2024', entrega: 'GM-10', repo: v.amb.dir, conta: v.conta } });
    return { amb: v.amb, args: ['sessao', 'assumir', 'vaga-a'], env: v.env(), pai: v.pai(), v };
  },
  'recurso limpar': () => {
    const estado = novoTmp('saida-estado-');
    const amb = ambiente({ config: { gates: { suites: ["echo '# pass 1'"], restaurar: [{ arquivo: 'src/*', recurso: 'banco', comando: 'true', conferir: 'true' }] }, loop: { slots: 2 } } });
    const pasta = join(estado, 'sujo');
    mkdirSync(pasta, { recursive: true, mode: 0o700 });
    const projeto = projetoDe(amb.dir).projeto;
    const marca = { projeto, recurso: 'banco', comando: 'true', conferir: 'true', arquivo: 'src/a.txt', raiz: amb.dir, sha256: createHash('sha256').update('ORIG\n').digest('hex'), pid: spawnSync('true').pid, inicio: 'Mon Jan  1 00:00:00 2024', em: 1 };
    assert.equal(V.criarExclusivo(join(pasta, `${projeto}.banco.json`), marca), true);
    return { amb, args: ['recurso', 'limpar', 'banco'], extra: { GABARITO_ESTADO_DIR: estado } };
  },
  assumir: async () => {
    const v = montarVaga({ plano: planoDe([{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }, { id: 'T2', deps: ['T1'], arquivos: ['src/t2.txt'] }]) });
    // a task em voo é de OUTRA sessão, cujo processo já morreu: a prova de que a dona não existe mais
    v.amb.semear([['task.iniciada', { task: 'T1', papel: 'implementador', dono: { sessao: 'SA', pid: spawnSync('true').pid, inicio: 'Mon Jan  1 00:00:00 2024', config: createHash('sha256').update(realpathSync(v.conta)).digest('hex').slice(0, 12) } }]]);
    return { amb: v.amb, args: ['assumir', 'T1'], env: v.env({ CLAUDE_CODE_SESSION_ID: 'SB' }), pai: v.pai('claude-b'), v };
  },
  aprendizados: () => ({ amb: ambiente(), args: ['aprendizados'] }),
  pousar: () => {
    const amb = ambiente();
    const dona = { sessao: 'S1', pid: null, inicio: null, config: 'a'.repeat(12) };
    amb.semear([['task.iniciada', { task: 'T1', papel: 'implementador', dono: dona }], ['task.concluida', { task: 'T1', sha: 'b'.repeat(40) }]]);
    return { amb, args: ['pousar'] };
  },
  registro: () => { const amb = ambiente({ gitignore: false }); feito(amb, ['ci', 'verde']); return { amb, args: ['registro'] }; },
  decidido: () => ({ amb: ambiente(), args: ['decidido', '--texto', 'decidi seguir pela opção A'] }),
  anotar: () => ({ amb: ambiente(), args: ['anotar', '--tipo', 'ideia', '--texto', 'uma ideia'] }),
  proxima: () => ({ amb: ambiente(), args: ['proxima'] }),
  'fila listar': () => ({ amb: ambiente(), args: ['fila', 'listar'] }),
  'fila resolver': () => {
    const amb = ambiente();
    amb.semear([['operacao.falhou', { comando: 'integrar T1', task: 'T1', motivo: 'merge_falhou: x' }]]);
    return { amb, args: ['fila', 'resolver', 'loop:1', '--resultado', 'merge refeito à mão'] };
  },
  'refs preparar': () => { const amb = ambiente(); comOrigin(amb, {}); return { amb, args: ['refs', 'preparar'] }; },
  mutar: () => {
    const amb = ambiente({ plano: PLANO_MUT });
    emVoo(amb);
    amb.commitNaWt('T1', 'src/t1.txt', 'ORIG\n');
    amb.commitNaWt('T1', 'src/t1-mut.json', `${JSON.stringify([MUT], null, 2)}\n`);
    feito(amb, ['concluir', 'T1']);
    return { amb, args: ['mutar', 'T1', 'm1'] };
  },
  mutacoes: () => {
    const amb = ambiente({ plano: PLANO_MUT });
    emVoo(amb);
    return { amb, args: ['mutacoes', 'T1', '--de', arquivoJson(amb, 'mut.json', [MUT])], cwd: amb.wt('T1') };
  },
  esperar: () => ({ amb: ambiente(), args: ['esperar', '--motivo', 'recurso', '--ref', 'recurso-x', '--ate', emUmaHora()] }),
  recibo: () => {
    const amb = ambiente();
    const arq = arquivoJson(amb, 'recibo.json', { resultado: 'APROVADO', sha: 'a'.repeat(40), bloqueia: [], proxima: 'integrar T1', relatorio: '.tmp-gabarito/relatorio-revisor-r1.md', faltou: [] });
    return { amb, args: ['recibo', '--de', arq], recibo: true };
  },
  // GM-28 T1: os 2 comandos da 2.9.0, com os argumentos do contrato da spec (REQ-REG-7: o sha é o HEAD da branch da entrega, o relatório um caminho relativo; REQ-MET-1: sem argumento).
  // `modulo` diz de quem é o corpo: com o módulo ainda vazio o caso espera `nao_implementado` (rc 1, 5 campos); preenchido pela T9 ou pela T10, espera o sucesso, sem esta função mudar.
  'veredito-entrega': () => {
    const amb = ambiente();
    const sha = execFileSync('git', ['-C', amb.dir, 'rev-parse', 'HEAD'], { encoding: 'utf8', env: amb.env }).trim();
    mkdirSync(join(amb.dir, '.tmp-gabarito'), { recursive: true });
    writeFileSync(join(amb.dir, '.tmp-gabarito', 'relatorio-revisor-r1.md'), '# review da entrega\n');
    return { amb, args: ['veredito-entrega', 'APROVADO', '--sha', sha, '--rodada', '1', '--blocker', '0', '--major', '0', '--relatorio', '.tmp-gabarito/relatorio-revisor-r1.md'], modulo: loopVeredito.vereditoEntrega };
  },
  metricas: () => ({ amb: ambiente(), args: ['metricas'], modulo: loopMetricas.metricas }),
};

/** O módulo ainda responde `nao_implementado` (T9 e T10 o preenchem)? Chama o corpo com `deps` que lança em qualquer chave além de `Falha`: o vazio recusa sem tocar nelas; o preenchido lança outra coisa. */
async function moduloVazio(corpo) {
  const deps = new Proxy({ Falha }, { get(alvo, k) { if (k === 'Falha') return alvo.Falha; throw new Error(`leu deps.${String(k)}`); } });
  try { await corpo(deps, [], {}); return false; } catch (e) { return e instanceof Falha && e.message.includes('ainda não implementado'); }
}

describe('loop.mjs: um caso por comando do `uso`, no sucesso e na recusa, com os 5 campos (r1 MAJOR-2)', () => {
  const chaves = (() => {
    const amb = ambiente();
    const r = rodar('loop.mjs', ['voar'], amb.dir, amb.env);
    assert.equal(r.j.erro, 'uso');
    return chavesDoUso(r.j.mensagem);
  })();

  test('uso-leitura-com-hifen: o comando com hífen e o subcomando viram chave, sem engolir a flag nem o argumento em maiúsculas', () => {
    assert.deepEqual(chavesDoUso('uso: loop.mjs aa-bb APROVADO|REPROVADO --sha <sha> | cc [--entrega <ID>] [--json] | dd ee-ff --x | gg-hh|ii-jj --y'), ['aa-bb', 'cc', 'dd ee-ff', 'gg-hh', 'ii-jj']);
  });

  test('uso-sem-caso: todo comando e subcomando do `uso` do CLI tem caso aqui, e todo caso daqui está no `uso`', () => {
    assert.ok(chaves.length >= 40, `o uso rendeu só ${chaves.length} chaves: ${chaves.join(', ')}`);
    assert.deepEqual(chaves.filter((k) => !Object.hasOwn(CASOS, k)), [], 'comando do uso sem caso');
    assert.deepEqual(Object.keys(CASOS).filter((k) => !chaves.includes(k)), [], 'caso de comando que o uso não promete');
    // e cada comando do ESPEC aparece no uso
    const primeiras = new Set(chaves.map((k) => k.split(' ')[0]));
    assert.deepEqual(Object.keys(ESPEC_DO_CLI).filter((k) => !primeiras.has(k)), [], 'comando do ESPEC fora do uso');
  });

  test('recibo-lido-vale (r1 MAJOR-1): `recibo --de` devolve o resultado, o sha, o bloqueia (lista de linhas), a proxima e o relatorio DO RECIBO LIDO, com e sem --mensagem; nenhum campo de antes some', () => {
    const amb = ambiente();
    const lido = {
      resultado: 'REPROVADO', sha: 'a'.repeat(40),
      bloqueia: [{ nivel: 'MAJOR', texto: 'achado um', arquivo: 'x.mjs:1' }, { nivel: 'BLOCKER', texto: 'achado dois', arquivo: 'y.mjs:2' }],
      proxima: 'corrigir os 2 achados', relatorio: '.tmp-gabarito/relatorio-revisor-r1.md', faltou: ['o mapa de mutações'],
    };
    const arq = arquivoJson(amb, 'recibo-reprovado.json', lido);
    for (const extra of [[], ['--mensagem']]) {
      const r = L(amb, ['recibo', '--de', arq, ...extra]);
      const rotulo = `recibo ${extra.join(' ')}`;
      assert.equal(r.rc, 0, r.out);
      assert.equal(r.j.ok, true, rotulo);
      conferirForma(r.j, rotulo);
      assert.equal(r.j.resultado, 'REPROVADO', `${rotulo}: o resultado é o do recibo lido, não 'ok'`);
      assert.equal(r.j.sha, 'a'.repeat(40), `${rotulo}: o sha é o do recibo lido, não null`);
      assert.deepEqual(r.j.bloqueia, ['MAJOR achado um (x.mjs:1)', 'BLOCKER achado dois (y.mjs:2)'], `${rotulo}: uma linha por achado`);
      assert.equal(r.j.proxima, 'corrigir os 2 achados', rotulo);
      assert.equal(r.j.relatorio, '.tmp-gabarito/relatorio-revisor-r1.md', `${rotulo}: o relatório é o do recibo lido, não null`);
      // nenhum campo de antes some: o número de achados (que se chamava `bloqueia`) passa a `bloqueia_total`
      assert.equal(r.j.bloqueia_total, 2, rotulo);
      assert.equal(typeof r.j.caracteres, 'number', rotulo);
      assert.equal(typeof (extra.length === 0 ? r.j.texto : r.j.mensagem), 'string', rotulo);
    }
    // o recibo que nada bloqueia: bloqueia é lista vazia (não 0) e o total de antes é 0
    const limpo = arquivoJson(amb, 'recibo-limpo.json', { resultado: 'ok', sha: 'b'.repeat(40), bloqueia: [], proxima: 'concluir T1', relatorio: '.tmp-gabarito/relatorio-implementador-r1.md', faltou: [] });
    const l = L(amb, ['recibo', '--de', limpo]);
    assert.equal(l.rc, 0, l.out);
    conferirForma(l.j, 'recibo limpo');
    assert.deepEqual([l.j.resultado, l.j.sha, l.j.bloqueia, l.j.bloqueia_total], ['ok', 'b'.repeat(40), [], 0]);
    // o sha que não é de 40 hex nem de 64 é recusado pelo recibo (a forma de antes) e a recusa traz os 5 campos
    const torto = arquivoJson(amb, 'recibo-torto.json', { resultado: 'ok', sha: 'curto', bloqueia: [], proxima: 'x', relatorio: 'y', faltou: [] });
    recusa(L(amb, ['recibo', '--de', torto]), 'recibo_invalido', 'recibo torto', 1);
  });

  for (const chave of Object.keys(CASOS)) {
    test(`comando-${chave.replace(' ', '-')}: sucesso e recusa trazem os 5 campos`, async () => {
      const { amb, args, cwd, extra, recibo, pai, env, v, modulo } = await CASOS[chave]();
      // a cópia do disco roda como filho de um `claude-*` quando o comando precisa de dona (pai); senão, direto
      const r = pai !== undefined ? await pai.rodar(join(COPIA, 'scripts', 'loop.mjs'), args, env, cwd ?? amb.dir) : L(amb, args, { cwd, extra });
      v?.recolher();
      if (recibo === true) {
        assert.equal(r.rc, 0, r.out);
        conferirForma(r.j, chave);
      } else if (modulo !== undefined && await moduloVazio(modulo)) {
        // GM-28 T1: o módulo ainda é o esqueleto: a recusa dele é o caso, com os 5 campos
        recusa(r, 'nao_implementado', `${chave} (módulo vazio)`, 1);
      } else {
        sucesso(r, chave);
      }
      // a recusa barata: argumento que o CLI não conhece é uso (rc 2), com os 5 campos e a causa em UMA linha
      const vazio = { amb: ambiente(), args };
      recusa(L(vazio.amb, [...args.slice(0, chave.split(' ').length), '--nao-existe']), 'uso', `${chave} recusado`, 2);
    });
  }
});
