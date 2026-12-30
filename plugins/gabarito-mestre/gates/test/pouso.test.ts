/** Testes do núcleo do pouso (REQ-POU-1, GM-10 T9): pré-condições do mod, X, vivos, fronteira consumida, revisor, medição e a ponte. Mutações: task-9-mut.json, task-9-r3-mut.json. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { montarRepo } from './fumaca-loop/caminhada.mjs';
import {
  analisarFronteira, CABECALHO, codigoPonte, marcaDeProgresso, dadosMedicao, ehMensagemDoDono, ehRevisor, INSTANTANEO_MAX, jaParou, lerX, negaDespacho, portaDoPouso, PREFIXO_RELOGIO, PROMPT_RECUPERACAO, PROMPT_RETOMADA,
  citarTeto, linhaDoTeto, tasksDoNegado, tasksEmVoo, textoPendencia, textoPendenciaNaoVerificada, textoRetomada, tokensDe, vivosDe, vivosParaPouso, lembrarRunning,
} from '../src/pouso.ts';
import { contextoDaDecisao, pousoDaFronteira, situacaoDaBaseAlta, VOLTA_DO_CLEAR_PP } from '../src/pouso.ts';
import { comLimite, lerLeitura, limpezaConfirmada, noTeto, pousoPendente, sessoesDeRetomada, tentativasDoPouso, ultimoPousoEhDoCli, X_NUNCA, type Leitura, type Medicao } from '../src/pouso-pendente.ts';
import { CONTEXTO_PADRAO } from '../src/limite-contexto.ts';
import { TIPOS_EVENTO } from '../src/formas.ts';
import { TIPOS_DE_TASK } from '../src/loop.ts';
import type { Evento, TipoEvento } from '../src/tipos.ts';

const aqui = dirname(fileURLToPath(import.meta.url));
const GATES = join(aqui, '..');
const PLUGIN = join(GATES, '..');

const base = { orquestrador: true, percent: 60 as number | null, x: 50, pousando: false, desistiu: false, interativo: true };
const dec = (o: Partial<typeof base> = {}) => portaDoPouso({ ...base, ...o });
const linha = (estado: string, despacho: string, acao: string) => ({ estado, despacho, acao });

// ---- portaDoPouso: pré-condições A a E da Sombra T9b, uma linha por teste, primeira que casa ----
test('porta-A-B-ociosa-subagent: orquestrador falso nunca decide, nem com tudo a favor', () => {
  assert.deepEqual(dec({ orquestrador: false }), linha('OCIOSO', 'permitir', 'nada'));
  assert.deepEqual(dec({ orquestrador: false, percent: null, pousando: true }), linha('OCIOSO', 'permitir', 'nada'));
});
test('porta-B-ociosa-percent-nulo: percent nulo, NaN, infinito ou ausente permite e nada faz, antes de qualquer outra linha', () => {
  for (const percent of [null, Number.NaN, Number.POSITIVE_INFINITY, undefined as unknown as number]) {
    assert.deepEqual(dec({ percent, pousando: true, desistiu: true }), linha('OCIOSO', 'permitir', 'nada'));
  }
});
test('porta-B-ociosa-abaixo-x: percent menor que X permite', () => {
  assert.deepEqual(dec({ percent: 49.9 }), linha('OCIOSO', 'permitir', 'nada'));
  assert.deepEqual(dec({ percent: 0, pousando: true }), linha('OCIOSO', 'permitir', 'nada'));
});
test('porta-C-pousando: store com estado nega e nada faz', () => {
  assert.deepEqual(dec({ pousando: true }), linha('POUSANDO', 'negar', 'nada'));
  assert.deepEqual(dec({ pousando: true, desistiu: true, interativo: false }), linha('POUSANDO', 'negar', 'nada'));
});
test('porta-D-sem-pouso-desistiu: pouso que falhou nega sem parar de novo', () => {
  assert.deepEqual(dec({ desistiu: true }), linha('SEM_POUSO', 'negar', 'nada'));
  assert.deepEqual(dec({ desistiu: true, interativo: false }), linha('SEM_POUSO', 'negar', 'nada'));
});
test('porta-E-sem-pouso-nao-interativo: -p nega e manda parar', () => {
  assert.deepEqual(dec({ interativo: false }), linha('SEM_POUSO', 'negar', 'parar_nao_interativo'));
});
test('porta-X-igual-passa-a-palavra-ao-nucleo: percent igual a X e tudo livre', () => {
  assert.deepEqual(dec({ percent: 50 }), linha('NUCLEO', 'nucleo', 'nucleo'));
  assert.deepEqual(dec({ percent: 1, x: 1 }), linha('NUCLEO', 'nucleo', 'nucleo'));
  assert.deepEqual(dec({ percent: 100 }), linha('NUCLEO', 'nucleo', 'nucleo'));
});
test('porta-nao-decide-nada-do-loop: nenhuma combinação tem outra ação além de nada, parar_nao_interativo e nucleo', () => {
  const vals: Partial<typeof base>[] = [{ orquestrador: false }, { percent: null }, { percent: 10 }, { pousando: true }, { desistiu: true }, { interativo: false }, {}];
  for (const v of vals) assert.ok(['nada', 'parar_nao_interativo', 'nucleo'].includes(dec(v).acao));
});

// ---- Agent: nega ⇔ a (5) dispararia (E8) ----
test('nega-despacho-so-se-5-dispara: integrar e concluir passam; todo o resto nega; consumida passa sempre', () => {
  const acoes = [
    { tipo: 'despachar', itens: [{ task: 'a', papel: 'revisor' }] }, { tipo: 'esperar', motivo: 'x' }, { tipo: 'pousar' },
    { tipo: 'parar', motivo: 'sem_pouso' }, { tipo: 'parar', motivo: 'teto_rodadas', task: 'a' }, { tipo: 'parar', motivo: 'nao_conseguiu', task: 'a' },
  ] as const;
  for (const a of acoes) {
    assert.equal(negaDespacho(a, false), true, a.tipo);
    assert.equal(negaDespacho(a, true), false, `${a.tipo} consumida`);
  }
  assert.equal(negaDespacho({ tipo: 'integrar', tasks: ['a'] }, false), false);
  assert.equal(negaDespacho({ tipo: 'concluir' }, false), false);
});
test('nega-despacho-diario-invalido-nunca-passa: sem veredito a fronteira é consumida, mas diário fora da tabela nega mesmo assim', () => {
  assert.equal(negaDespacho({ tipo: 'parar', motivo: 'diario_invalido' }, true), true);
  assert.equal(negaDespacho({ tipo: 'parar', motivo: 'diario_invalido' }, false), true);
});

test('nega-com-aprender-mesmo-consumida: pendência de aprendizado nega o despacho com ou sem fronteira consumida (REQ-APR-2)', () => {
  const aprender = { tipo: 'aprender', pendencias: [{ sessao: 's1', seq: 3, tipo: 'review' }] } as const;
  assert.equal(negaDespacho(aprender, true), true);
  assert.equal(negaDespacho(aprender, false), true);
  assert.equal(negaDespacho({ tipo: 'aprender', pendencias: [] }, true), true, 'a ação aprender nega por ser aprender, não pelo conteúdo');
  // controles: o resto da tabela não mudou
  assert.equal(negaDespacho({ tipo: 'concluir' }, true), false);
  assert.equal(negaDespacho({ tipo: 'integrar', tasks: ['a'] }, false), false);
  assert.equal(negaDespacho({ tipo: 'pousar' }, true), false);
});

// ---- já parou / tokens (sinais do núcleo) ----
test('ja-parou: termina em loop.parar sem trabalho depois (medição não conta); trabalho depois reabre', () => {
  assert.equal(jaParou(diario(ini('a'), ['loop.parar', { motivo: 'teto_rodadas', task: 'a' }])), true);
  assert.equal(jaParou(diario(ini('a'), ['loop.parar', { motivo: 'teto_rodadas' }], ['custo.medicao', { agente: 'orquestrador', input_tokens: 1 }])), true);
  assert.equal(jaParou(diario(ini('a'), ['loop.parar', { motivo: 'teto_rodadas' }], con('a'))), false);
  assert.equal(jaParou(diario(ini('a'))), false);
  assert.equal(jaParou(null), false);
  assert.equal(jaParou('x'), false);
  assert.equal(jaParou([null]), false);
});
test('tokens-de: soma entrada, saída e criação; leitura de cache não conta; sem medição é null; dado ruim é ok falso', () => {
  const med = (d: Record<string, unknown>): [TipoEvento, Record<string, unknown>] => ['custo.medicao', { agente: 'orquestrador', ...d }];
  assert.deepEqual(tokensDe(diario(ini('a'))), { ok: true, tokens: null });
  assert.deepEqual(tokensDe(diario(med({ input_tokens: 10, output_tokens: 5, cache_creation: 3, cache_read: 1000 }), med({ input_tokens: 1, output_tokens: 1, cache_creation: 1, cache_read: 9 }))), { ok: true, tokens: 21 });
  assert.deepEqual(tokensDe(diario(med({ input_tokens: -1 }))), { ok: false });
  assert.deepEqual(tokensDe(diario(med({ output_tokens: 'x' }))), { ok: false });
  assert.deepEqual(tokensDe(null), { ok: false });
});

// ---- X ----
test('x-env-valido: número em (0, 100] vale', () => {
  for (const [bruto, esperado] of [['1', 1], ['50', 50], ['75', 75], ['100', 100], ['0.5', 0.5], [' 30 ', 30]] as const) {
    assert.deepEqual(lerX(bruto), { x: esperado, aviso: null }, bruto);
  }
});
test('x-env-ausente: default 50 sem aviso', () => {
  assert.deepEqual(lerX(undefined), { x: 50, aviso: null });
});
test('x-env-invalido: 50 com aviso, sem exceção', () => {
  for (const bruto of ['0', '-5', '100.1', '101', 'abc', '', ' ', 'NaN', 'Infinity', '1e1', '0x10', '50%', '5,5']) {
    const r = lerX(bruto);
    assert.equal(r.x, 50, bruto);
    assert.match(String(r.aviso), /GABARITO_POUSO_X/, bruto);
  }
});

// ---- vivos ----
test('vivos-so-pending-running-waiting: idle, completed, failed e killed não contam', () => {
  const l = (...s: string[]) => s.map((status, i) => ({ id: `a${i}`, status }));
  assert.equal(vivosDe(l()), 0);
  assert.equal(vivosDe(l('idle', 'completed', 'failed', 'killed')), 0);
  assert.equal(vivosDe(l('pending')), 1);
  assert.equal(vivosDe(l('running', 'waiting', 'completed')), 2);
  assert.equal(vivosDe(l('pending', 'running', 'waiting')), 3);
});
test('vivos-dado-ruim-conta-vivo: lista ausente, corrompida ou status desconhecido nunca vira zero', () => {
  assert.ok(vivosDe(null) > 0);
  assert.ok(vivosDe(undefined) > 0);
  assert.ok(vivosDe({}) > 0);
  assert.ok(vivosDe('running') > 0);
  assert.ok(vivosDe([{ id: 'a' }]) > 0);
  assert.ok(vivosDe([{ id: 'a', status: 'dormindo' }]) > 0);
  assert.ok(vivosDe([null]) > 0);
  assert.ok(vivosDe([{ id: 'a', status: 'completed' }, 7]) > 0);
});

// ---- fronteira ----
let relogio = 0;
const ev = (tipo: TipoEvento, dados: Record<string, unknown>, sessao = 's1', seq?: number): Evento => {
  relogio += 1;
  return { seq: seq ?? relogio, ts: new Date(Date.UTC(2026, 10, 3, 0, 0, relogio)).toISOString(), autor: 'a', sessao, agente: 'o', tipo, dados, hash_anterior: null };
};
const diario = (...itens: [TipoEvento, Record<string, unknown>][]): Evento[] => {
  relogio = 0;
  return itens.map(([t, d]) => ev(t, d));
};
const ini = (task: string): [TipoEvento, Record<string, unknown>] => ['task.iniciada', { task, papel: 'implementador' }];
const con = (task: string): [TipoEvento, Record<string, unknown>] => ['task.concluida', { task, sha: 'abc' }];
const ver = (task: string, veredito = 'APROVADO', rodada = 1): [TipoEvento, Record<string, unknown>] =>
  ['review.veredito', { task, veredito, rodada, major: veredito === 'APROVADO' ? 0 : 1, blocker: 0 }];

const pou = (): [TipoEvento, Record<string, unknown>] => ['sessao.pouso', { percent: 60, x: 50 }];
const ret = (): [TipoEvento, Record<string, unknown>] => ['sessao.retomada', { chars: 100 }];
const an = (...itens: [TipoEvento, Record<string, unknown>][]) => analisarFronteira(diario(...itens));

// ---- fronteira consumida: um pouso por veredito (E1/E7) ----
test('fronteira-nao-consumida-sem-pouso: veredito sem sessao.pouso depois não é consumida', () => {
  assert.deepEqual(an(ini('a'), con('a'), ver('a')), { consumida: false, motivo: null });
});
test('x-baixo-um-pouso-por-veredito: pouso consome a fronteira, retomada não a devolve, veredito novo abre outra', () => {
  assert.deepEqual(an(ini('a'), con('a'), ver('a'), pou()), { consumida: true, motivo: null });
  assert.deepEqual(an(ini('a'), con('a'), ver('a'), pou(), ret()), { consumida: true, motivo: null });
  assert.deepEqual(an(ini('a'), con('a'), ver('a'), pou(), ret(), ini('b')), { consumida: true, motivo: null });
  assert.deepEqual(an(ini('a'), con('a'), ver('a'), pou(), ret(), ini('b'), con('b'), ver('b')), { consumida: false, motivo: null });
  assert.deepEqual(an(ini('a'), con('a'), ver('a'), pou(), ret(), ini('b'), con('b'), ver('b'), pou()), { consumida: true, motivo: null });
});
test('task-integrada-nao-desfaz-nem-consome: integrada depois do veredito deixa a fronteira como estava', () => {
  const int = (): [TipoEvento, Record<string, unknown>] => ['task.integrada', { task: 'a', sha: 'd' }];
  assert.equal(an(ini('a'), con('a'), ver('a'), int()).consumida, false);
  assert.equal(an(ini('a'), con('a'), ver('a'), pou(), int()).consumida, true);
});
test('fronteira-consumida-sem-veredito: pouso sem nenhum veredito também consome', () => {
  assert.equal(an(ini('a'), pou()).consumida, true);
});
test('k-sem-veredito-nao-pousa: sem review.veredito a fronteira não existe (consumida), com ou sem task em curso, diário vazio incluso', () => {
  assert.deepEqual(analisarFronteira([]), { consumida: true, motivo: null });
  assert.deepEqual(an(ini('a')), { consumida: true, motivo: null });
  assert.deepEqual(an(ini('a'), con('a')), { consumida: true, motivo: null });
  assert.deepEqual(an(ini('a'), con('a'), ver('a')), { consumida: false, motivo: null });
});
test('k-sem-veredito-ilegivel-nao-vira-liberado: diário ilegível segue com motivo e consumida falso', () => {
  assert.deepEqual(analisarFronteira(null), { consumida: false, motivo: 'diário ilegível' });
  assert.equal(an(ini('a'), ['task.iniciada', { papel: 'implementador' }]).consumida, false);
});
test('fronteira-pouso-entre-sessoes: a ordem é a de ordenar, não a de chegada', () => {
  relogio = 0;
  const a = ev('task.iniciada', { task: 'a', papel: 'implementador' }, 's1', 1);
  const b = ev('task.concluida', { task: 'a', sha: 'x' }, 's1', 2);
  const c = ev('review.veredito', { task: 'a', veredito: 'APROVADO', rodada: 1, major: 0, blocker: 0 }, 's1', 3);
  const p = ev('sessao.pouso', { percent: 60, x: 50 }, 's2', 1);
  assert.deepEqual(analisarFronteira([p, a, b, c]), { consumida: true, motivo: null });
});
test('evento-sem-task-nao-pousa: evento de task sem dados.task dá motivo e nada é consumido (C3)', () => {
  const r = an(ini('a'), con('a'), ver('a'), pou(), ['task.iniciada', { papel: 'implementador' }]);
  assert.equal(r.consumida, false);
  assert.match(String(r.motivo), /task/);
  const r2 = an(ini('a'), con('a'), ver('a'), ['task.iniciada', { task: 7 }]);
  assert.notEqual(r2.motivo, null);
});
test('analise-ruim-tem-motivo: não-lista e fora de ordem dizem por quê', () => {
  assert.notEqual(analisarFronteira(null).motivo, null);
  assert.notEqual(analisarFronteira([null]).motivo, null);
  assert.equal(analisarFronteira([]).motivo, null);
});

// ---- tasks em voo: o que `/gabarito retomar` reabre (fato F) ----
const PL = { entrega: 'GM-10', tasks: ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, deps: [], arquivos: [`${id}.ts`] })) };
const emVoo = (...itens: [TipoEvento, Record<string, unknown>][]) => tasksEmVoo(PL, diario(...itens));
const iniP = (task: string, papel: string): [TipoEvento, Record<string, unknown>] => ['task.iniciada', { task, papel }];
test('tasks-em-voo-por-estado: implementando, corrigindo e em_revisao contam; os outros estados não', () => {
  const r = emVoo(
    iniP('a', 'implementador'),
    iniP('b', 'implementador'), con('b'), iniP('b', 'revisor'),
    iniP('c', 'implementador'), con('c'), ver('c', 'REPROVADO'), iniP('c', 'correcao'),
    iniP('d', 'implementador'), con('d'),
  );
  assert.deepEqual(r, { ok: true, tasks: ['a', 'b', 'c'] });
});
test('tasks-em-voo-com-task-invalida (GM-15 T25, MAJOR-2): reabertura de origem inválida em `a` afeta só `a`; `b` em voo segue contada e o pouso/o mod não veem diário inválido', () => {
  const ruim: [TipoEvento, Record<string, unknown>] = ['task.reaberta', { task: 'a', origem: 'xpto' }];
  assert.deepEqual(emVoo(iniP('a', 'implementador'), ruim, iniP('b', 'implementador')), { ok: true, tasks: ['b'] });
  assert.deepEqual(emVoo(iniP('a', 'implementador'), ruim), { ok: true, tasks: [] }, 'sem outra task em voo, o pouso é permitido');
  // controle: outro defeito do diário segue sendo diário inválido
  const r = emVoo(iniP('a', 'implementador'), ['task.integrada', { task: 'b', sha: 'x' }]);
  assert.equal(r.ok, false);
});
test('tasks-em-voo-fora (GM-15 T34, emenda 7 r.3, loop 44): task.fora tira a task do voo e a volta de fora é lida; o diário não vira "fora da tabela"', () => {
  const fora = (task: string): [TipoEvento, Record<string, unknown>] => ['task.fora', { task, como: 'adiada', motivo: 'depois', origem: 'dono' }];
  const volta = (task: string): [TipoEvento, Record<string, unknown>] => ['task.reaberta', { task, origem: 'dono', de: 'fora' }];
  assert.deepEqual(emVoo(fora('a'), iniP('b', 'implementador')), { ok: true, tasks: ['b'] }, 'fora ⇒ não está em voo');
  assert.deepEqual(emVoo(fora('a'), volta('a'), iniP('a', 'implementador')), { ok: true, tasks: ['a'] }, 'volta de fora + iniciar ⇒ em voo');
  assert.deepEqual(emVoo(fora('a'), volta('a')), { ok: true, tasks: [] }, 'volta de fora ⇒ pendente');
  // a fronteira lê o `task` de um evento task.fora como de qualquer evento de task (sem task ⇒ ilegível)
  assert.equal(analisarFronteira(diario(fora('a'))).motivo, null);
  assert.notEqual(analisarFronteira(diario(['task.fora', { como: 'adiada', motivo: 'x', origem: 'dono' }])).motivo, null, 'task.fora sem task: ilegível, como os outros tipos de task');
});
test('task-fora-em-toda-lista (GM-15 T34, emenda 7 r.3): nenhuma lista literal de tipos de task fora de loop.ts; os leitores importam TIPOS_DE_TASK', () => {
  for (const arq of ['src/diario-puro.ts', 'src/pouso.ts', 'test/e2e/avaliar.mjs', 'scripts/loop.mjs']) {
    const t = readFileSync(join(GATES, arq), 'utf8');
    assert.doesNotMatch(t, /'task\.iniciada',\s*'task\.concluida',\s*'review\.veredito'/, `${arq} repete a lista literal`);
    assert.match(t, /\bTIPOS_DE_TASK\b/, `${arq} não usa TIPOS_DE_TASK`);
  }
});
test('tasks-em-voo-nenhuma: aprovada, integrada, reprovada, pendente e diário vazio dão lista vazia', () => {
  assert.deepEqual(emVoo(), { ok: true, tasks: [] });
  assert.deepEqual(emVoo(ini('a'), con('a'), ver('a')), { ok: true, tasks: [] });
  assert.deepEqual(emVoo(ini('a'), con('a'), ver('a'), ['task.integrada', { task: 'a', sha: 'x' }]), { ok: true, tasks: [] });
  assert.deepEqual(emVoo(ini('a'), con('a'), ver('a', 'REPROVADO')), { ok: true, tasks: [] });
});
test('tasks-em-voo-ilegivel: não-lista, fora de ordem, task fora do plano e transição inválida nunca viram lista vazia', () => {
  for (const r of [
    tasksEmVoo(PL, null),
    tasksEmVoo(PL, [null]),
    tasksEmVoo(null, []),
    tasksEmVoo({ entrega: 'x', tasks: 'ruim' }, []),
    emVoo(ini('zzz')),
    emVoo(con('a')),
    emVoo(ini('a'), ['task.iniciada', { papel: 'implementador' }]),
  ]) {
    assert.equal(r.ok, false);
    assert.equal(typeof (r as { motivo: string }).motivo, 'string');
  }
});

// ---- tasks do negado: o que o mod reabre quando um Agent foi negado (T19, D1) ----
const doNegado = (negados: number, vivos: number, ...itens: [TipoEvento, Record<string, unknown>][]) => tasksDoNegado(PL, diario(...itens), negados, vivos);
test('negado-puro-vazio: sem negação, ou sem task em voo, nada a reabrir', () => {
  assert.deepEqual(doNegado(0, 0, iniP('a', 'implementador')), { ok: true, tasks: [] });
  assert.deepEqual(doNegado(2, 0), { ok: true, tasks: [] });
  assert.deepEqual(doNegado(1, 0, iniP('a', 'implementador'), con('a'), ver('a')), { ok: true, tasks: [] });
});
test('negado-puro-ordem: a iniciada por último primeiro, e só tantas quantas as negações', () => {
  const d: [TipoEvento, Record<string, unknown>][] = [iniP('b', 'implementador'), iniP('a', 'implementador'), iniP('c', 'implementador')];
  assert.deepEqual(doNegado(1, 0, ...d), { ok: true, tasks: ['c'] });
  assert.deepEqual(doNegado(2, 0, ...d), { ok: true, tasks: ['c', 'a'] });
  assert.deepEqual(doNegado(3, 0, ...d), { ok: true, tasks: ['c', 'a', 'b'] });
});
test('negado-puro-limites: com vivo nada se reabre; sem vivo, nunca mais que as em voo', () => {
  const d: [TipoEvento, Record<string, unknown>][] = [iniP('a', 'implementador'), iniP('b', 'implementador')];
  assert.deepEqual(doNegado(5, 0, ...d), { ok: true, tasks: ['b', 'a'] });
  assert.deepEqual(doNegado(5, 1, ...d), { ok: true, tasks: [] });
  assert.deepEqual(doNegado(5, 2, ...d), { ok: true, tasks: [] });
  assert.deepEqual(doNegado(1, 9, ...d), { ok: true, tasks: [] });
});
test('negado-puro-corrigindo-e-revisao: quem não é revisor primeiro; dentro disso, a iniciada mais recente', () => {
  const r = doNegado(1, 0, iniP('a', 'implementador'), con('a'), ver('a', 'REPROVADO'), iniP('a', 'correcao'), iniP('b', 'implementador'), con('b'), iniP('b', 'revisor'));
  assert.deepEqual(r, { ok: true, tasks: ['a'] });
  assert.deepEqual(doNegado(2, 0, iniP('a', 'implementador'), con('a'), ver('a', 'REPROVADO'), iniP('a', 'correcao'), iniP('b', 'implementador')), { ok: true, tasks: ['b', 'a'] });
  const lote: [TipoEvento, Record<string, unknown>][] = [iniP('a', 'implementador'), con('a'), ver('a', 'REPROVADO'), iniP('a', 'correcao'), iniP('b', 'implementador'), con('b'), iniP('b', 'revisor')];
  assert.deepEqual(doNegado(2, 0, ...lote), { ok: true, tasks: ['a', 'b'] });
});
test('negado-puro-ate: `ate` ordena as iniciadas depois dele para o fim e nunca as exclui', () => {
  const d: [TipoEvento, Record<string, unknown>][] = [iniP('a', 'implementador'), iniP('b', 'implementador'), iniP('c', 'implementador')];
  const ate = diario(...d)[1].ts;
  assert.deepEqual(tasksDoNegado(PL, diario(...d), 1, 0, ate), { ok: true, tasks: ['b'] });
  assert.deepEqual(tasksDoNegado(PL, diario(...d), 3, 0, ate), { ok: true, tasks: ['b', 'a', 'c'] });
  assert.deepEqual(tasksDoNegado(PL, diario(...d), 3, 0, null), { ok: true, tasks: ['c', 'b', 'a'] });
  assert.deepEqual(tasksDoNegado(PL, diario(...d), 3, 0, '0000-01-01T00:00:00.000Z'), { ok: true, tasks: ['c', 'b', 'a'] });
  const so: [TipoEvento, Record<string, unknown>][] = [iniP('a', 'implementador')];
  assert.deepEqual(tasksDoNegado(PL, diario(...so), 1, 0, '0000-01-01T00:00:00.000Z'), { ok: true, tasks: ['a'] });
});
test('negado-puro-ate-e-revisor: o revisor vai por último ANTES de `ate`: a iniciada depois de `ate` ainda precede o revisor', () => {
  const d: [TipoEvento, Record<string, unknown>][] = [iniP('a', 'implementador'), iniP('b', 'implementador'), con('b'), iniP('b', 'revisor'), iniP('c', 'implementador')];
  const ate = diario(...d)[3].ts;
  assert.deepEqual(tasksDoNegado(PL, diario(...d), 2, 0, ate), { ok: true, tasks: ['a', 'c'] });
  assert.deepEqual(tasksDoNegado(PL, diario(...d), 3, 0, ate), { ok: true, tasks: ['a', 'c', 'b'] });
});
test('negado-puro-ilegivel: plano, diário ou contagens ruins nunca viram lista vazia', () => {
  for (const r of [
    tasksDoNegado(PL, null, 1, 0),
    tasksDoNegado(null, [], 1, 0),
    tasksDoNegado(PL, diario(iniP('zzz', 'implementador')), 1, 0),
    tasksDoNegado(PL, diario(iniP('a', 'implementador')), -1, 0),
    tasksDoNegado(PL, diario(iniP('a', 'implementador')), 1.5, 0),
    tasksDoNegado(PL, diario(iniP('a', 'implementador')), Number.NaN, 0),
    tasksDoNegado(PL, diario(iniP('a', 'implementador')), 1, -1),
    tasksDoNegado(PL, diario(iniP('a', 'implementador')), 1, Number.NaN),
    tasksDoNegado(PL, diario(iniP('a', 'implementador')), '1' as unknown as number, 0),
  ]) {
    assert.equal(r.ok, false);
    assert.equal(typeof (r as { motivo: string }).motivo, 'string');
  }
});

test('marca-de-progresso: custo.medicao e loop.parar não contam; qualquer outro evento conta; ilegível é -1', () => {
  const base = diario(ini('a'), con('a'));
  assert.equal(marcaDeProgresso(base), 2);
  const com = diario(ini('a'), con('a'), ['custo.medicao', { agente: 'orquestrador', input_tokens: 1 }], ['loop.parar', { motivo: 'sem_pouso' }]);
  assert.equal(marcaDeProgresso(com), 2);
  assert.equal(marcaDeProgresso(diario(ini('a'), con('a'), ver('a'))), 3);
  assert.equal(marcaDeProgresso(null), -1);
  assert.equal(marcaDeProgresso('x'), -1);
});

test('sem-progresso-gm14: fato.medido, nota e dono.resposta depois de loop.parar não desfazem o já-parou nem somam à marca', () => {
  const parar: [TipoEvento, Record<string, unknown>] = ['loop.parar', { motivo: 'teto_rodadas' }];
  const fato: [TipoEvento, Record<string, unknown>] = ['fato.medido', { chave: 'branch', fonte: 'git', valor: { nome: 'x' } }];
  const nota: [TipoEvento, Record<string, unknown>] = ['nota', { tipo: 'assunto', texto: 'algo' }];
  const resp: [TipoEvento, Record<string, unknown>] = ['dono.resposta', { pergunta: 's:1', opcao: 1, rotulo: 'sim' }];
  const recusa: [TipoEvento, Record<string, unknown>] = ['diario.recusa', { tipo: 'fato.medido', padrao: 'AKIA' }];
  assert.equal(jaParou(diario(ini('a'), parar, recusa)), true);
  assert.equal(marcaDeProgresso(diario(ini('a'), con('a'), recusa, recusa)), 2);
  assert.equal(jaParou(diario(ini('a'), parar, fato)), true);
  assert.equal(jaParou(diario(ini('a'), parar, nota)), true);
  assert.equal(jaParou(diario(ini('a'), parar, resp)), true);
  assert.equal(jaParou(diario(ini('a'), parar, fato, nota, resp, con('a'))), false);
  assert.equal(marcaDeProgresso(diario(ini('a'), con('a'))), 2);
  assert.equal(marcaDeProgresso(diario(ini('a'), con('a'), fato, nota, resp)), 2);
  assert.equal(marcaDeProgresso(diario(ini('a'), con('a'), fato, nota, resp, ver('a'))), 3);
});

// GM-31 T1: a fila, a vaga e o pico do subagent são registro, não trabalho do loop: um a um, não somam à marca nem desfazem o já-parou.
// `fila.resolvida` e `duvida.recategorizada` são o contrário: fechar item e recategorizar são progresso (a fila anda).
test('marca-de-progresso-ignora-gm31', () => {
  const H64 = 'a'.repeat(64);
  const SEM: Record<string, Record<string, unknown>> = {
    'duvida.aberta': { texto: 't', categoria: 'regra_negocio', opcoes: ['a', 'b'] },
    'fila.consultada': { item: 's1:1', pergunta_hash: H64 },
    'operacao.falhou': { comando: 'integrar T1', motivo: 'm' },
    'sombra.falhou': { pergunta_hash: H64, motivo: 'm' },
    'subagent.contexto': { papel: 'implementador', pico: 3, limite: 2 },
    'vaga.registrada': { apelido: 'vaga-a' },
    'vaga.recuperada': { apelido: 'vaga-a' },
    'vaga.assumida': { apelido: 'vaga-a' },
    'vaga.aberta': { apelido: 'vaga-a', entrega: 'GM-99', nome: 'GM-99 x', id: 'abcd1234', tentativa: 1 },
    'vaga.fechada': { apelido: 'vaga-a', id: null },
  };
  const COM: Record<string, Record<string, unknown>> = {
    'fila.resolvida': { item: 's1:1', resultado: 'r' },
    'duvida.recategorizada': { duvida: 's1:1', pergunta_hash: H64, categoria: 'tecnica' },
  };
  const parar: [TipoEvento, Record<string, unknown>] = ['loop.parar', { motivo: 'teto_rodadas' }];
  for (const [tipo, dados] of Object.entries(SEM)) {
    const e: [TipoEvento, Record<string, unknown>] = [tipo as TipoEvento, dados];
    assert.equal(marcaDeProgresso(diario(ini('a'), con('a'), e)), 2, `${tipo} não soma à marca`);
    assert.equal(jaParou(diario(ini('a'), parar, e)), true, `${tipo} depois do parar não o desfaz`);
  }
  for (const [tipo, dados] of Object.entries(COM)) {
    const e: [TipoEvento, Record<string, unknown>] = [tipo as TipoEvento, dados];
    assert.equal(marcaDeProgresso(diario(ini('a'), con('a'), e)), 3, `${tipo} é progresso`);
    assert.equal(jaParou(diario(ini('a'), parar, e)), false, `${tipo} depois do parar volta a contar`);
  }
  // os 12 tipos novos estão cobertos aqui, nenhum esquecido
  assert.deepEqual([...Object.keys(SEM), ...Object.keys(COM)].sort(), TIPOS_EVENTO.filter((x) => /^(duvida\.|fila\.|operacao\.falhou|sombra\.falhou|subagent\.|vaga\.)/.test(x)).sort());
});

// ---- revisor ----
test('revisor-nome-real: o nome da constante é o do frontmatter em agents/', () => {
  const md = readFileSync(join(PLUGIN, 'agents', 'gabarito-revisor.md'), 'utf8');
  const nome = /^name:\s*(\S+)\s*$/m.exec(md)?.[1];
  assert.equal(nome, 'gabarito-revisor');
  assert.equal(ehRevisor(nome), true);
  assert.equal(ehRevisor(`gabarito-mestre:${nome}`), true);
});
test('revisor-igualdade-exata: parecido, caixa, espaço e outros agentes não passam', () => {
  for (const s of ['gabarito-revisor-2', 'Gabarito-Revisor', ' gabarito-revisor', 'gabarito-revisor ', 'gabarito-implementador', 'revisor', 'outro:gabarito-revisor', '', undefined, null, 7, {}]) {
    assert.equal(ehRevisor(s as unknown as string), false, String(s));
  }
});

// ---- medição ----
test('medicao-so-numeros: copia as quatro contagens e descarta o resto', () => {
  const d = dadosMedicao({ input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 3, cache_creation_input_tokens: 2, model: 'm', texto: 'rm -rf SENTINELA' });
  assert.deepEqual(d, { input_tokens: 10, output_tokens: 5, cache_read: 3, cache_creation: 2 });
  assert.ok(!JSON.stringify(d).includes('SENTINELA'));
});
test('medicao-dado-ruim-nulo: ausente, negativo, NaN ou texto não vira zero nem número inventado', () => {
  assert.equal(dadosMedicao(undefined), null);
  assert.equal(dadosMedicao(null), null);
  assert.equal(dadosMedicao({}), null);
  assert.equal(dadosMedicao({ input_tokens: -1, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }), null);
  assert.equal(dadosMedicao({ input_tokens: Number.NaN, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }), null);
  assert.equal(dadosMedicao({ input_tokens: '10', output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }), null);
});

// ---- texto da retomada ----
test('retomada-traz-instantaneo-inteiro: nunca trunca calado', () => {
  const inst = 'Diário: 3 evento(s)\nETA: sem dados\nx';
  const t = textoRetomada(inst);
  assert.ok(typeof t === 'string' && t.includes(inst));
});
test('retomada-acima-do-teto-recusa: 3.201 caracteres não viram prompt nem são cortados', () => {
  assert.equal(INSTANTANEO_MAX, 3200);
  assert.ok(textoRetomada('x'.repeat(3200)) !== null);
  assert.equal(textoRetomada('x'.repeat(3201)), null);
});
test('retomada-vazia-recusa: instantâneo vazio ou não-texto não vira prompt', () => {
  assert.equal(textoRetomada(''), null);
  assert.equal(textoRetomada('   \n'), null);
  assert.equal(textoRetomada(undefined as unknown as string), null);
  assert.equal(textoRetomada(7 as unknown as string), null);
});

// ---- ponte para o diário (node real, dist/diario.js real) ----
function ponte(entrada: Record<string, unknown>, cwd: string) {
  const url = 'file://' + encodeURI(join(GATES, 'dist', 'diario.js'));
  const r = spawnSync('node', ['--input-type=module', '-e', codigoPonte(url)], { input: JSON.stringify(entrada), encoding: 'utf8', cwd });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}
function repoTemp(branch = 'feat/PBI-7-x') {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 'gm-ponte-')));
  spawnSync('git', ['init', '-q'], { cwd: d });
  spawnSync('git', ['symbolic-ref', 'HEAD', `refs/heads/${branch}`], { cwd: d });
  return d;
}
const gitT = (cwd: string, ...args: string[]) => {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.local', ...args], { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};
const SPEC_PBI7 = '# Spec\nPBI: PBI-7\n\n## Seção\n';
function comSpec(d: string, texto = SPEC_PBI7) {
  mkdirSync(join(d, 'docs', 'superpowers', 'specs'), { recursive: true });
  writeFileSync(join(d, 'docs', 'superpowers', 'specs', 'x.md'), texto);
}
test('ponte-dir: sem 2º fato a branch sozinha não identifica; com spec do PBI ou plano.json identifica e acha a pasta e o plano (FIEL-1 c)', () => {
  const d = repoTemp();
  assert.deepEqual(ponte({ op: 'dir', cwd: d, sessao: 's1' }, d), { ok: true, raiz: d, identificada: false, entrega: null, contexto: CONTEXTO_PADRAO });
  comSpec(d);
  const dir = join(d, '.harness', 'entregas', 'PBI-7');
  let r = ponte({ op: 'dir', cwd: d, sessao: 's1' }, d);
  assert.deepEqual(r, { ok: true, raiz: d, identificada: true, entrega: 'PBI-7', dir, plano: false, contexto: CONTEXTO_PADRAO });
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'plano.json'), '{}');
  r = ponte({ op: 'dir', cwd: d, sessao: 's1' }, d);
  assert.equal(r.ok, false, 'plano.json inválido é falha de leitura, nunca "sem entrega"');
  assert.match(r.erro, /plano\.json inválido/);
  const sem = repoTemp('main');
  assert.deepEqual(ponte({ op: 'dir', cwd: sem, sessao: 's1' }, sem), { ok: true, raiz: sem, identificada: false, entrega: null, contexto: CONTEXTO_PADRAO }, 'nem _sem-id');
});
test('ponte-raiz-principal-da-worktree: de dentro de uma worktree a raiz é a principal e a spec é lida do checkout da sessão (FIEL-1 a)', () => {
  const d = repoTemp('main');
  writeFileSync(join(d, 'a'), '1');
  gitT(d, 'add', '.'); gitT(d, 'commit', '-qm', 'i');
  const wt = join(d, 'wt');
  gitT(d, 'worktree', 'add', '-q', '-b', 'feat/PBI-7-x', wt);
  assert.deepEqual(ponte({ op: 'dir', cwd: wt, sessao: 's1' }, wt), { ok: true, raiz: d, identificada: false, entrega: null, contexto: CONTEXTO_PADRAO });
  comSpec(wt); // a spec só existe na worktree da sessão
  const r = ponte({ op: 'dir', cwd: wt, sessao: 's1' }, wt);
  assert.equal(r.raiz, d, 'raiz principal, não o toplevel da worktree');
  assert.equal(r.identificada, true);
  assert.equal(r.dir, join(d, '.harness', 'entregas', 'PBI-7'));
  assert.notEqual(r.raiz, wt);
});
test('ponte-branch-publicada-sem-loop-ativo: PR mergeado e nenhum aberto + branch sozinha não identifica; PR aberto ou a resposta (b) da sessão identifica (FIEL-1 b, c)', () => {
  const d = repoTemp();
  comSpec(d);
  const dir = join(d, '.harness', 'entregas', 'PBI-7');
  const grava = (sessao: string, ev: Record<string, unknown>) => assert.equal(ponte({ op: 'append', dir, cwd: d, sessao, ev }, d).ok, true);
  const pr = (numero: number, estado: string) => grava('s9', { agente: 'orquestrador', tipo: 'fato.medido', dados: { chave: 'pr', valor: { numero, estado, branch: 'feat/PBI-7-x' }, fonte: 'gh' } });
  pr(3, 'mergeado');
  assert.deepEqual(ponte({ op: 'dir', cwd: d, sessao: 's1' }, d), { ok: true, raiz: d, identificada: false, entrega: null, contexto: CONTEXTO_PADRAO });
  pr(4, 'aberto');
  assert.equal(ponte({ op: 'dir', cwd: d, sessao: 's1' }, d).identificada, true, 'PR aberto depois: a entrega volta');
  // diário ilegível é falha, nunca "sem entrega"
  writeFileSync(join(dir, 'events.s9.jsonl'), 'lixo\n');
  const f = ponte({ op: 'dir', cwd: d, sessao: 's1' }, d);
  assert.equal(f.ok, false);
  assert.match(f.erro, /diário ilegível/);
});
test('ponte-dir-ledger-e-2o-fato: branch com ID + ledger da entrega (sem spec nem plano) identifica; sem o ledger não (FIEL-1 c)', () => {
  const d = repoTemp();
  assert.equal(ponte({ op: 'dir', cwd: d, sessao: 's1' }, d).identificada, false, 'controle: só a branch');
  mkdirSync(join(d, 'docs', 'ledgers'), { recursive: true });
  writeFileSync(join(d, 'docs', 'ledgers', 'PBI-7.md'), '# ledger\n');
  const r = ponte({ op: 'dir', cwd: d, sessao: 's1' }, d);
  assert.equal(r.identificada, true);
  assert.equal(r.entrega, 'PBI-7');
});
test('ponte-dir-idpadrao-da-config-de-origin: o idPadrao de harness.config.json em origin/HEAD vale na identificação; com ele mais estreito, a branch deixa de identificar (FIEL-1 a)', () => {
  const d = repoTemp('feat/DOC-5-x');
  comSpec(d, '# Spec\nPBI: DOC-5\n\n## Seção\n');
  const antes = ponte({ op: 'dir', cwd: d, sessao: 's1' }, d);
  assert.equal(antes.identificada, true, 'controle: o padrão geral conhece DOC-5');
  assert.equal(antes.entrega, 'DOC-5');
  writeFileSync(join(d, 'harness.config.json'), JSON.stringify({ fluxo: { idPadrao: '^PBI-[0-9]+' } }));
  gitT(d, 'add', 'harness.config.json'); gitT(d, 'commit', '-qm', 'cfg');
  gitT(d, 'update-ref', 'refs/remotes/origin/HEAD', 'HEAD');
  assert.deepEqual(ponte({ op: 'dir', cwd: d, sessao: 's1' }, d), { ok: true, raiz: d, identificada: false, entrega: null, contexto: CONTEXTO_PADRAO });
});
test('ponte-dir-dono-resposta-da-sessao-identifica: branch sem ID + dono.resposta (b) da MESMA sessão identifica a entrega; a de outra sessão não (FIEL-1 c, T3)', () => {
  const d = repoTemp('main');
  const sem = join(d, '.harness', 'entregas', '_sem-id');
  const grava = (sessao: string, ev: Record<string, unknown>) => { const q = ponte({ op: 'append', dir: sem, cwd: d, sessao, ev }, d); assert.equal(q.ok, true, JSON.stringify(q)); };
  grava('s1', { agente: 'orquestrador', tipo: 'fato.medido', dados: { chave: 'plano', valor: { tasks: 3 }, fonte: 'mod' } });
  assert.equal(ponte({ op: 'dir', cwd: d, sessao: 's1' }, d).identificada, false, 'controle: sem resposta');
  grava('s1', { agente: 'dono', tipo: 'dono.resposta', dados: { pergunta: 's1:1', opcao: 1, rotulo: 'PBI-7' } });
  const r = ponte({ op: 'dir', cwd: d, sessao: 's1' }, d);
  assert.equal(r.identificada, true, JSON.stringify(r));
  assert.equal(r.entrega, 'PBI-7');
  assert.equal(r.dir, join(d, '.harness', 'entregas', 'PBI-7'));
  assert.equal(ponte({ op: 'dir', cwd: d, sessao: 's2' }, d).identificada, false, 'a resposta é da sessão s1');
});
test('ponte-append-ler-instantaneo: grava com cadeia, relê e projeta o instantâneo', () => {
  const d = repoTemp();
  const dir = join(d, '.harness', 'entregas', 'PBI-7');
  const g = ponte({ op: 'append', dir, cwd: d, sessao: 's9', ev: { agente: 'orquestrador', tipo: 'sessao.pouso', dados: { percent: 61, x: 50 } } }, d);
  assert.deepEqual(g, { ok: true, gravado: 'evento' });
  const l = ponte({ op: 'ler', dir }, d);
  assert.equal(l.ok, true);
  assert.equal(l.eventos.length, 1);
  assert.equal(l.eventos[0].tipo, 'sessao.pouso');
  assert.equal(l.eventos[0].sessao, 's9');
  assert.deepEqual(l.eventos[0].dados, { percent: 61, x: 50 });
  const i = ponte({ op: 'instantaneo', dir }, d);
  assert.equal(i.ok, true);
  assert.match(i.texto, /sessao\.pouso/);
  assert.ok(i.texto.length <= INSTANTANEO_MAX);
});
test('ponte-unico-por-agente: segunda medição do mesmo agente não duplica', () => {
  const d = repoTemp();
  const dir = join(d, '.harness', 'entregas', 'PBI-7');
  const ev1 = { agente: 'subagent:ag1', tipo: 'custo.medicao', dados: { input_tokens: 1 } };
  assert.deepEqual(ponte({ op: 'append', dir, cwd: d, sessao: 's9', unicoPorAgente: true, ev: ev1 }, d), { ok: true, gravado: 'evento' });
  assert.deepEqual(ponte({ op: 'append', dir, cwd: d, sessao: 's9', unicoPorAgente: true, ev: ev1 }, d), { ok: true, gravado: 'ja_existia' });
  assert.equal(ponte({ op: 'ler', dir }, d).eventos.length, 1);
});
test('ponte-erro-vira-ok-falso: sessão inválida, op desconhecida e entrada ruim nunca viram sucesso', () => {
  const d = repoTemp();
  const dir = join(d, '.harness', 'entregas', 'PBI-7');
  assert.equal(ponte({ op: 'append', dir, cwd: d, sessao: '../x', ev: { agente: 'o', tipo: 'sessao.pouso', dados: {} } }, d).ok, false);
  assert.equal(ponte({ op: 'nada' }, d).ok, false);
  const r = spawnSync('node', ['--input-type=module', '-e', codigoPonte('file://' + encodeURI(join(GATES, 'dist', 'diario.js')))], { input: 'não é json', encoding: 'utf8', cwd: d });
  assert.equal(JSON.parse(r.stdout).ok, false);
});
test('ponte-canario-recusa-nao-e-sucesso: dado com segredo vira diario.recusa e a ponte diz que não gravou o evento', () => {
  const d = repoTemp();
  const dir = join(d, '.harness', 'entregas', 'PBI-7');
  const g = ponte({ op: 'append', dir, cwd: d, sessao: 's9', ev: { agente: 'o', tipo: 'sessao.pouso', dados: { alvo: 'ghp_' + 'a'.repeat(30) } } }, d);
  assert.equal(g.ok, false);
  assert.equal(existsSync(join(dir, 'events.s9.jsonl')), true);
});

// ---- leitura estrita pela ponte real: dado ruim nunca vira fronteira (MAJOR 2) ----
function diarioDe(itens: [TipoEvento, Record<string, unknown>][], sessao = 's9') {
  const d = repoTemp();
  const dir = join(d, '.harness', 'entregas', 'PBI-7');
  for (const [tipo, dados] of itens) {
    assert.equal(ponte({ op: 'append', dir, cwd: d, sessao, ev: { agente: 'o', tipo, dados } }, d).ok, true);
  }
  return { d, dir, arq: join(dir, `events.${sessao}.jsonl`) };
}
const completo = (): [TipoEvento, Record<string, unknown>][] => [ini('a'), con('a'), ver('a')];
const lerPonte = (d: string, dir: string) => ({ l: ponte({ op: 'ler', dir }, d) });
test('diario-integro-pela-ponte: o controle lê os três eventos e a análise não acha motivo', () => {
  const { d, dir } = diarioDe(completo());
  const r = lerPonte(d, dir);
  assert.equal(r.l.ok, true);
  assert.equal(r.l.eventos.length, 3);
  assert.equal(analisarFronteira(r.l.eventos).motivo, null);
});
test('diario-truncado-nao-pousa: linha truncada no disco depois do veredito (C1)', () => {
  const { d, dir, arq } = diarioDe(completo());
  writeFileSync(arq, readFileSync(arq, 'utf8') + '{"seq":4,"ts":"2026-11-03T00:00:09.000Z","sessao":"s9","tipo":"task.inic');
  const r = lerPonte(d, dir);
  assert.equal(r.l.ok, false);
  assert.match(r.l.erro, /ilegível|linha/);
});
test('lacuna-seq-nao-pousa: seq pula de 2 para 5 com a cadeia de hash intacta (C2)', () => {
  const { d, dir, arq } = diarioDe(completo());
  const ls = readFileSync(arq, 'utf8').split('\n');
  const o = JSON.parse(ls[2]);
  o.seq = 5; // só o seq muda: hash_anterior da linha segue valendo
  ls[2] = JSON.stringify(o);
  writeFileSync(arq, ls.join('\n'));
  const r = lerPonte(d, dir);
  assert.equal(r.l.ok, false);
});
test('hash-anterior-quebrado-nao-pousa: cadeia que não confere', () => {
  const { d, dir, arq } = diarioDe(completo());
  const ls = readFileSync(arq, 'utf8').split('\n');
  const o = JSON.parse(ls[2]);
  o.hash_anterior = '0'.repeat(64);
  ls[2] = JSON.stringify(o);
  writeFileSync(arq, ls.join('\n'));
  const r = lerPonte(d, dir);
  assert.equal(r.l.ok, false);
});
test('arquivo-ilegivel-nao-pousa: chmod 000 no arquivo da sessão, com ler real (C4)', { skip: process.getuid?.() === 0 }, () => {
  const { d, dir } = diarioDe(completo());
  const outro = join(dir, 'events.s8.jsonl');
  writeFileSync(outro, '');
  chmodSync(outro, 0o000);
  try {
    const r = lerPonte(d, dir);
    assert.equal(r.l.ok, false);
    } finally {
    chmodSync(outro, 0o644);
  }
});
test('pasta-inexistente-nao-pousa: nada para ler não é fronteira', () => {
  const d = repoTemp();
  const r = lerPonte(d, join(d, 'nao-existe'));
  assert.equal(r.l.ok, false);
});
test('ponte-ler-usa-estrito: linha de lixo no meio não é descartada em silêncio', () => {
  const { d, dir, arq } = diarioDe(completo());
  writeFileSync(arq, 'lixo\n' + readFileSync(arq, 'utf8'));
  assert.equal(ponte({ op: 'ler', dir }, d).ok, false);
});

// ---- ponte `plano`: plano.json validado e config do loop; dado ruim nunca vira plano (contrato de falha) ----
const PLANO = { entrega: 'PBI-7', tasks: [{ id: 'a', deps: [], arquivos: ['a.ts'] }] };
function repoComPlano(plano: unknown, config?: string) {
  const d = repoTemp();
  const dir = join(d, '.harness', 'entregas', 'PBI-7');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'plano.json'), typeof plano === 'string' ? plano : JSON.stringify(plano));
  if (config !== undefined) writeFileSync(join(d, 'harness.config.json'), config);
  return { d, dir };
}
test('ponte-plano: devolve o plano validado, slots e teto da config; sem config, 1 slot e sem teto', () => {
  const sem = repoComPlano(PLANO);
  assert.deepEqual(ponte({ op: 'plano', dir: sem.dir, raiz: sem.d }, sem.d), { ok: true, plano: PLANO, slots: 1, tetoTokens: null });
  const com = repoComPlano(PLANO, JSON.stringify({ loop: { slots: 3, tetoTokens: 900 } }));
  assert.deepEqual(ponte({ op: 'plano', dir: com.dir, raiz: com.d }, com.d), { ok: true, plano: PLANO, slots: 3, tetoTokens: 900 });
  const ruim = repoComPlano(PLANO, JSON.stringify({ loop: { slots: 0 } }));
  assert.equal(ponte({ op: 'plano', dir: ruim.dir, raiz: ruim.d }, ruim.d).slots, 1);
});
test('ponte-plano-dado-ruim-nao-e-plano: plano inválido, JSON ilegível, config ilegível e teto inválido dão ok falso', () => {
  for (const [nome, plano, config] of [
    ['plano inválido', { entrega: 'x', tasks: 'não' }, undefined],
    ['plano ilegível', '{nao json', undefined],
    ['config ilegível', PLANO, '{nao json'],
    ['teto zero', PLANO, JSON.stringify({ loop: { tetoTokens: 0 } })],
    ['teto texto', PLANO, JSON.stringify({ loop: { tetoTokens: '900' } })],
    ['teto nulo', PLANO, JSON.stringify({ loop: { tetoTokens: null } })],
  ] as const) {
    const r = repoComPlano(plano, config);
    assert.equal(ponte({ op: 'plano', dir: r.dir, raiz: r.d }, r.d).ok, false, nome);
  }
  const sem = repoTemp();
  assert.equal(ponte({ op: 'plano', dir: join(sem, 'nao-existe'), raiz: sem }, sem).ok, false);
  assert.equal(ponte({ op: 'plano', dir: join(sem, 'x') }, sem).ok, false);
});


// ---- T10 (GM-13): mensagem do dono, ciclo parar ⇄ aprender, texto único da pendência ----
// Os 7 `prompt.submit` crus do S1 (.claude-tmp/e5-spike/out): o composer manda `command: null`; `/loop` digitado vem com o nome; o resto é peer ou agendado.
const S1 = [
  { origin: { kind: 'composer' }, command: null, isMeta: false, text: 'Use a ferramenta Agent com run', dono: true },
  { origin: { kind: 'peer' }, command: null, isMeta: true, text: '<agent-message from="a4a39fe49', dono: false },
  { origin: { kind: 'composer' }, command: 'loop', isMeta: false, text: '/loop diga apenas: tick (agend', dono: false },
  { origin: { kind: 'scheduled-trigger' }, command: 'loop', isMeta: true, text: '/loop diga apenas: tick (agend', dono: false },
  { origin: { kind: 'scheduled-trigger' }, command: 'loop', isMeta: true, text: '/loop diga apenas: tick (agend', dono: false },
  { origin: { kind: 'scheduled-trigger' }, command: 'loop', isMeta: true, text: '/loop diga apenas: tick (agend', dono: false },
  { origin: { kind: 'composer' }, command: null, isMeta: false, text: 'Use a ferramenta Agent com run', dono: true },
];
test('eh-mensagem-do-dono-eventos-do-s1: só o composer sem comando é mensagem do dono', () => {
  for (const { dono, ...e } of S1) assert.equal(ehMensagemDoDono(e), dono, JSON.stringify(e));
});
test('eh-mensagem-do-dono-bordas: bridge e command ausente valem; peer, plugin, comando objeto, vazio e não-objeto não', () => {
  assert.equal(ehMensagemDoDono({ origin: { kind: 'bridge' }, text: 'oi' }), true);
  assert.equal(ehMensagemDoDono({ origin: { kind: 'composer' }, text: 'oi' }), true);
  assert.equal(ehMensagemDoDono({ origin: { kind: 'composer' }, command: null, text: ' a ' }), true);
  for (const e of [
    { origin: { kind: 'plugin' }, command: null, text: 'oi' }, { origin: { kind: 'peer' }, text: 'oi' },
    { origin: { kind: 'composer' }, command: { name: 'loop' }, text: 'oi' }, { origin: { kind: 'composer' }, command: 'loop', text: 'oi' },
    { origin: { kind: 'composer' }, text: '' }, { origin: { kind: 'composer' }, text: '  \n\t' }, { origin: { kind: 'composer' }, text: 7 },
    { origin: { kind: 'composer' } }, { text: 'oi' }, { origin: 'composer', text: 'oi' }, { origin: {}, text: 'oi' }, null, undefined, 'oi', 7,
  ]) assert.equal(ehMensagemDoDono(e), false, JSON.stringify(e));
});
test('eh-mensagem-do-dono-prefixo-do-mod: os 3 prompts do próprio mod não são mensagem; o prefixo só vale no começo', () => {
  const o = { origin: { kind: 'composer' }, command: null };
  assert.equal(ehMensagemDoDono({ ...o, text: PROMPT_RETOMADA }), false);
  assert.equal(ehMensagemDoDono({ ...o, text: PROMPT_RECUPERACAO }), false);
  assert.equal(ehMensagemDoDono({ ...o, text: textoRetomada('Diário: 1 evento(s)') }), false);
  assert.equal(ehMensagemDoDono({ ...o, text: `${CABECALHO}\n\nx` }), false);
  assert.equal(ehMensagemDoDono({ ...o, text: `${PROMPT_RETOMADA} e mais` }), false);
  assert.equal(ehMensagemDoDono({ ...o, text: `oi ${PROMPT_RETOMADA}` }), true);
  assert.equal(ehMensagemDoDono({ ...o, text: PROMPT_RETOMADA.slice(0, 20) }), true);
});
test('mensagem-do-dono-sem-relogio: ehMensagemDoDono recusa o texto com o prefixo do relógio no começo e aceita com ele no meio', () => {
  const o = { origin: { kind: 'composer' }, command: null };
  assert.equal(ehMensagemDoDono({ ...o, text: PREFIXO_RELOGIO }), false);
  assert.equal(ehMensagemDoDono({ ...o, text: `${PREFIXO_RELOGIO}\n- GM-10 T1: pronta` }), false);
  assert.equal(ehMensagemDoDono({ ...o, text: `oi ${PREFIXO_RELOGIO}` }), true);
  assert.equal(ehMensagemDoDono({ ...o, text: ` ${PREFIXO_RELOGIO}` }), true);
  assert.equal(ehMensagemDoDono({ ...o, text: PREFIXO_RELOGIO.slice(0, -1) }), true);
});
test('japarou-apos-aprendizado-e-mensagem: aprendizado, aprendizado.nada e dono.mensagem depois de loop.parar não o reabrem (ciclo parar ⇄ aprender)', () => {
  const parar: [TipoEvento, Record<string, unknown>] = ['loop.parar', { motivo: 'teto_rodadas', task: 'a' }];
  const g = { gatilho: { sessao: 's9', seq: 2 } };
  assert.equal(jaParou(diario(ini('a'), parar, ['aprendizado.nada', { ...g, motivo: 'nada' }])), true);
  assert.equal(jaParou(diario(ini('a'), parar, ['aprendizado', { tipo: 'E', status: 'M', ...g, evidencia: { eventos: [{ sessao: 's9', seq: 1 }] }, regra: 'r', entra_em: ['instantaneo'] }])), true);
  assert.equal(jaParou(diario(ini('a'), parar, ['dono.mensagem', { sha256: 'a'.repeat(64), chars: 3 }])), true);
  assert.equal(jaParou(diario(ini('a'), parar, ['dono.prompt', { sha256: 'a'.repeat(64), chars: 3 }])), true, 'a marca do hook prompt-dono.sh não reabre a parada (T22 c2)');
  assert.equal(jaParou(diario(ini('a'), parar, ['dono.mensagem', { sha256: 'a'.repeat(64), chars: 3 }], con('a'))), false);
});
test('marca-de-progresso-ignora-aprendizado-e-mensagem: não zeram a espera de nao_conseguiu', () => {
  const base = diario(ini('a'));
  const com = diario(ini('a'), ['dono.mensagem', { sha256: 'a'.repeat(64), chars: 3 }], ['aprendizado.nada', { gatilho: { sessao: 's9', seq: 1 }, motivo: 'x' }]);
  assert.equal(marcaDeProgresso(com), marcaDeProgresso(base));
});
test('texto-pendencia: texto único com tipo, sessão e seq; até 6 itens, depois `e mais N`; sem `aprender` cru', () => {
  const p = (n: number) => Array.from({ length: n }, (_, i) => ({ tipo: 'parar', sessao: 's0', seq: i + 1 }));
  assert.equal(
    textoPendencia([{ tipo: 'review', sessao: 's0', seq: 3 }]),
    'gabarito: aprendizado pendente: feche antes de despachar (review s0:3). Feche com `loop.mjs aprendizado <E|A> D --regra <t> --entra-em <a> --gatilho <sessao:seq> --eventos <sessao:seq>`, `loop.mjs aprendizado <E|A> M --regra <t> --entra-em <a> --gatilho <sessao:seq>` ou `loop.mjs aprendizado nada --gatilho <sessao:seq> --motivo <t>`. Só o revisor passa.',
  );
  assert.match(textoPendencia(p(6)), /\(parar s0:1, parar s0:2, parar s0:3, parar s0:4, parar s0:5, parar s0:6\)\./);
  assert.match(textoPendencia(p(9)), /parar s0:6, e mais 3\)\./);
  assert.doesNotMatch(textoPendencia(p(2)), /\baprender\b/);
  assert.doesNotMatch(textoPendencia(p(2)), /…/, 'comando inteiro, sem elipse (como o Stop)');
  assert.doesNotMatch(textoPendencia(p(2)), /encerre o turno/);
  assert.equal(textoPendenciaNaoVerificada('diário fora de ordem'), 'gabarito: não consegui verificar pendência de aprendizado (diário fora de ordem). Sem despacho novo; só o revisor passa.');
});

// ponte `mensagem` (node real, dist real)
const todosOsArquivos = (raiz: string): string[] => readdirSync(raiz, { withFileTypes: true }).flatMap((x) => (x.isDirectory() ? todosOsArquivos(join(raiz, x.name)) : [join(raiz, x.name)]));
const sha = (t: string) => createHash('sha256').update(t, 'utf8').digest('hex');
test('ponte-mensagem-ausente-x-corrompida: sem events.dono.jsonl grava seq 1; cadeia quebrada ⇒ ok:false e nada novo', () => {
  const { d, dir, arq } = diarioDe([ini('a')]);
  const ok = ponte({ op: 'mensagem', dir, cwd: d, texto: 'oi' }, d);
  assert.equal(ok.ok, true);
  const dono = readFileSync(join(dir, 'events.dono.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(dono.length, 1);
  assert.equal(dono[0].seq, 1);
  assert.equal(dono[0].tipo, 'dono.mensagem');
  assert.equal(dono[0].sessao, 'dono');
  assert.equal(dono[0].agente, 'dono');
  assert.deepEqual(dono[0].dados, { sha256: sha('oi'), chars: 2 });
  // diário corrompido (hash_anterior quebrado): a ponte recusa e não escreve
  const ls = readFileSync(arq, 'utf8').split('\n');
  const o = JSON.parse(ls[0]); o.hash_anterior = '0'.repeat(64); ls[0] = JSON.stringify(o);
  const o2 = { ...o, seq: 2, hash_anterior: '1'.repeat(64) };
  writeFileSync(arq, [JSON.stringify(o), JSON.stringify(o2), ''].join('\n'));
  const antes = readFileSync(join(dir, 'events.dono.jsonl'), 'utf8');
  const r = ponte({ op: 'mensagem', dir, cwd: d, texto: 'outra' }, d);
  assert.deepEqual(r, { ok: false, erro: 'mensagem não gravada' });
  assert.equal(readFileSync(join(dir, 'events.dono.jsonl'), 'utf8'), antes);
});
test('ponte-mensagem-sentinela-em-nenhum-arquivo: o texto não vai a nenhum arquivo sob .harness/ (events, lock, tmp)', () => {
  const { d, dir } = diarioDe([ini('a')]);
  const sentinela = `SENTINELA-T10-${Math.random().toString(36).slice(2)}`;
  assert.equal(ponte({ op: 'mensagem', dir, cwd: d, texto: `${sentinela} segredo` }, d).ok, true);
  const arquivos = todosOsArquivos(join(d, '.harness'));
  assert.ok(arquivos.some((a) => a.endsWith('events.dono.jsonl')));
  for (const a of arquivos) assert.ok(!readFileSync(a, 'utf8').includes(sentinela), a);
});
test('ponte-mensagem-canario-grava-hash: texto com segredo grava só o hash (o canário não roda sobre o texto)', () => {
  const { d, dir } = diarioDe([ini('a')]);
  const texto = `ghp_${'a'.repeat(30)}`;
  const r = ponte({ op: 'mensagem', dir, cwd: d, texto }, d);
  assert.equal(r.ok, true);
  const l = ponte({ op: 'ler', dir }, d).eventos.filter((e: Evento) => e.tipo === 'dono.mensagem');
  assert.equal(l.length, 1);
  assert.deepEqual(l[0].dados, { sha256: sha(texto), chars: texto.length });
});
test('ponte-mensagem-hash-cru-e-chars-utf16: o hash é do texto cru (sem trim) e chars conta unidades UTF-16', () => {
  const { d, dir } = diarioDe([ini('a')]);
  const texto = ' a😀 ';
  assert.equal(ponte({ op: 'mensagem', dir, cwd: d, texto }, d).ok, true);
  const e = ponte({ op: 'ler', dir }, d).eventos.find((x: Evento) => x.tipo === 'dono.mensagem');
  assert.deepEqual(e.dados, { sha256: sha(' a😀 '), chars: 5 });
  assert.notEqual(e.dados.sha256, sha('a😀'));
});
test('ponte-mensagem-texto-invalido: não string ⇒ ok:false com erro fixo e nada gravado', () => {
  const { d, dir } = diarioDe([ini('a')]);
  for (const texto of [undefined, null, 7, ['x'], { a: 1 }]) {
    assert.deepEqual(ponte({ op: 'mensagem', dir, cwd: d, texto }, d), { ok: false, erro: 'texto inválido' });
  }
  assert.equal(existsSync(join(dir, 'events.dono.jsonl')), false);
});
test('ponte-mensagem-pasta-ausente-nao-grava: sem a pasta da entrega nada é criado nem inventado', () => {
  const d = repoTemp();
  const dir = join(d, '.harness', 'entregas', 'PBI-7');
  assert.deepEqual(ponte({ op: 'mensagem', dir, cwd: d, texto: 'oi' }, d), { ok: false, erro: 'mensagem não gravada' });
  assert.equal(existsSync(dir), false);
});

// ponte `instantaneo` com aprendizados
const aprendizadoEv = (regra: string, extra: Record<string, unknown> = {}) => ({ tipo: 'E', status: 'D', gatilho: null, evidencia: { eventos: [{ sessao: 's9', seq: 1 }] }, regra, entra_em: ['instantaneo'], ...extra });
function comAprendizados(regras: string[]) {
  const { d, dir } = diarioDe([ini('a')]);
  for (const r of regras) assert.equal(ponte({ op: 'append', dir, cwd: d, sessao: 'aprendiz', ev: { agente: 'orquestrador', tipo: 'aprendizado', dados: aprendizadoEv(r) } }, d).ok, true);
  return { d, dir };
}
test('ponte-instantaneo-com-aprendizados-e-aviso: o bloco de aprendizados D da árvore entra e a entrega vizinha corrompida vira linha de aviso', () => {
  const { d, dir } = comAprendizados(['rode o build antes do teste']);
  const viz = join(d, '.harness', 'entregas', 'PBI-8');
  mkdirSync(viz, { recursive: true });
  writeFileSync(join(viz, 'events.s1.jsonl'), 'lixo\n');
  const i = ponte({ op: 'instantaneo', dir }, d);
  assert.equal(i.ok, true);
  assert.match(i.texto, /Aprendizados \(1\):/);
  assert.match(i.texto, /E rode o build antes do teste/);
  assert.match(i.texto, /Aprendizados: 1 entrega\(s\) ilegível\(is\)/);
  assert.equal(i.avisos, undefined);
});
test('ponte-instantaneo-sem-aprendizados-igual-ao-de-antes: sem D e sem aviso, nenhum bloco', () => {
  const { d, dir } = diarioDe([ini('a')]);
  const i = ponte({ op: 'instantaneo', dir }, d);
  assert.doesNotMatch(i.texto, /Aprendizados/);
});
test('ponte-instantaneo-aprendizado-js-quebrado-segue: aprendizado.js PRESENTE e quebrado (sintaxe inválida, throw no topo) ou ausente tira só o bloco; ok:true com avisos, nunca ok:false', () => {
  const { d, dir } = comAprendizados(['rode o build antes do teste']);
  const url = 'file://' + encodeURI(join(GATES, 'dist', 'diario.js'));
  const variantes: Record<string, string | null> = {
    'sintaxe-invalida': 'export const x = ;\n',
    'throw-no-topo': "throw new Error('quebrou no import');\nexport const x = 1;\n",
    ausente: null,
  };
  for (const [nome, conteudo] of Object.entries(variantes)) {
    const arq = join(d, `${nome}.js`);
    if (conteudo !== null) { writeFileSync(arq, conteudo); assert.ok(existsSync(arq), `${nome} presente`); } else assert.ok(!existsSync(arq), `${nome} ausente`);
    const quebrado = 'file://' + encodeURI(arq);
    const r = spawnSync('node', ['--input-type=module', '-e', codigoPonte(url, undefined, quebrado)], { input: JSON.stringify({ op: 'instantaneo', dir }), encoding: 'utf8', cwd: d });
    assert.equal(r.status, 0, `${nome}: ${r.stderr}`);
    const o = JSON.parse(r.stdout);
    assert.equal(o.ok, true, nome);
    assert.deepEqual(o.avisos, ['aprendizados indisponíveis'], nome);
    assert.match(o.texto, /^Diário: /, nome);
    assert.doesNotMatch(o.texto, /Aprendizados \(/, nome);
    // as outras ops seguem de pé com o import quebrado
    const l = spawnSync('node', ['--input-type=module', '-e', codigoPonte(url, undefined, quebrado)], { input: JSON.stringify({ op: 'ler', dir }), encoding: 'utf8', cwd: d });
    assert.equal(JSON.parse(l.stdout).ok, true, nome);
  }
});
test('ponte-instantaneo-cheio-ate-3200: 30 aprendizados D de 300 caracteres e muitos eventos ainda cabem em INSTANTANEO_MAX e o pouso não vira sem_pouso', () => {
  const { d, dir } = comAprendizados(Array.from({ length: 30 }, (_, i) => `${i}`.padEnd(300, 'x')));
  for (let i = 0; i < 40; i++) ponte({ op: 'append', dir, cwd: d, sessao: 's9', ev: { agente: 'orquestrador', tipo: 'sessao.pouso', dados: { percent: 60, x: 50 } } }, d);
  const i = ponte({ op: 'instantaneo', dir }, d);
  assert.equal(i.ok, true);
  assert.ok(i.texto.length <= INSTANTANEO_MAX, String(i.texto.length));
  assert.ok(textoRetomada(i.texto) !== null);
});

// ---- r2 (T10): erro da ponte sem eco do stdin e costura mod real ⇒ ponte real ⇒ diário ----
test('ponte-stdin-invalido-erro-fixo-sem-eco: JSON.parse que falha devolve `pedido inválido` e nenhum trecho do stdin', () => {
  const d = repoTemp();
  const url = 'file://' + encodeURI(join(GATES, 'dist', 'diario.js'));
  const sentinela = `SENTINELA-STDIN-${Math.random().toString(36).slice(2)}`;
  const entradas = [
    `{"op":"mensagem","texto":${sentinela}ghp_${'Z'.repeat(36)}}`, // valor sem aspas
    `{"op":"mensagem","texto":"${sentinela} ghp_${'Z'.repeat(36)}`, // string não terminada
    `{"op":"mensagem" "texto":"${sentinela}"}`, // vírgula faltando
    `${sentinela}`, // não é JSON
    '',
  ];
  for (const entrada of entradas) {
    const r = spawnSync('node', ['--input-type=module', '-e', codigoPonte(url)], { input: entrada, encoding: 'utf8', cwd: d });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout), { ok: false, erro: 'pedido inválido' }, entrada.slice(0, 30));
    assert.ok(!r.stdout.includes(sentinela) && !r.stdout.includes('ghp_') && !r.stderr.includes(sentinela), 'a saída não cita o stdin');
  }
});

/** Host mínimo do mod (o `$` da fumaça-loop): REAIS são o mod `gabarito.mjs`, a ponte (`node` + `dist/diario.js`) e o git; só o host é simulado. */
async function modReal(raiz: string, percent: number | null) {
  const { register } = await import(pathToFileURL(join(PLUGIN, 'mod', 'gabarito.mjs')).href);
  const H: Record<string, (...a: unknown[]) => Promise<any>> = {};
  register((ev: string, a: unknown, b: unknown) => { H[ev] = (b ?? a) as (...a: unknown[]) => Promise<any>; });
  const agendados: (() => unknown)[] = [];
  const avisos: string[] = [];
  const mundo = { percent };
  const $ = {
    plugin: { root: PLUGIN },
    session: { root: async () => raiz, repo: async () => ({ root: raiz }), id: async () => 'S1', usage: async () => ({ context: mundo.percent === null ? {} : { percent: mundo.percent } }) },
    env: { get: async (k: string) => (k === 'GABARITO_POUSO_X' ? '50' : undefined) },
    store: { get: async () => undefined, set: async () => {}, delete: async () => {} },
    ui: { toast: async (t: string) => { avisos.push(t); }, log: () => {} },
    process: { run: async (argv: string[], op: { cwd?: string; stdin?: string } = {}) => { const r = spawnSync(argv[0], argv.slice(1), { cwd: op.cwd, input: op.stdin, encoding: 'utf8' }); return { exitCode: r.status, stdout: r.stdout, stderr: r.stderr }; } },
    fs: { exists: async (p: string) => existsSync(p), write: async () => {} },
    clock: { now: async () => Date.now(), after: (_ms: number, fn: () => unknown) => { agendados.push(fn); }, every: () => {} },
    command: { register: async () => {}, run: async () => {} },
    prompt: { submit: async () => ({}) },
    agent: { list: async () => [] },
  };
  await H['session.start']($, { isInteractive: true }, async (e: unknown) => e);
  const drenar = async () => { while (agendados.length > 0) { await agendados.shift()!(); await new Promise((r) => setTimeout(r, 50)); } await new Promise((r) => setTimeout(r, 300)); };
  return { H, $, drenar, avisos, mundo };
}
test('costura-mensagem-do-dono: prompt.submit do composer no mod real grava events.dono.jsonl na pasta da entrega (nunca na raiz) e o Agent seguinte NÃO é negado pela pendência dono (FIEL-2 b)', async () => {
  const base = mkdtempSync(join(tmpdir(), 'gm-costura-dono-'));
  const repo = join(base, 'repo');
  montarRepo(repo, join(aqui, 'fumaca-loop', 'planos', 'uma.json'));
  const raiz = realpathSync(repo);
  spawnSync('git', ['config', 'user.email', 'costura@teste.local'], { cwd: raiz });
  const dir = join(raiz, '.harness', 'entregas', 'GM-99');
  const { H, $, drenar, mundo } = await modReal(raiz, 6);
  const sentinela = `SENTINELA-COSTURA-${Math.random().toString(36).slice(2)}`;
  const texto = `${sentinela} ghp_${'b'.repeat(36)}`;
  const r = await H['prompt.submit']($, { origin: { kind: 'composer' }, command: null, isMeta: false, text: texto }, async (e: unknown) => e);
  assert.ok((r as { text: string }).text.startsWith(sentinela), 'o prompt do dono segue intacto');
  await drenar();
  // diário: exatamente 1 dono.mensagem, na pasta da entrega certa, só com hash e tamanho
  const arq = join(dir, 'events.dono.jsonl');
  assert.ok(existsSync(arq), 'events.dono.jsonl na pasta da entrega');
  const dono = readFileSync(arq, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(dono.length, 1);
  assert.equal(dono[0].tipo, 'dono.mensagem');
  assert.equal(dono[0].sessao, 'dono');
  assert.equal(dono[0].agente, 'dono');
  assert.equal(dono[0].autor, 'costura@teste.local', 'o autor vem do git do cwd da sessão');
  assert.deepEqual(dono[0].dados, { sha256: sha(texto), chars: texto.length });
  // nunca na raiz do repositório nem solto em .harness/
  assert.ok(!existsSync(join(raiz, 'events.dono.jsonl')), 'nada na raiz do repositório');
  assert.ok(!existsSync(join(raiz, '.harness', 'events.dono.jsonl')), 'nada solto em .harness/');
  const todos = todosOsArquivos(join(raiz, '.harness')).filter((a) => a.endsWith('events.dono.jsonl'));
  assert.deepEqual(todos, [arq]);
  for (const a of todosOsArquivos(join(raiz, '.harness'))) assert.ok(!readFileSync(a, 'utf8').includes(sentinela), a);
  // com a mensagem `dono` aberta (única pendência) o Agent NÃO é negado, com percent presente ou nulo; a conversa não trava o trabalho
  const ok = async () => ({ ok: true });
  const a = await H['tool.call']($, { tool: 'Agent', subagent_type: 'gabarito-implementador' }, ok);
  assert.equal(a?.deny, undefined);
  assert.equal(a?.ok, true, 'o despacho segue pelo next');
  mundo.percent = null;
  const a2 = await H['tool.call']($, { tool: 'Agent', subagent_type: 'gabarito-implementador' }, ok);
  assert.equal(a2?.deny, undefined);
  assert.equal(a2?.ok, true);
  assert.equal((await H['tool.call']($, { tool: 'Agent', subagent_type: 'gabarito-revisor' }, ok)).ok, true);
});

// ---- GM-15 T35 (D-G11 b, e): pedido de /clear só com medição; "agora não" volta em +10 p.p. ----
import { AGORA_NAO_TETO, pedidoDeClear, rotuloAdiamentoClear } from '../src/pouso.ts';
{
  const T0 = Date.UTC(2026, 10, 16, 12, 0, 0);
  const ev = (seq: number, tipo: TipoEvento, dados: Record<string, unknown>, sessao = 'S1'): Evento =>
    ({ seq, ts: new Date(T0 + seq * 1000).toISOString(), autor: 't', sessao, agente: 'orquestrador', tipo, dados, hash_anterior: null } as Evento);
  const veredito = ev(1, 'review.veredito', { task: 'T1', veredito: 'APROVADO', rodada: 1, blocker: 0, major: 0 }, 'loop');
  const pouso = ev(2, 'sessao.pouso', {}, 'S1');
  const med = (percent: number | null) => ({ x: 50, agoraMs: T0 + 60_000, sessaoAtual: 'S1', leituras: percent === null ? [] : [{ sessao: 'S1', percent, fonte: 'mod', emMs: T0 + 59_000 }] });
  const adiar = (seq: number, percent: number) => ev(seq, 'dono.resposta', { pergunta: 'S1:2', rotulo: rotuloAdiamentoClear(percent) }, 'dono');

  test('sem-medicao-nao-pede-pouso (r.12, D-P13): sem leitura própria fresca nunca há pedido de /clear, nem com onboarding e o pouso gravado sem /clear', () => {
    assert.deepEqual(pedidoDeClear([veredito, pouso], true, med(null)), { pendente: false, adiado: false, id: null, percent: null });
    assert.equal(pedidoDeClear([veredito, pouso], true, undefined).pendente, false);
    // controle: com a leitura própria em 55 % (teto 50) o pedido existe, com o id do pouso
    assert.deepEqual(pedidoDeClear([veredito, pouso], true, med(55)), { pendente: true, adiado: false, id: 'S1:2', percent: 55 });
  });

  test('clear-agora-nao-volta-em-mais-10 (r.9): adiado em 55 % some até 64 % e volta em 65 %; o adiamento NÃO tira a pendência (o loop segue parado)', () => {
    assert.equal(rotuloAdiamentoClear(55).startsWith(AGORA_NAO_TETO.slice(0, -1)), true);
    assert.ok([...rotuloAdiamentoClear(100)].length <= 60);
    const evs = [veredito, pouso, adiar(3, 55)];
    assert.deepEqual(pedidoDeClear(evs, true, med(55)), { pendente: true, adiado: true, id: 'S1:2', percent: 55 });
    assert.equal(pedidoDeClear(evs, true, med(64)).adiado, true);
    assert.equal(pedidoDeClear(evs, true, med(65)).adiado, false);
    assert.equal(pedidoDeClear(evs, true, med(64)).pendente, true);
    // adiamento a outro pouso (id diferente) não adia este
    assert.equal(pedidoDeClear([veredito, pouso, ev(3, 'dono.resposta', { pergunta: 'S1:9', rotulo: rotuloAdiamentoClear(55) }, 'dono')], true, med(55)).adiado, false);
  });
}

// ---- GM-23 T2 (REQ-POU-3, #45 proposta 2): o instantâneo do pouso cita a task no teto ----
const FRASE_TETO = (t: string) => `${t} no teto, liberação pela Sombra oferecida`;
const REF_ORIGIN = ['refs', 'remotes', 'origin'].join('/');
function comOriginT2(d: string, cfg: Record<string, unknown>) {
  const blob = spawnSync('git', ['hash-object', '-w', '--stdin'], { cwd: d, input: JSON.stringify(cfg), encoding: 'utf8' }).stdout.trim();
  const arvore = spawnSync('git', ['mktree'], { cwd: d, input: `100644 blob ${blob}\tharness.config.json\n`, encoding: 'utf8' }).stdout.trim();
  const commit = gitT(d, 'commit-tree', arvore, '-m', 'origin');
  gitT(d, 'update-ref', `${REF_ORIGIN}/main`, commit);
  gitT(d, 'symbolic-ref', `${REF_ORIGIN}/HEAD`, `${REF_ORIGIN}/main`);
}
/** Entrega PBI-7 com `T1` no teto de rodadas (2 vereditos REPROVADO, o 2º com major) e o `plano.json` gravado. */
function entregaNoTeto(libera: boolean | null, taskNoTeto = true) {
  const itens: [TipoEvento, Record<string, unknown>][] = [ini('T1'), con('T1'), ver('T1', 'REPROVADO', 1)];
  if (taskNoTeto) itens.push(['task.iniciada', { task: 'T1', papel: 'correcao' }], con('T1'), ver('T1', 'REPROVADO', 2));
  const { d, dir } = diarioDe(itens);
  writeFileSync(join(dir, 'plano.json'), JSON.stringify({ entrega: 'PBI-7', tasks: [{ id: 'T1', deps: [], arquivos: ['a.ts'] }] }));
  if (libera !== null) comOriginT2(d, { sombra: { libera_teto: libera } });
  return { d, dir };
}
test('instantaneo-cita-teto (REQ-POU-3): task em parar teto_rodadas com a Sombra decidindo ⇒ o texto de retomada traz "<task> no teto, liberação pela Sombra oferecida"', () => {
  const { d, dir } = entregaNoTeto(true);
  const i = ponte({ op: 'instantaneo', dir }, d);
  assert.equal(i.ok, true, JSON.stringify(i));
  assert.ok(i.texto.split('\n').includes(FRASE_TETO('T1')), i.texto);
  assert.ok(textoRetomada(i.texto) !== null, 'a frase cabe no teto do prompt de retomada');
  assert.ok(i.texto.length <= INSTANTANEO_MAX);
  assert.equal(i.avisos, undefined);
});
test('instantaneo-sem-teto-igual (REQ-POU-3, regressão): sem task no teto, com a flag desligada, sem a flag ou sem origin, o texto é byte a byte o de antes', () => {
  const ref = entregaNoTeto(null, false);
  const base = ponte({ op: 'instantaneo', dir: ref.dir }, ref.d);
  assert.doesNotMatch(base.texto, /no teto/);
  const semTeto = entregaNoTeto(true, false); // flag ligada, mas ninguém no teto
  const semTs = (t: string) => t.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'TS');
  assert.equal(semTs(ponte({ op: 'instantaneo', dir: semTeto.dir }, semTeto.d).texto), semTs(base.texto));
  // no teto, mas a Sombra NÃO decide (flag desligada em origin, ou sem origin): é parada do dono, o texto não promete a Sombra
  for (const libera of [false, null]) {
    const { d, dir } = entregaNoTeto(libera);
    const sem = ponte({ op: 'instantaneo', dir }, d);
    assert.doesNotMatch(sem.texto, /liberação pela Sombra oferecida/, `libera=${libera}`);
  }
});
test('instantaneo-teto-plano-ilegivel-igual (REQ-POU-3): plano.json ilegível não cita nem derruba o instantâneo; o texto cheio demais não ganha a frase e segue virando prompt', () => {
  const { d, dir } = entregaNoTeto(true);
  const plano = join(dir, 'plano.json');
  const conteudo = readFileSync(plano, 'utf8');
  writeFileSync(plano, '{');
  const ilegivel = ponte({ op: 'instantaneo', dir }, d);
  assert.equal(ilegivel.ok, true);
  assert.doesNotMatch(ilegivel.texto, /liberação pela Sombra oferecida/);
  writeFileSync(plano, conteudo);
  const aprendizados = Array.from({ length: 60 }, (_, k) => aprendizadoEv(`regra longa número ${k} `.repeat(4)));
  for (const a of aprendizados) assert.equal(ponte({ op: 'append', dir, cwd: d, sessao: 'aprendiz', ev: { agente: 'orquestrador', tipo: 'aprendizado', dados: a } }, d).ok, true);
  const cheio = ponte({ op: 'instantaneo', dir }, d);
  assert.ok(cheio.texto.length <= INSTANTANEO_MAX, String(cheio.texto.length));
  assert.ok(textoRetomada(cheio.texto) !== null);
});

