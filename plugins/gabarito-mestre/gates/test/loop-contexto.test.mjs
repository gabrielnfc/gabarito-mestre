// GM-26 T5 (REQ-TOK-1, REQ-POU-1, REQ-SOM-1): o CLI do loop com o limite em tokens, o `iniciar` que confere o pouso, a conversa suja, a base alta e o perdão do despacho negado.
// Tudo pelo `loop.mjs` real (processo filho) e pelos arquivos que o mod grava (`.harness/contexto/<sessao>.json`, `base.<sessao>.json`): nenhum teste monta a decisão à mão.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import * as diario from '../dist/diario.js';
import { promptDoLoop, PROMPT_LOOP_MAX } from '../scripts/loop-aprendizado.mjs';
import { contextoDaSessao } from '../scripts/loop.mjs';
import { consultarRegraBaseAlta, textoDaBaseAltaRepetida } from '../../mod/gabarito.mjs';
import { proximaAcao } from '../dist/loop.js';
import { fileURLToPath } from 'node:url';
import { montar, rodar } from './_adaptador-helpers.mjs';
import { SCRIPT, CONFIG_PADRAO, planoDe, ambiente, ambReq, grava, relogioDe, comOrigin, bytesDoDiario, gravarContexto, gravarBase } from './_loop-cli-helpers.mjs';

const ONBOARDING = { ...CONFIG_PADRAO, fluxo: { resolvidoEm: '2026-11-01T00:00:00Z' } };
const UM = [{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }];
const plano1 = (config = CONFIG_PADRAO) => ambiente({ config, plano: planoDe(UM) });
const proxima = (amb, sessao = 'S1', { vivos = '0', extra = {} } = {}) => amb.cli(['proxima', '--sessao', sessao, '--vivos', vivos], { extra });
const acaoDe = (amb, sessao = 'S1', o = {}) => {
  const r = proxima(amb, sessao, o);
  assert.equal(r.rc, 0, r.out + r.err);
  return r.j.acao;
};
const M = 1_000_000;
/** Roda o comando e exige rc 0, mostrando a saída quando falha. */
// GM-27 T33 (muda asserção): o veredito é da dona do revisor; depois do /clear essa conversa é a S2, e `o` a dá ao comando
const reprovar = (amb, t, o) => {
  const wt = amb.wt(t);
  mkdirSync(join(wt, '.tmp-gabarito'), { recursive: true });
  writeFileSync(join(wt, '.tmp-gabarito', 'review-r1.md'), '- MAJOR a.txt:1 achado\n');
  const r = ok(amb, ['veredito', t, 'REPROVADO', '1', '0', '1'], o);
  amb.fechar(); // REQ-APR-2: o MAJOR abre pendência de aprendizado, que vence o despacho
  return r;
};
const ok = (amb, args, o) => {
  const r = amb.cli(args, o);
  assert.equal(r.rc, 0, `${args.join(' ')}: ${r.out}${r.err}`);
  return r;
};
const PR = (numero, estado) => ['fato.medido', { chave: 'pr', fonte: 'gh', valor: { numero, estado, branch: 'enabler/GM-10-loop' } }];
/** `sessao.inicio` da sessão, com `ts` dado (o /clear ou o início). */
const inicioEm = (amb, sessao, origem, ts) => assert.equal(diario.append(amb.entregas, sessao, { ts: new Date(ts).toISOString(), autor: 't@t', sessao, agente: 'orquestrador', tipo: 'sessao.inicio', dados: { origem } }).ok, true);

describe('REQ-TOK-1: o limite em tokens vale no CLI', () => {
  test('proxima-limite-em-tokens: janela de 1 milhão ⇒ pousa em 200 mil, não em 50 %; janela de 200 mil ⇒ pousa em 100 mil (X %); o que vier primeiro', () => {
    const amb = plano1();
    gravarContexto(amb, 'S1', { tokens: 199_999, janela: M });
    const abaixo = proxima(amb);
    assert.equal(abaixo.j.acao.tipo, 'despachar');
    assert.equal(abaixo.j.sinais.x, 20, '200 mil de 1 milhão = 20 %');
    assert.equal(abaixo.j.sinais.percent, 19.9999);
    gravarContexto(amb, 'S1', { tokens: 200_000, janela: M });
    const no = proxima(amb);
    assert.equal(no.j.acao.tipo, 'pousar');
    assert.equal(no.j.sinais.percent, 20);
    gravarContexto(amb, 'S1', { tokens: 99_999, janela: 200_000 });
    assert.equal(acaoDe(amb).tipo, 'despachar');
    gravarContexto(amb, 'S1', { tokens: 100_000, janela: 200_000 });
    assert.equal(acaoDe(amb).tipo, 'pousar', '50 % de 200 mil vem antes dos 200 mil');
    // GABARITO_POUSO_X segue como porcentagem e vale o que vier primeiro
    gravarContexto(amb, 'S1', { tokens: 100_000, janela: M });
    assert.equal(acaoDe(amb, 'S1', { extra: { GABARITO_POUSO_X: '10' } }).tipo, 'pousar', '10 % de 1 milhão = 100 mil');
    assert.equal(acaoDe(amb).tipo, 'despachar', 'controle: sem o X, 100 mil de 1 milhão ainda cabe');
  });

  test('proxima-limite-com-config-de-origin: contexto.max_tokens do harness.config.json de origin/HEAD muda o limite até a saída (o objeto de origin inteiro chega à função)', () => {
    const amb = plano1();
    gravarContexto(amb, 'S1', { tokens: 120_000, janela: M });
    assert.equal(acaoDe(amb).tipo, 'despachar', 'controle: padrão 200 mil');
    comOrigin(amb, { ...CONFIG_PADRAO, contexto: { max_tokens: 100_000 } });
    const r = proxima(amb);
    assert.equal(r.j.acao.tipo, 'pousar');
    assert.equal(r.j.sinais.x, 10, '100 mil de 1 milhão');
    assert.equal(r.j.aviso?.some((a) => /contexto/.test(a)) ?? false, false, 'config válida não avisa');
  });

  test('proxima-config-de-contexto-invalida-avisa: chave inválida cai no padrão COM aviso; config de origin ilegível avisa pelo contexto também', () => {
    const amb = plano1();
    gravarContexto(amb, 'S1', { tokens: 150_000, janela: M });
    comOrigin(amb, { ...CONFIG_PADRAO, contexto: { max_tokens: 'cem mil' } });
    const r = proxima(amb);
    assert.equal(r.j.acao.tipo, 'despachar', 'vale o padrão de 200 mil');
    assert.ok(r.j.aviso.some((a) => /contexto\.max_tokens inválido/.test(a)), JSON.stringify(r.j.aviso));
    const amb2 = plano1();
    gravarContexto(amb2, 'S1', { tokens: 150_000, janela: M });
    comOrigin(amb2, '{ não é json');
    const r2 = proxima(amb2);
    assert.ok(r2.j.aviso.some((a) => /contexto: config de origin inválida/.test(a)), JSON.stringify(r2.j.aviso));
  });

  test('proxima-avisa-sem-tokens: leitura sem tokens vale só a porcentagem, com aviso; leitura medindo e sem leitura não avisam', () => {
    const amb = plano1();
    gravarContexto(amb, 'S1', { percent: 10 });
    const r = proxima(amb);
    assert.ok(r.j.aviso.some((a) => /sem tokens na leitura do contexto: vale só a porcentagem/.test(a)), JSON.stringify(r.j.aviso));
    gravarContexto(amb, 'S1', { percent: undefined, aguardando: true });
    assert.equal((proxima(amb).j.aviso ?? []).some((a) => /sem tokens/.test(a)), false, 'medindo não é falta de tokens');
    const sem = plano1();
    assert.equal((proxima(sem).j.aviso ?? []).some((a) => /sem tokens/.test(a)), false, 'sem leitura nenhuma, nada a avisar');
  });

  test('limite-com-task-em-voo-nao-pousa: passar do limite com task em voo não interrompe nem pousa (vivos esperam; órfã é retomada); nada é gravado', () => {
    const amb = plano1();
    for (const a of [['abrir', 'T1'], ['iniciar', 'T1', 'implementador']]) assert.equal(amb.cli(a).rc, 0, a.join(' '));
    gravarContexto(amb, 'S1', { tokens: 300_000, janela: M });
    const antes = amb.eventos().length;
    assert.deepEqual(acaoDe(amb, 'S1', { vivos: '1' }), { tipo: 'esperar', motivo: 'agentes vivos antes do pouso' });
    assert.deepEqual(acaoDe(amb, 'S1', { vivos: '0' }), { tipo: 'retomar', task: 'T1' }, 'sem agente a task em voo é órfã: retoma, não pousa');
    assert.equal(amb.eventos().length, antes);
  });

  test('aceite-base-107-janela-200: base de 107 mil em 200 mil despacha; depois do veredito não pousa em 149.999 e pousa em 150.000 (x = 75 %)', () => {
    const amb = ambiente();
    gravarContexto(amb, 'S1', { tokens: 107_000, janela: 200_000 });
    gravarBase(amb, 'S1', 107_000, 200_000);
    const a = proxima(amb);
    assert.equal(a.j.acao.tipo, 'despachar', JSON.stringify(a.j.acao));
    assert.equal(a.j.sinais.percent, null, 'base conhecida e nenhum veredito: a fronteira atual não pousa');
    amb.aprovar('T1');
    gravarContexto(amb, 'S1', { tokens: 149_999, janela: 200_000 });
    const abaixo = proxima(amb);
    assert.deepEqual(abaixo.j.acao, { tipo: 'integrar', tasks: ['T1'] });
    assert.equal(abaixo.j.sinais.x, 75);
    assert.equal(abaixo.j.sinais.percent, 74.9995);
    gravarContexto(amb, 'S1', { tokens: 150_000, janela: 200_000 });
    assert.deepEqual(acaoDe(amb), { tipo: 'pousar' }, 'com base conhecida a conversa não é suja: sem `antes`');
    // janela de 1 milhão, mesma base: 200 mil
    gravarContexto(amb, 'S1', { tokens: 199_999, janela: M });
    gravarBase(amb, 'S1', 107_000, M);
    assert.equal(acaoDe(amb).tipo, 'integrar');
    gravarContexto(amb, 'S1', { tokens: 200_000, janela: M });
    assert.deepEqual(acaoDe(amb), { tipo: 'pousar' });
  });

  test('prompt-do-loop: pousar devolve `prompt_loop` até 300 caracteres com a entrega e o proxima, nunca o instantâneo; promptDoLoop respeita o teto com id enorme', () => {
    const amb = plano1();
    const r = amb.cli(['pousar', '--sessao', 'S1']);
    assert.equal(r.rc, 0, r.out + r.err);
    const p = r.j.prompt_loop;
    assert.equal(typeof p, 'string');
    assert.ok(p.length <= PROMPT_LOOP_MAX && PROMPT_LOOP_MAX === 300, `${p.length}`);
    assert.match(p, /GM-10/);
    assert.match(p, /proxima/);
    assert.ok(!p.includes(String(r.j.instantaneo).slice(0, 40)), 'o prompt é ponteiro, não o instantâneo');
    assert.equal(typeof r.j.instantaneo, 'string', 'o instantâneo segue no retorno, para quem o quiser');
    assert.ok(promptDoLoop(`GM-${'9'.repeat(5000)}`).length <= PROMPT_LOOP_MAX);
  });
});

