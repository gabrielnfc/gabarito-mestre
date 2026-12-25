/**
 * GM-34 T5 (REQ-REL-1): `situacaoDoStop`, a ação que o Stop considera e se ela está calada, extraída do `decidir` sem efeito colateral.
 * A função é chamada de verdade (módulo importado, `dist/` real, diário e arquivos em pasta temporária); o Stop inteiro segue provado por stop-loop.test.mjs e stop-fila.test.mjs.
 * Mutações: gates/test/mutacoes/gm34-t5.json (T5a a T5h da entrega; T5i a T5zzb da correção r2: 1 por ramo de `situacaoDoStop` que devolve `calada`, tabela no relatório da rodada).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync, spawn } from 'node:child_process';
import { validarPlano } from '../dist/plano.js';
import * as diario from '../dist/diario.js';
import { situacaoDoStop } from '../scripts/stop-loop.mjs';
import { CONFIG_PADRAO, ambiente, escreve, gravarBase, gravarContexto, novoTmp, planoDe } from './_loop-cli-helpers.mjs';

for (const k of Object.keys(process.env)) if (k.startsWith('GABARITO_') || k === 'CLAUDE_PROJECT_DIR') delete process.env[k];
process.env.CLAUDE_CODE_SESSION_ID = 'S1';

const ONBOARDING = { ...CONFIG_PADRAO, fluxo: { resolvidoEm: '2026-11-01T00:00:00Z' } };
const UM = planoDe([{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }]);
const TRES = planoDe([{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }, { id: 'T2', deps: [], arquivos: ['src/t2.txt'] }, { id: 'T3', deps: [], arquivos: ['src/t3.txt'] }]);
const SLOTS_4 = { config: { ...ONBOARDING, loop: { slots: 4 } }, capacidade: { hostname: 'host-teste', slots_max: 4, rss_pico_mb: 500, tmpdir_mb: 100, cpu_total: 100, load_medido: 1 } };
const MILHAO = 1_000_000;
const DONA_MORTA = { sessao: 'outra', pid: 2147483646, inicio: 'Thu Dec 24 09:00:00 2026', config: 'a'.repeat(12) };

/** A entrega GM-10 com onboarding; `eventos` = [[sessao?, tipo, dados]] gravados sem fechar as pendências de aprendizado (a pendência é parte do que se mede). */
function cena(eventos = [], { plano = UM, ...resto } = {}) {
  const amb = ambiente({ config: ONBOARDING, plano, ...resto });
  let t = Date.now() - 60_000;
  const rel = () => new Date((t += 300)).toISOString();
  for (const it of eventos) {
    const [sessao, tipo, dados] = it.length === 3 ? it : ['loop', ...it];
    escreve(amb, sessao, tipo, dados, rel());
  }
  amb.plano = plano;
  return amb;
}
const entradaDe = (amb) => ({ raiz: amb.dir, entrega: 'GM-10', dir: amb.entregas, plano: validarPlano(amb.plano).plano, sessaoAtual: 'S1' });
const situacao = (amb, ctx = {}, opcoes = {}) => situacaoDoStop(entradaDe(amb), ctx, opcoes);
const IMPL = (t = 'T1', papel = 'implementador') => [['task.iniciada', { task: t, papel }], ['task.concluida', { task: t, sha: 'a'.repeat(40) }]];
const REPROVA = (t = 'T1', rodada = 1) => ['review.veredito', { task: t, veredito: 'REPROVADO', rodada, blocker: 0, major: 1 }];
const CI_VERMELHO = () => [['ci.resultado', { verde: false }], ['ci.resultado', { verde: false }]];
const DONO_MSG = () => ['dono.mensagem', { sha256: 'a'.repeat(64), chars: 10 }];
const DUVIDA_NOTA = () => ['nota', { tipo: 'duvida', texto: 'qual caminho?', opcoes: ['a', 'b'] }];
const TECNICA = (task = 'T3') => ['duvida.aberta', { texto: 'qual biblioteca de datas?', categoria: 'tecnica', opcoes: ['a', 'b'], task }];
const DO_DONO = (task) => ['duvida.aberta', { texto: 'qual a regra?', categoria: 'regra_negocio', opcoes: ['sim', 'não'], task }];
const espera = (ate) => ['espera.declarada', { motivo: 'suite_longa', ref: 'ci', ate, renovacao: 0 }];
const emHoras = (h) => new Date(Date.now() + h * 3600_000).toISOString();

/** Todos os arquivos de `.harness/` (a pasta de estado do loop), por caminho relativo, com os bytes. */
function bytesDe(amb) {
  const out = {};
  const anda = (d, rel) => {
    for (const n of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, n.name);
      if (n.isDirectory()) anda(p, `${rel}${n.name}/`);
      else out[`${rel}${n.name}`] = readFileSync(p, 'utf8');
    }
  };
  anda(join(amb.dir, '.harness'), '');
  return out;
}
const arquivoDaFila = (amb) => join(amb.dir, '.harness', 'contexto', 'fila.GM-10.json');
function semearFila(amb, turno = 7) {
  mkdirSync(join(amb.dir, '.harness', 'contexto'), { recursive: true });
  writeFileSync(arquivoDaFila(amb), `${JSON.stringify({ turno, itens: {} })}\n`);
}

/** Um `sleep` vivo (a dona de outra sessão): o `pid` e o `lstart` que o `ps` mostra, como o `iniciar` os grava. */
function donaViva() {
  const filho = spawn('sleep', ['30'], { stdio: 'ignore' });
  const inicio = execFileSync('ps', ['-o', 'lstart=', '-p', String(filho.pid)], { encoding: 'utf8' }).trim().replace(/\s+/g, ' ');
  return { filho, dono: { sessao: 'outra-sessao', pid: filho.pid, inicio, config: 'a'.repeat(12) } };
}

// ───────────────────────────────────────────────────────────────────────────────── a ação do Stop

