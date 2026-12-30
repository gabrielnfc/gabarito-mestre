// GM-38 T2 (REQ-SOM-2): o freio de custo desconta de cada passada a parte coberta por vão de mais de 60 min entre dois eventos seguidos do diário da entrega.
// Um teste por linha da tabela "Cenas da T2" do plano, com o mesmo número; no fim, as cláusulas da conta que a tabela não separa.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freioDaLiberacao } from '../src/loop.ts';
import type { Evento, Plano, TipoEvento } from '../src/tipos.ts';

const T0 = Date.UTC(2026, 10, 10, 0, 0, 0);
const MS = 1 / 60_000; // 1 ms, em minutos
const iso = (min: number): string => new Date(T0 + Math.round(min * 60_000)).toISOString();
type Cru = { min: number; tipo: TipoEvento; dados: Record<string, unknown>; sessao: string };
const c = (min: number, tipo: TipoEvento, dados: Record<string, unknown> = {}, sessao = 's1'): Cru => ({ min, tipo, dados, sessao });
/** Evento sem task: só mostra que o loop andou. */
const tique = (min: number): Cru => c(min, 'custo.medicao', { agente: 'subagent:x' });
/** Tiques depois de `de` e antes de `ate`, a cada 30 min: nenhum vão passa de 30. */
const tiques = (de: number, ate: number): Cru[] => { const v: Cru[] = []; for (let m = de + 30; m < ate; m += 30) v.push(tique(m)); return v; };
const inicio = (t: string, min: number, papel = 'implementador'): Cru => c(min, 'task.iniciada', { task: t, papel });
const fim = (t: string, min: number): Cru => c(min, 'task.concluida', { task: t, sha: 'abc' });

type Vao = { em: number; dura: number };
/** Passada de `dura` min com eventos a cada 30 min; com `vao`, silêncio de `vao.dura` min a partir de `vao.em` min da passada. */
const passada = (t: string, m0: number, dura: number, vao?: Vao): Cru[] => {
  const meio = vao === undefined ? tiques(m0, m0 + dura)
    : [...tiques(m0, m0 + vao.em), tique(m0 + vao.em), tique(m0 + vao.em + vao.dura), ...tiques(m0 + vao.em + vao.dura, m0 + dura)];
  return [inicio(t, m0), ...meio, fim(t, m0 + dura)];
};
/** Revisão de `dura` min que aprova, e a integração no mesmo instante. */
const revisaEIntegra = (t: string, m0: number, dura: number): Cru[] => [
  inicio(t, m0, 'revisor'), c(m0 + dura, 'review.veredito', { task: t, veredito: 'APROVADO', rodada: 1, major: 0, blocker: 0 }), c(m0 + dura, 'task.integrada', { task: t, sha: 'def' }),
];
/** Integrada com `dura` min medidos: o revisor leva o último. */
const integrada = (t: string, m0: number, dura: number, vao?: Vao): Cru[] => [...passada(t, m0, dura - 1, vao), ...revisaEIntegra(t, m0 + dura - 1, 1)];
const plano = (n: Record<string, number>): Plano => ({ entrega: 'GM-10', tasks: Object.entries(n).map(([id, k]) => ({ id, deps: [], arquivos: Array.from({ length: k }, (_, i) => `${id}-${i}.ts`) })) });
/** O diário na ordem da lista: `seq` é a posição, então `min` menor depois de maior é `ts` contraditório na mesma sessão. */
const diario = (cs: Cru[]): Evento[] => cs.map((x, i) => ({ v: 1, seq: i + 1, ts: iso(x.min), sessao: x.sessao, tipo: x.tipo, dados: x.dados }) as unknown as Evento);
const freio = (cs: Cru[], arquivos: Record<string, number> = { I1: 1, T: 1 }) => freioDaLiberacao(plano(arquivos), diario(cs), 'T');
/** A task T começa aqui, longe da integrada. */
const M = 10_000;
/** Integrada I1 cujo limite para uma task do mesmo tamanho é `limite` min. */
const comLimite = (limite: number): Cru[] => integrada('I1', 0, limite / 4.5);
/** Os minutos que o freio contou para a T: a I1 mede 2 min (limite 9), e a cena gasta mais que isso. */
const contados = (cs: Cru[]): number => {
  const r = freio([...integrada('I1', 0, 2), ...cs]).freio;
  assert.equal(r?.motivo, 'orcamento_estourado', 'a cena de medida passa de 9 min');
  return Number(/^gastou ([\d.]+) min /.exec(r?.resumo ?? '')?.[1]);
};

