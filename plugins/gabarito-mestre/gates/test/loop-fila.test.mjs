// GM-31 T6 (REQ-FIL-1, REQ-SOM-1, REQ-TOK-1): a fila do orquestrador no CLI. Tudo pelo `loop.mjs` real (processo filho) e pelos arquivos que o mod e o Stop gravam;
// o núcleo (`dist/fila.js`) já tem os testes dele. Aqui: `proxima` com `resolver`, `fila listar|resolver`, `anotar --categoria`, `operacao.falhou` e o estado dos turnos.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, chmodSync, existsSync, mkdirSync, rmSync, symlinkSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import * as diario from '../dist/diario.js';
import { contexto, Falha, filaDaRaiz, registrarFalha } from '../scripts/loop.mjs';
import { consultaAberta, lerEstado, marcarTurno } from '../scripts/loop-fila.mjs';
import { AQUI, CAPACIDADE_PADRAO, CONFIG_PADRAO, PLANO_PADRAO, ambReq, ambiente, bytesDoDiario, comOrigin, g, gravarContexto, GIT_REAL, novoTmp, planoDe, tmpDaTask } from './_loop-cli-helpers.mjs';

const ENTREGA = 'GM-10';
const M = 1_000_000;
const AVISO_SEM_CATEGORIA = 'sem --categoria a dúvida fica com o dono; dúvida técnica: --categoria tecnica --task <T>';
const ONBOARDING = { ...CONFIG_PADRAO, fluxo: { resolvidoEm: '2026-11-01T00:00:00Z' } };
const SHA = (n) => String(n).repeat(40).slice(0, 40);
const H = (c) => c.repeat(64);

const TECNICA = (task = 'T3', texto = 'qual biblioteca de datas?') => ['duvida.aberta', { texto, categoria: 'tecnica', opcoes: ['a', 'b'], task }];
const FALHA = (comando, task, motivo = 'falhou') => ['operacao.falhou', { comando, motivo, ...(task === undefined ? {} : { task }) }];
const SLOTS_4 = { config: { ...CONFIG_PADRAO, loop: { slots: 4 } }, capacidade: { ...CAPACIDADE_PADRAO, slots_max: 4 } };
/** T1 concluída (espera o revisor), T2 livre (implementador) e T3 (a task da dúvida): despacha revisor e implementador juntos. */
const PLANO_3 = planoDe([{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }, { id: 'T2', deps: [], arquivos: ['src/t2.txt'] }, { id: 'T3', deps: [], arquivos: ['src/t3.txt'] }]);
const T1_CONCLUIDA = [['task.iniciada', { task: 'T1', papel: 'implementador' }], ['task.concluida', { task: 'T1', sha: SHA(1) }]];

const proxima = (amb, ...extra) => {
  const r = amb.cli(['proxima', '--vivos', '0', ...extra]);
  assert.equal(r.rc, 0, r.out + r.err);
  return r.j;
};
const ok = (amb, args, o) => {
  const r = amb.cli(args, o);
  assert.equal(r.rc, 0, `${args.join(' ')}: ${r.out}${r.err}`);
  return r;
};
const arquivoDaFila = (amb) => join(amb.dir, '.harness', 'contexto', `fila.${ENTREGA}.json`);
const lerFila = (amb) => JSON.parse(readFileSync(arquivoDaFila(amb), 'utf8'));
const pastaDeContexto = (amb) => (existsSync(join(amb.dir, '.harness', 'contexto')) ? readdirSync(join(amb.dir, '.harness', 'contexto')).sort() : []);
const idDe = (amb, tipo, n = -1) => { const e = amb.eventos().filter((x) => x.tipo === tipo).at(n); return `${e.sessao}:${e.seq}`; };
const listar = (amb) => { const r = ok(amb, ['fila', 'listar']); return r.j; };
/** O 1º item da lista, depois de provar que existe: sem ele a falha é de asserção, nunca um TypeError ao ler campo de `undefined`. */
const primeiro = (lista, rotulo = 'item') => {
  assert.ok(Array.isArray(lista) && lista.length > 0, `esperava ao menos 1 ${rotulo}`);
  return lista[0];
};
const tarefasDe = (acao) => acao.itens.map((i) => `${i.task}:${i.papel}`).sort();

describe('proxima: a fila entra pela ordem pouso, integrar, resolver, despacho', () => {
  test('proxima-resolver-com-junto: dúvida técnica na T3 e a T1 livre ⇒ resolver com a dúvida e a T1 em junto (já enriquecida), sem a T3', () => {
    const amb = ambiente();
    amb.semear([TECNICA('T3')]);
    const p = proxima(amb);
    assert.equal(p.acao.tipo, 'resolver');
    assert.equal(p.acao.itens.length, 1);
    const item = primeiro(p.acao.itens, 'item');
    assert.deepEqual([item.id, item.tipo, item.responsavel, item.etapa, item.tasks], ['loop:1', 'duvida', 'sombra', 'perguntar', ['T3']]);
    assert.equal(item.comando, 'sombra.mjs perguntar --duvida loop:1');
    assert.equal(p.acao.junto.tipo, 'despachar');
    assert.deepEqual(tarefasDe(p.acao.junto), ['T1:implementador'], 'a T3 está segura e a T2 depende da T1');
    const [t1] = p.acao.junto.itens;
    assert.equal(t1.descricao, 'T1 implementador', 'o junto passa por enriquecer, como o despacho de sempre');
    assert.ok(t1.modelo?.modelo, JSON.stringify(t1));
    assert.ok(Array.isArray(t1.decisoes) && Array.isArray(t1.aprendizados));
    assert.ok(Array.isArray(p.lote), 'o lote do dono segue ao lado da ação');
  });

  test('junto-leva-os-aprendizados: o despacho em junto sai com as regras D do papel, como o despacho de sempre', () => {
    const amb = ambiente();
    amb.semear([['descoberta', { evidencia: 'fato medido', causa: 'tecnica' }], TECNICA('T3')]);
    ok(amb, ['aprendizado', 'E', 'D', '--regra', 'do-implementador', '--entra-em', 'brief:implementador', '--eventos', 'loop:1']);
    const p = proxima(amb);
    assert.equal(p.acao.tipo, 'resolver');
    assert.deepEqual(p.acao.junto.itens.map((i) => [i.task, i.aprendizados]), [['T1', ['do-implementador']]]);
  });

  test('sem-fila-igual: sem item o proxima devolve a ação de sempre e nada nasce em .harness/contexto', () => {
    const amb = ambiente();
    const p = proxima(amb);
    assert.equal(p.acao.tipo, 'despachar');
    assert.deepEqual(pastaDeContexto(amb), []);
  });

  test('pouso-antes-do-resolver: contexto acima do limite ⇒ pousar, e o item volta depois do /clear; o adiado do dono também vence a fila', () => {
    const amb = ambiente({ config: ONBOARDING });
    amb.semear([TECNICA('T3')]);
    gravarContexto(amb, 'S1', { tokens: 250_000, janela: M });
    const pouso = proxima(amb, '--sessao', 'S1');
    assert.equal(pouso.acao.tipo, 'pousar', JSON.stringify(pouso.acao));
    gravarContexto(amb, 'S1', { tokens: 10_000, janela: M });
    assert.equal(proxima(amb, '--sessao', 'S1').acao.tipo, 'resolver', 'controle: abaixo do limite o item volta');
    // o dono adiou o pouso: a fila espera, nada novo despacha (o adiamento não solta o pendente)
    const adiado = ambiente({ config: ONBOARDING, plano: planoDe([{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }, { id: 'T3', deps: [], arquivos: ['src/t3.txt'] }]) });
    adiado.aprovar('T1');
    gravarContexto(adiado, 'S1', { percent: 55 });
    ok(adiado, ['decidido', '--nada', '--sessao', 'S1']);
    ok(adiado, ['pousar', '--sessao', 'S1']);
    const sp = adiado.eventos().filter((e) => e.tipo === 'sessao.pouso').pop();
    const ts = new Date(Math.max(...adiado.eventos().map((e) => Date.parse(e.ts))) + 1000).toISOString();
    assert.ok(diario.append(adiado.entregas, 'dono', { ts, autor: 't@t', sessao: 'dono', agente: 'orquestrador', tipo: 'dono.resposta', dados: { pergunta: `${sp.sessao}:${sp.seq}`, rotulo: 'agora não (loop parado, contexto em 55 %)' } }).ok);
    adiado.semear([TECNICA('T3')]);
    gravarContexto(adiado, 'S1', { percent: 55 });
    assert.deepEqual(proxima(adiado, '--sessao', 'S1').acao, { tipo: 'esperar', motivo: 'pouso_adiado' });
  });

  test('integrar-antes-do-resolver: task aprovada e dúvida aberta ⇒ integrar vem primeiro; integrada, o item volta', () => {
    const amb = ambiente();
    amb.aprovar('T1');
    amb.semear([TECNICA('T3')]);
    const p = proxima(amb);
    assert.deepEqual([p.acao.tipo, p.acao.tasks], ['integrar', ['T1']], JSON.stringify(p.acao));
    ok(amb, ['integrar', 'T1']);
    assert.equal(proxima(amb).acao.tipo, 'resolver');
  });

  test('base-alta-vai-em-junto: base alta repetida e item aberto ⇒ resolver com o parar contexto_base_alto em junto', () => {
    const amb = ambiente({ plano: planoDe([{ id: 'T1', deps: [], arquivos: ['src/t1.txt'] }, { id: 'T3', deps: [], arquivos: ['src/t3.txt'] }]) });
    amb.semear([TECNICA('T3')]);
    // a base alta da outra conversa (S1) e a de agora (S2), sem task entre elas
    const ts = (n) => new Date(Date.UTC(2026, 0, 1, 1, 0, n)).toISOString();
    const forja = (sessao, n, tipo, dados) => assert.ok(diario.append(amb.entregas, sessao, { ts: ts(n), autor: 't@t', sessao, agente: 'orquestrador', tipo, dados }).ok);
    forja('S1', 1, 'contexto.base_alta', { base: 140_000, limite: 150_000, janela: 200_000 });
    forja('S2', 2, 'contexto.base_alta', { base: 140_000, limite: 150_000, janela: 200_000 });
    gravarContexto(amb, 'S2', { tokens: 140_000, janela: 200_000 });
    writeFileSync(join(amb.dir, '.harness', 'contexto', 'base.S2.json'), JSON.stringify({ tokens: 140_000, janela: 200_000, em: new Date().toISOString() }));
    const p = proxima(amb, '--sessao', 'S2');
    assert.equal(p.acao.tipo, 'resolver', JSON.stringify(p.acao));
    assert.deepEqual([p.acao.junto.tipo, p.acao.junto.motivo], ['parar', 'contexto_base_alto']);
  });
});

