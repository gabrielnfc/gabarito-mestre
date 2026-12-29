// GM-31 T9 (REQ-FIL-1): o Stop cobra a fila do orquestrador uma vez. Tudo pelos scripts reais (`loop.mjs` e `stop-loop.mjs`, processos filhos) sobre o mesmo diário:
// o que o Stop diz é lido do `proxima` do mesmo estado, nunca montado à mão. Os casos do limite de contexto rodam os dois scripts, um por linha da tabela do plano.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { mkdtempSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { stopPodeBloquear, chaveDaAcao } from '../dist/stop.js';
import { comFila } from '../dist/fila.js';
import { saidaParaAcao } from '../scripts/stop-loop.mjs';
import { fecharPendenciasNoDiario } from './_adaptador-helpers.mjs';
import { APROVA_E, CAPACIDADE_PADRAO, CONFIG_PADRAO, IMPL_E, INTEGRA_E, REPROVA_E, SCRIPT as LOOP, ambiente, comOrigin, escreve, grava, gravarBase, gravarContexto, planoDe, relogioDe } from './_loop-cli-helpers.mjs';

const STOP = join(new URL('..', import.meta.url).pathname, 'scripts', 'stop-loop.mjs');
const M = 1_000_000;
const H = (c) => c.repeat(64);
const UM = planoDe([{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }]);
const DOIS = planoDe([{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }, { id: 'T2', deps: [], arquivos: ['src/t2.txt'] }]);
const TRES = planoDe([{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }, { id: 'T2', deps: [], arquivos: ['src/t2.txt'] }, { id: 'T3', deps: [], arquivos: ['src/t3.txt'] }]);
const SLOTS_4 = { config: { ...CONFIG_PADRAO, loop: { slots: 4 } }, capacidade: { ...CAPACIDADE_PADRAO, slots_max: 4 } };
const TECNICA = (task = 'T3', texto = 'qual biblioteca de datas?') => ['duvida.aberta', { texto, categoria: 'tecnica', opcoes: ['a', 'b'], task }];
const DO_DONO = (task, texto = 'qual a regra?') => ['duvida.aberta', { texto, categoria: 'regra_negocio', opcoes: ['sim', 'não'], task }];
const FALHA = (comando, task, motivo = 'falhou') => ['operacao.falhou', { comando, motivo, ...(task === undefined ? {} : { task }) }];

const ok = (amb, args) => {
  const r = amb.cli(args);
  assert.equal(r.rc, 0, `${args.join(' ')}: ${r.out}${r.err}`);
  return r;
};
const proxima = (amb, sessao = 'S1') => ok(amb, ['proxima', '--sessao', sessao, '--vivos', '0']).j;
/** O Stop REAL desta conversa, sobre o diário que o `proxima` acabou de ler. */
const stopDe = (amb, sessao = 'S1', script = STOP) => {
  const r = spawnSync(process.execPath, [script], { cwd: amb.dir, input: JSON.stringify({ session_id: sessao, cwd: amb.dir, background_tasks: [] }), encoding: 'utf8', env: { ...amb.env, CLAUDE_PROJECT_DIR: amb.dir } });
  let j = null;
  try { j = r.stdout.trim() === '' ? null : JSON.parse(r.stdout); } catch { /* fica null */ }
  assert.equal(r.status, 0, r.stderr);
  return { j, out: r.stdout, err: r.stderr };
};
const bloqueia = (s, re) => { assert.equal(s.j?.decision, 'block', `esperava block: ${s.out}`); if (re) assert.match(s.j.reason, re); };
const avisa = (s, re) => { assert.ok(s.j, `esperava aviso: ${s.out}`); assert.equal(s.j.decision, undefined, `aviso nunca é block: ${s.out}`); assert.match(s.j.systemMessage, re); };
const contador = (amb) => JSON.parse(readFileSync(join(amb.dir, '.harness', 'stop-contador.json'), 'utf8'));
const arquivoDaFila = (amb) => join(amb.dir, '.harness', 'contexto', 'fila.GM-10.json');
const lerFila = (amb) => JSON.parse(readFileSync(arquivoDaFila(amb), 'utf8'));

test('stop-resolver-uma-vez: o 1º block traz o comando de cada item; o 2º, igual e sem progresso, só avisa', () => {
  const amb = ambiente({ plano: TRES, ...SLOTS_4 });
  amb.semear([TECNICA('T3'), TECNICA('T3', 'outra dúvida?')]);
  const p = proxima(amb);
  assert.equal(p.acao.tipo, 'resolver', JSON.stringify(p.acao));
  const s1 = stopDe(amb);
  bloqueia(s1, /sombra\.mjs perguntar --duvida loop:1/);
  assert.match(s1.j.reason, /sombra\.mjs perguntar --duvida loop:2/, 'o comando de CADA item');
  assert.doesNotMatch(s1.j.reason, /parou|despache/i);
  const s2 = stopDe(amb);
  avisa(s2, /a ação já foi pedida/);
  assert.match(s2.j.systemMessage, /sombra\.mjs perguntar --duvida loop:1/);
});

test('stop-etapa-nova-bloqueia-de-novo: perguntar ⇒ registrar muda a chave da ação e o Stop pede de novo, com o comando da etapa nova', () => {
  const amb = ambiente({ plano: TRES, ...SLOTS_4 });
  amb.semear([TECNICA('T3')]);
  bloqueia(stopDe(amb), /sombra\.mjs perguntar --duvida loop:1/);
  const antes = contador(amb).acao;
  amb.semear([['fila.consultada', { item: 'loop:1', pergunta_hash: H('a') }]]);
  const s = stopDe(amb);
  bloqueia(s, /sombra\.mjs registrar [0-9a-f]{64}/);
  assert.notEqual(contador(amb).acao, antes, 'a chave da ação inclui a etapa do item');
  // a mesma etapa, sem progresso: aviso
  avisa(stopDe(amb), /a ação já foi pedida/);
});