describe('REQ-POU-1: conversa suja, base alta e aguardando', () => {
  test('proxima-conversa-suja: 400 mil sem base pousa, mas o registro vem antes (antes: decidido); depois do decidido, só o pousar; o registro de outra sessão não vale', () => {
    const amb = plano1();
    gravarContexto(amb, 'S1', { tokens: 400_000, janela: M });
    assert.deepEqual(acaoDe(amb), { tipo: 'pousar', antes: 'decidido' });
    assert.equal(amb.cli(['decidido', '--nada', '--sessao', 'S2']).rc, 0);
    assert.deepEqual(acaoDe(amb), { tipo: 'pousar', antes: 'decidido' }, 'o decidido da S2 não vale para a S1');
    assert.equal(amb.cli(['decidido', '--texto', 'usar a fila X', '--sessao', 'S1']).rc, 0);
    assert.deepEqual(acaoDe(amb), { tipo: 'pousar' });
  });

  test('suja-com-veredito-pelo-cli: entrega com veredito antigo e conversa suja também exige o registro; com base conhecida não (a conversa é do loop)', () => {
    const amb = ambiente();
    amb.aprovar('T1');
    gravarContexto(amb, 'S1', { tokens: 400_000, janela: M });
    assert.deepEqual(acaoDe(amb), { tipo: 'pousar', antes: 'decidido' });
    gravarBase(amb, 'S1', 60_000, M);
    assert.deepEqual(acaoDe(amb), { tipo: 'pousar' });
  });

  test('proxima-aguardando-despacha: leitura medindo (com ou SEM percent) nunca pousa, mesmo com 400 mil; sem leitura o pouso pendente pelo diário segue valendo', () => {
    const amb = plano1(ONBOARDING);
    assert.equal(amb.cli(['pousar', '--sessao', 'S1']).rc, 0);
    assert.deepEqual(acaoDe(amb), { tipo: 'esperar', motivo: 'pouso_pendente' }, 'controle: sem leitura própria o pouso gravado e não fechado segue pendente');
    gravarContexto(amb, 'S1', { percent: undefined, aguardando: true });
    const sem = proxima(amb);
    assert.equal(sem.j.acao.tipo, 'despachar', `medindo sem percent não é "sem leitura": ${JSON.stringify(sem.j.acao)}`);
    assert.equal(sem.j.sinais.percent, null);
    gravarContexto(amb, 'S1', { percent: 80, tokens: 400_000, janela: M, aguardando: true });
    assert.equal(acaoDe(amb).tipo, 'despachar', 'medindo com valor parcial alto também não pousa');
    gravarContexto(amb, 'S1', { percent: 'x', aguardando: true });
    assert.deepEqual(acaoDe(amb), { tipo: 'esperar', motivo: 'pouso_pendente' }, 'percent presente e torto é arquivo corrompido: sem leitura, e o pouso pendente volta a valer');
  });

  test('base-medindo-nao-vira-base: com a leitura medindo, a base gravada não decide nada (percent nulo, x nunca)', () => {
    const amb = plano1();
    gravarContexto(amb, 'S1', { percent: undefined, aguardando: true });
    gravarBase(amb, 'S1', 190_000, 200_000);
    const r = proxima(amb);
    assert.equal(r.j.acao.tipo, 'despachar');
    assert.equal(r.j.sinais.percent, null);
    assert.equal(r.j.sinais.x, 101);
  });

  test('base-anterior-ao-clear-nao-vale: base.<sessao>.json mais velha que o último /clear da sessão é ignorada (volta a ser conversa suja)', () => {
    const amb = plano1();
    const t0 = Date.now();
    gravarBase(amb, 'S1', 60_000, M, t0 - 60_000);
    gravarContexto(amb, 'S1', { tokens: 400_000, janela: M }, t0);
    inicioEm(amb, 'S1', 'clear', t0 - 30_000);
    assert.deepEqual(acaoDe(amb), { tipo: 'pousar', antes: 'decidido' }, 'sem base válida a conversa é suja');
    gravarBase(amb, 'S1', 60_000, M, t0 - 10_000);
    const vale = proxima(amb);
    assert.equal(vale.j.acao.tipo, 'despachar', 'a base de depois do /clear vale: conversa limpa, sem veredito não pousa');
    assert.equal(vale.j.sinais.percent, null);
  });

  test('worktree-e-principal-leem-o-mesmo-contexto: proxima e decidido rodados de dentro da worktree da task leem o arquivo da raiz principal', () => {
    const amb = plano1();
    ok(amb, ['abrir', 'T1']);
    gravarContexto(amb, 'S1', { tokens: 400_000, janela: M });
    const deDentro = amb.cli(['proxima', '--entrega', 'GM-10', '--sessao', 'S1', '--vivos', '0'], { cwd: amb.wt('T1') });
    assert.equal(deDentro.rc, 0, deDentro.out + deDentro.err);
    assert.deepEqual(deDentro.j.acao, { tipo: 'pousar', antes: 'decidido' });
    const d = amb.cli(['decidido', '--nada', '--entrega', 'GM-10', '--sessao', 'S1'], { cwd: amb.wt('T1') });
    assert.equal(d.rc, 0, d.out + d.err);
    assert.deepEqual(acaoDe(amb), { tipo: 'pousar' }, 'o registro gravado de dentro da worktree vale para a leitura da principal');
  });

  test('duas-sessoes-nao-se-veem: leitura, base e decidido são da sessão que pergunta', () => {
    const amb = plano1();
    gravarContexto(amb, 'S1', { tokens: 400_000, janela: M });
    gravarContexto(amb, 'S2', { tokens: 10_000, janela: M });
    gravarBase(amb, 'S2', 10_000, M);
    assert.deepEqual(acaoDe(amb, 'S1'), { tipo: 'pousar', antes: 'decidido' });
    assert.equal(acaoDe(amb, 'S2').tipo, 'despachar', 'a S2 não vê a leitura da S1');
    assert.equal(amb.cli(['decidido', '--nada', '--sessao', 'S2']).rc, 0);
    assert.deepEqual(acaoDe(amb, 'S1'), { tipo: 'pousar', antes: 'decidido' }, 'o registro da S2 não vale para a S1');
    assert.equal(proxima(amb, 'S3').j.sinais.percent, null, 'sessão sem arquivo: sem leitura');
  });

  const baseAltaEm = (amb, rel, lista) => grava(amb, rel, lista.map(([sessao]) => [sessao, 'contexto.base_alta', { base: 140_000, limite: 150_000, janela: 200_000 }]));

  test('proxima-base-alta-limpa-uma-vez: 1º evento de base alta na sessão ⇒ pousa pela regra normal, sem `antes`', () => {
    const amb = plano1();
    baseAltaEm(amb, relogioDe(), [['S1']]);
    gravarContexto(amb, 'S1', { tokens: 140_000, janela: 200_000 });
    gravarBase(amb, 'S1', 140_000, 200_000);
    const r = proxima(amb);
    assert.deepEqual(r.j.acao, { tipo: 'pousar' });
    assert.equal(r.j.sinais.x, 70, 'x = min(limite, percent): a base alta pousa já');
    assert.ok(r.j.aviso.some((a) => /suba contexto\.teto_janela_pct de 75 para pelo menos 90/.test(a)), JSON.stringify(r.j.aviso));
  });

  test('proxima-base-alta-para: a conversa seguinte repete a base alta sem task entre as duas ⇒ parar contexto_base_alto, com o que compõe a base e a saída; nada é gravado', () => {
    const amb = plano1();
    baseAltaEm(amb, relogioDe(), [['S1'], ['S2']]);
    gravarContexto(amb, 'S2', { tokens: 140_000, janela: 200_000 });
    gravarBase(amb, 'S2', 140_000, 200_000);
    const antes = bytesDoDiario(amb);
    const r = proxima(amb, 'S2');
    assert.equal(r.rc, 0, r.out + r.err);
    const a = r.j.acao;
    assert.equal(a.tipo, 'parar');
    assert.equal(a.motivo, 'contexto_base_alto');
    assert.deepEqual([a.base, a.limite, a.janela], [140_000, 150_000, 200_000]);
    assert.match(a.compoe, /conectores da conta/);
    assert.match(a.saida, /contexto\.teto_janela_pct de 75 para pelo menos 90/);
    assert.match(a.saida, /tire conectores/);
    assert.deepEqual(bytesDoDiario(amb), antes, 'parar por base alta não grava loop.parar');
    assert.equal(amb.tipos().includes('loop.parar'), false);
  });

  test('base-alta-repetida-acima-do-limite-para: base ≥ limite na conversa que repetiu, com veredito no diário ⇒ proxima para (não pousa de novo) e iniciar do implementador recusa contexto_base_alto', () => {
    for (const base of [140_000, 170_000, 199_000]) {
      const amb = ambiente({ plano: planoDe([{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }, { id: 'T3', deps: [], arquivos: ['src/t3.txt'] }]) });
      for (const a of [['abrir', 'T1'], ['abrir', 'T3'], ['iniciar', 'T1', 'implementador']]) ok(amb, a);
      amb.commitNaWt('T1', 'src/t1.txt');
      ok(amb, ['concluir', 'T1']);
      ok(amb, ['iniciar', 'T1', 'revisor']);
      ok(amb, ['veredito', 'T1', 'APROVADO', '1', '0', '0']);
      ok(amb, ['integrar', 'T1']);
      grava(amb, relogioDe(), [['S1', 'contexto.base_alta', { base: 140_000, limite: 150_000, janela: 200_000 }], ['S2', 'contexto.base_alta', { base: 140_000, limite: 150_000, janela: 200_000 }]]);
      gravarContexto(amb, 'S2', { tokens: base, janela: 200_000 });
      gravarBase(amb, 'S2', base, 200_000);
      const antes = bytesDoDiario(amb);
      const a = proxima(amb, 'S2').j.acao;
      assert.equal(a.motivo, 'contexto_base_alto', `base ${base}: ${JSON.stringify(a)}`);
      assert.equal(a.tipo, 'parar', `base ${base}`);
      const r = amb.cli(['iniciar', 'T3', 'implementador', '--sessao', 'S2']);
      assert.equal(r.j.erro, 'contexto_base_alto', `base ${base}: ${r.out + r.err}`);
      assert.deepEqual(bytesDoDiario(amb), antes, 'nada gravado');
    }
  });

  test('base-alta-com-task-entre-as-duas-limpa: evento de task entre os dois eventos de base alta ⇒ limpa de novo, não para', () => {
    const amb = plano1();
    const rel = relogioDe();
    grava(amb, rel, [['S1', 'contexto.base_alta', { base: 140_000, limite: 150_000, janela: 200_000 }], ['task.iniciada', { task: 'T1', papel: 'implementador' }], ['S2', 'contexto.base_alta', { base: 140_000, limite: 150_000, janela: 200_000 }]]);
    gravarContexto(amb, 'S2', { tokens: 140_000, janela: 200_000 });
    gravarBase(amb, 'S2', 140_000, 200_000);
    const a = acaoDe(amb, 'S2');
    assert.notEqual(a.motivo, 'contexto_base_alto', JSON.stringify(a));
  });

  test('base-alta-deixa-revisor-e-correcao: parado por base alta, o revisor e a correção seguem; task nova espera', () => {
    const amb = ambiente({ plano: planoDe([{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }, { id: 'T3', deps: [], arquivos: ['src/t3.txt'] }]) });
    // a dona é a S1 pelo AMBIENTE (a autoria do evento segue em `loop`); o `proxima` e o `iniciar` depois do /clear são da S2
    const daS1 = { extra: { CLAUDE_CODE_SESSION_ID: 'S1' } };
    for (const a of [['abrir', 'T1'], ['iniciar', 'T1', 'implementador']]) ok(amb, a, daS1);
    amb.commitNaWt('T1', 'src/t1.txt');
    ok(amb, ['concluir', 'T1'], daS1);
    baseAltaEm(amb, relogioDe(), [['S1'], ['S2']]);
    gravarContexto(amb, 'S2', { tokens: 140_000, janela: 200_000 });
    gravarBase(amb, 'S2', 140_000, 200_000);
    const rev = acaoDe(amb, 'S2');
    assert.equal(rev.tipo, 'despachar');
    assert.deepEqual(rev.itens.map((i) => `${i.task} ${i.papel}`), ['T1 revisor'], 'a T3 nova ficou de fora');
    ok(amb, ['iniciar', 'T1', 'revisor', '--sessao', 'S2']);
    reprovar(amb, 'T1', { extra: { CLAUDE_CODE_SESSION_ID: 'S2' } });
    const cor = acaoDe(amb, 'S2');
    assert.equal(cor.tipo, 'despachar');
    assert.deepEqual(cor.itens.map((i) => `${i.task} ${i.papel}`), ['T1 correcao']);
  });
});

