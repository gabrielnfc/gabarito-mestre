// GM-32 T17 (REQ-ESP-1): `loop.mjs esperar` (declarar e encerrar), a conta da renovação por motivo e o Stop com espera declarada.
// Tudo pelos scripts reais (`loop.mjs`, `sombra.mjs` e `stop-loop.mjs`, processos filhos) sobre o mesmo diário; os casos de relógio e de releitura usam o corpo do módulo com
// `deps` injetadas (relógio e `gravar` falsos), nunca `Date.now()` contra fixture datada: o tempo dos casos de processo é sempre relativo ao instante do teste.
// MUTAÇÕES PRESCRITAS: `test/mutacoes/gm32-t17.json` (T17a a T17h, mais as das decisões do brief, X4 e M2 do backlog).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { Falha } from '../scripts/loop.mjs';
import * as espera from '../scripts/loop-espera.mjs';
import { esperasVigentes } from '../dist/loop.js';
import { CAPACIDADE_PADRAO, CONFIG_PADRAO, ambiente, bytesDoDiario, escreve, planoDe } from './_loop-cli-helpers.mjs';

const STOP = join(new URL('..', import.meta.url).pathname, 'scripts', 'stop-loop.mjs');
const SOMBRA = join(new URL('..', import.meta.url).pathname, 'scripts', 'sombra.mjs');
const H = 3600_000;
const UM = planoDe([{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }]);
const DOIS = planoDe([{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }, { id: 'T2', deps: [], arquivos: ['src/t2.txt'] }]);
const COM_SPEC = { entrega: 'GM-10', spec: 'docs/spec.md', tasks: [{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }, { id: 'T2', deps: [], arquivos: ['src/t2.txt'] }] };
const SLOTS_4 = { config: { ...CONFIG_PADRAO, loop: { slots: 4 } }, capacidade: { ...CAPACIDADE_PADRAO, slots_max: 4 } };
const FALHA = (comando, task, motivo = 'falhou') => ['operacao.falhou', { comando, motivo, ...(task === undefined ? {} : { task }) }];

const em = (ms) => new Date(Date.now() + ms).toISOString();
const ok = (amb, args, extra) => {
  const r = amb.cli(args, extra === undefined ? undefined : { extra });
  assert.equal(r.rc, 0, `${args.join(' ')}: ${r.out}${r.err}`);
  return r;
};
const emVoo = (amb, ...tasks) => { for (const t of tasks) { ok(amb, ['abrir', t]); ok(amb, ['iniciar', t, 'implementador']); } };
const declarar = (amb, motivo, { ref = 'recurso-x', ate = em(H), task, decisao } = {}) => amb.cli(['esperar', '--motivo', motivo, '--ref', ref, '--ate', ate, ...(task === undefined ? [] : ['--task', task]), ...(decisao === undefined ? [] : ['--decisao', decisao])]);
const encerrar = (amb, motivo, task) => amb.cli(['esperar', '--encerrar', motivo, ...(task === undefined ? [] : ['--task', task])]);
const declaradas = (amb) => amb.eventos().filter((e) => e.tipo === 'espera.declarada').map((e) => e.dados);
const vigentes = (amb) => esperasVigentes(amb.eventos(), new Date().toISOString());
const proxima = (amb) => ok(amb, ['proxima', '--sessao', 'S1', '--vivos', '0']).j;

/** O Stop REAL desta conversa (`S1`), sobre o diário de agora. */
const stopDe = (amb, sessao = 'S1') => {
  const r = spawnSync(process.execPath, [STOP], { cwd: amb.dir, input: JSON.stringify({ session_id: sessao, cwd: amb.dir, background_tasks: [] }), encoding: 'utf8', env: { ...amb.env, CLAUDE_PROJECT_DIR: amb.dir } });
  let j = null;
  try { j = r.stdout.trim() === '' ? null : JSON.parse(r.stdout); } catch { /* fica null */ }
  assert.equal(r.status, 0, r.stderr);
  return { j, out: r.stdout };
};
// calado = nem `block` nem a cobrança da ação (o aviso de 1 vez por sessão, "ligar o loop automático", é de outra regra e não conta)
const calado = (s, porque) => { assert.equal(s.j?.decision, undefined, `${porque}: o Stop devia calar, disse ${s.out}`); assert.doesNotMatch(s.out, /perguntar|fila do orquestrador|integre|despache|reabra|assuma|siga nela/, porque); };
const bloqueia = (s, re) => { assert.equal(s.j?.decision, 'block', `esperava block: ${s.out}`); assert.match(s.j.reason, re); };
const paradas = (amb) => amb.tipos().filter((t) => t === 'loop.parar').length;

/** A pergunta à Sombra que a recusa monta, executada de verdade; devolve o hash que o `sombra.mjs` calcula. */
const perguntarComoMandou = (amb, recusa) => {
  const r = spawnSync('sh', ['-c', recusa.j.comando], { cwd: amb.dir, encoding: 'utf8', env: amb.env });
  assert.equal(r.status, 0, `${recusa.j.comando}: ${r.stdout}${r.stderr}`);
  return JSON.parse(r.stdout.trim());
};
let nResposta = 0;
const registrar = (amb, hash, extra = {}) => {
  const arq = join(amb.tmpSistema, `resposta-${nResposta++}.json`);
  writeFileSync(arq, JSON.stringify({ resposta: 'pode renovar uma vez', texto: 'texto inteiro da resposta da Sombra', pergunta_enviesada: false, fontes: ['docs/spec.md:3'], ...extra }));
  const r = spawnSync(process.execPath, [SOMBRA, 'registrar', hash, arq, '--entrega', 'GM-10'], { cwd: amb.dir, encoding: 'utf8', env: amb.env });
  assert.equal(r.status, 0, `registrar: ${r.stdout}${r.stderr}`);
};
const ambComSpec = (opcoes = {}) => {
  const amb = ambiente({ plano: COM_SPEC, ...SLOTS_4, ...opcoes });
  mkdirSync(join(amb.dir, 'docs'), { recursive: true });
  writeFileSync(join(amb.dir, 'docs', 'spec.md'), '# Spec\n\n**REQ-ESP-1** Espera declarada: o mesmo motivo renova no máximo 2 vezes; depois vai à Sombra.\n');
  return amb;
};
/** Três declarações do motivo, pelo CLI, e a 4ª recusada com o comando da Sombra. */
const ate3 = (amb, motivo = 'coordenacao') => { for (const ref of ['a', 'b', 'c']) assert.equal(declarar(amb, motivo, { ref }).rc, 0); return declarar(amb, motivo, { ref: 'd' }); };