test('fechar-item-e-progresso: fechar um item da fila (`fila resolver`) conta como progresso: o contador do Stop recomeça', () => {
  const amb = ambiente({ plano: TRES, ...SLOTS_4 });
  amb.semear([FALHA('abrir T3', 'T3', 'worktree_falhou: x'), FALHA('abrir T2', 'T2', 'worktree_falhou: y')]);
  bloqueia(stopDe(amb), /fila resolver loop:1/);
  avisa(stopDe(amb), /a ação já foi pedida/);
  const antes = contador(amb);
  assert.equal(antes.stops, 1);
  ok(amb, ['fila', 'resolver', 'loop:1', '--resultado', 'worktree refeita']);
  const s = stopDe(amb);
  bloqueia(s, /fila resolver loop:2/); // o item que sobrou
  const depois = contador(amb);
  assert.equal(depois.linhas, antes.linhas + 1, 'fila.resolvida entra na contagem de progresso (linhasDeProgresso, a do mod)');
  assert.equal(depois.stops, 0, 'progresso zera os Stops sem progresso');
});

test('stop-anda-o-turno: todo Stop com o loop de pé soma 1 ao turno do arquivo da fila, também quando só avisa; sem arquivo nada nasce; arquivo ilegível não derruba o hook', () => {
  const amb = ambiente({ plano: TRES, ...SLOTS_4 });
  amb.semear([TECNICA('T3')]);
  bloqueia(stopDe(amb), /perguntar/);
  assert.equal(existsSync(arquivoDaFila(amb)), false, 'sem item visto pelo proxima não há o que medir: o arquivo não nasce');
  proxima(amb); // o `proxima` anota o item que mostrou, no turno 0
  assert.deepEqual(lerFila(amb), { turno: 0, itens: { 'loop:1': 0 } });
  stopDe(amb); // (aviso: a mesma ação já foi pedida)
  assert.equal(lerFila(amb).turno, 1);
  const s = stopDe(amb);
  assert.equal(s.j?.decision, undefined, 'só avisa');
  assert.equal(lerFila(amb).turno, 2, 'também quando só avisa');
  // o item visto em turno anterior sem tratamento suspende as tasks novas no `proxima` seguinte (a prova de que o turno anda em produção)
  const p = proxima(amb);
  assert.equal(p.acao.junto?.itens?.some((i) => i.papel === 'implementador') ?? false, false, JSON.stringify(p.acao.junto));
  // ilegível: o Stop segue, o arquivo fica como está
  writeFileSync(arquivoDaFila(amb), '{lixo');
  const s2 = stopDe(amb);
  assert.ok(s2.j, s2.out);
  assert.equal(readFileSync(arquivoDaFila(amb), 'utf8'), '{lixo');
});

test('stop-duvida-com-task-nao-cala-o-resto: dúvida do dono que cita a T3 segura a T3, e o Stop segue pedindo as outras tasks', () => {
  const amb = ambiente({ plano: TRES, ...SLOTS_4 });
  amb.semear([DO_DONO('T3')]);
  const p = proxima(amb);
  assert.equal(p.acao.tipo, 'despachar');
  assert.equal(p.acao.itens.some((i) => i.task === 'T3'), false);
  const s = stopDe(amb);
  bloqueia(s, /despache/);
  assert.doesNotMatch(s.j.reason, /T3/);
});

test('stop-duvida-do-dono-sem-task-avisa: a dúvida sem task (a nota antiga) segue calando o que anda: aviso, nunca block', () => {
  const amb = ambiente({ plano: TRES, ...SLOTS_4 });
  amb.semear([['nota', { tipo: 'duvida', texto: 'qual a regra?', opcoes: ['sim', 'não'] }]]);
  assert.equal(proxima(amb).acao.tipo, 'despachar');
  avisa(stopDe(amb), /aguardando o dono \(dúvida aberta\)/);
});

test('stop-so-fila-do-dono-nao-bloqueia: só item do dono na fila ⇒ o Stop não cobra a fila (nem bloqueia por ela)', () => {
  const amb = ambiente({ plano: planoDe([{ id: 'T3', deps: [], arquivos: ['src/t3.txt'] }]) });
  amb.semear([DO_DONO('T3')]);
  const p = proxima(amb);
  assert.notEqual(p.acao.tipo, 'resolver', JSON.stringify(p.acao));
  const s = stopDe(amb);
  assert.notEqual(s.j?.decision, 'block', s.out);
  assert.doesNotMatch(s.out, /fila do orquestrador/);
});

test('stop-resolver-com-pouso-pendente-avisa: pouso pendente e item da fila ⇒ o proxima dá resolver, e o Stop avisa que a fila espera o /clear, sem block e sem contador', () => {
  const amb = ambiente({ plano: UM, config: { ...CONFIG_PADRAO, fluxo: { resolvidoEm: '2026-11-01T00:00:00Z' } } });
  amb.aprovar('T1');
  gravarContexto(amb, 'S1', { percent: 55 });
  ok(amb, ['decidido', '--nada', '--sessao', 'S1']);
  ok(amb, ['pousar', '--sessao', 'S1']);
  ok(amb, ['integrar', 'T1']);
  amb.semear([FALHA('sessao abrir x', undefined, 'sem resposta')]);
  const p = proxima(amb);
  assert.equal(p.acao.tipo, 'resolver', JSON.stringify(p.acao));
  const s = stopDe(amb);
  avisa(s, /pouso pendente; a fila do orquestrador e da Sombra fica para depois do \/clear/);
  assert.equal(existsSync(join(amb.dir, '.harness', 'stop-contador.json')), false, 'sob pouso pendente o Stop não conta sem progresso');
});

