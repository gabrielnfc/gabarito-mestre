/**
 * GM-35 T16 (REQ-PNL-3, D-G25; #164 aceites 1, 2, 5 e 6, e #168): o painel do PROJETO diz "não medido", nunca "não feito", e lê o que a gravação recusa.
 * Núcleo puro (`projetarProjeto`, `validarPlano`), só LEITURA: `loop.ts` e `TRANSICOES` ficam como estão (a gravação segue recusando).
 *
 * Mutações (gates/test/mutacoes/gm35-t16.json), cada uma cai ao menos no teste indicado:
 *  T16a  sem medição vale também na 1ª coluna                              ⇒ sem-medicao-nao-regride
 *  T16b  as não medidas ficam em restantes                                 ⇒ sem-medicao-card-adiante
 *  T16c  a leitura tolera qualquer defeito do plano (o ciclo)              ⇒ titulo-longo-so-na-leitura
 *  T16d  sequência inválida sem task.integrada no fim conta como feita     ⇒ invalida-sem-integrada-fica
 *  T16e  o título longo segue fora da conta (o projeto lê sem `leitura`)   ⇒ titulo-longo-le
 *  mais as próprias de cada cláusula: ver o JSON.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { projetarProjeto, ehPrimeiraColuna } from '../src/projeto.ts';
import type { ArvoreLida, EstadoProjeto, LinhaProjeto } from '../src/projeto.ts';
import { validarPlano } from '../src/plano.ts';
import { estadoDe, TRANSICOES } from '../src/loop.ts';
import { TIPOS_DE_TASK } from '../src/loop.ts';
import type { Evento } from '../src/tipos.ts';

const AGORA = Date.parse('2026-12-26T15:00:00.000Z');
const OPC = { agoraMs: AGORA, fuso: 'America/Sao_Paulo' };
const card = (id: string, status: string | null): ArvoreLida['cards'][number] => ({ arquivo: `${id}.md`, texto: `---\nid: ${id}\n${status === null ? '' : `status: ${status}\n`}atualizadoEm: 2026-12-20\n---\n# ${id} titulo\n`, planoMd: null });
const tasksDe = (id: string, n: number, titulo: (i: number) => string = (i) => `Task ${i}`): Array<Record<string, unknown>> => Array.from({ length: n }, (_, i) => ({ id: `T${i + 1}`, titulo: titulo(i + 1), deps: [], arquivos: [`src/${id}-${i + 1}.ts`] }));
const plano = (id: string, n: number, titulo?: (i: number) => string): { ok: true; bruto: unknown } => ({ ok: true, bruto: { entrega: id, spec: 'docs/spec.md', tasks: tasksDe(id, n, titulo) } });
const entrega = (id: string, n: number, eventos: Evento[] | null, titulo?: (i: number) => string): ArvoreLida['entregas'][number] => ({ id, plano: plano(id, n, titulo), eventos });
const arvore = (cards: ArvoreLida['cards'], entregas: ArvoreLida['entregas'], extra: Partial<ArvoreLida> = {}): ArvoreLida => ({ caminho: '/repo', cards, entregas, ...extra });
const linha = (p: EstadoProjeto, id: string): LinhaProjeto => {
  const l = p.linhas.find((x) => x.id === id);
  assert.ok(l, `linha ${id} ausente`);
  return l;
};

let relogio = Date.parse('2026-12-11T10:00:00.000Z');
/** Diário de uma sessão: `ev` grava um evento 1 min depois do anterior (o relógio é um só no arquivo, então duas sessões nunca empatam). */
function diario(sessao: string): { evs: Evento[]; ev: (tipo: string, dados: Record<string, unknown>) => Evento } {
  let seq = 0;
  const evs: Evento[] = [];
  const ev = (tipo: string, dados: Record<string, unknown>): Evento => {
    relogio += 60_000;
    const e = { seq: ++seq, ts: new Date(relogio).toISOString(), autor: 'a@b', sessao, agente: 'orquestrador', tipo, dados, hash_anterior: null } as Evento;
    evs.push(e);
    return e;
  };
  return { evs, ev };
}
type D = ReturnType<typeof diario>;
/** Ciclo completo e válido de uma task: iniciar, concluir, revisar, APROVADO, integrar. */
function integrar(d: D, task: string): void {
  d.ev('task.iniciada', { task, papel: 'implementador' });
  d.ev('task.concluida', { task });
  d.ev('task.iniciada', { task, papel: 'revisor' });
  d.ev('review.veredito', { task, veredito: 'APROVADO', rodada: 1, major: 0, blocker: 0 });
  d.ev('task.integrada', { task });
}
/** A task chega ao teto (2 REPROVADO com achado). Devolve o diário parado ali, sem `task.integrada`. */
function ateOTeto(d: D, task: string): void {
  d.ev('task.iniciada', { task, papel: 'implementador' });
  d.ev('task.concluida', { task });
  d.ev('review.veredito', { task, veredito: 'REPROVADO', rodada: 1, major: 1, blocker: 0 });
  d.ev('task.iniciada', { task, papel: 'correcao' });
  d.ev('task.concluida', { task });
  d.ev('review.veredito', { task, veredito: 'REPROVADO', rodada: 2, major: 1, blocker: 0 });
}
/** #168, causa 1: `task.integrada em no_teto`. */
function integrarNoTeto(d: D, task: string): void { ateOTeto(d, task); d.ev('task.integrada', { task }); }
/** #168, causa 2: `iniciada.correcao em corrigindo`, e a task acaba integrada. */
function integrarComCorrecaoRepetida(d: D, task: string): void {
  d.ev('task.iniciada', { task, papel: 'implementador' });
  d.ev('task.concluida', { task });
  d.ev('review.veredito', { task, veredito: 'REPROVADO', rodada: 1, major: 1, blocker: 0 });
  d.ev('task.iniciada', { task, papel: 'correcao' });
  d.ev('task.iniciada', { task, papel: 'correcao' });
  d.ev('task.concluida', { task });
  d.ev('review.veredito', { task, veredito: 'APROVADO', rodada: 2, major: 0, blocker: 0 });
  d.ev('task.integrada', { task });
}
/** #168, causa 3 (a que a issue não cita): `concluida.reentrega em no_teto`, e a task acaba integrada. */
function integrarComReentregaNoTeto(d: D, task: string): void { ateOTeto(d, task); d.ev('task.concluida', { task, motivo: 'gate' }); d.ev('task.integrada', { task }); }

