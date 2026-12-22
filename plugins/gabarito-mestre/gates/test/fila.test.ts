/** Testes da fila do orquestrador (GM-31 T3, REQ-FIL-1 e REQ-SOM-1). Mutações: test/mutacoes/gm31-t3.json (T3a a T3k). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  comFila, deveGravarFalha, duvidasDoDono, falhasDaSombra, FALHAS_DA_SOMBRA_MAX, filaDe, linhasDeProgresso, operacaoAberta, perguntaDaDuvida, reancorarEmendas, recategorizadaDe, seguradas,
} from '../src/fila.ts';
import type { ContextoDaFila, ItemFila } from '../src/fila.ts';
import { loteDoDono } from '../src/depende.ts';
import { freioDaLiberacao, sombraDecideOTeto } from '../src/loop.ts';
import { SOMBRA_TIPO_RE } from '../src/formas.ts';
import type { AcaoLoop, Evento, Plano, TipoEvento } from '../src/tipos.ts';

const GATES = join(dirname(fileURLToPath(import.meta.url)), '..');
type Dados = Record<string, unknown>;
type Lin = [string, TipoEvento, Dados];

const H = (c: string): string => c.repeat(64);
const H1 = H('a');
const H2 = H('b');
const H3 = H('c');

/** Diário com `seq` por sessão e `ts` crescente pela posição. */
function diario(...ls: Lin[]): Evento[] {
  const seqs = new Map<string, number>();
  return ls.map(([sessao, tipo, dados], i) => {
    const seq = (seqs.get(sessao) ?? 0) + 1;
    seqs.set(sessao, seq);
    return { seq, ts: new Date(Date.UTC(2026, 11, 18, 12, 0, i)).toISOString(), autor: 'a', sessao, agente: 'o', tipo, dados, hash_anterior: null };
  });
}
const id = (evs: Evento[], n: number): string => `${evs[n].sessao}:${evs[n].seq}`;
const plano = (): Plano => ({
  entrega: 'GM-99',
  tasks: [
    { id: 'T3', deps: [], arquivos: ['a.ts'], reqs: ['REQ-FIL-1'] },
    { id: 'T4', deps: ['T3'], arquivos: ['b.ts'], reqs: ['REQ-SES-1'] },
    { id: 'T5', deps: [], arquivos: ['c.ts'], reqs: ['REQ-SOM-1'] },
  ],
});
const ctx = (c: Partial<ContextoDaFila> = {}): ContextoDaFila => ({ liberaTeto: false, julgaEmendas: false, vivos: 0, sessao: null, ...c });

const ini = (): Lin => ['s1', 'sessao.inicio', {}];
const duvida = (texto: string, categoria: string, task?: string, sessao = 's1'): Lin => [sessao, 'duvida.aberta', { texto, categoria, opcoes: ['sim', 'não'], ...(task === undefined ? {} : { task }) }];
const consultada = (item: string, hash: string): Lin => ['s1', 'fila.consultada', { item, pergunta_hash: hash }];
const semIndefinidos = (d: Dados): Dados => Object.fromEntries(Object.entries(d).filter(([, v]) => v !== undefined));
const decisao = (hash: string, extra: Dados = {}): Lin => ['s1', 'decisao.sombra', semIndefinidos({ pergunta_hash: hash, task: 'T3', resposta: 'sim, pela spec', arquivo: 'a.md', pergunta_enviesada: false, fontes: ['spec:1'], ...extra })];
const falhou = (hash: string): Lin => ['s1', 'sombra.falhou', { pergunta_hash: hash, motivo: 'sem resposta' }];
const opFalhou = (comando: string, task?: string, motivo = 'rc 1'): Lin => ['s1', 'operacao.falhou', { comando, motivo, ...(task === undefined ? {} : { task }) }];
const emendaProposta = (req = 'REQ-FIL-1'): Lin => ['emendas', 'emenda.proposta', { req, diff: 'd', fato: 'f', alternativa: 'a', evidencia: 'e', causa: 'tecnica', arquivos: ['docs/x.md'] }];
const taskNoTeto = (t: string): Lin[] => [
  ['s1', 'task.iniciada', { task: t, papel: 'implementador' }], ['s1', 'task.concluida', { task: t, sha: 'abc' }],
  ['s1', 'review.veredito', { task: t, veredito: 'REPROVADO', rodada: 1, major: 1, blocker: 0 }],
  ['s1', 'task.iniciada', { task: t, papel: 'correcao' }], ['s1', 'task.concluida', { task: t, sha: 'abc' }],
  ['s1', 'review.veredito', { task: t, veredito: 'REPROVADO', rodada: 2, major: 1, blocker: 0 }],
];
const aprovada = (t: string): Lin[] => [
  ['s1', 'task.iniciada', { task: t, papel: 'implementador' }], ['s1', 'task.concluida', { task: t, sha: 'abc' }],
  ['s1', 'review.veredito', { task: t, veredito: 'APROVADO', rodada: 1, major: 0, blocker: 0 }],
];
const doTipo = (fila: ItemFila[], tipo: string): ItemFila[] => fila.filter((i) => i.tipo === tipo);

// ── a tabela de tipos ──────────────────────────────────────────────────────────────────────────────────────────────────────────

test('fila-tabela-de-tipos: cada tipo com responsável, tasks, fecha, desde e comando', () => {
  const evs = diario(
    ini(),
    duvida('o contrato é fechado?', 'tecnica', 'T3'),
    ...taskNoTeto('T5'),
    emendaProposta(),
    opFalhou('loop.mjs integrar T4', 'T4', 'conflito'),
    ['s1', 'dono.mensagem', { sha256: H('d'), chars: 12 }],
  );
  const fila = filaDe(plano(), evs, ctx({ liberaTeto: true, julgaEmendas: true, sessao: 's1' }));
  assert.deepEqual(fila.map((i) => i.tipo), ['duvida', 'teto', 'emenda', 'operacao', 'mensagem']);
  const [d] = doTipo(fila, 'duvida');
  assert.equal(d.id, id(evs, 1));
  assert.equal(d.responsavel, 'sombra');
  assert.deepEqual(d.tasks, ['T3']);
  assert.equal(d.fecha, 'decisao.sombra da pergunta, sem fora_da_regra, ou dono.resposta');
  assert.equal(d.desde, evs[1].ts);
  assert.equal(d.etapa, 'perguntar');
  assert.equal(d.comando, `sombra.mjs perguntar --duvida ${id(evs, 1)}`);
  assert.equal(d.texto, 'o contrato é fechado?');
  const [t] = doTipo(fila, 'teto');
  assert.equal(t.id, id(evs, 7), 'o id é o do último veredito da task');
  assert.deepEqual([t.responsavel, t.tasks, t.etapa, t.comando], ['sombra', ['T5'], 'perguntar', 'sombra.mjs perguntar --task T5 --libera-teto']);
  assert.equal(t.fecha, 'a task sair de no_teto (liberação)');
  assert.equal(t.desde, evs[7].ts);
  const [e] = doTipo(fila, 'emenda');
  assert.equal(e.id, 'emendas:1');
  assert.deepEqual([e.responsavel, e.tasks, e.etapa], ['sombra', ['T3'], 'perguntar']);
  assert.equal(e.comando, 'sombra.mjs perguntar --req REQ-FIL-1 --proposta 1 --pergunta "Julgar a emenda 1: aprovar ou rejeitar?"');
  assert.equal(e.fecha, 'spec.emendada ou emenda.rejeitada');
  assert.equal(e.desde, evs[8].ts);
  const [o] = doTipo(fila, 'operacao');
  assert.equal(o.id, id(evs, 9));
  assert.deepEqual([o.responsavel, o.tasks, o.etapa, o.comando], ['orquestrador', ['T4'], 'tratar', null]);
  assert.deepEqual(o.alternativas, ['integrar T4', `loop.mjs fila resolver ${id(evs, 9)} --resultado <o que foi feito>`]);
  assert.equal(o.desde, evs[9].ts);
  assert.match(o.texto, /integrar T4 \(T4\) falhou 1x: conflito/);
  const [m] = doTipo(fila, 'mensagem');
  assert.equal(m.id, id(evs, 10));
  assert.deepEqual([m.responsavel, m.tasks, m.etapa, m.fecha], ['orquestrador', [], 'tratar', 'aprendizado ou aprendizado.nada']);
  assert.equal(m.desde, evs[10].ts);
});

test('fila-mais-antigo-primeiro e diario-que-nao-ordena-vira-vazio', () => {
  const evs = diario(duvida('a?', 'regra_negocio'), duvida('b?', 'custo'));
  assert.deepEqual(filaDe(plano(), evs, ctx()).map((i) => i.texto), ['a?', 'b?']);
  const quebrado = [evs[1], evs[0]].map((e, i) => ({ ...e, seq: 2 - i }));
  assert.deepEqual(filaDe(plano(), [quebrado[0], { ...quebrado[0] }], ctx()), []);
  assert.deepEqual(filaDe(plano(), 'x' as unknown as Evento[], ctx()), []);
});

test('dono-categoria-fora-da-tecnica: dúvida de outra categoria é do dono, com a categoria no motivo e as opções, e segura a task', () => {
  const evs = diario(duvida('qual a regra?', 'regra_negocio', 'T3'));
  const [i] = filaDe(plano(), evs, ctx());
  assert.deepEqual([i.responsavel, i.etapa, i.comando, i.motivo, i.opcoes, i.tasks], ['dono', 'responder', null, 'regra_negocio', ['sim', 'não'], ['T3']]);
  assert.deepEqual([...seguradas(evs).porDuvida], ['T3']);
});

test('nota-duvida-antiga-e-do-dono: sem categoria, com a Sombra consultada ou não, e não segura task', () => {
  const evs = diario(['s1', 'nota', { tipo: 'duvida', texto: 'devo seguir?', opcoes: ['sim', 'não'] }]);
  const [i] = filaDe(plano(), evs, ctx());
  assert.deepEqual([i.tipo, i.responsavel, i.etapa, i.motivo, i.tasks, i.opcoes], ['duvida', 'dono', 'responder', 'sem_categoria', [], ['sim', 'não']]);
  assert.deepEqual([...seguradas(evs).porDuvida], []);
  assert.deepEqual(duvidasDoDono(evs).map((x) => x.id), [i.id]);
  const respondida = diario(['s1', 'nota', { tipo: 'duvida', texto: 'devo seguir?', opcoes: ['sim', 'não'] }], ['s1', 'dono.resposta', { pergunta: 's1:1', opcao: 1, rotulo: 'sim' }]);
  assert.deepEqual(filaDe(plano(), respondida, ctx()), []);
});

test('nota-duvida-de-emenda-julgada-depois-some: a mesma obsolescência das perguntas', () => {
  const evs = diario(['s1', 'nota', { tipo: 'duvida', texto: 'Emenda 1: aprovar?', opcoes: ['sim', 'não'] }], ['s1', 'emenda.rejeitada', { proposta_seq: 1, origem: 'dono' }]);
  assert.deepEqual(filaDe(plano(), evs, ctx()), []);
});

// ── dúvida técnica e a Sombra ─────────────────────────────────────────────────────────────────────────────────────────────────

