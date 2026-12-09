// GM-23 T9 (REQ-PLN-2, S19): `serial_com: ["<ENTREGA>:<task>"]` entre entregas, com 2 diários reais e o `loop.mjs` real em cada entrega.
// Mutações do plano: MPL2-a (ignorar o diário da outra entrega ⇒ serial-com-externo-espera cai), MPL2-b (diário ilegível despacha ⇒ serial-com-diario-ilegivel-espera cai),
// MPL2-c (diário ausente espera ⇒ serial-com-diario-ausente-avisa-e-despacha cai), MPL2-d (integrada/fora ainda espera ⇒ os 2 de "solta" caem).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, appendFileSync, mkdirSync, readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import * as diario from '../dist/diario.js';
import { ambiente, planoDe, g, semEfeito } from './_loop-cli-helpers.mjs';
import { estadoDoPainel } from '../scripts/painel.mjs';

const OUTRA = 'GM-11';
const BRANCH_OUTRA = 'enabler/GM-11-outra';

/** Plano da entrega GM-10: T1 livre e T2 (serial com GM-11:T5). */
const planoSerial = (serial_com = [`${OUTRA}:T5`]) => planoDe([
  { id: 'T1', deps: [], arquivos: ['src/t1.txt'] },
  { id: 'T2', deps: [], arquivos: ['src/t2.txt'], serial_com },
]);

/** Roda o `loop.mjs` real na entrega GM-11 (branch dela no principal) e volta à branch da GM-10: a mesma árvore, dois diários. */
function naOutra(amb, fn) {
  const volta = g(amb.dir, 'rev-parse', '--abbrev-ref', 'HEAD').trim();
  const existe = g(amb.dir, 'branch', '--list', BRANCH_OUTRA).trim() !== '';
  g(amb.dir, 'switch', ...(existe ? [BRANCH_OUTRA] : ['-c', BRANCH_OUTRA]));
  try { return fn(); } finally { g(amb.dir, 'switch', volta); }
}

function outraEntrega(amb, tasks = ['T5', 'T6']) {
  const dir = join(amb.dir, '.harness', 'entregas', OUTRA);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'plano.json'), JSON.stringify(planoDe(tasks.map((id) => ({ id, deps: [], arquivos: [`src/${id.toLowerCase()}.txt`] })), OUTRA)));
  return dir;
}

const iniciaNaOutra = (amb, t) => naOutra(amb, () => {
  for (const a of [['abrir', t], ['iniciar', t, 'implementador']]) { const r = amb.cli(a); assert.equal(r.rc, 0, `${a.join(' ')} ${r.out}`); }
});

/** abrir → iniciar → commit → concluir → revisor → APROVADO → integrar, na entrega GM-11 (o gate exige `(GM-11)` no commit). */
function integraNaOutra(amb, t) {
  naOutra(amb, () => {
    for (const a of [['abrir', t], ['iniciar', t, 'implementador']]) assert.equal(amb.cli(a).rc, 0, a.join(' '));
    amb.commitNaWt(t, `src/${t.toLowerCase()}.txt`, 'x\n', `feat(${OUTRA}): trabalho`);
    for (const a of [['concluir', t], ['iniciar', t, 'revisor'], ['veredito', t, 'APROVADO', '1', '0', '0'], ['integrar', t]]) {
      const r = amb.cli(a);
      assert.equal(r.rc, 0, `${a.join(' ')} ${r.out}`);
    }
  });
}

const itensDe = (r) => (r.j.acao.tipo === 'despachar' ? r.j.acao.itens.map((i) => i.task) : []);
const avisos = (r) => (r.j.aviso ?? []).filter((a) => a.startsWith('serial_com'));