describe('REQ-POU-1: iniciar confere o pouso e o limite antes de gravar', () => {
  test('iniciar-recusa-pouso-pendente: pouso gravado e não fechado recusa todo papel, com `--sessao`, pelo ambiente e sem sessão; o diário fica com os mesmos bytes', () => {
    const amb = plano1(ONBOARDING);
    assert.equal(amb.cli(['abrir', 'T1']).rc, 0);
    assert.equal(amb.cli(['pousar', '--sessao', 'S1']).rc, 0);
    const antes = bytesDoDiario(amb);
    for (const [args, extra] of [[['iniciar', 'T1', 'implementador', '--sessao', 'S1'], {}], [['iniciar', 'T1', 'implementador'], { CLAUDE_CODE_SESSION_ID: 'S1' }], [['iniciar', 'T1', 'implementador'], {}], [['iniciar', 'T1', 'revisor'], {}]]) {
      const r = amb.cli(args, { extra });
      assert.equal(r.rc, 1, `${args.join(' ')}: ${r.out}${r.err}`);
      assert.equal(r.j.erro, 'pouso_pendente');
      assert.deepEqual(bytesDoDiario(amb), antes, 'nada gravado');
    }
    // com a leitura própria no limite o pouso também está pendente
    const lido = ambiente({ config: ONBOARDING, plano: planoDe([{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }, { id: 'T3', deps: [], arquivos: ['src/t3.txt'] }]) });
    lido.aprovar('T1'); // a fronteira: o pouso medido só vale depois de um review.veredito
    ok(lido, ['abrir', 'T3']);
    gravarContexto(lido, 'S1', { tokens: 300_000, janela: M });
    ok(lido, ['decidido', '--nada', '--sessao', 'S1']); // conversa suja: o registro vem antes do pouso (r1 MAJOR 2)
    ok(lido, ['pousar', '--sessao', 'S1']);
    assert.equal(lido.cli(['iniciar', 'T3', 'implementador', '--sessao', 'S1']).j.erro, 'pouso_pendente');
    assert.equal(lido.cli(['iniciar', 'T3', 'revisor', '--sessao', 'S1']).j.erro, 'pouso_pendente', 'o revisor também espera o pouso pendente');
    // depois do /clear (leitura nova da sessão nova, abaixo do limite) passa
    inicioEm(lido, 'S2', 'clear', Date.now());
    gravarContexto(lido, 'S2', { tokens: 20_000, janela: M });
    ok(lido, ['iniciar', 'T3', 'implementador', '--sessao', 'S2']);
  });

  test('iniciar-revisor-acima-do-limite-passa: leitura no limite barra implementador e correção, não o revisor', () => {
    const amb = ambiente({ plano: planoDe([{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }, { id: 'T3', deps: [], arquivos: ['src/t3.txt'] }]) });
    for (const a of [['abrir', 'T1'], ['abrir', 'T3'], ['iniciar', 'T1', 'implementador']]) ok(amb, a);
    amb.commitNaWt('T1', 'src/t1.txt');
    ok(amb, ['concluir', 'T1']);
    gravarContexto(amb, 'S1', { tokens: 250_000, janela: M });
    const antes = bytesDoDiario(amb);
    const r = amb.cli(['iniciar', 'T3', 'implementador', '--sessao', 'S1']);
    assert.equal(r.j.erro, 'contexto_acima_do_limite', r.out + r.err);
    assert.deepEqual(bytesDoDiario(amb), antes);
    ok(amb, ['iniciar', 'T1', 'revisor', '--sessao', 'S1']);
    reprovar(amb, 'T1');
    assert.equal(amb.cli(['iniciar', 'T1', 'correcao', '--sessao', 'S1']).j.erro, 'contexto_acima_do_limite', 'a correção é papel de implementar: também espera o /clear');
  });

  test('iniciar-base-alta-so-barra-implementador: parado por base alta, revisor e correção iniciam; implementador não, e a mensagem diz a saída', () => {
    const amb = ambiente({ plano: planoDe([{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }, { id: 'T3', deps: [], arquivos: ['src/t3.txt'] }]) });
    const daS1 = { extra: { CLAUDE_CODE_SESSION_ID: 'S1' } };
    for (const a of [['abrir', 'T1'], ['abrir', 'T3'], ['iniciar', 'T1', 'implementador']]) ok(amb, a, daS1);
    amb.commitNaWt('T1', 'src/t1.txt');
    ok(amb, ['concluir', 'T1'], daS1);
    grava(amb, relogioDe(), [['S1', 'contexto.base_alta', { base: 140_000, limite: 150_000, janela: 200_000 }], ['S2', 'contexto.base_alta', { base: 140_000, limite: 150_000, janela: 200_000 }]]);
    gravarContexto(amb, 'S2', { tokens: 140_000, janela: 200_000 });
    gravarBase(amb, 'S2', 140_000, 200_000);
    const barrado = amb.cli(['iniciar', 'T3', 'implementador', '--sessao', 'S2']);
    assert.equal(barrado.j.erro, 'contexto_base_alto', barrado.out + barrado.err);
    assert.match(barrado.j.mensagem ?? barrado.out, /suba contexto\.teto_janela_pct de 75 para pelo menos 90/);
    assert.match(barrado.j.mensagem, /limpe a conversa/);
    assert.equal(amb.cli(['iniciar', 'T1', 'revisor', '--sessao', 'S2']).rc, 0);
    reprovar(amb, 'T1', { extra: { CLAUDE_CODE_SESSION_ID: 'S2' } });
    ok(amb, ['iniciar', 'T1', 'correcao', '--sessao', 'S2']);
  });

  test('iniciar-sem-sessao-recusa: sem --sessao nem CLAUDE_CODE_SESSION_ID o iniciar recusa com sessao_ausente e nada é gravado; com sessão, sem aviso de contexto', () => {
    const amb = plano1();
    assert.equal(amb.cli(['abrir', 'T1']).rc, 0);
    const antes = bytesDoDiario(amb);
    const r = amb.cli(['iniciar', 'T1', 'implementador'], { extra: { CLAUDE_CODE_SESSION_ID: undefined } });
    assert.equal(r.rc, 1, r.out + r.err);
    assert.equal(r.j.erro, 'sessao_ausente');
    assert.deepEqual(bytesDoDiario(amb), antes);
    const com = plano1();
    assert.equal(com.cli(['abrir', 'T1']).rc, 0);
    const ok = com.cli(['iniciar', 'T1', 'implementador', '--sessao', 'S1']);
    assert.equal(ok.rc, 0, ok.out + ok.err);
    assert.equal((ok.j.aviso ?? []).some((a) => /iniciar sem --sessao/.test(a)), false);
  });

  /**
 * Entrega PUBLICADA (PR mergeado e plano sem task aberta: a T1 integrada) e religada pelo dono na sessão SDONO (`dono.resposta` depois do merge). O `/clear` trocou o id: a sessão que segue
 * (S2) não é a ligada. Para uma sessão explícita não ligada a entrega está publicada; sem `--sessao` (`loop` ⇒ qualquer sessão ligada) não.
 */
  const publicadaEReligada = (amb) => {
    amb.aprovar('T1');
    ok(amb, ['integrar', 'T1']);
    const t = Date.now() + 5_000;
    const w = (sessao, tipo, dados, ts) => assert.equal(diario.append(amb.entregas, sessao, { ts: new Date(ts).toISOString(), autor: 't@t', sessao, agente: 'orquestrador', tipo, dados }).ok, true);
    w('SPR', ...PR(7, 'mergeado'), t);
    w('SDONO', 'fato.medido', { chave: 'branch', fonte: 'git', valor: { nome: 'enabler/GM-10-loop' } }, t + 1);
    w('SDONO', 'dono.resposta', { pergunta: `SDONO:${diario.ler(amb.entregas).find((e) => e.sessao === 'SDONO').seq}`, opcao: 1, rotulo: 'GM-10' }, t + 2);
  };

  test('iniciar-sucessora-do-clear-passa: entrega publicada e religada, o /clear trocou o id (CLAUDE_CODE_SESSION_ID novo): iniciar não é recusado por publicada e lê o contexto da sucessora; sessão explícita não ligada segue recusada', () => {
    const amb = plano1();
    publicadaEReligada(amb);
    const controle = amb.cli(['parar', 'nao_conseguiu', '--sessao', 'S2']);
    assert.equal(controle.j?.erro, 'entrega_publicada', `controle: a publicação vale para a sessão explícita não ligada: ${controle.out}${controle.err}`);
    assert.equal(amb.cli(['iniciar', 'T1', 'implementador', '--sessao', 'S2']).j?.erro, 'entrega_publicada', 'a autoria segue com c.sessao (M4): a sessão explícita é a do recusarSePublicada');
    gravarContexto(amb, 'S2', { tokens: 250_000, janela: M });
    const alto = amb.cli(['iniciar', 'T1', 'implementador'], { extra: { CLAUDE_CODE_SESSION_ID: 'S2' } });
    assert.equal(alto.j?.erro, 'contexto_acima_do_limite', `passou pela publicada e leu a leitura da sucessora (S2): ${alto.out}${alto.err}`);
    gravarContexto(amb, 'S2', { tokens: 20_000, janela: M });
    const baixo = amb.cli(['iniciar', 'T1', 'implementador'], { extra: { CLAUDE_CODE_SESSION_ID: 'S2' } });
    assert.equal(baixo.j?.erro, 'worktree_ausente', `a T1 está integrada (sem worktree): só o que vem depois recusa, nem a publicação nem o contexto: ${baixo.out}${baixo.err}`);
  });
});

