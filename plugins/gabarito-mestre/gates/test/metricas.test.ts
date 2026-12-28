/**
 * Testes de `src/metricas.ts` (GM-28 T10, REQ-MET-1, #134 item 1): o núcleo puro das métricas do diário.
 * Cenas do plano (seção "Cenas da T10"): 1 teste por linha, com o nome do aceite:
 *   1 metricas-teto-3h · 2 metricas-espera-por-motivo · 3 metricas-sem-repetir · 4 metricas-agente-acima-de-3h · 5 metricas-rodadas
 *   6 metricas-aprovada-a-integrada · 7 metricas-nao-sei · 8 metricas-zeros · 9 metricas-categorias
 * Mais um teste por cláusula da regra (prioridade das causas, cada fechamento de item do dono, a janela, o pouso, a emenda, o teto fechado por quem, o texto).
 * MUTAÇÕES PRESCRITAS: `test/mutacoes/gm28-t10.json` (T10a a T10e do plano e uma por cláusula), sobre `src/metricas.ts`, com `--test-name-pattern`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CATEGORIAS_DE_ACHADO, MOTIVOS_ESPERA } from '../src/formas.ts';
import { duvidasDoDono } from '../src/fila.ts';
import { LIMITE_COM_AGENTE_S, metricasDaEntrega, semRepetir, textoDasMetricas } from '../src/metricas.ts';

const BASE = Date.parse('2026-12-01T10:00:00.000Z');
/** O instante `min` minutos depois da base (fração vale: 1/60 é 1 s). */
const iso = (min: number): string => new Date(BASE + Math.round(min * 60_000)).toISOString();
const H = 3600;
const MIN = 60;

type Dados = Record<string, unknown>;
type Ev = { seq: number; ts: string; autor: string; sessao: string; agente: string; tipo: string; dados: Dados; hash_anterior: string | null };

/** Um diário de teste: `add(min, tipo, dados, sessao)` põe o evento com o `seq` seguinte da sessão. O autor é um e-mail e a sessão é um nome que o teste procura na saída. */
function diario() {
  const seqs = new Map<string, number>();
  const evs: Ev[] = [];
  const add = (min: number, tipo: string, dados: Dados = {}, sessao = 'sessao-secreta-42'): Ev => {
    const seq = (seqs.get(sessao) ?? 0) + 1;
    seqs.set(sessao, seq);
    const ev: Ev = { seq, ts: iso(min), autor: 'pessoa@exemplo.com', sessao, agente: 'orquestrador', tipo, dados, hash_anterior: null };
    evs.push(ev);
    return ev;
  };
  return { evs, add };
}
type D = ReturnType<typeof diario>;

const impl = (d: D, ini: number, task: string, dur: number) => { d.add(ini, 'task.iniciada', { task, papel: 'implementador' }); d.add(ini + dur, 'task.concluida', { task }); };
const rev = (d: D, ini: number, task: string, dur: number, veredito: string, rodada: number, blocker = 0, major = 0) => {
  d.add(ini, 'task.iniciada', { task, papel: 'revisor' });
  d.add(ini + dur, 'review.veredito', { task, veredito, rodada, blocker, major });
};
const corr = (d: D, ini: number, task: string, dur: number) => { d.add(ini, 'task.iniciada', { task, papel: 'correcao' }); d.add(ini + dur, 'task.concluida', { task }); };
/** A task chega ao teto: implementa (0 a 10), 1ª rodada reprovada (10 a 20), corrige (20 a 30), 2ª rodada reprovada com achado (30 a 40). */
const ateOTeto = (d: D, task: string, ini = 0) => {
  impl(d, ini, task, 10);
  rev(d, ini + 10, task, 10, 'REPROVADO', 1, 1, 0);
  corr(d, ini + 20, task, 10);
  rev(d, ini + 30, task, 10, 'REPROVADO', 2, 1, 0);
};

const CATEGORIAS = [...CATEGORIAS_DE_ACHADO];
const CAUSAS = ['dono', 'teto', 'emenda', ...MOTIVOS_ESPERA.map((m) => `espera:${m}`), 'pouso', 'sem_causa'];
const semCausas = (): Record<string, number> => Object.fromEntries(CAUSAS.map((c) => [c, 0]));
const comCausas = (o: Record<string, number>): Record<string, number> => ({ ...semCausas(), ...o });
const zeros = (entrega: string) => ({
  entrega, sei: true, motivo: null, com_agente_s: 0, fora_do_limite: { intervalos: 0, s: 0 }, parado_s: 0, parado_por_causa: semCausas(), esperou_o_dono_s: 0,
  rodadas: { tasks_aprovadas: 0, rodadas_ate_aprovar: 0, reprovadas_na_1a: 0 }, aprovada_a_integrada: { tasks: 0, s: 0 },
  reprovacoes: { total: 0, sem_categoria: 0, por_categoria: Object.fromEntries(CATEGORIAS.map((c) => [c, 0])) },
});
const medir = (d: D, entrega = 'GM-1') => metricasDaEntrega(entrega, d.evs) as ReturnType<typeof zeros>;
/** Toda folha que não é `null`, fora `entrega`, `sei` e `motivo`: o "não sei" não tem nenhuma. */
function folhas(o: unknown, caminho = ''): string[] {
  if (o === null) return [];
  if (typeof o !== 'object') return [`${caminho}=${String(o)}`];
  return Object.entries(o as Record<string, unknown>).flatMap(([k, v]) => (caminho === '' && ['entrega', 'sei', 'motivo'].includes(k) ? [] : folhas(v, caminho === '' ? k : `${caminho}.${k}`)));
}

// ── cena 1: o teto não é o dono ──────────────────────────────────────────────────────────────────────────────────────────

test('metricas-teto-3h: task 3 h no teto até o liberar do dono ⇒ causa "teto" = 3 h, causa "dono" = 0, e "esperou o dono" = 3 h (colunas diferentes, não se somam)', () => {
  const d = diario();
  ateOTeto(d, 'T1');
  d.add(220, 'task.reaberta', { task: 'T1', origem: 'dono' });
  const m = medir(d);
  assert.equal(m.sei, true);
  assert.equal(m.com_agente_s, 40 * MIN);
  assert.equal(m.parado_s, 3 * H);
  assert.deepEqual(m.parado_por_causa, comCausas({ teto: 3 * H }));
  assert.equal(m.parado_por_causa.dono, 0);
  assert.equal(m.esperou_o_dono_s, 3 * H);
  // as causas somam o parado; "esperou o dono" é outra coluna e não entra na soma
  assert.equal(Object.values(m.parado_por_causa).reduce((a, b) => a + b, 0), m.parado_s);
});

test('metricas-teto-fechado-por: só a liberação do dono (task.reaberta ou task.fora de origem dono) conta como "esperou o dono"; a da Sombra e o teto ainda aberto são teto sem o dono', () => {
  const sombra = diario();
  ateOTeto(sombra, 'T1');
  sombra.add(220, 'task.reaberta', { task: 'T1', origem: 'sombra', hash: 'a'.repeat(64) });
  const s = medir(sombra);
  assert.deepEqual([s.parado_por_causa.teto, s.esperou_o_dono_s], [3 * H, 0], 'a Sombra liberou');
  const aberto = diario();
  ateOTeto(aberto, 'T1');
  aberto.add(220, 'sessao.retomada', {});
  const a = medir(aberto);
  assert.deepEqual([a.parado_por_causa.teto, a.esperou_o_dono_s], [3 * H, 0], 'teto aberto até o fim da janela');
  const fora = diario();
  ateOTeto(fora, 'T1');
  fora.add(220, 'task.fora', { task: 'T1', como: 'cortada', motivo: 'sai do escopo', origem: 'dono' });
  const f = medir(fora);
  assert.deepEqual([f.parado_por_causa.teto, f.esperou_o_dono_s], [3 * H, 3 * H], 'o dono cortou a task do teto');
  const foraSombra = diario();
  ateOTeto(foraSombra, 'T1');
  foraSombra.add(220, 'task.fora', { task: 'T1', como: 'cortada', motivo: 'sai do escopo', origem: 'sombra', fonte: 'decisao' });
  const fs = medir(foraSombra);
  assert.deepEqual([fs.parado_por_causa.teto, fs.esperou_o_dono_s], [3 * H, 0], 'a Sombra cortou a task do teto');
  // o veredito avulso dentro do teto não fecha o intervalo: continua teto
  const dentro = diario();
  ateOTeto(dentro, 'T1');
  dentro.add(100, 'task.iniciada', { task: 'T1', papel: 'revisor' });
  dentro.add(110, 'review.veredito', { task: 'T1', veredito: 'REPROVADO', rodada: 3, blocker: 1, major: 0 });
  dentro.add(220, 'task.reaberta', { task: 'T1', origem: 'dono' });
  const e = medir(dentro);
  assert.equal(e.parado_por_causa.teto, 3 * H - 10 * MIN, 'o agente de 10 min dentro do teto é tempo com agente, não teto');
  assert.equal(e.com_agente_s, 50 * MIN);
});