describe('serial_com entre entregas', () => {
  test('serial-com-externo-espera: a task sai de itens com aviso e o abrir recusa contenda_externa', () => {
    const amb = ambiente({ plano: planoSerial() });
    outraEntrega(amb);
    iniciaNaOutra(amb, 'T5');
    const r = amb.cli(['proxima']);
    assert.equal(r.rc, 0, r.out + r.err);
    assert.equal(r.j.acao.tipo, 'despachar');
    assert.deepEqual(itensDe(r), ['T1'], 'só a T1; a T2 espera');
    assert.deepEqual(avisos(r), [`serial_com: ${OUTRA}:T5 em voo`]);
    const antes = semEfeito(amb);
    const a = amb.cli(['abrir', 'T2']);
    assert.equal(a.rc, 1, a.out);
    assert.equal(a.j.erro, 'contenda_externa');
    assert.match(a.j.mensagem, new RegExp(`${OUTRA}:T5`));
    assert.deepEqual(semEfeito(amb), antes, 'abrir recusado não cria worktree, branch nem evento');
  });

  test('serial-com-externo-espera: sem nenhuma task livre, a ação é esperar contenda_externa', () => {
    const amb = ambiente({ plano: planoDe([{ id: 'T2', deps: [], arquivos: ['src/t2.txt'], serial_com: [`${OUTRA}:T5`] }]) });
    outraEntrega(amb);
    iniciaNaOutra(amb, 'T5');
    const r = amb.cli(['proxima']);
    assert.equal(r.j.acao.tipo, 'esperar');
    assert.equal(r.j.acao.motivo, 'contenda_externa');
    assert.deepEqual(avisos(r), [`serial_com: ${OUTRA}:T5 em voo`]);
  });

  test('serial-com-externo-integrado-solta: task.integrada na outra entrega libera', () => {
    const amb = ambiente({ plano: planoSerial() });
    outraEntrega(amb);
    integraNaOutra(amb, 'T5');
    const r = amb.cli(['proxima']);
    assert.deepEqual(itensDe(r).sort(), ['T1', 'T2']);
    assert.deepEqual(avisos(r), []);
    assert.equal(amb.cli(['abrir', 'T2']).rc, 0);
  });

  test('serial-com-externo-integrado-solta: task.fora na outra entrega libera', () => {
    const amb = ambiente({ plano: planoSerial() });
    const dirOutra = outraEntrega(amb);
    iniciaNaOutra(amb, 'T5');
    naOutra(amb, () => { amb.commitNaWt('T5', 'src/t5.txt', 'x\n', `feat(${OUTRA}): trabalho`); assert.equal(amb.cli(['concluir', 'T5']).rc, 0); });
    assert.equal(amb.cli(['proxima']).j.acao.itens.length, 1, 'concluída sem integrar ainda segura a T2');
    // `cortar` exige a Sombra ligada em origin; o teste grava o `task.fora` direto no diário real da GM-11 (a forma que o `append` valida).
    const w = diario.append(dirOutra, 'sessao-x', { ts: '2099-01-01T00:00:00.000Z', autor: 't@t', sessao: 'sessao-x', agente: 'orquestrador', tipo: 'task.fora', dados: { task: 'T5', como: 'cortada', motivo: 'fora do corte', origem: 'sombra', fonte: 'spec:1' } });
    assert.ok(w.ok, JSON.stringify(w));
    const r = amb.cli(['proxima']);
    assert.deepEqual(itensDe(r).sort(), ['T1', 'T2']);
    assert.deepEqual(avisos(r), []);
    assert.equal(amb.cli(['abrir', 'T2']).rc, 0);
  });

  test('serial-com-so-segura-o-inicio: task já em andamento (revisor) não é tirada quando a outra entrega começa depois', () => {
    const amb = ambiente({ plano: planoDe([{ id: 'T2', deps: [], arquivos: ['src/t2.txt'], serial_com: [`${OUTRA}:T5`] }]) });
    outraEntrega(amb);
    amb.cli(['abrir', 'T2']);
    amb.cli(['iniciar', 'T2', 'implementador']);
    amb.commitNaWt('T2', 'src/t2.txt');
    assert.equal(amb.cli(['concluir', 'T2']).rc, 0);
    iniciaNaOutra(amb, 'T5');
    const r = amb.cli(['proxima']);
    assert.equal(r.j.acao.tipo, 'despachar');
    assert.deepEqual(r.j.acao.itens.map((i) => `${i.task}:${i.papel}`), ['T2:revisor']);
    assert.deepEqual(avisos(r), []);
  });

  test('serial-com-retomada-solta: reaberta (retomada) de implementando volta a pendente e solta; em concluida segue em voo', () => {
    const amb = ambiente({ plano: planoSerial() });
    outraEntrega(amb);
    iniciaNaOutra(amb, 'T5');
    naOutra(amb, () => { const r = amb.cli(['reabrir', 'T5']); assert.equal(r.rc, 0, r.out + r.err); });
    const r = amb.cli(['proxima']);
    assert.deepEqual(itensDe(r).sort(), ['T1', 'T2'], 'task pendente de novo não segura a outra entrega');
    assert.deepEqual(avisos(r), []);
  });

  test('serial-com-nao-iniciada-solta: diário da outra existe, mas a task citada nunca começou', () => {
    const amb = ambiente({ plano: planoSerial() });
    outraEntrega(amb);
    iniciaNaOutra(amb, 'T6'); // outra task em voo não segura a T2
    const r = amb.cli(['proxima']);
    assert.deepEqual(itensDe(r).sort(), ['T1', 'T2']);
    assert.deepEqual(avisos(r), []);
    assert.equal(amb.cli(['abrir', 'T2']).rc, 0);
  });

  test('serial-com-diario-ausente-avisa-e-despacha (S19): entrega sem diário não segura, e o aviso pede para conferir o id', () => {
    const amb = ambiente({ plano: planoSerial() });
    assert.equal(existsSync(join(amb.dir, '.harness', 'entregas', OUTRA)), false);
    const r = amb.cli(['proxima']);
    assert.deepEqual(itensDe(r).sort(), ['T1', 'T2']);
    assert.deepEqual(avisos(r), [`serial_com: entrega ${OUTRA} sem diário; confira o id`]);
    assert.equal(amb.cli(['abrir', 'T2']).rc, 0);
  });

  test('serial-com-diario-ausente-avisa-e-despacha: pasta da entrega sem nenhum events.* também é ausente', () => {
    const amb = ambiente({ plano: planoSerial() });
    outraEntrega(amb); // só o plano.json
    const r = amb.cli(['proxima']);
    assert.deepEqual(itensDe(r).sort(), ['T1', 'T2']);
    assert.deepEqual(avisos(r), [`serial_com: entrega ${OUTRA} sem diário; confira o id`]);
  });

  test('serial-com-diario-ilegivel-espera: falha fechada com aviso; o abrir recusa', () => {
    const amb = ambiente({ plano: planoSerial() });
    const dir = outraEntrega(amb);
    iniciaNaOutra(amb, 'T6');
    const arq = readdirSync(dir).find((n) => n.startsWith('events.'));
    appendFileSync(join(dir, arq), 'isto não é json\n');
    const r = amb.cli(['proxima']);
    assert.equal(r.rc, 0, r.out + r.err);
    assert.deepEqual(itensDe(r), ['T1']);
    assert.equal(avisos(r).length, 1);
    assert.match(avisos(r)[0], new RegExp(`^serial_com: diário de ${OUTRA} ilegível`));
    const a = amb.cli(['abrir', 'T2']);
    assert.equal(a.rc, 1, a.out);
    assert.equal(a.j.erro, 'contenda_externa');
    assert.match(a.j.mensagem, /ilegível/);
    assert.equal(readFileSync(join(dir, arq), 'utf8').endsWith('isto não é json\n'), true, 'o diário alheio não é tocado');
  });

  test('serial-com-forma-invalida: plano_invalido no abrir e no proxima, sem efeito', () => {
    for (const serial_com of [['GM-11'], ['gm-11:T5'], ['GM-11:T5/x'], [], 'GM-11:T5', ['GM-10:T1']]) {
      const amb = ambiente({ plano: planoSerial(serial_com) });
      const antes = semEfeito(amb);
      for (const a of [['abrir', 'T2'], ['proxima']]) {
        const r = amb.cli(a);
        assert.equal(r.rc, 1, `${a[0]} ${JSON.stringify(serial_com)} ${r.out}`);
        assert.equal(r.j.erro, 'plano_invalido');
        assert.match(r.j.mensagem, /serial_com/);
      }
      assert.deepEqual(semEfeito(amb), antes);
    }
  });

  test('serial-com-lista-com-duas-entregas: espera se QUALQUER uma está em voo', () => {
    const amb = ambiente({ plano: planoSerial([`${OUTRA}:T5`, 'GM-12:T1']) });
    outraEntrega(amb);
    iniciaNaOutra(amb, 'T5');
    const r = amb.cli(['proxima']);
    assert.deepEqual(itensDe(r), ['T1']);
    assert.deepEqual(avisos(r).sort(), [`serial_com: ${OUTRA}:T5 em voo`, 'serial_com: entrega GM-12 sem diário; confira o id'].sort());
  });
  test('serial-com-diario-fora-de-ordem-espera: cadeia de hash íntegra mas seq repetido na sessão ⇒ ilegível, a task não despacha (MINOR-2)', () => {
    const amb = ambiente({ plano: planoSerial() });
    const dir = outraEntrega(amb);
    const ev = (seq) => JSON.stringify({ ts: '2026-12-09T10:00:00.000Z', autor: 'a@b', sessao: 's1', agente: 'orquestrador', tipo: 'task.iniciada', dados: { task: 'T5' }, seq });
    const a = JSON.stringify({ ...JSON.parse(ev(2)), hash_anterior: null });
    writeFileSync(join(dir, 'events.s1.jsonl'), `${a}\n${JSON.stringify({ ...JSON.parse(ev(1)), hash_anterior: createHash('sha256').update(a).digest('hex') })}\n`);
    const r = amb.cli(['proxima']);
    assert.equal(r.rc, 0, r.out + r.err);
    assert.deepEqual(itensDe(r), ['T1']);
    assert.match(avisos(r)[0], /ilegível \(diário fora de ordem\)/);
  });
});