test('citarTeto (REQ-POU-3): sem task o texto é o mesmo; a frase vai ao fim, uma vez por task; só entra se o prompt de retomada ainda couber em INSTANTANEO_MAX', () => {
  assert.equal(linhaDoTeto('T7'), 'T7 no teto, liberação pela Sombra oferecida');
  assert.equal(citarTeto('a\nb', []), 'a\nb');
  assert.equal(citarTeto('a\nb', ['T7']), 'a\nb\nT7 no teto, liberação pela Sombra oferecida');
  assert.equal(citarTeto('', ['T7']), linhaDoTeto('T7'));
  assert.equal(citarTeto(citarTeto('a', ['T7']), ['T7']), 'a\n' + linhaDoTeto('T7'), 'a mesma task não repete');
  assert.equal(citarTeto('a', ['T7', 'T8']), `a\n${linhaDoTeto('T7')}\n${linhaDoTeto('T8')}`);
  const cabe = 'x'.repeat(INSTANTANEO_MAX - linhaDoTeto('T7').length - 1);
  assert.equal(citarTeto(cabe, ['T7']).length, INSTANTANEO_MAX, 'cabe exatamente');
  assert.ok(textoRetomada(citarTeto(cabe, ['T7'])) !== null);
  assert.equal(citarTeto(cabe + 'y', ['T7']), cabe + 'y', 'um caractere a mais: a frase não entra e o texto fica como estava');
  assert.equal(citarTeto('a', ['']), 'a', 'task vazia não vira frase');
});