test('metricas-teto-com-eventos-dentro: o teto vai de entrar a sair, com vários eventos no meio; o tempo parado antes dele não é teto nem "esperou o dono"', () => {
  const d = diario();
  impl(d, 0, 'T0', 10); // e uma folga parada de 10 a 50
  ateOTeto(d, 'T1', 50); // teto a partir de 90
  d.add(100, 'task.iniciada', { task: 'T1', papel: 'revisor' });
  d.add(110, 'review.veredito', { task: 'T1', veredito: 'REPROVADO', rodada: 3, blocker: 1, major: 0 });
  d.add(150, 'task.reaberta', { task: 'T1', origem: 'retomada' });
  d.add(220, 'task.reaberta', { task: 'T1', origem: 'dono' });
  const m = medir(d);
  assert.equal(m.com_agente_s, 60 * MIN);
  assert.deepEqual(m.parado_por_causa, comCausas({ sem_causa: 40 * MIN, teto: 120 * MIN }));
  assert.equal(m.esperou_o_dono_s, 120 * MIN, 'só o teto (liberado pelo dono), nunca a folga de antes');
});

// ── cena 2: a espera declarada por motivo ────────────────────────────────────────────────────────────────────────────────

const espera = (d: D, min: number, motivo: string, dur: number, extra: Dados = {}, renovacao = 0) => d.add(min, 'espera.declarada', { motivo, ref: 'banco do teste', ate: iso(min + dur), renovacao, ...extra });

test('metricas-espera-por-motivo: espera declarada de 1 h por recurso ⇒ 1 h em "espera: recurso", e cada motivo da lista cai na própria chave', () => {
  for (const motivo of MOTIVOS_ESPERA) {
    const d = diario();
    impl(d, 0, 'T1', 10);
    espera(d, 10, motivo, 60);
    d.add(120, 'espera.encerrada', { motivo });
    const m = medir(d);
    assert.deepEqual(m.parado_por_causa, comCausas({ [`espera:${motivo}`]: 1 * H, sem_causa: 50 * MIN }), motivo);
    assert.equal(m.parado_s, 110 * MIN);
  }
});

test('metricas-espera-fim: a espera termina no prazo `ate`, no `espera.encerrada` da mesma chave ou na declaração seguinte da chave (a renovação), o que vier primeiro', () => {
  const base = (): D => { const d = diario(); impl(d, 0, 'T1', 10); return d; };
  // encerrada antes do prazo: vale a encerrada
  const a = base(); espera(a, 10, 'recurso', 60); a.add(40, 'espera.encerrada', { motivo: 'recurso' }); a.add(100, 'sessao.retomada', {});
  assert.equal(medir(a).parado_por_causa['espera:recurso'], 30 * MIN, 'encerrada antes do prazo (e antes do fim da janela)');
  // duas tasks com a mesma espera por motivo são 2 esperas: a encerrada de uma não fecha a outra, nem a declaração de uma renova a outra
  const duas = base(); impl(duas, 10, 'T2', 5); impl(duas, 15, 'T3', 5);
  espera(duas, 20, 'recurso', 60, { task: 'T2' }); espera(duas, 40, 'recurso', 60, { task: 'T3' }); duas.add(60, 'espera.encerrada', { motivo: 'recurso', task: 'T3' }); duas.add(150, 'sessao.retomada', {});
  assert.equal(medir(duas).parado_por_causa['espera:recurso'], 60 * MIN, 'T2 de 20 a 80 (o prazo) e T3 de 40 a 60: a união é 20 a 80');
  // prazo antes da encerrada: vale o prazo
  const b = base(); espera(b, 10, 'recurso', 60); b.add(120, 'espera.encerrada', { motivo: 'recurso' });
  assert.equal(medir(b).parado_por_causa['espera:recurso'], 60 * MIN, 'prazo antes da encerrada');
  // renovação: a 2ª declaração fecha a 1ª na hora e abre a própria; nada conta em dobro
  const c = base(); espera(c, 10, 'recurso', 60); espera(c, 40, 'recurso', 60, {}, 1); c.add(150, 'espera.encerrada', { motivo: 'recurso' });
  assert.equal(medir(c).parado_por_causa['espera:recurso'], 90 * MIN, 'renovação: 10 a 40 e 40 a 100');
  // a encerrada de OUTRO motivo não fecha esta
  const e = base(); espera(e, 10, 'recurso', 60); e.add(40, 'espera.encerrada', { motivo: 'dependencia' });
  assert.equal(medir(e).parado_por_causa['espera:recurso'], 30 * MIN, 'a encerrada de outro motivo: a espera de recurso vai até o fim da janela (40)');
  // a chave é motivo + task: a encerrada sem task não fecha a da task
  const f = base(); impl(f, 10, 'T2', 5); espera(f, 15, 'recurso', 60, { task: 'T2' }); f.add(30, 'espera.encerrada', { motivo: 'recurso' }); f.add(120, 'sessao.retomada', {});
  assert.equal(medir(f).parado_por_causa['espera:recurso'], 60 * MIN, 'a encerrada da espera da entrega não fecha a da task T2');
  // a encerrada com chave a mais não tem a forma do núcleo e não fecha nada
  const h = base(); espera(h, 10, 'recurso', 60); h.add(40, 'espera.encerrada', { motivo: 'recurso', extra: 1 }); h.add(100, 'sessao.retomada', {});
  assert.equal(medir(h).parado_por_causa['espera:recurso'], 60 * MIN, 'encerrada de forma inválida');
  // a espera aberta no fim da janela fecha no fim da janela, mesmo com prazo depois
  const g = base(); espera(g, 10, 'recurso', 120); g.add(40, 'sessao.retomada', {});
  assert.equal(medir(g).parado_por_causa['espera:recurso'], 30 * MIN, 'fim da janela antes do prazo');
});

test('metricas-espera-ilegivel: espera sem prazo no futuro ou com prazo acima de 4 h do próprio evento não vale (a mesma leitura do núcleo): o tempo cai em "sem causa"', () => {
  const longa = diario(); impl(longa, 0, 'T1', 10); espera(longa, 10, 'recurso', 4 * 60 + 1); longa.add(120, 'sessao.retomada', {});
  assert.equal(medir(longa).parado_por_causa['espera:recurso'], 0, 'acima de 4 h');
  assert.equal(medir(longa).parado_por_causa.sem_causa, 110 * MIN);
  const limite = diario(); impl(limite, 0, 'T1', 10); espera(limite, 10, 'recurso', 4 * 60); limite.add(300, 'sessao.retomada', {});
  assert.equal(medir(limite).parado_por_causa['espera:recurso'], 4 * H, 'exatamente 4 h vale');
  const passado = diario(); impl(passado, 0, 'T1', 10); espera(passado, 10, 'recurso', 0); passado.add(120, 'sessao.retomada', {});
  assert.equal(medir(passado).parado_por_causa['espera:recurso'], 0, 'prazo igual ao ts do evento nunca valeu');
  const torta = diario(); impl(torta, 0, 'T1', 10); torta.add(10, 'espera.declarada', { motivo: 'recurso', ref: 'x', ate: 'amanha', renovacao: 0 }); torta.add(120, 'sessao.retomada', {});
  assert.equal(medir(torta).parado_por_causa['espera:recurso'], 0, 'forma inválida');
  // a declaração ilegível NÃO é lida como renovação nem como espera de outra chave, ainda que haja uma espera vigente ao lado
  const ruim = (extra: Dados): D => {
    const d = diario(); impl(d, 0, 'T1', 10); espera(d, 10, 'recurso', 60);
    d.add(30, 'espera.declarada', { motivo: 'recurso', ref: 'x', ate: iso(30 + 301), renovacao: 1, ...extra });
    d.add(120, 'sessao.retomada', {});
    return d;
  };
  const mesma = medir(ruim({}));
  assert.deepEqual([mesma.parado_por_causa['espera:recurso'], mesma.parado_por_causa.sem_causa], [60 * MIN, 50 * MIN], 'mesma chave: a 1ª segue valendo até o prazo dela (10 a 70); a ilegível não alarga');
  const outroMotivo = medir(ruim({ motivo: 'dependencia' }));
  assert.deepEqual([outroMotivo.parado_por_causa['espera:recurso'], outroMotivo.parado_por_causa['espera:dependencia']], [60 * MIN, 0], 'outro motivo ilegível');
  const outraTask = medir(ruim({ task: 'T1' }));
  assert.deepEqual([outraTask.parado_por_causa['espera:recurso'], outraTask.parado_por_causa.sem_causa], [60 * MIN, 50 * MIN], 'a mesma chave com task é outra chave: a ilegível dela não vale, e a da entrega segue');
  // o mesmo prazo de uma espera vigente não torna legível a declaração de OUTRO motivo que tem forma inválida (renovação 9)
  // (a vigente é a de motivo mais adiante na ordem das causas, para a ilegível aparecer se vazar: quem vem antes na ordem fica com a hora)
  const igual = diario(); impl(igual, 0, 'T1', 10); espera(igual, 10, 'dependencia', 60);
  igual.add(30, 'espera.declarada', { motivo: 'recurso', ref: 'x', ate: iso(70), renovacao: 9 });
  igual.add(120, 'sessao.retomada', {});
  assert.deepEqual([medir(igual).parado_por_causa['espera:recurso'], medir(igual).parado_por_causa['espera:dependencia']], [0, 60 * MIN], 'outro motivo, mesmo prazo, forma inválida');
  // a espera vigente que ninguém encerra vai até o prazo, não até o fim da janela (que vem depois)
  const aberta = diario(); impl(aberta, 0, 'T1', 10); espera(aberta, 10, 'recurso', 60); aberta.add(120, 'sessao.retomada', {});
  assert.deepEqual([medir(aberta).parado_por_causa['espera:recurso'], medir(aberta).parado_por_causa.sem_causa], [60 * MIN, 50 * MIN], 'prazo antes do fim da janela');
});