/** A cena da #164: 5 entregas, 10 tasks, todas feitas (mescladas), vistas por um clone que só tem parte do diário. */
function cena(): ArvoreLida {
  const b = diario('sB'); integrar(b, 'T1'); integrar(b, 'T2');
  const c = diario('sC'); integrar(c, 'T1'); integrar(c, 'T2'); integrar(c, 'T3');
  const d = diario('sD'); integrar(d, 'T1'); integrarNoTeto(d, 'T2');
  return arvore(
    [card('PBI-1', 'Revisão e teste'), card('PBI-2', 'Revisão e teste'), card('PBI-3', 'Em execução'), card('PBI-4', 'Em execução'), card('PBI-5', 'Revisão e teste')],
    [
      entrega('PBI-1', 3, []), // A: plano, sem diário neste clone
      entrega('PBI-2', 2, b.evs, (i) => (i === 1 ? 'x'.repeat(41) : 'Task 2')), // B: título de 41 colunas
      entrega('PBI-3', 3, c.evs), // C: controle
      entrega('PBI-4', 2, d.evs), // D: #168
      // E (PBI-5): só o card, sem plano
    ],
    { branch: 'main' },
  );
}

// ── #164 aceites 1 e 6: sem medição ──────────────────────────────────────────────────────────────────────────────

test('sem-medicao-card-adiante: card em "Revisão e teste", plano válido de 3 tasks e 0 evento de task ⇒ "sem medição aqui (3 tasks)", pct nulo, restantes 0; os totais não as contam', () => {
  const p = projetarProjeto([arvore([card('PBI-1', 'Revisão e teste'), card('PBI-3', 'Em execução')], [entrega('PBI-1', 3, []), entrega('PBI-3', 2, [])])], OPC);
  const a = linha(p, 'PBI-1');
  assert.equal(a.texto, 'sem medição aqui (3 tasks)');
  assert.equal(a.pct, null);
  assert.equal(a.pctComEstimadas, null);
  assert.equal(a.semPlano, false);
  assert.equal(a.tasks?.restantes, 0);
  assert.equal(a.tasks?.total, 3);
  assert.equal(a.tasks?.semMedicao, 3);
  assert.equal(linha(p, 'PBI-3').texto, 'sem medição aqui (2 tasks)', 'o status fora da 1ª coluna e do "feito" ("Em execução") também é adiante');
  // fora de tasks, restantes, % e foraDaConta dos totais; o total diz quantas
  assert.equal(p.totais.tasks, 0);
  assert.equal(p.totais.restantes, 0);
  assert.equal(p.totais.pct, null);
  assert.equal(p.totais.pctComEstimadas, null);
  assert.equal(p.totais.foraDaConta, 0);
  assert.equal(p.totais.semMedicao, 5);
});

test('sem-medicao-card-adiante: 1 task só diz "1 task" e a linha mista soma só a medida', () => {
  const m = diario('sM'); integrar(m, 'T1');
  const p = projetarProjeto([arvore([card('PBI-1', 'Revisão e teste'), card('PBI-2', 'Revisão e teste')], [entrega('PBI-1', 1, []), entrega('PBI-2', 3, m.evs)])], OPC);
  assert.equal(linha(p, 'PBI-1').texto, 'sem medição aqui (1 task)');
  assert.equal(p.totais.semMedicao, 1);
  assert.equal(p.totais.tasks, 3, 'só a entrega medida entra');
  assert.equal(p.totais.integradas, 1);
  assert.equal(p.totais.restantes, 2);
});