// GM-23 T9 (emenda 10, r2 MAJOR-2): o painel REAL (`estadoDoPainel` de painel.mjs) com 2 diários aplica a mesma contenda do `proxima`.
// Mutação: passar `{}` no lugar de `leiturasOutras(raiz, plano)` em painel.mjs ⇒ o primeiro `assert` cai.
describe('serial_com no painel real', () => {
  const planoT2 = () => planoDe([{ id: 'T2', deps: [], arquivos: ['src/t2.txt'], serial_com: [`${OUTRA}:T5`] }]);
  const querLigar = (amb) => /ligar o loop/.test(JSON.stringify(estadoDoPainel(amb.dir, { agoraMs: Date.now() })));

  test('painel-serial-com-externo: T5 em voo na outra entrega ⇒ a T2 não é a próxima do painel', () => {
    const amb = ambiente({ plano: planoT2() });
    outraEntrega(amb);
    iniciaNaOutra(amb, 'T5');
    assert.equal(amb.cli(['proxima']).j.acao.motivo, 'contenda_externa');
    assert.equal(querLigar(amb), false, 'T2 segurada: o painel não manda ligar o loop');
  });

  test('painel-serial-com-solta: T5 integrada ⇒ a T2 volta a ser a próxima do painel', () => {
    const amb = ambiente({ plano: planoT2() });
    outraEntrega(amb);
    integraNaOutra(amb, 'T5');
    assert.equal(querLigar(amb), true, 'integrada: o painel volta a mandar ligar o loop');
  });

  test('painel-serial-com-livre-depois: [T2 segurada, T1 livre] ⇒ o painel manda ligar o loop (a T1 é despachável) e não cita a T2', () => {
    const amb = ambiente({ plano: planoDe([{ id: 'T2', deps: [], arquivos: ['src/t2.txt'], serial_com: [`${OUTRA}:T5`] }, { id: 'T1', deps: [], arquivos: ['src/t1.txt'] }]) });
    outraEntrega(amb);
    iniciaNaOutra(amb, 'T5');
    assert.deepEqual(itensDe(amb.cli(['proxima'])), ['T1']);
    assert.equal(querLigar(amb), true, 'T1 livre: o painel manda ligar o loop');
  });
});