test('fora-da-regra-vai-ao-dono: a decisão fora_da_regra não fecha; passa ao dono com a pergunta e o motivo e a task segue segurada', () => {
  const evs = diario(duvida('qual o limite?', 'tecnica', 'T3'), consultada('s1:1', H1), decisao(H1, { fora_da_regra: true, resposta: 'a spec não diz', fontes: undefined }));
  const [i] = filaDe(plano(), evs, ctx());
  assert.deepEqual([i.responsavel, i.etapa, i.motivo, i.hash, i.resposta, i.texto, i.fecha], ['dono', 'responder', 'fora_da_regra', H1, 'a spec não diz', 'qual o limite?', 'dono.resposta']);
  assert.deepEqual([...seguradas(evs).porDuvida], ['T3']);
  assert.deepEqual(duvidasDoDono(evs).map((x) => x.id), ['s1:1']);
  const fechada = diario(duvida('qual o limite?', 'tecnica', 'T3'), consultada('s1:1', H1), decisao(H1));
  assert.deepEqual(filaDe(plano(), fechada, ctx()), []);
  assert.deepEqual([...seguradas(fechada).porDuvida], []);
  const porDono = diario(duvida('qual o limite?', 'tecnica', 'T3'), consultada('s1:1', H1), decisao(H1, { fora_da_regra: true, fontes: undefined }), ['s1', 'dono.resposta', { pergunta: 's1:1', opcao: 1, rotulo: 'sim' }]);
  assert.deepEqual(filaDe(plano(), porDono, ctx()), []);
});

test('sombra-falha-2-vai-ao-dono: dúvida, emenda e teto; a suspensão cai e a task segue segurada', () => {
  const evsD = diario(duvida('qual?', 'tecnica', 'T3'), consultada('s1:1', H1), falhou(H1), consultada('s1:1', H2), falhou(H2));
  assert.equal(falhasDaSombra(evsD, 's1:1'), 2);
  const [d] = filaDe(plano(), evsD, ctx());
  assert.deepEqual([d.responsavel, d.motivo, d.etapa], ['dono', 'sombra_falhou', 'responder']);
  assert.deepEqual([...seguradas(evsD).porDuvida], ['T3']);
  const umaSo = diario(duvida('qual?', 'tecnica', 'T3'), consultada('s1:1', H1), falhou(H1));
  assert.equal(filaDe(plano(), umaSo, ctx())[0].responsavel, 'sombra');
  // a suspensão cai: só item do dono ⇒ a base segue, com o implementador
  const base: AcaoLoop = { tipo: 'despachar', itens: [{ task: 'T5', papel: 'implementador' }] };
  assert.deepEqual(comFila(base, filaDe(plano(), evsD, ctx()), true), base);

  const evsE = diario(emendaProposta(), consultada('emendas:1', H1), falhou(H1), consultada('emendas:1', H2), falhou(H2));
  const [e] = filaDe(plano(), evsE, ctx({ julgaEmendas: true }));
  assert.deepEqual([e.tipo, e.responsavel, e.motivo], ['emenda', 'dono', 'sombra_falhou']);

  const evsT = diario(...taskNoTeto('T5'), consultada('s1:6', H1), falhou(H1), consultada('s1:6', H2), falhou(H2));
  const [t] = filaDe(plano(), evsT, ctx({ liberaTeto: true }));
  assert.deepEqual([t.tipo, t.responsavel, t.motivo], ['teto', 'dono', 'sombra_falhou']);
  const umaTeto = diario(...taskNoTeto('T5'), consultada('s1:6', H1), falhou(H1));
  assert.equal(filaDe(plano(), umaTeto, ctx({ liberaTeto: true }))[0].responsavel, 'sombra');
});

test('falhas-da-sombra-conta-o-comando-do-item: sombra perguntar <item> falhou conta no item e não abre outro', () => {
  const evs = diario(duvida('qual?', 'tecnica', 'T3'), opFalhou('sombra perguntar s1:1', 'T3'), opFalhou('sombra.mjs perguntar s1:1', 'T3'));
  assert.equal(falhasDaSombra(evs, 's1:1'), 2);
  const fila = filaDe(plano(), evs, ctx());
  assert.equal(doTipo(fila, 'operacao').length, 0);
  assert.deepEqual([fila[0].responsavel, fila[0].motivo], ['dono', 'sombra_falhou']);
  assert.equal(FALHAS_DA_SOMBRA_MAX, 2);
  assert.equal(falhasDaSombra('x' as unknown as Evento[], 's1:1'), 0);
});

test('comando-da-sombra-com-flag-nao-e-de-item: só o id de item no 1º argumento liga a falha ao item', () => {
  const evs = diario(duvida('qual?', 'tecnica', 'T3'), opFalhou('sombra perguntar --req REQ-FIL-1', 'T3'));
  assert.equal(falhasDaSombra(evs, 's1:1'), 0);
  const fila = filaDe(plano(), evs, ctx());
  assert.deepEqual(fila.map((i) => [i.tipo, i.responsavel]), [['duvida', 'sombra'], ['operacao', 'orquestrador']]);
});

test('perguntar-falhou-2-vai-ao-dono: a 2ª falha do sombra perguntar da task passa ao dono, comando_falhou, com as duas opções', () => {
  const uma = diario(opFalhou('sombra perguntar', 'T3', 'sem REQ'));
  const [o1] = filaDe(plano(), uma, ctx());
  assert.deepEqual([o1.tipo, o1.responsavel, o1.etapa], ['operacao', 'orquestrador', 'tratar']);
  const duas = diario(opFalhou('sombra perguntar', 'T3', 'sem REQ'), opFalhou('sombra perguntar', 'T3', 'sem REQ de novo'));
  const fila = filaDe(plano(), duas, ctx());
  assert.equal(fila.length, 1, 'a 2ª falha do mesmo par não abre outro item');
  assert.deepEqual([fila[0].id, fila[0].responsavel, fila[0].motivo, fila[0].etapa, fila[0].comando, fila[0].opcoes], ['s1:1', 'dono', 'comando_falhou', 'responder', null, ['tentar de novo', 'seguir sem a Sombra']]);
  assert.deepEqual([...seguradas(duas).porOperacao], ['T3']);
  // outra task é outro par
  const outras = diario(opFalhou('sombra perguntar', 'T3'), opFalhou('sombra perguntar', 'T4'));
  assert.deepEqual(filaDe(plano(), outras, ctx()).map((i) => i.responsavel), ['orquestrador', 'orquestrador']);
  // o dono responde: sai
  const respondida = diario(opFalhou('sombra perguntar', 'T3'), opFalhou('sombra perguntar', 'T3'), ['s1', 'dono.resposta', { pergunta: 's1:1', opcao: 2, rotulo: 'seguir sem a Sombra' }]);
  assert.deepEqual(filaDe(plano(), respondida, ctx()), []);
});

test('etapa-registrar-antes-de-reperguntar: consulta sem decisão nem falha, na mesma conversa e sem vivos, vai a registrar com o hash; o perguntar é a alternativa', () => {
  const evs = diario(ini(), duvida('qual?', 'tecnica', 'T3'), consultada('s1:2', H1));
  const [i] = filaDe(plano(), evs, ctx({ sessao: 's1' }));
  assert.deepEqual([i.etapa, i.hash, i.aguardando, i.comando], ['registrar', H1, false, `sombra.mjs registrar ${H1} <resposta.json>`]);
  assert.deepEqual(i.alternativas, ['sombra.mjs perguntar --duvida s1:2']);
});

test('consulta-com-falha-volta-a-perguntar: a consulta que falhou não tem resposta a registrar', () => {
  const evs = diario(ini(), duvida('qual?', 'tecnica', 'T3'), consultada('s1:2', H1), falhou(H1));
  const [i] = filaDe(plano(), evs, ctx({ sessao: 's1' }));
  assert.deepEqual([i.responsavel, i.etapa, i.comando, i.aguardando], ['sombra', 'perguntar', 'sombra.mjs perguntar --duvida s1:2', false]);
  // a falha de outra pergunta não a cobre
  const outra = diario(ini(), duvida('qual?', 'tecnica', 'T3'), consultada('s1:2', H1), falhou(H2));
  assert.equal(filaDe(plano(), outra, ctx({ sessao: 's1' }))[0].etapa, 'registrar');
});

test('aguardando-so-com-vivo-e-na-mesma-conversa', () => {
  const evs = diario(ini(), duvida('qual?', 'tecnica', 'T3'), consultada('s1:2', H1));
  assert.equal(filaDe(plano(), evs, ctx({ sessao: 's1', vivos: 0 }))[0].aguardando, false, 'sem vivo não espera');
  assert.equal(filaDe(plano(), evs, ctx({ sessao: 's1', vivos: 1 }))[0].aguardando, true, 'vivo na mesma conversa espera');
  const semConsulta = diario(ini(), duvida('qual?', 'tecnica', 'T3'));
  assert.equal(filaDe(plano(), semConsulta, ctx({ sessao: 's1', vivos: 2 }))[0].aguardando, false, 'sem consulta não há o que esperar');
  const comDecisaoDeCategoria = diario(ini(), duvida('qual?', 'tecnica', 'T3'), consultada('s1:2', H1), decisao(H1, { categoria_errada: true }));
  assert.equal(filaDe(plano(), comDecisaoDeCategoria, ctx({ sessao: 's1', vivos: 2 }))[0].aguardando, false, 'consulta respondida não espera');
});

test('sombra-negada-volta-depois-do-clear: pergunta feita, Agent da Sombra negado, /clear: o item volta a perguntar em vez de esperar para sempre', () => {
  const evs = diario(ini(), duvida('qual?', 'tecnica', 'T3'), consultada('s1:2', H1), ['s2', 'sessao.inicio', {}]);
  const [i] = filaDe(plano(), evs, ctx({ sessao: 's2', vivos: 1 }));
  assert.deepEqual([i.etapa, i.aguardando, i.comando], ['perguntar', false, 'sombra.mjs perguntar --duvida s1:2']);
  // sem conversa conhecida, o vivo segura (a conversa é a mesma até prova em contrário)
  assert.equal(filaDe(plano(), evs, ctx({ sessao: null, vivos: 1 }))[0].aguardando, true);
  // a retomada da mesma sessão não é outra conversa
  const retomada = diario(ini(), duvida('qual?', 'tecnica', 'T3'), consultada('s1:2', H1), ini());
  assert.equal(filaDe(plano(), retomada, ctx({ sessao: 's1', vivos: 1 }))[0].aguardando, true);
});

test('pergunta-interrompida-nao-conta-como-falha: pouso ou /clear sem sombra.falhou não soma falha; deveGravarFalha só diz que cabe gravar', () => {
  const evs = diario(ini(), duvida('qual?', 'tecnica', 'T3'), consultada('s1:2', H1), ['s2', 'sessao.inicio', {}]);
  assert.equal(falhasDaSombra(evs, 's1:2'), 0);
  assert.equal(filaDe(plano(), evs, ctx({ sessao: 's2' }))[0].responsavel, 'sombra');
  assert.equal(deveGravarFalha(evs, 's1:2', H1), true, 'a repergunta grava o sombra.falhou: a regra do plano');
  const gravada = diario(ini(), duvida('qual?', 'tecnica', 'T3'), consultada('s1:2', H1), falhou(H1));
  assert.equal(falhasDaSombra(gravada, 's1:2'), 1);
  assert.equal(deveGravarFalha(gravada, 's1:2', H1), false, 'já tem sombra.falhou depois');
});