test('sem-medicao-nao-regride: card em "Preparado" (1ª coluna), pela config também, sem card, sem status ou fora do FL1 ⇒ "0 % (0 de N)", N em restantes, totais sem a chave', () => {
  const caso = (cards: ArvoreLida['cards'], extra: Record<string, unknown> = {}): EstadoProjeto => projetarProjeto([arvore(cards, [entrega('PBI-7', 4, [])])], { ...OPC, ...extra });
  const confere = (p: EstadoProjeto, rotulo: string): void => {
    assert.equal(linha(p, 'PBI-7').texto, '0 % (0 de 4)', rotulo);
    assert.equal(linha(p, 'PBI-7').pct, 0, rotulo);
    assert.equal(p.totais.restantes, 4, rotulo);
    assert.equal(p.totais.tasks, 4, rotulo);
    assert.equal('semMedicao' in p.totais, false, `${rotulo}: totais sem a chave`);
    assert.equal('semMedicao' in p.totais.previsao, false, `${rotulo}: previsão sem a chave`);
    assert.equal(linha(p, 'PBI-7').tasks !== null && 'semMedicao' in (linha(p, 'PBI-7').tasks as object), false, `${rotulo}: tasks sem a chave`);
  };
  confere(caso([card('PBI-7', 'Preparado')]), 'Preparado');
  confere(caso([card('PBI-7', 'preparado')]), 'chave em minúscula');
  confere(caso([card('PBI-7', 'Backlog')], { statusFl1: { preparado: 'Backlog', em_execucao: 'Fazendo', revisao: 'Review', concluido: 'Done' } }), '1ª coluna pela config');
  confere(caso([card('PBI-7', 'Preparado')], { statusFl1: { preparado: 'Backlog', em_execucao: 'Fazendo', revisao: 'Review', concluido: 'Done' } }), '"Preparado" fora do FL1 da config');
  confere(projetarProjeto([arvore([], [entrega('PBI-7', 4, [])])], OPC), 'sem card');
  confere(caso([card('PBI-7', null)]), 'card sem status');
  confere(caso([card('PBI-7', 'Em refinamento')]), 'status fora do FL1');
  assert.equal(ehPrimeiraColuna('Backlog', { preparado: 'Backlog', em_execucao: 'Fazendo' }), true);
});

test('sem-medicao-nao-regride: o card adiante pela config ("Fazendo") é sem medição; "Preparado" do padrão não', () => {
  const cfg = { preparado: 'Backlog', em_execucao: 'Fazendo', revisao: 'Review', concluido: 'Done' };
  const p = projetarProjeto([arvore([card('PBI-7', 'Fazendo')], [entrega('PBI-7', 4, [])])], { ...OPC, statusFl1: cfg });
  assert.equal(linha(p, 'PBI-7').texto, 'sem medição aqui (4 tasks)');
});

test('sem-medicao-nao-regride: entrega feita (card Concluído ou entrega.encerrada) segue "feito (N tasks estimadas)", nunca sem medição', () => {
  const enc = diario('sE'); enc.ev('entrega.encerrada', { entrega: 'PBI-8', pr: 1, via: 'gh', mergeado_em: '2026-12-10T10:00:00.000Z' });
  const p = projetarProjeto([arvore([card('PBI-7', 'Concluído'), card('PBI-8', 'Revisão e teste')], [entrega('PBI-7', 3, []), entrega('PBI-8', 2, enc.evs)])], OPC);
  assert.equal(linha(p, 'PBI-7').texto, 'feito (3 tasks estimadas)');
  assert.equal(linha(p, 'PBI-8').texto, 'feito (2 tasks estimadas)');
  assert.equal('semMedicao' in p.totais, false);
});

test('sem-medicao-nao-regride: só o plano.json vale; plano .md de card adiante segue "0 %" com o aviso de antes', () => {
  const md = { arquivo: 'PBI-6.md', texto: '---\nid: PBI-6\nstatus: Revisão e teste\natualizadoEm: 2026-12-20\n---\n# PBI-6 titulo\nPlano: `docs/plans/p.md`\n', planoMd: '### Task 1: a\n### Task 2: b\n' };
  const p = projetarProjeto([arvore([md], [])], OPC);
  assert.equal(linha(p, 'PBI-6').texto, '0 % (0 de 2)');
  assert.equal('semMedicao' in p.totais, false);
});

test('sem-medicao-so-sem-evento: card em revisão com 1 de 3 integradas ⇒ "33 % (1 de 3)" e 2 restantes', () => {
  const d = diario('sZ'); integrar(d, 'T1');
  const p = projetarProjeto([arvore([card('PBI-8', 'Revisão e teste')], [entrega('PBI-8', 3, d.evs)])], OPC);
  assert.equal(linha(p, 'PBI-8').texto, '33 % (1 de 3)');
  assert.equal(p.totais.restantes, 2);
  assert.equal('semMedicao' in p.totais, false);
});

test('sem-medicao-so-sem-evento: UM evento de cada tipo de task (ou 1 task.herdada) e nada mais ⇒ medido, como hoje', () => {
  const dados: Record<string, Record<string, unknown>> = {
    'task.iniciada': { task: 'T1', papel: 'implementador' },
    'task.concluida': { task: 'T1' },
    'review.veredito': { task: 'T1', veredito: 'APROVADO', rodada: 1, major: 0, blocker: 0 },
    'task.integrada': { task: 'T1' },
    'task.reaberta': { task: 'T1', origem: 'dono' },
    'task.fora': { task: 'T1', como: 'adiada' },
    'task.bloqueada': { task: 'T1' },
  };
  assert.deepEqual(Object.keys(dados).sort(), [...TIPOS_DE_TASK].sort(), 'a lista de tipos de task do núcleo é a que o teste cobre');
  for (const tipo of [...TIPOS_DE_TASK, 'task.herdada']) {
    const d = diario('s1'); d.ev(tipo, tipo === 'task.herdada' ? { task: 'T9', motivo: 'antes do gabarito' } : dados[tipo]);
    const p = projetarProjeto([arvore([card('PBI-8', 'Revisão e teste')], [entrega('PBI-8', 3, d.evs)])], OPC);
    assert.doesNotMatch(linha(p, 'PBI-8').texto, /sem medição/, `${tipo}: ${linha(p, 'PBI-8').texto}`);
    assert.equal('semMedicao' in p.totais, false, tipo);
  }
  // evento que não é de task (a entrega foi aberta) não é medição
  const so = diario('s2'); so.ev('ci.resultado', { verde: true });
  assert.equal(linha(projetarProjeto([arvore([card('PBI-8', 'Revisão e teste')], [entrega('PBI-8', 3, so.evs)])], OPC), 'PBI-8').texto, 'sem medição aqui (3 tasks)');
});