describe('REQ-POU-1: o comando decidido', () => {
  test('decidido-grava: `conversa.decidida` na sessão da flag, com o texto (1 linha) ou {nada: true}; canário, tamanho e uso recusam sem gravar', () => {
    const amb = plano1();
    const t = amb.cli(['decidido', '--texto', 'usar a fila X\ne não a Y', '--sessao', 'S1']);
    assert.equal(t.rc, 0, t.out + t.err);
    assert.equal(t.j.sessao, 'S1');
    const n = amb.cli(['decidido', '--nada', '--sessao', 'S1']);
    assert.equal(n.rc, 0, n.out + n.err);
    const eventos = amb.eventos().filter((e) => e.tipo === 'conversa.decidida');
    assert.deepEqual(eventos.map((e) => [e.sessao, e.dados]), [['S1', { texto: 'usar a fila X e não a Y' }], ['S1', { nada: true }]]);
    const antes = bytesDoDiario(amb);
    const token = `ghp_${'A1b2C3d4E5'.repeat(4).slice(0, 36)}`;
    assert.equal(amb.cli(['decidido', '--texto', `chave ${token}`, '--sessao', 'S1']).j.erro, 'segredo_na_proposta');
    const longo = amb.cli(['decidido', '--texto', 'x'.repeat(1001), '--sessao', 'S1']);
    assert.equal(longo.rc, 1, longo.out + longo.err);
    assert.equal(amb.cli(['decidido', '--texto', '   ', '--sessao', 'S1']).j.erro, 'argumento_invalido');
    assert.deepEqual(bytesDoDiario(amb), antes, 'nada gravado');
    // uso: um dos dois, nunca nenhum nem os dois (rc 2)
    assert.equal(amb.cli(['decidido', '--sessao', 'S1']).rc, 2);
    assert.equal(amb.cli(['decidido', '--texto', 'a', '--nada', '--sessao', 'S1']).rc, 2);
    assert.equal(amb.cli(['decidido', 'extra', '--nada', '--sessao', 'S1']).rc, 2);
  });

  test('decidido-usa-a-sessao-do-ambiente: sem --sessao grava na CLAUDE_CODE_SESSION_ID; a flag vence o ambiente', () => {
    const amb = plano1();
    assert.equal(amb.cli(['decidido', '--nada'], { extra: { CLAUDE_CODE_SESSION_ID: 'S9' } }).rc, 0);
    assert.equal(amb.cli(['decidido', '--nada', '--sessao', 'S8'], { extra: { CLAUDE_CODE_SESSION_ID: 'S9' } }).rc, 0);
    assert.deepEqual(amb.eventos().filter((e) => e.tipo === 'conversa.decidida').map((e) => e.sessao).sort(), ['S8', 'S9']);
  });

  test('decidido-sem-sessao-recusa: sem flag e sem ambiente (ou ambiente fora da forma) ⇒ sessao_ausente, nada gravado', () => {
    const amb = plano1();
    const antes = bytesDoDiario(amb);
    const r = amb.cli(['decidido', '--nada'], { extra: { CLAUDE_CODE_SESSION_ID: undefined } });
    assert.equal(r.rc, 1);
    assert.equal(r.j.erro, 'sessao_ausente');
    assert.equal(amb.cli(['decidido', '--nada'], { extra: { CLAUDE_CODE_SESSION_ID: 'com espaço' } }).j.erro, 'sessao_ausente');
    assert.deepEqual(bytesDoDiario(amb), antes);
  });

  test('decidido-sucessora-do-clear-passa (N3): em entrega publicada o decidido grava, fora de COMANDOS_VEDADOS_EM_PUBLICADA, com --sessao ou pelo ambiente, religada ou não', () => {
    const amb = plano1();
    amb.aprovar('T1');
    ok(amb, ['integrar', 'T1']);
    const t = Date.now() + 5_000;
    assert.equal(diario.append(amb.entregas, 'SPR', { ts: new Date(t).toISOString(), autor: 't@t', sessao: 'SPR', agente: 'orquestrador', tipo: 'fato.medido', dados: PR(7, 'mergeado')[1] }).ok, true);
    assert.equal(amb.cli(['parar', 'nao_conseguiu', '--sessao', 'S2']).j?.erro, 'entrega_publicada', 'controle: a entrega está publicada para a S2 (o parar é vedado)');
    assert.equal(amb.cli(['iniciar', 'T1', 'revisor', '--sessao', 'S2']).j?.erro, 'entrega_publicada', 'controle: o iniciar também');
    const pelo = ok(amb, ['decidido', '--texto', 'ficou decidido X'], { extra: { CLAUDE_CODE_SESSION_ID: 'S2' } });
    assert.equal(pelo.j.sessao, 'S2');
    ok(amb, ['decidido', '--nada', '--sessao', 'S3']);
    assert.deepEqual(amb.eventos().filter((e) => e.tipo === 'conversa.decidida').map((e) => e.sessao).sort(), ['S2', 'S3']);
  });

  test('decidido-real-na-guarda: o MESMO comando que o CLI aceita é negado ao subagent e passa pelo orquestrador (guarda real, dist/guarda.js)', () => {
    const amb = plano1();
    const args = ['decidido', '--nada', '--sessao', 'S1'];
    const comando = `node ${SCRIPT} ${args.join(' ')}`;
    const repo = montar();
    const sub = rodar(repo, 'Bash', { command: comando }, { agent_id: 'sub1' });
    assert.equal(sub.decisao, 'deny', sub.stdout.slice(0, 200));
    assert.match(sub.motivo, /registro da conversa só pelo orquestrador/);
    const orq = rodar(repo, 'Bash', { command: comando }, {});
    assert.doesNotMatch(orq.motivo ?? '', /registro da conversa só pelo orquestrador/);
    assert.notEqual(orq.decisao, 'deny', orq.stdout.slice(0, 200));
    assert.equal(amb.cli(args).rc, 0, 'o comando que a guarda tratou é o que o CLI executa');
  });
});