test('deve-gravar-falha: só com consulta do item sem decisão nem sombra.falhou depois dela', () => {
  const base = [ini(), duvida('qual?', 'tecnica', 'T3')] as Lin[];
  assert.equal(deveGravarFalha(diario(...base), 's1:2', H1), false, 'sem consulta');
  assert.equal(deveGravarFalha(diario(...base, consultada('s1:2', H1)), 's1:2', H1), true);
  assert.equal(deveGravarFalha(diario(...base, consultada('s1:2', H1)), 's1:2', H2), true, 'sem consulta com o hash, vale a última do item');
  assert.equal(deveGravarFalha(diario(...base, consultada('s1:2', H1), decisao(H1)), 's1:2', H1), false, 'com decisão');
  assert.equal(deveGravarFalha(diario(...base, consultada('s1:2', H1), falhou(H1)), 's1:2', H1), false, 'com falha');
  assert.equal(deveGravarFalha(diario(...base, consultada('s1:2', H1), falhou(H1), consultada('s1:2', H2)), 's1:2', H2), true, 'a falha de outro hash não vale');
  assert.equal(deveGravarFalha(diario(...base, consultada('s1:9', H1)), 's1:2', H1), false, 'consulta de outro item');
  assert.equal(deveGravarFalha(null as unknown as Evento[], 's1:2', H1), false);
});

test('deve-gravar-falha-consulta-depois-da-decisao: consulta A, decisão A, consulta A (o cache) não é pergunta aberta, nem para A nem para um hash novo (T43, backlog 381)', () => {
  const base = [ini(), duvida('qual?', 'tecnica', 'T3')] as Lin[];
  const cache = diario(...base, consultada('s1:2', H1), decisao(H1), consultada('s1:2', H1));
  assert.equal(deveGravarFalha(cache, 's1:2', H1), false, 'o mesmo hash: a decisão anterior o respondeu');
  assert.equal(deveGravarFalha(cache, 's1:2', H2), false, 'hash novo: cai na última consulta do item, que já tem decisão');
  // 3 voltas: o cache repetido segue sem pergunta aberta
  assert.equal(deveGravarFalha(diario(...base, consultada('s1:2', H1), decisao(H1), consultada('s1:2', H1), consultada('s1:2', H1)), 's1:2', H2), false);
  // controle: sem a decisão a mesma sequência é pergunta aberta, e a decisão de OUTRO hash não responde
  assert.equal(deveGravarFalha(diario(...base, consultada('s1:2', H1), consultada('s1:2', H1)), 's1:2', H1), true);
  assert.equal(deveGravarFalha(diario(...base, consultada('s1:2', H1), decisao(H3), consultada('s1:2', H1)), 's1:2', H1), true, 'decisão de outro hash não conta');
  // a pergunta nova (B) feita depois da decisão de A segue aberta quando ninguém a respondeu
  assert.equal(deveGravarFalha(diario(...base, consultada('s1:2', H1), decisao(H1), consultada('s1:2', H2)), 's1:2', H2), true, 'B sem decisão: aberta');
  // decisão ANTES da 1ª consulta do hash (posição menor) e consulta depois: é o cache; a decisão depois da consulta fecha como sempre
  assert.equal(deveGravarFalha(diario(...base, consultada('s1:2', H1), decisao(H1)), 's1:2', H1), false);
});

test('operacao-aberta: o item da operação que falhou, por verbo e task; sai com a prova, com a fila.resolvida e com o dono; outra task, outro verbo e sombra perguntar não casam (T43, backlog 384)', () => {
  const fechou = (item: string): Lin => ['s1', 'fila.resolvida', { item, resultado: 'feito' }];
  const abre = diario(opFalhou('abrir T1', 'T1', 'worktree_falhou: x'), opFalhou('abrir T1', 'T1', 'banco_falhou: y'));
  assert.deepEqual(operacaoAberta(abre, 'abrir', 'T1'), { id: 's1:1', motivo: 'banco_falhou: y' }, 'o id é o da 1ª falha; o motivo, o da última');
  assert.equal(operacaoAberta(abre, 'integrar', 'T1'), null, 'outro verbo');
  assert.equal(operacaoAberta(abre, 'abrir', 'T2'), null, 'outra task');
  assert.equal(operacaoAberta(diario(opFalhou('sombra perguntar', 'T1')), 'abrir', 'T1'), null);
  assert.equal(operacaoAberta(diario(opFalhou('abrir T1', 'T1'), fechou('s1:1')), 'abrir', 'T1'), null, 'fila.resolvida fecha');
  assert.equal(operacaoAberta(diario(opFalhou('abrir T1', 'T1'), ['s1', 'task.iniciada', { task: 'T1', papel: 'implementador' }]), 'abrir', 'T1'), null, 'a prova da operação fecha');
  assert.deepEqual(operacaoAberta(diario(opFalhou('integrar T1', 'T1', 'fechar_falhou: z')), 'integrar', 'T1'), { id: 's1:1', motivo: 'fechar_falhou: z' });
  assert.equal(operacaoAberta('x' as unknown as Evento[], 'abrir', 'T1'), null);
});

test('reancorar-emenda-fora-da-spec: REQ fora da spec e proposta com task ⇒ --task; proposta sem task, REQ na spec, sem predicado verdadeiro e fora da emenda ficam como estavam (T43, #124)', () => {
  const comTask = (req: string, task: string): Lin => ['emendas', 'emenda.proposta', { req, task, diff: 'd', fato: 'f', alternativa: 'a', evidencia: 'e', causa: 'tecnica', arquivos: ['docs/x.md'] }];
  const PERGUNTA = (flag: string): string => `sombra.mjs perguntar ${flag} --proposta 1 --pergunta "Julgar a emenda 1: aprovar ou rejeitar?"`;
  const evs = diario(comTask('REQ-FIL-1', 'T3'));
  const itens = filaDe(plano(), evs, ctx({ julgaEmendas: true }));
  assert.equal(itens[0].comando, PERGUNTA('--req REQ-FIL-1'), 'controle: sem o predicado a saída é a de hoje');
  const nova = reancorarEmendas(itens, evs, (req) => req === 'REQ-FIL-1');
  assert.equal(nova[0].comando, PERGUNTA('--task T3'));
  assert.deepEqual([nova[0].id, nova[0].tasks, nova[0].etapa, nova[0].responsavel], [itens[0].id, itens[0].tasks, itens[0].etapa, itens[0].responsavel], 'só o comando muda');
  assert.equal(itens[0].comando, PERGUNTA('--req REQ-FIL-1'), 'a lista de entrada não muda');
  // a REQ que a spec tem, o predicado que lança e o que devolve outra coisa que true: como estava
  assert.equal(reancorarEmendas(itens, evs, () => false)[0].comando, PERGUNTA('--req REQ-FIL-1'));
  assert.equal(reancorarEmendas(itens, evs, () => { throw new Error('spec ilegível'); })[0].comando, PERGUNTA('--req REQ-FIL-1'));
  assert.equal(reancorarEmendas(itens, evs, (() => 'sim') as unknown as (r: string) => boolean)[0].comando, PERGUNTA('--req REQ-FIL-1'));
  // proposta sem task: a saída é a de hoje
  const semTask = diario(emendaProposta());
  const itensSem = filaDe(plano(), semTask, ctx({ julgaEmendas: true }));
  assert.equal(reancorarEmendas(itensSem, semTask, () => true)[0].comando, PERGUNTA('--req REQ-FIL-1'));
  // âncora task: continua --task
  const porTask = diario(['emendas', 'emenda.proposta', { task: 'T3', diff: 'd', fato: 'f', alternativa: 'a', evidencia: 'e', causa: 'tecnica', arquivos: ['docs/x.md'] }]);
  assert.equal(reancorarEmendas(filaDe(plano(), porTask, ctx({ julgaEmendas: true })), porTask, () => true)[0].comando, PERGUNTA('--task T3'));
  // a etapa registrar leva o perguntar nas alternativas: troca também
  const consultada1: Lin = ['s1', 'fila.consultada', { item: 'emendas:1', pergunta_hash: H1 }];
  const reg = diario(ini(), comTask('REQ-FIL-1', 'T3'), consultada1);
  const itensReg = filaDe(plano(), reg, ctx({ julgaEmendas: true, sessao: 's1' }));
  assert.equal(itensReg[0].etapa, 'registrar');
  assert.deepEqual(itensReg[0].alternativas, [PERGUNTA('--req REQ-FIL-1')]);
  assert.deepEqual(reancorarEmendas(itensReg, reg, () => true)[0].alternativas, [PERGUNTA('--task T3')]);
  // item que não é de emenda e diário que não ordena: intactos
  const duv = filaDe(plano(), diario(duvida('a?', 'regra_negocio')), ctx());
  assert.deepEqual(reancorarEmendas(duv, diario(duvida('a?', 'regra_negocio')), () => true), duv);
  assert.equal(reancorarEmendas(itens, null as unknown as Evento[], () => true), itens);
});

// ── as perguntas à Sombra têm hash próprio ──────────────────────────────────────────────────────────────────────────────────────

test('perguntas-da-duvida-tem-hash-proprio: dúvida, categoria e recategorizada têm 3 textos diferentes', () => {
  const d = { id: 's1:4', texto: 'qual o limite?', recategorizada: null };
  assert.equal(perguntaDaDuvida(d, false), 'qual o limite?');
  assert.equal(perguntaDaDuvida(d, true), 'qual o limite? [categoria da dúvida s1:4]');
  assert.equal(perguntaDaDuvida({ ...d, recategorizada: 's2:9' }, false), 'qual o limite? [recategorizada em s2:9]');
  assert.equal(new Set([perguntaDaDuvida(d, false), perguntaDaDuvida(d, true), perguntaDaDuvida({ ...d, recategorizada: 's2:9' }, false)]).size, 3);
  assert.equal(perguntaDaDuvida({ ...d, recategorizada: 's2:9' }, true), 'qual o limite? [categoria da dúvida s1:4]', 'a pergunta de categoria vale antes da recategorização');
});

test('decisao-de-categoria-nao-fecha: a decisão com categoria_errada nunca fecha o item', () => {
  const evs = diario(duvida('qual?', 'tecnica', 'T3'), consultada('s1:1', H1), decisao(H1, { categoria_errada: true }));
  const fila = filaDe(plano(), evs, ctx());
  assert.equal(fila.length, 1);
  assert.deepEqual([fila[0].responsavel, fila[0].etapa], ['sombra', 'perguntar']);
  assert.deepEqual([...seguradas(evs).porDuvida], ['T3']);
});