test('sem-medicao-so-sem-evento: o diário é a UNIÃO das worktrees: o evento numa worktree só mede a entrega', () => {
  const d = diario('sU'); d.ev('task.iniciada', { task: 'T1', papel: 'implementador' });
  const outra = arvore([], [entrega('PBI-8', 3, d.evs)], { caminho: '/repo/wt', branch: 'x' });
  const p = projetarProjeto([arvore([card('PBI-8', 'Revisão e teste')], [entrega('PBI-8', 3, [])]), outra], OPC);
  assert.equal(linha(p, 'PBI-8').texto, '0 % (0 de 3)');
  const sem = projetarProjeto([arvore([card('PBI-8', 'Revisão e teste')], [entrega('PBI-8', 3, [])]), arvore([], [entrega('PBI-8', 3, [])], { caminho: '/repo/wt', branch: 'x' })], OPC);
  assert.equal(linha(sem, 'PBI-8').texto, 'sem medição aqui (3 tasks)');
});

test('sem-medicao-diario-ilegivel: diário ilegível com card adiante ⇒ sem medição, com o aviso de diário ilegível; nunca 0 %', () => {
  const p = projetarProjeto([arvore([card('PBI-1', 'Revisão e teste')], [entrega('PBI-1', 3, null)])], OPC);
  assert.equal(linha(p, 'PBI-1').texto, 'sem medição aqui (3 tasks)');
  assert.equal(p.totais.semMedicao, 3);
  assert.ok(p.avisos.some((a) => /^PBI-1: diário ilegível em \/repo/.test(a)), p.avisos.join(' | '));
  // na 1ª coluna, o ilegível segue como 0 % (e com o aviso), nunca sem medição
  const q = projetarProjeto([arvore([card('PBI-1', 'Preparado')], [entrega('PBI-1', 3, null)])], OPC);
  assert.equal(linha(q, 'PBI-1').texto, '0 % (0 de 3)');
  assert.ok(q.avisos.some((a) => /diário ilegível/.test(a)));
  // ilegível numa árvore e legível, com evento, na outra: o que existe mede
  const d = diario('sI'); integrar(d, 'T1');
  const r = projetarProjeto([arvore([card('PBI-1', 'Revisão e teste')], [entrega('PBI-1', 3, null)]), arvore([], [entrega('PBI-1', 3, d.evs)], { caminho: '/repo/wt', branch: 'x' })], OPC);
  assert.equal(linha(r, 'PBI-1').texto, '33 % (1 de 3)');
});

test('sem-medicao-plano-sem-task: plano válido sem nenhuma task e card adiante segue "? sem task no plano", nunca "sem medição aqui (0 tasks)"', () => {
  const p = projetarProjeto([arvore([card('PBI-1', 'Revisão e teste')], [entrega('PBI-1', 0, [])])], OPC);
  assert.equal(linha(p, 'PBI-1').texto, '? sem task no plano');
  assert.equal('semMedicao' in p.totais, false);
});

test('sem-medicao-so-sem-evento: a linha do card que só existe em outra worktree leva a marca da branch depois do texto, e o total a conta', () => {
  const outra = arvore([card('PBI-1', 'Revisão e teste')], [entrega('PBI-1', 3, [])], { caminho: '/repo/wt', branch: 'feat-x' });
  const p = projetarProjeto([arvore([], []), outra], OPC);
  assert.equal(linha(p, 'PBI-1').texto, 'sem medição aqui (3 tasks) (só em feat-x)');
  assert.equal(p.totais.semMedicao, 3);
});

// ── #164 aceite 5: a previsão ────────────────────────────────────────────────────────────────────────────────────

test('previsao-sem-as-nao-medidas: a cena das 5 entregas da #164 ⇒ restantes 0, previsão medida sem tempo restante e previsao.semMedicao 3', () => {
  const p = projetarProjeto([cena()], OPC);
  assert.equal(p.totais.restantes, 0);
  assert.equal(p.totais.semMedicao, 3);
  assert.equal(p.totais.previsao.semMedicao, 3);
  assert.ok(p.totais.previsao.medida !== null, 'com 7 tasks medidas há previsão medida');
  assert.equal(p.totais.previsao.medida.restanteS, 0);
});

test('previsao-sem-as-nao-medidas: com 2 tasks de fato restantes, só elas entram no tempo', () => {
  const a = cena();
  const p0 = projetarProjeto([a], OPC);
  const com = { ...a, cards: [...a.cards, card('PBI-6', 'Preparado')], entregas: [...a.entregas, entrega('PBI-6', 2, [])] };
  const p = projetarProjeto([com], OPC);
  assert.equal(p.totais.restantes, 2);
  assert.equal(p.totais.previsao.semMedicao, 3, 'as 3 não medidas seguem de fora');
  assert.ok(p.totais.previsao.ritmoS !== null && p.totais.previsao.ritmoS > 0);
  assert.equal(p.totais.previsao.medida?.restanteS, 2 * (p0.totais.previsao.ritmoS as number));
});