// ================= GM-26 T2 (REQ-TOK-1, REQ-POU-1): o limite em tokens numa função só =================
// Mutações T2d a T2f: test/mutacoes/gm26-t2.json (T2d `situacao-da-base-alta`, T2e `limite-x-da-leitura-vale`, T2f `suja-com-veredito-exige-decidida`).
const K = 1000;
const AGORA = Date.parse('2026-12-17T12:00:00.000Z');
const evT = (tipo: TipoEvento, dados: Record<string, unknown>, sessao: string, seq: number, ts = new Date(AGORA - 3_600_000 + seq * 1000).toISOString()): Evento =>
  ({ seq, ts, autor: 'a', sessao, agente: 'o', tipo, dados, hash_anterior: null });
const baseAltaEv = (sessao: string, seq: number): Evento => evT('contexto.base_alta', { base: 140 * K, limite: 150 * K, janela: 200 * K }, sessao, seq);
const lei = (o: Partial<Leitura> = {}): Leitura => ({ sessao: 's1', percent: 0, fonte: 'mod', emMs: AGORA - 5_000, ...o });
const medicaoDe = (leituras: Leitura[], o: Partial<Medicao> = {}): Medicao => ({ x: 50, agoraMs: AGORA, sessaoAtual: 's1', leituras, ...o });
/** A fronteira atual consumida: task, veredito e pouso (s1). */
const fronteira = (): Evento[] => [
  evT('task.iniciada', { task: 'a', papel: 'implementador' }, 's1', 1),
  evT('task.concluida', { task: 'a', sha: 'abc' }, 's1', 2),
  evT('review.veredito', { task: 'a', veredito: 'APROVADO', rodada: 1, major: 0, blocker: 0 }, 's1', 3),
  evT('sessao.pouso', { percent: 60, x: 50 }, 's1', 4),
];

