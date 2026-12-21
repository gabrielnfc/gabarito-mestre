/**
 * Caminhada sem LLM da 2.7.1 (GM-26 T10, P9): do pouso da conversa suja ao `iniciar` recusado no limite, pelos ADAPTADORES REAIS:
 * `loop.mjs` por processo filho e os gravadores do mod (`gravarContexto`, `gravarBase` de mod/painel.mjs, o `{argv, stdin}` que o host executa) por `spawnSync`.
 * Nenhum passo monta a leitura de contexto à mão e nenhum chama função pura da decisão: cada passo confere o estado GRAVADO (diário e `.harness/contexto/`).
 *
 * Passos (REQ-TOK-1, REQ-POU-1, REQ-SOM-1 não entra: a Sombra tem teste próprio):
 *  1. conversa suja (400 mil de 1 milhão, sem base, com task integrada e veredito antigos): `proxima` pede `decidido` antes do `pousar`;
 *  2. `pousar` sem o registro recusa `decidido_pendente` e não grava; `decidido --texto` grava `conversa.decidida` na sessão; `pousar` passa e traz `prompt_loop`;
 *  3. o `/clear` é SIMULADO (`sessao.inicio {origem: 'clear'}` de outra sessão): o `/clear` real não roda no CI (S8 REFUTADA, `fumaca-pouso.test.mjs`);
 *  4. 1º turno depois do /clear: leitura parcial (`aguardando`) ⇒ `proxima` despacha, sem limite nem zero; `iniciar` aceita;
 *  5. fim do turno: `gravarBase` grava a base (107 mil de 200 mil) e tira o `aguardando`; limite = 150 mil;
 *  6. 149.999 tokens segue (`despachar`); 150.000 ⇒ `pousar` sem `antes`; `iniciar` de implementador recusa e NADA é gravado.
 * NÃO COBRE: o mod desenhando o texto, o `/clear` real, sessão com LLM, janela desktop sem tokens.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import * as diario from '../../dist/diario.js';
import { ordenar, estadosPorTask } from '../../dist/loop.js';
import { gravarContexto as modContexto, gravarBase as modBase } from '../../../mod/painel.mjs';
import { ambiente, planoDe, IMPL_E, APROVA_E, INTEGRA_E, bytesDoDiario } from '../_loop-cli-helpers.mjs';

export const MILHAO = 1_000_000;
const TASKS = [{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }, { id: 'T2', deps: [], arquivos: ['src/t2.txt'] }, { id: 'T3', deps: [], arquivos: ['src/t3.txt'] }];
/** O onboarding do repo (o pouso por evento só vale com ele; mesma config do `fumaca-pouso`). */
const CONFIG = { gates: { suites: ["echo '# pass 1'"] }, loop: { slots: 2 }, fluxo: { resolvidoEm: '2026-11-01T00:00:00Z' } };