test('previsao-sem-as-nao-medidas: sem ritmo medido a previsão também diz quantas ficaram de fora; sem não medida, a forma é a de antes', () => {
  const p = projetarProjeto([arvore([card('PBI-1', 'Revisão e teste')], [entrega('PBI-1', 3, [])])], OPC);
  assert.equal(p.totais.previsao.medida, null);
  assert.equal(p.totais.previsao.semMedicao, 3);
  const q = projetarProjeto([arvore([card('PBI-1', 'Preparado')], [entrega('PBI-1', 3, [])])], OPC);
  assert.equal('semMedicao' in q.totais.previsao, false);
});

// ── #164 aceite 2: título longo ──────────────────────────────────────────────────────────────────────────────────

test('titulo-longo-le: plano com 1 título de 41 colunas e as 2 tasks integradas ⇒ "100 % (2 de 2)", semPlano falso, foraDaConta sem ele, 1 aviso com a task e "41 colunas"', () => {
  const p = projetarProjeto([cena()], OPC);
  const b = linha(p, 'PBI-2');
  assert.equal(b.texto, '100 % (2 de 2)');
  assert.equal(b.pct, 100);
  assert.equal(b.semPlano, false);
  assert.equal(b.plano, 'json');
  assert.equal(b.motivo, null);
  assert.equal(p.totais.foraDaConta, 1, 'só o PBI-5 (sem plano de verdade) fica fora da conta; o plano de título longo não entra na estimativa de "sem plano"');
  const av = p.avisos.filter((x) => /^PBI-2/.test(x));
  assert.equal(av.length, 1, av.join(' | '));
  assert.match(av[0], /T1/);
  assert.match(av[0], /41 colunas/);
  assert.match(av[0], /titulo/);
  assert.equal(p.avisos.some((x) => /plano ilegível/.test(x)), false, 'não é mais plano ilegível');
});

test('titulo-longo-le: a estimativa de "sem plano" só soma o PBI sem plano de verdade, e cada título longo avisa uma vez', () => {
  const doze = (i: number): string => (i <= 2 ? 'y'.repeat(41 + i) : 'curto');
  const d = diario('sL'); integrar(d, 'T1');
  const p = projetarProjeto([arvore([card('PBI-2', 'Em execução'), card('PBI-5', 'Em execução')], [entrega('PBI-2', 3, d.evs, doze)])], OPC);
  assert.equal(p.avisos.filter((x) => /^PBI-2/.test(x)).length, 2, '2 títulos longos, 2 avisos');
  assert.match(p.avisos.filter((x) => /^PBI-2/.test(x)).join(' | '), /43 colunas/);
  assert.equal(p.totais.foraDaConta, 1, 'o PBI-5, só card, é o único sem plano');
});

test('titulo-longo-so-na-leitura: validarPlano sem opções, com leitura falso ou ausente recusa o mesmo plano com a mensagem de hoje', () => {
  const bruto = { entrega: 'PBI-2', tasks: tasksDe('PBI-2', 2, (i) => (i === 1 ? 'x'.repeat(41) : 'ok')) };
  const hoje = { ok: false, erro: 'task T1: `titulo` com 41 colunas, máximo 40' };
  assert.deepEqual(validarPlano(bruto), hoje);
  assert.deepEqual(validarPlano(bruto, {}), hoje);
  assert.deepEqual(validarPlano(bruto, { leitura: false }), hoje);
  assert.deepEqual(validarPlano(bruto, { leitura: 'sim' as unknown as boolean }), hoje, 'só o booleano true liga');
  const lido = validarPlano(bruto, { leitura: true });
  assert.equal(lido.ok, true);
  assert.deepEqual(lido.ok && lido.avisos, ['task T1: `titulo` com 41 colunas, máximo 40']);
  assert.equal(lido.ok && lido.plano.tasks[0].titulo, 'x'.repeat(41), 'o plano lido guarda o título como veio');
  // 40 colunas passa sem aviso, na leitura e na gravação
  const limite = { entrega: 'PBI-2', tasks: tasksDe('PBI-2', 1, () => 'x'.repeat(40)) };
  assert.equal(validarPlano(limite).ok, true);
  const noLimite = validarPlano(limite, { leitura: true });
  assert.deepEqual(noLimite.ok && noLimite.avisos, []);
  // a forma de antes não ganha o campo na gravação
  const estrito = validarPlano(limite);
  assert.equal('avisos' in estrito, false);
});

test('titulo-longo-so-na-leitura: com leitura, outro defeito segue recusado (tasks não lista, ciclo, caminho inválido, título vazio, com controle, repetido, dependência)', () => {
  const longo = 'x'.repeat(41);
  const t = (extra: Record<string, unknown>, id = 'T1'): Record<string, unknown> => ({ id, titulo: 'ok', deps: [], arquivos: [`a-${id}.ts`], ...extra });
  const casos: Array<[string, unknown, RegExp]> = [
    ['não é objeto', 'texto', /não é um objeto/],
    ['sem entrega', { tasks: [] }, /sem `entrega`/],
    ['tasks não é lista', { entrega: 'X-1', tasks: 'x' }, /não é uma lista/],
    ['ciclo', { entrega: 'X-1', tasks: [t({ deps: ['T2'], titulo: longo }, 'T1'), t({ deps: ['T1'] }, 'T2')] }, /ciclo/],
    ['caminho inválido', { entrega: 'X-1', tasks: [t({ titulo: longo, arquivos: ['/abs.ts'] })] }, /caminho inválido/],
    ['título vazio', { entrega: 'X-1', tasks: [t({ titulo: '  ' })] }, /não vazio/],
    ['título com controle e longo', { entrega: 'X-1', tasks: [t({ titulo: `${longo}\n` })] }, /caractere de controle/],
    ['id repetido', { entrega: 'X-1', tasks: [t({ titulo: longo }), t({}, 'T1')] }, /id repetido/],
    ['dependência inexistente', { entrega: 'X-1', tasks: [t({ titulo: longo, deps: ['T9'] })] }, /dependência inexistente/],
    ['mesmo arquivo sem dependência', { entrega: 'X-1', tasks: [t({ titulo: longo, arquivos: ['a.ts'] }), t({ arquivos: ['a.ts'] }, 'T2')] }, /sem dependência entre si/],
    ['reqs torto', { entrega: 'X-1', tasks: [t({ titulo: longo, reqs: ['x'] })] }, /reqs/],
  ];
  for (const [nome, bruto, re] of casos) {
    const r = validarPlano(bruto, { leitura: true });
    assert.equal(r.ok, false, nome);
    assert.match(r.ok ? '' : r.erro, re, nome);
  }
  // o ciclo sozinho, sem título longo, também (a recusa não depende do aviso)
  assert.equal(validarPlano({ entrega: 'X-1', tasks: [t({ deps: ['T2'] }, 'T1'), t({ deps: ['T1'] }, 'T2')] }, { leitura: true }).ok, false);
});

