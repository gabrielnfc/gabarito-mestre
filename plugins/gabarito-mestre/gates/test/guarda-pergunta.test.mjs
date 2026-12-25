/**
 * GM-33 T22 (REQ-REG-5, D4): `AskUserQuestion` com loop ativo pede o motivo do dono no `header` de cada pergunta.
 * Hook real (`dist/guarda.js`) em repo git temporário; o diário é o real (`dist/diario.js`), a decisão da Sombra sai do `sombra.mjs` real.
 *
 * Decisões do brief, teste e mutação (`test/mutacoes/gm33-t22.json`):
 *  sem categoria nega com o comando da Sombra ........ sem-categoria-nega-com-o-comando ........ T22d (nega sem o comando) e T22e (loop não conferido)
 *  `tecnica` nega .................................... categoria-tecnica-nega ................... T22a
 *  hash só vale com `fora_da_regra` e existente ...... hash-sem-fora-da-regra-nega ............. T22b
 *  conversa do dono passa; turno do loop depois nega .. conversa-do-dono-passa .................. T22c e T22f
 *  sem loop passa ................................... sem-loop-passa ......................... T22e
 *  cada pergunta que passa grava `pergunta.dono` ..... passou-grava ........................... T22g
 *  diário ilegível passa e avisa ..................... diario-ilegivel-passa-e-avisa .......... T22h
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { montar, rodar, eventosDe } from './_adaptador-helpers.mjs';
import { append } from '../dist/diario.js';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'sombra.mjs');
const SPEC = ['# Spec', '', '**REQ-A-1 Limite.** texto do REQ A1', ''].join('\n');
const PLANO = (entrega) => ({ entrega, spec: 'docs/spec.md', tasks: [{ id: 'T1', deps: [], arquivos: ['a.txt'], reqs: ['REQ-A-1'] }] });
const CATEGORIAS_DO_DONO = ['regra_negocio', 'custo', 'credencial', 'producao', 'apagar_dado', 'fora_da_regra', 'teto_esgotado', 'comando_falhou', 'dona_ilegivel'];

/** Repo na branch GM-10; `loop: true` põe o plano da entrega (é o que liga o loop para a guarda). */
function novo({ loop = true, branch = 'feat/GM-10-x' } = {}) {
  const repo = montar({ branch });
  mkdirSync(join(repo, 'docs'), { recursive: true });
  writeFileSync(join(repo, 'docs', 'spec.md'), SPEC);
  if (loop) {
    mkdirSync(join(repo, '.harness', 'entregas', 'GM-10'), { recursive: true });
    writeFileSync(join(repo, '.harness', 'entregas', 'GM-10', 'plano.json'), JSON.stringify(PLANO('GM-10')));
  }
  return repo;
}
const dirDe = (repo) => join(repo, '.harness', 'entregas', 'GM-10');
const grava = (repo, sessao, agente, tipo, dados, ts) => {
  const r = append(dirDe(repo), sessao, { ts, autor: 't@exemplo.com', sessao, agente, tipo, dados });
  assert.equal(r.ok, true, JSON.stringify(r));
};
/** A marca do dono como o hook `prompt-dono.sh` a grava: na sessão de origem. `msgDoMod` é a do mod (sessão `dono`): não diz de que conversa veio. */
const msgDoDono = (repo, ts, sessao = 's1') => grava(repo, sessao, 'dono', 'dono.prompt', { sha256: 'a'.repeat(64), chars: 5 }, ts);
const msgDoMod = (repo, ts) => { grava(repo, 'dono', 'dono', 'dono.mensagem', { sha256: 'a'.repeat(64), chars: 5 }, ts); grava(repo, 'dono', 'dono', 'dono.prompt', { sha256: 'a'.repeat(64), chars: 5 }, ts); }; // o mod só grava dono.mensagem; o dono.prompt na sessão `dono` fixa que a guarda não o aceita (defesa)
const custoDoTurno = (repo, sessao, ts, agente = 'orquestrador') => grava(repo, sessao, agente, 'custo.medicao', { input: 1, output: 1, cache_leitura: 0, cache_criacao: 0, modelo: 'm' }, ts);
const turnoDoLoop = (repo, sessao, ts, tipo = 'task.iniciada') => grava(repo, sessao, 'orquestrador', tipo, tipo === 'task.reaberta' ? { task: 'T1', origem: 'retomada' } : { task: 'T1' }, ts);
const sombraCli = (cwd, args) => {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: 'utf8' });
  return JSON.parse(r.stdout.trim());
};
/** Pergunta real à Sombra e decisão registrada; `fora` liga `fora_da_regra`. Devolve o hash inteiro. */
function decisaoDaSombra(repo, pergunta, { fora }) {
  if (fora) {
    // `fora_da_regra` pelo CLI pede uma emenda proposta; aqui só interessa o evento que a guarda lê: o mesmo `decisao.sombra`, forma válida
    const hash = createHash('sha256').update(pergunta).digest('hex');
    grava(repo, 'loop', 'orquestrador', 'decisao.sombra', { pergunta_hash: hash, req: 'REQ-A-1', resposta: 'fora_da_regra', arquivo: `sombra/${hash}.md`, pergunta_enviesada: false, fora_da_regra: true }, '2026-12-24T09:00:00.000Z');
    return hash;
  }
  const o = sombraCli(repo, ['perguntar', '--req', 'REQ-A-1', '--pergunta', pergunta]);
  assert.equal(o.ok, true, JSON.stringify(o));
  const arq = join(repo, `resp-${o.hash.slice(0, 6)}.json`);
  const resp = fora
    ? { resposta: 'r', texto: 'sem fonte na spec', pergunta_enviesada: false, fora_da_regra: true }
    : { resposta: 'r', texto: 'texto', pergunta_enviesada: false, fontes: ['docs/spec.md:3'] };
  writeFileSync(arq, JSON.stringify(resp));
  const r = sombraCli(repo, ['registrar', o.hash, arq]);
  assert.equal(r.ok, true, JSON.stringify(r));
  return o.hash;
}
const pergunta = (repo, headers, extra = { session_id: 's1' }, outros = {}) =>
  rodar(repo, 'AskUserQuestion', { questions: headers.map((h, i) => ({ question: `Pergunta ${i} do dono?`, header: h, options: [{ label: 'a', description: 'a' }, { label: 'b', description: 'b' }], multiSelect: false })) }, extra, outros);
