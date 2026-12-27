/**
 * GM-36 T4 (REQ-TET-3, #135 itens 1 e 3): o total de reprovações da task à vista. Liberar recomeça a rodada, mas não esconde quantas vezes a task já foi reprovada.
 * É só informação: não muda quem libera nem quando (D-G17). Aparece só com reprovação em ciclo anterior (a task voltou a `pendente` com rodada 0, saindo do teto ou de fora).
 *
 * Camadas: o núcleo (`reprovacoesDaTask`), o `proxima` (liberacao e item de despachar), o lote e o DEPENDE, a ATENÇÃO do painel (legado e novo), a resposta do /liberar
 * do dono e do liberar da Sombra e o brief da Sombra. Tudo pelo CLI e pelo hook reais, num repositório descartável; nenhuma sessão real do `claude`.
 *
 * MUTAÇÕES PRESCRITAS: gm36-t4.json.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as diario from '../dist/diario.js';
import { freioDaLiberacao, reprovacoesDaTask, sombraDecideOTeto } from '../dist/loop.js';
import { projetarPainel, renderPainel } from '../dist/painel.js';
import { paraTexto } from '../dist/painel-texto.js';
import { hashDaLiberacao, liberarTeto } from '../scripts/loop.mjs';
import { AQUI, ambReq, comOrigin, planoDe } from './_loop-cli-helpers.mjs';

const HOOK = join(AQUI, '..', 'scripts', 'liberar-teto.mjs');
const PAINEL = join(AQUI, '..', 'scripts', 'painel.mjs');
const SOMBRA = join(AQUI, '..', 'scripts', 'sombra.mjs');
const SHA = (n) => String(n).repeat(40).slice(0, 40);

// ── os eventos de uma task, como o diário os grava ───────────────────────────────────────────────────────────────────────────────────
const IMPL = (t) => ['task.iniciada', { task: t, papel: 'implementador' }];
const CONC = (t, n = 3) => ['task.concluida', { task: t, sha: SHA(n) }];
const REVI = (t) => ['task.iniciada', { task: t, papel: 'revisor' }];
const CORR = (t) => ['task.iniciada', { task: t, papel: 'correcao' }];
const REPR = (t, rodada) => ['review.veredito', { task: t, veredito: 'REPROVADO', rodada, major: 1, blocker: 0 }];
const APRO = (t) => ['review.veredito', { task: t, veredito: 'APROVADO', rodada: 1, major: 0, blocker: 0 }];
/** Veredito avulso: REPROVADO gravado com a task já em no_teto (a tabela o aceita sem mudar o estado). */
const AVULSO = (t, rodada = 3) => REPR(t, rodada);
/** pendente (rodada 0) → R1 → correção → R2 ⇒ no_teto: 2 reprovações. */
const ateOTeto = (t) => [IMPL(t), CONC(t, 3), REVI(t), REPR(t, 1), CORR(t), CONC(t, 4), REVI(t), REPR(t, 2)];
const DONO = (t) => ['task.reaberta', { task: t, origem: 'dono' }];
const SOMB = (t) => ['task.reaberta', { task: t, origem: 'sombra', hash: 'a'.repeat(64) }];
const RETOMADA = (t) => ['task.reaberta', { task: t, origem: 'retomada' }];
const FORA = (t, como = 'adiada') => ['task.fora', { task: t, como, motivo: 'm', origem: 'dono' }];
const VOLTA = (t) => ['task.reaberta', { task: t, origem: 'dono', fonte: 'comando do dono', de: 'fora' }];
const INTEGRADA = (t) => ['task.integrada', { task: t, sha: SHA(2) }];
/** Task integrada; `enchimento` eventos entre o início e a conclusão alongam o tempo dela (a mediana do orçamento). */
const integrada = (t, enchimento = 0) => [IMPL(t), ...Array.from({ length: enchimento }, () => ['ci.resultado', { verde: true }]), CONC(t, 1), REVI(t), APRO(t), INTEGRADA(t)];
const doisTetos = (t) => [...ateOTeto(t), DONO(t), ...ateOTeto(t)];
/** Os mesmos dois tetos com `enchimento` eventos entre o 1º início e a 1ª conclusão: a task gasta 8 + `enchimento` s, acima de 4,5 × a mediana de 2 s das integradas sem enchimento (REQ-SOM-2). */
const doisTetosLentos = (t, enchimento = 5) => { const [inicio, ...resto] = doisTetos(t); return [inicio, ...Array.from({ length: enchimento }, () => ['ci.resultado', { verde: true }]), ...resto]; };
const DONA = { sessao: 'S-dono', pid: null, inicio: null, config: 'a'.repeat(12) };

/** O diário que a guarda gravaria, sem relógio de verdade: o que o núcleo puro lê. */
const diarioDe = (lista) => lista.map(([tipo, dados], i) => ({ ts: new Date(Date.UTC(2026, 0, 1, 0, 0, i + 1)).toISOString(), autor: 't@t', sessao: 'loop', agente: 'orquestrador', tipo, dados, seq: i + 1 }));
const total = (lista, t = 'T1') => reprovacoesDaTask(diarioDe(lista), t);

