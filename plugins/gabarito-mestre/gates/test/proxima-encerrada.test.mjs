/**
 * GM-28 T4 (REQ-DNO-4, #150): entrega com `entrega.encerrada` vigente não pede nada ao `loop.mjs proxima`.
 * Antes, `proxima` seguia devolvendo `concluir` ou `despachar` (o Stop e o relógio já calavam: `stop-loop.mjs`, `relogio.mjs`); o dono digitava comando à toa.
 * Agora: `esperar` com o motivo `entrega_encerrada` e um aviso com o PR, a via e o comando de reabrir. Reaberta pelo dono, volta ao normal.
 * Cada caso sobe um repositório git descartável e roda o CLI real (`loop.mjs proxima`).
 *
 * MUTAÇÕES (gm28-t4.json): T4a a encerrada segue devolvendo concluir · T4b a reaberta segue em espera.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ambiente, ambReq, comOrigin, grava, relogioDe, planoDe, IMPL_E, APROVA_E, INTEGRA_E, PROPOSTA } from './_loop-cli-helpers.mjs';

const HOOK_DO_DONO = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'comando-dono.mjs');

const REABRIR = '/gabarito-mestre:reabrir-entrega GM-10';
const T = (id) => ({ id, deps: [], arquivos: [`src/${id}.txt`] });
/** T1 integrada; a T2, quando o plano a traz, fica aberta. Com só a T1 no plano, tudo está integrado (o `proxima` de antes devolvia `concluir`). */
const integrada = () => [...IMPL_E('T1'), ['task.iniciada', { task: 'T1', papel: 'revisor' }], APROVA_E('T1'), INTEGRA_E('T1')];
const ENC = (pr = 12, via = 'dono') => ['entrega.encerrada', { entrega: 'GM-10', pr, via, mergeado_em: '2026-01-10T00:00:00Z' }];
const REABERTA = ['entrega.reaberta', { entrega: 'GM-10', em: '2026-01-20T00:00:00Z' }];
const aviso = (via, pr = 12) => `a entrega GM-10 já está encerrada (PR #${pr}, via ${via}): não há o que concluir, despachar nem integrar; para voltar a trabalhar nela, o dono digita ${REABRIR}`;

function proxima(tasks, eventos) {
  const amb = ambiente({ plano: planoDe(tasks.map(T)) });
  amb.semear([...integrada(), ...eventos]);
  const r = amb.cli(['proxima', '--vivos', '0']);
  assert.equal(r.rc, 0, r.out + r.err);
  return { amb, j: r.j, out: r.out };
}

test('encerrada-tudo-integrado-espera: com entrega.encerrada vigente e tudo integrado, esperar entrega_encerrada, nunca concluir', () => {
  const { j } = proxima(['T1'], [ENC()]);
  assert.deepEqual(j.acao, { tipo: 'esperar', motivo: 'entrega_encerrada' });
  assert.deepEqual(j.aviso, [aviso('dono')]);
  assert.deepEqual(j.lote, []);
  assert.equal(j.proxima, `a entrega GM-10 está encerrada: não há o que fazer; para voltar a trabalhar nela, o dono digita ${REABRIR}`, 'o recibo diz o próximo passo da entrega encerrada, não "faça o que a acao pede"');
});

test('encerrada-guarda-os-avisos-da-config: o aviso da config de origin inválida vem antes do da entrega encerrada, nada se perde', () => {
  const amb = ambiente({ plano: planoDe([T('T1')]) });
  comOrigin(amb, '{ isto não é json');
  amb.semear([...integrada(), ENC()]);
  const r = amb.cli(['proxima', '--vivos', '0']);
  assert.equal(r.rc, 0, r.out + r.err);
  assert.deepEqual(r.j.acao, { tipo: 'esperar', motivo: 'entrega_encerrada' });
  assert.equal(r.j.aviso.length, 2, JSON.stringify(r.j.aviso));
  assert.match(r.j.aviso[0], /^config de origin inválida: /);
  assert.equal(r.j.aviso[1], aviso('dono'));
});

