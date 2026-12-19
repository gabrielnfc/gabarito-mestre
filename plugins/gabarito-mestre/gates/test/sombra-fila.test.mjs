// GM-31 T8 (REQ-FIL-1, REQ-SOM-1, REQ-SES-1): a Sombra ligada ao item da fila. Tudo pelos CLIs reais (`sombra.mjs` e `loop.mjs`, processos filhos) e pelo diário em disco.
// SESSÃO REAL NUNCA: o `claude` falso (`test/fixtures/gm31/claude`) vai em primeiro no PATH e `GABARITO_ESTADO_DIR` é temporário; processo "claude" aberto aqui é um `node` com nome
// `claude-*`, com teto de vida, e é encerrado pelo teste, pelo pid.
// MUTAÇÕES PRESCRITAS: `test/mutacoes/gm31-t8.json` (T8a: vínculo, T8b: repergunta, T8c: fora da regra da dúvida, T8e: julgamento).
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { spawn, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import * as diario from '../dist/diario.js';
import * as V from '../dist/vaga.js';
import { promptSombra } from '../dist/sombra.js';
import { consultaAberta } from '../scripts/loop-fila.mjs';
import { AQUI, ambiente, bytesDoDiario, comOrigin, diffEm, novoTmp, proporArgs } from './_loop-cli-helpers.mjs';

const SOMBRA = join(AQUI, '..', 'scripts', 'sombra.mjs');
const FAKE_BIN = join(AQUI, 'fixtures', 'gm31');
const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const H = (c) => c.repeat(64);

const SPEC = '# Spec\n\n**REQ-A-1** regra A.\n\n**REQ-B-1** regra B.\n\n**REQ-C-1** regra C.\n';
const plano = (extra = {}) => ({
  entrega: 'GM-10',
  spec: 'docs/spec.md',
  tasks: [
    { id: 'T1', deps: [], arquivos: ['src/t1.txt'], reqs: ['REQ-A-1'] },
    { id: 'T2', deps: [], arquivos: ['src/t2.txt'], reqs: ['REQ-B-1'] },
    { id: 'T3', titulo: 'Terceira', deps: [], arquivos: ['src/t3.txt'], reqs: ['REQ-C-1'], ...extra },
  ],
});
/** Só a T1 e a T3: com 2 vagas as duas despacham juntas, e a T3 só fica de fora se algo a segura. */
const plano2 = () => ({ ...plano(), tasks: plano().tasks.filter((t) => t.id !== 'T2') });

/** O ambiente do `loop.mjs` com a spec do plano; o `claude` falso na frente do PATH e a pasta de estado das vagas temporária. */
function novo({ planoJson = plano(), spec = SPEC, config } = {}) {
  const amb = ambiente({ plano: planoJson, ...(config === undefined ? {} : { config }) });
  if (spec !== null) {
    mkdirSync(join(amb.dir, 'docs'), { recursive: true });
    writeFileSync(join(amb.dir, 'docs', 'spec.md'), spec);
  }
  const estado = novoTmp('sombra-fila-estado-');
  const fake = novoTmp('sombra-fila-fake-');
  const path = `${FAKE_BIN}:${amb.env.PATH}`;
  assert.equal(path.split(':').find((d) => existsSync(join(d, 'claude'))), FAKE_BIN, 'o primeiro claude do PATH tem de ser o falso: sessão real nunca em teste');
  amb.envSombra = { ...amb.env, PATH: path, GABARITO_ESTADO_DIR: estado, FAKE_CLAUDE_DIR: fake };
  return amb;
}

const rodarNode = (amb, script, args, env) => {
  const r = spawnSync(process.execPath, [script, ...args], { cwd: amb.dir, encoding: 'utf8', env });
  let j = null;
  try { j = JSON.parse(r.stdout.trim()); } catch { /* fica null */ }
  return { rc: r.status, j, out: r.stdout + r.stderr };
};
const sombra = (amb, args, extra = {}) => rodarNode(amb, SOMBRA, args, { ...amb.envSombra, ...extra });
const loop = (amb, args) => amb.cli(args, { extra: { PATH: amb.envSombra.PATH, GABARITO_ESTADO_DIR: amb.envSombra.GABARITO_ESTADO_DIR } });

let n = 0;
const BOA = { resposta: 'R curta', texto: 'texto inteiro da resposta', pergunta_enviesada: false, fontes: ['docs/spec.md:3'] };
const registrar = (amb, hash, obj) => {
  const arq = join(amb.tmpSistema, `resposta-${n++}.json`);
  writeFileSync(arq, typeof obj === 'string' ? obj : JSON.stringify(obj));
  return sombra(amb, ['registrar', hash, arq]);
};
const duvida = (amb, id, ...extra) => sombra(amb, ['perguntar', '--duvida', id, ...extra]);
const ok = (r, rotulo = '') => { assert.equal(r.rc, 0, `${rotulo} ${r.out}`); return r; };

const TECNICA = (task = 'T3', texto = 'qual biblioteca de datas?') => ['duvida.aberta', { texto, categoria: 'tecnica', opcoes: ['a', 'b'], task }];
const DONO = (task = 'T3', texto = 'posso cobrar o frete?') => ['duvida.aberta', { texto, categoria: 'regra_negocio', opcoes: ['sim', 'não'], task }];
const tipos = (amb, tipo) => amb.eventos().filter((e) => e.tipo === tipo);
const dadosDe = (amb, tipo) => tipos(amb, tipo).map((e) => e.dados);
const ultimaDe = (amb, n0 = 1) => amb.eventos().slice(-n0).map((e) => e.tipo);
const fila = (amb, ...extra) => ok(loop(amb, ['fila', 'listar', ...extra])).j.itens;
const proxima = (amb, ...extra) => ok(loop(amb, ['proxima', '--vivos', '0', ...extra]), 'proxima').j;
const itemDe = (amb, id) => fila(amb).find((i) => i.id === id);
const briefDe = (amb, r) => readFileSync(join(amb.dir, r.j.brief), 'utf8');
const brief = (amb, r) => briefDe(amb, r);

/** Uma `sessao.inicio` depois de tudo que já está no diário: o `/clear` da regente (conversa nova). */
function clear(amb, sessao) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
  const r = diario.append(amb.entregas, sessao, { ts: new Date().toISOString(), autor: 't@t', sessao, agente: 'orquestrador', tipo: 'sessao.inicio', dados: { origem: 'clear' } });
  assert.ok(r.ok && r.gravado === 'evento', JSON.stringify(r));
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
}

// ── o teto de rodadas (a mesma montagem de loop-fila.test.mjs) ───────────────────────────────────────────────────────────────────

const SHA = (k) => String(k).repeat(40).slice(0, 40);
const integrada = (t) => [['task.iniciada', { task: t, papel: 'implementador' }], ['task.concluida', { task: t, sha: SHA(1) }], ['task.iniciada', { task: t, papel: 'revisor' }],
  ['review.veredito', { task: t, veredito: 'APROVADO', rodada: 1, major: 0, blocker: 0 }], ['task.integrada', { task: t, sha: SHA(2) }]];
const aoTeto = (t, sha = 3) => [['task.iniciada', { task: t, papel: 'implementador' }], ['task.concluida', { task: t, sha: SHA(sha) }], ['task.iniciada', { task: t, papel: 'revisor' }],
  ['review.veredito', { task: t, veredito: 'REPROVADO', rodada: 1, major: 1, blocker: 0 }], ['task.iniciada', { task: t, papel: 'correcao' }], ['task.concluida', { task: t, sha: SHA(sha + 1) }],
  ['task.iniciada', { task: t, papel: 'revisor' }], ['review.veredito', { task: t, veredito: 'REPROVADO', rodada: 2, major: 1, blocker: 0 }]];
const LIBERA = { ...BOA, libera: true };
const noTeto = () => {
  const amb = novo();
  comOrigin(amb, { sombra: { libera_teto: true } });
  amb.semear([...integrada('T1'), ...integrada('T2'), ...aoTeto('T3')]);
  return amb;
};
const idDoVeredito = (amb) => { const e = tipos(amb, 'review.veredito').at(-1); return `${e.sessao}:${e.seq}`; };

// ── perguntar --duvida ──────────────────────────────────────────────────────────────────────────────────────────────────────────