// ── repositório descartável pelo CLI real ────────────────────────────────────────────────────────────────────────────────────────────
/** Semeia a partir de 20 min atrás, 1 s por evento: o painel não vê "parado há muito" e o orçamento mede segundos de verdade. */
function semeador(amb) {
  let ms = Date.now() - 20 * 60_000;
  return (lista) => {
    for (const [tipo, dados] of lista) {
      ms += 1000;
      const r = diario.append(amb.entregas, 'loop', { ts: new Date(ms).toISOString(), autor: 't@t', sessao: 'loop', agente: 'orquestrador', tipo, dados });
      assert.ok(r.ok && r.gravado === 'evento', JSON.stringify(r));
    }
    amb.fechar();
  };
}
/** T1 e T2 integradas (a mediana do orçamento: `enchimento` alto ⇒ folga, 0 ⇒ T3 estoura o limite); T3 depende de T1. `origem: false` ⇒ sem sombra.libera_teto. */
function cenario({ origem = true, enchimento = 60 } = {}) {
  const amb = ambReq();
  if (origem) comOrigin(amb, { sombra: { libera_teto: true } });
  const semear = semeador(amb);
  semear([...integrada('T1', enchimento), ...integrada('T2', enchimento)]);
  return { amb, semear };
}
const proxima = (amb) => {
  const r = amb.cli(['proxima', '--vivos', '0']);
  assert.equal(r.rc, 0, r.out + r.err);
  return r.j;
};
const painelEstado = (amb) => {
  const r = spawnSync(process.execPath, [PAINEL, 'estado'], { cwd: amb.dir, encoding: 'utf8', env: amb.env, input: '' });
  const j = JSON.parse(r.stdout.trim());
  assert.equal(j.ok, true, r.stdout + r.stderr);
  return j.estado;
};
const comTotal = (amb) => painelEstado(amb).atencao.filter((x) => /reprova/.test(x));
/** O hook do comando humano `/gabarito-mestre:liberar <task>`, como o TUI o chama. */
function liberarDono(amb, task = 'T3') {
  const entrada = { session_id: 'S-dono', cwd: amb.dir, hook_event_name: 'UserPromptExpansion', command_name: 'gabarito-mestre:liberar', command_args: task, command_source: 'plugin' };
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(entrada), encoding: 'utf8', env: amb.env });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim());
}
const sombra = (amb, args) => {
  const r = spawnSync(process.execPath, [SOMBRA, ...args], { cwd: amb.dir, encoding: 'utf8', env: amb.env });
  let j = null;
  try { j = JSON.parse(r.stdout.trim()); } catch { /* fica null */ }
  return { rc: r.status, j, out: r.stdout + r.stderr };
};
const BOA = { resposta: 'libera mais um ciclo', texto: 'dividir a task em duas', pergunta_enviesada: false, fontes: ['docs/spec.md:3'], libera: true };
/** Pergunta de liberação + decisão pelo CLI real da Sombra; devolve o hash. */
function sombraDecide(amb, task = 'T3') {
  const p = sombra(amb, ['perguntar', '--task', task, '--libera-teto']);
  assert.equal(p.rc, 0, p.out);
  const f = join(amb.tmpSistema, `resposta-${p.j.hash.slice(0, 8)}.json`);
  writeFileSync(f, JSON.stringify(BOA));
  const r = sombra(amb, ['registrar', p.j.hash, f]);
  assert.equal(r.rc, 0, r.out);
  return p.j.hash;
}
const doTexto = (x) => JSON.stringify(x);

// ── o núcleo ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('total-conta-a-vida: R,R, liberação do dono, R,R ⇒ 4; com liberação da Sombra e com volta de fora no meio, o mesmo; retomada não muda', () => {
  assert.equal(total(doisTetos('T1')), 4, 'dono');
  assert.equal(total([...ateOTeto('T1'), SOMB('T1'), ...ateOTeto('T1')]), 4, 'Sombra');
  assert.equal(total([...ateOTeto('T1'), FORA('T1'), VOLTA('T1'), ...ateOTeto('T1')]), 4, 'volta de fora, adiada, a partir do teto');
  assert.equal(total([...ateOTeto('T1'), FORA('T1', 'cortada'), VOLTA('T1'), ...ateOTeto('T1')]), 4, 'volta de fora, cortada');
  assert.equal(total([...ateOTeto('T1'), DONO('T1'), ...ateOTeto('T1'), SOMB('T1'), ...ateOTeto('T1')]), 6, 'três ciclos');
  assert.equal(total([...doisTetos('T1'), DONO('T1')]), 4, 'a liberação que tira do 2º teto não zera');
  // a volta de fora no meio de um ciclo (R1 e depois fora) também guarda o que já houve
  assert.equal(total([IMPL('T1'), CONC('T1'), REVI('T1'), REPR('T1', 1), FORA('T1'), VOLTA('T1'), ...ateOTeto('T1')]), 3, 'R1, fora, volta, R,R');
  // retomada: em qualquer ponto, nem soma nem zera
  assert.equal(total([...ateOTeto('T1'), RETOMADA('T1'), DONO('T1'), ...ateOTeto('T1')]), 4, 'retomada no teto');
  assert.equal(total([...ateOTeto('T1'), DONO('T1'), IMPL('T1'), RETOMADA('T1'), ...ateOTeto('T1')]), 4, 'retomada em implementando');
  assert.equal(total([...ateOTeto('T1'), DONO('T1'), IMPL('T1'), CONC('T1'), REVI('T1'), REPR('T1', 1), CORR('T1'), RETOMADA('T1'), CORR('T1'), CONC('T1', 4), REVI('T1'), REPR('T1', 2)]), 4, 'retomada em corrigindo');
  // só a task pedida
  assert.equal(total([...doisTetos('T1'), ...doisTetos('T2')], 'T2'), 4, 'T2');
  assert.equal(total([...doisTetos('T1'), ...ateOTeto('T2')], 'T2'), null, 'T2 no 1º teto');
});