const gravadas = (repo) => eventosDe(repo).flatMap((f) => f.texto.split('\n').filter(Boolean).map((l) => JSON.parse(l))).filter((e) => e.tipo === 'pergunta.dono');

describe('pergunta ao dono com motivo (REQ-REG-5)', () => {
  test('sem-categoria-nega-com-o-comando: loop ativo, header livre ou ausente ⇒ deny com o sombra.mjs perguntar montado', () => {
    const repo = novo();
    for (const h of ['Qual?', '', undefined, 'Regra']) {
      const r = pergunta(repo, [h]);
      assert.equal(r.decisao, 'deny', String(h));
      assert.match(r.motivo, /REQ-REG-5/);
      assert.match(r.motivo, /sombra\.mjs" perguntar --req <REQ-ID da regra em dúvida> --pergunta 'Pergunta 0 do dono\?'/);
      assert.match(r.motivo, /regra_negocio/);
    }
    assert.deepEqual(gravadas(repo), [], 'negada não grava pergunta.dono');
  });

  test('sem-categoria-nega-com-o-comando: pergunta com aspas simples fica inteira no comando e sem questions também nega', () => {
    const repo = novo();
    const r = rodar(repo, 'AskUserQuestion', { questions: [{ question: "É o 'x' do dono?", header: 'x', options: [] }] }, { session_id: 's1' });
    assert.equal(r.decisao, 'deny');
    assert.ok(r.motivo.includes(`--pergunta 'É o '\\''x'\\'' do dono?'`), r.motivo);
    for (const input of [{}, { questions: [] }, { questions: 'x' }]) assert.equal(rodar(repo, 'AskUserQuestion', input, { session_id: 's1' }).decisao, 'deny', JSON.stringify(input));
  });

  test('categoria-tecnica-nega: tecnica é da Sombra, nunca do dono', () => {
    const repo = novo();
    const r = pergunta(repo, ['tecnica']);
    assert.equal(r.decisao, 'deny');
    assert.match(r.motivo, /sombra\.mjs" perguntar/);
    assert.deepEqual(gravadas(repo), []);
  });

  for (const cat of CATEGORIAS_DO_DONO) {
    test(`categoria-do-dono-passa: ${cat}`, () => {
      const repo = novo();
      const r = pergunta(repo, [cat]);
      assert.equal(r.status, 0);
      assert.equal(r.decisao, undefined, r.stdout);
      assert.deepEqual(gravadas(repo).map((e) => e.dados), [{ categoria: cat, sessao: 's1' }]);
      assert.ok(!eventosDe(repo).some((f) => f.texto.includes('diario.recusa')), 'a forma do evento aceita a categoria (nada recusado)');
    });
  }

  test('hash-sem-fora-da-regra-nega: sombra:<8> só vale de decisão com fora_da_regra e que exista no diário', () => {
    const repo = novo();
    const comFonte = decisaoDaSombra(repo, 'a pergunta com fonte?', { fora: false });
    const fora = decisaoDaSombra(repo, 'a pergunta sem fonte?', { fora: true });
    const inexistente = `sombra:${'0'.repeat(8)}`;
    for (const h of [`sombra:${comFonte.slice(0, 8)}`, inexistente, `sombra:${fora.slice(0, 7)}`, `sombra:${fora.slice(0, 8).toUpperCase()}`, `sombra:${fora.slice(0, 8)} `, `sombra:${fora}`]) {
      const r = pergunta(repo, [h]);
      assert.equal(r.decisao, h.trim() === `sombra:${fora.slice(0, 8)}` ? undefined : 'deny', h);
    }
    assert.equal(pergunta(repo, [`sombra:${comFonte.slice(0, 8)}`]).decisao, 'deny');
    const ok = pergunta(repo, [`sombra:${fora.slice(0, 8)}`]);
    assert.equal(ok.decisao, undefined, ok.stdout);
  });

  test('passou-grava: cada pergunta que passa grava pergunta.dono com a categoria, ou o hash inteiro da decisão fora da regra', () => {
    const repo = novo();
    const fora = decisaoDaSombra(repo, 'a pergunta sem fonte?', { fora: true });
    const r = pergunta(repo, ['custo', `sombra:${fora.slice(0, 8)}`, 'credencial']);
    assert.equal(r.decisao, undefined, r.stdout);
    const g = gravadas(repo);
    assert.deepEqual(g.map((e) => e.dados), [{ categoria: 'custo', sessao: 's1' }, { pergunta_hash: fora, sessao: 's1' }, { categoria: 'credencial', sessao: 's1' }]);
    assert.ok(g.every((e) => e.sessao === 's1' && e.agente === 'orquestrador'));
    const sub = pergunta(repo, ['producao'], { session_id: 's2', agent_id: 'ag1' });
    assert.equal(sub.decisao, undefined);
    assert.equal(gravadas(repo).at(-1).agente, 'subagent:ag1');
  });

  test('pergunta-com-uma-sem-motivo-nega: todas as perguntas da chamada precisam de motivo', () => {
    const repo = novo();
    const r = pergunta(repo, ['custo', 'Qual?']);
    assert.equal(r.decisao, 'deny');
    assert.deepEqual(gravadas(repo), [], 'nada gravado quando a chamada é negada');
  });

  test('sem-loop-passa: sem plano da entrega, sem id na branch, sem config: passa calado e não grava', () => {
    for (const repo of [novo({ loop: false }), novo({ branch: 'feat/sem-id' }), montar({ origem: null, branch: 'feat/GM-10-x' })]) {
      const r = pergunta(repo, ['Qual?']);
      assert.equal(r.status, 0);
      assert.equal(r.decisao, undefined, r.stdout);
      assert.equal(r.systemMessage, '');
      assert.deepEqual(gravadas(repo), []);
    }
  });

  test('sem-loop-passa: sem onboarding (sem config em origin/HEAD nem na árvore) não há diário nem loop, mesmo com plano.json', () => {
    const repo = montar({ origem: null, branch: 'feat/GM-10-x' });
    mkdirSync(dirDe(repo), { recursive: true });
    writeFileSync(join(dirDe(repo), 'plano.json'), JSON.stringify(PLANO('GM-10')));
    const r = pergunta(repo, ['Qual?']);
    assert.equal(r.decisao, undefined, r.stdout);
    assert.deepEqual(gravadas(repo), []);
  });

  test('conversa-do-dono-passa: a marca do dono (dono.prompt) mais nova que o último turno do loop da sessão passa sem motivo; turno do loop depois nega', () => {
    const repo = novo();
    msgDoDono(repo, '2026-12-24T10:00:00.000Z');
    assert.equal(pergunta(repo, ['Qual?']).decisao, undefined, 'só a mensagem do dono');
    turnoDoLoop(repo, 'loop', '2026-12-24T10:01:00.000Z');
    const depois = pergunta(repo, ['Qual?']);
    assert.equal(depois.decisao, 'deny', 'turno do loop depois da mensagem');
    msgDoDono(repo, '2026-12-24T10:02:00.000Z');
    assert.equal(pergunta(repo, ['Qual?']).decisao, undefined, 'o dono falou de novo');
  });

  test('conversa-do-dono-passa: cada tipo de turno do loop desta sessão fecha a conversa; o de outra sessão não', () => {
    for (const tipo of ['task.iniciada', 'task.concluida', 'review.veredito', 'task.integrada', 'task.reaberta', 'ci.resultado', 'sessao.pouso', 'sessao.retomada']) {
      const repo = novo();
      msgDoDono(repo, '2026-12-24T10:00:00.000Z');
      try { turnoDoLoop(repo, 'loop', '2026-12-24T10:01:00.000Z', tipo); } catch { /* forma do tipo: tentada abaixo */ }
      const r = pergunta(repo, ['Qual?']);
      assert.equal(r.decisao, 'deny', tipo);
    }
    const repo = novo();
    msgDoDono(repo, '2026-12-24T10:00:00.000Z');
    turnoDoLoop(repo, 'outra', '2026-12-24T10:01:00.000Z');
    assert.equal(pergunta(repo, ['Qual?']).decisao, undefined, 'turno de outra sessão não fecha esta conversa');
  });

  test('conversa-do-dono-passa: a janela é da sessão: marca do dono de outra sessão, ou a do mod (sessão `dono`), não abre (T22i, MAJOR 1 sonda-2)', () => {
    const repo = novo();
    turnoDoLoop(repo, 'sA', '2026-12-24T09:00:00.000Z');
    msgDoDono(repo, '2026-12-24T10:00:00.000Z', 'sB');
    assert.equal(pergunta(repo, ['Qual?'], { session_id: 'sA' }).decisao, 'deny', 'o dono falou na sB; a sA pergunta');
    assert.equal(pergunta(repo, ['Qual?'], { session_id: 'sB' }).decisao, undefined, 'a sB é a conversa dele');
    const repo2 = novo();
    msgDoMod(repo2, '2026-12-24T10:00:00.000Z');
    assert.equal(pergunta(repo2, ['Qual?']).decisao, 'deny', 'dono.mensagem do mod não tem sessão de origem');
    assert.equal(pergunta(repo2, ['Qual?'], { session_id: 'dono' }).decisao, 'deny', 'uma sessão chamada `dono` não herda a marca do mod');
  });

  test('conversa-do-dono-passa: trabalho do loop da sessão fecha o turno, inclusive decisao.sombra; registro que não é trabalho não (T22j, MAJOR 1 sonda-1)', () => {
    const repo = novo();
    msgDoDono(repo, '2026-12-24T10:00:00.000Z');
    const h = 'b'.repeat(64);
    grava(repo, 'loop', 'orquestrador', 'decisao.sombra', { pergunta_hash: h, req: 'REQ-A-1', resposta: 'r', arquivo: `sombra/${h}.md`, pergunta_enviesada: false, fontes: ['docs/spec.md:3'] }, '2026-12-24T10:05:00.000Z');
    assert.equal(pergunta(repo, ['Qual?']).decisao, 'deny');
    const repo2 = novo();
    msgDoDono(repo2, '2026-12-24T10:00:00.000Z');
    custoDoTurno(repo2, 's1', '2026-12-24T10:01:00.000Z', 'subagent:ag1');
    assert.equal(pergunta(repo2, ['Qual?']).decisao, undefined, 'custo de subagent não é fim do turno do dono');
  });

  test('conversa-do-dono-passa: o fim do turno (custo.medicao do orquestrador) fecha a janela; turno do mod ou do relógio depois não conta (T22k)', () => {
    const repo = novo();
    msgDoDono(repo, '2026-12-24T10:00:00.000Z');
    assert.equal(pergunta(repo, ['Qual?']).decisao, undefined, 'no turno do dono');
    custoDoTurno(repo, 's1', '2026-12-24T10:01:00.000Z');
    assert.equal(pergunta(repo, ['Qual?']).decisao, 'deny', 'o turno do dono acabou; este é de outro');
    msgDoDono(repo, '2026-12-24T10:02:00.000Z');
    assert.equal(pergunta(repo, ['Qual?']).decisao, undefined, 'novo prompt do dono');
  });

  test('conversa-do-dono-passa: sem mensagem do dono nada passa sem motivo (turno ou não)', () => {
    const repo = novo();
    assert.equal(pergunta(repo, ['Qual?']).decisao, 'deny');
    turnoDoLoop(repo, 's1', '2026-12-24T10:01:00.000Z');
    assert.equal(pergunta(repo, ['Qual?']).decisao, 'deny');
  });

  test('conversa-do-dono-passa: com categoria válida a conversa do dono também grava', () => {
    const repo = novo();
    msgDoDono(repo, '2026-12-24T10:00:00.000Z');
    assert.equal(pergunta(repo, ['custo']).decisao, undefined);
    assert.deepEqual(gravadas(repo).map((e) => e.dados), [{ categoria: 'custo', sessao: 's1' }]);
  });

  test('diario-ilegivel-passa-e-avisa: calar o dono é pior; passa com aviso e sem gravar', () => {
    const repo = novo();
    writeFileSync(join(dirDe(repo), 'events.quebrado.jsonl'), 'isto não é json\n');
    const r = pergunta(repo, ['Qual?']);
    assert.equal(r.status, 0);
    assert.equal(r.decisao, undefined, r.stdout);
    assert.match(r.systemMessage, /diário ilegível/);
    assert.ok(!readdirSync(dirDe(repo)).some((n) => n.startsWith('events.s1')), 'nada gravado no diário doente');
  });
});