test('titulo-longo-so-na-leitura: o PBI com título longo e OUTRO defeito do plano segue "plano ilegível", sem aviso de título', () => {
  const bruto = { entrega: 'PBI-2', tasks: [{ id: 'T1', titulo: 'x'.repeat(41), deps: ['T9'], arquivos: ['a.ts'] }] };
  const p = projetarProjeto([arvore([card('PBI-2', 'Em execução')], [{ id: 'PBI-2', plano: { ok: true, bruto }, eventos: [] }])], OPC);
  assert.equal(linha(p, 'PBI-2').texto, '? plano ilegível');
  assert.equal(linha(p, 'PBI-2').semPlano, true);
  assert.equal(p.avisos.filter((x) => /^PBI-2/.test(x)).length, 1);
});

// ── #168: a integrada antiga ─────────────────────────────────────────────────────────────────────────────────────

test('integrada-antiga-conta: sequência que acaba em task.integrada e que estadoDe recusa (no_teto, correção repetida, reentrega no teto) ⇒ integrada, fora de restantes, com aviso que traz a causa e o comando do dono', () => {
  const formas: Array<[string, (d: D, t: string) => void, string]> = [
    ['no_teto', integrarNoTeto, 'task.integrada em no_teto'],
    ['correção repetida', integrarComCorrecaoRepetida, 'iniciada.correcao em corrigindo'],
    ['reentrega no teto', integrarComReentregaNoTeto, 'concluida.reentrega em no_teto'],
  ];
  for (const [nome, forma, causa] of formas) {
    const d = diario('sX'); integrar(d, 'T1'); forma(d, 'T2');
    assert.deepEqual(estadoDe(d.evs.filter((e) => (e.dados as { task: string }).task === 'T2')), { invalido: causa }, `${nome}: a gravação segue vendo a sequência como inválida`);
    const p = projetarProjeto([arvore([card('PBI-9', 'Em execução')], [entrega('PBI-9', 3, d.evs)])], OPC);
    const l = linha(p, 'PBI-9');
    assert.deepEqual(l.tasks, { total: 3, integradas: 2, estimadas: 0, restantes: 1, fora: 0 }, `${nome}: ${l.texto}`);
    assert.equal(l.texto, '67 % (2 de 3)', nome);
    assert.equal(p.totais.integradas, 2, nome);
    assert.equal(p.totais.restantes, 1, nome);
    const av = p.avisos.filter((x) => /^PBI-9 T2/.test(x));
    assert.equal(av.length, 1, `${nome}: ${p.avisos.join(' | ')}`);
    assert.ok(av[0].includes(causa), `${nome}: o aviso traz a causa: ${av[0]}`);
    assert.ok(av[0].includes('/gabarito-mestre:encerrar PBI-9'), `${nome}: o aviso traz o comando do dono: ${av[0]}`);
    assert.equal(p.avisos.some((x) => /estado inválido/.test(x) && /PBI-9 T2/.test(x) && !/integrada/.test(x)), false, nome);
  }
});

test('integrada-antiga-conta: o evento final numa worktree só (diário unido) conta; a ordem é a do tempo, nunca a da lista', () => {
  const d = diario('sO'); ateOTeto(d, 'T1');
  const final = d.ev('task.integrada', { task: 'T1' });
  const resto = d.evs.filter((e) => e !== final);
  const ent = (evs: Evento[]): ArvoreLida['entregas'][number] => entrega('PBI-9', 1, evs);
  // o evento final só na outra worktree
  const unido = projetarProjeto([arvore([card('PBI-9', 'Em execução')], [ent(resto)]), arvore([], [ent([final])], { caminho: '/repo/wt', branch: 'x' })], OPC);
  assert.equal(linha(unido, 'PBI-9').tasks?.restantes, 0);
  assert.equal(linha(unido, 'PBI-9').tasks?.integradas, 1);
  // a lista em ordem inversa (o integrada primeiro): o último é o do relógio
  const invertida = projetarProjeto([arvore([card('PBI-9', 'Em execução')], [ent([...d.evs].reverse())])], OPC);
  assert.equal(linha(invertida, 'PBI-9').tasks?.integradas, 1, 'integrada é o último por tempo, mesmo vindo primeiro na lista');
  // o contrário: a integrada é a ÚLTIMA da lista mas não do tempo (veio uma correção depois) ⇒ fica restante
  const ev2 = diario('sP');
  ateOTeto(ev2, 'T1');
  const meio = ev2.ev('task.integrada', { task: 'T1' });
  const depois = ev2.ev('task.iniciada', { task: 'T1', papel: 'correcao' });
  const lista = [...ev2.evs.filter((e) => e !== meio && e !== depois), depois, meio]; // a integrada é a última da lista
  const fica = projetarProjeto([arvore([card('PBI-9', 'Em execução')], [ent(lista)])], OPC);
  assert.equal(linha(fica, 'PBI-9').tasks?.integradas, 0, 'a integrada não é o último por tempo');
  assert.equal(linha(fica, 'PBI-9').tasks?.restantes, 1);
});