describe('perguntar --duvida', () => {
  test('perguntar-duvida-vincula: a pergunta sai do diário, a âncora é task:<T> e a decisão fecha o item', () => {
    const amb = novo();
    amb.semear([TECNICA('T3')]);
    const p = ok(duvida(amb, 'loop:1'));
    const hash = sha256('task:T3\n0\nqual biblioteca de datas?');
    assert.equal(p.j.hash, hash, 'a âncora é task:T3 e o texto é o da dúvida');
    assert.equal(p.j.brief, `.harness/entregas/GM-10/sombra/${hash}.md`);
    assert.equal(p.j.prompt, promptSombra(p.j.brief));
    assert.equal(p.j.consultas, 1);
    assert.deepEqual(dadosDe(amb, 'sombra.consulta'), [{ pergunta_hash: hash, task: 'T3' }]);
    assert.deepEqual(dadosDe(amb, 'fila.consultada'), [{ item: 'loop:1', pergunta_hash: hash }]);
    const b = brief(amb, p);
    assert.match(b, /## Pergunta\n\n> qual biblioteca de datas\?/u);
    assert.match(b, /## Âncora\n\ntask:T3\n/u);
    assert.match(b, /## Dúvida do loop\n\n- dúvida: loop:1 \(task T3\)\n- categoria registrada: tecnica\n- opções do orquestrador: a \| b\n/u);
    assert.match(b, /## Task do plano\n\n- id: T3\n- titulo: Terceira\n/u);
    assert.match(b, /## Trecho REQ-C-1/u);
    assert.doesNotMatch(b, /Pergunta de categoria/u);
    // a decisão, ligada pela `fila.consultada`, fecha o item
    assert.equal(itemDe(amb, 'loop:1').etapa, 'registrar');
    ok(registrar(amb, hash, BOA));
    assert.equal(itemDe(amb, 'loop:1'), undefined, 'o item some');
    assert.deepEqual(fila(amb), []);
  });

  test('perguntar-duvida-sem-task-recusa: dúvida sem task (do dono ou nota antiga) não tem âncora; nada é gravado', () => {
    for (const evento of [['duvida.aberta', { texto: 'posso cobrar?', categoria: 'regra_negocio', opcoes: ['sim', 'não'] }], ['nota', { tipo: 'duvida', texto: 'qual o limite?', opcoes: ['10', '20'] }]]) {
      const amb = novo();
      amb.semear([evento]);
      const antes = bytesDoDiario(amb);
      for (const extra of [[], ['--categoria-errada']]) {
        const r = duvida(amb, 'loop:1', ...extra);
        assert.deepEqual([r.rc, r.j.erro], [1, 'duvida_sem_task'], `${evento[0]} ${extra}: ${r.out}`);
        assert.deepEqual(bytesDoDiario(amb), antes);
      }
      assert.deepEqual(readdirSync(join(amb.entregas)).filter((x) => x === 'sombra'), [], 'nenhum brief');
    }
  });

  test('duvida-do-dono-comum-recusa-e-categoria-passa: a pergunta comum é recusada; só --categoria-errada passa, com o hash próprio', () => {
    const amb = novo();
    amb.semear([DONO('T3')]);
    const antes = bytesDoDiario(amb);
    const comum = duvida(amb, 'loop:1');
    assert.deepEqual([comum.rc, comum.j.erro, comum.j.motivo], [1, 'item_do_dono', 'regra_negocio'], comum.out);
    assert.deepEqual(bytesDoDiario(amb), antes, 'nada gravado');
    const cat = ok(duvida(amb, 'loop:1', '--categoria-errada'));
    assert.equal(cat.j.hash, sha256('task:T3\n0\nposso cobrar o frete? [categoria da dúvida loop:1]'));
    const b = brief(amb, cat);
    assert.match(b, /## Dúvida do loop\n\n- dúvida: loop:1 \(task T3\)\n- categoria registrada: regra_negocio\n/u);
    assert.match(b, /### Pergunta de categoria\n\nNão responda a dúvida/u);
    assert.match(b, /`categoria_errada: true`/u);
    assert.deepEqual(dadosDe(amb, 'fila.consultada'), [{ item: 'loop:1', pergunta_hash: cat.j.hash }]);
  });

  test('categoria-errada-recusa: numa dúvida da Sombra, numa já passada ao dono por falha, e a dúvida inexistente ou fechada; nada é gravado', () => {
    const amb = novo();
    amb.semear([TECNICA('T3'), ['operacao.falhou', { comando: 'sombra perguntar loop:1', motivo: 'spec_ausente' }], ['operacao.falhou', { comando: 'sombra perguntar loop:1', motivo: 'spec_ausente' }]]);
    // 2 falhas: a dúvida técnica é do dono (sombra_falhou) e a categoria não tem o que perguntar
    assert.equal(itemDe(amb, 'loop:1').motivo, 'sombra_falhou');
    const antes = bytesDoDiario(amb);
    assert.equal(duvida(amb, 'loop:1', '--categoria-errada').j.erro, 'duvida_sem_categoria_a_perguntar');
    assert.equal(duvida(amb, 'loop:1').j.erro, 'item_do_dono', 'a comum também: 2 falhas');
    assert.deepEqual(bytesDoDiario(amb), antes);
    const outra = novo();
    outra.semear([TECNICA('T3')]);
    const a = duvida(outra, 'loop:1', '--categoria-errada');
    assert.deepEqual([a.rc, a.j.erro], [1, 'duvida_sem_categoria_a_perguntar'], 'dúvida da Sombra não tem categoria a perguntar');
    for (const id of ['loop:9', 'emendas:1']) assert.equal(duvida(outra, id).j.erro, 'duvida_inexistente', id);
    const p = ok(duvida(outra, 'loop:1'));
    ok(registrar(outra, p.j.hash, BOA));
    assert.equal(duvida(outra, 'loop:1').j.erro, 'duvida_inexistente', 'fechada pela decisão');
  });

  test('duvida-uso: exclusivo com --req, --task, --pergunta, --proposta e --libera-teto; forma do id; --categoria-errada só com --duvida (rc 2, nada gravado)', () => {
    const amb = novo();
    amb.semear([TECNICA('T3')]);
    const antes = bytesDoDiario(amb);
    const casos = [['--req', 'REQ-A-1'], ['--task', 'T3'], ['--pergunta', 'x?'], ['--proposta', '1'], ['--libera-teto']];
    for (const extra of casos) {
      const r = duvida(amb, 'loop:1', ...extra);
      assert.deepEqual([r.rc, r.j.erro], [2, 'uso'], `${extra}: ${r.out}`);
    }
    for (const id of ['x', 'loop:0', 'loop:', ':1', 'a b:1']) {
      const r = duvida(amb, id);
      assert.deepEqual([r.rc, r.j.erro], [2, 'argumento_invalido'], id);
    }
    const sem = sombra(amb, ['perguntar', '--task', 'T3', '--pergunta', 'x?', '--categoria-errada']);
    assert.deepEqual([sem.rc, sem.j.erro], [2, 'uso']);
    const repetida = sombra(amb, ['perguntar', '--duvida', 'loop:1', '--duvida', 'loop:1']);
    assert.deepEqual([repetida.rc, repetida.j.erro], [2, 'uso']);
    assert.deepEqual(bytesDoDiario(amb), antes, 'uso errado não grava nada');
  });
});

// ── a repergunta, as falhas e a consulta por chamada ─────────────────────────────────────────────────────────────────────────────

/** As 3 perguntas ligadas a item, cada uma com o jeito de pergunta e o item que a fila dá. */
const TRES = {
  duvida: { monta: () => { const amb = novo(); amb.semear([TECNICA('T3')]); return { amb, item: 'loop:1', args: ['perguntar', '--duvida', 'loop:1'], resp: BOA }; } },
  teto: { monta: () => { const amb = noTeto(); return { amb, item: idDoVeredito(amb), args: ['perguntar', '--task', 'T3', '--libera-teto'], resp: LIBERA }; } },
  proposta: {
    monta: () => {
      const amb = novo();
      ok(amb.cli(['emenda', 'propor', '--req', 'REQ-A-1', '--diff', diffEm(amb), '--fato', 'f', '--alternativa', 'a', '--evidencia', 'e', '--causa', 'regra_negocio']));
      return { amb, item: 'emendas:1', args: ['perguntar', '--req', 'REQ-A-1', '--pergunta', 'Julgar a emenda 1: aprovar ou rejeitar?', '--proposta', '1'], resp: { ...BOA, julgamento: 'aprovar' } };
    },
  },
};

describe('a pergunta de item grava 1 fila.consultada por chamada', () => {
  for (const [nome, { monta }] of Object.entries(TRES)) {
    test(`repergunta-grava-falha (${nome}): a 1ª vez grava consulta e vínculo; de novo sem decisão grava a falha antes do vínculo e devolve o mesmo prompt`, () => {
      const { amb, item, args } = monta();
      const a = ok(sombra(amb, args));
      assert.equal(tipos(amb, 'sombra.falhou').length, 0);
      assert.deepEqual(dadosDe(amb, 'fila.consultada'), [{ item, pergunta_hash: a.j.hash }]);
      assert.equal(tipos(amb, 'sombra.consulta').length, 1);
      const b = ok(sombra(amb, args));
      assert.equal(b.j.pendente, true);
      assert.deepEqual([b.j.hash, b.j.prompt, b.j.brief], [a.j.hash, a.j.prompt, a.j.brief], 'o mesmo prompt');
      assert.equal(tipos(amb, 'sombra.consulta').length, 1, 'a consulta é a mesma');
      assert.deepEqual(dadosDe(amb, 'sombra.falhou'), [{ pergunta_hash: a.j.hash, motivo: 'sem resposta' }]);
      assert.deepEqual(dadosDe(amb, 'fila.consultada'), [{ item, pergunta_hash: a.j.hash }, { item, pergunta_hash: a.j.hash }]);
      assert.deepEqual(amb.eventos().slice(-2).map((e) => e.tipo), ['sombra.falhou', 'fila.consultada'], 'a falha vem antes do vínculo novo');
    });
  }

  test('cache-liga-o-item: a decisão que já existe (pergunta avulsa) volta do cache e a fila.consultada a liga ao item, que fecha', () => {
    const amb = novo();
    amb.semear([TECNICA('T3')]);
    const avulsa = ok(sombra(amb, ['perguntar', '--task', 'T3', '--pergunta', 'qual biblioteca de datas?']));
    assert.deepEqual(dadosDe(amb, 'fila.consultada'), [], 'a pergunta avulsa não liga item');
    ok(registrar(amb, avulsa.j.hash, BOA));
    assert.equal(itemDe(amb, 'loop:1').etapa, 'perguntar', 'sem o vínculo a decisão não é do item');
    const c = ok(duvida(amb, 'loop:1'));
    assert.equal(c.j.cache, true);
    assert.equal(c.j.hash, avulsa.j.hash);
    assert.equal(tipos(amb, 'sombra.consulta').length, 1, 'nenhuma consulta nova');
    assert.deepEqual(dadosDe(amb, 'fila.consultada'), [{ item: 'loop:1', pergunta_hash: avulsa.j.hash }]);
    assert.equal(itemDe(amb, 'loop:1'), undefined, 'ligada, a decisão fecha o item');
  });

  test('cache-liga-o-item (teto e emenda): a chamada que volta do cache também grava 1 fila.consultada', () => {
    for (const nome of ['teto', 'proposta']) {
      const { amb, item, args, resp } = TRES[nome].monta();
      const a = ok(sombra(amb, args));
      ok(registrar(amb, a.j.hash, resp));
      const c = ok(sombra(amb, args));
      assert.equal(c.j.cache, true, nome);
      assert.deepEqual(dadosDe(amb, 'fila.consultada'), [{ item, pergunta_hash: a.j.hash }, { item, pergunta_hash: a.j.hash }], nome);
      assert.equal(tipos(amb, 'sombra.falhou').length, 0, `${nome}: com decisão não há falha`);
    }
  });

  test('pergunta-avulsa-igual: --req e --task sem item não gravam fila.consultada nem falha, nem na repergunta', () => {
    const amb = novo();
    for (let i = 0; i < 3; i++) ok(sombra(amb, ['perguntar', '--task', 'T3', '--pergunta', 'qual o limite?']));
    assert.deepEqual([tipos(amb, 'fila.consultada').length, tipos(amb, 'sombra.falhou').length, tipos(amb, 'sombra.consulta').length], [0, 0, 1]);
  });

  test('terceira-pergunta-recusa: a 2ª repergunta grava a 2ª falha e passa o item ao dono; depois nada é gravado', () => {
    const amb = novo();
    amb.semear([TECNICA('T3')]);
    const a = ok(duvida(amb, 'loop:1'));
    ok(duvida(amb, 'loop:1'));
    assert.equal(tipos(amb, 'sombra.falhou').length, 1);
    assert.equal(itemDe(amb, 'loop:1').responsavel, 'sombra', '1 falha: ainda é da Sombra');
    const c = duvida(amb, 'loop:1');
    assert.deepEqual([c.rc, c.j.erro], [1, 'item_do_dono'], c.out);
    assert.match(c.j.mensagem, /a Sombra não respondeu 2 vezes/u);
    assert.equal(c.j.motivo, 'a Sombra não respondeu 2 vezes');
    assert.equal(tipos(amb, 'sombra.falhou').length, 2, 'a 2ª falha fica no diário');
    assert.equal(tipos(amb, 'fila.consultada').length, 2, 'a 3ª pergunta não liga item');
    const dono = itemDe(amb, 'loop:1');
    assert.deepEqual([dono.responsavel, dono.motivo], ['dono', 'sombra_falhou']);
    const antes = bytesDoDiario(amb);
    const d = duvida(amb, 'loop:1');
    assert.deepEqual([d.rc, d.j.erro], [1, 'item_do_dono']);
    assert.deepEqual(bytesDoDiario(amb), antes, 'já com 2 falhas, nada é gravado');
    assert.equal(a.j.hash, c.j.hash ?? a.j.hash);
  });

  test('terceira-pergunta-recusa (teto e emenda): o mesmo vale para o item do teto e o da emenda', () => {
    for (const nome of ['teto', 'proposta']) {
      const { amb, args } = TRES[nome].monta();
      ok(sombra(amb, args));
      ok(sombra(amb, args));
      const c = sombra(amb, args);
      assert.deepEqual([c.rc, c.j.erro], [1, 'item_do_dono'], `${nome}: ${c.out}`);
      const antes = bytesDoDiario(amb);
      assert.equal(sombra(amb, args).j.erro, 'item_do_dono');
      assert.deepEqual(bytesDoDiario(amb), antes, nome);
    }
  });

  test('terceira-pergunta-recusa (falha de comando): 2 operacao.falhou do item e uma pergunta aberta: a recusa vem antes de gravar falha, consulta ou brief', () => {
    for (const nome of ['teto', 'proposta']) {
      const { amb, item, args } = TRES[nome].monta();
      ok(sombra(amb, args));
      amb.semear([['operacao.falhou', { comando: `sombra perguntar ${item}`, motivo: 'spec_ausente' }], ['operacao.falhou', { comando: `sombra perguntar ${item}`, motivo: 'spec_ausente' }]]);
      const antes = bytesDoDiario(amb);
      const r = sombra(amb, args);
      assert.deepEqual([r.rc, r.j.erro], [1, 'item_do_dono'], `${nome}: ${r.out}`);
      assert.deepEqual(bytesDoDiario(amb), antes, `${nome}: já com 2 falhas, nada é gravado (nem a falha da pergunta aberta)`);
    }
    // a dúvida (a fila a dá ao dono) também não grava
    const amb = novo();
    amb.semear([TECNICA('T3')]);
    ok(duvida(amb, 'loop:1'));
    amb.semear([['operacao.falhou', { comando: 'sombra perguntar loop:1', motivo: 'x' }], ['operacao.falhou', { comando: 'sombra perguntar loop:1', motivo: 'x' }]]);
    const antes = bytesDoDiario(amb);
    assert.equal(duvida(amb, 'loop:1').j.erro, 'item_do_dono');
    assert.deepEqual(bytesDoDiario(amb), antes);
  });

  test('interrompida-uma-vez-segue-com-a-sombra: /clear antes da resposta conta 1 falha e o item segue da Sombra; só a 2ª interrupção o leva ao dono', () => {
    const amb = novo();
    amb.semear([TECNICA('T3')]);
    ok(duvida(amb, 'loop:1'));
    clear(amb, 'S2');
    const p1 = ok(loop(amb, ['proxima', '--vivos', '1', '--sessao', 'S2'])).j;
    const i1 = p1.acao.itens[0];
    assert.deepEqual([p1.acao.tipo, i1.etapa, i1.aguardando], ['resolver', 'perguntar', false], 'conversa nova: a pergunta se refaz');
    const b = ok(duvida(amb, 'loop:1', '--sessao', 'S2'));
    assert.equal(tipos(amb, 'sombra.falhou').length, 1, 'conta 1 falha');
    assert.equal(itemDe(amb, 'loop:1').responsavel, 'sombra');
    // a resposta fecha o item
    ok(registrar(amb, b.j.hash, BOA));
    assert.equal(itemDe(amb, 'loop:1'), undefined);
    // a 2ª interrupção, em outra dúvida: vai ao dono, com o motivo
    const outra = novo();
    outra.semear([TECNICA('T3')]);
    ok(duvida(outra, 'loop:1'));
    clear(outra, 'S2');
    ok(duvida(outra, 'loop:1', '--sessao', 'S2'));
    clear(outra, 'S3');
    const c = duvida(outra, 'loop:1', '--sessao', 'S3');
    assert.deepEqual([c.rc, c.j.erro, c.j.motivo], [1, 'item_do_dono', 'a Sombra não respondeu 2 vezes'], c.out);
    assert.deepEqual([itemDe(outra, 'loop:1').responsavel, itemDe(outra, 'loop:1').motivo], ['dono', 'sombra_falhou']);
  });

  test('sombra-negada-volta-depois-do-clear: pergunta feita, Agent da Sombra negado e /clear: o item volta a resolver, não fica aguardando', () => {
    for (const nome of ['duvida', 'teto']) {
      const { amb, item, args } = TRES[nome].monta();
      ok(sombra(amb, args));
      // mesma conversa, agente vivo: aguarda
      const antes = ok(loop(amb, ['proxima', '--vivos', '1'])).j;
      assert.notEqual(antes.acao.tipo, 'resolver', `${nome}: com o agente vivo na mesma conversa a pergunta aguarda`);
      clear(amb, 'S2');
      const depois = ok(loop(amb, ['proxima', '--vivos', '1', '--sessao', 'S2'])).j;
      assert.equal(depois.acao.tipo, 'resolver', `${nome}: ${JSON.stringify(depois.acao)}`);
      const i = depois.acao.itens.find((x) => x.id === item);
      assert.deepEqual([i.etapa, i.aguardando], ['perguntar', false], nome);
    }
  });
});

// ── registrar ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────

describe('registrar de pergunta ligada a item', () => {
  /** Um registrar com resposta recusada: 1 sombra.falhou, nenhum arquivo, nenhuma decisão. */
  const recusa = (amb, hash, resposta, erro) => {
    const arquivos = existsSync(join(amb.entregas, 'sombra')) ? readdirSync(join(amb.entregas, 'sombra')).sort() : [];
    const antes = tipos(amb, 'sombra.falhou').length;
    const r = typeof resposta === 'function' ? resposta() : registrar(amb, hash, resposta);
    assert.deepEqual([r.rc, r.j.erro], [1, erro], r.out);
    assert.equal(tipos(amb, 'sombra.falhou').length, antes + 1, `${erro}: 1 falha por tentativa`);
    assert.deepEqual(tipos(amb, 'sombra.falhou').at(-1).dados, { pergunta_hash: hash, motivo: `resposta recusada: ${erro}` });
    assert.equal(tipos(amb, 'decisao.sombra').length, 0, 'nenhuma decisão');
    assert.deepEqual(existsSync(join(amb.entregas, 'sombra')) ? readdirSync(join(amb.entregas, 'sombra')).sort() : [], arquivos, 'nenhum arquivo escrito');
    return r;
  };

  test('registrar-invalida-grava-1-falha: cada recusa do conteúdo da resposta grava 1 falha, nunca 2, e a repergunta depois não grava outra', () => {
    const amb = novo();
    amb.semear([TECNICA('T3')]);
    const p = ok(duvida(amb, 'loop:1'));
    const h = p.j.hash;
    const arqLixo = join(amb.tmpSistema, 'lixo.json');
    writeFileSync(arqLixo, '{nao é json');
    const casos = [
      ['resposta_ausente', () => sombra(amb, ['registrar', h, join(amb.tmpSistema, 'nao-existe.json')])],
      ['resposta_invalida', () => sombra(amb, ['registrar', h, arqLixo])],
      ['resposta_invalida', { ...BOA, texto: '' }],
      ['resposta_longa', { ...BOA, resposta: 'x'.repeat(1001) }],
      ['segredo_na_resposta', { ...BOA, texto: `chave ${'AKIA'}${'IOSFODNN7EXAMPLE'}` }],
      ['sem_fonte', { resposta: 'R', texto: 'T', pergunta_enviesada: false }],
      ['libera_fora_da_liberacao', { ...BOA, libera: true }],
      ['substitui_inexistente', { ...BOA, substitui: { sessao: 'x', seq: 99 } }],
    ];
    // a regra de 1 por tentativa: a falha só conta enquanto a pergunta está sem decisão e sem falha depois da consulta
    let primeira = true;
    for (const [erro, resposta] of casos) {
      if (primeira) { recusa(amb, h, resposta, erro); primeira = false; continue; }
      // depois da 1ª falha, a mesma pergunta não ganha outra; o erro segue o mesmo e nada é escrito
      const r = typeof resposta === 'function' ? resposta() : registrar(amb, h, resposta);
      assert.deepEqual([r.rc, r.j.erro], [1, erro], r.out);
      assert.equal(tipos(amb, 'sombra.falhou').length, 1, `${erro}: nunca 2 para a mesma tentativa sem pergunta nova`);
    }
    assert.equal(tipos(amb, 'decisao.sombra').length, 0);
    // a repergunta (nova tentativa) liga o item e, como já há falha depois da consulta, não grava a 2ª
    ok(duvida(amb, 'loop:1'));
    assert.equal(tipos(amb, 'sombra.falhou').length, 1);
  });

  test('registrar-invalida-grava-1-falha (cada código): cada recusa da lista grava a falha da pergunta de item, em uma pergunta nova', () => {
    const casos = [
      ['resposta_invalida', (arq) => ({ ...BOA, texto: ' ' }), null],
      ['resposta_longa', () => ({ ...BOA, resposta: 'y'.repeat(1001) }), null],
      ['segredo_na_resposta', () => ({ ...BOA, resposta: `chave ${'AKIA'}${'IOSFODNN7EXAMPLE'}` }), null],
      ['sem_fonte', () => ({ resposta: 'R', texto: 'T', pergunta_enviesada: false }), null],
      ['libera_fora_da_liberacao', () => ({ ...BOA, libera: true }), null],
      ['substitui_inexistente', () => ({ ...BOA, substitui: { sessao: 'x', seq: 99 } }), null],
      ['resposta_ausente', null, 'ausente'],
    ];
    for (const [erro, monta, modo] of casos) {
      const amb = novo();
      amb.semear([TECNICA('T3')]);
      const h = ok(duvida(amb, 'loop:1')).j.hash;
      recusa(amb, h, modo === 'ausente' ? () => sombra(amb, ['registrar', h, join(amb.tmpSistema, 'sem.json')]) : monta(), erro);
    }
    // emenda_seq_inexistente: pergunta de emenda com fora_da_regra e a emenda errada
    const { amb, args } = TRES.proposta.monta();
    const h = ok(sombra(amb, args)).j.hash;
    recusa(amb, h, { ...BOA, fora_da_regra: true, emenda_seq: 99, julgamento: 'rejeitar' }, 'emenda_seq_inexistente');
  });

  test('registrar-invalida-sem-item-nao-grava-falha: pergunta avulsa, hash sem consulta e uso errado não deixam falha da Sombra', () => {
    const amb = novo();
    const avulsa = ok(sombra(amb, ['perguntar', '--task', 'T3', '--pergunta', 'qual o limite?']));
    assert.equal(registrar(amb, avulsa.j.hash, { ...BOA, texto: '' }).j.erro, 'resposta_invalida');
    assert.equal(registrar(amb, H('a'), BOA).j.erro, 'sem_consulta');
    assert.equal(registrar(amb, H('a'), { ...BOA, texto: '' }).j.erro, 'resposta_invalida', 'sem consulta não há a quem atribuir');
    const uso = sombra(amb, ['registrar', 'x', 'y.json']);
    assert.deepEqual([uso.rc, uso.j.erro], [2, 'argumento_invalido']);
    assert.equal(tipos(amb, 'sombra.falhou').length, 0);
  });

  test('registrar-fora-da-regra-da-duvida: a dúvida fora da regra dispensa a emenda e volta ao dono; com emenda_seq é recusada', () => {
    const amb = novo();
    amb.semear([TECNICA('T3')]);
    const h = ok(duvida(amb, 'loop:1')).j.hash;
    const com = registrar(amb, h, { resposta: 'sem fonte', texto: 't', pergunta_enviesada: false, fora_da_regra: true, emenda_seq: 1 });
    assert.deepEqual([com.rc, com.j.erro], [1, 'resposta_invalida']);
    assert.match(com.j.mensagem, /emenda_seq/u);
    const r = ok(registrar(amb, h, { resposta: 'sem fonte', texto: 't', pergunta_enviesada: false, fora_da_regra: true }));
    assert.equal(r.j.evento.fora_da_regra, true);
    assert.equal('emenda_seq' in r.j.evento, false);
    const d = tipos(amb, 'decisao.sombra').at(-1).dados;
    assert.deepEqual([d.fora_da_regra, d.emenda_seq, d.task], [true, undefined, 'T3']);
    const item = itemDe(amb, 'loop:1');
    assert.deepEqual([item.responsavel, item.motivo], ['dono', 'fora_da_regra']);
  });

  test('registrar-fora-da-regra-sem-duvida-igual: fora do item de dúvida o emenda_seq segue exigido (REQ, task com reqs e pergunta de emenda)', () => {
    const amb = novo();
    const avulsa = ok(sombra(amb, ['perguntar', '--req', 'REQ-A-1', '--pergunta', 'regra nova?'])).j.hash;
    const sem = registrar(amb, avulsa, { resposta: 'sem fonte', texto: 't', pergunta_enviesada: false, fora_da_regra: true });
    assert.deepEqual([sem.rc, sem.j.erro], [1, 'emenda_seq_inexistente'], sem.out);
    const porTask = ok(sombra(amb, ['perguntar', '--task', 'T3', '--pergunta', 'regra da task?'])).j.hash;
    assert.equal(registrar(amb, porTask, { resposta: 'sem fonte', texto: 't', pergunta_enviesada: false, fora_da_regra: true }).j.erro, 'emenda_seq_inexistente');
    ok(amb.cli(['emenda', 'propor', '--req', 'REQ-A-1', '--diff', diffEm(amb), '--fato', 'f', '--alternativa', 'a', '--evidencia', 'e', '--causa', 'regra_negocio']));
    assert.equal(registrar(amb, avulsa, { resposta: 'sem fonte', texto: 't', pergunta_enviesada: false, fora_da_regra: true, emenda_seq: 1 }).rc, 0);
    // a pergunta de emenda é de item, mas não é de dúvida: segue exigindo
    const emenda = ok(sombra(amb, ['perguntar', '--req', 'REQ-A-1', '--pergunta', 'Julgar a emenda 1?', '--proposta', '1'])).j.hash;
    const semSeq = registrar(amb, emenda, { resposta: 'sem fonte', texto: 't', pergunta_enviesada: false, fora_da_regra: true });
    assert.deepEqual([semSeq.rc, semSeq.j.erro], [1, 'emenda_seq_inexistente'], semSeq.out);
    assert.equal(registrar(amb, emenda, { resposta: 'sem fonte', texto: 't', pergunta_enviesada: false, fora_da_regra: true, emenda_seq: 1 }).rc, 0, 'fora da regra dispensa o julgamento');
  });

  test('categoria-errada-recategoriza: true grava a decisão e depois duvida.recategorizada; false não; o campo é obrigatório na pergunta de categoria e só nela', () => {
    for (const valor of [true, false]) {
      const amb = novo();
      amb.semear([DONO('T3')]);
      const h = ok(duvida(amb, 'loop:1', '--categoria-errada')).j.hash;
      const sem = registrar(amb, h, BOA);
      assert.deepEqual([sem.rc, sem.j.erro], [1, 'resposta_invalida'], 'ausente');
      assert.match(sem.j.mensagem, /categoria_errada/u);
      assert.equal(registrar(amb, h, { ...BOA, categoria_errada: 'sim' }).j.erro, 'resposta_invalida', 'texto não é booleano');
      assert.equal(tipos(amb, 'decisao.sombra').length, 0);
      ok(registrar(amb, h, { ...BOA, categoria_errada: valor }));
      assert.equal(tipos(amb, 'decisao.sombra').at(-1).dados.categoria_errada, valor, 'a decisão leva o campo');
      if (valor) {
        const ev = amb.eventos().slice(-2);
        assert.deepEqual(ev.map((e) => e.tipo), ['decisao.sombra', 'duvida.recategorizada'], 'a decisão vem antes da recategorização');
        assert.deepEqual(ev[1].dados, { duvida: 'loop:1', pergunta_hash: h, categoria: 'tecnica' });
      } else {
        assert.equal(tipos(amb, 'duvida.recategorizada').length, 0, 'false não recategoriza');
        const item = itemDe(amb, 'loop:1');
        assert.deepEqual([item.responsavel, item.motivo], ['dono', 'regra_negocio'], 'a dúvida segue com o dono');
      }
    }
    // só a pergunta de categoria aceita o campo: a comum de dúvida, a avulsa, a de emenda e a de teto recusam
    const amb = novo();
    amb.semear([TECNICA('T3')]);
    const comum = ok(duvida(amb, 'loop:1')).j.hash;
    const a = registrar(amb, comum, { ...BOA, categoria_errada: true });
    assert.deepEqual([a.rc, a.j.erro], [1, 'resposta_invalida']);
    assert.match(a.j.mensagem, /categoria_errada/u);
    const avulsa = ok(sombra(amb, ['perguntar', '--task', 'T3', '--pergunta', 'qual o limite?'])).j.hash;
    assert.equal(registrar(amb, avulsa, { ...BOA, categoria_errada: false }).j.erro, 'resposta_invalida');
    assert.equal(tipos(amb, 'duvida.recategorizada').length, 0);
  });

  test('categoria-errada-versao-da-ancora: a emenda aprovada antes ou depois da pergunta de categoria não faz a resposta perder o campo', () => {
    const amb = novo();
    amb.semear([DONO('T3')]);
    let ms = 0;
    const aprova = () => {
      ok(amb.cli(proporArgs(amb, { req: 'REQ-C-1' })));
      const prop = tipos(amb, 'emenda.proposta').at(-1);
      const r = diario.append(amb.entregas, 'loop', { ts: new Date(Date.now() + (ms += 1000)).toISOString(), autor: 't@t', sessao: 'loop', agente: 'orquestrador', tipo: 'spec.emendada', dados: { proposta_seq: prop.seq, origem: 'dono' } });
      assert.ok(r.ok, JSON.stringify(r));
    };
    aprova(); // a versão da âncora já não é 0 quando a pergunta é feita
    const cat = ok(duvida(amb, 'loop:1', '--categoria-errada'));
    assert.notEqual(cat.j.hash, sha256('task:T3\n0\nposso cobrar o frete? [categoria da dúvida loop:1]'), 'a versão entra no hash');
    aprova(); // e muda de novo depois dela
    ok(registrar(amb, cat.j.hash, { ...BOA, categoria_errada: true }));
    assert.equal(tipos(amb, 'duvida.recategorizada').length, 1);
  });

  test('recategorizada-ponta-a-ponta: dúvida do dono → --categoria-errada → true → a pergunta comum devolve prompt (não cache) → decisão → o item some e a task é solta', () => {
    const amb = novo({ planoJson: plano2() });
    amb.semear([DONO('T3')]);
    const dispara = () => proxima(amb).acao;
    const antes = dispara();
    const tasksDe = (a) => (a.junto ?? a).itens.filter((i) => i.papel === 'implementador').map((i) => i.task);
    assert.ok(!tasksDe(antes).includes('T3'), 'dúvida aberta segura a T3');
    const cat = ok(duvida(amb, 'loop:1', '--categoria-errada'));
    ok(registrar(amb, cat.j.hash, { ...BOA, categoria_errada: true }));
    const volta = itemDe(amb, 'loop:1');
    assert.deepEqual([volta.responsavel, volta.etapa, volta.comando], ['sombra', 'perguntar', 'sombra.mjs perguntar --duvida loop:1']);
    const comum = ok(duvida(amb, 'loop:1'));
    assert.equal(comum.j.cache, undefined, 'a pergunta comum é outra: devolve prompt, não cache');
    assert.ok(comum.j.prompt);
    assert.notEqual(comum.j.hash, cat.j.hash);
    const rec = tipos(amb, 'duvida.recategorizada').at(-1);
    assert.equal(comum.j.hash, sha256(`task:T3\n0\nposso cobrar o frete? [recategorizada em loop:${rec.seq}]`), 'o hash leva a recategorização');
    ok(registrar(amb, comum.j.hash, BOA));
    assert.equal(itemDe(amb, 'loop:1'), undefined, 'o item some');
    assert.ok(tasksDe(dispara()).includes('T3'), 'a task é solta');
    // outra recategorização não existe para a mesma dúvida: ela já é da Sombra
    assert.equal(duvida(amb, 'loop:1', '--categoria-errada').j.erro, 'duvida_inexistente');
  });

  test('categoria-false-repetida: a resposta false e a mesma pergunta de novo (cache) não abrem consulta nem tiram a dúvida do dono; a da Sombra não aceita a pergunta', () => {
    const amb = novo();
    amb.semear([DONO('T3')]);
    const h = ok(duvida(amb, 'loop:1', '--categoria-errada')).j.hash;
    ok(registrar(amb, h, { ...BOA, categoria_errada: false }));
    const c = ok(duvida(amb, 'loop:1', '--categoria-errada'));
    assert.equal(c.j.cache, true, 'a mesma pergunta volta do cache');
    assert.equal(tipos(amb, 'fila.consultada').length, 2);
    const item = itemDe(amb, 'loop:1');
    assert.deepEqual([item.responsavel, item.motivo], ['dono', 'regra_negocio'], 'a decisão false não fecha nem recategoriza');
    assert.equal(consultaAberta(amb.eventos(), item), false, 'consulta repetida depois da decisão do mesmo hash não é pergunta aberta');
    assert.equal(duvida(amb, 'loop:1').j.erro, 'item_do_dono', 'a pergunta comum segue recusada');
    // a dúvida da Sombra, onde essa repetição abriria consulta falsa, não recebe a pergunta de categoria (o caso é inalcançável)
    const sombraAmb = novo();
    sombraAmb.semear([TECNICA('T3')]);
    assert.equal(duvida(sombraAmb, 'loop:1', '--categoria-errada').j.erro, 'duvida_sem_categoria_a_perguntar');
    assert.equal(tipos(sombraAmb, 'fila.consultada').length, 0);
  });

  test('recategorizada-ponta-a-ponta (técnica fora da regra): a dúvida técnica que deu fora_da_regra e foi ao dono também volta à Sombra pela categoria', () => {
    const amb = novo();
    amb.semear([TECNICA('T3')]);
    const h = ok(duvida(amb, 'loop:1')).j.hash;
    ok(registrar(amb, h, { resposta: 'sem fonte', texto: 't', pergunta_enviesada: false, fora_da_regra: true }));
    assert.equal(itemDe(amb, 'loop:1').responsavel, 'dono');
    assert.equal(duvida(amb, 'loop:1').j.erro, 'item_do_dono');
    const cat = ok(duvida(amb, 'loop:1', '--categoria-errada'));
    assert.equal(cat.j.hash, sha256('task:T3\n0\nqual biblioteca de datas? [categoria da dúvida loop:1]'));
    assert.match(brief(amb, cat), /categoria registrada: tecnica/u);
    ok(registrar(amb, cat.j.hash, { ...BOA, categoria_errada: true }));
    assert.equal(itemDe(amb, 'loop:1').responsavel, 'sombra', 'a decisão fora_da_regra de antes não vale depois da recategorização');
    const comum = ok(duvida(amb, 'loop:1'));
    assert.equal(comum.j.cache, undefined);
    ok(registrar(amb, comum.j.hash, BOA));
    assert.equal(itemDe(amb, 'loop:1'), undefined);
  });
});

// ── a emenda: o julgamento é campo, nunca texto ──────────────────────────────────────────────────────────────────────────────────

describe('pergunta de emenda', () => {
  const montaEmenda = () => {
    const amb = novo();
    comOrigin(amb, { sombra: { julga_emendas: true } });
    ok(amb.cli(proporArgs(amb)));
    return amb;
  };
  const PERGUNTA = ['perguntar', '--req', 'REQ-A-1', '--proposta', '1', '--pergunta', 'Julgar a emenda 1: aprovar ou rejeitar?'];

  test('emenda-exige-julgamento: ausente e inválido recusam antes de gravar; fora de emenda o campo é recusado; fora_da_regra dispensa', () => {
    const amb = montaEmenda();
    const h = ok(sombra(amb, PERGUNTA)).j.hash;
    const arquivos = () => (existsSync(join(amb.entregas, 'sombra')) ? readdirSync(join(amb.entregas, 'sombra')).sort() : []);
    const antes = arquivos();
    const ausente = registrar(amb, h, BOA);
    assert.deepEqual([ausente.rc, ausente.j.erro], [1, 'resposta_invalida'], ausente.out);
    assert.match(ausente.j.mensagem, /julgamento/u);
    for (const ruim of ['talvez', '', 'Aprovar', 5, null, ['aprovar']]) {
      const r = registrar(amb, h, { ...BOA, julgamento: ruim });
      assert.deepEqual([r.rc, r.j.erro], [1, 'resposta_invalida'], JSON.stringify(ruim));
      assert.match(r.j.mensagem, /julgamento/u);
    }
    assert.deepEqual(arquivos(), antes, 'nenhum arquivo escrito');
    assert.equal(tipos(amb, 'decisao.sombra').length, 0);
    // fora de emenda: dúvida, avulsa e teto recusam o campo
    const avulsa = ok(sombra(amb, ['perguntar', '--task', 'T3', '--pergunta', 'qual o limite?'])).j.hash;
    const f = registrar(amb, avulsa, { ...BOA, julgamento: 'aprovar' });
    assert.deepEqual([f.rc, f.j.erro], [1, 'resposta_invalida']);
    assert.match(f.j.mensagem, /julgamento/u);
    const duv = novo();
    duv.semear([TECNICA('T3')]);
    const hd = ok(duvida(duv, 'loop:1')).j.hash;
    assert.equal(registrar(duv, hd, { ...BOA, julgamento: 'rejeitar' }).j.erro, 'resposta_invalida');
    const teto = noTeto();
    const ht = ok(sombra(teto, ['perguntar', '--task', 'T3', '--libera-teto'])).j.hash;
    assert.equal(registrar(teto, ht, { ...LIBERA, julgamento: 'aprovar' }).j.erro, 'resposta_invalida');
    // com fora_da_regra dispensa o julgamento (e a decisão volta ao dono)
    const dono = ok(registrar(amb, h, { resposta: 'sem fonte', texto: 't', pergunta_enviesada: false, fora_da_regra: true, emenda_seq: 1 }));
    assert.equal('julgamento' in dono.j.evento, false);
    // com julgamento válido grava o campo
    const amb2 = montaEmenda();
    const h2 = ok(sombra(amb2, PERGUNTA)).j.hash;
    const bom = ok(registrar(amb2, h2, { ...BOA, julgamento: 'aprovar' }));
    assert.equal(bom.j.evento.julgamento, 'aprovar');
    assert.equal(tipos(amb2, 'decisao.sombra').at(-1).dados.julgamento, 'aprovar');
  });

  test('emenda-rejeitada-ponta-a-ponta: "Não aprovar" com julgamento rejeitar → proxima traz `emenda julgar 1 rejeitar` → a proposta fica rejeitada', () => {
    const amb = montaEmenda();
    const p1 = proxima(amb);
    const item = p1.acao.itens.find((i) => i.id === 'emendas:1');
    assert.deepEqual([item.responsavel, item.etapa], ['sombra', 'perguntar']);
    const h = ok(sombra(amb, PERGUNTA)).j.hash;
    ok(registrar(amb, h, { resposta: 'Não aprovar: a spec já cobre', texto: 'Não aprovar: a spec já cobre o caso', pergunta_enviesada: false, fontes: ['docs/spec.md:3'], julgamento: 'rejeitar' }));
    const p2 = proxima(amb);
    const exec = p2.acao.itens.find((i) => i.id === 'emendas:1');
    assert.deepEqual([exec.etapa, exec.comando], ['executar', 'loop.mjs emenda julgar 1 rejeitar'], 'o comando sai do campo, não do texto');
    ok(loop(amb, ['emenda', 'julgar', '1', 'rejeitar']));
    assert.equal(tipos(amb, 'emenda.rejeitada').length, 1);
    assert.equal(tipos(amb, 'spec.emendada').length, 0);
    assert.equal(itemDe(amb, 'emendas:1'), undefined, 'o item some');
  });

  test('emenda-aprovada-pelo-campo: o texto diz "rejeitar" e o campo diz aprovar: o comando é o do campo', () => {
    const amb = montaEmenda();
    const h = ok(sombra(amb, PERGUNTA)).j.hash;
    ok(registrar(amb, h, { resposta: 'Rejeitar seria o caminho fácil, mas aprovo', texto: 'rejeitar rejeitar', pergunta_enviesada: false, fontes: ['docs/spec.md:3'], julgamento: 'aprovar' }));
    assert.equal(itemDe(amb, 'emendas:1').comando, 'loop.mjs emenda julgar 1 aprovar');
  });

  test('brief-da-emenda-pede-o-julgamento: o brief da proposta diz que o campo é obrigatório', () => {
    const amb = montaEmenda();
    const r = ok(sombra(amb, PERGUNTA));
    assert.match(brief(amb, r), /### Julgamento\n\nDiga no campo `julgamento` da resposta, `aprovar` ou `rejeitar`: é obrigatório/u);
  });
});

// ── a ordem do tempo, não a do arquivo ───────────────────────────────────────────────────────────────────────────────────────────

describe('a ordem do tempo', () => {
  const forja = (amb, sessao, ts, tipo, dados) => {
    const r = diario.append(amb.entregas, sessao, { ts, autor: 't@t', sessao, agente: 'orquestrador', tipo, dados });
    assert.ok(r.ok && r.gravado === 'evento', JSON.stringify(r));
    return `${sessao}:${amb.eventos().filter((e) => e.sessao === sessao).at(-1).seq}`;
  };
  const instante = (ms) => new Date(Date.parse('2026-12-01T00:00:00Z') + ms).toISOString();

  test('item-do-teto-pela-ordem-do-tempo: o último veredito no tempo, mesmo quando o arquivo dele vem antes na lista', () => {
    const amb = novo();
    comOrigin(amb, { sombra: { libera_teto: true } });
    let ms = 0;
    const L = (tipo, dados) => forja(amb, 'loop', instante((ms += 1000)), tipo, dados);
    L('task.iniciada', { task: 'T3', papel: 'implementador' });
    L('task.concluida', { task: 'T3', sha: SHA(3) });
    L('task.iniciada', { task: 'T3', papel: 'revisor' });
    const r1 = L('review.veredito', { task: 'T3', veredito: 'REPROVADO', rodada: 1, major: 1, blocker: 0 });
    L('task.iniciada', { task: 'T3', papel: 'correcao' });
    L('task.concluida', { task: 'T3', sha: SHA(4) });
    L('task.iniciada', { task: 'T3', papel: 'revisor' });
    // o veredito do teto é de OUTRA sessão, com o nome que vem antes na lista de arquivos e o instante depois
    const r2 = forja(amb, 'a-sessao', instante((ms += 1000)), 'review.veredito', { task: 'T3', veredito: 'REPROVADO', rodada: 2, major: 1, blocker: 0 });
    assert.notEqual(r1, r2);
    const p = ok(sombra(amb, ['perguntar', '--task', 'T3', '--libera-teto']));
    assert.deepEqual(dadosDe(amb, 'fila.consultada'), [{ item: r2, pergunta_hash: p.j.hash }], 'o item é o veredito do teto, não o último arquivo');
    assert.equal(itemDe(amb, r2).etapa, 'registrar');
    // e o oposto: o veredito mais novo no arquivo que vem DEPOIS na lista
    const outra = novo();
    comOrigin(outra, { sombra: { libera_teto: true } });
    let m2 = 0;
    const L2 = (tipo, dados) => forja(outra, 'a-sessao', instante((m2 += 1000)), tipo, dados);
    for (const [tipo, dados] of [['task.iniciada', { task: 'T3', papel: 'implementador' }], ['task.concluida', { task: 'T3', sha: SHA(3) }], ['task.iniciada', { task: 'T3', papel: 'revisor' }],
      ['review.veredito', { task: 'T3', veredito: 'REPROVADO', rodada: 1, major: 1, blocker: 0 }], ['task.iniciada', { task: 'T3', papel: 'correcao' }], ['task.concluida', { task: 'T3', sha: SHA(4) }],
      ['task.iniciada', { task: 'T3', papel: 'revisor' }]]) L2(tipo, dados);
    const novoVeredito = forja(outra, 'zeta', instante((m2 += 1000)), 'review.veredito', { task: 'T3', veredito: 'REPROVADO', rodada: 2, major: 1, blocker: 0 });
    const q = ok(sombra(outra, ['perguntar', '--task', 'T3', '--libera-teto']));
    assert.deepEqual(dadosDe(outra, 'fila.consultada'), [{ item: novoVeredito, pergunta_hash: q.j.hash }]);
  });

  test('item-do-hash-pela-ordem-do-tempo: o vínculo mais novo no tempo decide de que é a resposta, nos 2 sentidos', () => {
    // a mesma pergunta ligada a uma dúvida e a uma emenda: vale a última no tempo (emenda ⇒ exige `julgamento`; dúvida ⇒ o campo é recusado)
    const monta = (sessaoDuvida, sessaoEmenda) => {
      const amb = novo();
      amb.semear([TECNICA('T3')]);
      ok(amb.cli(['emenda', 'propor', '--req', 'REQ-A-1', '--diff', diffEm(amb), '--fato', 'f', '--alternativa', 'a', '--evidencia', 'e', '--causa', 'regra_negocio']));
      const h = H('c');
      forja(amb, 'loop', instante(1000), 'sombra.consulta', { pergunta_hash: h, task: 'T3' });
      return { amb, h, duvidaEm: (ms) => forja(amb, sessaoDuvida, instante(ms), 'fila.consultada', { item: 'loop:1', pergunta_hash: h }), emendaEm: (ms) => forja(amb, sessaoEmenda, instante(ms), 'fila.consultada', { item: 'emendas:1', pergunta_hash: h }) };
    };
    // a emenda é a mais nova no tempo e o arquivo dela vem ANTES na lista ('a-sessao' < 'loop'): é pergunta de emenda
    const a = monta('loop', 'a-sessao');
    a.duvidaEm(2000);
    a.emendaEm(3000);
    const semJulgamento = registrar(a.amb, a.h, BOA);
    assert.deepEqual([semJulgamento.rc, semJulgamento.j.erro], [1, 'resposta_invalida'], semJulgamento.out);
    assert.match(semJulgamento.j.mensagem, /julgamento/u);
    // a dúvida é a mais nova e o arquivo dela vem ANTES: é pergunta de dúvida, que recusa o `julgamento`
    const b = monta('a-sessao', 'loop');
    b.emendaEm(2000);
    b.duvidaEm(3000);
    const com = registrar(b.amb, b.h, { ...BOA, julgamento: 'aprovar' });
    assert.deepEqual([com.rc, com.j.erro], [1, 'resposta_invalida'], com.out);
    assert.match(com.j.mensagem, /julgamento/u);
    assert.equal(registrar(b.amb, b.h, BOA).rc, 0, 'sem o campo grava');
  });
});

// ── o teto ponta a ponta ─────────────────────────────────────────────────────────────────────────────────────────────────────────

describe('teto de rodadas', () => {
  test('teto-ponta-a-ponta: perguntar → registrar → proxima traz `executar` com o hash (e não a mesma pergunta) → liberar → o item some', () => {
    const amb = noTeto();
    const veredito = idDoVeredito(amb);
    const p0 = proxima(amb);
    const i0 = p0.acao.itens.find((i) => i.id === veredito);
    assert.deepEqual([i0.tipo, i0.etapa, i0.comando], ['teto', 'perguntar', 'sombra.mjs perguntar --task T3 --libera-teto']);
    const a = ok(sombra(amb, ['perguntar', '--task', 'T3', '--libera-teto']));
    assert.deepEqual(dadosDe(amb, 'fila.consultada'), [{ item: veredito, pergunta_hash: a.j.hash }]);
    ok(registrar(amb, a.j.hash, LIBERA));
    const p1 = proxima(amb);
    const exec = p1.acao.itens.find((i) => i.id === veredito);
    assert.deepEqual([exec.etapa, exec.hash, exec.comando], ['executar', a.j.hash, `loop.mjs liberar T3 --origem sombra --hash ${a.j.hash}`], 'a decisão já registrada pede liberar, não a mesma pergunta');
    ok(loop(amb, ['liberar', 'T3', '--origem', 'sombra', '--hash', a.j.hash]));
    const p2 = proxima(amb);
    assert.ok(!(p2.acao.itens ?? []).some((i) => i.id === veredito), 'o item some depois de liberar');
    assert.equal(tipos(amb, 'task.reaberta').length, 1);
  });

  test('sombra-negada-volta-depois-do-clear (teto, ponta a ponta): com `sessao.inicio {clear}` no meio o item volta a perguntar e a resposta fecha o ciclo', () => {
    const amb = noTeto();
    const veredito = idDoVeredito(amb);
    ok(sombra(amb, ['perguntar', '--task', 'T3', '--libera-teto']));
    clear(amb, 'S2');
    const p = ok(loop(amb, ['proxima', '--vivos', '1', '--sessao', 'S2'])).j;
    const i = p.acao.itens.find((x) => x.id === veredito);
    assert.deepEqual([p.acao.tipo, i.etapa, i.aguardando], ['resolver', 'perguntar', false]);
    const b = ok(sombra(amb, ['perguntar', '--task', 'T3', '--libera-teto', '--sessao', 'S2']));
    assert.equal(tipos(amb, 'sombra.falhou').length, 1);
    ok(registrar(amb, b.j.hash, LIBERA));
    const exec = proxima(amb).acao.itens.find((x) => x.id === veredito);
    assert.equal(exec.etapa, 'executar');
  });
});

// ── a costura ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────

describe('costura (P9)', () => {
  test('costura-duvida-sombra-proxima: anotar → proxima → perguntar → registrar → proxima, todos os CLIs reais; a task é solta', () => {
    const amb = novo({ planoJson: plano2() });
    ok(loop(amb, ['anotar', '--tipo', 'duvida', '--texto', 'qual biblioteca de datas?', '--categoria', 'tecnica', '--task', 'T3', '--opcao', 'a', '--opcao', 'b']));
    const p1 = proxima(amb);
    assert.equal(p1.acao.tipo, 'resolver');
    const item = p1.acao.itens[0];
    assert.deepEqual([item.tipo, item.responsavel, item.etapa, item.comando], ['duvida', 'sombra', 'perguntar', `sombra.mjs perguntar --duvida ${item.id}`]);
    assert.ok(!(p1.acao.junto?.itens ?? []).some((i) => i.task === 'T3'), 'a task da dúvida está segura');
    const q = ok(sombra(amb, ['perguntar', '--duvida', item.id]));
    assert.equal(q.j.hash, sha256('task:T3\n0\nqual biblioteca de datas?'));
    ok(registrar(amb, q.j.hash, BOA));
    const p2 = proxima(amb);
    assert.equal(p2.acao.tipo, 'despachar', JSON.stringify(p2.acao));
    assert.ok(p2.acao.itens.some((i) => i.task === 'T3'), 'a task foi solta');
    assert.deepEqual(fila(amb), []);
  });
});

// ── o erro de perguntar deixa rastro ─────────────────────────────────────────────────────────────────────────────────────────────

describe('operacao.falhou do perguntar', () => {
  const CASOS = {
    plano_sem_spec: () => { const { spec, ...sem } = plano(); return novo({ planoJson: sem }); },
    spec_ausente: () => novo({ spec: null }),
    spec_ilegivel: () => { const amb = novo({ spec: null }); mkdirSync(join(amb.dir, 'docs', 'spec.md'), { recursive: true }); return amb; },
    spec_fora_da_raiz: () => novo({ planoJson: { ...plano(), spec: '../fora.md' } }),
    brief_nao_gravado: () => { const amb = novo(); writeFileSync(join(amb.entregas, 'sombra'), 'um arquivo onde devia haver uma pasta'); return amb; },
  };

  for (const [erro, monta] of Object.entries(CASOS)) {
    test(`perguntar-falha-grava-operacao (${erro}): o comando é \`sombra perguntar <item>\` sem flags, com o motivo e a task`, () => {
      const amb = monta();
      amb.semear([TECNICA('T3')]);
      const r = duvida(amb, 'loop:1');
      assert.deepEqual([r.rc, r.j.erro], [1, erro], r.out);
      const f = dadosDe(amb, 'operacao.falhou');
      assert.equal(f.length, 1);
      assert.equal(f[0].comando, 'sombra perguntar loop:1', 'sem flags: com flags a fila não conta a falha no item');
      assert.equal(f[0].task, 'T3');
      assert.ok(f[0].motivo.startsWith(`${erro}:`), f[0].motivo);
      assert.ok(!f[0].motivo.includes('\n') && [...f[0].motivo].length <= 500);
      // a pergunta avulsa grava o comando sem item (com a task, quando ela é a âncora)
      const t = sombra(amb, ['perguntar', '--task', 'T3', '--pergunta', 'x?']);
      assert.equal(t.j.erro, erro);
      assert.deepEqual(dadosDe(amb, 'operacao.falhou').at(-1).comando, 'sombra perguntar');
      assert.equal(dadosDe(amb, 'operacao.falhou').at(-1).task, 'T3');
      const q = sombra(amb, ['perguntar', '--req', 'REQ-A-1', '--pergunta', 'x?']);
      assert.equal(q.j.erro, erro);
      assert.equal('task' in dadosDe(amb, 'operacao.falhou').at(-1), false);
      // a pergunta de emenda leva o item da emenda
      const e = sombra(amb, ['perguntar', '--req', 'REQ-A-1', '--pergunta', 'x?', '--proposta', '3']);
      assert.equal(e.j.erro, erro === 'brief_nao_gravado' ? 'proposta_inexistente' : erro);
    });
  }

  test('perguntar-falha-grava-operacao (emenda): a pergunta de emenda leva o item `emendas:<seq>` no comando', () => {
    const amb = CASOS.spec_ausente();
    ok(amb.cli(['emenda', 'propor', '--req', 'REQ-A-1', '--diff', diffEm(amb), '--fato', 'f', '--alternativa', 'a', '--evidencia', 'e', '--causa', 'regra_negocio']));
    const r = sombra(amb, ['perguntar', '--req', 'REQ-A-1', '--proposta', '1', '--pergunta', 'Julgar a emenda 1?']);
    assert.equal(r.j.erro, 'spec_ausente', r.out);
    assert.deepEqual(dadosDe(amb, 'operacao.falhou').map((f) => f.comando), ['sombra perguntar emendas:1']);
    assert.equal('task' in dadosDe(amb, 'operacao.falhou')[0], false, 'a proposta de REQ não tem task');
    // a falha conta no item da emenda: 2 passam o item ao dono
    sombra(amb, ['perguntar', '--req', 'REQ-A-1', '--proposta', '1', '--pergunta', 'Julgar a emenda 1?']);
    assert.deepEqual([itemDe(amb, 'emendas:1').responsavel, itemDe(amb, 'emendas:1').motivo], ['dono', 'julga_emendas_desligado'], 'sem a flag a emenda é do dono de qualquer jeito');
  });

  test('perguntar-falha-grava-operacao (motivo): o texto do erro vai em 1 linha e cabe em 500 caracteres', () => {
    const longo = `../${'x'.repeat(700)}`;
    const amb = novo({ planoJson: { ...plano(), spec: longo } });
    amb.semear([TECNICA('T3')]);
    const r = duvida(amb, 'loop:1');
    assert.equal(r.j.erro, 'spec_fora_da_raiz', r.out);
    const f = dadosDe(amb, 'operacao.falhou')[0];
    assert.equal([...f.motivo].length, 500, 'cortado no limite da forma');
    assert.ok(f.motivo.endsWith('…') && f.motivo.startsWith('spec_fora_da_raiz:'));
    assert.ok(!f.motivo.includes('\n'));
  });

  test('perguntar-falha-grava-operacao (teto): o item do teto é o do último veredito', () => {
    const amb = noTeto();
    writeFileSync(join(amb.entregas, 'sombra'), 'arquivo');
    const veredito = idDoVeredito(amb);
    const r = sombra(amb, ['perguntar', '--task', 'T3', '--libera-teto']);
    assert.equal(r.j.erro, 'brief_nao_gravado', r.out);
    assert.deepEqual(dadosDe(amb, 'operacao.falhou').map((f) => [f.comando, f.task]), [[`sombra perguntar ${veredito}`, 'T3']]);
  });

  test('perguntar-falha-nao-grava-uso-nem-estado: uso errado e recusa de estado ficam sem rastro', () => {
    const amb = novo();
    amb.semear([TECNICA('T3')]);
    const antes = bytesDoDiario(amb);
    for (const args of [['perguntar', '--duvida', 'loop:1', '--req', 'REQ-A-1'], ['perguntar', '--duvida', 'x'], ['perguntar'], ['perguntar', '--task', 'T9', '--pergunta', 'x?'], ['perguntar', '--duvida', 'loop:9'], ['perguntar', '--task', 'T3', '--libera-teto']]) {
      const r = sombra(amb, args);
      assert.equal(r.rc === 0, false, args.join(' '));
      assert.deepEqual(bytesDoDiario(amb), antes, `${args.join(' ')}: ${r.out}`);
    }
  });

  test('perguntar-falhou-2-vai-ao-dono: duas falhas de spec no mesmo item o passam ao dono, e a 3ª pergunta é recusada sem gravar', () => {
    const amb = CASOS.spec_ausente();
    amb.semear([TECNICA('T3')]);
    duvida(amb, 'loop:1');
    assert.equal(itemDe(amb, 'loop:1').responsavel, 'sombra');
    duvida(amb, 'loop:1');
    assert.deepEqual([itemDe(amb, 'loop:1').responsavel, itemDe(amb, 'loop:1').motivo], ['dono', 'sombra_falhou']);
    const antes = bytesDoDiario(amb);
    const r = duvida(amb, 'loop:1');
    assert.equal(r.j.erro, 'item_do_dono');
    assert.deepEqual(bytesDoDiario(amb), antes);
  });
});

// ── o brief com descrição e aceite ───────────────────────────────────────────────────────────────────────────────────────────────

describe('brief da task', () => {
  test('brief-com-descricao-e-aceite: a pergunta de dúvida leva a descrição e cada aceite da task', () => {
    const amb = novo({ planoJson: plano({ descricao: 'entrega a fila', aceite: ['sai 0', 'grava o evento'] }) });
    amb.semear([TECNICA('T3')]);
    const b = brief(amb, ok(duvida(amb, 'loop:1')));
    assert.match(b, /- reqs: REQ-C-1\n- descricao: entrega a fila\n- aceite: sai 0\n- aceite: grava o evento\n/u);
    // também na pergunta avulsa por task
    const t = brief(amb, ok(sombra(amb, ['perguntar', '--task', 'T3', '--pergunta', 'outra?'])));
    assert.match(t, /- aceite: grava o evento/u);
  });

  test('brief-sem-os-campos-igual: o plano sem descricao nem aceite gera o brief de antes', () => {
    const amb = novo();
    amb.semear([TECNICA('T3')]);
    const b = brief(amb, ok(duvida(amb, 'loop:1')));
    assert.match(b, /## Task do plano\n\n- id: T3\n- titulo: Terceira\n- deps: \(nenhuma\)\n- arquivos: src\/t3\.txt\n- reqs: REQ-C-1\n\n/u);
    assert.doesNotMatch(b, /- descricao:|- aceite:/u);
  });
});

// ── a posse: cópia da dona não pergunta nem registra ─────────────────────────────────────────────────────────────────────────────

/** Um processo `claude-*` (o `node` com outro nome) que roda o `sombra.mjs` como filho a pedido do teste e cria a posse da vaga, se mandado. */
const SERVIDOR = `
import { spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
const ttl = setTimeout(() => process.exit(0), 90000);
const rl = createInterface({ input: process.stdin });
rl.on('close', () => process.exit(0));
rl.on('line', (l) => {
  const req = JSON.parse(l);
  const r = spawnSync(process.execPath, [req.script, ...req.args], { cwd: req.cwd, env: { ...req.env }, encoding: 'utf8' });
  process.stdout.write(JSON.stringify({ rid: req.rid, rc: r.status, out: r.stdout, err: r.stderr.slice(0, 2000) }) + '\\n');
});
void ttl;
`;

describe('a cópia da dona', () => {
  const vivos = [];
  after(() => { for (const p of vivos) { try { p.kill('SIGKILL'); } catch { /* já saiu */ } } });

  class Processo {
    constructor(base, nome) {
      const link = join(base, `claude-${nome}`);
      if (!existsSync(link)) symlinkSync(process.execPath, link);
      const servidor = join(base, 'servidor.mjs');
      if (!existsSync(servidor)) writeFileSync(servidor, SERVIDOR);
      this.p = spawn(link, [servidor], { stdio: ['pipe', 'pipe', 'inherit'], env: { PATH: process.env.PATH } });
      this.pid = this.p.pid;
      vivos.push(this.p);
      this.pendentes = new Map();
      this.n = 0;
      createInterface({ input: this.p.stdout }).on('line', (l) => {
        const r = JSON.parse(l);
        this.pendentes.get(r.rid)?.(r);
        this.pendentes.delete(r.rid);
      });
    }

    async roda(amb, args, env) {
      const rid = ++this.n;
      const r = await new Promise((ok2, falha) => {
        const t = setTimeout(() => falha(new Error('processo sem resposta')), 60000);
        this.pendentes.set(rid, (x) => { clearTimeout(t); ok2(x); });
        this.p.stdin.write(`${JSON.stringify({ rid, script: SOMBRA, args, cwd: amb.dir, env })}\n`);
      });
      let j = null;
      try { j = JSON.parse(r.out.trim()); } catch { /* fica null */ }
      return { rc: r.rc, j, out: r.out + r.err };
    }

    encerrar() { try { this.p.kill('SIGKILL'); } catch { /* já saiu */ } }
  }

  const aguardar = async (cond, ms = 15000) => {
    const fim = Date.now() + ms;
    while (Date.now() < fim) { const r = cond(); if (r) return r; await new Promise((x) => setTimeout(x, 50)); }
    throw new Error('aguardar: tempo');
  };

  test('sombra-nega-copia: o outro processo da vaga (também com o mesmo sessionId) não pergunta nem registra, sem gravar e sem vazar o token; a dona passa', async () => {
    const amb = novo();
    amb.semear([TECNICA('T3')]);
    const base = novoTmp('sombra-fila-proc-');
    const dona = new Processo(base, 'dona');
    const copia = new Processo(base, 'copia');
    try {
      const token = randomBytes(24).toString('hex');
      const estado = amb.envSombra.GABARITO_ESTADO_DIR;
      const inicio = await aguardar(() => V.inicioDoProcesso(dona.pid));
      const reserva = {
        token, nome: 'GM-99 validação', entrega: 'GM-99', em: Date.now(), prazo: Date.now() + 600000, tentativas: 1, ids: [],
        regente: { sessao: 'regente-1', pid: process.pid, inicio: V.inicioDoProcesso(process.pid), entrega: 'GM-99', repo: amb.dir, conta: amb.dir },
      };
      assert.equal(V.mudarReserva('vaga-a', { GABARITO_ESTADO_DIR: estado }, () => reserva).ok, true);
      // a dona é o processo que o hook de início registrou
      assert.equal(V.tomarOuRenovarPosse({ env: { GABARITO_ESTADO_DIR: estado, GABARITO_VAGA: 'vaga-a', GABARITO_VAGA_TOKEN: token }, sessao: 'sess-dona-1', origem: 'startup', pid: dona.pid }).posse, 'minha');
      assert.ok(inicio);
      const env = { ...amb.envSombra, GABARITO_VAGA: 'vaga-a', GABARITO_VAGA_TOKEN: token, CLAUDE_CODE_SESSION_ID: 'sess-dona-1' };
      const antes = bytesDoDiario(amb);
      for (const args of [['perguntar', '--duvida', 'loop:1'], ['perguntar', '--task', 'T3', '--pergunta', 'x?'], ['perguntar', '--task', 'T3', '--libera-teto'], ['registrar', H('a'), join(amb.tmpSistema, 'r.json')]]) {
        const r = await copia.roda(amb, args, env);
        assert.deepEqual([r.rc, r.j?.erro], [1, 'sessao_sem_posse'], `${args.join(' ')}: ${r.out}`);
        assert.ok(!r.out.includes(token) && !r.out.includes(estado), 'a recusa não cita token nem caminho de estado');
      }
      assert.deepEqual(bytesDoDiario(amb), antes, 'a cópia não grava nada');
      assert.equal(existsSync(join(amb.entregas, 'sombra')), false, 'nem brief');
      // a dona, logo depois, trabalha
      const d = await dona.roda(amb, ['perguntar', '--duvida', 'loop:1'], env);
      assert.equal(d.rc, 0, d.out);
      assert.equal(tipos(amb, 'fila.consultada').length, 1);
      // vaga que ninguém reserva (token que não vale): também não trabalha
      const solto = await dona.roda(amb, ['perguntar', '--duvida', 'loop:1'], { ...env, GABARITO_VAGA_TOKEN: randomBytes(24).toString('hex') });
      assert.equal(solto.j?.erro, 'sessao_sem_posse');
    } finally {
      dona.encerrar();
      copia.encerrar();
    }
  });

  test('sem-vaga-trabalha: sem token de vaga o sombra.mjs segue como sempre', () => {
    const amb = novo();
    amb.semear([TECNICA('T3')]);
    const env = { ...amb.envSombra };
    delete env.GABARITO_VAGA_TOKEN;
    delete env.GABARITO_VAGA;
    assert.equal(rodarNode(amb, SOMBRA, ['perguntar', '--duvida', 'loop:1'], env).rc, 0);
  });
});

// ── correção da rodada 1 ─────────────────────────────────────────────────────────────────────────────────────────────────────────

describe('a pergunta repetida com decisão já registrada não conta falha (r1 MAJOR)', () => {
  const VOLTAS = 4;
  const CASOS = {
    // `--duvida` comum não tem voltas do cache: a decisão fecha a dúvida e o id vira `duvida_inexistente` (coberto em cache-liga-o-item)
    '--libera-teto': {
      monta: () => TRES.teto.monta(),
      fim: (amb, { item }, hash) => {
        const exec = proxima(amb).acao.itens.find((i) => i.id === item);
        assert.deepEqual([exec.etapa, exec.responsavel, exec.comando], ['executar', 'sombra', `loop.mjs liberar T3 --origem sombra --hash ${hash}`], 'o teto segue oferecendo a ação da decisão');
        ok(loop(amb, ['liberar', 'T3', '--origem', 'sombra', '--hash', hash]), 'liberar depois das voltas');
        assert.equal(tipos(amb, 'task.reaberta').length, 1);
      },
    },
    '--proposta': {
      monta: () => TRES.proposta.monta(),
      fim: (amb) => {
        comOrigin(amb, { sombra: { julga_emendas: true } }); // sem a opção a emenda é do dono; com ela, a decisão da Sombra diz o comando
        const i = itemDe(amb, 'emendas:1');
        assert.deepEqual([i.etapa, i.responsavel, i.comando], ['executar', 'sombra', 'loop.mjs emenda julgar 1 aprovar']);
      },
    },
    '--categoria-errada (false)': {
      monta: () => {
        const amb = novo();
        amb.semear([DONO('T3')]);
        return { amb, item: 'loop:1', args: ['perguntar', '--duvida', 'loop:1', '--categoria-errada'], resp: { ...BOA, categoria_errada: false } };
      },
      fim: (amb) => {
        const i = itemDe(amb, 'loop:1');
        assert.deepEqual([i.responsavel, i.motivo], ['dono', 'regra_negocio'], 'a dúvida segue do dono pelo motivo de antes, não por sombra_falhou');
      },
    },
  };
  for (const [nome, { monta, fim }] of Object.entries(CASOS)) {
    test(`cache-repetido-sem-falha (${nome}): ${VOLTAS} voltas do cache gravam só fila.consultada, sem sombra.falhou nem item_do_dono`, () => {
      const m = monta();
      const { amb, item, args, resp } = m;
      const a = ok(sombra(amb, args));
      ok(registrar(amb, a.j.hash, resp));
      for (let i = 1; i <= VOLTAS; i++) {
        const c = ok(sombra(amb, args), `volta ${i}`);
        assert.equal(c.j.cache, true, `volta ${i}`);
        assert.equal(c.j.hash, a.j.hash);
        assert.equal(tipos(amb, 'sombra.falhou').length, 0, `volta ${i}: com decisão não há falha`);
        assert.equal(tipos(amb, 'fila.consultada').length, 1 + i, `volta ${i}: 1 fila.consultada por chamada`);
      }
      assert.ok(dadosDe(amb, 'fila.consultada').every((d) => d.item === item && d.pergunta_hash === a.j.hash));
      assert.equal(tipos(amb, 'sombra.consulta').length, 1);
      fim(amb, m, a.j.hash);
    });
  }

  test('cache-repetido-sem-falha (sem decisão): a repergunta sem decisão segue contando falha e a 3ª vai ao dono', () => {
    const { amb, args } = TRES.duvida.monta();
    ok(sombra(amb, args));
    ok(sombra(amb, args));
    assert.equal(tipos(amb, 'sombra.falhou').length, 1);
    assert.equal(sombra(amb, args).j.erro, 'item_do_dono');
    assert.equal(tipos(amb, 'sombra.falhou').length, 2);
  });
});

describe('a recusa de registrar diz a verdade sobre o gravado (r1 MINOR)', () => {
  test('recusa-nao-diz-nada-foi-gravado: com a falha gravada, nenhuma recusa da lista diz "nada foi gravado"; e diz o que não gravou', () => {
    const casos = [
      ['resposta_invalida', { ...BOA, texto: ' ' }],
      ['resposta_longa', { ...BOA, resposta: 'y'.repeat(1001) }],
      ['segredo_na_resposta', { ...BOA, resposta: `chave ${'AKIA'}${'IOSFODNN7EXAMPLE'}` }],
      ['segredo_na_resposta', { ...BOA, fontes: [`chave ${'AKIA'}${'IOSFODNN7EXAMPLE'}`] }],
      ['sem_fonte', { resposta: 'R', texto: 'T', pergunta_enviesada: false }],
      ['libera_fora_da_liberacao', { ...BOA, libera: true }],
      ['substitui_inexistente', { ...BOA, substitui: { sessao: 'x', seq: 99 } }],
    ];
    for (const [erro, resp] of casos) {
      const amb = novo();
      amb.semear([TECNICA('T3')]);
      const h = ok(duvida(amb, 'loop:1')).j.hash;
      const r = registrar(amb, h, resp);
      assert.equal(r.j.erro, erro, r.out);
      assert.equal(tipos(amb, 'sombra.falhou').length, 1, erro);
      assert.doesNotMatch(r.j.mensagem, /nada foi gravado/iu, `${erro}: a recusa grava 1 sombra.falhou`);
    }
  });

  test('recusa-emenda-seq-da-task-sem-reqs: pergunta de emenda ligada ao item, proposta aberta, fora_da_regra sem emenda_seq: não diz "nada foi gravado" e grava 1 falha', () => {
    for (const ligada of [true, false]) {
      const amb = novo({ planoJson: plano({ reqs: undefined }) });
      comOrigin(amb, { sombra: { julga_emendas: true } });
      ok(amb.cli(proporArgs(amb, { req: undefined, task: 'T3' })));
      const args = ['perguntar', '--task', 'T3', '--pergunta', 'Julgar a emenda 1: aprovar ou rejeitar?', ...(ligada ? ['--proposta', '1'] : [])];
      const h = ok(sombra(amb, args)).j.hash;
      assert.equal(tipos(amb, 'fila.consultada').length, ligada ? 1 : 0);
      const r = registrar(amb, h, { resposta: 'sem fonte', texto: 'sem fonte nenhuma', pergunta_enviesada: false, fora_da_regra: true });
      assert.deepEqual([r.rc, r.j.erro], [1, 'emenda_seq_inexistente'], r.out);
      assert.equal(tipos(amb, 'decisao.sombra').length, 0);
      assert.equal(tipos(amb, 'sombra.falhou').length, ligada ? 1 : 0, 'só a pergunta ligada a item conta falha');
      if (ligada) assert.match(r.j.mensagem, /nenhuma decisão nem arquivo foram gravados/u);
      assert.doesNotMatch(r.j.mensagem, /nada foi gravado/iu);
    }
  });
});

describe('o canário lê todo campo de texto antes de gravar (r1 MINOR)', () => {
  const SEGREDO = `chave ${'AKIA'}${'IOSFODNN7EXAMPLE'}`;
  const arquivos = (amb) => (existsSync(join(amb.entregas, 'sombra')) ? readdirSync(join(amb.entregas, 'sombra')).sort() : []);
  const CAMPOS = {
    resposta: (b) => ({ ...b, resposta: SEGREDO }),
    texto: (b) => ({ ...b, texto: SEGREDO }),
    'fontes (1º)': (b) => ({ ...b, fontes: [SEGREDO] }),
    'fontes (2º)': (b) => ({ ...b, fontes: ['docs/spec.md:3', SEGREDO] }),
    medicao: (b) => ({ ...b, fontes: undefined, medicao: SEGREDO }),
  };
  for (const [campo, monta] of Object.entries(CAMPOS)) {
    for (const ligada of [true, false]) {
      test(`segredo-no-campo (${campo}, ${ligada ? 'item' : 'avulsa'}): recusa antes de escrever, conta 1 falha só com item, e o segredo não vai ao diário nem à mensagem`, () => {
        const amb = novo();
        let h;
        if (ligada) { amb.semear([TECNICA('T3')]); h = ok(duvida(amb, 'loop:1')).j.hash; } else { h = ok(sombra(amb, ['perguntar', '--task', 'T3', '--pergunta', 'qual o limite?'])).j.hash; }
        const antes = arquivos(amb);
        const r = registrar(amb, h, monta(BOA));
        assert.deepEqual([r.rc, r.j.erro], [1, 'segredo_na_resposta'], r.out);
        assert.deepEqual(arquivos(amb), antes, 'nenhum arquivo novo');
        assert.equal(tipos(amb, 'decisao.sombra').length, 0);
        assert.equal(tipos(amb, 'sombra.falhou').length, ligada ? 1 : 0);
        if (ligada) assert.deepEqual(tipos(amb, 'sombra.falhou').at(-1).dados, { pergunta_hash: h, motivo: 'resposta recusada: segredo_na_resposta' });
        assert.ok(!r.out.includes(SEGREDO), 'o segredo não aparece na saída');
        assert.ok(!JSON.stringify(bytesDoDiario(amb)).includes('AKIAIOSFODNN7EXAMPLE'), 'o segredo não aparece no diário');
        assert.match(r.j.mensagem, new RegExp(campo.split(' ')[0], 'u'), 'a mensagem diz o campo');
      });
    }
  }
});