test('metricas-causas-em-escada: cada causa vence a seguinte onde as duas se cruzam (dono, teto, emenda, espera, pouso), e a soma das causas é o parado', () => {
  const d = diario();
  impl(d, 0, 'T1', 10); rev(d, 10, 'T1', 10, 'REPROVADO', 1, 1, 0); corr(d, 20, 'T1', 10);
  const duvida = d.add(30, 'duvida.aberta', { texto: 'qual?', categoria: 'regra_negocio', opcoes: ['a', 'b'] }); // dono 30-60
  d.add(30, 'task.iniciada', { task: 'T1', papel: 'revisor' });
  d.add(40, 'review.veredito', { task: 'T1', veredito: 'REPROVADO', rodada: 2, blocker: 1, major: 0 }); // teto 40-100
  d.add(60, 'dono.resposta', { pergunta: `${duvida.sessao}:${duvida.seq}`, opcao: 1, rotulo: 'a' });
  d.add(80, 'emenda.proposta', { task: 'T1', diff: 'd', fato: 'f', alternativa: 'a', evidencia: 'e', causa: 'tecnica' }, 'emendas'); // emenda 80-140
  d.add(100, 'task.reaberta', { task: 'T1', origem: 'sombra', hash: 'c'.repeat(64) });
  espera(d, 120, 'recurso', 60); // espera 120-180
  d.add(140, 'spec.emendada', { proposta_seq: 1, origem: 'sombra' });
  d.add(160, 'sessao.pouso', {}); // pouso 160-220
  d.add(220, 'sessao.retomada', {});
  const m = medir(d);
  assert.equal(m.com_agente_s, 40 * MIN);
  assert.deepEqual(m.parado_por_causa, comCausas({ dono: 20 * MIN, teto: 40 * MIN, emenda: 40 * MIN, 'espera:recurso': 40 * MIN, pouso: 40 * MIN }));
  assert.equal(m.parado_s, 180 * MIN);
  assert.equal(m.esperou_o_dono_s, 20 * MIN, 'só o item do dono: o teto saiu pela Sombra e a emenda foi julgada por ela');
});

test('metricas-aprovada-reaberta: a reabertura do dono depois da aprovação não recomeça a contagem; a integração com ts anterior à aprovação conta 0, nunca negativo', () => {
  const d = diario();
  impl(d, 0, 'T1', 10); rev(d, 10, 'T1', 10, 'APROVADO', 1);
  d.add(30, 'task.reaberta', { task: 'T1', origem: 'dono' });
  d.add(80, 'task.integrada', { task: 'T1' });
  assert.deepEqual(medir(d).aprovada_a_integrada, { tasks: 1, s: 60 * MIN }, 'de 20 (a aprovação) a 80, não de 30');
  const relogio = diario();
  impl(relogio, 0, 'T1', 10); rev(relogio, 40, 'T1', 10, 'APROVADO', 1);
  relogio.add(45, 'task.integrada', { task: 'T1' }); // o `ts` da guarda é carimbado antes do lock: dentro da sessão pode voltar
  assert.deepEqual(medir(relogio).aprovada_a_integrada, { tasks: 1, s: 0 });
});

test('metricas-emenda-julgada-1-vez: o segundo julgamento da mesma proposta não alarga a emenda aberta', () => {
  const d = diario(); impl(d, 0, 'T1', 5);
  d.add(10, 'emenda.proposta', { task: 'T1', diff: 'd', fato: 'f', alternativa: 'a', evidencia: 'e', causa: 'tecnica' }, 'emendas');
  d.add(40, 'spec.emendada', { proposta_seq: 1, origem: 'sombra' });
  d.add(70, 'emenda.rejeitada', { proposta_seq: 1, origem: 'dono' });
  const m = medir(d);
  assert.deepEqual([m.parado_por_causa.emenda, m.esperou_o_dono_s], [30 * MIN, 0]);
});

// ── cena 3: o evento repetido ────────────────────────────────────────────────────────────────────────────────────────────

test('metricas-sem-repetir: o mesmo evento em 2 arquivos (clones) conta 1 vez', () => {
  const d = diario();
  ateOTeto(d, 'T1');
  d.add(220, 'task.reaberta', { task: 'T1', origem: 'dono' });
  const unico = medir(d);
  const clone = [...d.evs, ...d.evs.map((e) => structuredClone(e))];
  assert.deepEqual(metricasDaEntrega('GM-1', clone), unico, 'o diário inteiro repetido no 2º arquivo');
  assert.equal((metricasDaEntrega('GM-1', clone) as ReturnType<typeof zeros>).com_agente_s, 40 * MIN);
  // a contagem de categorias não dobra
  const c = diario(); impl(c, 0, 'T1', 10); rev(c, 10, 'T1', 10, 'REPROVADO', 1, 1, 0);
  c.add(20, 'review.categorias', { task: 'T1', rodada: 1, categorias: ['contrato'] });
  const dobrado = metricasDaEntrega('GM-1', [...c.evs, ...c.evs.map((e) => structuredClone(e))]) as ReturnType<typeof zeros>;
  assert.equal(dobrado.reprovacoes.por_categoria.contrato, 1);
  assert.equal(dobrado.reprovacoes.total, 1);
});

test('metricas-sem-repetir-chave: a chave é (entrega, sessão, seq, ts, tipo); mudar qualquer parte deixa os dois eventos', () => {
  const e = (extra: Dados = {}) => ({ seq: 1, ts: iso(0), sessao: 'a', tipo: 'task.iniciada', dados: { task: 'T1' }, ...extra });
  const item = (entrega: string, ev: unknown) => ({ entrega, evento: ev as never });
  const mesmo = semRepetir([item('GM-1', e()), item('GM-1', e())]);
  assert.equal(mesmo.length, 1, 'iguais');
  for (const [parte, outro] of [['seq', e({ seq: 2 })], ['ts', e({ ts: iso(1) })], ['sessao', e({ sessao: 'b' })], ['tipo', e({ tipo: 'task.concluida' })]] as const) {
    assert.equal(semRepetir([item('GM-1', e()), item('GM-1', outro)]).length, 2, `muda ${parte}`);
  }
  assert.equal(semRepetir([item('GM-1', e()), item('GM-2', e())]).length, 2, 'muda a entrega');
  // fica o 1º, na ordem
  const ordem = semRepetir([item('GM-1', e({ dados: { task: 'A' } })), item('GM-1', e({ seq: 2 })), item('GM-1', e({ dados: { task: 'B' } }))]);
  assert.deepEqual(ordem.map((x) => (x.evento as unknown as { dados: Dados }).dados.task), ['A', 'T1']);
});

test('metricas-sem-repetir-sessao: 2 eventos de sessões diferentes com o mesmo seq, ts e tipo são 2 eventos (dois agentes), não 1', () => {
  const d = diario();
  d.add(0, 'task.iniciada', { task: 'T1', papel: 'implementador' }, 'sa');
  d.add(0, 'task.iniciada', { task: 'T2', papel: 'implementador' }, 'sb');
  d.add(10, 'task.concluida', { task: 'T1' }, 'sa');
  d.add(30, 'task.concluida', { task: 'T2' }, 'sb');
  assert.equal(medir(d).com_agente_s, 30 * MIN, 'T1 de 0 a 10 e T2 de 0 a 30: a união é 30 min');
});

// ── cena 4: o intervalo acima de 3 h ─────────────────────────────────────────────────────────────────────────────────────

test('metricas-agente-acima-de-3h: 5 h entre o início e a conclusão ficam fora do tempo com agente e são contadas à parte', () => {
  const d = diario();
  impl(d, 0, 'T1', 300);
  const m = medir(d);
  assert.equal(m.com_agente_s, 0);
  assert.deepEqual(m.fora_do_limite, { intervalos: 1, s: 5 * H });
  assert.equal(m.parado_s, 0, 'o intervalo fora não é parada: está à parte');
  assert.deepEqual(m.parado_por_causa, semCausas());
});

