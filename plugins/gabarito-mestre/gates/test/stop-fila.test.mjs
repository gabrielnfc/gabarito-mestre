// GM-31 T9 (REQ-FIL-1): o Stop cobra a fila do orquestrador uma vez. Tudo pelos scripts reais (`loop.mjs` e `stop-loop.mjs`, processos filhos) sobre o mesmo diário:
// o que o Stop diz é lido do `proxima` do mesmo estado, nunca montado à mão. Os casos do limite de contexto rodam os dois scripts, um por linha da tabela do plano.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { stopPodeBloquear, chaveDaAcao } from '../dist/stop.js';
import { CAPACIDADE_PADRAO, CONFIG_PADRAO, SCRIPT as LOOP, ambiente, escreve, grava, gravarBase, gravarContexto, planoDe, relogioDe } from './_loop-cli-helpers.mjs';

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
const stopDe = (amb, sessao = 'S1') => {
  const r = spawnSync(process.execPath, [STOP], { cwd: amb.dir, input: JSON.stringify({ session_id: sessao, cwd: amb.dir, background_tasks: [] }), encoding: 'utf8', env: { ...amb.env, CLAUDE_PROJECT_DIR: amb.dir } });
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

test('stopPodeBloquear/chaveDaAcao com resolver: a chave leva o id e a etapa de cada item; o resolver vale como o despachar no pouso pendente, no limite e em dúvida aberta (só o revisor em junto passa no limite)', () => {
  const item = (id, etapa) => ({ id, etapa, tipo: 'duvida', tasks: ['T3'] });
  const R = (...itens) => ({ tipo: 'resolver', itens, junto: null });
  assert.notEqual(chaveDaAcao(R(item('s:1', 'perguntar'))), chaveDaAcao(R(item('s:1', 'registrar'))), 'mudou a etapa, é ação nova');
  assert.notEqual(chaveDaAcao(R(item('s:1', 'perguntar'))), chaveDaAcao(R(item('s:2', 'perguntar'))), 'outro item, ação nova');
  assert.equal(chaveDaAcao(R(item('s:1', 'perguntar'))), chaveDaAcao(R(item('s:1', 'perguntar'))));
  assert.deepEqual(stopPodeBloquear(R(item('s:1', 'perguntar')), {}), { tipo: 'block' });
  assert.deepEqual(stopPodeBloquear(R(item('s:1', 'perguntar')), { pendente: true }), { tipo: 'aviso', motivo: 'pouso_pendente' });
  assert.deepEqual(stopPodeBloquear(R(item('s:1', 'perguntar')), { noTeto: true }), { tipo: 'aviso', motivo: 'no_teto' });
  const comRevisor = { ...R(item('s:1', 'perguntar')), junto: { tipo: 'despachar', itens: [{ task: 'T1', papel: 'revisor' }] } };
  const comImplementador = { ...R(item('s:1', 'perguntar')), junto: { tipo: 'despachar', itens: [{ task: 'T1', papel: 'implementador' }] } };
  assert.deepEqual(stopPodeBloquear(comRevisor, { noTeto: true }), { tipo: 'block' });
  assert.deepEqual(stopPodeBloquear(comImplementador, { noTeto: true }), { tipo: 'aviso', motivo: 'no_teto' });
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
