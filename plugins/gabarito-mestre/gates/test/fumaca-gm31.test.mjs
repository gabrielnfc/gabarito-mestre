/**
 * Fumaça sem LLM da 2.7.2 (GM-31 T13, REQ-FIL-1, REQ-SES-1): a dúvida técnica vai à Sombra e o item fecha; o pouso no limite vem antes da fila e o item volta depois do `/clear`;
 * 3 `sessao abrir` ao mesmo tempo abrem 1 só sessão; a regente troca de conversa e de processo pelo cartão real e fecha a vaga. A caminhada é `fumaca-gm31/caminhada.mjs`
 * (adaptadores reais: `loop.mjs`, `sombra.mjs`, o cartão, os gravadores do mod, e o `claude` FALSO); aqui só se afirma o que ela observou, e o esperado vem da spec, não da saída.
 * LIMITES DECLARADOS: o `/clear` real não roda no CI (S8 REFUTADA; o par `sessao.pouso` ⇒ `sessao.inicio {clear}` é simulado, como no `fumaca-pouso`); o `claude` real e a vaga de outra conta não entram.
 * Entra em `npm test`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { caminhar, TIPOS_NOVOS } from './fumaca-gm31/caminhada.mjs';
import { estadosPorTask, ordenar } from '../dist/loop.js';

const o = await caminhar();

test('fumaca-gm31: dúvida técnica na T3 ⇒ `resolver` com a T1 e a T2 em `junto` ⇒ Sombra pergunta e registra ⇒ o item fecha e a T3 volta ao despacho (REQ-FIL-1)', () => {
  const f = o.fila;
  assert.deepEqual([f.anotou.rc, f.anotou.evento, f.anotou.categoria], [0, 'duvida.aberta', 'tecnica'], 'o `anotar` com a categoria grava a dúvida categorizada');
  assert.equal(f.antes.tipo, 'resolver');
  assert.equal(f.antes.itens.length, 1);
  const [item] = f.antes.itens;
  assert.deepEqual([item.tipo, item.responsavel, item.etapa, item.tasks], ['duvida', 'sombra', 'perguntar', ['T3']]);
  assert.equal(item.comando, `sombra.mjs perguntar --duvida ${item.id}`, 'o comando exato do item');
  assert.deepEqual(f.antes.junto, ['T1:implementador', 'T2:implementador'], 'a fila não congela o resto: T1 e T2 seguem em `junto`, a T3 não');
  assert.deepEqual([f.perguntou.rc, f.perguntou.hash, f.perguntou.comandoDoItem], [0, true, item.comando], 'a Sombra recebe a pergunta do item');
  assert.deepEqual([f.registrou.rc, f.registrou.tipos], [0, ['fila.consultada', 'decisao.sombra']], 'a pergunta fica ligada ao item e a decisão é gravada');
  assert.equal(f.depois.resolver, false, 'a decisão sem `fora_da_regra` fecha o item');
  assert.deepEqual(f.depois.itens, ['T1:implementador', 'T2:implementador', 'T3:implementador'], 'a T3 volta ao despacho');
});

test('fumaca-gm31-pouso-e-volta: contexto no limite com a dúvida aberta ⇒ `pousar` antes da fila ⇒ `/clear` (simulado) ⇒ o mesmo item volta em `resolver` (REQ-FIL-1, REQ-POU-1)', () => {
  const p = o.pouso;
  assert.equal(p.anotouRc, 0);
  assert.ok(p.idDoItem !== null, 'a dúvida virou item');
  assert.equal(p.noLimite.tipo, 'pousar', 'o pouso vem antes da fila');
  assert.equal(p.pousouRc, 0);
  assert.equal(p.pendente.tipo, 'pousar', 'antes do /clear o pouso segue pendente');
  assert.deepEqual(p.tipos, ['sessao.pouso', 'sessao.inicio']);
  assert.equal(p.volta.tipo, 'resolver', 'depois do /clear a fila volta');
  assert.equal(p.volta.itens.length, 1);
  assert.equal(p.volta.itens[0].id, p.idDoItem, 'o MESMO item, não uma pergunta nova');
  assert.deepEqual([p.volta.itens[0].responsavel, p.volta.itens[0].etapa, p.volta.itens[0].tasks], ['sombra', 'perguntar', ['T3']]);
  assert.deepEqual(p.volta.junto, ['T2:implementador'], 'a T1 já está integrada e a T3 segue segurada');
});

test('fumaca-gm31-tres-pedidos: 3 `sessao abrir` do mesmo pedido, ao mesmo tempo ⇒ 1 só `--bg`, 1 só sessão viva e 1 só `vaga.aberta`; os outros 2 são recusados (REQ-SES-1)', () => {
  const t = o.tresPedidos;
  assert.equal(t.registrouRc, 0);
  assert.equal(t.abriram, 1, `rcs ${t.rcs}`);
  assert.deepEqual(t.rcs, [0, 1, 1]);
  assert.equal(t.bgs, 1, 'um só --bg');
  assert.equal(t.sessoesAbertas, 1);
  assert.equal(t.vivas, 1);
  assert.equal(t.eventosAbertas, 1);
  assert.deepEqual(t.recusas, ['vaga_ocupada', 'vaga_ocupada']);
  assert.deepEqual(t.vagas, [['vaga-a', 'viva']]);
});

test('fumaca-gm31-troca-de-regente: `/clear` e depois `--continue` em outro processo, cada um pelo cartão real ⇒ a reserva segue a regente e `sessao fechar` fecha a vaga; sem o cartão da retomada, é recusada (REQ-SES-1)', () => {
  const t = o.troca;
  assert.deepEqual([t.registrouRc, t.abriuRc], [0, 0]);
  assert.equal(t.processoNovo, true, 'a regente voltou em outro processo');
  assert.deepEqual(t.clear, { rc: 0, sessao: 'regente-2', pid: t.antes.pid }, 'o `/clear` troca a conversa e mantém o processo');
  assert.deepEqual([t.semCartao.rc, t.semCartao.erro], [1, 'so_a_regente'], 'conversa e processo novos sem o cartão da retomada: outra regente');
  assert.deepEqual(t.retomada, { rc: 0, sessao: 'regente-2', pid: t.r2 }, 'a retomada põe o processo novo na reserva');
  assert.deepEqual(t.clear2, { rc: 0, sessao: 'regente-3', pid: t.r2 }, 'o `/clear` do processo novo põe a conversa nova');
  assert.deepEqual([t.fechou.rc, t.fechou.ok, t.fechou.apelido], [0, true, 'vaga-a']);
  assert.deepEqual(t.vaga, [['vaga-a', 'livre']]);
  assert.deepEqual(t.eventos, ['vaga.registrada', 'vaga.aberta', 'vaga.fechada']);
});

test('diario-novo-estado-igual: o diário da fumaça, com e sem os tipos novos, dá o mesmo `estadosPorTask` (a volta para a 2.7.1)', () => {
  const f = o.fila;
  assert.equal(f.todosConhecidos, true, 'os tipos novos estão em TIPOS_EVENTO');
  for (const t of ['duvida.aberta', 'fila.consultada']) assert.ok(f.diarioTipos.includes(t), `o diário da fumaça tem ${t}`);
  const r = f.reunido;
  assert.equal(TIPOS_NOVOS.length, 12, 'os 12 tipos que a 2.7.1 não conhece');
  assert.deepEqual(r.tipos, [...TIPOS_NOVOS].sort(), 'o diário reunido tem os 12, cada um ao menos uma vez');
  assert.equal(r.antigos, 51, 'TIPOS_EVENTO tem os 50 da 2.7.1, mais `dono.prompt` (GM-33 T22; caso no teste abaixo), fora os 12 desta lista: tipo novo sem caso derruba este teste');
  assert.ok(r.nEventos[1] - r.nEventos[0] === 12 && r.nEventos[0] > 0, `só os tipos novos diferem: ${r.nEventos}`);
  assert.equal(r.todos2_8_0, true, 'os 7 tipos da 2.8.0 estão em TIPOS_EVENTO e fora da conta dos 50');
  assert.equal(r.todos2_8_1, true, 'os 4 tipos da 2.8.1 estão em TIPOS_EVENTO e fora da conta dos 50');
  assert.equal(r.comOsNovos, r.semOsNovos);
  assert.match(r.semOsNovos, /"T3",\{"estado":"pendente"/);
  assert.match(r.semOsNovos, /"T1",\{"estado":"integrada"/);
});

test('diario-novo-estado-igual-dono-prompt: o diário com e sem a marca `dono.prompt` (hook prompt-dono.sh, GM-33 T22) dá o mesmo `estadosPorTask`', () => {
  const ev = (seq, tipo, dados, sessao = 'loop', agente = 'orquestrador') => ({ seq, ts: `2026-12-24T09:0${seq}:00.000Z`, autor: 't@x', sessao, agente, tipo, dados, hash_anterior: null });
  const base = [ev(1, 'task.iniciada', { task: 'T1', papel: 'implementador' }), ev(2, 'task.concluida', { task: 'T1', sha: 'a'.repeat(40) })];
  const marca = ev(1, 'dono.prompt', { sha256: 'a'.repeat(64), chars: 5 }, 's1', 'dono');
  const estados = (evs) => { const ord = ordenar(evs); assert.equal(ord.ok, true); const r = estadosPorTask(['T1', 'T2'], ord.eventos); return JSON.stringify([...r.estados]); };
  assert.equal(estados([...base, marca]), estados(base));
  assert.match(estados(base), /"T1",\{"estado":"concluida"/);
});