describe('declarar e encerrar pelo CLI', () => {
  test('duas-esperas-pelo-cli: duas chaves (motivo e task) valem juntas, cada uma sai pela própria chave e as outras ficam', () => {
    const amb = ambiente({ plano: DOIS, ...SLOTS_4 });
    emVoo(amb, 'T1', 'T2');
    const a = declarar(amb, 'suite_longa', { ref: 'ci-1', task: 'T1' });
    assert.equal(a.rc, 0, a.out);
    assert.equal(declarar(amb, 'suite_longa', { ref: 'ci-2', task: 'T2' }).rc, 0);
    assert.equal(declarar(amb, 'recurso', { ref: 'banco' }).rc, 0);
    assert.deepEqual(vigentes(amb).map((e) => `${e.motivo}:${e.task ?? '-'}`).sort(), ['recurso:-', 'suite_longa:T1', 'suite_longa:T2']);
    assert.deepEqual([a.j.entrega, a.j.task, a.j.motivo, a.j.renovacao], ['GM-10', 'T1', 'suite_longa', 0], 'a saída diz o que gravou');
    assert.equal(encerrar(amb, 'suite_longa', 'T1').rc, 0);
    assert.deepEqual(vigentes(amb).map((e) => `${e.motivo}:${e.task ?? '-'}`).sort(), ['recurso:-', 'suite_longa:T2'], 'encerrar uma chave não mexe nas outras');
    assert.equal(encerrar(amb, 'recurso').rc, 0);
    assert.deepEqual(vigentes(amb).map((e) => `${e.motivo}:${e.task ?? '-'}`), ['suite_longa:T2']);
    // o evento carrega só o que a forma manda
    const enc = amb.eventos().filter((e) => e.tipo === 'espera.encerrada').map((e) => e.dados);
    assert.deepEqual(enc, [{ motivo: 'suite_longa', task: 'T1' }, { motivo: 'recurso' }]);
  });

  test('espera-acima-de-4h-recusa: prazo acima de 4 h e prazo que já passou recusam sem gravar; 3 h 59 min grava; a forma recusada não deixa rastro', () => {
    const amb = ambiente({ plano: UM });
    const antes = bytesDoDiario(amb);
    for (const [ate, erro] of [[em(4 * H + 60_000), 'prazo_acima_de_4h'], [em(24 * H), 'prazo_acima_de_4h'], [em(-60_000), 'prazo_no_passado'], [em(-5 * H), 'prazo_no_passado']]) {
      const r = declarar(amb, 'recurso', { ate });
      assert.deepEqual([r.rc, r.j.erro], [1, erro], `${ate}: ${r.out}`);
      assert.match(r.j.mensagem, /nada foi gravado/);
    }
    assert.deepEqual(bytesDoDiario(amb), antes, 'nenhuma recusa gravou');
    const bom = declarar(amb, 'recurso', { ate: em(4 * H - 120_000) });
    assert.equal(bom.rc, 0, bom.out);
    assert.equal(declaradas(amb).length, 1);
  });

  test('prazo-no-passado-recusa: instante que já passou (ISO) e hora que acabou de passar (HH:MM, vira amanhã e estoura as 4 h) recusam', () => {
    const amb = ambiente({ plano: UM });
    const antes = bytesDoDiario(amb);
    const r1 = declarar(amb, 'recurso', { ate: em(-1000) });
    assert.equal(r1.j.erro, 'prazo_no_passado');
    const d = new Date(Date.now() - 2 * 60_000);
    const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    const r2 = declarar(amb, 'recurso', { ate: hhmm });
    assert.equal(r2.j.erro, 'prazo_acima_de_4h', `${hhmm}: ${r2.out}`);
    assert.deepEqual(bytesDoDiario(amb), antes);
  });

  test('ate-hora-pelo-cli: HH:MM de daqui a pouco grava o instante local de hoje (a mesma hora que o teste calcula)', () => {
    const amb = ambiente({ plano: UM });
    const d = new Date(Date.now() + 90 * 60_000);
    const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    const r = declarar(amb, 'recurso', { ate: hhmm });
    assert.equal(r.rc, 0, r.out);
    const gravado = new Date(declaradas(amb)[0].ate);
    assert.deepEqual([gravado.getHours(), gravado.getMinutes(), gravado.getSeconds()], [d.getHours(), d.getMinutes(), 0]);
    assert.ok(gravado.getTime() > Date.now() && gravado.getTime() - Date.now() <= 4 * H);
  });

  test('task-so-em-voo: --task de task pendente, integrada, concluída, fora do plano ou sem evento recusa; de task em voo (implementando, em revisão) grava', () => {
    const amb = ambiente({ plano: DOIS, ...SLOTS_4 });
    const antes = bytesDoDiario(amb);
    for (const t of ['T1', 'T9']) {
      const r = declarar(amb, 'recurso', { task: t });
      assert.equal(r.rc, 1, r.out);
      assert.equal(r.j.erro, t === 'T9' ? 'task_fora_do_plano' : 'task_fora_de_voo', r.out);
    }
    assert.deepEqual(bytesDoDiario(amb), antes);
    emVoo(amb, 'T1');
    assert.equal(declarar(amb, 'recurso', { task: 'T1' }).rc, 0);
    amb.commitNaWt('T1', 'src/t1.txt');
    ok(amb, ['concluir', 'T1']);
    const concluida = declarar(amb, 'dependencia', { task: 'T1' });
    assert.deepEqual([concluida.rc, concluida.j.erro], [1, 'task_fora_de_voo'], 'concluída aguarda o revisor: não está em voo');
    ok(amb, ['iniciar', 'T1', 'revisor']);
    assert.equal(declarar(amb, 'dependencia', { task: 'T1' }).rc, 0, 'em revisão é em voo');
    ok(amb, ['veredito', 'T1', 'APROVADO', '1', '0', '0']);
    const aprovada = declarar(amb, 'coordenacao', { task: 'T1' });
    assert.equal(aprovada.j.erro, 'task_fora_de_voo');
    const t2 = declarar(amb, 'coordenacao', { task: 'T2' });
    assert.equal(t2.j.erro, 'task_fora_de_voo', 'T2 nunca começou');
  });

  test('argumentos-da-espera: forma errada é uso (rc 2) ou argumento inválido, e nada é gravado', () => {
    const amb = ambiente({ plano: UM });
    const antes = bytesDoDiario(amb);
    const ate = em(H);
    const casos = [
      [['esperar'], 'uso'],
      [['esperar', '--motivo', 'recurso', '--ref', 'x'], 'uso'],
      [['esperar', '--motivo', 'recurso', '--ate', ate], 'uso'],
      [['esperar', '--ref', 'x', '--ate', ate], 'uso'],
      [['esperar', 'sobra', '--motivo', 'recurso', '--ref', 'x', '--ate', ate], 'uso'],
      [['esperar', '--encerrar', 'recurso', '--motivo', 'recurso'], 'uso'],
      [['esperar', '--encerrar', 'recurso', '--ref', 'x'], 'uso'],
      [['esperar', '--encerrar', 'recurso', '--ate', ate], 'uso'],
      [['esperar', '--encerrar', 'recurso', '--decisao', 'a'.repeat(64)], 'uso'],
      [['esperar', '--motivo', 'ci', '--ref', 'x', '--ate', ate], 'argumento_invalido'],
      [['esperar', '--encerrar', 'ci'], 'argumento_invalido'],
      [['esperar', '--motivo', 'recurso', '--ref', 'x'.repeat(201), '--ate', ate], 'forma_invalida'],
      [['esperar', '--motivo', 'recurso', '--ref', 'duas\nlinhas', '--ate', ate], 'forma_invalida'],
      [['esperar', '--motivo', 'recurso', '--ref', 'x', '--ate', 'amanha'], 'argumento_invalido'],
      [['esperar', '--motivo', 'recurso', '--ref', 'x', '--ate', '25:00'], 'argumento_invalido'],
      [['esperar', '--motivo', 'recurso', '--ref', 'x', '--ate', '9:00'], 'argumento_invalido'],
      [['esperar', '--motivo', 'recurso', '--ref', 'x', '--ate', '2030-01-01T10:00:00'], 'argumento_invalido'],
      [['esperar', '--motivo', 'recurso', '--ref', 'x', '--ate', ate, '--decisao', 'curto'], 'argumento_invalido'],
      [['esperar', '--motivo', 'recurso', '--ref', 'x', '--ate', ate, '--task', 'T 1'], 'forma_invalida'],
    ];
    for (const [args, erro] of casos) {
      const r = amb.cli(args);
      assert.equal(r.j?.erro, erro, `${JSON.stringify(args)}: ${r.out}${r.err}`);
      assert.equal(r.rc, erro === 'uso' ? 2 : 1, JSON.stringify(args));
    }
    assert.deepEqual(bytesDoDiario(amb), antes, 'nenhuma recusa gravou');
  });

  test('encerrar-sem-espera-recusa: encerrar o que não vale (nunca declarada, da outra task, já encerrada) recusa sem gravar', () => {
    const amb = ambiente({ plano: DOIS, ...SLOTS_4 });
    emVoo(amb, 'T1');
    const antes = bytesDoDiario(amb);
    assert.equal(encerrar(amb, 'recurso').j.erro, 'sem_espera_vigente');
    assert.equal(declarar(amb, 'recurso', { task: 'T1' }).rc, 0);
    assert.equal(encerrar(amb, 'recurso').j.erro, 'sem_espera_vigente', 'a espera é da task T1; a da entrega não existe');
    assert.equal(encerrar(amb, 'recurso', 'T2').j.erro, 'sem_espera_vigente');
    assert.equal(encerrar(amb, 'recurso', 'T1').rc, 0);
    assert.equal(encerrar(amb, 'recurso', 'T1').j.erro, 'sem_espera_vigente', 'já encerrada');
    assert.notDeepEqual(bytesDoDiario(amb), antes);
    assert.equal(amb.tipos().filter((t) => t === 'espera.encerrada').length, 1, 'só a que valia foi gravada');
  });
});