test('encerrada-com-pendente-nunca-despacha: task T2 aberta, mas a entrega está encerrada ⇒ esperar, sem itens', () => {
  const { j } = proxima(['T1', 'T2'], [ENC()]);
  assert.deepEqual(j.acao, { tipo: 'esperar', motivo: 'entrega_encerrada' });
  assert.equal(j.acao.itens, undefined);
  assert.deepEqual(j.aviso, [aviso('dono')]);
});

test('encerrada-mantem-o-lote-do-dono: o lote (o que só o dono destrava) é o mesmo da entrega sem o encerramento, como o painel o mostra', () => {
  const amb = ambReq();
  const rel = relogioDe();
  grava(amb, rel, [['emendas', 'emenda.proposta', PROPOSTA({ req: 'REQ-B-1' })]]);
  const sem = amb.cli(['proxima', '--vivos', '0']).j;
  assert.deepEqual(sem.lote.map((i) => i.motivo), ['decidir a emenda 1'], 'a fixture tem item do dono (emenda aberta)');
  grava(amb, rel, [['entrega.encerrada', { entrega: 'GM-10', pr: 12, via: 'dono', mergeado_em: '2026-01-10T00:00:00Z' }]]);
  const com = amb.cli(['proxima', '--vivos', '0']).j;
  assert.deepEqual(com.acao, { tipo: 'esperar', motivo: 'entrega_encerrada' });
  assert.deepEqual(com.lote, sem.lote);
});

test('aviso-segue-ate-o-fim: o comando que o aviso manda digitar, pelo hook real do dono, reabre a entrega e o proxima volta a despachar', () => {
  const { amb, j } = proxima(['T1', 'T2'], [ENC()]);
  const m = /digita \/gabarito-mestre:(\S+) (\S+)$/.exec(j.aviso[0]);
  assert.ok(m !== null, j.aviso[0]);
  const entrada = { session_id: 'S-dono', cwd: amb.dir, hook_event_name: 'UserPromptExpansion', command_name: `gabarito-mestre:${m[1]}`, command_args: m[2], command_source: 'plugin' };
  const h = spawnSync(process.execPath, [HOOK_DO_DONO], { input: JSON.stringify(entrada), encoding: 'utf8', env: amb.env });
  assert.equal(h.status, 0, h.stderr);
  assert.notEqual(JSON.parse(h.stdout).decision, 'block', h.stdout);
  const depois = amb.cli(['proxima', '--vivos', '0']);
  assert.equal(depois.j.acao.tipo, 'despachar', depois.out);
  assert.deepEqual(depois.j.acao.itens.map((i) => i.task), ['T2']);
});

test('reaberta-pelo-dono-volta-a-despachar: entrega.reaberta depois do encerramento ⇒ despachar a T2, sem o aviso de encerrada', () => {
  const { j } = proxima(['T1', 'T2'], [ENC(), REABERTA]);
  assert.equal(j.acao.tipo, 'despachar');
  assert.deepEqual(j.acao.itens.map((i) => i.task), ['T2']);
  assert.equal(j.aviso, undefined);
});

test('reaberta-tudo-integrado-volta-a-concluir: reaberta com tudo integrado ⇒ concluir (a espera some junto com o encerramento)', () => {
  const { j } = proxima(['T1'], [ENC(), REABERTA]);
  assert.deepEqual(j.acao, { tipo: 'concluir' });
});

test('reaberta-nao-vale-o-mesmo-pr-pela-via-head: encerramento via head do MESMO PR depois da reabertura não encerra (a regra do diário): segue despachando', () => {
  const { j } = proxima(['T1', 'T2'], [ENC(12, 'head'), REABERTA, ENC(12, 'head')]);
  assert.equal(j.acao.tipo, 'despachar', 'só entrega.encerrada vigente espera; o evento sozinho não basta');
});