test('total-ignora-avulso: REPROVADO gravado com a task já em no_teto não soma', () => {
  assert.equal(total([...ateOTeto('T1'), AVULSO('T1'), DONO('T1'), ...ateOTeto('T1')]), 4, 'avulso no 1º teto');
  assert.equal(total([...doisTetos('T1'), AVULSO('T1'), AVULSO('T1', 9)]), 4, 'avulso no 2º teto, 2 vezes');
  assert.equal(total([...ateOTeto('T1'), AVULSO('T1')]), null, 'o avulso sozinho não cria ciclo anterior');
  assert.equal(total([...doisTetos('T1'), ['review.veredito', { task: 'T1', veredito: 'APROVADO', rodada: 3, major: 0, blocker: 0 }]]), 4, 'o aprovado avulso também não entra');
  // pelo CLI real: o lote do dono diz 4, nunca 5
  const c = cenario({ origem: false });
  c.semear([...doisTetos('T3'), AVULSO('T3')]);
  assert.deepEqual(proxima(c.amb).lote.map((i) => i.motivo), ['decidir a T3: chegou ao limite de revisões, 4 reprovações no total']);
});

test('total-so-com-ciclo-anterior (núcleo): sem reprovação em ciclo anterior o total não existe; com ela, vale a vida inteira', () => {
  assert.equal(total([]), null, 'sem eventos');
  assert.equal(total([...ateOTeto('T1')]), null, '1º teto: 2 reprovações, todas deste ciclo');
  assert.equal(total([IMPL('T1'), CONC('T1'), REVI('T1'), REPR('T1', 1)]), null, '1 reprovação, 1º ciclo');
  // 1 reprovação e uma órfã liberada pelo dono (corrigindo ⇒ reprovada, rodada mantida) não é ciclo novo
  const orfa = [IMPL('T1'), CONC('T1'), REVI('T1'), REPR('T1', 1), CORR('T1'), RETOMADA('T1'), CORR('T1'), DONO('T1')];
  assert.equal(total(orfa), null, 'órfã liberada pelo dono');
  assert.equal(total([...orfa, CONC('T1', 4), REVI('T1'), REPR('T1', 2)]), null, 'e o teto depois dela segue sendo o 1º');
  // a órfã em implementando volta a pendente, sem reprovação nenhuma antes
  assert.equal(total([IMPL('T1'), RETOMADA('T1'), IMPL('T1'), DONO('T1')]), null, 'órfã sem veredito');
  // depois de liberar o 1º teto o ciclo dele é o anterior: o total aparece (2)
  assert.equal(total([...ateOTeto('T1'), DONO('T1')]), 2, 'liberada do 1º teto');
  assert.equal(total([...ateOTeto('T1'), SOMB('T1')]), 2, 'liberada do 1º teto pela Sombra');
  assert.equal(total([IMPL('T1'), CONC('T1'), REVI('T1'), REPR('T1', 1), FORA('T1'), VOLTA('T1')]), 1, 'volta de fora com 1 reprovação');
  assert.equal(total([IMPL('T1'), CONC('T1'), REVI('T1'), APRO('T1'), FORA('T1'), VOLTA('T1')]), null, 'volta de fora sem reprovação');
  assert.equal(total([...ateOTeto('T1'), FORA('T1')]), null, 'adiada sem voltar não é ciclo novo');
});

test('total-diario-que-nao-ordena: diário fora de ordem ou task que não projeta ⇒ sem total (nunca um número inventado)', () => {
  const bom = diarioDe(doisTetos('T1'));
  assert.equal(reprovacoesDaTask(bom, 'T1'), 4);
  assert.equal(reprovacoesDaTask([...bom, { ...bom[3] }], 'T1'), null, 'seq repetido na sessão');
  assert.equal(reprovacoesDaTask(bom.map((e, i) => (i === 5 ? { ...e, ts: 'ontem' } : e)), 'T1'), null, 'ts ilegível');
  assert.equal(reprovacoesDaTask(null, 'T1'), null, 'não é lista');
  assert.equal(reprovacoesDaTask(undefined, 'T1'), null, 'ausente');
  // veredito com contagem fora da forma: a task não projeta
  assert.equal(reprovacoesDaTask(diarioDe([...doisTetos('T1'), ['review.veredito', { task: 'T1', veredito: 'REPROVADO', rodada: 'x', major: 1, blocker: 0 }]]), 'T1'), null, 'contagem inválida');
  // transição fora da tabela (task.integrada em no_teto): a task não projeta
  assert.equal(reprovacoesDaTask(diarioDe([...doisTetos('T1'), INTEGRADA('T1')]), 'T1'), null, 'evento fora da tabela');
  // evento de outra task fora da tabela não derruba a pedida
  assert.equal(reprovacoesDaTask(diarioDe([...doisTetos('T1'), INTEGRADA('T2')]), 'T1'), 4, 'T2 não derruba T1');
});