describe('a conta do motivo e a Sombra', () => {
  test('terceira-renovacao-vai-a-sombra: a 4ª declaração do motivo recusa (em qualquer task ou ref), devolve o `sombra.mjs perguntar` montado e, repetida, nunca grava nada', () => {
    const amb = ambComSpec();
    emVoo(amb, 'T1');
    const r = ate3(amb);
    assert.deepEqual([r.rc, r.j.erro], [1, 'renovacao_esgotada'], r.out);
    assert.deepEqual(declaradas(amb).map((d) => d.renovacao), [0, 1, 2]);
    const antes = bytesDoDiario(amb);
    // 3+ voltas do mesmo comando, e por outra ref e por outra task: o diário não muda nunca
    for (const args of [{ ref: 'd' }, { ref: 'd' }, { ref: 'outra' }, { ref: 'outra', task: 'T1' }, { ref: 'd', ate: em(10 * 60_000) }]) {
      const v = declarar(amb, 'coordenacao', args);
      assert.deepEqual([v.rc, v.j.erro], [1, 'renovacao_esgotada'], JSON.stringify(args));
      assert.equal(v.j.comando, r.j.comando, 'o mesmo comando em toda volta');
    }
    assert.deepEqual(bytesDoDiario(amb), antes);
    // o comando é o da Sombra, na entrega, com a pergunta fechada que cita o motivo e a conta
    assert.match(r.j.comando, new RegExp(`^node .*${SOMBRA.split('/').pop()}'? perguntar --req REQ-ESP-1 --pergunta '.*coordenacao.*3.*' --entrega GM-10$`), r.j.comando);
    assert.match(r.j.mensagem, /Sombra/);
    assert.match(r.j.mensagem, /--decisao/);
    assert.match(r.j.mensagem, /nada foi gravado/);
    assert.deepEqual([r.j.motivo, r.j.declaracoes], ['coordenacao', 3]);
    // outro motivo segue livre: a conta é por motivo
    assert.equal(declarar(amb, 'recurso').rc, 0);
    assert.equal(declaradas(amb).at(-1).renovacao, 0);
  });

  test('renovacao-soma-por-motivo: a conta soma as tasks e a entrega: T1, T2 e a entrega esgotam o motivo, e a 4ª em qualquer chave recusa', () => {
    const amb = ambiente({ plano: DOIS, ...SLOTS_4 });
    emVoo(amb, 'T1', 'T2');
    assert.equal(declarar(amb, 'suite_longa', { ref: 'ci', task: 'T1' }).rc, 0);
    assert.equal(declarar(amb, 'suite_longa', { ref: 'ci', task: 'T2' }).rc, 0);
    assert.equal(declarar(amb, 'suite_longa', { ref: 'ci' }).rc, 0);
    assert.deepEqual(declaradas(amb).map((d) => [d.task ?? null, d.renovacao]), [['T1', 0], ['T2', 1], [null, 2]]);
    for (const task of ['T1', 'T2', undefined]) {
      const r = declarar(amb, 'suite_longa', { ref: 'ci', task });
      assert.equal(r.j.erro, 'renovacao_esgotada', `${task}: ${r.out}`);
    }
    assert.equal(declaradas(amb).length, 3);
  });

  test('trocar-o-ref-nao-renova: o ref não é parte da chave nem da conta: trocar o ref renova a MESMA espera (1 vigente só) e conta como renovação', () => {
    const amb = ambiente({ plano: UM });
    assert.equal(declarar(amb, 'dependencia', { ref: 'servico-a' }).rc, 0);
    assert.equal(declarar(amb, 'dependencia', { ref: 'servico-b' }).rc, 0);
    assert.deepEqual(vigentes(amb).map((e) => [e.ref, e.renovacao]), [['servico-b', 1]], 'uma chave só, com o ref novo e a renovação 1');
    assert.equal(declarar(amb, 'dependencia', { ref: 'servico-c' }).rc, 0);
    assert.deepEqual(declaradas(amb).map((d) => d.renovacao), [0, 1, 2], 'trocar o ref nunca recomeça a conta');
    assert.equal(declarar(amb, 'dependencia', { ref: 'servico-d' }).j.erro, 'renovacao_esgotada');
  });

  test('encerrar-e-declarar-conta: encerrar a espera não zera a conta do motivo: declarar de novo depois de encerrar é a renovação seguinte', () => {
    const amb = ambiente({ plano: UM });
    assert.equal(declarar(amb, 'recurso').rc, 0);
    assert.equal(encerrar(amb, 'recurso').rc, 0);
    assert.deepEqual(vigentes(amb), []);
    assert.equal(declarar(amb, 'recurso').rc, 0);
    assert.equal(declaradas(amb).at(-1).renovacao, 1, 'depois de encerrar a conta segue');
    assert.equal(encerrar(amb, 'recurso').rc, 0);
    assert.equal(declarar(amb, 'recurso').rc, 0);
    assert.equal(declaradas(amb).at(-1).renovacao, 2);
    assert.equal(encerrar(amb, 'recurso').rc, 0);
    assert.equal(declarar(amb, 'recurso').j.erro, 'renovacao_esgotada', 'encerrar 3 vezes não abre a 4ª');
  });

  test('progresso-nao-zera: progresso no diário (a task começa e conclui) não recomeça a conta do motivo', () => {
    const amb = ambiente({ plano: UM });
    assert.equal(declarar(amb, 'coordenacao').rc, 0);
    emVoo(amb, 'T1');
    assert.equal(declarar(amb, 'coordenacao').rc, 0);
    amb.commitNaWt('T1', 'src/t1.txt');
    ok(amb, ['concluir', 'T1']);
    ok(amb, ['iniciar', 'T1', 'revisor']);
    ok(amb, ['veredito', 'T1', 'APROVADO', '1', '0', '0']);
    assert.equal(declarar(amb, 'coordenacao').rc, 0);
    assert.deepEqual(declaradas(amb).map((d) => d.renovacao), [0, 1, 2], 'progresso entre elas: a conta segue');
    assert.equal(declarar(amb, 'coordenacao').j.erro, 'renovacao_esgotada');
  });

  test('decisao-libera-uma: a decisão da Sombra (hash do `perguntar` real) aceita 1 renovação, grava `renovacao: 2` e `decisao`, e a seguinte volta a recusar (a conta sai do número de declarações, não do campo)', () => {
    const amb = ambComSpec();
    const recusa = ate3(amb);
    assert.equal(recusa.j.erro, 'renovacao_esgotada');
    const p = perguntarComoMandou(amb, recusa);
    // o hash é o da âncora, da versão e da pergunta normalizada: calculado aqui sem o código da task
    const pergunta = /--pergunta '(.*)' --entrega/.exec(recusa.j.comando)[1];
    assert.equal(p.hash, createHash('sha256').update(`REQ-ESP-1\n0\n${pergunta.toLowerCase().replace(/\s+/g, ' ').trim()}`).digest('hex'));
    // sem a decisão registrada o hash não libera
    const sem = declarar(amb, 'coordenacao', { ref: 'd', decisao: p.hash });
    assert.deepEqual([sem.rc, sem.j.erro], [1, 'decisao_invalida'], sem.out);
    registrar(amb, p.hash);
    const r = declarar(amb, 'coordenacao', { ref: 'd', decisao: p.hash });
    assert.equal(r.rc, 0, r.out);
    const ultima = declaradas(amb).at(-1);
    assert.equal(ultima.renovacao, 2, 'o contrato da T4 segue de 0 a 2');
    assert.equal(ultima.decisao, p.hash);
    assert.equal(ultima.ref, 'd');
    assert.deepEqual([r.j.renovacao, r.j.decisao, r.j.evento.decisao], [2, p.hash, p.hash]);
    assert.equal(declaradas(amb).length, 4);
    // a decisão liberou UMA: a seguinte recusa de novo (a 4ª gravada tem `renovacao: 2`, mas a conta é de 4 declarações), com a pergunta da conta nova
    const de_novo = declarar(amb, 'coordenacao', { ref: 'e' });
    assert.equal(de_novo.j.erro, 'renovacao_esgotada', de_novo.out);
    assert.match(de_novo.j.comando, /coordenacao.*4/);
    assert.notEqual(de_novo.j.comando, recusa.j.comando, 'a pergunta muda com a conta');
    assert.equal(de_novo.j.declaracoes, 4);
  });

  test('decisao-usada-recusa: a mesma decisão não serve duas vezes (antes de qualquer outra conferência); a conta nova pede a decisão nova, que libera de novo', () => {
    const amb = ambComSpec();
    const recusa = ate3(amb);
    const p1 = perguntarComoMandou(amb, recusa);
    registrar(amb, p1.hash);
    assert.equal(declarar(amb, 'coordenacao', { ref: 'd', decisao: p1.hash }).rc, 0);
    const antes = bytesDoDiario(amb);
    // 3+ voltas com a decisão já usada
    for (let i = 0; i < 3; i++) {
      const r = declarar(amb, 'coordenacao', { ref: `x${i}`, decisao: p1.hash });
      assert.deepEqual([r.rc, r.j.erro], [1, 'decisao_usada'], r.out);
    }
    assert.deepEqual(bytesDoDiario(amb), antes);
    // a 5ª precisa da decisão da pergunta nova (hash outro)
    const nova = declarar(amb, 'coordenacao', { ref: 'e' });
    const p2 = perguntarComoMandou(amb, nova);
    assert.notEqual(p2.hash, p1.hash);
    registrar(amb, p2.hash);
    const r2 = declarar(amb, 'coordenacao', { ref: 'e', decisao: p2.hash });
    assert.equal(r2.rc, 0, r2.out);
    assert.deepEqual(declaradas(amb).map((d) => d.renovacao), [0, 1, 2, 2, 2]);
    assert.equal(declaradas(amb).at(-1).decisao, p2.hash);
    assert.equal(declarar(amb, 'coordenacao', { ref: 'f', decisao: p2.hash }).j.erro, 'decisao_usada');
    // a decisão velha, vencida pela conta nova, também segue sem servir
    assert.equal(declarar(amb, 'coordenacao', { ref: 'f', decisao: p1.hash }).j.erro, 'decisao_usada');
  });

  test('decisao-que-nao-vale: hash que não é o da pergunta desta conta, de outro motivo, sem consulta, `fora_da_regra` ou na conta que ainda não precisa recusa e não grava', () => {
    const amb = ambComSpec();
    // conta que ainda não precisa de decisão
    const cedo = declarar(amb, 'coordenacao', { decisao: 'a'.repeat(64) });
    assert.deepEqual([cedo.rc, cedo.j.erro], [1, 'decisao_desnecessaria'], cedo.out);
    const recusa = ate3(amb);
    const antes = bytesDoDiario(amb);
    const p = perguntarComoMandou(amb, recusa);
    // hash bem formado sem consulta nem decisão
    assert.equal(declarar(amb, 'coordenacao', { decisao: 'a'.repeat(64) }).j.erro, 'decisao_invalida');
    // consulta aberta, sem decisão
    assert.equal(declarar(amb, 'coordenacao', { decisao: p.hash }).j.erro, 'decisao_invalida');
    // a decisão da Sombra que declara não ter fonte (`fora_da_regra`) não libera
    escreve(amb, 'emendas', 'emenda.proposta', { req: 'REQ-ESP-1', diff: 'd', fato: 'f', alternativa: 'a', evidencia: 'e', causa: 'regra_negocio' }, new Date().toISOString());
    registrar(amb, p.hash, { fora_da_regra: true, fontes: undefined, emenda_seq: 1 });
    const fora = declarar(amb, 'coordenacao', { decisao: p.hash });
    assert.equal(fora.j.erro, 'decisao_invalida', fora.out);
    assert.match(fora.j.mensagem, /fora_da_regra/);
    // a pergunta de OUTRO motivo (hash válido, decisão registrada) não serve a este
    const outro = ate3(amb, 'recurso');
    const po = perguntarComoMandou(amb, outro);
    registrar(amb, po.hash);
    const trocado = declarar(amb, 'coordenacao', { decisao: po.hash });
    assert.equal(trocado.j.erro, 'decisao_invalida', trocado.out);
    // forma que não é sha256 é argumento inválido
    assert.equal(declarar(amb, 'coordenacao', { decisao: 'abc' }).j.erro, 'argumento_invalido');
    assert.equal(declaradas(amb).filter((d) => d.motivo === 'coordenacao').length, 3, 'nenhuma recusa gravou a 4ª');
    assert.notDeepEqual(bytesDoDiario(amb), antes);
  });

  test('decisao-sem-consulta-recusa: a decisão registrada no diário sem a `sombra.consulta` da pergunta não libera (o `registrar` real sempre grava a consulta antes); com a consulta, libera', () => {
    const amb = ambComSpec();
    const recusa = ate3(amb);
    const pergunta = /--pergunta '(.*)' --entrega/.exec(recusa.j.comando)[1];
    const hash = createHash('sha256').update(`REQ-ESP-1\n0\n${pergunta.toLowerCase().replace(/\s+/g, ' ').trim()}`).digest('hex');
    escreve(amb, 'loop', 'decisao.sombra', { pergunta_hash: hash, req: 'REQ-ESP-1', resposta: 'pode renovar', arquivo: `.harness/entregas/GM-10/sombra/${hash}.aaaaaaaaaaaa.resposta.md`, pergunta_enviesada: false, fontes: ['docs/spec.md:3'] }, new Date().toISOString());
    const sem = declarar(amb, 'coordenacao', { ref: 'd', decisao: hash });
    assert.deepEqual([sem.rc, sem.j.erro], [1, 'decisao_invalida'], sem.out);
    assert.match(sem.j.mensagem, /sombra\.consulta/);
    assert.equal(declaradas(amb).length, 3);
    escreve(amb, 'loop', 'sombra.consulta', { pergunta_hash: hash, req: 'REQ-ESP-1' }, new Date().toISOString());
    const com = declarar(amb, 'coordenacao', { ref: 'd', decisao: hash });
    assert.equal(com.rc, 0, com.out);
    assert.deepEqual([declaradas(amb).at(-1).renovacao, declaradas(amb).at(-1).decisao], [2, hash]);
  });

  test('ciclo-de-esperas-chega-ao-sem-progresso: 3 esperas do mesmo motivo, vencidas, e a 4ª recusada: o ciclo acaba e o Stop volta a contar até `loop.parar`', () => {
    const amb = ambiente({ plano: DOIS, ...SLOTS_4 });
    // 3 declarações do mesmo motivo, cada uma já vencida; os instantes são relativos a agora e entre si
    const base = Date.now() - 12 * H;
    [0, 1, 2].forEach((i) => {
      const t = base + i * 3 * H;
      escreve(amb, 'loop', 'espera.declarada', { motivo: 'recurso', ref: `r${i}`, ate: new Date(t + H).toISOString(), renovacao: i }, new Date(t).toISOString());
    });
    assert.deepEqual(vigentes(amb), [], 'todas vencidas');
    const r = declarar(amb, 'recurso', { ref: 'r3' });
    assert.equal(r.j.erro, 'renovacao_esgotada', 'o ciclo não renova para sempre');
    const stops = [1, 2, 3, 4, 5].map(() => stopDe(amb));
    bloqueia(stops[0], /despache/);
    assert.equal(stops[1].j.decision, undefined);
    assert.equal(paradas(amb), 1, 'o 4º Stop sem progresso grava loop.parar');
    assert.equal(amb.eventos().find((e) => e.tipo === 'loop.parar').dados.motivo, 'sem_progresso');
  });
});