test('reaberta-e-encerrada-de-novo-espera: PR novo depois da reabertura encerra de novo ⇒ esperar com o PR novo', () => {
  const nova = ['entrega.encerrada', { entrega: 'GM-10', pr: 13, via: 'head', mergeado_em: '2026-01-25T00:00:00Z' }];
  const { j } = proxima(['T1', 'T2'], [ENC(12, 'head'), REABERTA, nova]);
  assert.deepEqual(j.acao, { tipo: 'esperar', motivo: 'entrega_encerrada' });
  assert.deepEqual(j.aviso, [aviso('head', 13)]);
});

for (const via of ['dono', 'head', 'titulo']) {
  test(`aviso-diz-a-via-${via}: o aviso traz o PR, a via do diário (${via}) e o comando de reabrir`, () => {
    const { j } = proxima(['T1', 'T2'], [ENC(31, via)]);
    assert.deepEqual(j.aviso, [aviso(via, 31)]);
  });
}

test('espera-pelo-id-da-entrega-pedida: --entrega GM-10 de uma branch de outra entrega lê o diário da GM-10 (a encerrada), não o da branch', () => {
  const amb = ambiente({ branch: 'enabler/GM-11-outra', plano: planoDe([T('T1'), T('T2')]) });
  amb.semear([...integrada(), ENC()]);
  const r = amb.cli(['proxima', '--vivos', '0', '--entrega', 'GM-10']);
  assert.equal(r.rc, 0, r.out + r.err);
  assert.deepEqual(r.j.acao, { tipo: 'esperar', motivo: 'entrega_encerrada' });
  assert.deepEqual(r.j.aviso, [aviso('dono')], 'o aviso leva a entrega pedida, não a da branch');
});

// Golden: a saída da entrega que NÃO está encerrada é a de antes da T4, byte a byte (capturada com o `loop.mjs` da base 57febf3c).
const GOLDEN_CONCLUIR = '{"ok":true,"acao":{"tipo":"concluir"},"lote":[],"sinais":{"slots":2,"percent":null,"x":50,"pausado":false,"vivos":0,"tokens":null,"tetoTokens":null,"podePousar":true},"slots_origem":"sem calibração: capacidade.json sem suite e data de calibração","resultado":"ok","sha":null,"bloqueia":[],"proxima":"ação concluir: faça o que a acao pede","relatorio":null}';
const GOLDEN_DESPACHAR = '{"ok":true,"acao":{"tipo":"despachar","itens":[{"task":"T2","papel":"implementador","descricao":"T2 implementador","modelo":{"modelo":"sonnet","esforco":"high"},"decisoes":[],"emendas":[],"aprendizados":[]}]},"lote":[],"sinais":{"slots":2,"percent":null,"x":50,"pausado":false,"vivos":0,"tokens":null,"tetoTokens":null,"podePousar":true},"slots_origem":"sem calibração: capacidade.json sem suite e data de calibração","resultado":"ok","sha":null,"bloqueia":[],"proxima":"despachar T2 implementador","relatorio":null}';

test('nao-encerrada-saida-igual-em-bytes: sem entrega.encerrada o proxima responde o mesmo texto de antes (concluir e despachar)', () => {
  assert.equal(proxima(['T1'], []).out.trim(), GOLDEN_CONCLUIR);
  assert.equal(proxima(['T1', 'T2'], []).out.trim(), GOLDEN_DESPACHAR);
});

test('encerrada-de-outra-entrega-nao-vale: entrega.encerrada com dados.entrega de outra entrega não encerra esta', () => {
  const outra = ['entrega.encerrada', { entrega: 'GM-99', pr: 5, via: 'dono', mergeado_em: '2026-01-10T00:00:00Z' }];
  const { j } = proxima(['T1', 'T2'], [outra]);
  assert.equal(j.acao.tipo, 'despachar');
});