test('metricas-agente-no-limite: exatamente 3 h contam com o agente; 3 h e 1 s vão à parte; o limite é 3 h', () => {
  assert.equal(LIMITE_COM_AGENTE_S, 3 * H);
  const igual = diario(); impl(igual, 0, 'T1', 180);
  assert.deepEqual([medir(igual).com_agente_s, medir(igual).fora_do_limite], [3 * H, { intervalos: 0, s: 0 }]);
  const acima = diario(); impl(acima, 0, 'T1', 180 + 1 / 60);
  assert.deepEqual([medir(acima).com_agente_s, medir(acima).fora_do_limite], [0, { intervalos: 1, s: 3 * H + 1 }]);
  // dois intervalos fora: a contagem é de intervalos; o tempo é a união (sem dobrar onde 2 agentes se cruzam)
  const dois = diario();
  dois.add(0, 'task.iniciada', { task: 'T1', papel: 'implementador' });
  dois.add(0, 'task.iniciada', { task: 'T2', papel: 'implementador' });
  dois.add(240, 'task.concluida', { task: 'T1' });
  dois.add(300, 'task.concluida', { task: 'T2' });
  assert.deepEqual(medir(dois).fora_do_limite, { intervalos: 2, s: 5 * H });
  // a parte do intervalo fora que outro agente (curto) cobre fica com o agente
  const cobre = diario();
  cobre.add(0, 'task.iniciada', { task: 'T1', papel: 'implementador' });
  impl(cobre, 60, 'T2', 30);
  cobre.add(300, 'task.concluida', { task: 'T1' });
  const c = medir(cobre);
  assert.equal(c.com_agente_s, 30 * MIN);
  assert.deepEqual(c.fora_do_limite, { intervalos: 1, s: 270 * MIN });
  // o intervalo curto de outro agente que COMEÇA antes do longo (a ponta de cima é do longo) e o que o cobre inteiro
  const antes = diario();
  antes.add(0, 'task.iniciada', { task: 'T2', papel: 'implementador' });
  antes.add(10, 'task.iniciada', { task: 'T1', papel: 'implementador' });
  antes.add(30, 'task.concluida', { task: 'T2' });
  antes.add(300, 'task.concluida', { task: 'T1' });
  assert.deepEqual([medir(antes).com_agente_s, medir(antes).fora_do_limite], [30 * MIN, { intervalos: 1, s: 270 * MIN }], 'o longo de 10 a 300 perde só o 10 a 30 (que é do outro agente)');
  const coberto = diario();
  coberto.add(0, 'task.iniciada', { task: 'T2', papel: 'implementador' });
  coberto.add(10, 'task.iniciada', { task: 'T1', papel: 'implementador' });
  coberto.add(150, 'task.concluida', { task: 'T2' });
  coberto.add(150, 'task.iniciada', { task: 'T2', papel: 'revisor' });
  coberto.add(300, 'task.concluida', { task: 'T1' });
  coberto.add(310, 'review.veredito', { task: 'T2', veredito: 'REPROVADO', rodada: 1, blocker: 1, major: 0 });
  const k = medir(coberto);
  assert.deepEqual([k.com_agente_s, k.fora_do_limite, k.parado_s], [310 * MIN, { intervalos: 1, s: 0 }, 0], 'o longo (10 a 300) está inteiro dentro do tempo dos 2 intervalos curtos de T2 (0 a 310): nada sobra à parte');
});

test('metricas-agente-paralelo-e-abandonado: dois agentes ao mesmo tempo contam uma vez (união); a retomada abandona o intervalo e ele não conta (nem quando um veredito avulso chega depois)', () => {
  const par = diario();
  par.add(0, 'task.iniciada', { task: 'T1', papel: 'implementador' });
  par.add(5, 'task.iniciada', { task: 'T2', papel: 'implementador' });
  par.add(20, 'task.concluida', { task: 'T1' });
  par.add(30, 'task.concluida', { task: 'T2' });
  assert.equal(medir(par).com_agente_s, 30 * MIN, 'união [0,30], não 20 + 25');
  // no teto o veredito é avulso: a tentativa abandonada pela retomada (100 a 105) não vira intervalo quando o veredito chega (120)
  const teto = diario();
  ateOTeto(teto, 'T1');
  teto.add(100, 'task.iniciada', { task: 'T1', papel: 'revisor' });
  teto.add(105, 'task.reaberta', { task: 'T1', origem: 'retomada' });
  teto.add(120, 'review.veredito', { task: 'T1', veredito: 'REPROVADO', rodada: 3, blocker: 1, major: 0 });
  assert.equal(medir(teto).com_agente_s, 40 * MIN, 'só os 40 min de antes do teto');
  for (const [tipo, dados] of [['task.reaberta', { task: 'T1', origem: 'retomada' }], ['task.bloqueada', { task: 'T1', negacao: 'a guarda barrou' }]] as const) {
    const d = diario();
    d.add(0, 'task.iniciada', { task: 'T1', papel: 'implementador' });
    d.add(30, tipo, dados);
    impl(d, 40, 'T1', 10);
    const m = medir(d);
    assert.equal(m.com_agente_s, 10 * MIN, `${tipo}: só a tentativa que terminou conta`);
    assert.equal(m.parado_por_causa.sem_causa, 40 * MIN, `${tipo}: os 30 min abandonados e os 10 de espera viram parado sem causa`);
  }
  // o `task.concluida` e o veredito fecham; o `task.integrada` não abre nem fecha nada
  const v = diario();
  impl(v, 0, 'T1', 10);
  rev(v, 10, 'T1', 10, 'APROVADO', 1);
  v.add(50, 'task.integrada', { task: 'T1' });
  assert.equal(medir(v).com_agente_s, 20 * MIN);
});

// ── cena 5: as rodadas ───────────────────────────────────────────────────────────────────────────────────────────────────

test('metricas-rodadas: 2 reprovações e 1 aprovação ⇒ 3 rodadas, com a 1ª rodada reprovada', () => {
  const d = diario();
  impl(d, 0, 'T1', 10);
  rev(d, 10, 'T1', 10, 'REPROVADO', 1, 1, 0);
  corr(d, 20, 'T1', 10);
  rev(d, 30, 'T1', 10, 'REPROVADO', 2);
  corr(d, 40, 'T1', 10);
  rev(d, 50, 'T1', 10, 'APROVADO', 3);
  assert.deepEqual(medir(d).rodadas, { tasks_aprovadas: 1, rodadas_ate_aprovar: 3, reprovadas_na_1a: 1 });
});

test('metricas-rodadas-por-task: soma por task aprovada; task que ainda não foi aprovada não entra; reentrega e nova aprovação contam a task 1 vez, com a rodada da última aprovação', () => {
  const d = diario();
  impl(d, 0, 'T1', 10); rev(d, 10, 'T1', 10, 'APROVADO', 1);
  impl(d, 0, 'T2', 10); rev(d, 10, 'T2', 10, 'REPROVADO', 1, 1, 0); corr(d, 20, 'T2', 10); rev(d, 30, 'T2', 10, 'APROVADO', 2);
  impl(d, 0, 'T3', 10); rev(d, 10, 'T3', 10, 'REPROVADO', 1, 0, 1);
  assert.deepEqual(medir(d).rodadas, { tasks_aprovadas: 2, rodadas_ate_aprovar: 3, reprovadas_na_1a: 2 });
  // a reentrega depois da aprovação anula a aprovação; a nova aprovação vale a rodada dela (a mesma) e a task conta 1 vez
  const r = diario();
  impl(r, 0, 'T1', 10); rev(r, 10, 'T1', 10, 'APROVADO', 1);
  r.add(30, 'task.concluida', { task: 'T1', motivo: 'gate' });
  rev(r, 31, 'T1', 5, 'APROVADO', 1);
  assert.deepEqual(medir(r).rodadas, { tasks_aprovadas: 1, rodadas_ate_aprovar: 1, reprovadas_na_1a: 0 });
  // a reentrega que ainda não foi aprovada de novo: a task não está aprovada
  const sem = diario();
  impl(sem, 0, 'T1', 10); rev(sem, 10, 'T1', 10, 'APROVADO', 1);
  sem.add(30, 'task.concluida', { task: 'T1', motivo: 'gate' });
  assert.deepEqual(medir(sem).rodadas, { tasks_aprovadas: 0, rodadas_ate_aprovar: 0, reprovadas_na_1a: 0 });
  // a reprovação na 1ª rodada que o dono zera (reaberta do dono) e que reprova de novo na 1ª conta de novo
  const z = diario();
  ateOTeto(z, 'T1');
  z.add(50, 'task.reaberta', { task: 'T1', origem: 'dono' });
  impl(z, 60, 'T1', 10); rev(z, 70, 'T1', 10, 'REPROVADO', 1, 1, 0);
  assert.equal(medir(z).rodadas.reprovadas_na_1a, 2);
  // o veredito avulso no teto não é rodada
  const t = diario();
  ateOTeto(t, 'T1');
  rev(t, 50, 'T1', 5, 'APROVADO', 3);
  assert.deepEqual(medir(t).rodadas, { tasks_aprovadas: 0, rodadas_ate_aprovar: 0, reprovadas_na_1a: 1 }, 'no teto o veredito não aprova nem conta rodada');
});

// ── cena 6: de aprovada a integrada ──────────────────────────────────────────────────────────────────────────────────────