test('situacao-acao-normal: a task pronta é `despachar`, não calada, e o resultado traz o que o contador do Stop precisa', async () => {
  const amb = cena();
  const s = await situacao(amb);
  assert.equal(s.fim, false);
  assert.equal(s.acao.tipo, 'despachar');
  assert.deepEqual(s.acao.itens.map((i) => i.task), ['T1']);
  assert.equal(s.calada, false);
  assert.equal(s.duvida, false);
  assert.equal(s.aprender, undefined);
  assert.equal(typeof s.saida.reason, 'string');
});

// ───────────────────────────────────────────────────────────────────────────────── situacao-sem-efeito

/** Cada caso da tabela: o diário e o estado que o preparam; a ação esperada vem no teste. */
const CASOS = {
  despachar: () => cena(),
  'espera da entrega': () => cena([espera(emHoras(1))]),
  'pouso pendente': () => cena([['S0', 'sessao.pouso', { percent: null, x: 50, via: 'dono' }]]),
  teto: () => {
    const amb = cena([['S1', 'conversa.decidida', { nada: true }]]);
    gravarContexto(amb, 'S1', { tokens: 250_000, janela: MILHAO, percent: 25 });
    return amb;
  },
  aprender: () => cena([...IMPL(), REPROVA()]),
  parar: () => cena([...IMPL(), REPROVA(), ...CI_VERMELHO()]),
  'depois do loop.parar': () => cena([['loop.parar', { motivo: 'sem_progresso', stops: 3 }]]),
  resolver: () => cena([TECNICA('T3')], { plano: TRES, ...SLOTS_4 }),
  continuar: () => cena([['task.iniciada', { task: 'T1', papel: 'implementador', executor: 'orquestrador', motivo: 'x', dono: { sessao: 'S1', pid: null, inicio: null, config: 'a'.repeat(12) } }]]),
  retomar: () => cena([['task.iniciada', { task: 'T1', papel: 'implementador', dono: DONA_MORTA }]]),
  integrar: () => cena([...IMPL(), ['review.veredito', { task: 'T1', veredito: 'APROVADO', rodada: 1, blocker: 0, major: 0 }]]),
};

test('situacao-tabela: cada caso da tabela devolve a ação do núcleo e o veredito de calada', async () => {
  const esperado = {
    despachar: ['despachar', false], 'espera da entrega': ['despachar', true], 'pouso pendente': ['parar', true], teto: ['pousar', true],
    aprender: ['aprender', false], parar: ['parar', false], 'depois do loop.parar': ['despachar', true], resolver: ['resolver', false],
    continuar: ['continuar', false], retomar: ['retomar', false], integrar: ['integrar', false],
  };
  for (const [nome, monta] of Object.entries(CASOS)) {
    const s = await situacao(monta());
    assert.deepEqual([s.acao?.tipo, s.calada], esperado[nome], nome);
  }
});

test('situacao-sem-efeito: para cada caso, o diário, o stop-contador.json, o stop-aprender.json e o estado da fila ficam iguais, byte a byte, também quando a função lança', async () => {
  for (const [nome, monta] of Object.entries(CASOS)) {
    const amb = monta();
    semearFila(amb);
    const antes = bytesDe(amb);
    const s = await situacao(amb);
    assert.ok(s.acao !== undefined, `${nome}: devolveu a situação`);
    assert.deepEqual(bytesDe(amb), antes, `${nome}: nenhum arquivo de .harness mudou`);
    assert.equal(JSON.parse(readFileSync(arquivoDaFila(amb), 'utf8')).turno, 7, `${nome}: o turno da fila é o mesmo`);
    for (const f of ['stop-contador.json', 'stop-aprender.json']) assert.equal(antes[f], undefined, `${nome}: ${f} nunca nasce por esta função`);
    // lança: `ctx` congelado faz a atribuição de `ctx.p` falhar no meio da conta
    await assert.rejects(situacao(amb, Object.freeze({})), TypeError, `${nome}: com o ctx congelado a função lança`);
    assert.deepEqual(bytesDe(amb), antes, `${nome}: e, ao lançar, nada mudou`);
  }
});

test('situacao-sem-efeito-controle: com `marcarTurno` a função soma 1 turno à fila, e só com ele (a comparação enxerga a escrita)', async () => {
  const amb = cena();
  semearFila(amb);
  await situacao(amb);
  assert.equal(JSON.parse(readFileSync(arquivoDaFila(amb), 'utf8')).turno, 7);
  await situacao(amb, {}, { marcarTurno: true });
  assert.equal(JSON.parse(readFileSync(arquivoDaFila(amb), 'utf8')).turno, 8);
});

// ───────────────────────────────────────────────────────────────────────────────── situacao-calada: 1 teste por caso, cada um com o vizinho que não cala

const IGUAL = (s, tipo, calada, re) => {
  assert.equal(s.acao?.tipo, tipo, JSON.stringify(s.acao));
  assert.equal(s.calada, calada, JSON.stringify(s.acao));
  if (re !== undefined) assert.match(JSON.stringify(s.saida ?? ''), re);
};

test('situacao-calada-espera-da-entrega: a espera declarada da entrega, vigente, cala o despacho; vencida, não', async () => {
  IGUAL(await situacao(cena([espera(emHoras(1))])), 'despachar', true);
  IGUAL(await situacao(cena([espera(new Date(Date.now() - 5000).toISOString())])), 'despachar', false);
});

test('situacao-calada-pouso-pendente: o pouso aceito sem o mod (nada novo é despachado antes) cala; sem o pouso, não', async () => {
  IGUAL(await situacao(cena([['S0', 'sessao.pouso', { percent: null, x: 50, via: 'dono' }]])), 'parar', true, /pouso pendente/);
  IGUAL(await situacao(cena()), 'despachar', false);
});

/** O dono disse "agora não" ao pedido de /clear no teto: os mesmos passos do CLI real que stop-fila.test.mjs usa. */
function adiado() {
  const amb = ambiente({ plano: TRES, ...SLOTS_4 });
  amb.plano = TRES;
  amb.aprovar('T1');
  gravarContexto(amb, 'S1', { percent: 55 });
  for (const a of [['decidido', '--nada', '--sessao', 'S1'], ['pousar', '--sessao', 'S1']]) assert.equal(amb.cli(a).rc, 0, a.join(' '));
  const pouso = amb.eventos().filter((e) => e.tipo === 'sessao.pouso').pop();
  amb.semear([['dono.resposta', { pergunta: `${pouso.sessao}:${pouso.seq}`, rotulo: 'agora não (loop parado, contexto em 55 %)' }]]);
  gravarContexto(amb, 'S1', { percent: 55 });
  return amb;
}

