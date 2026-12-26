/**
 * GM-35 T8 (REQ-REL-1): quando o relógio vai assumir, o Stop e o painel não pedem o `/loop`. A regra é UMA (`relogioVaiAssumir`, `dist/painel.js`); aqui os dois lados são os REAIS,
 * sobre o mesmo disco: o Stop é o script `stop-loop.mjs` (processo filho, como o hook), o painel é `estadoDoPainel` de `painel.mjs` (a leitura real do diário, da fila e da medição),
 * e o diário, a fila e o contexto saem do `ambiente()` e do CLI de teste. Nenhuma sessão real do `claude`.
 *   assume-despachar · assume-sem-leitura · assume-resolver · assume-parado · assume-depois-do-iniciar · assume-pouso-ou-teto · assume-ja-pedida · assume-mesma-resposta
 *   assume-silencio-nao-consome-o-aviso · assume-fila-do-dono-nao-pede · assume-sem-onboarding-ou-armado
 *   assume-painel-real · assume-so-se-o-stop-bloqueia
 * Nenhuma peça é do teste: o painel real lê o contador do Stop do disco (`acaoJaPedidaPeloStop`, a MESMA função do Stop) e nenhum campo entra por `projetar`.
 * As mutações T8a a T8f e as da regra (uma por cláusula): `gates/test/mutacoes/gm35-t8.json`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { MOTIVO_LIGAR_ANTES_DO_CLEAR, MOTIVO_LIGAR_LOOP } from '../dist/depende.js';
import * as diario from '../dist/diario.js';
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

/** O painel REAL (`estadoDoPainel`) desta sessão: os motivos do "depende de você". Sem `projetar`: nenhum campo entra por fora do produto. */
function painelDe(amb, sessao = 'S1') {
  const r = estadoDoPainel(amb.dir, { sessao, env: amb.env, agoraMs: Date.now() });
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
const DUVIDA_SO_DO_DONO = ['nota', { tipo: 'duvida', texto: 'qual a regra do desconto?', opcoes: ['sim', 'não'] }]; // sem `task`: nenhuma task fica segura, o que anda espera o dono
/** A base alta repetida (parar): `contexto.base_alta` das sessões S0 e S1 sem task entre elas, a leitura da S1 segue abaixo do teto. O Stop só avisa "parado por base alta", sem bloquear. */
function baseAltaRepetida(amb) {
  let t = Date.now() - 5000;
  for (const s of ['S0', 'S1']) {
    const r = diario.append(amb.entregas, s, { ts: new Date((t += 1000)).toISOString(), autor: 't@t', sessao: s, agente: 'orquestrador', tipo: 'contexto.base_alta', dados: { base: 140_000, limite: 150_000, janela: 200_000 } });
    assert.ok(r.ok && r.gravado === 'evento', JSON.stringify(r));
  }
}
/** Uma `espera.declarada` no diário, no instante de agora (`vigente`: o prazo é daqui a 2 h) ou de 3 h atrás (`vencida`: o prazo passou há 1 h); com `task` ela cobre só a task. */
function declararEspera(amb, { vigente, task } = {}) {
  const agora = Date.now();
  const ts = new Date(vigente ? agora : agora - 3 * 3_600_000).toISOString();
  const ate = new Date(vigente ? agora + 2 * 3_600_000 : agora - 3_600_000).toISOString();
  const r = diario.append(amb.entregas, 'loop', { ts, autor: 't@t', sessao: 'loop', agente: 'orquestrador', tipo: 'espera.declarada', dados: { motivo: 'recurso', ref: 'banco:db', ate, renovacao: 0, ...(task === undefined ? {} : { task }) } });
  assert.ok(r.ok && r.gravado === 'evento', JSON.stringify(r));
}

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

test('assume-so-se-o-stop-bloqueia (o Stop não bloqueia): com a regra valendo, mas o contador que não grava (o Stop só avisa, sem block), o Stop pede o /loop: só cala quem de fato bloqueia', { skip: process.getuid?.() === 0 ? 'como root a pasta somente leitura não nega a escrita' : false }, () => {
  const amb = cena();
  const h = join(amb.dir, '.harness');
  chmodSync(h, 0o555); // nada se grava em `.harness` (contador, avisos): leitura segue
  try {
    const s = stopDe(amb);
    assert.equal(s.j?.decision, undefined, 'sem contador o bloqueio não teria fim: o Stop não bloqueia');
    assert.match(s.j?.systemMessage ?? '', /contador não grava/);
    assert.match(s.texto, PEDE, 'e nada acorda a sessão: pede o /loop');
  } finally {
    chmodSync(h, 0o755);
  }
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
    ['espera da entrega vigente', () => { const a = cena(); declararEspera(a, { vigente: true }); return a; }, true],
    ['espera da entrega vencida', () => { const a = cena(); declararEspera(a, { vigente: false }); return a; }, true],
    ['espera só de uma task', () => { const a = cena(); declararEspera(a, { vigente: true, task: 'T2' }); return a; }, false],
    ['dúvida só do dono', () => { const a = cena(); a.semear([DUVIDA_SO_DO_DONO]); return a; }, true],
  ];
  for (const [nome, monta, pede] of cenas) assert.deepEqual(osDois(monta()), { stop: pede, painel: pede }, nome);
});