test('metricas-aprovada-a-integrada: aprovada às 10h e integrada às 11h ⇒ 1 h; a aprovada que ainda não foi integrada não entra; a reentrega recomeça a contagem', () => {
  const d = diario();
  impl(d, 0, 'T1', 10);
  rev(d, 10, 'T1', 50, 'APROVADO', 1); // aprovada em 60 (10h do relógio do teste)
  d.add(120, 'task.integrada', { task: 'T1' });
  const m = medir(d);
  assert.deepEqual(m.aprovada_a_integrada, { tasks: 1, s: 60 * MIN });
  const aberta = diario();
  impl(aberta, 0, 'T1', 10); rev(aberta, 10, 'T1', 50, 'APROVADO', 1);
  impl(aberta, 61, 'T2', 10); rev(aberta, 71, 'T2', 10, 'APROVADO', 1); aberta.add(200, 'task.integrada', { task: 'T2' });
  assert.deepEqual(medir(aberta).aprovada_a_integrada, { tasks: 1, s: 119 * MIN }, 'T1 segue aprovada, sem integrar: só T2 entra');
  const re = diario();
  impl(re, 0, 'T1', 10); rev(re, 10, 'T1', 10, 'APROVADO', 1);
  re.add(30, 'task.concluida', { task: 'T1', motivo: 'gate' });
  rev(re, 40, 'T1', 10, 'APROVADO', 1);
  re.add(80, 'task.integrada', { task: 'T1' });
  assert.deepEqual(medir(re).aprovada_a_integrada, { tasks: 1, s: 30 * MIN }, 'conta da aprovação nova (50), não da anulada (20)');
  // a reentrega (`task.concluida` sem agente aberto) não vira intervalo de agente
  assert.deepEqual([medir(re).com_agente_s, medir(re).fora_do_limite], [30 * MIN, { intervalos: 0, s: 0 }], 'só os 3 intervalos de verdade: 0-10, 10-20 e 40-50');
  // 2 tasks somam
  const duas = diario();
  impl(duas, 0, 'T1', 10); rev(duas, 10, 'T1', 10, 'APROVADO', 1); duas.add(40, 'task.integrada', { task: 'T1' });
  impl(duas, 0, 'T2', 10); rev(duas, 10, 'T2', 10, 'APROVADO', 1); duas.add(50, 'task.integrada', { task: 'T2' });
  assert.deepEqual(medir(duas).aprovada_a_integrada, { tasks: 2, s: 50 * MIN });
});

// ── cena 7: o diário que não se lê ───────────────────────────────────────────────────────────────────────────────────────

test('metricas-nao-sei: diário ilegível ou fora de ordem ⇒ "não sei" em todo campo (null, nunca 0)', () => {
  const bom = (): D => { const d = diario(); impl(d, 0, 'T1', 10); return d; };
  const casos: [string, unknown, RegExp][] = [
    ['null', null, /ilegível/], ['undefined', undefined, /ilegível/], ['texto', 'x', /ilegível/], ['objeto', {}, /ilegível/],
    ['item que não é objeto', [1], /ilegível/], ['item nulo', [null], /ilegível/], ['item lista', [[]], /ilegível/],
  ];
  const foraDeOrdem = bom(); foraDeOrdem.evs.reverse();
  casos.push(['seq que não cresce na sessão', foraDeOrdem.evs, /fora de ordem/]);
  const semTs = bom(); semTs.evs[0].ts = 'ontem';
  casos.push(['ts ilegível', semTs.evs, /fora de ordem/]);
  const seqTorto = bom(); (seqTorto.evs[0] as { seq: unknown }).seq = 'um';
  casos.push(['seq que não é inteiro', seqTorto.evs, /fora de ordem/]);
  const repetidoDivergente = bom(); repetidoDivergente.evs.push({ ...repetidoDivergente.evs[0], ts: iso(3) });
  casos.push(['mesma sessão e seq com outro ts (clone que divergiu)', repetidoDivergente.evs, /fora de ordem/]);
  const semTask = bom(); semTask.add(20, 'task.concluida', {});
  casos.push(['evento de task sem task', semTask.evs, /evento de task sem task/]);
  const tabela = diario(); tabela.add(0, 'task.concluida', { task: 'T1' });
  casos.push(['sequência que a tabela de task recusa', tabela.evs, /tabela/]);
  for (const [nome, eventos, motivo] of casos) {
    const m = metricasDaEntrega('GM-1', eventos) as ReturnType<typeof zeros>;
    assert.equal(m.entrega, 'GM-1', nome);
    assert.equal(m.sei, false, nome);
    assert.match(String(m.motivo), motivo, nome);
    assert.deepEqual(folhas(m), [], `${nome}: nenhum campo leva número (nem 0)`);
    // a forma é a mesma da que sabe: toda chave existe e vale null
    assert.deepEqual(Object.keys(m.parado_por_causa), CAUSAS, nome);
    assert.deepEqual(Object.keys(m.reprovacoes.por_categoria), CATEGORIAS, nome);
  }
  // o diário bom da mesma forma é lido
  assert.equal(medir(bom()).sei, true);
});

test('metricas-nao-sei-nao-vaza: o motivo do "não sei" não cita sessão, arquivo nem autor', () => {
  const d = diario(); impl(d, 0, 'T1', 10); d.evs.reverse();
  const m = metricasDaEntrega('GM-1', d.evs);
  assert.doesNotMatch(JSON.stringify(m), /sessao-secreta|pessoa@|events\./);
});

// ── cena 8: nenhuma task iniciada ────────────────────────────────────────────────────────────────────────────────────────

test('metricas-zeros: nenhuma task iniciada ⇒ zeros de verdade (diário lido, sem nada a medir), nunca "não sei"', () => {
  assert.deepEqual(metricasDaEntrega('GM-7', []), zeros('GM-7'));
  const d = diario();
  d.add(0, 'fato.medido', { chave: 'branch', fonte: 'git', valor: { nome: 'x' } });
  d.add(500, 'spec.aprovada', { spec: 'docs/x.md', sha256: 'a'.repeat(64) });
  d.add(900, 'entrega.encerrada', { entrega: 'GM-7', pr: 1, via: 'dono', mergeado_em: iso(800) });
  assert.deepEqual(metricasDaEntrega('GM-7', d.evs), zeros('GM-7'), 'antes da 1ª task nada conta: a janela começa na 1ª task iniciada');
});

// ── cena 9: as categorias ────────────────────────────────────────────────────────────────────────────────────────────────

test('metricas-categorias: review.categorias em 2 vereditos ⇒ contagem por categoria (a lista inteira de 9, com zeros)', () => {
  const d = diario();
  impl(d, 0, 'T1', 10);
  rev(d, 10, 'T1', 10, 'REPROVADO', 1, 1, 0);
  d.add(20, 'review.categorias', { task: 'T1', rodada: 1, categorias: ['contrato', 'escopo'] });
  corr(d, 21, 'T1', 9);
  rev(d, 30, 'T1', 10, 'REPROVADO', 2, 0, 1);
  d.add(40, 'review.categorias', { task: 'T1', rodada: 2, categorias: ['contrato'] });
  const m = medir(d);
  assert.deepEqual(m.reprovacoes, { total: 2, sem_categoria: 0, por_categoria: { ...zeros('x').reprovacoes.por_categoria, contrato: 2, escopo: 1 } });
  assert.deepEqual(Object.keys(m.reprovacoes.por_categoria), CATEGORIAS);
});

test('metricas-categorias-sem: reprovação sem review.categorias da mesma task e rodada é "sem categoria" (não some nem vira "outro"); a rodada e a task precisam bater', () => {
  const d = diario();
  impl(d, 0, 'T1', 10);
  rev(d, 10, 'T1', 10, 'REPROVADO', 1, 1, 0);
  d.add(20, 'review.categorias', { task: 'T1', rodada: 2, categorias: ['outro'] }); // outra rodada: não é desta
  d.add(21, 'review.categorias', { task: 'T9', rodada: 1, categorias: ['outro'] }); // outra task: não é desta
  const m = medir(d);
  assert.deepEqual([m.reprovacoes.total, m.reprovacoes.sem_categoria], [1, 1]);
  assert.equal(m.reprovacoes.por_categoria.outro, 2, 'as categorias gravadas contam de qualquer jeito');
  // a aprovação não é reprovação
  const a = diario(); impl(a, 0, 'T1', 10); rev(a, 10, 'T1', 10, 'APROVADO', 1);
  assert.deepEqual([medir(a).reprovacoes.total, medir(a).reprovacoes.sem_categoria], [0, 0]);
  // categoria fora da lista (forma inválida) não conta
  const f = diario(); impl(f, 0, 'T1', 10); rev(f, 10, 'T1', 10, 'REPROVADO', 1, 1, 0);
  f.add(20, 'review.categorias', { task: 'T1', rodada: 1, categorias: ['livre'] });
  assert.deepEqual(Object.values(medir(f).reprovacoes.por_categoria).reduce((x, y) => x + y, 0), 0);
  assert.equal(medir(f).reprovacoes.sem_categoria, 1);
});

// ── por item, nunca por pessoa ───────────────────────────────────────────────────────────────────────────────────────────

test('metricas-sem-pessoa: a saída não traz autor, e-mail nem sessão', () => {
  const d = diario();
  ateOTeto(d, 'T1');
  d.add(100, 'duvida.aberta', { texto: 'qual regra vale?', categoria: 'regra_negocio', opcoes: ['a', 'b'] });
  d.add(220, 'task.reaberta', { task: 'T1', origem: 'dono' });
  d.add(230, 'review.categorias', { task: 'T1', rodada: 2, categorias: ['contrato'] });
  const m = medir(d);
  const texto = JSON.stringify(m) + textoDasMetricas([m as never]);
  assert.doesNotMatch(texto, /pessoa@|exemplo\.com|sessao-secreta|"autor"|"sessao"|orquestrador/);
  assert.deepEqual(Object.keys(m).sort(), ['aprovada_a_integrada', 'com_agente_s', 'entrega', 'esperou_o_dono_s', 'fora_do_limite', 'motivo', 'parado_por_causa', 'parado_s', 'reprovacoes', 'rodadas', 'sei']);
});

