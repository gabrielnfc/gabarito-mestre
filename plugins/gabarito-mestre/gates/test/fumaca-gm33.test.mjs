/**
 * Fumaça sem LLM da 2.8.2 (GM-33 T32, REQ-CTX-1, REQ-MIU-1, REQ-ESP-1): três caminhos do que a 2.8.2 entrega, pelos SCRIPTS REAIS (`loop.mjs`, `stop-loop.mjs`, `painel.mjs`, `cartao-sessao.mjs`, `responder.mjs`),
 * num repositório descartável e sem nenhuma sessão do `claude`. Só um passo grava evento à mão (o `fato.medido` da branch, no caso da sessão auxiliar, por `append`, para o painel ter o que ler): todo o resto sai de um comando ou de um hook. O que se afirma vem da spec (REQ-*), não da saída.
 *
 *   fumaca-gm33-espera           `esperar` cobre a task em voo: o `proxima`, o Stop e o painel concordam, sem esperar o relógio
 *   fumaca-gm33-recibo           o relatório e o recibo do papel vão para a entrega no `concluir` e no `veredito`; `recibo --de` imprime o texto; o ausente vira aviso, nunca recusa
 *   fumaca-gm33-recibo-na-saida  todo comando do loop, no sucesso e na recusa, traz os 5 campos do recibo junto dos campos de sempre
 *   fumaca-gm33-sessao-auxiliar  a sessão com `GABARITO_SESSAO_AUXILIAR=1` não recebe nem aceita a pergunta (b); a sem a marca, sim
 * NÃO COBRE: o `claude` real (um `claude -p` SEM a variável segue como sessão comum: limite declarado), o relógio (REQ-REL-1, 2.8.3), o `/clear` real e o desktop. Entra em `npm test`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { append, dirEntrega, ler } from '../dist/diario.js';
import { ambiente, g, novoTmp, planoDe } from './_loop-cli-helpers.mjs';

const GATES = join(dirname(fileURLToPath(import.meta.url)), '..');
const script = (n) => join(GATES, 'scripts', n);
const json = (txt) => { try { return JSON.parse(String(txt).trim().split('\n').at(-1)); } catch { return null; } };
const CAMPOS_DO_RECIBO = ['resultado', 'sha', 'bloqueia', 'proxima', 'relatorio'];

// ═══ 1. espera ══════════════════════════════════════════════════════════════════════════════════════════════════════════════════════

function espera() {
  const amb = ambiente({ plano: planoDe([{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }]) });
  const proxima = () => amb.cli(['proxima', '--sessao', 'S1', '--vivos', '0']).j?.acao;
  const stop = () => {
    const r = spawnSync(process.execPath, [script('stop-loop.mjs')], { cwd: amb.dir, encoding: 'utf8', env: amb.env, input: JSON.stringify({ session_id: 'S1', cwd: amb.dir, background_tasks: [] }) });
    const j = json(r.stdout);
    return { decision: j?.decision, texto: `${j?.reason ?? ''}${j?.systemMessage ?? ''}` };
  };
  const painel = () => json(spawnSync(process.execPath, [script('painel.mjs'), 'estado', '--sessao', 'S1'], { cwd: amb.dir, encoding: 'utf8', env: amb.env }).stdout)?.estado?.esperas ?? [];
  const o = {};
  o.abrir = amb.cli(['abrir', 'T1']).rc;
  o.iniciar = amb.cli(['iniciar', 'T1', 'implementador']).rc;
  o.antes = { acao: proxima(), stop: stop(), esperas: painel() };
  const ate = new Date(Date.now() + 3600_000).toISOString();
  const declarou = amb.cli(['esperar', '--motivo', 'coordenacao', '--ref', 'T9', '--ate', ate, '--task', 'T1']);
  o.declarou = { rc: declarou.rc, evento: declarou.j?.evento?.tipo };
  o.durante = { acao: proxima(), stop: stop(), esperas: painel() };
  const encerrou = amb.cli(['esperar', '--encerrar', 'coordenacao', '--task', 'T1']);
  o.encerrou = { rc: encerrou.rc };
  o.depois = { acao: proxima(), stop: stop(), esperas: painel() };
  o.tipos = amb.eventos().map((e) => e.tipo);
  return o;
}

test('fumaca-gm33-espera: `esperar --task T1` cobre a task em voo: o `proxima` espera, o Stop cala e o painel mostra a espera; `esperar --encerrar` a tira e a task volta a ser retomada', () => {
  const e = espera();
  assert.deepEqual([e.abrir, e.iniciar], [0, 0]);
  assert.deepEqual(e.antes.acao, { tipo: 'retomar', task: 'T1' }, 'sem espera a task sem agente é retomada');
  assert.match(e.antes.stop.texto, /T1/);
  assert.deepEqual(e.antes.esperas, []);
  assert.deepEqual(e.declarou, { rc: 0, evento: 'espera.declarada' });
  assert.deepEqual(e.durante.acao, { tipo: 'esperar', motivo: 'espera_declarada' });
  assert.equal(e.durante.stop.decision, undefined);
  assert.equal(e.durante.stop.texto, '', 'o Stop não diz nada com a task coberta');
  assert.deepEqual(e.durante.esperas.map(({ motivo, ref, task }) => ({ motivo, ref, task })), [{ motivo: 'coordenacao', ref: 'T9', task: 'T1' }]);
  assert.equal(e.encerrou.rc, 0);
  assert.deepEqual(e.depois.acao, { tipo: 'retomar', task: 'T1' }, 'encerrada, a task volta a ser retomada');
  assert.match(e.depois.stop.texto, /T1/);
  assert.deepEqual(e.depois.esperas, []);
  assert.deepEqual(e.tipos, ['task.iniciada', 'espera.declarada', 'espera.encerrada']);
});

// ═══ 2. recibo ══════════════════════════════════════════════════════════════════════════════════════════════════════════════════════

const reciboDe = (sha, extra = {}) => ({ resultado: 'concluida', sha, bloqueia: [], proxima: 'iniciar T1 revisor', relatorio: '.tmp-gabarito/relatorio-implementador-r1.md', faltou: [], ...extra });
const gravaNaWt = (amb, t, nome, conteudo) => {
  const pasta = join(amb.wt(t), '.tmp-gabarito');
  mkdirSync(pasta, { recursive: true });
  writeFileSync(join(pasta, nome), typeof conteudo === 'string' ? conteudo : `${JSON.stringify(conteudo)}\n`);
  return join(pasta, nome);
};
const entregaDe = (amb) => join(amb.entregas, 'relatorios');

function recibo() {
  const amb = ambiente({ plano: planoDe([{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }, { id: 'T2', deps: [], arquivos: ['src/t2.txt'] }]) });
  const ok = (a) => { const r = amb.cli(a); assert.equal(r.rc, 0, `${a.join(' ')}: ${r.out}${r.err}`); return r; };
  const o = {};
  // T1: o implementador grava o relatório e o recibo, valida com `recibo --de`; o `concluir` os copia para a entrega
  ok(['abrir', 'T1']);
  ok(['iniciar', 'T1', 'implementador']);
  amb.commitNaWt('T1', 'src/t1.txt');
  const sha = g(amb.wt('T1'), 'rev-parse', 'HEAD').trim();
  gravaNaWt(amb, 'T1', 'relatorio-implementador-r1.md', '# T1\nfeito\n');
  const arquivoRecibo = gravaNaWt(amb, 'T1', 'recibo-implementador-r1.json', reciboDe(sha));
  const lido = amb.cli(['recibo', '--de', arquivoRecibo]);
  o.reciboDe = { rc: lido.rc, texto: lido.j?.texto, bloqueia: lido.j?.bloqueia, eventosGravados: amb.eventos().filter((e) => e.tipo === 'recibo.gravado').length };
  const concluiu = ok(['concluir', 'T1']);
  o.concluir = { relatorio: concluiu.j.relatorio, aviso: concluiu.j.aviso ?? null, campos: CAMPOS_DO_RECIBO.map((k) => Object.hasOwn(concluiu.j, k)) };
  o.copias = existsSync(entregaDe(amb)) ? readdirSync(entregaDe(amb)).sort() : [];
  o.recibosGravados = amb.eventos().filter((e) => e.tipo === 'recibo.gravado').map((e) => ({ task: e.dados.task, papel: e.dados.papel, arquivo: e.dados.arquivo, resultado: e.dados.resultado, blocker: e.dados.blocker, major: e.dados.major }));
  // T1, revisor: recibo sem `sha` é acusado, e o veredito grava mesmo assim (o trabalho pronto não se perde)
  ok(['iniciar', 'T1', 'revisor']);
  gravaNaWt(amb, 'T1', 'relatorio-revisor-r1.md', '# revisão\naprovado\n');
  const { sha: _fora, ...semSha } = reciboDe(sha, { resultado: 'APROVADO', relatorio: '.tmp-gabarito/relatorio-revisor-r1.md' });
  gravaNaWt(amb, 'T1', 'recibo-revisor-r1.json', semSha);
  const veredito = amb.cli(['veredito', 'T1', 'APROVADO', '1', '0', '0']);
  o.veredito = { rc: veredito.rc, aviso: veredito.j?.aviso ?? [], gravou: amb.eventos().some((e) => e.tipo === 'review.veredito') };
  // T2: sem relatório nem recibo, o `concluir` avisa e conclui
  ok(['abrir', 'T2']);
  ok(['iniciar', 'T2', 'implementador']);
  amb.commitNaWt('T2', 'src/t2.txt');
  const semNada = amb.cli(['concluir', 'T2']);
  o.semNada = { rc: semNada.rc, aviso: semNada.j?.aviso ?? [], concluida: amb.eventos().some((e) => e.tipo === 'task.concluida' && e.dados.task === 'T2'), relatorio: semNada.j?.relatorio ?? null };
  // recibo inválido: `recibo --de` recusa e não grava nada
  const antes = amb.eventos().length;
  const ruim = amb.cli(['recibo', '--de', gravaNaWt(amb, 'T2', 'recibo-ruim.json', { resultado: 'x' })]);
  o.ruim = { rc: ruim.rc, erro: ruim.j?.erro, eventosNovos: amb.eventos().length - antes };
  return o;
}

test('fumaca-gm33-recibo: `recibo --de` imprime o texto sem gravar; o `concluir` copia relatório e recibo para a entrega e grava `recibo.gravado`; o recibo do revisor sem sha é acusado; sem arquivos o `concluir` avisa e conclui; o recibo inválido recusa', () => {
  const o = recibo();
  assert.equal(o.reciboDe.rc, 0);
  assert.match(o.reciboDe.texto, /^resultado: concluida\nsha: [0-9a-f]{40}\nproxima: iniciar T1 revisor\nrelatorio: \.tmp-gabarito\/relatorio-implementador-r1\.md$/);
  assert.deepEqual(o.reciboDe.bloqueia, []);
  assert.equal(o.reciboDe.eventosGravados, 0, '`recibo --de` só lê: nada vai ao diário');
  assert.equal(o.concluir.relatorio, 'relatorios/T1-implementador-r1.md');
  assert.equal(o.concluir.aviso, null);
  assert.deepEqual(o.concluir.campos, [true, true, true, true, true], 'a saída do `concluir` leva os 5 campos do recibo');
  assert.deepEqual(o.copias.filter((n) => n.startsWith('T1-implementador-')), ['T1-implementador-r1.json', 'T1-implementador-r1.md']);
  assert.deepEqual(o.recibosGravados.filter((r) => r.papel === 'implementador'), [{ task: 'T1', papel: 'implementador', arquivo: 'relatorios/T1-implementador-r1.md', resultado: 'concluida', blocker: 0, major: 0 }]);
  assert.equal(o.veredito.rc, 0);
  assert.equal(o.veredito.gravou, true, 'o veredito grava mesmo com o aviso');
  assert.ok(o.veredito.aviso.some((a) => /recibo do revisor sem sha/.test(a)), `aviso do sha: ${JSON.stringify(o.veredito.aviso)}`);
  assert.equal(o.semNada.rc, 0);
  assert.equal(o.semNada.concluida, true, 'sem relatório a task conclui');
  assert.equal(o.semNada.relatorio, null);
  assert.ok(o.semNada.aviso.some((a) => /relatório ausente/.test(a)) && o.semNada.aviso.some((a) => /recibo ausente/.test(a)), `avisos: ${JSON.stringify(o.semNada.aviso)}`);
  assert.deepEqual([o.ruim.rc, o.ruim.erro, o.ruim.eventosNovos], [1, 'recibo_invalido', 0]);
});

// ═══ 3. o recibo na saída de todo comando ═════════════════════════════════════════════════════════════════════════════════════════

test('fumaca-gm33-recibo-na-saida: o `abrir` e a recusa do `abrir` de task que não existe trazem `{resultado, sha, bloqueia, proxima, relatorio}` junto dos campos de sempre; a recusa diz o motivo em `bloqueia` e o que fazer em `proxima`', () => {
  const amb = ambiente({ plano: planoDe([{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }]) });
  const sucesso = amb.cli(['abrir', 'T1']);
  assert.equal(sucesso.rc, 0);
  for (const k of CAMPOS_DO_RECIBO) assert.ok(Object.hasOwn(sucesso.j, k), `sucesso sem ${k}`);
  assert.deepEqual([sucesso.j.resultado, sucesso.j.bloqueia, sucesso.j.proxima], ['ok', [], 'iniciar T1 implementador']);
  assert.equal(sucesso.j.ok, true, 'os campos de sempre ficam');
  assert.equal(sucesso.j.task, 'T1');
  const recusa = amb.cli(['abrir', 'T99']);
  assert.notEqual(recusa.rc, 0);
  for (const k of CAMPOS_DO_RECIBO) assert.ok(Object.hasOwn(recusa.j, k), `recusa sem ${k}`);
  assert.match(recusa.j.resultado, /^recusado: /);
  assert.equal(recusa.j.ok, false);
  assert.equal(recusa.j.bloqueia.length, 1);
  assert.ok(typeof recusa.j.erro === 'string' && recusa.j.bloqueia[0].startsWith(`${recusa.j.erro}: `), 'a linha de `bloqueia` começa pelo erro de sempre');
  assert.match(recusa.j.proxima, /resolva|repita/);
});

// ═══ 4. sessão auxiliar ═════════════════════════════════════════════════════════════════════════════════════════════════════════

const CONFIG_ONBOARDED = JSON.stringify({
  fluxo: { ferramenta: 'arquivos', resolvidoEm: '2026-09-20', idPadrao: '^[A-Z]+-\\d+$', ledgerDir: 'docs/ledgers', envelhecimentoDias: 3, iniciativa: { id: 'INI-1' } },
  versionamento: { resolvidoEm: '2026-09-20' },
  orquestracao: { modelo: { politica: 'mais-potente', alias: 'fable', resolvidoEm: '2026-09-01', validadeDias: 90 }, paralelismo: { simultaneos: 2, teto: 4 } },
});

/** Repo em `main` com a config onboarded; a sessão `conv` abre pelo cartão REAL (com ou sem a marca) e ganha uma âncora de pergunta (b): o `fato.medido` da branch no diário do `_sem-id`. */
function sessaoComAncora(marca) {
  const dir = novoTmp('gm33-t32-aux-');
  g(dir, 'init', '-q', '-b', 'main');
  g(dir, 'config', 'user.email', 't@t');
  g(dir, 'config', 'user.name', 't');
  g(dir, 'config', 'commit.gpgsign', 'false');
  writeFileSync(join(dir, 'harness.config.json'), CONFIG_ONBOARDED);
  g(dir, 'add', '-A');
  g(dir, 'commit', '-q', '-m', 'chore: base');
  const pluginFalso = novoTmp('gm33-t32-plugin-');
  mkdirSync(join(pluginFalso, '.claude-plugin'), { recursive: true });
  writeFileSync(join(pluginFalso, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'gabarito-mestre', version: '1.1.0' }));
  const env = { ...process.env, GABARITO_INSTALLED_PLUGINS: '/nao/existe.json', GABARITO_SESSAO_AUXILIAR: marca };
  delete env.CLAUDE_PROJECT_DIR;
  if (marca === undefined) delete env.GABARITO_SESSAO_AUXILIAR;
  const cartao = spawnSync(process.execPath, [script('cartao-sessao.mjs'), '--hook', '--root', dir, '--plugin-root', pluginFalso, '--agora', '2026-09-24T12:00:00Z'], { cwd: dir, input: JSON.stringify({ session_id: 'conv', source: 'startup' }), encoding: 'utf8', env, timeout: 20000 });
  assert.equal(cartao.status, 0, cartao.stderr);
  const pasta = dirEntrega(dir, null);
  const r = append(pasta, 'conv', { ts: '2026-09-24T12:01:00.000Z', autor: 'a@b.dev', sessao: 'conv', agente: 'orquestrador', tipo: 'fato.medido', dados: { chave: 'branch', fonte: 'git', valor: { nome: 'main' } } });
  assert.ok(r.ok, JSON.stringify(r));
  const eventos = ler(pasta);
  const id = `conv:${eventos.filter((e) => e.sessao === 'conv' && e.tipo === 'fato.medido').at(-1).seq}`;
  const painel = spawnSync(process.execPath, [script('painel.mjs'), 'estado', '--agentes'], { cwd: dir, input: JSON.stringify({ session_id: 'conv', sessao: {}, agentes: [] }), encoding: 'utf8', timeout: 20000 });
  assert.equal(json(painel.stdout)?.ok, true, painel.stdout + painel.stderr);
  const stdin = { session_id: 'conv', cwd: dir, hook_event_name: 'UserPromptExpansion', command_name: 'gabarito-mestre:responder', command_args: `${id} 1`, command_source: 'plugin' };
  const resposta = spawnSync(process.execPath, [script('responder.mjs')], { input: JSON.stringify(stdin), encoding: 'utf8', cwd: dir, timeout: 20000 });
  return {
    inicio: eventos.find((e) => e.tipo === 'sessao.inicio')?.dados,
    pergunta: json(painel.stdout).estado.pergunta,
    resposta: resposta.stdout.trim() === '' ? null : JSON.parse(resposta.stdout),
    respostas: ler(pasta).filter((e) => e.tipo === 'dono.resposta').length,
  };
}

test('fumaca-gm33-sessao-auxiliar: com `GABARITO_SESSAO_AUXILIAR=1` o cartão grava a marca, o painel não pergunta (b) e o `responder` recusa sem gravar; sem a marca (ou com outro valor) a pergunta (b) e a resposta valem como sempre', () => {
  const aux = sessaoComAncora('1');
  assert.deepEqual(aux.inicio, { origem: 'startup', auxiliar: true });
  assert.equal(aux.pergunta, null, 'painel: 0 perguntas na sessão auxiliar');
  assert.equal(aux.resposta?.decision, 'block', 'o responder recusa a pergunta que a auxiliar não recebe');
  assert.equal(aux.respostas, 0, 'nada gravado');
  for (const marca of [undefined, '0', 'true']) {
    const plena = sessaoComAncora(marca);
    assert.deepEqual(plena.inicio, { origem: 'startup' }, `valor ${JSON.stringify(marca)}: a linha é a de sempre`);
    assert.equal(plena.pergunta?.gatilho, 'b', `valor ${JSON.stringify(marca)}: o painel pergunta como sempre`);
    assert.match(String(plena.resposta?.systemMessage), /Resposta registrada/);
    assert.equal(plena.respostas, 1);
  }
});