test('stop-fala-depois-do-parar-com-item-novo: depois de loop.parar o silêncio segue, salvo item do orquestrador ou da Sombra aberto depois dele', () => {
  const antes = ambiente({ plano: TRES, ...SLOTS_4 });
  antes.semear([TECNICA('T3'), ['loop.parar', { motivo: 'sem_progresso', stops: 3 }]]);
  const calado = stopDe(antes);
  assert.equal(calado.j?.decision, undefined, 'item aberto ANTES do parar: o silêncio de hoje');
  assert.doesNotMatch(calado.out, /perguntar|fila do orquestrador/);
  const doDono = ambiente({ plano: TRES, ...SLOTS_4 });
  doDono.semear([['loop.parar', { motivo: 'sem_progresso', stops: 3 }], DO_DONO('T3')]);
  const donoCalado = stopDe(doDono);
  assert.equal(donoCalado.j?.decision, undefined, 'item do DONO aberto depois do parar não faz o Stop falar da fila');
  assert.doesNotMatch(donoCalado.out, /fila do orquestrador/);
  const depois = ambiente({ plano: TRES, ...SLOTS_4 });
  depois.semear([['loop.parar', { motivo: 'sem_progresso', stops: 3 }], TECNICA('T3')]);
  bloqueia(stopDe(depois), /sombra\.mjs perguntar --duvida loop:2/);
});

test('stop-base-alta-pede-a-sombra: base alta repetida e item da Sombra ⇒ o Stop pede o item antes do aviso de parada, como o proxima (resolver com a parada em junto)', () => {
  const monta = (itens) => {
    const amb = ambiente({ plano: DOIS, ...SLOTS_4 });
    const rel = relogioDe();
    grava(amb, rel, ['S0', 'S1'].map((s) => [s, 'contexto.base_alta', { base: 140_000, limite: 150_000, janela: 200_000 }]));
    if (itens) amb.semear([TECNICA('T2')]);
    gravarContexto(amb, 'S1', { tokens: 140_000, janela: 200_000 });
    gravarBase(amb, 'S1', 140_000, 200_000);
    return amb;
  };
  const sem = monta(false);
  assert.deepEqual([proxima(sem).acao.tipo, proxima(sem).acao.motivo], ['parar', 'contexto_base_alto']);
  avisa(stopDe(sem), /parado por base alta/);
  const com = monta(true);
  const p = proxima(com);
  assert.deepEqual([p.acao.tipo, p.acao.junto?.tipo, p.acao.junto?.motivo], ['resolver', 'parar', 'contexto_base_alto'], JSON.stringify(p.acao));
  const s = stopDe(com);
  bloqueia(s, /sombra\.mjs perguntar --duvida/);
  assert.doesNotMatch(s.j.reason, /parado por base alta/);
});

// ---------------------------------------------------------------------------------------------------------------- no limite de contexto: o Stop dá a ação do proxima

/** O `proxima` e o Stop, sobre o mesmo diário, na mesma palavra. */
const doProxima = (a) => (a.tipo === 'pousar' ? (a.antes === 'decidido' ? 'decidido' : 'pouso') : a.tipo === 'parar' && a.motivo === 'contexto_base_alto' ? 'base_alta' : a.tipo);
const doStop = (s) => {
  const msg = s.j?.systemMessage ?? '';
  if (s.j?.decision === 'block') return /integre/.test(s.j.reason) ? 'integrar' : /fila do orquestrador/.test(s.j.reason) ? 'resolver' : /despache/.test(s.j.reason) ? 'despachar' : `block: ${s.j.reason}`;
  if (/decidido --texto/.test(msg)) return 'decidido';
  if (/parado por base alta/.test(msg)) return 'base_alta';
  if (/o agente da task .* morreu/.test(msg)) return 'retomar';
  if (/contexto no teto, aguardando o pouso do mod/.test(msg)) return 'pouso';
  return `outro: ${s.out}`;
};
const LINHAS = [
  ['suja com task em voo (o agente morreu)', UM, (a) => { ok(a, ['abrir', 'T1']); ok(a, ['iniciar', 'T1', 'implementador']); gravarContexto(a, 'S1', { tokens: 200_000, janela: M }); }, 'retomar'],
  ['suja com task aprovada e outra a fazer', DOIS, (a) => { a.aprovar('T1'); gravarContexto(a, 'S1', { tokens: 200_000, janela: M }); }, 'decidido'],
  ['base conhecida com veredito', DOIS, (a) => { a.aprovar('T1'); gravarContexto(a, 'S1', { tokens: 200_000, janela: M }); gravarBase(a, 'S1', 60_000, M); }, 'pouso'],
  ['teto com integrar pendente (a task única, aprovada)', UM, (a) => { a.aprovar('T1'); gravarContexto(a, 'S1', { tokens: 200_000, janela: M }); gravarBase(a, 'S1', 60_000, M); }, 'pouso'],
  ['abaixo do limite com task aprovada', DOIS, (a) => { a.aprovar('T1'); gravarContexto(a, 'S1', { tokens: 199_999, janela: M }); }, 'integrar'],
];
for (const [nome, plano, monta, esperado] of LINHAS) {
  test(`stop-igual-ao-proxima-no-limite: ${nome} ⇒ ${esperado}`, () => {
    const amb = ambiente({ plano, ...SLOTS_4 });
    monta(amb);
    const p = proxima(amb);
    assert.equal(doProxima(p.acao), esperado === 'retomar' ? 'retomar' : esperado, `o proxima: ${JSON.stringify(p.acao)}`);
    const s = stopDe(amb);
    assert.equal(doStop(s), esperado, `o Stop: ${s.out}`);
  });
}

test('stop-igual-ao-proxima-no-limite: com item da fila o pouso vence, nos dois scripts (a fila volta depois do /clear)', () => {
  const amb = ambiente({ plano: TRES, ...SLOTS_4 });
  amb.aprovar('T1');
  amb.semear([TECNICA('T3')]);
  gravarContexto(amb, 'S1', { tokens: 200_000, janela: M });
  gravarBase(amb, 'S1', 60_000, M);
  assert.equal(doProxima(proxima(amb).acao), 'pouso');
  assert.equal(doStop(stopDe(amb)), 'pouso');
});

