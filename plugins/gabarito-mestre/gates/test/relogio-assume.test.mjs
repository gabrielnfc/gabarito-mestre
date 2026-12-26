/**
 * GM-35 T8 (REQ-REL-1): quando o relógio vai assumir, o Stop e o painel não pedem o `/loop`. A regra é UMA (`relogioVaiAssumir`, `dist/painel.js`); aqui os dois lados são os REAIS,
 * sobre o mesmo disco: o Stop é o script `stop-loop.mjs` (processo filho, como o hook), o painel é `estadoDoPainel` de `painel.mjs` (a leitura real do diário, da fila e da medição),
 * e o diário, a fila e o contexto saem do `ambiente()` e do CLI de teste. Nenhuma sessão real do `claude`.
 *   assume-despachar · assume-sem-leitura · assume-resolver · assume-parado · assume-depois-do-iniciar · assume-pouso-ou-teto · assume-ja-pedida · assume-mesma-resposta
 *   assume-silencio-nao-consome-o-aviso · assume-fila-do-dono-nao-pede · assume-sem-onboarding-ou-armado
 * Limite que o teste declara: o painel real (`painel.mjs`) ainda não lê o contador do Stop (`stop-contador.json`) para passar `acaoJaPedida`; `painelDe` o lê aqui, por `projetar`, e é a única
 * peça que não é do produto. As mutações T8a a T8f e as da regra (uma por cláusula): `gates/test/mutacoes/gm35-t8.json`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { MOTIVO_LIGAR_ANTES_DO_CLEAR, MOTIVO_LIGAR_LOOP } from '../dist/depende.js';
import { projetarPainel } from '../dist/painel.js';
import { estadoDoPainel } from '../scripts/painel.mjs';
import { APROVA_E, CONFIG_PADRAO, IMPL_E, INTEGRA_E, ambiente, gravarContexto, planoDe } from './_loop-cli-helpers.mjs';

const STOP = join(new URL('..', import.meta.url).pathname, 'scripts', 'stop-loop.mjs');
const ONBOARDING = { ...CONFIG_PADRAO, fluxo: { resolvidoEm: '2026-11-01T00:00:00Z' } };
const DOIS = planoDe([{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }, { id: 'T2', deps: [], arquivos: ['src/t2.txt'] }]);
const PEDE = /ligar o loop automático/;
const TECNICA = (task = 'T2', texto = 'qual biblioteca de datas?') => ['duvida.aberta', { texto, categoria: 'tecnica', opcoes: ['a', 'b'], task }];
const DO_DONO = (task = 'T2', texto = 'qual a regra?') => ['duvida.aberta', { texto, categoria: 'regra_negocio', opcoes: ['sim', 'não'], task }];
const PARADA = [['loop.parar', { motivo: 'sem_progresso', stops: 3 }]]; // o `semear` fecha a pendência de aprendizado dela: a ação do núcleo segue `despachar`

/** A entrega com o onboarding feito e, por padrão, a leitura própria fresca do mod da sessão S1 (20 %, abaixo do teto). */
function cena({ plano = DOIS, leitura = {}, onboarding = true } = {}) {
  const amb = ambiente({ config: ONBOARDING, plano });
  if (!onboarding) rmSync(join(amb.dir, 'harness.config.json')); // o onboarding é a config local: sem ela o mod não grava o sinal e ninguém pede o /loop
  if (leitura !== null) gravarContexto(amb, leitura.sessao ?? 'S1', { percent: leitura.percent ?? 20 }, Date.now() - (leitura.idadeMs ?? 0));
  return amb;
}

/** O Stop REAL desta sessão: o texto que ele diz (`systemMessage` e `reason`) e o JSON. */
function stopDe(amb, sessao = 'S1') {
  const r = spawnSync(process.execPath, [STOP], { cwd: amb.dir, input: JSON.stringify({ session_id: sessao, cwd: amb.dir, background_tasks: [] }), encoding: 'utf8', env: { ...amb.env, CLAUDE_PROJECT_DIR: amb.dir } });
  assert.equal(r.status, 0, r.stderr);
  let j = null;
  try { j = r.stdout.trim() === '' ? null : JSON.parse(r.stdout); } catch { /* fica null */ }
  return { j, texto: `${j?.systemMessage ?? ''}\n${j?.reason ?? ''}` };
}
const pedeNoStop = (amb, sessao) => PEDE.test(stopDe(amb, sessao).texto);