test('total-nao-freia (núcleo): 6 ciclos com total 12 não ligam freio nenhum; a Sombra segue podendo liberar', () => {
  const ciclos = [...ateOTeto('T1')];
  for (let i = 0; i < 5; i += 1) ciclos.push(DONO('T1'), ...ateOTeto('T1'));
  assert.equal(total(ciclos), 12);
  const plano = planoDe([{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }]);
  assert.equal(freioDaLiberacao(plano, diarioDe(ciclos), 'T1').freio, null, 'nenhum freio por causa do total');
  assert.equal(sombraDecideOTeto(plano, diarioDe(ciclos), 'T1', true), true, 'a Sombra decide');
});

// ── o `proxima` ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('total-no-proxima: pelo CLI real, no 2º teto liberacao traz reprovacoes 4 com oferecer true e com oferecer false; depois do liberar, o item de despachar traz 4', () => {
  // oferecer true: a Sombra decide (flag em origin, mediana larga, sem freio) ⇒ o item de teto do resolver leva a oferta
  const on = cenario();
  on.semear(doisTetos('T3'));
  const p1 = proxima(on.amb);
  assert.equal(p1.acao.tipo, 'resolver', doTexto(p1.acao));
  assert.equal(p1.acao.itens[0].liberacao.oferecer, true);
  assert.equal(p1.acao.itens[0].liberacao.reprovacoes, 4);
  // oferecer false por flag desligada: `parar teto_rodadas` com a oferta na própria ação
  const off = cenario({ origem: false });
  off.semear(doisTetos('T3'));
  const p2 = proxima(off.amb);
  assert.deepEqual([p2.acao.tipo, p2.acao.motivo, p2.acao.liberacao.oferecer, p2.acao.liberacao.motivo, p2.acao.liberacao.reprovacoes], ['parar', 'teto_rodadas', false, 'libera_teto_desligado', 4]);
  // oferecer false por freio (orçamento): mesma conta, com o resumo do freio ao lado
  const freio = cenario({ enchimento: 0 });
  freio.semear(doisTetosLentos('T3'));
  const p3 = proxima(freio.amb);
  assert.deepEqual([p3.acao.liberacao.oferecer, p3.acao.liberacao.motivo, p3.acao.liberacao.reprovacoes], [false, 'orcamento_estourado', 4]);
  // depois do liberar do dono, o item de despachar da task liberada traz o total
  const r = liberarDono(on.amb);
  assert.match(String(r.systemMessage), /liberada do teto/, doTexto(r));
  const p4 = proxima(on.amb);
  assert.equal(p4.acao.tipo, 'despachar', doTexto(p4.acao));
  assert.deepEqual(p4.acao.itens.map((i) => [i.task, i.papel, i.reprovacoes]), [['T3', 'implementador', 4]]);
});

test('total-so-com-ciclo-anterior: no 1º teto nenhum lugar mostra o total, e as saídas ficam iguais às de hoje; também com 1 reprovação e uma órfã liberada pelo dono', () => {
  // 1º teto, Sombra decide: a oferta é a de hoje, sem o campo
  const on = cenario();
  on.semear(ateOTeto('T3'));
  const p1 = proxima(on.amb);
  assert.equal(p1.acao.tipo, 'resolver');
  assert.equal('reprovacoes' in p1.acao.itens[0].liberacao, false, doTexto(p1.acao.itens[0].liberacao));
  assert.equal(p1.acao.itens[0].liberacao.oferecer, true);
  assert.doesNotMatch(doTexto(p1), /reprovacoes|reprovações no total/, 'nada de total no proxima');
  assert.doesNotMatch(doTexto(painelEstado(on.amb)), /reprovações no total/, 'nem no painel');
  // 1º teto, o dono decide (flag desligada): lote e liberacao como hoje
  const off = cenario({ origem: false });
  off.semear(ateOTeto('T3'));
  const p2 = proxima(off.amb);
  assert.deepEqual(p2.acao.liberacao, { oferecer: false, motivo: 'libera_teto_desligado' });
  assert.deepEqual(p2.lote.map((i) => i.motivo), ['decidir a T3: chegou ao limite de revisões']);
  assert.doesNotMatch(doTexto(painelEstado(off.amb)), /reprovações no total/);
  // o /liberar do 1º teto responde como hoje, e o item de despachar da liberada já é o ciclo anterior: aí o total (2) vale
  const r = liberarDono(off.amb);
  assert.equal(r.systemMessage, 'Task T3 liberada do teto de rodadas pelo dono (entrega GM-10): recomeça em pendente, rodada 0.');
  assert.deepEqual(proxima(off.amb).acao.itens.map((i) => [i.task, i.reprovacoes]), [['T3', 2]]);
  // 1 reprovação e uma órfã liberada pelo dono: nada de ciclo anterior
  const orfa = cenario({ origem: false });
  const corrigindo = ['task.iniciada', { task: 'T3', papel: 'correcao', dono: DONA }];
  orfa.semear([IMPL('T3'), CONC('T3'), REVI('T3'), REPR('T3', 1), corrigindo, RETOMADA('T3'), corrigindo]);
  const o = liberarDono(orfa.amb);
  assert.match(String(o.systemMessage), /liberada da órfã pelo dono/, doTexto(o));
  assert.doesNotMatch(String(o.systemMessage), /reprovações|no total/);
  const po = proxima(orfa.amb);
  assert.deepEqual(po.acao.itens.map((i) => [i.task, i.papel, 'reprovacoes' in i]), [['T3', 'correcao', false]]);
  assert.doesNotMatch(doTexto(painelEstado(orfa.amb)), /reprovações no total/);
});