test('leitura-antiga-segue-valida: o arquivo sem tokens, janela e aguardando segue valendo, só com a porcentagem; os campos novos são lidos', () => {
  const em = new Date(AGORA).toISOString();
  const antiga = lerLeitura('s1', JSON.stringify({ percent: 40, fonte: 'mod', em }));
  assert.deepEqual(antiga, { sessao: 's1', percent: 40, fonte: 'mod', emMs: AGORA });
  assert.deepEqual(comLimite(antiga as Leitura, 50, CONTEXTO_PADRAO), { sessao: 's1', percent: 40, fonte: 'mod', emMs: AGORA, x: 50 }, 'sem tokens: a porcentagem do chamador');
  const nova = lerLeitura('s1', JSON.stringify({ percent: 40, fonte: 'mod', em, tokens: 107 * K, janela: 200 * K, aguardando: false }));
  assert.deepEqual(nova, { sessao: 's1', percent: 40, fonte: 'mod', emMs: AGORA, tokens: 107 * K, janela: 200 * K, aguardando: false });
  assert.equal(lerLeitura('s1', JSON.stringify({ percent: 40, fonte: 'mod', em, aguardando: true }))?.aguardando, true);
  // campo novo PRESENTE e fora da forma é arquivo corrompido (ausente ≠ corrompido): sem leitura
  for (const ruim of [{ tokens: '107' }, { tokens: -1 }, { tokens: null }, { janela: 0 }, { janela: 'x' }, { aguardando: 'sim' }]) {
    assert.equal(lerLeitura('s1', JSON.stringify({ percent: 40, fonte: 'mod', em, ...ruim })), null, JSON.stringify(ruim));
  }
});