test('decisao-de-categoria-nunca-responde-a-duvida: matriz de 5 estados x categoria_errada false e true: a decisão de categoria não fecha, não conta e não esconde a anterior', () => {
  const H4 = H('d');
  const FORA = { fora_da_regra: true, fontes: undefined, resposta: 'a spec não diz' };
  const nota: Lin = ['s1', 'nota', { tipo: 'duvida', texto: 'devo seguir?', opcoes: ['sim', 'não'] }];
  const recat: Lin = ['s1', 'duvida.recategorizada', { duvida: 's1:1', pergunta_hash: H1, categoria: 'tecnica' }];
  const resposta: Lin = ['s1', 'dono.resposta', { pergunta: 's1:1', opcao: 1, rotulo: 'sim' }];
  for (const cat of [false, true]) {
    const categoria = (hash: string): Lin[] => [consultada('s1:1', hash), decisao(hash, { categoria_errada: cat })];
    const rotulo = (e: string): string => `${e} com categoria_errada ${cat}`;
    // 1. técnica sem outra decisão: segue com a Sombra, a task segurada, nada ao dono, nada de progresso
    const semDecisao = diario(duvida('qual?', 'tecnica', 'T3'), ...categoria(H1));
    const [a] = filaDe(plano(), semDecisao, ctx());
    assert.deepEqual([a.responsavel, a.etapa], ['sombra', 'perguntar'], rotulo('técnica sem decisão'));
    assert.deepEqual([...seguradas(semDecisao).porDuvida], ['T3'], rotulo('técnica sem decisão'));
    assert.deepEqual(duvidasDoDono(semDecisao), [], rotulo('técnica sem decisão'));
    assert.equal(linhasDeProgresso(semDecisao), 0, rotulo('técnica sem decisão'));
    // 2. fora_da_regra anterior: a decisão de categoria não a esconde, o item segue do dono
    const fora = diario(duvida('qual?', 'tecnica', 'T3'), consultada('s1:1', H1), decisao(H1, FORA), ...categoria(H2));
    const [b] = filaDe(plano(), fora, ctx());
    assert.deepEqual([b.responsavel, b.etapa, b.motivo, b.hash], ['dono', 'responder', 'fora_da_regra', H1], rotulo('com fora_da_regra'));
    assert.deepEqual([...seguradas(fora).porDuvida], ['T3'], rotulo('com fora_da_regra'));
    assert.deepEqual(duvidasDoDono(fora).map((i) => [i.motivo, i.hash]), [['fora_da_regra', H1]], rotulo('com fora_da_regra'));
    assert.equal(linhasDeProgresso(fora), 0, rotulo('com fora_da_regra'));
    // 3. duas falhas da Sombra: a decisão de categoria não zera a contagem
    const falhas = diario(duvida('qual?', 'tecnica', 'T3'), consultada('s1:1', H1), falhou(H1), consultada('s1:1', H2), falhou(H2), ...categoria(H3));
    assert.equal(falhasDaSombra(falhas, 's1:1'), 2, rotulo('2 falhas'));
    assert.deepEqual([filaDe(plano(), falhas, ctx())[0].responsavel, filaDe(plano(), falhas, ctx())[0].motivo], ['dono', 'sombra_falhou'], rotulo('2 falhas'));
    assert.deepEqual([...seguradas(falhas).porDuvida], ['T3'], rotulo('2 falhas'));
    assert.deepEqual(duvidasDoDono(falhas).map((i) => i.motivo), ['sombra_falhou'], rotulo('2 falhas'));
    assert.equal(linhasDeProgresso(falhas), 0, rotulo('2 falhas'));
    // 4. recategorizada com fora_da_regra depois da recategorização
    const recategorizada = diario(nota, recat, consultada('s1:1', H2), decisao(H2, FORA), ...categoria(H3));
    const [c] = filaDe(plano(), recategorizada, ctx());
    assert.deepEqual([c.responsavel, c.etapa, c.motivo, c.hash], ['dono', 'responder', 'fora_da_regra', H2], rotulo('recategorizada com fora_da_regra'));
    assert.deepEqual(duvidasDoDono(recategorizada).map((i) => i.hash), [H2], rotulo('recategorizada com fora_da_regra'));
    assert.equal(linhasDeProgresso(recategorizada), 1, rotulo('só a recategorização conta; a decisão de categoria não'));
    // 5. dúvida do dono (custo): a decisão de categoria não fecha nem conta; só a resposta soma 1
    const doDono = diario(duvida('qual?', 'custo', 'T3'), ...categoria(H4));
    assert.deepEqual([filaDe(plano(), doDono, ctx())[0].responsavel, duvidasDoDono(doDono).length], ['dono', 1], rotulo('dúvida do dono'));
    assert.deepEqual([...seguradas(doDono).porDuvida], ['T3'], rotulo('dúvida do dono'));
    assert.equal(linhasDeProgresso(doDono), 0, rotulo('dúvida do dono antes da resposta'));
    const respondida = diario(duvida('qual?', 'custo', 'T3'), ...categoria(H4), resposta);
    assert.deepEqual([filaDe(plano(), respondida, ctx()).length, duvidasDoDono(respondida).length], [0, 0], rotulo('dúvida do dono respondida'));
    assert.equal(linhasDeProgresso(respondida), 1, rotulo('só a resposta do dono soma 1'));
  }
});

test('recategorizada-ignora-o-que-veio-antes: a dúvida do dono volta à Sombra e só contam consulta, decisão e falha depois da recategorização', () => {
  const nota = ['s1', 'nota', { tipo: 'duvida', texto: 'devo seguir?', opcoes: ['sim', 'não'] }] as Lin;
  const recat = (hash: string): Lin => ['s1', 'duvida.recategorizada', { duvida: 's1:1', pergunta_hash: hash, categoria: 'tecnica' }];
  const antes = diario(nota, consultada('s1:1', H2), falhou(H2));
  assert.equal(filaDe(plano(), antes, ctx())[0].responsavel, 'dono', 'sem recategorização o item é do dono');
  const evs = diario(nota, consultada('s1:1', H3), falhou(H3), consultada('s1:1', H3), decisao(H3), recat(H1));
  const [i] = filaDe(plano(), evs, ctx());
  assert.deepEqual([i.responsavel, i.etapa, i.comando], ['sombra', 'perguntar', 'sombra.mjs perguntar --duvida s1:1'], 'o que veio antes (falha e decisão) não conta');
  assert.equal(falhasDaSombra(evs, 's1:1'), 0);
  assert.equal(recategorizadaDe(evs, 's1:1'), 's1:6');
  assert.equal(recategorizadaDe(evs, 's9:9'), null);
  const depois = diario(nota, recat(H1), consultada('s1:1', H2), decisao(H2));
  assert.deepEqual(filaDe(plano(), depois, ctx()), [], 'a decisão ligada depois da recategorização fecha');
  const decisaoAntiga = diario(nota, decisao(H3), recat(H1), consultada('s1:1', H3));
  const [velha] = filaDe(plano(), decisaoAntiga, ctx());
  assert.deepEqual([velha.responsavel, velha.etapa], ['sombra', 'registrar'], 'a decisão do mesmo hash de antes da recategorização não fecha e não conta como resposta');
  const duasFalhas = diario(nota, recat(H1), consultada('s1:1', H2), falhou(H2), consultada('s1:1', H3), falhou(H3));
  assert.deepEqual([filaDe(plano(), duasFalhas, ctx())[0].responsavel, falhasDaSombra(duasFalhas, 's1:1')], ['dono', 2]);
  const respondida = diario(nota, recat(H1), ['s1', 'dono.resposta', { pergunta: 's1:1', opcao: 1, rotulo: 'sim' }]);
  assert.deepEqual(filaDe(plano(), respondida, ctx()), [], 'o dono responde a qualquer tempo');
});

// ── teto e emenda: a etapa executar ──────────────────────────────────────────────────────────────────────────────────────────────

test('etapa-executar-do-teto: decisão libera:true depois do último veredito executa o liberar com o hash; com hashDoTeto igual ou ausente', () => {
  const evs = diario(...taskNoTeto('T5'), consultada('s1:6', H1), decisao(H1, { task: 'T5', libera: true }));
  const cmd = `loop.mjs liberar T5 --origem sombra --hash ${H1}`;
  const [semHash] = filaDe(plano(), evs, ctx({ liberaTeto: true }));
  assert.deepEqual([semHash.etapa, semHash.comando, semHash.hash, semHash.responsavel], ['executar', cmd, H1, 'sombra']);
  assert.equal(filaDe(plano(), evs, ctx({ liberaTeto: true, hashDoTeto: () => H1 }))[0].comando, cmd, 'o insumo não mudou');
  const mudou = filaDe(plano(), evs, ctx({ liberaTeto: true, hashDoTeto: () => H2 }))[0];
  assert.deepEqual([mudou.etapa, mudou.comando], ['perguntar', 'sombra.mjs perguntar --task T5 --libera-teto'], 'o insumo mudou: pergunta de novo');
  const semInsumo = filaDe(plano(), evs, ctx({ liberaTeto: true, hashDoTeto: () => null }))[0];
  assert.equal(semInsumo.etapa, 'perguntar', 'hash do insumo ilegível não executa');
  // decisão anterior ao último veredito não conta
  const anterior = diario(...taskNoTeto('T5').slice(0, 3), consultada('s1:3', H1), decisao(H1, { task: 'T5', libera: true }), ...taskNoTeto('T5').slice(3));
  const [velha] = filaDe(plano(), anterior, ctx({ liberaTeto: true }));
  assert.equal(velha.etapa, 'perguntar');
  // liberação por consulta da task (a pergunta feita pelo caminho antigo, sem item)
  const porTask = diario(...taskNoTeto('T5'), ['s1', 'sombra.consulta', { pergunta_hash: H1, task: 'T5' }], decisao(H1, { task: 'T5', libera: true }));
  assert.equal(filaDe(plano(), porTask, ctx({ liberaTeto: true }))[0].etapa, 'executar');
  // decisão sem `libera` (ou com `libera: false`) não libera: pergunta de novo
  const semLibera = diario(...taskNoTeto('T5'), consultada('s1:6', H1), decisao(H1, { task: 'T5' }));
  assert.deepEqual([filaDe(plano(), semLibera, ctx({ liberaTeto: true }))[0].etapa, filaDe(plano(), semLibera, ctx({ liberaTeto: true }))[0].responsavel], ['perguntar', 'sombra']);
  // sem a flag o teto é do dono
  const dono = filaDe(plano(), evs, ctx({ liberaTeto: false }))[0];
  assert.deepEqual([dono.responsavel, dono.motivo], ['dono', 'teto_esgotado']);
  // fora_da_regra no teto passa ao dono
  const fora = diario(...taskNoTeto('T5'), consultada('s1:6', H1), decisao(H1, { task: 'T5', fora_da_regra: true, fontes: undefined }));
  assert.deepEqual([filaDe(plano(), fora, ctx({ liberaTeto: true }))[0].responsavel, filaDe(plano(), fora, ctx({ liberaTeto: true }))[0].motivo], ['dono', 'fora_da_regra']);
});