// ── as causas: prioridade, janela, cada fechamento ───────────────────────────────────────────────────────────────────────

test('metricas-prioridade-das-causas: a hora parada tem 1 causa só, na ordem dono, teto, emenda, espera, pouso; o resto é "sem causa" e a soma fecha com o parado', () => {
  const d = diario();
  impl(d, 0, 'T1', 5);
  const duvida = d.add(10, 'duvida.aberta', { texto: 'qual?', categoria: 'regra_negocio', opcoes: ['a', 'b'] });
  espera(d, 20, 'recurso', 40);
  d.add(30, 'sessao.pouso', {});
  d.add(40, 'dono.resposta', { pergunta: `${duvida.sessao}:${duvida.seq}`, opcao: 1, rotulo: 'a' });
  d.add(60, 'espera.encerrada', { motivo: 'recurso' });
  d.add(90, 'sessao.retomada', {});
  const m = medir(d);
  assert.deepEqual(m.parado_por_causa, comCausas({ dono: 30 * MIN, 'espera:recurso': 20 * MIN, pouso: 30 * MIN, sem_causa: 5 * MIN }));
  assert.equal(m.parado_s, 85 * MIN);
  assert.equal(Object.values(m.parado_por_causa).reduce((a, b) => a + b, 0), m.parado_s);
});

test('metricas-prioridade-dono-teto-emenda: o item do dono vence o teto e a emenda; o teto vence a emenda; "esperou o dono" junta o que é do dono sem contar a hora 2 vezes', () => {
  const d = diario();
  ateOTeto(d, 'T1'); // teto de 40 a 220 (liberado pelo dono)
  d.add(100, 'emenda.proposta', { task: 'T1', diff: 'd', fato: 'f', alternativa: 'a', evidencia: 'e', causa: 'tecnica' }, 'emendas');
  const duvida = d.add(120, 'duvida.aberta', { texto: 'qual?', categoria: 'regra_negocio', opcoes: ['a', 'b'] });
  d.add(140, 'dono.resposta', { pergunta: `${duvida.sessao}:${duvida.seq}`, opcao: 1, rotulo: 'a' });
  d.add(160, 'spec.emendada', { proposta_seq: 1, origem: 'dono' });
  d.add(220, 'task.reaberta', { task: 'T1', origem: 'dono' });
  const m = medir(d);
  assert.deepEqual(m.parado_por_causa, comCausas({ dono: 20 * MIN, teto: 160 * MIN }), 'a emenda inteira está dentro do teto, que vence');
  assert.equal(m.esperou_o_dono_s, 180 * MIN, 'teto 40-220 (dono liberou) ⊃ emenda 100-160 (dono julgou) ⊃ item 120-140: a união é 180');
  // a emenda sozinha, depois do teto, é emenda
  const e = diario();
  impl(e, 0, 'T1', 5);
  e.add(10, 'emenda.proposta', { task: 'T1', diff: 'd', fato: 'f', alternativa: 'a', evidencia: 'e', causa: 'tecnica' }, 'emendas');
  e.add(50, 'spec.emendada', { proposta_seq: 1, origem: 'sombra' });
  const me = medir(e);
  assert.deepEqual([me.parado_por_causa.emenda, me.parado_por_causa.sem_causa, me.esperou_o_dono_s], [40 * MIN, 5 * MIN, 0]);
});

test('metricas-dono-item-fecha: o item do dono (dúvida que não é técnica) fecha pela resposta por opção, por fila.resolvida ou por recategorização; o adiamento, a resposta de outra pergunta e a dúvida técnica não', () => {
  const caso = (categoria: string, fecha?: (d: D, id: string) => void) => {
    const d = diario();
    impl(d, 0, 'T1', 5);
    const dv = d.add(10, 'duvida.aberta', { texto: 'qual?', categoria, opcoes: ['a', 'b'], ...(categoria === 'tecnica' ? { task: 'T1' } : {}) });
    const id = `${dv.sessao}:${dv.seq}`;
    if (fecha) fecha(d, id);
    d.add(100, 'sessao.retomada', {});
    return medir(d).parado_por_causa.dono;
  };
  assert.equal(caso('regra_negocio'), 90 * MIN, 'aberto até o fim da janela');
  assert.equal(caso('regra_negocio', (d, id) => d.add(40, 'dono.resposta', { pergunta: id, opcao: 1, rotulo: 'a' })), 30 * MIN, 'resposta por opção');
  assert.equal(caso('regra_negocio', (d, id) => d.add(40, 'fila.resolvida', { item: id, resultado: 'feito' })), 90 * MIN, 'fila.resolvida não fecha dúvida no núcleo (só dono.resposta ou recategorização)');
  assert.equal(caso('regra_negocio', (d, id) => d.add(40, 'duvida.recategorizada', { duvida: id, pergunta_hash: 'b'.repeat(64), categoria: 'tecnica' })), 30 * MIN, 'recategorizada para a Sombra');
  assert.equal(caso('regra_negocio', (d, id) => d.add(40, 'dono.resposta', { pergunta: id, rotulo: 'agora não, depois' })), 90 * MIN, 'o adiamento não fecha');
  assert.equal(caso('regra_negocio', (d) => d.add(40, 'dono.resposta', { pergunta: 'outra:9', opcao: 1, rotulo: 'a' })), 90 * MIN, 'resposta de outra pergunta');
  assert.equal(caso('regra_negocio', (d, id) => d.add(40, 'fila.resolvida', { item: 'outra:9', resultado: 'feito' })), 90 * MIN, 'fila.resolvida de outro item');
  assert.equal(caso('regra_negocio', (d) => d.add(40, 'duvida.recategorizada', { duvida: 'outra:9', pergunta_hash: 'b'.repeat(64), categoria: 'tecnica' })), 90 * MIN, 'recategorizada de outra dúvida');
  assert.equal(caso('tecnica'), 0, 'a dúvida técnica é da Sombra, não do dono');
  for (const categoria of ['custo', 'credencial', 'producao', 'apagar_dado', 'fora_da_regra', 'teto_esgotado', 'comando_falhou', 'dona_ilegivel']) assert.equal(caso(categoria), 90 * MIN, `categoria ${categoria} é do dono`);
});

// ── o item do dono é o do núcleo (`duvidasDoDono`): 1 cena por caso em que a cópia divergia ───────────────────────────────────
// Cada cena diz, com o ts conhecido, quanto tempo o núcleo tem item do dono aberto, e confere o fim do diário com `duvidasDoDono` (o núcleo e a métrica olham o mesmo item).
const H64 = (c: string): string => c.repeat(64);
const cenaDono = (monta: (d: D) => void, fimDoItem: string[]) => {
  const d = diario();
  impl(d, 0, 'T1', 5);
  monta(d);
  d.add(100, 'sessao.retomada', {});
  assert.deepEqual(duvidasDoDono(d.evs).map((i) => `${i.id}`), fimDoItem, 'o núcleo diz que, no fim, estes itens são do dono');
  return medir(d);
};
const SES = 'sessao-secreta-42';

test('metricas-dono-devolvida-pela-sombra: a dúvida técnica que a Sombra devolveu com fora_da_regra é do dono a partir da decisão (não da abertura); a Sombra com resposta não é', () => {
  const m = cenaDono((d) => {
    d.add(10, 'duvida.aberta', { texto: 'qual o limite?', categoria: 'tecnica', opcoes: ['a', 'b'], task: 'T1' });
    d.add(20, 'fila.consultada', { item: `${SES}:3`, pergunta_hash: H64('a') });
    d.add(30, 'decisao.sombra', { pergunta_hash: H64('a'), task: 'T1', resposta: 'a spec não diz', arquivo: 'a.md', pergunta_enviesada: false, fora_da_regra: true });
  }, [`${SES}:3`]);
  assert.equal(m.parado_por_causa.dono, 70 * MIN, 'de 30 ao fim (100)');
  assert.equal(m.esperou_o_dono_s, 70 * MIN);
  const respondida = cenaDono((d) => {
    d.add(10, 'duvida.aberta', { texto: 'qual o limite?', categoria: 'tecnica', opcoes: ['a', 'b'], task: 'T1' });
    d.add(20, 'fila.consultada', { item: `${SES}:3`, pergunta_hash: H64('a') });
    d.add(30, 'decisao.sombra', { pergunta_hash: H64('a'), task: 'T1', resposta: 'sim, pela spec', arquivo: 'a.md', pergunta_enviesada: false, fontes: ['spec:1'] });
  }, []);
  assert.equal(respondida.parado_por_causa.dono, 0, 'a Sombra respondeu: não é do dono');
});

test('metricas-dono-nota-antiga: a nota de dúvida (sem categoria, sem task) é item do dono, e a resposta por opção o fecha', () => {
  const aberta = cenaDono((d) => d.add(10, 'nota', { tipo: 'duvida', texto: 'devo seguir?', opcoes: ['sim', 'não'] }), [`${SES}:3`]);
  assert.equal(aberta.parado_por_causa.dono, 90 * MIN, 'aberta até o fim da janela');
  const fechada = cenaDono((d) => {
    d.add(10, 'nota', { tipo: 'duvida', texto: 'devo seguir?', opcoes: ['sim', 'não'] });
    d.add(40, 'dono.resposta', { pergunta: `${SES}:3`, opcao: 1, rotulo: 'sim' });
  }, []);
  assert.equal(fechada.parado_por_causa.dono, 30 * MIN, 'de 10 a 40');
});