test('lerLeitura-aguardando-sem-percent-e-medindo (GM-26 T5 r1, MAJOR 4): a regra "medindo" mora aqui, para o CLI, o Stop e o painel; percent torto ou aguardando falso sem percent seguem corrompidos', () => {
  const em = new Date(AGORA).toISOString();
  const medindo = lerLeitura('s1', JSON.stringify({ aguardando: true, fonte: 'mod', em }));
  assert.deepEqual(medindo, { sessao: 's1', percent: 0, fonte: 'mod', emMs: AGORA, aguardando: true }, 'medindo é leitura com aguardando, nunca "sem leitura"');
  assert.equal(comLimite(medindo as Leitura, 50, CONTEXTO_PADRAO).x, X_NUNCA, 'a leitura medindo nunca é limite');
  // com a leitura medindo a sessão tem leitura própria (não é "sem leitura"): noTeto falso
  assert.equal(noTeto({ x: 50, agoraMs: AGORA, sessaoAtual: 's1', leituras: [medindo as Leitura] }), false);
  for (const ruim of [
    { aguardando: false, fonte: 'mod', em },
    { fonte: 'mod', em },
    { aguardando: 'sim', fonte: 'mod', em },
    { aguardando: true, percent: 'x', fonte: 'mod', em },
    { aguardando: true, percent: null, fonte: 'mod', em },
    { aguardando: true, percent: 101, fonte: 'mod', em },
    { aguardando: true, fonte: 'mod', em: 'x' },
    { aguardando: true, fonte: 7, em },
    { aguardando: true, tokens: 'x', fonte: 'mod', em },
  ]) assert.equal(lerLeitura('s1', JSON.stringify(ruim)), null, JSON.stringify(ruim));
  // com percent, o percent vale (a leitura parcial com valor)
  assert.equal(lerLeitura('s1', JSON.stringify({ aguardando: true, percent: 33, fonte: 'mod', em }))?.percent, 33);
});

test('comLimite: com tokens o x e o percent saem exatos pela função única; aguardando põe X_NUNCA; o x do chamador vale sem tokens', () => {
  assert.equal(X_NUNCA, 101);
  // 1 milhão, 150 mil: limite 200 mil = 20 %, medida 15 %
  const a = comLimite(lei({ percent: 15, tokens: 150 * K, janela: 1000 * K }), 50, CONTEXTO_PADRAO);
  assert.equal(a.x, 20);
  assert.equal(a.percent, 15);
  // 200 mil, base 107 mil: limite 150 mil = 75 %
  const b = comLimite(lei({ percent: 54, tokens: 108 * K, janela: 200 * K, base: 107 * K }), 50, CONTEXTO_PADRAO);
  assert.equal(b.x, 75);
  assert.equal(b.percent, 54);
  assert.equal(b.base, 107 * K, 'os campos da leitura seguem');
  // percent exato, não o arredondado do motor
  assert.equal(comLimite(lei({ percent: 12, tokens: 123_456, janela: 1000 * K }), 50, CONTEXTO_PADRAO).percent, 12.3456);
  // aguardando (1º turno, leitura parcial): nunca no limite, percent como veio
  const c = comLimite(lei({ percent: 90, tokens: 180 * K, janela: 200 * K, aguardando: true }), 50, CONTEXTO_PADRAO);
  assert.equal(c.x, X_NUNCA);
  assert.equal(c.percent, 90);
  // sem janela: o x do chamador
  assert.equal(comLimite(lei({ percent: 30, tokens: 60 * K }), 35, CONTEXTO_PADRAO).x, 35);
});

test('limite-x-da-leitura-vale: noTeto, pousoPendente, pedidoDeClear e o fechamento por retomada comparam com o x da leitura, não com o do chamador (T2e)', () => {
  const ev1 = fronteira();
  assert.equal(pousoDaFronteira(ev1), true, 'guarda do cenário');
  // a leitura traz x 20 (1 milhão: 200 mil): 25 % já passou do limite, mesmo com o chamador em 50
  const noLimite = medicaoDe([lei({ percent: 25, x: 20 })]);
  assert.equal(noTeto(noLimite), true);
  assert.equal(pousoPendente(ev1, true, noLimite).pendente, true);
  assert.equal(pedidoDeClear(ev1, true, noLimite).pendente, true);
  // a leitura traz X_NUNCA (aguardando): 60 % não é limite, mesmo com o chamador em 50
  const medindo = medicaoDe([lei({ percent: 60, x: X_NUNCA })]);
  assert.equal(noTeto(medindo), false);
  assert.equal(pousoPendente(ev1, true, medindo).pendente, false);
  assert.equal(pedidoDeClear(ev1, true, medindo).pendente, false);
  // sem x na leitura vale o do chamador (leitura antiga)
  assert.equal(noTeto(medicaoDe([lei({ percent: 49 })])), false);
  assert.equal(noTeto(medicaoDe([lei({ percent: 50 })])), true);
  // fecha por retomada só se a leitura da sessão nova estiver abaixo do x DELA: 25 % com x 20 não fecha; 15 % fecha
  const pouso = [evT('sessao.pouso', { percent: null, x: 50 }, 'sA', 1)];
  const retomada = [...pouso, evT('sessao.retomada', { via: 'mod', chars: 10 }, 'sB', 5)];
  const med = (l: Leitura) => medicaoDe([l], { sessaoAtual: 'sC' });
  assert.equal(pousoPendente(retomada, true, med(lei({ sessao: 'sB', percent: 25, x: 20 }))).pendente, true, 'acima do x da leitura: não fecha');
  assert.equal(pousoPendente(retomada, true, med(lei({ sessao: 'sB', percent: 15, x: 20 }))).pendente, false, 'abaixo do x da leitura: fecha');
});

test('adiamento-volta-proporcional: o "agora não" volta em x/5 pontos, não em 10 fixos (com X 50 continuam 10; em 1 milhão são 40 mil tokens)', () => {
  assert.equal(VOLTA_DO_CLEAR_PP, 10);
  const ev1 = fronteira();
  const id = 's1:4';
  const adiado = (percent: number): Evento => evT('dono.resposta', { pergunta: id, rotulo: rotuloAdiamentoClear(percent) }, 'dono', 1);
  // X 50 (janela de 200 mil): adiado em 55 %, volta em 65 %
  const p50 = (percent: number) => pedidoDeClear([...ev1, adiado(55)], true, medicaoDe([lei({ percent, x: 50 })]));
  assert.equal(p50(64.9).adiado, true);
  assert.equal(p50(65).adiado, false);
  // X 20 (janela de 1 milhão, limite 200 mil): adiado em 22 %, volta em 26 % (40 mil tokens), não em 32 %
  const p20 = (percent: number) => pedidoDeClear([...ev1, adiado(22)], true, medicaoDe([lei({ percent, x: 20 })]));
  assert.equal(p20(25.9).adiado, true);
  assert.equal(p20(26).adiado, false);
  assert.equal(p20(26).pendente, true, 'adiado ou não, a pendência segue');
});

test('tentativas-so-da-sessao: com a sessão só contam os pousos dela, sem depender de sessao.inicio; três pousos de conversas em dias diferentes não tiram o quarto', () => {
  const dia = (d: number, h = 10) => new Date(Date.UTC(2026, 11, d, h)).toISOString();
  const eventos = [
    evT('sessao.pouso', { percent: 60, x: 50 }, 'sA', 1, dia(1)),
    evT('sessao.pouso', { percent: 60, x: 50 }, 'sB', 1, dia(2)),
    evT('sessao.pouso', { percent: 60, x: 50 }, 'sC', 1, dia(3)),
    evT('sessao.pouso.tentativa', { n: 2 }, 'sC', 2, dia(3, 11)),
  ];
  assert.equal(tentativasDoPouso(eventos).n, 4, 'sem a sessão: o comportamento antigo, todos');
  assert.deepEqual(tentativasDoPouso(eventos, 'sC'), { n: 2, ultimoMs: Date.parse(dia(3, 11)) });
  assert.deepEqual(tentativasDoPouso(eventos, 'sA'), { n: 1, ultimoMs: Date.parse(dia(1)) });
  assert.deepEqual(tentativasDoPouso(eventos, 'sD'), { n: 0, ultimoMs: null }, 'a quarta conversa começa do zero');
  // o veredito ainda corta: pouso da sessão antes do veredito não conta
  const comVeredito = [...eventos, evT('review.veredito', { task: 'a', veredito: 'APROVADO', rodada: 1, major: 0, blocker: 0 }, 'sC', 3, dia(4))];
  assert.equal(tentativasDoPouso(comVeredito, 'sC').n, 0);
  assert.equal(tentativasDoPouso(null, 'sC').n, 0);
});

test('situacao-da-base-alta: sem evento segue; o 1º limpa; o 2º seguido para; evento de task entre eles limpa de novo; evento de outra sessão não é meu', () => {
  assert.equal(situacaoDaBaseAlta([], 'sA'), 'seguir');
  assert.equal(situacaoDaBaseAlta([baseAltaEv('sA', 1)], null), 'seguir');
  // 1º
  assert.equal(situacaoDaBaseAlta([baseAltaEv('sA', 1)], 'sA'), 'limpar');
  // evento de outra sessão: para a sessão que não o gravou, segue
  assert.equal(situacaoDaBaseAlta([baseAltaEv('sA', 1)], 'sB'), 'seguir');
  // 2º seguido (a conversa seguinte é outra sessão): para; a anterior segue limpando
  const dois = [baseAltaEv('sA', 1), evT('sessao.pouso', { percent: 70, x: 75 }, 'sA', 2), evT('sessao.inicio', { origem: 'clear' }, 'sB', 1), baseAltaEv('sB', 2)];
  assert.equal(situacaoDaBaseAlta(dois, 'sB'), 'parar');
  assert.equal(situacaoDaBaseAlta(dois, 'sA'), 'limpar');
  // evento de task entre os dois (qualquer dos tipos de task): a repetição não vale, limpa de novo (T2d: parar na 1ª falha aqui)
  for (const tipo of TIPOS_DE_TASK) {
    const entre = [baseAltaEv('sA', 1), evT(tipo as TipoEvento, { task: 'a' }, 'sB', 1), baseAltaEv('sB', 2)];
    assert.equal(situacaoDaBaseAlta(entre, 'sB'), 'limpar', tipo);
  }
  // evento que não é de task entre os dois não quebra a repetição
  const custo = [baseAltaEv('sA', 1), evT('custo.medicao', { input_tokens: 1 }, 'sB', 1), baseAltaEv('sB', 2)];
  assert.equal(situacaoDaBaseAlta(custo, 'sB'), 'parar');
  // diário fora de ordem não vira parada nem pouso: segue (o diário inválido tem a sua própria parada)
  assert.equal(situacaoDaBaseAlta([baseAltaEv('sA', 2), baseAltaEv('sA', 2)], 'sA'), 'seguir');
});

const lt = (o: Partial<Leitura> = {}): Leitura => lei({ percent: 40, tokens: 400 * K, janela: 1000 * K, ...o });
const comVeredito = (...mais: Evento[]): Evento[] => [...fronteira().slice(0, 3), ...mais];

test('contexto-tabela: a primeira linha que casa decide o percent, o x e os campos da decisão', () => {
  // 1. sem leitura própria fresca
  assert.deepEqual(contextoDaDecisao(fronteira(), 's1', null, 50, CONTEXTO_PADRAO), { percent: null, x: 50, suja: false, exigeDecidida: false, baseAlta: null, aviso: null });
  // 2. aguardando (1º turno, leitura parcial): percent nulo, x nunca, sem aviso de falta de tokens
  assert.deepEqual(contextoDaDecisao(fronteira(), 's1', lt({ aguardando: true }), 50, CONTEXTO_PADRAO), { percent: null, x: X_NUNCA, suja: false, exigeDecidida: false, baseAlta: null, aviso: null });
  assert.deepEqual(contextoDaDecisao(fronteira(), 's1', lei({ percent: 40, aguardando: true }), 50, CONTEXTO_PADRAO).aviso, null, 'nem sem tokens');
  // 3. base alta a limpar: percent exato, x = min(x, percent), sem veredito e sem `decidido`
  const alta = lt({ tokens: 140 * K, janela: 200 * K, base: 140 * K, percent: 70 });
  const r3 = contextoDaDecisao([baseAltaEv('s1', 1)], 's1', alta, 50, CONTEXTO_PADRAO);
  assert.equal(r3.percent, 70);
  assert.equal(r3.x, 70, 'min(75, 70): pousa agora');
  assert.equal(r3.suja, false);
  assert.equal(r3.exigeDecidida, false);
  assert.deepEqual(r3.baseAlta, { base: 140 * K, limite: 150 * K, janela: 200 * K, situacao: 'limpar' });
  assert.match(r3.aviso ?? '', /contexto\.teto_janela_pct/);
  // 3b. a base alta sai também do evento quando a leitura perdeu a base
  const semBase = contextoDaDecisao([baseAltaEv('s1', 1)], 's1', lt({ tokens: 140 * K, janela: 200 * K, percent: 70 }), 50, CONTEXTO_PADRAO);
  assert.deepEqual(semBase.baseAlta, { base: 140 * K, limite: 150 * K, janela: 200 * K, situacao: 'limpar' });
  // 4. base conhecida e nenhum veredito: a fronteira atual não pousa
  const boa = lt({ tokens: 120 * K, janela: 200 * K, base: 107 * K, percent: 60 });
  const r4 = contextoDaDecisao([evT('task.iniciada', { task: 'a', papel: 'implementador' }, 's1', 1)], 's1', boa, 50, CONTEXTO_PADRAO);
  assert.deepEqual(r4, { percent: null, x: 75, suja: false, exigeDecidida: false, baseAlta: null, aviso: null });
  // 5. demais: com veredito a mesma leitura vale, exata; base conhecida não é suja
  const r5 = contextoDaDecisao(comVeredito(), 's1', boa, 50, CONTEXTO_PADRAO);
  assert.deepEqual(r5, { percent: 60, x: 75, suja: false, exigeDecidida: false, baseAlta: null, aviso: null });
  // 5b. sem base: suja; sem `conversa.decidida` dela, exige
  const r5b = contextoDaDecisao([evT('task.iniciada', { task: 'a', papel: 'implementador' }, 's1', 1)], 's1', lt(), 50, CONTEXTO_PADRAO);
  assert.deepEqual(r5b, { percent: 40, x: 20, suja: true, exigeDecidida: true, baseAlta: null, aviso: null });
  // 6. parar: a base alta sai com a situação, e o percent segue a regra da fronteira
  const parar = [baseAltaEv('sA', 1), evT('sessao.inicio', { origem: 'clear' }, 's1', 1), baseAltaEv('s1', 2)];
  const r6 = contextoDaDecisao(parar, 's1', alta, 50, CONTEXTO_PADRAO);
  assert.equal(r6.baseAlta?.situacao, 'parar');
  assert.equal(r6.percent, null, 'base conhecida, nenhum veredito');
  const velho = fronteira().slice(0, 3).map((e) => ({ ...e, sessao: 'sZ', ts: new Date(AGORA - 7_200_000 + e.seq * 1000).toISOString() }));
  const r6b = contextoDaDecisao([...velho, ...parar], 's1', alta, 50, CONTEXTO_PADRAO);
  assert.equal(r6b.baseAlta?.situacao, 'parar', 'o veredito anterior às duas bases não as separa');
  assert.equal(r6b.percent, 70, 'com veredito, exato');
  // sem tokens (leitura antiga): só a porcentagem, com o aviso
  const antiga = contextoDaDecisao(comVeredito(), 's1', lei({ percent: 61 }), 50, CONTEXTO_PADRAO);
  assert.equal(antiga.percent, 61);
  assert.equal(antiga.x, 50);
  assert.match(antiga.aviso ?? '', /sem tokens/);
});

test('suja-com-veredito-exige-decidida: conversa suja só pousa depois de gravar o que decidiu, mesmo com veredito na entrega (T2f)', () => {
  const dec = (sessao: string, seq: number, dados: Record<string, unknown> = { texto: 'decidi X' }): Evento => evT('conversa.decidida', dados, sessao, seq);
  const exige = (eventos: Evento[]) => contextoDaDecisao(eventos, 's1', lt(), 50, CONTEXTO_PADRAO).exigeDecidida;
  const base = fronteira().slice(0, 3);
  assert.equal(exige(base), true, 'veredito e nenhum registro');
  assert.equal(exige([...base, dec('s1', 10)]), false, 'texto');
  assert.equal(exige([...base, dec('s1', 10, { nada: true })]), false, 'nada a guardar também registra');
  // outra sessão regravando o mesmo fato não vale para esta
  assert.equal(exige([...base, dec('s2', 10)]), true);
  // conversa que não é suja não exige: base conhecida
  assert.equal(contextoDaDecisao(base, 's1', lt({ base: 100 * K }), 50, CONTEXTO_PADRAO).exigeDecidida, false);
});