describe('o corpo com relógio e diário injetados', () => {
  const ev = (seq, tipo, dados, ts) => ({ seq, ts, autor: 't@t', sessao: 'loop', agente: 'orquestrador', tipo, dados });
  const T0 = new Date(2031, 2, 10, 22, 0, 0, 0); // hora local: não depende do fuso da máquina
  const falsas = (agora, eventosAntes, eventosDepois = eventosAntes) => {
    const gravados = [];
    const deps = {
      Falha, flags: {}, env: {}, cwd: '/nao-existe', agora: () => agora.getTime(),
      contexto: () => ({ entrega: 'GM-10', dirEntrega: '/nao-existe', raiz: '/nao-existe', sessao: 'loop' }),
      carregarPlano: () => ({ entrega: 'GM-10', tasks: [{ id: 'T1', deps: [], arquivos: ['a'] }] }),
      lerDiarioEstrito: () => eventosAntes,
      gravar: (c, plano, tipo, dados, antes) => { antes?.({}, eventosDepois); gravados.push({ tipo, dados }); return { tipo, ...dados }; },
    };
    return { deps, gravados };
  };
  const declara = async (agora, ate, eventos = [], extra = {}) => {
    const f = falsas(agora, eventos);
    try { await espera.esperar(f.deps, [], { motivo: 'recurso', ref: 'x', ate, ...extra }); return { ...f, erro: null }; } catch (e) { return { ...f, erro: e.erro }; }
  };
  const hhmm = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const noDia = (dia, h, m) => new Date(2031, 2, dia, h, m, 0, 0);

  test('hora-que-ja-passou-e-de-amanha-so-se-couber-em-4h: HH:MM é a próxima ocorrência da hora local; a que já passou vale amanhã só se couber em 4 h', async () => {
    // 22:00 de 10/03: 01:00 é amanhã (3 h), 23:30 é hoje, 02:00 é amanhã (4 h exatas), 02:01 estoura
    for (const [ate, esperado] of [['01:00', noDia(11, 1, 0)], ['23:30', noDia(10, 23, 30)], ['02:00', noDia(11, 2, 0)]]) {
      const r = await declara(T0, ate);
      assert.equal(r.erro, null, ate);
      assert.equal(r.gravados[0].dados.ate, esperado.toISOString(), ate);
    }
    for (const ate of ['02:01', '21:59', '22:00', '10:00']) {
      const r = await declara(T0, ate);
      assert.equal(r.erro, 'prazo_acima_de_4h', `${ate}: a hora que já passou é de amanhã e não cabe`);
      assert.deepEqual(r.gravados, []);
    }
    // às 10:00 a hora das 09:00 já passou: amanhã, 23 h: não cabe; 13:59 cabe, 14:01 não
    const manha = noDia(10, 10, 0);
    assert.equal((await declara(manha, '09:00')).erro, 'prazo_acima_de_4h');
    assert.equal((await declara(manha, '13:59')).erro, null);
    assert.equal((await declara(manha, '14:01')).erro, 'prazo_acima_de_4h');
    // a hora de agora, no mesmo minuto, é a de amanhã
    assert.equal((await declara(manha, hhmm(manha))).erro, 'prazo_acima_de_4h');
  });

  test('limite-de-4h-exato: ISO a exatos 4 h do relógio grava; 1 ms a mais recusa; com fuso explícito e normalizado para UTC; o instante de agora ou 1 s adiante recusa', async () => {
    const exato = new Date(T0.getTime() + 4 * H);
    const r = await declara(T0, exato.toISOString());
    assert.equal(r.erro, null);
    assert.equal(r.gravados[0].dados.ate, exato.toISOString());
    assert.equal((await declara(T0, new Date(exato.getTime() + 1).toISOString())).erro, 'prazo_acima_de_4h');
    const comFuso = new Date(T0.getTime() + H);
    const deslocado = `${comFuso.toISOString().slice(0, 19)}+00:00`;
    assert.equal((await declara(T0, deslocado)).gravados[0].dados.ate, comFuso.toISOString());
    assert.equal((await declara(T0, T0.toISOString())).erro, 'prazo_no_passado');
    assert.equal((await declara(T0, new Date(T0.getTime() + 999).toISOString())).erro, 'prazo_no_passado', 'menos de 1 s adiante já é passado: o evento sairia com o `ts` depois do prazo');
    assert.equal((await declara(T0, new Date(T0.getTime() + 1000).toISOString())).erro, null);
  });

  const decl = (seq, motivo, tsMs, extra = {}) => ev(seq, 'espera.declarada', { motivo, ref: 'r', ate: new Date(tsMs + H).toISOString(), renovacao: Math.min(seq - 1, 2), ...extra }, new Date(tsMs).toISOString());
  const tresDeclaradas = (motivo) => [1, 2, 3].map((i) => decl(i, motivo, T0.getTime() - (10 - i) * H));

  test('releitura-conta-mudou: outra declaração do motivo entrou entre a conferência e a gravação ⇒ nada é gravado (a `renovacao` calculada já não vale)', async () => {
    const um = [decl(1, 'recurso', T0.getTime() - 5 * H)];
    const f = falsas(T0, um, [...um, decl(2, 'recurso', T0.getTime() - 2 * H)]);
    await assert.rejects(() => espera.esperar(f.deps, [], { motivo: 'recurso', ref: 'x', ate: new Date(T0.getTime() + H).toISOString() }), (e) => e.erro === 'diario_mudou');
    assert.deepEqual(f.gravados, []);
    // sem mudança, grava a renovação 1
    const g = falsas(T0, um);
    await espera.esperar(g.deps, [], { motivo: 'recurso', ref: 'x', ate: new Date(T0.getTime() + H).toISOString() });
    assert.equal(g.gravados[0].dados.renovacao, 1);
  });

  test('releitura-esgotou: o motivo chegou ao teto entre a conferência e a gravação ⇒ recusa com o comando da Sombra, sem gravar', async () => {
    const dois = tresDeclaradas('recurso').slice(0, 2);
    const f = falsas(T0, dois, tresDeclaradas('recurso'));
    await assert.rejects(() => espera.esperar(f.deps, [], { motivo: 'recurso', ref: 'x', ate: new Date(T0.getTime() + H).toISOString() }), (e) => e.erro === 'renovacao_esgotada' || e.erro === 'diario_mudou');
    assert.deepEqual(f.gravados, []);
  });

  test('releitura-decisao-usada: a decisão foi usada por outra declaração entre a conferência e a gravação ⇒ recusa `decisao_usada`, sem gravar', async () => {
    const hash = 'b'.repeat(64);
    const base = tresDeclaradas('recurso');
    const consulta = ev(4, 'sombra.consulta', { pergunta_hash: hash, req: 'REQ-ESP-1' }, new Date(T0.getTime() - 2 * H).toISOString());
    const decisao = ev(5, 'decisao.sombra', { pergunta_hash: hash, req: 'REQ-ESP-1', resposta: 'pode', arquivo: `.harness/entregas/GM-10/sombra/${hash}.x.resposta.md`, pergunta_enviesada: false, fontes: ['docs/spec.md:3'] }, new Date(T0.getTime() - H).toISOString());
    const usada = decl(6, 'recurso', T0.getTime() - 30 * 60_000, { renovacao: 2, decisao: hash });
    // o hash tem de ser o da pergunta desta conta para chegar à releitura: usa o hash que o corpo calcula
    const esperado = espera.hashDaEspera(base, 'recurso', 3);
    const consulta2 = { ...consulta, dados: { ...consulta.dados, pergunta_hash: esperado } };
    const decisao2 = { ...decisao, dados: { ...decisao.dados, pergunta_hash: esperado } };
    const antes = [...base, consulta2, decisao2];
    const f = falsas(T0, antes, [...antes, { ...usada, dados: { ...usada.dados, decisao: esperado } }]);
    await assert.rejects(() => espera.esperar(f.deps, [], { motivo: 'recurso', ref: 'x', ate: new Date(T0.getTime() + H).toISOString(), decisao: esperado }), (e) => e.erro === 'decisao_usada' || e.erro === 'diario_mudou');
    assert.deepEqual(f.gravados, []);
    // sem a mudança, a decisão registrada libera e grava `renovacao: 2` com a decisão
    const g = falsas(T0, antes);
    await espera.esperar(g.deps, [], { motivo: 'recurso', ref: 'x', ate: new Date(T0.getTime() + H).toISOString(), decisao: esperado });
    assert.deepEqual([g.gravados[0].dados.renovacao, g.gravados[0].dados.decisao], [2, esperado]);
  });

  test('releitura-encerrou: a espera que ia ser encerrada já não vale na releitura (outro a encerrou) ⇒ recusa, sem gravar', async () => {
    const vale = [decl(1, 'recurso', T0.getTime() - 10 * 60_000)];
    const jaEncerrada = [...vale, ev(2, 'espera.encerrada', { motivo: 'recurso' }, new Date(T0.getTime() - 5 * 60_000).toISOString())];
    const f = falsas(T0, vale, jaEncerrada);
    await assert.rejects(() => espera.esperar(f.deps, [], { encerrar: 'recurso' }), (e) => e.erro === 'sem_espera_vigente');
    assert.deepEqual(f.gravados, []);
    const g = falsas(T0, vale);
    await espera.esperar(g.deps, [], { encerrar: 'recurso' });
    assert.deepEqual(g.gravados, [{ tipo: 'espera.encerrada', dados: { motivo: 'recurso' } }]);
  });

  test('diario-que-nao-ordena: o diário fora de ordem recusa, sem gravar; a espera torta (prazo antes do evento) não conta como vigente para encerrar', async () => {
    const torto = [decl(2, 'recurso', T0.getTime() - H), decl(1, 'recurso', T0.getTime() - 5 * H)];
    const r = await declara(T0, new Date(T0.getTime() + H).toISOString(), torto);
    assert.equal(r.erro, 'diario_invalido');
    assert.deepEqual(r.gravados, []);
    const semAte = [ev(1, 'espera.declarada', { motivo: 'recurso', ref: 'r', ate: new Date(T0.getTime() - 2 * H).toISOString(), renovacao: 0 }, new Date(T0.getTime() - H).toISOString())];
    const f = falsas(T0, semAte);
    await assert.rejects(() => espera.esperar(f.deps, [], { encerrar: 'recurso' }), (e) => e.erro === 'sem_espera_vigente');
  });

  test('conta-por-declaracao-valida: declaração de forma torta (renovacao 9) não entra na conta; a válida de outro motivo também não', async () => {
    const eventos = [
      decl(1, 'recurso', T0.getTime() - 9 * H),
      ev(2, 'espera.declarada', { motivo: 'recurso', ref: 'r', ate: new Date(T0.getTime() - 5 * H).toISOString(), renovacao: 9 }, new Date(T0.getTime() - 8 * H).toISOString()),
      decl(3, 'dependencia', T0.getTime() - 7 * H),
      decl(4, 'coordenacao', T0.getTime() - 6 * H),
    ];
    const r = await declara(T0, new Date(T0.getTime() + H).toISOString(), eventos);
    assert.equal(r.erro, null);
    assert.equal(r.gravados[0].dados.renovacao, 1, 'só a primeira de `recurso` conta');
  });
});