test('metricas-dono-sombra-falhou-2-vezes: a dúvida técnica com 2 falhas da Sombra (1 falha não) e o `sombra perguntar` que falhou 2 vezes viram item do dono no 2º registro', () => {
  const duasFalhas = cenaDono((d) => {
    d.add(10, 'duvida.aberta', { texto: 'qual?', categoria: 'tecnica', opcoes: ['a', 'b'], task: 'T1' });
    d.add(20, 'fila.consultada', { item: `${SES}:3`, pergunta_hash: H64('a') });
    d.add(30, 'sombra.falhou', { pergunta_hash: H64('a'), motivo: 'sem resposta' });
    d.add(40, 'fila.consultada', { item: `${SES}:3`, pergunta_hash: H64('b') });
    d.add(50, 'sombra.falhou', { pergunta_hash: H64('b'), motivo: 'sem resposta' });
  }, [`${SES}:3`]);
  assert.equal(duasFalhas.parado_por_causa.dono, 50 * MIN, 'de 50 (a 2ª falha) ao fim');
  const umaFalha = cenaDono((d) => {
    d.add(10, 'duvida.aberta', { texto: 'qual?', categoria: 'tecnica', opcoes: ['a', 'b'], task: 'T1' });
    d.add(20, 'fila.consultada', { item: `${SES}:3`, pergunta_hash: H64('a') });
    d.add(30, 'sombra.falhou', { pergunta_hash: H64('a'), motivo: 'sem resposta' });
  }, []);
  assert.equal(umaFalha.parado_por_causa.dono, 0, '1 falha ainda é da Sombra');
  const operacao = cenaDono((d) => {
    d.add(20, 'operacao.falhou', { comando: 'sombra perguntar --task T1 --pergunta x', motivo: 'rc 1', task: 'T1' });
    d.add(30, 'operacao.falhou', { comando: 'sombra perguntar --task T1 --pergunta x', motivo: 'rc 1', task: 'T1' });
  }, [`${SES}:3`]);
  assert.equal(operacao.parado_por_causa.dono, 70 * MIN, 'o item é a 1ª falha, do dono desde a 2ª (30) até o fim');
  const uma = cenaDono((d) => d.add(20, 'operacao.falhou', { comando: 'sombra perguntar --task T1 --pergunta x', motivo: 'rc 1', task: 'T1' }), []);
  assert.equal(uma.parado_por_causa.dono, 0, '1 falha de comando é do orquestrador');
  const resolvida = cenaDono((d) => {
    d.add(20, 'operacao.falhou', { comando: 'sombra perguntar --task T1 --pergunta x', motivo: 'rc 1', task: 'T1' });
    d.add(30, 'operacao.falhou', { comando: 'sombra perguntar --task T1 --pergunta x', motivo: 'rc 1', task: 'T1' });
    d.add(60, 'fila.resolvida', { item: `${SES}:3`, resultado: 'feito' });
  }, []);
  assert.equal(resolvida.parado_por_causa.dono, 30 * MIN, 'fila.resolvida fecha a operação (e só ela): de 30 a 60');
});

test('metricas-dono-recategorizada-e-devolvida: a dúvida do dono que a Sombra recategorizou sai do dono, e volta quando a Sombra devolve com fora_da_regra', () => {
  const m = cenaDono((d) => {
    d.add(10, 'duvida.aberta', { texto: 'qual?', categoria: 'regra_negocio', opcoes: ['a', 'b'], task: 'T1' });
    d.add(20, 'duvida.recategorizada', { duvida: `${SES}:3`, pergunta_hash: H64('a'), categoria: 'tecnica' });
    d.add(25, 'fila.consultada', { item: `${SES}:3`, pergunta_hash: H64('b') });
    d.add(30, 'decisao.sombra', { pergunta_hash: H64('b'), task: 'T1', resposta: 'a spec não diz', arquivo: 'a.md', pergunta_enviesada: false, fora_da_regra: true });
  }, [`${SES}:3`]);
  assert.equal(m.parado_por_causa.dono, 80 * MIN, 'de 10 a 20 (dono) e de 30 ao fim (dono de novo); de 20 a 30 é da Sombra');
});

test('metricas-dono-fila-resolvida: fila.resolvida não fecha a dúvida do dono (o núcleo a mantém aberta); só a resposta do dono a fecha', () => {
  const m = cenaDono((d) => {
    d.add(10, 'duvida.aberta', { texto: 'qual?', categoria: 'regra_negocio', opcoes: ['a', 'b'] });
    d.add(40, 'fila.resolvida', { item: `${SES}:3`, resultado: 'feito' });
  }, [`${SES}:3`]);
  assert.equal(m.parado_por_causa.dono, 90 * MIN);
});

test('metricas-agente-em-voo: o agente que ainda não terminou no fim da janela conta com agente até o fim dela; acima de 3 h vai ao fora do limite', () => {
  const d = diario();
  d.add(0, 'task.iniciada', { task: 'T1', papel: 'implementador' });
  d.add(120, 'sessao.retomada', {});
  const m = medir(d);
  assert.deepEqual([m.com_agente_s, m.parado_s, m.parado_por_causa.sem_causa], [120 * MIN, 0, 0], '2 h em voo contam');
  const longo = diario();
  longo.add(0, 'task.iniciada', { task: 'T1', papel: 'implementador' });
  longo.add(240, 'sessao.retomada', {});
  const l = medir(longo);
  assert.deepEqual([l.com_agente_s, l.fora_do_limite.intervalos, l.fora_do_limite.s, l.parado_s], [0, 1, 240 * MIN, 0], '4 h em voo vão ao fora do limite');
  const exato = diario();
  exato.add(0, 'task.iniciada', { task: 'T1', papel: 'implementador' });
  exato.add(180, 'sessao.retomada', {});
  const x = medir(exato);
  assert.deepEqual([x.com_agente_s, x.fora_do_limite.intervalos], [180 * MIN, 0], 'exatamente 3 h em voo ainda é com agente');
});

test('metricas-forma-invalida-nao-vale: o evento de item do dono, de emenda ou de categoria que não tem a forma do núcleo não abre nem fecha nada', () => {
  const base = (): D => { const d = diario(); impl(d, 0, 'T1', 5); return d; };
  const aberta = (d: D) => d.add(10, 'duvida.aberta', { texto: 'qual?', categoria: 'regra_negocio', opcoes: ['a', 'b'] });
  const idDe = (e: Ev) => `${e.sessao}:${e.seq}`;
  const emenda = { task: 'T1', diff: 'd', fato: 'f', alternativa: 'a', evidencia: 'e', causa: 'tecnica' };
  // a dúvida sem 2 opções não é item
  const a = base(); a.add(10, 'duvida.aberta', { texto: 'qual?', categoria: 'regra_negocio', opcoes: ['a'] }); a.add(100, 'sessao.retomada', {});
  assert.equal(medir(a).parado_por_causa.dono, 0, 'dúvida inválida');
  // o fechamento inválido não fecha: resultado vazio, hash torto
  const b = base(); const db = aberta(b); b.add(40, 'fila.resolvida', { item: idDe(db), resultado: '' }); b.add(100, 'sessao.retomada', {});
  assert.equal(medir(b).parado_por_causa.dono, 90 * MIN, 'fila.resolvida inválida');
  const c = base(); const dc = aberta(c); c.add(40, 'duvida.recategorizada', { duvida: idDe(dc), pergunta_hash: 'zz', categoria: 'tecnica' }); c.add(100, 'sessao.retomada', {});
  assert.equal(medir(c).parado_por_causa.dono, 90 * MIN, 'recategorizada inválida');
  // a proposta sem diff e o julgamento com origem desconhecida
  const d = base(); d.add(10, 'emenda.proposta', { task: 'T1', fato: 'f', alternativa: 'a', evidencia: 'e', causa: 'tecnica' }, 'emendas'); d.add(100, 'sessao.retomada', {});
  assert.equal(medir(d).parado_por_causa.emenda, 0, 'proposta inválida');
  const e = base(); e.add(10, 'emenda.proposta', emenda, 'emendas'); e.add(40, 'spec.emendada', { proposta_seq: 1, origem: 'ninguem' }); e.add(100, 'sessao.retomada', {});
  assert.deepEqual([medir(e).parado_por_causa.emenda, medir(e).esperou_o_dono_s], [90 * MIN, 0], 'julgamento inválido não fecha');
  // a categoria repetida (forma inválida) não conta, e a reprovação segue sem categoria
  const f = base(); rev(f, 10, 'T1', 10, 'REPROVADO', 1, 1, 0); f.add(25, 'review.categorias', { task: 'T1', rodada: 1, categorias: ['contrato', 'contrato'] });
  assert.deepEqual([medir(f).reprovacoes.por_categoria.contrato, medir(f).reprovacoes.sem_categoria], [0, 1]);
});