test('integrada-antiga-conta: task.integrada que não é a última por tempo não conta, e a integrada só vale para a SUA task', () => {
  const d = diario('sQ'); integrar(d, 'T1'); ateOTeto(d, 'T2');
  d.ev('task.integrada', { task: 'T2' }); // inválida e final: T2 conta
  d.ev('task.concluida', { task: 'T3' }); // T3: sequência inválida (concluida em pendente), sem integrada: não conta
  const p = projetarProjeto([arvore([card('PBI-9', 'Em execução')], [entrega('PBI-9', 3, d.evs)])], OPC);
  assert.deepEqual(linha(p, 'PBI-9').tasks, { total: 3, integradas: 2, estimadas: 0, restantes: 1, fora: 0 });
});

test('invalida-sem-integrada-fica: sequência inválida cujo último evento não é task.integrada ⇒ restante e aviso "estado inválido", como hoje', () => {
  const d = diario('sR'); integrar(d, 'T1');
  ateOTeto(d, 'T2'); d.ev('task.integrada', { task: 'T2' }); d.ev('task.concluida', { task: 'T2', motivo: 'gate' }); // acaba em reentrega: o último não é integrada
  d.ev('task.concluida', { task: 'T3' }); // concluida em pendente
  const p = projetarProjeto([arvore([card('PBI-9', 'Em execução')], [entrega('PBI-9', 3, d.evs)])], OPC);
  assert.deepEqual(linha(p, 'PBI-9').tasks, { total: 3, integradas: 1, estimadas: 0, restantes: 2, fora: 0 });
  assert.ok(p.avisos.includes('PBI-9 T3: estado inválido no diário (task.concluida em pendente)'), p.avisos.join(' | '));
  assert.ok(p.avisos.some((x) => /^PBI-9 T2: estado inválido no diário \(task\.integrada em no_teto\)$/.test(x)), p.avisos.join(' | '));
  assert.equal(p.avisos.some((x) => /encerrar/.test(x)), false, 'sem comando do dono onde nada foi acertado');
});

test('integrada-antiga-conta: no plano .md a integrada antiga conta 1 vez, mesmo com task.herdada da mesma task', () => {
  const md = { arquivo: 'PBI-6.md', texto: '---\nid: PBI-6\nstatus: Em execução\natualizadoEm: 2026-12-20\n---\n# PBI-6 titulo\nPlano: `docs/plans/p.md`\n', planoMd: '### Task 1: a\n### Task 2: b\n' };
  const d = diario('sMd'); ateOTeto(d, '1'); d.ev('task.integrada', { task: '1' }); d.ev('task.herdada', { task: '1', motivo: 'antes' });
  const p = projetarProjeto([arvore([md], [{ id: 'PBI-6', plano: null, eventos: d.evs }])], OPC);
  assert.deepEqual(linha(p, 'PBI-6').tasks, { total: 2, integradas: 1, estimadas: 0, restantes: 1, fora: 0 });
});

// ── #190: o aviso do acerto some ao encerrar ────────────────────────────────────────────────────────────────────

const avisosDoAcerto = (p: EstadoProjeto): string[] => p.avisos.filter((x) => /^PBI-9 T2/.test(x) && /encerrar/.test(x));
function diarioDoAcerto(sessao: string, depois: Array<[string, Record<string, unknown>]> = []): Evento[] {
  const d = diario(sessao); integrar(d, 'T1'); integrarNoTeto(d, 'T2');
  for (const [tipo, dados] of depois) d.ev(tipo, dados);
  return d.evs;
}

test('projeto-aviso-do-acerto-some-ao-encerrar: no_teto e task.integrada ⇒ 1 aviso com o comando; com entrega.encerrada ⇒ 0 desses, e a contagem é a mesma', () => {
  const sem = projetarProjeto([arvore([card('PBI-9', 'Em execução')], [entrega('PBI-9', 2, diarioDoAcerto('sE1'))])], OPC);
  const com = projetarProjeto([arvore([card('PBI-9', 'Em execução')], [entrega('PBI-9', 2, diarioDoAcerto('sE2', [['entrega.encerrada', { pr: 1 }]]))])], OPC);
  assert.equal(avisosDoAcerto(sem).length, 1, sem.avisos.join(' | '));
  assert.ok(avisosDoAcerto(sem)[0].includes('/gabarito-mestre:encerrar PBI-9'));
  assert.equal(avisosDoAcerto(com).length, 0, com.avisos.join(' | '));
  assert.equal(com.avisos.some((x) => /^PBI-9 T2/.test(x)), false, 'nenhum aviso da T2 sobra');
  assert.deepEqual(linha(com, 'PBI-9').tasks, linha(sem, 'PBI-9').tasks, 'a contagem não muda');
  assert.equal(linha(com, 'PBI-9').tasks?.integradas, 2);
  assert.equal(com.totais.integradas, sem.totais.integradas);
});