test('etapa-executar-da-emenda: o comando sai do campo julgamento, nunca do texto; sem o campo, 2 alternativas e comando null', () => {
  const rejeitar = diario(emendaProposta(), consultada('emendas:1', H1), decisao(H1, { julgamento: 'rejeitar', task: undefined, req: 'REQ-FIL-1', resposta: 'não aprovar: a spec diz o contrário', emenda_seq: 1 }));
  const [r] = filaDe(plano(), rejeitar, ctx({ julgaEmendas: true }));
  assert.deepEqual([r.etapa, r.comando, r.hash, r.responsavel], ['executar', 'loop.mjs emenda julgar 1 rejeitar', H1, 'sombra']);
  const aprovar = diario(emendaProposta(), consultada('emendas:1', H1), decisao(H1, { julgamento: 'aprovar', task: undefined, req: 'REQ-FIL-1', resposta: 'rejeitar seria pior', emenda_seq: 1 }));
  assert.equal(filaDe(plano(), aprovar, ctx({ julgaEmendas: true }))[0].comando, 'loop.mjs emenda julgar 1 aprovar');
  const semCampo = diario(emendaProposta(), consultada('emendas:1', H1), decisao(H1, { task: undefined, req: 'REQ-FIL-1', resposta: 'aprovar', emenda_seq: 1 }));
  const [s] = filaDe(plano(), semCampo, ctx({ julgaEmendas: true }));
  assert.deepEqual([s.etapa, s.comando, s.resposta, s.alternativas, s.hash], ['executar', null, 'aprovar', ['loop.mjs emenda julgar 1 aprovar', 'loop.mjs emenda julgar 1 rejeitar'], H1]);
  // a decisão se liga também pela emenda_seq, sem a fila.consultada
  const porSeq = diario(emendaProposta(), decisao(H1, { julgamento: 'aprovar', task: undefined, req: 'REQ-FIL-1', emenda_seq: 1 }));
  assert.equal(filaDe(plano(), porSeq, ctx({ julgaEmendas: true }))[0].comando, 'loop.mjs emenda julgar 1 aprovar');
  // fora_da_regra e flag desligada vão ao dono
  const fora = diario(emendaProposta(), consultada('emendas:1', H1), decisao(H1, { fora_da_regra: true, fontes: undefined, task: undefined, req: 'REQ-FIL-1', emenda_seq: 1 }));
  assert.deepEqual([filaDe(plano(), fora, ctx({ julgaEmendas: true }))[0].responsavel, filaDe(plano(), fora, ctx({ julgaEmendas: true }))[0].motivo], ['dono', 'fora_da_regra']);
  assert.deepEqual([filaDe(plano(), rejeitar, ctx({ julgaEmendas: false }))[0].responsavel, filaDe(plano(), rejeitar, ctx({ julgaEmendas: false }))[0].etapa], ['dono', 'responder']);
  // julgada, sai
  const julgada = diario(emendaProposta(), ['emendas', 'emenda.rejeitada', { proposta_seq: 1, origem: 'sombra' }]);
  assert.deepEqual(filaDe(plano(), julgada, ctx({ julgaEmendas: true })), []);
});

test('emenda-por-task: a âncora task:<id> pergunta com --task', () => {
  const e = diario(['emendas', 'emenda.proposta', { task: 'T3', diff: 'd', fato: 'f', alternativa: 'a', evidencia: 'e', causa: 'tecnica', arquivos: ['docs/x.md'] }]);
  const [i] = filaDe(plano(), e, ctx({ julgaEmendas: true }));
  assert.equal(i.comando, 'sombra.mjs perguntar --task T3 --proposta 1 --pergunta "Julgar a emenda 1: aprovar ou rejeitar?"');
  assert.deepEqual(i.tasks, ['T3']);
});

// ── operações ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('operacao-da-sombra-fecha-com-consulta: sombra perguntar falhou fecha com a sombra.consulta da mesma task depois da falha', () => {
  const abre = diario(opFalhou('sombra perguntar', 'T3'));
  assert.equal(filaDe(plano(), abre, ctx()).length, 1);
  const fecha = diario(opFalhou('sombra perguntar', 'T3'), ['s1', 'sombra.consulta', { pergunta_hash: H1, task: 'T3' }]);
  assert.deepEqual(filaDe(plano(), fecha, ctx()), []);
  const outraTask = diario(opFalhou('sombra perguntar', 'T3'), ['s1', 'sombra.consulta', { pergunta_hash: H1, task: 'T4' }]);
  assert.equal(filaDe(plano(), outraTask, ctx()).length, 1, 'consulta de outra task não fecha');
  const antes = diario(['s1', 'sombra.consulta', { pergunta_hash: H1, task: 'T3' }], opFalhou('sombra perguntar', 'T3'));
  assert.equal(filaDe(plano(), antes, ctx()).length, 1, 'consulta anterior à falha não fecha');
  const fechaMasFalhaDeNovo = diario(opFalhou('sombra perguntar', 'T3'), ['s1', 'sombra.consulta', { pergunta_hash: H1, task: 'T3' }], opFalhou('sombra perguntar', 'T3'));
  const [i] = filaDe(plano(), fechaMasFalhaDeNovo, ctx());
  assert.equal(i.id, 's1:3', 'a falha depois do fechamento abre item novo');
  assert.equal(i.responsavel, 'orquestrador', 'e começa de 1 falha');
});

test('operacao-fecha-com-evento-da-task: cada par comando e task da tabela; o evento de outra coisa não fecha', () => {
  const aberto = (cmd: string, task: string | undefined, ...depois: Lin[]): ItemFila[] => filaDe(plano(), diario(opFalhou(cmd, task), ...depois), ctx());
  // integrar: task.integrada ou o que tira a task de aprovada
  const integrar = (...d: Lin[]): ItemFila[] => aberto('loop.mjs integrar T3', 'T3', ...d);
  assert.equal(integrar().length, 1);
  assert.equal(integrar(['s1', 'task.integrada', { task: 'T3', sha: 'abc' }]).length, 0);
  assert.equal(integrar(['s1', 'task.fora', { task: 'T3', como: 'adiada', motivo: 'x', origem: 'dono' }]).length, 0);
  assert.equal(integrar(['s1', 'task.reaberta', { task: 'T3', origem: 'dono' }]).length, 0);
  assert.equal(integrar(['s1', 'task.concluida', { task: 'T3', sha: 'abc', motivo: 'gate' }]).length, 0, 'reentrega');
  assert.equal(integrar(['s1', 'review.veredito', { task: 'T3', veredito: 'REPROVADO', rodada: 2, major: 1, blocker: 0 }]).length, 0);
  assert.equal(integrar(['s1', 'review.veredito', { task: 'T3', veredito: 'APROVADO', rodada: 2, major: 0, blocker: 0 }]).length, 1, 'um APROVADO depois do integrar falhado não fecha');
  assert.equal(integrar(['s1', 'task.iniciada', { task: 'T3', papel: 'revisor' }]).length, 1, 'uma task.iniciada de revisor não fecha');
  assert.equal(integrar(['s1', 'task.integrada', { task: 'T4', sha: 'abc' }]).length, 1, 'evento de outra task não fecha');
  // abrir: task.iniciada ou task.fora
  const abrir = (...d: Lin[]): ItemFila[] => aberto('loop.mjs abrir T4', 'T4', ...d);
  assert.equal(abrir(['s1', 'task.iniciada', { task: 'T4', papel: 'implementador' }]).length, 0);
  assert.equal(abrir(['s1', 'task.fora', { task: 'T4', como: 'cortada', motivo: 'x', origem: 'dono' }]).length, 0);
  assert.equal(abrir(['s1', 'task.integrada', { task: 'T4', sha: 'abc' }]).length, 1);
  assert.equal(abrir(['s1', 'task.iniciada', { task: 'T3', papel: 'implementador' }]).length, 1);
  // sessao abrir: a vaga.aberta dela
  const sessao = (...d: Lin[]): ItemFila[] => aberto('sessao abrir vaga-a', undefined, ...d);
  assert.equal(sessao().length, 1);
  assert.equal(sessao(['s1', 'vaga.aberta', { apelido: 'vaga-a', entrega: 'GM-99', nome: 'GM-99 fila', id: 'abc123', tentativa: 1 }]).length, 0);
  assert.equal(sessao(['s1', 'vaga.aberta', { apelido: 'vaga-b', entrega: 'GM-99', nome: 'GM-99 fila', id: 'abc123', tentativa: 1 }]).length, 1, 'a vaga de outro apelido não fecha');
  // fila resolver fecha qualquer um; resolvida de outro item não
  assert.equal(integrar(['s1', 'fila.resolvida', { item: 's1:1', resultado: 'repeti' }]).length, 0);
  assert.equal(integrar(['s1', 'fila.resolvida', { item: 's1:9', resultado: 'repeti' }]).length, 1);
  // comando de verbo fora da tabela só fecha por resolução
  const livre = aberto('loop.mjs qualquer coisa', 'T3', ['s1', 'task.integrada', { task: 'T3', sha: 'abc' }]);
  assert.equal(livre.length, 1);
});

test('operacao-segura-a-task: a task fica segurada só enquanto a operação está aberta', () => {
  const evs = diario(opFalhou('loop.mjs integrar T3', 'T3'));
  assert.deepEqual([...seguradas(evs).porOperacao], ['T3']);
  assert.deepEqual([...seguradas(evs).porDuvida], []);
  assert.deepEqual([...seguradas(diario(opFalhou('loop.mjs integrar T3', 'T3'), ['s1', 'task.integrada', { task: 'T3', sha: 'abc' }])).porOperacao], []);
  assert.deepEqual([...seguradas('x' as unknown as Evento[]).porOperacao], []);
});

// ── comFila ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

const itemFila = (extra: Partial<ItemFila> = {}): ItemFila => ({
  id: 's1:1', tipo: 'duvida', responsavel: 'sombra', tasks: ['T3'], texto: 'x', fecha: 'y', desde: '2026-12-18T12:00:00.000Z', aguardando: false, etapa: 'perguntar', comando: 'c', ...extra,
});

test('com-fila-ordem: o que vence a fila segue a base, em cada tipo e motivo', () => {
  const fila = [itemFila()];
  const vencem: AcaoLoop[] = [
    { tipo: 'pousar' }, { tipo: 'integrar', tasks: ['T3'] }, { tipo: 'aprender', pendencias: [] },
    { tipo: 'esperar', motivo: 'pausado' }, { tipo: 'esperar', motivo: 'pouso_pendente' }, { tipo: 'esperar', motivo: 'pouso_adiado' }, { tipo: 'esperar', motivo: 'agentes vivos antes do pouso' },
    ...(['diario_invalido', 'teto_tokens', 'ci_vermelho', 'janela_ausente', 'sem_pouso', 'bloqueio_guarda'] as const).map((motivo) => ({ tipo: 'parar', motivo }) as AcaoLoop),
  ];
  for (const base of vencem) assert.deepEqual(comFila(base, fila, false), base, JSON.stringify(base));
  // o resto não vence
  for (const base of [{ tipo: 'esperar', motivo: 'agentes vivos' }, { tipo: 'esperar', motivo: 'fila' }, { tipo: 'parar', motivo: 'nao_conseguiu' }, { tipo: 'parar', motivo: 'teto_rodadas', task: 'T3' }, { tipo: 'concluir' }] as AcaoLoop[]) {
    assert.equal(comFila(base, fila, false).tipo, 'resolver', JSON.stringify(base));
  }
  // sem item do orquestrador ou da Sombra (fora a mensagem), a base
  const base: AcaoLoop = { tipo: 'concluir' };
  assert.deepEqual(comFila(base, [], false), base);
  assert.deepEqual(comFila(base, [itemFila({ responsavel: 'dono' })], false), base);
  assert.deepEqual(comFila(base, [itemFila({ tipo: 'mensagem', responsavel: 'orquestrador' })], false), base);
  assert.deepEqual(comFila(base, 'x' as unknown as ItemFila[], false), base);
});

test('com-fila-resolver: os itens não aguardando, e a mensagem e o do dono ficam fora', () => {
  const a = itemFila({ id: 's1:1' });
  const b = itemFila({ id: 's1:2', aguardando: true });
  const c = itemFila({ id: 's1:3', tipo: 'operacao', responsavel: 'orquestrador' });
  const msg = itemFila({ id: 's1:4', tipo: 'mensagem', responsavel: 'orquestrador' });
  const dono = itemFila({ id: 's1:5', responsavel: 'dono' });
  const r = comFila({ tipo: 'esperar', motivo: 'agentes vivos' }, [a, b, c, msg, dono], false);
  assert.deepEqual(r, { tipo: 'resolver', itens: [a, c], junto: null });
});