test('stop-pouso-adiado-vence-a-fila: "agora não" ao pedido de /clear + item da fila ⇒ o proxima espera (pouso_adiado) e o Stop não cobra a fila', () => {
  const amb = ambiente({ plano: TRES, ...SLOTS_4, config: { ...CONFIG_PADRAO, loop: { slots: 4 }, fluxo: { resolvidoEm: '2026-11-01T00:00:00Z' } } });
  amb.aprovar('T1');
  gravarContexto(amb, 'S1', { percent: 55 });
  ok(amb, ['decidido', '--nada', '--sessao', 'S1']);
  ok(amb, ['pousar', '--sessao', 'S1']);
  const pouso = amb.eventos().filter((e) => e.tipo === 'sessao.pouso').pop();
  amb.semear([['dono.resposta', { pergunta: `${pouso.sessao}:${pouso.seq}`, rotulo: 'agora não (loop parado, contexto em 55 %)' }], TECNICA('T3')]);
  gravarContexto(amb, 'S1', { percent: 55 });
  const p = proxima(amb);
  assert.deepEqual(p.acao, { tipo: 'esperar', motivo: 'pouso_adiado' }, JSON.stringify(p.acao));
  const s = stopDe(amb);
  assert.notEqual(s.j?.decision, 'block', s.out);
  assert.doesNotMatch(s.out, /fila do orquestrador|aguardando o pouso|pouso pendente|contexto no teto/, 'o pouso adiado é espera do dono: o Stop diz o mesmo que o proxima (esperar), sem pedir nada');
});

test('stop-no-limite-o-revisor-em-junto-segue: no limite, o item da fila com o revisor em `junto` é pedido (o revisor fecha a fronteira que o pouso espera)', () => {
  const amb = ambiente({ plano: TRES, ...SLOTS_4 });
  amb.aprovar('T2'); // a fronteira (um veredito) que dá a base como medida
  ok(amb, ['abrir', 'T1']); ok(amb, ['iniciar', 'T1', 'implementador']);
  amb.commitNaWt('T1', 'src/t1.txt');
  ok(amb, ['concluir', 'T1']);
  amb.semear([TECNICA('T3')]);
  gravarContexto(amb, 'S1', { tokens: 200_000, janela: M });
  gravarBase(amb, 'S1', 60_000, M);
  const p = proxima(amb);
  assert.deepEqual([p.acao.tipo, p.acao.junto?.itens?.map((i) => i.papel)], ['resolver', ['revisor']], JSON.stringify(p.acao));
  bloqueia(stopDe(amb), /sombra\.mjs perguntar --duvida/);
});

test('stopPodeBloquear/chaveDaAcao com resolver: a chave leva o id e a etapa de cada item; o resolver vale como o despachar no pouso pendente, no limite e em dúvida aberta (no limite o resolver é pedido: não há pouso possível)', () => {
  const item = (id, etapa) => ({ id, etapa, tipo: 'duvida', tasks: ['T3'] });
  const R = (...itens) => ({ tipo: 'resolver', itens, junto: null });
  assert.notEqual(chaveDaAcao(R(item('s:1', 'perguntar'))), chaveDaAcao(R(item('s:1', 'registrar'))), 'mudou a etapa, é ação nova');
  assert.notEqual(chaveDaAcao(R(item('s:1', 'perguntar'))), chaveDaAcao(R(item('s:2', 'perguntar'))), 'outro item, ação nova');
  assert.equal(chaveDaAcao(R(item('s:1', 'perguntar'))), chaveDaAcao(R(item('s:1', 'perguntar'))));
  assert.deepEqual(stopPodeBloquear(R(item('s:1', 'perguntar')), {}), { tipo: 'block' });
  assert.deepEqual(stopPodeBloquear(R(item('s:1', 'perguntar')), { pendente: true }), { tipo: 'aviso', motivo: 'pouso_pendente' });
  // GM-31 T9 r1: o pouso vence a fila, então `resolver` no limite é a ação sem pouso possível: o item é pedido (o aviso `no_teto` é de quem espera o pouso)
  assert.deepEqual(stopPodeBloquear(R(item('s:1', 'perguntar')), { noTeto: true }), { tipo: 'block' });
  const comRevisor = { ...R(item('s:1', 'perguntar')), junto: { tipo: 'despachar', itens: [{ task: 'T1', papel: 'revisor' }] } };
  assert.deepEqual(stopPodeBloquear(comRevisor, { noTeto: true }), { tipo: 'block' });
  assert.deepEqual(stopPodeBloquear({ tipo: 'despachar', itens: [{ task: 'T1', papel: 'implementador' }] }, { noTeto: true }), { tipo: 'aviso', motivo: 'no_teto' }, 'o despacho no limite segue esperando o pouso');
  assert.deepEqual(stopPodeBloquear({ tipo: 'despachar', itens: [{ task: 'T1', papel: 'revisor' }] }, { noTeto: true }), { tipo: 'block' }, 'o revisor segue valendo no limite');
  assert.deepEqual(stopPodeBloquear(comRevisor, { pendente: true }), { tipo: 'aviso', motivo: 'pouso_pendente' });
  const mesma = chaveDaAcao(R(item('s:1', 'perguntar')));
  assert.deepEqual(stopPodeBloquear(R(item('s:1', 'perguntar')), { anterior: { acao: mesma } }), { tipo: 'aviso', motivo: 'ja_pedida' });
  assert.deepEqual(stopPodeBloquear(R(item('s:1', 'registrar')), { anterior: { acao: mesma } }), { tipo: 'block' });
  // a chave do despacho de sempre não muda de forma
  assert.equal(chaveDaAcao({ tipo: 'despachar', itens: [{ task: 'T1', papel: 'revisor' }] }), JSON.stringify(['despachar', [['T1', 'revisor']], null, null]));
});

