/**
 * GM-33 T37 (REQ-CTX-1): a saída dos três CLIs (`loop.mjs`, `sombra.mjs` e o script de entrega) tem forma fixa: o recibo
 * `{resultado, sha, bloqueia, proxima, relatorio}` junto dos campos de sempre. Tudo pelo CLI real, numa CÓPIA de `scripts/` com `lib/` e `dist/` ligados
 * (padrão de `loop-dono.test.mjs`), e o diário relido: o recibo diz o que o diário tem (o `sha` do evento, o que não gravou), nunca um `gravar` falso.
 * O que o teste NÃO prova: o `liberar` (não muda) e o texto de cada `proxima`, que só precisa ser uma linha que diga o que fazer.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, symlinkSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { AQUI, ambiente, novoTmp, semEfeito } from './_loop-cli-helpers.mjs';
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