test('decidida-sem-sessao-inicio-vale: sem sessao.inicio da sessão o registro vale; com ele, só o posterior ao último início DELA', () => {
  const dec = (sessao: string, seq: number): Evento => evT('conversa.decidida', { texto: 'x' }, sessao, seq);
  const ini = (sessao: string, seq: number): Evento => evT('sessao.inicio', { origem: 'clear' }, sessao, seq);
  const exige = (eventos: Evento[]) => contextoDaDecisao(eventos, 's1', lt(), 50, CONTEXTO_PADRAO).exigeDecidida;
  assert.equal(exige([dec('s1', 1)]), false, 'sem sessao.inicio');
  assert.equal(exige([dec('s1', 1), ini('s1', 2)]), true, 'o registro anterior ao /clear da própria sessão não vale');
  assert.equal(exige([ini('s1', 1), dec('s1', 2)]), false, 'posterior ao início vale');
  assert.equal(exige([dec('s1', 1), ini('s1', 2), dec('s1', 3)]), false, 'vale o último início');
  assert.equal(exige([dec('s1', 1), ini('s1', 2), ini('s1', 3)]), true, 'o último início anula o registro anterior a ele');
  assert.equal(exige([dec('s1', 1), ini('s2', 2)]), false, 'início de outra sessão não anula');
  // outra sessão regravando o fato depois do /clear desta não o devolve
  assert.equal(exige([dec('s1', 1), ini('s1', 2), dec('s2', 3)]), true);
});

test('marca-de-progresso-ignora-gm26: os três eventos novos não são trabalho do loop (nem reabrem um loop.parar)', () => {
  const trabalho = [evT('task.iniciada', { task: 'a', papel: 'implementador' }, 's1', 1)];
  const novos = [
    evT('conversa.decidida', { texto: 'x' }, 's1', 2),
    evT('despacho.negado', { task: 'a' }, 's1', 3),
    evT('contexto.base_alta', { base: 1, limite: 2, janela: 3 }, 's1', 4),
  ];
  assert.equal(marcaDeProgresso([...trabalho, ...novos]), marcaDeProgresso(trabalho));
  for (const n of novos) assert.equal(marcaDeProgresso([...trabalho, n]), marcaDeProgresso(trabalho), n.tipo);
  const parou = [...trabalho, evT('loop.parar', { motivo: 'contexto_base_alto' }, 's1', 5)];
  assert.equal(jaParou(parou), true);
  assert.equal(jaParou([...parou, ...novos.map((e, i) => ({ ...e, seq: 6 + i }))]), true, 'gravar o registro depois de parar não desfaz a parada');
});

test('ponte-dir-devolve-contexto (REQ-TOK-1): a config contexto de origin/HEAD vem na ponte; ausente é o padrão sem aviso; corrompida é o padrão com aviso', () => {
  const d = repoTemp('main');
  assert.deepEqual(ponte({ op: 'dir', cwd: d, sessao: 's1' }, d), { ok: true, raiz: d, identificada: false, entrega: null, contexto: CONTEXTO_PADRAO }, 'ausente: padrão, sem avisosContexto');
  writeFileSync(join(d, 'harness.config.json'), JSON.stringify({ contexto: { max_tokens: 300_000, folga_min: 'x' } }));
  gitT(d, 'add', 'harness.config.json'); gitT(d, 'commit', '-qm', 'cfg');
  gitT(d, 'update-ref', 'refs/remotes/origin/HEAD', 'HEAD');
  const r = ponte({ op: 'dir', cwd: d, sessao: 's1' }, d);
  assert.deepEqual(r.contexto, { ...CONTEXTO_PADRAO, max_tokens: 300_000 }, 'o max_tokens da config; a chave inválida cai no padrão');
  assert.equal(r.avisosContexto.length, 1);
  assert.match(r.avisosContexto[0], /contexto\.folga_min/);
  // config inteira corrompida: padrão, com aviso
  writeFileSync(join(d, 'harness.config.json'), '{ nao e json');
  gitT(d, 'add', 'harness.config.json'); gitT(d, 'commit', '-qm', 'cfg2');
  gitT(d, 'update-ref', 'refs/remotes/origin/HEAD', 'HEAD');
  const q = ponte({ op: 'dir', cwd: d, sessao: 's1' }, d);
  assert.deepEqual(q.contexto, CONTEXTO_PADRAO);
  assert.equal(q.avisosContexto.length, 1);
  assert.match(q.avisosContexto[0], /inválid/);
});

// GM-27 T4 (REQ-ESP-1, REQ-GRD-3, REQ-GRD-5): nenhum tipo novo da 2.8.0 é progresso: declarar e encerrar espera em ciclo não zera o `sem_progresso`. Um caso por tipo.
// Mutação T4d: `espera.encerrada` sai de SEM_PROGRESSO ⇒ `nenhum-tipo-novo-e-progresso`.
test('nenhum-tipo-novo-e-progresso', async () => {
  const { TIPOS_DE_PROGRESSO } = await import('../src/loop.ts');
  const { linhasDeProgresso } = await import('../src/fila.ts');
  const DONO = { sessao: 'S1', pid: 4242, inicio: 'Sat Dec 19 10:00:00 2026', config: 'a1b2c3d4e5f6' };
  const H64 = 'a'.repeat(64);
  const NOVOS: Record<string, Record<string, unknown>> = {
    'task.assumida': { task: 'T1', dono: DONO, prova: 'processo_morto' },
    'espera.declarada': { motivo: 'recurso', ref: 'banco', ate: '2026-12-19T14:00:00.000Z', renovacao: 0 },
    'espera.encerrada': { motivo: 'recurso' },
    'pausa.declarada': { estado: 'pausado', motivo: 'm' },
    'mutacoes.gravadas': { task: 'T1', sha256: H64, total: 2, acrescentadas: 2 },
    'mutacao.medida': { task: 'T1', nome: 'T1a', resultado: 'morta' },
    'recurso.limpo': { recurso: 'banco' },
  };
  const parar: [TipoEvento, Record<string, unknown>] = ['loop.parar', { motivo: 'teto_rodadas' }];
  for (const [tipo, dados] of Object.entries(NOVOS)) {
    const e: [TipoEvento, Record<string, unknown>] = [tipo as TipoEvento, dados];
    assert.equal(marcaDeProgresso(diario(ini('a'), con('a'), e)), 2, `${tipo} não soma à marca`);
    assert.equal(jaParou(diario(ini('a'), parar, e)), true, `${tipo} depois do parar não o desfaz`);
    assert.ok(!TIPOS_DE_PROGRESSO.includes(tipo), `${tipo} fora de TIPOS_DE_PROGRESSO`);
    assert.ok(!TIPOS_DE_TASK.includes(tipo), `${tipo} fora de TIPOS_DE_TASK`);
    assert.equal(linhasDeProgresso(diario(ini('a'), con('a'), e)), linhasDeProgresso(diario(ini('a'), con('a'))), `${tipo} não soma às linhas de progresso`);
  }
  // declarar e encerrar em ciclo, vezes sem conta, nunca anda a marca
  const ciclo: [TipoEvento, Record<string, unknown>][] = [];
  for (let i = 0; i < 5; i++) ciclo.push(['espera.declarada', NOVOS['espera.declarada']], ['espera.encerrada', NOVOS['espera.encerrada']]);
  assert.equal(marcaDeProgresso(diario(ini('a'), con('a'), ...ciclo)), 2);
  // todos os 7 estão cobertos, nenhum esquecido
  assert.deepEqual(Object.keys(NOVOS).sort(), TIPOS_EVENTO.filter((t) => /^(task\.assumida|espera\.|pausa\.declarada|mutacoes\.|mutacao\.|recurso\.)/.test(t)).sort());
});

// GM-32 T20: os 4 tipos da 2.8.1 são registro e estado, nunca progresso: a `sessao.limpa` que o mod grava a cada /clear confirmado e o aviso da sessão não zeram o `sem_progresso`.
test('nenhum-tipo-da-2-8-1-e-progresso', async () => {
  const { TIPOS_DE_PROGRESSO } = await import('../src/loop.ts');
  const { linhasDeProgresso } = await import('../src/fila.ts');
  const NOVOS: Record<string, Record<string, unknown>> = {
    'pergunta.dono': { categoria: 'regra_negocio', sessao: 'S1' },
    'recibo.gravado': { papel: 'implementador', arquivo: 'relatorios/T1-implementador-r1.md', resultado: 'entregue', blocker: 0, major: 0 },
    'aviso.sessao': { apelido: 'vaga-a', chave: 'ociosa' },
    'sessao.limpa': { via: 'mod' },
  };
  const parar: [TipoEvento, Record<string, unknown>] = ['loop.parar', { motivo: 'teto_rodadas' }];
  for (const [tipo, dados] of Object.entries(NOVOS)) {
    const e: [TipoEvento, Record<string, unknown>] = [tipo as TipoEvento, dados];
    assert.ok(TIPOS_EVENTO.includes(tipo as TipoEvento), `${tipo} em TIPOS_EVENTO`);
    assert.equal(marcaDeProgresso(diario(ini('a'), con('a'), e)), 2, `${tipo} não soma à marca`);
    assert.equal(jaParou(diario(ini('a'), parar, e)), true, `${tipo} depois do parar não o desfaz`);
    assert.ok(!TIPOS_DE_PROGRESSO.includes(tipo), `${tipo} fora de TIPOS_DE_PROGRESSO`);
    assert.ok(!TIPOS_DE_TASK.includes(tipo), `${tipo} fora de TIPOS_DE_TASK`);
    assert.equal(linhasDeProgresso(diario(ini('a'), con('a'), e)), linhasDeProgresso(diario(ini('a'), con('a'))), `${tipo} não soma às linhas de progresso`);
  }
  assert.deepEqual(Object.keys(NOVOS).sort(), ['aviso.sessao', 'pergunta.dono', 'recibo.gravado', 'sessao.limpa']);
});

// ---- GM-27 T10 (REQ-DNO-1, REQ-DNO-2): a op `donos` da ponte (node real, `situacoesDasDonas` real) ----
import { spawn } from 'node:child_process';
import { symlinkSync } from 'node:fs';
import { inicioDoProcesso } from '../src/vaga.ts';
{
  const CONFIG = 'abcdef012345';
  const PLANO_D = { entrega: 'PBI-7', tasks: [{ id: 'T1', deps: [], arquivos: ['a.ts'] }, { id: 'T2', deps: [], arquivos: ['b.ts'] }] };
  /** Pasta de entrega descartável com o plano; `grava` anexa um evento pela ponte real (o diário valida a forma). */
  function entrega() {
    const d = realpathSync(mkdtempSync(join(tmpdir(), 'gm27-t10-donos-')));
    const dir = join(d, '.harness', 'entregas', 'PBI-7');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'plano.json'), JSON.stringify(PLANO_D));
    let n = 0;
    const grava = (tipo: string, dados: Record<string, unknown>) => {
      const ts = new Date(Date.UTC(2026, 11, 20, 12, 0, ++n)).toISOString();
      const r = ponte({ op: 'append', dir, cwd: d, sessao: 'loop', ev: { agente: 'orquestrador', tipo, dados, ts } }, d);
      assert.equal(r.ok, true, JSON.stringify(r));
    };
    const iniciar = (task: string, dono?: { sessao: string; pid: number | null; inicio: string | null }) => grava('task.iniciada', { task, papel: 'implementador', ...(dono === undefined ? {} : { dono: { ...dono, config: CONFIG } }) });
    return { d, dir, grava, iniciar };
  }
  const donosDe = (e: { d: string; dir: string }, sessao?: string) => ponte({ op: 'donos', dir: e.dir, cwd: e.d, ...(sessao === undefined ? {} : { sessao }) }, e.d);
  /** Um processo vivo que não é ancestral de ninguém: a dona de outra sessão. */
  const viver = () => { const p = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' }); return p; };

  test('ponte-donos-so-em-voo: sem task em voo a resposta é `{}`, e task integrada ou pendente não tem dona', () => {
    const e = entrega();
    assert.deepEqual(donosDe(e, 'S1'), { ok: true, donos: {}, aviso: [] });
    e.iniciar('T1', { sessao: 'S1', pid: null, inicio: null });
    assert.deepEqual(Object.keys(donosDe(e, 'S1').donos), ['T1'], 'só a task em voo entra');
  });
  test('ponte-donos-sessao-da-dona: a conversa da dona (pid nulo) é `minha`; outra conversa, ou sem conversa, é `viva` (na dúvida a dona vive); sem `dono` é `sem_dono`', () => {
    const e = entrega();
    e.iniciar('T1', { sessao: 'S1', pid: null, inicio: null });
    e.iniciar('T2');
    assert.deepEqual(donosDe(e, 'S1').donos, { T1: 'minha', T2: 'sem_dono' });
    assert.deepEqual(donosDe(e, 'S2').donos, { T1: 'viva', T2: 'sem_dono' });
    assert.deepEqual(donosDe(e).donos, { T1: 'viva', T2: 'sem_dono' });
  });
  test('ponte-donos-processo-vivo-e-morto: dona com processo vivo de outro início ou do mesmo é `viva`; processo que não existe mais é `morta`', async () => {
    const e = entrega();
    const vivo = viver();
    try {
      const inicio = inicioDoProcesso(vivo.pid as number);
      assert.ok(inicio !== null, 'o ps leu o processo de teste');
      e.iniciar('T1', { sessao: 'SA', pid: vivo.pid as number, inicio });
      assert.deepEqual(donosDe(e, 'SB').donos, { T1: 'viva' });
    } finally { vivo.kill(); }
    await new Promise((r) => vivo.on('exit', r));
    const morta = entrega();
    morta.iniciar('T1', { sessao: 'SA', pid: vivo.pid as number, inicio: 'Sat Dec 20 12:00:00 2026' });
    assert.deepEqual(donosDe(morta, 'SB').donos, { T1: 'morta' });
    assert.deepEqual(donosDe(morta, 'SA').donos, { T1: 'minha' }, 'a conversa da dona não é dada como morta pelo processo dela');
  });
  test('ponte-donos-identidade-do-ancestral-claude: a ponte acha a sessão pelo ancestral `claude` (sem CLAUDE_PID): o mesmo processo em outra conversa é `minha_de_antes`', async () => {
    const e = entrega();
    const bin = join(e.d, 'bin');
    mkdirSync(bin);
    const link = join(bin, 'claude-t10');
    symlinkSync(process.execPath, link);
    const entrada = JSON.stringify({ op: 'donos', dir: e.dir, cwd: e.d, sessao: 'S2' });
    const url = 'file://' + encodeURI(join(GATES, 'dist', 'diario.js'));
    const programaBase = `const { spawnSync } = require('node:child_process');
const r = spawnSync(${JSON.stringify(process.execPath)}, ['--input-type=module', '-e', ${JSON.stringify(codigoPonte(url))}], { input: ${JSON.stringify(entrada)}, encoding: 'utf8', cwd: ${JSON.stringify(e.d)}, env: { PATH: process.env.PATH } });
process.stdout.write(r.stdout);`;
    // o evento da dona precisa existir ANTES de a ponte ler: o pid só se conhece depois de nascer, então a sessão espera 1,5 s antes de rodar a ponte
    const programa2 = programaBase.replace('const r = spawnSync', 'Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500);\nconst r = spawnSync');
    const p = spawn(link, ['-e', programa2], { stdio: ['ignore', 'pipe', 'inherit'], env: { PATH: process.env.PATH } });
    let out = '';
    p.stdout.on('data', (b) => { out += b; });
    const inicio = inicioDoProcesso(p.pid as number);
    assert.ok(inicio !== null, 'o ps leu a sessão de teste');
    e.iniciar('T1', { sessao: 'S1', pid: p.pid as number, inicio });
    await new Promise((r) => p.on('close', r));
    assert.deepEqual(JSON.parse(out).donos, { T1: 'minha_de_antes' });
  });
  test('ponte-donos-falha-nao-inventa: plano ilegível, diário ilegível e módulo da dona ausente respondem `ok:false` (nunca `donos` vazio que pareça "sem dona")', () => {
    const e = entrega();
    e.iniciar('T1', { sessao: 'S1', pid: null, inicio: null });
    writeFileSync(join(e.dir, 'plano.json'), '{}');
    const semPlano = donosDe(e, 'S1');
    assert.equal(semPlano.ok, false);
    assert.match(semPlano.erro, /plano\.json inválido/);
    writeFileSync(join(e.dir, 'plano.json'), JSON.stringify(PLANO_D));
    const url = 'file://' + encodeURI(join(GATES, 'dist', 'diario.js'));
    const r = spawnSync('node', ['--input-type=module', '-e', codigoPonte(url, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 'file:///nao/existe/loop-dono.mjs')], { input: JSON.stringify({ op: 'donos', dir: e.dir, sessao: 'S1' }), encoding: 'utf8', cwd: e.d });
    assert.equal(JSON.parse(r.stdout).ok, false, 'sem o módulo da dona não há leitura');
    writeFileSync(join(e.dir, 'events.zz.jsonl'), 'lixo\n');
    const torto = donosDe(e, 'S1');
    assert.equal(torto.ok, false);
    assert.match(torto.erro, /diário ilegível/);
  });
}