test('total-nao-freia: 6 ciclos com progresso seguem liberados pela Sombra (t36-sombra-libera-sem-limite-com-progresso), e loop-cli-4.test.mjs passa sem mudar', () => {
  const on = cenario();
  on.semear([...ateOTeto('T3'), DONO('T3'), ...ateOTeto('T3'), DONO('T3'), ...ateOTeto('T3')]);
  const p = proxima(on.amb);
  assert.equal(p.acao.tipo, 'resolver', doTexto(p.acao));
  assert.deepEqual([p.acao.itens[0].liberacao.oferecer, p.acao.itens[0].liberacao.reprovacoes], [true, 6]);
  assert.deepEqual(p.lote, [], 'o total não manda a task ao dono');
});

test('total-na-skill: a frase de fila-e-vaga.md diz onde o total aparece (liberacao e item de despachar) e que o 1º teto não o traz; cada afirmação tem o caso acima', () => {
  const anexo = readFileSync(join(AQUI, '..', '..', 'skills', 'gabarito-loop', 'fila-e-vaga.md'), 'utf8');
  const frase = anexo.split('\n').find((l) => l.includes('acao.liberacao.reprovacoes'));
  assert.ok(frase !== undefined, 'o anexo cita o campo');
  assert.match(frase, /item de despachar da task liberada/);
  assert.match(frase, /no 1º teto o campo não existe/);
  assert.match(frase, /não muda quem libera nem quando/);
});