test('situacao-calada-pouso-adiado: o "agora não" ao /clear no teto cala (esperar pouso_adiado); sem o pedido (leitura baixa) o mesmo diário volta a cobrar', async () => {
  const amb = adiado();
  const s = await situacao(amb);
  IGUAL(s, 'esperar', true);
  assert.equal(s.acao.motivo, 'pouso_adiado');
  gravarContexto(amb, 'S1', { percent: 20 });
  const volta = await situacao(amb);
  assert.equal(volta.calada, false, JSON.stringify(volta.acao));
});

test('situacao-calada-teto: no teto do contexto, com a conversa registrada, o despacho e o pouso calam; abaixo do teto, não', async () => {
  const noTeto = cena([['S1', 'conversa.decidida', { nada: true }]]);
  gravarContexto(noTeto, 'S1', { tokens: 250_000, janela: MILHAO, percent: 25 });
  IGUAL(await situacao(noTeto), 'pousar', true, /contexto no teto, aguardando o pouso do mod/);
  const abaixo = cena([['S1', 'conversa.decidida', { nada: true }]]);
  gravarContexto(abaixo, 'S1', { tokens: 100_000, janela: MILHAO, percent: 10 });
  IGUAL(await situacao(abaixo), 'despachar', false);
});

test('situacao-calada-conversa-suja: no teto, sem `conversa.decidida`, cala e pede o `decidido`; com o registro, é o teto de sempre', async () => {
  const suja = cena();
  gravarContexto(suja, 'S1', { tokens: 250_000, janela: MILHAO, percent: 25 });
  IGUAL(await situacao(suja), 'pousar', true, /conversa suja/);
  const registrada = cena([['S1', 'conversa.decidida', { nada: true }]]);
  gravarContexto(registrada, 'S1', { tokens: 250_000, janela: MILHAO, percent: 25 });
  const s = await situacao(registrada);
  assert.doesNotMatch(JSON.stringify(s.saida), /conversa suja/);
});

const BA = { base: 140000, limite: 150000, janela: 200000 };
test('situacao-calada-base-alta: a base alta repetida e só o implementador cala o despacho; sem a repetição, não', async () => {
  const amb = cena([['S0', 'contexto.base_alta', BA], ['S1', 'contexto.base_alta', BA]]);
  gravarContexto(amb, 'S1', { percent: 70, tokens: 140000, janela: 200000 });
  gravarBase(amb, 'S1', 140000);
  IGUAL(await situacao(amb), 'despachar', true, /base alta/);
  IGUAL(await situacao(cena()), 'despachar', false);
});

function outraEntregaComT5(amb) {
  const outra = join(amb.dir, '.harness', 'entregas', 'GM-11');
  mkdirSync(outra, { recursive: true });
  writeFileSync(join(outra, 'plano.json'), JSON.stringify(planoDe([{ id: 'T5', deps: [], arquivos: ['src/t5.txt'] }], 'GM-11')));
  const r = diario.append(outra, 'loop', { ts: new Date(Date.now() - 8000).toISOString(), autor: 't@t', sessao: 'loop', agente: 'orquestrador', tipo: 'task.iniciada', dados: { task: 'T5', papel: 'implementador' } });
  assert.ok(r.ok && r.gravado === 'evento', JSON.stringify(r));
}

test('situacao-calada-contenda-serial-com: a task segurada por task em voo de OUTRA entrega cala; com uma task livre no plano, a livre é cobrada', async () => {
  const segurada = { id: 'T2', deps: [], arquivos: ['src/t2.txt'], serial_com: ['GM-11:T5'] };
  const so = cena([], { plano: planoDe([segurada]) });
  outraEntregaComT5(so);
  IGUAL(await situacao(so), 'esperar', true);
  const livre = cena([], { plano: planoDe([segurada, { id: 'T3', deps: [], arquivos: ['src/t3.txt'] }]) });
  outraEntregaComT5(livre);
  const s = await situacao(livre);
  IGUAL(s, 'despachar', false);
  assert.deepEqual(s.acao.itens.map((i) => i.task), ['T3']);
});

test('situacao-calada-dona-alheia: só há task em voo de outra dona viva: o Stop só avisa e a ação sai calada; a task da própria sessão não', async () => {
  const { filho, dono } = donaViva();
  try {
    const s = await situacao(cena([['task.iniciada', { task: 'T1', papel: 'implementador', dono }]]));
    assert.equal(s.calada, true);
    assert.match(s.saida.systemMessage, /dona dela é outra sessão viva/);
    assert.equal(s.fim, true);
    const propria = await situacao(cena([['task.iniciada', { task: 'T1', papel: 'implementador', executor: 'orquestrador', motivo: 'x', dono: { ...dono, sessao: 'S1', pid: null, inicio: null } }]]));
    IGUAL(propria, 'continuar', false);
  } finally { filho.kill(); }
});

test('situacao-calada-depois-do-loop-parar: o `loop.parar` já dito cala o que veio antes; task nova depois dele ou item da fila aberto depois dele voltam a falar', async () => {
  IGUAL(await situacao(cena([['loop.parar', { motivo: 'sem_progresso', stops: 3 }]])), 'despachar', true);
  const comTask = await situacao(cena([['loop.parar', { motivo: 'sem_progresso', stops: 3 }], ['task.iniciada', { task: 'T1', papel: 'implementador', executor: 'orquestrador', motivo: 'x', dono: { sessao: 'S1', pid: null, inicio: null, config: 'a'.repeat(12) } }]]));
  assert.equal(comTask.calada, false, JSON.stringify(comTask.acao));
  const comItem = await situacao(cena([['loop.parar', { motivo: 'sem_progresso', stops: 3 }], TECNICA('T3')], { plano: TRES, ...SLOTS_4 }));
  IGUAL(comItem, 'resolver', false);
});