test('so-aguardando-espera: todos aguardando a Sombra ⇒ a base, ou esperar sombra se ela concluiria, pararia ou esperaria por fila ou emenda', () => {
  const fila = [itemFila({ aguardando: true })];
  const esperaSombra: AcaoLoop = { tipo: 'esperar', motivo: 'sombra' };
  assert.deepEqual(comFila({ tipo: 'concluir' }, fila, false), esperaSombra);
  assert.deepEqual(comFila({ tipo: 'parar', motivo: 'nao_conseguiu' }, fila, false), esperaSombra);
  assert.deepEqual(comFila({ tipo: 'parar', motivo: 'teto_rodadas', task: 'T3' }, fila, false), esperaSombra);
  assert.deepEqual(comFila({ tipo: 'esperar', motivo: 'fila' }, fila, false), esperaSombra);
  assert.deepEqual(comFila({ tipo: 'esperar', motivo: 'emenda' }, fila, false), esperaSombra);
  const despacha: AcaoLoop = { tipo: 'despachar', itens: [{ task: 'T5', papel: 'implementador' }] };
  assert.deepEqual(comFila(despacha, fila, false), despacha, 'despachar segue');
  const retomar: AcaoLoop = { tipo: 'retomar', task: 'T3' };
  assert.deepEqual(comFila(retomar, fila, false), retomar);
  const vivos: AcaoLoop = { tipo: 'esperar', motivo: 'agentes vivos' };
  assert.deepEqual(comFila(vivos, fila, false), vivos);
});

test('retomar-vai-em-junto: despachar (sem implementador se suspender, vazia vira null), retomar e parar contexto_base_alto; o resto não', () => {
  const fila = [itemFila()];
  const despacha: AcaoLoop = { tipo: 'despachar', itens: [{ task: 'T5', papel: 'implementador' }, { task: 'T4', papel: 'revisor' }, { task: 'T3', papel: 'correcao' }] };
  assert.deepEqual(comFila(despacha, fila, false), { tipo: 'resolver', itens: fila, junto: despacha });
  assert.deepEqual(comFila(despacha, fila, true), { tipo: 'resolver', itens: fila, junto: { tipo: 'despachar', itens: [{ task: 'T4', papel: 'revisor' }, { task: 'T3', papel: 'correcao' }] } });
  assert.deepEqual(comFila({ tipo: 'despachar', itens: [{ task: 'T5', papel: 'implementador' }] }, fila, true), { tipo: 'resolver', itens: fila, junto: null });
  const retomar: AcaoLoop = { tipo: 'retomar', task: 'T3' };
  assert.deepEqual(comFila(retomar, fila, true), { tipo: 'resolver', itens: fila, junto: retomar });
  const baseAlta = { tipo: 'parar', motivo: 'contexto_base_alto' } as unknown as AcaoLoop;
  assert.deepEqual(comFila(baseAlta, fila, false), { tipo: 'resolver', itens: fila, junto: baseAlta });
  assert.deepEqual(comFila({ tipo: 'parar', motivo: 'nao_conseguiu' }, fila, false), { tipo: 'resolver', itens: fila, junto: null });
  assert.deepEqual(comFila({ tipo: 'concluir' }, fila, false), { tipo: 'resolver', itens: fila, junto: null });
});

test('continuar-e-assumir-vao-em-junto: com item na fila, continuar e assumir seguem em `junto` como retomar; as esperas novas e o resto não (GM-27 T36, REQ-DNO-1)', () => {
  const fila = [itemFila()];
  for (const suspender of [false, true]) {
    const continuar: AcaoLoop = { tipo: 'continuar', task: 'T3', ponteiro: '.harness/worktrees/T3' };
    assert.deepEqual(comFila(continuar, fila, suspender), { tipo: 'resolver', itens: fila, junto: continuar }, `continuar, suspender=${suspender}`);
    const assumir: AcaoLoop = { tipo: 'assumir', task: 'T3' };
    assert.deepEqual(comFila(assumir, fila, suspender), { tipo: 'resolver', itens: fila, junto: assumir }, `assumir, suspender=${suspender}`);
  }
  // a esperar das duas esperas novas não é ação para fazer junto
  for (const motivo of ['dono_vivo', 'espera_declarada']) {
    assert.deepEqual(comFila({ tipo: 'esperar', motivo }, fila, false), { tipo: 'resolver', itens: fila, junto: null }, `esperar ${motivo}`);
  }
  // sem item do orquestrador a base segue intacta
  const continuar: AcaoLoop = { tipo: 'continuar', task: 'T3', ponteiro: 'p' };
  assert.deepEqual(comFila(continuar, [], false), continuar);
  assert.deepEqual(comFila({ tipo: 'assumir', task: 'T3' }, [], false), { tipo: 'assumir', task: 'T3' });
});

// ── progresso ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('linhas-de-progresso-conta-fechamento: fila.resolvida, recategorização e a decisão ou resposta que fecha uma duvida.aberta', () => {
  const soTipos = diario(['s1', 'task.iniciada', { task: 'T3', papel: 'implementador' }], ['s1', 'ci.resultado', { verde: true }]);
  assert.equal(linhasDeProgresso(soTipos), 2);
  const resolvida = diario(opFalhou('loop.mjs integrar T3', 'T3'), ['s1', 'fila.resolvida', { item: 's1:1', resultado: 'ok' }]);
  assert.equal(linhasDeProgresso(resolvida), 1, 'só a fila.resolvida; a operacao.falhou é registro');
  const recat = diario(['s1', 'nota', { tipo: 'duvida', texto: 'x?', opcoes: ['sim', 'não'] }], ['s1', 'duvida.recategorizada', { duvida: 's1:1', pergunta_hash: H1, categoria: 'tecnica' }]);
  assert.equal(linhasDeProgresso(recat), 1);
  const porDecisao = diario(duvida('q?', 'tecnica', 'T3'), consultada('s1:1', H1), decisao(H1));
  assert.equal(linhasDeProgresso(porDecisao), 1, 'a decisão que fecha conta; a consulta e a abertura não');
  const abertaSemFechar = diario(duvida('q?', 'tecnica', 'T3'), consultada('s1:1', H1), decisao(H1, { fora_da_regra: true, fontes: undefined }));
  assert.equal(linhasDeProgresso(abertaSemFechar), 0, 'fora_da_regra não fecha: não conta');
  const categoria = diario(duvida('q?', 'tecnica', 'T3'), consultada('s1:1', H1), decisao(H1, { categoria_errada: true }));
  assert.equal(linhasDeProgresso(categoria), 0);
  const porResposta = diario(duvida('q?', 'regra_negocio', 'T3'), ['s1', 'dono.resposta', { pergunta: 's1:1', opcao: 1, rotulo: 'sim' }]);
  assert.equal(linhasDeProgresso(porResposta), 1);
  const respostaSolta = diario(['s1', 'dono.resposta', { pergunta: 's1:1', opcao: 1, rotulo: 'sim' }]);
  assert.equal(linhasDeProgresso(respostaSolta), 0, 'resposta que não fecha uma duvida.aberta não conta');
  const duas = diario(duvida('q?', 'tecnica', 'T3'), consultada('s1:1', H1), decisao(H1), ['s1', 'dono.resposta', { pergunta: 's1:1', opcao: 1, rotulo: 'sim' }]);
  assert.equal(linhasDeProgresso(duas), 1, 'o item fecha uma vez');
  assert.equal(linhasDeProgresso('x' as unknown as Evento[]), 0);
});

// ── a decisão vale só para o item da pergunta dela (GM-31 T3 r1) ─────────────────────────────────────────────────────────────────

const consultaDaTask = (hash: string, task: string): Lin => ['s1', 'sombra.consulta', { pergunta_hash: hash, task }];
const CFG_LOTE = { liberaTeto: true, julgaEmendas: true, autonomiaEntrega: true, base: 'next' };

test('emenda-decisao-de-outra-pergunta-nao-julga: fora_da_regra ou resposta sem julgamento que cita emenda_seq não tira a emenda da Sombra', () => {
  const foraDeOutra = diario(emendaProposta(), decisao(H1, { fora_da_regra: true, fontes: undefined, emenda_seq: 1 }));
  const [f] = filaDe(plano(), foraDeOutra, ctx({ julgaEmendas: true }));
  assert.deepEqual([f.tipo, f.responsavel, f.etapa, f.motivo], ['emenda', 'sombra', 'perguntar', undefined], 'a decisão de outra pergunta não julga');
  assert.deepEqual(loteDoDono(plano(), foraDeOutra, CFG_LOTE).filter((i) => /emenda/.test(i.motivo)), [], 'e a emenda não vai ao lote do dono');
  const semJulgamento = diario(emendaProposta(), decisao(H1, { emenda_seq: 1 }));
  assert.equal(filaDe(plano(), semJulgamento, ctx({ julgaEmendas: true }))[0].etapa, 'perguntar', 'sem julgamento a emenda_seq sozinha não liga');
  // a decisão da própria pergunta (ligada pela fila.consultada) segue indo ao dono com fora_da_regra
  const propria = diario(emendaProposta(), consultada('emendas:1', H1), decisao(H1, { fora_da_regra: true, fontes: undefined, emenda_seq: 1 }));
  assert.deepEqual([filaDe(plano(), propria, ctx({ julgaEmendas: true }))[0].responsavel, filaDe(plano(), propria, ctx({ julgaEmendas: true }))[0].motivo], ['dono', 'fora_da_regra']);
});

test('teto-decisao-de-outra-pergunta-nao-vale: liberação pronta segue em executar depois de outra pergunta da task decidida; a dúvida fora_da_regra da task não leva o teto ao dono', () => {
  const comOutra = diario(
    ...taskNoTeto('T5'), consultada('s1:6', H1), decisao(H1, { task: 'T5', libera: true }),
    consultaDaTask(H2, 'T5'), decisao(H2, { task: 'T5' }),
  );
  const cmd = `loop.mjs liberar T5 --origem sombra --hash ${H1}`;
  for (const c of [ctx({ liberaTeto: true }), ctx({ liberaTeto: true, hashDoTeto: () => H1 })]) {
    const [i] = filaDe(plano(), comOutra, c);
    assert.deepEqual([i.etapa, i.comando, i.hash], ['executar', cmd, H1], 'sem laço de repergunta');
  }
  // com o hash do teto, a decisão que vale é a desse hash, mesmo sendo a mais antiga ou a única ligada só pela task
  const soPelaTask = diario(...taskNoTeto('T5'), consultaDaTask(H2, 'T5'), decisao(H2, { task: 'T5' }), consultaDaTask(H1, 'T5'), decisao(H1, { task: 'T5', libera: true }));
  assert.equal(filaDe(plano(), soPelaTask, ctx({ liberaTeto: true, hashDoTeto: () => H1 }))[0].comando, cmd);
  assert.equal(filaDe(plano(), soPelaTask, ctx({ liberaTeto: true, hashDoTeto: () => H2 }))[0].etapa, 'perguntar', 'o hash do teto é outro: a decisão de H1 não vale');
  // a dúvida técnica da task, decidida fora da regra por sombra.consulta, não é a pergunta do teto
  const duvidaDaTask = diario(...taskNoTeto('T5'), duvida('qual o limite?', 'tecnica', 'T5'), consultada('s1:7', H2), consultaDaTask(H2, 'T5'), decisao(H2, { task: 'T5', fora_da_regra: true, fontes: undefined }));
  const fila = filaDe(plano(), duvidaDaTask, ctx({ liberaTeto: true }));
  assert.deepEqual([doTipo(fila, 'teto')[0].responsavel, doTipo(fila, 'teto')[0].etapa], ['sombra', 'perguntar']);
  assert.equal(doTipo(fila, 'duvida')[0].responsavel, 'dono', 'a dúvida, sim, vai ao dono');
  assert.deepEqual(loteDoDono(plano(), duvidaDaTask, CFG_LOTE).filter((i) => /limite de revisões/.test(i.motivo)), []);
  for (const hashDoTeto of [() => H2, undefined]) {
    assert.equal(doTipo(filaDe(plano(), duvidaDaTask, ctx({ liberaTeto: true, hashDoTeto })), 'teto')[0].responsavel, 'sombra');
  }
  // decisão antiga do mesmo item (antes do último veredito) não vale
  const antiga = diario(...taskNoTeto('T5').slice(0, 3), consultada('s1:3', H1), decisao(H1, { task: 'T5', libera: true }), ...taskNoTeto('T5').slice(3));
  assert.equal(filaDe(plano(), antiga, ctx({ liberaTeto: true }))[0].etapa, 'perguntar');
});