describe('o Stop com espera declarada', () => {
  test('espera-5-stops-nao-para: com espera da entrega vigente o Stop não bloqueia nem conta, em 7 Stops (mais que o limite de sem_progresso); sem a espera, o mesmo diário chega ao `loop.parar`', () => {
    const controle = ambiente({ plano: DOIS, ...SLOTS_4 });
    assert.equal(proxima(controle).acao.tipo, 'despachar');
    bloqueia(stopDe(controle), /despache/);
    for (let i = 0; i < 4; i++) stopDe(controle);
    assert.equal(paradas(controle), 1, 'sem a espera 5 Stops chegam ao loop.parar (o teste distingue)');
    const amb = ambiente({ plano: DOIS, ...SLOTS_4 });
    assert.equal(declarar(amb, 'recurso', { ref: 'banco', ate: em(2 * H) }).rc, 0);
    assert.equal(proxima(amb).acao.tipo, 'despachar', 'o núcleo segue dizendo despachar: o que muda é o Stop');
    for (let i = 1; i <= 7; i++) calado(stopDe(amb), `Stop ${i}`);
    assert.equal(paradas(amb), 0);
    assert.equal(existsSync(join(amb.dir, '.harness', 'stop-contador.json')), false, 'nem o contador nasce');
  });

  test('espera-da-entrega-cala-o-stop: a espera da entrega cala o `block` de despachar, de integrar, de assumir, de continuar e da fila; a de motivo que acabou de encerrar volta a cobrar', () => {
    const despachar = ambiente({ plano: DOIS, ...SLOTS_4 });
    assert.equal(declarar(despachar, 'suite_longa').rc, 0);
    for (let i = 0; i < 6; i++) calado(stopDe(despachar), 'despachar');
    const integrar = ambiente({ plano: UM, ...SLOTS_4 });
    integrar.aprovar('T1');
    assert.equal(proxima(integrar).acao.tipo, 'integrar');
    assert.equal(declarar(integrar, 'suite_longa').rc, 0);
    for (let i = 0; i < 6; i++) calado(stopDe(integrar), 'integrar');
    const fila = ambiente({ plano: DOIS, ...SLOTS_4 });
    fila.semear([FALHA('abrir T2', 'T2', 'worktree_falhou: x')]);
    assert.equal(proxima(fila).acao.tipo, 'resolver');
    assert.equal(declarar(fila, 'coordenacao').rc, 0);
    for (let i = 0; i < 6; i++) calado(stopDe(fila), 'resolver');
    assert.deepEqual([paradas(despachar), paradas(integrar), paradas(fila)], [0, 0, 0]);
    // encerrada, volta a cobrar
    assert.equal(encerrar(despachar, 'suite_longa').rc, 0);
    bloqueia(stopDe(despachar), /despache/);
    assert.equal(encerrar(integrar, 'suite_longa').rc, 0);
    bloqueia(stopDe(integrar), /integre/);
    assert.equal(encerrar(fila, 'coordenacao').rc, 0);
    bloqueia(stopDe(fila), /fila resolver/);
  });

  test('espera-da-entrega-cala-continuar-e-assumir: task em voo do orquestrador executor (continuar) e task sem dona gravada (assumir) também ficam calados com a espera da entrega', () => {
    const continuar = ambiente({ plano: UM, ...SLOTS_4 });
    ok(continuar, ['abrir', 'T1']);
    ok(continuar, ['iniciar', 'T1', 'implementador', '--executor', 'orquestrador', '--motivo', 'a regra barrou o agente']);
    assert.equal(proxima(continuar).acao.tipo, 'continuar');
    bloqueia(stopDe(continuar), /siga nela|continua em/);
    const comEspera = ambiente({ plano: UM, ...SLOTS_4 });
    ok(comEspera, ['abrir', 'T1']);
    ok(comEspera, ['iniciar', 'T1', 'implementador', '--executor', 'orquestrador', '--motivo', 'a regra barrou o agente']);
    assert.equal(declarar(comEspera, 'dependencia').rc, 0);
    for (let i = 0; i < 6; i++) calado(stopDe(comEspera), 'continuar');
    assert.equal(paradas(comEspera), 0);
    // task em voo sem a dona gravada (evento antigo): o núcleo pede `assumir`
    const assumir = ambiente({ plano: UM, ...SLOTS_4 });
    assumir.semear([['task.iniciada', { task: 'T1', papel: 'implementador' }]]);
    assert.equal(proxima(assumir).acao.tipo, 'assumir');
    bloqueia(stopDe(assumir), /assumir/);
    const calada = ambiente({ plano: UM, ...SLOTS_4 });
    calada.semear([['task.iniciada', { task: 'T1', papel: 'implementador' }]]);
    assert.equal(declarar(calada, 'recurso').rc, 0);
    for (let i = 0; i < 6; i++) calado(stopDe(calada), 'assumir');
    assert.equal(paradas(calada), 0);
  });

  test('espera-vence-e-volta-a-cobrar: o Stop cala enquanto a espera vale e volta a bloquear e a contar quando ela vence (instantes relativos ao evento)', () => {
    const vale = ambiente({ plano: DOIS, ...SLOTS_4 });
    const ts = Date.now() - 2 * H;
    escreve(vale, 'loop', 'espera.declarada', { motivo: 'recurso', ref: 'banco', ate: new Date(ts + 3 * H).toISOString(), renovacao: 0 }, new Date(ts).toISOString());
    assert.equal(vigentes(vale).length, 1);
    for (let i = 0; i < 5; i++) calado(stopDe(vale), 'vigente');
    const vencida = ambiente({ plano: DOIS, ...SLOTS_4 });
    const t0 = Date.now() - 5 * H;
    escreve(vencida, 'loop', 'espera.declarada', { motivo: 'recurso', ref: 'banco', ate: new Date(t0 + 4 * H).toISOString(), renovacao: 0 }, new Date(t0).toISOString());
    assert.deepEqual(vigentes(vencida), [], 'venceu há 1 h');
    bloqueia(stopDe(vencida), /despache/);
    for (let i = 0; i < 4; i++) stopDe(vencida);
    assert.equal(paradas(vencida), 1, 'vencida, a espera já não segura o sem_progresso');
    // vence entre dois Stops: o vigente de 2 s adiante é lido pelo relógio do Stop, não pelo do teste
    const logo = ambiente({ plano: DOIS, ...SLOTS_4 });
    const t1 = Date.now() - 3 * H;
    escreve(logo, 'loop', 'espera.declarada', { motivo: 'dependencia', ref: 'x', ate: new Date(t1 + 3 * H + 120_000).toISOString(), renovacao: 0 }, new Date(t1).toISOString());
    calado(stopDe(logo), 'faltam 2 min');
  });

  test('espera-torta-nao-cala-o-stop: declaração com o prazo antes do próprio evento, ou acima de 4 h dele, não vale: o Stop segue cobrando', () => {
    for (const [ate, ts] of [[Date.now() - H, Date.now() - 30 * 60_000], [Date.now() + 8 * H, Date.now() - 60_000]]) {
      const amb = ambiente({ plano: DOIS, ...SLOTS_4 });
      escreve(amb, 'loop', 'espera.declarada', { motivo: 'recurso', ref: 'x', ate: new Date(ate).toISOString(), renovacao: 0 }, new Date(ts).toISOString());
      assert.deepEqual(vigentes(amb), []);
      bloqueia(stopDe(amb), /despache/);
    }
  });

  test('espera-de-uma-task-nao-cala-as-outras: a espera da T1 cobre a T1 e o Stop segue cobrando o resto (despachar a T2, retomar a T2), com o item da fila presente e ausente', () => {
    // a) T1 em voo coberta por espera de task; T2 pendente: o Stop pede o despacho da T2
    const a = ambiente({ plano: DOIS, ...SLOTS_4 });
    emVoo(a, 'T1');
    assert.equal(declarar(a, 'suite_longa', { task: 'T1' }).rc, 0);
    assert.deepEqual([proxima(a).acao.tipo, proxima(a).acao.itens.map((i) => i.task)], ['despachar', ['T2']]);
    const sa = stopDe(a);
    bloqueia(sa, /despache T2/);
    assert.doesNotMatch(sa.j.reason, /T1/);
    for (let i = 0; i < 4; i++) stopDe(a);
    assert.equal(paradas(a), 1, 'a espera de task não segura o sem_progresso do que sobra');
    // b) com item da fila, o `despache` que vem em `junto` não some
    const b = ambiente({ plano: DOIS, ...SLOTS_4 });
    emVoo(b, 'T1');
    assert.equal(declarar(b, 'suite_longa', { task: 'T1' }).rc, 0);
    b.semear([FALHA('abrir T2', 'T2', 'worktree_falhou: x')]);
    const pb = proxima(b);
    assert.equal(pb.acao.tipo, 'resolver');
    bloqueia(stopDe(b), /fila resolver/);
    // c) T1 coberta e T2 em voo com o agente morto: o Stop diz o retomar da T2 (aviso), sem e com item da fila
    const sem = ambiente({ plano: DOIS, ...SLOTS_4 });
    emVoo(sem, 'T1', 'T2');
    assert.equal(declarar(sem, 'suite_longa', { task: 'T1' }).rc, 0);
    const p = proxima(sem);
    assert.deepEqual([p.acao.tipo, p.acao.task], ['retomar', 'T2'], JSON.stringify(p.acao));
    const ss = stopDe(sem);
    assert.ok(ss.j, `o Stop fala: ${ss.out}`);
    assert.match(ss.j.systemMessage, /reabra a task T2/);
    assert.doesNotMatch(ss.out, /T1/, 'a T1 está coberta: o Stop não fala dela');
    const com = ambiente({ plano: DOIS, ...SLOTS_4 });
    emVoo(com, 'T1', 'T2');
    assert.equal(declarar(com, 'suite_longa', { task: 'T1' }).rc, 0);
    com.semear([FALHA('abrir T2', 'T2', 'worktree_falhou: x')]);
    const pc = proxima(com);
    assert.deepEqual([pc.acao.tipo, pc.acao.junto?.tipo, pc.acao.junto?.task], ['resolver', 'retomar', 'T2'], JSON.stringify(pc.acao));
    const sc = stopDe(com);
    bloqueia(sc, /fila resolver/);
    assert.match(sc.j.reason, /reabra a task T2/, 'o retomar de junto segue dito com o item presente');
    // a espera da ENTREGA, essa sim, cala o despacho que sobra (o contraste)
    const entrega = ambiente({ plano: DOIS, ...SLOTS_4 });
    emVoo(entrega, 'T1');
    assert.equal(declarar(entrega, 'suite_longa').rc, 0);
    calado(stopDe(entrega), 'espera da entrega');
  });

  // A espera da ENTREGA cala o que bloqueia e conta (despachar, integrar, resolver, assumir, continuar); nunca a PARADA do núcleo. O Stop só vê estas (o que `proximaAcao` dá com os sinais do Stop):
  // ci_vermelho, bloqueio_guarda, teto_rodadas e nao_conseguiu (cada uma abaixo, com o aviso IGUAL com e sem a espera). Não chegam ao ponto da espera: diario_invalido e sem_pouso (o Stop devolve antes, :704 e o ramo do pouso
  // pendente) e teto_tokens e janela_ausente (o Stop passa `tokens: null` e não passa `politica`: o núcleo nunca as dá ao Stop).
  const rev = (v, r) => ['review.veredito', { task: 'T1', veredito: v, rodada: r, major: 1, blocker: 0 }];
  const PARADAS = {
    ci_vermelho: { re: /parou: CI vermelho duas vezes \[ci_vermelho\]/, eventos: [['ci.resultado', { verde: false }], ['ci.resultado', { verde: false }]] },
    bloqueio_guarda: { re: /parou: a regra de segurança barrou o agente.*\[bloqueio_guarda\] \(task T1\)/, eventos: [['task.iniciada', { task: 'T1', papel: 'implementador' }], ['task.bloqueada', { task: 'T1', negacao: 'a guarda barrou' }]] },
    teto_rodadas: {
      re: /parou: teto de rodadas de review \[teto_rodadas\] \(task T1\)/,
      eventos: [['task.iniciada', { task: 'T1', papel: 'implementador' }], ['task.concluida', { task: 'T1', sha: 'a'.repeat(40) }], ['task.iniciada', { task: 'T1', papel: 'revisor' }], rev('REPROVADO', 1),
        ['task.iniciada', { task: 'T1', papel: 'correcao' }], ['task.concluida', { task: 'T1', sha: 'b'.repeat(40) }], ['task.iniciada', { task: 'T1', papel: 'revisor' }], rev('REPROVADO', 2)],
    },
    nao_conseguiu: { re: /parou: sem próxima ação e sem agente vivo \[nao_conseguiu\]/, eventos: [['task.fora', { task: 'T1', como: 'cortada', motivo: 'x', origem: 'dono' }]] },
  };
  const avisoDe = (s) => { assert.equal(s.j?.decision, undefined, `parada nunca é block: ${s.out}`); return String(s.j?.systemMessage ?? '').replace(/há \d+ min/g, 'há N min'); };

  test('espera-da-entrega-nao-cala-a-parada: com espera da entrega vigente o Stop diz cada parada do núcleo (ci_vermelho, bloqueio_guarda, teto_rodadas, nao_conseguiu), com o MESMO aviso de sem a espera, trava longa inclusive', () => {
    for (const [motivo, { re, eventos }] of Object.entries(PARADAS)) {
      const sem = ambiente({ plano: UM, ...SLOTS_4 });
      sem.semear(eventos);
      assert.deepEqual([proxima(sem).acao.tipo, proxima(sem).acao.motivo], ['parar', motivo], `fixture: o núcleo para por ${motivo}`);
      const avisoSem = avisoDe(stopDe(sem));
      assert.match(avisoSem, re, `controle ${motivo}: sem a espera o Stop diz a parada`);
      const com = ambiente({ plano: UM, ...SLOTS_4 });
      com.semear(eventos);
      assert.equal(declarar(com, 'recurso').rc, 0);
      assert.equal(vigentes(com).length, 1);
      assert.equal(proxima(com).acao.motivo, motivo, 'a espera não muda o núcleo');
      const avisoCom = avisoDe(stopDe(com));
      assert.match(avisoCom, re, `${motivo}: a espera da entrega não cala a parada`);
      assert.equal(avisoCom, avisoSem, `${motivo}: o aviso é o mesmo com e sem a espera`);
      if (motivo === 'ci_vermelho') assert.match(avisoCom, /Parado há N min: CI vermelho duas vezes\. Para destravar/, 'a trava longa (avisoParar) segue dita com a espera da entrega');
    }
  });

  /** Cópia do plugin com `dist/loop.js` cuja `esperasVigentes` EXPORTADA lança (as chamadas internas do núcleo seguem na original): o Stop real roda sobre ela. */
  const stopComEsperasQueLanca = () => {
    const gates = new URL('..', import.meta.url).pathname;
    const copia = mkdtempSync(join(tmpdir(), 'stop-espera-plugin-'));
    for (const n of ['dist', 'lib', 'scripts', 'package.json']) cpSync(join(gates, n), join(copia, 'gates', n), { recursive: true });
    cpSync(join(gates, '..', 'mod'), join(copia, 'mod'), { recursive: true, filter: (f) => !/[/\\](test|node_modules)$/.test(f) });
    const arq = join(copia, 'gates', 'dist', 'loop.js');
    const fonte = readFileSync(arq, 'utf8');
    assert.ok(fonte.includes('esperasVigentes('), 'o trecho a trocar existe');
    writeFileSync(arq, `${fonte.replaceAll('esperasVigentes(', 'esperasVigentesDoNucleo(').replace('export function esperasVigentesDoNucleo(', 'function esperasVigentesDoNucleo(')}\nexport function esperasVigentes() { throw new RangeError('leitura quebrada'); }\n`);
    return join(copia, 'gates', 'scripts', 'stop-loop.mjs');
  };
  const stopCom = (amb, script) => {
    const r = spawnSync(process.execPath, [script], { cwd: amb.dir, input: JSON.stringify({ session_id: 'S1', cwd: amb.dir, background_tasks: [] }), encoding: 'utf8', env: { ...amb.env, CLAUDE_PROJECT_DIR: amb.dir } });
    assert.equal(r.status, 0, r.stderr);
    return { j: r.stdout.trim() === '' ? null : JSON.parse(r.stdout), out: r.stdout };
  };

  test('espera-ilegivel-nao-cala-o-stop: a leitura das esperas que lança não vira silêncio: o Stop segue cobrando o despacho e contando, como sem a espera (a cópia sem o defeito, no mesmo diário, cala)', () => {
    const script = stopComEsperasQueLanca();
    const amb = ambiente({ plano: DOIS, ...SLOTS_4 });
    assert.equal(declarar(amb, 'recurso', { ref: 'banco' }).rc, 0);
    const defeituoso = stopCom(amb, script);
    bloqueia(defeituoso, /despache/);
    calado(stopDe(amb), 'controle: o Stop de sempre sobre o mesmo diário cala, a espera vale');
    for (let i = 0; i < 4; i++) stopCom(amb, script);
    assert.equal(paradas(amb), 1, 'a leitura quebrada não segura o sem_progresso');
  });

  test('pausa-externa-vira-retomar: a task devolvida por pausa externa com espera declarada é `retomar`, e a retomada não é gasta; sem a espera, a mesma sequência é `nao_conseguiu`', () => {
    const roda = (comEspera) => {
      const amb = ambiente({ plano: UM, ...SLOTS_4 });
      emVoo(amb, 'T1');
      if (comEspera) assert.equal(declarar(amb, 'suite_longa', { task: 'T1' }).rc, 0);
      ok(amb, ['reabrir', 'T1']); // a retomada
      ok(amb, ['iniciar', 'T1', 'implementador']);
      if (comEspera) assert.equal(encerrar(amb, 'suite_longa', 'T1').rc, 0);
      return proxima(amb).acao;
    };
    const sem = roda(false);
    assert.deepEqual([sem.tipo, sem.motivo], ['parar', 'nao_conseguiu'], JSON.stringify(sem));
    const com = roda(true);
    assert.deepEqual([com.tipo, com.task], ['retomar', 'T1'], JSON.stringify(com));
  });
});