// ───────────────────────────────────────────────────────────────────────────────── a dúvida aberta do dono

test('situacao-duvida-aberta: a dúvida do dono sem task cala `despachar` e `integrar`; não cala `resolver`, `aprender` nem `parar`; a que cita task não cala o resto', async () => {
  const despachar = await situacao(cena([DUVIDA_NOTA()]));
  IGUAL(despachar, 'despachar', true);
  assert.equal(despachar.fim, false, 'a conta do contador do Stop segue (ele avisa "aguardando o dono")');
  assert.equal(despachar.duvida, true);
  IGUAL(await situacao(cena([...IMPL(), ['review.veredito', { task: 'T1', veredito: 'APROVADO', rodada: 1, blocker: 0, major: 0 }], DUVIDA_NOTA()])), 'integrar', true);
  IGUAL(await situacao(cena([TECNICA('T3'), DUVIDA_NOTA()], { plano: TRES, ...SLOTS_4 })), 'resolver', false);
  IGUAL(await situacao(cena([...IMPL(), REPROVA(), DUVIDA_NOTA()])), 'aprender', false);
  IGUAL(await situacao(cena([...CI_VERMELHO(), DUVIDA_NOTA()])), 'parar', false);
  const comTask = await situacao(cena([DO_DONO('T3')], { plano: TRES, ...SLOTS_4 }));
  IGUAL(comTask, 'despachar', false);
  assert.equal(comTask.duvida, false);
  assert.deepEqual(comTask.acao.itens.map((i) => i.task), ['T1'], 'o Stop despacha 1 por vez, e a T3 (da dúvida) fica segura');
});

// ───────────────────────────────────────────────────────────────────────────────── o que o Stop cobra nunca sai calado

test('situacao-que-cobra: aprender com pendência que não é do dono, parar do núcleo, continuar, retomar, assumir, resolver e concluir nunca saem calados; só a espera da entrega cala continuar, assumir e resolver (como o Stop sempre calou)', async () => {
  const INTEGRADA = [...IMPL(), ['review.veredito', { task: 'T1', veredito: 'APROVADO', rodada: 1, blocker: 0, major: 0 }], ['task.integrada', { task: 'T1', sha: 'a'.repeat(40) }]];
  const casos = {
    aprender: [() => cena([...IMPL(), REPROVA()]), 'aprender'],
    'aprender depois do parar': [() => cena([['loop.parar', { motivo: 'smoke' }]]), 'aprender'],
    parar: [() => cena(CI_VERMELHO()), 'parar'],
    'parar depois do loop.parar': [() => cena([...CI_VERMELHO(), ['loop.parar', { motivo: 'sem_progresso', stops: 3 }]]), 'parar'],
    continuar: [() => cena([['task.iniciada', { task: 'T1', papel: 'implementador', executor: 'orquestrador', motivo: 'x', dono: { sessao: 'S1', pid: null, inicio: null, config: 'a'.repeat(12) } }]]), 'continuar'],
    retomar: [() => cena([['task.iniciada', { task: 'T1', papel: 'implementador', dono: DONA_MORTA }]]), 'retomar'],
    assumir: [() => cena([['task.iniciada', { task: 'T1', papel: 'implementador' }]]), 'assumir'],
    resolver: [() => cena([TECNICA('T3')], { plano: TRES, ...SLOTS_4 }), 'resolver'],
    concluir: [() => { const a = cena(INTEGRADA); a.fechar(); return a; }, 'concluir'], // com a pendência de fechamento fechada pelo caminho real
  };
  for (const [nome, [monta, tipo]] of Object.entries(casos)) {
    IGUAL(await situacao(monta()), tipo, false);
    const sob = monta();
    escreve(sob, 'loop', 'espera.declarada', { motivo: 'suite_longa', ref: 'ci', ate: emHoras(1), renovacao: 0 }, new Date().toISOString());
    const s = await situacao(sob);
    // a espera da entrega cala o que o Stop cobra por BLOCK (resolver, assumir, continuar) e o núcleo troca a órfã por `esperar`; o que o Stop diz por outro caminho (aprender, parar, concluir) passa
    assert.equal(s.calada, ['continuar', 'assumir', 'resolver', 'retomar'].includes(nome), `${nome}: sob a espera da entrega (${JSON.stringify(s.acao)})`);
  }
});

test('situacao-que-cobra-diario-invalido: o diário que a `proximaAcao` recusa (task desconhecida) é `parar diario_invalido` dito pelo Stop, nunca calado, também sob a espera da entrega', async () => {
  const s = await situacao(cena([['task.iniciada', { task: 'T9', papel: 'implementador' }]]));
  IGUAL(s, 'parar', false);
  assert.equal(s.acao.motivo, 'diario_invalido');
  assert.equal(s.fim, true);
  assert.match(JSON.stringify(s.saida), /diario_invalido/);
  const sob = await situacao(cena([['task.iniciada', { task: 'T9', papel: 'implementador' }], espera(emHoras(1))]));
  assert.equal(sob.calada, false);
});

test('situacao-que-cobra-aprender-dono: só a pendência `dono` (mensagem do dono) deixa valer a ação normal, com as caladas de sempre; a pendência de review a vence', async () => {
  const normal = await situacao(cena([DONO_MSG()]));
  IGUAL(normal, 'despachar', false);
  assert.ok(Array.isArray(normal.aprender) && normal.aprender.length === 1, 'o Stop ainda cobra o aviso da mensagem do dono');
  IGUAL(await situacao(cena([DONO_MSG(), espera(emHoras(1))])), 'despachar', true);
  IGUAL(await situacao(cena([DONO_MSG(), ...IMPL(), REPROVA()])), 'aprender', false);
});

test('situacao-parada-com-dona-alheia: só task de outra dona viva e 2 CI vermelhos: a parada do núcleo sai não calada, e o Stop segue só avisando', async () => {
  const { filho, dono } = donaViva();
  try {
    const s = await situacao(cena([['task.iniciada', { task: 'T1', papel: 'implementador', dono }, ], ...CI_VERMELHO()]));
    IGUAL(s, 'parar', false);
    assert.equal(s.acao.motivo, 'ci_vermelho');
    assert.match(s.saida.systemMessage, /dona dela é outra sessão viva.*este Stop só avisa/);
    assert.equal(s.parar, undefined, 'o Stop não grava a parada por esta saída: só avisa');
    const sem = await situacao(cena([['task.iniciada', { task: 'T1', papel: 'implementador', dono }]]));
    assert.equal(sem.calada, true, 'sem a parada, a mesma dona alheia cala');
  } finally { filho.kill(); }
});