/** Executa o `{argv, stdin}` do mod como o host o executaria. */
function executar(amb, q) {
  if (q === null) throw new Error('o gravador do mod devolveu null: forma fora do contrato');
  const r = spawnSync(q.argv[0], q.argv.slice(1), { cwd: amb.dir, input: q.stdin, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`gravador do mod falhou: ${r.stderr}`);
}
const lerContexto = (amb, nome) => {
  const f = join(amb.dir, '.harness', 'contexto', nome);
  return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null;
};
const tipos = (amb) => amb.eventos().map((e) => e.tipo);

export function caminhar() {
  const amb = ambiente({ config: CONFIG, plano: planoDe(TASKS) });
  const mod = {
    contexto: (sessao, campos) => executar(amb, modContexto({ sessao, fonte: 'mod', emMs: Date.now() + 1000, ...campos })),
    base: (sessao, campos) => executar(amb, modBase({ sessao, emMs: Date.now() + 1000, ...campos })),
  };
  const proxima = (sessao) => amb.cli(['proxima', '--sessao', sessao, '--vivos', '0']);
  const o = { amb };

  // 0) o passado da entrega: T1 integrada com veredito (a fronteira existe), nenhuma base medida para a sessão S1
  amb.semear([...IMPL_E('T1'), APROVA_E('T1'), INTEGRA_E('T1')]);

  // 1) conversa suja: 400 mil de 1 milhão, sem `base.S1.json`
  mod.contexto('S1', { percent: 40, tokens: 400_000, janela: MILHAO });
  o.suja = { acao: proxima('S1').j.acao, base: lerContexto(amb, 'base.S1.json') };

  // 2) `pousar` sem o registro recusa e não grava; com `decidido`, passa
  const antes = bytesDoDiario(amb);
  const recusa = amb.cli(['pousar', '--sessao', 'S1']);
  o.recusa = { rc: recusa.rc, erro: recusa.j?.erro, intacto: JSON.stringify(bytesDoDiario(amb)) === JSON.stringify(antes) };
  const dec = amb.cli(['decidido', '--texto', 'usar a fila X', '--sessao', 'S1']);
  o.decidido = { rc: dec.rc, evento: amb.eventos().filter((e) => e.tipo === 'conversa.decidida').map((e) => ({ sessao: e.sessao, dados: e.dados })) };
  o.depoisDecidido = proxima('S1').j.acao;
  const pouso = amb.cli(['pousar', '--sessao', 'S1']);
  o.pouso = { rc: pouso.rc, j: pouso.j, tipos: tipos(amb).filter((t) => t === 'sessao.pouso') };
  o.pendente = proxima('S1').j;

  // 3) o /clear (simulado): `sessao.inicio {origem: 'clear'}` de outra sessão, depois do pouso
  const ultimo = Math.max(...amb.eventos().map((e) => Date.parse(e.ts)));
  const r = diario.append(amb.entregas, 'S2', { ts: new Date(ultimo + 1).toISOString(), autor: 't@t', sessao: 'S2', agente: 'orquestrador', tipo: 'sessao.inicio', dados: { origem: 'clear' } });
  if (!r.ok) throw new Error(JSON.stringify(r));

  // 4) 1º turno: leitura parcial (o motor ainda não deu o percent): "medindo"
  mod.contexto('S2', { tokens: 40_000, janela: 200_000, aguardando: true });
  const p4 = proxima('S2').j;
  o.parcial = { arquivo: lerContexto(amb, 'S2.json'), acao: p4.acao, sinais: p4.sinais, itens: p4.acao.itens?.map((i) => i.task) };
  const daS2 = { extra: { CLAUDE_CODE_SESSION_ID: 'S2' } }; // depois do /clear a dona é a S2, em todo comando
  o.abrirT2 = amb.cli(['abrir', 'T2'], daS2).rc;
  const ini2 = amb.cli(['iniciar', 'T2', 'implementador', '--sessao', 'S2']);
  o.iniciarT2 = { rc: ini2.rc, erro: ini2.j?.erro };

  // 5) fim do turno: a base (107 mil de 200 mil) e a leitura sem `aguardando`
  mod.base('S2', { tokens: 107_000, janela: 200_000 });
  o.base = { arquivo: lerContexto(amb, 'base.S2.json'), leitura: lerContexto(amb, 'S2.json') };

  // a task do turno termina: sem task em voo a fronteira volta a existir (o revisor ainda não iniciou)
  amb.commitNaWt('T2', 'src/t2.txt');
  o.concluirT2 = amb.cli(['concluir', 'T2'], daS2).rc;

  // 6) limite: 149.999 segue, 150.000 pousa (sem `antes`: a base está em arquivo), `iniciar` recusa sem gravar
  mod.contexto('S2', { percent: 74.9995, tokens: 149_999, janela: 200_000 });
  const abaixo = proxima('S2').j;
  o.abaixo = { acao: abaixo.acao, x: abaixo.sinais.x, itens: abaixo.acao.itens?.map((i) => `${i.task}:${i.papel}`) };
  mod.contexto('S2', { percent: 75, tokens: 150_000, janela: 200_000 });
  o.noLimite = proxima('S2').j.acao;
  o.abrirT3 = amb.cli(['abrir', 'T3'], daS2).rc;
  const antesDoIniciar = { diario: bytesDoDiario(amb), branches: amb.branches().join(',') };
  const ini3 = amb.cli(['iniciar', 'T3', 'implementador', '--sessao', 'S2']);
  o.iniciarT3 = { rc: ini3.rc, erro: ini3.j?.erro, intacto: JSON.stringify(bytesDoDiario(amb)) === JSON.stringify(antesDoIniciar.diario) && amb.branches().join(',') === antesDoIniciar.branches };

  // 7) o diário da caminhada: com e sem os 3 tipos novos o estado por task é o mesmo (a 2.7.0 não os conhece e os ignora)
  const ids = TASKS.map((t) => t.id);
  const NOVOS = ['conversa.decidida', 'despacho.negado', 'contexto.base_alta'];
  const estados = (evs) => {
    const ord = ordenar(evs);
    if (!ord.ok) throw new Error('diário fora de ordem');
    const e = estadosPorTask(ids, ord.eventos);
    if (!e.ok) throw new Error(`estadosPorTask: ${JSON.stringify(e)}`);
    return JSON.stringify([...e.estados].sort(([a], [b]) => a.localeCompare(b)));
  };
  const sem = amb.eventos().filter((e) => !NOVOS.includes(e.tipo));
  for (const [tipo, dados] of [['despacho.negado', { task: 'T3' }], ['contexto.base_alta', { base: 140_000, limite: 150_000, janela: 200_000 }]]) {
    const ap = diario.append(amb.entregas, 'S2', { ts: new Date().toISOString(), autor: 't@t', sessao: 'S2', agente: 'orquestrador', tipo, dados });
    if (!ap.ok) throw new Error(JSON.stringify(ap));
  }
  const com = amb.eventos();
  o.diario = { tiposNovos: NOVOS.filter((t) => com.some((e) => e.tipo === t)), semOsNovos: estados(sem), comOsNovos: estados(com), nEventos: [sem.length, com.length] };
  o.arquivosDeContexto = readdirSync(join(amb.dir, '.harness', 'contexto')).sort();
  return o;
}