describe('o diário e o CLI', () => {
  test('o-que-grava: o evento da declaração carrega só os campos da forma, na sessão e com a autoria do orquestrador; a task entra só quando dada', () => {
    const amb = ambiente({ plano: UM });
    emVoo(amb, 'T1');
    assert.equal(declarar(amb, 'recurso', { ref: 'banco', ate: '2020-01-01T00:00:00Z' }).j.erro, 'prazo_no_passado');
    const a = declarar(amb, 'recurso', { ref: 'banco' });
    const b = declarar(amb, 'suite_longa', { ref: 'ci', task: 'T1' });
    assert.equal(a.rc + b.rc, 0);
    const [x, y] = amb.eventos().filter((e) => e.tipo === 'espera.declarada');
    // a saída do comando diz o que gravou, campo a campo
    assert.deepEqual([a.j.evento.tipo, a.j.evento.motivo, a.j.motivo, a.j.ref, a.j.ate, a.j.renovacao, a.j.entrega, 'task' in a.j, 'decisao' in a.j], ['espera.declarada', 'recurso', 'recurso', 'banco', x.dados.ate, 0, 'GM-10', false, false]);
    assert.deepEqual([b.j.task, b.j.evento.task, b.j.ref, b.j.ate], ['T1', 'T1', 'ci', y.dados.ate]);
    const e = encerrar(amb, 'recurso');
    assert.deepEqual([e.rc, e.j.evento.tipo, e.j.motivo, e.j.entrega, 'task' in e.j], [0, 'espera.encerrada', 'recurso', 'GM-10', false]);
    const et = encerrar(amb, 'suite_longa', 'T1');
    assert.deepEqual([et.j.task, et.j.evento.task, et.j.motivo], ['T1', 'T1', 'suite_longa']);
    assert.deepEqual(Object.keys(x.dados).sort(), ['ate', 'motivo', 'ref', 'renovacao']);
    assert.deepEqual(Object.keys(y.dados).sort(), ['ate', 'motivo', 'ref', 'renovacao', 'task']);
    assert.deepEqual([x.dados.motivo, x.dados.ref, x.dados.renovacao, x.agente], ['recurso', 'banco', 0, 'orquestrador']);
    assert.match(x.dados.ate, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    assert.ok(Date.parse(x.dados.ate) > Date.parse(x.ts) && Date.parse(x.dados.ate) - Date.parse(x.ts) <= 4 * H);
  });

  test('entrega-publicada-e-sem-plano: sem plano da entrega o comando recusa sem gravar; diário ilegível também', () => {
    const semPlano = ambiente({ plano: null });
    const r = declarar(semPlano, 'recurso');
    assert.equal(r.rc, 1);
    assert.notEqual(r.j.erro, 'nao_implementado');
    assert.deepEqual(semPlano.tipos(), []);
  });
});

test('loop-espera-chaves-de-deps: o corpo só usa as chaves de `deps` que o despacho injeta', async () => {
  const usadas = new Set();
  const deps = new Proxy({ Falha, flags: {}, env: {}, agora: () => Date.now() }, { get: (alvo, k) => { usadas.add(String(k)); return alvo[k]; } });
  await assert.rejects(() => espera.esperar(deps, ['sobra'], {}), (e) => e.erro === 'uso');
  for (const k of usadas) assert.ok(['Falha', 'flags', 'env', 'agora'].includes(k), `chave de deps fora das 12: ${k}`);
});