// ───────────────────────────────────────────────────────────────────────────────── o aprendizado pendente viaja com a situação

test('situacao-aprender-viaja: com pendência aberta toda devolução calculada depois dela leva `aprender` e o `dst` que o Stop usa para falar; sem pendência, nenhuma leva', async () => {
  const dono = await situacao(cena([DONO_MSG()]));
  assert.equal(dono.fim, false);
  assert.equal(dono.aprender.length, 1);
  assert.equal(typeof dono.dst.mod.stopPodeBloquear, 'function');
  const review = await situacao(cena([...IMPL(), REPROVA()]));
  assert.equal(review.fim, true);
  assert.deepEqual(review.aprender.map((p) => p.tipo), ['review']);
  const calada = await situacao(cena([DONO_MSG(), espera(emHoras(1))]));
  assert.equal(calada.aprender.length, 1, 'também a saída calada pela espera da entrega');
  for (const s of [await situacao(cena()), await situacao(cena(CI_VERMELHO())), await situacao(cena([espera(emHoras(1))]))]) assert.equal('aprender' in s, false);
});

test('situacao-ctx-do-stop-com-aprendizado: com pendência aberta o `ctx.p` do Stop é o de antes das contas que seguem (a ação anterior à fila, o `falouLoop` intacto); sem pendência elas o marcam', async () => {
  const cenaFila = (extra) => cena([...extra, TECNICA('T3')], { plano: TRES, ...SLOTS_4 });
  const comPendencia = {};
  const s = await situacao(cenaFila([DONO_MSG()]), comPendencia);
  assert.equal(s.acao.tipo, 'resolver');
  assert.equal(comPendencia.p.acao.tipo, 'despachar', 'o Stop encerra no aprendizado: a ação de `ctx.p` é a de antes da fila');
  const semPendencia = {};
  await situacao(cenaFila([]), semPendencia);
  assert.equal(semPendencia.p.acao.tipo, 'resolver', 'sem pendência a conta da fila marca a ação final');
  const pouso = (extra) => cena([['S0', 'sessao.pouso', { percent: null, x: 50, via: 'dono' }], ...extra]);
  const ctxA = {};
  await situacao(pouso([]), ctxA);
  assert.equal(ctxA.p.falouLoop, true, 'sem pendência, o aviso de ligar o loop é dito pela conta do pouso');
  const ctxB = {};
  const b = await situacao(pouso([DONO_MSG()]), ctxB);
  assert.ok(b.aprender.length === 1);
  assert.equal(ctxB.p.falouLoop, false, 'com pendência o Stop encerra antes do pouso: o aviso de ligar o loop segue pedido pelos avisos');
});

test('situacao-aprender-lancar-nao-derruba: com pendência aberta, o que lança na conta que o Stop nunca fazia (`proximaAcao` sem ação depois do `loop.parar`) devolve a pendência e a ação como não calada, em vez de lançar; sem pendência o mesmo diário lança como sempre', async () => {
  const semDeps = { entrega: 'GM-10', tasks: [{ id: 'T1', arquivos: ['src/t1.txt'] }] }; // `proximaAcao` lança sem `deps`: a ação fica indefinida
  const chama = (amb) => situacaoDoStop({ raiz: amb.dir, entrega: 'GM-10', dir: amb.entregas, plano: semDeps, sessaoAtual: 'S1' }, {}, {});
  const s = await chama(cena([DONO_MSG(), ['loop.parar', { motivo: 'sem_progresso', stops: 3 }]]));
  assert.equal(s.fim, true);
  assert.equal(s.calada, false);
  assert.equal(s.acao, null);
  assert.equal(s.aprender.length, 1);
  await assert.rejects(chama(cena([['loop.parar', { motivo: 'sem_progresso', stops: 3 }]])), TypeError, 'sem pendência a conta é a de sempre: lança');
});

// ───────────────────────────────────────────────────────────────────────────────── r2: a base alta no limite, e a classe de todo ramo que devolve `calada`

const BA_LIMITE = { base: 170000, limite: 150000, janela: 200000 };
const APROVA = (t = 'T1') => ['review.veredito', { task: t, veredito: 'APROVADO', rodada: 1, blocker: 0, major: 0 }];
const INTEGRADA_T1 = () => [...IMPL(), APROVA(), ['task.integrada', { task: 'T1', sha: 'a'.repeat(40) }]];
const PARAR_SEM_PROGRESSO = () => ['loop.parar', { motivo: 'sem_progresso', stops: 3 }];
/** T1 integrada, a base alta repetida em 2 conversas (170 mil, com o limite em 150 mil) e T2 e T3 livres: o núcleo manda `despachar` só de implementador, e o contexto o troca por `parar contexto_base_alto`. */
function baseAltaNoLimite(extra = []) {
  const amb = cena([...INTEGRADA_T1(), ['S0', 'contexto.base_alta', BA_LIMITE], ['S1', 'contexto.base_alta', BA_LIMITE], ...extra], { plano: TRES, ...SLOTS_4 });
  gravarContexto(amb, 'S1', { percent: 85, tokens: 170000, janela: 200000 });
  gravarBase(amb, 'S1', 170000);
  return amb;
}