// ================= GM-32 T41 (REQ-POU-1, backlog 394): `waiting` entregue e tentativas confirmadas =================
// Mutações T41a a T41i: test/mutacoes/gm32-t41.json. A regra do pouso é a de `vivosParaPouso`; o `vivos` do núcleo, a conta do painel e o `proxima --vivos` seguem com `vivosDe`.
{
  const T0 = Date.parse('2026-12-22T12:00:00.000Z');
  const em = (s: number): string => new Date(T0 + s * 1000).toISOString();
  const handback = (id: string, s: number, seq: number): Evento => ({ ...evT('custo.medicao', { tokens: 10 }, `sub-${id}`, seq, em(s)), agente: `subagent:${id}` });
  const rodando = (id: string, s: number, seq: number): Evento =>
    evT('fato.medido', { chave: 'agente', fonte: 'mod', valor: { id, papel: 'implementador', estado: 'running' } }, 'mod', seq, em(s));
  const vistos = (o: Record<string, number> = {}): Map<string, number> => new Map(Object.entries(o).map(([k, s]) => [k, T0 + s * 1000]));
  const w = (o: Record<string, unknown> = {}) => ({ id: 'a1', status: 'waiting', ...o });

  test('waiting-com-taskStatus-completed-nao-conta: o agente que terminou o turno e espera trabalho em segundo plano não segura o pouso', () => {
    assert.equal(vivosParaPouso([w({ taskStatus: 'completed' })], [], vistos()), 0);
    assert.equal(vivosDe([w({ taskStatus: 'completed' })]), 1, 'o `vivos` do núcleo, do painel e do proxima não muda');
    assert.equal(vivosParaPouso([w({ taskStatus: 'completed' }), w({ id: 'a2', taskStatus: 'completed' })], [], vistos()), 0, 'cada um julgado por si');
    assert.equal(vivosParaPouso([w({ taskStatus: 'completed' }), w({ id: 'a2' })], [], vistos()), 1, 'o outro, sem marca, conta');
  });
  test('waiting-com-hand-back-depois-do-running-nao-conta: custo.medicao do id depois do último running (da memória do mod ou do diário)', () => {
    assert.equal(vivosParaPouso([w()], [handback('a1', 20, 1)], vistos({ a1: 10 })), 0, 'running da memória do mod');
    assert.equal(vivosParaPouso([w()], [rodando('a1', 10, 1), handback('a1', 20, 2)], vistos()), 0, 'running do fato.medido do diário');
    assert.equal(vivosParaPouso([w()], [handback('a1', 20, 1)], vistos({ a1: 20 })), 1, 'running no mesmo instante: o hand-back não é depois');
    assert.equal(vivosParaPouso([w()], [handback('a2', 20, 1)], vistos({ a1: 10 })), 1, 'hand-back de outro id não vale');
    const dele = { ...handback('a1', 20, 1), agente: 'orquestrador' };
    assert.equal(vivosParaPouso([w()], [dele], vistos({ a1: 10 })), 1, 'custo.medicao do orquestrador não é hand-back');
    assert.equal(vivosParaPouso([w()], [{ ...handback('a1', 20, 1), ts: 'ontem' }], vistos({ a1: 10 })), 1, 'ts ilegível não vale');
    assert.equal(vivosParaPouso([w()], [{ ...evT('fato.medido', { chave: 'outro', valor: { id: 'a1', estado: 'running' } }, 'mod', 1, em(30)) }, handback('a1', 20, 2)], vistos({ a1: 10 })), 0, 'fato de outra chave não é running');
  });
  test('waiting-com-taskStatus-running-conta: quem segura o turno vive, mesmo com hand-back antigo', () => {
    assert.equal(vivosParaPouso([w({ taskStatus: 'running' })], [], vistos()), 1);
    assert.equal(vivosParaPouso([w({ taskStatus: 'running' })], [handback('a1', 20, 1)], vistos({ a1: 10 })), 1);
    for (const taskStatus of ['pending', 'paused', 'failed', 'killed']) assert.equal(vivosParaPouso([w({ taskStatus })], [], vistos()), 1, taskStatus);
  });
  test('waiting-sem-marca-conta: o caso de permissão, sem taskStatus e sem hand-back, e o dado ilegível, contam como vivos', () => {
    assert.equal(vivosParaPouso([w()], [], vistos()), 1);
    assert.equal(vivosParaPouso([w()], [], vistos({ a1: 10 })), 1, 'visto running e sem hand-back');
    for (const taskStatus of [7, null, '', 'terminado', {}, ['completed']]) assert.equal(vivosParaPouso([w({ taskStatus })], [], vistos()), 1, JSON.stringify(taskStatus));
    assert.equal(vivosParaPouso([{ status: 'waiting', taskStatus: 'completed', id: 7 }], [], vistos()), 0, 'id ilegível mas a marca própria vale');
    assert.equal(vivosParaPouso([{ status: 'waiting', id: 7 }], [handback('7', 20, 1)], vistos()), 1, 'sem id texto não há hand-back a casar');
    assert.equal(vivosParaPouso([w()], 'lixo' as unknown as Evento[], vistos({ a1: 10 })), 1, 'diário ilegível: sem hand-back');
  });
  test('hand-back-antes-do-ultimo-running-conta: o agente que acordou depois de entregar volta a contar', () => {
    assert.equal(vivosParaPouso([w()], [handback('a1', 20, 1)], vistos({ a1: 30 })), 1, 'running visto pelo mod depois');
    assert.equal(vivosParaPouso([w()], [handback('a1', 20, 1), rodando('a1', 30, 2)], vistos()), 1, 'running do diário depois');
    assert.equal(vivosParaPouso([w()], [rodando('a1', 30, 1), handback('a1', 20, 2)], vistos()), 1, 'vale o instante, nunca a posição na lista');
    assert.equal(vivosParaPouso([w({ taskStatus: 'completed' })], [handback('a1', 20, 1)], vistos({ a1: 30 })), 0, 'a marca taskStatus vale sozinha');
  });
  test('entregue-volta-a-running-conta: running conta sempre, com taskStatus completed ou hand-back', () => {
    assert.equal(vivosParaPouso([{ id: 'a1', status: 'running', taskStatus: 'completed' }], [handback('a1', 20, 1)], vistos({ a1: 10 })), 1);
    assert.equal(vivosParaPouso([{ id: 'a1', status: 'pending', taskStatus: 'completed' }], [], vistos()), 1);
    assert.equal(vivosParaPouso([{ id: 'a1', status: 'dormindo', taskStatus: 'completed' }], [], vistos()), 1, 'status desconhecido conta');
    for (const s of ['idle', 'completed', 'failed', 'killed']) assert.equal(vivosParaPouso([{ id: 'a1', status: s }], [], vistos()), 0, s);
    const m = vistos();
    lembrarRunning(m, [{ id: 'a1', status: 'running' }, { id: 'a2', status: 'waiting' }, { id: 7, status: 'running' }, null, 'x'], T0 + 50_000);
    assert.deepEqual([...m], [['a1', T0 + 50_000]], 'só o running com id texto fica na memória');
    lembrarRunning(m, [{ id: 'a1', status: 'running' }], T0 + 40_000);
    assert.equal(m.get('a1'), T0 + 50_000, 'a memória só avança');
    lembrarRunning(m, 'lixo', T0 + 90_000); lembrarRunning(m, [{ id: 'a3', status: 'running' }], Number.NaN);
    assert.deepEqual([...m.keys()], ['a1'], 'lista ilegível ou hora ilegível não anota');
  });
  test('volta-a-waiting-sem-hand-back-novo-conta: custo.medicao é único por agente; quem foi a running e voltou a waiting depois do hand-back conta', () => {
    const m = vistos({ a1: 10 });
    const ev = [handback('a1', 20, 1)];
    assert.equal(vivosParaPouso([w()], ev, m), 0, 'entregou');
    lembrarRunning(m, [{ id: 'a1', status: 'running' }], T0 + 30_000); // acordou
    assert.equal(vivosParaPouso([{ id: 'a1', status: 'running' }], ev, m), 1);
    assert.equal(vivosParaPouso([w()], ev, m), 1, 'voltou a waiting e o hand-back é o mesmo, de antes');
    assert.equal(vivosParaPouso([w({ taskStatus: 'completed' })], ev, m), 0, 'salvo taskStatus completed');
  });
  test('sem-running-visto-hand-back-vale: sem running na memória nem no diário, qualquer hand-back do id basta', () => {
    assert.equal(vivosParaPouso([w()], [handback('a1', 1, 1)], vistos()), 0);
    assert.equal(vivosParaPouso([w()], [handback('a1', 1, 1)], undefined), 0, 'sem memória (mod recarregado)');
    assert.equal(vivosParaPouso([w()], [], undefined), 1);
  });
  test('lista-ausente-conta-1: lista ausente, corrompida ou com item ilegível conta, como o vivosDe', () => {
    for (const l of [null, undefined, {}, 'running', 7]) assert.equal(vivosParaPouso(l, [], vistos()), 1, String(l));
    assert.equal(vivosParaPouso([], [], vistos()), 0);
    assert.equal(vivosParaPouso([null, 7, { id: 'a1' }], [], vistos()), 3);
    assert.equal(vivosParaPouso([{ id: 'a1', status: 'completed' }, 7], [], vistos()), 1);
  });

  test('painel-e-proxima-mesma-conta-com-waiting-entregue: a regra do pouso não entra na fila: o painel (estadoDoVivo) e o `proxima --vivos` (o núcleo sem `vivosPouso`) contam o waiting entregue como hoje', async () => {
    const { estadoDoVivo } = await import('../src/painel-equipe.ts');
    const { proximaAcao } = await import('../src/loop.ts');
    const entregue = w({ taskStatus: 'completed' });
    assert.equal(vivosParaPouso([entregue], [], vistos()), 0, 'a conta do pouso');
    assert.equal(estadoDoVivo(entregue, new Set()), 'ativo', 'o painel segue contando o waiting como ativo (REQ-FIL-1)');
    assert.equal(estadoDoVivo(w(), new Set()), 'ativo');
    assert.equal(vivosDe([entregue]), 1, 'o `vivos` que o proxima, o Stop e o painel leem');
    // `proxima --vivos 1` (sem `vivosPouso`): a fronteira acima de X espera o agente, como antes da T41
    const evs: Evento[] = [
      evT('task.iniciada', { task: 'a', papel: 'implementador' }, 'o', 1), evT('task.concluida', { task: 'a', sha: 'abc' }, 'o', 2),
      evT('review.veredito', { task: 'a', veredito: 'APROVADO', rodada: 1, major: 0, blocker: 0 }, 'o', 3), evT('task.integrada', { task: 'a', sha: 'def' }, 'o', 4),
    ];
    const plano = { entrega: 'GM-32', tasks: [{ id: 'a', deps: [], arquivos: ['a.ts'] }, { id: 'b', deps: [], arquivos: ['b.ts'] }] };
    const sinais = { slots: 3, percent: 90, x: 50, pausado: false, vivos: 1, tokens: null, tetoTokens: null, podePousar: true };
    assert.deepEqual(proximaAcao(plano, evs, sinais), { tipo: 'esperar', motivo: 'agentes vivos antes do pouso' });
  });

  // ---- Causa B: tentativas confirmadas pela base (REQ-POU-1, spec :140-142) ----
  const pouso = (sessao: string, s: number, seq: number): Evento => evT('sessao.pouso', { percent: 60, x: 50 }, sessao, seq, em(s));
  const tentativa = (sessao: string, s: number, seq: number, n = 2): Evento => evT('sessao.pouso.tentativa', { n }, sessao, seq, em(s));
  const retomada = (sessao: string, s: number, seq: number): Evento => evT('sessao.retomada', { via: 'mod', chars: 10 }, sessao, seq, em(s));
  const limpa = (sessao: string, s: number, seq: number, via = 'mod'): Evento => evT('sessao.limpa', { via }, sessao, seq, em(s));
  const veredito = (s: number, seq: number): Evento => evT('review.veredito', { task: 'a', veredito: 'APROVADO', rodada: 1, major: 0, blocker: 0 }, 'orq', seq, em(s));
  const leituraComBase = (base: number, o: Partial<Leitura> = {}): Leitura => ({ sessao: 'sB', percent: 0, fonte: 'mod', emMs: T0, tokens: base, janela: 200 * K, base, ...o });

  test('base-abaixo-de-x-zera-tentativas: a limpa de quem retomou depois do pouso, com a base abaixo do mesmo x do pousoPendente, zera; o pouso seguinte conta de novo', () => {
    assert.equal(limpezaConfirmada(leituraComBase(20 * K), 50, CONTEXTO_PADRAO), true);
    assert.equal(limpezaConfirmada(leituraComBase(110 * K), 50, CONTEXTO_PADRAO), true, 'a folga de 40 mil exata ainda é base');
    const antes = [veredito(0, 1), pouso('sA', 10, 2), retomada('sB', 12, 3)];
    assert.deepEqual(tentativasDoPouso(antes), { n: 1, ultimoMs: T0 + 10_000 });
    const confirmada = [...antes, limpa('sB', 20, 4)];
    assert.deepEqual(tentativasDoPouso(confirmada), { n: 0, ultimoMs: T0 + 10_000 }, 'a limpa confirmada zera a contagem; a hora do último pouso segue (a espera de 60 s entre pousos)');
    // pouso, /clear confirmado, conversa nova e pouso de novo, sem veredito entre eles: a contagem recomeça de 1, não chega em 3
    const denovo = [...confirmada, pouso('sB', 30, 5), retomada('sC', 32, 6)];
    assert.deepEqual(tentativasDoPouso(denovo), { n: 1, ultimoMs: T0 + 30_000 });
    const repete = [...denovo, limpa('sC', 40, 7), pouso('sC', 50, 8), tentativa('sD', 60, 9), retomada('sD', 61, 10)];
    assert.deepEqual(tentativasDoPouso(repete), { n: 2, ultimoMs: T0 + 60_000 }, 'a 3ª conversa, depois de 2 limpas confirmadas, está na 2ª tentativa e não esgota as 3');
    // a tentativa também é zerada
    const comTentativa = [...antes, tentativa('sB', 15, 4), limpa('sB', 20, 5)];
    assert.equal(tentativasDoPouso(comTentativa).n, 0);
    // por sessão: a contagem da própria conversa também recomeça depois da limpa
    assert.deepEqual(tentativasDoPouso([...antes, limpa('sB', 20, 4), pouso('sB', 30, 5)], 'sB'), { n: 1, ultimoMs: T0 + 30_000 });
    assert.deepEqual(tentativasDoPouso(confirmada, 'sA'), { n: 0, ultimoMs: T0 + 10_000 });
    // o veredito continua zerando
    assert.equal(tentativasDoPouso([...antes, veredito(15, 4)]).n, 0);
  });
  test('base-alta-nao-zera: sem a limpa gravada as tentativas seguem; o limite que a base alta sobe não confirma /clear', () => {
    // a regra da confirmação: base alta (a folga até o limite não chega) nunca é limpeza, mesmo com a leitura abaixo do limite que a base sobe (70 % < 75 %)
    assert.equal(limpezaConfirmada(leituraComBase(111 * K), 50, CONTEXTO_PADRAO), false, 'folga de 39 mil: base alta');
    assert.equal(limpezaConfirmada(leituraComBase(140 * K), 50, CONTEXTO_PADRAO), false, '70 % da janela, x subido a 75 %: ainda base alta');
    assert.equal(limpezaConfirmada(leituraComBase(160 * K), 50, CONTEXTO_PADRAO), false, 'acima do limite');
    assert.equal(limpezaConfirmada(leituraComBase(20 * K, { tokens: 190 * K }), 50, CONTEXTO_PADRAO), false, 'sem base alta, mas a leitura (95 %) está acima do x que comLimite põe nela');
    // sem base, sem tokens, medindo ou sem janela: nada foi medido
    const { base: _b, ...semBase } = leituraComBase(20 * K);
    assert.equal(limpezaConfirmada(semBase as Leitura, 50, CONTEXTO_PADRAO), false, 'sem base');
    assert.equal(limpezaConfirmada(leituraComBase(20 * K, { aguardando: true }), 50, CONTEXTO_PADRAO), false, 'medindo');
    assert.equal(limpezaConfirmada(leituraComBase(20 * K, { tokens: undefined }), 50, CONTEXTO_PADRAO), false, 'sem tokens: só a porcentagem');
    assert.equal(limpezaConfirmada(leituraComBase(20 * K, { janela: undefined }), 50, CONTEXTO_PADRAO), false, 'sem janela');
    // o diário sem `sessao.limpa` (ou com ela de via que não é do mod): conta como hoje
    const antes = [veredito(0, 1), pouso('sA', 10, 2), retomada('sB', 12, 3), tentativa('sB', 15, 4)];
    assert.equal(tentativasDoPouso(antes).n, 2);
    assert.equal(tentativasDoPouso([...antes, limpa('sB', 20, 5, 'dono')]).n, 2, 'via que não é `mod` não confirma');
  });
  test('limpa-de-outra-conversa-nao-zera: só zera a limpa de sessão que retomou depois do pouso; nunca a de outra conversa, a do próprio pouso ou a de antes dele', () => {
    const base = [veredito(0, 1), pouso('sA', 10, 2)];
    const n = (...extra: Evento[]) => tentativasDoPouso([...base, ...extra]).n;
    assert.equal(n(limpa('sX', 20, 3)), 1, 'sX nunca retomou: é outra conversa no mesmo checkout');
    assert.equal(n(limpa('sA', 20, 3)), 1, 'a conversa que pousou não confirmou nada');
    assert.equal(n(retomada('sB', 12, 3), limpa('sX', 20, 4)), 1, 'a retomada é de sB, a limpa é de sX');
    assert.equal(n(evT('sessao.inicio', { origem: 'clear' }, 'sB', 3, em(12)), limpa('sB', 20, 4)), 1, 'início por /clear não é retomada (o mod grava a retomada depois)');
    assert.equal(n(retomada('sB', 12, 3), limpa('sB', 20, 4)), 0, 'o controle: sB retomou');
    assert.equal(n(evT('sessao.inicio', { origem: 'resume' }, 'sB', 3, em(12)), limpa('sB', 20, 4)), 0, 'início que não é clear é retomada');
    assert.equal(tentativasDoPouso([veredito(0, 1), retomada('sB', 5, 2), limpa('sB', 8, 3), pouso('sA', 10, 4)]).n, 1, 'retomada e limpa de antes do pouso não valem para ele');
    assert.equal(tentativasDoPouso([...base, retomada('sB', 12, 3), limpa('sB', 20, 4), limpa('sB', 25, 5, 'dono')]).n, 0, 'uma limpa válida basta');
    assert.deepEqual(sessoesDeRetomada([...base, retomada('sB', 12, 3), limpa('sB', 20, 4)]), ['sB'], 'a regra das sessões de retomada não mudou');
  });
}