test('teto-fora-da-regra-na-propria-pergunta: fila, freio e lote dizem dono, com a pergunta e o motivo, no mesmo diário', () => {
  const evs = diario(...taskNoTeto('T5'), consultada('s1:6', H1), decisao(H1, { task: 'T5', fora_da_regra: true, fontes: undefined, resposta: 'a spec não diz' }));
  const c = ctx({ liberaTeto: true });
  const [i] = filaDe(plano(), evs, c);
  assert.deepEqual([i.tipo, i.responsavel, i.etapa, i.motivo, i.hash, i.resposta, i.comando], ['teto', 'dono', 'responder', 'fora_da_regra', H1, 'a spec não diz', null]);
  assert.match(i.texto, /T5/);
  const { freio } = freioDaLiberacao(plano(), evs, 'T5');
  assert.equal(freio?.motivo, 'fora_da_regra');
  assert.match(freio?.resumo ?? '', /a spec não diz/);
  assert.equal(sombraDecideOTeto(plano(), evs, 'T5', true), false);
  const lote = loteDoDono(plano(), evs, CFG_LOTE);
  assert.equal(lote.length, 1);
  assert.match(lote[0].motivo, /decidir a T5: chegou ao limite de revisões \(.*a spec não diz/);
  assert.deepEqual(lote[0].acoes.map((a) => a.comando), ['/gabarito-mestre:liberar T5']);
  // a pergunta nova (insumo novo, veredito depois) volta à Sombra; a liberação nova depois do fora_da_regra também
  const veredito: Lin = ['s1', 'review.veredito', { task: 'T5', veredito: 'REPROVADO', rodada: 3, major: 1, blocker: 0 }];
  const depois = diario(...taskNoTeto('T5'), consultada('s1:6', H1), decisao(H1, { task: 'T5', fora_da_regra: true, fontes: undefined }), veredito);
  assert.equal(freioDaLiberacao(plano(), depois, 'T5').freio, null, 'veredito depois: fato novo');
  assert.deepEqual([filaDe(plano(), depois, c)[0].responsavel, filaDe(plano(), depois, c)[0].etapa], ['sombra', 'perguntar']);
  // a repergunta com liberação nova (mesma consulta ligada ao item, libera: true) vence o fora_da_regra anterior
  const liberada = diario(...taskNoTeto('T5'), consultada('s1:6', H1), decisao(H1, { task: 'T5', fora_da_regra: true, fontes: undefined }), consultada('s1:6', H2), decisao(H2, { task: 'T5', libera: true }));
  assert.equal(freioDaLiberacao(plano(), liberada, 'T5').freio, null);
  assert.deepEqual([filaDe(plano(), liberada, c)[0].etapa, filaDe(plano(), liberada, c)[0].hash], ['executar', H2]);
  // diário da 2.7.1, sem fila.consultada: o fora_da_regra só por sombra.consulta não é a pergunta do item
  const antigo = diario(...taskNoTeto('T5'), consultaDaTask(H1, 'T5'), decisao(H1, { task: 'T5', fora_da_regra: true, fontes: undefined }));
  assert.equal(freioDaLiberacao(plano(), antigo, 'T5').freio, null);
  assert.equal(filaDe(plano(), antigo, c)[0].responsavel, 'sombra');
  // flag desligada segue teto_esgotado
  assert.equal(filaDe(plano(), evs, ctx({ liberaTeto: false }))[0].motivo, 'teto_esgotado');
});

test('teto-fora-da-regra-vale-ate-a-emenda-aprovada: a proposta sozinha não solta o teto; a proposta aprovada da task, sim', () => {
  const foraDaRegra = [...taskNoTeto('T3'), consultada('s1:6', H1), decisao(H1, { task: 'T3', fora_da_regra: true, fontes: undefined, resposta: 'a spec não diz' })];
  const c = ctx({ liberaTeto: true });
  const aprova: Lin = ['emendas', 'spec.emendada', { proposta_seq: 1, origem: 'dono' }];
  const so = diario(...foraDaRegra);
  assert.equal(freioDaLiberacao(plano(), so, 'T3').freio?.motivo, 'fora_da_regra');
  const comProposta = diario(...foraDaRegra, emendaProposta('REQ-FIL-1'));
  assert.equal(freioDaLiberacao(plano(), comProposta, 'T3').freio?.motivo, 'fora_da_regra', 'a proposta sem julgamento não solta');
  assert.equal(filaDe(plano(), comProposta, c).find((i) => i.tipo === 'teto')?.responsavel, 'dono');
  const aprovada = diario(...foraDaRegra, emendaProposta('REQ-FIL-1'), aprova);
  assert.equal(freioDaLiberacao(plano(), aprovada, 'T3').freio, null, 'a emenda aprovada do REQ da task é fato novo');
  assert.deepEqual([filaDe(plano(), aprovada, c).find((i) => i.tipo === 'teto')?.responsavel, filaDe(plano(), aprovada, c).find((i) => i.tipo === 'teto')?.etapa], ['sombra', 'perguntar']);
  const rejeitada = diario(...foraDaRegra, emendaProposta('REQ-FIL-1'), ['emendas', 'emenda.rejeitada', { proposta_seq: 1, origem: 'dono' }]);
  assert.equal(freioDaLiberacao(plano(), rejeitada, 'T3').freio?.motivo, 'fora_da_regra', 'a emenda rejeitada não é fato novo');
  const deOutroReq = diario(...foraDaRegra, emendaProposta('REQ-SES-1'), aprova);
  assert.equal(freioDaLiberacao(plano(), deOutroReq, 'T3').freio?.motivo, 'fora_da_regra', 'a emenda de REQ de outra task não solta');
});

test('falha-antes-da-consulta-nao-conta: a falha da Sombra anterior à consulta do item, ou à recategorização, fica de fora', () => {
  const antes = diario(duvida('qual?', 'tecnica', 'T3'), falhou(H3), consultada('s1:1', H3));
  assert.equal(falhasDaSombra(antes, 's1:1'), 0, 'falha sem consulta antes dela não é do item');
  const recat: Lin = ['s1', 'duvida.recategorizada', { duvida: 's1:1', pergunta_hash: H1, categoria: 'tecnica' }];
  const depoisDaRecat = diario(duvida('qual?', 'tecnica', 'T3'), consultada('s1:1', H3), falhou(H3), recat, consultada('s1:1', H3));
  assert.equal(falhasDaSombra(depoisDaRecat, 's1:1'), 0, 'a falha anterior à recategorização não conta');
  assert.equal(filaDe(plano(), depoisDaRecat, ctx())[0].responsavel, 'sombra');
});

test('falha-conta-no-item-da-ultima-consulta-do-hash: 2 dúvidas com o mesmo texto e a mesma task não somam as falhas uma da outra', () => {
  const d = (): Lin => duvida('qual o limite?', 'tecnica', 'T3');
  const separadas = diario(d(), d(), consultada('s1:1', H1), falhou(H1), consultada('s1:2', H1), falhou(H1));
  assert.deepEqual([falhasDaSombra(separadas, 's1:1'), falhasDaSombra(separadas, 's1:2')], [1, 1]);
  assert.deepEqual(filaDe(plano(), separadas, ctx()).map((i) => i.responsavel), ['sombra', 'sombra']);
  const juntas = diario(d(), d(), consultada('s1:1', H1), consultada('s1:2', H1), falhou(H1), falhou(H1));
  assert.deepEqual([falhasDaSombra(juntas, 's1:1'), falhasDaSombra(juntas, 's1:2')], [0, 2], 'a falha é da última consulta do hash antes dela');
  assert.deepEqual(filaDe(plano(), juntas, ctx()).map((i) => i.responsavel), ['sombra', 'dono']);
});

test('operacao-sem-task-so-fecha-por-resolvida: sombra perguntar sem task não fecha com a consulta de outro REQ', () => {
  const consultaOutroReq: Lin = ['s1', 'sombra.consulta', { pergunta_hash: H1, req: 'REQ-OUTRO-1' }];
  const aberta = diario(opFalhou('sombra perguntar'), consultaOutroReq);
  assert.equal(filaDe(plano(), aberta, ctx()).length, 1, 'sem task não há prova de que é a mesma operação');
  const comTask = diario(opFalhou('sombra perguntar'), consultaDaTask(H1, 'T3'));
  assert.equal(filaDe(plano(), comTask, ctx()).length, 1, 'a consulta de uma task não fecha a falha sem task');
  const resolvida = diario(opFalhou('sombra perguntar'), consultaOutroReq, ['s1', 'fila.resolvida', { item: 's1:1', resultado: 'refeito' }]);
  assert.deepEqual(filaDe(plano(), resolvida, ctx()), []);
});

// ── contratos ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('sombra-tipo-vem-de-formas: a regex da Sombra é a exportada por formas.ts, não uma cópia', () => {
  assert.ok(SOMBRA_TIPO_RE.test('gabarito-mestre:gabarito-sombra'));
  const fonte = readFileSync(join(GATES, 'src', 'fila.ts'), 'utf8');
  assert.doesNotMatch(fonte, /gabarito-sombra/, 'fila.ts não copia a regex');
});