test('projeto-aviso-do-acerto-volta-ao-reabrir: encerrada e depois reaberta ⇒ o aviso volta; card concluído sem entrega.encerrada ⇒ o aviso continua', () => {
  const reaberta = projetarProjeto([arvore([card('PBI-9', 'Em execução')], [entrega('PBI-9', 2, diarioDoAcerto('sR1', [['entrega.encerrada', { pr: 1 }], ['entrega.reaberta', { motivo: 'x' }]]))])], OPC);
  assert.equal(avisosDoAcerto(reaberta).length, 1, reaberta.avisos.join(' | '));
  const concluido = projetarProjeto([arvore([card('PBI-9', 'Concluído')], [entrega('PBI-9', 2, diarioDoAcerto('sR2'))])], OPC);
  assert.equal(avisosDoAcerto(concluido).length, 1, concluido.avisos.join(' | '));
});

test('projeto-invalido-sem-integrada-segue-avisado: sequência inválida que não acaba em task.integrada, com a entrega encerrada ⇒ o aviso de estado inválido continua', () => {
  const d = diario('sI'); integrar(d, 'T1');
  ateOTeto(d, 'T2'); d.ev('task.integrada', { task: 'T2' }); d.ev('task.concluida', { task: 'T2', motivo: 'gate' });
  d.ev('entrega.encerrada', { pr: 1 });
  const p = projetarProjeto([arvore([card('PBI-9', 'Em execução')], [entrega('PBI-9', 3, d.evs)])], OPC);
  assert.ok(p.avisos.some((x) => /^PBI-9 T2: estado inválido no diário/.test(x)), p.avisos.join(' | '));
});

test('leitura-so-no-projeto: nenhum outro chamador de validarPlano (src, scripts, gabarito.mjs do mod) passa a opção leitura', () => {
  const aqui = dirname(fileURLToPath(import.meta.url));
  const raizes = [join(aqui, '..', 'src'), join(aqui, '..', 'scripts'), join(aqui, '..', '..', 'mod')];
  const achados: string[] = [];
  const varrer = (dir: string): void => {
    for (const nome of readdirSync(dir, { withFileTypes: true })) {
      const caminho = join(dir, nome.name);
      if (nome.isDirectory()) { if (nome.name !== 'node_modules' && nome.name !== 'test') varrer(caminho); continue; }
      if (!/\.(ts|mjs|js)$/.test(nome.name)) continue;
      if (/validarPlano\([^)]*leitura\s*:\s*true/.test(readFileSync(caminho, 'utf8'))) achados.push(caminho.split('/').slice(-2).join('/'));
    }
  };
  for (const r of raizes) if (existsSync(r)) varrer(r);
  assert.deepEqual(achados, ['src/projeto.ts'], `quem passa leitura: ${achados.join(', ')}`);
});

test('invalida-sem-integrada-fica: uma task com evento que não é de task.integrada no fim (papel inválido) segue restante, com aviso de hoje', () => {
  const d = diario('sS'); d.ev('task.iniciada', { task: 'T1', papel: 'implementador' }); d.ev('task.iniciada', { task: 'T1', papel: 'marciano' });
  const p = projetarProjeto([arvore([card('PBI-9', 'Em execução')], [entrega('PBI-9', 1, d.evs)])], OPC);
  assert.equal(linha(p, 'PBI-9').tasks?.integradas, 0);
  assert.ok(p.avisos.includes('PBI-9 T1: estado inválido no diário (papel inválido)'), p.avisos.join(' | '));
});

test('gravacao-segue-recusando: estadoDe com task.integrada em no_teto devolve inválido; a tabela TRANSICOES é a da base', () => {
  const d = diario('sG'); integrarNoTeto(d, 'T1');
  assert.deepEqual(estadoDe(d.evs), { invalido: 'task.integrada em no_teto' });
  assert.equal(TRANSICOES.no_teto['task.integrada'], undefined, 'no_teto não tem saída por integrada');
  // `loop.ts` não é tocado pela T16: a tabela inteira, por sha256, igual à da base (d5035645)
  const sha = createHash('sha256').update(JSON.stringify(TRANSICOES)).digest('hex');
  assert.equal(sha, SHA_TRANSICOES_DA_BASE, 'TRANSICOES mudou: a leitura do painel não mexe na gravação');
});
const SHA_TRANSICOES_DA_BASE = '9afda53414670321fdd72951fbd4c75be87c3de8623a84da6ab31d3aa7191f5a';

// ── a cena inteira da #164 ───────────────────────────────────────────────────────────────────────────────────────

test('cena-da-164: as 5 entregas dão 7 de 7 medidas (100 %), 3 sem medição, e a linha de cada uma diz a verdade', () => {
  const p = projetarProjeto([cena()], OPC);
  assert.equal(linha(p, 'PBI-1').texto, 'sem medição aqui (3 tasks)');
  assert.equal(linha(p, 'PBI-2').texto, '100 % (2 de 2)');
  assert.equal(linha(p, 'PBI-3').texto, '100 % (3 de 3)');
  assert.equal(linha(p, 'PBI-4').texto, '100 % (2 de 2)');
  assert.equal(linha(p, 'PBI-5').texto, 'sem plano');
  assert.equal(p.totais.tasks, 7);
  assert.equal(p.totais.integradas, 7);
  assert.equal(p.totais.restantes, 0);
  assert.equal(p.totais.pct, 100);
  assert.equal(p.totais.semMedicao, 3);
});