test('stop-base-alta-no-limite-com-pouso-adiado: base >= limite e o pedido de /clear adiado ⇒ o proxima dá integrar (o adiado não esconde o que está pronto) e o Stop a mesma ação', () => {
  const amb = ambiente({ plano: DOIS, config: { ...CONFIG_PADRAO, fluxo: { resolvidoEm: '2026-11-01T00:00:00Z' } } });
  amb.aprovar('T1');
  grava(amb, () => new Date(Date.now() + 1000).toISOString(), ['S0', 'S1'].map((s) => [s, 'contexto.base_alta', { base: 170_000, limite: 150_000, janela: 200_000 }]));
  gravarContexto(amb, 'S1', { tokens: 170_000, janela: 200_000 });
  gravarBase(amb, 'S1', 170_000, 200_000);
  ok(amb, ['pousar', '--sessao', 'S1']);
  const pouso = amb.eventos().filter((e) => e.tipo === 'sessao.pouso').pop();
  const depois = Math.max(...amb.eventos().map((e) => Date.parse(e.ts))) + 1000;
  escreve(amb, 'dono', 'dono.resposta', { pergunta: `${pouso.sessao}:${pouso.seq}`, rotulo: 'agora não (loop parado, contexto em 85 %)' }, new Date(depois).toISOString());
  gravarContexto(amb, 'S1', { tokens: 170_000, janela: 200_000 });
  const p = proxima(amb);
  assert.equal(p.acao.tipo, 'integrar', JSON.stringify(p.acao));
  bloqueia(stopDe(amb), /integre T1/);
});

// ---------------------------------------------------------------------------------------------------------------- GM-31 T9 r1: a correção da rodada 1

/** Pelo CLI real: T1 reprovada 2 vezes ⇒ `no_teto`. */
function aoTeto(amb, t = 'T1') {
  const achado = (n) => { mkdirSync(join(amb.wt(t), '.tmp-gabarito'), { recursive: true }); writeFileSync(join(amb.wt(t), '.tmp-gabarito', `review-r${n}.md`), `achado r${n}\n`); };
  const arq = `src/${t.toLowerCase()}.txt`;
  ok(amb, ['abrir', t]); ok(amb, ['iniciar', t, 'implementador']); amb.commitNaWt(t, arq, 'a\n'); ok(amb, ['concluir', t]);
  ok(amb, ['iniciar', t, 'revisor']); achado(1); ok(amb, ['veredito', t, 'REPROVADO', '1', '1', '0']);
  ok(amb, ['iniciar', t, 'correcao']); amb.commitNaWt(t, arq, 'b\n'); ok(amb, ['concluir', t]);
  ok(amb, ['iniciar', t, 'revisor']); achado(2); ok(amb, ['veredito', t, 'REPROVADO', '2', '1', '0']);
  fecharPendenciasNoDiario(amb.entregas, UM); // o aprendizado dos 2 REPROVADOS: sem isso o `proxima` dá `aprender` antes de tudo
}

test('stop-no-limite-resolver-sem-pouso-pede-o-item-e-diz-o-retomar (MAJOR r1, caso a): task em voo com o agente morto no limite, com e sem item na fila: o `retomar` aparece nos dois; com o item o Stop pede o item e nunca "aguardando o pouso do mod"', () => {
  const monta = (comItem) => {
    const amb = ambiente({ plano: UM, ...SLOTS_4 });
    ok(amb, ['abrir', 'T1']); ok(amb, ['iniciar', 'T1', 'implementador']);
    if (comItem) amb.semear([FALHA('abrir T1', 'T1', 'worktree_falhou: x')]);
    gravarContexto(amb, 'S1', { tokens: 200_000, janela: M });
    return amb;
  };
  const sem = monta(false);
  assert.equal(proxima(sem).acao.tipo, 'retomar');
  avisa(stopDe(sem), /reabra a task T1/);
  const com = monta(true);
  const p = proxima(com);
  assert.deepEqual([p.acao.tipo, p.acao.junto?.tipo, p.acao.junto?.task], ['resolver', 'retomar', 'T1'], JSON.stringify(p.acao));
  const s1 = stopDe(com);
  bloqueia(s1, /fila resolver loop:\d+/);
  assert.match(s1.j.reason, /reabra a task T1/, 'o retomar que vem em `junto` é dito junto com o item');
  assert.doesNotMatch(s1.out, /aguardando o pouso do mod/);
  const s2 = stopDe(com);
  avisa(s2, /a ação já foi pedida/);
  assert.match(s2.j.systemMessage, /reabra a task T1/, 'na repetição o aviso também diz o retomar');
});

test('stop-no-limite-teto-da-sombra-pede-a-sombra (MAJOR r1, caso b; Sombra: resposta de t9-stp3): a única task no `no_teto`, a Sombra decide, sem agente vivo e sem pouso pendente: não há pouso possível, o proxima dá `resolver` e o Stop pede `perguntar --task T1 --libera-teto`; repetido sem mudança, só avisa', () => {
  for (const base of [false, true]) {
    const amb = ambiente({ plano: UM, ...SLOTS_4 });
    comOrigin(amb, { sombra: { libera_teto: true } });
    aoTeto(amb);
    gravarContexto(amb, 'S1', { tokens: 200_000, janela: M });
    if (base) gravarBase(amb, 'S1', 60_000, M);
    const p = proxima(amb);
    assert.deepEqual([p.acao.tipo, p.acao.itens?.map((i) => i.tipo)], ['resolver', ['teto']], `${base ? 'base conhecida' : 'suja'}: ${JSON.stringify(p.acao)}`);
    const s1 = stopDe(amb);
    bloqueia(s1, /sombra\.mjs perguntar --task T1 --libera-teto/);
    assert.doesNotMatch(s1.out, /aguardando o pouso do mod|parou/);
    avisa(stopDe(amb), /a ação já foi pedida/);
  }
});