describe('suspensão das tasks novas e estado dos turnos', () => {
  const novo = () => {
    const amb = ambiente({ ...SLOTS_4, plano: PLANO_3 });
    amb.semear([...T1_CONCLUIDA, TECNICA('T3')]);
    return amb;
  };

  test('sem-tratamento-suspende-novas: turno 0 despacha tudo; no turno seguinte o junto perde só o implementador; item aguardando a Sombra devolve a task', () => {
    const amb = novo();
    const id = idDe(amb, 'duvida.aberta');
    const p1 = proxima(amb);
    assert.deepEqual(tarefasDe(p1.acao.junto), ['T1:revisor', 'T2:implementador']);
    assert.deepEqual(lerFila(amb), { turno: 0, itens: { [id]: 0 } });
    assert.equal(marcarTurno(amb.dir, ENTREGA), 1, 'o Stop encerrou o turno');
    const p2 = proxima(amb);
    assert.equal(p2.acao.tipo, 'resolver');
    assert.deepEqual(tarefasDe(p2.acao.junto), ['T1:revisor'], 'revisão segue; a task nova espera');
    assert.deepEqual(lerFila(amb), { turno: 1, itens: { [id]: 0 } }, 'o item mantém o turno da 1ª vez');
    // pergunta já feita à Sombra, com agente vivo, é tratamento: nada suspende e a contagem recomeça
    amb.semear([['fila.consultada', { item: id, pergunta_hash: H('a') }]]);
    const p3 = amb.cli(['proxima', '--vivos', '1']).j;
    assert.equal(p3.acao.tipo, 'despachar', JSON.stringify(p3.acao));
    assert.deepEqual(tarefasDe(p3.acao), ['T1:revisor', 'T2:implementador']);
    assert.deepEqual(lerFila(amb).itens, {}, 'aguardando a Sombra zera o que foi visto');
    // a Sombra morreu e a pergunta ficou sem resposta: o item volta inteiro, contado do turno de agora
    const p4 = proxima(amb);
    assert.equal(p4.acao.tipo, 'resolver');
    assert.deepEqual(tarefasDe(p4.acao.junto), ['T1:revisor', 'T2:implementador'], 'recomeçou: sem suspensão no mesmo turno');
    assert.equal(primeiro(p4.acao.itens, 'item da fila').etapa, 'registrar');
  });

  test('sem-tratamento-suspende-novas: pergunta já feita e sem decisão é tratamento, com 0 vivos e também com a consulta em conversa anterior; sem consulta, ou com a falha ainda não refeita, segue suspendendo', () => {
    const NOVAS_LIVRES = ['T1:revisor', 'T2:implementador'];
    const visto = () => {
      const amb = novo();
      const id = idDe(amb, 'duvida.aberta');
      proxima(amb);
      marcarTurno(amb.dir, ENTREGA);
      return { amb, id };
    };
    // controle: sem consulta nenhuma o item visto antes suspende
    const c0 = visto();
    assert.deepEqual(tarefasDe(proxima(c0.amb).acao.junto), ['T1:revisor'], 'controle: sem consulta suspende');
    // 0 vivos, mesma conversa: o item volta a resolver (registrar) e as novas seguem em junto, por 2 turnos seguidos
    const c1 = visto();
    c1.amb.semear([['fila.consultada', { item: c1.id, pergunta_hash: H('a') }]]);
    for (let i = 0; i < 2; i++) {
      const p = proxima(c1.amb);
      assert.equal(p.acao.tipo, 'resolver', JSON.stringify(p.acao));
      assert.equal(primeiro(p.acao.itens, 'item da fila').etapa, 'registrar');
      assert.deepEqual(tarefasDe(p.acao.junto), NOVAS_LIVRES, `0 vivos, turno ${i + 1}`);
      marcarTurno(c1.amb.dir, ENTREGA);
    }
    // consulta de conversa anterior: etapa perguntar, sem hash, e as novas seguem em junto
    const c2 = visto();
    c2.amb.semear([['fila.consultada', { item: c2.id, pergunta_hash: H('b') }]]);
    assert.ok(diario.append(c2.amb.entregas, 'S2', { ts: new Date().toISOString(), autor: 't@t', sessao: 'S2', agente: 'orquestrador', tipo: 'sessao.inicio', dados: { origem: 'clear' } }).ok);
    const p2 = proxima(c2.amb, '--sessao', 'S2');
    assert.equal(primeiro(p2.acao.itens, 'item da fila').etapa, 'perguntar');
    assert.equal(p2.acao.itens[0].hash, undefined);
    assert.deepEqual(tarefasDe(p2.acao.junto), NOVAS_LIVRES, 'consulta de conversa anterior também conta');
    // a Sombra falhou e a pergunta não foi refeita: não é pergunta em aberto, o comportamento de hoje (suspende) se mantém
    const c3 = visto();
    c3.amb.semear([['fila.consultada', { item: c3.id, pergunta_hash: H('c') }], ['sombra.falhou', { pergunta_hash: H('c'), motivo: 'sem resposta' }]]);
    assert.deepEqual(tarefasDe(proxima(c3.amb).acao.junto), ['T1:revisor'], 'falha ainda não refeita segue suspendendo');
  });

  test('consulta-aberta-pela-ordem-do-tempo: com 2 consultas do mesmo item em sessões diferentes, vale a última no tempo e não a do último arquivo, nos 2 sentidos', () => {
    const NOVAS_LIVRES = ['T1:revisor', 'T2:implementador'];
    const base = Date.now() + 60_000;
    const visto = () => {
      const amb = novo();
      const id = idDe(amb, 'duvida.aberta');
      proxima(amb);
      marcarTurno(amb.dir, ENTREGA);
      // `aa` lê antes de `zz` por nome de arquivo, e o tempo diz o contrário do nome
      const forja = (sessao, n, tipo, dados) => assert.ok(diario.append(amb.entregas, sessao, { ts: new Date(base + n * 1000).toISOString(), autor: 't@t', sessao, agente: 'orquestrador', tipo, dados }).ok);
      return { amb, id, forja };
    };
    // h1 consultada e falhada em `zz`, h2 aberta depois em `aa`: a última é h2 e está aberta, as novas seguem
    const a = visto();
    a.forja('zz', 1, 'fila.consultada', { item: a.id, pergunta_hash: H('1') });
    a.forja('zz', 2, 'sombra.falhou', { pergunta_hash: H('1'), motivo: 'sem resposta' });
    a.forja('aa', 3, 'fila.consultada', { item: a.id, pergunta_hash: H('2') });
    const pa = proxima(a.amb);
    assert.equal(primeiro(pa.acao.itens, 'item da fila').id, a.id);
    assert.deepEqual(tarefasDe(pa.acao.junto), NOVAS_LIVRES, 'a pergunta mais nova está aberta');
    // h1 aberta em `zz`, h2 consultada e falhada depois em `aa`: a última é h2 e já falhou, as novas esperam
    const b = visto();
    b.forja('zz', 1, 'fila.consultada', { item: b.id, pergunta_hash: H('1') });
    b.forja('aa', 2, 'fila.consultada', { item: b.id, pergunta_hash: H('2') });
    b.forja('aa', 3, 'sombra.falhou', { pergunta_hash: H('2'), motivo: 'sem resposta' });
    const pb = proxima(b.amb);
    assert.equal(primeiro(pb.acao.itens, 'item da fila').id, b.id);
    assert.deepEqual(tarefasDe(pb.acao.junto), ['T1:revisor'], 'a pergunta mais nova já falhou');
  });

  test('consulta-aberta-diario-fora-de-ordem: sem ordem de tempo provada não há consulta aberta, mesmo com a pergunta aberta na lista', () => {
    const consulta = { sessao: 'S9', seq: 2, ts: '2099-01-01T00:00:00.000Z', agente: 'orquestrador', tipo: 'fila.consultada', dados: { item: 'S1:1', pergunta_hash: H('a') } };
    const item = { id: 'S1:1', responsavel: 'sombra', etapa: 'registrar' };
    assert.equal(consultaAberta([consulta], item), true, 'controle: em ordem a pergunta está aberta');
    const torto = [consulta, { sessao: 'S9', seq: 1, ts: '2099-01-01T00:00:01.000Z', agente: 'orquestrador', tipo: 'nota', dados: { texto: 'seq fora de ordem' } }];
    assert.equal(consultaAberta(torto, item), false);
    assert.equal(consultaAberta('nao-e-lista', item), false);
  });

  test('consulta-aberta-depois-da-decisao-do-cache: consulta A, decisão A, consulta A de novo não é pergunta aberta, em item da Sombra fora do executar (T43, backlog 381)', () => {
    const ev = (seq, tipo, dados) => ({ sessao: 'S9', seq, ts: `2099-01-01T00:00:0${seq}.000Z`, agente: 'orquestrador', tipo, dados });
    const consulta = (seq, hash) => ev(seq, 'fila.consultada', { item: 'S9:1', pergunta_hash: hash });
    const decisao = (seq, hash) => ev(seq, 'decisao.sombra', { pergunta_hash: hash, task: 'T3', resposta: 'sim, pela spec', arquivo: 'a.md', pergunta_enviesada: false, fontes: ['spec:1'] });
    const item = { id: 'S9:1', responsavel: 'sombra', etapa: 'perguntar' };
    assert.equal(consultaAberta([consulta(1, H('a'))], item), true, 'controle: a consulta sem decisão está aberta');
    assert.equal(consultaAberta([consulta(1, H('a')), decisao(2, H('a'))], item), false, 'decidida');
    assert.equal(consultaAberta([consulta(1, H('a')), decisao(2, H('a')), consulta(3, H('a'))], item), false, 'a consulta do cache, depois da decisão do mesmo hash');
    assert.equal(consultaAberta([consulta(1, H('a')), decisao(2, H('a')), consulta(3, H('a')), consulta(4, H('a'))], item), false, 'repetida');
    assert.equal(consultaAberta([consulta(1, H('a')), decisao(2, H('b')), consulta(3, H('a'))], item), true, 'a decisão de outro hash não responde');
    assert.equal(consultaAberta([consulta(1, H('a')), decisao(2, H('a')), consulta(3, H('b'))], item), true, 'a pergunta nova sem decisão segue aberta');
  });

  test('consulta-aberta-com-decisao-a-executar: consulta gravada depois da decisão (o cache) não é pergunta em aberto; o item de teto segue suspendendo', () => {
    const SOMBRA = join(AQUI, '..', 'scripts', 'sombra.mjs');
    const amb = ambReq();
    comOrigin(amb, { sombra: { libera_teto: true } });
    const integrada = (t) => [['task.iniciada', { task: t, papel: 'implementador' }], ['task.concluida', { task: t, sha: SHA(1) }], ['task.iniciada', { task: t, papel: 'revisor' }],
      ['review.veredito', { task: t, veredito: 'APROVADO', rodada: 1, major: 0, blocker: 0 }], ['task.integrada', { task: t, sha: SHA(2) }]];
    const aoTeto = (t, sha = 3) => [['task.iniciada', { task: t, papel: 'implementador' }], ['task.concluida', { task: t, sha: SHA(sha) }], ['task.iniciada', { task: t, papel: 'revisor' }],
      ['review.veredito', { task: t, veredito: 'REPROVADO', rodada: 1, major: 1, blocker: 0 }], ['task.iniciada', { task: t, papel: 'correcao' }], ['task.concluida', { task: t, sha: SHA(sha + 1) }],
      ['task.iniciada', { task: t, papel: 'revisor' }], ['review.veredito', { task: t, veredito: 'REPROVADO', rodada: 2, major: 1, blocker: 0 }]];
    amb.semear([...integrada('T1'), ...integrada('T2'), ...aoTeto('T3')]);
    const teto = idDe(amb, 'review.veredito');
    assert.equal(primeiro(proxima(amb).acao.itens, 'item').etapa, 'perguntar');
    const sombra = (args) => spawnSync(process.execPath, [SOMBRA, ...args], { cwd: amb.dir, encoding: 'utf8', env: amb.env });
    const p = sombra(['perguntar', '--task', 'T3', '--libera-teto']);
    assert.equal(p.status, 0, p.stdout + p.stderr);
    const hash = JSON.parse(p.stdout.trim()).hash;
    const arq = join(amb.tmpSistema, `r-${hash.slice(0, 8)}.json`);
    writeFileSync(arq, JSON.stringify({ resposta: 'libera mais um ciclo', texto: 'a spec sustenta mais uma rodada', pergunta_enviesada: false, fontes: ['docs/spec.md:3'], libera: true }));
    const r = sombra(['registrar', hash, arq]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(primeiro(proxima(amb).acao.itens, 'item').etapa, 'executar');
    marcarTurno(amb.dir, ENTREGA);
    const c = contexto(amb.dir, {});
    const plano = JSON.parse(readFileSync(join(amb.entregas, 'plano.json'), 'utf8'));
    const fila = () => filaDaRaiz({ c, plano, eventos: diario.ler(amb.entregas), cfgLote: { liberaTeto: true, julgaEmendas: false }, vivos: 0 });
    assert.deepEqual([primeiro(fila().itens, 'item').etapa, fila().suspender], ['executar', true], 'controle: decisão a executar, nada em aberto');
    // a resposta do cache grava uma consulta nova depois da decisão
    amb.semear([['fila.consultada', { item: teto, pergunta_hash: H('c') }]]);
    const depois = fila();
    assert.equal(primeiro(depois.itens, 'item').etapa, 'executar');
    assert.equal(depois.suspender, true, 'com decisão a executar a regra não muda');
  });

  test('aguardando-nao-conta-como-sem-tratamento: o item que a Sombra já trata não suspende as tasks por causa do que o outro item ainda espera; sem arquivo, tratar não cria nenhum', () => {
    // item A visto no turno 0; no turno 1 a Sombra é perguntada sobre A (agente vivo) e o item B (novo) aparece
    const plano4 = planoDe([...PLANO_3.tasks, { id: 'T4', deps: [], arquivos: ['src/t4.txt'] }]);
    const amb = ambiente({ ...SLOTS_4, plano: plano4 });
    amb.semear([...T1_CONCLUIDA, TECNICA('T3')]);
    const a = idDe(amb, 'duvida.aberta');
    proxima(amb);
    marcarTurno(amb.dir, ENTREGA);
    amb.semear([['fila.consultada', { item: a, pergunta_hash: H('a') }], TECNICA('T4', 'outra dúvida')]);
    const p = amb.cli(['proxima', '--vivos', '1']).j;
    assert.equal(p.acao.tipo, 'resolver');
    assert.deepEqual(p.acao.itens.map((i) => i.id), [idDe(amb, 'duvida.aberta')], 'só o B é do resolver; o A está com a Sombra');
    assert.deepEqual(tarefasDe(p.acao.junto), ['T1:revisor', 'T2:implementador'], 'o A, aguardando, não suspende');
    // sem arquivo e tudo aguardando: nada nasce
    const so = novo();
    so.semear([['fila.consultada', { item: idDe(so, 'duvida.aberta'), pergunta_hash: H('b') }]]);
    assert.equal(so.cli(['proxima', '--vivos', '1']).j.acao.tipo, 'despachar');
    assert.deepEqual(pastaDeContexto(so), []);
  });

  test('consulta-de-conversa-anterior-volta-a-resolver: a pergunta feita antes do /clear só espera a Sombra na mesma conversa; em outra, o item volta', () => {
    const amb = novo();
    const id = idDe(amb, 'duvida.aberta');
    amb.semear([['fila.consultada', { item: id, pergunta_hash: H('a') }]]);
    assert.equal(amb.cli(['proxima', '--vivos', '1']).j.acao.tipo, 'despachar', 'sem sessão: a pergunta segue aguardando');
    assert.equal(primeiro(listar(amb).itens, 'item da fila').aguardando, false, 'fila listar sem --vivos: ninguém vivo');
    assert.equal(primeiro(ok(amb, ['fila', 'listar', '--vivos', '1']).j.itens, 'item da fila').aguardando, true, 'fila listar --vivos 1: a Sombra está viva');
    // a conversa nova (S2) começa depois da pergunta: o agente que a recebeu ficou na conversa velha
    assert.ok(diario.append(amb.entregas, 'S2', { ts: new Date().toISOString(), autor: 't@t', sessao: 'S2', agente: 'orquestrador', tipo: 'sessao.inicio', dados: { origem: 'clear' } }).ok);
    const p = amb.cli(['proxima', '--vivos', '1', '--sessao', 'S2']).j;
    assert.equal(p.acao.tipo, 'resolver', JSON.stringify(p.acao));
    assert.deepEqual([primeiro(p.acao.itens, 'item da fila').aguardando, primeiro(p.acao.itens, 'item da fila').etapa], [false, 'perguntar']);
    assert.equal(primeiro(ok(amb, ['fila', 'listar', '--vivos', '1', '--sessao', 'S2']).j.itens, 'item da fila').aguardando, false);
  });

  test('duas-proximas-no-mesmo-turno-nao-suspendem: o item visto duas vezes no mesmo turno não conta como sem tratamento', () => {
    const amb = novo();
    for (let i = 0; i < 3; i++) assert.deepEqual(tarefasDe(proxima(amb).acao.junto), ['T1:revisor', 'T2:implementador'], `proxima ${i + 1}`);
    assert.equal(lerFila(amb).turno, 0);
  });

  test('estado-da-fila-ilegivel-nao-suspende: arquivo torto, fora da forma ou que não é arquivo vale turno 0, sem suspender, e o proxima o refaz', () => {
    const ruins = [
      '{ não é json',
      JSON.stringify({ turno: 5, itens: { 'loop:2': -1 } }),
      JSON.stringify({ turno: '5', itens: {} }),
      JSON.stringify({ turno: 5, itens: [] }),
      JSON.stringify({ turno: 5, itens: { 'sem-forma': 0 } }),
      JSON.stringify({ turno: 3, itens: { 'loop:2': 7 } }),
      JSON.stringify({ turno: 0, itens: {}, enchimento: 'x'.repeat(70 * 1024) }), // acima do teto de leitura
    ];
    for (const texto of ruins) {
      const amb = novo();
      mkdirSync(join(amb.dir, '.harness', 'contexto'), { recursive: true });
      writeFileSync(arquivoDaFila(amb), texto);
      assert.equal(lerEstado(amb.dir, ENTREGA).ok, false, texto);
      const p = proxima(amb);
      assert.deepEqual(tarefasDe(p.acao.junto), ['T1:revisor', 'T2:implementador'], texto);
      assert.equal(lerEstado(amb.dir, ENTREGA).ok, true, `refeito: ${texto}`);
    }
    const dir = novo();
    mkdirSync(arquivoDaFila(dir), { recursive: true });
    assert.equal(lerEstado(dir.dir, ENTREGA).ok, false, 'pasta no lugar do arquivo');
    assert.deepEqual(tarefasDe(proxima(dir).acao.junto), ['T1:revisor', 'T2:implementador'], 'pasta no lugar do arquivo');
  });

  test('marcar-turno: soma 1 só com o arquivo legível e nunca o cria', () => {
    const amb = novo();
    assert.equal(marcarTurno(amb.dir, ENTREGA), null);
    assert.equal(existsSync(arquivoDaFila(amb)), false, 'sem item visto nada nasce');
    proxima(amb);
    assert.equal(marcarTurno(amb.dir, ENTREGA), 1);
    assert.equal(marcarTurno(amb.dir, ENTREGA), 2);
    writeFileSync(arquivoDaFila(amb), 'torto');
    assert.equal(marcarTurno(amb.dir, ENTREGA), null);
    assert.equal(readFileSync(arquivoDaFila(amb), 'utf8'), 'torto', 'arquivo ilegível não é regravado pelo Stop');
  });

  test('filaDaRaiz-le-sem-gravar: o que o Stop e o painel leem é a mesma conta do proxima e não anota nada', () => {
    const amb = novo();
    proxima(amb);
    marcarTurno(amb.dir, ENTREGA);
    const c = contexto(amb.dir, {});
    const plano = JSON.parse(readFileSync(join(amb.entregas, 'plano.json'), 'utf8'));
    const antes = readFileSync(arquivoDaFila(amb), 'utf8');
    const r = filaDaRaiz({ c, plano, eventos: diario.ler(amb.entregas), cfgLote: { liberaTeto: false, julgaEmendas: false }, vivos: 0 });
    assert.equal(r.suspender, true);
    assert.equal(r.turno, 1);
    assert.equal(r.itens.length, 1);
    assert.equal(readFileSync(arquivoDaFila(amb), 'utf8'), antes);
    assert.equal(primeiro(filaDaRaiz({ c, plano, eventos: diario.ler(amb.entregas), cfgLote: { liberaTeto: false, julgaEmendas: false }, vivos: 1 }).itens, 'item da fila').aguardando, false, 'sem consulta aberta não há o que aguardar');
  });
});

describe('fila listar e fila resolver', () => {
  const comTres = () => {
    const amb = ambiente({ ...SLOTS_4, plano: PLANO_3 });
    amb.semear([
      ['nota', { tipo: 'duvida', texto: 'usar A ou B?', opcoes: ['A', 'B'] }], // do dono: sem categoria
      TECNICA('T3'), // da Sombra
      FALHA('integrar T1', 'T1', 'merge_falhou: x'), // do orquestrador
    ]);
    return amb;
  };

  test('resolver-recusa-dono-e-sombra: o erro diz quem fecha; nada é gravado; a mensagem do dono fecha por aprendizado', () => {
    const amb = comTres();
    const antes = bytesDoDiario(amb);
    const dono = amb.cli(['fila', 'resolver', 'loop:1', '--resultado', 'feito']);
    assert.equal(dono.rc, 1, dono.out);
    assert.equal(dono.j.erro, 'item_do_dono');
    assert.match(dono.j.mensagem, /só a resposta dele/);
    assert.equal(dono.j.fecha, 'dono.resposta');
    const sombra = amb.cli(['fila', 'resolver', 'loop:2', '--resultado', 'feito']);
    assert.equal(sombra.rc, 1, sombra.out);
    assert.equal(sombra.j.erro, 'item_da_sombra');
    assert.match(sombra.j.mensagem, /Sombra/);
    assert.equal(sombra.j.comando, 'sombra.mjs perguntar --duvida loop:2', 'diz o passo que a Sombra pede');
    assert.deepEqual(bytesDoDiario(amb), antes);
    const msg = ambiente();
    // direto no diário: `semear` fecha as pendências de aprendizado, e esta é justamente a que fica aberta
    assert.ok(diario.append(msg.entregas, 'loop', { ts: new Date().toISOString(), autor: 't@t', sessao: 'loop', agente: 'orquestrador', tipo: 'dono.mensagem', dados: { sha256: H('c'), chars: 10 } }).ok);
    const antesMsg = bytesDoDiario(msg);
    const m = msg.cli(['fila', 'resolver', 'loop:1', '--resultado', 'feito']);
    assert.equal(m.rc, 1, m.out);
    assert.equal(m.j.erro, 'item_de_mensagem');
    assert.deepEqual(bytesDoDiario(msg), antesMsg);
  });

  test('resolver-grava-e-solta-a-task: o item do orquestrador fecha com fila.resolvida e a task volta a despachar', () => {
    const amb = comTres();
    const antes = proxima(amb);
    assert.ok(!antes.acao.junto.itens.some((i) => i.task === 'T1'), 'a T1 está segurada pela operação');
    const r = ok(amb, ['fila', 'resolver', 'loop:3', '--resultado', 'merge refeito à mão']);
    assert.deepEqual(r.j.evento, { tipo: 'fila.resolvida', item: 'loop:3', resultado: 'merge refeito à mão' });
    assert.deepEqual(r.j.tasks, ['T1']);
    const gravado = amb.eventos().at(-1);
    assert.deepEqual([gravado.tipo, gravado.agente, gravado.dados], ['fila.resolvida', 'orquestrador', { item: 'loop:3', resultado: 'merge refeito à mão' }]);
    const depois = proxima(amb);
    assert.ok(depois.acao.junto.itens.some((i) => i.task === 'T1'), 'a T1 foi solta');
    assert.equal(depois.acao.itens.some((i) => i.id === 'loop:3'), false);
    // o resultado vai em 1 linha: quebras e espaços colapsam
    const dois = comTres();
    ok(dois, ['fila', 'resolver', 'loop:3', '--resultado', 'a\n  b\u2028c']);
    assert.equal(dois.eventos().at(-1).dados.resultado, 'a b c');
  });

  test('resolver-id-inexistente-recusa: id fechado ou errado recusa, e o de forma torta é argumento inválido; nada é gravado', () => {
    const amb = comTres();
    const antes = bytesDoDiario(amb);
    const nao = amb.cli(['fila', 'resolver', 'loop:99', '--resultado', 'x']);
    assert.equal(nao.rc, 1);
    assert.equal(nao.j.erro, 'item_inexistente');
    const torto = amb.cli(['fila', 'resolver', 'sem-forma', '--resultado', 'x']);
    assert.equal(torto.rc, 1);
    assert.equal(torto.j.erro, 'argumento_invalido');
    const vazio = amb.cli(['fila', 'resolver', 'loop:3', '--resultado', '   ']);
    assert.equal(vazio.rc, 1);
    assert.equal(vazio.j.erro, 'argumento_invalido');
    const longo = amb.cli(['fila', 'resolver', 'loop:3', '--resultado', 'x'.repeat(501)]);
    assert.equal(longo.rc, 1);
    assert.equal(longo.j.erro, 'argumento_invalido');
    const segredo = amb.cli(['fila', 'resolver', 'loop:3', '--resultado', `token ghp_${'a'.repeat(30)}`]);
    assert.equal(segredo.rc, 1);
    assert.equal(segredo.j.erro, 'segredo_no_resultado');
    assert.deepEqual(bytesDoDiario(amb), antes);
  });

  test('subcomando-vem-primeiro: flag antes do subcomando, subcomando fora da lista ou ausente é uso (rc 2) e o diário fica com os mesmos bytes', () => {
    const amb = comTres();
    const antes = bytesDoDiario(amb);
    for (const args of [['fila', '--resultado', 'x', 'resolver', 'loop:3'], ['fila', '--entrega', ENTREGA, 'listar'], ['fila'], ['fila', 'apagar', 'loop:3'], ['fila', 'resolver', 'loop:3'],
      ['fila', 'resolver', '--resultado', 'x'], ['fila', 'listar', 'loop:3'], ['fila', 'listar', '--resultado', 'x'], ['fila', 'resolver', 'loop:3', '--resultado', 'x', '--vivos', '1']]) {
      const r = amb.cli(args);
      assert.equal(r.rc, 2, `${args.join(' ')}: ${r.out}`);
      assert.equal(r.j.erro, 'uso', args.join(' '));
    }
    assert.deepEqual(bytesDoDiario(amb), antes);
  });

  test('fila-diario-invalido: diário fora da tabela recusa listar e resolver, sem gravar', () => {
    const amb = comTres();
    amb.semear([['task.concluida', { task: 'T1', sha: SHA(1) }]]); // concluída sem ter sido iniciada
    const antes = bytesDoDiario(amb);
    for (const args of [['fila', 'listar'], ['fila', 'resolver', 'loop:3', '--resultado', 'x']]) {
      const r = amb.cli(args);
      assert.equal(r.rc, 1, `${args.join(' ')}: ${r.out}`);
      assert.equal(r.j.erro, 'diario_invalido', args.join(' '));
    }
    assert.deepEqual(bytesDoDiario(amb), antes);
  });

  test('fila-listar: itens da fila inteira, com o dono, e a lista de revisão vazia sem nada feito', () => {
    const amb = comTres();
    const j = listar(amb);
    assert.deepEqual(j.itens.map((i) => [i.id, i.tipo, i.responsavel]), [['loop:1', 'duvida', 'dono'], ['loop:2', 'duvida', 'sombra'], ['loop:3', 'operacao', 'orquestrador']]);
    assert.deepEqual(j.revisao, []);
    assert.equal(j.entrega, ENTREGA);
    const vivos = amb.cli(['fila', 'listar', '--vivos', 'x']);
    assert.equal(vivos.rc, 1);
    assert.equal(vivos.j.erro, 'argumento_invalido');
  });

  test('fila-listar-revisao: fila.resolvida, duvida.recategorizada e a decisão da Sombra, com quem fez e sem comando de reverter; fora_da_regra não decidiu', () => {
    const amb = ambiente();
    amb.semear([
      FALHA('abrir T3', 'T3', 'worktree_falhou: x'),
      ['fila.resolvida', { item: 'loop:1', resultado: 'worktree refeita à mão' }],
      ['nota', { tipo: 'duvida', texto: 'usar A ou B?', opcoes: ['A', 'B'] }],
      ['duvida.recategorizada', { duvida: 'loop:3', pergunta_hash: H('a'), categoria: 'tecnica' }],
      ['decisao.sombra', { pergunta_hash: H('b'), task: 'T3', resposta: 'usar a biblioteca A', arquivo: 'x.md', pergunta_enviesada: false, fontes: ['docs/s.md:1'] }],
      ['decisao.sombra', { pergunta_hash: H('c'), task: 'T2', resposta: 'a spec não cobre', arquivo: 'y.md', pergunta_enviesada: false, fora_da_regra: true }],
    ]);
    const { revisao } = listar(amb);
    assert.deepEqual(revisao.map((x) => [x.tipo, x.quem, x.id, x.reverter]), [
      ['fila.resolvida', 'orquestrador', 'loop:2', null],
      ['duvida.recategorizada', 'Sombra', 'loop:4', null],
      ['decisao.sombra', 'Sombra', 'loop:5', null],
    ]);
    assert.equal(primeiro(revisao, 'revisão').item, 'loop:1');
    assert.equal(primeiro(revisao, 'revisão').o_que, 'worktree refeita à mão');
    assert.match(revisao[1].o_que, /recategorizou a dúvida loop:3 como tecnica/);
    assert.equal(revisao[2].ancora, 'task:T3');
    assert.equal(revisao[2].o_que, 'usar a biblioteca A');
    assert.equal(revisao[2].hash, H('b'));
    assert.ok(revisao.every((x) => typeof x.quando === 'string' && x.quem !== 'dono'));
  });
});

describe('anotar --categoria: a dúvida categorizada', () => {
  const duvida = (...extra) => ['anotar', '--tipo', 'duvida', '--texto', 'usar A ou B?', '--opcao', 'A', '--opcao', 'B', ...extra];

  test('anotar-sem-categoria-avisa-e-fica-com-o-dono: rc 0, a mesma nota de hoje, aviso, item do dono e fila resolver recusa', () => {
    const amb = ambiente();
    const r = amb.cli(duvida());
    assert.equal(r.rc, 0, r.out + r.err);
    assert.deepEqual(r.j.evento, { tipo: 'nota', dados: { tipo: 'duvida', texto: 'usar A ou B?', opcoes: ['A', 'B'] } });
    assert.deepEqual(r.j.aviso, [AVISO_SEM_CATEGORIA]);
    assert.deepEqual(amb.eventos().map((e) => e.tipo), ['nota']);
    const item = listar(amb).itens[0];
    assert.deepEqual([item.responsavel, item.motivo, item.tasks], ['dono', 'sem_categoria', []]);
    const rec = amb.cli(['fila', 'resolver', item.id, '--resultado', 'x']);
    assert.deepEqual([rec.rc, rec.j.erro], [1, 'item_do_dono']);
    // as outras notas não avisam
    const ideia = amb.cli(['anotar', '--tipo', 'ideia', '--texto', 'uma ideia']);
    assert.equal(ideia.rc, 0);
    assert.equal(Object.hasOwn(ideia.j, 'aviso'), false);
  });

  test('anotar-categoria-grava-duvida-aberta: tecnica com task vai à Sombra; outra categoria sem task fica com o dono', () => {
    const amb = ambiente();
    const r = amb.cli(duvida('--categoria', 'tecnica', '--task', 'T3'));
    assert.equal(r.rc, 0, r.out + r.err);
    assert.deepEqual(r.j.evento, { tipo: 'duvida.aberta', dados: { texto: 'usar A ou B?', categoria: 'tecnica', opcoes: ['A', 'B'], task: 'T3' } });
    assert.equal(Object.hasOwn(r.j, 'aviso'), false);
    const g = amb.eventos().at(-1);
    assert.deepEqual([g.tipo, g.agente, g.dados], ['duvida.aberta', 'orquestrador', r.j.evento.dados]);
    assert.deepEqual(listar(amb).itens.map((i) => [i.responsavel, i.etapa, i.tasks]), [['sombra', 'perguntar', ['T3']]]);
    const dono = amb.cli(duvida('--categoria', 'regra_negocio'));
    assert.equal(dono.rc, 0, dono.out + dono.err);
    assert.equal(dono.j.evento.tipo, 'duvida.aberta');
    assert.equal(Object.hasOwn(dono.j.evento.dados, 'task'), false);
    assert.deepEqual(listar(amb).itens.map((i) => i.responsavel), ['sombra', 'dono']);
  });

  test('anotar-categoria-fora-da-lista-recusa: categoria fora da lista ou fora de dúvida é uso (rc 2); nada é gravado', () => {
    const amb = ambiente();
    const antes = bytesDoDiario(amb);
    for (const args of [duvida('--categoria', 'inventada'), duvida('--categoria', 'Tecnica', '--task', 'T3'), ['anotar', '--tipo', 'ideia', '--texto', 'x', '--categoria', 'tecnica', '--task', 'T3']]) {
      const r = amb.cli(args);
      assert.equal(r.rc, 2, `${args.join(' ')}: ${r.out}`);
      assert.equal(r.j.erro, 'uso');
    }
    assert.deepEqual(bytesDoDiario(amb), antes);
  });

  test('anotar-tecnica-exige-task: técnica sem task é uso (rc 2); outra categoria aceita a task opcional', () => {
    const amb = ambiente();
    const antes = bytesDoDiario(amb);
    const r = amb.cli(duvida('--categoria', 'tecnica'));
    assert.equal(r.rc, 2, r.out);
    assert.match(r.j.mensagem, /--task/);
    assert.deepEqual(bytesDoDiario(amb), antes);
    const outra = amb.cli(duvida('--categoria', 'custo', '--task', 'T3'));
    assert.equal(outra.rc, 0, outra.out);
    assert.equal(outra.j.evento.dados.task, 'T3');
  });

  test('anotar-task-sem-categoria-recusa: --task sozinha é uso (rc 2); nada é gravado', () => {
    const amb = ambiente();
    const r = amb.cli(duvida('--task', 'T3'));
    assert.equal(r.rc, 2, r.out);
    assert.equal(r.j.erro, 'uso');
    assert.deepEqual(amb.eventos(), []);
  });

  test('anotar-task-fora-do-plano-recusa: task que o plano não tem e entrega sem plano recusam; nada é gravado', () => {
    const amb = ambiente();
    const antes = bytesDoDiario(amb);
    const r = amb.cli(duvida('--categoria', 'tecnica', '--task', 'T9'));
    assert.equal(r.rc, 1, r.out);
    assert.equal(r.j.erro, 'task_fora_do_plano');
    const sem = amb.cli(duvida('--categoria', 'tecnica', '--task', 'T3', '--entrega', 'GM-77'));
    assert.equal(sem.rc, 1, sem.out);
    assert.equal(sem.j.erro, 'plano_ausente');
    assert.deepEqual(bytesDoDiario(amb), antes);
    assert.equal(existsSync(join(amb.dir, '.harness', 'entregas', 'GM-77', 'events.loop.jsonl')), false);
  });

  test('anotar-categoria-forma: opções e texto fora da forma da dúvida categorizada recusam sem gravar', () => {
    const amb = ambiente();
    const uma = amb.cli(['anotar', '--tipo', 'duvida', '--texto', 'x?', '--opcao', 'A', '--categoria', 'custo']);
    assert.equal(uma.rc, 1, uma.out);
    assert.equal(uma.j.erro, 'forma_invalida');
    const seg = amb.cli(['anotar', '--tipo', 'duvida', '--texto', 'chave ghp_' + 'a'.repeat(30), '--opcao', 'A', '--opcao', 'B', '--categoria', 'custo']);
    assert.equal(seg.rc, 1, seg.out);
    assert.equal(seg.j.erro, 'segredo_na_nota');
    assert.deepEqual(amb.eventos(), []);
  });
});

describe('operacao.falhou: o que falha no integrar e no abrir deixa rastro', () => {
  const falhas = (amb) => amb.eventos().filter((e) => e.tipo === 'operacao.falhou');
  const itensDeOperacao = (amb) => listar(amb).itens.filter((i) => i.tipo === 'operacao');
  const ENCERRADA = ['entrega.encerrada', { entrega: ENTREGA, pr: 5, via: 'head', mergeado_em: '2026-01-02T00:00:00.000Z' }];

  test('operacao-falhou-no-integrar: merge que falha grava 1 evento (comando exato, motivo em 1 linha, task) e abre 1 item; a 2ª falha não abre outro', () => {
    const amb = ambiente();
    amb.aprovar('T1');
    const r = amb.cli(['integrar', 'T1'], { extra: { GIT_FALHAR: 'merge --ff-only' } });
    assert.equal(r.j.erro, 'merge_falhou', r.out);
    assert.equal(r.rc, 1);
    assert.equal(r.j.mensagem.includes('falha injetada'), true, 'o erro original segue igual');
    const f = primeiro(falhas(amb), 'f');
    assert.equal(falhas(amb).length, 1);
    assert.equal(f.agente, 'orquestrador');
    assert.deepEqual(Object.keys(f.dados).sort(), ['comando', 'motivo', 'task']);
    assert.equal(f.dados.comando, 'integrar T1');
    assert.equal(f.dados.task, 'T1');
    assert.match(f.dados.motivo, /^merge_falhou: .*falha injetada/);
    assert.equal(/[\n\r\u2028\u2029]/.test(f.dados.motivo), false);
    const antes = itensDeOperacao(amb);
    assert.equal(antes.length, 1);
    assert.deepEqual([primeiro(antes, 'item').responsavel, antes[0].tasks, antes[0].id], ['orquestrador', ['T1'], `${f.sessao}:${f.seq}`]);
    assert.ok(antes[0].alternativas.includes('integrar T1'));
    const r2 = amb.cli(['integrar', 'T1'], { extra: { GIT_FALHAR: 'merge --ff-only' } });
    assert.equal(r2.j.erro, 'merge_falhou');
    assert.equal(falhas(amb).length, 2);
    const depois = itensDeOperacao(amb);
    assert.equal(depois.length, 1, 'o mesmo par comando e task: 1 item');
    assert.equal(primeiro(depois, 'item').id, antes[0].id);
    assert.match(primeiro(depois, 'item').texto, /falhou 2x/);
  });

  test('operacao-falhou-no-integrar: cada erro da lista grava (gate, rebase, fechar) e o que é recusa de estado ou de uso não grava', () => {
    // gate reprovado: arquivo fora do escopo
    const gate = ambiente();
    gate.aprovar('T1', 'src/t1.txt', [['src/fora.txt', 'x\n']]);
    assert.equal(gate.cli(['integrar', 'T1']).j.erro, 'gate_reprovado');
    assert.deepEqual(falhas(gate).map((f) => [f.dados.comando, f.dados.task, f.dados.motivo.split(':')[0]]), [['integrar T1', 'T1', 'gate_reprovado']]);
    // fechar falhou: o merge entrou e o evento da integração foi gravado, depois a falha
    const fechar = ambiente();
    fechar.aprovar('T1');
    assert.equal(fechar.cli(['integrar', 'T1'], { extra: { GIT_FALHAR: 'worktree remove' } }).j.erro, 'fechar_falhou');
    assert.deepEqual(fechar.eventos().slice(-2).map((e) => e.tipo), ['task.integrada', 'operacao.falhou']);
    // recusa de estado: a task nem foi aprovada
    const estado = ambiente();
    assert.equal(estado.cli(['abrir', 'T1']).rc, 0);
    const antes = bytesDoDiario(estado);
    const r = estado.cli(['integrar', 'T1']);
    assert.equal(r.j.erro, 'nao_integravel');
    assert.deepEqual(bytesDoDiario(estado), antes);
    // recusa de uso e task fora do plano
    for (const args of [['integrar'], ['integrar', 'T9']]) assert.notEqual(estado.cli(args).rc, 0, args.join(' '));
    assert.deepEqual(bytesDoDiario(estado), antes);
  });

  test('operacao-falhou-no-abrir: banco, tmpdir e worktree que falham gravam 1 evento por par; db inválido e task fora do plano não', () => {
    const amb = ambiente();
    amb.comBanco();
    const r = amb.cli(['abrir', 'T1'], { extra: { FAKE_FAIL: '^CREATE DATABASE "gm_' } });
    assert.equal(r.j.erro, 'banco_falhou', r.out);
    assert.equal(r.j.desfeito, true);
    const f = primeiro(falhas(amb), 'f');
    assert.equal(falhas(amb).length, 1);
    assert.deepEqual([f.dados.comando, f.dados.task], ['abrir T1', 'T1']);
    assert.match(f.dados.motivo, /^banco_falhou: /);
    assert.equal(amb.cli(['abrir', 'T1'], { extra: { FAKE_FAIL: '^CREATE DATABASE "gm_' } }).j.erro, 'banco_falhou');
    assert.equal(falhas(amb).length, 2);
    assert.equal(itensDeOperacao(amb).length, 1, 'a 2ª falha do mesmo par não abre outro item');
    // worktree que o git não cria
    const wt = ambiente();
    assert.equal(wt.cli(['abrir', 'T1'], { extra: { GIT_FALHAR: 'worktree add' } }).j.erro, 'worktree_falhou');
    assert.deepEqual(falhas(wt).map((x) => [x.dados.comando, x.dados.motivo.split(':')[0]]), [['abrir T1', 'worktree_falhou']]);
    // recusas de uso e de estado
    const recusa = ambiente();
    recusa.comBanco({ host: 'prod.exemplo.com' });
    assert.equal(recusa.cli(['abrir', 'T1']).j.erro, 'db_invalido');
    assert.equal(recusa.cli(['abrir', 'T9']).j.erro, 'task_fora_do_plano');
    assert.deepEqual(falhas(recusa), []);
  });

  // REQ-FIL-1: 1 caso por erro da lista (8 do integrar, 3 do abrir). Todos pelo CLI real, menos `gate_erro` (só a função de gravação, abaixo).
  const avancaBase = (amb) => {
    writeFileSync(join(amb.dir, 'src/b.txt'), 'b\n');
    g(amb.dir, 'add', 'src/b.txt');
    g(amb.dir, 'commit', '-q', '-m', 'chore: avanca');
  };
  const trocarGit = (amb, corpo) => writeFileSync(join(amb.env.PATH.split(':')[0], 'git'), `#!/bin/bash\necho "$*" >> "$GIT_LOG"\n${corpo}\nexec "${GIT_REAL}" "$@"\n`, { mode: 0o755 });
  const CASOS_CLI = [
    ['integrar', 'gate_reprovado', () => { const a = ambiente(); a.aprovar('T1', 'src/t1.txt', [['src/fora.txt', 'x\n']]); return [a, ['integrar', 'T1']]; }],
    ['integrar', 'rebase_falhou', () => {
      const a = ambiente();
      a.aprovar('T1');
      avancaBase(a);
      const hp = join(a.dir, g(a.dir, 'rev-parse', '--git-path', 'hooks').trim(), 'pre-rebase');
      mkdirSync(dirname(hp), { recursive: true });
      writeFileSync(hp, '#!/bin/sh\nexit 1\n');
      chmodSync(hp, 0o755);
      return [a, ['integrar', 'T1']];
    }],
    ['integrar', 'rebase_conflito', () => {
      const a = ambiente({ plano: planoDe([{ id: 'T1', deps: [], arquivos: ['src/a.txt'] }]) });
      for (const x of [['abrir', 'T1'], ['iniciar', 'T1', 'implementador']]) assert.equal(a.cli(x).rc, 0);
      a.commitNaWt('T1', 'src/a.txt', 'TASK\n');
      for (const x of [['concluir', 'T1'], ['iniciar', 'T1', 'revisor'], ['veredito', 'T1', 'APROVADO', '1', '0', '0']]) assert.equal(a.cli(x).rc, 0);
      writeFileSync(join(a.dir, 'src/a.txt'), 'MAIN\n');
      g(a.dir, 'commit', '-q', '-am', 'chore: main mexe');
      return [a, ['integrar', 'T1']];
    }],
    ['integrar', 'merge_falhou', () => { const a = ambiente(); a.aprovar('T1'); return [a, ['integrar', 'T1'], { GIT_FALHAR: 'merge --ff-only' }]; }],
    ['integrar', 'merge_nao_confirmado', () => {
      const a = ambiente();
      a.aprovar('T1');
      avancaBase(a);
      const cont = join(novoTmp('loop-cont-'), 'cont');
      trocarGit(a, `if [[ "$*" == *"merge --ff-only"* ]]; then touch "${cont}"; fi\nif [ -f "${cont}" ] && [[ "$*" == *"rev-parse refs/heads/enabler/GM-10-loop"* ]]; then echo "falha injetada" >&2; exit 1; fi`);
      return [a, ['integrar', 'T1']];
    }],
    ['integrar', 'merge_sem_efeito', () => { const a = ambiente(); a.aprovar('T1'); trocarGit(a, 'if [[ "$*" == *"merge --ff-only"* ]]; then echo "Already up to date."; exit 0; fi'); return [a, ['integrar', 'T1']]; }],
    ['integrar', 'fechar_falhou', () => { const a = ambiente(); a.aprovar('T1'); return [a, ['integrar', 'T1'], { GIT_FALHAR: 'worktree remove' }]; }],
    ['abrir', 'worktree_falhou', () => [ambiente(), ['abrir', 'T1'], { GIT_FALHAR: 'worktree add' }]],
    ['abrir', 'banco_falhou', () => { const a = ambiente(); a.comBanco(); return [a, ['abrir', 'T1'], { FAKE_FAIL: '^CREATE DATABASE "gm_' }]; }],
    ['abrir', 'tmpdir_falhou', () => {
      const a = ambiente();
      const alvo = novoTmp('loop-fora-');
      symlinkSync(alvo, tmpDaTask(a, 'T1'));
      return [a, ['abrir', 'T1']];
    }],
  ];
  for (const [comando, erro, montar] of CASOS_CLI) {
    test(`operacao-falhou-cada-erro: ${comando} ${erro} grava 1 operacao.falhou com o comando e a task`, () => {
      const [amb, args, extra] = montar();
      const r = amb.cli(args, extra === undefined ? {} : { extra });
      assert.equal(r.j.erro, erro, r.out + r.err);
      const fs = falhas(amb);
      assert.equal(fs.length, 1, `um evento por falha de ${erro}`);
      assert.deepEqual([primeiro(fs, 'operacao.falhou').dados.comando, fs[0].dados.task], [`${comando} T1`, 'T1']);
      assert.equal(fs[0].dados.motivo.startsWith(`${erro}: `), true, fs[0].dados.motivo);
    });
  }

  test('operacao-falhou-cada-erro: a função de gravação aceita cada um dos 11 códigos no comando dele, e nenhum no comando do outro', () => {
    const INTEGRAR = ['gate_reprovado', 'gate_erro', 'rebase_falhou', 'rebase_conflito', 'merge_falhou', 'merge_nao_confirmado', 'merge_sem_efeito', 'fechar_falhou'];
    const ABRIR = ['worktree_falhou', 'banco_falhou', 'tmpdir_falhou'];
    for (const [comando, outro, lista, deOutro] of [['integrar', 'abrir', INTEGRAR, ABRIR], ['abrir', 'integrar', ABRIR, INTEGRAR]]) {
      for (const erro of lista) {
        const amb = ambiente();
        const c = contexto(amb.dir, {});
        registrarFalha(c, comando, 'T1', new Falha(erro, 'x'));
        assert.deepEqual(falhas(amb).map((f) => [f.dados.comando, f.dados.motivo]), [[`${comando} T1`, `${erro}: x`]], `${comando} ${erro}`);
      }
      for (const erro of deOutro) {
        const amb = ambiente();
        registrarFalha(contexto(amb.dir, {}), comando, 'T1', new Falha(erro, 'x'));
        assert.deepEqual(falhas(amb), [], `${erro} não é erro de ${comando} (é de ${outro})`);
      }
    }
  });

  test('operacao-falhou-recusa-nao-grava: recusa de uso e de estado fica sem rastro, pelo CLI e pela função', () => {
    const amb = ambiente();
    assert.equal(amb.cli(['abrir', 'T1']).rc, 0);
    const antes = bytesDoDiario(amb);
    assert.equal(amb.cli(['integrar', 'T1']).j.erro, 'nao_integravel');
    assert.equal(amb.cli(['integrar', 'T9']).j.erro, 'task_fora_do_plano');
    assert.equal(amb.cli(['abrir', 'T9']).j.erro, 'task_fora_do_plano');
    assert.notEqual(amb.cli(['integrar']).rc, 0);
    assert.deepEqual(bytesDoDiario(amb), antes);
    const c = contexto(amb.dir, {});
    for (const erro of ['nao_integravel', 'task_fora_do_plano', 'db_invalido', 'head_mudou', 'base_divergente', 'commit_nao_revisado', 'ancestral_indeterminado', 'head_divergente', 'banco_nao_solto']) {
      for (const comando of ['integrar', 'abrir']) registrarFalha(c, comando, 'T1', new Falha(erro, 'x'));
    }
    assert.deepEqual(bytesDoDiario(amb), antes);
  });

  test('operacao-falhou-entrega-publicada-nao-grava: com a entrega encerrada o erro segue e nada é gravado', () => {
    const amb = ambiente();
    amb.comBanco();
    amb.semear([ENCERRADA]);
    const antes = bytesDoDiario(amb);
    const r = amb.cli(['abrir', 'T1'], { extra: { FAKE_FAIL: '^CREATE DATABASE "gm_' } });
    assert.equal(r.j.erro, 'banco_falhou', r.out);
    assert.deepEqual(bytesDoDiario(amb), antes);
  });

  test('repetir-integrar-com-sucesso-fecha: a falha vira item; o integrar que dá certo fecha por task.integrada e solta a fila', () => {
    const amb = ambiente();
    amb.aprovar('T1');
    assert.equal(amb.cli(['integrar', 'T1'], { extra: { GIT_FALHAR: 'merge --ff-only' } }).j.erro, 'merge_falhou');
    assert.equal(itensDeOperacao(amb).length, 1);
    const p = proxima(amb);
    assert.equal(p.acao.tipo, 'resolver', 'a task segurada pela operação não ganha integração na ação; o tratamento é repetir o comando do item');
    assert.ok(primeiro(p.acao.itens, 'item da fila').alternativas.includes('integrar T1'));
    ok(amb, ['integrar', 'T1']);
    assert.deepEqual(itensDeOperacao(amb), []);
    assert.notEqual(proxima(amb).acao.tipo, 'resolver');
  });

  const resolvidas = (amb) => amb.eventos().filter((e) => e.tipo === 'fila.resolvida');

  test('repetir-abrir-com-sucesso-resolve: a falha do abrir vira item; o abrir que dá certo grava fila.resolvida do item e solta as tasks livres (T43, backlog 384)', () => {
    const amb = ambiente();
    assert.equal(amb.cli(['abrir', 'T1'], { extra: { GIT_FALHAR: 'worktree add' } }).j.erro, 'worktree_falhou');
    const [aberto] = itensDeOperacao(amb);
    assert.equal(primeiro([aberto], 'item').tipo, 'operacao');
    assert.equal(proxima(amb).acao.tipo, 'resolver', 'controle: com o item aberto o proxima o devolve');
    marcarTurno(amb.dir, ENTREGA);
    ok(amb, ['abrir', 'T1']);
    const f = primeiro(resolvidas(amb), 'fila.resolvida');
    assert.equal(resolvidas(amb).length, 1);
    assert.deepEqual([f.dados.item, f.dados.resultado], [aberto.id, 'abrir T1 deu certo na repetição']);
    assert.deepEqual(Object.keys(f.dados).sort(), ['item', 'resultado']);
    assert.deepEqual(itensDeOperacao(amb), [], 'o item some');
    const p = proxima(amb);
    assert.notEqual(p.acao.tipo, 'resolver', 'nenhum item a resolver');
    const plano = JSON.parse(readFileSync(join(amb.entregas, 'plano.json'), 'utf8'));
    const fila = filaDaRaiz({ c: contexto(amb.dir, {}), plano, eventos: diario.ler(amb.entregas), cfgLote: { liberaTeto: false, julgaEmendas: false }, vivos: 0 });
    assert.deepEqual([fila.itens.length, fila.suspender], [0, false], 'as tasks livres não ficam suspensas');
  });

  test('abrir-sem-falha-nao-grava-resolvida: o abrir que dá certo de primeira, e o de outra task, não resolvem item nenhum (T43)', () => {
    const limpo = ambiente();
    ok(limpo, ['abrir', 'T1']);
    assert.deepEqual(resolvidas(limpo), []);
    // a falha é do par abrir T1: o sucesso do abrir T2 não a fecha
    const outro = ambiente();
    assert.equal(outro.cli(['abrir', 'T1'], { extra: { GIT_FALHAR: 'worktree add' } }).j.erro, 'worktree_falhou');
    ok(outro, ['abrir', 'T2']);
    assert.deepEqual(resolvidas(outro), []);
    assert.equal(itensDeOperacao(outro).length, 1, 'o item do T1 segue');
    // o abrir que falha de novo não resolve
    assert.equal(outro.cli(['abrir', 'T1'], { extra: { GIT_FALHAR: 'worktree add' } }).j.erro, 'worktree_falhou');
    assert.deepEqual(resolvidas(outro), []);
  });

  test('repetir-fechar-resolve-o-integrar: integrar que falhou em fechar_falhou e o fechar que termina grava fila.resolvida; outro motivo de integrar não sai (T43, backlog 384)', () => {
    const amb = ambiente();
    amb.aprovar('T1');
    assert.equal(amb.cli(['integrar', 'T1'], { extra: { GIT_FALHAR: 'worktree remove' } }).j.erro, 'fechar_falhou');
    const [aberto] = itensDeOperacao(amb);
    assert.ok(primeiro([aberto], 'item').alternativas.includes('fechar T1'));
    ok(amb, ['fechar', 'T1']);
    const f = primeiro(resolvidas(amb), 'fila.resolvida');
    assert.deepEqual([f.dados.item, f.dados.resultado], [aberto.id, 'fechar T1 terminou o integrar que falhou em fechar_falhou']);
    assert.deepEqual(itensDeOperacao(amb), []);
    assert.notEqual(proxima(amb).acao.tipo, 'resolver');
    // o integrar que falhou no merge segue na fila depois de um fechar: fechar não prova que integrou
    const merge = ambiente();
    merge.aprovar('T1');
    assert.equal(merge.cli(['integrar', 'T1'], { extra: { GIT_FALHAR: 'merge --ff-only' } }).j.erro, 'merge_falhou');
    ok(merge, ['fechar', 'T1']);
    assert.deepEqual(resolvidas(merge), []);
    assert.equal(itensDeOperacao(merge).length, 1);
    // fechar sem falha nenhuma não grava
    const limpo = ambiente();
    ok(limpo, ['abrir', 'T1']);
    ok(limpo, ['fechar', 'T1']);
    assert.deepEqual(resolvidas(limpo), []);
  });

  test('fechar-que-falha-de-novo-nao-resolve: depois de fechar_falhou, o fechar recusado por worktree_suja ou head_solto não grava fila.resolvida e o item segue; o que termina resolve (T43 r1)', () => {
    const amb = ambiente();
    amb.aprovar('T1');
    assert.equal(amb.cli(['integrar', 'T1'], { extra: { GIT_FALHAR: 'worktree remove' } }).j.erro, 'fechar_falhou');
    const wt = amb.wt('T1');
    const sujo = join(wt, 'sujeira.txt');
    writeFileSync(sujo, 'x\n');
    assert.equal(amb.cli(['fechar', 'T1']).j.erro, 'worktree_suja');
    assert.deepEqual(resolvidas(amb), []);
    assert.equal(itensDeOperacao(amb).length, 1, 'o item segue com a worktree presa');
    rmSync(sujo);
    // HEAD solto: a worktree sai do ramo
    g(wt, 'checkout', '--detach');
    assert.equal(amb.cli(['fechar', 'T1']).j.erro, 'head_solto');
    assert.deepEqual(resolvidas(amb), []);
    assert.equal(itensDeOperacao(amb).length, 1);
  });

  test('abrir-falha-varias-vezes-resolve: com 3 falhas do abrir, o abrir que dá certo fecha o item (id da 1ª falha) pelo CLI (T43 r1)', () => {
    const amb = ambiente();
    for (let i = 0; i < 3; i++) assert.equal(amb.cli(['abrir', 'T1'], { extra: { GIT_FALHAR: 'worktree add' } }).j.erro, 'worktree_falhou');
    assert.equal(falhas(amb).length, 3);
    const [aberto] = itensDeOperacao(amb);
    assert.equal(itensDeOperacao(amb).length, 1, 'as 3 falhas são 1 item');
    ok(amb, ['abrir', 'T1']);
    const f = primeiro(resolvidas(amb), 'fila.resolvida');
    assert.equal(resolvidas(amb).length, 1);
    assert.equal(f.dados.item, aberto.id);
    assert.deepEqual(itensDeOperacao(amb), []);
  });

  test('fechar-com-diario-ilegivel-mantem-o-resultado: o diário que não lê depois do fechar não troca o resultado nem o rc (T43 r1)', () => {
    const amb = ambiente();
    amb.aprovar('T1');
    assert.equal(amb.cli(['integrar', 'T1'], { extra: { GIT_FALHAR: 'worktree remove' } }).j.erro, 'fechar_falhou');
    const arq = join(amb.entregas, readdirSync(amb.entregas).find((n) => /^events\..*loop.*\.jsonl$/.test(n)));
    appendFileSync(arq, 'isto nao e json\n');
    const r = amb.cli(['fechar', 'T1']);
    assert.equal(r.rc, 0, r.out + r.err);
    assert.equal(r.j.erro, undefined);
    for (const pasta of [join(amb.dir, '.harness', 'worktrees', 'T1'), join(amb.dir, '.harness', 'worktrees', 'GM-10', 'T1')]) assert.equal(existsSync(pasta), false, `a worktree saiu de ${pasta}`);
  });

  test('abrir-e-fechar-com-entrega-publicada-nao-gravam: resolverOperacao nunca troca o resultado nem grava depois do encerramento (T43)', () => {
    const amb = ambiente();
    amb.aprovar('T1');
    assert.equal(amb.cli(['integrar', 'T1'], { extra: { GIT_FALHAR: 'worktree remove' } }).j.erro, 'fechar_falhou');
    amb.semear([ENCERRADA]);
    const antes = bytesDoDiario(amb);
    ok(amb, ['fechar', 'T1']);
    assert.deepEqual(resolvidas(amb), []);
    assert.deepEqual(bytesDoDiario(amb), antes);
  });

  test('falha-ao-gravar-mantem-o-erro: o evento que não grava não troca o erro do integrar, e uma Falha fora da lista nem tenta', () => {
    const amb = ambiente();
    amb.aprovar('T1');
    chmodSync(amb.entregas, 0o555);
    let r;
    try { r = amb.cli(['integrar', 'T1'], { extra: { GIT_FALHAR: 'merge --ff-only' } }); } finally { chmodSync(amb.entregas, 0o755); }
    assert.equal(r.rc, 1, r.out + r.err);
    assert.equal(r.j.erro, 'merge_falhou');
    assert.equal(falhas(amb).length, 0);
  });

  test('registrar-falha-1-linha: erro de várias linhas, quebras Unicode, o caminho da raiz e o comprimento saem em 1 linha na forma; segredo no texto fica só no código', () => {
    const amb = ambiente();
    const c = contexto(amb.dir, {});
    const ruim = `linha 1\nlinha 2\r\nlinha\u20283 \u0085 ${c.raiz}/.harness/worktrees/T1 ${'x'.repeat(700)}`;
    registrarFalha(c, 'integrar', 'T1', new Falha('merge_falhou', ruim));
    const f = primeiro(falhas(amb), 'f');
    assert.equal(f.dados.comando, 'integrar T1');
    assert.equal(/[\n\r\u2028\u2029\u0085\t]/.test(f.dados.motivo), false);
    assert.equal([...f.dados.motivo].length <= 500, true, `${[...f.dados.motivo].length} caracteres`);
    assert.equal(f.dados.motivo.startsWith('merge_falhou: linha 1 linha 2 linha 3 '), true, f.dados.motivo);
    assert.equal(f.dados.motivo.includes(c.raiz), false, 'o caminho do clone nunca entra no evento');
    assert.equal(f.dados.motivo.includes('<raiz>'), true);
    assert.equal(diario.ler(amb.entregas).length, 1);
    // segredo na mensagem: grava o código, nunca o texto (o canário recusaria o evento inteiro)
    registrarFalha(c, 'abrir', 'T2', new Falha('banco_falhou', `psql://u:p@host ghp_${'b'.repeat(30)}`));
    const [, g] = falhas(amb);
    assert.deepEqual([g.dados.comando, g.dados.motivo], ['abrir T2', 'banco_falhou']);
    // sem task: o comando vai sozinho e o evento não leva `task`
    registrarFalha(c, 'abrir', undefined, new Falha('tmpdir_falhou', 'sem task'));
    const sem = falhas(amb).at(-1);
    assert.deepEqual([sem.dados.comando, Object.hasOwn(sem.dados, 'task')], ['abrir', false]);
    // fora da lista: não grava (nem erro que não é Falha)
    registrarFalha(c, 'integrar', 'T1', new Falha('nao_integravel', 'estado'));
    registrarFalha(c, 'integrar', 'T1', new Error('boom'));
    registrarFalha(c, 'abrir', 'T1', new Falha('merge_falhou', 'o erro é de outro comando'));
    assert.equal(falhas(amb).length, 3);
  });
});

describe('teto de rodadas na fila e a oferta da Sombra', () => {
  const SOMBRA = join(AQUI, '..', 'scripts', 'sombra.mjs');
  const sombra = (amb, args) => {
    const r = spawnSync(process.execPath, [SOMBRA, ...args], { cwd: amb.dir, encoding: 'utf8', env: amb.env });
    let j = null;
    try { j = JSON.parse(r.stdout.trim()); } catch { /* fica null */ }
    return { rc: r.status, j, out: r.stdout + r.stderr };
  };
  const integrada = (t) => [['task.iniciada', { task: t, papel: 'implementador' }], ['task.concluida', { task: t, sha: SHA(1) }], ['task.iniciada', { task: t, papel: 'revisor' }],
    ['review.veredito', { task: t, veredito: 'APROVADO', rodada: 1, major: 0, blocker: 0 }], ['task.integrada', { task: t, sha: SHA(2) }]];
  const aoTeto = (t, sha = 3) => [['task.iniciada', { task: t, papel: 'implementador' }], ['task.concluida', { task: t, sha: SHA(sha) }], ['task.iniciada', { task: t, papel: 'revisor' }],
    ['review.veredito', { task: t, veredito: 'REPROVADO', rodada: 1, major: 1, blocker: 0 }], ['task.iniciada', { task: t, papel: 'correcao' }], ['task.concluida', { task: t, sha: SHA(sha + 1) }],
    ['task.iniciada', { task: t, papel: 'revisor' }], ['review.veredito', { task: t, veredito: 'REPROVADO', rodada: 2, major: 1, blocker: 0 }]];
  const BOA = { resposta: 'libera mais um ciclo', texto: 'a spec sustenta mais uma rodada', pergunta_enviesada: false, fontes: ['docs/spec.md:3'], libera: true };
  const decide = (amb, task) => {
    const p = sombra(amb, ['perguntar', '--task', task, '--libera-teto']);
    assert.equal(p.rc, 0, p.out);
    const arq = join(amb.tmpSistema, `r-${p.j.hash.slice(0, 8)}.json`);
    writeFileSync(arq, JSON.stringify(BOA));
    const r = sombra(amb, ['registrar', p.j.hash, arq]);
    assert.equal(r.rc, 0, r.out);
    return p.j.hash;
  };
  const noTeto = (...mais) => {
    const amb = ambReq();
    comOrigin(amb, { sombra: { libera_teto: true } });
    amb.semear([...integrada('T1'), ...integrada('T2'), ...aoTeto('T3'), ...mais]);
    return amb;
  };

  test('proxima-teto-traz-liberacao: o teto da Sombra vira item com a oferta; decisão que libera traz o comando exato; o dono segue com parar teto_rodadas', () => {
    const amb = noTeto();
    const p = proxima(amb);
    assert.equal(p.acao.tipo, 'resolver', JSON.stringify(p.acao));
    assert.equal(p.acao.junto, null);
    const item = primeiro(p.acao.itens, 'item');
    assert.deepEqual([item.tipo, item.responsavel, item.etapa, item.tasks], ['teto', 'sombra', 'perguntar', ['T3']]);
    assert.equal(item.comando, 'sombra.mjs perguntar --task T3 --libera-teto');
    assert.deepEqual([item.liberacao.oferecer, item.liberacao.dispensado, item.liberacao.exigeAbordagem], [true, true, false]);
    const hash = decide(amb, 'T3');
    const depois = proxima(amb);
    const exec = primeiro(depois.acao.itens, 'exec');
    assert.deepEqual([exec.etapa, exec.hash], ['executar', hash]);
    assert.equal(exec.comando, `loop.mjs liberar T3 --origem sombra --hash ${hash}`, '1º teto da task dispensa a abordagem');
    // flag desligada: o teto é do dono e a ação segue como sempre, com a oferta que diz por quê
    const off = ambiente();
    off.semear([...integrada('T1'), ...integrada('T2'), ...aoTeto('T3')]);
    const po = proxima(off);
    assert.deepEqual([po.acao.tipo, po.acao.motivo, po.acao.task, po.acao.liberacao.oferecer, po.acao.liberacao.motivo], ['parar', 'teto_rodadas', 'T3', false, 'libera_teto_desligado']);
  });

  test('proxima-teto-traz-liberacao: depois de uma liberação sem progresso medido o comando ganha --abordagem-nova', () => {
    const amb = ambReq();
    comOrigin(amb, { sombra: { libera_teto: true } });
    const ciclo = aoTeto('T1');
    amb.semear([...ciclo, ['task.reaberta', { task: 'T1', origem: 'sombra', hash: H('e') }], ...ciclo]);
    ok(amb, ['abrir', 'T1']);
    const pergunta = primeiro(proxima(amb).acao.itens, 'pergunta');
    assert.deepEqual([pergunta.etapa, pergunta.liberacao.exigeAbordagem], ['perguntar', true]);
    assert.equal(pergunta.comando, 'sombra.mjs perguntar --task T1 --libera-teto', 'a flag é do liberar, não do perguntar');
    const hash = decide(amb, 'T1');
    const exec = primeiro(proxima(amb).acao.itens, 'exec');
    assert.equal(exec.etapa, 'executar');
    assert.equal(exec.liberacao.exigeAbordagem, true, JSON.stringify(exec.liberacao));
    assert.equal(exec.comando, `loop.mjs liberar T1 --origem sombra --hash ${hash} --abordagem-nova "<texto>"`);
  });

  test('oferta-encerra-na-2a-falha: a Sombra que não responde 2 vezes no teto passa a task ao dono e a oferta encerra; a 1ª falha ainda é da Sombra', () => {
    const amb = noTeto();
    const teto = idDe(amb, 'review.veredito');
    amb.semear([['fila.consultada', { item: teto, pergunta_hash: H('a') }], ['sombra.falhou', { pergunta_hash: H('a'), motivo: 'sem resposta' }]]);
    assert.equal(proxima(amb).acao.tipo, 'resolver', '1 falha: ainda é da Sombra');
    amb.semear([['fila.consultada', { item: teto, pergunta_hash: H('b') }], ['sombra.falhou', { pergunta_hash: H('b'), motivo: 'sem resposta' }]]);
    const p = proxima(amb);
    assert.deepEqual([p.acao.tipo, p.acao.motivo, p.acao.task], ['parar', 'teto_rodadas', 'T3'], JSON.stringify(p.acao));
    assert.deepEqual([p.acao.liberacao.oferecer, p.acao.liberacao.motivo], [false, 'sombra_falhou']);
    assert.equal(p.lote.filter((i) => /T3/.test(i.motivo)).length, 1, JSON.stringify(p.lote));
  });

  test('perguntar-falhou-2-vai-ao-dono: o sombra perguntar que falha 2 vezes na mesma task vira item do dono (comando_falhou), com as 2 opções; a 1ª ainda é do orquestrador', () => {
    const amb = ambiente();
    amb.semear([FALHA('sombra perguntar', 'T3', 'spec_ausente: sem spec')]);
    assert.deepEqual(listar(amb).itens.map((i) => [i.tipo, i.responsavel]), [['operacao', 'orquestrador']]);
    amb.semear([FALHA('sombra perguntar', 'T3', 'spec_ausente: sem spec')]);
    const item = primeiro(listar(amb).itens, 'item');
    assert.deepEqual([item.responsavel, item.motivo, item.opcoes], ['dono', 'comando_falhou', ['tentar de novo', 'seguir sem a Sombra']]);
    const r = amb.cli(['fila', 'resolver', item.id, '--resultado', 'x']);
    assert.deepEqual([r.rc, r.j.erro], [1, 'item_do_dono']);
  });
});

describe('proxima-avisa-task-grande: o pico de contexto do implementador (REQ-TOK-1)', () => {
  const PICO = (extra = {}) => ['subagent.contexto', { papel: 'implementador', pico: 260_000, limite: 250_000, task: 'T1', ...extra }];

  test('proxima-avisa-task-grande: a task cujo implementador passou do limite avisa uma linha por task, e some com a task integrada', () => {
    const amb = ambiente();
    amb.semear([...T1_CONCLUIDA, PICO({ pico: 300_123 }), PICO({ pico: 255_000 })]);
    const avisos = () => (proxima(amb).aviso ?? []).filter((a) => /pico/.test(a));
    const resto = avisos().slice(1);
    const a = primeiro(avisos(), 'aviso de pico');
    assert.deepEqual(resto, [], 'uma linha por task');
    assert.match(a, /T1/);
    assert.match(a, /300123/, 'o maior pico');
    assert.match(a, /250000/, 'o limite do evento');
    assert.match(a, /menor/, 'diz o que fazer: cortar a task menor');
    amb.semear([['task.iniciada', { task: 'T1', papel: 'revisor', sha: SHA(1) }], ['review.veredito', { task: 'T1', veredito: 'APROVADO', rodada: 1, major: 0, blocker: 0, sha: SHA(1) }], ['task.integrada', { task: 'T1', sha: SHA(2) }]]);
    assert.deepEqual(avisos(), [], 'integrada, o aviso some');
  });

  test('proxima-avisa-task-grande: pela costura real, o hook uso-subagent.mjs grava o pico e o proxima real mostra o aviso com a task, o pico e o limite', () => {
    const amb = ambiente();
    amb.semear([['task.iniciada', { task: 'T1', papel: 'implementador' }]]);
    const home = mkdtempSync(join(realpathSync(tmpdir()), 'home-hook-'));
    const projetos = join(home, '.claude', 'projects', 'proj');
    mkdirSync(projetos, { recursive: true });
    const transcript = join(projetos, 'agent-a1.jsonl');
    writeFileSync(transcript, `${JSON.stringify({ type: 'assistant', message: { id: 'm1', role: 'assistant', content: [{ type: 'text', text: 'x' }], usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 259_000, cache_creation_input_tokens: 990 } } })}\n`);
    const hook = join(AQUI, '..', 'scripts', 'uso-subagent.mjs');
    const r = spawnSync(process.execPath, [hook], {
      input: JSON.stringify({ session_id: 'sess-hook', cwd: amb.dir, hook_event_name: 'SubagentStop', agent_id: 'a1', agent_type: 'gabarito-implementador', agent_transcript_path: transcript }),
      encoding: 'utf8', timeout: 20000,
      env: { ...amb.env, HOME: home, USERPROFILE: home, CLAUDE_PROJECT_DIR: '', CLAUDE_CONFIG_DIR: '' },
    });
    assert.equal(r.status, 0, r.stderr);
    const g = primeiro(amb.eventos().filter((e) => e.tipo === 'subagent.contexto'), 'g');
    assert.ok(g, 'o hook real gravou subagent.contexto');
    assert.deepEqual([g.dados.papel, g.dados.pico, g.dados.limite, g.dados.task], ['implementador', 260_000, 250_000, 'T1']);
    const avisosPico = (proxima(amb).aviso ?? []).filter((x) => /pico/.test(x));
    const a = primeiro(avisosPico, 'aviso de pico');
    const resto = avisosPico.slice(1);
    assert.deepEqual(resto, []);
    assert.match(a, /T1/);
    assert.match(a, /260000/);
    assert.match(a, /250000/);
  });

  test('proxima-avisa-task-grande: a task adiada ou cortada também sai do aviso', () => {
    for (const como of ['adiada', 'cortada']) {
      const amb = ambiente();
      amb.semear([...T1_CONCLUIDA, PICO()]);
      assert.equal((proxima(amb).aviso ?? []).filter((a) => /pico/.test(a)).length, 1, 'controle: a task viva avisa');
      amb.semear([['task.fora', { task: 'T1', como, motivo: 'grande demais', origem: 'sombra', fonte: 'docs/spec.md:3' }]]);
      assert.deepEqual((proxima(amb).aviso ?? []).filter((a) => /pico/.test(a)), [], como);
    }
  });

  test('proxima-avisa-task-grande: só o implementador, só a task do plano, só com a task citada; sem evento nenhum aviso', () => {
    const amb = ambiente();
    amb.semear([...T1_CONCLUIDA, PICO({ papel: 'revisor' }), PICO({ task: 'T9' }), ['subagent.contexto', { papel: 'implementador', pico: 260_000, limite: 250_000 }]]);
    assert.deepEqual((proxima(amb).aviso ?? []).filter((a) => /pico/.test(a)), []);
    assert.deepEqual((proxima(ambiente()).aviso ?? []).filter((a) => /pico/.test(a)), []);
  });
});

// ── GM-32 T39 (REQ-DNO-1): a dona ilegível na fila, pelo CLI real ───────────────────────────────────────────────────────────────────────────
describe('dona ilegível: o item do dono em `fila listar`', () => {
  const DONA_SEM_PROCESSO = { sessao: 'SX', pid: null, inicio: null, config: 'a'.repeat(12) };
  const comDona = (extra = []) => {
    const amb = ambiente();
    amb.semear([['task.iniciada', { task: 'T1', papel: 'implementador', dono: DONA_SEM_PROCESSO }], ...extra]);
    return amb;
  };
  const daDona = (lista) => lista.filter((i) => i.tipo === 'dona_ilegivel');

  test('fila-listar-traz-o-item-da-dona-ilegivel: texto, sessão, idade, as 2 opções e a recomendação; do dono, sem comando', () => {
    const amb = comDona();
    const [i, ...resto] = daDona(listar(amb).itens);
    assert.equal(resto.length, 0);
    assert.equal(i.id, idDe(amb, 'task.iniciada'));
    assert.deepEqual([i.responsavel, i.tasks, i.etapa, i.comando, i.sessao, i.recomendada], ['dono', ['T1'], 'responder', null, 'SX', 0]);
    assert.equal(i.texto, 'T1: não dá para ler se a sessão que a iniciou ainda existe');
    assert.equal(i.desde, amb.eventos().find((e) => e.tipo === 'task.iniciada').ts);
    assert.deepEqual(i.opcoes, ['A sessão ainda existe: voltar a ela com `claude --resume SX`', 'A sessão acabou, e você tem certeza: `/gabarito-mestre:liberar T1`']);
  });

  test('item-nao-aparece-para-a-dona: --sessao SX (e o ambiente de SX) não o vê; outra sessão e a sem sessão conhecida o veem', () => {
    const amb = comDona();
    assert.equal(daDona(ok(amb, ['fila', 'listar', '--sessao', 'SX']).j.itens).length, 0, '--sessao da dona');
    assert.equal(daDona(ok(amb, ['fila', 'listar'], { extra: { CLAUDE_CODE_SESSION_ID: 'SX' } }).j.itens).length, 0, 'ambiente da dona');
    assert.equal(daDona(ok(amb, ['fila', 'listar', '--sessao', 'S2']).j.itens).length, 1, 'outra sessão');
    assert.equal(daDona(ok(amb, ['fila', 'listar'], { extra: { CLAUDE_CODE_SESSION_ID: undefined } }).j.itens).length, 1, 'sem sessão conhecida');
  });

  test('item-com-outra-task-livre: a T3 livre despacha, e o item da T1 está na fila ao lado, sem depender de esperar dono_vivo', () => {
    const amb = comDona();
    const p = proxima(amb);
    assert.equal(p.acao.tipo, 'despachar', JSON.stringify(p.acao));
    assert.deepEqual(tarefasDe(p.acao), ['T3:implementador']);
    assert.equal(daDona(listar(amb).itens).length, 1);
  });

  test('item-nao-para-o-loop: fila listar e proxima não gravam loop.parar nem nada no diário', () => {
    const amb = comDona();
    const antes = bytesDoDiario(amb);
    listar(amb);
    proxima(amb);
    proxima(amb, '--sessao', 'SX');
    assert.deepEqual(amb.tipos().filter((t) => t === 'loop.parar'), []);
    assert.deepEqual(bytesDoDiario(amb), antes);
  });

  test('fila-resolver-recusa-o-item: o item é do dono; o orquestrador não o resolve, e nada é gravado', () => {
    const amb = comDona();
    const antes = bytesDoDiario(amb);
    const id = daDona(listar(amb).itens)[0].id;
    const r = amb.cli(['fila', 'resolver', id, '--resultado', 'a sessão acabou']);
    assert.equal(r.j?.ok, false, r.out);
    assert.equal(r.j.erro, 'item_do_dono');
    assert.deepEqual(bytesDoDiario(amb), antes);
  });

  test('item-some-quando-a-dona-age: a retomada devolve a task a pendente e o item sai da fila (CLI real)', () => {
    const amb = comDona();
    assert.equal(daDona(listar(amb).itens).length, 1);
    amb.semear([['task.reaberta', { task: 'T1', origem: 'retomada' }]]);
    assert.equal(daDona(listar(amb).itens).length, 0);
  });
});

test('texto-diz-onde-aparece-a-dona-ilegivel (GM-32 T39): a frase do anexo e da skill liberar (item `dona_ilegivel` de `fila listar`, do dono) vale no CLI real, uma vez por tipo e por responsável', () => {
  const plugin = join(AQUI, '..', '..');
  const anexo = readFileSync(join(plugin, 'skills', 'gabarito-loop', 'fila-e-vaga.md'), 'utf8');
  const skill = readFileSync(join(plugin, 'skills', 'liberar', 'SKILL.md'), 'utf8');
  assert.match(anexo, /o id vem na recusa e no item `dona_ilegivel` de `fila listar`, que é do dono/);
  assert.match(skill, /o item `dona_ilegivel` de `fila listar`/);
  const amb = ambiente();
  amb.semear([['task.iniciada', { task: 'T1', papel: 'implementador', dono: { sessao: 'SX', pid: null, inicio: null, config: 'a'.repeat(12) } }]]);
  const itens = listar(amb).itens.filter((i) => i.tipo === 'dona_ilegivel');
  assert.deepEqual(itens.map((i) => [i.tipo, i.responsavel]), [['dona_ilegivel', 'dono']]);
  // a recusa do assumir (a outra ponta da frase: "o id vem na recusa") traz o mesmo id da sessão que o item
  assert.equal(itens[0].sessao, 'SX');
});