/** `acaoJaPedida` como o painel real passará a ler do contador do Stop (a única peça do teste que não é do produto): há `acao` no `stop-contador.json` ⇒ já pedida. */
const jaPedidaDoContador = (amb) => {
  const f = join(amb.dir, '.harness', 'stop-contador.json');
  if (!existsSync(f)) return false;
  try { return typeof JSON.parse(readFileSync(f, 'utf8')).acao === 'string'; } catch { return false; }
};
/** O painel REAL (`estadoDoPainel`) desta sessão: os motivos do "depende de você". */
function painelDe(amb, sessao = 'S1') {
  const r = estadoDoPainel(amb.dir, {
    sessao, env: amb.env, agoraMs: Date.now(), projetar: (p, ev, entrada) => projetarPainel(p, ev, { ...entrada, acaoJaPedida: jaPedidaDoContador(amb) }),
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  return r.estado.depende.map((i) => i.motivo);
}
const pedeNoPainel = (amb, sessao) => painelDe(amb, sessao).some((m) => m === MOTIVO_LIGAR_LOOP || m === MOTIVO_LIGAR_ANTES_DO_CLEAR);
/** Os dois pedem ou os dois calam: a resposta do Stop e a do painel sobre o mesmo disco. */
function osDois(amb, sessao = 'S1') {
  const painel = pedeNoPainel(amb, sessao); // o painel não grava nada: lê antes, e o Stop depois muda o contador
  const stop = pedeNoStop(amb, sessao);
  return { stop, painel };
}
const avisosDoStop = (amb, sessao = 'S1') => join(amb.dir, '.harness', 'contexto', `stop-avisos.${sessao}.json`);
const jaAvisouDoLoop = (amb, sessao = 'S1') => existsSync(avisosDoStop(amb, sessao)) && /"loop"/.test(readFileSync(avisosDoStop(amb, sessao), 'utf8')) && JSON.parse(readFileSync(avisosDoStop(amb, sessao), 'utf8')).loop?.length > 0;
const T1_INTEGRADA = [...IMPL_E('T1'), APROVA_E('T1'), INTEGRA_E('T1')];

test('assume-despachar: onboarding, 1ª task por despachar, leitura própria fresca e sinal ausente ⇒ nem o Stop nem o painel pedem o /loop; o bloqueio do Stop pela ação segue', () => {
  const amb = cena();
  assert.equal(pedeNoPainel(amb), false, JSON.stringify(painelDe(amb)));
  const s = stopDe(amb);
  assert.equal(s.j?.decision, 'block', `o Stop segue bloqueando pela ação: ${JSON.stringify(s.j)}`);
  assert.match(s.j.reason, /T1/);
  assert.doesNotMatch(s.texto, PEDE);
  // controle: o mesmo disco sem a leitura própria pede nos dois (a regra é o que cala, não a cena)
  const sem = cena({ leitura: null });
  assert.equal(pedeNoPainel(sem), true);
  assert.match(stopDe(sem).texto, PEDE);
});

test('assume-sem-leitura: a mesma cena sem leitura, com leitura velha (121 s) ou de outra sessão ⇒ os dois pedem; com 120 s e com 20 s os dois calam', () => {
  for (const [nome, leitura, pede] of [
    ['sem leitura', null, true],
    ['leitura velha, 121 s', { idadeMs: 121_000 }, true],
    ['leitura de outra sessão', { sessao: 'S9' }, true],
    ['leitura fresca, 20 s', { idadeMs: 20_000 }, false],
  ]) {
    const amb = cena({ leitura });
    assert.deepEqual(osDois(amb), { stop: pede, painel: pede }, nome);
  }
  const limite = cena({ leitura: { idadeMs: 118_000 } }); // o relógio anda entre a gravação e a leitura: no limite de 120 s ainda é fresca
  assert.deepEqual(osDois(limite), { stop: false, painel: false }, 'leitura de 118 s');
});

test('assume-resolver: a dúvida técnica aberta antes da 1ª task ⇒ os dois pedem o /loop (resolver precisa dele); a do dono, não', () => {
  const amb = cena();
  amb.semear([TECNICA('T2')]);
  assert.deepEqual(osDois(amb), { stop: true, painel: true });
  const dono = cena();
  dono.semear([DO_DONO('T2')]);
  assert.deepEqual(osDois(dono), { stop: false, painel: false }, 'a resposta do dono acorda a sessão: a regra segue valendo');
});

test('assume-parado: loop.parar antes da 1ª task ⇒ os dois pedem o /loop, também com despachar como ação do núcleo', () => {
  const amb = cena();
  amb.semear(PARADA);
  assert.equal(amb.cli(['proxima', '--sessao', 'S1', '--vivos', '0']).j.acao.tipo, 'despachar', 'a ação do núcleo segue despachar');
  assert.deepEqual(osDois(amb), { stop: true, painel: true });
});

test('assume-depois-do-iniciar: T1 iniciada e sinal não armado ⇒ os dois pedem; o Stop, 1 vez, mesmo tendo calado antes', () => {
  const amb = cena();
  assert.deepEqual(osDois(amb), { stop: false, painel: false }, 'antes do iniciar os dois calam');
  amb.semear(T1_INTEGRADA);
  const depois = osDois(amb);
  assert.deepEqual(depois, { stop: true, painel: true }, 'T1 iniciada: o relógio ainda não gravou o sinal');
  assert.equal(pedeNoStop(amb), false, 'o Stop pede 1 vez por sessão: o silêncio de antes não gastou o aviso e o pedido de agora gastou');
  assert.equal(pedeNoStop(amb, 'S2'), true, 'outra sessão pede de novo');
});

test('assume-pouso-ou-teto: pouso pendente ou contexto no teto ⇒ como hoje, os dois pedem (o Stop manda ligar o loop, o painel o item de antes do clear)', () => {
  const teto = cena({ leitura: { percent: 62 } });
  assert.deepEqual(osDois(teto), { stop: true, painel: true }, 'contexto no teto');
  const pouso = cena({ leitura: { percent: 62 } });
  pouso.semear([...T1_INTEGRADA, ['sessao.pouso', { percent: 62, x: 50 }]]);
  assert.deepEqual(osDois(pouso), { stop: true, painel: true }, 'pouso pendente');
  const abaixo = cena({ leitura: { percent: 49 } });
  assert.deepEqual(osDois(abaixo), { stop: false, painel: false }, 'abaixo do teto os dois calam');
});

test('assume-ja-pedida: a mesma ação já pedida 1 vez sem progresso ⇒ no Stop seguinte os dois pedem o /loop, antes do loop.parar; depois disso o aviso de 1 vez por sessão já foi', () => {
  const amb = cena();
  const s1 = stopDe(amb);
  assert.equal(s1.j?.decision, 'block');
  assert.doesNotMatch(s1.texto, PEDE, '1º Stop: silêncio, a ação é pedida');
  assert.equal(jaAvisouDoLoop(amb), false, 'o silêncio não consome o aviso');
  assert.equal(pedeNoPainel(amb), true, 'o contador do Stop diz que a ação já foi pedida: o painel pede');
  const s2 = stopDe(amb);
  assert.equal(s2.j?.decision, undefined, '2º Stop: aviso, nunca block');
  assert.match(s2.j.systemMessage, /já foi pedida/);
  assert.match(s2.texto, PEDE, '2º Stop: pede o /loop');
  const parar = amb.eventos().filter((e) => e.tipo === 'loop.parar');
  assert.equal(parar.length, 0, 'antes do loop.parar');
  const s3 = stopDe(amb);
  assert.doesNotMatch(s3.texto, PEDE, '1 vez por sessão: o 3º Stop não repete');
});

test('assume-ja-pedida (progresso): com progresso desde o pedido o contador recomeça: o Stop volta a calar numa sessão que ainda não ouviu o aviso', () => {
  const amb = cena();
  stopDe(amb); // 1º: block, silêncio
  amb.semear([['ci.resultado', { verde: true }]]); // progresso: outra contagem de eventos de progresso
  const s = stopDe(amb);
  assert.equal(s.j?.decision, 'block', 'a contagem mudou: o Stop pede a ação de novo');
  assert.doesNotMatch(s.texto, PEDE, 'e a ação pedida antes do progresso não vale como já pedida');
});

test('assume-ja-pedida (o contador): só vale a mesma contagem de progresso E a chave da mesma ação; cada uma que difere deixa o Stop calar', () => {
  const amb = cena();
  stopDe(amb); // grava o contador do Stop (block): a ação e a contagem de agora
  const arq = join(amb.dir, '.harness', 'stop-contador.json');
  const real = JSON.parse(readFileSync(arq, 'utf8'));
  assert.equal(typeof real.acao, 'string');
  const com = (troca) => {
    writeFileSync(arq, JSON.stringify({ ...real, ...troca }));
    rmSync(avisosDoStop(amb), { force: true }); // o aviso é 1 vez por sessão: cada sonda parte de uma sessão que ainda não o ouviu
    return stopDe(amb);
  };
  assert.match(com({}).texto, PEDE, 'controle: o contador real, igual, já pedida');
  assert.doesNotMatch(com({ linhas: real.linhas + 1, stops: 1 }).texto, PEDE, 'outra contagem de progresso: ainda não pedida');
  assert.doesNotMatch(com({ acao: `${real.acao}x`, stops: 1 }).texto, PEDE, 'outra ação: ainda não pedida');
  assert.doesNotMatch(com({ acao: undefined, stops: 1 }).texto, PEDE, 'contador sem ação: ainda não pedida');
  // contador que não se leu inteiro (corrompido ou ilegível) não é "nunca pedida": não se sabe, e o Stop pede o /loop como antes; ausente é "nunca pedida" (o 1º Stop de cada cena acima calou)
  const semAviso = () => rmSync(avisosDoStop(amb), { force: true });
  for (const [nome, texto] of [['não é JSON', '{nao-json'], ['formato torto', JSON.stringify({ entrega: 'GM-10', linhas: 'x', stops: 1 })]]) {
    writeFileSync(arq, texto);
    semAviso();
    assert.match(stopDe(amb).texto, PEDE, `contador corrompido (${nome})`);
  }
  rmSync(arq, { force: true });
  mkdirSync(arq); // ler uma pasta como arquivo: EISDIR, "ilegível"
  semAviso();
  assert.match(stopDe(amb).texto, PEDE, 'contador ilegível');
  rmSync(arq, { recursive: true });
  semAviso();
  assert.doesNotMatch(stopDe(amb).texto, PEDE, 'contador ausente: nunca pedida');
});

test('assume-mesma-resposta: pelos scripts reais do Stop e do painel sobre o mesmo disco, nas cenas acima, os dois pedem ou os dois calam', () => {
  const cenas = [
    ['despachar', () => cena(), false],
    ['sem leitura', () => cena({ leitura: null }), true],
    ['leitura velha', () => cena({ leitura: { idadeMs: 130_000 } }), true],
    ['resolver', () => { const a = cena(); a.semear([TECNICA('T2')]); return a; }, true],
    ['dúvida do dono', () => { const a = cena(); a.semear([DO_DONO('T2')]); return a; }, false],
    ['parado', () => { const a = cena(); a.semear(PARADA); return a; }, true],
    ['depois do iniciar', () => { const a = cena(); a.semear(T1_INTEGRADA); return a; }, true],
    ['teto', () => cena({ leitura: { percent: 62 } }), true],
    ['sem onboarding', () => cena({ onboarding: false }), false],
  ];
  for (const [nome, monta, pede] of cenas) assert.deepEqual(osDois(monta()), { stop: pede, painel: pede }, nome);
});

test('assume-silencio-nao-consome-o-aviso: o Stop calado pela regra não grava o aviso da sessão; o aviso de 1 vez só sai quando a regra deixa de valer', () => {
  const amb = cena();
  assert.doesNotMatch(stopDe(amb).texto, PEDE);
  assert.equal(jaAvisouDoLoop(amb), false, 'nada gravado em stop-avisos');
  amb.semear(T1_INTEGRADA);
  assert.match(stopDe(amb).texto, PEDE, 'a regra deixou de valer: o aviso sai');
  assert.equal(jaAvisouDoLoop(amb), true, 'e só agora é gravado');
});

test('assume-sem-onboarding-ou-armado: sem onboarding os dois nunca pedem; com o sinal armado da própria sessão os dois calam mesmo depois do iniciar (a regra não muda o que já calava)', () => {
  const sem = cena({ onboarding: false });
  sem.semear(T1_INTEGRADA);
  assert.deepEqual(osDois(sem), { stop: false, painel: false });
  const armado = cena();
  armado.semear(T1_INTEGRADA);
  mkdirSync(join(armado.dir, '.harness', 'contexto'), { recursive: true });
  writeFileSync(join(armado.dir, '.harness', 'contexto', 'loop-dinamico.S1.json'), JSON.stringify({ estado: 'armado', intervalo: 0, dinamico: 1, sessao: 'S1', em: new Date().toISOString() }));
  assert.deepEqual(osDois(armado), { stop: false, painel: false });
});