test('stop-no-limite-teto-do-dono-segue-parar (MAJOR r1, vizinho): sem a Sombra decidindo o teto, a task no `no_teto` no limite segue a parada de sempre, sem pedir a Sombra', () => {
  const amb = ambiente({ plano: UM, ...SLOTS_4 });
  aoTeto(amb);
  gravarContexto(amb, 'S1', { tokens: 200_000, janela: M });
  assert.equal(proxima(amb).acao.tipo, 'parar');
  const s = stopDe(amb);
  assert.notEqual(s.j?.decision, 'block', s.out);
  assert.doesNotMatch(s.out, /perguntar/);
});

/** Silêncio do Stop sobre a fila e a ação (avisos de loop desligado do onboarding não contam). */
const calado = (s, msg) => { assert.equal(s.j?.decision, undefined, `${msg}: ${s.out}`); assert.doesNotMatch(s.out, /perguntar|fila do orquestrador|integre|despache/, msg); };

/** Item técnico e `loop.parar` em sessões diferentes, com o `ts` dizendo quem veio depois (a ordem dos arquivos não diz). */
const itemEParar = (amb, quemPrimeiro) => {
  const rel = relogioDe();
  const parar = ['SZ', 'loop.parar', { motivo: 'sem_progresso', stops: 3 }];
  const item = ['SA', 'duvida.aberta', { texto: 'qual biblioteca de datas?', categoria: 'tecnica', opcoes: ['a', 'b'], task: 'T3' }];
  grava(amb, rel, quemPrimeiro === 'item' ? [item, parar] : [parar, item]);
};

test('stop-parar-e-item-em-sessoes-diferentes (MINOR r1 :717): "depois do parar" é a ordem do tempo, nunca a dos arquivos: item aberto antes do parar cala, depois fala, nos 2 sentidos', () => {
  const antes = ambiente({ plano: TRES, ...SLOTS_4 });
  itemEParar(antes, 'item'); // o arquivo do item (SA) vem ANTES do do parar (SZ) e o tempo também
  calado(stopDe(antes), 'item aberto antes do parar: silêncio');
  const depois = ambiente({ plano: TRES, ...SLOTS_4 });
  itemEParar(depois, 'parar'); // o parar (SZ) é anterior no tempo, mas o arquivo dele vem DEPOIS na ordem dos nomes
  bloqueia(stopDe(depois), /sombra\.mjs perguntar --duvida/);
});

test('stop-depois-do-parar-so-fala-do-item-novo (MINOR r1 :719): T1 aprovada, `loop.parar` e um item técnico novo: o Stop pede o item e não volta a ação anterior à parada ("integre T1")', () => {
  const amb = ambiente({ plano: DOIS, ...SLOTS_4 });
  amb.aprovar('T1');
  amb.semear([['loop.parar', { motivo: 'sem_progresso', stops: 3 }]]);
  calado(stopDe(amb), 'só o parar: silêncio');
  amb.semear([TECNICA('T2')]);
  const s = stopDe(amb);
  bloqueia(s, /sombra\.mjs perguntar --duvida loop:\d+/);
  assert.doesNotMatch(s.j.reason, /integre/);
});

/** Cópia do plugin com um trecho de `loop.mjs` trocado: o Stop real roda sobre ela. */
const stopComLoopQuebrado = (de, para) => {
  const copia = mkdtempSync(join(tmpdir(), 'stop-fila-plugin-'));
  for (const n of ['dist', 'lib', 'scripts', 'package.json']) cpSync(join(new URL('..', import.meta.url).pathname, n), join(copia, 'gates', n), { recursive: true });
  cpSync(join(new URL('..', import.meta.url).pathname, '..', 'mod'), join(copia, 'mod'), { recursive: true, filter: (f) => !/[/\\](test|node_modules)$/.test(f) });
  const loop = join(copia, 'gates', 'scripts', 'loop.mjs');
  const fonte = readFileSync(loop, 'utf8');
  assert.ok(fonte.includes(de), `o trecho a trocar existe: ${de}`);
  writeFileSync(loop, fonte.replace(de, para));
  return join(copia, 'gates', 'scripts', 'stop-loop.mjs');
};

test('stop-fila-que-lanca-avisa-a-causa (MINOR r1 :695): `filaDaRaiz` que lança não vira fila vazia calada: o Stop avisa a causa e não decide', () => {
  const script = stopComLoopQuebrado('export function filaDaRaiz({ c, plano, eventos, cfgLote, vivos }) {', "export function filaDaRaiz({ c, plano, eventos, cfgLote, vivos }) {\n  throw new RangeError('fila quebrada');")
  const amb = ambiente({ plano: TRES, ...SLOTS_4 });
  amb.semear([TECNICA('T3')]);
  const s = stopDe(amb, 'S1', script);
  avisa(s, /a fila do orquestrador falhou \(RangeError\); nada decidido/);
});

test('stop-conta-no-limite-que-lanca-avisa-a-causa (MINOR r1 :679): se a conta no limite lança, o Stop avisa a causa e não usa calado a ação de `percent: null`', () => {
  const script = stopComLoopQuebrado('export function acaoDoContexto(acao, ctx, semTeto = () => acao) {', "export function acaoDoContexto(acao, ctx, semTeto = () => acao) {\n  throw new RangeError('conta quebrada');");
  const amb = ambiente({ plano: UM, ...SLOTS_4 });
  ok(amb, ['abrir', 'T1']); ok(amb, ['iniciar', 'T1', 'implementador']);
  gravarContexto(amb, 'S1', { tokens: 200_000, janela: M });
  const s = stopDe(amb, 'S1', script);
  avisa(s, /a conta no limite de contexto falhou \(RangeError\); nada decidido/);
  const fora = stopDe(amb); // o Stop de sempre sobre o mesmo diário não falha
  assert.doesNotMatch(fora.out, /falhou/);
});