// ───────────────────────────────────────────── GM-38 T11 (REQ-POU-1, #241): a limpeza automática sem espera (C1) nem falha (C3)
// O mod REAL (`mod/gabarito.mjs` e o dist que ele importa) sobre um host em memória com relógio próprio: curto, para as mutações não rodarem a suíte inteira do mod. Mutações: test/mutacoes/gm38-t11.json.
import { pendenciasAprendizado } from '../src/pendencias.ts';
{
  type Dados = Record<string, unknown>;
  const PLANO_A = { entrega: 'GM-99', tasks: [{ id: 'a', deps: [] as string[], arquivos: ['a.ts'] }] };
  const PLANO_AB = { entrega: 'GM-99', tasks: [{ id: 'a', deps: [] as string[], arquivos: ['a.ts'] }, { id: 'b', deps: [] as string[], arquivos: ['b.ts'] }] };
  const LIGADA = { fonte: 'origin', cfg: { sombra: { libera_teto: true } } };
  type Opc = { plano?: typeof PLANO_A; origin?: unknown; tokens?: number; percent?: number; depois?: number; agentes?: unknown[]; pausado?: boolean; tetoTokens?: number };
  let copias = 0;
  /** Um mundo por teste: módulo novo do mod (a memória dele recomeça), diário em memória e relógio parado que só anda com `avancar`. */
  async function mundoT11(o: Opc = {}) {
    const { register } = await import(`${pathToFileURL(join(PLUGIN, 'mod', 'gabarito.mjs')).href}?t11=${copias++}`);
    const H: Record<string, (...a: unknown[]) => Promise<any>> = {};
    register((ev: string, a: unknown, b: unknown) => { H[ev] = (b ?? a) as (...a: unknown[]) => Promise<any>; });
    const plano = o.plano ?? PLANO_A;
    const evs: Evento[] = [];
    const est = { agora: Date.UTC(2026, 11, 29, 23, 0, 0), sessao: 'S1', percent: o.percent ?? 60, tokens: o.tokens as number | undefined, clears: 0, agentes: o.agentes ?? [], avisos: [] as string[], gravados: [] as string[] };
    const add = (tipo: string, dados: Dados, sessao = 'o') => {
      est.agora += 1000;
      const seq = 1 + evs.filter((e) => e.sessao === sessao).length;
      evs.push({ seq, ts: new Date(est.agora).toISOString(), autor: 'a', sessao, agente: 'o', tipo, dados, hash_anterior: null } as Evento);
      return seq;
    };
    const timers: { em: number; fn: () => unknown }[] = [];
    const store = new Map<string, unknown>();
    const rodar = (argv: string[], op: { cwd?: string; stdin?: string } = {}) => {
      const ok = (v: unknown) => ({ exitCode: 0, stdout: JSON.stringify(v), stderr: '' });
      if (String(argv[2]).startsWith('/*gabarito:origem*/')) return ok({ ok: true, origin: o.origin ?? { fonte: 'nenhuma', cfg: null } });
      if (String(argv[2]).startsWith('/*gabarito:basealta*/')) { const r = spawnSync(argv[0], argv.slice(1), { input: op.stdin, encoding: 'utf8' }); return { exitCode: r.status, stdout: r.stdout, stderr: r.stderr }; } // a regra REAL
      if (!argv.includes('--input-type=module')) return { exitCode: 1, stdout: '', stderr: '' };
      const q = JSON.parse(op.stdin ?? '{}');
      if (q.op === 'dir') return ok({ ok: true, raiz: '/r', identificada: true, entrega: 'GM-99', dir: '/r/d', plano: true });
      if (q.op === 'plano') return ok({ ok: true, plano, slots: 3, tetoTokens: o.tetoTokens ?? null });
      if (q.op === 'ler') return ok({ ok: true, eventos: evs, agora: est.agora });
      if (q.op === 'donos') return ok({ ok: true, donos: Object.fromEntries(plano.tasks.map((t) => [t.id, 'minha'])), aviso: [] });
      if (q.op === 'instantaneo') return ok({ ok: true, texto: 'Diário' });
      if (q.op === 'append') { est.gravados.push(q.ev.tipo); add(q.ev.tipo, q.ev.dados, q.sessao); return ok({ ok: true, gravado: 'evento' }); }
      return { exitCode: 1, stdout: '', stderr: '' };
    };
    const $ = {
      plugin: { root: PLUGIN },
      session: { root: async () => '/r', repo: async () => ({ root: '/r' }), id: async () => est.sessao, surfaces: async () => [], usage: async () => ({ context: est.tokens === undefined ? { percent: est.percent } : { window: 1_000_000, tokens: est.tokens, percent: est.tokens / 10_000 } }) },
      env: { get: async () => undefined },
      store: { get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => { store.set(k, v); }, delete: async (k: string) => { store.delete(k); }, keys: async () => [...store.keys()] },
      ui: { toast: async (t: string) => { est.avisos.push(t); }, log: () => {}, status: async () => {}, open: async () => ({}), panes: async () => [], close: async () => {}, notify: async () => ({}) },
      process: { run: async (argv: string[], op?: { cwd?: string; stdin?: string }) => rodar(argv, op) },
      fs: { exists: async (p: string) => (p.endsWith('PAUSAR') ? o.pausado === true : p.endsWith('plano.json')), write: async () => {} },
      clock: { now: async () => est.agora, after: (ms: number, fn: () => unknown) => { timers.push({ em: est.agora + ms, fn }); }, every: () => {} },
      command: {
        register: async () => {},
        run: async ({ command }: { command: string }) => {
          if (command !== 'clear') return;
          est.clears += 1; est.sessao += '-n'; est.tokens = undefined; est.percent = o.depois ?? 5;
        },
      },
      prompt: { submit: async () => ({}) },
      agent: { list: async () => est.agentes },
    };
    const assentar = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };
    const vencidos = async () => { for (;;) { const i = timers.findIndex((t) => t.em <= est.agora); if (i < 0) return; timers.splice(i, 1)[0].fn(); await assentar(); } };
    /** o tempo passa sem turno nenhum, de 1 em 1 s: a vigia do mod é um timer */
    const avancar = async (s: number) => { for (let i = 0; i < s; i++) { est.agora += 1000; await vencidos(); } };
    let turnos = 0;
    const abre = async () => { await H['turn.start']($, { turnId: `t${++turnos}`, text: 'x' }, async (e: unknown) => e); };
    const fecha = async () => { await H['turn.complete']($, { turnId: `t${turnos}`, reason: 'answer', isAborted: false, answer: '' }, async (e: unknown) => e); await assentar(); await vencidos(); };
    const turno = async () => { await abre(); await fecha(); };
    const agente = async () => (await H['tool.call']($, { tool: 'Agent', subagent_type: 'gabarito-implementador' }, async () => ({ ok: true })))?.deny as string | undefined;
    /** fecha as pendências de aprendizado abertas: o que o `aprender` do orquestrador faz */
    const aprender = () => { for (const p of pendenciasAprendizado(plano as never, evs)) add('aprendizado.nada', { gatilho: { sessao: p.sessao, seq: p.seq }, motivo: 'teste' }, 'apr'); };
    const pousarNoCli = () => add('sessao.pouso', { percent: null, x: 50, via: 'dono' }, est.sessao);
    const reprovar = (task: string, rodada: number, papel: string) => {
      add('task.iniciada', { task, papel }); add('task.concluida', { task, sha: 'x' });
      add('review.veredito', { task, veredito: 'REPROVADO', rodada, major: 1, blocker: 0 });
    };
    await H['session.start']($, { isInteractive: true }, async (e: unknown) => e);
    return { est, evs, add, turno, abre, fecha, avancar, agente, aprender, pousarNoCli, reprovar, parou: () => evs.filter((e) => e.tipo === 'loop.parar').map((e) => (e.dados as Dados).motivo) };
  }
  type Mundo = Awaited<ReturnType<typeof mundoT11>>;
  /** a task `a` aprovada (há o que fazer: o núcleo pede `pousar`) */
  const aprovada = async (o: Opc = {}) => {
    const m = await mundoT11(o);
    m.add('task.iniciada', { task: 'a', papel: 'implementador' }); m.add('task.concluida', { task: 'a', sha: 'x' });
    m.add('review.veredito', { task: 'a', veredito: 'APROVADO', rodada: 1, major: 0, blocker: 0 });
    return m;
  };
  /** a task `a` no teto de rodadas, a única do plano: o núcleo devolve `parar teto_rodadas`, e `sombra.libera_teto` ligada em origin faz a Sombra decidir */
  const noTetoDaSombra = async (o: Opc = {}) => {
    const m = await mundoT11({ origin: LIGADA, ...o });
    m.reprovar('a', 1, 'implementador'); m.reprovar('a', 2, 'correcao');
    m.aprender();
    return m;
  };
  /** a conversa suja: 400 mil tokens de 1 milhão, sem base medida */
  const SUJA = { tokens: 400_000 };
  const decidido = (m: Mundo) => m.add('conversa.decidida', { nada: true }, m.est.sessao);
  const mensagemDoDono = (m: Mundo) => m.add('dono.mensagem', { sha256: 'f'.repeat(64), chars: 9 }, 'dono');

  const doCli = (s: number, seq: number, sessao = 'loop') => evT('sessao.pouso', { percent: null, x: 50, via: 'dono' }, sessao, seq, new Date(AGORA + s * 1000).toISOString());
  const doMod = (s: number, seq: number, sessao = 'sA') => evT('sessao.pouso', { percent: 60, x: 50 }, sessao, seq, new Date(AGORA + s * 1000).toISOString());
  test('issue-241-c1-conta: o pouso do CLI (`via: dono`) não é tentativa de /clear nem segura a espera; o do mod e a tentativa contam como antes', () => {
    assert.deepEqual(tentativasDoPouso([doCli(0, 1), doCli(10, 2), doCli(20, 3)]), { n: 0, ultimoMs: null });
    assert.deepEqual(tentativasDoPouso([doCli(0, 1, 'sA')], 'sA'), { n: 0, ultimoMs: null }, 'também na conta por sessão');
    assert.deepEqual(tentativasDoPouso([doCli(0, 1), doMod(10, 1), doCli(20, 2)]), { n: 1, ultimoMs: AGORA + 10_000 }, 'a hora é a da tentativa do mod, não a do pedido');
    assert.deepEqual(tentativasDoPouso([doMod(0, 1), evT('sessao.pouso.tentativa', { n: 2 }, 'sB', 1, new Date(AGORA + 5000).toISOString())]), { n: 2, ultimoMs: AGORA + 5000 });
    assert.equal(tentativasDoPouso([evT('sessao.pouso', { percent: 60, x: 50, via: 'mod' }, 'sA', 1)]).n, 1, 'só `dono` sai da conta');
    assert.equal(tentativasDoPouso([{ ...doMod(0, 1), dados: null } as unknown as Evento]).n, 1, 'dados ilegíveis contam: na dúvida, é tentativa');
    assert.deepEqual([[], [doCli(0, 1)], [doCli(0, 1), doMod(10, 1)], [doMod(0, 1), doCli(10, 1)]].map(ultimoPousoEhDoCli), [false, true, false, true], 'vale o último pouso; sem pouso, não');
  });
  for (const vezes of [1, 3]) {
    test(`issue-241-c1: \`pousar\` do CLI ${vezes} vez(es), acima do limite e 0 agentes ⇒ o /clear sai no fim do turno, sem os 60 s e sem gastar tentativa`, async () => {
      const m = await aprovada();
      await m.abre();
      for (let i = 0; i < vezes; i++) m.pousarNoCli();
      const antes = m.est.agora;
      await m.fecha();
      assert.equal(m.est.clears, 1);
      assert.ok(m.est.agora - antes < 10_000, 'nenhuma espera');
      assert.deepEqual(m.est.gravados, ['sessao.pouso', 'sessao.retomada'], 'a 1ª tentativa do mod, não a repetição');
      assert.deepEqual(m.parou(), []);
    });
  }
  test('issue-241-c1-turno-aberto: o pedido do CLI não limpa no meio do turno (pergunta aberta ao dono): a vigia espera o fim dele, por mais que demore', async () => {
    const m = await aprovada();
    await m.abre();
    m.pousarNoCli();
    assert.match(String(await m.agente()), /pouso/); // a negação arma a vigia de 30 s
    await m.avancar(150);
    assert.equal(m.est.clears, 0);
    await m.fecha();
    assert.equal(m.est.clears, 1);
  });

  test('issue-241-c1-vigia: pouso pedido com agente vivo; ele termina sem turno depois ⇒ a vigia limpa, sem os 60 s', async () => {
    const m = await aprovada({ agentes: [{ id: 'a1', status: 'running' }] });
    m.pousarNoCli();
    await m.turno();
    assert.equal(m.est.clears, 0);
    m.est.agentes = [];
    await m.avancar(31);
    assert.equal(m.est.clears, 1);
  });

  test('issue-241-c3: task no teto que a Sombra decide e pouso já pedido ⇒ limpa no fim do turno, sem parar o loop', async () => {
    const m = await noTetoDaSombra();
    m.pousarNoCli();
    await m.turno();
    assert.equal(m.est.clears, 1);
    assert.deepEqual(m.est.gravados, ['sessao.pouso', 'sessao.retomada']);
    assert.deepEqual(m.parou(), []);
  });
  test('issue-241-c3-vigia: o último agente termina sem turno depois ⇒ a vigia limpa', async () => {
    const m = await noTetoDaSombra({ agentes: [{ id: 'a1', status: 'running' }] });
    m.pousarNoCli();
    await m.turno();
    assert.equal(m.est.clears, 0);
    m.est.agentes = [];
    await m.avancar(31);
    assert.equal(m.est.clears, 1);
  });
  for (const [nome, origin] of [['flag-desligada', { fonte: 'origin', cfg: { sombra: { libera_teto: false } } }], ['config-local', { ...LIGADA, fonte: 'local' }]] as [string, unknown][]) {
    test(`issue-241-c3-teto-do-dono-${nome}: o teto é do dono ⇒ não limpa e o loop para como antes`, async () => {
      const m = await noTetoDaSombra({ origin });
      m.pousarNoCli();
      await m.turno(); await m.avancar(150); await m.turno();
      assert.equal(m.est.clears, 0);
      assert.deepEqual(m.parou(), ['teto_rodadas']);
    });
  }
  test('issue-241-c3-sem-pedido: teto da Sombra sem nenhum pouso pedido ⇒ segue como antes: nem limpa nem para', async () => {
    const m = await noTetoDaSombra();
    await m.turno(); await m.avancar(150); await m.turno();
    assert.equal(m.est.clears, 0);
    assert.deepEqual(m.est.gravados, []);
  });
  test('issue-241-c3-abaixo-do-limite: pouso pedido com o contexto abaixo do limite ⇒ não limpa', async () => {
    const m = await noTetoDaSombra({ percent: 49 });
    m.pousarNoCli();
    await m.turno();
    assert.equal(m.est.clears, 0);
  });
  test('issue-241-c3-outro-parar: com outro motivo de parada (teto de tokens) a flag da Sombra não limpa', async () => {
    const m = await noTetoDaSombra({ tetoTokens: 100 });
    m.add('custo.medicao', { agente: 'orquestrador', input_tokens: 90, output_tokens: 20, cache_read: 0, cache_creation: 0 });
    m.pousarNoCli();
    await m.turno();
    assert.equal(m.est.clears, 0);
    assert.deepEqual(m.parou(), ['teto_tokens']);
  });

  test('aprender-antes: conversa suja, mensagem do dono aberta e teto da Sombra ⇒ não limpa nem com o `decidido` gravado; fechada a pendência, limpa', async () => {
    const m = await noTetoDaSombra(SUJA);
    mensagemDoDono(m);
    decidido(m);
    m.pousarNoCli();
    await m.turno(); await m.avancar(150); await m.turno();
    assert.equal(m.est.clears, 0);
    m.aprender();
    await m.turno();
    assert.equal(m.est.clears, 1);
    assert.deepEqual(m.parou(), []);
  });
  test('aprender-antes-conversa-limpa: com a base conhecida a mensagem do dono não segura o /clear, como no pouso de sempre', async () => {
    const m = await noTetoDaSombra();
    mensagemDoDono(m);
    m.pousarNoCli();
    await m.turno();
    assert.equal(m.est.clears, 1);
  });
  test('c3-sem-decidido-nao-limpa: conversa suja sem o registro ⇒ não limpa e pede o comando 1 vez; com o registro, limpa', async () => {
    const m = await noTetoDaSombra(SUJA);
    m.pousarNoCli();
    await m.turno(); await m.turno();
    assert.equal(m.est.clears, 0);
    assert.equal(m.est.avisos.filter((t) => /registro antes do \/clear/.test(t)).length, 1);
    decidido(m);
    await m.turno();
    assert.equal(m.est.clears, 1);
  });
  test('c3-agora-nao: o dono adiou o /clear deste pouso ⇒ não limpa até +10 p.p.', async () => {
    const m = await noTetoDaSombra();
    const seq = m.pousarNoCli();
    m.add('dono.resposta', { pergunta: `S1:${seq}`, rotulo: 'agora não (loop parado, contexto em 60 %)' }, 'dono');
    await m.turno(); await m.avancar(150);
    assert.equal(m.est.clears, 0);
    m.est.percent = 70;
    await m.turno();
    assert.equal(m.est.clears, 1);
  });
  for (const [base, clears] of [[170_000, 0], [140_000, 1]]) {
    test(`c3-base-alta-repetida: base ${base} com limite 150000 ⇒ ${clears} /clear, a regra do pouso de sempre`, async () => {
      const m = await noTetoDaSombra();
      m.add('contexto.base_alta', { base, limite: 150_000, janela: 200_000 }, 'S0');
      m.add('contexto.base_alta', { base, limite: 150_000, janela: 200_000 }, 'S1');
      m.pousarNoCli();
      await m.turno();
      assert.equal(m.est.clears, clears);
      assert.equal(m.est.avisos.some((t) => /o mod não limpa de novo/.test(t)), clears === 0);
    });
  }

  test('protecoes-iguais-agente-vivo: teto da Sombra e pouso pedido com agente vivo ⇒ não limpa', async () => {
    const m = await noTetoDaSombra({ agentes: [{ id: 'a1', status: 'running' }] });
    m.pousarNoCli();
    await m.turno(); await m.avancar(150); await m.turno();
    assert.equal(m.est.clears, 0);
    assert.deepEqual(m.est.gravados, []);
  });
  test('protecoes-iguais-task-em-voo: outra task em voo, com e depois sem agente ⇒ não limpa', async () => {
    const m = await noTetoDaSombra({ plano: PLANO_AB, agentes: [{ id: 'a1', status: 'running' }] });
    m.add('task.iniciada', { task: 'b', papel: 'implementador' });
    m.pousarNoCli();
    await m.turno();
    m.est.agentes = [];
    await m.avancar(60);
    assert.equal(m.est.clears, 0);
  });
  test('protecoes-iguais-pergunta-aberta: no teto da Sombra o turno aberto (pergunta ao dono) não é cortado pela vigia; o fim dele limpa', async () => {
    const m = await noTetoDaSombra();
    await m.abre();
    m.add('sessao.pouso', { percent: 60, x: 50 }, 'S1'); // o pedido do próprio mod: a trava do turno aberto no teto não depende do CLI
    assert.match(String(await m.agente()), /pouso/);
    await m.avancar(150);
    assert.equal(m.est.clears, 0);
    await m.fecha();
    assert.equal(m.est.clears, 1);
  });
  test('protecoes-iguais-pausa: PAUSAR presente ⇒ não limpa', async () => {
    const m = await noTetoDaSombra({ pausado: true });
    m.pousarNoCli();
    await m.turno();
    assert.equal(m.est.clears, 0);
  });

  // Rodada 1 do review: o revisor que já entregou e segue `waiting` na lista não prende a C3. O núcleo responde `esperar agentes vivos` antes do teto; o mod pergunta de novo sem os que entregaram, só para a limpeza.
  const ENTREGOU = { id: 'rev1', status: 'waiting', taskStatus: 'completed' };
  const handback = (m: Mundo, id: string) => { m.add('custo.medicao', { agente: `subagent:${id}`, input_tokens: 1, output_tokens: 1, cache_read: 0, cache_creation: 0 }); (m.evs.at(-1) as Evento).agente = `subagent:${id}`; };
  for (const [nome, agente, entregou, clears] of [
    ['waiting-completed', ENTREGOU, false, 1],
    ['waiting-handback', { id: 'rev1', status: 'waiting' }, true, 1],
    ['waiting-sem-marca', { id: 'rev1', status: 'waiting' }, false, 0],
    ['waiting-handback-de-outro', { id: 'rev2', status: 'waiting' }, true, 0],
    ['waiting-task-running', { id: 'rev1', status: 'waiting', taskStatus: 'running' }, true, 0],
    ['running', { id: 'rev1', status: 'running' }, true, 0],
  ] as [string, unknown, boolean, number][]) {
    test(`c3-entregue-${nome}: teto da Sombra e pouso pedido ⇒ ${clears} /clear`, async () => {
      const m = await noTetoDaSombra({ agentes: [agente] });
      if (entregou) handback(m, 'rev1');
      m.pousarNoCli();
      await m.turno();
      if (clears === 0) { await m.avancar(150); await m.turno(); }
      assert.equal(m.est.clears, clears);
      assert.deepEqual(m.est.gravados, clears === 1 ? ['sessao.pouso', 'sessao.retomada'] : []);
      assert.deepEqual(m.parou(), []);
    });
  }
  test('c3-entregue-com-outro-vivo: um entregou e outro roda ⇒ não limpa; o outro termina sem turno depois ⇒ a vigia limpa', async () => {
    const m = await noTetoDaSombra({ agentes: [ENTREGOU, { id: 'a1', status: 'running' }] });
    m.pousarNoCli();
    await m.turno(); await m.avancar(150);
    assert.equal(m.est.clears, 0);
    m.est.agentes = [ENTREGOU];
    await m.avancar(31);
    assert.equal(m.est.clears, 1);
  });
  test('c3-entregue-teto-do-dono: a 2ª resposta só serve à limpeza ⇒ não limpa, não grava e não avisa; sem o agente na lista o loop para, como sempre', async () => {
    const m = await noTetoDaSombra({ origin: { fonte: 'origin', cfg: { sombra: { libera_teto: false } } }, agentes: [ENTREGOU] });
    m.pousarNoCli();
    await m.turno(); await m.avancar(150); await m.turno();
    assert.deepEqual([m.est.clears, m.est.gravados, m.est.avisos.filter((t) => !/sem tokens na leitura/.test(t))], [0, [], []]);
    m.est.agentes = [];
    await m.turno();
    assert.deepEqual(m.parou(), ['teto_rodadas']);
  });
  test('c3-entregue-outra-resposta: a task `b`, que depende da do teto, está em voo e a 2ª resposta é `retomar` ⇒ não limpa, não grava e não avisa', async () => {
    const m = await noTetoDaSombra({ plano: { ...PLANO_AB, tasks: [PLANO_AB.tasks[0], { ...PLANO_AB.tasks[1], deps: ['a'] }] }, agentes: [ENTREGOU] });
    m.add('task.iniciada', { task: 'b', papel: 'implementador' });
    m.pousarNoCli();
    await m.turno(); await m.avancar(150); await m.turno(); await m.turno(); await m.turno();
    assert.deepEqual([m.est.clears, m.est.gravados, m.est.avisos.filter((t) => !/sem tokens na leitura/.test(t))], [0, [], []]);
  });
  for (const [nome, opc, pede] of [['sem-pedido', {}, false], ['abaixo-do-limite', { percent: 49 }, true], ['pausa', { pausado: true }, true]] as [string, Opc, boolean][]) {
    test(`c3-entregue-${nome}: ⇒ não limpa nem grava`, async () => {
      const m = await noTetoDaSombra({ ...opc, agentes: [ENTREGOU] });
      if (pede) m.pousarNoCli();
      await m.turno(); await m.avancar(150); await m.turno();
      assert.deepEqual([m.est.clears, m.est.gravados], [0, []]);
    });
  }
  test('c3-entregue-turno-aberto: a vigia não corta o turno aberto; o fim dele limpa', async () => {
    const m = await noTetoDaSombra({ agentes: [ENTREGOU] });
    await m.abre();
    m.add('sessao.pouso', { percent: 60, x: 50 }, 'S1');
    assert.match(String(await m.agente()), /pouso/);
    await m.avancar(150);
    assert.equal(m.est.clears, 0);
    await m.fecha();
    assert.equal(m.est.clears, 1);
  });
  test('c3-entregue-aprender-antes: conversa suja com mensagem do dono aberta ⇒ não limpa nem com o `decidido`; fechada, limpa', async () => {
    const m = await noTetoDaSombra({ ...SUJA, agentes: [ENTREGOU] });
    mensagemDoDono(m);
    decidido(m);
    m.pousarNoCli();
    await m.turno(); await m.avancar(150); await m.turno();
    assert.equal(m.est.clears, 0);
    m.aprender();
    await m.turno();
    assert.equal(m.est.clears, 1);
  });
  test('c3-entregue-sem-decidido: conversa suja sem o registro ⇒ não limpa e pede o comando 1 vez; com ele, limpa', async () => {
    const m = await noTetoDaSombra({ ...SUJA, agentes: [ENTREGOU] });
    m.pousarNoCli();
    await m.turno(); await m.turno();
    assert.equal(m.est.clears, 0);
    assert.equal(m.est.avisos.filter((t) => /registro antes do \/clear/.test(t)).length, 1);
    decidido(m);
    await m.turno();
    assert.equal(m.est.clears, 1);
  });
  test('c3-entregue-agora-nao: o dono adiou ⇒ não limpa até +10 p.p.', async () => {
    const m = await noTetoDaSombra({ agentes: [ENTREGOU] });
    const seq = m.pousarNoCli();
    m.add('dono.resposta', { pergunta: `S1:${seq}`, rotulo: 'agora não (loop parado, contexto em 60 %)' }, 'dono');
    await m.turno(); await m.avancar(150);
    assert.equal(m.est.clears, 0);
    m.est.percent = 70;
    await m.turno();
    assert.equal(m.est.clears, 1);
  });
  for (const [base, clears] of [[170_000, 0], [140_000, 1]]) {
    test(`c3-entregue-base-alta: base ${base} repetida com limite 150000 ⇒ ${clears} /clear`, async () => {
      const m = await noTetoDaSombra({ agentes: [ENTREGOU] });
      m.add('contexto.base_alta', { base, limite: 150_000, janela: 200_000 }, 'S0');
      m.add('contexto.base_alta', { base, limite: 150_000, janela: 200_000 }, 'S1');
      m.pousarNoCli();
      await m.turno();
      assert.equal(m.est.clears, clears);
      assert.equal(m.est.avisos.some((t) => /o mod não limpa de novo/.test(t)), clears === 0);
    });
  }
  test('c3-entregue-3-tentativas: o /clear que não limpa para em 3, com 60 s entre elas', async () => {
    const m = await noTetoDaSombra({ depois: 60, agentes: [ENTREGOU] });
    m.pousarNoCli();
    await m.turno();
    await m.avancar(45);
    assert.equal(m.est.clears, 1);
    await m.avancar(600);
    assert.equal(m.est.clears, 3);
    assert.deepEqual(m.parou(), ['sem_pouso']);
  });

  for (const [nome, cena] of [['c1', aprovada], ['c3', noTetoDaSombra]] as [string, (o: Opc) => Promise<Mundo>][]) {
    test(`protecoes-iguais-3-tentativas-${nome}: o /clear que não limpa para em 3, com 60 s entre elas e o aviso de hoje`, async () => {
      const m = await cena({ depois: 60 });
      m.pousarNoCli();
      await m.turno();
      assert.equal(m.est.clears, 1);
      await m.avancar(45);
      assert.equal(m.est.clears, 1, 'a espera entre tentativas do mod segue');
      await m.avancar(600);
      assert.equal(m.est.clears, 3);
      assert.deepEqual(m.parou(), ['sem_pouso']);
      assert.equal(m.est.avisos.filter((t) => /não limpou a conversa depois de 3 tentativas/.test(t)).length, 1);
    });
  }
  test('protecoes-iguais-pouso-do-mod: sem o CLI, o pouso do mod grava os mesmos eventos na mesma ordem, e a vigia dele não espera o turno', async () => {
    const m = await aprovada({ depois: 60 });
    await m.turno();
    assert.deepEqual([m.est.clears, m.est.gravados], [1, ['sessao.pouso', 'sessao.retomada']]);
    await m.abre();
    await m.avancar(95);
    assert.deepEqual([m.est.clears, m.est.gravados], [2, ['sessao.pouso', 'sessao.retomada', 'sessao.pouso.tentativa', 'sessao.retomada']]);
  });
}