const NOITE: Vao = { em: 100, dura: 403 };
test('T2-1 liquido-noite-parada: passada de 561 min com um vão de 403 dentro e limite de 172 ⇒ sem freio, 158 líquidos', () => {
  assert.equal(freio([...comLimite(172), ...passada('T', M, 561, NOITE)]).freio, null);
  assert.equal(contados(passada('T', M, 561, NOITE)), 158);
});
test('T2-2 liquido-noite-parada-com-eventos: a mesma passada com evento a cada 30 min ⇒ orcamento_estourado', () => {
  const r = freio([...comLimite(172), ...passada('T', M, 561)]).freio;
  assert.equal(r?.motivo, 'orcamento_estourado');
  assert.match(r?.resumo ?? '', /^gastou 561 min .*; limite 172 min/);
});
test('T2-3 liquido-ainda-estoura: passada de 763 min com vão de 403 e limite de 337 ⇒ segue com freio, 360 líquidos', () => {
  const r = freio([...comLimite(337), ...passada('T', M, 763, NOITE)]).freio;
  assert.equal(r?.motivo, 'orcamento_estourado');
  assert.match(r?.resumo ?? '', /^gastou 360 min .*; limite 337 min/);
});
test('T2-4 liquido-vale-na-mediana: integradas com vão de 73 min dentro ⇒ a mediana encolhe e a task de 275 estoura o limite de 269; 348 contra 586 brutos passava', () => {
  const arquivos = { I1: 29, I2: 29, I3: 29, T: 27 };
  const cena = (vao?: Vao) => freio([...[0, 1000, 2000].flatMap((m0, i) => integrada(`I${i + 1}`, m0, 134.96, vao)), ...passada('T', M, 348, vao)], arquivos).freio;
  const r = cena({ em: 20, dura: 73 });
  assert.equal(r?.motivo, 'orcamento_estourado');
  assert.match(r?.resumo ?? '', /^gastou 275 min contra a mediana de 62 min .*; limite 269 min/);
  assert.equal(cena(), null, 'com evento a cada 30 min nada sai: 348 contra 586');
});
test('T2-5 liquido-fronteira-60-exatos: vão de 60 min exatos não desconta', () => {
  assert.equal(contados(passada('T', M, 100, { em: 20, dura: 60 })), 100);
});
test('T2-6 liquido-fronteira-60-e-1-ms: vão de 60 min e 1 ms desconta', () => {
  assert.equal(contados(passada('T', M, 100 + MS, { em: 20, dura: 60 + MS })), 40);
});
// Início e fim da passada são eventos do diário: um vão só os atravessa com `ts` contraditório na sessão, que `ordenar` aceita (a guarda carimba antes do lock).
test('T2-7 liquido-fronteira-vao-que-atravessa: vão de 3 h que começa antes da passada e termina dentro dela desconta só a parte de dentro; o que termina depois, também', () => {
  assert.equal(contados([tique(M - 120), tique(M + 60), inicio('T', M), ...tiques(M, M + 100), fim('T', M + 100)]), 40, 'vão de M-120 a M+60: 60 dos 180 min estão na passada');
  assert.equal(contados([inicio('T', M), tique(M + 30), tique(M + 210), fim('T', M + 100)]), 30, 'vão de M+30 a M+210: 70 dos 180 min estão na passada');
});
/** Passada de 300 min com evento a cada 30 min e os `extras` entre eles, na ordem do tempo. */
const comExtras = (...extras: Cru[]): Cru[] => [...passada('T', M, 300), ...extras].sort((a, b) => a.min - b.min);
const espera = (task: string): Cru => c(M + 61, 'espera.declarada', { task, motivo: 'medição longa', ate: iso(M + 241) });
test('T2-8 espera-e-pausa-nao-descontam-espera-de-outra-task: espera de 3 h de outra task, com eventos a cada 30 min ⇒ o tempo é o bruto', () => {
  assert.equal(contados(comExtras(espera('I1'))), 300);
});
test('T2-9 espera-e-pausa-nao-descontam-espera-da-propria-task: espera de 3 h da T, com eventos a cada 30 min ⇒ o tempo é o bruto', () => {
  assert.equal(contados(comExtras(espera('T'))), 300);
});
for (const tipo of ['loop.pausa', 'pausa.declarada'] as const) {
  test(`T2-10 espera-e-pausa-nao-descontam-${tipo}: com e sem retomada, com eventos a cada 30 min ⇒ o tempo é o bruto`, () => {
    const pausado = c(M + 61, tipo, { estado: 'pausado', motivo: 'almoço' });
    assert.equal(contados(comExtras(pausado, c(M + 241, tipo, { estado: 'retomado', motivo: 'voltei' }))), 300, 'com retomada');
    assert.equal(contados(comExtras(pausado)), 300, 'sem retomada');
  });
}
test('T2-11 liquido-cenas-do-req-87: 37,4 min contra 5,1 e 29 arquivos contra 8 ⇒ sem freio', () => {
  assert.equal(freio([...integrada('I1', 0, 5.1), ...passada('T', M, 37.4)], { I1: 8, T: 29 }).freio, null);
});
test('T2-12 liquido-cenas-do-req-pbi-47: 221 min contra 24,7 e 23 arquivos contra 9, com eventos a cada 30 min ⇒ freio', () => {
  const r = freio([...integrada('I1', 0, 24.7), ...passada('T', M, 221)], { I1: 9, T: 23 }).freio;
  assert.equal(r?.motivo, 'orcamento_estourado');
  assert.match(r?.resumo ?? '', /^gastou 221 min contra a mediana de 24\.7 min .*; limite 177\.7 min/);
});
test('T2-13 liquido-limite-declarado: LIMITE da regra, trabalho real sem nenhum evento da entrega por 61 min sai da conta', () => {
  assert.equal(contados([inicio('T', M), tique(M + 61), fim('T', M + 81)]), 20);
});
test('T2-14 liquido-diario-fora-de-ordem: seq que volta na mesma sessão ⇒ sem freio, mesmo com a task estourada', () => {
  const p = plano({ I1: 1, T: 1 });
  const evs = diario([...comLimite(172), ...passada('T', M, 561)]);
  assert.equal(freioDaLiberacao(p, evs, 'T').freio?.motivo, 'orcamento_estourado', 'controle: em ordem, freia');
  const fora = evs.map((e, i) => (i === evs.length - 1 ? { ...e, seq: 1 } : e));
  assert.deepEqual(freioDaLiberacao(p, fora, 'T'), { freio: null, semMediana: false });
});
test('T2-15 liquido-tokens-nao-mudam: tokens medidos acima do limite freiam mesmo com o tempo líquido dentro dele; no limite, não', () => {
  const custo = (min: number, t: string, n: number): Cru => c(min, 'custo.medicao', { task: t, input_tokens: n, output_tokens: 0, cache_creation: 0 });
  const cena = (n: number) => freio([...comLimite(172), custo(50, 'I1', 1000), ...passada('T', M, 561, NOITE), custo(M + 561, 'T', n)]).freio;
  assert.equal(cena(4500), null);
  assert.match(cena(4501)?.resumo ?? '', /^gastou 4501 tokens .*; limite 4500 tokens/);
});