test('stop-depois-do-parar-com-pouso-possivel-nao-pede-o-item (MINOR r1 :719, vizinho): no limite, com o pouso que o proxima dá e o item aberto depois do `parar`, o Stop segue calado sobre a fila: o item volta depois do pouso', () => {
  const amb = ambiente({ plano: DOIS, ...SLOTS_4 });
  amb.aprovar('T1');
  amb.semear([['loop.parar', { motivo: 'sem_progresso', stops: 3 }], TECNICA('T2')]);
  gravarContexto(amb, 'S1', { tokens: 200_000, janela: M });
  gravarBase(amb, 'S1', 60_000, M);
  assert.equal(proxima(amb).acao.tipo, 'pousar');
  calado(stopDe(amb), 'o pouso vence a fila também depois do parar');
});

// ───────────────────────────────────────────────────────────── GM-27 T9 (REQ-DNO-1, REQ-DNO-2): o Stop só age pela dona
const DONA = (sessao, extra = {}) => ({ sessao, pid: null, inicio: null, config: 'a'.repeat(12), ...extra });
/** `task.iniciada` com a dona gravada: a sessão `A` (outra, viva por não ter processo legível), `S1` (a do Stop) ou um pid que não existe (morta). */
const INICIADA = (task, dono, extra = {}) => ['task.iniciada', { task, papel: 'implementador', ...(dono === undefined ? {} : { dono }), ...extra }];
const MORTA = DONA('B', { pid: 2_000_000_000, inicio: 'Mon Jan  1 00:00:00 2026' });

test('stop-igual-ao-proxima: o Stop diz a ação que o proxima dá, para a dona de cada task em voo (sem dono, minha, executor orquestrador, alheia, morta)', () => {
  const casos = [
    ['sem dono', UM, [INICIADA('T1')], (p) => assert.deepEqual(p.acao, { tipo: 'assumir', task: 'T1' }), (s) => { bloqueia(s, /assumir T1/); }],
    ['executor orquestrador da minha', UM, [INICIADA('T1', DONA('S1'), { executor: 'orquestrador', motivo: 'x' })], (p) => assert.equal(p.acao.tipo, 'continuar'), (s) => { bloqueia(s, /T1/); assert.match(s.j.reason, /\.harness\/worktrees\/GM-10\/T1/); }],
    ['minha sem agente', UM, [INICIADA('T1', DONA('S1'))], (p) => assert.deepEqual(p.acao, { tipo: 'retomar', task: 'T1' }), (s) => avisa(s, /reabra a task T1/)],
    ['só alheia viva', UM, [INICIADA('T1', DONA('A'))], (p) => assert.deepEqual(p.acao, { tipo: 'esperar', motivo: 'dono_vivo' }), (s) => { avisa(s, /outra sessão/); assert.doesNotMatch(s.j.systemMessage, /reabra|despache/); }],
    ['alheia viva e T2 livre', DOIS, [INICIADA('T1', DONA('A'))], (p) => assert.deepEqual(p.acao.itens.map((i) => [i.task, i.papel]), [['T2', 'implementador']]), (s) => { avisa(s, /T2/); assert.doesNotMatch(s.j.systemMessage, /reabra/); }],
    ['dona morta', UM, [INICIADA('T1', MORTA)], (p) => assert.deepEqual(p.acao, { tipo: 'retomar', task: 'T1' }), (s) => avisa(s, /reabra a task T1/)],
  ];
  for (const [nome, plano, eventos, doProxima, doStop] of casos) {
    const amb = ambiente({ plano, ...SLOTS_4 });
    amb.semear(eventos);
    const p = proxima(amb);
    doProxima(p);
    try { doStop(stopDe(amb)); } catch (e) { e.message = `${nome}: ${e.message}`; throw e; }
  }
});

const TIPOS_DE_ACAO = ['despachar', 'integrar', 'esperar', 'pousar', 'aprender', 'parar', 'retomar', 'concluir', 'continuar', 'assumir', 'resolver'];
test('stop-conhece-toda-acao: um caso real por tipo de AcaoLoop; o proxima chega ao tipo e o Stop nunca dá 2 block iguais seguidos', () => {
  const rel = relogioDe();
  const casos = {
    despachar: [UM, () => {}, [true, false, false]],
    integrar: [UM, (a) => a.semear([...IMPL_E('T1'), APROVA_E('T1')]), [true, false, false]],
    esperar: [UM, (a) => a.semear([INICIADA('T1', DONA('A'))]), [false, false, false]],
    pousar: [DOIS, (a) => { a.aprovar('T1'); gravarContexto(a, 'S1', { tokens: 200_000, janela: M }); gravarBase(a, 'S1', 60_000, M); }, [false, false, false]],
    aprender: [UM, (a) => { for (const [t, d] of [...IMPL_E('T1'), REPROVA_E('T1')]) escreve(a, 'loop', t, d, rel()); }, [true, false, false]],
    parar: [UM, (a) => a.semear([['ci.resultado', { verde: false }], ['ci.resultado', { verde: false }]]), [false, false, false]],
    retomar: [UM, (a) => a.semear([INICIADA('T1', DONA('S1'))]), [false, false, false]],
    concluir: [UM, (a) => a.semear([...IMPL_E('T1'), APROVA_E('T1'), INTEGRA_E('T1')]), [false, false, false]],
    continuar: [UM, (a) => a.semear([INICIADA('T1', DONA('S1'), { executor: 'orquestrador', motivo: 'x' })]), [true, false, false]],
    assumir: [UM, (a) => a.semear([INICIADA('T1')]), [true, false, false]],
    resolver: [TRES, (a) => a.semear([TECNICA('T3')]), [true, false, false]],
  };
  assert.deepEqual(Object.keys(casos).sort(), [...TIPOS_DE_ACAO].sort(), 'um caso por tipo de AcaoLoop (src/tipos.ts)');
  for (const tipo of TIPOS_DE_ACAO) {
    const [plano, monta, blocos] = casos[tipo];
    const amb = ambiente({ plano, ...SLOTS_4 });
    monta(amb);
    const p = proxima(amb);
    assert.equal(p.acao.tipo, tipo, `${tipo}: o proxima deu ${JSON.stringify(p.acao)}`);
    const dos = [0, 1, 2].map(() => stopDe(amb).j?.decision === 'block');
    assert.deepEqual(dos, blocos, `${tipo}: block em cada um dos 3 Stops sem progresso`);
  }
  // a regra pura: assumir e continuar têm 1 block por ação, como despachar, integrar e resolver
  for (const acao of [{ tipo: 'assumir', task: 'T1' }, { tipo: 'continuar', task: 'T1', ponteiro: '.harness/worktrees/T1' }]) {
    assert.deepEqual(stopPodeBloquear(acao, {}), { tipo: 'block' });
    assert.deepEqual(stopPodeBloquear(acao, { pendente: true, noTeto: true }), { tipo: 'block' }, `${acao.tipo}: a task já é desta conversa; o pouso e o teto não a calam`);
    assert.deepEqual(stopPodeBloquear(acao, { anterior: { acao: chaveDaAcao(acao) } }), { tipo: 'aviso', motivo: 'ja_pedida' }, acao.tipo);
  }
});

