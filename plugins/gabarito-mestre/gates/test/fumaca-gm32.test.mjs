/**
 * Fumaça sem LLM da 2.8.1 (GM-32 T40, REQ-GRD-3, REQ-GRD-4, REQ-ESP-1, REQ-GAT-1, REQ-DNO-1): cinco caminhos do que saiu da 2.8.0, pelos adaptadores reais e por sessões `claude-*` de mentira (processos node), sempre com o
 * `claude` FALSO no PATH. A caminhada é `fumaca-gm32/caminhada.mjs`; aqui só se afirma o que ela observou, e o esperado vem da spec (REQ-*), não da saída.
 *
 *   fumaca-gm32-pausa             o orquestrador pausa: a Sombra roda e lê, os outros papéis não; o dono pausa por cima: o CLI não o desfaz e a Sombra para
 *   fumaca-gm32-espera            `esperar` cobre a task em voo (proxima, Stop e painel concordam) e vence sozinha
 *   fumaca-gm32-mutar-workflow    `mutar` de `.github/workflows/ci.yml`: o revisor não edita o arquivo, roda o comando, a mutação morre no espelho e a worktree não muda
 *   fumaca-gm32-recursos          a mutação de banco falso morta no meio: só a task com `recursos` o restaura no `integrar`
 *   fumaca-gm32-dona-ilegivel     dona com `pid` nulo: a fila mostra ao dono, o `assumir` recusa e o `/gabarito-mestre:liberar` do dono devolve a task
 * LIMITES DECLARADOS: o `claude` real, o `/clear` real, o desktop e a sessão `-p` real não rodam no CI. Entra em `npm test`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { caminhar } from './fumaca-gm32/caminhada.mjs';

const o = await caminhar();

test('fumaca-gm32-pausa: `pausa.mjs pausar` grava o autor `orquestrador`; a guarda deixa a Sombra rodar e ler o brief e nega os outros papéis; o `proxima` espera; o painel não pede nada ao dono; `retomar` solta tudo', () => {
  const p = o.pausa;
  assert.deepEqual(p.orquestrador, { rc: 0, autor: 'orquestrador', arquivo: 'orquestrador' });
  const n = p.naPausaDoOrquestrador;
  assert.equal(n.agentImplementador.decisao, 'deny', 'o Agent do implementador é negado');
  assert.equal(n.agentImplementador.motivo, 'pausado: /gabarito retomar');
  assert.deepEqual([n.agentSombra.decisao, n.agentSombra.mudo], [null, true], 'o Agent da Sombra passa, sem uma palavra');
  assert.deepEqual(n.sombraLe.map((x) => [x.decisao, x.mudo]), [[null, true], [null, true], [null, true]], 'a Sombra lê o brief (Read), procura (Grep) e lista (Glob)');
  assert.equal(n.implementadorLe.decisao, 'deny', 'o implementador não lê o brief da Sombra sob a pausa');
  assert.deepEqual(p.proxima, { tipo: 'esperar', motivo: 'pausado' });
  assert.equal(p.painelOrquestrador.pausa.autor, 'orquestrador');
  assert.equal(p.painelOrquestrador.pedeAoDono, false, 'a pausa do orquestrador não vai a "depende de você"');
  assert.deepEqual(p.retomou, { rc: 0, arquivo: null });
  assert.equal(p.depoisDeRetomar.agentImplementador.decisao, null, 'retomado, o Agent volta a passar');
});

test('fumaca-gm32-pausa-do-dono: `/gabarito pausar` do dono (hook) grava o autor `dono`; o CLI não retoma nem troca o autor; a Sombra também para; só o dono retoma', () => {
  const p = o.pausa;
  assert.deepEqual(p.donoPausou, { hook: null, autor: 'dono' });
  assert.equal(p.painelDono.pausa.autor, 'dono');
  assert.equal(p.painelDono.pedeAoDono, true, 'a pausa do dono é pergunta ao dono no painel');
  assert.deepEqual(p.cliNaoDesfaz, { retomar: 'pausa_do_dono', pausar: 'já pausado pelo dono; o arquivo não foi alterado', arquivo: 'dono' });
  const n = p.naPausaDoDono;
  for (const [rotulo, x] of [['Agent implementador', n.agentImplementador], ['Agent Sombra', n.agentSombra], ['Read da Sombra', n.sombraLe[0]], ['Grep da Sombra', n.sombraLe[1]], ['Glob da Sombra', n.sombraLe[2]], ['Read do implementador', n.implementadorLe]]) {
    assert.equal(x.decisao, 'deny', `${rotulo}: sob a pausa do dono nada passa`);
  }
  assert.deepEqual(p.donoRetomou, { hook: null, arquivo: null }, 'o dono retoma pelo hook e a pausa some');
});

test('fumaca-gm32-espera: `esperar --task T1` por 6 s: o `proxima` espera, o Stop cala e o painel mostra a espera; vencido o prazo a espera some sozinha e a task volta a ser retomada', () => {
  const e = o.espera;
  assert.deepEqual([e.abrir, e.iniciar], [0, 0]);
  assert.deepEqual(e.antes.acao, { tipo: 'retomar', task: 'T1' }, 'sem espera a task sem agente é retomada');
  assert.match(e.antes.stop.texto, /T1/);
  assert.deepEqual(e.antes.esperas, []);
  assert.deepEqual(e.declarou, { rc: 0, evento: 'espera.declarada' });
  assert.deepEqual(e.durante.acao, { tipo: 'esperar', motivo: 'espera_declarada' });
  assert.equal(e.durante.stop.decision, undefined);
  assert.equal(e.durante.stop.texto, '', 'o Stop não diz nada com a task coberta');
  assert.deepEqual(e.durante.esperas.map(({ motivo, ref, task }) => ({ motivo, ref, task })), [{ motivo: 'coordenacao', ref: 'T9', task: 'T1' }]);
  assert.match(e.durante.esperas[0].ate, /^\d\d:\d\d$/, 'o prazo vai na hora local');
  assert.deepEqual(e.depois.acao, { tipo: 'retomar', task: 'T1' }, 'vencida, nada a encerra e a task volta a ser retomada');
  assert.match(e.depois.stop.texto, /T1/);
  assert.deepEqual(e.depois.esperas, []);
  assert.deepEqual(e.tipos, ['task.iniciada', 'espera.declarada'], 'ninguém gravou `espera.encerrada`: venceu sozinha');
});

test('fumaca-gm32-mutar-workflow: o revisor é negado no Edit do workflow e passa com `mutar`, o implementador não; a mutação morre no espelho, a worktree fica byte a byte igual e o espelho não deixa sobra', () => {
  const m = o.mutar;
  assert.deepEqual(m.guarda, { revisorEdita: 'deny', revisorMuta: null, implementadorMuta: 'deny' });
  assert.deepEqual(m.mutar, { rc: 0, resultados: [['ci-sem-push', 'morta']], mortas: 1 });
  assert.equal(m.worktreeIgual, true, 'a worktree da task não mudou');
  assert.deepEqual(m.sobras, [], 'nenhuma pasta de espelho');
  assert.equal(m.worktrees, 2, 'só a principal e a da T1');
});

test('fumaca-gm32-recursos: o `integrar` morto no meio da mutação deixa o banco falso sujo e a marca; a T3 sem `recursos` não o toca; a T2 com `recursos: [banco]` o restaura antes de medir e tira a marca', () => {
  const r = o.recursos;
  assert.equal(r.morreuSujo, true, 'a mutação sujou o banco antes de o processo morrer');
  assert.deepEqual(r.depoisDaMorte, { banco: 'SUJO\n', marca: true, restauros: '' }, 'sem ninguém para restaurar, a marca fica');
  assert.deepEqual([r.t3.rc, r.t3.integrada], [0, true]);
  assert.deepEqual(r.depoisDaT3, { banco: 'SUJO\n', marca: true, restauros: '' }, 'a task sem `recursos` não olha o banco');
  assert.deepEqual([r.t2.rc, r.t2.integrada], [0, true]);
  assert.deepEqual(r.depoisDaT2, { banco: 'LIMPO\n', marca: false, restauros: 'restaurou\n' }, 'os `recursos` da task trazem o restauro ao `integrar`, 1 vez, pelo comando da marca');
  assert.deepEqual(r.tipos, ['T3', 'T2']);
});

test('fumaca-gm32-dona-ilegivel: dona gravada com `pid` nulo; o `proxima` espera, a fila é do dono, o `assumir` recusa sem gravar; o hook do subagent é barrado; o `/gabarito-mestre:liberar` do dono grava a reabertura e o `proxima` despacha de novo', () => {
  const d = o.dona;
  assert.deepEqual([d.abrir, d.iniciar], [0, 0]);
  assert.deepEqual([d.dona.sessao, d.dona.pid, d.dona.inicio], ['SA', null, null], 'o `ps` que não se lê grava a dona sem o processo');
  assert.deepEqual(d.antes.acao, { tipo: 'esperar', motivo: 'dono_vivo' });
  assert.deepEqual(d.antes.itens, [['dono', ['T1'], null]], 'a fila mostra 1 item da dona ilegível, do dono');
  assert.deepEqual([d.assumir.rc, d.assumir.erro], [1, 'dona_ilegivel']);
  assert.equal(d.assumir.eventos, 1, 'a recusa não grava');
  assert.deepEqual(d.deSubagent, { decision: 'block', eventosNovos: 0 }, 'o subagent não libera');
  assert.equal(d.liberou.decision, null);
  assert.match(d.liberou.mensagem, /não tinha processo legível/);
  assert.match(d.liberou.mensagem, /Encerre a sessão antiga \(SA\)/);
  assert.deepEqual(d.liberou.reaberta, [['T1', 'dono', 'SD']], '1 `task.reaberta` do dono, na sessão do dono');
  assert.deepEqual([d.depois.acao, d.depois.itens, d.depois.fila], ['despachar', [['T1', 'implementador']], 0]);
});