describe('REQ-SOM-1: abrir avisa REQ sem trecho na spec', () => {
  test('abrir-avisa-req-sem-trecho: REQ da task sem parágrafo na spec vira aviso com o id; REQ com parágrafo, sem aviso; abrir segue funcionando', () => {
    const amb = ambReq();
    writeFileSync(join(amb.dir, 'docs', 'spec.md'), '# Spec\n\n**REQ-A-1** regra A.\n\n**REQ-B-1** regra B.\n');
    assert.equal((amb.cli(['abrir', 'T1']).j.aviso ?? []).some((a) => /REQ-/.test(a)), false, 'REQ-A-1 tem parágrafo');
    const r = amb.cli(['abrir', 'T3']);
    assert.equal(r.rc, 0, r.out + r.err);
    assert.ok(r.j.aviso.some((a) => /REQ-C-1 sem parágrafo na spec docs\/spec\.md/.test(a)), JSON.stringify(r.j.aviso));
    assert.ok(!r.j.aviso.some((a) => /REQ-A-1|REQ-B-1/.test(a)));
    assert.equal(amb.branches().includes('wt/GM-10-T3'), true, 'o aviso não impede o abrir');
  });
});

describe('REQ-POU-1: despacho negado não gasta a retomada (#92)', () => {
  const retomadaDe = (amb, t) => amb.eventos().filter((e) => e.tipo === 'task.reaberta' && e.dados.task === t && e.dados.origem === 'retomada').length;

  test('negado-nao-gasta-retomada: task em voo sem agente, com despacho.negado antes: retoma 2 vezes; sem ele a 2ª retomada é recusada (nao_conseguiu)', () => {
    const percorrer = (comNegado) => {
      const amb = plano1();
      for (const a of [['abrir', 'T1'], ['iniciar', 'T1', 'implementador']]) assert.equal(amb.cli(a).rc, 0, a.join(' '));
      if (comNegado) grava(amb, relogioDe(), [['S1', 'despacho.negado', { task: 'T1' }]]);
      assert.deepEqual(acaoDe(amb), { tipo: 'retomar', task: 'T1' });
      assert.equal(amb.cli(['reabrir', 'T1']).rc, 0);
      assert.equal(amb.cli(['iniciar', 'T1', 'implementador']).rc, 0);
      return { amb, acao: acaoDe(amb) };
    };
    const sem = percorrer(false);
    assert.equal(sem.acao.tipo, 'parar');
    assert.equal(sem.acao.motivo, 'nao_conseguiu', 'controle: a retomada gasta, a 2ª não existe');
    const com = percorrer(true);
    assert.deepEqual(com.acao, { tipo: 'retomar', task: 'T1' }, 'perdoada: o despacho negado não era um agente que morreu');
    assert.equal(retomadaDe(com.amb, 'T1'), 1, 'a task.reaberta continua gravada (a 2.7.0 lê o estado certo)');
    // a vez perdoada é consumida uma só vez
    assert.equal(com.amb.cli(['reabrir', 'T1']).rc, 0);
    assert.equal(com.amb.cli(['iniciar', 'T1', 'implementador']).rc, 0);
    assert.equal(acaoDe(com.amb).motivo, 'nao_conseguiu');
  });
});