test('fila-sem-node: fila.ts e o fecho de dist/loop.js seguem sem node:', () => {
  for (const arq of ['src/fila.ts', 'dist/fila.js']) {
    const js = readFileSync(join(GATES, arq), 'utf8');
    assert.doesNotMatch(js, /from\s+['"]node:|import\s+['"]node:|require\(/, `${arq} importa node:*`);
    assert.deepEqual([...js.matchAll(/\b(?:from|import)\s+['"]([^'"]+)['"]/g)].map((m) => m[1]).filter((m) => !m.startsWith('./')), [], `${arq}: só import relativo`);
  }
  const visto = new Set<string>();
  const visita = (nome: string): void => {
    if (visto.has(nome)) return;
    visto.add(nome);
    const js = readFileSync(join(GATES, 'dist', nome), 'utf8');
    assert.doesNotMatch(js, /from\s+['"]node:|import\s+['"]node:|require\(/, `dist/${nome} importa node:*`);
    for (const m of js.matchAll(/\bfrom\s+['"]\.\/([^'"]+\.js)['"]/g)) visita(m[1]);
  };
  visita('loop.js');
  assert.ok(visto.has('fila.js'), 'loop.js importa fila.js');
});

test('fechar-falhou-alternativa: integrar com motivo fechar_falhou oferece `fechar <T>` no lugar de `integrar <T>`; os outros erros e verbos seguem; `fila resolver` continua na lista', () => {
  const alt = (comando: string, task: string | undefined, motivo: string): string[] | undefined => {
    const evs = diario(opFalhou(comando, task, motivo));
    return doTipo(filaDe(plano(), evs, ctx()), 'operacao')[0]?.alternativas;
  };
  const resolver = (evs: Evento[]): string => `loop.mjs fila resolver ${id(evs, 0)} --resultado <o que foi feito>`;
  const evs = diario(opFalhou('loop.mjs integrar T4', 'T4', 'fechar_falhou: o merge entrou e fechar falhou'));
  assert.deepEqual(doTipo(filaDe(plano(), evs, ctx()), 'operacao')[0].alternativas, ['fechar T4', resolver(evs)]);
  // só quando o motivo COMEÇA com fechar_falhou: o outro erro de integrar segue com `integrar <T>`
  assert.deepEqual(alt('loop.mjs integrar T4', 'T4', 'gate_reprovado: o gate falhou (fechar_falhou no texto)')?.[0], 'integrar T4');
  assert.deepEqual(alt('loop.mjs integrar T4', 'T4', 'merge_falhou: x')?.[0], 'integrar T4');
  // só o verbo integrar
  assert.deepEqual(alt('loop.mjs abrir T4', 'T4', 'fechar_falhou: x')?.[0], 'abrir T4');
  // sem task não há o que fechar
  assert.deepEqual(alt('loop.mjs integrar', undefined, 'fechar_falhou: x')?.[0], 'integrar');
});

// ── GM-32 T39 (REQ-DNO-1): a dona ilegível é item do dono ─────────────────────────────────────────────────────────────────────────

const SEM_PROCESSO = (sessao: string): Dados => ({ sessao, pid: null, inicio: null, config: 'a'.repeat(12) });
const COM_PROCESSO = (sessao: string): Dados => ({ sessao, pid: 4242, inicio: 'Mon Jan  1 00:00:00 2024', config: 'a'.repeat(12) });
const iniciar = (task: string, dono?: Dados, papel = 'implementador', sessao = 'loop'): Lin => [sessao, 'task.iniciada', { task, papel, ...(dono === undefined ? {} : { dono }) }];
const donaIlegivel = (...extra: Lin[]): Evento[] => diario(ini(), iniciar('T3', SEM_PROCESSO('dona-1')), ...extra);

test('item-completo (T39f): texto, sessão, idade, as 2 opções e a recomendação; do dono, sem comando, e segura só a task', () => {
  const evs = diario(
    ini(),
    iniciar('T3', SEM_PROCESSO('dona-1')),
    ['dona-1', 'sessao.inicio', {}],
    ['dona-1', 'sessao.inicio', {}],
    ['outra', 'sessao.inicio', {}],
  );
  const itens = doTipo(filaDe(plano(), evs, ctx({ sessao: 'outra' })), 'dona_ilegivel');
  assert.equal(itens.length, 1);
  const [i] = itens;
  assert.equal(i.id, id(evs, 1), 'o id é o do evento que gravou a dona');
  assert.equal(i.responsavel, 'dono');
  assert.deepEqual(i.tasks, ['T3']);
  assert.equal(i.texto, 'T3: não dá para ler se a sessão que a iniciou ainda existe');
  assert.equal(i.sessao, 'dona-1');
  assert.equal(i.desde, evs[3].ts, 'a idade conta do último evento da dona (sessao igual), não do iniciar nem de outra sessão');
  assert.deepEqual([i.etapa, i.comando, i.aguardando], ['responder', null, false]);
  assert.equal(i.fecha, 'a task sair de voo: o dono libera, ou a dona volta e retoma ou conclui');
  assert.deepEqual(i.opcoes, [
    'A sessão ainda existe: voltar a ela com `claude --resume dona-1`',
    'A sessão acabou, e você tem certeza: `/gabarito-mestre:liberar T3`',
  ]);
  assert.equal(i.recomendada, 0, 'a opção 1 é a recomendada');
});

test('item-sem-outro-evento-da-dona-conta-do-iniciar: sem evento da sessão dela, a idade é a do iniciar', () => {
  const evs = donaIlegivel();
  const [i] = doTipo(filaDe(plano(), evs, ctx({ sessao: 'outra' })), 'dona_ilegivel');
  assert.equal(i.desde, evs[1].ts);
});

test('item-com-sessao-de-forma-estranha: a sessão fora da forma nunca entra no comando que o dono copia', () => {
  const evs = diario(ini(), iniciar('T3', SEM_PROCESSO('x; rm -rf /')));
  const [i] = doTipo(filaDe(plano(), evs, ctx({ sessao: 'outra' })), 'dona_ilegivel');
  assert.equal(i.sessao, undefined);
  assert.doesNotMatch(JSON.stringify(i), /rm -rf/);
  assert.match(String(i.opcoes?.[0]), /voltar à sessão que a iniciou/);
  assert.match(String(i.opcoes?.[1]), /liberar T3/);
});

test('item-com-outra-task-livre (T39e): T5 livre e T4 pendente não escondem o item; ele não depende do esperar dono_vivo', () => {
  const evs = diario(ini(), iniciar('T3', SEM_PROCESSO('dona-1')));
  const fila = filaDe(plano(), evs, ctx({ sessao: 'outra' }));
  assert.deepEqual(doTipo(fila, 'dona_ilegivel').map((i) => i.tasks), [['T3']], 'T4 depende de T3 e T5 está livre: o item aparece mesmo assim');
});

test('item-so-com-pid-nulo (T39a): dona com pid gravado, sem dona e task fora de voo não geram o item', () => {
  const dele = (evs: Evento[]): ItemFila[] => doTipo(filaDe(plano(), evs, ctx({ sessao: 'outra' })), 'dona_ilegivel');
  assert.equal(dele(diario(ini(), iniciar('T3', COM_PROCESSO('dona-1')))).length, 0, 'pid gravado');
  assert.equal(dele(diario(ini(), iniciar('T3'))).length, 0, 'evento sem dona');
  assert.equal(dele(diario(ini())).length, 0, 'task pendente');
  assert.equal(dele(diario(ini(), ...aprovada('T3'))).length, 0, 'task aprovada');
  assert.equal(dele(diario(ini(), iniciar('T3', { ...SEM_PROCESSO('dona-1'), pid: undefined }))).length, 0, 'pid ausente não é pid nulo');
});

test('item-nao-aparece-para-a-dona: a sessão da dona não o vê; outra sessão e a sem sessão o veem', () => {
  const evs = donaIlegivel();
  const quem = (sessao: string | null): number => doTipo(filaDe(plano(), evs, ctx({ sessao })), 'dona_ilegivel').length;
  assert.equal(quem('dona-1'), 0, 'a própria dona');
  assert.equal(quem('outra'), 1, 'outra sessão');
  assert.equal(quem(null), 1, 'sem sessão conhecida: mostra');
});

test('item-em-voo-nos-3-estados: implementando, em_revisao e corrigindo geram o item', () => {
  const dono = SEM_PROCESSO('dona-1');
  const estados: Record<string, Lin[]> = {
    implementando: [iniciar('T3', dono)],
    em_revisao: [iniciar('T3'), ['loop', 'task.concluida', { task: 'T3', sha: 'abc' }], iniciar('T3', dono, 'revisor')],
    corrigindo: [iniciar('T3'), ['loop', 'task.concluida', { task: 'T3', sha: 'abc' }], ['loop', 'review.veredito', { task: 'T3', veredito: 'REPROVADO', rodada: 1, major: 1, blocker: 0 }], iniciar('T3', dono, 'correcao')],
  };
  for (const [estado, lins] of Object.entries(estados)) {
    const itens = doTipo(filaDe(plano(), diario(ini(), ...lins), ctx({ sessao: 'outra' })), 'dona_ilegivel');
    assert.equal(itens.length, 1, estado);
  }
});

test('item-some-depois-de-liberar (T39g): o dono liberou e a task saiu de voo; a leitura é do estado, não do evento da dona', () => {
  const evs = donaIlegivel(['dono', 'task.reaberta', { task: 'T3', origem: 'dono' }]);
  assert.deepEqual(doTipo(filaDe(plano(), evs, ctx({ sessao: 'outra' })), 'dona_ilegivel'), []);
});

test('item-some-quando-a-dona-age (T39g): a dona voltou e retomou, ou outra sessão assumiu com processo legível', () => {
  const retomou = donaIlegivel(['dona-1', 'task.reaberta', { task: 'T3', origem: 'retomada' }]);
  assert.deepEqual(doTipo(filaDe(plano(), retomou, ctx({ sessao: 'outra' })), 'dona_ilegivel'), [], 'retomou: pendente');
  const reiniciou = donaIlegivel(['dona-1', 'task.reaberta', { task: 'T3', origem: 'retomada' }], iniciar('T3', COM_PROCESSO('dona-1'), 'implementador', 'dona-1'));
  assert.deepEqual(doTipo(filaDe(plano(), reiniciou, ctx({ sessao: 'outra' })), 'dona_ilegivel'), [], 'a dona nova tem processo legível');
  const assumiu = donaIlegivel(['s2', 'task.assumida', { task: 'T3', dono: COM_PROCESSO('s2'), prova: 'processo_morto' }]);
  assert.deepEqual(doTipo(filaDe(plano(), assumiu, ctx({ sessao: 'outra' })), 'dona_ilegivel'), [], 'assumida por quem se lê');
  const concluiu = donaIlegivel(['dona-1', 'task.concluida', { task: 'T3', sha: 'abc' }], iniciar('T3', COM_PROCESSO('dona-1'), 'revisor', 'dona-1'));
  assert.deepEqual(doTipo(filaDe(plano(), concluiu, ctx({ sessao: 'outra' })), 'dona_ilegivel'), [], 'concluiu e o revisor tem processo legível');
});

test('item-da-ultima-dona: a dona de um voo anterior não vale; a assumida sem processo vira o item dela', () => {
  const evs = diario(ini(), iniciar('T3', SEM_PROCESSO('dona-1')), ['s2', 'task.assumida', { task: 'T3', dono: SEM_PROCESSO('s2'), prova: 'processo_morto' }]);
  const [i] = doTipo(filaDe(plano(), evs, ctx({ sessao: 'dona-1' })), 'dona_ilegivel');
  assert.equal(i.sessao, 's2');
  assert.equal(i.id, id(evs, 2));
});

test('item-uma-por-task: duas tasks em voo com dona ilegível geram 2 itens, e o diário que não ordena gera nenhum', () => {
  const evs = diario(ini(), iniciar('T3', SEM_PROCESSO('dona-1')), iniciar('T5', SEM_PROCESSO('dona-2')));
  assert.deepEqual(doTipo(filaDe(plano(), evs, ctx({ sessao: 'outra' })), 'dona_ilegivel').map((i) => i.tasks[0]), ['T3', 'T5']);
  const quebrado = [evs[1], { ...evs[1] }];
  assert.deepEqual(doTipo(filaDe(plano(), quebrado, ctx({ sessao: 'outra' })), 'dona_ilegivel'), []);
});

test('item-nao-segura-nada-fora-dele: nenhuma task fica em `seguradas` (só dúvida e operação seguram)', () => {
  const evs = donaIlegivel();
  assert.deepEqual([...seguradas(evs).porDuvida, ...seguradas(evs).porOperacao], []);
});