test('assume-painel-real: o painel lê do disco o contador do Stop pela mesma função do Stop; com o contador de outra entrega, de outra contagem, de outra ação, sem ação ou ilegível, o painel e o Stop respondem igual', () => {
  const amb = cena();
  amb.semear([['ci.resultado', { verde: true }]]); // 1 evento de progresso: a contagem do contador não é 0 (um painel que a ignorasse a deixaria passar)
  stopDe(amb); // o 1º Stop bloqueia pela ação e grava o contador: a entrega, a contagem de progresso e a chave da ação
  const arq = join(amb.dir, '.harness', 'stop-contador.json');
  const real = JSON.parse(readFileSync(arq, 'utf8'));
  assert.equal(typeof real.acao, 'string');
  assert.ok(real.linhas > 0, JSON.stringify(real));
  const respostas = () => { rmSync(avisosDoStop(amb), { force: true }); return osDois(amb); };
  const com = (troca) => { writeFileSync(arq, JSON.stringify({ ...real, ...troca })); return respostas(); };
  assert.deepEqual(com({}), { stop: true, painel: true }, 'o contador real: a ação já foi pedida');
  assert.deepEqual(com({ entrega: `${real.entrega}-outra` }), { stop: false, painel: false }, 'contador de outra entrega: nunca pedida');
  assert.deepEqual(com({ linhas: real.linhas + 1 }), { stop: false, painel: false }, 'outra contagem de progresso');
  assert.deepEqual(com({ acao: `${real.acao}x` }), { stop: false, painel: false }, 'outra ação');
  assert.deepEqual(com({ acao: undefined }), { stop: false, painel: false }, 'contador sem ação');
  // contador que não se leu inteiro não é "nunca pedida": não se sabe, e os dois pedem o /loop como antes
  for (const [nome, texto] of [['não é JSON', '{nao-json'], ['formato torto', JSON.stringify({ entrega: real.entrega, linhas: 'x', stops: 1 })], ['stops fora da faixa', JSON.stringify({ ...real, stops: -1 })]]) {
    writeFileSync(arq, texto);
    assert.deepEqual(respostas(), { stop: true, painel: true }, `contador corrompido (${nome})`);
  }
  rmSync(arq, { force: true });
  mkdirSync(arq); // ler uma pasta como arquivo: EISDIR, "ilegível"
  assert.deepEqual(respostas(), { stop: true, painel: true }, 'contador ilegível');
  rmSync(arq, { recursive: true });
  assert.deepEqual(respostas(), { stop: false, painel: false }, 'contador ausente: nunca pedida');
});

test('assume-so-se-o-stop-bloqueia: espera da entrega (vigente ou vencida) ou dúvida só do dono antes da 1ª task ⇒ os dois pedem o /loop, como na 2.8.3; a espera de uma task e a dúvida de uma task não tiram a regra', () => {
  const vigente = cena();
  declararEspera(vigente, { vigente: true });
  assert.equal(vigente.cli(['proxima', '--sessao', 'S1', '--vivos', '0']).j.acao.tipo, 'despachar', 'o núcleo segue em despachar sob a espera da entrega');
  assert.equal(pedeNoPainel(vigente), true, 'espera da entrega vigente: o painel pede');
  const sv = stopDe(vigente);
  assert.equal(sv.j?.decision, undefined, 'a espera vigente cala o bloqueio do Stop: nada acorda a sessão');
  assert.match(sv.texto, PEDE, 'espera da entrega vigente: o Stop pede o /loop');
  const vencida = cena();
  declararEspera(vencida, { vigente: false });
  assert.deepEqual(osDois(vencida), { stop: true, painel: true }, 'espera da entrega vencida: o Stop poderia voltar a bloquear, mas os dois pedem');
  const duvida = cena();
  duvida.semear([DUVIDA_SO_DO_DONO]);
  assert.equal(pedeNoPainel(duvida), true, 'dúvida só do dono: o painel pede');
  const sd = stopDe(duvida);
  assert.equal(sd.j?.decision, undefined, 'a dúvida só do dono cala o bloqueio do Stop (aviso)');
  assert.match(sd.texto, PEDE, 'dúvida só do dono: o Stop pede o /loop');
  const baixa = cena();
  baseAltaRepetida(baixa);
  assert.equal(pedeNoPainel(baixa), true, 'base alta em parar: o painel pede');
  const sb = stopDe(baixa);
  assert.equal(sb.j?.decision, undefined, 'a base alta em parar não bloqueia: o Stop só avisa');
  assert.match(sb.j.systemMessage, /parado por base alta/);
  assert.match(sb.texto, PEDE, 'base alta em parar: o Stop pede o /loop');
  const daTask = cena();
  daTask.semear([DO_DONO('T2')]); // antes da espera: o diário é por ordem de instante e a espera nasce em "agora"
  declararEspera(daTask, { vigente: true, task: 'T2' });
  assert.equal(pedeNoPainel(daTask), false, 'espera e dúvida de uma task: o painel cala');
  const st = stopDe(daTask);
  assert.equal(st.j?.decision, 'block', 'o Stop segue bloqueando pela ação da T1');
  assert.doesNotMatch(st.texto, PEDE, 'espera e dúvida de uma task: o Stop cala');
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
