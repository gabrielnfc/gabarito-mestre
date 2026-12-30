/** Testes de proximaAcao, podeIntegrar e ordenar (REQ-LOOP-2). Mutações: task-2-r3-mut.json. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { achadosDeReview, CHAVES_DE_EVENTO, donaDaTask, esperasVigentes, presaPorOutra, SITUACOES_DA_DONA, situacaoDaDona, soAlheia, estadoDe, freioDaLiberacao, liberaTetoDeOrigin, orfaComRetomadaGasta, progressoMedido, foraPermitido, ordenar, podeIntegrar, proximaAcao as proximaAcaoNucleo, sombraDecideOTeto, tasksCongeladas, tasksIntegradas, vigenciaDaSombra, tasksInvalidas, TIPOS_DE_PROGRESSO, TIPOS_DE_TASK, TRANSICOES } from '../src/loop.ts';
import { fecharPendencias } from './_adaptador-helpers.mjs';
import * as diarioFs from '../src/diario.ts';
import { projetarEmendas, reqsCongelados, SESSAO_EMENDAS } from '../src/emenda.ts';
import type { ChaveEvento, EstadoTask } from '../src/loop.ts';
import { analisarFronteira, negaDespacho, pedidoDeClear } from '../src/pouso.ts';
import { leiturasDepoisDoClear, pousoAceitoSemMod, pousoPendente } from '../src/pouso-pendente.ts';
import type { Medicao } from '../src/pouso-pendente.ts';
import { pendenciasAprendizado } from '../src/pendencias.ts';
import { vigentes } from '../src/diario-puro.ts';
import type { Evento, Plano, Sinais, TipoEvento } from '../src/tipos.ts';

/**
 * REQ-APR-2 muda a ordem: pendência de aprendizado aberta (MAJOR/BLOCKER, `loop.parar`, tudo integrado) vence pouso, integração, despacho e `concluir`.
 * Os testes desta tabela, de antes da E5a, provam as outras cláusulas: eles passam por aqui, com o que a máquina abriu já fechado
 * (só o que `pendenciasAprendizado` do `dist/` devolve). Os testes de `aprender` chamam `proximaAcaoNucleo`, sem fechar nada.
 */
const proximaAcao = (p: Plano, evs: Evento[], s: Sinais) => proximaAcaoNucleo(p, [...evs, ...fecharPendencias(p, evs)], s);

const plano = (...tasks: [string, string[]?][]): Plano => ({
  entrega: 'GM-10',
  tasks: tasks.map(([id, deps]) => ({ id, deps: deps ?? [], arquivos: [`${id}.ts`] })),
});
const sinais = (s: Partial<Sinais> = {}): Sinais => ({
  slots: 3, percent: 10, x: 50, pausado: false, vivos: 0, tokens: null, tetoTokens: null, podePousar: true, ...s,
});
/** Diário de uma sessão, com seq e ts crescentes pela posição. */
const diario = (...evs: [TipoEvento, Record<string, unknown>][]): Evento[] =>
  evs.map(([tipo, dados], i) => ev(i + 1, new Date(Date.UTC(2026, 10, 3, 0, 0, i)).toISOString(), 's1', tipo, dados));
function ev(seq: number, ts: string, sessao: string, tipo: TipoEvento, dados: Record<string, unknown>): Evento {
  return { seq, ts, autor: 'a', sessao, agente: 'o', tipo, dados, hash_anterior: null };
}
const ini = (task: string, papel = 'implementador'): [TipoEvento, Record<string, unknown>] => ['task.iniciada', { task, papel }];
const con = (task: string): [TipoEvento, Record<string, unknown>] => ['task.concluida', { task, sha: 'abc' }];
const ver = (task: string, veredito: string, rodada: number, major = 0, blocker = 0): [TipoEvento, Record<string, unknown>] =>
  ['review.veredito', { task, veredito, rodada, major, blocker }];
const int = (task: string): [TipoEvento, Record<string, unknown>] => ['task.integrada', { task, sha: 'def' }];
const ci = (verde: boolean): [TipoEvento, Record<string, unknown>] => ['ci.resultado', { verde }];
const aprovada = (t: string) => [ini(t), con(t), ver(t, 'APROVADO', 1)];
const pronta = (t: string) => [...aprovada(t), int(t)];
const noTeto = (t: string, major = 1, blocker = 0) => [
  ini(t), con(t), ver(t, 'REPROVADO', 1, 1), ini(t, 'correcao'), con(t), ver(t, 'REPROVADO', 2, major, blocker),
];

const invalido = { tipo: 'parar', motivo: 'diario_invalido' };
// (1)
test('seq-fora-de-ordem-para', () => {
  const evs = [ev(2, '2026-11-03T00:00:01.000Z', 's1', ...ini('a')), ev(1, '2026-11-03T00:00:02.000Z', 's1', ...con('a'))];
  assert.deepEqual(ordenar(evs), { ok: false });
  assert.deepEqual(proximaAcao(plano(['a']), evs, sinais()), { tipo: 'parar', motivo: 'diario_invalido' });
});
test('seq-repetido-para', () => {
  const evs = [ev(1, '2026-11-03T00:00:01.000Z', 's1', ...ini('a')), ev(1, '2026-11-03T00:00:02.000Z', 's1', ...con('a'))];
  assert.deepEqual(ordenar(evs), { ok: false });
});
test('ts-regride-na-sessao-nao-invalida-e-seq-manda', () => {
  const x = ev(1, '2026-11-03T00:00:05.000Z', 's1', ...ini('a'));
  const y = ev(2, '2026-11-03T00:00:01.000Z', 's1', ...con('a'));
  assert.deepEqual(ordenar([x, y]), { ok: true, eventos: [x, y] });
  assert.equal(proximaAcao(plano(['a']), [x, y], sinais()).tipo, 'despachar');
});
test('ts-contraditorio-nao-quebra-seq-ao-intercalar-sessoes', () => {
  const x = ev(1, '2026-11-03T00:00:05.000Z', 's1', ...ci(true));
  const y = ev(2, '2026-11-03T00:00:01.000Z', 's1', ...ci(false));
  const z = ev(1, '2026-11-03T00:00:03.000Z', 's2', ...ci(false));
  assert.deepEqual(ordenar([x, y, z]), { ok: true, eventos: [z, x, y] });
});
test('duas-sessoes-mesmo-ts-desempata-por-sessao', () => {
  const b1 = ev(1, '2026-11-03T00:00:05.000Z', 'b', ...ci(true));
  const a1 = ev(1, '2026-11-03T00:00:05.000Z', 'a', ...ci(true));
  const a2 = ev(2, '2026-11-03T00:00:05.000Z', 'a', ...ci(true));
  assert.deepEqual(ordenar([b1, a1, a2]), { ok: true, eventos: [a1, a2, b1] });
});
test('ts-invalido-para', () => {
  assert.deepEqual(ordenar([ev(1, 'ontem', 's1', ...ini('a'))]), { ok: false });
  assert.deepEqual(ordenar([ev(1, '2026-11-03T00:00:01', 's1', ...ini('a'))]), { ok: false }, 'sem fuso depende da máquina');
});
test('duas-sessoes-ordem-ts-sessao', () => {
  const a = ev(1, '2026-11-03T00:00:05.000Z', 'b', ...ci(true));
  const b = ev(1, '2026-11-03T00:00:05.000Z', 'a', ...ci(false));
  const c = ev(2, '2026-11-03T00:00:06.000Z', 'a', ...ci(true));
  const d = ev(2, '2026-11-03T00:00:04.000+00:00', 'z', ...ci(true));
  const d0 = ev(1, '2026-11-03T00:00:03.000Z', 'z', ...ci(true));
  const r = ordenar([a, b, c, d0, d]);
  assert.equal(r.ok, true);
  if (r.ok) assert.deepEqual(r.eventos, [d0, d, b, a, c]);
});
test('ordem-entre-sessoes-muda-a-decisao', () => {
  const v = ev(1, '2026-11-03T00:00:05.000Z', 'b', 'ci.resultado', { verde: false });
  const f = ev(1, '2026-11-03T00:00:01.000Z', 'a', 'ci.resultado', { verde: false });
  const g = ev(1, '2026-11-03T00:00:03.000Z', 'c', 'ci.resultado', { verde: true });
  assert.equal(proximaAcao(plano(['a']), [v, f, g], sinais()).tipo, 'despachar', 'verde entre os vermelhos');
});
test('ordenar-nao-muta-a-entrada', () => {
  const evs = [ev(1, '2026-11-03T00:00:05.000Z', 'b', ...ci(true)), ev(1, '2026-11-03T00:00:01.000Z', 'a', ...ci(true))];
  const copia = [...evs];
  ordenar(evs);
  assert.deepEqual(evs, copia);
});
test('evento-fora-do-plano-para', () => {
  for (const e of [ini('x'), con('x'), ver('x', 'APROVADO', 1), int('x')]) {
    assert.deepEqual(proximaAcao(plano(['a']), diario(e), sinais()), { tipo: 'parar', motivo: 'diario_invalido' });
  }
});
test('dados-invalidos-para', () => {
  const invalidos: [TipoEvento, Record<string, unknown>][] = [
    ['task.iniciada', { task: 'a' }],
    ['task.concluida', {}],
    ['review.veredito', { task: 'a', veredito: 'TALVEZ', rodada: 1, major: 0, blocker: 0 }],
    ['review.veredito', { task: 'a', veredito: 'REPROVADO', rodada: 0, major: 0, blocker: 0 }],
    ['review.veredito', { task: 'a', veredito: 'REPROVADO', rodada: 2, blocker: 0 }],
    ['ci.resultado', { verde: 'não' }],
  ];
  for (const e of invalidos) {
    assert.deepEqual(proximaAcao(plano(['a']), diario(e), sinais()), { tipo: 'parar', motivo: 'diario_invalido' }, JSON.stringify(e));
  }
});
// (2)
test('pausado-espera-e-vence-o-teto-de-tokens', () => {
  assert.equal(proximaAcao(plano(['a']), [], sinais({ pausado: true, tokens: 9, tetoTokens: 1 })).tipo, 'esperar');
});
test('diario-invalido-vence-pausado', () => {
  const evs = diario(ini('x'));
  assert.equal(proximaAcao(plano(['a']), evs, sinais({ pausado: true })).tipo, 'parar');
});
// (3)
test('teto-tokens-limite-exato-para', () => {
  assert.deepEqual(proximaAcao(plano(['a']), [], sinais({ tokens: 100, tetoTokens: 100 })), { tipo: 'parar', motivo: 'teto_tokens' });
  assert.equal(proximaAcao(plano(['a']), [], sinais({ tokens: 99, tetoTokens: 100 })).tipo, 'despachar');
  assert.equal(proximaAcao(plano(['a']), [], sinais({ tokens: null, tetoTokens: 0 })).tipo, 'despachar');
  assert.equal(proximaAcao(plano(['a']), [], sinais({ tokens: 5, tetoTokens: null })).tipo, 'despachar');
});
// (4)
test('ci-vermelho-2x-seguidos-para', () => {
  assert.deepEqual(proximaAcao(plano(['a']), diario(ci(false), ci(false)), sinais()), { tipo: 'parar', motivo: 'ci_vermelho' });
  assert.equal(proximaAcao(plano(['a']), diario(ci(false)), sinais()).tipo, 'despachar');
  assert.equal(proximaAcao(plano(['a']), diario(ci(false), ci(true), ci(false)), sinais()).tipo, 'despachar');
  assert.equal(proximaAcao(plano(['a']), diario(ci(false), ci(false), ci(true)), sinais()).tipo, 'despachar');
});
test('ci-vermelho-seguido-ignora-outros-eventos-entre', () => {
  assert.equal(proximaAcao(plano(['a']), diario(ci(false), ini('a'), ci(false)), sinais()).tipo, 'parar');
});
test('teto-tokens-vence-ci', () => {
  const a = proximaAcao(plano(['a']), diario(ci(false), ci(false)), sinais({ tokens: 1, tetoTokens: 1 }));
  assert.deepEqual(a, { tipo: 'parar', motivo: 'teto_tokens' });
});
// plano vazio
test('plano-vazio-para', () => {
  assert.deepEqual(proximaAcao(plano(), [], sinais()), { tipo: 'parar', motivo: 'nao_conseguiu' });
  assert.deepEqual(proximaAcao(plano(), [], sinais({ percent: 90 })), { tipo: 'parar', motivo: 'nao_conseguiu' });
});
// (5)
test('x-so-revisor', () => {
  const evs = diario(ini('a'), con('a'), ...aprovada('c'));
  const a = proximaAcao(plano(['a'], ['b'], ['c']), evs, sinais({ percent: 50 }));
  assert.deepEqual(a, { tipo: 'despachar', itens: [{ task: 'a', papel: 'revisor' }] });
});
test('x-percent-igual-conta-como-acima-e-abaixo-nao', () => {
  assert.deepEqual(proximaAcao(plano(['a']), [], sinais({ percent: 50 })), { tipo: 'pousar' });
  assert.equal(proximaAcao(plano(['a']), [], sinais({ percent: 49 })).tipo, 'despachar');
});
test('x-revisor-respeita-slots', () => {
  const evs = diario(ini('a'), con('a'), ini('b'), con('b'));
  const a = proximaAcao(plano(['a'], ['b']), evs, sinais({ percent: 60, slots: 2, vivos: 1 }));
  assert.deepEqual(a, { tipo: 'despachar', itens: [{ task: 'a', papel: 'revisor' }] });
});
test('x-vivos-espera', () => {
  assert.equal(proximaAcao(plano(['a']), diario(ini('a')), sinais({ percent: 60, vivos: 1 })).tipo, 'esperar');
});
test('x-sem-pouso-para', () => {
  assert.deepEqual(proximaAcao(plano(['a']), [], sinais({ percent: 60, podePousar: false })), { tipo: 'parar', motivo: 'sem_pouso' });
});
test('x-sem-slot-nunca-despacha', () => {
  const evs = diario(ini('a'), con('a'));
  assert.equal(proximaAcao(plano(['a']), evs, sinais({ percent: 60, slots: 1, vivos: 2 })).tipo, 'esperar');
});
// Tabela A-M da Sombra T9b, linhas do núcleo (percent >= X): uma linha, um teste.
const NX = (s: Partial<Sinais> = {}) => sinais({ percent: 60, ...s });
test('tabela-H-concluida-despacha-revisor: com ou sem agente vivo, o revisor vem antes de qualquer pouso', () => {
  const evs = diario(ini('a'), con('a'));
  assert.deepEqual(proximaAcao(plano(['a']), evs, NX()), { tipo: 'despachar', itens: [{ task: 'a', papel: 'revisor' }] });
  assert.deepEqual(proximaAcao(plano(['a'], ['b']), diario(ini('a'), con('a'), ini('b')), NX({ vivos: 1 })), { tipo: 'despachar', itens: [{ task: 'a', papel: 'revisor' }] });
});
test('tabela-I-vivos-sem-concluida-espera', () => {
  assert.equal(proximaAcao(plano(['a'], ['b']), diario(...aprovada('a')), NX({ vivos: 2 })).tipo, 'esperar');
});
test('tabela-J-em-voo-sem-agente-nao-pousa: implementando, corrigindo e em_revisao sem vivo pedem retomar 1x e, reaberta, nao_conseguiu (5b)', () => {
  const impl = diario(ini('a'));
  assert.deepEqual(proximaAcao(plano(['a']), impl, NX()), { tipo: 'retomar', task: 'a' });
  const corr = diario(ini('a'), con('a'), ver('a', 'REPROVADO', 1, 1), ini('a', 'correcao'));
  assert.deepEqual(proximaAcao(plano(['a']), corr, NX()), { tipo: 'retomar', task: 'a' });
  const rev = diario(ini('a'), con('a'), ini('a', 'revisor'));
  assert.deepEqual(proximaAcao(plano(['a']), rev, NX()), { tipo: 'retomar', task: 'a' });
  assert.deepEqual(proximaAcao(plano(['a']), diario(ini('a'), retomada('a'), ini('a')), NX()), { tipo: 'parar', motivo: 'nao_conseguiu', task: 'a' }, 'já retomada 1x');
});
test('tabela-J-motivo-e-da-task-em-voo: outra task no teto não troca o motivo para teto_rodadas', () => {
  const evs = diario(...noTeto('a'), ini('b'));
  assert.deepEqual(proximaAcao(plano(['a'], ['b']), evs, NX()), { tipo: 'retomar', task: 'b' });
  assert.deepEqual(proximaAcao(plano(['a'], ['b']), diario(...noTeto('a'), ini('b'), retomada('b'), ini('b')), NX()), { tipo: 'parar', motivo: 'nao_conseguiu', task: 'b' });
});
test('tabela-9b-antes-de-9c: no_teto vence task em voo já retomada 1x quando o percent não manda pousar (r2 MINOR; a 1ª retomada vem antes, T12)', () => {
  const evs = diario(...noTeto('a'), ini('b'));
  assert.deepEqual(proximaAcao(plano(['a'], ['b']), evs, sinais()), { tipo: 'retomar', task: 'b' });
  const velha = diario(...noTeto('a'), ini('b'), retomada('b'), ini('b'));
  assert.deepEqual(proximaAcao(plano(['a'], ['b']), velha, sinais()), { tipo: 'parar', motivo: 'teto_rodadas', task: 'a' });
  assert.deepEqual(proximaAcao(plano(['b'], ['a']), diario(ini('b'), retomada('b'), ini('b'), ...noTeto('a')), sinais()), { tipo: 'parar', motivo: 'teto_rodadas', task: 'a' });
});
test('tabela-K-aprovada-nao-integrada-pousa', () => {
  assert.deepEqual(proximaAcao(plano(['a']), diario(...aprovada('a')), NX()), { tipo: 'pousar' });
});
test('tabela-K-integrada-com-pendentes-pousa: task.integrada depois do veredito não desfaz a fronteira (MAJOR 1)', () => {
  assert.deepEqual(proximaAcao(plano(['a'], ['b']), diario(...pronta('a')), NX()), { tipo: 'pousar' });
});
test('tabela-K-reprovada-r1-pousa', () => {
  const evs = diario(ini('a'), con('a'), ver('a', 'REPROVADO', 1, 1));
  assert.deepEqual(proximaAcao(plano(['a']), evs, NX()), { tipo: 'pousar' });
});
test('tabela-K-no-teto-com-dependente-para: dependente de task no teto não é resto; só resta o teto (A9 r13, REQ-POU-1)', () => {
  assert.deepEqual(proximaAcao(plano(['a'], ['b', ['a']]), diario(...noTeto('a')), NX()), { tipo: 'parar', motivo: 'teto_rodadas', task: 'a' });
});
test('tabela-K-independente-com-outra-no-teto-pousa: resto sem ancestral no teto ainda pousa', () => {
  assert.deepEqual(proximaAcao(plano(['a'], ['b'], ['c', ['a']]), diario(...noTeto('a')), NX()), { tipo: 'pousar' });
});
/** O que o mod faz: fronteira consumida (inclui "sem veredito") ⇒ `percent: null` ao núcleo (REQ-POU-1, aceite 1). */
const comFronteira = (p: Plano, evs: Evento[], s: Partial<Sinais> = {}) => {
  const f = analisarFronteira(evs);
  return proximaAcao(p, evs, sinais({ percent: f.consumida ? null : 60, x: 50, ...s }));
};
test('k-sem-veredito-nao-pousa: sem review.veredito a fronteira não existe; percent nulo ao núcleo e o despacho segue (aceite 1)', () => {
  assert.deepEqual(comFronteira(plano(['a']), []), { tipo: 'despachar', itens: [{ task: 'a', papel: 'implementador' }] });
  const so = diario(ini('a'), con('a'));
  assert.equal(comFronteira(plano(['a']), so, { vivos: 0 }).tipo, 'despachar');
  assert.equal(negaDespacho(comFronteira(plano(['a']), []), analisarFronteira([]).consumida), false);
});
test('k-fim-em-concluir: plano de 3 tasks, X baixo, sequência ideal: 2 pousos, 0 sem veredito, termina em concluir (Sombra T13, fato B)', () => {
  const pl = plano(['T1'], ['T2'], ['T3', ['T1']]);
  let seq = 0;
  const E: Evento[] = [];
  const grava = (tipo: TipoEvento, dados: Record<string, unknown>) => {
    seq += 1;
    E.push(ev(seq, new Date(Date.UTC(2026, 10, 3, 12, 0, seq)).toISOString(), 's', tipo, dados));
  };
  let vivos: { task: string; papel: string }[] = [];
  const log: string[] = [];
  for (let guard = 0; guard < 80; guard++) {
    const f = analisarFronteira(E);
    const a = proximaAcao(pl, E, { slots: 2, percent: f.consumida ? null : 3, x: 1, pausado: false, vivos: vivos.length, tokens: null, tetoTokens: null, podePousar: true });
    log.push(a.tipo);
    if (a.tipo === 'concluir' || a.tipo === 'parar') break;
    if (a.tipo === 'pousar') { grava('sessao.pouso', { percent: 3, x: 1 }); grava('sessao.retomada', { chars: 10 }); continue; }
    if (a.tipo === 'despachar') { for (const i of a.itens) { grava('task.iniciada', { task: i.task, papel: i.papel }); vivos.push(i); } continue; }
    if (a.tipo === 'integrar') { for (const t of a.tasks) grava('task.integrada', { task: t, sha: 'x' }); continue; }
    const i = vivos.shift();
    if (i === undefined) break;
    if (i.papel === 'implementador') grava('task.concluida', { task: i.task, sha: 'x' });
    else grava('review.veredito', { task: i.task, veredito: 'APROVADO', rodada: 1, blocker: 0, major: 0 });
  }
  assert.equal(log.at(-1), 'concluir', log.join(','));
  let veredictos = 0;
  let semVeredito = 0;
  let pousos = 0;
  for (const e of E) {
    if (e.tipo === 'review.veredito') veredictos += 1;
    if (e.tipo === 'sessao.pouso') { pousos += 1; if (veredictos === 0) semVeredito += 1; veredictos = 0; }
  }
  assert.equal(pousos, 2);
  assert.equal(semVeredito, 0);
});
test('tabela-K-sem-pouso-quando-nao-pode: podePousar falso para com sem_pouso', () => {
  assert.deepEqual(proximaAcao(plano(['a']), diario(...aprovada('a')), NX({ podePousar: false })), { tipo: 'parar', motivo: 'sem_pouso' });
});
test('tabela-L-tudo-integrado-conclui-sem-pousar (5d)', () => {
  assert.deepEqual(proximaAcao(plano(['a'], ['b']), diario(...pronta('a'), ...pronta('b')), NX()), { tipo: 'concluir' });
});
test('tabela-M-so-no-teto-para-sem-pousar (5d)', () => {
  assert.deepEqual(proximaAcao(plano(['a']), diario(...noTeto('a')), NX()), tetoDe('a'));
  assert.deepEqual(proximaAcao(plano(['a'], ['b']), diario(...pronta('b'), ...noTeto('a')), NX()), tetoDe('a'));
});
test('tabela-percent-nulo-igual-a-consumida: sem percent a (5) nao dispara e o loop segue (F)', () => {
  const evs = diario(...pronta('a'));
  assert.deepEqual(proximaAcao(plano(['a'], ['b']), evs, NX({ percent: null })), { tipo: 'despachar', itens: [{ task: 'b', papel: 'implementador' }] });
});
test('percent-nulo-nao-pousa', () => {
  assert.equal(proximaAcao(plano(['a']), [], sinais({ percent: null, x: 0 })).tipo, 'despachar');
  assert.equal(proximaAcao(plano(['a']), [], sinais({ percent: null, x: 0, podePousar: false })).tipo, 'despachar');
});
// (6)
test('integra-aprovadas-antes-de-despachar', () => {
  const a = proximaAcao(plano(['a'], ['b'], ['c']), diario(...aprovada('a'), ...aprovada('c')), sinais());
  assert.deepEqual(a, { tipo: 'integrar', tasks: ['a', 'c'] });
});
test('podeIntegrar-exige-dep-integrada', () => {
  const p = plano(['a'], ['b', ['a']]);
  const evs = diario(...aprovada('a'), ...aprovada('b'));
  assert.equal(podeIntegrar(p, evs, 'a'), true);
  assert.equal(podeIntegrar(p, evs, 'b'), false);
  assert.deepEqual(proximaAcao(p, evs, sinais()), { tipo: 'integrar', tasks: ['a'] });
  assert.equal(podeIntegrar(p, diario(...pronta('a'), ...aprovada('b')), 'b'), true);
});
// GM-14 T32 (Emenda 3, FIEL-9 e): `task.integrada {ja_na_base: true}` é integração para o núcleo, sem código novo (C7, C8). Regressão.
const intNaBase = (task: string): [TipoEvento, Record<string, unknown>] => ['task.integrada', { task, sha: 'abc', ja_na_base: true }];
test('integrada-ja-na-base-libera-concluir: T0 aprovada e o resto integrado ⇒ integrar; com o evento ja_na_base ⇒ concluir', () => {
  const p = plano(['T0'], ['T1'], ['T2', ['T1']]);
  const antes = [...aprovada('T0'), ...pronta('T1'), ...pronta('T2')];
  assert.deepEqual(proximaAcao(p, diario(...antes), sinais()), { tipo: 'integrar', tasks: ['T0'] });
  assert.deepEqual(proximaAcao(p, diario(...antes, intNaBase('T0')), sinais()), { tipo: 'concluir' });
  assert.equal(podeIntegrar(p, diario(...antes, intNaBase('T0')), 'T0'), false, 'integrada não é integrável de novo');
  // a forma é guardada na escrita do diário (o núcleo não muda, FIEL-9 e): `ja_na_base` fora do literal true nunca vira linha
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'loop-ja-na-base-')));
  const grava = (dados: Record<string, unknown>) =>
    diarioFs.append(dir, 's1', { ts: '2026-11-11T00:00:00.000Z', autor: 't@t', sessao: 's1', agente: 'orquestrador', tipo: 'task.integrada', dados } as never);
  const r = grava({ task: 'T0', sha: 'abc', ja_na_base: 'sim' });
  assert.equal(r.ok, false);
  assert.match((r as { erro: string }).erro, /ja_na_base/);
  assert.deepEqual(diarioFs.ler(dir), []);
  assert.deepEqual(grava({ task: 'T0', sha: 'abc', ja_na_base: true }), { ok: true, gravado: 'evento' });
});
test('integrada-ja-na-base-libera-despacho: T0 aprovada e T2 pendente sem dependência ⇒ integrar; com o evento ⇒ despachar T2', () => {
  const p = plano(['T0'], ['T2']);
  assert.deepEqual(proximaAcao(p, diario(...aprovada('T0')), sinais()), { tipo: 'integrar', tasks: ['T0'] });
  assert.deepEqual(proximaAcao(p, diario(...aprovada('T0'), intNaBase('T0')), sinais()), { tipo: 'despachar', itens: [{ task: 'T2', papel: 'implementador' }] });
});
test('podeIntegrar-casos-falsos', () => {
  const p = plano(['a']);
  assert.equal(podeIntegrar(p, [], 'a'), false, 'sem veredito');
  assert.equal(podeIntegrar(p, diario(...aprovada('a')), 'zz'), false, 'fora do plano');
  assert.equal(podeIntegrar(p, diario(...pronta('a')), 'a'), false, 'já integrada');
  assert.equal(podeIntegrar(p, diario(ini('a'), con('a'), ver('a', 'REPROVADO', 1, 1)), 'a'), false, 'reprovada');
  assert.equal(podeIntegrar(p, diario(...aprovada('a'), ini('a', 'correcao'), con('a')), 'a'), false, 'commit novo sem review');
  assert.equal(podeIntegrar(p, diario(ini('zz')), 'a'), false, 'diário inválido');
  const fora = [ev(2, '2026-11-03T00:00:01.000Z', 's1', ...ver('a', 'APROVADO', 1)), ev(1, '2026-11-03T00:00:02.000Z', 's1', ...ini('a'))];
  assert.equal(podeIntegrar(p, fora, 'a'), false, 'fora de ordem');
});
// vereditos múltiplos
test('rodada-fora-de-sequencia-invalida', () => {
  const p = plano(['a']);
  assert.deepEqual(proximaAcao(p, diario(ini('a'), con('a'), ver('a', 'APROVADO', 2), ver('a', 'REPROVADO', 1, 1)), sinais()), invalido);
  assert.deepEqual(proximaAcao(p, diario(ini('a'), con('a'), ver('a', 'APROVADO', 2)), sinais()), invalido, 'primeiro veredito é rodada 1');
  assert.deepEqual(proximaAcao(p, diario(ini('a'), con('a'), ver('a', 'REPROVADO', 1, 1), ini('a', 'correcao'), con('a'), ver('a', 'APROVADO', 1)), sinais()), invalido, 'repetir a rodada 1');
});
// (7)
test('reprovada-rodada-1-correcao', () => {
  const a = proximaAcao(plano(['a']), diario(ini('a'), con('a'), ver('a', 'REPROVADO', 1, 1)), sinais());
  assert.deepEqual(a, { tipo: 'despachar', itens: [{ task: 'a', papel: 'correcao' }] });
});
test('correcao-em-curso-nao-repete', () => {
  const a = proximaAcao(plano(['a']), diario(ini('a'), con('a'), ver('a', 'REPROVADO', 1, 1), ini('a', 'correcao')), sinais({ vivos: 1 }));
  assert.equal(a.tipo, 'esperar');
});
test('correcao-concluida-volta-ao-revisor', () => {
  const a = proximaAcao(plano(['a']), diario(ini('a'), con('a'), ver('a', 'REPROVADO', 1, 1), ini('a', 'correcao'), con('a')), sinais());
  assert.deepEqual(a, { tipo: 'despachar', itens: [{ task: 'a', papel: 'revisor' }] });
});
test('concluida-sem-veredito-revisor', () => {
  assert.deepEqual(proximaAcao(plano(['a']), diario(ini('a'), con('a')), sinais()), { tipo: 'despachar', itens: [{ task: 'a', papel: 'revisor' }] });
});
test('revisor-em-curso-nao-repete', () => {
  assert.equal(proximaAcao(plano(['a']), diario(ini('a'), con('a'), ini('a', 'revisor')), sinais({ vivos: 1 })).tipo, 'esperar');
});
test('implementador-so-com-deps-integradas', () => {
  const p = plano(['a'], ['b', ['a']]);
  assert.deepEqual(proximaAcao(p, [], sinais()), { tipo: 'despachar', itens: [{ task: 'a', papel: 'implementador' }] });
  assert.equal(proximaAcao(p, diario(ini('a')), sinais({ vivos: 1 })).tipo, 'esperar');
  assert.deepEqual(proximaAcao(p, diario(...pronta('a')), sinais()), { tipo: 'despachar', itens: [{ task: 'b', papel: 'implementador' }] });
});
test('iniciada-nao-repete-implementador', () => {
  assert.equal(proximaAcao(plano(['a']), diario(ini('a')), sinais({ vivos: 1 })).tipo, 'esperar');
});
test('ordem-de-papeis-correcao-revisor-implementador', () => {
  const evs = diario(ini('r'), con('r'), ini('c'), con('c'), ver('c', 'REPROVADO', 1, 1));
  const a = proximaAcao(plano(['n'], ['r'], ['c']), evs, sinais());
  assert.deepEqual(a, { tipo: 'despachar', itens: [
    { task: 'c', papel: 'correcao' }, { task: 'r', papel: 'revisor' }, { task: 'n', papel: 'implementador' },
  ] });
});
test('paralelas-respeitam-slots', () => {
  const a = proximaAcao(plano(['a'], ['b'], ['c'], ['d']), [], sinais({ slots: 3, vivos: 1 }));
  assert.deepEqual(a, { tipo: 'despachar', itens: [{ task: 'a', papel: 'implementador' }, { task: 'b', papel: 'implementador' }] });
});
test('slots-negativo-nunca-despacha', () => {
  for (const s of [{ slots: 1, vivos: 3 }, { slots: 1, vivos: 1 }, { slots: 0, vivos: 0 }]) {
    assert.equal(proximaAcao(plano(['a']), [], sinais(s)).tipo, 'esperar', JSON.stringify(s));
  }
});
// teto
test('teto-independente-segue', () => {
  const a = proximaAcao(plano(['a'], ['b']), diario(...noTeto('a')), sinais());
  assert.deepEqual(a, { tipo: 'despachar', itens: [{ task: 'b', papel: 'implementador' }] });
});
test('teto-dependente-nao-integra: dependente espera a dependência integrada, direta ou transitiva (A9 r13)', () => {
  const p = plano(['a'], ['b', ['a']], ['c', ['b']]);
  assert.deepEqual(proximaAcao(p, diario(...noTeto('a')), sinais()), tetoDe('a'), 'b não despacha sem a integrada');
  const evs = diario(...noTeto('a'), ...aprovada('b'));
  assert.equal(podeIntegrar(p, evs, 'b'), false);
  assert.deepEqual(proximaAcao(p, evs, sinais()), tetoDe('a'), 'c também espera: dep aprovada não basta');
  const evs2 = diario(...noTeto('a'), ...aprovada('b'), ...aprovada('c'));
  assert.equal(podeIntegrar(p, evs2, 'c'), false, 'transitivo');
  assert.deepEqual(proximaAcao(p, evs2, sinais()), tetoDe('a'));
});
test('independente-segue-com-outra-no-teto: só a que não depende da task no teto despacha', () => {
  const p = plano(['a'], ['b'], ['c', ['a']]);
  assert.deepEqual(proximaAcao(p, diario(...noTeto('a')), sinais()), { tipo: 'despachar', itens: [{ task: 'b', papel: 'implementador' }] });
});
test('teto-transitivo-mesmo-com-elo-do-meio-integrado', () => {
  const p = plano(['a'], ['b', ['a']], ['c', ['b']]);
  assert.equal(podeIntegrar(p, diario(...noTeto('a'), ...pronta('b'), ...aprovada('c')), 'c'), false);
});
test('dependente-de-bloqueada-nao-aprovada-espera', () => {
  const p = plano(['a'], ['b', ['a']], ['c', ['b']]);
  const a = proximaAcao(p, diario(...noTeto('a'), ini('b')), sinais({ vivos: 1 }));
  assert.equal(a.tipo, 'esperar');
});
// teto como estado
const tetoDe = (t: string) => ({ tipo: 'parar', motivo: 'teto_rodadas', task: t });
const dono = (task: string): [TipoEvento, Record<string, unknown>] => ['task.reaberta', { task, origem: 'dono' }];
const retomada = (task: string): [TipoEvento, Record<string, unknown>] => ['task.reaberta', { task, origem: 'retomada' }];
/** GM-23 T5 (REQ-TETO-4, S17): a regra de segurança barrou o agente em voo; a task sai de voo sem gastar a retomada. */
const blq = (task: string, negacao = 'a guarda barrou o comando'): [TipoEvento, Record<string, unknown>] => ['task.bloqueada', { task, negacao }];
/** GM-14 T36 (FIEL-15): liberação pela Sombra, com o hash da decisão. */
const sombraLib = (task: string): [TipoEvento, Record<string, unknown>] => ['task.reaberta', { task, origem: 'sombra', hash: 'e'.repeat(64) }];
/** GM-14 T31 (FIEL-8 b): reentrega = `task.concluida` com `motivo`, sha novo. */
const ree = (task: string, motivo: unknown = 'gate', sha = 'abc2'): [TipoEvento, Record<string, unknown>] => ['task.concluida', { task, sha, motivo }];
const EVENTOS_AVULSOS: [string, [TipoEvento, Record<string, unknown>]][] = [
  ['iniciada.implementador', ini('a')], ['iniciada.revisor', ini('a', 'revisor')], ['iniciada.correcao', ini('a', 'correcao')],
  ['concluida', con('a')], ['aprovado r3', ver('a', 'APROVADO', 3)], ['aprovado r2 com achado', ver('a', 'APROVADO', 2, 1)],
  ['aprovado r1', ver('a', 'APROVADO', 1)], ['reprovado r1', ver('a', 'REPROVADO', 1, 1)], ['reprovado r3', ver('a', 'REPROVADO', 3, 1)],
  ['reprovado r2 duplicado', ver('a', 'REPROVADO', 2, 1)], ['retomada', retomada('a')],
];
test('tabela-K-transitivo-no-teto-nao-pousa: a(teto) -> b -> c com X atingido só resta o teto (5d, MAJOR 1)', () => {
  const p = plano(['a'], ['b', ['a']], ['c', ['b']]);
  assert.deepEqual(proximaAcao(p, diario(...noTeto('a')), sinais({ percent: 60 })), tetoDe('a'));
});
test('tabela-K-um-ancestral-no-teto-basta: c com ancestral no teto e outro integrado não é resto (5d)', () => {
  const p = plano(['a'], ['d'], ['c', ['a', 'd']]);
  assert.deepEqual(proximaAcao(p, diario(...noTeto('a'), ...pronta('d')), sinais({ percent: 60 })), tetoDe('a'));
});
test('diamante: c dep a integrada e b no teto não despacha, com e sem X atingido (A9, MAJOR 2)', () => {
  const p = plano(['a'], ['b'], ['c', ['a', 'b']]);
  const evs = diario(...pronta('a'), ...noTeto('b'));
  assert.deepEqual(proximaAcao(p, evs, sinais()), tetoDe('b'));
  assert.deepEqual(proximaAcao(p, evs, sinais({ percent: 60 })), tetoDe('b'));
});
test('teto-evento-avulso-mantem', () => {
  const p = plano(['a']);
  assert.deepEqual(proximaAcao(p, diario(...noTeto('a')), sinais()), tetoDe('a'));
  assert.deepEqual(proximaAcao(p, diario(...noTeto('a')), sinais({ percent: 60 })), tetoDe('a'), '(5d): só resta o teto, para sem pousar');
  for (const [nome, mais] of EVENTOS_AVULSOS) {
    const evs = diario(...noTeto('a'), mais);
    assert.deepEqual(proximaAcao(p, evs, sinais()), tetoDe('a'), nome);
    assert.deepEqual(estadoDe(evs), { estado: 'no_teto', rodada: 2 }, `${nome}: não conta rodada`);
    assert.equal(podeIntegrar(p, evs, 'a'), false, nome);
  }
});
test('teto-duplicata-veredito-mantem', () => {
  const p = plano(['a']);
  const evs = diario(...noTeto('a'), ver('a', 'REPROVADO', 2, 1), ver('a', 'REPROVADO', 2, 1));
  assert.deepEqual(proximaAcao(p, evs, sinais()), tetoDe('a'));
  assert.deepEqual(estadoDe(evs), { estado: 'no_teto', rodada: 2 });
  assert.deepEqual(proximaAcao(p, diario(...noTeto('a'), con('a'), con('a')), sinais()), tetoDe('a'));
  const malformado = diario(...noTeto('a'), ['review.veredito', { task: 'a', veredito: 'TALVEZ', rodada: 3, major: 0, blocker: 0 }]);
  assert.deepEqual(proximaAcao(p, malformado, sinais()), invalido, 'malformado segue inválido antes da tabela');
  assert.deepEqual(proximaAcao(p, diario(...noTeto('a'), ver('a', 'REPROVADO', -1, 0)), sinais()), invalido);
});
test('teto-depois-dono-libera', () => {
  const p = plano(['a']);
  const impl = { tipo: 'despachar', itens: [{ task: 'a', papel: 'implementador' }] };
  assert.deepEqual(proximaAcao(p, diario(...noTeto('a'), con('a'), dono('a')), sinais()), impl, 'teto, concluida, dono');
  for (const [nome, mais] of EVENTOS_AVULSOS) {
    assert.deepEqual(proximaAcao(p, diario(...noTeto('a'), mais, dono('a')), sinais()), impl, nome);
  }
  assert.deepEqual(estadoDe(diario(...noTeto('a'), con('a'), dono('a'))), { estado: 'pendente', rodada: 0 });
});
test('teto-integrada-invalida', () => {
  const p = plano(['a']);
  assert.deepEqual(proximaAcao(p, diario(...noTeto('a'), int('a')), sinais()), invalido);
  assert.deepEqual(proximaAcao(p, diario(...noTeto('a'), con('a'), int('a')), sinais()), invalido);
});
test('teto-aprovado-nao-integra', () => {
  const p = plano(['a']);
  for (const v of [ver('a', 'APROVADO', 3), ver('a', 'APROVADO', 2), ver('a', 'APROVADO', 1)]) {
    const evs = diario(...noTeto('a'), v);
    assert.equal(podeIntegrar(p, evs, 'a'), false);
    const a = proximaAcao(p, evs, sinais());
    assert.notEqual(a.tipo, 'integrar');
    assert.deepEqual(a, tetoDe('a'));
  }
});
test('teto-por-blocker-e-rodada-3-entra-no-teto', () => {
  assert.deepEqual(proximaAcao(plano(['a']), diario(...noTeto('a', 0, 1)), sinais()), tetoDe('a'));
  const r3 = diario(ini('a'), con('a'), ver('a', 'REPROVADO', 1, 1), ini('a', 'correcao'), con('a'), ver('a', 'REPROVADO', 2),
    ini('a', 'correcao'), con('a'), ver('a', 'REPROVADO', 3, 1));
  assert.deepEqual(proximaAcao(plano(['a']), r3, sinais()), tetoDe('a'));
});
test('dono-libera-teto', () => {
  const p = plano(['a']);
  const lib = diario(...noTeto('a'), dono('a'));
  assert.deepEqual(proximaAcao(p, lib, sinais()), { tipo: 'despachar', itens: [{ task: 'a', papel: 'implementador' }] });
  assert.deepEqual(proximaAcao(p, diario(...noTeto('a'), dono('a'), ...aprovada('a')), sinais()), { tipo: 'integrar', tasks: ['a'] }, 'mesma rodada 1 de antes não colide');
  assert.deepEqual(proximaAcao(p, diario(...noTeto('a'), dono('a'), ...pronta('a')), sinais()), { tipo: 'concluir' });
});
test('dono-zera-as-rodadas', () => {
  const p = plano(['a']);
  const r1 = diario(...noTeto('a'), dono('a'), ini('a'), con('a'), ver('a', 'REPROVADO', 1, 1));
  assert.deepEqual(proximaAcao(p, r1, sinais()), { tipo: 'despachar', itens: [{ task: 'a', papel: 'correcao' }] });
  assert.deepEqual(proximaAcao(p, diario(...noTeto('a'), dono('a'), ...noTeto('a')), sinais()), tetoDe('a'), 'teto de novo');
});
test('teto-em-dep-transitiva-apos-dono-libera', () => {
  const p = plano(['a'], ['b', ['a']], ['c', ['b']]);
  const base = [...noTeto('a'), ...aprovada('b'), ...aprovada('c')];
  const lib = diario(...base, dono('a'));
  assert.deepEqual(proximaAcao(p, lib, sinais()), { tipo: 'despachar', itens: [{ task: 'a', papel: 'implementador' }] });
  assert.equal(podeIntegrar(p, lib, 'b'), false);
  assert.equal(podeIntegrar(p, lib, 'c'), false);
  const prontaA = diario(...base, dono('a'), ...pronta('a'));
  assert.equal(podeIntegrar(p, prontaA, 'b'), true);
  assert.equal(podeIntegrar(p, prontaA, 'c'), false);
  const depsSoltas = diario(...noTeto('a'), ...aprovada('b'), dono('a'), ini('a'));
  assert.equal(proximaAcao(p, depsSoltas, sinais({ vivos: 1 })).tipo, 'esperar', 'c não nasce com o teto liberado');
});
test('dono-sem-rodada-anterior-nao-muda-nada', () => {
  assert.deepEqual(proximaAcao(plano(['a']), diario(dono('a')), sinais()), { tipo: 'despachar', itens: [{ task: 'a', papel: 'implementador' }] });
  // GM-23 T5 (S6): `reaberta.dono` em voo volta ao destino da retomada (`pendente`), mas não gasta a retomada: a 1ª órfã seguinte ainda é `retomar`
  assert.deepEqual(proximaAcao(plano(['a']), diario(ini('a'), dono('a')), sinais()), { tipo: 'despachar', itens: [{ task: 'a', papel: 'implementador' }] }, 'dono em voo volta a pendente');
  assert.deepEqual(proximaAcao(plano(['a']), diario(ini('a'), dono('a'), ini('a')), sinais()), { tipo: 'retomar', task: 'a' }, 'dono não conta como retomada');
  assert.deepEqual(proximaAcao(plano(['a']), diario(...aprovada('a'), dono('a')), sinais()), { tipo: 'integrar', tasks: ['a'] });
  assert.deepEqual(proximaAcao(plano(['a']), diario(...pronta('a'), dono('a')), sinais()), { tipo: 'concluir' });
});
// aprovado com achado e vereditos opostos
test('aprovado-com-achado-invalida', () => {
  for (const [m, b] of [[1, 0], [0, 1]]) {
    const evs = diario(ini('a'), con('a'), ver('a', 'APROVADO', 1, m, b));
    assert.deepEqual(proximaAcao(plano(['a']), evs, sinais()), invalido);
    assert.equal(podeIntegrar(plano(['a']), evs, 'a'), false);
  }
});
test('vereditos-opostos-mesma-rodada-invalida', () => {
  const p = plano(['a']);
  assert.deepEqual(proximaAcao(p, diario(ini('a'), con('a'), ver('a', 'REPROVADO', 1, 2), ver('a', 'APROVADO', 1)), sinais()), invalido);
  assert.deepEqual(proximaAcao(p, diario(ini('a'), con('a'), ver('a', 'APROVADO', 1), ver('a', 'REPROVADO', 1, 1)), sinais()), invalido);
  assert.deepEqual(proximaAcao(p, diario(...noTeto('a'), ver('a', 'APROVADO', 2)), sinais()), tetoDe('a'), 'no teto o veredito é avulso e mantém');
  assert.deepEqual(proximaAcao(p, diario(ini('a'), con('a'), ver('a', 'REPROVADO', 1, 1), ver('a', 'APROVADO', 2), ver('a', 'APROVADO', 1)), sinais()), invalido, 'oposto com rodada maior no meio');
});
test('vereditos-opostos-com-correcao-entre-valem', () => {
  const p = plano(['a']);
  const corrigida = [ini('a'), con('a'), ver('a', 'REPROVADO', 1, 1), ini('a', 'correcao'), con('a'), ver('a', 'APROVADO', 2)];
  assert.deepEqual(proximaAcao(p, diario(...corrigida), sinais()), { tipo: 'integrar', tasks: ['a'] });
  assert.deepEqual(proximaAcao(p, diario(ini('a'), con('a'), ver('a', 'APROVADO', 1), ver('a', 'APROVADO', 1)), sinais()), invalido, 'aprovada não tem aresta de veredito');
  const outra = diario(ini('a'), ini('b'), con('a'), con('b'), ver('a', 'REPROVADO', 1, 1), ver('b', 'APROVADO', 1));
  assert.notDeepEqual(proximaAcao(plano(['a'], ['b']), outra, sinais()), invalido, 'por task');
});
// retomada
test('retomada-recomeca-iniciada-sem-concluida', () => {
  assert.deepEqual(proximaAcao(plano(['a']), diario(ini('a'), retomada('a')), sinais()), { tipo: 'despachar', itens: [{ task: 'a', papel: 'implementador' }] });
  assert.equal(proximaAcao(plano(['a']), diario(ini('a'), retomada('a'), ini('a')), sinais({ vivos: 1 })).tipo, 'esperar');
});
test('retomada-nao-libera-teto', () => {
  assert.deepEqual(proximaAcao(plano(['a']), diario(...noTeto('a'), retomada('a')), sinais()), tetoDe('a'));
  assert.equal(podeIntegrar(plano(['a']), diario(...noTeto('a'), retomada('a'), ver('a', 'APROVADO', 3)), 'a'), false);
});
test('retomada-nao-apaga-concluida-nem-veredito', () => {
  assert.deepEqual(proximaAcao(plano(['a']), diario(ini('a'), con('a'), retomada('a')), sinais()), { tipo: 'despachar', itens: [{ task: 'a', papel: 'revisor' }] });
  const r2 = [ini('a'), con('a'), ver('a', 'REPROVADO', 1, 1), ini('a', 'correcao'), con('a'), ver('a', 'REPROVADO', 2)];
  assert.deepEqual(proximaAcao(plano(['a']), diario(...r2, retomada('a')), sinais()), { tipo: 'parar', motivo: 'nao_conseguiu', task: 'a' });
  assert.deepEqual(proximaAcao(plano(['a']), diario(...pronta('a'), retomada('a')), sinais()), { tipo: 'concluir' });
});
test('reaberta-invalida', () => {
  // task fora do plano ou sem `task` segue derrubando o diário; origem fora da lista numa task do plano afeta só ela (GM-15 T25, REQ-HIG-1 D: ver `reaberta-invalida-gravada-afeta-so-a-task`)
  for (const d of [{ task: 'zz', origem: 'dono' }, { task: 'zz', origem: 'retomada' }, { origem: 'dono' }]) {
    assert.deepEqual(proximaAcao(plano(['a']), diario(['task.reaberta', d]), sinais()), invalido, JSON.stringify(d));
  }
  for (const d of [{ task: 'a' }, { task: 'a', origem: 'orquestrador' }]) {
    assert.deepEqual(proximaAcao(plano(['a']), diario(['task.reaberta', d]), sinais()), { tipo: 'parar', motivo: 'nao_conseguiu', task: 'a' }, JSON.stringify(d));
  }
});
// integrada sem aprovação
test('integrada-sem-aprovacao-invalida', () => {
  const p = plano(['a']);
  const casos = [
    [int('a')],
    [ini('a'), con('a'), ver('a', 'REPROVADO', 1, 1), int('a')],
    [ini('a'), con('a'), int('a')],
    noTeto('a').concat([int('a')]),
    noTeto('a').concat([con('a'), ver('a', 'APROVADO', 3), int('a')]),
    [...aprovada('a'), con('a'), int('a')],
  ];
  for (const c of casos) {
    assert.deepEqual(proximaAcao(p, diario(...c), sinais()), invalido, JSON.stringify(c));
  }
});
// (8)
test('concluir-exige-todas-integradas', () => {
  const p = plano(['a'], ['b']);
  assert.deepEqual(proximaAcao(p, diario(...pronta('a'), ...pronta('b')), sinais()), { tipo: 'concluir' });
  assert.notEqual(proximaAcao(p, diario(...pronta('a'), ...aprovada('b')), sinais()).tipo, 'concluir');
  assert.notEqual(proximaAcao(p, diario(...pronta('a')), sinais()).tipo, 'concluir');
  assert.deepEqual(proximaAcao(p, diario(...pronta('a'), ...noTeto('b')), sinais()), { tipo: 'parar', motivo: 'teto_rodadas', task: 'b' });
  assert.deepEqual(proximaAcao(p, diario(...pronta('a'), ini('b')), sinais()), { tipo: 'retomar', task: 'b' });
});
// (9)
test('nada-a-fazer-vivos-espera', () => {
  assert.equal(proximaAcao(plano(['a']), diario(...noTeto('a')), sinais({ vivos: 1 })).tipo, 'esperar');
});
test('nada-a-fazer-no-teto-para-com-a-task', () => {
  assert.deepEqual(proximaAcao(plano(['a']), diario(...noTeto('a')), sinais()), { tipo: 'parar', motivo: 'teto_rodadas', task: 'a' });
  assert.deepEqual(proximaAcao(plano(['a']), diario(...noTeto('a', 0, 1)), sinais()), { tipo: 'parar', motivo: 'teto_rodadas', task: 'a' });
});
test('rodada-2-reprovada-sem-major-nao-e-teto', () => {
  assert.deepEqual(proximaAcao(plano(['a']), diario(...noTeto('a', 0, 0)), sinais()), { tipo: 'parar', motivo: 'nao_conseguiu', task: 'a' });
});
test('orfa-sem-vivos-para-sem-silencio: 1ª vez retomar, 2ª nao_conseguiu', () => {
  assert.deepEqual(proximaAcao(plano(['a']), diario(ini('a')), sinais()), { tipo: 'retomar', task: 'a' });
  assert.deepEqual(proximaAcao(plano(['a']), diario(ini('a'), retomada('a'), ini('a')), sinais()), { tipo: 'parar', motivo: 'nao_conseguiu', task: 'a' });
});
// tabela de estados e transições (rodada 3)
type Par = [TipoEvento, Record<string, unknown>];
/** GM-15 T5: `task.fora` e a volta de `fora`, como o diário os grava (forma de `formas.ts`). */
const fora = (task: string, como: 'adiada' | 'cortada' = 'adiada', origem = 'dono'): Par => ['task.fora', { task, como, motivo: 'm', origem, ...(origem === 'sombra' ? { fonte: 'spec:1' } : {}) }];
const reabFora = (task: string, origem = 'dono'): Par => ['task.reaberta', { task, origem, fonte: 'f', de: 'fora' }];
const corrigida = (rodada: number, major = 1): Par[] => [ini('a', 'correcao'), con('a'), ver('a', 'REPROVADO', rodada, major)];
/** Eventos que levam uma task 'a' ao estado, dado quantos vereditos já houve (só concluida e em_revisao variam). */
const PREFIXO: Record<EstadoTask, (anterior: number) => { evs: Par[]; rodada: number }> = {
  pendente: () => ({ evs: [], rodada: 0 }),
  implementando: () => ({ evs: [ini('a')], rodada: 0 }),
  concluida: (n) => ({ evs: n === 0 ? [ini('a'), con('a')] : [ini('a'), con('a'), ver('a', 'REPROVADO', 1, 1), ini('a', 'correcao'), con('a')], rodada: n }),
  em_revisao: (n) => ({ evs: [...PREFIXO.concluida(n).evs, ini('a', 'revisor')], rodada: n }),
  reprovada: () => ({ evs: [ini('a'), con('a'), ver('a', 'REPROVADO', 1, 1)], rodada: 1 }),
  corrigindo: () => ({ evs: [ini('a'), con('a'), ver('a', 'REPROVADO', 1, 1), ini('a', 'correcao')], rodada: 1 }),
  aprovada: () => ({ evs: aprovada('a'), rodada: 1 }),
  no_teto: () => ({ evs: noTeto('a'), rodada: 2 }),
  integrada: () => ({ evs: pronta('a'), rodada: 1 }),
  adiada: () => ({ evs: [fora('a', 'adiada')], rodada: 0 }),
  cortada: () => ({ evs: [fora('a', 'cortada')], rodada: 0 }),
};
/** Um evento por chave; o veredito declara a rodada que o redutor espera, para só a aresta decidir. */
function eventoDaChave(chave: ChaveEvento, rodadaAtual: number): Par {
  const proxima = rodadaAtual + 1;
  switch (chave) {
    case 'iniciada.implementador': return ini('a');
    case 'iniciada.revisor': return ini('a', 'revisor');
    case 'iniciada.correcao': return ini('a', 'correcao');
    case 'task.concluida': return con('a');
    case 'task.integrada': return int('a');
    case 'veredito.aprovado': return ver('a', 'APROVADO', proxima);
    case 'veredito.aprovado.com_achado': return ver('a', 'APROVADO', proxima, 1);
    case 'veredito.reprovado.r1': return ver('a', 'REPROVADO', 1, 1);
    case 'veredito.reprovado.teto': return ver('a', 'REPROVADO', proxima, 1);
    case 'veredito.reprovado.sem_achado': return ver('a', 'REPROVADO', proxima);
    case 'reaberta.retomada': return retomada('a');
    case 'reaberta.dono': return dono('a');
    case 'reaberta.sombra': return sombraLib('a');
    case 'concluida.reentrega': return ree('a');
    case 'fora.adiada': return fora('a', 'adiada');
    case 'fora.cortada': return fora('a', 'cortada');
    case 'reaberta.fora': return reabFora('a');
    case 'bloqueada': return blq('a');
  }
}
/** Oráculo independente: a tabela escrita por extenso, uma aresta por linha. Alterar `TRANSICOES` exige alterar isto. */
const ARESTAS = `
pendente iniciada.implementador implementando
pendente reaberta.retomada pendente
pendente reaberta.dono pendente
implementando task.concluida concluida
implementando reaberta.retomada pendente
implementando reaberta.dono pendente
implementando bloqueada pendente
concluida iniciada.revisor em_revisao
concluida veredito.aprovado aprovada
concluida veredito.reprovado.r1 reprovada
concluida veredito.reprovado.teto no_teto
concluida veredito.reprovado.sem_achado reprovada
concluida reaberta.retomada concluida
concluida reaberta.dono concluida
concluida concluida.reentrega concluida
em_revisao veredito.aprovado aprovada
em_revisao veredito.reprovado.r1 reprovada
em_revisao veredito.reprovado.teto no_teto
em_revisao veredito.reprovado.sem_achado reprovada
em_revisao reaberta.retomada concluida
em_revisao reaberta.dono concluida
reprovada iniciada.correcao corrigindo
reprovada reaberta.retomada reprovada
reprovada reaberta.dono reprovada
corrigindo task.concluida concluida
corrigindo reaberta.retomada reprovada
corrigindo reaberta.dono reprovada
corrigindo bloqueada reprovada
aprovada task.integrada integrada
aprovada reaberta.retomada aprovada
aprovada reaberta.dono aprovada
aprovada concluida.reentrega concluida
no_teto iniciada.implementador no_teto
no_teto iniciada.revisor no_teto
no_teto iniciada.correcao no_teto
no_teto task.concluida no_teto
no_teto veredito.aprovado no_teto
no_teto veredito.aprovado.com_achado no_teto
no_teto veredito.reprovado.r1 no_teto
no_teto veredito.reprovado.teto no_teto
no_teto veredito.reprovado.sem_achado no_teto
no_teto reaberta.retomada no_teto
no_teto reaberta.dono pendente
no_teto reaberta.sombra pendente
integrada reaberta.retomada integrada
integrada reaberta.dono integrada
pendente fora.adiada adiada
pendente fora.cortada cortada
concluida fora.adiada adiada
concluida fora.cortada cortada
reprovada fora.adiada adiada
reprovada fora.cortada cortada
aprovada fora.adiada adiada
aprovada fora.cortada cortada
no_teto fora.adiada adiada
no_teto fora.cortada cortada
adiada reaberta.fora pendente
cortada reaberta.fora pendente
`.trim().split('\n').map((l) => l.split(' ') as [EstadoTask, ChaveEvento, EstadoTask]);
const alvoEsperado = (estado: EstadoTask, chave: ChaveEvento): EstadoTask | undefined => ARESTAS.find(([e, c]) => e === estado && c === chave)?.[2];
test('tabela-igual-ao-oraculo-escrito-por-extenso', () => {
  const real = Object.entries(TRANSICOES).flatMap(([e, arestas]) => Object.entries(arestas).map(([c, a]) => `${e} ${c} ${a}`));
  assert.deepEqual(real.sort(), ARESTAS.map((a) => a.join(' ')).sort());
});
test('tabela-cobre-todos-os-estados-e-aponta-so-para-eles', () => {
  const estados = Object.keys(TRANSICOES);
  assert.deepEqual(Object.keys(PREFIXO).sort(), [...estados].sort());
  for (const [estado, arestas] of Object.entries(TRANSICOES)) {
    for (const [chave, alvo] of Object.entries(arestas)) {
      assert.ok(estados.includes(alvo), `${estado} --${chave}--> ${alvo}`);
      assert.ok((CHAVES_DE_EVENTO as readonly string[]).includes(chave), chave);
    }
  }
});
for (const estado of Object.keys(TRANSICOES) as EstadoTask[]) {
  for (const chave of CHAVES_DE_EVENTO) {
    const esperado = alvoEsperado(estado, chave);
    test(`tabela ${estado} x ${chave} => ${esperado ?? 'invalido'}`, () => {
      const anterior = chave === 'veredito.reprovado.teto' || chave === 'veredito.reprovado.sem_achado' ? 1 : 0;
      const { evs, rodada } = PREFIXO[estado](anterior);
      const chegou = estadoDe(diario(...evs));
      assert.equal('invalido' in chegou ? chegou.invalido : chegou.estado, estado, 'o prefixo leva ao estado');
      const r = estadoDe(diario(...evs, eventoDaChave(chave, rodada)));
      if (esperado === undefined) assert.ok('invalido' in r, JSON.stringify(r));
      else {
        // FIEL-8 b2: a reentrega sobre `aprovada` anula o APROVADO (rodada − 1); em `concluida` (b1) a rodada fica.
        const anulada = chave === 'concluida.reentrega' && estado === 'aprovada';
        assert.deepEqual(r, { estado: esperado, rodada: esperado === 'pendente' ? 0 : chave.startsWith('veredito.') && estado !== 'no_teto' ? rodada + 1 : anulada ? rodada - 1 : rodada });
      }
    });
  }
}
test('estadoDe-rejeita-evento-que-nao-e-de-task', () => {
  assert.ok('invalido' in estadoDe(diario(ci(true))));
  assert.deepEqual(estadoDe([]), { estado: 'pendente', rodada: 0 });
});
test('estadoDe-dono-zera-rodada-e-so-ele', () => {
  assert.deepEqual(estadoDe(diario(...noTeto('a'))), { estado: 'no_teto', rodada: 2 });
  assert.deepEqual(estadoDe(diario(...noTeto('a'), dono('a'))), { estado: 'pendente', rodada: 0 });
  assert.deepEqual(estadoDe(diario(...noTeto('a'), retomada('a'))), { estado: 'no_teto', rodada: 2 });
  assert.deepEqual(estadoDe(diario(ini('a'), con('a'), ver('a', 'REPROVADO', 1, 1), dono('a'))), { estado: 'reprovada', rodada: 1 });
});
test('pausa-revisor-retoma', () => {
  const p = plano(['a']);
  const morto = [ini('a'), con('a'), ini('a', 'revisor')];
  const pausa: Par = ['loop.pausa', {}];
  assert.deepEqual(proximaAcao(p, diario(...morto, pausa), sinais()), { tipo: 'retomar', task: 'a' }, 'sem reabertura pede retomar');
  assert.deepEqual(proximaAcao(p, diario(...morto, pausa, retomada('a')), sinais()), { tipo: 'despachar', itens: [{ task: 'a', papel: 'revisor' }] });
  const r2 = [ini('a'), con('a'), ver('a', 'REPROVADO', 1, 1), ...corrigida(2, 0).slice(0, 2), ini('a', 'revisor'), pausa, retomada('a')];
  assert.deepEqual(proximaAcao(p, diario(...r2), sinais()), { tipo: 'despachar', itens: [{ task: 'a', papel: 'revisor' }] }, 'rodada 2');
  // GM-23 T5 (S6): `reaberta.dono` em voo devolve a task ao destino da retomada (`concluida`), mas não a gasta: o revisor que morrer de novo ainda é retomável
  assert.deepEqual(proximaAcao(p, diario(...morto, pausa, dono('a')), sinais()), { tipo: 'despachar', itens: [{ task: 'a', papel: 'revisor' }] }, 'dono em voo volta a concluida');
  assert.deepEqual(proximaAcao(p, diario(...morto, pausa, dono('a'), ini('a', 'revisor')), sinais()), { tipo: 'retomar', task: 'a' }, 'dono não é retomada');
});
test('pausa-correcao-retoma', () => {
  const p = plano(['a']);
  const morta = [ini('a'), con('a'), ver('a', 'REPROVADO', 1, 1), ini('a', 'correcao')];
  assert.deepEqual(proximaAcao(p, diario(...morta), sinais()), { tipo: 'retomar', task: 'a' });
  assert.deepEqual(proximaAcao(p, diario(...morta, retomada('a')), sinais()), { tipo: 'despachar', itens: [{ task: 'a', papel: 'correcao' }] });
  assert.equal(proximaAcao(p, diario(...morta, retomada('a')), sinais({ vivos: 1 })).tipo, 'despachar', 'a tabela não olha vivos: quem grava a reabertura decide');
});
test('aprovado-sem-commit-invalido', () => {
  const p = plano(['a']);
  const semCommit = [
    [ini('a'), con('a'), ver('a', 'REPROVADO', 1, 2), ver('a', 'APROVADO', 2)],
    [ini('a'), con('a'), ver('a', 'REPROVADO', 1, 2), ini('a', 'correcao'), retomada('a'), ver('a', 'APROVADO', 2)],
    [ini('a'), con('a'), ver('a', 'REPROVADO', 1, 2), ini('a', 'correcao'), ver('a', 'APROVADO', 2)],
  ];
  for (const evs of semCommit) {
    assert.deepEqual(proximaAcao(p, diario(...evs), sinais()), invalido, JSON.stringify(evs));
    assert.equal(podeIntegrar(p, diario(...evs), 'a'), false);
  }
  assert.deepEqual(proximaAcao(p, diario(ini('a'), con('a'), ver('a', 'REPROVADO', 1, 2), ...corrigida(2, 0).slice(0, 2), ver('a', 'APROVADO', 2)), sinais()), { tipo: 'integrar', tasks: ['a'] }, 'com commit novo vale');
});
test('vizinho-duas-sessoes-na-mesma-task', () => {
  const p = plano(['a']);
  const i = ev(1, '2026-11-03T00:00:01.000Z', 's1', ...ini('a'));
  const c = ev(2, '2026-11-03T00:00:03.000Z', 's1', ...con('a'));
  const v = ev(1, '2026-11-03T00:00:02.000Z', 's2', ...ver('a', 'APROVADO', 1));
  assert.deepEqual(proximaAcao(p, [i, c, v], sinais()), invalido, 'veredito de s2 intercala antes do commit de s1');
  const v2 = ev(1, '2026-11-03T00:00:04.000Z', 's2', ...ver('a', 'APROVADO', 1));
  assert.deepEqual(proximaAcao(p, [v2, i, c], sinais()), { tipo: 'integrar', tasks: ['a'] }, 'ordem de entrada entre sessões não importa');
});
test('vizinho-rodada-3-apos-dono', () => {
  const p = plano(['a']);
  const apos = (...mais: Par[]) => diario(...noTeto('a'), dono('a'), ...mais);
  assert.deepEqual(proximaAcao(p, apos(ini('a'), con('a'), ver('a', 'REPROVADO', 3, 1)), sinais()), invalido);
  assert.deepEqual(proximaAcao(p, apos(ini('a'), con('a'), ver('a', 'REPROVADO', 1, 1)), sinais()), { tipo: 'despachar', itens: [{ task: 'a', papel: 'correcao' }] });
});
test('vizinho-invalido-em-uma-task-nao-vira-concluir-em-outra', () => {
  const p = plano(['a'], ['b']);
  const evs = diario(...pronta('b'), int('a'));
  assert.deepEqual(proximaAcao(p, evs, sinais()), invalido);
  assert.equal(podeIntegrar(p, diario(...aprovada('b'), int('a')), 'b'), false);
});
test('vizinho-plano-vazio-segue-parar', () => {
  assert.deepEqual(proximaAcao(plano(), [], sinais()), { tipo: 'parar', motivo: 'nao_conseguiu' });
  assert.deepEqual(proximaAcao(plano(), [], sinais({ vivos: 2 })), { tipo: 'parar', motivo: 'nao_conseguiu' });
});
// pureza
test('pura-mesma-entrada-mesma-saida-sem-mutar', () => {
  const p = plano(['a'], ['b']);
  const evs = diario(...aprovada('a'));
  const s = sinais();
  const antes = JSON.stringify([p, evs, s]);
  assert.deepEqual(proximaAcao(p, evs, s), proximaAcao(p, evs, s));
  assert.equal(JSON.stringify([p, evs, s]), antes);
});
test('fonte-sem-node-nem-relogio', () => {
  const fonte = readFileSync(new URL('../src/loop.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(fonte, /node:|Date\.now|new Date|Math\.random|process\./);
});

// ===================================================================================================================
// GM-11 T6: congelar por REQ (REQ-EME-2, REQ-ENT-1 cláusula 4b). Tabela e decisões: sombra-p1b.md, Task 6.
// ===================================================================================================================
const TS_BASE = Date.UTC(2026, 10, 9, 12, 0, 0);
const tsN = (n: number): string => new Date(TS_BASE + n * 1000).toISOString();
/** Diário das tasks: sessão `loop`, seq e ts crescentes (ts a partir de 0 s). */
const diarioT = (...evs: [TipoEvento, Record<string, unknown>][]): Evento[] =>
  evs.map(([tipo, dados], i) => ev(i + 1, tsN(i), 'loop', tipo, dados));
const DADOS_PROP = { diff: 'd', fato: 'f', alternativa: 'a', evidencia: 'e', causa: 'tecnica' };
/** `emenda.proposta` na sessão fixa `emendas`; `n` = segundos a partir de TS_BASE (default: depois de qualquer diário de teste). */
const prop = (seq: number, req: string, extra: Record<string, unknown> = {}, n = 100 + seq, sessao = 'emendas'): Evento =>
  ev(seq, tsN(n), sessao, 'emenda.proposta', { req, ...DADOS_PROP, ...extra });
const julga = (seq: number, tipo: 'spec.emendada' | 'emenda.rejeitada', proposta_seq: unknown, n = 200 + seq, sessao = 'dono-s', origem: unknown = 'dono'): Evento =>
  ev(seq, tsN(n), sessao, tipo, { proposta_seq, origem });
const T = (id: string, deps: string[], reqs?: string[]) => ({ id, deps, arquivos: [`${id}.ts`], ...(reqs === undefined ? {} : { reqs }) });
const planoR = (...tasks: ReturnType<typeof T>[]): Plano => ({ entrega: 'GM-11', tasks });
const exigeProd = (p: Plano, extra: Record<string, unknown> = {}): Plano => ({ ...p, politica_entrega: { exige_prod: true, ...extra } });

// --- tasksCongeladas
test('tasks-congeladas-por-req-exato-e-dependentes', () => {
  const p = planoR(T('T1', [], ['REQ-A-1']), T('T2', ['T1'], ['REQ-B-1']), T('T3', [], ['REQ-C-1']));
  const c = tasksCongeladas(p, [prop(1, 'REQ-A-1', { task: 'T1' })]);
  assert.deepEqual([...c].sort(), ['T1', 'T2']);
});
test('congela-por-req-nao-por-task-da-proposta', () => {
  // a proposta cita `task: T2`, mas o REQ só está em T1.reqs: congela T1, não T2
  const p = planoR(T('T1', [], ['REQ-A-1']), T('T2', [], ['REQ-B-1']));
  const c = tasksCongeladas(p, [prop(1, 'REQ-A-1', { task: 'T2' })]);
  assert.deepEqual([...c], ['T1']);
});
test('congela-req-exato', () => {
  const p = planoR(T('T1', [], ['REQ-A-10']), T('T2', [], ['REQ-A-1']));
  assert.deepEqual([...tasksCongeladas(p, [prop(1, 'REQ-A-1')])], ['T2']);
  assert.deepEqual([...tasksCongeladas(p, [prop(1, 'REQ-A-10')])], ['T1']);
});
test('task-sem-reqs-nao-congela', () => {
  const p = planoR(T('T1', []), T('T2', [], []), T('T3', [], ['REQ-A-1']));
  assert.deepEqual([...tasksCongeladas(p, [prop(1, 'REQ-A-1')])], ['T3']);
});
test('congela-dependente-transitivo', () => {
  const p = planoR(T('T1', [], ['REQ-A-1']), T('T2', ['T1']), T('T3', ['T2']), T('T4', []));
  assert.deepEqual([...tasksCongeladas(p, [prop(1, 'REQ-A-1', { task: 'T1' })])].sort(), ['T1', 'T2', 'T3']);
});
test('dependente-de-integrada-congelada-congela', () => {
  // GM-15 T10 (REQ-EME-3 A): a integrada não congela e não propaga; o dependente não integrado só congela por REQ/arquivo próprio ou por direta não integrada
  const p = planoR(T('T1', [], ['REQ-A-1']), T('T2', ['T1']));
  const evs = [...diarioT(...pronta('T1')), prop(1, 'REQ-A-1')];
  assert.deepEqual([...tasksCongeladas(p, evs)], []);
});

// --- GM-15 T10 (REQ-EME-3 A): congelamento mínimo
const TA = (id: string, deps: string[], reqs: string[], arquivos: string[]) => ({ id, deps, arquivos, reqs });
test('congela-so-nao-integradas', () => {
  const p = planoR(T('T1', [], ['REQ-A-1']), T('T2', [], ['REQ-A-1']), T('T3', ['T2']), T('T4', []));
  const evs = [...diarioT(...pronta('T1')), prop(1, 'REQ-A-1', { task: 'T2' })];
  assert.deepEqual([...tasksCongeladas(p, evs)].sort(), ['T2', 'T3'], 'T1 integrada fora; T2 direta e T3 dependente não integrada dentro');
});
test('congela-por-arquivo-comum', () => {
  const p = planoR(TA('T1', [], ['REQ-X-1'], ['a.ts', 'b.ts']), TA('T2', ['T1'], ['REQ-X-2'], ['c.ts']), TA('T3', [], ['REQ-X-3'], ['d.ts']), TA('T4', [], ['REQ-X-4'], ['b.ts']));
  const evs = [prop(1, 'REQ-Z-9', { task: 'T3', arquivos: ['b.ts'] })];
  assert.deepEqual([...tasksCongeladas(p, evs)].sort(), ['T1', 'T2', 'T4'], 'b.ts em T1 e T4; T2 depende de T1; T3 (a task citada) não tem b.ts');
});
test('sem-task-sem-arquivos-so-diretas', () => {
  const p = planoR(T('T1', [], ['REQ-A-1']), T('T2', ['T1'], ['REQ-B-1']), T('T3', ['T2']));
  assert.deepEqual([...tasksCongeladas(p, [prop(1, 'REQ-A-1')])], ['T1'], 'sem --task e sem --arquivos não propaga às dependentes');
});
test('integrada-nao-propaga', () => {
  // T1 (REQ) integrada; T2 depende dela e T3 de T2: nada congela. T4 direta não integrada: T5 (dependente) congela, T6 (integrada) não
  const p = planoR(T('T1', [], ['REQ-A-1']), T('T2', ['T1']), T('T3', ['T2']), T('T4', [], ['REQ-A-1']), T('T5', ['T4']), T('T6', ['T4']));
  const evs = [...diarioT(...pronta('T1'), ...pronta('T6')), prop(1, 'REQ-A-1', { task: 'T4' })];
  assert.deepEqual([...tasksCongeladas(p, evs)].sort(), ['T4', 'T5']);
});
test('congela-por-arquivo-comum-integrada-fora', () => {
  const p = planoR(TA('T1', [], ['REQ-X-1'], ['b.ts']), TA('T2', [], ['REQ-X-2'], ['b.ts']));
  const evs = [...diarioT(...pronta('T1')), prop(1, 'REQ-Z-9', { task: 'T2', arquivos: ['b.ts'] })];
  assert.deepEqual([...tasksCongeladas(p, evs)], ['T2']);
});
test('replay-s7-plano-da-gm14', () => {
  // plano real da GM-14 (58 tasks, tracked); nada integrado: sem --task/--arquivos congela exatamente as diretas pelo REQ
  const real = JSON.parse(readFileSync(join(fileURLToPath(new URL('.', import.meta.url)), '../../../../.harness/entregas/GM-14/plano.json'), 'utf8')) as Plano;
  assert.equal(real.tasks.length, 58);
  const diretas = real.tasks.filter((t) => (t.reqs ?? []).includes('REQ-DIA-1')).map((t) => t.id);
  assert.equal(diretas.length, 10);
  assert.deepEqual([...tasksCongeladas(real, [prop(1, 'REQ-DIA-1')])].sort(), [...diretas].sort());
  // S7 seq 71 (REQ-DIA-1): tudo integrado menos uma direta ⇒ 1 task congelada (a regra antiga congelava as integradas e os dependentes: >= 56)
  const resto = real.tasks.filter((t) => t.id !== diretas[0]).flatMap((t) => pronta(t.id));
  const evs = [...diarioT(...resto), prop(1, 'REQ-DIA-1')];
  assert.deepEqual([...tasksCongeladas(real, evs)], [diretas[0]]);
});
// --- GM-23 T6 (REQ-EME-1, S3): âncora `task:<id>` sem REQ
/** `emenda.proposta` ancorada na task, sem `req`. */
const propT = (seq: number, task: string, extra: Record<string, unknown> = {}, n = 100 + seq): Evento =>
  ev(seq, tsN(n), 'emendas', 'emenda.proposta', { task, ...DADOS_PROP, ...extra });
test('emenda-task-congela-sem-arquivos: a proposta `task:T6` sem --arquivos congela a própria T6 (e as dependentes), não as outras', () => {
  const p = planoR(T('T6', []), T('T7', ['T6']), T('T8', []), T('T9', [], ['REQ-A-1']));
  assert.deepEqual([...tasksCongeladas(p, [propT(1, 'T6')])].sort(), ['T6', 'T7'], 'T8 e T9 ficam livres');
  // task integrada nunca congela, mesmo ancorada
  assert.deepEqual([...tasksCongeladas(planoR(T('T6', []), T('T8', [])), [...diarioT(...pronta('T6')), propT(1, 'T6')])], []);
  // a âncora de task NÃO congela por `reqs` alheios: o REQ da task T9 não é a chave
  assert.deepEqual([...tasksCongeladas(p, [propT(1, 'T8')])].sort(), ['T8'], 'só a T8');
});
test('emenda-task-congela-reporta-a-aberta-sem-undefined: `esperar.propostas` traz a âncora, nunca `undefined`', () => {
  const p = planoR(T('T6', []));
  const a = proximaAcaoNucleo(p, [propT(1, 'T6')], {});
  assert.equal(a.tipo, 'esperar');
  assert.equal(JSON.stringify(a).includes('undefined'), false);
  assert.deepEqual((a as { propostas?: unknown[] }).propostas, [{ seq: 1, req: 'task:T6' }], 'o rótulo da âncora no campo que os leitores já usam');
});
test('tasksIntegradas (emenda 4): só o estado derivado `integrada`; cortada, adiada, aprovada, pendente não; diário que não projeta ⇒ vazio', () => {
  const p = planoR(T('T1', []), T('T2', []), T('T3', []), T('T4', []), T('T5', []));
  const evs = diarioT(...pronta('T1'), ...aprovada('T2'), fora('T3', 'cortada'), fora('T4', 'adiada'));
  assert.deepEqual([...tasksIntegradas(p, evs)], ['T1']);
  assert.deepEqual([...tasksIntegradas(p, diarioT(...pronta('T1'), fora('T1', 'cortada')))], [], 'fora de integrada fora da tabela: diário não projeta ⇒ vazio');
  assert.deepEqual([...tasksIntegradas(p, diarioT(...pronta('ZZ')))], [], 'evento de task fora do plano: não projeta ⇒ ninguém é pulado');
  assert.deepEqual([...tasksIntegradas(p, [ev(2, tsN(1), 's', 'task.iniciada', { task: 'T1', papel: 'implementador' }), ev(1, tsN(2), 's', 'task.iniciada', { task: 'T1', papel: 'implementador' })])], [], 'fora de ordem ⇒ vazio');
});
test('tasks-congeladas-sem-evento-de-emenda-vazio', () => {
  const p = planoR(T('T1', [], ['REQ-A-1']));
  assert.deepEqual([...tasksCongeladas(p, [])], []);
  assert.deepEqual([...tasksCongeladas(p, diarioT(...aprovada('T1')))], []);
});
test('spec-emendada-libera', () => {
  const p = planoR(T('T1', [], ['REQ-A-1']), T('T2', ['T1']));
  assert.deepEqual([...tasksCongeladas(p, [prop(1, 'REQ-A-1'), julga(1, 'spec.emendada', 1)])], []);
});
test('rejeitada-libera', () => {
  const p = planoR(T('T1', [], ['REQ-A-1']), T('T2', ['T1']));
  assert.deepEqual([...tasksCongeladas(p, [prop(1, 'REQ-A-1'), julga(1, 'emenda.rejeitada', 1)])], []);
});
test('julgamento-ts-antes-da-proposta-libera', () => {
  // relógio que recua: o julgamento (sessão do dono) tem ts ANTERIOR ao da proposta e fecha do mesmo jeito (casa por proposta_seq)
  const p = planoR(T('T1', [], ['REQ-A-1']));
  const evs = [julga(1, 'spec.emendada', 1, 5), prop(1, 'REQ-A-1', {}, 50)];
  assert.deepEqual([...tasksCongeladas(p, evs)], []);
  assert.equal(proximaAcao(p, [...diarioT(...pronta('T1')), ...evs], sinais()).tipo, 'concluir');
});
test('julgamento-invalido-ou-sem-proposta-nao-libera', () => {
  const p = planoR(T('T1', [], ['REQ-A-1']));
  const aberta = prop(1, 'REQ-A-1');
  const forma = ev(1, tsN(300), 'dono-s', 'spec.emendada', { proposta_seq: 1, origem: 'ninguem' });
  assert.deepEqual([...tasksCongeladas(p, [aberta, forma])], ['T1'], 'forma inválida: a proposta segue aberta');
  assert.deepEqual([...tasksCongeladas(p, [aberta, julga(1, 'spec.emendada', 9)])], ['T1'], 'proposta_seq inexistente');
});
test('emenda-ausente-x-corrompida', () => {
  const p = planoR(T('T1', [], ['REQ-A-1']));
  const sem = diarioT(...aprovada('T1'));
  const torta = ev(1, tsN(100), 'emendas', 'emenda.proposta', { req: 'REQ-A-1' }); // faltam diff, fato, ...
  const semDados = ev(2, tsN(101), 'emendas', 'emenda.proposta', undefined);
  for (const lixo of [torta, semDados]) {
    assert.deepEqual([...tasksCongeladas(p, [lixo])], [], 'proposta de forma inválida é ignorada');
    assert.deepEqual(proximaAcao(p, [...sem, lixo], sinais()), { tipo: 'integrar', tasks: ['T1'] }, 'nada congela e não é diario_invalido');
  }
  assert.deepEqual(proximaAcao(p, sem, sinais()), { tipo: 'integrar', tasks: ['T1'] });
});
test('proposta-de-outra-sessao-nao-congela', () => {
  const p = planoR(T('T1', [], ['REQ-A-1']));
  assert.deepEqual([...tasksCongeladas(p, [prop(1, 'REQ-A-1', {}, 100, 'loop')])], []);
});
test('tasks-congeladas-diario-invalido-todas', () => {
  const p = planoR(T('T1', [], ['REQ-A-1']), T('T2', []), T('T3', ['T2']));
  const fora = [ev(2, tsN(1), 'loop', ...ini('T1')), ev(1, tsN(2), 'loop', ...con('T1'))];
  assert.deepEqual([...tasksCongeladas(p, fora)].sort(), ['T1', 'T2', 'T3']);
  const semTs = [{ ...ev(1, tsN(1), 'loop', ...ini('T1')), ts: 'ontem' }];
  assert.deepEqual([...tasksCongeladas(p, semTs)].sort(), ['T1', 'T2', 'T3']);
});

// --- podeIntegrar (D6-2)
test('pode-integrar-congelada-false', () => {
  const p = planoR(T('T1', [], ['REQ-A-1']), T('T2', [], ['REQ-B-1']));
  const evs = diarioT(...aprovada('T1'), ...aprovada('T2'));
  assert.equal(podeIntegrar(p, evs, 'T1'), true, 'preparo: sem proposta integra');
  const com = [...evs, prop(1, 'REQ-A-1')];
  assert.equal(podeIntegrar(p, com, 'T1'), false);
  assert.equal(podeIntegrar(p, com, 'T2'), true, 'só o REQ afetado congela');
  assert.equal(podeIntegrar(p, [...com, julga(1, 'emenda.rejeitada', 1)], 'T1'), true, 'julgada, libera');
});
test('pode-integrar-dependente-de-congelada-false', () => {
  const p = planoR(T('T1', [], ['REQ-A-1']), T('T2', ['T1']));
  const evs = [...diarioT(...aprovada('T1'), ...aprovada('T2')), prop(1, 'REQ-A-1', { task: 'T1' })];
  assert.equal(podeIntegrar(p, evs, 'T2'), false);
});

// --- proximaAcao: filtros (5), (6), (7)
test('congela-so-req-afetado', () => {
  const p = planoR(T('T1', [], ['REQ-A-1']), T('T2', [], ['REQ-B-1']));
  assert.deepEqual(proximaAcao(p, [prop(1, 'REQ-A-1')], sinais()), { tipo: 'despachar', itens: [{ task: 'T2', papel: 'implementador' }] });
});
test('congela-dependente', () => {
  const p = planoR(T('T1', [], ['REQ-A-1']), T('T2', ['T1']), T('T3', []));
  const evs = [...diarioT(...aprovada('T1')), prop(1, 'REQ-A-1', { task: 'T1' })];
  assert.deepEqual(proximaAcao(p, evs, sinais()), { tipo: 'despachar', itens: [{ task: 'T3', papel: 'implementador' }] });
});
test('aprovada-congelada-nao-integra', () => {
  const p = planoR(T('T1', [], ['REQ-A-1']), T('T2', [], ['REQ-B-1']));
  const evs = [...diarioT(...aprovada('T1'), ...aprovada('T2')), prop(1, 'REQ-A-1')];
  assert.deepEqual(proximaAcao(p, evs, sinais()), { tipo: 'integrar', tasks: ['T2'] });
});
test('concluida-congelada-sem-revisor', () => {
  const p = planoR(T('T1', [], ['REQ-A-1']));
  const evs = [...diarioT(ini('T1'), con('T1')), prop(1, 'REQ-A-1')];
  assert.deepEqual(proximaAcao(p, evs, sinais()), { tipo: 'esperar', motivo: 'emenda', propostas: [{ seq: 1, req: 'REQ-A-1' }] });
  const livre = diarioT(ini('T1'), con('T1'));
  assert.deepEqual(proximaAcao(p, livre, sinais()), { tipo: 'despachar', itens: [{ task: 'T1', papel: 'revisor' }] });
});
test('reprovada-congelada-sem-correcao', () => {
  const p = planoR(T('T1', [], ['REQ-A-1']));
  const base = diarioT(ini('T1'), con('T1'), ver('T1', 'REPROVADO', 1, 1));
  assert.deepEqual(proximaAcao(p, base, sinais()), { tipo: 'despachar', itens: [{ task: 'T1', papel: 'correcao' }] }, 'preparo');
  assert.deepEqual(proximaAcao(p, [...base, prop(1, 'REQ-A-1')], sinais()), { tipo: 'esperar', motivo: 'emenda', propostas: [{ seq: 1, req: 'REQ-A-1' }] });
});
test('x-revisor-exclui-congelada', () => {
  // percent ≥ x: o revisor da task congelada não sai antes do pouso; o da livre sai
  const p = planoR(T('T1', [], ['REQ-A-1']), T('T2', [], ['REQ-B-1']));
  const base = diarioT(ini('T1'), con('T1'), ini('T2'), con('T2'));
  const alto = sinais({ percent: 90 });
  assert.deepEqual(proximaAcao(p, [...base, prop(1, 'REQ-A-1')], alto), { tipo: 'despachar', itens: [{ task: 'T2', papel: 'revisor' }] });
  assert.deepEqual(proximaAcao(p, base, alto), { tipo: 'despachar', itens: [{ task: 'T1', papel: 'revisor' }, { task: 'T2', papel: 'revisor' }] });
});
test('pouso-com-tudo-congelado', () => {
  const p = planoR(T('T1', [], ['REQ-A-1']));
  const evs = [...diarioT(...aprovada('T1')), prop(1, 'REQ-A-1')];
  assert.deepEqual(proximaAcao(p, evs, sinais({ percent: 90 })), { tipo: 'pousar' });
  assert.deepEqual(proximaAcao(p, evs, sinais({ percent: 90, podePousar: false })), { tipo: 'parar', motivo: 'sem_pouso' });
});
test('em-voo-termina', () => {
  // task congelada em voo: a `task.concluida` e o veredito seguem aceitos pela tabela (o diário não vira inválido)
  const p = planoR(T('T1', [], ['REQ-A-1']));
  const e = (...evs: [TipoEvento, Record<string, unknown>][]) => [...diarioT(...evs), prop(1, 'REQ-A-1')];
  assert.deepEqual(proximaAcao(p, e(ini('T1'), con('T1')), sinais()).tipo, 'esperar');
  assert.deepEqual(proximaAcao(p, e(ini('T1'), con('T1'), ini('T1', 'revisor'), ver('T1', 'APROVADO', 1)), sinais()), { tipo: 'esperar', motivo: 'emenda', propostas: [{ seq: 1, req: 'REQ-A-1' }] });
  // agente vivo da task congelada: espera por ele, não por emenda
  assert.deepEqual(proximaAcao(p, e(ini('T1')), sinais({ vivos: 1 })), { tipo: 'esperar', motivo: 'agentes vivos' });
});

// --- proximaAcao: (8) e (9)
test('esperar-emenda-com-propostas', () => {
  const p = planoR(T('T1', [], ['REQ-A-1']), T('T2', ['T1']));
  const evs = [...diarioT(...aprovada('T1')), prop(1, 'REQ-A-1', { task: 'T1' })];
  assert.deepEqual(proximaAcao(p, evs, sinais()), { tipo: 'esperar', motivo: 'emenda', propostas: [{ seq: 1, req: 'REQ-A-1' }] });
});
test('esperar-emenda-lista-todas-as-abertas', () => {
  // `propostas` = todas as abertas por seq, também as que não congelam task alguma
  const p = planoR(T('T1', [], ['REQ-A-1']), T('T2', [], ['REQ-B-1']));
  const evs = [...diarioT(...pronta('T2'), ini('T1'), con('T1')), prop(1, 'REQ-X-9'), prop(2, 'REQ-A-1'), prop(3, 'REQ-B-1'), julga(1, 'emenda.rejeitada', 3)];
  const a = proximaAcao(p, evs, sinais());
  assert.deepEqual(a, { tipo: 'esperar', motivo: 'emenda', propostas: [{ seq: 1, req: 'REQ-X-9' }, { seq: 2, req: 'REQ-A-1' }] });
});
test('concluir-com-proposta-aberta-espera', () => {
  const p = planoR(T('T1', [], ['REQ-A-1']), T('T2', []));
  const feito = diarioT(...pronta('T1'), ...pronta('T2'));
  assert.deepEqual(proximaAcao(p, feito, sinais()), { tipo: 'concluir' }, 'preparo');
  assert.deepEqual(proximaAcao(p, [...feito, prop(1, 'REQ-A-1')], sinais()), { tipo: 'esperar', motivo: 'emenda', propostas: [{ seq: 1, req: 'REQ-A-1' }] });
  // proposta de REQ que nenhuma task cita também segura a conclusão
  assert.deepEqual(proximaAcao(p, [...feito, prop(1, 'REQ-Z-1')], sinais()), { tipo: 'esperar', motivo: 'emenda', propostas: [{ seq: 1, req: 'REQ-Z-1' }] });
  assert.deepEqual(proximaAcao(p, [...feito, prop(1, 'REQ-A-1'), julga(1, 'spec.emendada', 1)], sinais()), { tipo: 'concluir' });
});
test('teto-vence-emenda', () => {
  const p = planoR(T('T1', [], ['REQ-A-1']), T('T2', []));
  const evs = [...diarioT(...noTeto('T2')), prop(1, 'REQ-A-1')];
  assert.deepEqual(proximaAcao(p, evs, sinais()), { tipo: 'parar', motivo: 'teto_rodadas', task: 'T2' });
});
test('emenda-nao-mascara-task-presa', () => {
  // T1 congelada pendente; T3 fora de C reprovada na rodada 2 sem achado: ninguém a despacha, e a emenda não explica isso
  const p = planoR(T('T1', [], ['REQ-A-1']), T('T3', []));
  const presa = diarioT(ini('T3'), con('T3'), ver('T3', 'REPROVADO', 1, 1), ini('T3', 'correcao'), con('T3'), ver('T3', 'REPROVADO', 2, 0, 0));
  assert.deepEqual(proximaAcao(p, [...presa, prop(1, 'REQ-A-1')], sinais()), { tipo: 'parar', motivo: 'nao_conseguiu', task: 'T3' });
});
test('emenda-nao-mascara-agente-morto', () => {
  const p = planoR(T('T1', [], ['REQ-A-1']), T('T2', []));
  const morto = [...diarioT(ini('T2')), prop(1, 'REQ-A-1')];
  assert.deepEqual(proximaAcao(p, morto, sinais()), { tipo: 'retomar', task: 'T2' });
  // a própria task congelada em voo, sem agente vivo: também morreu
  const p1 = planoR(T('T1', [], ['REQ-A-1']));
  assert.deepEqual(proximaAcao(p1, [...diarioT(ini('T1')), prop(1, 'REQ-A-1')], sinais()), { tipo: 'retomar', task: 'T1' });
});
test('9c-aponta-a-task-em-voo-nao-a-primeira-nao-integrada', () => {
  // T1 congelada pendente vem antes no plano, mas quem morreu é T2
  const p = planoR(T('T1', [], ['REQ-A-1']), T('T2', []));
  const a = proximaAcao(p, [...diarioT(ini('T2'), ['task.reaberta', { task: 'T2', origem: 'retomada' }], ini('T2')), prop(1, 'REQ-A-1')], sinais());
  assert.equal(a.tipo === 'parar' ? a.task : null, 'T2');
  assert.deepEqual(proximaAcao(p, [...diarioT(ini('T2')), prop(1, 'REQ-A-1')], sinais()), { tipo: 'retomar', task: 'T2' }, '1ª vez: retomar a que morreu');
});
test('sem-slot-livre-segue-na-presenca-de-emenda', () => {
  const p = planoR(T('T1', [], ['REQ-A-1']), T('T2', []));
  assert.deepEqual(proximaAcao(p, [prop(1, 'REQ-A-1')], sinais({ slots: 1, vivos: 1 })), { tipo: 'esperar', motivo: 'sem slot livre' });
});
test('progresso-inclui-julgamento', () => {
  assert.ok(TIPOS_DE_PROGRESSO.includes('spec.emendada'));
  assert.ok(TIPOS_DE_PROGRESSO.includes('emenda.rejeitada'));
  assert.ok(!TIPOS_DE_PROGRESSO.includes('emenda.proposta'), 'a proposta é só pedido, não progresso');
  assert.ok(TIPOS_DE_PROGRESSO.includes('ci.resultado'));
});

// --- (4b) janela_ausente, D6-1
test('exige-prod-sob-demanda-para', () => {
  const p = exigeProd(planoR(T('T1', [])));
  assert.deepEqual(proximaAcao(p, [], sinais({ politica: 'sob_demanda' })), { tipo: 'parar', motivo: 'janela_ausente' });
});
test('exige-prod-continua-ou-janela-nao-para', () => {
  const p = exigeProd(planoR(T('T1', [])));
  for (const politica of ['continua', 'janela'] as const) {
    assert.deepEqual(proximaAcao(p, [], sinais({ politica })), { tipo: 'despachar', itens: [{ task: 'T1', papel: 'implementador' }] }, politica);
  }
});
test('exige-prod-falso-ou-ausente-nao-para', () => {
  const base = planoR(T('T1', []));
  const despacha = { tipo: 'despachar', itens: [{ task: 'T1', papel: 'implementador' }] };
  assert.deepEqual(proximaAcao({ ...base, politica_entrega: { exige_prod: false } }, [], sinais({ politica: 'sob_demanda' })), despacha);
  assert.deepEqual(proximaAcao(base, [], sinais({ politica: 'sob_demanda' })), despacha);
});
test('exige-prod-sinais-sem-politica-nao-avalia', () => {
  // D6-1: `politica` ausente = não avaliada. Stop e mod não a passam e não podem parar por `janela_ausente`.
  const p = exigeProd(planoR(T('T1', [])));
  assert.deepEqual(proximaAcao(p, [], sinais()), { tipo: 'despachar', itens: [{ task: 'T1', papel: 'implementador' }] });
  assert.deepEqual(proximaAcao(p, [], sinais({ politica: undefined })), { tipo: 'despachar', itens: [{ task: 'T1', papel: 'implementador' }] });
});
test('pausado-vence-janela-ausente', () => {
  const p = exigeProd(planoR(T('T1', [])));
  assert.deepEqual(proximaAcao(p, [], sinais({ pausado: true, politica: 'sob_demanda' })), { tipo: 'esperar', motivo: 'pausado' });
});
test('teto-de-tokens-e-ci-vermelho-vencem-janela-ausente', () => {
  const p = exigeProd(planoR(T('T1', [])));
  assert.deepEqual(proximaAcao(p, [], sinais({ politica: 'sob_demanda', tokens: 10, tetoTokens: 5 })), { tipo: 'parar', motivo: 'teto_tokens' });
  assert.deepEqual(proximaAcao(p, diario(ci(false), ci(false)), sinais({ politica: 'sob_demanda' })), { tipo: 'parar', motivo: 'ci_vermelho' });
});
test('janela-ausente-vem-antes-do-plano-vazio-e-da-emenda', () => {
  assert.deepEqual(proximaAcao(exigeProd(planoR()), [], sinais({ politica: 'sob_demanda' })), { tipo: 'parar', motivo: 'janela_ausente' });
  const p = exigeProd(planoR(T('T1', [], ['REQ-A-1'])));
  assert.deepEqual(proximaAcao(p, [prop(1, 'REQ-A-1')], sinais({ politica: 'sob_demanda' })), { tipo: 'parar', motivo: 'janela_ausente' });
});

// --- ci.resultado de homolog não é o CI do loop
test('ci-homolog-vermelho-nao-conta-no-ci-vermelho', () => {
  const p = planoR(T('T1', []));
  const h = (verde: boolean): [TipoEvento, Record<string, unknown>] => ['ci.resultado', { verde, alvo: 'homolog' }];
  assert.equal(proximaAcao(p, diario(h(false), h(false), h(false)), sinais()).tipo, 'despachar');
  assert.equal(proximaAcao(p, diario(ci(false), h(false), h(false)), sinais()).tipo, 'despachar', 'um vermelho do CI do loop + homolog: ainda 1');
});
test('ci-homolog-verde-nao-zera-o-ci-vermelho', () => {
  const p = planoR(T('T1', []));
  const verdeH: [TipoEvento, Record<string, unknown>] = ['ci.resultado', { verde: true, alvo: 'homolog' }];
  assert.deepEqual(proximaAcao(p, diario(ci(false), verdeH, ci(false)), sinais()), { tipo: 'parar', motivo: 'ci_vermelho' });
});
test('ci-sem-alvo-ou-alvo-estranho-conta', () => {
  const p = planoR(T('T1', []));
  const outro = (verde: boolean): [TipoEvento, Record<string, unknown>] => ['ci.resultado', { verde, alvo: 'prod' }];
  assert.deepEqual(proximaAcao(p, diario(ci(false), ci(false)), sinais()), { tipo: 'parar', motivo: 'ci_vermelho' });
  assert.deepEqual(proximaAcao(p, diario(outro(false), outro(false)), sinais()), { tipo: 'parar', motivo: 'ci_vermelho' }, 'só `homolog` exato sai da conta');
});
test('ci-homolog-com-verde-invalido-segue-diario-invalido', () => {
  const p = planoR(T('T1', []));
  assert.deepEqual(proximaAcao(p, diario(['ci.resultado', { verde: 'sim', alvo: 'homolog' }]), sinais()), invalido);
});

// --- costura (P9): os adaptadores reais (dist, hook Stop, `loop.mjs`) atravessam o núcleo
const GATES = fileURLToPath(new URL('..', import.meta.url));
const git = (cwd: string, ...a: string[]) => spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd, encoding: 'utf8' });
const semAmbienteDoHarness = (): NodeJS.ProcessEnv => {
  const e = { ...process.env };
  for (const k of Object.keys(e)) if (k.startsWith('GABARITO_') || k === 'CLAUDE_PROJECT_DIR') delete e[k];
  return e;
};
/** Repo descartável da entrega GM-11 com `plano.json`; a pasta da entrega fica fora do git, como no produto. */
function repoDaEntrega(plan: Plano): { raiz: string; dir: string } {
  const raiz = realpathSync(mkdtempSync(join(tmpdir(), 'loop-t6-')));
  git(raiz, 'init', '-q', '-b', 'enabler/GM-11-loop');
  writeFileSync(join(raiz, 'harness.config.json'), JSON.stringify({ gates: { suites: ["echo '# pass 1'"] }, loop: { slots: 2 } }));
  writeFileSync(join(raiz, '.gitignore'), '.harness/entregas/\n.harness/worktrees/\n');
  git(raiz, 'add', '-A');
  git(raiz, 'commit', '-q', '-m', 'chore: base');
  const dir = join(raiz, '.harness', 'entregas', 'GM-11');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'plano.json'), JSON.stringify(plan));
  return { raiz, dir };
}
/** Grava pelo `append` real, com a cadeia de hash que a leitura estrita confere. */
function semear(dir: string, sessao: string, itens: [string, Record<string, unknown>][], n0: number): void {
  itens.forEach(([tipo, dados], i) => {
    const r = diarioFs.append(dir, sessao, { ts: tsN(n0 + i), autor: 't@t', sessao, agente: 'orquestrador', tipo, dados } as never);
    assert.ok(r.ok, JSON.stringify(r));
  });
}
const stopLoop = (raiz: string) => {
  const r = spawnSync(process.execPath, [join(GATES, 'scripts', 'stop-loop.mjs')], {
    cwd: raiz, encoding: 'utf8', input: JSON.stringify({ session_id: 'S1', cwd: raiz, background_tasks: [] }), env: { ...semAmbienteDoHarness(), CLAUDE_PROJECT_DIR: raiz },
  });
  return { rc: r.status, stdout: r.stdout, stderr: r.stderr };
};
const integrarCli = (raiz: string, task: string) => {
  const r = spawnSync(process.execPath, [join(GATES, 'scripts', 'loop.mjs'), 'integrar', task], { cwd: raiz, encoding: 'utf8', env: semAmbienteDoHarness() });
  let j: Record<string, unknown> | null = null;
  try { j = JSON.parse(r.stdout.trim()); } catch { /* fica null */ }
  return { rc: r.status, j, out: r.stdout, err: r.stderr };
};

test('stop-e-mod-sem-politica-nao-param', () => {
  // costura: o hook Stop real chama `proximaAcao` do dist sem `politica`; plano com `exige_prod` não pode virar `janela_ausente`
  const { raiz } = repoDaEntrega(exigeProd(planoR(T('T1', []))));
  const r = stopLoop(raiz);
  assert.equal(r.rc, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  assert.equal(j.decision, 'block', r.stdout);
  assert.match(j.reason, /despache T1/);
  assert.doesNotMatch(r.stdout, /janela_ausente/);
});
test('integrar-cli-congelada-recusa', () => {
  // costura: `loop.mjs integrar` real, sem passar por `proxima`, herda o congelamento de `podeIntegrar`
  const { raiz, dir } = repoDaEntrega(planoR(T('T1', [], ['REQ-A-1']), T('T2', [], ['REQ-B-1'])));
  semear(dir, 'loop', [...aprovada('T1'), ...aprovada('T2')], 0);
  semear(dir, 'emendas', [['emenda.proposta', { req: 'REQ-A-1', ...DADOS_PROP }]], 100);
  const r = integrarCli(raiz, 'T1');
  assert.equal(r.rc, 1, r.out + r.err);
  assert.equal(r.j?.erro, 'nao_integravel');
  assert.ok(!readdirSync(dir).some((n) => /integrad/.test(n)));
  assert.ok(!diarioFs.ler(dir).some((e) => e.tipo === 'task.integrada'), 'nada foi gravado como integrada');
});
test('linha-corrompida-nao-descongela', () => {
  // `diario.ler` descarta linha corrompida em silêncio; a leitura dos adaptadores é estrita e recusa (nunca descongela)
  const { raiz, dir } = repoDaEntrega(planoR(T('T1', [], ['REQ-A-1'])));
  semear(dir, 'loop', aprovada('T1'), 0);
  semear(dir, 'emendas', [['emenda.proposta', { req: 'REQ-A-1', ...DADOS_PROP }]], 100);
  const arq = join(dir, 'events.emendas.jsonl');
  const original = readFileSync(arq, 'utf8');
  // (a) a própria linha da proposta corrompida: a leitura tolerante a perde, e o REQ pareceria livre
  writeFileSync(arq, original.replace('"tipo":"emenda.proposta"', '"tipo":"emenda.proposta'));
  assert.deepEqual(diarioFs.ler(dir).filter((e) => e.tipo === 'emenda.proposta'), [], 'preparo: a leitura tolerante descartou a proposta');
  const r = integrarCli(raiz, 'T1');
  assert.equal(r.rc, 1, r.out + r.err);
  assert.equal(r.j?.erro, 'diario_ilegivel');
  assert.ok(!diarioFs.ler(dir).some((e) => e.tipo === 'task.integrada'));
  const s = stopLoop(raiz);
  assert.doesNotMatch(s.stdout, /"decision":\s*"block"/, 'o Stop não manda integrar sobre diário ilegível');
  assert.match(s.stdout, /ilegível/);
  // (b) lixo no fim do arquivo
  writeFileSync(arq, original);
  appendFileSync(arq, '{"seq":2,"tipo":\n');
  assert.equal(integrarCli(raiz, 'T1').j?.erro, 'diario_ilegivel');
});
test('costura-dist-congela-pelo-mesmo-nucleo', async () => {
  // o dist (o que Stop, mod e CLI importam) congela como o src
  const dist = await import(new URL('../dist/loop.js', import.meta.url).href);
  const p = planoR(T('T1', [], ['REQ-A-1']));
  const evs = [...diarioT(...aprovada('T1')), prop(1, 'REQ-A-1')];
  assert.deepEqual([...dist.tasksCongeladas(p, evs)], ['T1']);
  assert.equal(dist.podeIntegrar(p, evs, 'T1'), false);
  assert.deepEqual(dist.proximaAcao(exigeProd(p), [], sinais()).tipo, 'despachar');
});

// --- `loop.ts` congela pela projeção ÚNICA de `emenda.ts` (sem cópia local); o oráculo abaixo é independente do que está sendo medido
test('loop-congela-pela-projecao-de-emenda', () => {
  const p = planoR(T('T1', [], ['REQ-A-1']), T('T2', [], ['REQ-B-1']), T('T3', ['T2']));
  const cenarios: Evento[][] = [
    [],
    [prop(1, 'REQ-A-1')],
    [prop(1, 'REQ-A-1'), prop(2, 'REQ-B-1'), julga(1, 'spec.emendada', 1), julga(2, 'emenda.rejeitada', 2)],
    [prop(1, 'REQ-A-1'), julga(1, 'emenda.rejeitada', 1, 200), julga(2, 'spec.emendada', 1, 201)],
    [julga(1, 'spec.emendada', 1, 5), prop(1, 'REQ-A-1', {}, 50)],
    [prop(1, 'REQ-A-1', {}, 100, 'loop'), prop(2, 'REQ-B-1')],
    [prop(1, 'REQ-A-1'), ev(1, tsN(300), 'dono-s', 'spec.emendada', { proposta_seq: 1, origem: 'x' })],
    [prop(1, 'REQ-A-1', { diff: '' }), prop(2, 'REQ-B-1')],
    [ev(1, tsN(100), 'emendas', 'emenda.proposta', undefined as never), prop(2, 'REQ-B-1')],
    [prop(1, 'REQ-A-1'), julga(1, 'spec.emendada', 7)],
  ];
  assert.equal(SESSAO_EMENDAS, 'emendas');
  for (const [i, evs] of cenarios.entries()) {
    const est = projetarEmendas(evs);
    const esperadas = new Set(est.abertas.length === 0 ? [] : p.tasks.filter((t) => t.reqs?.some((r) => reqsCongelados(est).has(r))).map((t) => t.id));
    // GM-15 T10: propostas sem `task` e sem `arquivos` congelam só as diretas pelo REQ, sem dependentes
    assert.deepEqual([...tasksCongeladas(p, evs)].sort(), [...esperadas].sort(), `cenário ${i}`);
    const a = proximaAcao(p, evs, sinais());
    if (est.abertas.length > 0 && a.tipo === 'esperar' && a.motivo === 'emenda') {
      assert.deepEqual(a.propostas, est.abertas.map((x) => ({ seq: x.seq, req: x.req })), `cenário ${i}`);
    }
  }
});
test('proposta-de-outra-sessao-nao-congela-no-loop', () => {
  // só a sessão fixa `emendas` propõe: a mesma forma gravada em `loop` não congela (a fonte é `emenda.ts`, com a regra única)
  const p = planoR(T('T1', [], ['REQ-A-1']));
  const evs = [...diarioT(...aprovada('T1')), prop(4, 'REQ-A-1', {}, 100, 'loop')];
  assert.deepEqual([...tasksCongeladas(p, evs)], []);
  assert.equal(podeIntegrar(p, evs, 'T1'), true);
  assert.deepEqual(proximaAcao(p, evs, sinais()), { tipo: 'integrar', tasks: ['T1'] });
  const propria = [...diarioT(...aprovada('T1')), prop(1, 'REQ-A-1')];
  assert.deepEqual([...tasksCongeladas(p, propria)], ['T1']);
});

// ===================================================================================================================
// GM-13 T7a (REQ-APR-2): `aprender` logo depois de (4b), antes de "plano vazio", pouso, integração, despacho e `concluir`.
// Estes testes chamam `proximaAcaoNucleo`: nada é fechado por trás. Pendência = `{sessao, seq, tipo}` do gatilho.
// ===================================================================================================================
const nada = (sessao: string, seq: number): [TipoEvento, Record<string, unknown>] => ['aprendizado.nada', { gatilho: { sessao, seq }, motivo: 'sem lição nova' }];
const reprovaMajor = (t: string): [TipoEvento, Record<string, unknown>] => ver(t, 'REPROVADO', 1, 1);
const PEND_REVIEW_3 = [{ sessao: 's1', seq: 3, tipo: 'review' }];
const pararEv = (motivo: string): [TipoEvento, Record<string, unknown>] => ['loop.parar', { motivo }];

test('tres-integradas-aprender-com-terceiro: tudo integrado abre o fechamento, ancorado no 3º task.integrada (seq 12), e o núcleo manda aprender', () => {
  const p = plano(['a'], ['b'], ['c']);
  const evs = diario(...pronta('a'), ...pronta('b'), ...pronta('c'));
  assert.deepEqual(proximaAcaoNucleo(p, evs, sinais()), { tipo: 'aprender', pendencias: [{ sessao: 's1', seq: 12, tipo: 'fechamento' }] });
  // só 2 de 3 integradas: sem fechamento
  assert.notEqual(proximaAcaoNucleo(p, diario(...pronta('a'), ...pronta('b')), sinais()).tipo, 'aprender');
});
test('aprender-fechado-concluir: o aprendizado.nada com o gatilho do fechamento devolve `concluir`; gatilho de outro par não fecha', () => {
  const p = plano(['a'], ['b'], ['c']);
  const base = [...pronta('a'), ...pronta('b'), ...pronta('c')];
  assert.deepEqual(proximaAcaoNucleo(p, diario(...base, nada('s1', 12)), sinais()), { tipo: 'concluir' });
  assert.deepEqual(proximaAcaoNucleo(p, diario(...base, nada('s1', 11)), sinais()), { tipo: 'aprender', pendencias: [{ sessao: 's1', seq: 12, tipo: 'fechamento' }] });
  assert.deepEqual(proximaAcaoNucleo(p, diario(...base, nada('outra', 12)), sinais()), { tipo: 'aprender', pendencias: [{ sessao: 's1', seq: 12, tipo: 'fechamento' }] });
});
test('aprender-fechado-com-emenda-aberta-espera: fechado o fechamento, a proposta aberta segue valendo (`esperar emenda`, nunca `concluir`)', () => {
  const p = plano(['a']);
  const evs = [...diario(...pronta('a'), nada('s1', 4)), prop(1, 'REQ-A-1', {}, 100)];
  assert.deepEqual(proximaAcaoNucleo(p, evs, sinais()), { tipo: 'esperar', motivo: 'emenda', propostas: [{ seq: 1, req: 'REQ-A-1' }] });
});
test('major-acima-de-x-aprender-nao-pousar: REPROVADO com MAJOR e percent ≥ X dá aprender, nunca pousar; fechado, volta a pousar', () => {
  const p = plano(['a']);
  const base = [ini('a'), con('a'), reprovaMajor('a')];
  assert.deepEqual(proximaAcaoNucleo(p, diario(...base), NX()), { tipo: 'aprender', pendencias: PEND_REVIEW_3 });
  assert.deepEqual(proximaAcaoNucleo(p, diario(...base, nada('s1', 3)), NX()), { tipo: 'pousar' });
});
test('aprender-depois-de-4b: pausa, teto de tokens, CI vermelho ×2 e janela ausente (4b) vencem a pendência', () => {
  const p = plano(['a']);
  const aberta = diario(ini('a'), con('a'), reprovaMajor('a'));
  assert.deepEqual(proximaAcaoNucleo(p, aberta, sinais({ pausado: true })), { tipo: 'esperar', motivo: 'pausado' });
  assert.deepEqual(proximaAcaoNucleo(p, aberta, sinais({ tokens: 9, tetoTokens: 1 })), { tipo: 'parar', motivo: 'teto_tokens' });
  assert.deepEqual(proximaAcaoNucleo(p, diario(ini('a'), con('a'), reprovaMajor('a'), ci(false), ci(false)), sinais()), { tipo: 'parar', motivo: 'ci_vermelho' });
  const prod: Plano = { ...p, politica_entrega: { politica: 'continua', exige_prod: true } };
  assert.deepEqual(proximaAcaoNucleo(prod, aberta, sinais({ politica: 'sob_demanda' })), { tipo: 'parar', motivo: 'janela_ausente' });
  assert.equal(proximaAcaoNucleo(prod, aberta, sinais({ politica: 'continua' })).tipo, 'aprender', 'sem 4b a pendência vale');
});
test('despachar-bloqueado-com-pendencia: há task pendente que seria despachada, e o núcleo manda aprender', () => {
  const p = plano(['a'], ['b']);
  const evs = diario(ini('a'), con('a'), reprovaMajor('a'));
  assert.deepEqual(proximaAcaoNucleo(p, evs, sinais({ percent: 10 })), { tipo: 'aprender', pendencias: PEND_REVIEW_3 });
  assert.equal(proximaAcaoNucleo(p, diario(ini('a'), con('a'), reprovaMajor('a'), nada('s1', 3)), sinais({ percent: 10 })).tipo, 'despachar');
  for (const a of [proximaAcaoNucleo(p, evs, sinais({ percent: 10 }))]) assert.equal(negaDespacho(a, false), true);
});
test('aprender-antes-de-integrar: com uma task aprovada pronta para integrar, a pendência de outra vem antes; fechada, integra', () => {
  const p = plano(['a'], ['b']);
  const base = [ini('a'), con('a'), reprovaMajor('a'), ...aprovada('b')];
  assert.deepEqual(proximaAcaoNucleo(p, diario(...base), sinais()), { tipo: 'aprender', pendencias: PEND_REVIEW_3 });
  assert.deepEqual(proximaAcaoNucleo(p, diario(...base, nada('s1', 3)), sinais()), { tipo: 'integrar', tasks: ['b'] });
});
test('aprender-plano-vazio-com-parar: plano sem tasks e um loop.parar manual dão aprender (a pendência vem antes de nao_conseguiu)', () => {
  const p = plano();
  assert.deepEqual(proximaAcaoNucleo(p, diario(pararEv('nao_conseguiu')), sinais()), { tipo: 'aprender', pendencias: [{ sessao: 's1', seq: 1, tipo: 'parar' }] });
  assert.deepEqual(proximaAcaoNucleo(p, [], sinais()), { tipo: 'parar', motivo: 'nao_conseguiu' }, 'sem pendência, plano vazio segue em nao_conseguiu');
});
test('aprender-com-agentes-vivos: o agente em voo segue, o núcleo ainda manda aprender (não espera, não mata)', () => {
  const p = plano(['a'], ['b']);
  const evs = diario(ini('a'), con('a'), reprovaMajor('a'), ini('b'));
  assert.deepEqual(proximaAcaoNucleo(p, evs, sinais({ vivos: 1 })), { tipo: 'aprender', pendencias: PEND_REVIEW_3 });
});
test('diario-fora-da-tabela-vence-pendencia: a (1) para antes; `[]` de pendenciasAprendizado nunca é lido como "sem pendência"', () => {
  const p = plano(['a']);
  const fora = [ev(2, '2026-11-03T00:00:01.000Z', 's1', ...reprovaMajor('a')), ev(1, '2026-11-03T00:00:02.000Z', 's1', ...ini('a'))];
  assert.deepEqual(proximaAcaoNucleo(p, fora, sinais()), invalido);
  const taskFora = diario(reprovaMajor('zz'));
  assert.deepEqual(proximaAcaoNucleo(p, taskFora, sinais()), invalido);
});
test('proxima-pendencias-ausente-x-corrompido: sem pendência o fluxo é o de hoje; diário corrompido não vira nem aprender nem sem pendência', () => {
  const p = plano(['a']);
  assert.deepEqual(proximaAcaoNucleo(p, [], sinais()), { tipo: 'despachar', itens: [{ task: 'a', papel: 'implementador' }] });
  assert.deepEqual(proximaAcaoNucleo(p, diario(ini('a'), con('a'), ver('a', 'APROVADO', 1)), sinais({ percent: 10 })), { tipo: 'integrar', tasks: ['a'] });
  assert.deepEqual(proximaAcaoNucleo(p, [{ ...ev(1, 'ontem', 's1', ...reprovaMajor('a')) }], sinais()), invalido);
});
// ===================================================================================================================
// GM-14 T27 (FIEL-2 b; Sombra `sombra-fiel2.md`): a pendência `dono` só barra `pousar` e `concluir`. Despacho e integração seguem.
// Pendência de review, de parar e de fechamento continuam barrando tudo. O filtro é de `proximaAcao`, nunca de `pendenciasAprendizado`.
// Mutações (task-27-mut.json): M-F2b `dono` volta a barrar despacho · M-F2e `dono` deixa de barrar `concluir` · M-F2f `dono` deixa de barrar
// `pousar` · M-F2g o filtro vai para dentro de `pendenciasAprendizado` · M-F2h `dono` solta a pendência de review junto.
// ===================================================================================================================
const HASH_DONO = 'a'.repeat(64);
const mensagemDono = (): [TipoEvento, Record<string, unknown>] => ['dono.mensagem', { sha256: HASH_DONO, chars: 12 }];
const PEND_DONO = (seq: number) => [{ sessao: 's1', seq, tipo: 'dono' }];

test('pendencia-dono-nao-nega-agent: com `dono` aberta o núcleo despacha, com `percent` presente e ausente; negaDespacho não nega', () => {
  const p = plano(['a']);
  const evs = diario(mensagemDono());
  for (const percent of [10, null]) {
    const acao = proximaAcaoNucleo(p, evs, sinais({ percent }));
    assert.deepEqual(acao, { tipo: 'despachar', itens: [{ task: 'a', papel: 'implementador' }] }, `percent=${percent}`);
    assert.equal(negaDespacho(acao, true), false, 'fronteira consumida (o mod passa `percent: null`): o `Agent` não é negado');
  }
  // a pendência segue existindo na projeção (Stop, painel e doctor leem a mesma): o filtro não está em `pendenciasAprendizado`
  assert.deepEqual(pendenciasAprendizado(p, evs), PEND_DONO(1));
});
test('pendencia-dono-nao-nega-correcao-e-revisor: correção e revisor também despacham com `dono` aberta', () => {
  const p = plano(['a'], ['b']);
  const corr = diario(ini('a'), con('a'), ver('a', 'REPROVADO', 1), mensagemDono());
  assert.deepEqual(pendenciasAprendizado(p, corr).map((x) => x.tipo), ['dono'], 'MINOR sem MAJOR: só a `dono` abre');
  assert.deepEqual(proximaAcaoNucleo(p, corr, sinais()), { tipo: 'despachar', itens: [{ task: 'a', papel: 'correcao' }, { task: 'b', papel: 'implementador' }] });
  const rev = diario(ini('a'), con('a'), mensagemDono());
  assert.deepEqual(proximaAcaoNucleo(p, rev, sinais()), { tipo: 'despachar', itens: [{ task: 'a', papel: 'revisor' }, { task: 'b', papel: 'implementador' }] });
});
test('pendencia-dono-nao-barra-integrar: task aprovada com `dono` aberta integra; fechada a mensagem, integra igual', () => {
  const p = plano(['a']);
  const base = [...aprovada('a'), mensagemDono()];
  assert.deepEqual(proximaAcaoNucleo(p, diario(...base), sinais()), { tipo: 'integrar', tasks: ['a'] });
  assert.deepEqual(proximaAcaoNucleo(p, diario(...base, nada('s1', 4)), sinais()), { tipo: 'integrar', tasks: ['a'] });
  assert.equal(negaDespacho({ tipo: 'integrar', tasks: ['a'] }, false), false);
});
test('pendencia-dono-barra-pousar: percent ≥ X com trabalho restante e `dono` aberta ⇒ aprender, nunca pousar; fechada, pousa', () => {
  const p = plano(['a']);
  const evs = diario(mensagemDono());
  assert.deepEqual(proximaAcaoNucleo(p, evs, NX()), { tipo: 'aprender', pendencias: PEND_DONO(1) });
  assert.deepEqual(proximaAcaoNucleo(p, diario(mensagemDono(), nada('s1', 1)), NX()), { tipo: 'pousar' });
  // abaixo de X não há pouso a barrar: despacha
  assert.equal(proximaAcaoNucleo(p, evs, sinais({ percent: 10 })).tipo, 'despachar');
  // sem pouso possível a ação é `parar sem_pouso`, e o `dono` não a esconde (parar não é pousar)
  assert.deepEqual(proximaAcaoNucleo(p, evs, NX({ podePousar: false })), { tipo: 'parar', motivo: 'sem_pouso' });
});
test('pendencia-dono-nao-barra-revisor-antes-do-pouso: o revisor da fronteira despacha com `dono` aberta (só o pouso espera)', () => {
  const p = plano(['a']);
  assert.deepEqual(proximaAcaoNucleo(p, diario(ini('a'), con('a'), mensagemDono()), NX()), { tipo: 'despachar', itens: [{ task: 'a', papel: 'revisor' }] });
});
test('pendencia-dono-x-concluir: tudo integrado, fechamento já fechado, `dono` aberta ⇒ aprender; fechada ⇒ concluir', () => {
  const p = plano(['a']);
  const base = [...pronta('a'), nada('s1', 4)];
  assert.deepEqual(proximaAcaoNucleo(p, diario(...base), sinais()), { tipo: 'concluir' }, 'sem `dono`, concluir');
  assert.deepEqual(proximaAcaoNucleo(p, diario(...base, mensagemDono()), sinais()), { tipo: 'aprender', pendencias: PEND_DONO(6) });
  assert.deepEqual(proximaAcaoNucleo(p, diario(...base, mensagemDono(), nada('s1', 6)), sinais()), { tipo: 'concluir' });
  assert.equal(negaDespacho({ tipo: 'aprender', pendencias: PEND_DONO(6) }, false), true, 'a ação aprender segue nada despachável');
});
test('pendencia-dono-x-concluir-com-emenda: com proposta aberta a `dono` não muda `esperar emenda` (só vale onde concluiria)', () => {
  const p = plano(['a']);
  const evs = [...diario(...pronta('a'), nada('s1', 4), mensagemDono()), prop(1, 'REQ-A-1', {}, 100)];
  assert.deepEqual(proximaAcaoNucleo(p, evs, sinais()), { tipo: 'esperar', motivo: 'emenda', propostas: [{ seq: 1, req: 'REQ-A-1' }] });
});
test('pendencia-review-ainda-nega: review, parar e fechamento barram tudo, com ou sem `dono` junto; a lista leva as duas', () => {
  const p = plano(['a'], ['b']);
  // review (MAJOR) + dono: aprender com as 2, nunca despachar
  const rv = diario(ini('a'), con('a'), reprovaMajor('a'), mensagemDono());
  assert.deepEqual(proximaAcaoNucleo(p, rv, sinais()), { tipo: 'aprender', pendencias: [{ sessao: 's1', seq: 3, tipo: 'review' }, { sessao: 's1', seq: 4, tipo: 'dono' }] });
  // fechada a `dono`, a review ainda barra
  assert.deepEqual(proximaAcaoNucleo(p, diario(ini('a'), con('a'), reprovaMajor('a'), mensagemDono(), nada('s1', 4)), sinais()), { tipo: 'aprender', pendencias: PEND_REVIEW_3 });
  // integrar e pousar também seguem barrados pela review
  assert.equal(proximaAcaoNucleo(p, diario(ini('a'), con('a'), reprovaMajor('a'), ...aprovada('b'), mensagemDono()), sinais()).tipo, 'aprender');
  assert.equal(proximaAcaoNucleo(plano(['a']), diario(ini('a'), con('a'), reprovaMajor('a'), mensagemDono()), NX()).tipo, 'aprender');
  // parar manual + dono
  assert.deepEqual(proximaAcaoNucleo(p, diario(pararEv('nao_conseguiu'), mensagemDono()), sinais()), { tipo: 'aprender', pendencias: [{ sessao: 's1', seq: 1, tipo: 'parar' }, { sessao: 's1', seq: 2, tipo: 'dono' }] });
  // fechamento (tudo integrado, ainda aberto) + dono
  const t = plano(['a']);
  assert.deepEqual(proximaAcaoNucleo(t, diario(...pronta('a'), mensagemDono()), sinais()), { tipo: 'aprender', pendencias: [{ sessao: 's1', seq: 4, tipo: 'fechamento' }, { sessao: 's1', seq: 5, tipo: 'dono' }] });
});
test('pendencia-dono-nao-esconde-parar-nem-espera: pausa, teto de tokens e CI vermelho seguem acima; plano vazio com `dono` é nao_conseguiu', () => {
  const p = plano(['a']);
  const evs = diario(mensagemDono());
  assert.deepEqual(proximaAcaoNucleo(p, evs, sinais({ pausado: true })), { tipo: 'esperar', motivo: 'pausado' });
  assert.deepEqual(proximaAcaoNucleo(plano(), evs, sinais()), { tipo: 'parar', motivo: 'nao_conseguiu' });
  assert.deepEqual(proximaAcaoNucleo(p, diario(ci(false), ci(false), mensagemDono()), sinais()), { tipo: 'parar', motivo: 'ci_vermelho' });
});

test('negaDespacho-aprender-sempre: com ou sem fronteira consumida; concluir e integrar continuam livres', () => {
  const aprender = { tipo: 'aprender', pendencias: [{ sessao: 's1', seq: 3, tipo: 'review' }] } as const;
  assert.equal(negaDespacho(aprender, true), true);
  assert.equal(negaDespacho(aprender, false), true);
  assert.equal(negaDespacho({ tipo: 'concluir' }, true), false);
  assert.equal(negaDespacho({ tipo: 'integrar', tasks: ['a'] }, false), false);
});
test('progresso-inclui-aprendizado: aprendizado e aprendizado.nada contam como progresso (REQ-APR-2)', () => {
  assert.ok(TIPOS_DE_PROGRESSO.includes('aprendizado'));
  assert.ok(TIPOS_DE_PROGRESSO.includes('aprendizado.nada'));
});
test('dist-loop-nao-importa-node-nem-modulo-que-importe', () => {
  // o mod carrega `dist/loop.js` como módulo de hook: só import relativo e, transitivamente, nenhum `node:*` (medido: `claude plugin test`)
  const visto = new Set<string>();
  const visita = (nome: string): void => {
    if (visto.has(nome)) return;
    visto.add(nome);
    const js = readFileSync(join(GATES, 'dist', nome), 'utf8');
    assert.doesNotMatch(js, /from\s+['"]node:|import\s+['"]node:|require\(/, `dist/${nome} importa node:*`);
    assert.deepEqual([...js.matchAll(/\b(?:from|import)\s+['"]([^'"]+)['"]/g)].map((m) => m[1]).filter((m) => !m.startsWith('./')), [], `dist/${nome}: só import relativo (inclui 'path', 'fs' sem prefixo)`);
    const ts = readFileSync(join(GATES, 'src', nome.replace(/\.js$/, '.ts')), 'utf8');
    assert.deepEqual([...ts.matchAll(/\b(?:from|import)\s+['"]([^'"]+)['"]/g)].map((m) => m[1]).filter((m) => !m.startsWith('./')), [], `src/${nome}: só import relativo`);
    for (const m of js.matchAll(/\bfrom\s+['"]\.\/([^'"]+\.js)['"]/g)) visita(m[1]);
  };
  visita('loop.js');
  assert.ok(visto.has('formas.js'));
  // `loop.js` consome a projeção de `emenda.js` (fonte única, que usa `plano.js`): entram no fecho, e nenhum deles importa `node:*`
  assert.ok(visto.has('emenda.js') && visto.has('plano.js'), 'loop.js deve importar emenda.js (sem cópia da projeção)');
  // REQ-APR-2: a cláusula `aprender` usa a projeção de `pendencias.js` (sem cópia), que entra no fecho e também não importa `node:*`
  assert.ok(visto.has('pendencias.js'), 'loop.js deve importar pendencias.js (sem cópia da projeção)');
});

// ---- GM-14 T31 (Emenda 2, FIEL-8 b): reentrega com motivo. P1 da Sombra (t31-sombra-p1.md), ataques 1–15 no núcleo. Mutações M-F8a..g.
const MOTIVOS_R = ['gate', 'sombra', 'dono'] as const;
test('reentrega-concluida-mantem-rodada (b1): concluida + R => concluida, rodada igual, nos 3 motivos', () => {
  for (const m of MOTIVOS_R) {
    assert.deepEqual(estadoDe(diario(ini('a'), con('a'), ree('a', m))), { estado: 'concluida', rodada: 0 }, m);
    const r1 = [ini('a'), con('a'), ver('a', 'REPROVADO', 1, 1), ini('a', 'correcao'), con('a')] as Par[];
    assert.deepEqual(estadoDe(diario(...r1, ree('a', m))), { estado: 'concluida', rodada: 1 }, `${m} após r1`);
  }
});
test('reentrega-aprovada-anula-o-aprovado (b2): aprovada + R => concluida, rodada − 1; o próximo veredito declara a rodada anulada', () => {
  for (const m of MOTIVOS_R) {
    assert.deepEqual(estadoDe(diario(...aprovada('a'), ree('a', m))), { estado: 'concluida', rodada: 0 }, m);
    assert.deepEqual(estadoDe(diario(...aprovada('a'), ree('a', m), ver('a', 'APROVADO', 1))), { estado: 'aprovada', rodada: 1 }, `${m}: veredito 1 passa`);
    assert.deepEqual(estadoDe(diario(...aprovada('a'), ree('a', m), ver('a', 'APROVADO', 2))), { invalido: 'rodada fora de sequência' }, `${m}: veredito 2 mente`);
  }
});
test('reentrega-motivo-invalido (b6): motivo fora de gate|sombra|dono, null, vazio ou número => "motivo inválido"', () => {
  for (const m of ['x', null, '', 3, 'GATE', true, ['gate']]) {
    assert.deepEqual(estadoDe(diario(ini('a'), con('a'), ree('a', m))), { invalido: 'motivo inválido' }, JSON.stringify(m));
    assert.deepEqual(estadoDe(diario(...aprovada('a'), ree('a', m))), { invalido: 'motivo inválido' }, JSON.stringify(m));
    assert.deepEqual(proximaAcao(plano(['a']), diario(...aprovada('a'), ree('a', m)), sinais()), invalido, JSON.stringify(m));
  }
});
test('reentrega-sem-motivo-e-a-chave-de-2-0-0: motivo ausente (ou undefined) = task.concluida, nunca reentrega', () => {
  assert.deepEqual(estadoDe(diario(ini('a'), ['task.concluida', { task: 'a', sha: 'x', motivo: undefined }])), { estado: 'concluida', rodada: 0 });
  assert.deepEqual(estadoDe(diario(...aprovada('a'), con('a'))), { invalido: 'task.concluida em aprovada' }, 'b4: P em aprovada segue inválido');
  assert.deepEqual(estadoDe(diario(ini('a'), con('a'), con('a'))), { invalido: 'task.concluida em concluida' }, 'b4: P em concluida segue inválido');
});
test('reentrega-no-teto-invalida (ataque 1): R em no_teto é diário inválido e a proxima para, nos 3 motivos', () => {
  for (const m of MOTIVOS_R) {
    assert.deepEqual(estadoDe(diario(...noTeto('a'), ree('a', m))), { invalido: 'concluida.reentrega em no_teto' }, m);
    assert.deepEqual(proximaAcao(plano(['a']), diario(...noTeto('a'), ree('a', m)), sinais()), invalido, m);
  }
  assert.deepEqual(estadoDe(diario(...noTeto('a'), con('a'))), { estado: 'no_teto', rodada: 2 }, 'P em no_teto segue autotransição');
});
test('reentrega-integrada-invalida (ataque 2): R depois de integrada nunca reabre', () => {
  for (const m of MOTIVOS_R) assert.deepEqual(estadoDe(diario(...pronta('a'), ree('a', m))), { invalido: 'concluida.reentrega em integrada' }, m);
});
for (const [estado, evs] of [
  ['pendente', []], ['implementando', [ini('a')]], ['em_revisao', [ini('a'), con('a'), ini('a', 'revisor')]],
  ['reprovada', [ini('a'), con('a'), ver('a', 'REPROVADO', 1, 1)]], ['corrigindo', [ini('a'), con('a'), ver('a', 'REPROVADO', 1, 1), ini('a', 'correcao')]],
] as [EstadoTask, Par[]][]) {
  test(`reentrega-em-${estado}-invalida (b3, ataque 12): par ausente nos 3 motivos`, () => {
    for (const m of MOTIVOS_R) assert.deepEqual(estadoDe(diario(...evs, ree('a', m))), { invalido: `concluida.reentrega em ${estado}` }, m);
  });
}
test('reentrega-duas-seguidas-rodada-nunca-negativa (ataque 6): − 1 só sai de aprovada', () => {
  assert.deepEqual(estadoDe(diario(...aprovada('a'), ree('a', 'gate', 's1'), ree('a', 'sombra', 's2'))), { estado: 'concluida', rodada: 0 });
  assert.deepEqual(estadoDe(diario(...aprovada('a'), ree('a', 'gate', 's1'), ree('a', 'dono', 's2'), ree('a', 'gate', 's3'))), { estado: 'concluida', rodada: 0 });
});
test('reentrega-r2-nao-foge-do-teto (ataque 7): aprovada em 2 => R => espera 2; REPROVADO 2 com achado => no_teto', () => {
  const r2 = [ini('a'), con('a'), ver('a', 'REPROVADO', 1, 1), ini('a', 'correcao'), con('a'), ver('a', 'APROVADO', 2)] as Par[];
  assert.deepEqual(estadoDe(diario(...r2)), { estado: 'aprovada', rodada: 2 });
  assert.deepEqual(estadoDe(diario(...r2, ree('a'))), { estado: 'concluida', rodada: 1 });
  assert.deepEqual(estadoDe(diario(...r2, ree('a'), ver('a', 'REPROVADO', 2, 1))), { estado: 'no_teto', rodada: 2 });
  assert.deepEqual(estadoDe(diario(...r2, ree('a'), ver('a', 'REPROVADO', 3, 1))), { invalido: 'rodada fora de sequência' }, 'a R não abre rodada extra');
});
test('reentrega-determinismo (ataque 8a): reler o mesmo diário dá o mesmo estado e rodada', () => {
  const evs = diario(...aprovada('a'), ree('a'));
  const a = estadoDe(evs);
  const b = estadoDe(structuredClone(evs));
  assert.deepEqual(a, b);
  assert.deepEqual(a, { estado: 'concluida', rodada: 0 }, 'r − 1 = 0 é valor, não ausência');
});
test('reentrega-diario-2-0-0-sem-motivo-projeta-igual (ataque 9): ciclo completo e r1 reprovada => correção => concluida', () => {
  assert.deepEqual(estadoDe(diario(...pronta('a'))), { estado: 'integrada', rodada: 1 });
  assert.deepEqual(estadoDe(diario(ini('a'), con('a'), ver('a', 'REPROVADO', 1, 1), ini('a', 'correcao'), con('a'))), { estado: 'concluida', rodada: 1 });
  assert.deepEqual(estadoDe(diario(...aprovada('a'))), { estado: 'aprovada', rodada: 1 });
});
test('reentrega-nao-pula-review (ataque 11): depois da R a proxima despacha revisor, nunca integrar; podeIntegrar falso', () => {
  const p = plano(['a']);
  assert.deepEqual(proximaAcao(p, diario(...aprovada('a')), sinais()), { tipo: 'integrar', tasks: ['a'] });
  for (const m of MOTIVOS_R) {
    assert.deepEqual(proximaAcao(p, diario(...aprovada('a'), ree('a', m)), sinais()), { tipo: 'despachar', itens: [{ task: 'a', papel: 'revisor' }] }, m);
    assert.equal(podeIntegrar(p, diario(...aprovada('a'), ree('a', m)), 'a'), false, m);
    assert.equal(podeIntegrar(p, diario(...aprovada('a'), ree('a', m), ini('a', 'revisor'), ver('a', 'APROVADO', 1)), 'a'), true, `${m}: APROVADO novo libera`);
  }
});
test('reentrega-relogio-voltando-o-nucleo-aceita (ataque 8b): a defesa mora na borda; o núcleo projeta pela ordem', () => {
  const i = ev(1, '2026-11-03T00:00:01.000Z', 'A', ...ini('a'));
  const c = ev(2, '2026-11-03T00:00:02.000Z', 'A', ...con('a'));
  const rv = ev(3, '2026-11-03T00:00:05.000Z', 'A', ...ini('a', 'revisor'));
  const v = ev(4, '2026-11-03T00:00:06.000Z', 'A', ...ver('a', 'APROVADO', 1));
  const r = ev(1, '2026-11-03T00:00:03.000Z', 'B', ...ree('a'));
  const ord = ordenar([i, c, rv, v, r]);
  assert.ok(ord.ok);
  assert.deepEqual(ord.eventos.map((e) => e.seq + e.sessao), ['1A', '2A', '1B', '3A', '4A'], 'R intercala antes do APROVADO');
});

// ═══════════════════════════════════════ GM-14 T36 (FIEL-15, emenda 13): a Sombra libera o teto 1 vez por task
// Núcleo: `reaberta.sombra` só tira do teto (no_teto ⇒ pendente, rodada 0); em qualquer outro estado é par ausente (diário inválido).
// Vista: origem `(Sombra)` (REQ-LNG-1), RECENTE do painel, histórico e registro dizem "a Sombra liberou a <task>".
test('t36-sombra-tira-do-teto-e-zera-a-rodada', () => {
  assert.deepEqual(estadoDe(diario(...noTeto('a'), sombraLib('a'))), { estado: 'pendente', rodada: 0 });
  // fora do teto é par ausente: a Sombra nunca grava evento sem efeito que parece liberação
  for (const pre of [[], [ini('a')], [ini('a'), con('a')], [ini('a'), con('a'), ver('a', 'REPROVADO', 1, 1)], aprovada('a'), pronta('a')]) {
    assert.ok('invalido' in estadoDe(diario(...pre, sombraLib('a'))), JSON.stringify(pre));
  }
  // origem fora da lista segue inválida (a `sombra` não abre a porta para outra)
  assert.ok('invalido' in estadoDe(diario(...noTeto('a'), ['task.reaberta', { task: 'a', origem: 'Sombra' }])));
  // o loop segue: depois da Sombra, a task volta ao despacho
  assert.deepEqual(proximaAcao(plano(['a']), diario(...noTeto('a'), sombraLib('a')), sinais()), { tipo: 'despachar', itens: [{ task: 'a', papel: 'implementador' }] });
  // a 2ª é do dono: depois de novo teto, o dono tira do teto como sempre
  assert.deepEqual(estadoDe(diario(...noTeto('a'), sombraLib('a'), ...noTeto('a'), dono('a'))), { estado: 'pendente', rodada: 0 });
});

test('t36-origem-da-sombra-e-sombra-nunca-automatico-nem-voce', async () => {
  const { origemDe } = await import('../src/origem.ts');
  const r = (dados: Record<string, unknown>) => origemDe(ev(1, '2026-11-03T00:00:00.000Z', 's1', 'task.reaberta', dados));
  assert.equal(r({ task: 'T1', origem: 'sombra', hash: 'e'.repeat(64) }), '(Sombra)');
  assert.equal(r({ task: 'T1', origem: 'dono' }), '(você)');
  assert.equal(r({ task: 'T1', origem: 'retomada' }), '(automático)');
  assert.equal(r({ task: 'T1', origem: 'Sombra' }), '(automático)');
});

test('t36-registro-lista-a-sombra-e-o-dono', async () => {
  const { montarRegistro } = await import('../src/registro.ts');
  const evs = diario(...noTeto('a'), sombraLib('a'), ...noTeto('a'), dono('a'));
  const texto = montarRegistro('GM-10', evs, null);
  const secao = texto.split('## Liberações de teto')[1].split('\n## ')[0];
  const linhas = secao.split('\n').filter((l) => l.startsWith('- '));
  assert.deepEqual(linhas, [
    `- s1:7 · task a · a Sombra liberou a a · decisão ${'e'.repeat(12)}`,
    '- s1:14 · task a · liberada pelo dono',
  ]);
  // retomada não é liberação
  assert.doesNotMatch(montarRegistro('GM-10', diario(...noTeto('a'), retomada('a')), null), /Sombra liberou|liberada pelo dono/);
});

test('t36-historico-e-recente-dizem-a-sombra-liberou', async () => {
  const { fraseHistorico } = await import('../src/painel-texto.ts');
  const { linhaTecnica } = await import('../src/origem.ts');
  const ctx = { nomes: new Map(), lider: 'L', sabio: 'S', porAgente: new Map(), fuso: 'UTC', agoraMs: Date.parse('2026-11-03T01:00:00Z'), textoParar: () => null };
  const f = fraseHistorico(ev(1, '2026-11-03T00:00:00.000Z', 's1', ...sombraLib('T9')), ctx);
  assert.deepEqual(f, { glifo: '▶', cor: 'success', texto: 'a Sombra liberou a T9' });
  assert.equal(linhaTecnica(f!.texto), false);
  assert.deepEqual(fraseHistorico(ev(1, '2026-11-03T00:00:00.000Z', 's1', ...dono('T9')), ctx), { glifo: '▶', cor: 'success', texto: 'dono liberou T9' });

  const { projetarPainel } = await import('../src/painel.ts');
  const p: Plano = { entrega: 'GM-14', tasks: [{ id: 'T1', deps: [], arquivos: [] }] };
  const evs = diario(...noTeto('T1'), sombraLib('T1'));
  const entrada = {
    decisaoEntrega: null, pausado: false, contexto: { percent: 40, tokens: null, window: null }, limites: { h5: null, d7: null }, x: 50, agentes: [],
    pacote: { nome: 'P', lider: 'L', sabio: 'S', nomes: ['A', 'B', 'C', 'D'] }, notificacao: null, agoraMs: Date.parse('2026-11-03T01:00:00Z'), fuso: 'UTC', titulo: null, politica: { politica: 'continua', dias: null },
    entregaId: 'GM-14', modeloSessao: null, specSha: null,
    fatos: { branch: 'enabler/GM-14-x', idPadrao: '[A-Z]+-\\d+', specs: [], plano: { tasks: ['T1'] }, ledger: false, gh: 'ok', ultimas: [], sessao: 's1' },
  };
  const s = projetarPainel(p, evs, entrada as never);
  const item = (s.recente ?? []).find((i) => /Sombra/.test(i.texto));
  assert.ok(item, JSON.stringify(s.recente));
  assert.equal(item.texto, 'a Sombra liberou a T1');
  assert.equal(item.origem, '(Sombra)');
  // DEPENDE (5): com a task fora do teto, o item do teto sai, como na liberação do dono
  assert.equal(JSON.stringify(s.depende ?? []).includes('limite de revis'), false, JSON.stringify(s.depende));
  const preso = projetarPainel(p, diario(...noTeto('T1')), entrada as never);
  assert.equal(JSON.stringify(preso.depende ?? []).includes('T1'), true, 'controle: no teto, o item existe');
});

// ───────────────────────── GM-14 T34 (FIEL-14 e, f): pouso pendente é regra do produto
/** `pousoPendente` COM onboarding (a regra da FIEL-14 e); o fato de onboarding vem de quem chama (FIEL-14 h). */
const pp = (evs: Evento[] | null) => pousoPendente(evs, true);
/** Como `loop.mjs proxima`: o sinal vem da regra única `pousoPendente` (o núcleo só o consome). */
const viaCli = (p: Plano, evs: Evento[], s: Sinais) => proximaAcaoNucleo(p, evs, { ...s, pousoPendente: pp(evs).pendente } as Sinais);
const pouso = (seq: number, seg: number, sessao = 'S1'): Evento => ev(seq, new Date(Date.UTC(2026, 10, 3, 1, 0, seg)).toISOString(), sessao, 'sessao.pouso', { percent: 55, x: 50, via: 'dono' });
const inicio = (seq: number, seg: number, sessao: string, origem: string): Evento => ev(seq, new Date(Date.UTC(2026, 10, 3, 1, 0, seg)).toISOString(), sessao, 'sessao.inicio', { origem });

test('pouso-pendente-tabela: clear de outra sessão tira (e, GM-23 T2, o da mesma sessão); startup e resume não; clear anterior ao pouso não', async () => {
  const nada = { pendente: false, sessao: null, seq: null };
  assert.deepEqual(pp([]), nada);
  assert.deepEqual(pp(null), nada);
  assert.deepEqual(pp([inicio(1, 1, 'S2', 'clear')]), nada);
  assert.deepEqual(pp([pouso(1, 5)]), { pendente: true, sessao: 'S1', seq: 1 });
  // clear-de-outra-sessao-tira-pendente
  assert.deepEqual(pp([pouso(1, 5), inicio(1, 9, 'S2', 'clear')]), nada);
  // sessao-paralela-startup-nao-tira-pendente / resume-nao-tira-pendente
  assert.equal(pp([pouso(1, 5), inicio(1, 9, 'S2', 'startup')]).pendente, true);
  assert.equal(pp([pouso(1, 5), inicio(1, 9, 'S2', 'resume')]).pendente, true);
  assert.equal(pp([pouso(1, 5), inicio(1, 9, 'S2', 'compact')]).pendente, true);
  // GM-23 T2 (REQ-POU-2, M5/#62): o `clear` da MESMA sessão (id reaproveitado) também limpa; clear anterior ao pouso não vale; ts igual não é posterior
  assert.equal(pp([pouso(1, 5), inicio(2, 9, 'S1', 'clear')]).pendente, false);
  assert.equal(pp([inicio(1, 1, 'S2', 'clear'), pouso(2, 5)]).pendente, true);
  assert.equal(pp([pouso(1, 5), inicio(1, 5, 'S2', 'clear')]).pendente, true);
  // novo pouso depois do clear volta a pedir (D-W3); o seq devolvido é o do último
  assert.deepEqual(pp([pouso(1, 5), inicio(1, 9, 'S2', 'clear'), pouso(2, 12, 'S2')]), { pendente: true, sessao: 'S2', seq: 2 });
  // a ordem do array não manda: vale o ts
  assert.deepEqual(pp([inicio(1, 9, 'S2', 'clear'), pouso(1, 5)]), nada);
  // `sessao.retomada` (de qualquer via) sozinha NÃO tira o pendente (FIEL-14 e: só `sessao.inicio {origem:'clear'}` de outra sessão)
  const ret = (seq: number, seg: number, dados: Record<string, unknown>) => ev(seq, new Date(Date.UTC(2026, 10, 3, 1, 0, seg)).toISOString(), 'S1', 'sessao.retomada', dados);
  assert.equal(pp([pouso(1, 5), ret(2, 9, { via: 'mod', chars: 5 })]).pendente, true);
  assert.equal(pp([pouso(1, 5), ret(2, 9, { via: 'dono' })]).pendente, true);
  assert.equal(pp([pouso(1, 5), ret(2, 9, {})]).pendente, true);
  // origem fora da forma não limpa
  assert.equal(pp([pouso(1, 5), ev(1, new Date(Date.UTC(2026, 10, 3, 1, 0, 9)).toISOString(), 'S2', 'sessao.inicio', {})]).pendente, true);
});

test('sessao.retomada sozinha não tira o pendente (via mod, via dono, sem via); com o clear de outra sessão, tira', () => {
  const ret = (seq: number, seg: number, dados: Record<string, unknown>) => ev(seq, new Date(Date.UTC(2026, 10, 3, 1, 0, seg)).toISOString(), 'S1', 'sessao.retomada', dados);
  for (const dados of [{ via: 'mod', chars: 5 }, { via: 'dono' }, {}]) {
    assert.deepEqual(pp([pouso(1, 5), ret(2, 9, dados)]), { pendente: true, sessao: 'S1', seq: 1 }, JSON.stringify(dados));
  }
  assert.equal(pp([pouso(1, 5), inicio(1, 8, 'S2', 'clear'), ret(2, 9, { via: 'mod' })]).pendente, false);
});

test('pouso-pendente-chave-por-pouso: o estado do painel carrega pousoPendente.seq e a chavePouso do mod dá chave nova a cada pouso (FIEL-14 d)', async () => {
  const { projetarPainel } = await import('../src/painel.ts');
  const { chavePouso } = await import('../../mod/painel.mjs' as string);
  const p: Plano = { entrega: 'GM-14', tasks: [{ id: 'a', deps: [], arquivos: [] }] };
  const entrada = {
    decisaoEntrega: null, pausado: false, contexto: { percent: 40, tokens: null, window: null }, limites: { h5: null, d7: null }, x: 50, agentes: [],
    pacote: { nome: 'P', lider: 'L', sabio: 'S', nomes: ['A', 'B', 'C', 'D'] }, notificacao: null, agoraMs: Date.parse('2026-11-03T03:00:00Z'), fuso: 'UTC', titulo: null, politica: { politica: 'continua', dias: null },
    entregaId: 'GM-14', modeloSessao: null, specSha: null, onboarding: true,
    fatos: { branch: 'enabler/GM-14-x', idPadrao: '[A-Z]+-\\d+', specs: [], plano: { tasks: ['a'] }, ledger: false, gh: 'ok', ultimas: [], sessao: 'S1' },
  };
  // GM-15 T35 (r.12, D-P13): o pedido de /clear é medido: fronteira (veredito) e a leitura própria da sessão S1 em 60 %
  const base = diario(ini('a'), con('a'), ver('a', 'APROVADO', 1));
  const comMedicao = { ...entrada, medicaoPouso: { x: 50, agoraMs: entrada.agoraMs, sessaoAtual: 'S1', leituras: [{ sessao: 'S1', percent: 60, fonte: 'mod', emMs: entrada.agoraMs }] } };
  const e1 = projetarPainel(p, [...base, pouso(10, 30)], comMedicao as never) as unknown as Record<string, unknown>;
  const e2 = projetarPainel(p, [...base, pouso(10, 30), inicio(1, 40, 'S2', 'clear'), pouso(2, 50, 'S2')], comMedicao as never) as unknown as Record<string, unknown>;
  assert.equal((e1.pousoPendente as { pendente: boolean }).pendente, true);
  const k1 = chavePouso(e1), k2 = chavePouso(e2);
  assert.match(k1, /^GM-14\|pouso\|\d+$/);
  assert.match(k2, /^GM-14\|pouso\|\d+$/);
  assert.notEqual(k1, k2);
});

test('pouso-pendente-nao-despacha-nem-revisor: concluida com pouso pendente ⇒ pousar; sem pouso, revisor (controle)', () => {
  const p = plano(['a']);
  const base = diario(ini('a'), con('a'));
  assert.equal(viaCli(p, base, sinais()).tipo, 'despachar');
  assert.deepEqual(viaCli(p, [...base, pouso(10, 30)], sinais()), { tipo: 'pousar' });
  // abaixo OU acima de x: o contexto não decide quando o pouso está pendente (M-W1: revisor despachado)
  assert.deepEqual(viaCli(p, [...base, pouso(10, 30)], sinais({ percent: 80 })), { tipo: 'pousar' });
  assert.deepEqual(viaCli(p, [...base, pouso(10, 30)], sinais({ percent: null })), { tipo: 'pousar' });
});

test('pouso-pendente-nao-despacha-task-nem-integra: pendente sem vivos ⇒ pousar, nunca integrar nem implementador', () => {
  assert.deepEqual(viaCli(plano(['a'], ['b']), [...diario(...aprovada('a')), pouso(10, 30)], sinais()), { tipo: 'pousar' });
  assert.deepEqual(viaCli(plano(['a']), [pouso(10, 30)], sinais()), { tipo: 'pousar' });
});

test('pouso-pendente-com-vivos-espera: agente ativo ⇒ esperar pouso_pendente, nada novo', () => {
  const p = plano(['a']);
  const evs = [...diario(ini('a'), con('a')), pouso(10, 30)];
  assert.deepEqual(viaCli(p, evs, sinais({ vivos: 1 })), { tipo: 'esperar', motivo: 'pouso_pendente' });
  assert.deepEqual(viaCli(plano(['a'], ['b']), [...diario(...aprovada('a')), pouso(10, 30)], sinais({ vivos: 1 })), { tipo: 'esperar', motivo: 'pouso_pendente' });
});

test('T59-impasse-revisor-pendente: pouso da fronteira feito, `a` integrada, `b` concluída (revisor pendente), contexto >= X ⇒ 0 vivos pousar; com vivos esperar; nunca despachar o revisor (emenda 67)', () => {
  const p = plano(['a'], ['b']);
  const evs = [...diario(...pronta('a')), pouso(10, 30), ...diario(ini('b'), con('b')).map((e, i) => ({ ...e, seq: 20 + i, ts: new Date(Date.UTC(2026, 10, 3, 1, 5, i)).toISOString() }))];
  // o sinal real: o núcleo recebe o pendente de quem lê o diário e o percent da própria sessão
  assert.deepEqual(viaCli(p, evs, sinais({ percent: 61 })), { tipo: 'pousar' });
  assert.deepEqual(viaCli(p, evs, sinais({ percent: 61, vivos: 2 })), { tipo: 'esperar', motivo: 'pouso_pendente' });
  assert.deepEqual(viaCli(p, evs, sinais({ percent: null })), { tipo: 'pousar' });
  // controle: sem o pouso, o revisor segue despachado (a 2.0 acima de X)
  assert.equal(viaCli(p, [...diario(...pronta('a'), ini('b'), con('b'))], sinais({ percent: 61 })).tipo, 'despachar');
});

test('pouso-pendente-sem-vivos-repete-pousar: a cada chamada, e clear de outra sessão volta a despachar', () => {
  const p = plano(['a']);
  const evs = [...diario(ini('a'), con('a')), pouso(10, 30)];
  assert.deepEqual(viaCli(p, evs, sinais()), { tipo: 'pousar' });
  assert.deepEqual(viaCli(p, [...evs, pouso(11, 40)], sinais()), { tipo: 'pousar' });
  assert.equal(viaCli(p, [...evs, inicio(1, 45, 'S2', 'clear')], sinais()).tipo, 'despachar');
  assert.deepEqual(viaCli(p, [...evs, inicio(1, 45, 'S2', 'startup')], sinais()), { tipo: 'pousar' });
});

test('pouso-pendente-nao-vence-o-que-vem-antes: pausa, teto de tokens e podePousar falso mantêm as respostas deles', () => {
  const p = plano(['a']);
  const evs = [...diario(ini('a'), con('a')), pouso(10, 30)];
  assert.deepEqual(viaCli(p, evs, sinais({ pausado: true })), { tipo: 'esperar', motivo: 'pausado' });
  assert.deepEqual(viaCli(p, evs, sinais({ podePousar: false })), { tipo: 'parar', motivo: 'sem_pouso' });
});

test('pouso-pendente-regra-unica (GM-15 T35 r.12): o painel e o núcleo dão a resposta de `pedidoDeClear` para a mesma tabela, medida; sem medição nenhum pede /clear', async () => {
  const { projetarPainel } = await import('../src/painel.ts');
  const p: Plano = { entrega: 'GM-14', tasks: [{ id: 'a', deps: [], arquivos: [] }] };
  const entrada = {
    decisaoEntrega: null, pausado: false, contexto: { percent: 40, tokens: null, window: null }, limites: { h5: null, d7: null }, x: 50, agentes: [],
    pacote: { nome: 'P', lider: 'L', sabio: 'S', nomes: ['A', 'B', 'C', 'D'] }, notificacao: null, agoraMs: Date.parse('2026-11-03T03:00:00Z'), fuso: 'UTC', titulo: null, politica: { politica: 'continua', dias: null },
    entregaId: 'GM-14', modeloSessao: null, specSha: null, onboarding: true,
    fatos: { branch: 'enabler/GM-14-x', idPadrao: '[A-Z]+-\\d+', specs: [], plano: { tasks: ['a'] }, ledger: false, gh: 'ok', ultimas: [], sessao: 'S1' },
  };
  const casos: [string, Evento[]][] = [
    ['sem pouso', []],
    ['pouso', [pouso(10, 30)]],
    ['clear de outra', [pouso(10, 30), inicio(1, 40, 'S2', 'clear')]],
    ['startup', [pouso(10, 30), inicio(1, 40, 'S2', 'startup')]],
    ['resume', [pouso(10, 30), inicio(1, 40, 'S2', 'resume')]],
    ['clear e novo pouso', [pouso(10, 30), inicio(1, 40, 'S2', 'clear'), pouso(2, 50, 'S2')]],
  ];
  const med = { x: 50, agoraMs: entrada.agoraMs, sessaoAtual: 'S1', leituras: [{ sessao: 'S1', percent: 60, fonte: 'mod', emMs: entrada.agoraMs }] };
  for (const [nome, extra] of casos) {
    const evs = [...diario(ini('a'), con('a'), ver('a', 'APROVADO', 1)), ...extra];
    const esperado = pedidoDeClear(evs, true, med).pendente;
    const noPainel = JSON.stringify(projetarPainel(p, evs, { ...entrada, medicaoPouso: med } as never).depende ?? []).includes('limpar a conversa');
    const noNucleo = proximaAcaoNucleo(plano(['a']), evs, { ...sinais(), pousoPendente: esperado } as Sinais).tipo === 'pousar';
    assert.equal(noPainel, esperado, `painel: ${nome}`);
    assert.equal(noNucleo, esperado, `núcleo: ${nome}`);
    // sem medição (D-P13): nunca pede /clear, mesmo com o pouso por evento pendente
    assert.equal(JSON.stringify(projetarPainel(p, evs, entrada as never).depende ?? []).includes('limpar a conversa'), false, `sem medição: ${nome}`);
  }
  assert.equal(pedidoDeClear([...diario(ini('a'), con('a'), ver('a', 'APROVADO', 1)), pouso(10, 30)], true, med).pendente, true, 'controle: o caso "pouso" pede');
  for (const f of ['../src/painel.ts', '../scripts/loop.mjs']) {
    const fonte = readFileSync(fileURLToPath(new URL(f, import.meta.url)), 'utf8');
    assert.match(fonte, /from '\.{1,2}\/(dist\/)?pouso-pendente\.(ts|js)'/, f);
    assert.doesNotMatch(fonte, /origem\s*===?\s*'clear'/, `${f} não pode ter regra própria`);
    assert.doesNotMatch(fonte, /\[[^\]]*'clear'[^\]]*\]\s*\.includes\(|'sessao\.inicio'/, `${f} não pode ter regra própria (includes / tipo sessao.inicio)`);
  }
});

test('pouso-pendente-sem-onboarding-nunca-pendente (FIEL-14 h): sem o fato de onboarding a regra devolve não pendente, com ou sem sessao.inicio; com onboarding, pendente', () => {
  const nada = { pendente: false, sessao: null, seq: null };
  const evs = [pouso(1, 5)];
  assert.deepEqual(pousoPendente(evs, false), nada);
  assert.deepEqual(pousoPendente(evs, undefined as never), nada);
  assert.deepEqual(pousoPendente(evs), nada, 'sem o 2º argumento: fail-closed para "não pendente"');
  assert.deepEqual(pousoPendente([pouso(1, 5), inicio(1, 9, 'S2', 'startup')], false), nada);
  assert.deepEqual(pousoPendente(evs, true), { pendente: true, sessao: 'S1', seq: 1 });
  // o núcleo, ligado como o CLI liga: sem onboarding o pouso não trava `proxima` (comportamento da 2.0)
  const base = diario(ini('a'), con('a'));
  const semOnb = proximaAcaoNucleo(plano(['a']), [...base, pouso(10, 30)], { ...sinais(), pousoPendente: pousoPendente([...base, pouso(10, 30)], false).pendente } as Sinais);
  assert.equal(semOnb.tipo, 'despachar');
});

test('pouso-pendente-painel-sem-onboarding (GM-15 T35 r.12): sem medição o painel não mostra "limpar a conversa", com ou sem onboarding; medido, mostra', async () => {
  const { projetarPainel } = await import('../src/painel.ts');
  const p: Plano = { entrega: 'GM-14', tasks: [{ id: 'a', deps: [], arquivos: [] }] };
  const entrada = {
    decisaoEntrega: null, pausado: false, contexto: { percent: 40, tokens: null, window: null }, limites: { h5: null, d7: null }, x: 50, agentes: [],
    pacote: { nome: 'P', lider: 'L', sabio: 'S', nomes: ['A', 'B', 'C', 'D'] }, notificacao: null, agoraMs: Date.parse('2026-11-03T03:00:00Z'), fuso: 'UTC', titulo: null, politica: { politica: 'continua', dias: null },
    entregaId: 'GM-14', modeloSessao: null, specSha: null,
    fatos: { branch: 'enabler/GM-14-x', idPadrao: '[A-Z]+-\\d+', specs: [], plano: { tasks: ['a'] }, ledger: false, gh: 'ok', ultimas: [], sessao: 'S1' },
  };
  const evs = [...diario(ini('a'), con('a'), ver('a', 'APROVADO', 1)), pouso(10, 30)];
  const txt = (o: Record<string, unknown>) => JSON.stringify(projetarPainel(p, evs, { ...entrada, ...o } as never).depende ?? []);
  assert.equal(txt({ onboarding: true }).includes('limpar a conversa'), false);
  assert.equal(txt({ onboarding: false }).includes('limpar a conversa'), false);
  assert.equal(txt({}).includes('limpar a conversa'), false);
  const med = { x: 50, agoraMs: entrada.agoraMs, sessaoAtual: 'S1', leituras: [{ sessao: 'S1', percent: 60, fonte: 'mod', emMs: entrada.agoraMs }] };
  assert.equal(txt({ onboarding: true, medicaoPouso: med }).includes('limpar a conversa'), true);
  const e = projetarPainel(p, evs, { ...entrada, onboarding: false } as never) as unknown as { pousoPendente: { pendente: boolean } };
  assert.equal(e.pousoPendente.pendente, false);
});

// ── GM-15 T5 (REQ-ENT-2): adiada e cortada saem do alvo ───────────────────────────────────────────────────────────────────────
const muitas = (n: number): Plano => plano(...Array.from({ length: n }, (_, i) => [`t${i + 1}`] as [string]));
test('adiada-fora-do-alvo: 58 tasks, 57 integradas, T8 adiada => concluir', () => {
  const p = muitas(58);
  const feitas = Array.from({ length: 58 }, (_, i) => `t${i + 1}`).filter((t) => t !== 't8').flatMap((t) => pronta(t));
  assert.equal(feitas.filter(([t]) => t === 'task.integrada').length, 57);
  assert.deepEqual(proximaAcao(p, diario(...feitas, fora('t8', 'adiada')), sinais()), { tipo: 'concluir' });
  assert.deepEqual(proximaAcao(p, diario(...feitas, fora('t8', 'cortada')), sinais()), { tipo: 'concluir' }, 'cortada idem');
  assert.deepEqual(proximaAcao(p, diario(...feitas), sinais()), { tipo: 'despachar', itens: [{ task: 't8', papel: 'implementador' }] }, 'sem o task.fora ela ainda é alvo');
});
test('cortada-nao-segura-concluir: nem a aprovada nem a pendente cortada seguram, e a mensagem de plano vazio não vale', () => {
  assert.deepEqual(proximaAcao(plano(['a'], ['b']), diario(...pronta('a'), fora('b', 'cortada')), sinais()), { tipo: 'concluir' });
  assert.deepEqual(proximaAcao(plano(['a'], ['b']), diario(...pronta('a'), ...aprovada('b'), fora('b', 'cortada')), sinais()), { tipo: 'concluir' });
  assert.deepEqual(proximaAcao(plano(['a'], ['b']), diario(...pronta('a'), ...noTeto('b'), fora('b', 'cortada')), sinais()), { tipo: 'concluir' });
});
test('cortada-com-emenda-aberta-espera-e-nao-concluir', () => {
  const p = planoR(T('a', [], ['REQ-A-1']), T('b', [], ['REQ-B-1']));
  const evs = [...diarioT(...pronta('a'), fora('b', 'cortada')), prop(1, 'REQ-A-1')];
  assert.deepEqual(proximaAcao(p, evs, sinais()), { tipo: 'esperar', motivo: 'emenda', propostas: [{ seq: 1, req: 'REQ-A-1' }] });
  assert.deepEqual(proximaAcao(p, diarioT(...pronta('a'), fora('b', 'cortada')), sinais()), { tipo: 'concluir' }, 'controle: sem proposta conclui');
});
test('tudo-fora-nao-e-sucesso: plano com todas adiadas/cortadas não conclui', () => {
  assert.deepEqual(proximaAcao(plano(['a'], ['b']), diario(fora('a', 'adiada'), fora('b', 'cortada')), sinais()), { tipo: 'parar', motivo: 'nao_conseguiu' });
});
test('no-teto-adiada-nao-para: o teto da task fora não gera parar teto_rodadas', () => {
  const p = plano(['a'], ['b']);
  assert.deepEqual(proximaAcao(p, diario(...noTeto('a'), ...pronta('b')), sinais()), tetoDe('a'), 'controle: no teto sem fora para');
  assert.deepEqual(proximaAcao(p, diario(...noTeto('a'), fora('a', 'adiada'), ...pronta('b')), sinais()), { tipo: 'concluir' });
  const q = plano(['a'], ['c']);
  assert.deepEqual(proximaAcao(q, diario(...noTeto('a'), fora('a', 'adiada')), sinais()), { tipo: 'despachar', itens: [{ task: 'c', papel: 'implementador' }] }, 'o resto segue');
  assert.deepEqual(proximaAcao(q, diario(...noTeto('a'), fora('a', 'adiada'), ini('c'), retomada('c'), ini('c')), sinais({ vivos: 0 })), { tipo: 'parar', motivo: 'nao_conseguiu', task: 'c' }, 'a órfã já retomada ainda para');
});
test('fora-no-pouso: so resta task fora => o pouso não é pedido (5d)', () => {
  const evs = diario(...pronta('a'), fora('b', 'adiada'));
  assert.deepEqual(proximaAcao(plano(['a'], ['b']), evs, NX()), { tipo: 'concluir' });
});
test('dependente-de-task-fora-nao-despacha nem integra', () => {
  const p = plano(['a'], ['b', ['a']]);
  assert.deepEqual(proximaAcao(p, diario(fora('a', 'adiada')), sinais()), { tipo: 'parar', motivo: 'nao_conseguiu', task: 'b' });
  assert.equal(podeIntegrar(p, diario(fora('a', 'adiada'), ...aprovada('b')), 'b'), false);
  assert.deepEqual(proximaAcao(p, diario(fora('a', 'adiada'), ...aprovada('b')), sinais()), { tipo: 'parar', motivo: 'nao_conseguiu', task: 'b' }, 'nunca integrar sobre dependência fora');
});
test('reabrir-volta-pendente-rodada-0: de qualquer fora, com dono ou Sombra', () => {
  for (const origem of ['dono', 'sombra']) {
    assert.deepEqual(estadoDe(diario(...noTeto('a'), fora('a', 'adiada'), reabFora('a', origem))), { estado: 'pendente', rodada: 0 }, `no_teto ${origem}`);
    assert.deepEqual(estadoDe(diario(ini('a'), con('a'), ver('a', 'REPROVADO', 1, 1), fora('a', 'cortada'), reabFora('a', origem))), { estado: 'pendente', rodada: 0 }, `reprovada ${origem}`);
  }
  assert.deepEqual(estadoDe(diario(...noTeto('a'), fora('a', 'adiada'))), { estado: 'adiada', rodada: 2 }, 'fora guarda a rodada até a volta');
  assert.deepEqual(proximaAcao(plano(['a']), diario(...noTeto('a'), fora('a'), reabFora('a')), sinais()), { tipo: 'despachar', itens: [{ task: 'a', papel: 'implementador' }] });
  // rodada 0 de verdade: o 1º veredito depois da volta é a rodada 1
  assert.deepEqual(estadoDe(diario(...noTeto('a'), fora('a'), reabFora('a'), ini('a'), con('a'), ver('a', 'APROVADO', 1))), { estado: 'aprovada', rodada: 1 });
});
test('reabrir-so-sai-de-fora: de:fora fora de adiada/cortada, sem de, retomada ou de errado => inválido', () => {
  assert.deepEqual(estadoDe(diario(reabFora('a'))), { invalido: 'reaberta.fora em pendente' });
  assert.deepEqual(estadoDe(diario(...pronta('a'), reabFora('a'))), { invalido: 'reaberta.fora em integrada' });
  assert.deepEqual(estadoDe(diario(fora('a'), reabFora('a', 'retomada'))), { invalido: 'origem inválida' });
  assert.deepEqual(estadoDe(diario(fora('a'), ['task.reaberta', { task: 'a', origem: 'dono', de: 'x' }])), { invalido: 'de inválido' });
  for (const origem of ['dono', 'retomada']) {
    assert.deepEqual(estadoDe(diario(fora('a'), ['task.reaberta', { task: 'a', origem }])), { invalido: 'reaberta.' + origem + ' em adiada' }, `sem de, ${origem}`);
  }
  assert.deepEqual(estadoDe(diario(fora('a', 'cortada'), reabFora('a'), reabFora('a'))), { invalido: 'reaberta.fora em pendente' }, 'volta 2x');
});
test('fora-em-voo-recusado: implementando, corrigindo e em_revisao não vão para fora', () => {
  const casos: [string, Par[]][] = [
    ['implementando', [ini('a')]],
    ['corrigindo', [ini('a'), con('a'), ver('a', 'REPROVADO', 1, 1), ini('a', 'correcao')]],
    ['em_revisao', [ini('a'), con('a'), ini('a', 'revisor')]],
  ];
  for (const [estado, evs] of casos) {
    for (const como of ['adiada', 'cortada'] as const) {
      assert.deepEqual(estadoDe(diario(...evs, fora('a', como))), { invalido: `fora.${como} em ${estado}` }, `${estado} ${como}`);
    }
    assert.deepEqual(foraPermitido(plano(['a']), diario(...evs), 'a'), { ok: false, motivo: 'estado', estado }, estado);
    assert.deepEqual(proximaAcao(plano(['a']), diario(...evs, fora('a')), sinais()), invalido, `${estado}: o diário com o evento vira inválido`);
  }
});
test('fora-de-integrada-recusado: integrada e fora de novo não vão para fora', () => {
  assert.deepEqual(estadoDe(diario(...pronta('a'), fora('a'))), { invalido: 'fora.adiada em integrada' });
  assert.deepEqual(estadoDe(diario(...pronta('a'), fora('a', 'cortada'))), { invalido: 'fora.cortada em integrada' });
  assert.deepEqual(estadoDe(diario(fora('a', 'adiada'), fora('a', 'cortada'))), { invalido: 'fora.cortada em adiada' }, 'adiada não vira cortada');
  assert.deepEqual(foraPermitido(plano(['a']), diario(...pronta('a')), 'a'), { ok: false, motivo: 'estado', estado: 'integrada' });
  assert.deepEqual(foraPermitido(plano(['a']), diario(fora('a')), 'a'), { ok: false, motivo: 'estado', estado: 'adiada' });
  assert.deepEqual(proximaAcao(plano(['a']), diario(...pronta('a'), fora('a')), sinais()), invalido);
});
test('task.fora com `como` fora do contrato => inválido (o campo é lido)', () => {
  assert.deepEqual(estadoDe(diario(['task.fora', { task: 'a', como: 'x', motivo: 'm', origem: 'dono' }])), { invalido: 'como inválido' });
  assert.deepEqual(estadoDe(diario(['task.fora', { task: 'a', motivo: 'm', origem: 'dono' }])), { invalido: 'como inválido' });
});
test('foraPermitido: livre, dependentes listados, dependente fora libera, diário inválido e task desconhecida', () => {
  const p = plano(['a'], ['b', ['a']], ['c', ['a']], ['d']);
  assert.deepEqual(foraPermitido(p, diario(), 'd'), { ok: true });
  assert.deepEqual(foraPermitido(p, diario(), 'a'), { ok: false, motivo: 'dependentes', dependentes: ['b', 'c'] });
  assert.deepEqual(foraPermitido(p, diario(fora('b', 'cortada')), 'a'), { ok: false, motivo: 'dependentes', dependentes: ['c'] });
  assert.deepEqual(foraPermitido(p, diario(fora('b', 'cortada'), fora('c', 'adiada')), 'a'), { ok: true });
  for (const de of [['aprovada', aprovada('a')], ['no_teto', noTeto('a')], ['reprovada', [ini('a'), con('a'), ver('a', 'REPROVADO', 1, 1)]], ['concluida', [ini('a'), con('a')]]] as [string, Par[]][]) {
    assert.deepEqual(foraPermitido(plano(['a']), diario(...de[1]), 'a'), { ok: true }, de[0]);
  }
  assert.deepEqual(foraPermitido(p, diario(), 'zz'), { ok: false, motivo: 'task_desconhecida' });
  assert.deepEqual(foraPermitido(p, [ev(2, '2026-11-03T00:00:01.000Z', 's1', ...ini('a')), ev(1, '2026-11-03T00:00:02.000Z', 's1', ...con('a'))], 'a'), { ok: false, motivo: 'diario_invalido' });
});
// GM-21 T6 (REQ-HER-1, cláusula negativa; MH1-b: pôr `task.herdada` em TIPOS_DE_TASK ⇒ cai): a herança nunca é progresso nem ciclo de task.
test('herdada-fora-do-loop: TIPOS_DE_TASK e TIPOS_DE_PROGRESSO não ganham task.herdada (deepEqual) e o loop o ignora', () => {
  assert.deepEqual([...TIPOS_DE_TASK], ['task.iniciada', 'task.concluida', 'review.veredito', 'task.integrada', 'task.reaberta', 'task.fora', 'task.bloqueada']);
  assert.deepEqual([...TIPOS_DE_PROGRESSO], [...TIPOS_DE_TASK, 'ci.resultado', 'spec.emendada', 'emenda.rejeitada', 'aprendizado', 'aprendizado.nada']);
  assert.equal(TIPOS_DE_TASK.includes('task.herdada'), false);
  assert.equal(TIPOS_DE_PROGRESSO.includes('task.herdada'), false);
  // com `task.herdada` no diário, o loop decide e mede igual: nada vira ciclo de task nem progresso
  const herdada: [TipoEvento, Record<string, unknown>] = ['task.herdada', { task: 'a', origem: { tipo: 'pr', ref: '10' } }];
  const base = diario(ini('b'));
  const com = diario(herdada, ini('b'));
  assert.deepEqual(proximaAcao(plano(['a', 'b']), com, sinais()), proximaAcao(plano(['a', 'b']), base, sinais()));
  assert.deepEqual(estadoDe(com), { invalido: 'tipo fora do contrato de task' }, 'estadoDe recusa task.herdada: não é evento de task');
  assert.notDeepEqual(estadoDe(base), estadoDe(com));
  assert.equal(proximaAcao(plano(['a']), diario(herdada), sinais()).tipo, 'despachar', 'herdar a task a não a tira do plano: o loop só lê task.iniciada e companhia');
});

test('task.fora é evento de task e de progresso (o Stop e o painel o enxergam)', () => {
  assert.ok(TIPOS_DE_TASK.includes('task.fora'));
  assert.ok(TIPOS_DE_PROGRESSO.includes('task.fora'));
});

// GM-15 T12 (REQ-AUT-1 núcleo): trava parcial não para o loop
const retomarA = (t: string) => ({ tipo: 'retomar', task: t });
test('teto-numa-task-outra-segue: a no_teto e b independente em curso; o loop despacha, revê e integra b antes de parar no teto de a', () => {
  const p = plano(['a'], ['b']);
  assert.deepEqual(proximaAcao(p, diario(...noTeto('a')), sinais()), { tipo: 'despachar', itens: [{ task: 'b', papel: 'implementador' }] });
  assert.deepEqual(proximaAcao(p, diario(...noTeto('a'), ini('b'), con('b')), sinais()), { tipo: 'despachar', itens: [{ task: 'b', papel: 'revisor' }] });
  assert.deepEqual(proximaAcao(p, diario(...noTeto('a'), ...aprovada('b')), sinais()), { tipo: 'integrar', tasks: ['b'] });
  assert.deepEqual(proximaAcao(p, diario(...noTeto('a'), ...pronta('b')), sinais()), tetoDe('a'), 'só depois de tudo o que corre para');
});
test('em-voo-sem-agente-reabre-1x: sem vivo, a task em voo pede retomar antes de qualquer parar, inclusive do teto de outra', () => {
  const p = plano(['a'], ['b']);
  assert.deepEqual(proximaAcao(plano(['a']), diario(ini('a')), sinais()), retomarA('a'));
  assert.deepEqual(proximaAcao(p, diario(...noTeto('b'), ini('a')), sinais()), retomarA('a'), 'o teto de b não vence a retomada de a');
  assert.deepEqual(proximaAcao(p, diario(...noTeto('b'), ini('a')), NX()), retomarA('a'), 'também na cláusula do pouso (5b)');
  assert.deepEqual(proximaAcao(plano(['a']), diario(ini('a'), con('a'), ini('a', 'revisor')), sinais()), retomarA('a'), 'revisor morto');
  assert.equal(proximaAcao(p, diario(ini('a')), sinais({ vivos: 1 })).tipo, 'despachar', 'com agente vivo nada é retomado: b (livre) segue');
});
test('em-voo-segunda-vez-nao-conseguiu: depois de task.reaberta retomada e nova morte, para', () => {
  const p = plano(['a'], ['b']);
  const bOk = pronta('b');
  assert.deepEqual(proximaAcao(p, diario(...bOk, ini('a'), retomada('a'), ini('a')), sinais()), { tipo: 'parar', motivo: 'nao_conseguiu', task: 'a' });
  assert.deepEqual(proximaAcao(p, diario(...bOk, ini('a'), retomada('a'), ini('a')), NX()), { tipo: 'parar', motivo: 'nao_conseguiu', task: 'a' }, '5b');
  // GM-23 T5 (S6): a liberação do dono em voo devolve a task a `pendente` (despacha de novo) e não gasta a retomada: a próxima morte ainda é retomável
  assert.deepEqual(proximaAcao(p, diario(...bOk, ini('a'), dono('a')), sinais()), { tipo: 'despachar', itens: [{ task: 'a', papel: 'implementador' }] }, 'dono em voo volta a pendente');
  assert.deepEqual(proximaAcao(p, diario(...bOk, ini('a'), dono('a'), ini('a')), sinais()), retomarA('a'), 'reabertura do dono não gasta a retomada');
  assert.deepEqual(proximaAcao(p, diario(...bOk, retomada('b'), ini('a')), sinais()), retomarA('a'), 'a conta é por task: a retomada de b não gasta a de a');
});
test('barrado-global-para: diário inválido, pendência de review e fechamento seguem parando tudo mesmo com task em voo sem agente e outra livre', () => {
  const p = plano(['a'], ['b']);
  const invalidoEv = [ev(2, '2026-11-03T00:00:01.000Z', 's1', ...ini('a')), ev(1, '2026-11-03T00:00:02.000Z', 's1', ...ini('b'))];
  assert.deepEqual(proximaAcao(p, invalidoEv, sinais()), { tipo: 'parar', motivo: 'diario_invalido' });
  assert.equal(proximaAcaoNucleo(p, diario(...noTeto('a'), ini('b'), ['loop.parar', { motivo: 'teto_rodadas', task: 'a' }]), sinais()).tipo, 'aprender', 'pendência de aprendizado do parar vence a retomada');
  assert.deepEqual(proximaAcao(p, diario(...noTeto('a'), ini('b')), sinais({ tokens: 5, tetoTokens: 5 })), { tipo: 'parar', motivo: 'teto_tokens' });
  assert.deepEqual(proximaAcao(p, diario(...noTeto('a'), ini('b'), ci(false), ci(false)), sinais()), { tipo: 'parar', motivo: 'ci_vermelho' });
  assert.deepEqual(proximaAcao(p, diario(...noTeto('a'), ini('b')), sinais({ pausado: true })), { tipo: 'esperar', motivo: 'pausado' });
  assert.deepEqual(proximaAcao(p, diario(...pronta('a'), ...pronta('b')), sinais()), { tipo: 'concluir' }, 'fechamento: tudo integrado conclui, sem retomar nada');
});
test('liberacao-gasta-aguarda-dono-sem-parar: a no_teto com a liberação da Sombra gasta não segura b; só ao fim para, apontando a', () => {
  const p = plano(['a'], ['b']);
  const gasta = [...noTeto('a'), sombraLib('a'), ...noTeto('a')];
  assert.deepEqual(estadoDe(diario(...gasta)).estado, 'no_teto', 'controle: voltou ao teto');
  assert.deepEqual(proximaAcao(p, diario(...gasta), sinais()), { tipo: 'despachar', itens: [{ task: 'b', papel: 'implementador' }] });
  assert.deepEqual(proximaAcao(p, diario(...gasta, ...aprovada('b')), sinais()), { tipo: 'integrar', tasks: ['b'] });
  assert.deepEqual(proximaAcao(p, diario(...gasta, ini('b')), sinais({ vivos: 1 })).tipo, 'esperar');
  assert.deepEqual(proximaAcao(p, diario(...gasta, ini('b')), sinais()), retomarA('b'));
  assert.deepEqual(proximaAcao(p, diario(...gasta, ...pronta('b')), sinais()), tetoDe('a'), 'fila do dono: só a a espera');
});
test('sintetica-1-teto-3-independentes-concluir: com 1 task no teto, 3 independentes e 1 adiada, as 3 integram e só então o loop para no teto', () => {
  const p = plano(['t'], ['i1'], ['i2'], ['i3'], ['x']);
  let evs = diario(...noTeto('t'), fora('x', 'adiada'));
  assert.deepEqual(proximaAcao(p, evs, sinais({ slots: 3 })), { tipo: 'despachar', itens: [{ task: 'i1', papel: 'implementador' }, { task: 'i2', papel: 'implementador' }, { task: 'i3', papel: 'implementador' }] });
  evs = diario(...noTeto('t'), fora('x', 'adiada'), ...aprovada('i1'), ...aprovada('i2'), ...aprovada('i3'));
  assert.deepEqual(proximaAcao(p, evs, sinais()), { tipo: 'integrar', tasks: ['i1', 'i2', 'i3'] });
  evs = diario(...noTeto('t'), fora('x', 'adiada'), ...pronta('i1'), ...pronta('i2'), ...pronta('i3'));
  assert.deepEqual(proximaAcao(p, evs, sinais()), tetoDe('t'));
  assert.notEqual(proximaAcao(p, evs, sinais()).tipo, 'concluir', 'a task no teto ainda é do dono');
});

// GM-15 T13 (obrigação da T12): `retomar` é membro de `AcaoLoop` em `tipos.ts`, sem tipo paralelo nem cast em `loop.ts`.
test('acao-retomar-na-uniao: AcaoLoop de tipos.ts tem { tipo: retomar; task } e loop.ts devolve retomar sem cast nem AcaoRetomar', () => {
  const tipos = readFileSync(new URL('../src/tipos.ts', import.meta.url), 'utf8');
  const uniao = tipos.slice(tipos.indexOf('export type AcaoLoop ='), tipos.indexOf(';\n\n', tipos.indexOf('export type AcaoLoop =')));
  assert.match(uniao, /\|\s*\{ tipo: 'retomar'; task: string \}/);
  const loop = readFileSync(new URL('../src/loop.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(loop, /AcaoRetomar/);
  assert.doesNotMatch(loop, /as unknown as AcaoLoop/);
  // o comportamento segue: a 1ª morte pede retomar
  assert.deepEqual(proximaAcao(plano(['a']), diario(ini('a')), sinais()), { tipo: 'retomar', task: 'a' });
});

// GM-15 T25 (REQ-HIG-1 D; aprendizado 585): `task.reaberta` com origem fora da lista, JÁ gravada, afeta só a task dela (a causa nomeada), nunca o diário inteiro.
const reabRuim = (task: string, origem: unknown = 'xpto', de?: unknown): [TipoEvento, Record<string, unknown>] => ['task.reaberta', { task, origem, ...(de === undefined ? {} : { de }) }];
test('reaberta-invalida-gravada-afeta-so-a-task: a task dela não anda e nomeia a causa; as outras seguem; só sem outra coisa a fazer para, nomeando a task', () => {
  const p = plano(['a'], ['b'], ['c', ['a']]);
  const evsA = diario(ini('a'), reabRuim('a'));
  assert.deepEqual(tasksInvalidas(p, evsA), new Map([['a', 'origem inválida']]), 'a causa é nomeada, por task');
  assert.deepEqual(tasksInvalidas(p, diario(ini('a'))), new Map(), 'controle: diário sem o evento ruim não tem task inválida');
  // b independente segue sendo despachada; a (inválida) e c (depende dela) não
  assert.deepEqual(proximaAcao(p, evsA, sinais()), { tipo: 'despachar', itens: [{ task: 'b', papel: 'implementador' }] });
  // b em voo: espera, não para
  assert.deepEqual(proximaAcao(p, diario(ini('a'), reabRuim('a'), ini('b')), sinais({ vivos: 1 })), { tipo: 'esperar', motivo: 'agentes vivos' });
  // b pronta e o resto bloqueado pela inválida: para nomeando a task, nunca `concluir` nem diario_invalido
  assert.deepEqual(proximaAcao(p, diario(ini('a'), reabRuim('a'), ...pronta('b')), sinais()), { tipo: 'parar', motivo: 'nao_conseguiu', task: 'a' });
  // a variante `de` fora da lista tem o mesmo efeito
  assert.deepEqual(tasksInvalidas(p, diario(fora('a'), reabRuim('a', 'dono', 'x'))), new Map([['a', 'de inválido']]));
  // o resto do diário continua exigindo a tabela: outro defeito segue sendo diario_invalido, mesmo com uma task inválida
  assert.deepEqual(proximaAcao(p, diario(reabRuim('a'), ['task.iniciada', { task: 'b' }]), sinais()), { tipo: 'parar', motivo: 'diario_invalido' });
  // podeIntegrar e foraPermitido não tratam a task inválida como integrável nem como fora
  assert.equal(podeIntegrar(p, diario(ini('a'), reabRuim('a')), 'a'), false);
  assert.deepEqual(foraPermitido(p, evsA, 'a'), { ok: false, motivo: 'diario_invalido' });
  assert.equal(foraPermitido(p, evsA, 'b').ok, true, 'a outra task segue podendo sair');
});

// GM-15 T25 (review r1 MAJOR-1): a task inválida só para o loop quando nada mais é acionável; a recuperação das outras (retomada, teto, emenda) vem antes.
test('reaberta-invalida-nao-bloqueia-a-recuperacao-das-outras: b órfã ⇒ retomar b; b no teto ⇒ teto_rodadas b; emenda aberta ⇒ esperar emenda; b em voo ⇒ esperar', () => {
  const p = plano(['a'], ['b']);
  const ruim = ['task.reaberta', { task: 'a', origem: 'xpto' }] as [TipoEvento, Record<string, unknown>];
  assert.deepEqual(proximaAcao(p, diario(ini('a'), ruim, ini('b')), sinais()), { tipo: 'retomar', task: 'b' }, 'órfã de outra task é retomada');
  assert.deepEqual(proximaAcao(p, diario(ini('a'), ruim, ini('b'), retomada('b'), ini('b')), sinais()), { tipo: 'parar', motivo: 'nao_conseguiu', task: 'b' }, 'já retomada 1x: a causa é a b, não a inválida');
  assert.deepEqual(proximaAcao(p, diario(ini('a'), ruim, ...noTeto('b')), sinais()), { tipo: 'parar', motivo: 'teto_rodadas', task: 'b' }, 'b no teto mantém o teto_rodadas');
  assert.deepEqual(proximaAcao(p, diario(ini('a'), ruim, ini('b')), sinais({ vivos: 1 })), { tipo: 'esperar', motivo: 'agentes vivos' });
  const pr = planoR(T('T1', [], ['REQ-A-1']), T('T2', []));
  const evs = [...diarioT(ini('T2'), ['task.reaberta', { task: 'T2', origem: 'xpto' }], ...pronta('T1')), prop(1, 'REQ-A-1')];
  const a = proximaAcao(pr, evs, sinais());
  assert.deepEqual([a.tipo, (a as { motivo?: string }).motivo], ['esperar', 'emenda'], 'a espera de emenda continua valendo');
  // controle: resolvida a emenda, o que resta é só a inválida ⇒ para nomeando-a
  assert.deepEqual(proximaAcao(pr, [...diarioT(ini('T2'), ['task.reaberta', { task: 'T2', origem: 'xpto' }], ...pronta('T1'))], sinais()), { tipo: 'parar', motivo: 'nao_conseguiu', task: 'T2' });
});


// ═══════════════════════════════════════ GM-15 T36 (REQ-AUT-1, emendas 22 e 24): progresso medido e freios da liberação da Sombra
const rev = (...linhas: string[]) => linhas.join('\n');
test('t36-achados-de-review: só BLOCKER/MAJOR contam; arquivo:linha vem do texto; MINOR e linha sem severidade ficam fora', () => {
  const a = achadosDeReview(rev('1. BLOCKER gates/scripts/loop.mjs:120 aceita sem hash', '2. MAJOR gates/src/loop.ts:40 falta teste', '3. MINOR gates/src/loop.ts:41 nome', '4. MAJOR sem local', 'texto solto'));
  assert.deepEqual(a, [
    { severidade: 'BLOCKER', arquivo: 'gates/scripts/loop.mjs', linha: 120 },
    { severidade: 'MAJOR', arquivo: 'gates/src/loop.ts', linha: 40 },
    { severidade: 'MAJOR', arquivo: null, linha: null },
  ]);
  assert.deepEqual(achadosDeReview(''), []);
});

test('t36-achados-versao-nao-e-arquivo-e-caminho-normaliza (r1 MINOR-6): "2.1.0" e "v2.1.0-alpha.2" não são arquivo; absoluto, ./ e worktree da raiz viram o mesmo caminho relativo', () => {
  const R = '/repo';
  assert.deepEqual(achadosDeReview(rev('MAJOR a versão 2.1.0 quebra', 'MAJOR v2.1.0-alpha.2 sem local', 'MAJOR 3.10 etapas')), [
    { severidade: 'MAJOR', arquivo: null, linha: null }, { severidade: 'MAJOR', arquivo: null, linha: null }, { severidade: 'MAJOR', arquivo: null, linha: null },
  ], 'versão não vira arquivo');
  assert.deepEqual(achadosDeReview('MAJOR 2.1.0 em src/a.ts:5 quebra').map((x) => [x.arquivo, x.linha]), [['src/a.ts', 5]], 'a versão antes do arquivo não o esconde');
  const norm = (t: string) => achadosDeReview(t, R).map((x) => x.arquivo);
  assert.deepEqual(norm('MAJOR /repo/src/a.ts:1 x'), ['src/a.ts']);
  assert.deepEqual(norm('MAJOR ./src/a.ts:1 x'), ['src/a.ts']);
  assert.deepEqual(norm('MAJOR /repo/.harness/worktrees/T36/src/a.ts:1 x'), ['src/a.ts']);
  assert.deepEqual(norm('MAJOR /outra/raiz/src/a.ts:1 x'), ['/outra/raiz/src/a.ts'], 'fora da raiz fica como está');
  assert.deepEqual(norm('MAJOR /repo/.harness/worktrees/GM-1/T1/src/a.ts:1 x'), ['src/a.ts'], 'caminho de 2 níveis (entrega/task)');
  assert.deepEqual(norm('MAJOR /repo/.harness/worktrees/T10/src/a.ts:1 x'), ['src/a.ts'], 'antigo: a task de 2 dígitos');
  assert.deepEqual(norm('MAJOR /repo/.harness/worktrees/T1/T2/a.ts:1 x'), ['T2/a.ts'], 'antigo com pasta T2 dentro: tira 1 nível só');
  assert.deepEqual(norm('MAJOR /repo/.harness/worktrees/I1/src/a.ts:1 x'), ['src/a.ts'], 'antigo com id fora do padrão T<n>');
  // GM-37 T4 r2: o caminho novo reconhece a entrega + qualquer id que o CLI aceita (ID_RE), não só T<n>
  for (const id of ['T0b', 'T12b', 'I1', 'T4-bis', 'T12ab', 'fix_login', 'GM-2']) assert.deepEqual(norm(`MAJOR /repo/.harness/worktrees/GM-1/${id}/src/a.ts:1 x`), ['src/a.ts'], `novo com task ${id}`);
  assert.deepEqual(norm('MAJOR /repo/.harness/worktrees/GM-1/I1/src/a.ts:1 x\nMAJOR /repo/.harness/worktrees/I1/src/a.ts:1 x\nMAJOR src/a.ts:1 x').join('|'), 'src/a.ts|src/a.ts|src/a.ts', 'id fora de T<n>: novo, antigo e relativo coincidem');
  assert.equal(progressoMedido(rev('MAJOR /repo/.harness/worktrees/GM-1/I1/src/a.ts:100 x'), rev('MAJOR src/a.ts:100 x'), R).progresso, false, 'id fora de T<n> no caminho novo: mesmo achado, sem progresso');
  assert.deepEqual(norm('MAJOR /repo/.harness/worktrees/GMX-12/9x/src/a.ts:1 x'), ['src/a.ts'], 'entrega de 3 letras e 2 dígitos; id que começa por dígito');
  assert.deepEqual(norm('MAJOR /repo/.harness/worktrees/GM-1/README.md:1 x'), ['README.md'], 'antigo de task GM-1 + arquivo na raiz: 1 nível (a pasta da task não tem barra depois)');
  assert.deepEqual(norm('MAJOR /repo/.harness/worktrees/T1/GM-9/a.ts:1 x'), ['GM-9/a.ts'], 'antigo cuja pasta interna parece entrega: tira 1 nível só');
  assert.deepEqual(norm('MAJOR /repo/.harness/worktrees/GM-1/T1/GM-9/a.ts:1 x'), ['GM-9/a.ts'], 'novo com pasta de forma de entrega dentro: tira 2 níveis');
  assert.deepEqual(norm('MAJOR /repo/docs/GM-1/T1/a.ts:1 x'), ['docs/GM-1/T1/a.ts'], 'arquivo do repo com pasta parecida (fora de .harness/worktrees) fica como está');
  assert.deepEqual(norm('MAJOR /repo/.harness/worktrees/GM-1/' + 'x'.repeat(33) + '/a.ts:1 x'), [(('x'.repeat(33)) + '/a.ts')], 'id acima de 32 caracteres não é task do CLI: tira 1 nível (a entrega)');
  assert.deepEqual(norm('MAJOR /repo/.harness/worktrees/gm-1/T1/src/a.ts:1 x'), ['T1/src/a.ts'], 'entrega em minúscula não é entrega: tira 1 nível');
  assert.deepEqual(norm('MAJOR /repo/.harness/worktrees/GM-1/.t/src/a.ts:1 x'), ['.t/src/a.ts'], 'id que começa por ponto não é task do CLI: tira 1 nível');
  assert.deepEqual(norm('MAJOR /repo/.harness/worktrees/GM-1/T1/.harness/worktrees/T9/a.ts:1 x'), ['.harness/worktrees/T9/a.ts'], 'só o prefixo inicial');
  assert.deepEqual([...new Set(norm('MAJOR /repo/.harness/worktrees/GM-1/T1/src/a.ts:1 x\nMAJOR /repo/.harness/worktrees/T1/src/a.ts:1 x\nMAJOR src/a.ts:1 x'))], ['src/a.ts'], 'novo, antigo e relativo: 1 achado só');
  // T4c: o mesmo achado pelo caminho novo, pelo antigo e relativo é 1 só
  assert.equal(progressoMedido(rev('MAJOR /repo/.harness/worktrees/GM-1/T1/src/a.ts:100 x'), rev('MAJOR /repo/.harness/worktrees/T1/src/a.ts:100 x', 'MAJOR src/a.ts:100 x'), R).progresso, false);
  assert.equal(progressoMedido(rev('MAJOR src/a.ts:100 x'), rev('MAJOR /repo/.harness/worktrees/GM-1/T1/src/a.ts:105 x'), R).progresso, false);
  // o mesmo achado absoluto num ciclo e relativo no outro NÃO é progresso (é o mesmo trecho)
  assert.equal(progressoMedido(rev('MAJOR /repo/src/a.ts:100 x'), rev('MAJOR src/a.ts:100 x'), R).progresso, false);
  assert.equal(progressoMedido(rev('MAJOR ./src/a.ts:100 x'), rev('MAJOR /repo/.harness/worktrees/T1/src/a.ts:105 x'), R).progresso, false);
  assert.equal(progressoMedido(rev('MAJOR /repo/src/a.ts:100 x'), rev('MAJOR src/a.ts:100 x')).progresso, true, 'sem a raiz não há como saber: o comportamento de antes');
  // a versão não gera achado "no mesmo trecho" falso entre os ciclos: "2.1.0" no anterior e no último não casa um com o outro
  assert.equal(progressoMedido(rev('MAJOR 2.1.0 quebra'), rev('MAJOR 2.1.0 quebra')).progresso, true, 'sem arquivo não casa (1 e 1)');
});

test('t36-tokens-so-de-custo-medicao-com-task (r1 MINOR-1): custo.medicao SEM task não conta para a task (nenhum produtor grava task hoje; só o tempo freia)', () => {
  const custo = (n: number, extra: Record<string, unknown>): Evento => at(String(extra.task).startsWith('I') ? 300 : 500, 'custo.medicao', { input_tokens: n, output_tokens: 0, cache_creation: 0, ...extra });
  const integradas = [custo(1000, { task: 'I1' }), custo(1000, { task: 'I2' }), custo(1000, { task: 'I3' })];
  const semTask = fl([...base(), ...integradas, ...gasto(5), custo(9_000_000, {}), custo(9_000_000, { agente: 'subagent:x' })]);
  assert.equal(semTask.freio, null, 'medição do agente, sem task, não vira tokens da task');
  assert.equal(fl([...base(), ...integradas, ...gasto(5), custo(9_000_000, { task: 'T' })]).freio?.motivo, 'orcamento_estourado', 'controle: com task conta');
});

const A = (n: number, arq = 'a.ts') => `MAJOR ${arq}:${n} achado`;
test('t36-progresso-medido-mesmo-trecho-sem-progresso: o mesmo arquivo a ≤ 10 linhas de um achado do ciclo anterior ⇒ sem progresso (e 11 já é outro trecho)', () => {
  assert.equal(progressoMedido(rev(A(110)), rev(A(100))).progresso, false, '+10 é o mesmo trecho');
  assert.equal(progressoMedido(rev(A(90)), rev(A(100))).progresso, false, '-10 é o mesmo trecho');
  assert.equal(progressoMedido(rev(A(111)), rev(A(100))).progresso, true, '+11 é outro trecho');
  assert.equal(progressoMedido(rev(A(89)), rev(A(100))).progresso, true, '-11 é outro trecho');
  assert.equal(progressoMedido(rev(A(100, 'b.ts')), rev(A(100))).progresso, true, 'outro arquivo, mesma linha: outro achado');
  assert.match(progressoMedido(rev(A(100)), rev(A(100))).motivo, /a\.ts:100/, 'o motivo nomeia o achado que reapareceu');
});
test('t36-progresso-medido-achados-novos-com-progresso: achados novos em outro trecho, total não maior ⇒ progresso; total maior ⇒ sem progresso', () => {
  assert.deepEqual(progressoMedido(rev(A(300), A(500)), rev(A(100), A(200))).progresso, true, 'total igual (2 e 2), nada reapareceu');
  assert.equal(progressoMedido(rev(A(300)), rev(A(100), A(200))).progresso, true, 'total menor');
  const mais = progressoMedido(rev(A(300), A(500), A(700)), rev(A(100), A(200)));
  assert.equal(mais.progresso, false, 'total maior (3 > 2)');
  assert.match(mais.motivo, /3.*2/);
  assert.equal(progressoMedido(rev('BLOCKER a.ts:300 x'), rev(A(100))).progresso, true, 'BLOCKER e MAJOR contam juntos: 1 e 1');
  assert.equal(progressoMedido(rev(A(300), 'MINOR a.ts:301 x'), rev(A(100))).progresso, true, 'MINOR não conta no total');
});
test('t36-progresso-review-ausente-conta-sem: ausente, vazio ou sem nenhum BLOCKER/MAJOR legível ⇒ progresso null (conta como sem progresso), com motivo', () => {
  for (const [u, a] of [[null, rev(A(1))], [rev(A(1)), null], [undefined, undefined], ['  \n', rev(A(1))], [rev(A(1)), '   '], ['só MINOR a.ts:1', rev(A(1))], [rev(A(1)), 'só MINOR a.ts:1']] as const) {
    const r = progressoMedido(u as string | null | undefined, a as string | null | undefined);
    assert.equal(r.progresso, null, JSON.stringify([u, a]));
    assert.ok(r.motivo.length > 0);
  }
});
test('t36-progresso-sem-linha: achado sem arquivo não casa com nada e só entra no total; com arquivo sem linha casa o arquivo inteiro', () => {
  assert.equal(progressoMedido(rev('MAJOR sem local'), rev('MAJOR sem local')).progresso, true, 'sem local não casa (1 e 1)');
  assert.equal(progressoMedido(rev('MAJOR a.ts sem número'), rev(A(100))).progresso, false, 'arquivo sem linha: o mesmo arquivo reaparece');
});

// ── freios da liberação (emenda 22 l.3 e emenda 24 m.2) ────────────────────────────────────────────────────────────────────────────────────
const T0 = Date.UTC(2026, 10, 10, 0, 0, 0);
let _seq = 0;
const at = (min: number, tipo: TipoEvento, dados: Record<string, unknown>, sessao = 's1'): Evento => ev(++_seq, new Date(T0 + Math.round(min * 60_000)).toISOString(), sessao, tipo, dados);
/** Task integrada com `d` minutos de implementador e `r` de revisor, começando em `m0`. */
const integradaEm = (t: string, m0: number, d: number, r: number): Evento[] => [
  at(m0, 'task.iniciada', { task: t, papel: 'implementador' }), at(m0 + d, 'task.concluida', { task: t, sha: 'abc' }),
  at(m0 + d + 1, 'task.iniciada', { task: t, papel: 'revisor' }), at(m0 + d + 1 + r, 'review.veredito', { task: t, veredito: 'APROVADO', rodada: 1, major: 0, blocker: 0 }),
  at(m0 + d + 2 + r, 'task.integrada', { task: t, sha: 'def' }),
];
/** Task no teto depois de `d` minutos de implementador e duas rodadas (revisor 1 min, correção `d` min). */
const noTetoEm = (t: string, m0: number, d: number): Evento[] => [
  at(m0, 'task.iniciada', { task: t, papel: 'implementador' }), at(m0 + d, 'task.concluida', { task: t, sha: 'abc' }),
  at(m0 + d + 1, 'task.iniciada', { task: t, papel: 'revisor' }), at(m0 + d + 2, 'review.veredito', { task: t, veredito: 'REPROVADO', rodada: 1, major: 1, blocker: 0 }),
  at(m0 + d + 3, 'task.iniciada', { task: t, papel: 'correcao' }), at(m0 + d + 3 + d, 'task.concluida', { task: t, sha: 'abd' }),
  at(m0 + 2 * d + 4, 'task.iniciada', { task: t, papel: 'revisor' }), at(m0 + 2 * d + 5, 'review.veredito', { task: t, veredito: 'REPROVADO', rodada: 2, major: 1, blocker: 0 }),
];
/** Minuto da medição de tokens, na ordem do diário: a das integradas depois delas, a da T no fim (um `ts` que volta criaria um vão falso, GM-38 T2). */
const minDoCusto = (t: string): number => (t === 'T' ? 20_000 : 350);
const planoFreio = plano(['I1'], ['I2'], ['I3'], ['T']);
/** Os eventos na ordem do array (seq = posição): o teste descreve o diário, não a numeração. */
const fl = (evs: Evento[], t = 'T') => freioDaLiberacao(planoFreio, evs.map((e, k) => ({ ...e, seq: k + 1 })), t);
// as 3 integradas gastam 10 + 1 min cada ⇒ mediana 11 min, 1 arquivo cada (o plano de `planoFreio`) ⇒ limite 4,5 × 11 = 49,5 min para a task de 1 arquivo
const base = (): Evento[] => [...integradaEm('I1', 0, 10, 1), ...integradaEm('I2', 100, 10, 1), ...integradaEm('I3', 200, 10, 1)];
const gasto = (d: number): Evento[] => noTetoEm('T', 400, d); // gasta d + 1 + 1 + d + 1 = 2d + 3 min no total? (intervalos fechados abaixo)

test('t36-orcamento-estourado-vai-ao-dono: tempo da task acima de 4,5× a mediana das integradas (mesmo tamanho) ⇒ orcamento_estourado com 1 linha (gasto, mediana, arquivos e limite); no limite e abaixo não freia', () => {
  // I1..I3: impl 10 + rev 1 = 11 min cada ⇒ mediana 11, limite 49,5. T: impl d + rev 1 + correção d + rev 1 = 2d + 2.
  const fre = (d: number) => fl([...base(), ...gasto(d)]);
  assert.equal(fre(23).freio, null, '2·23+2 = 48 < 49,5');
  assert.equal(fre(23.75).freio, null, '2·23,75+2 = 49,5 = 4,5× a mediana: não passa (estrito)');
  const alto = fre(24);
  assert.equal(alto.freio?.motivo, 'orcamento_estourado', '2·24+2 = 50 > 49,5');
  assert.match(alto.freio?.resumo ?? '', /50 min.*mediana.*11 min.*limite 49\.5 min/);
  assert.ok(!/\n/.test(alto.freio?.resumo ?? ''), '1 linha');
});
test('t36-orcamento-tempo-ou-tokens: tokens medidos acima de 4,5× a mediana de tokens das integradas freiam sozinhos, com o tempo dentro do limite', () => {
  const custo = (t: string, n: number): Evento => at(minDoCusto(t), 'custo.medicao', { task: t, input_tokens: n, output_tokens: 0, cache_creation: 0, cache_read: 999_999_999 });
  const tok = (n: number) => fl([...base(), custo('I1', 1000), custo('I2', 1000), custo('I3', 1000), ...gasto(5), custo('T', n)]);
  assert.equal(tok(4500).freio, null, '4,5× exato não passa; cache_read não conta');
  const f = tok(4501);
  assert.equal(f.freio?.motivo, 'orcamento_estourado');
  assert.match(f.freio?.resumo ?? '', /4501 tokens.*mediana.*1000.*limite 4500 tokens/);
  assert.ok(!/\n/.test(f.freio?.resumo ?? ''), '1 linha');
  // soma de várias medições da task
  const soma = fl([...base(), custo('I1', 1000), custo('I2', 1000), custo('I3', 1000), ...gasto(5), custo('T', 2500), custo('T', 2001)]);
  assert.equal(soma.freio?.motivo, 'orcamento_estourado');
  // task com tokens medidos mas integradas sem tokens medidos ⇒ sem freio de tokens
  assert.equal(fl([...base(), ...gasto(5), custo('T', 9_000_000)]).freio, null);
  // tempo dentro do limite e tokens dentro ⇒ nada
  assert.equal(tok(10).freio, null);
});
test('t36-orcamento-sem-mediana-avisa: nenhuma task integrada na entrega ⇒ sem freio por orçamento e semMediana (o proxima avisa); integrada sem tempo medido não faz mediana', () => {
  const r = fl(gasto(500));
  assert.equal(r.freio, null);
  assert.equal(r.semMediana, true);
  assert.equal(fl([...base(), ...gasto(5)]).semMediana, false);
  const jaNaBase: Evento[] = [at(0, 'task.iniciada', { task: 'I1', papel: 'implementador' }), at(0, 'task.concluida', { task: 'I1', sha: 'abc' }), at(0, 'task.iniciada', { task: 'I1', papel: 'revisor' }), at(0, 'review.veredito', { task: 'I1', veredito: 'APROVADO', rodada: 1, major: 0, blocker: 0 }), at(0, 'task.integrada', { task: 'I1', sha: 'def' })];
  assert.equal(fl([...jaNaBase, ...gasto(500)]).semMediana, true, 'tempo 0 não é medição');
});
// ── REQ-SOM-2 (#87, D-G22): limite = 4,5 × mediana × raiz(arquivos da task ÷ mediana de arquivos das integradas medidas) ───────────────────────
/** Plano com `n[id]` arquivos por task; 0 ⇒ task sem arquivos. */
const planoArq = (n: Record<string, number>): Plano => ({ entrega: 'GM-10', tasks: Object.entries(n).map(([id, k]) => ({ id, deps: [], arquivos: Array.from({ length: k }, (_, i) => `${id}-${i}.ts`) })) });
const flArq = (p: Plano, evs: Evento[], t = 'T') => freioDaLiberacao(p, evs.map((e, k) => ({ ...e, seq: k + 1 })), t);
/** Integradas I1..In com `min` minutos medidos cada (implementador `min - 1` e revisor 1). */
const medidas = (min: number, n: number): Evento[] => Array.from({ length: n }, (_, i) => integradaEm(`I${i + 1}`, 100 * i, min - 1, 1)).flat();
/** A task T gastou `min` minutos numa passada só, com um evento da entrega a cada 30 min (sem eles, mais de 60 min de silêncio saem da conta, GM-38 T2). */
const gastouMin = (min: number): Evento[] => [
  at(5000, 'task.iniciada', { task: 'T', papel: 'implementador' }),
  ...Array.from({ length: Math.ceil(min / 30) - 1 }, (_, i) => at(5000 + 30 * (i + 1), 'custo.medicao', { agente: 'subagent:x' })),
  at(5000 + min, 'task.concluida', { task: 'T', sha: 'abc' }),
];
/** Integrada sem nenhum tempo medido (todos os eventos no mesmo instante). */
const semTempo = (t: string): Evento[] => [
  at(300, 'task.iniciada', { task: t, papel: 'implementador' }), at(300, 'task.concluida', { task: t, sha: 'abc' }),
  at(300, 'task.iniciada', { task: t, papel: 'revisor' }), at(300, 'review.veredito', { task: t, veredito: 'APROVADO', rodada: 1, major: 0, blocker: 0 }),
  at(300, 'task.integrada', { task: t, sha: 'def' }),
];

test('orcamento-solta-a-87: mediana 5,1 min e 8 arquivos; task de 37,4 min e 29 arquivos ⇒ sem freio; com 3 vezes a mediana, a mesma cena freava', () => {
  const p = planoArq({ I1: 8, I2: 8, I3: 8, T: 29 });
  assert.equal(flArq(p, [...medidas(5.1, 3), ...gastouMin(37.4)]).freio, null, 'limite 4,5 × 5,1 × √(29÷8) = 43,7 min');
  assert.ok(37.4 > 3 * 5.1, 'a regra antiga (3× a mediana = 15,3 min) freava a mesma cena');
});
test('orcamento-pega-o-estouro: mediana 24,7 min e 9 arquivos; task de 23 arquivos com 221 min ⇒ orcamento_estourado; com 152 min ⇒ sem freio', () => {
  const p = planoArq({ I1: 9, I2: 9, I3: 9, T: 23 });
  const f = flArq(p, [...medidas(24.7, 3), ...gastouMin(221)]).freio;
  assert.equal(f?.motivo, 'orcamento_estourado', 'limite 4,5 × 24,7 × √(23÷9) = 177,7 min');
  assert.match(f?.resumo ?? '', /gastou 221 min contra a mediana de 24\.7 min.*23.*9.*limite 177\.7 min \(4,5× o esperado pelo tamanho\)/);
  assert.ok(!/\n/.test(f?.resumo ?? ''), '1 linha');
  assert.equal(flArq(p, [...medidas(24.7, 3), ...gastouMin(152)]).freio, null);
});
test('orcamento-mesmo-tamanho: arquivos iguais ⇒ freia só acima de 4,5 vezes a mediana; no limite exato não freia', () => {
  const p = planoArq({ I1: 3, I2: 3, I3: 3, T: 3 });
  assert.equal(flArq(p, [...medidas(10, 3), ...gastouMin(44.5)]).freio, null, 'abaixo');
  assert.equal(flArq(p, [...medidas(10, 3), ...gastouMin(45)]).freio, null, 'no limite exato (4,5 × 10): estrito');
  assert.equal(flArq(p, [...medidas(10, 3), ...gastouMin(45.5)]).freio?.motivo, 'orcamento_estourado', 'acima');
});
test('orcamento-task-menor: task com 1/4 dos arquivos ⇒ limite pela metade; task sem arquivos conta como 1; integrada sem arquivos também', () => {
  const p = planoArq({ I1: 8, I2: 8, I3: 8, T: 2 });
  assert.equal(flArq(p, [...medidas(10, 3), ...gastouMin(22.5)]).freio, null, 'limite 4,5 × 10 × √(2÷8) = 22,5: no limite não freia');
  assert.equal(flArq(p, [...medidas(10, 3), ...gastouMin(23)]).freio?.motivo, 'orcamento_estourado', '23 min estão abaixo do limite de mesmo tamanho (45) e acima do de 1/4 dos arquivos');
  // sem arquivos = 1: limite 4,5 × 10 × √(1÷8) = 15,9 min (com 0 arquivos o limite seria 0 e 15,9 min freariam)
  const zero = planoArq({ I1: 8, I2: 8, I3: 8, T: 0 });
  assert.equal(flArq(zero, [...medidas(10, 3), ...gastouMin(15.9)]).freio, null);
  assert.equal(flArq(zero, [...medidas(10, 3), ...gastouMin(16)]).freio?.motivo, 'orcamento_estourado');
  // integradas sem arquivos contam 1 cada: mediana 1 (nunca divide por zero); task de 4 arquivos ⇒ limite 4,5 × 10 × 2 = 90
  const semArq = planoArq({ I1: 0, I2: 0, I3: 0, T: 4 });
  assert.equal(flArq(semArq, [...medidas(10, 3), ...gastouMin(90)]).freio, null);
  assert.equal(flArq(semArq, [...medidas(10, 3), ...gastouMin(91)]).freio?.motivo, 'orcamento_estourado');
});
test('orcamento-mediana-das-mesmas: integrada sem tempo medido não entra em nenhuma das 2 medianas; sem mediana segue sem freio e com aviso', () => {
  // I1 (2 arquivos) e I2 (4) com 10 min; I3 e I4 (100 arquivos cada) sem tempo: a mediana de arquivos é a de [2, 4] = 3, não a de [2, 4, 100, 100] = 52 nem a do plano todo
  const p = planoArq({ I1: 2, I2: 4, I3: 100, I4: 100, T: 6, FUTURA: 500 });
  const dois = [...integradaEm('I1', 0, 9, 1), ...integradaEm('I2', 100, 9, 1), ...semTempo('I3'), ...semTempo('I4')];
  assert.equal(flArq(p, [...dois, ...gastouMin(60)]).freio, null, 'limite 4,5 × 10 × √(6÷3) = 63,6 min');
  assert.equal(flArq(p, [...dois, ...gastouMin(64)]).freio?.motivo, 'orcamento_estourado');
  // a mediana de tokens só olha as integradas com tokens: I1 (2 arquivos) e I2 (4) com 1000, I3 e I4 sem
  const custo = (t: string, n: number): Evento => at(minDoCusto(t), 'custo.medicao', { task: t, input_tokens: n, output_tokens: 0, cache_creation: 0 });
  const tok = (n: number) => flArq(p, [...dois, custo('I1', 1000), custo('I2', 1000), custo('T', n)]).freio;
  assert.equal(tok(6363), null, 'limite 4,5 × 1000 × √(6÷3) = 6363,96 tokens');
  assert.equal(tok(6364)?.motivo, 'orcamento_estourado');
  // nenhuma integrada com tempo ou tokens: sem freio e semMediana (o `proxima` avisa)
  const nada = flArq(p, [...semTempo('I3'), ...semTempo('I4'), ...gastouMin(5000)]);
  assert.deepEqual([nada.freio, nada.semMediana], [null, true]);
  // as integradas com tokens são só um subconjunto das com tempo e têm outro número de arquivos: I1 e I2 (1 arquivo) só com tempo, I3 (16) com tempo e 1000 tokens
  const sub = planoArq({ I1: 1, I2: 1, I3: 16, T: 4 });
  const subDiario = [...medidas(10, 3), custo('I3', 1000)];
  const tokSub = (n: number) => flArq(sub, [...subDiario, custo('T', n)]).freio;
  assert.equal(tokSub(2250), null, 'limite de tokens 4,5 × 1000 × √(4÷16) = 2250 (a mediana de arquivos é a de I3, 16, não a do tempo, 1)');
  const fSub = tokSub(2251);
  assert.equal(fSub?.motivo, 'orcamento_estourado');
  assert.match(fSub?.resumo ?? '', /2251 tokens.*arquivos: 4 na task, 16 na mediana.*limite 2250 tokens/, 'o resumo de tokens diz os arquivos da mediana de tokens');
});
// ── varredura de linhas do orçamento (review r2 da T5): cada troca entre tempo e tokens, cada padrão e cada resumo tem o caso que cai sem ele ───────────
const custoDe = (t: string, n: number): Evento => at(minDoCusto(t), 'custo.medicao', { task: t, input_tokens: n, output_tokens: 0, cache_creation: 0 });
/** Integradas I1.. com os minutos de `mins`, na ordem dada. */
const medidasDe = (mins: number[]): Evento[] => mins.flatMap((m, i) => integradaEm(`I${i + 1}`, 100 * i, m - 1, 1));
test('orcamento-mediana-ordena: a mediana de tempo e a de tokens vêm da lista ordenada por valor, não pela ordem do diário nem pelo texto do número', () => {
  const p = planoArq({ I1: 3, I2: 3, I3: 3, T: 3 });
  // 30, 10 e 20 min: mediana 20 ⇒ limite 90 (sem ordenar a do meio seria 10; ordenada como texto, 30)
  assert.equal(flArq(p, [...medidasDe([30, 10, 20]), ...gastouMin(90)]).freio, null);
  const f = flArq(p, [...medidasDe([30, 10, 20]), ...gastouMin(91)]).freio;
  assert.equal(f?.motivo, 'orcamento_estourado');
  assert.match(f?.resumo ?? '', /mediana de 20 min/);
  // 3000, 1000 e 2000 tokens: mediana 2000 ⇒ limite 9000
  const tok = (n: number) => flArq(p, [...medidasDe([10, 10, 10]), custoDe('I1', 3000), custoDe('I2', 1000), custoDe('I3', 2000), custoDe('T', n)]).freio;
  assert.equal(tok(9000), null);
  assert.equal(tok(9001)?.motivo, 'orcamento_estourado');
});
test('orcamento-task-fora-do-plano-ou-sem-lista: a task que o plano não tem, ou que tem sem lista de arquivos, pesa 1 e nunca lança', () => {
  const tres = planoArq({ I1: 8, I2: 8, I3: 8 }); // sem a T
  const semLista = { entrega: 'GM-10', tasks: [...tres.tasks, { id: 'T', deps: [] }] } as unknown as Plano;
  for (const [nome, p] of [['fora do plano', tres], ['sem lista', semLista]] as const) {
    assert.doesNotThrow(() => flArq(p, [...medidas(10, 3), ...gastouMin(15.9)]), nome);
    assert.equal(flArq(p, [...medidas(10, 3), ...gastouMin(15.9)]).freio, null, `${nome}: limite 4,5 × 10 × √(1÷8) = 15,9`);
    const f = flArq(p, [...medidas(10, 3), ...gastouMin(16)]).freio;
    assert.equal(f?.motivo, 'orcamento_estourado', nome);
    assert.match(f?.resumo ?? '', /arquivos: 1 na task, 8 na mediana/, nome);
  }
});
test('orcamento-tokens-zero-fora-da-mediana: integrada com medição 0 de tokens não entra na mediana de tokens; integrada com tokens e sem tempo basta para haver mediana', () => {
  const p = planoArq({ I1: 1, I2: 1, I3: 1, T: 1 });
  // I1 e I2 medidas em 0, I3 em 1000: mediana 1000 ⇒ limite 4500 (com os 0 dentro a mediana seria 0 e 10 tokens freariam)
  assert.equal(flArq(p, [...medidas(10, 3), custoDe('I1', 0), custoDe('I2', 0), custoDe('I3', 1000), custoDe('T', 10)]).freio, null);
  assert.equal(flArq(p, [...medidas(10, 3), custoDe('I1', 0), custoDe('I2', 0), custoDe('I3', 1000), custoDe('T', 4501)]).freio?.motivo, 'orcamento_estourado');
  // só tokens (nenhuma integrada com tempo): há mediana de tokens, então semMediana é falso e os tokens freiam
  const so = (n: number) => flArq(planoArq({ I1: 1, T: 1 }), [...semTempo('I1'), custoDe('I1', 1000), custoDe('T', n)]);
  assert.deepEqual([so(4500).freio, so(4500).semMediana], [null, false]);
  assert.deepEqual([so(4501).freio?.motivo, so(4501).semMediana], ['orcamento_estourado', false]);
});
test('orcamento-tempo-e-tokens-cada-um-com-os-seus-arquivos: o limite de tempo usa os arquivos das integradas com tempo e o de tokens, os das com tokens; cada resumo diz os dele', () => {
  // I1 e I2 (1 arquivo) e I3 (16), 10 min cada; só I3 com 1000 tokens; T com 4 arquivos
  const p = planoArq({ I1: 1, I2: 1, I3: 16, T: 4 });
  const base3 = [...medidas(10, 3), custoDe('I3', 1000)];
  // tempo: mediana de arquivos 1 ⇒ limite 4,5 × 10 × √(4÷1) = 90 min
  assert.equal(flArq(p, [...base3, ...gastouMin(60)]).freio, null);
  assert.equal(flArq(p, [...base3, ...gastouMin(90)]).freio, null);
  const ft = flArq(p, [...base3, ...gastouMin(91)]).freio;
  assert.equal(ft?.motivo, 'orcamento_estourado');
  assert.match(ft?.resumo ?? '', /arquivos: 4 na task, 1 na mediana\); limite 90 min/);
  // tokens: mediana de arquivos 16 ⇒ limite 4,5 × 1000 × √(4÷16) = 2250
  const fk = flArq(p, [...base3, custoDe('T', 2251)]).freio;
  assert.match(fk?.resumo ?? '', /arquivos: 4 na task, 16 na mediana\); limite 2250 tokens \(4,5× o esperado pelo tamanho\)/);
});
test('orcamento-limite-de-tokens-arredondado: o limite de tokens do resumo é o inteiro mais próximo, e o freio compara com o limite exato', () => {
  const p = planoArq({ I1: 1, I2: 1, I3: 1, T: 3 });
  const tok = (n: number) => flArq(p, [...medidas(10, 3), custoDe('I1', 1000), custoDe('I2', 1000), custoDe('I3', 1000), custoDe('T', n)]).freio;
  assert.equal(tok(7794), null, 'limite 4,5 × 1000 × √3 = 7794,2');
  assert.match(tok(7795)?.resumo ?? '', /limite 7794 tokens \(4,5× o esperado pelo tamanho\)/, 'arredonda para baixo com .2');
  const p2 = planoArq({ I1: 1, I2: 1, I3: 1, T: 2 });
  const f2 = flArq(p2, [...medidas(10, 3), custoDe('I1', 1000), custoDe('I2', 1000), custoDe('I3', 1000), custoDe('T', 6365)]).freio;
  assert.match(f2?.resumo ?? '', /limite 6364 tokens/, 'arredonda para cima com .96');
});
const reabSombra = (t: string, extra: Record<string, unknown> = {}): Evento => at(500, 'task.reaberta', { task: t, origem: 'sombra', hash: 'e'.repeat(64), ...extra });
const reabDono = (t: string): Evento => at(501, 'task.reaberta', { task: t, origem: 'dono' });
test('t36-duas-abordagens-sem-convergir-vai-ao-dono: 2 liberações da Sombra com abordagem_nova e novo teto ⇒ abordagens_esgotadas; 1 só, sem abordagem ou do dono não contam', () => {
  const noTeto2 = (a: Evento[]) => [...base(), ...noTetoEm('T', 400, 3), ...a, ...noTetoEm('T', 600, 3)];
  const f = (...a: Evento[]) => fl(noTeto2(a)).freio;
  assert.equal(f(reabSombra('T', { abordagem_nova: 'dividir a task' })), null, '1 abordagem');
  assert.equal(f(reabSombra('T', { abordagem_nova: 'a' }), reabSombra('T')), null, 'liberação da Sombra sem abordagem não conta');
  assert.equal(f(reabSombra('T', { abordagem_nova: 'a' }), reabDono('T')), null, 'liberação do dono não conta (nem zera)');
  const dois = f(reabSombra('T', { abordagem_nova: 'a' }), reabSombra('T', { abordagem_nova: 'b' }));
  assert.equal(dois?.motivo, 'abordagens_esgotadas');
  assert.ok(/2/.test(dois?.resumo ?? '') && !/\n/.test(dois?.resumo ?? ''));
  const comDono = f(reabSombra('T', { abordagem_nova: 'a' }), reabDono('T'), reabSombra('T', { abordagem_nova: 'b' }));
  assert.equal(comDono?.motivo, 'abordagens_esgotadas', 'o dono no meio não zera');
  assert.equal(f(reabSombra('T', { abordagem_nova: '   ' }), reabSombra('T', { abordagem_nova: 'b' })), null, 'abordagem em branco não conta');
  assert.equal(f(reabSombra('OUTRA', { abordagem_nova: 'a' }), reabSombra('OUTRA', { abordagem_nova: 'b' })), null, 'outra task não conta');
});
test('t36-freio-esgotado-vence-orcamento-e-diario-invalido-nao-freia: a ordem dos freios é esgotadas primeiro; diário fora de ordem ⇒ nenhum freio e sem lançar', () => {
  assert.equal(fl([at(5, 'task.iniciada', { task: 'T', papel: 'implementador' }), ev(1, 'ontem', 's1', 'ci.resultado', { verde: true })]).freio, null);
  const ambos = fl([...base(), ...noTetoEm('T', 400, 500), reabSombra('T', { abordagem_nova: 'a' }), reabSombra('T', { abordagem_nova: 'b' }), ...noTetoEm('T', 2000, 500)]);
  assert.equal(ambos.freio?.motivo, 'abordagens_esgotadas', 'com os dois freios, o das abordagens é o dito');
});

// ── GM-23 T3 (REQ-TETO-1, DT2, S16): a recusa da Sombra freia a liberação até veredito, reabertura ou emenda da task ─────────────────────────────
const HR = 'a'.repeat(64);
const planoRecusa: Plano = { entrega: 'GM-23', tasks: [
  ...['I1', 'I2', 'I3'].map((id) => ({ id, deps: [], arquivos: [`${id}.ts`] })),
  { id: 'T', deps: [], arquivos: ['T.ts'], reqs: ['REQ-A-1'] },
  { id: 'U', deps: [], arquivos: ['U.ts'], reqs: ['REQ-B-1'] },
] };
/** Numera por sessão (a das emendas tem a própria sequência) e devolve o freio de `T`. */
function flR(evs: Evento[], t = 'T') {
  const n = new Map<string, number>();
  return freioDaLiberacao(planoRecusa, evs.map((e) => { const k = (n.get(e.sessao) ?? 0) + 1; n.set(e.sessao, k); return { ...e, seq: k }; }), t);
}
const consultaR = (t = 'T', h = HR): Evento => at(450, 'sombra.consulta', { pergunta_hash: h, task: t });
const decisaoR = (libera: boolean | undefined, extra: Record<string, unknown> = {}, t = 'T', h = HR, min = 451): Evento =>
  at(min, 'decisao.sombra', { pergunta_hash: h, task: t, resposta: 'sem convergir', arquivo: 'a.md', pergunta_enviesada: false, medicao: 'm', ...(libera === undefined ? {} : { libera }), ...extra });
const recusa = (): Evento[] => [...base(), ...noTetoEm('T', 400, 3), consultaR(), decisaoR(false)];
const propostaR = (n: number, extra: Record<string, unknown> = {}): Evento =>
  at(452, 'emenda.proposta', { req: 'REQ-A-1', diff: 'd', fato: 'f', alternativa: 'a', evidencia: 'e', causa: 'tecnica', ...extra }, 'emendas');
const emendaAprovada = (extra: Record<string, unknown>, min = 460): Evento[] => [propostaR(1, extra), at(min, 'spec.emendada', { proposta_seq: 1, origem: 'dono' })];

test('recusa-da-sombra-freia (S16): decisao.sombra libera:false na consulta de liberação da task ⇒ sombra_recusou com 1 linha; a Sombra deixa de decidir (sombraDecideOTeto false, flag ligada)', () => {
  const r = flR(recusa());
  assert.equal(r.freio?.motivo, 'sombra_recusou');
  assert.ok((r.freio?.resumo ?? '').length > 0 && !/\n/.test(r.freio?.resumo ?? ''), '1 linha, não vazia');
  assert.equal(sombraDecideOTeto(planoRecusa, recusa().map((e, k) => ({ ...e, seq: k + 1 })), 'T', true), false, 'o lote, o painel e a oferta herdam');
  assert.equal(flR(recusa(), 'U').freio, null, 'a recusa é da task T, não de U');
});
test('libera-true-igual: decisão libera:true, ausente ou fora_da_regra não freia (regressão de hoje); a vigente que substitui a recusa também não', () => {
  const com = (d: Evento) => flR([...base(), ...noTetoEm('T', 400, 3), consultaR(), d]).freio;
  assert.equal(com(decisaoR(true)), null, 'libera true');
  assert.equal(com(decisaoR(undefined)), null, 'libera ausente (decisão de pergunta que não é de liberação)');
  assert.equal(com(decisaoR(false, { fora_da_regra: true, emenda_seq: 3, fontes: undefined })), null, 'fora_da_regra não é recusa');
  const sub = flR([...recusa(), at(452, 'decisao.sombra', { pergunta_hash: HR, task: 'T', resposta: 'agora sim', arquivo: 'b.md', pergunta_enviesada: false, medicao: 'm', libera: true, substitui: { sessao: 's1', seq: recusa().length } })]);
  assert.equal(sub.freio, null, 'a recusa substituída não vale');
  // relógio defasado: a recusa vem DEPOIS na ordem do diário, mas é a substituída (o `substitui` vale mesmo assim)
  const defasado = flR([...base(), ...noTetoEm('T', 400, 3), consultaR(),
    at(451, 'decisao.sombra', { pergunta_hash: HR, task: 'T', resposta: 'libera', arquivo: 'b.md', pergunta_enviesada: false, medicao: 'm', libera: true, substitui: { sessao: 's2', seq: 1 } }),
    at(452, 'decisao.sombra', { pergunta_hash: HR, task: 'T', resposta: 'não', arquivo: 'a.md', pergunta_enviesada: false, medicao: 'm', libera: false }, 's2')]);
  assert.equal(defasado.freio, null, 'a substituída não conta, mesmo posicionada depois da que a substitui');
});
test('vigencia-unica (emenda 6): vigentes e sombraRecusou passam por vigenciaDaSombra e dão a mesma decisão para o mesmo diário (substitui, cadeia, ciclo, fora de ordem)', () => {
  const dec = (min: number, libera: boolean, extra: Record<string, unknown> = {}, sessao = 's1'): Evento =>
    at(min, 'decisao.sombra', { pergunta_hash: HR, task: 'T', resposta: 'r', arquivo: 'a.md', pergunta_enviesada: false, medicao: 'm', libera, ...extra }, sessao);
  const num = (evs: Evento[]): Evento[] => { const n = new Map<string, number>(); return evs.map((e) => { const k = (n.get(e.sessao) ?? 0) + 1; n.set(e.sessao, k); return { ...e, seq: k }; }); };
  const pre = [...base(), ...noTetoEm('T', 400, 3), consultaR()];
  const casos: { nome: string; evs: Evento[]; recusa: boolean }[] = [
    { nome: 'a mais recente vence', evs: [...pre, dec(451, false), dec(452, true)], recusa: false },
    { nome: 'substitui tira a recusa', evs: [...pre, dec(451, false), dec(452, true, { substitui: { sessao: 's1', seq: pre.length + 1 } })], recusa: false },
    { nome: 'cadeia A<-B<-C vence C (recusa)', evs: [...pre, dec(451, true), dec(452, true, { substitui: { sessao: 's1', seq: pre.length + 1 } }), dec(453, false, { substitui: { sessao: 's1', seq: pre.length + 2 } })], recusa: true },
    { nome: 'ciclo vale a mais recente', evs: [...pre, dec(451, true, { substitui: { sessao: 's1', seq: pre.length + 2 } }), dec(452, false, { substitui: { sessao: 's1', seq: pre.length + 1 } })], recusa: true },
  ];
  for (const c of casos) {
    const evs = num(c.evs);
    const v = vigenciaDaSombra(evs).get(HR);
    const porVigentes = vigentes(evs).get(HR);
    assert.ok(v !== undefined && porVigentes !== undefined, c.nome);
    assert.deepEqual([porVigentes.dec.sessao, porVigentes.dec.seq, porVigentes.pos], [v.e.sessao, v.e.seq, v.pos], `${c.nome}: vigentes usa a vigência única`);
    assert.equal(freioDaLiberacao(planoRecusa, evs, 'T').freio?.motivo === 'sombra_recusou', c.recusa, `${c.nome}: sombraRecusou usa a vigência única`);
    assert.equal((v.e.dados as { libera?: boolean }).libera === false, c.recusa, `${c.nome}: a decisão vigente é a que o freio leu`);
  }
  const fora = [...num([...pre, dec(451, false)])].reverse();
  assert.equal(vigenciaDaSombra(fora).size, 0, 'diário fora de ordem ⇒ mapa vazio');
  assert.equal(vigentes(fora).size, 0);
});
test('abordagens-esgotadas-igual: com libera:true e 2 abordagens novas o motivo segue abordagens_esgotadas; com recusa junto, esgotadas continua primeiro', () => {
  const dois = [reabSombra('T', { abordagem_nova: 'a' }), reabSombra('T', { abordagem_nova: 'b' })];
  assert.equal(flR([...base(), ...noTetoEm('T', 400, 3), ...dois, ...noTetoEm('T', 700, 3), consultaR(), decisaoR(true, {}, 'T', HR, 800)]).freio?.motivo, 'abordagens_esgotadas');
  assert.equal(flR([...base(), ...noTetoEm('T', 400, 3), ...dois, ...noTetoEm('T', 700, 3), consultaR(), decisaoR(false, {}, 'T', HR, 800)]).freio?.motivo, 'abordagens_esgotadas');
});
test('decisao-sem-consulta-ou-de-outra-task-nao-freia: sem a sombra.consulta da task com o mesmo hash, ou decisão de outra task, não é a recusa desta', () => {
  assert.equal(flR([...base(), ...noTetoEm('T', 400, 3), decisaoR(false)]).freio, null, 'sem consulta');
  assert.equal(flR([...base(), ...noTetoEm('T', 400, 3), consultaR('T', 'b'.repeat(64)), decisaoR(false)]).freio, null, 'consulta de outro hash');
  assert.equal(flR([...base(), ...noTetoEm('T', 400, 3), consultaR('U'), decisaoR(false, {}, 'U')]).freio, null, 'consulta e decisão de U');
  assert.equal(flR([...base(), ...noTetoEm('T', 400, 3), consultaR('U'), decisaoR(false, {}, 'T')]).freio, null, 'a consulta com o hash é de U, não de T');
  assert.equal(flR([...base(), ...noTetoEm('T', 400, 3), consultaR('T'), decisaoR(false, {}, 'U')]).freio, null, 'a decisão com o hash é de U, não de T');
  assert.equal(flR([...base(), ...noTetoEm('T', 400, 3), consultaR(), decisaoR(false, { resposta: '' })]).freio, null, 'decisão de forma inválida (resposta vazia) não é recusa: ausente e corrompido não viram freio');
});
test('veredito-novo-reabre-oferta (MT1-a): review.veredito da task depois da recusa tira o freio; o de outra task não', () => {
  const ver = (t: string): Evento => at(470, 'review.veredito', { task: t, veredito: 'REPROVADO', rodada: 3, major: 1, blocker: 0 });
  assert.equal(flR([...recusa(), ver('T')]).freio, null);
  assert.equal(flR([...recusa(), ver('U')]).freio?.motivo, 'sombra_recusou', 'veredito de outra task não reabre');
});
test('task-reaberta-depois-da-recusa-tira-o-freio: do dono ou da Sombra da mesma task; de outra task não', () => {
  assert.equal(flR([...recusa(), at(470, 'task.reaberta', { task: 'T', origem: 'dono' })]).freio, null);
  assert.equal(flR([...recusa(), at(470, 'task.reaberta', { task: 'T', origem: 'sombra', hash: HR })]).freio, null);
  assert.equal(flR([...recusa(), at(470, 'task.reaberta', { task: 'U', origem: 'dono' })]).freio?.motivo, 'sombra_recusou');
  // nova recusa depois da reabertura volta a freiar (a regra é "depois da recusa")
  const h2 = 'c'.repeat(64);
  assert.equal(flR([...recusa(), at(470, 'task.reaberta', { task: 'T', origem: 'dono' }), at(471, 'sombra.consulta', { pergunta_hash: h2, task: 'T' }), decisaoR(false, {}, 'T', h2, 472)]).freio?.motivo, 'sombra_recusou');
});
test('emendada-de-outra-task-nao-reabre (MT1-b): spec.emendada de proposta de outra task/REQ depois da recusa mantém o freio; a da task (por req da task ou por task:T) reabre', () => {
  assert.equal(flR([...recusa(), ...emendaAprovada({ req: 'REQ-B-1' })]).freio?.motivo, 'sombra_recusou', 'REQ de U');
  assert.equal(flR([...recusa(), ...emendaAprovada({ req: 'REQ-B-1', task: 'U' })]).freio?.motivo, 'sombra_recusou', 'âncora task:U');
  assert.equal(flR([...recusa(), ...emendaAprovada({ req: 'REQ-A-1' })]).freio, null, 'REQ de T');
  assert.equal(flR([...recusa(), ...emendaAprovada({ req: 'REQ-B-1', task: 'T' })]).freio, null, 'proposta ancorada na task T');
  assert.equal(flR([...recusa(), propostaR(1)]).freio?.motivo, 'sombra_recusou', 'proposta aberta, sem julgamento, não reabre');
  assert.equal(flR([...recusa(), propostaR(1), at(460, 'emenda.rejeitada', { proposta_seq: 1, origem: 'dono' })]).freio?.motivo, 'sombra_recusou', 'rejeitada não reabre');
  assert.equal(flR([propostaR(1), at(445, 'spec.emendada', { proposta_seq: 1, origem: 'dono' }), ...recusa()]).freio?.motivo, 'sombra_recusou', 'emenda ANTES da recusa não reabre');
});

test('t39-libera-teto-de-origin: só `fonte: origin` com sombra.libera_teto === true liga; local, ausente, falso, truthy e forma torta desligam', () => {
  assert.equal(liberaTetoDeOrigin({ fonte: 'origin', cfg: { sombra: { libera_teto: true } } }), true);
  for (const o of [
    { fonte: 'nenhuma', cfg: { sombra: { libera_teto: true } } }, { fonte: 'local', cfg: { sombra: { libera_teto: true } } },
    { fonte: 'origin', cfg: { sombra: { libera_teto: false } } }, { fonte: 'origin', cfg: { sombra: { libera_teto: 'true' } } }, { fonte: 'origin', cfg: { sombra: { libera_teto: 1 } } },
    { fonte: 'origin', cfg: { sombra: null } }, { fonte: 'origin', cfg: {} }, { fonte: 'origin', cfg: null }, { fonte: 'origin' }, null, undefined, 'origin', 7,
  ]) assert.equal(liberaTetoDeOrigin(o), false, JSON.stringify(o));
});

// ───────────────────────── GM-23 T2 (REQ-POU-1, POU-2): leitura de antes do /clear não vale; pouso aceito sem mod
const AGORA_T2 = Date.UTC(2026, 10, 3, 1, 10, 0);
const leit = (sessao: string, segAntes: number, percent = 61) => ({ sessao, percent, fonte: 'mod', emMs: AGORA_T2 - segAntes * 1000 });
const medT2 = (sessaoAtual: string | null, leituras: ReturnType<typeof leit>[]): Medicao => ({ x: 50, agoraMs: AGORA_T2, sessaoAtual, leituras });
const tsAntes = (segAntes: number) => new Date(AGORA_T2 - segAntes * 1000).toISOString();
const pousoNulo = (seq: number, segAntes: number, sessao = 'S1'): Evento => ev(seq, tsAntes(segAntes), sessao, 'sessao.pouso', { percent: null, x: 50, via: 'dono' });
const clearEm = (seq: number, segAntes: number, sessao: string): Evento => ev(seq, tsAntes(segAntes), sessao, 'sessao.inicio', { origem: 'clear' });

test('leiturasDepoisDoClear (REQ-POU-1): leitura com `em` anterior ao ÚLTIMO clear da própria sessão cai; posterior vale; clear de outra sessão e o 1º de 2 clears não mudam', () => {
  const l = leit('S1', 30);
  assert.deepEqual(leiturasDepoisDoClear([], [l]), [l], 'sem clear: igual');
  assert.deepEqual(leiturasDepoisDoClear([clearEm(1, 10, 'S1')], [l]), [], 'percent-anterior-ao-clear-ignorado');
  assert.deepEqual(leiturasDepoisDoClear([clearEm(1, 40, 'S1')], [l]), [l], 'percent-posterior-ao-clear-vale');
  assert.deepEqual(leiturasDepoisDoClear([clearEm(1, 10, 'S2')], [l]), [l], 'clear-de-outra-sessao-nao-apaga');
  // MP1-a: com 2 clears vale o ÚLTIMO (a leitura entre eles é de antes do 2º)
  assert.deepEqual(leiturasDepoisDoClear([clearEm(1, 40, 'S1'), clearEm(2, 10, 'S1')], [l]), []);
  assert.deepEqual(leiturasDepoisDoClear([clearEm(2, 10, 'S1'), clearEm(1, 40, 'S1')], [l]), [], 'a ordem do array não manda: vale o ts');
  // só `clear` apaga; startup/resume/compact não; ts ilegível do clear não conta; em == ts do clear fica
  for (const o of ['startup', 'resume', 'compact']) assert.deepEqual(leiturasDepoisDoClear([ev(1, tsAntes(10), 'S1', 'sessao.inicio', { origem: o })], [l]), [l], o);
  assert.deepEqual(leiturasDepoisDoClear([ev(1, 'lixo', 'S1', 'sessao.inicio', { origem: 'clear' })], [l]), [l]);
  assert.deepEqual(leiturasDepoisDoClear([clearEm(1, 30, 'S1')], [l]), [l]);
  // por sessão: o clear de S1 não apaga a leitura de S2 que está na lista
  const l2 = leit('S2', 30);
  assert.deepEqual(leiturasDepoisDoClear([clearEm(1, 10, 'S1')], [l, l2]), [l2]);
  assert.deepEqual(leiturasDepoisDoClear(null as unknown as Evento[], [l]), [l], 'diário ausente: nada some');
});

test('pousoAceitoSemMod (REQ-POU-2, S2): só `sessao.pouso` com percent nulo, com onboarding e sem leitura própria; fecha pelo MESMO critério de pousoPendente', () => {
  const sem = medT2('S1', []);
  const aceito = (evs: Evento[] | null, onb: boolean | undefined = true, med: Medicao | undefined = sem) => pousoAceitoSemMod(evs, onb, med);
  assert.equal(aceito([pousoNulo(1, 60)]), true);
  assert.equal(aceito([pousoNulo(1, 60)], true, undefined), true, 'sem medição alguma é a regra sem mod');
  assert.equal(aceito([]), false);
  assert.equal(aceito(null), false);
  // pouso do mod (percent numérico) NÃO é aceito sem mod: vale a regra de hoje
  assert.equal(aceito([pouso(1, 5)]), false);
  assert.equal(aceito([ev(1, tsAntes(60), 'S1', 'sessao.pouso', { x: 50, via: 'dono' })]), false, 'percent ausente não é nulo');
  // sem onboarding: regra de hoje (FIEL-14 h)
  assert.equal(aceito([pousoNulo(1, 60)], false), false);
  assert.equal(pousoAceitoSemMod([pousoNulo(1, 60)], undefined, sem), false);
  // com leitura própria fresca (acima ou abaixo de X): a regra da leitura decide, não esta
  assert.equal(aceito([pousoNulo(1, 60)], true, medT2('S1', [leit('S1', 5, 61)])), false);
  assert.equal(aceito([pousoNulo(1, 60)], true, medT2('S1', [leit('S1', 5, 20)])), false);
  // a leitura de OUTRA sessão não conta como própria
  assert.equal(aceito([pousoNulo(1, 60)], true, medT2('S1', [leit('S2', 5, 61)])), true);
  // fecha: clear de outra sessão (id novo) E clear da mesma sessão (id igual, M5/#62); startup não
  assert.equal(aceito([pousoNulo(1, 60), clearEm(1, 30, 'S2')]), false, 'clear-solta-pouso-sem-mod: id novo');
  assert.equal(aceito([pousoNulo(1, 60), clearEm(2, 30, 'S1')]), false, 'clear-solta-pouso-sem-mod: id igual');
  assert.equal(aceito([pousoNulo(1, 60), ev(1, tsAntes(30), 'S2', 'sessao.inicio', { origem: 'startup' })]), true);
  assert.equal(aceito([clearEm(1, 90, 'S2'), pousoNulo(1, 60)]), true, 'clear anterior ao pouso não vale');
  // MP2-c: o MESMO critério de fechamento de pousoPendente (clear E a retomada medida abaixo de X, g.18): igualdade com `pendente` em cada cena
  const retomada = ev(1, tsAntes(30), 'S2', 'sessao.retomada', { via: 'mod' });
  const cenas: [string, Evento[], Medicao][] = [
    ['sem fechar', [pousoNulo(1, 60)], sem],
    ['clear de outra', [pousoNulo(1, 60), clearEm(1, 30, 'S2')], sem],
    ['clear da mesma', [pousoNulo(1, 60), clearEm(2, 30, 'S1')], sem],
    ['retomada sem medição', [pousoNulo(1, 60), retomada], sem],
    ['retomada com a nova abaixo de X', [pousoNulo(1, 60), retomada], medT2('S1', [leit('S2', 5, 10)])],
    ['retomada com a nova acima de X', [pousoNulo(1, 60), retomada], medT2('S1', [leit('S2', 5, 70)])],
  ];
  for (const [nome, evs, med] of cenas) assert.equal(aceito(evs, true, med), pousoPendente(evs, true, med).pendente, nome);
  assert.equal(aceito([pousoNulo(1, 60), retomada], true, medT2('S1', [leit('S2', 5, 10)])), false, 'g.18 fecha');
});

// ───────────────────────────────────────────────── GM-23 T5 (REQ-TETO-4; S17, S6, N4): bloqueio por regra e saída da órfã
const bloqueioDe = (task: string, papel: string) => (papel === 'correcao' ? { tipo: 'parar', motivo: 'bloqueio_guarda', task } : {
  tipo: 'parar', motivo: 'bloqueio_guarda', task, sugestao: `iniciar ${task} ${papel} --executor orquestrador --motivo <negacao>`,
});
const emCorrecao = (t: string): Par[] => [ini(t), con(t), ver(t, 'REPROVADO', 1, 1), ini(t, 'correcao')];
test('bloqueio-nao-gasta-retomada: task.bloqueada tira a task de voo (implementando e corrigindo) e nenhuma retomada é contada', () => {
  assert.deepEqual(estadoDe(diario(ini('a'), blq('a'))), { estado: 'pendente', rodada: 0 });
  assert.deepEqual(estadoDe(diario(...emCorrecao('a'), blq('a'))), { estado: 'reprovada', rodada: 1 }, 'a rodada da correção fica');
  assert.equal(orfaComRetomadaGasta(diario(ini('a'), blq('a'), ini('a')), 'a'), false, 'bloqueio não é retomada: a próxima órfã ainda é retomável');
  assert.deepEqual(proximaAcao(plano(['a']), diario(ini('a'), blq('a'), ini('a')), sinais()), { tipo: 'retomar', task: 'a' });
  // fora de voo e em revisão não aceitam o evento (a tabela diz qual par é ausente)
  for (const [nome, evs] of [['pendente', []], ['concluida', [ini('a'), con('a')]], ['em_revisao', [ini('a'), con('a'), ini('a', 'revisor')]], ['aprovada', aprovada('a')], ['integrada', pronta('a')]] as [string, Par[]][]) {
    assert.deepEqual(estadoDe(diario(...evs, blq('a'))), { invalido: `bloqueada em ${nome}` }, nome);
  }
});
test('bloqueio-sugere-executor: o parar nomeia a task e o comando que o orquestrador roda, por estado de origem', () => {
  assert.deepEqual(proximaAcao(plano(['a']), diario(ini('a'), blq('a')), sinais()), bloqueioDe('a', 'implementador'));
  assert.deepEqual(proximaAcao(plano(['a']), diario(...emCorrecao('a'), blq('a')), sinais()), bloqueioDe('a', 'correcao'));
  // o texto da negação nunca entra na sugestão (marca fixa): o orquestrador a conhece, o comando não carrega texto do diário
  assert.equal((proximaAcao(plano(['a']), diario(ini('a'), blq('a', 'rm -rf $HOME; echo "x"')), sinais()) as { sugestao: string }).sugestao, 'iniciar a implementador --executor orquestrador --motivo <negacao>');
});
test('bloqueada-nao-redespacha: T1 bloqueada e T2 livre ⇒ parar bloqueio_guarda com T1, mesmo com slot e sem vivos; o despacho de T2 espera', () => {
  const p = plano(['a'], ['b']);
  assert.deepEqual(proximaAcao(p, diario(ini('a'), blq('a')), sinais()), bloqueioDe('a', 'implementador'));
  assert.deepEqual(proximaAcao(p, diario(ini('a'), blq('a')), sinais({ vivos: 1 })), bloqueioDe('a', 'implementador'), 'vivo de outra task não solta');
  assert.deepEqual(proximaAcao(p, diario(...emCorrecao('a'), blq('a')), sinais()), bloqueioDe('a', 'correcao'), 'a correção bloqueada também não é redespachada');
  // sem bloqueio, o mesmo diário despacha (a regra é o último evento da task, não o plano)
  assert.deepEqual(proximaAcao(p, diario(ini('a'), retomada('a')), sinais()), { tipo: 'despachar', itens: [{ task: 'a', papel: 'implementador' }, { task: 'b', papel: 'implementador' }] });
});
test('bloqueio-depois-executor-inicia: o parar vale só enquanto o último evento da task é o bloqueio', () => {
  const p = plano(['a'], ['b']);
  const depois = proximaAcao(p, diario(ini('a'), blq('a'), ini('a')), sinais({ vivos: 1 }));
  assert.notEqual((depois as { motivo?: string }).motivo, 'bloqueio_guarda');
  assert.deepEqual(depois, { tipo: 'despachar', itens: [{ task: 'b', papel: 'implementador' }] }, 'a em voo com agente vivo; b livre segue');
  // outro evento da task depois do bloqueio (retomada, liberação do dono) também o encerra
  for (const e of [retomada('a'), dono('a')]) {
    assert.deepEqual(proximaAcao(p, diario(ini('a'), blq('a'), e), sinais()), { tipo: 'despachar', itens: [{ task: 'a', papel: 'implementador' }, { task: 'b', papel: 'implementador' }] });
  }
  // o bloqueio de uma task não prende as outras: b livre, a integrada
  assert.deepEqual(proximaAcao(plano(['a'], ['b']), diario(...pronta('a'), ini('b'), blq('b')), sinais()), bloqueioDe('b', 'implementador'));
});
test('orfaComRetomadaGasta: só task EM VOO com retomada de origem `retomada` (o dono e a bloqueada não contam); a mesma função que o proximaAcao usa', () => {
  assert.equal(orfaComRetomadaGasta(diario(ini('a'), retomada('a'), ini('a')), 'a'), true, 'implementando + retomada');
  assert.equal(orfaComRetomadaGasta(diario(ini('a'), con('a'), ini('a', 'revisor'), retomada('a'), ini('a', 'revisor')), 'a'), true, 'em_revisao');
  assert.equal(orfaComRetomadaGasta(diario(...emCorrecao('a'), retomada('a'), ini('a', 'correcao')), 'a'), true, 'corrigindo');
  assert.equal(orfaComRetomadaGasta(diario(ini('a')), 'a'), false, 'em voo sem retomada');
  assert.equal(orfaComRetomadaGasta(diario(ini('a'), retomada('a')), 'a'), false, 'a retomada já devolveu a task: não está em voo');
  assert.equal(orfaComRetomadaGasta(diario(ini('a'), dono('a'), ini('a')), 'a'), false, 'a liberação do dono não conta como retomada (MT4-c)');
  assert.equal(orfaComRetomadaGasta(diario(ini('a'), retomada('a'), ini('a'), ...[blq('a')]), 'a'), false, 'bloqueada ⇒ pendente');
  assert.equal(orfaComRetomadaGasta(diario(ini('b'), retomada('b'), ini('b'), ini('a')), 'a'), false, 'retomada de outra task não conta');
  assert.equal(orfaComRetomadaGasta(diario(ini('a'), retomada('a'), ini('a')), 'zz'), false, 'task sem evento');
  // diário que não ordena ou não projeta: nunca órfã (falha fechada, quem decide é a recusa do diário)
  assert.equal(orfaComRetomadaGasta([ev(2, '2026-11-03T00:00:01.000Z', 's1', ...ini('a')), ev(1, '2026-11-03T00:00:02.000Z', 's1', ...retomada('a'))], 'a'), false);
  assert.equal(orfaComRetomadaGasta(diario(con('a'), retomada('a'), ini('a')), 'a'), false);
  // o proximaAcao decide `nao_conseguiu` exatamente onde a função diz órfã
  assert.deepEqual(proximaAcao(plano(['a']), diario(ini('a'), retomada('a'), ini('a')), sinais()), { tipo: 'parar', motivo: 'nao_conseguiu', task: 'a' });
});
const negado = (task: string): [TipoEvento, Record<string, unknown>] => ['despacho.negado', { task }];
test('negado-nao-gasta-retomada (GM-26 T5, #92): despacho.negado perdoa a PRÓXIMA retomada da task, uma vez por negado; é da task e vem antes; o proximaAcao decide pela mesma função', () => {
  assert.equal(orfaComRetomadaGasta(diario(ini('a'), negado('a'), retomada('a'), ini('a')), 'a'), false, 'negado antes da retomada: ela não gasta');
  assert.equal(orfaComRetomadaGasta(diario(ini('a'), retomada('a'), ini('a')), 'a'), true, 'controle: sem o negado a retomada gasta');
  assert.equal(orfaComRetomadaGasta(diario(ini('a'), retomada('a'), ini('a'), negado('a')), 'a'), true, 'negado DEPOIS da retomada não a devolve (o perdão é da seguinte)');
  assert.equal(orfaComRetomadaGasta(diario(ini('a'), negado('a'), retomada('a'), ini('a'), retomada('a'), ini('a')), 'a'), true, 'um negado perdoa uma retomada só: a 2ª gasta');
  assert.equal(orfaComRetomadaGasta(diario(ini('a'), negado('a'), negado('a'), retomada('a'), ini('a'), retomada('a'), ini('a')), 'a'), false, 'dois negados, duas retomadas perdoadas');
  assert.equal(orfaComRetomadaGasta(diario(ini('a'), negado('b'), retomada('a'), ini('a')), 'a'), true, 'negado de OUTRA task não perdoa esta');
  assert.deepEqual(proximaAcao(plano(['a']), diario(ini('a'), negado('a'), retomada('a'), ini('a')), sinais()), { tipo: 'retomar', task: 'a' }, 'perdoada: ainda retomável');
  assert.deepEqual(proximaAcao(plano(['a']), diario(ini('a'), retomada('a'), ini('a')), sinais()), { tipo: 'parar', motivo: 'nao_conseguiu', task: 'a' }, 'controle');
});
test('reaberta-dono-em-voo-vai-ao-destino-da-retomada (S6): implementando ⇒ pendente (rodada 0), em_revisao ⇒ concluida e corrigindo ⇒ reprovada com a rodada mantida', () => {
  assert.deepEqual(estadoDe(diario(ini('a'), dono('a'))), { estado: 'pendente', rodada: 0 });
  assert.deepEqual(estadoDe(diario(ini('a'), con('a'), ini('a', 'revisor'), dono('a'))), { estado: 'concluida', rodada: 0 });
  assert.deepEqual(estadoDe(diario(ini('a'), con('a'), ver('a', 'REPROVADO', 1, 1), ini('a', 'correcao'), con('a'), ini('a', 'revisor'), dono('a'))), { estado: 'concluida', rodada: 1 });
  assert.deepEqual(estadoDe(diario(...emCorrecao('a'), dono('a'))), { estado: 'reprovada', rodada: 1 });
  // o destino é o mesmo da retomada, aresta por aresta
  for (const evs of [[ini('a')], [ini('a'), con('a'), ini('a', 'revisor')], emCorrecao('a')] as Par[][]) {
    assert.deepEqual(estadoDe(diario(...evs, dono('a'))), estadoDe(diario(...evs, retomada('a'))));
  }
  // concluida, reprovada, aprovada e integrada seguem com a autotransição (o `/liberar` só aceita o teto e a órfã, a borda recusa o resto)
  assert.deepEqual(estadoDe(diario(ini('a'), con('a'), dono('a'))), { estado: 'concluida', rodada: 0 });
});
test('replay-diarios-do-repo-igual (S6, obrigatório): nenhum `task.reaberta` de origem dono gravado EM VOO nos diários do repo muda o estado final de uma task', () => {
  // as pastas de diário vêm da raiz principal do repo (a worktree da task não tem os `events.*.jsonl`, não versionados)
  const comum = spawnSync('git', ['rev-parse', '--git-common-dir'], { cwd: fileURLToPath(new URL('.', import.meta.url)), encoding: 'utf8' }).stdout.trim();
  const raiz = join(fileURLToPath(new URL('.', import.meta.url)), comum, '..');
  let pasta = join(raiz, '.harness', 'entregas');
  try { readdirSync(pasta); } catch { pasta = ''; }
  const entregas = pasta === '' ? [] : readdirSync(pasta).filter((n) => readdirSync(join(pasta, n)).some((a) => a.startsWith('events.')));
  let donosEmVoo = 0;
  let donosTotal = 0;
  for (const nome of entregas) {
    const dir = join(pasta, nome);
    const eventos: Evento[] = readdirSync(dir).filter((a) => /^events\..*\.jsonl$/.test(a)).flatMap((a) => readFileSync(join(dir, a), 'utf8').split('\n').filter((l) => l.trim() !== '').map((l) => JSON.parse(l) as Evento));
    const ord = ordenar(eventos);
    if (!ord.ok) continue;
    const porTask = new Map<string, Evento[]>();
    for (const e of ord.eventos) {
      if (!TIPOS_DE_TASK.includes(e.tipo)) continue;
      const t = (e.dados as { task?: unknown } | null)?.task;
      if (typeof t === 'string') porTask.set(t, [...(porTask.get(t) ?? []), e]);
    }
    for (const [task, fila] of porTask) {
      for (let i = 0; i < fila.length; i++) {
        const e = fila[i];
        if (e.tipo !== 'task.reaberta' || (e.dados as { origem?: unknown }).origem !== 'dono') continue;
        donosTotal++;
        const antes = estadoDe(fila.slice(0, i));
        if ('invalido' in antes || !['implementando', 'em_revisao', 'corrigindo'].includes(antes.estado)) continue;
        donosEmVoo++;
        assert.fail(`${nome} ${task}: reaberta.dono gravado em ${antes.estado} mudaria o estado final (o orquestrador leva o caso à Sombra, spec REQ-TETO-4)`);
      }
      // o diário inteiro de cada task segue válido com a tabela nova
      assert.ok(!('invalido' in estadoDe(fila)), `${nome} ${task}: ${JSON.stringify(estadoDe(fila))}`);
    }
  }
  assert.equal(donosEmVoo, 0);
  // medido (a Sombra mediu 16): nesta árvore há ao menos um diário lido; sem diário (clone limpo) o teste só confere a lista vazia
  if (entregas.length > 0) assert.ok(donosTotal > 0, 'diários lidos e nenhum reaberta.dono: a leitura não está pegando os eventos');
});

// ===================================================================================================================
// GM-31 T3 (REQ-FIL-1): a fila segura a task citada (dúvida aberta, operação que falhou); ela e as que dependem dela esperam, o resto segue.
// Mutações: test/mutacoes/gm31-t3.json (T3e, T3f, T3g).
// ===================================================================================================================
const HF = 'e'.repeat(64);
const duvidaDe = (task: string, categoria = 'tecnica'): [TipoEvento, Record<string, unknown>] => ['duvida.aberta', { texto: 'qual o limite?', categoria, opcoes: ['sim', 'não'], task }];
const operacaoFalhou = (comando: string, task: string): [TipoEvento, Record<string, unknown>] => ['operacao.falhou', { comando, motivo: 'rc 1', task }];
const dadosDe = (acao: unknown): Record<string, unknown> => acao as Record<string, unknown>;

test('segurada-nao-despacha: a task com dúvida aberta não sai (T3 fora, T4 sai); a de outra categoria também segura', () => {
  const p = planoR(T('T3', []), T('T4', []));
  assert.deepEqual(proximaAcaoNucleo(p, diarioT(duvidaDe('T3')), sinais()), { tipo: 'despachar', itens: [{ task: 'T4', papel: 'implementador' }] });
  assert.deepEqual(proximaAcaoNucleo(p, diarioT(duvidaDe('T3', 'regra_negocio')), sinais()), { tipo: 'despachar', itens: [{ task: 'T4', papel: 'implementador' }] });
  assert.deepEqual(proximaAcaoNucleo(p, diarioT(operacaoFalhou('loop.mjs abrir T3', 'T3')), sinais()), { tipo: 'despachar', itens: [{ task: 'T4', papel: 'implementador' }] });
  // sem a fila, as duas saem
  assert.deepEqual(proximaAcaoNucleo(p, [], sinais()), { tipo: 'despachar', itens: [{ task: 'T3', papel: 'implementador' }, { task: 'T4', papel: 'implementador' }] });
  // a dúvida respondida solta a task
  const respondida = diarioT(duvidaDe('T3'), ['dono.resposta', { pergunta: 'loop:1', opcao: 1, rotulo: 'sim' }]);
  assert.equal(dadosDe(proximaAcaoNucleo(p, respondida, sinais())).itens && (dadosDe(proximaAcaoNucleo(p, respondida, sinais())).itens as unknown[]).length, 2);
});

test('segurada-em-voo-termina: a task em voo segue até o fim, mas a concluída não ganha revisor nem a aprovada integra', () => {
  const p = planoR(T('T3', []), T('T5', []));
  // em voo (agente vivo): espera
  assert.deepEqual(proximaAcaoNucleo(p, diarioT(ini('T3'), duvidaDe('T3'), ini('T5')), sinais({ vivos: 2 })), { tipo: 'esperar', motivo: 'agentes vivos' });
  // o agente concluiu: sem revisor para a segurada; a livre ao lado sai
  const concluida = diarioT(ini('T3'), duvidaDe('T3'), con('T3'));
  assert.deepEqual(proximaAcaoNucleo(p, concluida, sinais()), { tipo: 'despachar', itens: [{ task: 'T5', papel: 'implementador' }] });
  assert.deepEqual(proximaAcaoNucleo(planoR(T('T3', [])), concluida, sinais()), { tipo: 'esperar', motivo: 'fila' });
  // aprovada e segurada por dúvida: não integra; por operação: também não é oferecida (o `integrar` repetido é o tratamento, pelo CLI)
  const aprov = diarioT(...aprovada('T3'));
  assert.deepEqual(proximaAcaoNucleo(planoR(T('T3', [])), [...aprov, ...diarioT(duvidaDe('T3')).map((e, i) => ({ ...e, seq: 100 + i }))], sinais()), { tipo: 'esperar', motivo: 'fila' });
  assert.deepEqual(proximaAcaoNucleo(planoR(T('T3', [])), diarioT(...aprovada('T3'), operacaoFalhou('loop.mjs integrar T3', 'T3')), sinais()), { tipo: 'esperar', motivo: 'fila' });
  assert.deepEqual(proximaAcaoNucleo(planoR(T('T3', [])), aprov, sinais()), { tipo: 'integrar', tasks: ['T3'] });
  // a integrada não segura nada
  assert.deepEqual(proximaAcao(planoR(T('T3', [])), diarioT(...pronta('T3'), duvidaDe('T3')), sinais()), { tipo: 'concluir' });
});

test('dependente-de-segurada-espera: direto, transitivo e pela operação do integrar; nunca nao_conseguiu', () => {
  const direto = planoR(T('T3', []), T('T4', ['T3']));
  assert.deepEqual(proximaAcaoNucleo(direto, diarioT(duvidaDe('T3')), sinais()), { tipo: 'esperar', motivo: 'fila' });
  const transitivo = planoR(T('T3', []), T('T4', ['T3']), T('T5', ['T4']));
  assert.deepEqual(proximaAcaoNucleo(transitivo, diarioT(duvidaDe('T3')), sinais()), { tipo: 'esperar', motivo: 'fila' });
  assert.deepEqual(proximaAcaoNucleo(transitivo, diarioT(duvidaDe('T3', 'custo')), sinais()), { tipo: 'esperar', motivo: 'fila' });
  const porOperacao = diarioT(...aprovada('T3'), operacaoFalhou('loop.mjs integrar T3', 'T3'));
  assert.deepEqual(proximaAcaoNucleo(direto, porOperacao, sinais()), { tipo: 'esperar', motivo: 'fila' });
  // a dependente segurada com a dependência integrada é ela a esperar
  assert.deepEqual(proximaAcaoNucleo(direto, diarioT(...pronta('T3'), duvidaDe('T4')), sinais()), { tipo: 'esperar', motivo: 'fila' });
});

test('dependente-de-emenda-por-req-espera: emenda só por REQ na T3 com a T4 dependente espera a emenda, não vira nao_conseguiu (furo da 2.7.1)', () => {
  const p = planoR(T('T3', [], ['REQ-A-1']), T('T4', ['T3'], ['REQ-B-1']));
  assert.deepEqual(proximaAcaoNucleo(p, [prop(1, 'REQ-A-1')], sinais()), { tipo: 'esperar', motivo: 'emenda', propostas: [{ seq: 1, req: 'REQ-A-1' }] });
  // segurada e congelada ao mesmo tempo: a fila é o motivo
  assert.deepEqual(proximaAcaoNucleo(p, [...diarioT(duvidaDe('T3')), prop(1, 'REQ-A-1')], sinais()), { tipo: 'esperar', motivo: 'fila' });
});

test('so-seguradas-espera-fila: a task com dependente parada e a livre ao lado: a livre despacha', () => {
  const p = planoR(T('T3', []), T('T4', ['T3']), T('T5', []));
  assert.deepEqual(proximaAcaoNucleo(p, diarioT(duvidaDe('T3')), sinais()), { tipo: 'despachar', itens: [{ task: 'T5', papel: 'implementador' }] });
  // a livre terminou: só resta o que espera a fila
  assert.deepEqual(proximaAcaoNucleo(p, diarioT(duvidaDe('T3'), ...pronta('T5')), sinais()), { tipo: 'esperar', motivo: 'fila' });
  // a fila não esconde task morta: a T5 iniciada sem agente vivo é reaberta, com a T3 segurada ao lado
  assert.deepEqual(proximaAcaoNucleo(planoR(T('T3', []), T('T5', [])), diarioT(duvidaDe('T3'), ini('T5')), sinais()), { tipo: 'retomar', task: 'T5' });
});

test('pode-integrar-com-operacao-e-nao-com-duvida: a segurada por dúvida não integra; a por operação integra (repetir é o tratamento)', () => {
  const p = planoR(T('T3', []));
  const base = diarioT(...aprovada('T3'));
  assert.equal(podeIntegrar(p, base, 'T3'), true);
  assert.equal(podeIntegrar(p, [...base, ...diarioT(operacaoFalhou('loop.mjs integrar T3', 'T3')).map((e, i) => ({ ...e, seq: 100 + i }))], 'T3'), true);
  assert.equal(podeIntegrar(p, [...base, ...diarioT(duvidaDe('T3')).map((e, i) => ({ ...e, seq: 100 + i }))], 'T3'), false);
  const fechada = [...base, ...diarioT(duvidaDe('T3'), ['dono.resposta', { pergunta: 'loop:100', opcao: 1, rotulo: 'sim' }]).map((e, i) => ({ ...e, seq: 100 + i }))];
  assert.equal(podeIntegrar(p, fechada, 'T3'), true, 'a dúvida respondida solta a task');
});

test('freio-sombra-falhou: 2 falhas da Sombra na pergunta do teto passam o teto ao dono e a oferta encerra; 1 falha, não; a falha do teto anterior não conta', () => {
  const p = plano(['T3']);
  const consulta = (item: string, h: string): [TipoEvento, Record<string, unknown>] => ['fila.consultada', { item, pergunta_hash: h }];
  const falha = (h: string): [TipoEvento, Record<string, unknown>] => ['sombra.falhou', { pergunta_hash: h, motivo: 'sem resposta' }];
  const duas = diario(...noTeto('T3'), consulta('s1:6', HF), falha(HF), consulta('s1:6', 'f'.repeat(64)), falha('f'.repeat(64)));
  const f = freioDaLiberacao(p, duas, 'T3');
  assert.equal(f.freio?.motivo, 'sombra_falhou');
  assert.match(f.freio?.resumo ?? '', /Sombra falhou 2 vezes/);
  assert.equal(sombraDecideOTeto(p, duas, 'T3', true), false, 'o teto vai ao dono: a oferta à Sombra encerra');
  const uma = diario(...noTeto('T3'), consulta('s1:6', HF), falha(HF));
  assert.equal(freioDaLiberacao(p, uma, 'T3').freio, null);
  assert.equal(sombraDecideOTeto(p, uma, 'T3', true), true);
  // um veredito novo no teto abre outro item: a falha do anterior não conta
  const novo = diario(...noTeto('T3'), consulta('s1:6', HF), falha(HF), consulta('s1:6', 'f'.repeat(64)), falha('f'.repeat(64)), ver('T3', 'REPROVADO', 3, 1));
  assert.equal(freioDaLiberacao(p, novo, 'T3').freio, null);
});

test('costura-dist-fila: o dist (o que Stop e mod importam) segura pelo mesmo núcleo e reexporta a contagem de progresso', async () => {
  const dist = await import('../dist/loop.js');
  assert.equal(typeof dist.linhasDeProgresso, 'function');
  assert.deepEqual(dist.proximaAcao(planoR(T('T3', []), T('T4', [])), diarioT(duvidaDe('T3')), sinais()), { tipo: 'despachar', itens: [{ task: 'T4', papel: 'implementador' }] });
  assert.equal(dist.linhasDeProgresso(diarioT(ini('T3'))), 1);
  // TIPOS_DE_PROGRESSO não muda: a fila move linhas por fora dela
  assert.deepEqual([...TIPOS_DE_PROGRESSO], [...TIPOS_DE_TASK, 'ci.resultado', 'spec.emendada', 'emenda.rejeitada', 'aprendizado', 'aprendizado.nada']);
});

// ─────────────────────────────────────────────────────────────── GM-27 T7 (REQ-DNO-1, REQ-DNO-2, REQ-ESP-1): dona da task e espera
type Sit = 'minha' | 'minha_de_antes' | 'viva' | 'morta' | 'sem_dono';
const DONA = { sessao: 'S1', pid: 100, inicio: 'Sat Dec 19 10:00:00 2026', config: 'a'.repeat(12) };
const iniD = (task: string, papel = 'implementador'): [TipoEvento, Record<string, unknown>] => ['task.iniciada', { task, papel, dono: DONA }];
const iniX = (task: string): [TipoEvento, Record<string, unknown>] => ['task.iniciada', { task, papel: 'implementador', executor: 'orquestrador', motivo: 'o agente não alcança o recurso', dono: DONA }];
const assumida = (task: string, sessao = 'S2'): [TipoEvento, Record<string, unknown>] => ['task.assumida', { task, dono: { ...DONA, sessao }, prova: 'processo_morto' }];
const AGORA = '2026-11-03T01:00:00Z';
const ATE_OK = '2026-11-03T02:00:00Z';
const espera = (ate = ATE_OK, task?: string, motivo = 'recurso'): [TipoEvento, Record<string, unknown>] =>
  ['espera.declarada', { motivo, ref: 'banco de teste ocupado', ate, renovacao: 0, ...(task === undefined ? {} : { task }) }];
const encerra = (task?: string, motivo = 'recurso'): [TipoEvento, Record<string, unknown>] => ['espera.encerrada', { motivo, ...(task === undefined ? {} : { task }) }];
const sg = (donos: unknown, s: Partial<Sinais> & { agora?: string } = {}): Sinais =>
  ({ ...sinais(s), ...(donos === undefined ? {} : { donos }), ...(s.agora === undefined ? {} : { agora: s.agora }) }) as unknown as Sinais;
const cont = (task: string) => ({ tipo: 'continuar', task, ponteiro: `.harness/worktrees/${plano([task]).entrega}/${task}` });
const P2 = plano(['T1'], ['T2']);
const P1 = plano(['T1']);
/** T1 iniciada, retomada e iniciada de novo: a retomada está gasta. */
const gasta = (...ini1: [TipoEvento, Record<string, unknown>][]) => [...ini1, retomada('T1'), ...ini1];
const esperarDV = { tipo: 'esperar', motivo: 'dono_vivo' };
const esperarED = { tipo: 'esperar', motivo: 'espera_declarada' };
const naoCons = (task: string) => ({ tipo: 'parar', motivo: 'nao_conseguiu', task });
const retomar = (task: string) => ({ tipo: 'retomar', task });
const agentesVivos = { tipo: 'esperar', motivo: 'agentes vivos' };

test('dona-matriz: a tabela inteira (situação x executor x retomada gasta x vivos), uma task em voo', () => {
  const casos: [Sit, 'agente' | 'orq', unknown, unknown, unknown][] = [
    ['minha', 'agente', retomar('T1'), naoCons('T1'), agentesVivos],
    ['minha', 'orq', cont('T1'), cont('T1'), cont('T1')],
    ['minha_de_antes', 'agente', retomar('T1'), naoCons('T1'), cont('T1')],
    ['minha_de_antes', 'orq', cont('T1'), cont('T1'), cont('T1')],
    ['viva', 'agente', esperarDV, esperarDV, esperarDV],
    ['viva', 'orq', esperarDV, esperarDV, esperarDV],
    ['morta', 'agente', retomar('T1'), naoCons('T1'), agentesVivos],
    ['morta', 'orq', retomar('T1'), naoCons('T1'), agentesVivos],
    ['sem_dono', 'agente', { tipo: 'assumir', task: 'T1' }, { tipo: 'assumir', task: 'T1' }, agentesVivos],
    ['sem_dono', 'orq', { tipo: 'assumir', task: 'T1' }, { tipo: 'assumir', task: 'T1' }, agentesVivos],
  ];
  for (const [sit, exec, fresca, g, vivos] of casos) {
    const i = exec === 'orq' ? iniX('T1') : iniD('T1');
    const donos = { T1: sit };
    assert.deepEqual(proximaAcao(P1, diario(i), sg(donos)), fresca, `${sit}/${exec} fresca`);
    assert.deepEqual(proximaAcao(P1, diario(...gasta(i)), sg(donos)), g, `${sit}/${exec} retomada gasta`);
    assert.deepEqual(proximaAcao(P1, diario(i), sg(donos, { vivos: 1 })), vivos, `${sit}/${exec} com vivos`);
  }
});
test('dona-matriz: o executor sai do task.iniciada, nunca de task.assumida nem de outro voo', () => {
  // T1 feita pelo orquestrador e concluída; agora em revisão com agente: retomar, não continuar (ataque 1)
  assert.deepEqual(proximaAcao(P1, diario(iniX('T1'), con('T1'), ini('T1', 'revisor')), sg({ T1: 'minha' })), retomar('T1'));
  // task.assumida não traz executor: depois de assumir o executor segue vindo do task.iniciada (ataque 2)
  assert.deepEqual(proximaAcao(P1, diario(iniX('T1'), assumida('T1')), sg({ T1: 'minha' })), cont('T1'));
  assert.deepEqual(proximaAcao(P1, diario(iniD('T1'), assumida('T1')), sg({ T1: 'minha' })), retomar('T1'));
});
test('minha-de-antes-com-despacho-negado: o agente vivo e de outra task, entao a negada espera e depois retoma perdoada, nunca continua sem fim (GM-27 T33, REQ-POU-1)', () => {
  const comNegado = diario(iniX('T1'), iniD('T2'), negado('T2'));
  // com agente vivo de outra task: espera, nao `continuar T2`
  assert.deepEqual(proximaAcao(P2, comNegado, sg({ T1: 'viva', T2: 'minha_de_antes' }, { vivos: 1 })), agentesVivos);
  // sem vivos: retomar, e a retomada e perdoada (nao gasta)
  assert.deepEqual(proximaAcao(P2, comNegado, sg({ T1: 'viva', T2: 'minha_de_antes' }, { vivos: 0 })), retomar('T2'));
  assert.equal(orfaComRetomadaGasta(diario(iniD('T2'), negado('T2'), retomada('T2'), iniD('T2')), 'T2'), false);
  // o negado de um voo anterior nao vale: depois do novo `iniciar` o agente e dela e continua
  assert.deepEqual(proximaAcao(P2, diario(iniX('T1'), iniD('T2'), negado('T2'), retomada('T2'), iniD('T2')), sg({ T1: 'viva', T2: 'minha_de_antes' }, { vivos: 1 })), cont('T2'));
  // o negado de OUTRA task nao mexe nesta
  assert.deepEqual(proximaAcao(P2, diario(iniX('T1'), iniD('T2'), negado('T1')), sg({ T1: 'viva', T2: 'minha_de_antes' }, { vivos: 1 })), cont('T2'));
  // executora do orquestrador segue por `continuar` mesmo com o negado (REQ-DNO-2)
  assert.deepEqual(proximaAcao(P2, diario(iniD('T1'), iniX('T2'), negado('T2')), sg({ T1: 'viva', T2: 'minha_de_antes' }, { vivos: 1 })), cont('T2'));
});
test('dona-no-limite-de-contexto: a tabela do limite, task por task', () => {
  const no = { percent: 90 };
  const unico = (sit: Sit, exec: 'agente' | 'orq', esperado: unknown) =>
    assert.deepEqual(proximaAcao(P1, diario(exec === 'orq' ? iniX('T1') : iniD('T1')), sg({ T1: sit }, no)), esperado, `${sit}/${exec}`);
  unico('minha', 'orq', cont('T1'));
  unico('minha_de_antes', 'orq', cont('T1'));
  unico('minha', 'agente', retomar('T1'));
  unico('minha_de_antes', 'agente', retomar('T1'));
  unico('morta', 'agente', retomar('T1'));
  unico('morta', 'orq', retomar('T1'));
  unico('viva', 'agente', { tipo: 'pousar' });
  unico('viva', 'orq', { tipo: 'pousar' });
  unico('sem_dono', 'agente', { tipo: 'pousar' });
  unico('sem_dono', 'orq', { tipo: 'pousar' });
  // pouso pendente com percent nulo vale igual (ataque 13)
  const pend = { percent: null, pousoPendente: true } as unknown as Partial<Sinais>;
  assert.deepEqual(proximaAcao(P1, diario(iniD('T1')), sg({ T1: 'viva' }, pend)), { tipo: 'pousar' });
  assert.deepEqual(proximaAcao(P1, diario(iniX('T1')), sg({ T1: 'minha' }, pend)), cont('T1'));
  // sem como pousar: o texto de hoje
  assert.deepEqual(proximaAcao(P1, diario(iniD('T1')), sg({ T1: 'viva' }, { ...no, podePousar: false })), { tipo: 'parar', motivo: 'sem_pouso' });
  // retomada gasta no limite: nao_conseguiu com a minha, nunca com a alheia (4.3)
  assert.deepEqual(proximaAcao(P2, diario(...gasta(iniD('T1')), iniD('T2')), sg({ T1: 'minha', T2: 'viva' }, no)), naoCons('T1'));
  assert.deepEqual(proximaAcao(P2, diario(...gasta(iniD('T1')), iniD('T2')), sg({ T1: 'morta', T2: 'viva' }, no)), naoCons('T1'));
  assert.deepEqual(proximaAcao(P2, diario(iniD('T1'), iniD('T2'), retomada('T2'), iniD('T2')), sg({ T1: 'viva', T2: 'minha' }, no)), naoCons('T2'), 'a gasta é a minha, a viva fica de fora');
  // a minha coberta por espera: esperar espera_declarada, não pousar (4.5)
  assert.deepEqual(proximaAcao(P1, diario(iniD('T1'), espera(ATE_OK, 'T1')), sg({ T1: 'minha' }, { ...no, agora: AGORA })), esperarED);
  assert.deepEqual(proximaAcao(P2, diario(iniD('T1'), iniD('T2'), espera(ATE_OK, 'T1')), sg({ T1: 'minha', T2: 'viva' }, { ...no, agora: AGORA })), esperarED);
  // coberta e gasta juntas: a espera é do grupo 3 e vem antes do nao_conseguiu
  assert.deepEqual(proximaAcao(P2, diario(...gasta(iniD('T1')), iniD('T2'), espera(ATE_OK, 'T2')), sg({ T1: 'minha', T2: 'minha' }, { ...no, agora: AGORA })), esperarED);
});
test('primeira-alheia-segunda-minha e primeira-minha-segunda-alheia: a alheia nunca esconde a minha, fora e dentro do limite', () => {
  for (const no of [{}, { percent: 90 }]) {
    const rotulo = JSON.stringify(no);
    assert.deepEqual(proximaAcao(P2, diario(iniD('T1'), iniD('T2')), sg({ T1: 'viva', T2: 'morta' }, no)), retomar('T2'), `viva, depois morta ${rotulo}`);
    assert.deepEqual(proximaAcao(P2, diario(iniD('T1'), iniX('T2')), sg({ T1: 'viva', T2: 'minha' }, no)), cont('T2'), `viva, depois minha executora ${rotulo}`);
    assert.deepEqual(proximaAcao(P2, diario(iniD('T1'), iniD('T2')), sg({ T1: 'minha', T2: 'viva' }, no)), retomar('T1'), `minha, depois viva ${rotulo}`);
    assert.deepEqual(proximaAcao(P2, diario(iniX('T1'), iniD('T2')), sg({ T1: 'minha', T2: 'viva' }, no)), cont('T1'), `minha executora, depois viva ${rotulo}`);
  }
  assert.deepEqual(proximaAcao(P2, diario(iniX('T1'), iniD('T2')), sg({ T1: 'viva', T2: 'minha_de_antes' }, { vivos: 1 })), cont('T2'), 'minha_de_antes com agente vivo continua');
  // três em voo, com a única que admite ação no fim, e no limite (ataque 11)
  const P3 = plano(['T1'], ['T2'], ['T3']);
  for (const no of [{}, { percent: 90 }]) {
    assert.deepEqual(proximaAcao(P3, diario(iniD('T1'), iniD('T2'), iniD('T3')), sg({ T1: 'viva', T2: 'viva', T3: 'morta' }, no)), retomar('T3'));
    assert.deepEqual(proximaAcao(P3, diario(iniD('T1'), iniD('T2'), iniD('T3')), sg({ T1: 'viva', T2: 'sem_dono', T3: 'minha' }, no)), retomar('T3'));
  }
  // sem_dono + viva: assumir fora do limite, pousar no limite (ataque 12)
  assert.deepEqual(proximaAcao(P2, diario(iniD('T1'), iniD('T2')), sg({ T1: 'viva', T2: 'sem_dono' })), { tipo: 'assumir', task: 'T2' });
  assert.deepEqual(proximaAcao(P2, diario(iniD('T1'), iniD('T2')), sg({ T1: 'viva', T2: 'sem_dono' }, { percent: 90 })), { tipo: 'pousar' });
  // a ordem do plano manda, não a do diário (ataque 18)
  assert.deepEqual(proximaAcao(P2, diario(iniD('T2'), iniD('T1')), sg({ T1: 'morta', T2: 'morta' })), retomar('T1'));
  // assumir antes de esperar dono_vivo, na ordem do grupo, mesmo com a viva primeiro no plano
  assert.deepEqual(proximaAcao(P2, diario(iniD('T1'), iniD('T2')), sg({ T1: 'sem_dono', T2: 'viva' })), { tipo: 'assumir', task: 'T1' });
  assert.deepEqual(proximaAcao(P2, diario(iniD('T1'), iniD('T2')), sg({ T1: 'viva', T2: 'sem_dono' })), { tipo: 'assumir', task: 'T2' });
});
test('retomada-gasta-nao-encobre-outra: a task sem retomada anda, a gasta fica para o passo 4', () => {
  const evs = diario(...gasta(iniD('T1')), iniD('T2'));
  assert.deepEqual(proximaAcao(P2, evs, sg({ T1: 'morta', T2: 'morta' })), retomar('T2'));
  assert.deepEqual(proximaAcao(P2, evs, sg({ T1: 'minha', T2: 'minha' })), retomar('T2'));
  assert.deepEqual(proximaAcao(P2, evs, sg({ T1: 'morta', T2: 'sem_dono' })), { tipo: 'assumir', task: 'T2' });
  assert.deepEqual(proximaAcao(P2, evs, sg({ T1: 'morta', T2: 'viva' })), esperarDV, 'viva (grupo 3) vem antes do nao_conseguiu (grupo 4)');
  assert.deepEqual(proximaAcao(P2, evs, sg({ T1: 'morta', T2: 'morta' }, { percent: 90 })), retomar('T2'));
  assert.deepEqual(proximaAcao(P2, diario(...gasta(iniD('T1')), iniX('T2')), sg({ T1: 'morta', T2: 'minha' })), cont('T2'));
  assert.deepEqual(proximaAcao(P2, evs, sg({ T1: 'morta', T2: 'morta' }, { vivos: 1 })), agentesVivos);
});
test('so-task-em-voo-tem-dona: um caso por estado, a dona viva só segura quem está em voo', () => {
  const fora = (como: string): [TipoEvento, Record<string, unknown>] => ['task.fora', { task: 'T1', como, motivo: 'x' }];
  const estados: [EstadoTask, [TipoEvento, Record<string, unknown>][]][] = [
    ['pendente', []], ['implementando', [ini('T1')]], ['concluida', [ini('T1'), con('T1')]], ['em_revisao', [ini('T1'), con('T1'), ini('T1', 'revisor')]],
    ['reprovada', [ini('T1'), con('T1'), ver('T1', 'REPROVADO', 1, 1)]], ['corrigindo', [ini('T1'), con('T1'), ver('T1', 'REPROVADO', 1, 1), ini('T1', 'correcao')]],
    ['aprovada', aprovada('T1')], ['no_teto', noTeto('T1')], ['integrada', pronta('T1')], ['adiada', [fora('adiada')]], ['cortada', [fora('cortada')]],
  ];
  const TODOS: EstadoTask[] = ['pendente', 'implementando', 'concluida', 'em_revisao', 'reprovada', 'corrigindo', 'aprovada', 'no_teto', 'integrada', 'adiada', 'cortada'];
  assert.deepEqual(estados.map((e) => e[0]), TODOS, 'um caso por estado de EstadoTask');
  for (const [estado, evs] of estados) {
    const d = diario(...evs);
    const emVoo = estado === 'implementando' || estado === 'em_revisao' || estado === 'corrigindo';
    const semSinal = proximaAcao(P1, d, sinais());
    for (const sit of ['viva', 'sem_dono', 'minha', 'morta', 'minha_de_antes'] as Sit[]) {
      if (!emVoo) assert.deepEqual(proximaAcao(P1, d, sg({ T1: sit })), semSinal, `${estado}/${sit}: sem dona, igual a sem sinal`);
    }
    assert.deepEqual(proximaAcao(P1, d, sg({ T1: 'viva' })), emVoo ? esperarDV : semSinal, estado);
    assert.equal(presaPorOutra(estado, 'viva'), emVoo, `presaPorOutra ${estado}`);
    for (const sit of ['minha', 'minha_de_antes', 'morta', 'sem_dono', undefined]) assert.equal(presaPorOutra(estado, sit as never), false, `${estado}/${String(sit)}`);
    for (const sit of [null, 'xyz', 7]) assert.equal(presaPorOutra(estado, sit as never), emVoo, `${estado}/${String(sit)}: valor desconhecido conta como viva`);
  }
});
test('dono-vivo-nao-cala-o-resto: a task viva segura só a ela; revisor, integrar e despacho saem', () => {
  const donos = { T1: 'viva' };
  assert.deepEqual(proximaAcao(P2, diario(iniD('T1')), sg(donos)), { tipo: 'despachar', itens: [{ task: 'T2', papel: 'implementador' }] });
  assert.deepEqual(proximaAcao(P2, diario(iniD('T1'), ...aprovada('T2')), sg(donos)), { tipo: 'integrar', tasks: ['T2'] });
  assert.deepEqual(proximaAcao(P2, diario(iniD('T1'), ini('T2'), con('T2')), sg(donos)), { tipo: 'despachar', itens: [{ task: 'T2', papel: 'revisor' }] });
  // dependente da viva com o resto integrado: dono_vivo, nunca nao_conseguiu apontando o dependente (ataque 9)
  assert.deepEqual(proximaAcao(plano(['T1'], ['T2', ['T1']]), diario(iniD('T1')), sg(donos)), esperarDV);
  // viva + outra no teto, viva + task inválida: nunca parar por cima da espera (ataque 7, 4.4)
  assert.deepEqual(proximaAcao(P2, diario(iniD('T1'), ...noTeto('T2')), sg(donos)), esperarDV);
  assert.deepEqual(proximaAcao(P2, diario(iniD('T1'), ['task.reaberta', { task: 'T2', origem: 'x' }]), sg(donos)), esperarDV);
  // minha morta + outra no teto: a retomada vence o teto, como hoje; gasta, o teto vem antes do nao_conseguiu
  assert.deepEqual(proximaAcao(P2, diario(iniD('T1'), ...noTeto('T2')), sg({ T1: 'morta' })), retomar('T1'));
  assert.deepEqual(proximaAcao(P2, diario(...gasta(iniD('T1')), ...noTeto('T2')), sg({ T1: 'morta' })), tetoDe('T2'));
  // task viva congelada por emenda ou segurada pela fila: não vira emenda, fila nem nao_conseguiu (ataque 8)
  const emenda: [TipoEvento, Record<string, unknown>] = ['emenda.proposta', { req: 'REQ-X', task: 'T1', motivo: 'm' }];
  assert.deepEqual(proximaAcao(P1, diario(iniD('T1'), emenda), sg(donos)), esperarDV);
  assert.deepEqual(proximaAcao(P1, diario(iniD('T1'), duvidaDe('T1')), sg(donos)), esperarDV);
});
test('sem-sinal-igual-a-hoje: donos ausente não muda nada; presente e torto conta como viva', () => {
  const d = diario(iniD('T1'));
  assert.deepEqual(proximaAcao(P1, d, sg(undefined)), retomar('T1'));
  assert.deepEqual(proximaAcao(P1, d, sg(undefined, { vivos: 1 })), agentesVivos);
  assert.deepEqual(proximaAcao(P1, diario(iniX('T1')), sg(undefined)), retomar('T1'), 'sem sinal o executor orquestrador é como hoje');
  assert.deepEqual(proximaAcao(P1, diario(...gasta(iniD('T1'))), sg(undefined)), naoCons('T1'));
  // sem sinal, só a primeira em voo entra, como o ids.find de hoje
  assert.deepEqual(proximaAcao(P2, diario(...gasta(iniD('T1')), iniD('T2')), sg(undefined)), naoCons('T1'));
  for (const donos of [{}, { T2: 'minha' }, { T1: 'xyz' }, { T1: null }, { T1: 7 }, { T1: {} }, { T1: ['minha'] }, null, [], 'minha', 7]) {
    assert.deepEqual(proximaAcao(P1, d, sg(donos)), esperarDV, JSON.stringify(donos));
    assert.deepEqual(proximaAcao(P1, d, sg(donos, { percent: 90 })), { tipo: 'pousar' }, `limite ${JSON.stringify(donos)}`);
  }
  // chave herdada do prototype não é a dona (ataque 6)
  assert.deepEqual(proximaAcao(plano(['constructor']), diario(iniD('constructor')), sg({})), esperarDV);
  assert.deepEqual(proximaAcao(plano(['toString']), diario(iniD('toString')), sg({})), esperarDV);
  assert.equal(situacaoDaDona(undefined, 'T1'), undefined);
  assert.equal(situacaoDaDona({}, 'T1'), 'viva');
  assert.equal(situacaoDaDona({ T1: 'morta' }, 'T1'), 'morta');
  assert.equal(situacaoDaDona(null as never, 'T1'), 'viva');
  assert.equal(situacaoDaDona({}, 'constructor'), 'viva');
  // só propriedade própria, objeto simples: herança, vetor e função não dão a dona
  assert.equal(situacaoDaDona(Object.create({ T1: 'minha' }), 'T1'), 'viva');
  assert.equal(situacaoDaDona(['minha'], '0'), 'viva');
  assert.equal(situacaoDaDona(Object.assign(() => 0, { T1: 'minha' }), 'T1'), 'viva');
  assert.equal(situacaoDaDona('minha', '0'), 'viva');
  for (const sit of SITUACOES_DA_DONA) assert.equal(situacaoDaDona({ T1: sit }, 'T1'), sit);
  // donos cita task fora de voo ou fora do plano: ignorar
  assert.deepEqual(proximaAcao(P1, diario(...aprovada('T1')), sg({ T1: 'viva', T9: 'viva' })), { tipo: 'integrar', tasks: ['T1'] });
});
test('dona-e-a-ultima-por-ordem: o último task.iniciada ou task.assumida por tempo, nunca pela posição, nunca herdada', () => {
  const a = ev(1, '2026-11-03T00:00:01.000Z', 'sA', 'task.iniciada', { task: 'T1', papel: 'implementador', dono: { ...DONA, sessao: 'sA' } });
  const b = ev(1, '2026-11-03T00:00:05.000Z', 'sB', 'task.assumida', { task: 'T1', dono: { ...DONA, sessao: 'sB' }, prova: 'processo_morto' });
  const c = ev(2, '2026-11-03T00:00:09.000Z', 'sA', 'task.iniciada', { task: 'T1', papel: 'revisor' }); // sem dono: sem_dono, não herda
  assert.equal(donaDaTask([a, b], 'T1')?.sessao, 'sB');
  assert.equal(donaDaTask([b, a], 'T1')?.sessao, 'sB', 'fora de ordem na lista: ainda a mais nova por tempo');
  assert.equal(donaDaTask([a, b, c], 'T1'), null, 'o último task.iniciada não tem dono: ninguém herda a do voo anterior');
  assert.equal(donaDaTask([c, b, a], 'T1'), null, 'fora de ordem na sessão: o diário não ordena');
  const antiga = ev(1, '2026-11-03T00:00:02.000Z', 'sB', 'task.assumida', { task: 'T1', dono: { ...DONA, sessao: 'sB' }, prova: 'sem_dono' });
  const nova = ev(1, '2026-11-03T00:00:08.000Z', 'sA', 'task.iniciada', { task: 'T1', papel: 'implementador', dono: { ...DONA, sessao: 'sA' } });
  assert.equal(donaDaTask([nova, antiga], 'T1')?.sessao, 'sA', 'assumida antiga antes de um iniciada novo');
  assert.equal(donaDaTask([antiga, nova], 'T1')?.sessao, 'sA');
  assert.equal(donaDaTask([a], 'T9'), null);
  assert.equal(donaDaTask([a, { ...a, ts: '2026-11-03T00:00:09.000Z' }], 'T1'), null, 'diário que não ordena (seq repetido): sem dona');
  // evento de outra task não conta
  const outra = ev(3, '2026-11-03T00:00:20.000Z', 'sA', 'task.iniciada', { task: 'T2', papel: 'implementador', dono: { ...DONA, sessao: 'sZ' } });
  assert.equal(donaDaTask([a, outra], 'T1')?.sessao, 'sA');
});
test('duas-esperas-valem-juntas, uma-vence-a-outra-segue e encerrar-uma-mantem-a-outra', () => {
  const duas = diario(iniD('T1'), iniD('T2'), espera(ATE_OK, 'T1', 'recurso'), espera(ATE_OK, 'T2', 'dependencia'));
  assert.equal(esperasVigentes(duas, AGORA).length, 2);
  assert.deepEqual(proximaAcao(P2, duas, sg({ T1: 'minha', T2: 'minha' }, { agora: AGORA })), esperarED, 'cada uma cobre a sua task');
  assert.deepEqual(proximaAcao(P2, diario(iniD('T1'), iniD('T2'), espera(ATE_OK, 'T1')), sg({ T1: 'minha', T2: 'morta' }, { agora: AGORA })), retomar('T2'), 'a espera de T1 não segura T2');
  // uma vence por prazo, a outra segue; compara o instante, não o texto (fuso)
  const venc = diario(iniD('T1'), iniD('T2'), espera('2026-11-03T01:30:00+01:00', 'T1'), espera('2026-11-03T02:00:00Z', 'T2', 'dependencia'));
  assert.deepEqual(esperasVigentes(venc, '2026-11-03T00:40:00Z').map((e) => e.task), ['T2'], '01:30+01:00 é 00:30Z: vencida; o texto diria o contrário');
  assert.deepEqual(proximaAcao(P2, venc, sg({ T1: 'minha', T2: 'minha' }, { agora: '2026-11-03T00:40:00Z' })), retomar('T1'), 'T1 voltou à tabela, T2 segue coberta');
  assert.equal(esperasVigentes(venc, '2026-11-03T00:20:00Z').length, 2, 'antes do prazo as duas valem (fuso)');
  assert.equal(esperasVigentes(venc, '2026-11-03T00:30:00Z').length, 1, 'no instante do prazo a de T1 já venceu');
  // encerrar uma mantém a outra; encerrar sem task não tira a com task; o motivo faz parte da chave
  const base = [iniD('T1'), iniD('T2'), espera(ATE_OK, 'T1'), espera(ATE_OK, 'T2'), espera(ATE_OK)];
  assert.deepEqual(esperasVigentes(diario(...base, encerra('T1')), AGORA).map((e) => e.task ?? null), ['T2', null]);
  assert.deepEqual(esperasVigentes(diario(...base, encerra()), AGORA).map((e) => e.task ?? null), ['T1', 'T2']);
  assert.equal(esperasVigentes(diario(...base, encerra('T1', 'dependencia')), AGORA).length, 3, 'outro motivo não encerra');
  // encerrar e redeclarar vale de novo; a última declaração da chave traz o novo prazo
  assert.equal(esperasVigentes(diario(...base, encerra('T1'), espera(ATE_OK, 'T1')), AGORA).length, 3);
  const renova = diario(espera('2026-11-03T01:10:00Z', 'T1'), espera('2026-11-03T03:00:00Z', 'T1'));
  assert.deepEqual(esperasVigentes(renova, AGORA).map((e) => e.ate), ['2026-11-03T03:00:00Z']);
  assert.equal(esperasVigentes(diario(encerra('T1')), AGORA).length, 0, 'encerrada sem declarada: nada');
  // ate igual a agora está vencida; agora ausente ou inválido: nenhuma vigente
  assert.equal(esperasVigentes(diario(espera(AGORA, 'T1')), AGORA).length, 0);
  assert.equal(esperasVigentes(diario(espera(ATE_OK, 'T1')), undefined).length, 0);
  assert.equal(esperasVigentes(diario(espera(ATE_OK, 'T1')), 'ontem').length, 0);
  assert.equal(esperasVigentes(diario(espera(ATE_OK, 'T1')), 12 as never).length, 0);
  for (const agoraTorta of ['2026-11-03', '2026-11-03T01:00:00', 'Tue, 03 Nov 2026 01:00:00 GMT', '2026-11-03 01:00:00Z']) assert.equal(esperasVigentes(diario(espera(ATE_OK, 'T1')), agoraTorta).length, 0, `agora fora do formato: ${agoraTorta}`);
  // torta é ignorada sozinha, a última válida segue; mais de 4 h do ts do evento: sem espera
  const torta = diario(espera(ATE_OK, 'T1'), ['espera.declarada', { motivo: 'recurso', ref: 'x', ate: 'amanhã', renovacao: 0, task: 'T1' }], espera(ATE_OK, 'T2', 'dependencia'));
  assert.deepEqual(esperasVigentes(torta, AGORA).map((e) => e.task), ['T1', 'T2']);
  assert.equal(esperasVigentes(diario(espera('2026-11-03T04:00:01Z', 'T1')), AGORA).length, 0, 'ate além de 4 h do ts');
  assert.equal(esperasVigentes(diario(espera('2026-11-03T04:00:00Z', 'T1')), AGORA).length, 1, '4 h exatas valem');
  // forma inválida (motivo fora da lista, renovação 3, chave extra) é ignorada sozinha; encerrada torta não encerra
  for (const dados of [{ motivo: 'xyz', ref: 'x', ate: ATE_OK, renovacao: 0, task: 'T1' }, { motivo: 'recurso', ref: 'x', ate: ATE_OK, renovacao: 3, task: 'T1' }, { motivo: 'recurso', ref: 'x', ate: ATE_OK, renovacao: 0, task: 'T1', extra: 1 }]) {
    assert.equal(esperasVigentes(diario(['espera.declarada', dados]), AGORA).length, 0, JSON.stringify(dados));
    assert.equal(orfaComRetomadaGasta(diario(ini('T1'), ['espera.declarada', dados], retomada('T1'), ini('T1')), 'T1'), true, `não perdoa: ${JSON.stringify(dados)}`);
  }
  assert.equal(esperasVigentes(diario(espera(ATE_OK, 'T1'), ['espera.encerrada', { motivo: 'recurso', task: 'T1', extra: 1 }]), AGORA).length, 1);
  // argumento que não é lista: nenhuma espera, nenhuma dona, nada só alheia
  assert.deepEqual(esperasVigentes(null as never, AGORA), []);
  assert.equal(donaDaTask(null as never, 'T1'), null);
  assert.equal(soAlheia(P2, null as never, {}), false);
  assert.equal(orfaComRetomadaGasta(null as never, 'T1'), false);
  const fora = [ev(2, '2026-11-03T00:00:01.000Z', 's', ...espera(ATE_OK)), ev(2, '2026-11-03T00:00:00.000Z', 's', ...espera(ATE_OK))];
  assert.equal(esperasVigentes(fora, AGORA).length, 0, 'diário que não ordena: nenhuma');
  // espera sobre task fora de voo não segura revisor, correção nem integrar
  assert.deepEqual(proximaAcao(P1, diario(ini('T1'), con('T1'), espera(ATE_OK, 'T1')), sg({}, { agora: AGORA })), { tipo: 'despachar', itens: [{ task: 'T1', papel: 'revisor' }] });
  assert.deepEqual(proximaAcao(P1, diario(...aprovada('T1'), espera(ATE_OK, 'T1')), sg({}, { agora: AGORA })), { tipo: 'integrar', tasks: ['T1'] });
});
test('espera-da-entrega-nao-para: converte retomar e nao_conseguiu; o resto segue', () => {
  const s = (donos: unknown, extra: Partial<Sinais> = {}) => sg(donos, { agora: AGORA, ...extra });
  const eg = espera(ATE_OK);
  assert.deepEqual(proximaAcao(P1, diario(iniD('T1'), eg), s({ T1: 'morta' })), esperarED, 'retomar vira esperar');
  assert.deepEqual(proximaAcao(P1, diario(...gasta(iniD('T1')), eg), s({ T1: 'morta' })), esperarED, 'nao_conseguiu vira esperar');
  assert.deepEqual(proximaAcao(P1, diario(iniD('T1'), eg), s(undefined)), esperarED, 'sem donos também');
  assert.deepEqual(proximaAcao(P1, diario(iniX('T1'), eg), s({ T1: 'minha' })), cont('T1'), 'continuar segue saindo');
  assert.deepEqual(proximaAcao(P1, diario(iniD('T1'), eg), s({ T1: 'sem_dono' })), { tipo: 'assumir', task: 'T1' }, 'assumir segue saindo');
  assert.deepEqual(proximaAcao(P1, diario(iniD('T1'), eg), s({ T1: 'viva' })), esperarDV);
  assert.deepEqual(proximaAcao(P2, diario(iniD('T1'), eg), s({ T1: 'morta' })), { tipo: 'despachar', itens: [{ task: 'T2', papel: 'implementador' }] }, 'ação livre sai igual');
  assert.deepEqual(proximaAcao(P1, diario(...aprovada('T1'), eg), s({})), { tipo: 'integrar', tasks: ['T1'] });
  assert.deepEqual(proximaAcao(P2, diario(iniD('T1'), eg, ...noTeto('T2')), s({ T1: 'morta' })), esperarED);
  assert.deepEqual(proximaAcao(P2, diario(...gasta(iniD('T1')), eg, ...noTeto('T2')), s({ T1: 'morta' })), tetoDe('T2'), 'teto_rodadas não é convertido');
  // no limite: retomar e nao_conseguiu viram esperar; pousar com task alheia segue saindo (não está na lista de P:365)
  assert.deepEqual(proximaAcao(P1, diario(iniD('T1'), eg), s({ T1: 'morta' }, { percent: 90 })), esperarED);
  assert.deepEqual(proximaAcao(P1, diario(...gasta(iniD('T1')), eg), s({ T1: 'morta' }, { percent: 90 })), esperarED);
  assert.deepEqual(proximaAcao(P1, diario(iniD('T1'), eg), s({ T1: 'viva' }, { percent: 90 })), { tipo: 'pousar' });
  // plano vazio ou tudo fora: como hoje, mesmo com a espera da entrega (4.14)
  assert.deepEqual(proximaAcao(plano(), diario(eg), s({})), { tipo: 'parar', motivo: 'nao_conseguiu' });
  assert.deepEqual(proximaAcao(P1, diario(['task.fora', { task: 'T1', como: 'cortada', motivo: 'x' }], eg), s({})), { tipo: 'parar', motivo: 'nao_conseguiu' });
  // sem agora, a espera não vale: o caso volta ao de hoje
  assert.deepEqual(proximaAcao(P1, diario(iniD('T1'), eg), sg({ T1: 'morta' })), retomar('T1'));
  // com vivos > 0 e só a coberta em voo, a espera vence a genérica; viva coberta segue dono_vivo (S:214)
  assert.deepEqual(proximaAcao(P1, diario(iniD('T1'), espera(ATE_OK, 'T1')), s({ T1: 'minha' }, { vivos: 1 })), esperarED);
  assert.deepEqual(proximaAcao(P1, diario(iniD('T1'), espera(ATE_OK, 'T1')), s({ T1: 'viva' })), esperarDV);
});
test('sem-slot-livre: continuar sai quando a task o admite, retomar não', () => {
  const p = plano(['T1'], ['T2']);
  const semSlot = { tipo: 'esperar', motivo: 'sem slot livre' };
  assert.deepEqual(proximaAcao(p, diario(iniD('T1')), sg({ T1: 'minha_de_antes' }, { slots: 1, vivos: 1 })), cont('T1'));
  assert.deepEqual(proximaAcao(p, diario(iniD('T1')), sg({ T1: 'minha' }, { slots: 1, vivos: 1 })), semSlot);
  assert.deepEqual(proximaAcao(p, diario(iniX('T1')), sg({ T1: 'minha' }, { slots: 1, vivos: 1 })), cont('T1'));
  assert.deepEqual(proximaAcao(p, diario(iniD('T1')), sg({ T1: 'minha' }, { slots: 0 })), semSlot, 'retomar fica para depois, como hoje');
  assert.deepEqual(proximaAcao(p, diario(iniX('T1')), sg({ T1: 'minha' }, { slots: 0 })), cont('T1'));
  assert.deepEqual(proximaAcao(p, diario(iniD('T1')), sg({ T1: 'viva' }, { slots: 0 })), semSlot);
  assert.deepEqual(proximaAcao(p, diario(iniD('T1')), sg(undefined, { slots: 0 })), semSlot);
});
test('vivos-sem-task: só a viva em voo é dono_vivo, só a sem_dono é agentes vivos, a minha executora continua', () => {
  assert.deepEqual(proximaAcao(P1, diario(iniD('T1')), sg({ T1: 'viva' }, { vivos: 2 })), esperarDV);
  assert.deepEqual(proximaAcao(P1, diario(iniD('T1')), sg({ T1: 'sem_dono' }, { vivos: 2 })), agentesVivos);
  assert.deepEqual(proximaAcao(P1, diario(iniX('T1')), sg({ T1: 'minha' }, { vivos: 2 })), cont('T1'));
  assert.deepEqual(proximaAcao(P2, diario(iniD('T1'), iniD('T2')), sg({ T1: 'viva', T2: 'sem_dono' }, { vivos: 1 })), agentesVivos);
  // sem task em voo, com vivos: a genérica de hoje; no limite, a espera de hoje
  assert.deepEqual(proximaAcao(P2, diario(...pronta('T1'), ...aprovada('T2')), sg({}, { vivos: 1, slots: 1 })), { tipo: 'integrar', tasks: ['T2'] });
  assert.deepEqual(proximaAcao(P1, diario(iniD('T1')), sg({ T1: 'viva' }, { vivos: 1, percent: 90 })), { tipo: 'esperar', motivo: 'agentes vivos antes do pouso' });
});
test('parcial-nao-gasta-retomada: a espera válida do voo perdoa 1 retomada, no máximo 1 por voo', () => {
  assert.equal(orfaComRetomadaGasta(diario(ini('T1'), retomada('T1'), ini('T1')), 'T1'), true, 'sem espera gasta, como hoje');
  assert.equal(orfaComRetomadaGasta(diario(ini('T1'), espera(ATE_OK, 'T1'), retomada('T1'), ini('T1')), 'T1'), false, 'a espera da task perdoa');
  assert.equal(orfaComRetomadaGasta(diario(ini('T1'), espera(ATE_OK), retomada('T1'), ini('T1')), 'T1'), false, 'a espera da entrega cobre a task');
  // N esperas não dão N retomadas
  assert.equal(orfaComRetomadaGasta(diario(ini('T1'), espera(ATE_OK, 'T1'), espera(ATE_OK, 'T1', 'dependencia'), retomada('T1'), retomada('T1'), ini('T1')), 'T1'), true, '2 retomadas no voo, 1 perdão');
  assert.equal(orfaComRetomadaGasta(diario(ini('T1'), espera(ATE_OK, 'T1'), espera(ATE_OK, 'T1', 'dependencia'), retomada('T1'), ini('T1')), 'T1'), false, '2 esperas, 1 retomada: perdoada');
  // espera de T1 não perdoa T2; do voo anterior não perdoa o atual; torta e acima de 4 h não perdoam
  assert.equal(orfaComRetomadaGasta(diario(ini('T2'), espera(ATE_OK, 'T1'), retomada('T2'), ini('T2')), 'T2'), true);
  const voo1 = [ini('T1'), espera(ATE_OK, 'T1'), con('T1'), ver('T1', 'REPROVADO', 1, 1)];
  assert.equal(orfaComRetomadaGasta(diario(...voo1, ini('T1', 'correcao'), retomada('T1'), ini('T1', 'correcao')), 'T1'), true, 'a espera é do voo anterior');
  assert.equal(orfaComRetomadaGasta(diario(...voo1, ini('T1', 'correcao'), espera(ATE_OK, 'T1'), retomada('T1'), ini('T1', 'correcao')), 'T1'), false, 'a do voo atual perdoa');
  assert.equal(orfaComRetomadaGasta(diario(ini('T1'), ['espera.declarada', { motivo: 'recurso', ref: 'x', ate: 'amanhã', renovacao: 0, task: 'T1' }], retomada('T1'), ini('T1')), 'T1'), true);
  assert.equal(orfaComRetomadaGasta(diario(ini('T1'), espera('2026-11-03T05:00:00Z', 'T1'), retomada('T1'), ini('T1')), 'T1'), true);
  // não depende de `agora`: perdoa também com a espera já vencida (o limite é declarado no cabeçalho)
  assert.equal(orfaComRetomadaGasta(diario(ini('T1'), espera('2026-11-03T00:30:00Z', 'T1'), retomada('T1'), ini('T1')), 'T1'), false);
  // o perdão do despacho.negado segue valendo junto
  assert.equal(orfaComRetomadaGasta(diario(ini('T1'), ['despacho.negado', { task: 'T1' }], retomada('T1'), ini('T1')), 'T1'), false);
  // pela proximaAcao: perdoada, a task volta a ser retomável
  assert.deepEqual(proximaAcao(P1, diario(ini('T1'), espera(ATE_OK, 'T1'), retomada('T1'), ini('T1')), sg({ T1: 'morta' })), retomar('T1'));
});
test('soAlheia: há viva de outra e nenhuma minha em voo; sem sinal ou sem nada em voo, falso', () => {
  const d = diario(iniD('T1'), iniD('T2'));
  assert.equal(soAlheia(P2, d, { T1: 'viva', T2: 'viva' }), true);
  assert.equal(soAlheia(P2, d, { T1: 'viva', T2: 'sem_dono' }), true);
  assert.equal(soAlheia(P2, d, { T1: 'viva', T2: 'minha' }), false);
  assert.equal(soAlheia(P2, d, { T1: 'viva', T2: 'minha_de_antes' }), false);
  assert.equal(soAlheia(P2, d, { T1: 'sem_dono', T2: 'morta' }), false, 'sem viva');
  assert.equal(soAlheia(P2, d, { T1: 'viva', T2: 'morta' }), true, 'literal (4.11): o efeito é do Stop');
  assert.equal(soAlheia(P2, d, undefined), false);
  assert.equal(soAlheia(P2, diario(...aprovada('T1')), { T1: 'viva' }), false, 'nada em voo');
  assert.equal(soAlheia(P2, d, {}), true, 'sinal presente sem a chave: viva');
  assert.equal(soAlheia(P2, d, null as never), true);
  assert.equal(soAlheia(P2, [d[0], d[0]], { T1: 'viva' }), false, 'diário que não ordena');
});
test('dona-gm27-no-dist: o que Stop e mod importam traz as regras novas, pelo mesmo núcleo', async () => {
  const dist = await import('../dist/loop.js');
  for (const nome of ['donaDaTask', 'esperasVigentes', 'presaPorOutra', 'situacaoDaDona', 'soAlheia']) assert.equal(typeof dist[nome], 'function', nome);
  assert.deepEqual(dist.proximaAcao(P1, diario(iniD('T1')), sg({ T1: 'viva' })), esperarDV);
  assert.deepEqual(dist.proximaAcao(P1, diario(iniX('T1')), sg({ T1: 'minha' })), cont('T1'));
});

// ─────────────────────────────────────────────────────────────── GM-27 T7 r1: o que o review da rodada 1 achou sem teste
const MORTA_COBERTA = (agora: string, no: Partial<Sinais>) => proximaAcao(P1, diario(iniD('T1'), espera(ATE_OK, 'T1')), sg({ T1: 'morta' }, { ...no, agora }));
test('espera-de-sessao-que-morreu-vale-ate-vencer: T1 morta e coberta espera antes do ate e retoma no vencimento, fora e dentro do limite', () => {
  for (const no of [{}, { percent: 90 }]) {
    const r = JSON.stringify(no);
    assert.deepEqual(MORTA_COBERTA(AGORA, no), esperarED, `antes do ate ${r}`);
    assert.deepEqual(MORTA_COBERTA('2026-11-03T01:59:59Z', no), esperarED, `um segundo antes ${r}`);
    assert.deepEqual(MORTA_COBERTA(ATE_OK, no), retomar('T1'), `no instante do ate, vencida ${r}`);
    assert.deepEqual(MORTA_COBERTA('2026-11-03T03:00:00Z', no), retomar('T1'), `depois do ate ${r}`);
  }
  // a minha coberta também espera
  assert.deepEqual(proximaAcao(P1, diario(iniD('T1'), espera(ATE_OK, 'T1')), sg({ T1: 'minha' }, { agora: AGORA })), esperarED);
});
test('grupo-1-retomar-e-continuar-na-ordem-do-plano: a primeira que admite, nos dois sentidos, fora e dentro do limite', () => {
  for (const no of [{}, { percent: 90 }]) {
    const r = JSON.stringify(no);
    assert.deepEqual(proximaAcao(P2, diario(iniD('T1'), iniX('T2')), sg({ T1: 'minha', T2: 'minha' }, no)), retomar('T1'), `retomar T1 antes de continuar T2 ${r}`);
    assert.deepEqual(proximaAcao(P2, diario(iniX('T1'), iniD('T2')), sg({ T1: 'minha', T2: 'minha' }, no)), cont('T1'), `continuar T1 antes de retomar T2 ${r}`);
  }
});
test('coberta-por-espera-segura-assumir-e-continuar: sem_dono e executora minha cobertas esperam, e a espera da outra task não as cobre', () => {
  const ag = { agora: AGORA };
  assert.deepEqual(proximaAcao(P1, diario(iniD('T1'), espera(ATE_OK, 'T1')), sg({ T1: 'sem_dono' }, ag)), esperarED, 'sem_dono coberta não assume');
  assert.deepEqual(proximaAcao(P1, diario(iniD('T1')), sg({ T1: 'sem_dono' }, ag)), { tipo: 'assumir', task: 'T1' }, 'sem a espera, assume');
  assert.deepEqual(proximaAcao(P1, diario(iniX('T1'), espera(ATE_OK, 'T1')), sg({ T1: 'minha' }, ag)), esperarED, 'executora minha coberta não continua');
  assert.deepEqual(proximaAcao(P1, diario(iniX('T1')), sg({ T1: 'minha' }, ag)), cont('T1'), 'sem a espera, continua');
  // coberta e vencida volta a andar
  assert.deepEqual(proximaAcao(P1, diario(iniD('T1'), espera(ATE_OK, 'T1')), sg({ T1: 'sem_dono' }, { agora: ATE_OK })), { tipo: 'assumir', task: 'T1' });
  assert.deepEqual(proximaAcao(P1, diario(iniX('T1'), espera(ATE_OK, 'T1')), sg({ T1: 'minha' }, { agora: ATE_OK })), cont('T1'));
});
test('limite-com-sem_dono-coberta-pousa: so a minha, a minha de antes e a morta cobertas seguram o pouso; a sem_dono coberta nao', () => {
  const no = { percent: 90, agora: AGORA };
  assert.deepEqual(proximaAcao(P1, diario(iniD('T1'), espera(ATE_OK, 'T1')), sg({ T1: 'sem_dono' }, no)), { tipo: 'pousar' });
  assert.deepEqual(proximaAcao(P2, diario(iniD('T1'), iniD('T2'), espera(ATE_OK, 'T1')), sg({ T1: 'sem_dono', T2: 'viva' }, no)), { tipo: 'pousar' }, 'viva + sem_dono coberta');
  assert.deepEqual(proximaAcao(P1, diario(iniX('T1'), espera(ATE_OK, 'T1')), sg({ T1: 'sem_dono' }, no)), { tipo: 'pousar' }, 'sem_dono com executor orquestrador coberta');
  for (const sit of ['minha', 'minha_de_antes', 'morta'] as const) assert.deepEqual(proximaAcao(P1, diario(iniD('T1'), espera(ATE_OK, 'T1')), sg({ T1: sit }, no)), esperarED, `${sit} coberta segura o pouso`);
  // a sem_dono coberta, com a minha órfã ao lado, não impede a minha de andar
  assert.deepEqual(proximaAcao(P2, diario(iniD('T1'), iniD('T2'), espera(ATE_OK, 'T1')), sg({ T1: 'sem_dono', T2: 'morta' }, no)), retomar('T2'));
});
test('agora-sem-donos-nao-esconde-a-orfa: a primeira coberta, a segunda em voo e orfa anda; sem espera so a primeira entra', () => {
  const sem = (s: Partial<Sinais> & { agora?: string }) => sg(undefined, s);
  assert.deepEqual(proximaAcao(P2, diario(ini('T1'), ini('T2'), espera(ATE_OK, 'T1')), sem({ agora: AGORA })), retomar('T2'), 'T1 coberta, T2 órfã');
  assert.deepEqual(proximaAcao(P2, diario(ini('T1'), ini('T2'), espera(ATE_OK, 'T1')), sem({ agora: AGORA, percent: 90 })), retomar('T2'), 'no limite');
  assert.deepEqual(proximaAcao(P2, diario(ini('T1'), ini('T2'), espera(ATE_OK, 'T1')), sem({ agora: ATE_OK })), retomar('T1'), 'vencida: volta à primeira');
  assert.deepEqual(proximaAcao(P2, diario(ini('T1'), ini('T2'), espera(ATE_OK, 'T2')), sem({ agora: AGORA })), retomar('T1'), 'a coberta é a segunda: a primeira anda');
  assert.deepEqual(proximaAcao(P2, diario(ini('T1'), ini('T2')), sem({})), retomar('T1'), 'sem espera nem donos: como hoje, só a primeira');
  assert.deepEqual(proximaAcao(P2, diario(ini('T1'), ini('T2'), espera(ATE_OK, 'T1')), sem({ agora: AGORA, vivos: 1 })), agentesVivos);
});
test('espera-com-ate-antes-do-ts-nao-perdoa: ate menor ou igual ao ts do evento nunca foi vigente e nao perdoa a retomada', () => {
  // o diário põe o evento da posição i em 00:00:0i; a espera é o 2º evento (00:00:01)
  const com = (ate: string) => diario(iniD('T1'), espera(ate, 'T1'), retomada('T1'), iniD('T1'));
  assert.equal(orfaComRetomadaGasta(com('2026-11-03T00:00:00Z'), 'T1'), true, 'ate anterior ao ts');
  assert.equal(orfaComRetomadaGasta(com('2026-11-03T00:00:01Z'), 'T1'), true, 'ate igual ao ts');
  assert.equal(orfaComRetomadaGasta(com('2026-11-03T00:00:02Z'), 'T1'), false, 'ate logo depois do ts perdoa');
  assert.equal(orfaComRetomadaGasta(com(ATE_OK), 'T1'), false);
  // e nunca foi vigente: nem com `agora` antes do `ate`
  assert.equal(esperasVigentes(diario(iniD('T1'), espera('2026-11-03T00:00:00Z', 'T1')), '2026-11-02T22:00:00Z').length, 0);
  assert.equal(esperasVigentes(diario(iniD('T1'), espera('2026-11-03T00:00:02Z', 'T1')), '2026-11-02T22:00:00Z').length, 1);
});
test('dona-exige-sessao-no-dono: dono sem sessao, com sessao de outro tipo ou nulo nao e dona', () => {
  const t = (dono: unknown) => [ev(1, '2026-11-03T00:00:01.000Z', 'sA', 'task.iniciada', { task: 'T1', papel: 'implementador', dono })];
  assert.equal(donaDaTask(t({}), 'T1'), null);
  assert.equal(donaDaTask(t({ pid: 1 }), 'T1'), null);
  assert.equal(donaDaTask(t({ sessao: 7 }), 'T1'), null);
  assert.equal(donaDaTask(t(null), 'T1'), null);
  assert.equal(donaDaTask(t('S1'), 'T1'), null);
  assert.equal(donaDaTask(t({ ...DONA }), 'T1')?.sessao, 'S1');
});

// ===================================================================================================================
// GM-32 T41 (REQ-POU-1, backlog 394): `Sinais.vivosPouso` é lido SÓ nas duas esperas do bloco de pouso (loop.ts, `pouso_pendente` e `agentes vivos antes do pouso`).
// `capacidade`, `passoDe` e o `esperar 'agentes vivos'` do (9) seguem com `vivos`: a task em voo com `waiting` entregue nunca vira `retomar` (D6: dois implementadores na mesma worktree).
// Mutações T41d (mod), T41e, T41h, T41j: test/mutacoes/gm32-t41.json.
// ===================================================================================================================
{
  const P2T = plano(['a'], ['b']);
  const fronteiraGM32 = diario(...pronta('a')); // veredito de `a` e `a` integrada; `b` ainda por fazer: há o que pousar
  const pendente = { pousoPendente: true } as unknown as Partial<Sinais>;
  const antes = { tipo: 'esperar', motivo: 'agentes vivos antes do pouso' };

  test('primeiro-pouso-da-fronteira-com-waiting-entregue-pousa: `vivosPouso` 0 com `vivos` 1 pousa; sem o campo, ou com 1, espera como hoje (:607)', () => {
    const s = (o: Partial<Sinais>) => sinais({ percent: 90, ...o });
    assert.deepEqual(proximaAcao(P2T, fronteiraGM32, s({ vivos: 1, vivosPouso: 0 })), { tipo: 'pousar' });
    assert.deepEqual(proximaAcao(P2T, fronteiraGM32, s({ vivos: 1 })), antes, 'sem o campo vale `vivos`: o Stop e o `proxima` não mudam');
    assert.deepEqual(proximaAcao(P2T, fronteiraGM32, s({ vivos: 1, vivosPouso: 1 })), antes);
    assert.deepEqual(proximaAcao(P2T, fronteiraGM32, s({ vivos: 0, vivosPouso: 1 })), antes, 'o campo manda quando vem');
    assert.deepEqual(proximaAcao(P2T, fronteiraGM32, s({ vivos: 2, vivosPouso: 0, podePousar: false })), { tipo: 'parar', motivo: 'sem_pouso' }, 'o pouso segue sujeito a `podePousar`');
  });
  test('pouso-pendente-com-waiting-entregue-nao-espera: a espera `pouso_pendente` (:606) também lê `vivosPouso`', () => {
    const s = (o: Partial<Sinais>) => sinais({ percent: 90, ...pendente, ...o });
    assert.deepEqual(proximaAcao(P2T, fronteiraGM32, s({ vivos: 1 })), { tipo: 'esperar', motivo: 'pouso_pendente' });
    assert.deepEqual(proximaAcao(P2T, fronteiraGM32, s({ vivos: 1, vivosPouso: 1 })), { tipo: 'esperar', motivo: 'pouso_pendente' });
    assert.deepEqual(proximaAcao(P2T, fronteiraGM32, s({ vivos: 1, vivosPouso: 0 })), { tipo: 'pousar' });
  });
  test('pouso-com-dono-aberto-e-waiting-entregue: com a mensagem do dono aberta o núcleo devolve `aprender` (o mod pousa com ela, herdada), não a espera por agente', () => {
    const comDono = diario(...pronta('a'), mensagemDono());
    const s = (o: Partial<Sinais>) => sinais({ percent: 90, ...o });
    assert.equal(proximaAcaoNucleo(P2T, comDono, s({ vivos: 1, vivosPouso: 0 })).tipo, 'aprender');
    assert.equal(proximaAcaoNucleo(P2T, comDono, s({ vivos: 0 })).tipo, 'aprender', 'o controle: com 0 vivos');
    assert.deepEqual(proximaAcaoNucleo(P2T, comDono, s({ vivos: 1 })), antes, 'sem o campo espera');
  });
  test('em-voo-com-waiting-entregue-segue-agentes-vivos: capacidade, passoDe e o (9) seguem com `vivos`; nunca `retomar` nem despacho', () => {
    const emVoo = diario(ini('a'));
    // (9) e passoDe: abaixo do limite a task em voo espera o agente (`vivos`), não `retomar`
    assert.deepEqual(proximaAcao(P2T, diario(ini('a'), ini('b')), sinais({ percent: 10, vivos: 1, vivosPouso: 0 })), { tipo: 'esperar', motivo: 'agentes vivos' });
    assert.deepEqual(proximaAcao(plano(['a']), emVoo, sinais({ percent: 10, vivos: 1, vivosPouso: 0 })), { tipo: 'esperar', motivo: 'agentes vivos' });
    assert.deepEqual(proximaAcao(plano(['a']), emVoo, sinais({ percent: 10, vivos: 0 })), { tipo: 'retomar', task: 'a' }, 'o controle: sem agente a task em voo é retomada');
    // acima do limite o pouso passa por cima da espera, mas a task em voo nunca é reaberta (`passoDe` segue `agentes_vivos`)
    assert.deepEqual(proximaAcao(plano(['a']), emVoo, sinais({ percent: 90, vivos: 1, vivosPouso: 0 })), { tipo: 'pousar' });
    // (9) sem task em voo: a task no teto de rodadas só para depois de esperar os agentes vivos (`vivos`, não `vivosPouso`)
    assert.deepEqual(proximaAcao(plano(['a']), diario(...noTeto('a')), sinais({ percent: 10, vivos: 1, vivosPouso: 0 })), { tipo: 'esperar', motivo: 'agentes vivos' });
    assert.equal(proximaAcao(plano(['a']), diario(...noTeto('a')), sinais({ percent: 10, vivos: 0, vivosPouso: 0 })).tipo, 'parar', 'o controle: sem agente a task no teto para');
    // capacidade: o slot do agente `waiting` segue ocupado
    assert.deepEqual(proximaAcao(P2T, diario(ini('a')), sinais({ slots: 1, percent: 10, vivos: 1, vivosPouso: 0 })), { tipo: 'esperar', motivo: 'sem slot livre' });
    assert.deepEqual(proximaAcao(P2T, diario(ini('a')), sinais({ slots: 2, percent: 10, vivos: 1, vivosPouso: 0 })), { tipo: 'despachar', itens: [{ task: 'b', papel: 'implementador' }] });
  });
}

// ---- GM-34 T1 (REQ-TET-2, #132 item 3): a retomada vale 1 vez por trecho sem progresso; progresso da task devolve a vez ----
const RETOMAR_A = { tipo: 'retomar', task: 'a' };
const PARAR_A = { tipo: 'parar', motivo: 'nao_conseguiu', task: 'a' };
const sobreA = (...evs: Par[]) => proximaAcao(plano(['a']), diario(...evs), sinais());
test('retomada-volta-depois-de-concluida: retomada gasta, task.concluida sem motivo, nova morte sem agente ⇒ retomar (e a função diz que não está gasta)', () => {
  const evs = [ini('a'), retomada('a'), ini('a'), con('a'), ini('a', 'revisor')] as Par[];
  assert.equal(orfaComRetomadaGasta(diario(...evs), 'a'), false);
  assert.deepEqual(sobreA(...evs), RETOMAR_A);
});
test('retomada-volta-depois-de-veredito: retomada gasta, review.veredito da task, nova morte sem agente ⇒ retomar', () => {
  const evs = [ini('a'), con('a'), ini('a', 'revisor'), retomada('a'), ini('a', 'revisor'), ver('a', 'REPROVADO', 1, 1), ini('a', 'correcao')] as Par[];
  assert.equal(orfaComRetomadaGasta(diario(...evs), 'a'), false);
  assert.deepEqual(sobreA(...evs), RETOMAR_A);
});
test('retomada-iniciada-nao-devolve: só task.iniciada entre as 2 mortes ⇒ segue parar nao_conseguiu (sem laço)', () => {
  const evs = [ini('a'), con('a'), ini('a', 'revisor'), retomada('a'), ini('a', 'revisor')] as Par[];
  assert.equal(orfaComRetomadaGasta(diario(...evs), 'a'), true);
  assert.deepEqual(sobreA(...evs), PARAR_A);
  assert.deepEqual(sobreA(ini('a'), retomada('a'), ini('a')), PARAR_A);
});
test('retomada-reentrega-nao-devolve: só concluir --motivo (task.concluida com motivo) entre as 2 mortes ⇒ segue parar nao_conseguiu (sem laço)', () => {
  const evs = [ini('a'), con('a'), ini('a', 'revisor'), retomada('a'), ree('a', 'gate'), ini('a', 'revisor')] as Par[];
  assert.equal(orfaComRetomadaGasta(diario(...evs), 'a'), true);
  assert.deepEqual(sobreA(...evs), PARAR_A);
  for (const m of MOTIVOS_R) assert.equal(orfaComRetomadaGasta(diario(ini('a'), con('a'), ini('a', 'revisor'), retomada('a'), ree('a', m), ini('a', 'revisor')), 'a'), true, m);
});
// GM-35 T7 (REQ-TET-2, MINOR do review final da GM-34): a reentrega por `gate` devolve a vez só com sha novo, isto é, diferente do que o ÚLTIMO `iniciar revisor` da task recebeu
const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);
const SHA_C = 'c'.repeat(40);
const iniR = (task: string, sha?: unknown): Par => ['task.iniciada', { task, papel: 'revisor', ...(sha === undefined ? {} : { sha }) }];
const reeSha = (task: string, motivo: unknown, sha?: unknown): Par => ['task.concluida', { task, motivo, ...(sha === undefined ? {} : { sha }) }];
const gastaA = (...evs: Par[]) => orfaComRetomadaGasta(diario(...evs), 'a');
test('retomada-reentrega-com-sha-novo-devolve: revisor com sha A, retomada, concluir --motivo gate com sha B, revisor com B que morre ⇒ retomar; morrendo de novo sem commit novo ⇒ parar nao_conseguiu', () => {
  const saida = [ini('a'), con('a'), iniR('a', SHA_A), retomada('a'), reeSha('a', 'gate', SHA_B), iniR('a', SHA_B)] as Par[];
  assert.equal(orfaComRetomadaGasta(diario(...saida), 'a'), false);
  assert.deepEqual(sobreA(...saida), RETOMAR_A);
  // sem laço: a vez devolvida vale 1 vez; o revisor com B morre de novo sem commit novo (a 2ª retomada gasta) ⇒ para
  const denovo = [...saida, retomada('a'), iniR('a', SHA_B)] as Par[];
  assert.equal(orfaComRetomadaGasta(diario(...denovo), 'a'), true);
  assert.deepEqual(sobreA(...denovo), PARAR_A);
  // o commit novo é o que devolve, a cada volta: com sha C depois, a vez volta outra vez
  const outra = [...denovo, retomada('a'), reeSha('a', 'gate', SHA_C), iniR('a', SHA_C)] as Par[];
  assert.equal(orfaComRetomadaGasta(diario(...outra), 'a'), false);
  assert.deepEqual(sobreA(...outra), RETOMAR_A);
  // o sha novo conta contra o ÚLTIMO iniciar do revisor, não o primeiro: A foi o 1º, B o último, e a reentrega com A é commit que ele não viu
  const ultimo = [ini('a'), con('a'), iniR('a', SHA_A), retomada('a'), iniR('a', SHA_B), retomada('a'), reeSha('a', 'gate', SHA_A), iniR('a', SHA_B)] as Par[];
  assert.equal(orfaComRetomadaGasta(diario(...ultimo), 'a'), false, 'diferente do último (B), igual ao primeiro (A): devolve');
  // só o iniciar do REVISOR vale: um iniciar de outro papel com sha no meio não troca a referência
  const papel = [ini('a'), con('a'), iniR('a', SHA_A), ver('a', 'REPROVADO', 1, 1), ['task.iniciada', { task: 'a', papel: 'correcao', sha: SHA_B }] as Par, con('a'), retomada('a'), reeSha('a', 'gate', SHA_B), iniR('a', SHA_B)] as Par[];
  assert.equal(orfaComRetomadaGasta(diario(...papel), 'a'), false, 'o sha do iniciar da correção não é o do revisor');
  // só o iniciar DA TASK vale: o revisor de b com sha B não é a referência de a
  const outraTask = [ini('a'), con('a'), iniR('a', SHA_A), ini('b'), con('b'), iniR('b', SHA_B), retomada('a'), reeSha('a', 'gate', SHA_B), iniR('a', SHA_B)] as Par[];
  assert.equal(orfaComRetomadaGasta(diario(...outraTask), 'a'), false, 'o iniciar de b não conta para a');
  // a reentrega de b não devolve a vez de a
  assert.equal(gastaA(ini('a'), con('a'), iniR('a', SHA_A), retomada('a'), reeSha('b', 'gate', SHA_B), iniR('a', SHA_A)), true, 'a reentrega de b');
  // ordem do tempo: o sha do revisor que ainda não existia na reentrega não vale de referência
  assert.equal(gastaA(ini('a'), con('a'), retomada('a'), reeSha('a', 'gate', SHA_B), iniR('a', SHA_A)), true, 'revisor depois da reentrega');
});
test('retomada-reentrega-mesmo-sha-nao-devolve: concluir --motivo gate com o sha A, ou com um dos dois sem sha ⇒ parar nao_conseguiu', () => {
  const com = (reentrega: Par, revisor: Par) => [ini('a'), con('a'), revisor, retomada('a'), reentrega, iniR('a', SHA_A)] as Par[];
  const mesmo = com(reeSha('a', 'gate', SHA_A), iniR('a', SHA_A));
  assert.equal(orfaComRetomadaGasta(diario(...mesmo), 'a'), true, 'mesmo sha');
  assert.deepEqual(sobreA(...mesmo), PARAR_A);
  const semShaNaReentrega = com(reeSha('a', 'gate'), iniR('a', SHA_A));
  assert.equal(orfaComRetomadaGasta(diario(...semShaNaReentrega), 'a'), true, 'reentrega sem sha');
  assert.deepEqual(sobreA(...semShaNaReentrega), PARAR_A);
  const semShaNoRevisor = com(reeSha('a', 'gate', SHA_B), iniR('a'));
  assert.equal(orfaComRetomadaGasta(diario(...semShaNoRevisor), 'a'), true, 'revisor sem sha');
  assert.deepEqual(sobreA(...semShaNoRevisor), PARAR_A);
  // o último iniciar do revisor sem sha vence o anterior com sha: não há o que comparar
  const ultimoSemSha = [ini('a'), con('a'), iniR('a', SHA_A), retomada('a'), iniR('a'), retomada('a'), reeSha('a', 'gate', SHA_B), iniR('a', SHA_B)] as Par[];
  assert.equal(orfaComRetomadaGasta(diario(...ultimoSemSha), 'a'), true, 'último iniciar do revisor sem sha');
  // o sha dos dois é texto: número, nulo ou lista não são sha
  for (const torto of [7, null, ['x'], { sha: 'x' }, true]) {
    assert.equal(orfaComRetomadaGasta(diario(...com(reeSha('a', 'gate', torto), iniR('a', SHA_A))), 'a'), true, `reentrega com sha ${JSON.stringify(torto)}`);
    assert.equal(orfaComRetomadaGasta(diario(...com(reeSha('a', 'gate', SHA_B), iniR('a', torto))), 'a'), true, `revisor com sha ${JSON.stringify(torto)}`);
  }
  // sem reentrega nenhuma (e sem progresso) a retomada segue gasta
  assert.equal(gastaA(ini('a'), con('a'), iniR('a', SHA_A), retomada('a'), iniR('a', SHA_B)), true, 'sem reentrega');
});
test('retomada-reentrega-outro-motivo: motivos sombra e dono com sha novo não devolvem', () => {
  for (const m of ['sombra', 'dono']) {
    const evs = [ini('a'), con('a'), iniR('a', SHA_A), retomada('a'), reeSha('a', m, SHA_B), iniR('a', SHA_B)] as Par[];
    assert.equal(orfaComRetomadaGasta(diario(...evs), 'a'), true, m);
    assert.deepEqual(sobreA(...evs), PARAR_A, m);
  }
  assert.equal(gastaA(ini('a'), con('a'), iniR('a', SHA_A), retomada('a'), reeSha('a', 'gate', SHA_B), iniR('a', SHA_B)), false, 'controle: gate com o mesmo sha novo devolve');
});
test('retomada-duas-mortes-no-mesmo-trecho: concluida, revisor morre, retomada, revisor morre ⇒ parar nao_conseguiu', () => {
  assert.deepEqual(sobreA(ini('a'), con('a'), ini('a', 'revisor'), retomada('a'), ini('a', 'revisor')), PARAR_A);
  // e com progresso antes da 1ª morte do trecho: a vez devolvida vale uma vez só
  assert.deepEqual(sobreA(ini('a'), retomada('a'), ini('a'), con('a'), ini('a', 'revisor'), retomada('a'), ini('a', 'revisor')), PARAR_A);
});
test('retomada-progresso-de-outra-task-nao-devolve: concluida e veredito de b não devolvem a vez de a', () => {
  const evs = [ini('a'), retomada('a'), ini('a'), ...aprovada('b')] as Par[];
  assert.equal(orfaComRetomadaGasta(diario(...evs), 'a'), true);
  assert.equal(orfaComRetomadaGasta(diario(ini('a'), retomada('a'), ini('a'), ini('b'), con('b')), 'a'), true);
});
test('retomada-dono-e-bloqueada-nao-devolvem: com a retomada já gasta, o /liberar do dono e o bloqueio não devolvem a vez (só progresso devolve)', () => {
  const gasta = (...evs: Par[]) => orfaComRetomadaGasta(diario(...evs), 'a');
  assert.equal(gasta(ini('a'), retomada('a'), ini('a'), dono('a'), ini('a')), true, 'dono');
  assert.deepEqual(sobreA(ini('a'), retomada('a'), ini('a'), dono('a'), ini('a')), PARAR_A, 'dono: segue parar nao_conseguiu');
  assert.equal(gasta(ini('a'), retomada('a'), ini('a'), blq('a'), ini('a')), true, 'bloqueada');
});
test('retomada-sessoes-fora-de-ordem: retomada e concluida em sessões diferentes, com a lista fora de ordem, valem pela ordem do tempo, nos 2 sentidos', () => {
  const E = (seq: number, seg: number, sessao: string, [tipo, dados]: [TipoEvento, Record<string, unknown>]) =>
    ev(seq, new Date(Date.UTC(2026, 10, 3, 0, 0, seg)).toISOString(), sessao, tipo, dados);
  // devolve: retomada (x) vem ANTES da concluída (y) no tempo; na lista a de y vem primeiro
  const devolve = [E(1, 3, 'y', con('a')), E(2, 4, 'y', ini('a', 'revisor')), E(1, 0, 'x', ini('a')), E(2, 1, 'x', retomada('a')), E(3, 2, 'x', ini('a'))];
  assert.equal(orfaComRetomadaGasta(devolve, 'a'), false, 'retomada, depois concluída');
  // gasta: concluída (x) vem ANTES da retomada (y) no tempo; na lista a de y vem primeiro
  const gasta = [E(1, 2, 'y', ini('a', 'revisor')), E(2, 3, 'y', retomada('a')), E(3, 4, 'y', ini('a', 'revisor')), E(1, 0, 'x', ini('a')), E(2, 1, 'x', con('a'))];
  assert.equal(orfaComRetomadaGasta(gasta, 'a'), true, 'concluída, depois retomada');
});
test('retomada-perdoes-iguais: despacho.negado, espera.declarada, bloqueio, dono e Sombra não gastam, como hoje', () => {
  const gasta = (...evs: Par[]) => orfaComRetomadaGasta(diario(...evs), 'a');
  assert.equal(gasta(ini('a'), negado('a'), retomada('a'), ini('a')), false, 'negado');
  assert.equal(gasta(ini('a'), espera(ATE_OK, 'a'), retomada('a'), ini('a')), false, 'espera');
  assert.equal(gasta(ini('a'), blq('a'), ini('a')), false, 'bloqueio');
  assert.equal(gasta(ini('a'), dono('a'), ini('a')), false, 'dono');
  assert.equal(gasta(ini('a'), sombraLib('a'), ini('a')), false, 'sombra');
  assert.equal(gasta(ini('a'), retomada('a'), ini('a')), true, 'controle: a retomada gasta');
});