test('situacao-calada-base-alta-no-limite: a base alta que JÁ está no limite (`parar contexto_base_alto`) sai calada, sem e com a espera da entrega, e o Stop diz o mesmo aviso de base alta; o vizinho `parar` do núcleo (CI vermelho) segue cobrado', async () => {
  for (const [nome, extra] of [['sem espera', []], ['sob a espera vigente da entrega', [espera(emHoras(1))]]]) {
    const s = await situacao(baseAltaNoLimite(extra));
    assert.equal(s.fim, true, nome);
    assert.deepEqual([s.acao?.tipo, s.acao?.motivo, s.calada], ['parar', 'contexto_base_alto', true], `${nome}: ${JSON.stringify(s.acao)}`);
    assert.match(JSON.stringify(s.saida), /parado por base alta/, nome);
  }
  // a base abaixo do limite continua calada (o caso de situacao-calada-base-alta), e o `parar` do núcleo, em diário com base alta repetida, não cala
  IGUAL(await situacao(baseAltaNoLimite(CI_VERMELHO())), 'parar', false);
  assert.notEqual((await situacao(baseAltaNoLimite(CI_VERMELHO()))).acao.motivo, 'contexto_base_alto');
});

test('situacao-calada-base-alta-no-limite-depois-do-loop-parar: depois do `loop.parar` a base alta no limite segue calada, e o item novo da fila volta a falar (`resolver`, não calado)', async () => {
  const s = await situacao(baseAltaNoLimite([PARAR_SEM_PROGRESSO()]));
  assert.deepEqual([s.acao?.tipo, s.acao?.motivo, s.calada], ['parar', 'contexto_base_alto', true], JSON.stringify(s.acao));
  const comItem = await situacao(baseAltaNoLimite([PARAR_SEM_PROGRESSO(), TECNICA('T3')]));
  IGUAL(comItem, 'resolver', false);
  // sob a espera da entrega o `resolver` do item novo sai calado como qualquer outro (a base alta não é cobrança do núcleo, então nada o cobra por ela)
  IGUAL(await situacao(baseAltaNoLimite([PARAR_SEM_PROGRESSO(), TECNICA('T3'), espera(emHoras(1))])), 'resolver', true);
});

test('situacao-calada-parar-trocado-por-item: depois do `loop.parar`, o item novo da fila que troca a `parar` do núcleo ou o `aprender` por `resolver` leva a cobrança junto, também sob a espera da entrega; a ação que não era cobrada segue calada', async () => {
  const sob = (...evs) => cena([...evs, TECNICA('T3')], { plano: TRES, ...SLOTS_4 });
  // aprender: pendência do `loop.parar {smoke}` aberta
  const aprender = await situacao(sob(['loop.parar', { motivo: 'smoke' }], espera(emHoras(1))));
  IGUAL(aprender, 'resolver', false);
  assert.ok(Array.isArray(aprender.aprender) && aprender.aprender.length > 0, 'o aprendizado segue pendente');
  // parar do núcleo: 2 CI vermelhos e depois o `loop.parar`
  const parar = await situacao(sob(...CI_VERMELHO(), PARAR_SEM_PROGRESSO(), espera(emHoras(1))));
  IGUAL(parar, 'resolver', false);
  // controle: a ação de antes era `despachar` (não cobrada): com a espera da entrega o `resolver` sai calado, como sempre
  const despachar = await situacao(sob(PARAR_SEM_PROGRESSO(), espera(emHoras(1))));
  IGUAL(despachar, 'resolver', true);
  // e sem a espera, o `resolver` do núcleo despachável continua cobrado
  IGUAL(await situacao(sob(PARAR_SEM_PROGRESSO())), 'resolver', false);
});

test('situacao-calada-loop-parar-sem-item-novo: o `loop.parar` já dito, sem item novo, cala o `despachar` e `integrar` mas nunca a `parar` do núcleo nem o `aprender`', async () => {
  IGUAL(await situacao(cena([PARAR_SEM_PROGRESSO()])), 'despachar', true);
  IGUAL(await situacao(cena([...IMPL(), APROVA(), PARAR_SEM_PROGRESSO()])), 'integrar', true);
  IGUAL(await situacao(cena([...CI_VERMELHO(), PARAR_SEM_PROGRESSO()])), 'parar', false);
  IGUAL(await situacao(cena([['loop.parar', { motivo: 'smoke' }]])), 'aprender', false);
});

// ───────────────────────────────────────────────────────────────────────────────── r2: a cópia dos gates com a falha que o diário válido nunca produz

const GATES = fileURLToPath(new URL('..', import.meta.url));
/** Os gates (e o mod, de onde o Stop lê o sinal do loop) em pasta temporária, sem os `omitir` e com os trechos `trocas` [arquivo, de, para] trocados (cada `de` aparece 1 vez). Devolve o `stop-loop.mjs` da cópia. */
function copiaDosGates({ omitir = [], trocas = [] } = {}) {
  const raiz = novoTmp('t5-copia-');
  for (const sub of ['scripts', 'dist', 'lib']) cpSync(join(GATES, sub), join(raiz, 'gates', sub), { recursive: true, filter: (f) => !omitir.includes(f.slice(GATES.length)) });
  cpSync(join(GATES, 'package.json'), join(raiz, 'gates', 'package.json'));
  cpSync(join(GATES, '..', 'mod'), join(raiz, 'mod'), { recursive: true, filter: (f) => !/[/\\](test|node_modules)$/.test(f) });
  for (const [arq, de, para] of trocas) {
    const f = join(raiz, 'gates', arq);
    const texto = readFileSync(f, 'utf8');
    assert.equal(texto.split(de).length - 1, 1, `${arq}: o trecho a trocar aparece 1 vez: ${de}`);
    writeFileSync(f, texto.replace(de, () => para));
  }
  return join(raiz, 'gates', 'scripts', 'stop-loop.mjs');
}
const situacaoDa = async (script, amb, ctx = {}) => (await import(pathToFileURL(script).href)).situacaoDoStop(entradaDe(amb), ctx, {});
/** O sinal do loop armado desta sessão, como o mod o grava (`.harness/contexto/loop-dinamico.<sessao>.json`). */
function armar(amb, sessao = 'S1') {
  mkdirSync(join(amb.dir, '.harness', 'contexto'), { recursive: true });
  writeFileSync(join(amb.dir, '.harness', 'contexto', `loop-dinamico.${sessao}.json`), JSON.stringify({ estado: 'armado', intervalo: 0, dinamico: 1, sessao, em: new Date().toISOString() }));
}
// trocas que deixam o export de pé e tiram a função: `de` é o começo da declaração, `para` a troca seguida da declaração original com o nome dado
const sem = (arq, nome, valor) => [arq, `export function ${nome}(`, `export const ${nome} = ${valor};\nfunction ${nome}Real(`];
const lanca = (arq, nome, msg) => [arq, `export function ${nome}(`, `export function ${nome}() { throw new Error('${msg}'); }\nfunction ${nome}Real(`];

