/**
 * Fumaça sem LLM da 2.7.1 (GM-26 T10, P9): a conversa suja pousa só depois do `decidido`, o `/clear` (simulado) abre a conversa nova, a leitura parcial não pousa,
 * a base fecha no fim do turno e o limite em tokens barra o `iniciar` sem gravar. A caminhada é `fumaca-gm26/caminhada.mjs` (adaptadores reais: `loop.mjs`
 * e os gravadores do mod por `spawnSync`); aqui só se afirma o que ela observou, e o esperado vem da spec (REQ-TOK-1, REQ-POU-1), não da saída.
 * LIMITE DECLARADO: o `/clear` real não roda no CI (S8 REFUTADA); o resto do par `sessao.pouso` ⇒ `sessao.inicio {clear}` é o do `fumaca-pouso`.
 * Entra em `npm test`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { caminhar } from './fumaca-gm26/caminhada.mjs';

const o = caminhar();

test('fumaca-gm26-suja-pede-decidido: 400 mil sem base, com veredito antigo ⇒ `pousar antes: decidido`; o `pousar` sem o registro recusa e não grava (REQ-POU-1)', () => {
  assert.deepEqual(o.suja.acao, { tipo: 'pousar', antes: 'decidido' });
  assert.equal(o.suja.base, null, 'a conversa suja não tem base medida');
  assert.notEqual(o.recusa.rc, 0);
  assert.equal(o.recusa.erro, 'decidido_pendente');
  assert.equal(o.recusa.intacto, true, 'recusa nada grava');
});

test('fumaca-gm26-decidido-e-pouso: `decidido` grava `conversa.decidida` na sessão da conversa; o `pousar` passa e traz o ponteiro do /loop (REQ-POU-1, REQ-TOK-1)', () => {
  assert.equal(o.decidido.rc, 0);
  assert.deepEqual(o.decidido.evento, [{ sessao: 'S1', dados: { texto: 'usar a fila X' } }]);
  assert.deepEqual(o.depoisDecidido, { tipo: 'pousar' }, 'depois do registro, sem `antes`');
  assert.equal(o.pouso.rc, 0, JSON.stringify(o.pouso.j));
  assert.deepEqual(o.pouso.tipos, ['sessao.pouso']);
  const { prompt_loop: p, instantaneo } = o.pouso.j;
  assert.ok(typeof p === 'string' && p.length <= 300, 'o prompt do /loop é um ponteiro de até 300 caracteres');
  assert.match(p, /loop\.mjs proxima/);
  assert.ok(!p.includes(instantaneo), 'o instantâneo não vai no prompt');
  assert.match(instantaneo, /Decidido nesta conversa: usar a fila X/, 'o que a conversa decidiu chega à conversa nova');
  assert.equal(o.pendente.acao.tipo, 'pousar', 'antes do /clear o pouso segue pendente');
});

test('fumaca-gm26-primeiro-turno-medindo: depois do /clear a leitura parcial não pousa nem vira zero; `proxima` despacha e o `iniciar` aceita (REQ-TOK-1)', () => {
  assert.equal(o.parcial.arquivo.aguardando, true, 'o gravador do mod leva a marca "medindo"');
  assert.equal(o.parcial.arquivo.tokens, 40_000);
  assert.equal(o.parcial.acao.tipo, 'despachar', JSON.stringify(o.parcial.acao));
  assert.deepEqual(o.parcial.itens, ['T2', 'T3']);
  assert.equal(o.parcial.sinais.percent, null, 'medindo não é zero');
  assert.equal(o.parcial.sinais.x, 101, 'X nunca é atingido enquanto mede');
  assert.equal(o.abrirT2, 0);
  assert.deepEqual(o.iniciarT2, { rc: 0, erro: undefined });
});

test('fumaca-gm26-base-no-fim-do-turno: `gravarBase` grava a base e reescreve a leitura sem `aguardando` (REQ-POU-1)', () => {
  assert.deepEqual(Object.keys(o.base.arquivo).sort(), ['em', 'janela', 'tokens']);
  assert.equal(o.base.arquivo.tokens, 107_000);
  assert.equal(o.base.arquivo.janela, 200_000);
  assert.equal('aguardando' in o.base.leitura, false);
  assert.equal(o.base.leitura.tokens, 107_000);
  assert.equal(o.concluirT2, 0, 'sem task em voo a fronteira existe');
});

test('fumaca-gm26-limite-em-150-mil: base 107 mil em janela de 200 mil ⇒ 149.999 segue, 150.000 pousa sem `antes`; `iniciar` de implementador recusa sem gravar (REQ-TOK-1, REQ-POU-1)', () => {
  assert.equal(o.abaixo.x, 75, 'limite de 150 mil em 200 mil');
  assert.equal(o.abaixo.acao.tipo, 'despachar', 'abaixo do limite o loop segue');
  assert.deepEqual(o.abaixo.itens, ['T2:revisor', 'T3:implementador']);
  assert.deepEqual(o.noLimite, { tipo: 'pousar' }, 'a base está em arquivo: a conversa não é suja');
  assert.equal(o.abrirT3, 0);
  assert.notEqual(o.iniciarT3.rc, 0);
  assert.equal(o.iniciarT3.erro, 'pouso_pendente', 'no limite a conversa que não limpou mantém o pouso pendente: nada novo começa');
  assert.equal(o.iniciarT3.intacto, true, 'a recusa não gravou nem criou branch');
});

test('diario-novo-estado-igual: o diário da fumaça, com e sem os 3 tipos novos, dá o mesmo `estadosPorTask` (a volta para a 2.7.0)', () => {
  assert.deepEqual(o.diario.tiposNovos, ['conversa.decidida', 'despacho.negado', 'contexto.base_alta'], 'os 3 tipos entraram no diário');
  assert.ok(o.diario.nEventos[1] - o.diario.nEventos[0] === 3, `os 3 tipos são os únicos que diferem: ${o.diario.nEventos}`);
  assert.equal(o.diario.comOsNovos, o.diario.semOsNovos);
  assert.match(o.diario.semOsNovos, /"T1",\{"estado":"integrada"/);
  assert.deepEqual(o.arquivosDeContexto, ['S1.json', 'S2.json', 'base.S2.json']);
});
