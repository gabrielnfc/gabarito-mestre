/**
 * Fumaça sem LLM da 2.8.0 (GM-27 T19, REQ-DNO-1, REQ-DNO-2, REQ-GAT-1): A inicia T1; a sessão auxiliar B roda `proxima` e o Stop sem gravar nada; com A viva, B não assume; A morre,
 * B assume, conclui e integra com a mutação de um banco falso, que o gate restaura (pela entrada de `gates.restaurar` e pelo `restaurar` da própria mutação). A caminhada é
 * `fumaca-gm27/caminhada.mjs` (adaptadores reais: `loop.mjs`, `stop-loop.mjs`, o `claude` FALSO); aqui só se afirma o que ela observou, e o esperado vem da spec, não da saída.
 * LIMITES DECLARADOS: o `claude` real e o `/clear` real não rodam no CI; o `restaurar` por `recursos` da task no `integrar` é da 2.8.1. Entra em `npm test`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { caminhar } from './fumaca-gm27/caminhada.mjs';

const o = await caminhar();

test('fumaca-gm27-dona: A inicia T1 e o evento traz a dona (sessão, processo, início e o hash da conta, nunca o caminho)', () => {
  assert.deepEqual([o.abrir, o.iniciar], [0, 0]);
  const d = o.donaGravada;
  assert.deepEqual(Object.keys(d).sort(), ['config', 'inicio', 'pid', 'sessao']);
  assert.deepEqual([d.sessao, d.pid], ['SA', o.pids.a]);
  assert.match(d.inicio, /^[A-Z][a-z]{2} [A-Z][a-z]{2} \d{1,2} \d\d:\d\d:\d\d \d{4}$/);
  assert.match(d.config, /^[0-9a-f]{12}$/);
});

test('fumaca-gm27-auxiliar: B, a sessão auxiliar do clone, roda `proxima` e o Stop com a T1 de A viva: nenhum evento, nenhum byte de `.harness` mudou, e o Stop só avisa', () => {
  const x = o.auxiliar;
  // controle: a mesma fotografia vê a escrita do Stop da dona (sem isto, "nada mudou" não provaria nada)
  assert.equal(o.controle.stop.decision, 'block', 'o Stop da dona cobra o despacho');
  assert.ok(o.controle.mudou.length > 0, 'a fotografia enxerga o que o Stop da dona grava');
  assert.equal(x.eventos, 0, 'nenhum evento novo');
  assert.deepEqual(x.mudou, [], 'nenhum arquivo de .harness (fora das worktrees) nem da pasta de estado mudou: contador e fila intactos');
  assert.equal(x.proxima.tipo, 'despachar', 'a T2 é livre: o `proxima` a mostra, e a T1 de A fica fora');
  assert.deepEqual(x.proxima.itens.map((i) => i.task), ['T2']);
  assert.equal(x.stopRc, 0);
  assert.equal(x.stop.decision, undefined, 'o Stop da sessão auxiliar nunca bloqueia');
  assert.match(x.stop.systemMessage, /a task T1 está em voo e a dona dela é outra sessão viva; este Stop só avisa \(não bloqueia, não conta e não grava nada\)/);
});

test('fumaca-gm27-assumir: com A viva o `assumir` de B é recusado sem gravar; com A morta ele grava a task.assumida com a prova processo_morto e B como dona', () => {
  assert.deepEqual(o.assumirComAViva, { rc: 1, erro: 'dono_vivo', eventos: 0 });
  assert.equal(o.assumir.rc, 0, JSON.stringify(o.assumir.j));
  const a = o.assumida;
  assert.deepEqual(Object.keys(a.dados).sort(), ['dono', 'prova', 'task']);
  assert.deepEqual([a.dados.task, a.dados.prova], ['T1', 'processo_morto']);
  assert.deepEqual([a.dados.dono.sessao, a.dados.dono.pid, a.dados.dono.inicio], ['SB', a.pidDeB, a.inicioDeB]);
  assert.notEqual(a.dados.dono.pid, o.pids.a, 'a dona nova não é o processo que morreu');
});

test('fumaca-gm27-integra-e-restaura: B conclui, revisa e integra T1; as 2 mutações sujam o banco falso e o gate o devolve limpo (a da config e a da própria mutação, na ordem), sem marca de sujo', () => {
  assert.deepEqual([o.concluir, o.revisor, o.veredito], [0, 0, 0]);
  assert.equal(o.integrar.rc, 0, `${o.integrar.erro} ${o.integrar.mensagem}`);
  assert.deepEqual(o.integrar.mutacoes, { total: 2, mortas: 2 });
  assert.deepEqual(o.integrada.mutacoes, { total: 2, mortas: 2 }, 'o diário traz o que o gate mediu');
  assert.equal(o.banco, 'LIMPO\n', 'o banco falso volta limpo');
  assert.deepEqual(o.log, ['restauro-config', 'restauro-mutacao'], 'a entrada de gates.restaurar restaurou a 1ª; o `restaurar` da mutação, a 2ª');
  assert.deepEqual(o.marcas, [], 'nenhum recurso ficou marcado como sujo');
  assert.deepEqual(o.tipos, ['task.iniciada', 'task.assumida', 'task.concluida', 'task.iniciada', 'review.veredito', 'task.integrada']);
});

test('diario-novo-estado-igual: o diário real da caminhada, com e sem `task.assumida` e sem o campo `dono`, dá o mesmo estado por task (a volta para a 2.7.2)', () => {
  const d = o.diarioNovo;
  assert.deepEqual(d.tiposNovosNoDiario, ['task.assumida'], 'o diário tem um tipo da 2.8.0');
  assert.equal(d.comDono, 2, 'as 2 `task.iniciada` trazem a dona');
  assert.deepEqual(d.eventos, [6, 5], 'só a `task.assumida` sai');
  assert.equal(d.comOsNovos, d.semOsNovos);
  // a conta de progresso (o que zera o `sem_progresso`) também não muda: nenhum dos 7 tipos novos é progresso
  assert.deepEqual(d.progressoNovos, [], 'nenhum tipo da 2.8.0 conta como progresso');
  assert.equal(d.progresso[0], d.progresso[1]);
  assert.ok(d.progresso[0] > 0, 'a conta tem o que contar');
  assert.match(d.semOsNovos, /"T1",\{"estado":"integrada"/);
  assert.match(d.semOsNovos, /"T2",\{"estado":"pendente"/);
});