// ── cláusulas da conta ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('liquido-qualquer-evento-fecha-o-vao: evento de outra task, da própria, sem task ou de outra sessão no meio do silêncio ⇒ nenhum vão passa de 60 min', () => {
  const meios: [string, Cru][] = [
    ['de outra task', inicio('I2', M + 50)],
    ['da própria task', c(M + 50, 'espera.encerrada', { task: 'T', motivo: 'x' })],
    ['sem task', c(M + 50, 'sessao.inicio')],
    ['de outra sessão', c(M + 50, 'custo.medicao', {}, 's2')],
  ];
  for (const [nome, meio] of meios) assert.equal(contados([inicio('T', M), meio, fim('T', M + 100)]), 100, nome);
  assert.equal(contados([inicio('T', M), tique(M + 20), fim('T', M + 100)]), 20, 'controle: 80 min sem evento saem');
  // o diário chega arquivo por arquivo, uma sessão depois da outra: "seguidos" é na ordem do tempo entre sessões, não na da lista
  assert.equal(contados([inicio('T', M), fim('T', M + 100), c(M + 50, 'custo.medicao', {}, 's2')]), 100, 'de outra sessão, no fim da lista');
});
test('liquido-soma-os-vaos-de-dentro: 2 vãos na mesma passada saem os 2, e o vão entre passadas não muda nada', () => {
  assert.equal(contados([inicio('T', M), tique(M + 70), tique(M + 90), tique(M + 170), fim('T', M + 180)]), 30, '180 - 70 - 80');
  assert.equal(contados([...passada('T', M, 50), ...passada('T', M + 250, 50)]), 100, 'o vão de 200 min está fora das 2 passadas');
});
test('liquido-vaos-sobrepostos: com ts contraditório na sessão, o trecho coberto por 2 vãos sai 1 vez só', () => {
  assert.equal(contados([inicio('T', M), tique(M + 100), tique(M + 50), tique(M + 130), fim('T', M + 150)]), 20, '[0,100] e [50,130] cobrem 130 dos 150');
  assert.equal(contados([inicio('T', M), tique(M + 10), tique(M + 100), tique(M + 5), tique(M + 95), fim('T', M + 120)]), 25, '[10,100] e depois [5,95] cobrem 95 dos 120');
  assert.equal(contados([inicio('T', M), tique(M + 200), tique(M + 50), tique(M + 120), tique(M + 100), tique(M + 190), fim('T', M + 230)]), 30, '[50,120] e [100,190] dentro de [0,200]: 200 dos 230');
});
test('liquido-integrada-toda-coberta-nao-faz-mediana: integrada com líquido 0 fica fora da mediana; se é a única, não há freio e semMediana avisa', () => {
  const coberta = (t: string, m0: number): Cru[] => [inicio(t, m0), fim(t, m0 + 90), ...revisaEIntegra(t, m0 + 90, 0)];
  assert.deepEqual(freio([...coberta('I1', 0), ...passada('T', M, 561)]), { freio: null, semMediana: true });
  const r = freio([...coberta('I1', 0), ...integrada('I2', 1000, 10), ...passada('T', M, 60)], { I1: 1, I2: 1, T: 1 }).freio;
  assert.match(r?.resumo ?? '', /^gastou 60 min contra a mediana de 10 min/);
});