// ───────────────────────────────────────────────────────────────────────────────── todo ramo de falha devolve calada=true e nenhuma ação (o Stop só avisa a causa)

test('situacao-calada-falhas: cada falha de leitura ou de import que impede a conta devolve a saída de aviso, sem ação e calada; o Stop diz a causa e não decide', async () => {
  const torta = () => { const amb = cena(); writeFileSync(join(amb.entregas, 'events.zz.jsonl'), '{torta\n'); return [undefined, amb]; };
  const semDeps = { entrega: 'GM-10', tasks: [{ id: 'T1', arquivos: ['src/t1.txt'] }] }; // `proximaAcao` lança sem `deps`
  const linhas = [
    ['dist/loop.js ausente', () => [copiaDosGates({ omitir: ['dist/loop.js'] }), cena()], /dist\/loop\.js ausente/],
    ['dist/diario.js ausente', () => [copiaDosGates({ omitir: ['dist/diario.js'] }), cena()], /dist\/diario\.js ausente/],
    ['dist/stop.js ausente', () => [copiaDosGates({ omitir: ['dist/stop.js'] }), cena()], /dist\/stop\.js ausente/],
    ['TIPOS_DE_PROGRESSO vazio', () => [copiaDosGates({ trocas: [['dist/loop.js', 'export const TIPOS_DE_PROGRESSO', 'export const TIPOS_DE_PROGRESSO = [];\nconst TIPOS_DE_PROGRESSO_REAL']] }), cena()], /sem TIPOS_DE_PROGRESSO/],
    ['diário ilegível', torta, /diário da entrega GM-10 ilegível/],
    ['dist/pouso-pendente.js ausente', () => [copiaDosGates({ omitir: ['dist/pouso-pendente.js'] }), cena()], /dist\/pouso-pendente\.js ausente/],
    ['scripts/loop.mjs ausente', () => [copiaDosGates({ omitir: ['scripts/loop.mjs'] }), cena()], /scripts\/loop\.mjs ausente ou inválido/],
    ['a dona das tasks lança', () => [copiaDosGates({ trocas: [lanca('scripts/loop-dono.mjs', 'situacoesDasDonas', 'injetado')] }), cena()], /dona das tasks em voo não pôde ser lida/],
    ['soAlheia não é função', () => [copiaDosGates({ trocas: [sem('dist/loop.js', 'soAlheia', '1')] }), cena()], /sem soAlheia/],
    ['esperasVigentes não é função', () => [copiaDosGates({ trocas: [sem('dist/loop.js', 'esperasVigentes', '1')] }), cena()], /sem esperasVigentes/],
    ['a fila lança', () => [copiaDosGates({ trocas: [['scripts/loop.mjs', 'export function filaDaRaiz({ c, plano, eventos, cfgLote, vivos }) {', "export function filaDaRaiz({ c, plano, eventos, cfgLote, vivos }) {\n  throw new Error('injetado');"]] }), cena()], /a fila do orquestrador falhou/],
    ['pendenciasAprendizado lança só no Stop', () => [copiaDosGates({ trocas: [['dist/pendencias.js', 'export function pendenciasAprendizado(', "export function pendenciasAprendizado(...a) { if (new Error().stack.split('\\n')[2].includes('stop-loop.mjs')) throw new Error('injetado'); return pendenciasAprendizadoReal(...a); }\nfunction pendenciasAprendizadoReal("]] }), cena()], /pendenciasAprendizado falhou/],
    ['a conta no limite lança', () => {
      const amb = cena([['S1', 'conversa.decidida', { nada: true }]]);
      gravarContexto(amb, 'S1', { tokens: 250_000, janela: MILHAO, percent: 25 });
      return [copiaDosGates({ trocas: [['scripts/loop.mjs', 'export function acaoDoContexto(acao, ctx, semTeto = () => acao) {', "export function acaoDoContexto(acao, ctx, semTeto = () => acao) {\n  throw new Error('injetado');"]] }), amb];
    }, /a conta no limite de contexto falhou/],
    ['proximaAcao lança', () => [undefined, cena()], /proximaAcao falhou/, semDeps],
  ];
  for (const [nome, monta, re, plano] of linhas) {
    const [script, amb] = monta();
    const s = plano === undefined ? await (script === undefined ? situacao(amb) : situacaoDa(script, amb)) : await situacaoDoStop({ raiz: amb.dir, entrega: 'GM-10', dir: amb.entregas, plano, sessaoAtual: 'S1' }, {}, {});
    assert.equal(s.fim, true, `${nome}: o Stop só avisa`);
    assert.equal(s.calada, true, `${nome}: calada (${JSON.stringify(s.saida)})`);
    assert.equal(s.acao ?? null, null, `${nome}: sem ação`);
    assert.match(JSON.stringify(s.saida), re, nome);
  }
});

test('situacao-calada-sem-saida: a ação que o Stop não sabe dizer (`resolver` sem itens) sai calada, sem `block` nem aviso', async () => {
  const script = copiaDosGates({ trocas: [['dist/fila.js', 'export function comFila(', 'export function comFila() { return { tipo: \'resolver\', itens: [], junto: null }; }\nfunction comFilaReal(']] });
  const s = await situacaoDa(script, cena());
  assert.equal(s.acao.tipo, 'resolver');
  assert.equal(s.saida, null);
  assert.equal(s.fim, true);
  assert.equal(s.calada, true);
});

// ───────────────────────────────────────────────────────────────────────────────── o `loop.parar` seguido de pouso, espera ou item já tratado