test('metricas-emenda-aberta: a emenda vai da proposta (na sessão das emendas) ao julgamento da mesma proposta, aceita ou rejeitada; só o julgamento do dono é "esperou o dono"', () => {
  const proposta = (d: D, min: number, sessao = 'emendas') => d.add(min, 'emenda.proposta', { task: 'T1', diff: 'd', fato: 'f', alternativa: 'a', evidencia: 'e', causa: 'tecnica' }, sessao);
  const base = (): D => { const d = diario(); impl(d, 0, 'T1', 5); return d; };
  for (const [tipo, origem, dono] of [['spec.emendada', 'dono', 30], ['emenda.rejeitada', 'dono', 30], ['spec.emendada', 'sombra', 0], ['emenda.rejeitada', 'sombra', 0]] as const) {
    const d = base(); proposta(d, 10); d.add(40, tipo, { proposta_seq: 1, origem });
    const m = medir(d);
    assert.deepEqual([m.parado_por_causa.emenda, m.esperou_o_dono_s], [30 * MIN, dono * MIN], `${tipo} ${origem}`);
  }
  const aberta = base(); proposta(aberta, 10); aberta.add(100, 'sessao.retomada', {});
  assert.deepEqual([medir(aberta).parado_por_causa.emenda, medir(aberta).esperou_o_dono_s], [90 * MIN, 0], 'sem julgamento: até o fim da janela, sem o dono');
  const outra = base(); proposta(outra, 10); proposta(outra, 20); outra.add(40, 'spec.emendada', { proposta_seq: 2, origem: 'dono' }); outra.add(100, 'sessao.retomada', {});
  assert.equal(medir(outra).parado_por_causa.emenda, 90 * MIN, 'o julgamento da proposta 2 não fecha a 1; a 1 vai até o fim (10 a 100) e cobre a 2');
  const foraDaSessao = base(); proposta(foraDaSessao, 10, 'outra'); foraDaSessao.add(40, 'spec.emendada', { proposta_seq: 1, origem: 'dono' }); foraDaSessao.add(100, 'sessao.retomada', {});
  assert.equal(medir(foraDaSessao).parado_por_causa.emenda, 0, 'proposta fora da sessão das emendas não é emenda');
});

test('metricas-pouso: o pouso vai de sessao.pouso à próxima sessao.retomada; o 2º pouso com o 1º aberto não recomeça; a retomada sem pouso nada faz; o pouso aberto vai até o fim da janela', () => {
  const base = (): D => { const d = diario(); impl(d, 0, 'T1', 5); return d; };
  const a = base(); a.add(10, 'sessao.pouso', {}); a.add(50, 'sessao.retomada', {}); a.add(70, 'sessao.retomada', {});
  assert.equal(medir(a).parado_por_causa.pouso, 40 * MIN);
  const b = base(); b.add(10, 'sessao.pouso', {}); b.add(30, 'sessao.pouso', {}); b.add(50, 'sessao.retomada', {});
  assert.equal(medir(b).parado_por_causa.pouso, 40 * MIN, 'o 2º pouso não recomeça');
  const c = base(); c.add(10, 'sessao.pouso', {}); c.add(50, 'sessao.retomada', {}); c.add(60, 'sessao.pouso', {}); c.add(80, 'sessao.retomada', {});
  assert.equal(medir(c).parado_por_causa.pouso, 60 * MIN, 'dois pousos');
  const e = base(); e.add(10, 'sessao.pouso', {}); e.add(90, 'sessao.pouso.tentativa', { n: 2 });
  assert.equal(medir(e).parado_por_causa.pouso, 80 * MIN, 'aberto até o fim da janela; a tentativa do mod é só o último evento');
  const f = base(); f.add(10, 'sessao.retomada', {}); f.add(50, 'sessao.pouso', {});
  assert.equal(medir(f).parado_por_causa.pouso, 0, 'retomada antes do pouso');
});

test('metricas-janela: a janela vai da 1ª task.iniciada ao último evento que não é de publicação (encerrada, reaberta, PR parcial); a hora antes da 1ª task e a espera de publicação não são parada', () => {
  for (const tipo of ['entrega.encerrada', 'entrega.reaberta', 'pr.parcial']) {
    const d = diario();
    d.add(-500, 'fato.medido', { chave: 'branch', fonte: 'git', valor: { nome: 'x' } });
    impl(d, 0, 'T1', 10);
    d.add(20, 'sessao.retomada', {});
    d.add(5000, tipo, {});
    const m = medir(d);
    assert.deepEqual([m.com_agente_s, m.parado_s], [10 * MIN, 10 * MIN], tipo);
  }
  // qualquer outro evento vale: a janela vai até ele
  const d = diario();
  impl(d, 0, 'T1', 10);
  d.add(5000, 'sessao.retomada', {});
  assert.equal(medir(d).parado_s, (5000 - 10) * MIN);
});

test('metricas-esperou-o-dono-so-parado: a hora em que um agente trabalhava não conta como "esperou o dono", mesmo com item do dono aberto', () => {
  const d = diario();
  impl(d, 0, 'T1', 5);
  const dv = d.add(10, 'duvida.aberta', { texto: 'qual?', categoria: 'regra_negocio', opcoes: ['a', 'b'] });
  impl(d, 20, 'T2', 20);
  d.add(60, 'dono.resposta', { pergunta: `${dv.sessao}:${dv.seq}`, opcao: 1, rotulo: 'a' });
  const m = medir(d);
  assert.equal(m.parado_por_causa.dono, 30 * MIN, 'de 10 a 60 menos os 20 min com o agente');
  assert.equal(m.esperou_o_dono_s, 30 * MIN);
});

// ── o texto ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('metricas-texto: o texto diz cada medida em português, "não sei" onde a medida é null, e a duração em h, min e s', () => {
  const d = diario();
  ateOTeto(d, 'T1');
  d.add(220, 'task.reaberta', { task: 'T1', origem: 'dono' });
  const texto = textoDasMetricas([medir(d, 'GM-9') as never]);
  assert.match(texto, /^GM-9$/m);
  assert.match(texto, /com agente: 40 min/);
  assert.match(texto, /parado: 3 h/);
  assert.match(texto, /teto: 3 h/);
  assert.match(texto, /dono: 0 s/);
  assert.match(texto, /esperou o dono: 3 h/);
  assert.match(texto, /rodadas até aprovar: 0 \(0 tasks aprovadas\)/);
  assert.match(texto, /reprovações: 2/);
  const ns = textoDasMetricas([metricasDaEntrega('GM-8', null) as never]);
  assert.match(ns, /GM-8: não sei \(diário ilegível\)/);
  assert.doesNotMatch(ns, /\b0 s\b|\b0 min\b/);
  // duração: segundos, minutos, horas e a mistura
  const dur = (s: number): string => { const x = diario(); impl(x, 0, 'T1', s / 60); return textoDasMetricas([medir(x) as never]).match(/com agente: (.*)/)![1]; };
  assert.equal(dur(45), '45 s');
  assert.equal(dur(90 * 60), '1 h 30 min');
  assert.equal(dur(2 * 3600), '2 h');
  assert.equal(dur(5 * 60), '5 min');
  assert.equal(dur(3600 + 30), '1 h', 'os segundos só aparecem abaixo de 1 h');
  assert.equal(dur(90), '1 min 30 s');
  assert.equal(textoDasMetricas([]), 'nenhuma entrega com diário');
  // singular e plural, o rótulo de cada causa e as categorias que existem (as de contagem 0 ficam fora do texto)
  const um = diario();
  impl(um, 0, 'T1', 300); // 5 h fora do limite
  impl(um, 300, 'T2', 10); rev(um, 310, 'T2', 10, 'REPROVADO', 1, 1, 0); um.add(330, 'review.categorias', { task: 'T2', rodada: 1, categorias: ['contrato', 'escopo'] });
  corr(um, 331, 'T2', 4); rev(um, 340, 'T2', 10, 'REPROVADO', 2, 0, 1); um.add(355, 'task.reaberta', { task: 'T2', origem: 'dono' }); um.add(360, 'review.categorias', { task: 'T2', rodada: 2, categorias: ['contrato'] });
  um.add(361, 'sessao.pouso', {});
  um.add(362, 'sessao.retomada', {});
  impl(um, 363, 'T3', 10); rev(um, 373, 'T3', 10, 'APROVADO', 1);
  um.add(400, 'task.integrada', { task: 'T3' });
  const t1 = textoDasMetricas([medir(um, 'GM-3') as never]);
  assert.match(t1, /fora do limite de 3 h: 1 intervalo, 5 h/);
  assert.match(t1, /\(1 task aprovada\)/);
  assert.match(t1, /de aprovada a integrada: 17 min \(1 task\)/);
  assert.match(t1, /reprovações: 2 \(sem categoria: 0\); contrato 2, escopo 1$/m);
  assert.doesNotMatch(t1, /outro 0|teste_ausente/);
  assert.match(t1, /^ {4}sem causa: /m);
  assert.match(t1, /^ {4}espera por recurso: 0 s$/m);
  assert.match(t1, /^ {4}pouso: 1 min$/m);
  const varias = textoDasMetricas([medir(um, 'GM-3') as never, medir(diario(), 'GM-4') as never]);
  assert.match(varias, /^GM-3$[\s\S]*^GM-4$/m);
  assert.match(textoDasMetricas([medir(diario(), 'GM-4') as never]), /fora do limite de 3 h: 0 intervalos, 0 s/);
  assert.match(textoDasMetricas([medir(diario(), 'GM-4') as never]), /\(0 tasks aprovadas\)/);
});