describe('REQ-TOK-1: a função de contexto exportada para o painel e o responder', () => {
  test('contextoDaSessao-exportada: devolve a decisão com `aguardando`, `leituras` normalizadas e `avisos`; sessão inválida é sem leitura', () => {
    const amb = plano1();
    gravarContexto(amb, 'S1', { tokens: 400_000, janela: M });
    const c = contextoDaSessao(amb.dir, 'S1', [], Date.now(), 50);
    assert.equal(c.percent, 40);
    assert.equal(c.x, 20);
    assert.equal(c.suja, true);
    assert.equal(c.aguardando, false);
    assert.equal(c.leituras.length, 1);
    assert.equal(c.leituras[0].x, 20);
    assert.equal(c.leituras[0].percent, 40, 'a leitura da Medicao leva o percent exato, não o arredondado do motor (10 no arquivo)');
    assert.equal(contextoDaSessao(amb.dir, '../S1', [], Date.now(), 50).leituras.length, 0);
    gravarContexto(amb, 'S1', { percent: undefined, aguardando: true });
    const m = contextoDaSessao(amb.dir, 'S1', [], Date.now(), 50);
    assert.equal(m.aguardando, true);
    assert.equal(m.percent, null);
    assert.equal(m.leituras[0].x, 101);
    mkdirSync(join(amb.dir, '.harness', 'contexto'), { recursive: true });
    writeFileSync(join(amb.dir, '.harness', 'contexto', 'S1.json'), '{"aguardando": true, "fonte": "mod", "em": "x"}');
    assert.equal(contextoDaSessao(amb.dir, 'S1', [], Date.now(), 50).leituras.length, 0, 'em ilegível é corrompido, não medindo');
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// GM-26 T5, review r1 (MAJOR 1 a 4)
const STOP = join(dirname(SCRIPT), 'stop-loop.mjs');
/** O Stop real (stop-loop.mjs) sobre o mesmo repositório do `loop.mjs`, como o hook o roda: stdin com a sessão. */
const stopDe = (amb, sessao = 'S1') => {
  const r = spawnSync(process.execPath, [STOP], { cwd: amb.dir, input: JSON.stringify({ session_id: sessao, cwd: amb.dir, background_tasks: [] }), encoding: 'utf8', env: { ...amb.env, CLAUDE_PROJECT_DIR: amb.dir } });
  let j = null;
  try { j = JSON.parse(r.stdout.trim()); } catch { /* fica null */ }
  return { rc: r.status, j, out: r.stdout, err: r.stderr };
};
const ALTA = { base: 140_000, limite: 150_000, janela: 200_000 };

describe('r1 MAJOR 1: base conhecida sem veredito acima do limite, proxima e iniciar concordam', () => {
  test('base-sem-veredito-acima-do-limite: base 60 mil em janela de 1 milhão, leitura 250 mil, sem veredito ⇒ proxima despacha E iniciar aceita (a fronteira atual não pousa)', () => {
    const amb = plano1();
    gravarContexto(amb, 'S1', { percent: 25, tokens: 250_000, janela: M }); // o mod grava o percent do motor: 25 % já passa dos 20 % do limite
    gravarBase(amb, 'S1', 60_000, M);
    const p = proxima(amb);
    assert.equal(p.j.acao.tipo, 'despachar', JSON.stringify(p.j.acao));
    assert.equal(p.j.sinais.percent, null, 'sem veredito a leitura não decide');
    ok(amb, ['abrir', 'T1']);
    const i = amb.cli(['iniciar', 'T1', 'implementador', '--sessao', 'S1']);
    assert.equal(i.rc, 0, `proxima despacha, então iniciar tem de aceitar: ${i.out}${i.err}`);
  });
});

describe('r1 MAJOR 2: pousar em conversa suja exige o decidido antes', () => {
  test('pousar-conversa-suja-recusa: 400 mil sem base e sem `conversa.decidida` ⇒ pousar recusa sem gravar, com o comando decidido; depois do decidido pousa', () => {
    const amb = plano1();
    gravarContexto(amb, 'S1', { tokens: 400_000, janela: M });
    assert.deepEqual(acaoDe(amb), { tipo: 'pousar', antes: 'decidido' });
    const antes = bytesDoDiario(amb);
    const r = amb.cli(['pousar', '--sessao', 'S1']);
    assert.notEqual(r.rc, 0, r.out + r.err);
    assert.equal(r.j.erro, 'decidido_pendente');
    assert.match(r.j.mensagem, /decidido --texto <o que a conversa decidiu>/);
    assert.match(r.j.mensagem, /decidido --nada/);
    assert.match(r.j.mensagem, /nada foi gravado/);
    assert.deepEqual(bytesDoDiario(amb), antes, 'nada foi gravado');
    assert.equal(amb.tipos().includes('sessao.pouso'), false);
    // o registro de outra sessão não vale; o da própria vale
    assert.equal(amb.cli(['decidido', '--nada', '--sessao', 'S2']).rc, 0);
    assert.equal(amb.cli(['pousar', '--sessao', 'S1']).rc !== 0, true, 'o decidido da S2 não libera o pousar da S1');
    assert.equal(amb.cli(['decidido', '--texto', 'usar a fila X', '--sessao', 'S1']).rc, 0);
    const ok1 = amb.cli(['pousar', '--sessao', 'S1']);
    assert.equal(ok1.rc, 0, ok1.out + ok1.err);
    assert.equal(amb.tipos().filter((t) => t === 'sessao.pouso').length, 1);
  });

  test('pousar-vizinhos: base conhecida (conversa do loop), sem sessão e sessão sem leitura ⇒ pousar segue gravando; `--nada` também libera; conversa suja abaixo do limite também recusa', () => {
    const limpa = plano1();
    gravarContexto(limpa, 'S1', { tokens: 400_000, janela: M });
    gravarBase(limpa, 'S1', 60_000, M);
    assert.equal(limpa.cli(['pousar', '--sessao', 'S1']).rc, 0, 'com base a conversa não é suja');
    const baixa = plano1();
    gravarContexto(baixa, 'S1', { tokens: 50_000, janela: M });
    assert.equal(baixa.cli(['pousar', '--sessao', 'S1']).j?.erro, 'decidido_pendente', 'a regra é a do `exigeDecidida` (a mesma do proxima): a conversa suja perde o que decidiu em qualquer altura');
    const semSessao = plano1();
    gravarContexto(semSessao, 'S1', { tokens: 400_000, janela: M });
    assert.equal(semSessao.cli(['pousar'], { extra: { CLAUDE_CODE_SESSION_ID: undefined } }).rc, 0, 'sem sessão não há como saber se a conversa é suja');
    const semLeitura = plano1();
    assert.equal(semLeitura.cli(['pousar', '--sessao', 'S9']).rc, 0);
    const nada = plano1();
    gravarContexto(nada, 'S1', { tokens: 400_000, janela: M });
    assert.equal(nada.cli(['decidido', '--nada', '--sessao', 'S1']).rc, 0);
    assert.equal(nada.cli(['pousar', '--sessao', 'S1']).rc, 0);
  });

  test('pousar-pela-sessao-do-ambiente: sem --sessao, a CLAUDE_CODE_SESSION_ID decide o mesmo que a flag', () => {
    const amb = plano1();
    gravarContexto(amb, 'S1', { tokens: 400_000, janela: M });
    const r = amb.cli(['pousar'], { extra: { CLAUDE_CODE_SESSION_ID: 'S1' } });
    assert.equal(r.j?.erro, 'decidido_pendente', r.out + r.err);
    assert.equal(amb.tipos().includes('sessao.pouso'), false);
  });
});

describe('r1 MAJOR 3: contexto_base_alto diz o que destrava, e a ação indicada muda o estado', () => {
  const pararPorBaseAlta = (config) => {
    const amb = plano1();
    if (config !== undefined) comOrigin(amb, { ...CONFIG_PADRAO, contexto: config });
    grava(amb, relogioDe(), [['S1', 'contexto.base_alta', ALTA], ['S2', 'contexto.base_alta', ALTA]]);
    gravarContexto(amb, 'S2', { tokens: 140_000, janela: 200_000 });
    gravarBase(amb, 'S2', 140_000, 200_000);
    return amb;
  };

  test('base-alta-saida-destrava: siga a mensagem até o fim: subir só max_tokens (que ela não pede) não muda; aplicar o que ela pede e limpar a conversa muda o limite e tira o aviso', () => {
    const amb = pararPorBaseAlta();
    const a = proxima(amb, 'S2').j.acao;
    assert.equal(a.motivo, 'contexto_base_alto');
    const m = a.saida;
    // base 140 mil + folga 40 mil = 180 mil = 90 % de 200 mil: o teto de 75 % segura; max_tokens (200 mil) e margem (60 mil) já bastam
    const pct = /contexto\.teto_janela_pct de 75 para pelo menos (\d+)/.exec(m);
    assert.ok(pct, m);
    assert.equal(Number(pct[1]), 90);
    assert.doesNotMatch(m, /contexto\.max_tokens|contexto\.margem_base/, 'a mensagem só pede o que segura');
    assert.match(m, /\/clear/);
    // 1. a mensagem não pede max_tokens: subir só ele NÃO destrava (a conversa nova segue com limite 150 mil e o aviso de base alta)
    comOrigin(amb, { ...CONFIG_PADRAO, contexto: { max_tokens: 1_000_000, teto_janela_pct: 75 } });
    gravarContexto(amb, 'S3', { tokens: 140_000, janela: 200_000 });
    gravarBase(amb, 'S3', 140_000, 200_000);
    const sem = proxima(amb, 'S3');
    assert.equal(sem.j.sinais.x, 75, 'limite de 150 mil em 200 mil');
    assert.ok(sem.j.aviso.some((x) => /deixa menos de 40\.000 de folga/.test(x)), JSON.stringify(sem.j.aviso));
    // 2. aplicar o que a mensagem pede (o número é o da mensagem) na MESMA conversa não basta: a situação vem do diário da sessão
    comOrigin(amb, { ...CONFIG_PADRAO, contexto: { teto_janela_pct: Number(pct[1]) } });
    assert.equal(proxima(amb, 'S2').j.acao.motivo, 'contexto_base_alto', 'a mesma conversa segue parada');
    assert.equal(amb.cli(['iniciar', 'T1', 'implementador', '--sessao', 'S2']).j.erro, 'contexto_base_alto');
    // 3. conversa nova (depois do /clear): o limite sobe a 180 mil (90 %) e o aviso de base alta some
    const nova = proxima(amb, 'S3');
    assert.equal(nova.j.sinais.x, 90, 'limite de 180 mil em 200 mil');
    assert.equal((nova.j.aviso ?? []).some((x) => /de folga/.test(x)), false, JSON.stringify(nova.j.aviso));
    assert.equal(nova.j.acao.tipo, 'despachar');
    ok(amb, ['abrir', 'T1']);
    ok(amb, ['iniciar', 'T1', 'implementador', '--sessao', 'S3']);
  });

  test('base-alta-saida-uma-funcao: a saída do parar, a recusa do iniciar e o aviso da regra do limite são o MESMO texto', () => {
    const amb = pararPorBaseAlta();
    const a = proxima(amb, 'S2').j.acao;
    const recusa = amb.cli(['iniciar', 'T1', 'implementador', '--sessao', 'S2']);
    assert.equal(recusa.j.erro, 'contexto_base_alto');
    assert.ok(recusa.j.mensagem.includes(a.saida), `${recusa.j.mensagem} não inclui ${a.saida}`);
    const limpa = pararPorBaseAlta();
    const baixa = plano1();
    grava(baixa, relogioDe(), [['S1', 'contexto.base_alta', ALTA]]);
    gravarContexto(baixa, 'S1', { tokens: 140_000, janela: 200_000 });
    gravarBase(baixa, 'S1', 140_000, 200_000);
    const aviso = proxima(baixa, 'S1').j.aviso.find((x) => /de folga/.test(x));
    assert.ok(aviso.includes(a.saida), `${aviso} não inclui ${a.saida}`);
    assert.ok(limpa);
  });

  test('base-alta-saida-pede-max-tokens-e-margem: config de origin com max_tokens e margem baixos: a mensagem pede as três chaves e aplicá-las destrava a conversa nova', () => {
    const amb = pararPorBaseAlta({ max_tokens: 150_000, margem_base: 10_000 });
    const a = proxima(amb, 'S2').j.acao;
    assert.equal(a.motivo, 'contexto_base_alto');
    const pede = {};
    for (const k of ['max_tokens', 'teto_janela_pct', 'margem_base']) {
      const re = new RegExp(`contexto\\.${k} de [\\d.]+ para pelo menos ([\\d.]+)`).exec(a.saida);
      assert.ok(re, `${k}: ${a.saida}`);
      pede[k] = Number(re[1].replaceAll('.', ''));
    }
    assert.deepEqual(pede, { max_tokens: 180_000, teto_janela_pct: 90, margem_base: 40_000 });
    comOrigin(amb, { ...CONFIG_PADRAO, contexto: pede });
    gravarContexto(amb, 'S3', { tokens: 140_000, janela: 200_000 });
    gravarBase(amb, 'S3', 140_000, 200_000);
    const nova = proxima(amb, 'S3');
    assert.equal(nova.j.sinais.x, 90);
    assert.equal((nova.j.aviso ?? []).some((x) => /de folga/.test(x)), false, JSON.stringify(nova.j.aviso));
  });
});

describe('r1 MAJOR 4: uma regra só para o arquivo de leitura (lerLeitura), no CLI e no Stop', () => {
  test('aguardando-sem-percent-cli-e-stop-concordam: o MESMO arquivo medindo, sem percent, é leitura própria para o proxima e para o Stop (nenhum vê pouso pendente); sem arquivo os dois veem', () => {
    const amb = plano1(ONBOARDING);
    assert.equal(amb.cli(['pousar', '--sessao', 'S1']).rc, 0);
    // controle: sem leitura própria, o pouso gravado e não fechado é pendente nas duas camadas
    assert.deepEqual(acaoDe(amb), { tipo: 'esperar', motivo: 'pouso_pendente' });
    assert.match(stopDe(amb).j?.systemMessage ?? '', /pouso pendente/, 'controle: o Stop também vê o pouso pendente');
    gravarContexto(amb, 'S1', { percent: undefined, aguardando: true });
    assert.equal(acaoDe(amb).tipo, 'despachar', 'medindo é leitura própria: o pouso não está pendente');
    const stop = stopDe(amb);
    assert.equal(stop.rc, 0, stop.err);
    assert.equal(stop.j?.decision, 'block', stop.out);
    assert.doesNotMatch(stop.j?.reason ?? '', /pouso pendente/, 'o Stop leu a mesma leitura medindo: não é pendente');
    assert.match(stop.j?.reason ?? '', /T1/, 'o Stop despacha o que o proxima despacha');
  });

  test('aguardando-sem-percent-corrompido-cli-e-stop-concordam: percent torto é arquivo corrompido nas duas camadas (sem leitura ⇒ o pouso pendente volta a valer)', () => {
    const amb = plano1(ONBOARDING);
    assert.equal(amb.cli(['pousar', '--sessao', 'S1']).rc, 0);
    gravarContexto(amb, 'S1', { percent: 'x', aguardando: true });
    assert.deepEqual(acaoDe(amb), { tipo: 'esperar', motivo: 'pouso_pendente' });
    assert.match(stopDe(amb).j?.systemMessage ?? '', /pouso pendente/);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// GM-26 T10, review r2 (MAJOR 1 e 2; emendas 9 e 10): a parada da base alta só vale com base >= limite, e integração, correção e revisão seguem atrás dela (spec:134, spec:142)
describe('T10 r2: base alta repetida em parar, a parada só com base >= limite e o que já corre segue', () => {
  const DOIS = [{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }, { id: 'T3', deps: [], arquivos: ['src/t3.txt'] }];
  /** T1 concluída (e, conforme `fim`, aprovada, reprovada ou integrada); T3 nova; as DUAS conversas S1 e S2 com base alta; a leitura e a base da S2 dadas. */
  function cenario(fim, base, leitura) {
    const amb = ambiente({ plano: planoDe(DOIS) });
    for (const a of [['abrir', 'T1'], ['abrir', 'T3'], ['iniciar', 'T1', 'implementador']]) ok(amb, a);
    amb.commitNaWt('T1', 'src/t1.txt');
    ok(amb, ['concluir', 'T1']);
    if (fim !== 'concluida') {
      ok(amb, ['iniciar', 'T1', 'revisor']);
      if (fim === 'reprovada') reprovar(amb, 'T1');
      else ok(amb, ['veredito', 'T1', 'APROVADO', '1', '0', '0']);
      if (fim === 'integrada') ok(amb, ['integrar', 'T1']);
    }
    grava(amb, relogioDe(), [['S1', 'contexto.base_alta', ALTA], ['S2', 'contexto.base_alta', ALTA]]);
    gravarContexto(amb, 'S2', { tokens: leitura, janela: 200_000 });
    gravarBase(amb, 'S2', base, 200_000);
    return amb;
  }
  const rotulo = (a) => (a.itens ?? a.tasks ?? []).map((i) => (i.task ? `${i.task} ${i.papel}` : i)).join(',');

  test('base-abaixo-do-limite-pousa: base 140 mil < limite 150 mil < leitura 160 mil ⇒ proxima segue pousar (a conversa nova nasce abaixo do limite)', () => {
    const amb = cenario('integrada', 140_000, 160_000);
    const a = acaoDe(amb, 'S2');
    assert.equal(a.tipo, 'pousar', JSON.stringify(a));
  });

  test('base-abaixo-do-limite-com-correcao-pousa: correção pendente, base < limite < leitura ⇒ proxima pousar e iniciar da correção recusa o limite (o pouso resolve)', () => {
    const amb = cenario('reprovada', 140_000, 160_000);
    assert.equal(acaoDe(amb, 'S2').tipo, 'pousar');
    const r = amb.cli(['iniciar', 'T1', 'correcao', '--sessao', 'S2']);
    assert.equal(r.j?.erro, 'contexto_acima_do_limite', r.out + r.err);
  });

  test('base-no-limite-integrar-segue: integração pendente, base >= limite ⇒ proxima integrar, não a parada', () => {
    for (const [base, leitura] of [[150_000, 150_000], [170_000, 170_000], [170_000, 199_000]]) {
      const amb = cenario('aprovada', base, leitura);
      const a = acaoDe(amb, 'S2');
      assert.equal(a.tipo, 'integrar', `base ${base} leitura ${leitura}: ${JSON.stringify(a)}`);
      assert.deepEqual(a.tasks, ['T1']);
    }
  });

  test('base-no-limite-correcao-segue: correção pendente, base >= limite ⇒ proxima despacha só a correção e iniciar a aceita', () => {
    for (const [base, leitura] of [[150_000, 150_000], [170_000, 170_000]]) {
      const amb = cenario('reprovada', base, leitura);
      const a = acaoDe(amb, 'S2');
      assert.equal(a.tipo, 'despachar', `base ${base}: ${JSON.stringify(a)}`);
      assert.equal(rotulo(a), 'T1 correcao', 'a T3 nova ficou de fora');
      const r = amb.cli(['iniciar', 'T1', 'correcao', '--sessao', 'S2']);
      assert.equal(r.rc, 0, `base ${base}: ${r.out}${r.err}`);
    }
  });

  test('base-no-limite-revisor-segue: revisão pendente, base >= limite ⇒ proxima despacha o revisor e iniciar o aceita', () => {
    const amb = cenario('concluida', 170_000, 170_000);
    const a = acaoDe(amb, 'S2');
    assert.equal(rotulo(a), 'T1 revisor', JSON.stringify(a));
    const r = amb.cli(['iniciar', 'T1', 'revisor', '--sessao', 'S2']);
    assert.equal(r.rc, 0, `${r.out}${r.err}`);
  });

  test('base-no-limite-sem-nada-pendente-para: só task nova sobra, base >= limite ⇒ parar contexto_base_alto (a parada de antes continua)', () => {
    const a = acaoDe(cenario('integrada', 170_000, 170_000), 'S2');
    assert.equal(a.tipo, 'parar', JSON.stringify(a));
    assert.equal(a.motivo, 'contexto_base_alto');
  });

  test('base-no-limite-implementador-recusa: com a correção andando, a task nova segue recusada com contexto_base_alto', () => {
    const amb = cenario('reprovada', 170_000, 170_000);
    const r = amb.cli(['iniciar', 'T3', 'implementador', '--sessao', 'S2']);
    assert.equal(r.j?.erro, 'contexto_base_alto', r.out + r.err);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// GM-26 T10, ciclo 2 (review r1 MAJOR 1; emenda 11): o FLUXO REAL entre as duas conversas. A S1 pousa de verdade (`pousar --sessao S1` grava `sessao.pouso`), o /clear troca o id, e a S2 repete a base:
// o pouso já gravado da conversa anterior não esconde integrar, correção nem revisão (spec:142), nem faz o `iniciar` recusar revisor e correção com `pouso_pendente`.
describe('T10 c2 MAJOR 1: base alta repetida DEPOIS de um pouso real da conversa anterior', () => {
  const DOIS = [{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }, { id: 'T3', deps: [], arquivos: ['src/t3.txt'] }];
  /** T1 concluída (aprovada, reprovada ou integrada, conforme `fim`); S1 pousou de verdade; S2 nasceu de /clear e repete a base. */
  function fluxoReal(fim, base, leitura) {
    const amb = ambiente({ config: ONBOARDING, plano: planoDe(DOIS) });
    for (const a of [['abrir', 'T1'], ['abrir', 'T3'], ['iniciar', 'T1', 'implementador']]) ok(amb, a);
    amb.commitNaWt('T1', 'src/t1.txt');
    ok(amb, ['concluir', 'T1']);
    if (fim !== 'concluida') {
      ok(amb, ['iniciar', 'T1', 'revisor']);
      if (fim === 'reprovada') reprovar(amb, 'T1');
      else ok(amb, ['veredito', 'T1', 'APROVADO', '1', '0', '0']);
      if (fim === 'integrada') ok(amb, ['integrar', 'T1']);
    }
    const agora = Date.now();
    escreveEm(amb, 'S1', 'contexto.base_alta', ALTA, agora);
    gravarContexto(amb, 'S1', { tokens: leitura, janela: 200_000 }, agora + 1);
    gravarBase(amb, 'S1', base, 200_000, agora + 1);
    ok(amb, ['pousar', '--sessao', 'S1']); // o pouso REAL: grava `sessao.pouso` no diário
    assert.ok(Object.values(bytesDoDiario(amb)).join('').includes('"sessao.pouso"'), 'o pouso da S1 está gravado');
    const depois = Date.now() + 5;
    inicioEm(amb, 'S2', 'clear', depois); // o /clear
    escreveEm(amb, 'S2', 'contexto.base_alta', ALTA, depois + 1);
    gravarContexto(amb, 'S2', { tokens: leitura, janela: 200_000 }, depois + 2);
    gravarBase(amb, 'S2', base, 200_000, depois + 2);
    return amb;
  }
  const escreveEm = (amb, sessao, tipo, dados, ms) => assert.equal(diario.append(amb.entregas, sessao, { ts: new Date(ms).toISOString(), autor: 't@t', sessao, agente: 'orquestrador', tipo, dados }).ok, true);
  const rotuloDe = (a) => (a.itens ?? []).map((i) => `${i.task} ${i.papel}`).join(',');

  test('pouso-real-integrar-segue: aprovada e não integrada, base >= limite ⇒ proxima integrar (não a parada) e o integrar passa', () => {
    for (const [base, leitura] of [[170_000, 170_000], [150_000, 150_000]]) {
      const amb = fluxoReal('aprovada', base, leitura);
      const a = acaoDe(amb, 'S2');
      assert.equal(a.tipo, 'integrar', `base ${base}: ${JSON.stringify(a)}`);
      assert.deepEqual(a.tasks, ['T1']);
      ok(amb, ['integrar', 'T1']);
    }
  });

  test('pouso-real-correcao-segue: reprovada, base >= limite ⇒ proxima despacha só a correção e o iniciar da correção passa (não pouso_pendente)', () => {
    const amb = fluxoReal('reprovada', 170_000, 170_000);
    const a = acaoDe(amb, 'S2');
    assert.equal(a.tipo, 'despachar', JSON.stringify(a));
    assert.equal(rotuloDe(a), 'T1 correcao', 'a T3 nova ficou de fora');
    const r = amb.cli(['iniciar', 'T1', 'correcao', '--sessao', 'S2']);
    assert.equal(r.rc, 0, `${r.out}${r.err}`);
  });

  test('pouso-real-revisor-segue: concluída sem revisão, base >= limite ⇒ proxima despacha o revisor e o iniciar passa', () => {
    const amb = fluxoReal('concluida', 170_000, 170_000);
    assert.equal(rotuloDe(acaoDe(amb, 'S2')), 'T1 revisor');
    const r = amb.cli(['iniciar', 'T1', 'revisor', '--sessao', 'S2']);
    assert.equal(r.rc, 0, `${r.out}${r.err}`);
  });

  test('pouso-real-so-task-nova-para: nada pendente, base >= limite ⇒ parar contexto_base_alto e o iniciar do implementador recusa contexto_base_alto', () => {
    const amb = fluxoReal('integrada', 170_000, 170_000);
    const a = acaoDe(amb, 'S2');
    assert.equal(a.tipo, 'parar', JSON.stringify(a));
    assert.equal(a.motivo, 'contexto_base_alto');
    assert.equal(amb.cli(['iniciar', 'T3', 'implementador', '--sessao', 'S2']).j?.erro, 'contexto_base_alto');
  });

  test('pouso-real-adiado-pelo-dono-integrar-segue: o dono disse "agora não" ao /clear da S1, a S2 repete a base >= limite ⇒ proxima integrar (o adiamento não esconde o integrar)', () => {
    const amb = fluxoReal('aprovada', 170_000, 170_000);
    const pouso = amb.eventos().filter((e) => e.tipo === 'sessao.pouso').pop();
    const ultimo = Math.max(...amb.eventos().map((e) => Date.parse(e.ts)));
    const r = diario.append(amb.entregas, 'dono', { ts: new Date(ultimo + 1000).toISOString(), autor: 't@t', sessao: 'dono', agente: 'orquestrador', tipo: 'dono.resposta', dados: { pergunta: `${pouso.sessao}:${pouso.seq}`, rotulo: 'agora não (loop parado, contexto em 85 %)' } });
    assert.ok(r.ok, JSON.stringify(r));
    const a = acaoDe(amb, 'S2');
    assert.equal(a.tipo, 'integrar', JSON.stringify(a));
  });

  test('pouso-real-base-abaixo-do-limite-segue-pousando: base 140 mil < limite < leitura ⇒ a regra de antes (o pouso resolve): proxima pousar ou esperar o /clear, nunca integrar escondido', () => {
    const amb = fluxoReal('aprovada', 140_000, 160_000);
    const a = acaoDe(amb, 'S2');
    assert.notEqual(a.tipo, 'integrar', JSON.stringify(a));
    assert.notEqual(a.motivo, 'contexto_base_alto', JSON.stringify(a));
  });
});

// O mod só roda a regra por um processo node que importa o `loop.mjs` (`consultarRegraBaseAlta`): aqui o MESMO script do mod roda contra o `loop.mjs` REAL, no diário do fluxo real, e a ação dele é a do `proxima` REAL.
describe('T10 c2 MAJOR 2: a regra que o mod consulta é a do proxima (o script do mod contra o loop.mjs real)', () => {
  const RAIZ_PLUGIN = fileURLToPath(new URL('../..', import.meta.url));
  const DOIS = [{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }, { id: 'T3', deps: [], arquivos: ['src/t3.txt'] }];
  const rotulo = (a) => (a.itens ?? []).map((i) => `${i.task} ${i.papel}`).join(',');
  /** Como o mod monta o pedido: base alta e config da sessão S2 (`contextoDaSessao`), a ação com pouso e a do núcleo sem a leitura no limite (`proximaAcao`, `percent` nulo). */
  function doMod(amb, fim, base, leitura) {
    const eventos = amb.eventos();
    const ctx = contextoDaSessao(amb.dir, 'S2', eventos);
    assert.equal(ctx.baseAlta?.situacao, 'parar', 'a S2 repetiu a base alta');
    const semTeto = proximaAcao(planoDe(DOIS), eventos, { slots: 3, percent: null, x: 50, pausado: false, vivos: 0, tokens: null, tetoTokens: null, podePousar: true, pousoPendente: false });
    const q = consultarRegraBaseAlta({ pluginRoot: RAIZ_PLUGIN, acao: { tipo: 'pousar' }, semTeto, baseAlta: ctx.baseAlta, config: ctx.config });
    const r = spawnSync(q.argv[0], q.argv.slice(1), { cwd: amb.dir, input: q.stdin, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  }
  function fluxo(fim, base, leitura) {
    const amb = ambiente({ config: ONBOARDING, plano: planoDe(DOIS) });
    for (const a of [['abrir', 'T1'], ['abrir', 'T3'], ['iniciar', 'T1', 'implementador']]) ok(amb, a);
    amb.commitNaWt('T1', 'src/t1.txt');
    ok(amb, ['concluir', 'T1']);
    if (fim !== 'concluida') {
      ok(amb, ['iniciar', 'T1', 'revisor']);
      if (fim === 'reprovada') reprovar(amb, 'T1');
      else ok(amb, ['veredito', 'T1', 'APROVADO', '1', '0', '0']);
      if (fim === 'integrada') ok(amb, ['integrar', 'T1']);
    }
    const agora = Date.now();
    const poe = (sessao, tipo, dados, ms) => assert.equal(diario.append(amb.entregas, sessao, { ts: new Date(ms).toISOString(), autor: 't@t', sessao, agente: 'orquestrador', tipo, dados }).ok, true);
    poe('S1', 'contexto.base_alta', { base, limite: 150_000, janela: 200_000 }, agora);
    gravarContexto(amb, 'S1', { tokens: leitura, janela: 200_000 }, agora + 1);
    gravarBase(amb, 'S1', base, 200_000, agora + 1);
    ok(amb, ['pousar', '--sessao', 'S1']);
    const depois = Date.now() + 5;
    inicioEm(amb, 'S2', 'clear', depois);
    poe('S2', 'contexto.base_alta', { base, limite: 150_000, janela: 200_000 }, depois + 1);
    gravarContexto(amb, 'S2', { tokens: leitura, janela: 200_000 }, depois + 2);
    gravarBase(amb, 'S2', base, 200_000, depois + 2);
    return amb;
  }
  for (const [fim, esperado] of [['aprovada', 'integrar'], ['reprovada', 'T1 correcao'], ['concluida', 'T1 revisor'], ['integrada', 'parar']]) {
    test(`regra-do-mod-igual-ao-proxima: ${fim}, base 170 mil >= limite ⇒ ${esperado} (nenhum pousar)`, () => {
      const amb = fluxo(fim, 170_000, 170_000);
      const doProxima = acaoDe(amb, 'S2');
      const v = doMod(amb, fim, 170_000, 170_000);
      assert.equal(v.ok, true);
      assert.notEqual(v.acao.tipo, 'pousar', 'o mod não limpa de novo');
      assert.equal(v.acao.tipo, doProxima.tipo, `${JSON.stringify(v.acao)} x ${JSON.stringify(doProxima)}`);
      if (doProxima.tipo === 'integrar') assert.deepEqual(v.acao.tasks, doProxima.tasks);
      if (doProxima.tipo === 'despachar') assert.equal(rotuloDe0(v.acao), rotuloDe0(doProxima));
      if (doProxima.tipo === 'parar') assert.equal(v.acao.motivo, doProxima.motivo);
      assert.equal(rotuloDe0(doProxima).includes(esperado) || doProxima.tipo === esperado, true, JSON.stringify(doProxima));
      // o texto que o dono lê diz a ação
      assert.match(textoDaBaseAltaRepetida(v.acao, { base: 170_000, limite: 150_000 }), /não limpa de novo/);
    });
  }
  test('regra-do-mod-base-abaixo-do-limite-pousa: base 140 mil < limite ⇒ a regra devolve pousar (o mod segue pousando)', () => {
    const amb = fluxo('aprovada', 140_000, 160_000);
    const v = doMod(amb, 'aprovada', 140_000, 160_000);
    assert.equal(v.acao.tipo, 'pousar', JSON.stringify(v.acao));
  });
  const rotuloDe0 = (a) => (a.tipo === 'despachar' ? rotulo(a) : a.tipo);
});