// ── o lote do dono e o DEPENDE ─────────────────────────────────────────────────────────────────────────────────────────────────────────
test('total-no-lote-e-no-painel: o item diz 4 reprovações no total antes do freio, se houver; o PAROU e o botão não mudam; a ATENÇÃO mostra o total também depois de liberar, some com a task integrada e não faz surgir a linha "loop segue em"', () => {
  const botao = [{ rotulo: 'liberar mais uma rodada', comando: '/gabarito-mestre:liberar T3' }];
  // lote do `proxima` sem freio (flag desligada) e com freio (orçamento)
  const off = cenario({ origem: false });
  off.semear(doisTetos('T3'));
  const lote = proxima(off.amb).lote;
  assert.deepEqual(lote.map((i) => i.motivo), ['decidir a T3: chegou ao limite de revisões, 4 reprovações no total']);
  assert.deepEqual(lote[0].acoes, botao, 'o botão não muda');
  const freio = cenario({ enchimento: 0 });
  freio.semear(doisTetosLentos('T3'));
  const motivo = proxima(freio.amb).lote[0].motivo;
  assert.match(motivo, /^decidir a T3: chegou ao limite de revisões, 4 reprovações no total \(gastou /, motivo);
  assert.ok(motivo.indexOf('4 reprovações no total') < motivo.indexOf('gastou'), 'o total vem antes do freio');
  // o mesmo item no DEPENDE do painel real (sem PAROU gravado, é o do lote que aparece)
  const itemPainel = painelEstado(freio.amb).depende.find((i) => i.acoes.some((a) => a.comando === '/gabarito-mestre:liberar T3'));
  assert.match(itemPainel.motivo, /4 reprovações no total \(gastou /, doTexto(itemPainel));
  assert.deepEqual(itemPainel.acoes, botao);
  // com o PAROU gravado, é o PAROU que o dono vê, igual ao de hoje (o item do lote não o repete)
  assert.equal(freio.amb.cli(['parar', 'teto_rodadas']).rc, 0);
  const comParou = painelEstado(freio.amb);
  assert.doesNotMatch(doTexto(comParou.parar), /reprova/, 'o PAROU não leva o total');
  const botoes = comParou.depende.filter((i) => i.acoes.some((a) => a.comando === '/gabarito-mestre:liberar T3'));
  assert.equal(botoes.length, 1, doTexto(comParou.depende));
  assert.doesNotMatch(botoes[0].motivo, /reprova/, 'o item do PAROU não muda');
  assert.deepEqual(botoes[0].acoes, [{ rotulo: 'aprovar', comando: '/gabarito-mestre:liberar T3' }, { rotulo: 'recusar: deixe a task parada e emende a spec', comando: null }], 'os botões do PAROU, os de hoje');
});

test('total-atencao-do-painel: a ATENÇÃO (novo, pelo CLI) mostra o total da task que voltou, some com a task integrada, adiada ou cortada, e volta com a volta de fora', () => {
  // T3 liberada pelo dono depois de 2 tetos
  const a = cenario();
  a.semear(doisTetos('T3'));
  assert.deepEqual(comTotal(a.amb), ['T3: 4 reprovações no total'], 'no 2º teto a linha já está lá, até a task ser integrada ou sair');
  liberarDono(a.amb);
  assert.deepEqual(comTotal(a.amb), ['T3: 4 reprovações no total'], 'depois de liberar');
  // no 1º teto, antes de liberar, nada; depois de liberar o 1º, o total do ciclo que acabou (2)
  const b = cenario();
  b.semear(ateOTeto('T3'));
  assert.deepEqual(comTotal(b.amb), [], '1º teto');
  liberarDono(b.amb);
  assert.deepEqual(comTotal(b.amb), ['T3: 2 reprovações no total'], 'depois do 1º liberar');
  // integrada, adiada e cortada: a linha sai
  for (const [nome, fim] of [['integrada', [IMPL('T3'), CONC('T3', 5), REVI('T3'), APRO('T3'), INTEGRADA('T3')]], ['adiada', [FORA('T3')]], ['cortada', [FORA('T3', 'cortada')]]]) {
    const c = cenario();
    c.semear([...doisTetos('T3'), DONO('T3'), ...fim]);
    assert.deepEqual(comTotal(c.amb), [], nome);
  }
  // volta de fora: a task volta ao alvo e a linha volta junto
  const d = cenario();
  d.semear([...doisTetos('T3'), FORA('T3'), VOLTA('T3')]);
  assert.deepEqual(comTotal(d.amb), ['T3: 4 reprovações no total'], 'volta de fora');
});

test('total-nao-tira-linha-do-painel: altura a altura, com a decisão da Sombra, a ATENÇÃO e o RECENTE presentes, a linha do total só cede o que tem prioridade abaixo da ATENÇÃO, e sem linha a mais de ATENÇÃO nada sai (esquadrão, 4 larguras, lateral e acima)', () => {
  // T3 liberada pela Sombra no 2º ciclo: ATENÇÃO com "decisão da Sombra" e o total; RECENTE e decisão da Sombra no estado
  const c = cenario();
  c.semear([...doisTetos('T3'), ['decisao.sombra', { pergunta_hash: 'b'.repeat(64), task: 'T3', resposta: 'liberar mais um ciclo', arquivo: 'sombra.md', pergunta_enviesada: false, fontes: ['spec:1'], libera: true }], SOMB('T3')]);
  const estado = painelEstado(c.amb);
  assert.ok(estado.atencao.includes('T3: 4 reprovações no total'), doTexto(estado.atencao));
  assert.ok(estado.atencao.some((x) => /decis(ão|ões) da Sombra desde/.test(x)), doTexto(estado.atencao));
  const sem = { ...estado, atencao: estado.atencao.filter((x) => !/reprovações no total/.test(x)) };
  const pedacos = estado.atencao.map((x) => x.slice(0, 8));
  const doBloco = (l) => l.includes('ATENÇÃO') || pedacos.some((p) => l.includes(p));
  // as linhas de prioridade abaixo da ATENÇÃO (4) no desenho do esquadrão: RECENTE (5), a fila de tasks, a faixa, os limites e o rodapé (6 e 7)
  const cedeAoAtencao = (l) => /^(\d\d:\d\d|\?) [✓✗●○?] /.test(l) || /^[●○◐✓✗?] T\d/.test(l) || /^ {2}[●○◐✓✗?] |^ {2}◦ |^│ {1,2}(5h|7d|▸)|^CI ●|^SEGUNDO PLANO|^segundo plano:|^○ /.test(l);
  // o item do DEPENDE que perde o rótulo da seção sai com o `◆` na frente (a troca do E4 com pouca altura, a mesma informação): normaliza; o rótulo e os separadores são desenho e cedem
  const desenha = (e, largura, local, orcamento) => paraTexto(renderPainel(e, { preset: 'esquadrao', tema: 'mono', narracao: true, largura, local, orcamento }), 'mono').split('\n')
    .filter((l) => l !== '' && !/^─+$/.test(l) && !/^◆ DEPENDE DE VOCÊ/.test(l)).map((l) => (doBloco(l) ? l : l.replace(/^◆ /, '  ')));
  let comparados = 0;
  let comRecente = 0;
  for (const largura of [44, 60, 80, 120]) {
    for (const local of ['lateral', 'acima']) {
      for (let orcamento = 1; orcamento <= 45; orcamento += 1) {
        const a = desenha(sem, largura, local, orcamento);
        const b = desenha(estado, largura, local, orcamento);
        const restoB = [...b];
        const sumiram = [];
        for (const l of a.filter((x) => !doBloco(x))) {
          const i = restoB.indexOf(l);
          if (i >= 0) restoB.splice(i, 1);
          else sumiram.push(l);
        }
        // a ATENÇÃO (prioridade 4) vence o RECENTE (5, D-P8): a linha do total pode custar 1 linha a mais de ATENÇÃO (largura estreita, o item quebra) e, só então, a mais antiga do RECENTE;
        // decisão da Sombra, agentes, PLANO, DEPENDE e o resto do bloco da ATENÇÃO nunca saem por causa dela, e sem linha a mais de ATENÇÃO nada sai
        const linhasAMais = b.filter(doBloco).length - a.filter(doBloco).length;
        assert.ok(sumiram.every(cedeAoAtencao), `largura ${largura}, ${local}, orçamento ${orcamento}: sumiu ${doTexto(sumiram)} (só o que tem prioridade abaixo da ATENÇÃO cede)`);
        if (linhasAMais <= 0) assert.deepEqual(sumiram, [], `largura ${largura}, ${local}, orçamento ${orcamento}: sem linha a mais de ATENÇÃO, nada sai`);
        comparados += 1;
        if (a.some((l) => /^\d\d:\d\d /.test(l))) comRecente += 1;
      }
    }
  }
  assert.equal(comparados, 360);
  assert.ok(comRecente > 0, 'o RECENTE aparece em alguma altura (a prova não é vazia)');
});

// ── a ATENÇÃO do estado legado (sem `fatos`) ───────────────────────────────────────────────────────────────────────────────────────────
const AGORA = Date.parse('2026-02-01T12:00:00Z');
const entradaLegada = () => ({
  decisaoEntrega: null, pausado: false, contexto: { percent: null, tokens: null, window: null }, limites: { h5: null, d7: null }, x: 50, agentes: [],
  pacote: { nome: 'Terra Média', lider: 'GANDALF', sabio: 'ELROND', nomes: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'] }, notificacao: null, agoraMs: AGORA, fuso: 'UTC',
  titulo: null, politica: { politica: 'continua', dias: null }, base: 'main', entregaId: 'GM-12', modeloSessao: null, specSha: null,
});
const planoLegado = (...ids) => ({ entrega: 'GM-12', tasks: ids.map((id) => ({ id, deps: [], arquivos: [] })) });
const doLegado = (plano, lista) => projetarPainel(plano, diarioDe(lista).map((e, i) => ({ ...e, ts: new Date(AGORA - (lista.length - i) * 1000).toISOString() })), entradaLegada());

test('total-atencao-legado: depois da linha "loop segue em", sem fazê-la surgir; some com a task integrada, adiada ou cortada', () => {
  const plano = planoLegado('T1', 'T2', 'T3', 'T4');
  const T2_2A = [IMPL('T2'), CONC('T2'), REVI('T2'), REPR('T2', 1), CORR('T2')]; // corrigindo, rodada 1: "T2 na 2ª rodada de review"
  const voltou = [...doisTetos('T3'), DONO('T3')];
  // com a 2ª rodada e outra task em voo: o total vem DEPOIS de "loop segue em"
  assert.deepEqual(doLegado(plano, [...T2_2A, ...voltou, IMPL('T4')]).atencao, ['T2 na 2ª rodada de review', 'loop segue em T4', 'T3: 4 reprovações no total']);
  // sozinho, o total não liga o "loop segue em", mesmo com a task em voo
  assert.deepEqual(doLegado(plano, [...voltou, IMPL('T4')]).atencao, ['T3: 4 reprovações no total']);
  assert.deepEqual(doLegado(plano, voltou).atencao, ['T3: 4 reprovações no total']);
  // no 1º teto não há total; depois do 1º liberar, o do ciclo que acabou
  assert.deepEqual(doLegado(plano, ateOTeto('T3')).atencao, []);
  assert.deepEqual(doLegado(plano, [...ateOTeto('T3'), DONO('T3')]).atencao, ['T3: 2 reprovações no total']);
  assert.deepEqual(doLegado(plano, [IMPL('T3'), CONC('T3'), REVI('T3'), REPR('T3', 1), FORA('T3'), VOLTA('T3')]).atencao, ['T3: 1 reprovação no total'], 'singular');
  // a linha sai com a task integrada, adiada ou cortada
  assert.deepEqual(doLegado(plano, [...voltou, IMPL('T3'), CONC('T3', 5), REVI('T3'), APRO('T3'), INTEGRADA('T3')]).atencao, [], 'integrada');
  assert.deepEqual(doLegado(plano, [...voltou, FORA('T3')]).atencao, [], 'adiada');
  assert.deepEqual(doLegado(plano, [...voltou, FORA('T3', 'cortada')]).atencao, [], 'cortada');
  // duas tasks com total: cada uma na sua linha, na ordem do plano
  assert.deepEqual(doLegado(plano, [...doisTetos('T2'), DONO('T2'), ...doisTetos('T3'), DONO('T3')]).atencao, ['T2: 4 reprovações no total', 'T3: 4 reprovações no total']);
});

// ── a resposta do liberar ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('total-no-liberar: a resposta do dono e a da Sombra dizem o total; a da órfã não muda', () => {
  // o dono, no 2º teto
  const dono = cenario();
  dono.semear(doisTetos('T3'));
  const r = liberarDono(dono.amb);
  assert.equal(r.systemMessage, 'Task T3 liberada do teto de rodadas pelo dono (entrega GM-10): recomeça em pendente, rodada 0; 4 reprovações no total.');
  // a Sombra, no 2º teto (sem progresso medido: a abordagem nova)
  const s = cenario();
  s.semear(doisTetos('T3'));
  const h = sombraDecide(s.amb);
  const lib = s.amb.cli(['liberar', 'T3', '--origem', 'sombra', '--hash', h, '--abordagem-nova', 'dividir a task em duas']);
  assert.equal(lib.rc, 0, lib.out + lib.err);
  assert.deepEqual([lib.j.ok, lib.j.estado, lib.j.origem, lib.j.reprovacoes], [true, 'pendente', 'sombra', 4]);
  // no 1º teto a Sombra responde como hoje, sem o campo
  const s1 = cenario();
  s1.semear(ateOTeto('T3'));
  const lib1 = s1.amb.cli(['liberar', 'T3', '--origem', 'sombra', '--hash', sombraDecide(s1.amb)]);
  assert.equal(lib1.rc, 0, lib1.out + lib1.err);
  assert.equal('reprovacoes' in lib1.j, false, doTexto(lib1.j));
  // a órfã de um 2º ciclo: o total está lá (4), a resposta não o diz
  const orfa = cenario();
  const impl = ['task.iniciada', { task: 'T3', papel: 'implementador', dono: DONA }];
  orfa.semear([...doisTetos('T3'), DONO('T3'), impl, RETOMADA('T3'), impl]);
  const o = liberarDono(orfa.amb);
  assert.equal(o.systemMessage, 'Task T3 liberada da órfã pelo dono (entrega GM-10): volta a pendente, rodada mantida. Se ainda há agente desta task vivo, pare-o: o diário não sabe dos agentes e um agente atrasado pode gravar por cima.');
  // e a função que grava não devolve o total da órfã (o resultado é o de hoje)
  const orfa2 = cenario();
  orfa2.semear([...doisTetos('T3'), DONO('T3'), impl, RETOMADA('T3'), impl]);
  const direto = liberarTeto(orfa2.amb.dir, 'T3', 'S-dono');
  assert.equal(direto.ok, true, doTexto(direto));
  assert.deepEqual([direto.orfa, 'reprovacoes' in direto], [true, false]);
});

// ── o brief da Sombra ────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** O hash da pergunta de liberação do 2º teto deste cenário, medido no código de antes da T4 (2.8.4): o total nunca entra no texto da pergunta. */
const HASH_DO_2O_TETO = '35a5cdefcf76d3172d56e54ccb998c4ef2c32767f3e4e1fcdd00cd9c0bcd91a8';
const briefDe = (amb, hash) => readFileSync(join(amb.entregas, 'sombra', `${hash}.md`), 'utf8');
const secao = (brief, titulo) => {
  const i = brief.indexOf(`\n## ${titulo}\n`);
  assert.ok(i >= 0, `seção ${titulo}`);
  const fim = brief.indexOf('\n## ', i + 1);
  return brief.slice(i, fim < 0 ? undefined : fim);
};

test('total-no-brief-da-sombra: a seção Progresso medido traz o total; o hash da pergunta é o mesmo com e sem ele, e a decisão registrada antes segue valendo', () => {
  const on = cenario();
  on.semear(doisTetos('T3'));
  const p = sombra(on.amb, ['perguntar', '--task', 'T3', '--libera-teto']);
  assert.equal(p.rc, 0, p.out);
  const brief = briefDe(on.amb, p.j.hash);
  assert.match(secao(brief, 'Progresso medido'), /4 reprovações no total/, 'o total na seção Progresso medido');
  assert.doesNotMatch(secao(brief, 'Pergunta'), /reprovações no total|\b4\b/, 'fora do texto da pergunta');
  assert.equal(brief.split('reprovações no total').length - 1, 1, 'uma vez só no brief');
  // o hash é o de sempre: o que a 2.8.4 mediria para o mesmo diário, e o que o `liberar` recalcula hoje
  assert.equal(p.j.hash, HASH_DO_2O_TETO);
  const plano = JSON.parse(readFileSync(join(on.amb.entregas, 'plano.json'), 'utf8'));
  assert.equal(hashDaLiberacao(plano, on.amb.eventos(), 'T3', on.amb.dir), HASH_DO_2O_TETO);
  // a decisão registrada com esse hash libera
  const f = join(on.amb.tmpSistema, 'resposta-antes.json');
  writeFileSync(f, JSON.stringify(BOA));
  assert.equal(sombra(on.amb, ['registrar', p.j.hash, f]).rc, 0);
  const lib = on.amb.cli(['liberar', 'T3', '--origem', 'sombra', '--hash', p.j.hash, '--abordagem-nova', 'dividir']);
  assert.equal(lib.rc, 0, lib.out + lib.err);
  // no 1º teto o brief é o de hoje: nada de total
  const um = cenario();
  um.semear(ateOTeto('T3'));
  const p1 = sombra(um.amb, ['perguntar', '--task', 'T3', '--libera-teto']);
  assert.equal(p1.rc, 0, p1.out);
  assert.doesNotMatch(briefDe(um.amb, p1.j.hash), /reprovações no total/);
});