test('situacao-calada-loop-parar-pousar-ou-esperar: depois do `loop.parar` o item novo não troca o `pousar` do teto nem a espera do pouso adiado: a saída segue calada; sem teto, o mesmo item volta a falar', async () => {
  const noTeto = cena([['S1', 'conversa.decidida', { nada: true }], PARAR_SEM_PROGRESSO(), TECNICA('T3')], { plano: TRES, ...SLOTS_4 });
  gravarContexto(noTeto, 'S1', { tokens: 250_000, janela: MILHAO, percent: 25 });
  IGUAL(await situacao(noTeto), 'pousar', true);
  const adiada = adiado();
  adiada.semear([PARAR_SEM_PROGRESSO(), TECNICA('T3')]);
  gravarContexto(adiada, 'S1', { percent: 55 });
  const e = await situacao(adiada);
  assert.deepEqual([e.acao.tipo, e.acao.motivo, e.calada], ['esperar', 'pouso_adiado', true], JSON.stringify(e.acao));
  const abaixo = cena([['S1', 'conversa.decidida', { nada: true }], PARAR_SEM_PROGRESSO(), TECNICA('T3')], { plano: TRES, ...SLOTS_4 });
  gravarContexto(abaixo, 'S1', { tokens: 100_000, janela: MILHAO, percent: 10 });
  IGUAL(await situacao(abaixo), 'resolver', false);
});

test('situacao-calada-loop-parar-item-ja-tratado: o item aberto depois do `loop.parar` que já está sendo tratado (aguardando a Sombra) não fala: a ação de antes segue calada, e a `parar` do núcleo segue cobrada', async () => {
  const aguardando = { trocas: [['scripts/loop.mjs', 'export function filaDaRaiz({ c, plano, eventos, cfgLote, vivos }) {', 'export function filaDaRaiz(a) { const f = filaDaRaizReal(a); return { ...f, itens: f.itens.map((i) => ({ ...i, aguardando: true })) }; }\nfunction filaDaRaizReal({ c, plano, eventos, cfgLote, vivos }) {']] };
  const script = copiaDosGates(aguardando);
  IGUAL(await situacaoDa(script, cena([PARAR_SEM_PROGRESSO(), TECNICA('T3')], { plano: TRES, ...SLOTS_4 })), 'despachar', true);
  IGUAL(await situacaoDa(script, cena([...CI_VERMELHO(), PARAR_SEM_PROGRESSO(), TECNICA('T3')], { plano: TRES, ...SLOTS_4 })), 'parar', false);
  // o controle: sem o tratamento o mesmo item fala (`resolver`, cobrado)
  IGUAL(await situacao(cena([PARAR_SEM_PROGRESSO(), TECNICA('T3')], { plano: TRES, ...SLOTS_4 })), 'resolver', false);
});

// ───────────────────────────────────────────────────────────────────────────────── `resolver` no teto ou com o pouso pendente: o Stop só avisa

test('situacao-calada-resolver-sem-despacho: a pergunta técnica aberta com o pouso pendente sai calada (o Stop só avisa que o pouso vem antes); no teto, com a task em voo de agente morto, o `resolver` é cobrado (o pouso não vem); sem eles, a mesma pergunta é cobrada', async () => {
  const cenaT = (extra = []) => cena([...extra, TECNICA('T3')], { plano: TRES, ...SLOTS_4 });
  // no teto o núcleo diz `pousar` (e o pouso vence a fila): o `resolver` só chega aqui com a task em voo de agente morto (`retomar` + o item em `junto`), e o Stop o cobra (dist/stop.js, GM-31 T9 r1)
  const teto = cenaT([['task.iniciada', { task: 'T1', papel: 'implementador', dono: DONA_MORTA }]]);
  gravarContexto(teto, 'S1', { percent: 55 });
  IGUAL(await situacao(teto), 'resolver', false);
  // pouso pedido e medido (a fronteira do veredito, o /clear pendente) com a task em voo de agente morto: o item da fila vem com o `retomar`, e o Stop só avisa que o /clear vem antes
  const pendente = cenaT([...IMPL(), APROVA(), ['S0', 'sessao.pouso', { percent: 61, x: 50 }], ['task.iniciada', { task: 'T2', papel: 'implementador', dono: DONA_MORTA }]]);
  gravarContexto(pendente, 'S1', { percent: 61 });
  armar(pendente);
  const p = await situacao(pendente);
  assert.equal(p.acao.tipo, 'resolver', JSON.stringify(p.acao));
  assert.equal(p.calada, true);
  assert.match(JSON.stringify(p.saida), /pouso pendente; a fila do orquestrador e da Sombra fica para depois/);
  IGUAL(await situacao(cenaT()), 'resolver', false);
});

// ───────────────────────────────────────────────────────────────────────────────── o pouso pendente, em cada um dos 4 avisos

test('situacao-calada-pouso-ramos: cada aviso do pouso pendente (ligar o loop, aguardar a conversa limpa sem o mod, aguardar o pouso do mod, digitar /clear) sai calado', async () => {
  const POUSO = ['S0', 'sessao.pouso', { percent: null, x: 50, via: 'dono' }];
  const desligado = await situacao(cena([POUSO]));
  IGUAL(desligado, 'parar', true, /ligar o loop automático/);
  const semMod = cena([POUSO]);
  armar(semMod);
  IGUAL(await situacao(semMod), 'parar', true, /pouso pendente sem o mod; aguardando a conversa ser limpa/);
  const medido = () => {
    const amb = cena([...IMPL(), APROVA(), ['S0', 'sessao.pouso', { percent: 61, x: 50 }]]);
    gravarContexto(amb, 'S1', { percent: 61 });
    armar(amb);
    return amb;
  };
  const comMod = await situacao(medido());
  assert.equal(comMod.calada, true, JSON.stringify(comMod.acao));
  assert.match(JSON.stringify(comMod.saida), /aguardando o pouso do mod \(a conversa precisa ser limpa e medida/);
  // o mod que não está ativo (`jaParou` quebrado, o ramo que o diário real não alcança): armado manda digitar /clear
  const script = copiaDosGates({ trocas: [lanca('dist/pouso.js', 'jaParou', 'jaParou quebrado')] });
  const clear = await situacaoDa(script, medido());
  assert.equal(clear.calada, true, JSON.stringify(clear.acao));
  assert.match(JSON.stringify(clear.saida), /digite \/clear para retomar em conversa limpa/);
});