test('stop-depois-do-parar-fala-so-do-item-novo-entre-dois (backlog X4, GM-32 T17): dúvida técnica ANTES do loop.parar e outra DEPOIS: o Stop pede só o comando da de depois (a de antes segue na fila, sem ser cobrada)', () => {
  const amb = ambiente({ plano: TRES, ...SLOTS_4 });
  amb.semear([TECNICA('T3', 'qual biblioteca de datas?'), ['loop.parar', { motivo: 'sem_progresso', stops: 3 }], TECNICA('T3', 'qual formato de moeda?')]);
  const fila = ok(amb, ['fila', 'listar']).j;
  assert.deepEqual(fila.itens.map((i) => i.id).sort(), ['loop:1', 'loop:3'], `as duas dúvidas estão na fila: ${JSON.stringify(fila.itens)}`);
  const s = stopDe(amb);
  bloqueia(s, /sombra\.mjs perguntar --duvida loop:3/);
  assert.doesNotMatch(s.j.reason, /loop:1\b/, 'a dúvida de antes do parar não volta no texto do Stop');
  // 3+ voltas sobre o mesmo diário: o Stop não passa a cobrar a velha
  for (let i = 0; i < 3; i++) assert.doesNotMatch(stopDe(amb).out, /loop:1\b/);
});

// Backlog M2 (GM-32 T17), mutação EQUIVALENTE: trocar `fila.suspender` por `false` na chamada de `comFila` do Stop (stop-loop.mjs, `acao = dfila.mod.comFila(acao, fila.itens, fila.suspender)`)
// não muda nada que o Stop diga. A suspensão só tira o implementador do `junto` despachar; o texto (`saidaParaAcao`) e a chave (`chaveDaAcao`) só leem o `junto` retomar, e o resto do Stop só olha `acao.tipo`.
// O caso que prova: com e sem suspensão a ação difere (controle, no `junto`) e a saída e a chave são IGUAIS, para cada forma de base com `junto`.
test('stop-ignora-o-despacho-de-junto (backlog M2, equivalência): a suspensão muda o `junto` despachar e nada que o Stop diz: texto e chave iguais com e sem ela; o `junto` retomar, que o Stop diz, não depende dela', () => {
  const item = { id: 'loop:1', tipo: 'duvida', responsavel: 'orquestrador', etapa: 'perguntar', tasks: ['T3'], aguardando: false, comando: 'sombra.mjs perguntar --duvida loop:1' };
  const misto = { tipo: 'despachar', itens: [{ task: 'T1', papel: 'implementador' }, { task: 'T2', papel: 'revisor' }] };
  const soImpl = { tipo: 'despachar', itens: [{ task: 'T1', papel: 'implementador' }] };
  const retomar = { tipo: 'retomar', task: 'T2' };
  for (const base of [misto, soImpl]) {
    const susp = comFila(base, [item], true);
    const livre = comFila(base, [item], false);
    assert.notDeepEqual(susp.junto, livre.junto, 'controle: a suspensão muda o `junto` despachar');
    assert.deepEqual(saidaParaAcao(susp, 'GM-10'), saidaParaAcao(livre, 'GM-10'), 'o texto do Stop é o mesmo');
    assert.equal(chaveDaAcao(susp), chaveDaAcao(livre), 'a chave do Stop é a mesma');
  }
  const r = comFila(retomar, [item], true);
  assert.deepEqual(r, comFila(retomar, [item], false), 'o `junto` retomar não depende da suspensão');
  assert.match(saidaParaAcao(r, 'GM-10').reason, /reabra a task T2/);
});

test('stop-fila-com-task-livre-pede-so-os-itens (GM-32 T17): item visto em turno anterior sem tratamento e task livre: o block do Stop pede só os itens da fila, nunca o despacho (a suspensão em si não aparece no Stop: ver `stop-ignora-o-despacho-de-junto`)', () => {
  const amb = ambiente({ plano: TRES, ...SLOTS_4 });
  amb.semear([TECNICA('T3')]);
  const antes = proxima(amb); // anota o item no turno 0: ainda não suspende
  assert.deepEqual([antes.acao.tipo, antes.acao.junto?.itens?.some((i) => i.papel === 'implementador')], ['resolver', true], JSON.stringify(antes.acao));
  stopDe(amb);
  stopDe(amb); // o turno anda a cada Stop
  amb.semear([FALHA('abrir T2', 'T2', 'worktree_falhou: x')]); // item novo: chave nova, o Stop volta a bloquear
  const p = proxima(amb);
  assert.equal(p.acao.tipo, 'resolver');
  assert.equal(p.acao.junto?.itens?.some((i) => i.papel === 'implementador') ?? false, false, `suspensa: o proxima não oferece implementador: ${JSON.stringify(p.acao.junto)}`);
  const s = stopDe(amb);
  bloqueia(s, /fila resolver loop:\d+/);
  assert.doesNotMatch(s.j.reason, /despache|implementador/i, 'o block pede os itens da fila, não o despacho de task nova');
});
