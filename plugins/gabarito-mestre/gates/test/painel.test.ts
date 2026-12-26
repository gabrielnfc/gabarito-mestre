/**
 * Testes de `painel.ts` (GM-12 T2): projeção do plano, "depende de você" e PAROU.
 * Fontes: plano "Task 2" + `.superpowers/sdd/2026-11-09-e4-painel/sombra-p1a.md` §0 e "Task 2" (a Sombra vence o plano).
 * Mutações: `.superpowers/sdd/2026-11-09-e4-painel/task-2-mut.json` (MUT-PNL-1, MUT-PNL-2, MUT-PNL-3b e as da Sombra).
 * `tok-lider-so-orquestrador` saiu da T2 para a T3 (o líder é de `projetarEquipe`; sombra-p1a.md, defeito 7).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { raizSegura } from './_raiz-segura.mjs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { decisoesDaSombra, dependeDeVoce, duvidaSoDoDono, entregueDe, etaDe, projetarPainel, relogioVaiAssumir, TABELA_PARAR, umaLinhaDe } from '../src/painel.ts';
import { renderPainel } from '../src/painel.ts';
import { append, duracoes, lerEstrito, mediana } from '../src/diario.ts';
import { contarConsultas } from '../src/sombra.ts';
import { tokensDe } from '../src/pouso.ts';
import { integrandoDe, nomesPorPapel, projetarEquipe, rotuloDoShell, SHELL_INTEGRANDO } from '../src/painel-equipe.ts';
import { horaLocal } from '../src/painel-hora.ts';
import type { AgenteVivo, EntradaPainel, EstadoPainel, Evento, MotivoParar, Plano, TipoEvento } from '../src/tipos.ts';

const AQUI = dirname(fileURLToPath(import.meta.url));
const T0 = Date.parse('2026-11-09T12:00:00Z');
const iso = (min: number): string => new Date(T0 + min * 60_000).toISOString();
const AGORA = T0 + 3 * 3_600_000; // 15:00Z

type Item = { t: number; tipo: TipoEvento; dados?: unknown; sessao?: string; seq?: number; agente?: string };
const e = (t: number, tipo: TipoEvento, dados: unknown = {}, sessao = 's1'): Item => ({ t, tipo, dados, sessao });

/** Ordena por instante (estável) e numera `seq` por sessão: o diário que a guarda gravaria. */
function D(itens: Item[]): Evento[] {
  const seqs = new Map<string, number>();
  return [...itens]
    .map((x, i) => ({ x, i }))
    .sort((a, b) => a.x.t - b.x.t || a.i - b.i)
    .map(({ x }) => {
      const sessao = x.sessao ?? 's1';
      const seq = x.seq ?? (seqs.get(sessao) ?? 0) + 1;
      seqs.set(sessao, seq);
      return { seq, ts: iso(x.t), autor: 't', sessao, agente: x.agente ?? 'orquestrador', tipo: x.tipo, dados: x.dados, hash_anterior: null } as unknown as Evento;
    });
}

const ini = (t: number, task: string, papel = 'implementador', extra: Record<string, unknown> = {}) => e(t, 'task.iniciada', { task, papel, ...extra });
const con = (t: number, task: string) => e(t, 'task.concluida', { task });
const ver = (t: number, task: string, aprovado: boolean, rodada = 1, major = 0, blocker = 0) =>
  e(t, 'review.veredito', { task, veredito: aprovado ? 'APROVADO' : 'REPROVADO', rodada, major, blocker });
const integ = (t: number, task: string, extra: Record<string, unknown> = {}) => e(t, 'task.integrada', { task, ...extra });
/** Task aprovada e integrada: duração (cronômetro do diário) = `fim - inicio` minutos. */
const ciclo = (task: string, inicio: number, fim: number, extra: Record<string, unknown> = {}): Item[] => [
  ini(inicio, task), con(inicio + 1, task), ini(inicio + 2, task, 'revisor'), ver(fim, task, true), integ(fim + 1, task, extra),
];
const parar = (t: number, motivo: unknown = 'sem_progresso', extra: Record<string, unknown> = {}, sessao = 's1') => e(t, 'loop.parar', { motivo, ...extra }, sessao);

const P = (...ids: string[]): Plano => ({ entrega: 'GM-12', tasks: ids.map((id) => ({ id, deps: [], arquivos: [] })) });
const IDS = ['T1', 'T2', 'T3', 'T4', 'T5', 'T6'];
const entrada = (extra: Partial<EntradaPainel> = {}): EntradaPainel => ({
  decisaoEntrega: null, pausado: false, contexto: { percent: null, tokens: null, window: null }, limites: { h5: null, d7: null }, x: 50, agentes: [],
  pacote: { nome: 'Terra Média', lider: 'GANDALF', sabio: 'ELROND', nomes: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'] }, notificacao: null, agoraMs: AGORA, fuso: 'UTC',
  titulo: null, politica: { politica: 'continua', dias: null }, base: 'main', entregaId: 'GM-12', modeloSessao: null, specSha: null, ...extra,
});
const proj = (plano: Plano, eventos: Evento[] | null, extra: Partial<EntradaPainel> = {}): EstadoPainel => projetarPainel(plano, eventos, entrada(extra));
const vivo = (description: string, status = 'running'): AgenteVivo => ({ id: `a-${description}`, type: 'general-purpose', description, status, uso: null });
const SHA_A = 'a'.repeat(64);
const SHA_B = 'b'.repeat(64);
const motivos = (s: EstadoPainel): string[] => s.depende.map((d) => d.motivo);

// ---------------------------------------------------------------- glifos e plano

/** Diário que leva a task `T1` a cada um dos 9 estados. */
const ATE: Record<string, Item[]> = {
  pendente: [],
  implementando: [ini(0, 'T1')],
  concluida: [ini(0, 'T1'), con(1, 'T1')],
  em_revisao: [ini(0, 'T1'), con(1, 'T1'), ini(2, 'T1', 'revisor')],
  reprovada: [ini(0, 'T1'), con(1, 'T1'), ini(2, 'T1', 'revisor'), ver(3, 'T1', false, 1, 1)],
  corrigindo: [ini(0, 'T1'), con(1, 'T1'), ini(2, 'T1', 'revisor'), ver(3, 'T1', false, 1, 1), ini(4, 'T1', 'correcao')],
  aprovada: [ini(0, 'T1'), con(1, 'T1'), ini(2, 'T1', 'revisor'), ver(3, 'T1', true)],
  no_teto: [ini(0, 'T1'), con(1, 'T1'), ini(2, 'T1', 'revisor'), ver(3, 'T1', false, 1, 1), ini(4, 'T1', 'correcao'), con(5, 'T1'), ini(6, 'T1', 'revisor'), ver(7, 'T1', false, 2, 1)],
  integrada: [ini(0, 'T1'), con(1, 'T1'), ini(2, 'T1', 'revisor'), ver(3, 'T1', true), integ(4, 'T1')],
};
const PAPEL_VIVO: Record<string, string> = { implementando: 'implementador', em_revisao: 'revisor', corrigindo: 'correcao' };

test('glifo-por-estado: 9 estados × agente vivo do papel certo / ninguém (B3)', () => {
  const esperado: Record<string, [string, string]> = {
    // GM-20 REQ-FAN-3: agente em task pendente não casa a task (○ com ou sem agente)
    pendente: ['○', '○'], implementando: ['●', '◐'], concluida: ['◐', '◐'], em_revisao: ['●', '◐'], reprovada: ['◐', '◐'],
    corrigindo: ['●', '◐'], aprovada: ['◐', '◐'], no_teto: ['✗', '✗'], integrada: ['✓', '✓'],
  };
  for (const [estado, itens] of Object.entries(ATE)) {
    const comVivo = proj(P('T1'), D(itens), { agentes: PAPEL_VIVO[estado] ? [vivo(`T1 ${PAPEL_VIVO[estado]}`)] : [vivo('T1 implementador')] });
    const sem = proj(P('T1'), D(itens), { agentes: [] });
    assert.equal(comVivo.plano.tasks[0].estado, estado, `${estado}: estado`);
    assert.equal(comVivo.plano.tasks[0].glifo, esperado[estado][0], `${estado} vivo`);
    assert.equal(sem.plano.tasks[0].glifo, esperado[estado][1], `${estado} aguardando`);
  }
});

test('glifo-papel-incompativel-meia-lua: agente vivo de outro papel, de outra task ou encerrado não dá ●; status desconhecido não é ativo (FIEL-6 a); o 1º token casa a task (FIEL-3 a)', () => {
  const g = (agentes: AgenteVivo[]) => proj(P('T1', 'T2'), D(ATE.implementando), { agentes }).plano.tasks[0].glifo;
  assert.equal(g([vivo('T1 revisor')]), '◐');
  assert.equal(g([vivo('T1 correcao')]), '◐');
  assert.equal(g([vivo('T2 implementador')]), '◐');
  assert.equal(g([vivo('T1 implementador', 'completed')]), '◐');
  assert.equal(g([vivo('T1 implementador', 'idle')]), '◐');
  assert.equal(g([vivo('T1 implementador', 'failed')]), '◐');
  assert.equal(g([vivo('T1 implementador', 'killed')]), '◐');
  assert.equal(g([vivo('T1  implementador')]), '●'); // FIEL-3 a: vale o 1º token; o papel vem do estado
  assert.equal(g([vivo('T1 implementador', 42 as unknown as string)]), '◐'); // status desconhecido não é ativo
  assert.equal(g([vivo('T1 implementador')]), '●');
  assert.equal(g([null as unknown as AgenteVivo, vivo('T1 implementador')]), '●'); // lixo na lista não derruba
});

test('glifo-agentes-null-cheio: sem mod (agentes null) as 3 em trabalho ficam ●; as que esperam outro papel seguem ◐', () => {
  const itens = [...ATE.implementando.map((x) => ({ ...x, dados: { ...(x.dados as object), task: 'T1' } })),
    ini(0, 'T2'), con(1, 'T2'), ini(2, 'T2', 'revisor'),
    ini(0, 'T3'), con(1, 'T3'), ini(2, 'T3', 'revisor'), ver(3, 'T3', false, 1, 1), ini(4, 'T3', 'correcao'),
    ini(0, 'T4'), con(1, 'T4')];
  const s = proj(P('T1', 'T2', 'T3', 'T4', 'T5'), D(itens), { agentes: null as unknown as AgenteVivo[] });
  assert.deepEqual(s.plano.tasks.map((t) => [t.id, t.estado, t.glifo]), [
    ['T1', 'implementando', '●'], ['T2', 'em_revisao', '●'], ['T3', 'corrigindo', '●'], ['T4', 'concluida', '◐'], ['T5', 'pendente', '○'],
  ]);
});

test('feitas-so-integrada: aprovada e concluida não contam; pct arredonda', () => {
  const itens = [...ciclo('T1', 0, 10), ...ATE.aprovada.map((x) => ({ ...x, t: x.t + 20, dados: { ...(x.dados as object), task: 'T2' } })), ini(40, 'T3'), con(41, 'T3')];
  const s = proj(P('T1', 'T2', 'T3'), D(itens));
  assert.equal(s.plano.feitas, 1);
  assert.equal(s.plano.total, 3);
  assert.equal(s.plano.pct, 33);
  assert.deepEqual(s.plano.tasks.map((t) => t.estado), ['integrada', 'aprovada', 'concluida']);
  assert.equal(proj(P('T1', 'T2', 'T3'), D([...ciclo('T1', 0, 10), ...ciclo('T2', 20, 30)])).plano.pct, 67); // 66,67: round, não floor
});

test('campos-da-task: id, deps, titulo, modelo (último task.iniciada), desdeS (último evento da task) são lidos do plano e do diário', () => {
  const plano: Plano = { entrega: 'GM-12', tasks: [{ id: 'T1', deps: [], arquivos: [], titulo: 'Contratos' }, { id: 'T2', deps: ['T1'], arquivos: [] }, { id: 'T3', deps: ['T1', 'T2'], arquivos: [] }] };
  const itens = [...ciclo('T1', 0, 10), ini(20, 'T2', 'implementador', { modelo: 'sonnet' }), con(21, 'T2'), ini(22, 'T2', 'revisor', { modelo: 'opus' })];
  const s = proj(plano, D(itens), { agoraMs: T0 + 22 * 60_000 + 90_000 });
  const [t1, t2, t3] = s.plano.tasks;
  assert.equal(t1.titulo, 'Contratos');
  assert.equal('titulo' in t2, false);
  assert.deepEqual(t3.deps, ['T1', 'T2']);
  assert.equal(t2.modelo, 'opus');
  assert.equal('modelo' in t1, false);
  assert.equal(t2.desdeS, 90);
  assert.equal('desdeS' in t1, false); // integrada
  assert.equal('desdeS' in t3, false); // pendente
  assert.equal(t2.estado, 'em_revisao');
  // 90,6 s ⇒ floor (90), não round
  assert.equal(proj(plano, D(itens), { agoraMs: T0 + 22 * 60_000 + 90_600 }).plano.tasks[1].desdeS, 90);
  // relógio da outra máquina atrás do evento: nunca negativo
  assert.equal(proj(plano, D(itens), { agoraMs: T0 + 22 * 60_000 - 5_000 }).plano.tasks[1].desdeS, 0);
});

test('cabecalho-e-rodape-lidos-da-entrada: id do plano, título, pacote, política com dias, notificação convertida por horaLocal', () => {
  const s = proj(P('T1'), [], { titulo: 'E4 Painel', politica: { politica: 'janela', dias: [1, 2, 3, 4, 5] }, notificacao: { ts: iso(127) } });
  assert.equal(s.id, 'GM-12');
  assert.equal(s.titulo, 'E4 Painel');
  assert.equal(s.pacote, 'Terra Média');
  assert.equal(s.rodape.politica, 'janela [seg ter qua qui sex]');
  assert.deepEqual(s.notificacao, { hora: '14:07' });
  assert.equal(proj(P('T1'), [], { politica: { politica: 'continua', dias: null } }).rodape.politica, 'continua');
  assert.equal(proj(P('T1'), [], { politica: { politica: 'janela', dias: [0, 6] } }).rodape.politica, 'janela [dom sab]');
  assert.equal(proj(P('T1'), [], { titulo: null }).titulo, null);
  assert.equal(proj(P('T1'), [], { titulo: '   ' }).titulo, null);
  assert.deepEqual(proj(P('T1'), [], { notificacao: { motivo: 'sem mod' } }).notificacao, { motivo: 'sem mod' });
  assert.equal(proj(P('T1'), [], { notificacao: null }).notificacao, null);
  assert.deepEqual(proj(P('T1'), [], { notificacao: { ts: iso(127) }, fuso: 'America/Sao_Paulo' }).notificacao, { hora: '11:07' });
});

// ---------------------------------------------------------------- ETA

const tresFeitas = (inicios: [number, number][]): Item[] => inicios.flatMap(([a, b], i) => ciclo(`T${i + 1}`, a, b));

test('eta-n2-sem-dados: n < 3 ⇒ eta null e medianaS null (antes de restantes = 0)', () => {
  const s = proj(P(...IDS), D(tresFeitas([[0, 10], [20, 40]])));
  assert.equal(s.plano.eta, null);
  assert.equal(s.plano.medianaS, null);
  const todas = proj(P('T1', 'T2'), D(tresFeitas([[0, 10], [20, 40]]))); // restantes = 0 e n = 2: ainda null
  assert.equal(todas.plano.eta, null);
});

test('medianaS-null-n2: com 3 durações a mediana aparece em segundos', () => {
  assert.equal(proj(P(...IDS), D(tresFeitas([[0, 10], [20, 40], [50, 80]]))).plano.medianaS, 1200);
  assert.equal(proj(P(...IDS), D(tresFeitas([[0, 10], [20, 40]]))).plano.medianaS, null);
});

test('eta-iqr: mediana × ⌈restantes ÷ p⌉ e ± = (Q3 − Q1)/2 × ⌈restantes ÷ p⌉ com quartis tipo 7, sem desvio-padrão', () => {
  const s = proj(P(...IDS), D(tresFeitas([[0, 10], [20, 40], [50, 80], [90, 130]])));
  // durações 600, 1200, 1800, 2400 s; restantes 2, p 1; Q1 = 1050, Q3 = 1950
  assert.deepEqual(s.plano.eta, { hora: '15:50', restanteS: 3000, maisMenosS: 900, n: 4 });
  assert.equal(s.plano.medianaS, 1500);
  assert.equal(s.plano.rodadaMedia, 1);
});

test('eta-p-paralelo: p = maior nº de tasks simultâneas em trabalho; ⌈restantes ÷ p⌉ (teto, não arredondamento)', () => {
  // A 0–10, B 5–15 sobrepõem (p = 2); C 20–30 sozinha. Durações 600 ×3. Pendentes: T4..T8 = 5 ⇒ ⌈5/2⌉ = 3
  const a = proj(P('T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8'), D([...ciclo('T1', 0, 10), ...ciclo('T2', 5, 15), ...ciclo('T3', 20, 30)]));
  assert.deepEqual(a.plano.eta && [a.plano.eta.restanteS, a.plano.eta.maisMenosS, a.plano.eta.n], [1800, 0, 3]);
  // três sobrepostas (p = 3), 4 pendentes ⇒ ⌈4/3⌉ = 2 (round daria 1)
  const b = proj(P('T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'), D([...ciclo('T1', 0, 10), ...ciclo('T2', 1, 11), ...ciclo('T3', 2, 12)]));
  assert.equal(b.plano.eta?.restanteS, 1200);
});

test('eta-p-conta-concluida: sobreposição só enquanto uma task está em concluida ⇒ p = 2 (EM_TRABALHO do diário)', () => {
  // A: implementa 0, concluida 5–20 (espera o revisor), aprovada 25. B: 6–12 inteira dentro da espera de A.
  const itens = [ini(0, 'T1'), con(5, 'T1'), ini(6, 'T2'), con(8, 'T2'), ini(9, 'T2', 'revisor'), ver(12, 'T2', true), integ(13, 'T2'),
    ini(20, 'T1', 'revisor'), ver(25, 'T1', true), integ(26, 'T1'), ...ciclo('T3', 30, 40)];
  const s = proj(P('T1', 'T2', 'T3', 'T4', 'T5'), D(itens));
  // durações: T1 1500, T2 360, T3 600 ⇒ mediana 600; restantes 2; p = 2 ⇒ ⌈2/2⌉ = 1; Q1 480, Q3 1050
  assert.deepEqual(s.plano.eta && [s.plano.eta.restanteS, s.plano.eta.maisMenosS, s.plano.eta.n], [600, 285, 3]);
});

test('eta-outro-dia-dd-mm: hora fora de hoje (data civil no fuso) sai dd/mm hh:mm', () => {
  const evs = D(tresFeitas([[0, 10], [20, 40], [50, 80], [90, 130]]));
  const s = proj(P(...IDS), evs, { agoraMs: Date.parse('2026-11-09T23:30:00Z') }); // +3000 s = 00:20 do dia seguinte
  assert.equal(s.plano.eta?.hora, '10/11 00:20');
  const sp = proj(P(...IDS), evs, { agoraMs: Date.parse('2026-11-10T01:30:00Z'), fuso: 'America/Sao_Paulo' }); // 22:30 de 09/11 em SP; +50 min = 23:20, ainda hoje
  assert.equal(sp.plano.eta?.hora, '23:20');
  const spVira = proj(P(...IDS), evs, { agoraMs: Date.parse('2026-11-10T02:30:00Z'), fuso: 'America/Sao_Paulo' }); // 23:30 em SP; +50 min = 00:20 de 10/11
  assert.equal(spVira.plano.eta?.hora, '10/11 00:20');
});

test('eta-restantes-zero: tudo integrado ⇒ restanteS = maisMenosS = 0 e hora = agora', () => {
  const s = proj(P('T1', 'T2', 'T3'), D(tresFeitas([[0, 10], [20, 40], [50, 80]])));
  assert.deepEqual(s.plano.eta, { hora: '15:00', restanteS: 0, maisMenosS: 0, n: 3 });
});

test('eta-no-teto-conta-como-restante: restantes = total − feitas', () => {
  const noTeto = ATE.no_teto.map((x) => ({ ...x, t: x.t + 200, dados: { ...(x.dados as object), task: 'T4' } }));
  const s = proj(P('T1', 'T2', 'T3', 'T4'), D([...tresFeitas([[0, 10], [20, 40], [50, 80]]), ...noTeto]));
  assert.equal(s.plano.eta?.restanteS, 1200); // mediana 1200 × ⌈1/1⌉
});

test('etaDe: função exportada, mesma conta; restantes negativo ou não finito vira 0', () => {
  const evs = D(tresFeitas([[0, 10], [20, 40], [50, 80]]));
  assert.deepEqual(etaDe(evs, 2, AGORA, 'UTC'), { hora: '15:40', restanteS: 2400, maisMenosS: 600, n: 3 });
  assert.equal(etaDe(evs, -3, AGORA, 'UTC')?.restanteS, 0);
  assert.equal(etaDe(evs, Number.NaN, AGORA, 'UTC')?.restanteS, 0);
  assert.equal(etaDe([], 3, AGORA, 'UTC'), null);
});

test('eta-p-varre-por-ts-nao-por-chegada: etaDe com as sessões concatenadas (sem intercalar) ainda vê a sobreposição entre sessões', () => {
  // T1 em s1 (0–10) e T2 em s2 (5–15) sobrepõem; T3 em s1 (20–30). Entrada: toda s1, depois toda s2.
  const s1 = D([...ciclo('T1', 0, 10), ...ciclo('T3', 20, 30)]);
  const s2 = D(ciclo('T2', 5, 15)).map((x) => ({ ...x, sessao: 's2' }));
  const eta = etaDe([...s1, ...s2], 5, AGORA, 'UTC'); // durações 600 ×3; p = 2 ⇒ ⌈5/2⌉ = 3
  assert.deepEqual(eta && [eta.restanteS, eta.n], [1800, 3]);
});

test('eta-p-minimo-1-ts-contraditorio: ts fora da ordem de seq na sessão (esperado, a guarda carimba antes do lock) nunca zera p nem dá Infinity', () => {
  // task.concluida com ts ANTES do task.iniciada: a duração (por seq) existe, mas a varredura por ts não vê a task em trabalho.
  const itens = ['T1', 'T2', 'T3'].flatMap((id, i) => [ini(i * 30 + 1, id), con(i * 30, id), ini(i * 30 + 2, id, 'revisor'), ver(i * 30 + 10, id, true), integ(i * 30 + 11, id)]);
  const evs = itens.map((x, i) => ({ seq: i + 1, ts: iso(x.t), autor: 't', sessao: 's1', agente: 'a', tipo: x.tipo, dados: x.dados, hash_anterior: null }) as unknown as Evento); // seq na ordem escrita, ts contraditório
  const eta = etaDe(evs, 2, AGORA, 'UTC');
  assert.ok(eta !== null && Number.isFinite(eta.restanteS), JSON.stringify(eta));
  assert.equal(eta?.restanteS, 2 * 540 * 1); // duração = ver − ini = 9 min, mediana 540 s, p = 1
});

test('ts-futuro-tempo-zero: task.iniciada com ts em 2099 ⇒ desdeS 0 e ETA nunca antes de agora', () => {
  const evs = D(tresFeitas([[0, 10], [20, 40], [50, 80]]));
  const ultimo = evs[evs.length - 1];
  evs.push({ ...ultimo, seq: ultimo.seq + 1, ts: '2099-01-01T00:00:00.000Z', tipo: 'task.iniciada', dados: { task: 'T4', papel: 'implementador' } });
  const s = proj(P(...IDS), evs);
  assert.equal(s.plano.tasks[3].estado, 'implementando');
  assert.equal(s.plano.tasks[3].desdeS, 0);
  assert.ok(s.plano.eta !== null && s.plano.eta.restanteS >= 0);
  assert.equal(s.plano.eta?.hora, horaLocal(AGORA + (s.plano.eta?.restanteS ?? 0) * 1000, AGORA, 'UTC'));
});

test('duracoes-igual-ao-diario: medianaS, n e ± batem com duracoes/mediana de diario.ts em diário com retomada, reprovação e reabertura', () => {
  const itens = [
    ini(0, 'T1'), e(2, 'task.reaberta', { task: 'T1', origem: 'retomada' }), ...ciclo('T1', 5, 25), // tentativa abandonada não soma
    ini(30, 'T2'), con(31, 'T2'), ini(32, 'T2', 'revisor'), ver(35, 'T2', false, 1, 1), ini(36, 'T2', 'correcao'), con(40, 'T2'), ini(41, 'T2', 'revisor'), ver(50, 'T2', true, 2), integ(51, 'T2'),
    ...ciclo('T3', 60, 100), ...ciclo('T4', 105, 111),
  ];
  const evs = D(itens);
  const ds = duracoes(evs);
  assert.equal(ds.length, 4);
  const s = proj(P(...IDS), evs);
  assert.equal(s.plano.medianaS, mediana(ds));
  assert.equal(s.plano.eta?.n, ds.length);
  const o = [...ds].sort((a, b) => a - b);
  const q = (p: number) => { const pos = (o.length - 1) * p; const lo = Math.floor(pos); return o[lo] + (pos - lo) * ((o[lo + 1] ?? o[lo]) - o[lo]); };
  assert.equal(s.plano.eta?.maisMenosS, (q(0.75) - q(0.25)) / 2 * 2);
  assert.equal(s.plano.eta?.restanteS, mediana(ds) * 2);
});

test('qualidade-mortas-ausente-null: ausente ≠ 0; soma só os eventos que trazem mutacoes; rodadaMedia uma casa', () => {
  const sem = proj(P('T1', 'T2'), D([...ciclo('T1', 0, 10), ...ciclo('T2', 20, 30)]));
  assert.equal(sem.qualidade.mortas, null);
  assert.equal(sem.qualidade.rodadaMedia, 1);
  const com = proj(P('T1', 'T2', 'T3'), D([...ciclo('T1', 0, 10, { mutacoes: { total: 10, mortas: 7 } }), ...ciclo('T2', 20, 30, { mutacoes: { total: 5, mortas: 5 } }), ...ciclo('T3', 40, 50)]));
  assert.equal(com.qualidade.mortas, 12);
  const zero = proj(P('T1'), D(ciclo('T1', 0, 10, { mutacoes: { total: 3, mortas: 0 } })));
  assert.equal(zero.qualidade.mortas, 0); // 0 informado ≠ ausente
  assert.equal(proj(P('T1'), []).qualidade.rodadaMedia, null);
  // rodadas 1, 1, 2 ⇒ 1,3 (1,333…)
  const r2 = [ini(60, 'T3'), con(61, 'T3'), ini(62, 'T3', 'revisor'), ver(63, 'T3', false, 1, 1), ini(64, 'T3', 'correcao'), con(65, 'T3'), ini(66, 'T3', 'revisor'), ver(67, 'T3', true, 2), integ(68, 'T3')];
  const m = proj(P('T1', 'T2', 'T3'), D([...ciclo('T1', 0, 10), ...ciclo('T2', 20, 30), ...r2]));
  assert.equal(m.qualidade.rodadaMedia, 1.3);
  assert.equal(m.plano.rodadaMedia, 1.3);
});

// ---------------------------------------------------------------- validade do diário

test('diario-null-x-vazio: null (ilegível) ⇒ PAROU diario_invalido; [] (pasta ausente) ⇒ estado vazio sem PAROU', () => {
  const nulo = proj(P('T1', 'T2'), null);
  assert.equal(nulo.parar?.motivo, 'diario_invalido');
  assert.equal(nulo.parar?.chave, 'computado:diario_invalido');
  assert.equal(nulo.parar?.hora, '--:--');
  assert.deepEqual([nulo.plano.tasks, nulo.plano.feitas, nulo.plano.total, nulo.plano.eta, nulo.plano.rodadaMedia, nulo.plano.medianaS], [[], 0, 2, null, null, null]);
  assert.equal(nulo.parado, true);
  const vazio = proj(P('T1', 'T2'), []);
  assert.equal(vazio.parar, null);
  assert.equal(vazio.parado, false);
  assert.deepEqual(vazio.plano.tasks.map((t) => [t.estado, t.glifo]), [['pendente', '○'], ['pendente', '○']]);
  assert.deepEqual(vazio.depende, []);
  assert.equal(proj(P('T1'), { nao: 'lista' } as unknown as Evento[]).parar?.motivo, 'diario_invalido'); // não é lista: ilegível, nunca lança
});

test('diario-invalido-parar: ordem de arquivo, CI torto e task fora do plano dão PAROU diario_invalido, igual ao loop', () => {
  for (const [nome, evs] of [
    ['seq trocado', D([ini(0, 'T1', 'implementador'), con(1, 'T1')]).reverse()],
    ['ci verde torto', D([e(0, 'ci.resultado', { verde: 'sim' })])],
    ['task fora do plano', D([ini(0, 'ZZ')])],
    ['lixo na lista', [null as unknown as Evento]],
  ] as [string, Evento[]][]) {
    const s = proj(P('T1'), evs);
    assert.equal(s.parar?.motivo, 'diario_invalido', nome);
    assert.equal(s.parar?.texto, TABELA_PARAR.diario_invalido.texto, nome);
    assert.equal(s.depende[0].nivel, 'parar', nome);
    assert.equal(s.parado, true, nome);
  }
});

test('ci-verde-torto-diario-invalido: o loop pararia (loop.ts:164); o painel não deixa passar. Tasks válidas mantêm o estado, eta null', () => {
  const s = proj(P('T1', 'T2'), D([ini(0, 'T1'), e(5, 'ci.resultado', { verde: 'sim' })]));
  assert.equal(s.parar?.motivo, 'diario_invalido');
  assert.deepEqual(s.plano.tasks.map((t) => t.estado), ['implementando', 'pendente']);
  assert.equal(s.plano.eta, null);
  assert.equal(s.parar?.hora, '12:05'); // maior ts legível, nunca agoraMs
  // com 3 durações e diário de conteúdo inválido: eta null; mediana e rodadaMedia dos válidos seguem calculadas
  const tres = proj(P(...IDS), D([...tresFeitas([[0, 10], [20, 40], [50, 80]]), e(100, 'ci.resultado', { verde: 'sim' })]));
  assert.equal(tres.parar?.motivo, 'diario_invalido');
  assert.equal(tres.plano.eta, null);
  assert.equal(tres.plano.medianaS, 1200);
  assert.equal(tres.plano.rodadaMedia, 1);
  assert.equal(tres.plano.feitas, 3);
});

test('task-fora-do-plano-diario-invalido: task inválida sai de tasks mas conta em total; eta null; a válida mantém o estado', () => {
  const evs = D([ini(0, 'T1'), con(1, 'T2')]); // T2: task.concluida em pendente = transição inválida
  const s = proj(P('T1', 'T2'), evs);
  assert.equal(s.parar?.motivo, 'diario_invalido');
  assert.deepEqual(s.plano.tasks.map((t) => t.id), ['T1']);
  assert.equal(s.plano.total, 2);
  assert.equal(s.plano.eta, null);
  const fora = proj(P('T1'), D([ini(0, 'T1'), ini(1, 'ZZ')]));
  assert.equal(fora.parar?.motivo, 'diario_invalido');
  assert.deepEqual(fora.plano.tasks.map((t) => [t.id, t.estado]), [['T1', 'implementando']]);
});

test('seq-trocado-na-sessao-diario-invalido: o painel NÃO reordena por (sessao, seq): diverge do loop se reordenasse', () => {
  const evs = D([ini(0, 'T1'), con(1, 'T1')]);
  const trocado = [evs[1], evs[0]];
  assert.equal(proj(P('T1'), trocado).parar?.motivo, 'diario_invalido');
  assert.deepEqual(proj(P('T1'), trocado).plano.tasks, []);
});

test('ordem-de-chegada-nao-muda: intercalação diferente entre sessões (cada uma em seq crescente) ⇒ deepEqual', () => {
  const a = D([ini(0, 'T1', 'implementador', {}), con(2, 'T1'), ini(4, 'T1', 'revisor')]);
  const b = D([ini(1, 'T2', 'implementador'), con(3, 'T2'), parar(5, 'sem_progresso', {}, 'sB')].map((x, i) => ({ ...x, sessao: 'sB', seq: i + 1 })));
  const ordem1 = [...a, ...b];
  const ordem2 = [b[0], a[0], a[1], b[1], a[2], b[2]];
  const ordem3 = [...b, ...a];
  const base = proj(P('T1', 'T2'), ordem1);
  assert.deepEqual(proj(P('T1', 'T2'), ordem2), base);
  assert.deepEqual(proj(P('T1', 'T2'), ordem3), base);
  assert.equal(base.parar?.motivo, 'sem_progresso');
  assert.deepEqual(base.plano.tasks.map((t) => t.estado), ['em_revisao', 'concluida']);
});

// ---------------------------------------------------------------- PAROU

test('parar-sobrevive-sessao-nova: sessao.inicio, guarda.heartbeat, loop.pausa {negado} e producao.acesso não apagam o PAROU nem mudam a chave', () => {
  const antes = D([parar(0, 'sem_progresso')]);
  const depois = D([parar(0, 'sem_progresso'), e(1, 'sessao.inicio', {}, 's2'), e(2, 'guarda.heartbeat', {}, 's2'), e(3, 'loop.pausa', { negado: 'Bash' }, 's2'),
    e(4, 'producao.acesso', { ambiente: 'homolog', acao: 'leitura', alvo: 'x' }, 's2'), e(5, 'guarda.deny', {}, 's2')]);
  const a = proj(P('T1'), antes);
  const d = proj(P('T1'), depois);
  assert.equal(d.parar?.motivo, 'sem_progresso');
  assert.equal(d.parar?.chave, a.parar?.chave);
  assert.equal(d.parar?.chave, 'parar:s1:1');
  assert.equal(d.parar?.hora, '12:00');
  assert.equal(d.parado, true);
});

test('parar-chave-do-primeiro-da-sequencia: dois loop.parar com sessao.inicio entre eles ⇒ a chave é a do 1º; progresso entre eles ⇒ nova chave', () => {
  const dois = D([parar(0, 'sem_progresso'), e(1, 'sessao.inicio'), parar(2, 'sem_progresso')]);
  const s = proj(P('T1'), dois);
  assert.equal(s.parar?.chave, 'parar:s1:1');
  assert.equal(s.parar?.hora, '12:00'); // hora do 1º, não do último
  const limpa = D([parar(0, 'sem_progresso'), e(1, 'ci.resultado', { verde: true }), parar(2, 'sem_progresso')]);
  assert.equal(proj(P('T1'), limpa).parar?.chave, 'parar:s1:3');
  assert.equal(proj(P('T1'), limpa).parar?.hora, '12:02');
  const tres = D([parar(0, 'sem_progresso'), parar(1, 'sem_progresso'), e(2, 'sessao.inicio'), parar(3, 'ci_vermelho')]);
  const t = proj(P('T1'), tres);
  assert.equal(t.parar?.chave, 'parar:s1:1');
  assert.equal(t.parar?.motivo, 'ci_vermelho'); // o motivo é o do último
});

test('parar-entrega-inicio-limpa: entrega.inicio depois do loop.parar apaga o PAROU', () => {
  const s = proj(P('T1'), D([parar(0, 'smoke'), e(1, 'entrega.inicio', { politica: 'continua' })]));
  assert.equal(s.parar, null);
  assert.deepEqual(s.depende, []);
  assert.equal(s.parado, false);
});

test('painel-parar-segue-depois-de-aprendizado: aprendizado e aprendizado.nada fecham a pendência do loop.parar mas NÃO apagam o PAROU (REQ-APR-2, D-5)', () => {
  const apr = { tipo: 'E', status: 'M', gatilho: { sessao: 's1', seq: 1 }, evidencia: { fonte: 'docs/x.md', numero: 3 }, regra: 'confira antes de pousar', entra_em: ['spec'] };
  for (const [tipo, dados] of [['aprendizado.nada', { gatilho: { sessao: 's1', seq: 1 }, motivo: 'sem lição' }], ['aprendizado', apr]] as [TipoEvento, unknown][]) {
    const s = proj(P('T1'), D([parar(0, 'nao_conseguiu', { task: 'T1' }), e(1, tipo, dados)]));
    assert.equal(s.parar?.motivo, 'nao_conseguiu', tipo);
    assert.equal(s.parar?.chave, 'parar:s1:1', tipo);
    assert.equal(s.parar?.hora, '12:00', tipo);
    assert.equal(s.parado, true, tipo);
  }
  // o que limpa continua limpando: progresso de task e entrega.inicio
  assert.equal(proj(P('T1'), D([parar(0, 'nao_conseguiu', { task: 'T1' }), e(1, 'ci.resultado', { verde: true })])).parar, null);
  assert.equal(proj(P('T1'), D([parar(0, 'smoke'), e(1, 'aprendizado.nada', { gatilho: { sessao: 's1', seq: 1 }, motivo: 'm' }), e(2, 'entrega.inicio', { politica: 'continua' })])).parar, null);
});

test('parar-some-apos-liberar: PAROU por teto_rodadas liberado pelo dono (task.reaberta dono) volta a "depende de você" sem PAROU residual', () => {
  const noTeto = ATE.no_teto;
  const parado = proj(P('T1'), D([...noTeto, parar(10, 'teto_rodadas', { task: 'T1' })]));
  assert.equal(parado.parar?.motivo, 'teto_rodadas');
  assert.equal(parado.depende[0].nivel, 'parar');
  const liberado = proj(P('T1'), D([...noTeto, parar(10, 'teto_rodadas', { task: 'T1' }), e(11, 'task.reaberta', { task: 'T1', origem: 'dono' })]));
  assert.equal(liberado.parar, null);
  assert.equal(liberado.parado, false);
  assert.equal(liberado.depende.some((d) => d.nivel === 'parar'), false);
  assert.equal(liberado.plano.tasks[0].estado, 'pendente');
});

test('parar-motivo-desconhecido-diario-invalido: motivo fora de MotivoParar ou dados não objeto ⇒ diario_invalido, nunca some', () => {
  for (const dados of [{ motivo: 'xyz' }, 'x', null, { motivo: 42 }, {}, { motivo: '__proto__' }, { motivo: 'constructor' }]) {
    const s = proj(P('T1'), D([e(0, 'loop.parar', dados)]));
    assert.equal(s.parar?.motivo, 'diario_invalido', JSON.stringify(dados));
    assert.equal(s.parar?.chave, 'parar:s1:1', JSON.stringify(dados));
    assert.equal(s.parar?.texto, TABELA_PARAR.diario_invalido.texto);
  }
});

test('tabela-parar-11-motivos: chaves = MotivoParar; todo comando ∈ {liberar <task>} ou null; cada motivo projeta o texto da tabela', () => {
  const esperadas: MotivoParar[] = ['teto_rodadas', 'ci_vermelho', 'teto_tokens', 'sem_pouso', 'sem_progresso', 'diario_invalido', 'nao_conseguiu', 'smoke', 'rollback', 'janela_ausente', 'bloqueio_guarda'];
  assert.deepEqual(Object.keys(TABELA_PARAR).sort(), [...esperadas].sort());
  for (const m of esperadas) {
    assert.ok(TABELA_PARAR[m].texto.length > 0, m);
    assert.ok(TABELA_PARAR[m].acoes.length >= 1, m);
    for (const a of TABELA_PARAR[m].acoes) {
      assert.ok(a.comando === null || a.comando === '/gabarito-mestre:liberar <task>', `${m}: ${a.comando}`);
      assert.ok(a.rotulo.length > 0, m);
    }
  }
  assert.deepEqual(TABELA_PARAR.teto_rodadas.acoes, [{ rotulo: 'aprovar', comando: '/gabarito-mestre:liberar <task>' }, { rotulo: 'recusar: deixe a task parada e emende a spec', comando: null }]);
  assert.equal(TABELA_PARAR.ci_vermelho.texto, 'CI vermelho 2× depois da última integração');
  assert.equal(TABELA_PARAR.teto_tokens.texto, 'teto de tokens da entrega');
  assert.deepEqual(TABELA_PARAR.teto_tokens.acoes, [{ rotulo: 'aumente o teto de tokens nas configurações ou encerre a entrega', comando: null }]); // GM-14 T17: REQ-LNG-1
  assert.deepEqual(TABELA_PARAR.ci_vermelho.acoes, [{ rotulo: 'veja o CI, corrija ou peça a correção, e diga ao loop para seguir', comando: null }]);
  assert.deepEqual(TABELA_PARAR.sem_pouso.acoes, [{ rotulo: 'digite uma mensagem para retomar pelo diário', comando: null }]);
  assert.deepEqual(TABELA_PARAR.sem_progresso.acoes, [{ rotulo: 'leia o diário e diga ao loop o que fazer', comando: null }]);
  assert.deepEqual(TABELA_PARAR.nao_conseguiu.acoes, [{ rotulo: 'leia o diário e diga ao loop o que fazer', comando: null }]);
  assert.deepEqual(TABELA_PARAR.diario_invalido.acoes, [{ rotulo: 'confira o diário; nada segue até ele ser válido', comando: null }]);
  assert.equal(TABELA_PARAR.sem_pouso.texto, 'o pouso automático falhou');
  assert.equal(TABELA_PARAR.sem_progresso.texto, '3 paradas sem progresso');
  assert.equal(TABELA_PARAR.diario_invalido.texto, 'diário fora da tabela de transições');
  assert.equal(TABELA_PARAR.nao_conseguiu.texto, 'sem próxima ação e sem agente vivo');
  assert.equal(TABELA_PARAR.smoke.texto, 'a verificação em produção falhou e a versão anterior voltou');
  assert.equal(TABELA_PARAR.rollback.texto, 'a volta à versão anterior falhou: produção em estado desconhecido');
  assert.equal(TABELA_PARAR.janela_ausente.texto, 'entrega exige produção sem janela ou comandos');
  assert.deepEqual(TABELA_PARAR.janela_ausente.acoes, [{ rotulo: 'declare a janela e os comandos de entrega na configuração de origem', comando: null }]);
  assert.deepEqual(TABELA_PARAR.smoke.acoes, [{ rotulo: 'confira produção e a causa antes de nova entrega', comando: null }]);
  assert.deepEqual(TABELA_PARAR.rollback.acoes, [{ rotulo: 'aja em produção agora', comando: null }]);
  for (const m of esperadas.filter((x) => x !== 'teto_rodadas')) {
    const s = proj(P('T1'), D([e(0, 'loop.parar', { motivo: m })]));
    assert.equal(s.parar?.motivo, m);
    assert.equal(s.parar?.texto, TABELA_PARAR[m].texto, m);
    assert.deepEqual(s.parar?.acoes, TABELA_PARAR[m].acoes, m);
    assert.deepEqual(s.depende[0], { nivel: 'parar', motivo: TABELA_PARAR[m].texto, acoes: TABELA_PARAR[m].acoes }, m);
  }
  // a projeção devolve cópia: mexer no estado não mexe na tabela
  const s = proj(P('T1'), D([e(0, 'loop.parar', { motivo: 'smoke' })]));
  s.parar?.acoes.push({ rotulo: 'x', comando: null });
  assert.equal(TABELA_PARAR.smoke.acoes.length, 1);
});

// GM-23 T5 (REQ-TETO-4, S17, MINOR 1 da Sombra; MT4-b: motivo sem entrada na tabela ⇒ cai): o PAROU do bloqueio por regra não diz "agente morto" e fala em linguagem natural
test('painel-parar-bloqueio-texto: o loop.parar bloqueio_guarda projeta o texto da tabela, sem comando, sem marca técnica e sem o texto do agente morto', () => {
  const s = proj(P('T1'), D([e(0, 'loop.parar', { motivo: 'bloqueio_guarda', task: 'T1' })]));
  assert.equal(s.parar?.motivo, 'bloqueio_guarda');
  assert.equal(s.parar?.texto, 'uma regra de segurança barrou o agente desta tarefa');
  assert.deepEqual(s.parar?.acoes, [{ rotulo: 'se barrou a correção, a decisão é do dono: reescrever o comando, adiar ou cortar a tarefa; se barrou a implementação, o orquestrador assume a parte barrada', comando: null }]);
  assert.notEqual(s.parar?.texto, TABELA_PARAR.nao_conseguiu.texto);
  assert.doesNotMatch(String(s.parar?.texto), /agente vivo|morto|bloqueio_guarda|task\.bloqueada/i);
  assert.deepEqual(s.depende[0], { nivel: 'parar', motivo: TABELA_PARAR.bloqueio_guarda.texto, acoes: TABELA_PARAR.bloqueio_guarda.acoes });
  // motivo sem entrada na tabela não vira texto vazio: cai no diário inválido (cláusula negativa)
  assert.equal(proj(P('T1'), D([e(0, 'loop.parar', { motivo: 'bloqueio_guard' })])).parar?.motivo, 'diario_invalido');
});

test('teto-task-fora-do-plano-usa-no-teto (teto-rodadas-comando-so-de-task-do-plano): usa dados.task se for id do plano; senão a 1ª no_teto; nenhuma ⇒ ação sem comando', () => {
  const dois = (id: string) => ATE.no_teto.map((x) => ({ ...x, dados: { ...(x.dados as object), task: id } }));
  const comTask = proj(P('T1', 'T2'), D([...dois('T2'), parar(20, 'teto_rodadas', { task: 'T2' })]));
  assert.equal(comTask.parar?.texto, 'teto de rodadas de review em T2');
  assert.deepEqual(comTask.parar?.acoes[0], { rotulo: 'aprovar', comando: '/gabarito-mestre:liberar T2' });
  assert.deepEqual(comTask.parar?.acoes[1], { rotulo: 'recusar: deixe a task parada e emende a spec', comando: null });
  // task do diário fora do plano / com texto perigoso: nenhum texto do diário vira comando
  for (const ruim of ['T9; rm -rf ~', 'ZZ', 42, undefined, null]) {
    const s = proj(P('T1', 'T2'), D([...dois('T1'), parar(20, 'teto_rodadas', { task: ruim })]));
    assert.equal(s.parar?.texto, 'teto de rodadas de review em T1', String(ruim));
    assert.deepEqual(s.parar?.acoes[0], { rotulo: 'aprovar', comando: '/gabarito-mestre:liberar T1' }, String(ruim));
    assert.equal(JSON.stringify(s).includes('rm -rf'), false);
  }
  // nenhuma task em no_teto ⇒ nunca <task> nem comando inventado
  const nenhuma = proj(P('T1', 'T2'), D([parar(0, 'teto_rodadas', { task: 'T9; rm -rf ~' })]));
  assert.deepEqual(nenhuma.parar?.acoes[0], { rotulo: 'liberar: task não identificada; leia o diário', comando: null });
  assert.equal(nenhuma.parar?.texto.includes('<task>'), false);
  assert.equal(JSON.stringify(nenhuma).includes('<task>'), false);
});

test('parar-por-decisao-de-entrega: decisaoEntrega parar vira PAROU com chave computada e hora do maior ts; o loop.parar vigente vence', () => {
  const evs = D([ini(0, 'T1'), con(30, 'T1')]);
  const s = proj(P('T1'), evs, { decisaoEntrega: { tipo: 'parar', motivo: 'smoke' } });
  assert.equal(s.parar?.motivo, 'smoke');
  assert.equal(s.parar?.chave, 'computado:entrega:smoke');
  assert.equal(s.parar?.hora, '12:30');
  assert.equal(s.parar?.texto, TABELA_PARAR.smoke.texto);
  assert.equal(proj(P('T1'), [], { decisaoEntrega: { tipo: 'parar', motivo: 'rollback' } }).parar?.hora, '--:--');
  const dois = proj(P('T1'), D([parar(0, 'rollback')]), { decisaoEntrega: { tipo: 'parar', motivo: 'rollback' } });
  assert.equal(dois.parar?.chave, 'parar:s1:1'); // vale o vigente
  assert.equal(dois.depende.filter((d) => d.nivel === 'parar').length, 1);
  const vence = proj(P('T1'), D([parar(0, 'ci_vermelho')]), { decisaoEntrega: { tipo: 'parar', motivo: 'smoke' } });
  assert.equal(vence.parar?.motivo, 'ci_vermelho');
});

test('hora-parar-sem-evento-nao-e-agora: a hora do PAROU não anda com agoraMs', () => {
  const evs = D([e(5, 'ci.resultado', { verde: 'x' })]);
  const a = proj(P('T1'), evs, { agoraMs: AGORA });
  const b = proj(P('T1'), evs, { agoraMs: AGORA + 3_600_000 });
  assert.equal(a.parar?.hora, '12:05');
  assert.equal(b.parar?.hora, '12:05');
  assert.equal(proj(P('T1'), null, { agoraMs: AGORA }).parar?.hora, '--:--');
  assert.equal(proj(P('T1'), null, { agoraMs: AGORA + 3_600_000 }).parar?.hora, '--:--');
  const vigA = proj(P('T1'), D([parar(7)]), { agoraMs: AGORA });
  const vigB = proj(P('T1'), D([parar(7)]), { agoraMs: AGORA + 7_200_000 });
  assert.equal(vigA.parar?.hora, '12:07');
  assert.equal(vigB.parar?.hora, '12:07');
  assert.equal(proj(P('T1'), D([parar(7)]), { agoraMs: Date.parse('2026-11-10T09:00:00Z') }).parar?.hora, '09/11 12:07'); // outro dia civil: dd/mm
});

test('parar-campos: emVoo e alteracoes (rodapé) acompanham o PAROU', () => {
  const evs = D([ini(0, 'T1'), ini(0, 'T2'), con(1, 'T2'), parar(5, 'sem_progresso'), e(6, 'producao.acesso', { ambiente: 'prod', acao: 'escrita', alvo: 'db' }, 's2')]);
  const s = proj(P('T1', 'T2', 'T3'), evs);
  assert.deepEqual(s.parar?.emVoo, ['T1']); // T2 está concluida (espera revisor): não está "em voo"
  assert.equal(s.parar?.alteracoes, 1);
  assert.equal(s.parar?.alteracoes, s.rodape.prod.alteracoes);
});

test('emvoo-do-diario-sem-mod: emVoo vem do diário (implementando, em_revisao, corrigindo, na ordem do plano), com agentes null, [] ou cheio', () => {
  const t = (id: string, itens: Item[]) => itens.map((x) => ({ ...x, dados: { ...(x.dados as object), task: id } }));
  const evs = D([...t('T3', ATE.implementando), ...t('T1', ATE.em_revisao), ...t('T4', ATE.corrigindo), ...t('T2', ATE.concluida), parar(50, 'sem_progresso')]);
  const plano = P('T1', 'T2', 'T3', 'T4', 'T5');
  for (const agentes of [null, [], [vivo('T3 implementador')]] as (AgenteVivo[] | null)[]) {
    assert.deepEqual(proj(plano, evs, { agentes: agentes as AgenteVivo[] }).parar?.emVoo, ['T1', 'T3', 'T4']);
  }
});

// ---------------------------------------------------------------- depende de você

test('spec-aguardando-sha-antigo: specSha sem spec.aprovada com esse sha ⇒ aguardando; sha antigo não vale; só hex minúsculo de 64', () => {
  const item = { nivel: 'dono', motivo: 'spec aguardando aprovação', acoes: [{ rotulo: 'aprovar a spec', comando: '/gabarito-mestre:aprovar' }] };
  assert.deepEqual(proj(P('T1'), [], { specSha: SHA_A }).depende, [item]);
  const antigo = D([e(0, 'spec.aprovada', { spec: 'docs/x.md', sha256: SHA_B })]);
  assert.deepEqual(proj(P('T1'), antigo, { specSha: SHA_A }).depende, [item]);
  assert.deepEqual(proj(P('T1'), D([e(0, 'spec.aprovada', { spec: 'x', sha256: SHA_A })]), { specSha: SHA_A }).depende, []);
  assert.deepEqual(proj(P('T1'), D([e(0, 'spec.aprovada', { spec: 'x', sha256: SHA_B }), e(1, 'spec.aprovada', { spec: 'x', sha256: SHA_A })]), { specSha: SHA_A }).depende, []);
  // T54 (emenda 54): o aceito é o ÚLTIMO (a aprovação nova reinicia a cadeia); voltar ao conteúdo antigo é spec nova para o dono
  assert.deepEqual(proj(P('T1'), D([e(0, 'spec.aprovada', { spec: 'x', sha256: SHA_A }), e(1, 'spec.aprovada', { spec: 'x', sha256: SHA_B })]), { specSha: SHA_A }).depende, [item]);
  assert.deepEqual(proj(P('T1'), [], { specSha: null }).depende, []);
  // maiúsculas ou 63 caracteres: aguardando
  for (const torto of [SHA_A.toUpperCase(), 'a'.repeat(63)]) {
    assert.deepEqual(proj(P('T1'), D([e(0, 'spec.aprovada', { spec: 'x', sha256: torto })]), { specSha: torto }).depende, [item], torto);
    assert.deepEqual(proj(P('T1'), D([e(0, 'spec.aprovada', { spec: 'x', sha256: torto })]), { specSha: SHA_A }).depende, [item], torto);
  }
  // diário não válido: a spec ainda sai, depois do Parar
  const inv = proj(P('T1'), null, { specSha: SHA_A });
  assert.deepEqual(inv.depende.map((d) => d.nivel), ['parar', 'dono']);
});

const prop = (t: number, seq: number, req = 'REQ-PNL-5'): Item => ({ t, tipo: 'emenda.proposta', sessao: 'emendas', seq, dados: { req, diff: 'd', fato: 'f', alternativa: 'a', evidencia: 'e', causa: 'tecnica' } });

test('emenda-tem-comando: emenda aberta ⇒ aprovar e rejeitar com o seq da proposta', () => {
  const s = proj(P('T1'), D([prop(0, 7, 'REQ-PNL-5')]));
  assert.deepEqual(s.depende, [{
    nivel: 'dono', motivo: 'emenda #7 em REQ-PNL-5',
    acoes: [{ rotulo: 'aprovar', comando: '/gabarito-mestre:emenda aprovar 7' }, { rotulo: 'rejeitar', comando: '/gabarito-mestre:emenda rejeitar 7' }],
  }]);
  // julgada (aprovada ou rejeitada) sai
  const julgada = D([prop(0, 7), e(1, 'emenda.rejeitada', { proposta_seq: 7, origem: 'dono' }, 'sd')]);
  assert.deepEqual(proj(P('T1'), julgada).depende, []);
});

test('painel-emenda-task-rotulo: emenda aberta de âncora de task diz "em task:T6", nunca "em undefined"', () => {
  const propTask = (t: number, seq: number): Item => ({ t, tipo: 'emenda.proposta', sessao: 'emendas', seq, dados: { task: 'T6', diff: 'd', fato: 'f', alternativa: 'a', evidencia: 'e', causa: 'tecnica' } });
  const s = proj(P('T1'), D([propTask(0, 4)]));
  assert.deepEqual(s.depende, [{
    nivel: 'dono', motivo: 'emenda #4 em task:T6',
    acoes: [{ rotulo: 'aprovar', comando: '/gabarito-mestre:emenda aprovar 4' }, { rotulo: 'rejeitar', comando: '/gabarito-mestre:emenda rejeitar 4' }],
  }]);
  assert.equal(JSON.stringify(s.depende).includes('undefined'), false);
});

test('emenda-3-e-mais-n: até 3 emendas (seq crescente) e depois "e mais N emenda(s) aberta(s)" sem comando', () => {
  const s = proj(P('T1'), D([prop(0, 1), prop(1, 2), prop(2, 3), prop(3, 4), prop(4, 5)]));
  assert.deepEqual(motivos(s), ['emenda #1 em REQ-PNL-5', 'emenda #2 em REQ-PNL-5', 'emenda #3 em REQ-PNL-5', 'e mais 2 emenda(s) aberta(s)']);
  assert.deepEqual(s.depende[3], { nivel: 'dono', motivo: 'e mais 2 emenda(s) aberta(s)', acoes: [] });
  assert.deepEqual(motivos(proj(P('T1'), D([prop(0, 1), prop(1, 2), prop(2, 3)]))), ['emenda #1 em REQ-PNL-5', 'emenda #2 em REQ-PNL-5', 'emenda #3 em REQ-PNL-5']);
});

test('emenda-excedente-sem-comando: nenhum comando inventado no item "e mais N"', () => {
  const s = proj(P('T1'), D([1, 2, 3, 4, 5, 6].map((n) => prop(n, n))));
  const extra = s.depende[s.depende.length - 1];
  assert.equal(extra.motivo, 'e mais 3 emenda(s) aberta(s)');
  assert.deepEqual(extra.acoes, []);
});

test('pausado-retomar: entrada.pausado ⇒ item com /gabarito retomar; parado sem PAROU', () => {
  const s = proj(P('T1'), [], { pausado: true });
  assert.deepEqual(s.depende, [{ nivel: 'dono', motivo: 'loop pausado', acoes: [{ rotulo: 'retomar', comando: '/gabarito retomar' }] }]);
  assert.equal(s.parado, true);
  assert.equal(s.parar, null);
  assert.equal(proj(P('T1'), [], { pausado: false }).parado, false);
});

test('devolvida-acende-e-inicio-apaga: entrega.devolvida sem entrega.inicio posterior ⇒ node <plugin>/…/entrega.mjs executar; inicio apaga; nova devolvida acende', () => {
  const dev = (t: number, motivo = 'executar negado no modo auto'): Item => e(t, 'entrega.devolvida', { motivo });
  const item = { nivel: 'dono', motivo: 'deploy devolvido ao dono: executar negado no modo auto', acoes: [{ rotulo: 'executar', comando: 'node <plugin>/gates/scripts/entrega.mjs executar --entrega GM-12' }] };
  assert.deepEqual(proj(P('T1'), D([dev(0)])).depende, [item]);
  assert.deepEqual(proj(P('T1'), D([dev(0), e(1, 'entrega.inicio', { politica: 'continua' })])).depende, []);
  assert.deepEqual(proj(P('T1'), D([dev(0), e(1, 'entrega.inicio', { politica: 'continua' }), dev(2)])).depende, [item]);
  assert.equal(proj(P('T1'), D([dev(0)]), { entregaId: 'GM-99' }).depende[0].acoes[0].comando, 'node <plugin>/gates/scripts/entrega.mjs executar --entrega GM-99');
  // motivo comprido é cortado (nada de 200 caracteres no topo)
  const longo = proj(P('T1'), D([dev(0, 'x'.repeat(200))])).depende[0].motivo;
  assert.ok(longo.startsWith('deploy devolvido ao dono: xxx') && longo.endsWith('…') && longo.length < 100, longo);
  // controle vira espaço
  assert.equal(proj(P('T1'), D([dev(0, 'a\x1b[31mb\nc')])).depende[0].motivo.includes('\x1b'), false);
});

test('devolvida-forma-invalida-apagada: motivo vazio ou não texto não acende; só ordena', () => {
  for (const dados of [{ motivo: '' }, { motivo: '   ' }, { motivo: 7 }, {}, 'x', null]) {
    assert.deepEqual(proj(P('T1'), D([e(0, 'entrega.devolvida', dados)])).depende, [], JSON.stringify(dados));
  }
  // com diário fora de ordem a devolvida não acende (exige ordenar); o PAROU cobre
  const fora = D([e(0, 'entrega.devolvida', { motivo: 'm' }), e(1, 'sessao.inicio')]).reverse();
  assert.deepEqual(proj(P('T1'), fora).depende.map((d) => d.nivel), ['parar']);
});

test('subir-sem-devolvida-nao-acende: subir, agendar, esperar e entregue não viram item', () => {
  for (const d of [{ tipo: 'subir' }, { tipo: 'agendar', quando: '2026-11-10T09:00:00.000Z' }, { tipo: 'esperar', motivo: 'homolog' }, { tipo: 'entregue' }, null] as EntradaPainel['decisaoEntrega'][]) {
    assert.deepEqual(proj(P('T1'), [], { decisaoEntrega: d }).depende, [], JSON.stringify(d));
    assert.equal(proj(P('T1'), [], { decisaoEntrega: d }).parar, null);
  }
});

test('release-pr-merge-base: release_pr ⇒ "merge da release para <base da decisão>" sem comando; entrada.base não vale', () => {
  const s = proj(P('T1'), [], { decisaoEntrega: { tipo: 'release_pr', base: 'develop' }, base: 'main' });
  assert.deepEqual(s.depende, [{ nivel: 'dono', motivo: 'merge da release para develop', acoes: [{ rotulo: 'faça o merge da release', comando: null }] }]);
  assert.equal(s.parado, false);
});

test('release-base-da-decisao: a base do merge é a da decisão (já passou por BASE_RE), nunca a de entrada.base', () => {
  assert.equal(proj(P('T1'), [], { decisaoEntrega: { tipo: 'release_pr', base: 'release/2' }, base: 'main' }).depende[0].motivo, 'merge da release para release/2');
  assert.equal(proj(P('T1'), [], { decisaoEntrega: { tipo: 'release_pr', base: 'main' }, base: 'develop' }).depende[0].motivo, 'merge da release para main');
});

test('depende-ordem-fixa: Parar, spec, emenda(s), pausa, devolvida, release', () => {
  const evs = D([parar(0, 'ci_vermelho'), e(1, 'entrega.devolvida', { motivo: 'm' }, 's2'), prop(2, 1)]);
  const s = proj(P('T1'), evs, { specSha: SHA_A, pausado: true, decisaoEntrega: { tipo: 'release_pr', base: 'main' } });
  assert.deepEqual(motivos(s), [TABELA_PARAR.ci_vermelho.texto, 'spec aguardando aprovação', 'emenda #1 em REQ-PNL-5', 'loop pausado', 'deploy devolvido ao dono: m', 'merge da release para main']);
  assert.deepEqual(s.depende.map((d) => d.nivel), ['parar', 'dono', 'dono', 'dono', 'dono', 'dono']);
  assert.deepEqual(dependeDeVoce(P('T1'), evs, entrada({ specSha: SHA_A, pausado: true, decisaoEntrega: { tipo: 'release_pr', base: 'main' } })), s.depende);
});

// ---------------------------------------------------------------- rodapé

test('prod-alteracoes-so-escrita-prod: leitura em prod não é alteração; escrita e execução em prod e operacao.destrutiva em prod são', () => {
  const pa = (ambiente: string, acao: string) => e(0, 'producao.acesso', { ambiente, acao, alvo: 'db' });
  const evs = D([pa('prod', 'leitura'), pa('prod', 'leitura'), pa('prod', 'escrita'), pa('prod', 'execucao'), e(5, 'operacao.destrutiva', { ambiente: 'prod', acao: 'escrita', alvo: 'db' })]);
  const s = proj(P('T1'), evs);
  assert.deepEqual(s.rodape.prod, { leituras: 2, alteracoes: 3 });
});

test('alteracoes-homolog-fora: homolog e desconhecido não entram em nenhuma das duas contagens', () => {
  const evs = D([
    e(0, 'producao.acesso', { ambiente: 'homolog', acao: 'escrita', alvo: 'x' }), e(1, 'producao.acesso', { ambiente: 'homolog', acao: 'leitura', alvo: 'x' }),
    e(2, 'operacao.destrutiva', { ambiente: 'homolog', acao: 'escrita', alvo: 'x' }), e(3, 'producao.acesso', { ambiente: 'desconhecido', acao: 'escrita', alvo: 'x' }),
  ]);
  assert.deepEqual(proj(P('T1'), evs).rodape.prod, { leituras: 0, alteracoes: 0 });
});

test('alteracoes-conta-entrega-inicio: cada entrega.inicio é uma alteração em produção (a entrega só grava producao.acesso no rollback)', () => {
  const evs = D([e(0, 'entrega.inicio', { politica: 'continua' }), e(10, 'entrega.inicio', { politica: 'janela' })]);
  assert.deepEqual(proj(P('T1'), evs).rodape.prod, { leituras: 0, alteracoes: 2 });
});

test('prod-contagem-vale-com-diario-invalido: as contagens varrem sem ordenar', () => {
  const evs = D([e(0, 'producao.acesso', { ambiente: 'prod', acao: 'leitura', alvo: 'x' }), e(1, 'producao.acesso', { ambiente: 'prod', acao: 'escrita', alvo: 'x' }), e(2, 'ci.resultado', { verde: 'x' })]);
  const s = proj(P('T1'), evs);
  assert.equal(s.parar?.motivo, 'diario_invalido');
  assert.deepEqual(s.rodape.prod, { leituras: 1, alteracoes: 1 });
  assert.deepEqual(proj(P('T1'), [evs[1], evs[0], null as unknown as Evento]).rodape.prod, { leituras: 1, alteracoes: 1 }); // fora de ordem e com lixo
});

test('execucoes-hoje-fuso: ci.resultado com verde booleano na data civil de agora, no fuso; ci.verde = o último booleano', () => {
  const ci = (iso: string, verde: unknown, sessao: string, seq: number, alvo?: string): Evento =>
    ({ seq, ts: iso, autor: 't', sessao, agente: 'a', tipo: 'ci.resultado', dados: { verde, ...(alvo ? { alvo } : {}) }, hash_anterior: null }) as unknown as Evento;
  const evs = [ci('2026-11-09T01:30:00.000Z', true, 's1', 1), ci('2026-11-09T12:00:00.000Z', false, 's1', 2), ci('2026-11-09T13:00:00.000Z', true, 's1', 3, 'homolog')];
  const utc = proj(P('T1'), evs, { agoraMs: Date.parse('2026-11-09T15:00:00Z'), fuso: 'UTC' });
  assert.equal(utc.rodape.ci.execucoesHoje, 3);
  assert.equal(utc.rodape.ci.verde, true); // o último, de qualquer alvo
  const sp = proj(P('T1'), evs, { agoraMs: Date.parse('2026-11-09T15:00:00Z'), fuso: 'America/Sao_Paulo' });
  assert.equal(sp.rodape.ci.execucoesHoje, 2); // 01:30Z é 22:30 de 08/11 em SP
  assert.equal(proj(P('T1'), evs, { agoraMs: Date.parse('2026-11-10T15:00:00Z') }).rodape.ci.execucoesHoje, 0);
  // "hoje" é a data civil de agora NO FUSO: 01:30Z de 10/11 ainda é 09/11 em São Paulo (os de 12:00Z e 13:00Z de 09/11 contam; o de 01:30Z de 09/11 é 08/11 lá)
  assert.equal(proj(P('T1'), evs, { agoraMs: Date.parse('2026-11-10T01:30:00Z'), fuso: 'America/Sao_Paulo' }).rodape.ci.execucoesHoje, 2);
  assert.equal(proj(P('T1'), evs, { agoraMs: Date.parse('2026-11-10T01:30:00Z'), fuso: 'UTC' }).rodape.ci.execucoesHoje, 0);
  assert.equal(proj(P('T1'), []).rodape.ci.verde, null);
  assert.deepEqual(proj(P('T1'), []).rodape.ci, { verde: null, execucoesHoje: 0 });
  const torto = [ci('2026-11-09T01:30:00.000Z', true, 's1', 1), ci('2026-11-09T02:30:00.000Z', 'sim', 's1', 2)];
  const t = proj(P('T1'), torto);
  assert.equal(t.rodape.ci.verde, true); // o 'sim' não é booleano: ignorado
  assert.equal(t.rodape.ci.execucoesHoje, 1);
  const falso = proj(P('T1'), [ci('2026-11-09T02:30:00.000Z', false, 's1', 1)]);
  assert.equal(falso.rodape.ci.verde, false);
});

// ---------------------------------------------------------------- atenção técnica

const consulta = (t: number, n: number): Item => e(t, 'sombra.consulta', { pergunta_hash: n.toString(16).padStart(64, '0'), req: 'REQ-PNL-1' });

test('atencao-segunda-rodada-ci-teto: os três textos fixos', () => {
  const dois = proj(P('T1'), D(ATE.reprovada));
  assert.deepEqual(dois.atencao, ['T1 na 2ª rodada de review']);
  for (const k of ['corrigindo', 'em_revisao'] as const) assert.deepEqual(proj(P('T1'), D([...ATE.corrigindo, ...(k === 'em_revisao' ? [con(5, 'T1'), ini(6, 'T1', 'revisor')] : [])])).atencao, ['T1 na 2ª rodada de review'], k);
  assert.deepEqual(proj(P('T1'), D(ATE.concluida)).atencao, []); // 1ª rodada
  assert.deepEqual(proj(P('T1'), D(ATE.aprovada)).atencao, []);
  assert.deepEqual(proj(P('T1'), D([e(0, 'ci.resultado', { verde: false })])).atencao, ['CI vermelho 1× depois do último verde']);
  // GM-15 T36 (emenda 22 l.5): o teto de consultas à Sombra saiu: nenhuma quantidade de consultas vira atenção, mesmo com `tetoSombra` pequeno na entrada (ignorado)
  assert.deepEqual(proj(P('T1'), D([consulta(0, 1), consulta(1, 2), consulta(2, 3)]), { tetoSombra: 2 }).atencao, []);
  const mistas = D([consulta(0, 1), e(1, 'sombra.consulta', { pergunta_hash: 'curto', req: 'REQ-PNL-1' }), e(2, 'sombra.consulta', { pergunta_hash: SHA_A }), consulta(3, 2), e(4, 'decisao.sombra', {})]);
  assert.equal(contarConsultas(mistas), 2);
  assert.deepEqual(proj(P('T1'), mistas, { tetoSombra: 1 }).atencao, []);
  const tudo = proj(P('T1'), D([...ATE.reprovada, e(10, 'ci.resultado', { verde: false }), consulta(11, 1), consulta(12, 2)]), { tetoSombra: 1 });
  assert.deepEqual(tudo.atencao, ['T1 na 2ª rodada de review', 'CI vermelho 1× depois do último verde']);
});

// ── GM-15 T36 (emenda 24 m.3): "N decisões da Sombra desde a sua última resposta" ──────────────────────────────────────────────────────────────
const decSombra = (t: number, req = 'REQ-PNL-5', resposta = 'seguir') => e(t, 'decisao.sombra', { pergunta_hash: SHA_A, req, resposta, arquivo: 'sombra.md', pergunta_enviesada: false, fontes: ['spec:1'] });
const reabSombra = (t: number, task = 'T1') => e(t, 'task.reaberta', { task, origem: 'sombra', hash: 'e'.repeat(64) });
const respostaDono = (t: number) => e(t, 'dono.resposta', { pergunta: 's1:1', rotulo: 'agora não' });
const linhaSombra = (est: EstadoPainel) => est.atencao.filter((x) => /da Sombra desde a sua última resposta/.test(x));

test('painel-n-decisoes-sombra-desde-resposta: N = decisao.sombra + task.reaberta(sombra) depois do último evento do dono; singular com 1; antes da resposta do dono não conta', () => {
  assert.deepEqual(linhaSombra(proj(P('T1'), D([decSombra(0), decSombra(1), reabSombra(2)]))), ['3 decisões da Sombra desde a sua última resposta']);
  assert.deepEqual(linhaSombra(proj(P('T1'), D([decSombra(0)]))), ['1 decisão da Sombra desde a sua última resposta']);
  // só depois do último evento do dono: a resposta (por opção), o comando de task e o julgamento de emenda do dono zeram a contagem
  assert.deepEqual(linhaSombra(proj(P('T1'), D([decSombra(0), decSombra(1), respostaDono(2), decSombra(3)]))), ['1 decisão da Sombra desde a sua última resposta']);
  assert.deepEqual(linhaSombra(proj(P('T1'), D([decSombra(0), e(1, 'task.reaberta', { task: 'T1', origem: 'dono' }, 'dono'), reabSombra(2, 'T2')]))), ['1 decisão da Sombra desde a sua última resposta'], 'liberação do dono');
  assert.deepEqual(linhaSombra(proj(P('T1'), D([decSombra(0), e(1, 'emenda.rejeitada', { proposta_seq: 1, origem: 'dono' }, 'dono')]))), [], 'julgamento de emenda do dono');
  // liberação da Sombra de outra origem (retomada) e decisão de forma inválida não contam
  assert.deepEqual(linhaSombra(proj(P('T1'), D([e(0, 'task.reaberta', { task: 'T1', origem: 'retomada' }), e(1, 'decisao.sombra', {})]))), []);
  // a linha vem DEPOIS das de atenção técnica e não puxa o "loop segue em"
  const mista = proj(P('T1', 'T2'), D([...ATE.reprovada, decSombra(20)]));
  assert.deepEqual(mista.atencao, ['T1 na 2ª rodada de review', '1 decisão da Sombra desde a sua última resposta']);
  assert.deepEqual(proj(P('T1', 'T2'), D([ini(0, 'T2'), decSombra(1)])).atencao, ['1 decisão da Sombra desde a sua última resposta'], 'sozinha, não liga o "loop segue em"');
});

test('painel-zero-decisoes-some: sem decisão da Sombra (ou todas antes da resposta do dono) a linha não existe', () => {
  assert.deepEqual(linhaSombra(proj(P('T1'), D([]))), []);
  assert.deepEqual(linhaSombra(proj(P('T1'), D([decSombra(0), respostaDono(1)]))), []);
  assert.deepEqual(proj(P('T1'), D([ini(0, 'T1')])).atencao, []);
});

test('lista-sombra-ancora-task: decisão da Sombra em task:<id> liga à emenda de task julgada pela Sombra (comando aprovar|rejeitar <seq>)', () => {
  const prop = e(0, 'emenda.proposta', { task: 'T2', diff: 'd', fato: 'f', alternativa: 'a', evidencia: 'e', causa: 'tecnica' }, 'emendas');
  const dec = e(1, 'decisao.sombra', { pergunta_hash: SHA_A, task: 'T2', resposta: 'aprovar a emenda', arquivo: 'sombra.md', pergunta_enviesada: false, fontes: ['spec:1'] });
  const l = decisoesDaSombra(D([prop, dec, e(2, 'spec.emendada', { proposta_seq: 1, origem: 'sombra' }, 'sombra-j')]));
  assert.equal(l.length, 1);
  assert.match(l[0].frase, /a T2.*aprovar a emenda.*\/gabarito-mestre:emenda aprovar 1 ou \/gabarito-mestre:emenda rejeitar 1/);
  const sem = decisoesDaSombra(D([dec]));
  assert.match(sem[0].frase, /nada a reverter/);
});

test('lista-sombra-com-comando-de-reverter: cada decisão em 1 linha com âncora e o comando (liberação ⇒ adiar|cortar; decisão de REQ com emenda julgada pela Sombra ⇒ emenda aprovar|rejeitar <seq>)', () => {
  const prop = e(0, 'emenda.proposta', { req: 'REQ-PNL-5', diff: 'd', fato: 'f', alternativa: 'a', evidencia: 'e', causa: 'tecnica' }, 'emendas');
  const evs = D([prop, decSombra(1, 'REQ-PNL-5', 'aprovar a emenda'), e(2, 'spec.emendada', { proposta_seq: 1, origem: 'sombra' }, 'sombra-j'), reabSombra(3, 'T2'), decSombra(4, 'REQ-OUTRO-1', 'só uma resposta')]);
  const l = decisoesDaSombra(evs);
  assert.equal(l.length, 3);
  for (const x of l) assert.ok(!/\n/.test(x.frase), '1 linha');
  assert.match(l[0].frase, /REQ-PNL-5.*aprovar a emenda.*\/gabarito-mestre:emenda aprovar 1 ou \/gabarito-mestre:emenda rejeitar 1/);
  assert.match(l[1].frase, /liberou a T2.*\/gabarito-mestre:adiar T2 ou \/gabarito-mestre:cortar T2/);
  assert.match(l[2].frase, /REQ-OUTRO-1.*nada a reverter/);
  assert.deepEqual(l.map((x) => x.id), ['s1:1', 's1:2', 's1:3'], 'id = sessão:seq do evento');
  // resposta com controle, crase e texto longo vira 1 linha de até 60 caracteres
  const longa = decisoesDaSombra(D([decSombra(0, 'REQ-PNL-5', `a\nb \`c\` ${'x'.repeat(200)}`)]))[0].frase;
  assert.ok(!/[\n`]/.test(longa));
  assert.ok(longa.length < 200);
  // diário fora de ordem ⇒ vazio, sem lançar; tipo errado ⇒ vazio
  assert.deepEqual(decisoesDaSombra([evs[1], { ...evs[1] }] as Evento[]), [], 'seq repetido: o diário não ordena');
  assert.deepEqual(decisoesDaSombra(null), []);
  assert.deepEqual(decisoesDaSombra('x' as unknown as Evento[]), []);
});

test('lista-sombra-aponta-a-emenda-da-decisao (r1 MINOR-4): cada decisão aponta a emenda que ELA julgou (não a maior seq do REQ); a que não julgou emenda nenhuma sai sem comando', () => {
  const prop = (t: number) => e(t, 'emenda.proposta', { req: 'REQ-PNL-5', diff: 'd', fato: 'f', alternativa: 'a', evidencia: 'e', causa: 'tecnica' }, 'emendas');
  const julga = (t: number, seq: number, tipo: 'spec.emendada' | 'emenda.rejeitada' = 'spec.emendada') => e(t, tipo, { proposta_seq: seq, origem: 'sombra' }, 'sombra-j');
  // 2 decisões do MESMO REQ, cada uma com a sua emenda (#1 e #2); e uma 3ª decisão, depois, que não julgou nada
  const evs = D([prop(0), prop(1), decSombra(2, 'REQ-PNL-5', 'primeira'), julga(3, 1), decSombra(4, 'REQ-PNL-5', 'segunda'), julga(5, 2, 'emenda.rejeitada'), decSombra(6, 'REQ-PNL-5', 'terceira, sem julgar')]);
  const l = decisoesDaSombra(evs).map((x) => x.frase);
  assert.equal(l.length, 3);
  assert.match(l[0], /primeira.*emenda aprovar 1 ou \/gabarito-mestre:emenda rejeitar 1$/);
  assert.match(l[1], /segunda.*emenda aprovar 2 ou \/gabarito-mestre:emenda rejeitar 2$/);
  assert.match(l[2], /terceira, sem julgar — nada a reverter/);
  assert.ok(!/emenda (aprovar|rejeitar)/.test(l[2]), 'sem comando de reverter');
  // a decisão que não julgou nada e vem ANTES de outra do mesmo REQ não herda a emenda que a seguinte julgou
  const antes = decisoesDaSombra(D([prop(0), decSombra(1, 'REQ-PNL-5', 'sem julgar'), decSombra(2, 'REQ-PNL-5', 'julgou'), julga(3, 1)])).map((x) => x.frase);
  assert.match(antes[0], /sem julgar — nada a reverter/);
  assert.match(antes[1], /julgou.*emenda aprovar 1 ou/);
  // o julgamento de outro REQ, ou do dono, não é "a emenda desta decisão"
  const outro = D([prop(0), e(1, 'emenda.proposta', { req: 'REQ-OUTRO-1', diff: 'd', fato: 'f', alternativa: 'a', evidencia: 'e', causa: 'tecnica' }, 'emendas'), decSombra(2, 'REQ-PNL-5', 'x'), julga(3, 2)]);
  assert.match(decisoesDaSombra(outro)[0].frase, /nada a reverter/, 'julgamento de emenda de outro REQ');
  const doDono = D([prop(0), decSombra(1, 'REQ-PNL-5', 'x'), e(2, 'spec.emendada', { proposta_seq: 1, origem: 'dono' }, 'dono')]);
  assert.deepEqual(decisoesDaSombra(doDono), [], 'a resposta do dono vem depois: nada da Sombra a listar');
});

test('atencao-ci-zera-no-verde: vermelho, verde ⇒ nada; vermelho ×2 é do PAROU do loop, não da atenção; verde depois do vermelho zera', () => {
  const ci = (t: number, verde: boolean, extra: Record<string, unknown> = {}) => e(t, 'ci.resultado', { verde, ...extra });
  assert.deepEqual(proj(P('T1'), D([ci(0, false), ci(1, true)])).atencao, []);
  assert.deepEqual(proj(P('T1'), D([ci(0, false), ci(1, false)])).atencao, []);
  assert.deepEqual(proj(P('T1'), D([ci(0, false), ci(1, true), ci(2, false)])).atencao, ['CI vermelho 1× depois do último verde']);
});

test('atencao-homolog-nao-conta: CI de homolog não soma nem zera os vermelhos do loop', () => {
  const ci = (t: number, verde: boolean, alvo?: string) => e(t, 'ci.resultado', { verde, ...(alvo ? { alvo } : {}) });
  assert.deepEqual(proj(P('T1'), D([ci(0, false, 'homolog')])).atencao, []);
  assert.deepEqual(proj(P('T1'), D([ci(0, false), ci(1, true, 'homolog')])).atencao, ['CI vermelho 1× depois do último verde']);
  assert.deepEqual(proj(P('T1'), D([ci(0, false), ci(1, false, 'homolog')])).atencao, ['CI vermelho 1× depois do último verde']);
});

test('atencao-loop-segue-exclui-citada: "loop segue em <tasks em voo não citadas>" só com item de atenção e task em voo fora dele', () => {
  const t = (id: string, itens: Item[]) => itens.map((x) => ({ ...x, dados: { ...(x.dados as object), task: id } }));
  const plano = P('T1', 'T2', 'T3', 'T4');
  const base = [...t('T1', ATE.corrigindo), ...t('T2', ATE.implementando), ...t('T3', ATE.em_revisao), ...t('T4', ATE.concluida)];
  const s = proj(plano, D(base));
  assert.deepEqual(s.atencao, ['T1 na 2ª rodada de review', 'loop segue em T2 T3']); // T1 citada; T4 concluida não está em voo
  // sem item de atenção, nenhuma linha "loop segue"
  assert.deepEqual(proj(plano, D([...t('T2', ATE.implementando), ...t('T3', ATE.em_revisao)])).atencao, []);
  // tudo citado: nada a acrescentar
  assert.deepEqual(proj(P('T1'), D(ATE.corrigindo)).atencao, ['T1 na 2ª rodada de review']);
  // item sem task citada (CI): todas as em voo entram
  assert.deepEqual(proj(P('T1', 'T2'), D([...t('T1', ATE.implementando), ...t('T2', ATE.em_revisao), e(30, 'ci.resultado', { verde: false })])).atencao, ['CI vermelho 1× depois do último verde', 'loop segue em T1 T2']);
});

test('execucoes-hoje-instante-invalido: data civil vazia (agoraMs ou ts ilegível) nunca casa com outra vazia', () => {
  const torto = { seq: 1, ts: 'ontem', autor: 't', sessao: 's', agente: 'a', tipo: 'ci.resultado', dados: { verde: true }, hash_anterior: null } as unknown as Evento;
  assert.equal(proj(P('T1'), [torto], { agoraMs: Number.NaN }).rodape.ci.execucoesHoje, 0);
  assert.equal(proj(P('T1'), [torto]).rodape.ci.execucoesHoje, 0);
  assert.equal(proj(P('T1'), D([e(0, 'ci.resultado', { verde: true })]), { agoraMs: Number.NaN }).rodape.ci.execucoesHoje, 0);
});

test('eventos-ausentes-x-corrompidos: [] ≠ null ≠ lixo; cada um com saída distinta, nenhuma lança', () => {
  const ausente = proj(P('T1'), []);
  const nulo = proj(P('T1'), null);
  const lixo = proj(P('T1'), [{ seq: 'x' } as unknown as Evento]);
  const ts = proj(P('T1'), [{ seq: 1, ts: 'ontem', autor: 'a', sessao: 's', agente: 'a', tipo: 'sessao.inicio', dados: {}, hash_anterior: null } as Evento]);
  assert.equal(ausente.parar, null);
  for (const [nome, s] of [['null', nulo], ['lixo', lixo], ['ts torto', ts]] as [string, EstadoPainel][]) {
    assert.equal(s.parar?.motivo, 'diario_invalido', nome);
    assert.deepEqual(s.plano.tasks, [], nome);
  }
  assert.notDeepEqual(ausente, nulo);
  assert.equal(proj(P('T1'), [{ seq: 1, ts: iso(3), autor: 'a', sessao: 's', agente: 'a', tipo: 'sessao.inicio', dados: 'texto', hash_anterior: null } as unknown as Evento]).parar, null); // dados não objeto em evento irrelevante: aceito
  // plano vazio: nada quebra
  assert.equal(proj(P(), []).plano.pct, 0);
  assert.equal(proj(P(), []).plano.total, 0);
});

test('fuso-invalido-utc: fuso desconhecido cai em UTC sem lançar', () => {
  const evs = D([parar(7)]);
  assert.equal(proj(P('T1'), evs, { fuso: 'Marte/Olimpo' }).parar?.hora, '12:07');
  assert.equal(proj(P('T1'), evs, { fuso: '' }).parar?.hora, '12:07');
});

test('forma-completa: todas as chaves de EstadoPainel, com os campos que outras tasks preenchem vazios mas presentes', () => {
  const s = proj(P('T1'), []);
  assert.deepEqual(Object.keys(s).sort(), ['atencao', 'depende', 'equipe', 'historico', 'id', 'notificacao', 'ocultos', 'parado', 'parar', 'pacote', 'plano', 'qualidade', 'rodape', 'titulo'].sort());
  assert.deepEqual(s.historico, [], 'diário vazio: nada a contar');
  assert.equal(s.ocultos, 0);
  assert.equal(s.equipe.lider.nome, 'GANDALF');
  assert.equal(s.equipe.lider.narrativa, 'aguarda o próximo despacho', 'narrativa preenchida pela tabela N (T2b), nunca vazia');
  assert.deepEqual(Object.keys(s.plano).sort(), ['eta', 'feitas', 'medianaS', 'pct', 'rodadaMedia', 'tasks', 'total']);
  assert.deepEqual(Object.keys(proj(P('T1'), D([parar(0)])).parar ?? {}).sort(), ['acoes', 'alteracoes', 'chave', 'emVoo', 'hora', 'motivo', 'texto']);
});

// ---------------------------------------------------------------- fiação (GM-12 T2b): nome/papel da task, histórico e narrativa do líder

test('nome-na-task-igual-ao-da-equipe: TaskPainel.nome/papel vêm de nomesPorPapel, do par certo (trabalho × revisor), com e sem mod', () => {
  // pares nomeados na ordem do 1º task.iniciada: T1:trabalho = A, T2:trabalho = B, T2:revisor = C
  const evs = D([ini(0, 'T1'), ini(1, 'T2'), con(2, 'T2'), ini(3, 'T2', 'revisor')]);
  const plano3 = P('T1', 'T2', 'T3');
  for (const agentes of [[vivo('T1 implementador'), vivo('T2 revisor')], null, []] as (AgenteVivo[] | null)[]) {
    const s = proj(plano3, evs, { agentes });
    const [t1, t2, t3] = s.plano.tasks;
    assert.deepEqual([t1.estado, t1.nome, t1.papel], ['implementando', 'A', 'implementador']);
    assert.deepEqual([t2.estado, t2.nome, t2.papel], ['em_revisao', 'C', 'revisor'], 'em revisão: o nome do REVISOR, não o do implementador B');
    assert.equal('nome' in t3 || 'papel' in t3, false, 'pendente: sem nome nem papel');
  }
  const s = proj(plano3, evs, { agentes: [vivo('T1 implementador'), vivo('T2 revisor')] });
  for (const t of s.plano.tasks.filter((x) => x.nome !== undefined)) {
    const ag = s.equipe.agentes.find((a) => a.task === t.id);
    assert.equal(t.nome, ag?.nome, `${t.id}: o nome na task é o da equipe`);
    assert.equal(t.papel, ag?.papel);
  }
});

test('nome-na-task-so-em-trabalho: corrigindo usa o par de trabalho; concluída, reprovada, aprovada, no teto e integrada ficam sem nome', () => {
  // T9 é despachada antes e fica com o 1º nome (A): o par de T1 é o 2º (B)
  const nomeDe = (estado: string) => proj(P('T9', 'T1'), D([ini(-100, 'T9'), ...ATE[estado]])).plano.tasks.find((x) => x.id === 'T1');
  const corr = nomeDe('corrigindo');
  assert.deepEqual([corr?.estado, corr?.nome, corr?.papel], ['corrigindo', 'B', 'correcao'], 'o par de trabalho de T1 (T9 foi nomeado A antes)');
  for (const estado of ['concluida', 'reprovada', 'aprovada', 'no_teto', 'integrada', 'pendente']) {
    const t = nomeDe(estado);
    assert.equal(t !== undefined && ('nome' in t || 'papel' in t), false, estado);
  }
});

test('nome-na-task-diario-invalido: sem estado de task não há nome (e nada lança)', () => {
  assert.deepEqual(proj(P('T1'), null).plano.tasks, []);
});

const T1_CICLO = D(ciclo('T1', 0, 10)); // 12:00 despachou A · 12:02 despachou B · 12:10 B aprovou · 12:11 T1 integrada

test('historico-mais-recente-primeiro: frases do diário, a mais nova no topo, com nomes reais do par e a hora no fuso', () => {
  const s = proj(P('T1', 'T2'), T1_CICLO);
  assert.deepEqual(s.historico.map((h) => [h.hora, h.glifo, h.texto, h.cor]), [
    ['12:11', '✓', 'T1 integrada', 'success'],
    ['12:10', '✓', 'B aprovou T1 · 8 min', 'success'],
    ['12:02', '▶', 'despachou B em T1', 'success'],
    ['12:00', '▶', 'despachou A em T1', 'success'],
  ]);
  assert.equal(s.ocultos, 0);
  // o fuso e o "hoje" do estado chegam ao histórico: 09:11 em São Paulo; um evento de ontem leva dd/mm
  const sp = proj(P('T1'), D([...ciclo('T1', 0, 10), e(-1500, 'sessao.retomada')]), { fuso: 'America/Sao_Paulo' });
  assert.deepEqual(sp.historico.map((h) => h.hora), ['09:11', '09:10', '09:02', '09:00', '08/11 08:00']);
});

test('historico-hist-max: 20 itens e o resto em `ocultos` (21 ⇒ 1; 20 ⇒ 0; 25 ⇒ 5)', () => {
  const dev = (n: number) => D(Array.from({ length: n }, (_, i) => e(i, 'entrega.devolvida', { motivo: `m${i}` })));
  const s25 = proj(P('T1'), dev(25));
  assert.equal(s25.historico.length, 20);
  assert.equal(s25.ocultos, 5);
  assert.equal(s25.historico[0].texto, 'deploy devolvido ao dono · m24', 'o mais recente primeiro');
  assert.equal(s25.historico[19].texto, 'deploy devolvido ao dono · m5');
  assert.deepEqual([proj(P('T1'), dev(20)).ocultos, proj(P('T1'), dev(21)).ocultos, proj(P('T1'), dev(3)).historico.length], [0, 1, 3]);
});

test('historico-diario-ilegivel-ou-fora-de-ordem-vazio: o PAROU diario_invalido avisa, o histórico não inventa', () => {
  for (const evs of [null, [{ ...D([ini(0, 'T1')])[0], seq: 2 }, { ...D([ini(1, 'T1')])[0], seq: 1 }] as Evento[]]) {
    const s = proj(P('T1'), evs);
    assert.deepEqual([s.historico, s.ocultos, s.parar?.motivo], [[], 0, 'diario_invalido']);
  }
});

test('historico-parar-usa-TABELA_PARAR: texto da tabela, com a task só se for id do plano (nunca `<task>` literal)', () => {
  const texto = (dados: Record<string, unknown>) => proj(P('T1', 'T2'), D([parar(0, dados.motivo, dados)])).historico[0].texto;
  assert.equal(texto({ motivo: 'teto_rodadas', task: 'T2' }), 'PAROU · teto de rodadas de review em T2');
  assert.equal(texto({ motivo: 'teto_rodadas', task: 'T99' }), 'PAROU · teto de rodadas de review', 'task fora do plano não vira texto');
  assert.equal(texto({ motivo: 'teto_rodadas' }), 'PAROU · teto de rodadas de review');
  assert.equal(texto({ motivo: 'teto_rodadas', task: '<task>' }), 'PAROU · teto de rodadas de review');
  assert.equal(texto({ motivo: 'ci_vermelho' }), 'PAROU · CI vermelho 2× depois da última integração');
  assert.equal(texto({ motivo: 'inventado' }), 'PAROU', 'motivo fora da tabela: só PAROU');
  for (const motivo of Object.keys(TABELA_PARAR) as MotivoParar[]) {
    const h = texto({ motivo });
    assert.equal(h.startsWith('PAROU · '), true, motivo);
    assert.equal(h.includes('<task>'), false, motivo);
  }
});

test('historico-quem: orquestrador ⇒ líder; agente vivo casado ⇒ nome do par; encerrado ou outro id ⇒ agente; vivo sem task também tem nome; sábio vem do pacote', () => {
  const evs = (agente: string) => D([ini(0, 'T1'), { ...e(1, 'producao.acesso', { ambiente: 'prod', acao: 'leitura', alvo: 'users' }), agente }]);
  const quem = (agente: string, agentes: AgenteVivo[]) => proj(P('T1'), evs(agente), { agentes }).historico[0].texto;
  const id = (d: string) => `subagent:a-${d}`;
  assert.equal(quem('orquestrador', []), 'GANDALF leu PRODUÇÃO · users · permitido');
  assert.equal(quem(id('T1 implementador'), [vivo('T1 implementador')]), 'A leu PRODUÇÃO · users · permitido');
  assert.equal(quem(id('T1 implementador'), [vivo('T1 implementador', 'completed')]), 'agente leu PRODUÇÃO · users · permitido', 'encerrado não nomeia');
  assert.equal(quem(id('T1 implementador'), []), 'agente leu PRODUÇÃO · users · permitido');
  assert.equal(quem(id('T1 implementador'), null as unknown as AgenteVivo[]), 'agente leu PRODUÇÃO · users · permitido', 'sem mod');
  assert.equal(quem(id('sombra x'), [vivo('sombra x')]), 'A leu PRODUÇÃO · users · permitido', 'todo vivo tem nome (FIEL-3 d), inclusive sem task');
  assert.equal(quem('subagent:outro', [vivo('T1 implementador')]), 'agente leu PRODUÇÃO · users · permitido');
  const dec = proj(P('T1'), D([e(0, 'decisao.sombra', { pergunta_hash: SHA_A, req: 'REQ-PNL-5', resposta: 'seguir', arquivo: 'sombra.md', pergunta_enviesada: false, fontes: ['spec:1'] })]), { pacote: { ...entrada().pacote, sabio: 'YODA' } });
  assert.equal(dec.historico[0].texto, 'YODA decidiu #1 · seguir');
});

/** Narrativa do líder (tabela N, sombra-p1a §T2): 1ª linha que casar. */
const narr = (plano: Plano, itens: Item[] | null, extra: Partial<EntradaPainel> = {}) => proj(plano, itens === null ? null : D(itens), extra).equipe.lider.narrativa;

test('narrativa-tabela: parar ▸ pausado ▸ em voo ▸ todas integradas ▸ aguarda', () => {
  const plano = P('T1', 'T2', 'T3', 'T4');
  // parado: tasks em voo na ordem do plano, singular/plural, ou "nada continua"
  assert.equal(narr(plano, [ini(0, 'T1'), parar(1)]), 'parado · T1 continua');
  assert.equal(narr(plano, [ini(0, 'T2'), ini(1, 'T1'), parar(2)]), 'parado · T1 T2 continuam', 'na ordem do plano');
  assert.equal(narr(plano, [parar(0)]), 'parado · nada continua');
  assert.equal(narr(plano, null), 'parado · nada continua', 'diário inválido também é Parar');
  // pausado, e o Parar vence a pausa
  assert.equal(narr(plano, [ini(0, 'T1')], { pausado: true }), 'pausado, nada novo é despachado');
  assert.equal(narr(plano, [ini(0, 'T1'), parar(1)], { pausado: true }), 'parado · T1 continua');
  // em voo: 1, 2, 3 e 4+, na ordem do último task.iniciada
  assert.equal(narr(plano, [ini(0, 'T1')]), 'despachou T1');
  assert.equal(narr(plano, [ini(0, 'T1'), ini(0.5, 'T2')]), 'despachou T1 e T2 em paralelo');
  assert.equal(narr(plano, [ini(0, 'T1'), ini(5, 'T2')]), 'despachou T2', 'g.15: só a última janela (o T1 foi despachado em outro minuto)');
  assert.equal(narr(plano, [ini(0, 'T2'), ini(0.5, 'T1')]), 'despachou T2 e T1 em paralelo', 'ordem do despacho, não a do plano');
  assert.equal(narr(plano, [ini(0, 'T1'), ini(0.1, 'T2'), ini(0.2, 'T3')]), 'despachou T1, T2 e mais 1 em paralelo');
  assert.equal(narr(plano, [ini(0, 'T1'), ini(0.1, 'T2'), ini(0.2, 'T3'), ini(0.3, 'T4')]), 'despachou T1, T2 e mais 2 em paralelo');
  // o ÚLTIMO task.iniciada da task decide a ordem (T1 volta a ser despachada depois de T2)
  assert.equal(narr(plano, [ini(0, 'T1'), con(1, 'T1'), ini(2, 'T1', 'revisor'), ver(3, 'T1', false, 1, 1), ini(4, 'T2'), ini(4.5, 'T1', 'correcao')]), 'despachou T2 e T1 em paralelo');
  // aguarda revisão: tasks em `concluida`, só quando há task em voo
  assert.equal(narr(plano, [ini(0, 'T1'), ini(1, 'T2'), con(2, 'T2')]), 'despachou T1 · aguarda revisão de T2');
  assert.equal(narr(plano, [ini(0, 'T1'), ini(1, 'T2'), con(2, 'T2'), ini(3, 'T3'), con(4, 'T3')]), 'despachou T1 · aguarda revisão de T2 e T3');
  assert.equal(narr(plano, [ini(0, 'T2'), con(1, 'T2')]), 'aguarda o próximo despacho', 'só concluída, nada em voo');
  // todas integradas, e o resto
  assert.equal(narr(P('T1'), ciclo('T1', 0, 10)), 'todas as tasks integradas');
  assert.equal(narr(P('T1', 'T2'), ciclo('T1', 0, 10)), 'aguarda o próximo despacho');
  assert.equal(narr(P(), []), 'aguarda o próximo despacho', 'plano vazio não é "todas integradas"');
  assert.equal(narr(plano, []), 'aguarda o próximo despacho');
});

// ---------------------------------------------------------------- costura (P9) e fecho do módulo

test('costura-P9: projetarPainel do dist (o artefato que o CLI e o mod carregam) = o do src, e o render real consome o estado sem lançar', async () => {
  const dist = (await import(join(AQUI, '..', 'dist', 'painel.js'))) as typeof import('../src/painel.ts');
  // 3 integradas (2 em paralelo ⇒ p = 2), 1 no teto, 2 pendentes: ETA presente, PAROU, emenda, spec e pausa
  const evs = D([...ciclo('T1', 0, 10), ...ciclo('T2', 5, 15), ...ciclo('T3', 20, 30), ...ATE.no_teto.map((x) => ({ ...x, t: x.t + 40, dados: { ...(x.dados as object), task: 'T4' } })), parar(60, 'teto_rodadas', { task: 'T4' }), prop(61, 1)]);
  const plano6 = P(...IDS);
  const entradaCheia = entrada({ specSha: SHA_A, pausado: true, titulo: 'E4 Painel', notificacao: { ts: iso(61) } });
  const doSrc = projetarPainel(plano6, evs, entradaCheia);
  const doDist = dist.projetarPainel(plano6, evs, entradaCheia);
  assert.deepEqual(doDist, doSrc);
  assert.deepEqual(doSrc.plano.eta && [doSrc.plano.eta.restanteS, doSrc.plano.eta.n], [1200, 3]); // restantes 3, p 2 ⇒ ⌈3/2⌉ = 2 × 600 s (floor daria 1)
  assert.equal(doSrc.parar?.acoes[0].comando, '/gabarito-mestre:liberar T4');
  assert.deepEqual(dist.TABELA_PARAR, TABELA_PARAR);
  // a fiação (T2b) chega pelo dist: histórico com a frase do PAROU da tabela, narrativa e nomes na task
  assert.ok(doDist.historico.some((h) => h.texto === 'PAROU · teto de rodadas de review em T4'), JSON.stringify(doDist.historico.slice(0, 3)));
  assert.equal(doDist.equipe.lider.narrativa, 'parado · nada continua');
  assert.equal(doDist.plano.tasks.every((t) => t.nome === undefined), true, 'nenhuma task em trabalho: nenhuma com nome');
  for (const preset of ['esquadrao', 'executivo'] as const) {
    const linhas = renderPainel(doSrc, { preset, tema: 'mono', narracao: true, largura: 80 });
    assert.ok(Array.isArray(linhas) && linhas.length > 0, preset);
  }
});

/**
 * Especificadores de módulo (`import ... from 'x'`, `export ... from 'x'`, `import 'x'`) de um JS, lidos por varredura de tokens: comentário, string,
 * template (com `${}` aninhado) e regex não contam como código, então texto de string que PARECE import não casa e import em várias linhas casa (T2 r3 MINOR).
 * Um especificador é a string logo depois da palavra `from` ou `import`. `import(` dinâmico não é daqui (outra checagem).
 */
function especificadores(js: string): string[] {
  const saida: string[] = [];
  const REGEX_APOS = new Set(['', '(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '<', '>', '~', '^', 'return', 'typeof', 'case', 'in', 'of', 'delete', 'void', 'throw', 'new', 'else', 'do']);
  const ident = /[A-Za-z0-9_$\u00a0-\uffff]/;
  function varrer(i: number, dentro: boolean): number {
    let ultimo = '';
    let prof = 0;
    while (i < js.length) {
      const c = js[i];
      if (c === ' ' || c === '\t' || c === '\n' || c === '\r') { i++; continue; }
      if (c === '/' && js[i + 1] === '/') { while (i < js.length && js[i] !== '\n') i++; continue; }
      if (c === '/' && js[i + 1] === '*') { const f = js.indexOf('*/', i + 2); i = f < 0 ? js.length : f + 2; continue; }
      if (c === "'" || c === '"') {
        let j = i + 1;
        while (j < js.length && js[j] !== c) j += js[j] === '\\' ? 2 : 1;
        if (ultimo === 'from' || ultimo === 'import') saida.push(js.slice(i + 1, j));
        ultimo = '"'; i = j + 1; continue;
      }
      if (c === '`') {
        let j = i + 1;
        while (j < js.length && js[j] !== '`') {
          if (js[j] === '\\') j += 2;
          else if (js[j] === '$' && js[j + 1] === '{') j = varrer(j + 2, true);
          else j++;
        }
        ultimo = '`'; i = j + 1; continue;
      }
      if (c === '/' && REGEX_APOS.has(ultimo)) {
        let j = i + 1;
        let classe = false;
        while (j < js.length && (classe || js[j] !== '/') && js[j] !== '\n') {
          if (js[j] === '\\') j++;
          else if (js[j] === '[') classe = true;
          else if (js[j] === ']') classe = false;
          j++;
        }
        j++;
        while (j < js.length && /[a-z]/.test(js[j])) j++;
        ultimo = '/'; i = j; continue;
      }
      if (ident.test(c)) {
        let j = i;
        while (j < js.length && ident.test(js[j])) j++;
        ultimo = js.slice(i, j); i = j; continue;
      }
      if (dentro && c === '{') prof++;
      if (dentro && c === '}') { if (prof === 0) return i + 1; prof--; }
      ultimo = c; i++;
    }
    return i;
  }
  varrer(0, false);
  return saida;
}

test('costura-fiacao-diario-real: append e lerEstrito reais ⇒ projetarPainel do dist ⇒ blocoTopo e paraTexto reais, com nome, histórico e narrativa', async () => {
  const dist = (await import(join(AQUI, '..', 'dist', 'painel.js'))) as typeof import('../src/painel.ts');
  const texto = (await import(join(AQUI, '..', 'dist', 'painel-texto.js'))) as typeof import('../src/painel-texto.ts');
  const dir = mkdtempSync(join(tmpdir(), 'gm-painel-fiacao-'));
  const g = (ts: string, tipo: Evento['tipo'], dados: Record<string, unknown>) => {
    const r = append(dir, 'sessao1', { ts, autor: 'a@b.c', sessao: 'sessao1', agente: 'orquestrador', tipo, dados });
    assert.equal(r.ok, true, JSON.stringify(r));
  };
  g('2026-11-09T12:00:00.000Z', 'task.iniciada', { task: 'T1', papel: 'implementador' });
  g('2026-11-09T12:05:00.000Z', 'task.iniciada', { task: 'T2', papel: 'implementador' });
  g('2026-11-09T12:06:00.000Z', 'task.concluida', { task: 'T2' });
  g('2026-11-09T12:30:00.000Z', 'loop.parar', { motivo: 'sem_progresso' });
  const lido = lerEstrito(dir);
  assert.equal(lido.ok, true);
  if (!lido.ok) return;
  const st = dist.projetarPainel(P('T1', 'T2', 'T3'), lido.eventos, entrada({ agentes: [vivo('T1 implementador')] }));
  assert.deepEqual(st.plano.tasks.map((t) => [t.id, t.nome ?? null, t.papel ?? null]), [['T1', 'A', 'implementador'], ['T2', null, null], ['T3', null, null]]);
  assert.deepEqual(st.historico.map((h) => `${h.hora} ${h.glifo} ${h.texto}`), ['12:30 ■ PAROU · 3 paradas sem progresso', '12:05 ▶ despachou B em T2', '12:00 ▶ despachou A em T1']);
  assert.equal(st.equipe.lider.narrativa, 'parado · T1 continua');
  const topo = texto.paraTexto(texto.blocoTopo(st, 100), 'mono').split('\n');
  assert.match(topo[0], /^■ PAROU 12:30  3 paradas sem progresso$/);
  assert.equal(topo[2], '  T1 continua · produção: 0 alterações nesta entrega', 'o topo lê o `emVoo` projetado, com o recuo do mockup');
  const hist = dist.renderPainel(st, { preset: 'esquadrao', tema: 'mono', narracao: true, largura: 80 });
  assert.ok(Array.isArray(hist));
});

test('fecho-especificadores: import em várias linhas casa; texto de string, template, comentário e regex que parece import não casa', () => {
  assert.deepEqual(especificadores("import {\n  a,\n  b\n} from 'node:fs';"), ['node:fs'], 'várias linhas');
  assert.deepEqual(especificadores("import fs\n  from\n  'node:fs'"), ['node:fs'], 'from em outra linha');
  assert.deepEqual(especificadores("export * from 'node:os'; export { a } from './a.js'; import 'node:test';"), ['node:os', './a.js', 'node:test']);
  assert.deepEqual(especificadores("const t = `\nimport x from 'node:fs'\n`;"), [], 'template');
  assert.deepEqual(especificadores("const s = \"import x from 'node:fs'\"; import z from './z.js';"), ['./z.js'], 'string');
  assert.deepEqual(especificadores("// import x from 'node:fs'\n/* import y from 'node:os' */ import w from './w.js';"), ['./w.js'], 'comentários');
  assert.deepEqual(especificadores("const r = /['\"]/g; import q from 'node:path';"), ['node:path'], 'regex com aspas não abre string');
  assert.deepEqual(especificadores("const o = { from: 'node:fs' }; Array.from('node:x');"), [], '`from` que não é import');
  assert.deepEqual(especificadores("const x = `a${ `b${'node:fs'}` }`; import w from 'node:os';"), ['node:os'], 'template aninhado');
  assert.deepEqual(especificadores("import a from 'fs';"), ['fs'], 'builtin sem prefixo também aparece');
  assert.deepEqual(especificadores("const t = `a${'`'}\nimport x from 'node:fs'`; import k from './k.js';"), ['./k.js'], 'crase dentro de string dentro de ${} não fecha o template');
});

test('fecho-sem-node: dist/painel.js e tudo que ele importa (relativo) só importam módulo relativo (nem node:* nem builtin nu), sem import() dinâmico (o mod carrega o dist)', () => {
  const vistos = new Set<string>();
  const visitar = (arquivo: string): void => {
    if (vistos.has(arquivo)) return;
    vistos.add(arquivo);
    assert.ok(existsSync(arquivo), `dist ausente: ${arquivo}`);
    const js = readFileSync(arquivo, 'utf8');
    const specs = especificadores(js);
    assert.deepEqual(specs.filter((x) => !x.startsWith('./') && !x.startsWith('../')), [], `${arquivo} importa módulo que não é relativo (node:*)`);
    assert.equal(/\bimport\s*\(/.test(js), false, `${arquivo} usa import() dinâmico`);
    assert.equal(/\brequire\s*\(/.test(js), false, `${arquivo} usa require`);
    for (const m of specs) visitar(join(dirname(arquivo), m));
  };
  visitar(join(AQUI, '..', 'dist', 'painel.js'));
  assert.ok(vistos.size >= 5, [...vistos].join(','));
  const fonte = readFileSync(join(AQUI, '..', 'src', 'painel.ts'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.equal(/\bDate\.now\s*\(|from\s*['"]node:|process\.|new Date\s*\(\s*\)|Intl\.Segmenter/.test(fonte), false, 'painel.ts: relógio, node:* ou Segmenter');
});

test('equipe-com-lixo-e-null: eventos null ou com elemento null chegam a projetarEquipe sem lançar; a equipe sai e o PAROU vem do painel', () => {
  for (const evs of [null, [null as unknown as Evento], [undefined as unknown as Evento, ...D([ini(0, 'T1')])]]) {
    assert.doesNotThrow(() => projetarEquipe(P('T1'), evs, entrada()));
    const eq = projetarEquipe(P('T1'), evs, entrada());
    assert.equal(eq.lider.nome, 'GANDALF');
    assert.equal(eq.lider.tok, null);
    assert.equal(eq.sombra.nome, 'ELROND');
    const s = proj(P('T1'), evs);
    assert.equal(s.parar?.motivo, 'diario_invalido');
    assert.equal(s.equipe.lider.nome, 'GANDALF');
  }
});

test('tokens-igual-ao-pouso: o tok do líder (cópia sem node:*) = tokensDe de pouso.ts, com medição, sem medição e com contagem inválida', () => {
  const med = (t: number, dados: Record<string, unknown>, agente = 'orquestrador') => ({ ...e(t, 'custo.medicao', dados), agente });
  const casos: Evento[][] = [
    [],
    D([ini(0, 'T1')]),
    D([e(0, 'custo.medicao', { agente: 'orquestrador', input_tokens: 10, output_tokens: 5, cache_creation: 3, cache_read: 1000 })]),
    D([e(0, 'custo.medicao', { agente: 'orquestrador', input_tokens: 10 }), e(1, 'custo.medicao', { agente: 'orquestrador', output_tokens: 7 })]),
    D([e(0, 'custo.medicao', { agente: 'orquestrador', input_tokens: -1 })]),
    D([e(0, 'custo.medicao', { agente: 'orquestrador', input_tokens: '9' })]),
  ];
  for (const evs of casos) {
    const doOrq = evs.map((x) => ({ ...x, agente: 'orquestrador' })) as Evento[];
    const esperado = tokensDe(doOrq.filter((x) => x.tipo === 'custo.medicao'));
    const tok = projetarEquipe(P('T1'), doOrq, entrada()).lider.tok;
    assert.equal(tok, esperado.ok ? esperado.tokens : null, JSON.stringify(evs.map((x) => x.dados)));
  }
  assert.equal(projetarEquipe(P('T1'), D([e(0, 'custo.medicao', { input_tokens: 10, output_tokens: 5, cache_creation: 3, cache_read: 1000 })]).map((x) => ({ ...x, agente: 'orquestrador' })) as Evento[], entrada()).lider.tok, 18);
  void med;
});

test('fecho-sem-diario-sombra: o fecho de dist/painel.js tem diario-puro.js e não tem diario.js nem sombra.js (esses importam node:*)', () => {
  const vistos: string[] = [];
  const visitar = (arq: string): void => {
    if (vistos.includes(arq)) return;
    vistos.push(arq);
    for (const m of readFileSync(arq, 'utf8').matchAll(/\bfrom\s*['"](\.{1,2}\/[^'"]+)['"]/g)) visitar(join(dirname(arq), m[1]));
  };
  visitar(join(AQUI, '..', 'dist', 'painel.js'));
  assert.equal(vistos.some((v) => v.endsWith('diario.js') || v.endsWith('sombra.js')), false, vistos.join(','));
  assert.equal(vistos.some((v) => v.endsWith('diario-puro.js')), true, vistos.join(','));
});

test('fecho-plano-sem-ciclo: dist/plano.js não importa, direto ou transitivo, painel-texto.js nem loop.js (o Stop carrega plano antes de loop e diario)', () => {
  const vistos: string[] = [];
  const visitar = (arq: string): void => {
    if (vistos.includes(arq)) return;
    vistos.push(arq);
    assert.ok(existsSync(arq), `dist ausente: ${arq}`);
    const specs = especificadores(readFileSync(arq, 'utf8'));
    for (const m of specs) if (m.startsWith('./') || m.startsWith('../')) visitar(join(dirname(arq), m));
  };
  visitar(join(AQUI, '..', 'dist', 'plano.js'));
  const nomes = vistos.map((v) => v.split(/[\\/]/).at(-1)).sort();
  assert.deepEqual(nomes, ['formas.js', 'painel-largura.js', 'plano.js'], nomes.join(','));
  assert.equal(nomes.some((n) => n === 'painel-texto.js' || n === 'loop.js'), false, nomes.join(','));
});

// ---------------------------------------------------------------- cronômetro: regras do módulo puro lidas pelo painel (GM-12 T2 r3)
// O painel usa `duracoes` de `diario-puro.ts` (a mesma de `diario.ts`). Estes casos leem o número que sai no painel, para que uma
// mutação na regra do cronômetro caia também aqui (R-M1: intervalo com ts anterior ao início; R-M2: reabertura do dono zera a soma).
{
  const rawT0 = Date.UTC(2026, 10, 3, 10, 0, 0);
  const rawTs = (s: number | string): string => (typeof s === 'number' ? new Date(rawT0 + s * 1000).toISOString() : s);
  const R = (seq: number, s: number | string, tipo: TipoEvento, dados: Record<string, unknown>): Evento =>
    ({ seq, ts: rawTs(s), autor: 'a', sessao: 's1', agente: 'orquestrador', tipo, dados, hash_anterior: null }) as unknown as Evento;
  const rIni = (n: number, s: number | string, task: string, papel = 'implementador') => R(n, s, 'task.iniciada', { task, papel });
  const rCon = (n: number, s: number | string, task: string) => R(n, s, 'task.concluida', { task });
  const rVer = (n: number, s: number | string, task: string, veredito = 'APROVADO', rodada = 1, major = 0) =>
    R(n, s, 'review.veredito', { task, veredito, blocker: 0, major, rodada });
  const rReab = (n: number, s: number | string, task: string, origem: 'dono' | 'retomada') => R(n, s, 'task.reaberta', { task, origem });
  // GM-15 T33 (g.13): só a task INTEGRADA entra na amostra da mediana e da ETA; o cronômetro continua sendo o da task aprovada
  const rInt = (n: number, s: number, task: string) => R(n, s, 'task.integrada', { task, sha: 'b'.repeat(40) });
  const rCiclo = (b: number, task: string, a: number | string, f: number | string, veredito = 'APROVADO'): Evento[] =>
    [rIni(b * 10, a, task), rCon(b * 10 + 1, a, task), rIni(b * 10 + 2, a, task, 'revisor'), rVer(b * 10 + 3, f, task, veredito)];
  const duas = (a: number, b: number): Evento[] => [...rCiclo(1, 'T1', 1000, 1000 + a), rInt(14, 1000 + a + 1, 'T1'), ...rCiclo(3, 'T2', 3000, 3000 + b), rInt(34, 3000 + b + 1, 'T2')];

  test('cronometro-veredito-antes-do-inicio-nao-soma-negativo: o intervalo com ts anterior ao início é descartado e a task segue na amostra (R-M1)', () => {
    const t3 = [...rCiclo(5, 'T3', '2026-11-03T20:00:00.000Z', '2026-11-03T19:00:00.000Z', 'REPROVADO'),
      rIni(60, 30000, 'T3', 'correcao'), rCon(61, 30010, 'T3'), rIni(62, 30020, 'T3', 'revisor'), rVer(63, 30300, 'T3', 'APROVADO', 2), rInt(64, 30301, 'T3')];
    const s = proj(P('T1', 'T2', 'T3'), [...duas(100, 900), ...t3]);
    assert.equal(s.plano.medianaS, 300);
    assert.deepEqual(s.plano.eta && s.plano.eta.n, 3);
  });

  test('cronometro-dono-reabre-zera-a-soma: task.reaberta do dono volta a pendente e as rodadas anteriores não entram (R-M2)', () => {
    const t3 = [...rCiclo(5, 'T3', 10000, 10400, 'REPROVADO'),
      rIni(60, 10410, 'T3', 'correcao'), rCon(61, 10420, 'T3'), rIni(62, 10430, 'T3', 'revisor'), rVer(63, 10900, 'T3', 'REPROVADO', 2, 1),
      rReab(64, 12000, 'T3', 'dono'),
      rIni(65, 13000, 'T3'), rCon(66, 13010, 'T3'), rIni(67, 13020, 'T3', 'revisor'), rVer(68, 13100, 'T3', 'APROVADO', 1), rInt(69, 13101, 'T3')];
    assert.equal(proj(P('T1', 'T2', 'T3'), [...duas(50, 1000), ...t3]).plano.medianaS, 100);
  });
}

// ---------------------------------------------------------------- T6b: ausente ≠ zero e notificação do PAROU vigente

test('qualidade-mortas-total-zero-e-ausente: task.integrada com mutacoes {total: 0} = o gate não mediu nada ⇒ não soma; 0 medido de verdade (total > 0) é 0', () => {
  const naoMediu = proj(P('T1'), D(ciclo('T1', 0, 10, { mutacoes: { total: 0, mortas: 0 } })));
  assert.equal(naoMediu.qualidade.mortas, null, 'total 0 ⇒ ausente, não "0 mutações mortas"');
  const misto = proj(P('T1', 'T2'), D([...ciclo('T1', 0, 10, { mutacoes: { total: 0, mortas: 0 } }), ...ciclo('T2', 20, 30, { mutacoes: { total: 5, mortas: 3 } })]));
  assert.equal(misto.qualidade.mortas, 3, 'a task sem medição não entra na soma');
  assert.equal(proj(P('T1'), D(ciclo('T1', 0, 10, { mutacoes: { total: 4, mortas: 0 } }))).qualidade.mortas, 0, '0 medido ≠ ausente');
  assert.equal(proj(P('T1', 'T2'), D([...ciclo('T1', 0, 10, { mutacoes: { total: 4, mortas: 4 } }), ...ciclo('T2', 20, 30, { mutacoes: { total: 6, mortas: 6 } })])).qualidade.mortas, 10);
});

test('notificacao-so-do-parar-vigente: ts anterior ao loop.parar vigente é de um Parar antigo ⇒ omitida; igual ou posterior ⇒ mostrada; sem Parar ⇒ mostrada', () => {
  const evs = D([ini(0, 'T1'), parar(10)]);
  const n = (ts: number, itens: Evento[] = evs) => proj(P('T1'), itens, { notificacao: { ts: iso(ts) } }).notificacao;
  assert.equal(n(5), null, 'de um Parar anterior: não aparece sob o PAROU atual');
  assert.deepEqual(n(10), { hora: '12:10' }, 'no mesmo instante do Parar: é a dele');
  assert.deepEqual(n(11), { hora: '12:11' }, 'depois do Parar: é a dele');
  assert.deepEqual(proj(P('T1'), evs, { notificacao: { motivo: 'sem mod' } }).notificacao, { motivo: 'sem mod' }, 'motivo não tem hora: não é comparável, fica');
  assert.deepEqual(n(5, D([ini(0, 'T1')])), { hora: '12:05' }, 'sem PAROU vigente a notificação não é filtrada');
  // o 1º loop.parar da sequência é o PAROU vigente (a hora dele é a do 1º)
  const seq = D([ini(0, 'T1'), parar(10), parar(20)]);
  assert.deepEqual(n(15, seq), { hora: '12:15' });
  assert.equal(n(9, seq), null);
});

// ───────────────────────────── T6b r2: ausente ≠ zero vale para TODOS os presets (Global Constraint) ─────────────────────────────

test('mortas-total-zero-igual-nos-presets: task integrada com mutacoes {total: 0} ⇒ nenhum preset escreve "0 mutações" nem "0 mortas"; medido (total > 0, 0 mortas) escreve 0 nos dois', () => {
  const quadro = (mutacoes: { total: number; mortas: number }): Record<'esquadrao' | 'executivo', string> => {
    const st = proj(P('T1', 'T2'), D([...ciclo('T1', 0, 10, { mutacoes }), ini(20, 'T2'), con(21, 'T2')]), { agoraMs: T0 + 30 * 60_000 });
    const por = (preset: 'esquadrao' | 'executivo') => renderPainel(st, { preset, tema: 'mono', narracao: true, largura: 100 }).map((l) => l.map((s) => s.texto).join('')).join('\n');
    return { esquadrao: por('esquadrao'), executivo: por('executivo') };
  };
  const nao = quadro({ total: 0, mortas: 0 });
  assert.match(nao.esquadrao, /aguarda T2/, 'o cenário tem o revisor aguardando');
  assert.match(nao.esquadrao, /T1 integrada/, 'e o histórico da integração');
  for (const preset of ['esquadrao', 'executivo'] as const) assert.doesNotMatch(nao[preset], /\b0 (mutaç|mortas?\b|mutações)/, `${preset}: total 0 é "não mediu", não "0 mortas"\n${nao[preset]}`);
  for (const preset of ['esquadrao', 'executivo'] as const) assert.doesNotMatch(nao[preset], /mutaç/, `${preset}: nenhuma menção a mutações`);
  const medido = quadro({ total: 4, mortas: 0 });
  assert.match(medido.esquadrao, /4 mutações do gate hoje, 0 mortas/, 'esquadrão: 0 medido continua 0');
  assert.match(medido.esquadrao, /T1 integrada · 0 mutações mortas/);
  assert.match(medido.executivo, /0 mutações mortas/, 'executivo: 0 medido continua 0');
});

// GM-14 T47 (emenda 46): a regra de "uma linha" (FIEL-10 e) vive em `umaLinhaDe`, que `projetarNovo` e `painel.mjs` (entrega publicada) importam.
// Este teste passa pelas duas camadas: a projeção real (`projetarPainel`, que a chama) e a função sobre o estado já projetado (o que o CLI faz).
test('uma-linha-regra-unica: umaLinhaDe sobre o estado projetado == umaLinha da projeção real, e cada pendência a apaga', () => {
  const trilhaFatos = { branch: 'main', idPadrao: '[A-Z]+-\\d+', specs: [], plano: null, ledger: false, gh: 'ok', ultimas: [{ id: 'GM-13', data: '2026-11-10T00:00:00.000Z' }], sessao: 's1' };
  const base = (extra: Record<string, unknown> = {}) => ({
    decisaoEntrega: null, pausado: false, contexto: { percent: null, tokens: null, window: null }, limites: { h5: null, d7: null }, x: 50, agentes: [],
    pacote: { nome: 'Terra Média', lider: 'GANDALF', sabio: 'ELROND', nomes: ['ARAGORN', 'LEGOLAS'] }, notificacao: null, agoraMs: AGORA, fuso: 'UTC', titulo: null, politica: { politica: 'continua', dias: null },
    entregaId: null, modeloSessao: null, specSha: null, fatos: trilhaFatos, ultima: { id: 'GM-13', estado: 'publicada' }, ...extra,
  }) as unknown as Parameters<typeof projetarPainel>[2];
  const ev = (tipo: string, dados: unknown, sessao = 's1', seq = 1, agente = 'orquestrador'): Evento => ({ seq, ts: iso(seq), autor: 't', sessao, agente, tipo, dados, hash_anterior: null } as unknown as Evento);
  const casos: Array<[string, Evento[], Record<string, unknown>, boolean]> = [
    ['nada', [], {}, false],
    ['parar', [ev('loop.parar', { motivo: 'sem_progresso' }, 's1', 1), ev('loop.parar', { motivo: 'sem_progresso' }, 's1', 2), ev('loop.parar', { motivo: 'sem_progresso' }, 's1', 3)], {}, true],
    ['pergunta', [ev('fato.medido', { chave: 'branch', fonte: 'git', valor: { nome: 'main' } }, 's1', 1)], { fatos: { ...trilhaFatos, branch: 'feat/GM-12-x', idPadrao: '[A-Z]+-\\d+' } }, true],
    // GM-15 T35 (r.13): pendência do orquestrador é lembrete dele, fora do DEPENDE: não apaga a linha; a de outro autor apaga
    ['lembrete do orquestrador', [ev('nota', { tipo: 'pendencia', texto: 'a' }, 's1', 1)], {}, false],
    ['depende', [ev('nota', { tipo: 'pendencia', texto: 'a' }, 's1', 1, 'dono')], {}, true],
    ['vivo', [], { agentes: [{ id: 'a1', type: 'implementador', description: 'faz coisa', status: 'running', uso: null }] }, true],
  ];
  for (const [nome, eventos, extra, pede] of casos) {
    const entrada = base(extra);
    const r = projetarPainel(null, eventos, entrada);
    assert.equal(r.modo, 'projeto', nome);
    assert.deepEqual(umaLinhaDe(r, (entrada as { ultima?: unknown }).ultima), r.umaLinha, `${nome}: a função sobre o estado == a projeção`);
    assert.equal(r.umaLinha === null, pede, nome);
    if (!pede) assert.deepEqual(r.umaLinha, { ultima: { id: 'GM-13', estado: 'publicada' } }, `${nome}: ultima da entrada`);
  }
  // a regra isolada, campo a campo (o CLI passa o estado com o plano e o modo da apresentação)
  const livre = { modo: 'projeto', parar: null, pergunta: null, depende: [{ nivel: 'dono', motivo: 'nada depende de você', acoes: [] }], agora: { agentes: [] }, trilha: { ultimaConhecida: 'GM-9' } } as unknown as EstadoPainel;
  assert.deepEqual(umaLinhaDe(livre, { id: 'GM-3', estado: 'x' }), { ultima: { id: 'GM-3', estado: 'x' } }, 'a da entrada vence');
  assert.deepEqual(umaLinhaDe(livre, undefined), { ultima: { id: 'GM-9', estado: null } }, 'cai na conhecida da trilha');
  assert.deepEqual(umaLinhaDe({ ...livre, trilha: { ultimaConhecida: null } } as unknown as EstadoPainel, null), { ultima: null });
  assert.equal(umaLinhaDe({ ...livre, modo: 'entrega' } as EstadoPainel, null), null, 'só no modo projeto');
  assert.equal(umaLinhaDe({ ...livre, parar: { motivo: 'sem_progresso' } } as unknown as EstadoPainel, null), null, 'parar');
  assert.equal(umaLinhaDe({ ...livre, pergunta: { id: 'x' } } as unknown as EstadoPainel, null), null, 'pergunta');
  assert.equal(umaLinhaDe({ ...livre, depende: [{ nivel: 'dono', motivo: 'a', acoes: [] }] } as unknown as EstadoPainel, null), null, 'depende');
  assert.equal(umaLinhaDe({ ...livre, agora: { agentes: [{}] } } as unknown as EstadoPainel, null), null, 'agente trabalhando');
});

// GM-33 T30 r1 (emenda 18): `fatos.auxiliar` (a leitura da marca sobre TODOS os diários, feita por `painel.mjs`) só é repassado ao contexto da pergunta (b)
test('auxiliar-no-painel-leva-ao-contexto: fatos.auxiliar booleano decide a pergunta (b); ausente ou torto, vale o último início do diário projetado', () => {
  const fatos = { branch: 'feat/GM-12-x', idPadrao: '[A-Z]+-\\d+', specs: [], plano: null, ledger: false, gh: 'ok', ultimas: [], sessao: 's1' };
  const entrada = (extra: Record<string, unknown> = {}) => ({
    decisaoEntrega: null, pausado: false, contexto: { percent: null, tokens: null, window: null }, limites: { h5: null, d7: null }, x: 50, agentes: [],
    pacote: { nome: 'Terra Média', lider: 'GANDALF', sabio: 'ELROND', nomes: ['ARAGORN', 'LEGOLAS'] }, notificacao: null, agoraMs: AGORA, fuso: 'UTC', titulo: null, politica: { politica: 'continua', dias: null },
    entregaId: null, modeloSessao: null, specSha: null, fatos: { ...fatos, ...extra }, ultima: null,
  }) as unknown as Parameters<typeof projetarPainel>[2];
  const ev = (tipo: string, dados: unknown, seq: number): Evento => ({ seq, ts: iso(seq), autor: 't', sessao: 's1', agente: 'orquestrador', tipo, dados, hash_anterior: null } as unknown as Evento);
  const medida = ev('fato.medido', { chave: 'branch', fonte: 'git', valor: { nome: 'feat/GM-12-x' } }, 2);
  const plena = [ev('sessao.inicio', { origem: 'startup' }, 1), medida];
  const marcada = [ev('sessao.inicio', { origem: 'startup', auxiliar: true }, 1), medida];
  const gatilho = (eventos: Evento[], extra: Record<string, unknown> = {}) => projetarPainel(null, eventos, entrada(extra)).pergunta?.gatilho ?? null;
  assert.equal(gatilho(plena), 'b', 'controle: sem marca a pergunta de hoje');
  assert.equal(gatilho(plena, { auxiliar: true }), null, 'a marca está em outro diário: o painel não pergunta');
  assert.equal(gatilho(marcada, { auxiliar: false }), 'b', 'o início mais recente, em outro diário, não é auxiliar: pergunta');
  assert.equal(gatilho(marcada), null, 'sem o campo: a leitura de hoje, do diário projetado');
  for (const torto of ['true', 1, null]) assert.equal(gatilho(plena, { auxiliar: torto }), 'b', `auxiliar torto ${JSON.stringify(torto)} é ignorado`);
});

// ---------------------------------------------------------------- T54: spec aceita emenda aplicada no texto (emenda 54)

const SHA_C = 'c'.repeat(64);
const SHA_D = 'd'.repeat(64);
const aprovadaSpec = (t: number, sha: string, spec = 'docs/x.md'): Item => e(t, 'spec.aprovada', { spec, sha256: sha });
const propostaDia = (t: number): Item => e(t, 'emenda.proposta', { req: 'REQ-DIA-1', diff: 'd', fato: 'f', alternativa: 'a', evidencia: 'e', causa: 'regra_negocio' }, 'emendas');
const julgada = (t: number, seq: number): Item => e(t, 'spec.emendada', { proposta_seq: seq, origem: 'dono' }, 'dono');
const aplicada = (t: number, seq: number, antes: string, depois: string, spec = 'docs/x.md'): Item => e(t, 'spec.aplicada', { seq, spec, sha256_antes: antes, sha256_depois: depois }, 'loop');
const AGUARDA = { nivel: 'dono', motivo: 'spec aguardando aprovação', acoes: [{ rotulo: 'aprovar a spec', comando: '/gabarito-mestre:aprovar' }] };
const aguardando = (evs: Evento[], specSha: string): boolean => proj(P('T1'), evs, { specSha }).depende.some((d) => d.motivo === AGUARDA.motivo);

test('aplicada-limpa-depende: aprovada A + emenda aprovada + aplicada A⇒B: o sha B não pede aprovação; A (antes da aplicação) também deixa de ser o aceito', () => {
  const evs = D([aprovadaSpec(0, SHA_A), propostaDia(1), julgada(2, 1), aplicada(3, 1, SHA_A, SHA_B)]);
  assert.equal(aguardando(evs, SHA_B), false);
  assert.equal(aguardando(evs, SHA_A), true, 'o aceito é a ponta da cadeia');
  // duas emendas encadeadas
  const dois = D([aprovadaSpec(0, SHA_A), propostaDia(1), propostaDia(2), julgada(3, 1), julgada(4, 2), aplicada(5, 1, SHA_A, SHA_B), aplicada(6, 2, SHA_B, SHA_C)]);
  assert.equal(aguardando(dois, SHA_C), false);
  assert.equal(aguardando(dois, SHA_B), true);
});

test('edicao-sem-emenda-segue-pedindo: sha que ninguém aprovou nem aplicou pede a aprovação do dono', () => {
  const evs = D([aprovadaSpec(0, SHA_A), propostaDia(1), julgada(2, 1), aplicada(3, 1, SHA_A, SHA_B)]);
  assert.equal(aguardando(evs, SHA_D), true);
  assert.equal(aguardando(D([aprovadaSpec(0, SHA_A)]), SHA_B), true, 'sem emenda aplicada');
});

test('aplicar-sem-aprovada-ignorada-na-leitura: aplicada de seq sem spec.emendada, rejeitada ou repetida não move a ponta', () => {
  const semJulgamento = D([aprovadaSpec(0, SHA_A), propostaDia(1), aplicada(2, 1, SHA_A, SHA_B)]);
  assert.equal(aguardando(semJulgamento, SHA_B), true, 'proposta aberta');
  const rejeitada = D([aprovadaSpec(0, SHA_A), propostaDia(1), e(2, 'emenda.rejeitada', { proposta_seq: 1, origem: 'dono' }, 'dono'), aplicada(3, 1, SHA_A, SHA_B)]);
  assert.equal(aguardando(rejeitada, SHA_B), true, 'rejeitada');
  const inexistente = D([aprovadaSpec(0, SHA_A), aplicada(1, 7, SHA_A, SHA_B)]);
  assert.equal(aguardando(inexistente, SHA_B), true, 'seq que não existe');
  const repetida = D([aprovadaSpec(0, SHA_A), propostaDia(1), julgada(2, 1), aplicada(3, 1, SHA_A, SHA_B), aplicada(4, 1, SHA_B, SHA_C)]);
  assert.equal(aguardando(repetida, SHA_C), true, 'a mesma seq só aplica uma vez');
  assert.equal(aguardando(repetida, SHA_B), false);
});

test('cadeia-quebrada-nao-conta: sha_antes que não é a ponta, ou spec de outro caminho, não move a ponta', () => {
  const quebrada = D([aprovadaSpec(0, SHA_A), propostaDia(1), julgada(2, 1), aplicada(3, 1, SHA_D, SHA_B)]);
  assert.equal(aguardando(quebrada, SHA_B), true);
  const outraSpec = D([aprovadaSpec(0, SHA_A), propostaDia(1), julgada(2, 1), aplicada(3, 1, SHA_A, SHA_B, 'docs/outra.md')]);
  assert.equal(aguardando(outraSpec, SHA_B), true);
  const tortaForma = D([aprovadaSpec(0, SHA_A), propostaDia(1), julgada(2, 1), e(3, 'spec.aplicada', { seq: 1, spec: 'docs/x.md', sha256_antes: SHA_A, sha256_depois: SHA_B, extra: 1 }, 'loop')]);
  assert.equal(aguardando(tortaForma, SHA_B), true, 'campo fora da forma');
});

test('aprovada-nova-reinicia-cadeia: spec.aprovada depois da aplicada vira a ponta; o fim da cadeia antiga deixa de valer', () => {
  const evs = D([aprovadaSpec(0, SHA_A), propostaDia(1), julgada(2, 1), aplicada(3, 1, SHA_A, SHA_B), aprovadaSpec(4, SHA_C)]);
  assert.equal(aguardando(evs, SHA_C), false);
  assert.equal(aguardando(evs, SHA_B), true);
  // a cadeia nova parte da nova aprovação: aplicada com antes = aprovação antiga não vale
  const antiga = D([aprovadaSpec(0, SHA_A), propostaDia(1), julgada(2, 1), aprovadaSpec(3, SHA_C), aplicada(4, 1, SHA_A, SHA_B)]);
  assert.equal(aguardando(antiga, SHA_B), true);
});

test('forma-spec-aplicada: forma fechada; sha só 64 hex minúsculos; campo fora ⇒ recusa; faz parte da lista de tipos', async () => {
  const { formaInvalida, TIPOS_EVENTO } = await import('../src/formas.ts');
  const ok = { seq: 1, spec: 'docs/x.md', sha256_antes: SHA_A, sha256_depois: SHA_B };
  assert.equal(formaInvalida('spec.aplicada', ok), null);
  assert.ok(TIPOS_EVENTO.includes('spec.aplicada' as never));
  for (const ruim of [{ ...ok, extra: 1 }, { ...ok, seq: 0 }, { ...ok, seq: '1' }, { ...ok, spec: '' }, { ...ok, sha256_antes: SHA_A.toUpperCase() }, { ...ok, sha256_depois: 'a'.repeat(63) }, { ...ok, sha256: SHA_A }, { spec: 'x', seq: 1, sha256_depois: SHA_B }, { seq: 1, spec: 'x', sha256_antes: SHA_A }, null, 'x']) {
    assert.notEqual(formaInvalida('spec.aplicada', ruim), null, JSON.stringify(ruim));
  }
});

test('regra-unica-estatica: shaAceito é a única decisão; painel, trilha e registro a importam e nenhum compara sha da spec por conta própria', () => {
  const fonte = (n: string): string => readFileSync(join(AQUI, '..', 'src', n), 'utf8');
  for (const n of ['painel.ts', 'trilha.ts', 'registro.ts']) {
    const t = fonte(n);
    assert.match(t, /import \{[^}]*\bshaAceito\b[^}]*\} from '\.\/emenda\.ts'/, `${n} importa shaAceito de emenda.ts`);
    assert.match(t, /\bshaAceito\(/, `${n} chama shaAceito`);
  }
  assert.match(fonte('emenda.ts'), /export function shaAceito\(/);
  // nenhum consumidor tem critério próprio: a varredura por spec.aprovada com o sha atual saiu do painel; a comparação com a última aprovação saiu da trilha e do registro
  assert.doesNotMatch(fonte('painel.ts'), /tipoDe\(ev\) === 'spec\.aprovada' && typeof/);
  assert.doesNotMatch(fonte('trilha.ts'), /ultimaAprovacao\.sha256 !==/);
  assert.doesNotMatch(fonte('registro.ts'), /specSha === ultima\b/);
});

// ---------------------------------------------------------------- GM-15 T33 (emenda 11, g.12 a g.16)

const nomesDe = (eventos: Evento[], nomes: string[]): Map<string, string> => nomesPorPapel(eventos, { nome: 'T', lider: 'L', sabio: 'S', nomes });

test('nomes-unicos-entre-vivos (g.12): o par novo leva o 1º nome que nenhum par de task NÃO integrada usa; a volta do pacote não repete nome de vivo', () => {
  // 4 nomes: T1..T4 pegam A..D; T1 e T4 integram; T5 pega A (livre) e T6 deve pegar D (livre), não B (de T2, ainda vivo) como a volta fazia
  const itens: Item[] = [ini(0, 'T1'), ini(1, 'T2'), ini(2, 'T3'), ini(3, 'T4'), ...[integ(10, 'T1'), integ(11, 'T4')], ini(20, 'T5'), ini(21, 'T6')];
  const m = nomesDe(D(itens), ['A', 'B', 'C', 'D']);
  assert.deepEqual(['T1', 'T2', 'T3', 'T4', 'T5', 'T6'].map((t) => m.get(`${t}:trabalho`)), ['A', 'B', 'C', 'D', 'A', 'D']);
  const vivos = ['T2', 'T3', 'T5', 'T6'].map((t) => m.get(`${t}:trabalho`));
  assert.equal(new Set(vivos).size, vivos.length, `nomes repetidos entre vivos: ${vivos.join(' ')}`);
});

test('nomes-unicos-entre-vivos (g.12): implementador e revisor de task viva não dividem nome; o nome volta só quando a task integra; sem nome livre cai na volta de antes', () => {
  const itens: Item[] = [ini(0, 'T14'), ini(1, 'T15'), ini(2, 'T16'), ini(3, 'T16', 'revisor')];
  const m = nomesDe(D(itens), ['A', 'B', 'C', 'D']);
  assert.deepEqual([m.get('T14:trabalho'), m.get('T15:trabalho'), m.get('T16:trabalho'), m.get('T16:revisor')], ['A', 'B', 'C', 'D']);
  const cheio = nomesDe(D([ini(0, 'T1'), ini(1, 'T2'), ini(2, 'T3')]), ['A', 'B']);
  assert.deepEqual(['T1', 'T2', 'T3'].map((t) => cheio.get(`${t}:trabalho`)), ['A', 'B', 'A'], 'mais vivos que nomes: a volta, como antes');
  // evento novo no fim nunca troca nome antigo
  const antes = nomesDe(D(itens), ['A', 'B', 'C', 'D']);
  const depois = nomesDe(D([...itens, integ(30, 'T14'), ini(31, 'T17')]), ['A', 'B', 'C', 'D']);
  for (const [k, v] of antes) assert.equal(depois.get(k), v, `${k} mudou de nome`);
  assert.equal(depois.get('T17:trabalho'), 'A', 'o nome de T14 integrada volta');
});

/** 6 integradas (10…60 min) e a T7 só aprovada (200 min): a mediana e a base da conta saem das integradas. */
const SETE = [...ciclo('T1', 0, 10), ...ciclo('T2', 20, 40), ...ciclo('T3', 50, 80), ...ciclo('T4', 90, 130), ...ciclo('T5', 140, 190), ...ciclo('T6', 200, 260),
  ini(270, 'T7'), con(271, 'T7'), ini(272, 'T7', 'revisor'), ver(470, 'T7', true)];

test('mediana-so-integradas (g.13): a mediana do plano usa só as durações das tasks integradas (a aprovada que não integrou fica de fora)', () => {
  const s = proj(P('T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'), D(SETE));
  assert.equal(s.plano.feitas, 6);
  assert.equal(s.plano.medianaS, 35 * 60, 'mediana de 10,20,30,40,50,60 = 35 min (com a T7 seriam 40)');
  assert.equal(s.plano.eta?.n, 6);
});

test('base-igual-ao-vetor (g.14): a base da previsão é o tamanho do vetor da conta (as integradas), nunca o das aprovadas', () => {
  const fatos = { branch: 'feat/GM-12-x', idPadrao: '[A-Z]+-\\d+', specs: [], plano: { tasks: ['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'] }, ledger: false, gh: 'ok', ultimas: [], sessao: 's1' };
  const s = projetarPainel(P('T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'), D(SETE), entrada({ fatos } as Partial<EntradaPainel>) as EntradaPainel & { fatos: typeof fatos });
  assert.equal(s.pronto?.previsao?.base, s.plano.eta?.n, 'a base exibida e a conta saem do mesmo vetor');
  assert.equal(s.pronto?.previsao?.base, 6);
});

const emVooIni = (min: number, task: string, extra: Record<string, unknown> = {}): Item => ini(min, task, 'implementador', extra);

test('narracao-janela (g.15): a narração cita só os despachos da última janela (mesmo minuto), não junta os de horas diferentes', () => {
  const s = proj(P('T1', 'T2', 'T3', 'T4'), D([emVooIni(0, 'T1'), emVooIni(8, 'T2'), emVooIni(11, 'T3'), emVooIni(11.5, 'T4')]));
  assert.equal(s.equipe.lider.narrativa, 'despachou T3 e T4 em paralelo');
  const um = proj(P('T1', 'T2'), D([emVooIni(0, 'T1'), emVooIni(8, 'T2')]));
  assert.equal(um.equipe.lider.narrativa, 'despachou T2');
});

test('narracao-integrando (g.15): o shell de fundo que integra entra na narração, com a task da linha de comando', () => {
  const sp = [{ id: 'b1', dono: 'orquestrador', texto: 'integrar T16 em fundo', comando: 'cd /r && node plugins/gabarito-mestre/gates/scripts/loop.mjs integrar T16 2>&1 | tail', desde: 1 }];
  const s = proj(P('T14', 'T16'), D([emVooIni(0, 'T14')]), { segundoPlano: sp } as Partial<EntradaPainel>);
  assert.match(s.equipe.lider.narrativa, /^despachou T14 · integrando T16/);
  const sem = proj(P('T14', 'T16'), D([emVooIni(0, 'T14')]), { segundoPlano: [{ ...sp[0], comando: 'sleep 5', texto: 'esperar' }] } as Partial<EntradaPainel>);
  assert.doesNotMatch(sem.equipe.lider.narrativa, /integrando/);
  const so = proj(P('T14', 'T16'), D([]), { segundoPlano: sp } as Partial<EntradaPainel>);
  assert.equal(so.equipe.lider.narrativa, 'integrando T16');
});

const ENT_ZERO = { modeloSessao: 'claude-sonnet-4-6', contexto: { percent: 30, tokens: 60_000, window: 200_000 } };
const agOpus = (extra: Partial<AgenteVivo> = {}): AgenteVivo => ({ id: 'a-1', type: 'general-purpose', description: 'T1 implementador', status: 'running', uso: { contexto: 90_000, tok: 1000, modelo: 'claude-opus-4-8' }, ...extra });

test('ctx-pct-janela-medida (g.16): o % do agente sai da janela MEDIDA do modelo dele (mesmo de outro modelo que o da sessão)', () => {
  const eq = projetarEquipe(P('T1'), D([ini(0, 'T1')]), entrada({ ...ENT_ZERO, agentes: [agOpus()], janelas: { 'claude-opus-4-8': 1_000_000 } } as Partial<EntradaPainel>));
  assert.equal(eq.agentes[0].ctxPct, 9, '90k de 1M');
  assert.equal(eq.agentes[0].ctxTok, 90_000);
  const mesmo = projetarEquipe(P('T1'), D([ini(0, 'T1')]), entrada({ ...ENT_ZERO, agentes: [agOpus({ uso: { contexto: 90_000, tok: 1, modelo: 'claude-sonnet-4-6' } })] } as Partial<EntradaPainel>));
  assert.equal(mesmo.agentes[0].ctxPct, 45, 'o modelo da sessão segue com a janela da sessão (200k)');
});

test('ctx-sem-janela-so-k (g.16): sem janela medida para o modelo do agente o % some e ficam os tokens; nenhuma tabela fixa', () => {
  const eq = projetarEquipe(P('T1'), D([ini(0, 'T1')]), entrada({ ...ENT_ZERO, agentes: [agOpus()] } as Partial<EntradaPainel>));
  assert.equal(eq.agentes[0].ctxPct, null);
  assert.equal(eq.agentes[0].ctxTok, 90_000);
  for (const ruim of [0, -5, Number.NaN, '1000000', null]) {
    const e2 = projetarEquipe(P('T1'), D([ini(0, 'T1')]), entrada({ ...ENT_ZERO, agentes: [agOpus()], janelas: { 'claude-opus-4-8': ruim } } as unknown as Partial<EntradaPainel>));
    assert.equal(e2.agentes[0].ctxPct, null, `janela ${String(ruim)}`);
  }
  assert.doesNotMatch(readFileSync(join(AQUI, '..', 'src', 'painel-equipe.ts'), 'utf8'), /1_?000_?000|200_?000|\b1m\b/i, 'sem tabela de janelas');
});

test('base-igual-ao-vetor (g.14): integrada sem duração medida (veredito com ts antes do início) não entra na base; a base é o n da ETA, não a contagem de integradas', () => {
  const fatos = { branch: 'feat/GM-12-x', idPadrao: '[A-Z]+-\\d+', specs: [], plano: { tasks: ['T1', 'T2', 'T3', 'T4', 'T5'] }, ledger: false, gh: 'ok', ultimas: [], sessao: 's1' };
  const base = D([...ciclo('T1', 0, 10), ...ciclo('T2', 20, 40), ...ciclo('T3', 50, 80)]);
  let seq = base.length;
  const cru = (min: number, tipo: TipoEvento, dados: Record<string, unknown>): Evento => ({ seq: ++seq, ts: iso(min), autor: 't', sessao: 's1', agente: 'orquestrador', tipo, dados, hash_anterior: null }) as unknown as Evento;
  // T4: iniciada em 200, concluída em 201, revisor em 202, veredito APROVADO com ts em 100 (antes do início): a duração não existe, mas ela integra
  const t4 = [cru(200, 'task.iniciada', { task: 'T4', papel: 'implementador' }), cru(201, 'task.concluida', { task: 'T4' }), cru(202, 'task.iniciada', { task: 'T4', papel: 'revisor' }),
    cru(100, 'review.veredito', { task: 'T4', veredito: 'APROVADO', rodada: 1, blocker: 0, major: 0 }), cru(203, 'task.integrada', { task: 'T4', sha: 'b'.repeat(40) })];
  const s = projetarPainel(P('T1', 'T2', 'T3', 'T4', 'T5'), [...base, ...t4], entrada({ fatos } as Partial<EntradaPainel>) as EntradaPainel & { fatos: typeof fatos });
  assert.equal(s.plano.feitas, 4);
  assert.equal(s.plano.eta?.n, 3, 'a conta tem 3 durações');
  assert.equal(s.pronto?.previsao?.base, 3, 'a base mostrada é a da conta');
});

// ---------------------------------------------------------------- g.11: rótulos do SEGUNDO PLANO (a regra; o desenho da seção depende de painel-blocos.test.ts)

test('rotulo-integrando (g.11): `integrar` e `gate-task` no comando ou na descrição ⇒ Integrando, com a task', () => {
  assert.deepEqual(rotuloDoShell({ texto: 'integrar T16', comando: 'cd /r && node plugins/gabarito-mestre/gates/scripts/loop.mjs integrar T16 2>&1 | tail' }), { tipo: 'Integrando', task: 'T16' });
  assert.deepEqual(rotuloDoShell({ texto: 'gate da T14', comando: 'node gate-task.mjs T14' }), { tipo: 'Integrando', task: 'T14' });
  assert.deepEqual(rotuloDoShell({ texto: 'integrar T3 em fundo' }), { tipo: 'Integrando', task: 'T3' }, 'só a descrição também vale');
  assert.deepEqual(rotuloDoShell({ texto: 'esperar a integração', comando: 'until grep -q integrar out.txt; do sleep 2; done' }).tipo, 'Aguardando', 'laço que só espera a integração não é integrar');
});

test('rotulo-teste (g.11): suíte de teste (node --test, npm test, mod-test.sh, claude plugin test, *.test.*) ⇒ Teste', () => {
  for (const comando of ['node --experimental-strip-types --test test/painel.test.ts', 'npm test', 'npm run test', 'bash scripts/test/mod-test.sh', 'claude plugin test .', 'node x/painel-pouso.test.mjs', 'bash scripts/test/texto.test.sh']) {
    assert.equal(rotuloDoShell({ texto: 'rodar', comando }).tipo, 'Teste', comando);
  }
  assert.equal(rotuloDoShell({ texto: 'Find mod test setup', comando: 'grep -rn setup mod' }).tipo, 'Comando', 'a busca "mod test setup" não é teste');
});

test('rotulo-aguardando (g.11): laço de espera (until/while … sleep|grep) ⇒ Aguardando', () => {
  assert.equal(rotuloDoShell({ texto: 'esperar', comando: 'until grep -q pronto out.txt; do sleep 3; done' }).tipo, 'Aguardando');
  assert.equal(rotuloDoShell({ texto: 'esperar', comando: 'while ! test -f x; do sleep 1; done' }).tipo, 'Aguardando');
  assert.equal(rotuloDoShell({ texto: 'aguardando', comando: 'while true; do date; done' }).tipo, 'Comando', 'laço sem sleep nem grep não espera nada');
});

test('rotulo-comando (g.11): o resto ⇒ Comando, sem task inventada; entrada fora da forma não lança', () => {
  assert.deepEqual(rotuloDoShell({ texto: 'listar arquivos', comando: 'ls -la' }), { tipo: 'Comando', task: null });
  for (const ruim of [null, undefined, {}, { texto: 7, comando: {} }]) assert.deepEqual(rotuloDoShell(ruim as never), { tipo: 'Comando', task: null });
  assert.deepEqual(integrandoDe('x'), []);
});

test('rotulo-task-pelo-cwd (g.11): a task vem do cwd da worktree, depois de `integrar|gate-task <T>`, depois da descrição; sem prova ⇒ null', () => {
  assert.equal(rotuloDoShell({ texto: 'rodar testes', comando: 'cd /r/.harness/worktrees/T14 && node --test test/a.test.ts' }).task, 'T14');
  assert.equal(rotuloDoShell({ texto: 'testes da T9', comando: 'node --test x' }).task, 'T9');
  assert.equal(rotuloDoShell({ texto: 'rodar', comando: 'cd /r/.harness/worktrees/T14b && npm test' }).task, 'T14b');
  assert.equal(rotuloDoShell({ texto: 'rodar', comando: 'node --test x' }).task, null);
  assert.equal(rotuloDoShell({ texto: 'rodar', comando: 'cd /r/.harness/worktrees/T14 && node scripts/loop.mjs integrar T16' }).task, 'T14', 'o cwd vence o argumento');
});

test('fonte-unica-shell-integrando (g.11): o literal do painel é o mesmo do hook Stop (stop-loop.mjs, SHELL_INTEGRANDO)', () => {
  const stop = readFileSync(join(AQUI, '..', 'scripts', 'stop-loop.mjs'), 'utf8');
  const m = /const SHELL_INTEGRANDO = (\/.+\/);/.exec(stop);
  assert.ok(m !== null, 'stop-loop.mjs declara SHELL_INTEGRANDO');
  assert.equal(String(SHELL_INTEGRANDO), (m as RegExpExecArray)[1]);
});

// ── GM-15 T8 (REQ-ENT-1 c, d): `entregueDe`, a mesma regra de encerramento da guarda (`encerramentoDe`) ─────────────────────────────────────
test('entregue-de: encerrada ⇒ {id, versao}; reaberta depois ⇒ null; versão do encerramento > release medido; id inseguro ou diário torto ⇒ null', () => {
  let seq = 0;
  const e = (tipo: string, dados: Record<string, unknown>, ts: string) => ({ seq: ++seq, ts, autor: 'a', sessao: 's', agente: 'painel', tipo, dados, hash_anterior: null }) as unknown as Evento;
  const rel = e('fato.medido', { chave: 'release', fonte: 'gh', valor: { tag: 'v2.1.0-alpha.1' } }, '2026-11-15T09:00:00.000Z');
  const enc = e('entrega.encerrada', { entrega: 'GM-9', pr: 3, via: 'head', mergeado_em: '2026-11-15T10:00:00.000Z' }, '2026-11-15T10:00:01.000Z');
  assert.deepEqual(entregueDe([enc], 'GM-9'), { id: 'GM-9', versao: null });
  // r1 MAJOR-3: o release medido é o último do repo, sem amarra ao PR nem ao mergeado_em ⇒ não dá versão (nunca "2.1.0" de "v2.1.0-alpha.1")
  assert.deepEqual(entregueDe([rel, enc], 'GM-9'), { id: 'GM-9', versao: null });
  assert.equal(entregueDe([rel, enc], 'GM-8'), null, 'o encerramento é da entrega do evento');
  const reab = e('entrega.reaberta', { entrega: 'GM-9', em: '2026-11-15T11:00:00.000Z' }, '2026-11-15T11:00:01.000Z');
  assert.equal(entregueDe([rel, enc, reab], 'GM-9'), null, 'reaberta pelo dono deixa de ser entregue');
  const comVersao = e('entrega.encerrada', { entrega: 'GM-7', pr: 4, via: 'titulo', mergeado_em: '2026-11-15T10:00:00.000Z', versao: '3.0.0' }, '2026-11-15T12:00:01.000Z');
  assert.deepEqual(entregueDe([rel, comVersao], 'GM-7'), { id: 'GM-7', versao: '3.0.0' });
  // a versão do encerramento inteira, pré-release incluída (o caso real de hoje: tag v2.1.0-alpha.2)
  const alpha = e('entrega.encerrada', { entrega: 'GM-15', pr: 23, via: 'titulo', mergeado_em: '2026-11-15T20:00:00.000Z', versao: '2.1.0-alpha.2' }, '2026-11-15T20:00:01.000Z');
  assert.deepEqual(entregueDe([rel, alpha], 'GM-15'), { id: 'GM-15', versao: '2.1.0-alpha.2' });
  const torta = e('entrega.encerrada', { entrega: 'GM-16', pr: 24, via: 'titulo', mergeado_em: '2026-11-15T20:00:00.000Z', versao: 'versão 2.1.0 final' }, '2026-11-15T20:00:02.000Z');
  assert.deepEqual(entregueDe([rel, torta], 'GM-16'), { id: 'GM-16', versao: null }, 'versão fora da forma semver não vira X.Y.Z recortado');
  assert.equal(entregueDe(null, 'GM-9'), null);
  assert.equal(entregueDe([enc], 'GM 9'), null);
  assert.equal(entregueDe([enc, { ...enc }], 'GM-9'), null, 'diário que não ordena (seq repetido) não afirma');
});

// ── review r1 MAJOR-2: a entregue que é só a "última conhecida" (branch sem ID, diário `_sem-id`) não zera o que é do `_sem-id`; o pedido de /clear é
// da sessão e nunca some com a entrega encerrada ───────────────────────────────────────────────────────────────────────────────────────────
test('entregue-so-zera-a-entrega: em main (diário _sem-id) a GM-14 encerrada mantém PAROU, DEPENDE e ATENÇÃO do _sem-id; o /clear da sessão fica sempre', () => {
  const fatosMain = { branch: 'main', idPadrao: '[A-Z]+-\\d+', specs: [], plano: null, ledger: false, gh: 'ok', ultimas: [], sessao: 's1' };
  const base = (extra: Record<string, unknown> = {}) => ({
    decisaoEntrega: null, pausado: false, contexto: { percent: null, tokens: null, window: null }, limites: { h5: null, d7: null }, x: 50, agentes: [],
    pacote: { nome: 'Terra Média', lider: 'GANDALF', sabio: 'ELROND', nomes: ['ARAGORN', 'LEGOLAS'] }, notificacao: null, agoraMs: AGORA, fuso: 'UTC', titulo: null, politica: { politica: 'continua', dias: null },
    entregaId: null, modeloSessao: null, specSha: null, fatos: fatosMain, ...extra,
  }) as unknown as Parameters<typeof projetarPainel>[2];
  const ev = (tipo: string, dados: unknown, seq: number, agente = 'orquestrador'): Evento => ({ seq, ts: iso(seq), autor: 't', sessao: 's1', agente, tipo, dados, hash_anterior: null } as unknown as Evento);
  const semId = [
    ev('nota', { tipo: 'pendencia', texto: 'renovar o certificado' }, 1, 'implementador'),
    ev('sombra.consulta', { pergunta_hash: 'c'.repeat(64), req: 'REQ-A-1' }, 2, 'sombra'),
    ev('loop.parar', { motivo: 'sem_progresso' }, 3), ev('loop.parar', { motivo: 'sem_progresso' }, 4), ev('loop.parar', { motivo: 'sem_progresso' }, 5),
  ];
  const entregue = { id: 'GM-14', versao: null };
  const proxima = { tipo: 'nenhuma', texto: 'nenhuma próxima anotada', acoes: [] };
  // controle: sem encerramento, o _sem-id mostra os 3
  const sem = projetarPainel(null, semId, base());
  assert.ok(sem.parar !== null && sem.parar !== undefined, 'controle: PAROU do _sem-id');
  // a GM-14 encerrada é a última conhecida (não é o diário projetado) ⇒ nada do _sem-id some
  const ult = projetarPainel(null, semId, base({ entregue, proxima, entregueDoDiario: false }));
  assert.deepEqual(ult.entregue, entregue);
  assert.ok(ult.parar !== null && ult.parar !== undefined, `PAROU do _sem-id continua: ${JSON.stringify(ult.parar)}`);
  assert.ok(ult.depende.some((i) => i.motivo === 'renovar o certificado'), `pendência do _sem-id continua: ${JSON.stringify(ult.depende)}`);
  assert.ok(ult.atencao.some((a) => /consulta à Sombra sem decisão/.test(a)), `ATENÇÃO do _sem-id continua: ${JSON.stringify(ult.atencao)}`);
  assert.equal(renderPainel(ult, { preset: 'esquadrao', largura: 100, tema: 'color' } as never).length > 1, true, 'com item pendente, os blocos (não a linha única)');
  // a entregue É o diário projetado ⇒ os itens dela somem (d)(ii) ...
  const daEnt = projetarPainel(null, semId, base({ entregue, proxima, entregueDoDiario: true }));
  assert.equal(daEnt.parar, null);
  assert.ok(daEnt.depende.every((i) => i.motivo === 'nada depende de você'), JSON.stringify(daEnt.depende));
  assert.deepEqual(daEnt.atencao, []);
  // ... mas o pedido de /clear é da sessão, não da entrega: fica nos dois casos
  for (const doDiario of [true, false]) {
    const c = projetarPainel(null, semId, base({ entregue, proxima, entregueDoDiario: doDiario, pousoPendente: true }));
    assert.ok(c.depende.some((i) => i.motivo === 'limpar a conversa'), `${doDiario}: /clear continua: ${JSON.stringify(c.depende)}`);
  }
});

// ── review r1 MINOR-4: cada guarda da linha única (`linhaEntregue`) tem caso próprio que a derruba sozinha: fonte que falhou, pergunta, PAROU, ATENÇÃO ──
test('entregue-com-pendencia-volta-aos-blocos: fonte falha, pergunta, PAROU ou ATENÇÃO que não são da entrega ⇒ os blocos, nunca a linha única', () => {
  const fatosMain = { branch: 'main', idPadrao: '[A-Z]+-\\d+', specs: [], plano: null, ledger: false, gh: 'ok', ultimas: [], sessao: 's1' };
  const base = (extra: Record<string, unknown> = {}) => ({
    decisaoEntrega: null, pausado: false, contexto: { percent: null, tokens: null, window: null }, limites: { h5: null, d7: null }, x: 50, agentes: [],
    pacote: { nome: 'Terra Média', lider: 'GANDALF', sabio: 'ELROND', nomes: ['ARAGORN', 'LEGOLAS'] }, notificacao: null, agoraMs: AGORA, fuso: 'UTC', titulo: null, politica: { politica: 'continua', dias: null },
    entregaId: null, modeloSessao: null, specSha: null, fatos: fatosMain,
    entregue: { id: 'GM-14', versao: null }, proxima: { tipo: 'nenhuma', texto: 'nenhuma próxima anotada', acoes: [] }, entregueDoDiario: false, ...extra,
  }) as unknown as Parameters<typeof projetarPainel>[2];
  const ev = (tipo: string, dados: unknown, seq: number, agente = 'orquestrador'): Evento => ({ seq, ts: iso(seq), autor: 't', sessao: 's1', agente, tipo, dados, hash_anterior: null } as unknown as Evento);
  const linhas = (evs: Evento[], extra: Record<string, unknown> = {}) => renderPainel(projetarPainel(null, evs, base(extra)), { preset: 'esquadrao', largura: 100, tema: 'color' } as never).map((l) => (Array.isArray(l) ? l.map((s) => s.texto).join('') : l.texto));
  // controle: nada além da entregue ⇒ a linha única
  assert.deepEqual(linhas([]), ['GABARITO · GM-14 entregue · nenhuma próxima anotada']);
  const casos: Array<[string, Evento[], Record<string, unknown>, RegExp]> = [
    ['fonte que falhou', [], { fontesFalhas: ['as specs'] }, /specs/],
    ['pergunta', [ev('nota', { tipo: 'duvida', texto: 'qual cor?', opcoes: ['azul', 'verde'] }, 1, 'implementador')], {}, /qual cor\?/],
    ['PAROU', [1, 2, 3].map((n) => ev('loop.parar', { motivo: 'sem_progresso' }, n)), {}, /PAROU/],
    ['ATENÇÃO', [ev('sombra.consulta', { pergunta_hash: 'd'.repeat(64), req: 'REQ-A-1' }, 1, 'sombra')], {}, /consulta à Sombra/],
  ];
  for (const [nome, evs, extra, re] of casos) {
    const ls = linhas(evs, extra);
    assert.ok(ls.length > 1, `${nome}: blocos, não a linha única: ${JSON.stringify(ls)}`);
    assert.ok(ls.some((l) => re.test(l)), `${nome}: o item aparece: ${JSON.stringify(ls)}`);
  }
});

// ---------------------------------------------------------------- GM-15 T9 (REQ-ENT-2): o alvo é só o que não foi feito; plano relido

const fora = (t: number, task: string, como: 'adiada' | 'cortada' = 'adiada') => e(t, 'task.fora', { task, como, motivo: 'fora do corte', origem: 'sombra', fonte: 'spec:35' });
const fatosT9 = (ids: string[]) => ({ branch: 'feat/GM-12-x', idPadrao: '[A-Z]+-\\d+', specs: [], plano: { tasks: ids }, ledger: false, gh: 'ok', ultimas: [], sessao: 's1' });
const projNovo = (plano: Plano, eventos: Evento[], extra: Partial<EntradaPainel> = {}): EstadoPainel =>
  projetarPainel(plano, eventos, entrada({ fatos: fatosT9(plano.tasks.map((t) => t.id)), ...extra } as Partial<EntradaPainel>) as EntradaPainel);
const desenho = (s: EstadoPainel, largura = 100): string => renderPainel(s, { preset: 'esquadrao', tema: 'mono', narracao: true, largura }).map((l) => l.map((x) => x.texto).join('')).join('\n');

test('adiada-fora-do-alvo (painel): 58 tasks, 57 integradas e a T8 adiada ⇒ PRONTO "57 de 57", 100 %, sem a T8 na fila nem em voo', () => {
  const ids = Array.from({ length: 58 }, (_, i) => `T${i + 1}`);
  const itens: Item[] = [];
  ids.forEach((id, i) => { if (id !== 'T8') itens.push(...ciclo(id, i * 10, i * 10 + 5)); });
  itens.push(fora(58 * 10, 'T8'));
  const s = projNovo(P(...ids), D(itens));
  assert.equal(s.parar, null, 'diário válido: nenhum PAROU');
  assert.deepEqual([s.pronto?.integradas, s.pronto?.total], [57, 57], 'a adiada sai do denominador');
  assert.deepEqual([s.plano.feitas, s.plano.total, s.plano.pct], [57, 57, 100]);
  assert.equal(s.pronto?.previsao ?? null, null, 'nada falta: sem previsão');
  assert.equal(s.plano.tasks.some((t) => t.id === 'T8'), false, 'a task fora não é item do alvo');
  assert.equal(s.equipe.lider.narrativa, 'todas as tasks integradas');
  const tela = desenho(s);
  assert.match(tela, /57\/57 tasks/);
  assert.doesNotMatch(tela, /\bT8\b/);
});

test('cortada-fora-do-alvo: a cortada também sai do denominador e da fila; a pendente que sobra continua na conta', () => {
  const s = projNovo(P('T1', 'T2', 'T3'), D([...ciclo('T1', 0, 5), fora(10, 'T3', 'cortada')]));
  assert.deepEqual([s.pronto?.integradas, s.pronto?.total, s.plano.total, s.plano.pct], [1, 2, 2, 50]);
  assert.deepEqual(s.plano.tasks.map((t) => t.id), ['T1', 'T2']);
});

test('fora-nao-aparece-no-depende: a task no limite de revisões que vira adiada sai do DEPENDE e o PAROU de teto dela some', () => {
  const noTeto: Item[] = [ini(0, 'T2'), con(1, 'T2'), ini(2, 'T2', 'revisor'), ver(3, 'T2', false, 1, 1), ini(4, 'T2', 'correcao'), con(5, 'T2'), ini(6, 'T2', 'revisor'), ver(7, 'T2', false, 2, 1)];
  const antes = projNovo(P('T1', 'T2'), D([...ciclo('T1', 20, 25), ...noTeto, parar(30, 'teto_rodadas', { task: 'T2' })]));
  assert.ok(motivos(antes).some((m) => /T2/.test(m)), `antes: ${JSON.stringify(motivos(antes))}`);
  const depois = projNovo(P('T1', 'T2'), D([...ciclo('T1', 20, 25), ...noTeto, parar(30, 'teto_rodadas', { task: 'T2' }), fora(40, 'T2')]));
  assert.equal(depois.parar, null);
  assert.equal(motivos(depois).some((m) => /T2/.test(m)), false, JSON.stringify(motivos(depois)));
  assert.deepEqual([depois.pronto?.integradas, depois.pronto?.total], [1, 1]);
});

test('plano-invalido-mostra-interrogacao (núcleo): `planoInvalido` ⇒ sem PRONTO, FASE "?" com o motivo, DEPENDE "?" e nenhum PAROU de diário por task fora do plano', () => {
  const evs = D([...ciclo('T1', 0, 5), ini(10, 'T2')]);
  const s = projetarPainel(null, evs, entrada({ fatos: { ...fatosT9([]), plano: null }, planoInvalido: 'plano.json não é JSON', fontesFalhas: ['o plano'] } as Partial<EntradaPainel>) as EntradaPainel);
  assert.equal(s.pronto, null, 'nunca o plano velho');
  assert.equal(s.parar, null, 'plano ilegível não é diário inválido');
  assert.equal(s.fase?.numero, null);
  assert.match(String(s.fase?.motivo), /plano\.json não é JSON/);
  assert.ok(motivos(s).includes('depende de você: ? (não consegui ler o plano)'), JSON.stringify(motivos(s)));
  const tela = desenho(s);
  assert.match(tela, /FASE \? de 7/);
  assert.match(tela, /\? plano inválido: plano.json não é JSON/, 'o render troca o ponto por espaço (natural), o motivo chega');
});

test('reaberta-invalida-gravada-mostra-interrogacao (GM-15 T25, REQ-HIG-1 D): a task com origem inválida vira "?" nomeando a causa, no DEPENDE e no desenho real; as outras seguem e não há PAROU de diário', () => {
  const evs = D([ini(0, 'T1'), e(1, 'task.reaberta', { task: 'T1', origem: 'xpto' }), ...ciclo('T2', 10, 15)]);
  const s = projNovo(P('T1', 'T2'), evs);
  assert.equal(s.parar, null, 'um evento ruim de 1 task não derruba o diário');
  assert.deepEqual(s.plano.tasks.map((t) => t.id), ['T2'], 'a task inválida não é pintada com estado inventado');
  assert.ok(motivos(s).includes('depende de você: ? (T1: a reabertura gravada tem origem inválida)'), JSON.stringify(motivos(s)));
  assert.match(desenho(s), /\? \(T1: a reabertura gravada tem origem inválida\)/, 'o texto desenhado pelo render real nomeia a task e a causa');
  const deRuim = projNovo(P('T1', 'T2'), D([ini(0, 'T1'), e(1, 'task.reaberta', { task: 'T1', origem: 'dono', de: 'x' })]));
  assert.ok(motivos(deRuim).includes('depende de você: ? (T1: a reabertura gravada tem o campo de volta inválido)'), JSON.stringify(motivos(deRuim)));
  // controle: sem o evento ruim, nenhum "?" de task
  assert.equal(motivos(projNovo(P('T1', 'T2'), D([ini(0, 'T1')]))).some((m) => /reabertura gravada/.test(m)), false);
});

// ---------------------------------------------------------------- GM-15 T19 (REQ-AUT-2 c, REQ-POU-3, REQ-POU-4): trava, pouso e loop avisam no painel
// Mutações: M19-d a trava avisa antes dos 30 min ⇒ trava-30min-avisa-painel · M19-e o relógio da trava pelo último `loop.parar` regravado ⇒
// parar-regravado-nao-zera-o-relogio · M19-f trava com agente vivo ⇒ trava-com-agente-vivo-nao-avisa · M19-g contexto alto sem conferir o `sessao.pouso` da sessão ⇒
// contexto-alto-sem-pouso-avisa-painel · M19-h contexto alto sem o loop armado ⇒ contexto-alto-so-com-loop-armado · M19-i "ligar o loop" sem trabalho a seguir ⇒
// sem-loop-dinamico-avisa-painel · M19-j o pedido de /clear com o loop desligado ⇒ clear-so-com-wakeup-painel
import { CMD_LIGAR_LOOP, MOTIVO_LIGAR_ANTES_DO_CLEAR, MOTIVO_LIGAR_LOOP, motivoContextoAlto } from '../src/depende.ts';
import { TRAVA_LONGA_MS } from '../src/painel.ts';
import { pendenciasAprendizado } from '../src/pendencias.ts';

/** T1 no teto de rodadas: o último evento de progresso (o 2º veredito) cai no minuto 7. */
/** As pendências de aprendizado das reprovações já fechadas (sem elas `proximaAcao` é `aprender`, não `parar`; o Stop também as trata à parte). */
const TETO_T1: Item[] = [ini(0, 'T1'), con(1, 'T1'), ini(2, 'T1', 'revisor'), ver(3, 'T1', false, 1, 1), ini(4, 'T1', 'correcao'), con(5, 'T1'), ini(6, 'T1', 'revisor'), ver(7, 'T1', false, 2, 1),
  e(7, 'aprendizado.nada', { gatilho: { sessao: 's1', seq: 4 }, motivo: 'teste' }, 'ap'), e(7, 'aprendizado.nada', { gatilho: { sessao: 's1', seq: 8 }, motivo: 'teste' }, 'ap')];
const comandos = (s: EstadoPainel): string[] => s.depende.flatMap((i) => i.acoes.map((a) => a.comando ?? ''));

test('trava-30min-avisa-painel (REQ-AUT-2 c): parar há mais de 30 min ⇒ "parado há N min: <motivo>", o comando só no botão; até 30 min, nada', () => {
  const s = projNovo(P('T1'), D(TETO_T1));
  const it = s.depende.find((i) => i.motivo.startsWith('parado há'));
  assert.ok(it !== undefined, JSON.stringify(motivos(s)));
  assert.equal(it.motivo, 'parado há 173 min: teto de rodadas de review em T1');
  assert.ok(it.acoes.some((a) => a.comando === '/gabarito-mestre:liberar T1'), 'o comando está no botão');
  assert.doesNotMatch(it.motivo, /\/|gabarito/, 'o texto não leva o comando');
  assert.equal(s.depende.filter((i) => i.acoes.some((a) => a.comando === '/gabarito-mestre:liberar T1')).length, 1, 'o teto não repete: 1 item com o botão');
  assert.match(desenho(s), /parado há 173 min: teto de rodadas de review em T1/, 'o render desenha o aviso');
  assert.equal(TRAVA_LONGA_MS, 30 * 60_000);
  // 30 min exatos ainda não é trava longa; 31 é
  const ultimo = T0 + 7 * 60_000;
  assert.ok(!motivos(projNovo(P('T1'), D(TETO_T1), { agoraMs: ultimo + TRAVA_LONGA_MS })).some((m) => m.startsWith('parado há')));
  assert.ok(motivos(projNovo(P('T1'), D(TETO_T1), { agoraMs: ultimo + TRAVA_LONGA_MS + 60_000 })).includes('parado há 31 min: teto de rodadas de review em T1'));
});

test('trava-30min-avisa-painel: com o PAROU do diário (linha fixa, com a hora e os botões), o aviso é 1 linha do ATENÇÃO; nenhum item novo', () => {
  const s = projNovo(P('T1', 'T2'), D([...ciclo('T1', 0, 5), parar(10)]));
  assert.ok(s.parar !== null);
  assert.equal(s.parar.texto, '3 paradas sem progresso', 'a linha do PAROU não muda');
  assert.equal(s.atencao[0], 'parado há 170 min: 3 paradas sem progresso');
  assert.match(desenho(s), /parado há 170 min: 3 paradas sem progresso/, 'o render desenha o aviso');
  assert.ok(!motivos(s).some((m) => m.startsWith('parado há')));
  // controle: 20 min depois do PAROU ainda não é trava longa
  assert.ok(!projNovo(P('T1', 'T2'), D([...ciclo('T1', 0, 5), parar(10)]), { agoraMs: T0 + 30 * 60_000 }).atencao.some((a) => a.startsWith('parado há')));
});

test('parar-regravado-nao-zera-o-relogio: o mod regrava o `loop.parar` a cada evento; o relógio da trava conta do 1º da sequência', () => {
  const s = projNovo(P('T1', 'T2'), D([...ciclo('T1', 0, 5), parar(10), parar(170)]));
  assert.equal(s.atencao[0], 'parado há 170 min: 3 paradas sem progresso');
});

test('motivo-novo-aviso-novo (painel): progresso depois da trava recomeça o relógio; a trava nova conta dela', () => {
  // T1 no teto às 7; um CI verde às 160 (evento de progresso) e nada mais: o relógio recomeça das 160 ⇒ 20 min, sem aviso
  const evs = D([...TETO_T1, e(160, 'ci.resultado', { verde: true })]);
  assert.ok(!motivos(projNovo(P('T1'), evs)).some((m) => m.startsWith('parado há')), JSON.stringify(motivos(projNovo(P('T1'), evs))));
  { const m = motivos(projNovo(P('T1'), evs, { agoraMs: T0 + 200 * 60_000 })); assert.ok(m.some((x) => x.startsWith('parado há 40 min: ')), JSON.stringify(m)); }
});

test('trava-com-agente-vivo-nao-avisa: agente vivo, integração em segundo plano ou pausa não é trava', () => {
  const evs = D(TETO_T1);
  const tem = (s: EstadoPainel) => motivos(s).some((m) => m.startsWith('parado há'));
  assert.ok(tem(projNovo(P('T1'), evs)), 'controle');
  assert.ok(!tem(projNovo(P('T1'), evs, { agentes: [vivo('T1 correcao')] })), 'agente vivo');
  assert.ok(!tem(projNovo(P('T1'), evs, { segundoPlano: [{ id: 'b1', texto: 'integrar T1', comando: 'node loop.mjs integrar T1', dono: 'orquestrador', desde: AGORA - 60_000 }] } as Partial<EntradaPainel>)), 'integrando');
  assert.ok(!tem(projNovo(P('T1'), evs, { pausado: true })), 'pausado');
  assert.ok(!tem(projNovo(P('T1'), D(ciclo('T1', 0, 5)))), 'tudo integrado não é trava');
});

// pouso e loop: a sessão do painel é S1, medida pelo mod 10 s antes de agora
const med = (percent: number, sessaoAtual: string | null = 'S1') => ({ x: 50, agoraMs: AGORA, sessaoAtual, leituras: [{ sessao: 'S1', percent, fonte: 'mod', emMs: AGORA - 10_000 }] });
const pouso = (t: number, sessao = 'S1') => e(t, 'sessao.pouso', { percent: 60, x: 50 }, sessao);
/** T1 aprovada às 3 (fronteira), integrada às 4; T2 pendente (há o que despachar). */
const FRONTEIRA: Item[] = [ini(0, 'T1'), con(1, 'T1'), ini(2, 'T1', 'revisor'), ver(3, 'T1', true), integ(4, 'T1')];
const projP = (itens: Item[], extra: Partial<EntradaPainel> & Record<string, unknown>) =>
  projNovo(P('T1', 'T2'), D(itens), { agoraMs: AGORA, onboarding: true, ...extra } as Partial<EntradaPainel>);

test('contexto-alto-sem-pouso-avisa-painel (REQ-POU-3): contexto >= X, sem `sessao.pouso` desta sessão na fronteira e loop armado ⇒ "limpar a conversa", quem limpa é o mod', () => {
  const s = projP(FRONTEIRA, { medicaoPouso: med(62), loopDinamico: 'armado' });
  assert.ok(motivos(s).includes(motivoContextoAlto(62, 50)), JSON.stringify(motivos(s)));
  assert.match(desenho(s), /limpar a conversa: contexto em 62 % \(teto 50 %\); quem limpa é o mod, não o agente/);
  assert.ok(!comandos(s).includes('/clear'), 'quem limpa é o mod: sem botão de /clear');
  // abaixo de X, sem leitura própria (outra sessão) ou leitura velha ⇒ nada
  assert.ok(!motivos(projP(FRONTEIRA, { medicaoPouso: med(49), loopDinamico: 'armado' })).some((m) => m.startsWith('limpar a conversa')));
  assert.ok(!motivos(projP(FRONTEIRA, { medicaoPouso: med(62, 'S9'), loopDinamico: 'armado' })).some((m) => m.startsWith('limpar a conversa')));
  // entrega concluída (tudo integrado, sem pendência de aprendizado): o Stop também não avisa
  const tudo = D([...FRONTEIRA, ...ciclo('T2', 10, 15)]);
  const ap = pendenciasAprendizado(P('T1', 'T2'), tudo).map((x) => e(20, 'aprendizado.nada', { gatilho: { sessao: x.sessao, seq: x.seq }, motivo: 'teste' }, 'ap'));
  assert.ok(ap.length > 0);
  assert.ok(!motivos(projP([...FRONTEIRA, ...ciclo('T2', 10, 15), ...ap], { medicaoPouso: med(62), loopDinamico: 'armado' })).some((m) => m.startsWith('limpar a conversa')), 'concluir');
  // pouso desta sessão numa fronteira anterior (antes do último veredito) não conta: avisa
  assert.ok(motivos(projP([pouso(-1), ...FRONTEIRA], { medicaoPouso: med(62), loopDinamico: 'armado' })).includes(motivoContextoAlto(62, 50)));
  // esta sessão já pousou nesta fronteira ⇒ o aviso de contexto não sai: o que aparece é o pedido de /clear (a regra única `pedidoDeClear`), adiado ou não
  const pousou = projP([...FRONTEIRA, pouso(5, 'S1')], { medicaoPouso: med(62), loopDinamico: 'armado' });
  assert.deepEqual(motivos(pousou).filter((m) => m.startsWith('limpar a conversa')), ['limpar a conversa'], JSON.stringify(motivos(pousou)));
  const adiado = projP([...FRONTEIRA, pouso(5, 'S1'), e(6, 'dono.resposta', { pergunta: 'S1:1', rotulo: 'agora não (loop parado, contexto em 60 %)' }, 'S1')], { medicaoPouso: med(62), loopDinamico: 'armado' });
  assert.ok(!motivos(adiado).some((m) => m.startsWith('limpar a conversa')), `adiado: o pedido some e o aviso de contexto não o repete ${JSON.stringify(motivos(adiado))}`);
});

test('contexto-alto-so-com-loop-armado (REQ-POU-4): sem o loop armado nunca há "limpar a conversa"; desligado ⇒ "ligar o loop automático"', () => {
  const nc = projP(FRONTEIRA, { medicaoPouso: med(62) });
  assert.ok(!motivos(nc).some((m) => m.startsWith('limpar a conversa') || m.startsWith('ligar o loop')), 'não conferível: nada');
  const off = projP(FRONTEIRA, { medicaoPouso: med(62), loopDinamico: 'ausente' });
  assert.ok(!motivos(off).some((m) => m.startsWith('limpar a conversa')), JSON.stringify(motivos(off)));
  assert.ok(motivos(off).includes(MOTIVO_LIGAR_LOOP));
});

test('sem-loop-dinamico-avisa-painel (REQ-POU-4): com onboarding, sinal "ausente" da sessão e trabalho a seguir ⇒ "ligar o loop automático" com o botão; senão nada', () => {
  const s = projP(FRONTEIRA, { loopDinamico: 'ausente' });
  const it = s.depende.find((i) => i.motivo === MOTIVO_LIGAR_LOOP);
  assert.ok(it !== undefined, JSON.stringify(motivos(s)));
  assert.deepEqual(it.acoes, [{ rotulo: 'ligar o loop', comando: CMD_LIGAR_LOOP }]);
  assert.match(desenho(s), /ligar o loop automático: sem ele nada retoma o trabalho depois do pouso/);
  const sem = (extra: Record<string, unknown>, itens: Item[] = FRONTEIRA) => !motivos(projP(itens, extra)).includes(MOTIVO_LIGAR_LOOP);
  assert.ok(sem({ loopDinamico: 'armado' }), 'armado');
  assert.ok(!sem({ loopDinamico: null }), 'não conferível (nao_conferivel, velho, sem arquivo) = desligado, a régua do Stop');
  assert.ok(sem({}), 'sem o sinal lido');
  assert.ok(sem({ loopDinamico: 'ausente', onboarding: false }), 'sem onboarding o mod não grava o sinal');
  assert.ok(sem({ loopDinamico: 'ausente' }, [...FRONTEIRA, ...ciclo('T2', 10, 15)]), 'tudo integrado: nada a seguir');
});

test('clear-so-com-wakeup-painel (REQ-POU-4, aprendizado 185): pouso pendente com o loop desligado ⇒ nenhum /clear no painel; armado ⇒ o "limpar" de sempre', () => {
  const itens = [...FRONTEIRA, pouso(5, 'S1')];
  const off = projP(itens, { medicaoPouso: med(62), loopDinamico: 'ausente' });
  assert.ok(!comandos(off).includes('/clear'), JSON.stringify(off.depende));
  assert.ok(!motivos(off).includes('limpar a conversa'));
  assert.ok(motivos(off).includes(MOTIVO_LIGAR_ANTES_DO_CLEAR));
  assert.equal(motivos(off).filter((m) => m.startsWith('ligar o loop')).length, 1, 'um item só');
  // r1 MAJOR-1: não conferível (null) é desligado: nunca /clear, manda ligar o loop
  const nc = projP(itens, { medicaoPouso: med(62), loopDinamico: null });
  assert.ok(!comandos(nc).includes('/clear'), JSON.stringify(nc.depende));
  assert.ok(motivos(nc).includes(MOTIVO_LIGAR_ANTES_DO_CLEAR));
  const on = projP(itens, { medicaoPouso: med(62), loopDinamico: 'armado' });
  assert.ok(comandos(on).includes('/clear'));
  assert.ok(motivos(on).includes('limpar a conversa'));
});

// ---------------------------------------------------------------- GM-15 T36 r1 MAJOR-3 (emenda 25 m.4): emenda aplicada e revertida pelo dono

test('painel-spec-divergente-interroga-com-motivo: a spec vira "?" com o motivo e o DEPENDE não ganha item; o desfazer devolve o ✓', () => {
  const SPEC = 'docs/superpowers/specs/2026-11-20-gm12-design.md';
  const [A, B, C] = ['a', 'b', 'c'].map((x) => x.repeat(64));
  const fatos = (sha: string) => ({ branch: 'feat/GM-12-x', idPadrao: '[A-Z]+-\\d+', specs: [{ caminho: SPEC, pbi: 'GM-12', sha256: sha, secoes: 3, titulo: 'x' }], plano: { tasks: ['T1'] }, ledger: false, gh: 'ok', ultimas: [], sessao: 's1' });
  const base: Item[] = [
    e(1, 'spec.aprovada', { spec: SPEC, sha256: A }, 'dono'),
    e(2, 'emenda.proposta', { req: 'REQ-DIA-1', diff: 'd', fato: 'f', alternativa: 'a', evidencia: 'e', causa: 'tecnica' }, 'emendas'),
    e(3, 'spec.emendada', { proposta_seq: 1, origem: 'sombra' }, 'sombra'),
    e(4, 'spec.aplicada', { seq: 1, spec: SPEC, sha256_antes: A, sha256_depois: B }, 'loop'),
  ];
  const projeta = (itens: Item[], sha: string) => projetarPainel(P('T1'), D(itens), entrada({ fatos: fatos(sha) } as Partial<EntradaPainel>) as EntradaPainel);
  const controle = projeta(base, B);
  assert.equal(controle.trilha.marcas[1], '✓', 'a aprovação da Sombra vale: sem divergência');
  const rev = e(5, 'emenda.rejeitada', { proposta_seq: 1, origem: 'dono' }, 'dono');
  const s = projeta([...base, rev], B);
  assert.equal(s.trilha.marcas[1], '?');
  assert.equal(s.trilha.motivos[1], 'texto da emenda 1 revertida ainda na spec');
  assert.equal(JSON.stringify(s.depende).includes('revertida'), false, `nada no DEPENDE: ${JSON.stringify(s.depende)}`);
  assert.equal(s.depende.some((i) => /spec aguardando|aprovar a spec|aprovar a versão/.test(i.motivo)), false, 'o sha B é o da cadeia: o dono não é chamado a aprovar');
  const desfeito = projeta([...base, rev, e(6, 'spec.aplicada', { seq: 1, spec: SPEC, sha256_antes: B, sha256_depois: C, reverte: true }, 'loop')], C);
  assert.equal(desfeito.trilha.marcas[1], '✓');
  assert.equal(desfeito.trilha.motivos[1], null);
});

// c2 MAJOR-1 (r2): o sinal tem de estar no painel DESENHADO, no ramo COM plano (fase null, só a linha PLANO) e no sem plano (a trilha), nos 2 presets, em 80 e 120 colunas
test('painel-spec-divergente-desenhada: o "?" e o motivo aparecem no texto desenhado com plano e sem plano, nos 2 presets, em 80 e 120 colunas; o controle não os tem', async () => {
  const SPEC = 'docs/superpowers/specs/2026-11-20-gm12-design.md';
  const [A, B, C] = ['a', 'b', 'c'].map((x) => x.repeat(64));
  const fatos = (sha: string) => ({ branch: 'feat/GM-12-x', idPadrao: '[A-Z]+-\\d+', specs: [{ caminho: SPEC, pbi: 'GM-12', sha256: sha, secoes: 3, titulo: 'x' }], plano: { tasks: ['T1'] }, ledger: false, gh: 'ok', ultimas: [], sessao: 's1' });
  const base: Item[] = [
    e(1, 'spec.aprovada', { spec: SPEC, sha256: A }, 'dono'),
    e(2, 'emenda.proposta', { req: 'REQ-DIA-1', diff: 'd', fato: 'f', alternativa: 'a', evidencia: 'e', causa: 'tecnica' }, 'emendas'),
    e(3, 'spec.emendada', { proposta_seq: 1, origem: 'sombra' }, 'sombra'),
    e(4, 'spec.aplicada', { seq: 1, spec: SPEC, sha256_antes: A, sha256_depois: B }, 'loop'),
  ];
  const rev = e(5, 'emenda.rejeitada', { proposta_seq: 1, origem: 'dono' }, 'dono');
  const desfaz = e(6, 'spec.aplicada', { seq: 1, spec: SPEC, sha256_antes: B, sha256_depois: C, reverte: true }, 'loop');
  const MOTIVO = 'texto da emenda 1 revertida ainda na spec';
  const desenha = (itens: Item[], sha: string, comPlano: boolean, preset: 'esquadrao' | 'executivo', largura: number): string => {
    const s = projetarPainel(comPlano ? P('T1') : null, D(itens), entrada({ fatos: fatos(sha) } as Partial<EntradaPainel>) as EntradaPainel);
    return renderPainel(s, { preset, tema: 'mono', narracao: true, largura }).map((l) => l.map((x) => x.texto).join('')).join('\n');
  };
  for (const comPlano of [true, false]) for (const preset of ['esquadrao', 'executivo'] as const) for (const largura of [80, 120]) {
    const rotulo = `${comPlano ? 'com' : 'sem'} plano · ${preset} · ${largura}`;
    const d = desenha([...base, rev], B, comPlano, preset, largura);
    // a linha exata da spec (não "ctx ?"/"tok ?"/"CI ● ?"): com plano é a linha própria `? spec · <motivo>`; sem plano, o "? <motivo>" na linha da FASE
    const forma = comPlano ? /^\? spec · texto da emenda \d+ revertida ainda na spec/m : /^FASE .* · \? texto da emenda \d+ revertida ainda na spec/m;
    assert.match(d, forma, `${rotulo}: o "?" da spec com o motivo na mesma linha\n${d}`);
    assert.ok(d.includes(MOTIVO), `${rotulo}: o motivo no desenho\n${d}`);
    for (const l of d.split('\n')) assert.ok([...l].length <= largura, `${rotulo}: linha passa de ${largura}: ${l}`);
    assert.ok(!desenha(base, B, comPlano, preset, largura).includes('revertida'), `${rotulo}: controle sem divergência`);
    assert.ok(!desenha([...base, rev, desfaz], C, comPlano, preset, largura).includes('revertida'), `${rotulo}: desfeito`);
  }
  // o que o `painel.mjs texto` desenha é o `dist` (o CLI importa o dist): o mesmo texto com plano e sem plano
  const dist = (await import(join(AQUI, '..', 'dist', 'painel.js'))) as typeof import('../src/painel.ts');
  for (const comPlano of [true, false]) {
    const s = dist.projetarPainel(comPlano ? P('T1') : null, D([...base, rev]), entrada({ fatos: fatos(B) } as Partial<EntradaPainel>) as EntradaPainel);
    const d = dist.renderPainel(s, { preset: 'esquadrao', tema: 'mono', narracao: true, largura: 80 }).map((l) => l.map((x) => x.texto).join('')).join('\n');
    assert.ok(d.includes('?') && d.includes(MOTIVO), `dist ${comPlano ? 'com' : 'sem'} plano\n${d}`);
  }
});

// ---------------------------------------------------------------- GM-27 T35 (REQ-DNO-1, REQ-DNO-2): o painel passa a dona e a hora ao núcleo, como o `proxima`
// Mutações: T35a a trava longa sem `donos` ⇒ trava-longa-com-dona-viva, trava-longa-com-executor, trava-longa-da-dona-igual · T35b a ação do loop sem `donos` ⇒ painel-igual-ao-proxima
import { proximaAcao as proximaAcaoDoNucleo, SITUACOES_DA_DONA } from '../src/loop.ts';
import type { SituacaoDona } from '../src/loop.ts';
import { acaoDoLoopDoPainel, sinaisDaDonaDoPainel } from '../src/painel.ts';

const DONA_T35 = { sessao: 'sA', pid: 4242, inicio: 'Mon Dec 21 10:00:00 2026', config: '0123456789ab' };
/** T1 em voo com a retomada JÁ gasta (a 2.7.2 a daria por órfã sem saída: `nao_conseguiu`), o último evento no minuto 6 e o relógio 174 min depois. */
const GASTA_T35 = (extra: Record<string, unknown> = {}): Item[] => [
  ini(0, 'T1', 'implementador', { dono: DONA_T35, ...extra }), e(5, 'task.reaberta', { task: 'T1', origem: 'retomada' }), ini(6, 'T1', 'implementador', { dono: DONA_T35, ...extra }),
];
const temTrava = (s: EstadoPainel): boolean => motivos(s).some((m) => m.startsWith('parado há'));
const traveDe = (itens: Item[], donos?: Record<string, SituacaoDona>, extra: Record<string, unknown> = {}): EstadoPainel =>
  projNovo(P('T1'), D(itens), { ...(donos === undefined ? {} : { donos }), ...extra } as Partial<EntradaPainel>);

test('trava-longa-com-dona-viva (REQ-DNO-1): a task em voo de outra dona viva, com a retomada gasta e 174 min, NÃO é trava; sem o sinal é a trava de sempre', () => {
  const sem = traveDe(GASTA_T35());
  assert.ok(temTrava(sem), `controle: sem donos o núcleo dá nao_conseguiu: ${JSON.stringify(motivos(sem))}`);
  const viva = traveDe(GASTA_T35(), { T1: 'viva' });
  assert.ok(!temTrava(viva), JSON.stringify(motivos(viva)));
  assert.ok(!desenho(viva).includes('parado há'), 'o render também não desenha a trava');
  // `donos` presente sem a chave da task conta como `viva` (D6: na dúvida a dona está viva)
  assert.ok(!temTrava(traveDe(GASTA_T35(), {})), 'donos vazio: a task sem situação é viva');
  // a espera da dona viva não vira trava em nenhum minuto depois
  assert.ok(!temTrava(traveDe(GASTA_T35(), { T1: 'viva' }, { agoraMs: AGORA + 24 * 3_600_000 })), 'um dia depois, com a dona ainda viva');
});

test('trava-longa-com-executor (REQ-DNO-2): task do executor orquestrador, retomada gasta e 31 min: sem trava com a dona minha (ou a minha de antes); com a dona morta, a trava volta', () => {
  const orq = GASTA_T35({ executor: 'orquestrador' });
  const ultimo = T0 + 6 * 60_000;
  const aos31 = { agoraMs: ultimo + TRAVA_LONGA_MS + 60_000 };
  assert.ok(temTrava(traveDe(orq, undefined, aos31)), 'controle: sem donos a retomada gasta é nao_conseguiu, também com o executor');
  for (const situacao of ['minha', 'minha_de_antes'] as const) {
    const s = traveDe(orq, { T1: situacao }, aos31);
    assert.ok(!temTrava(s), `${situacao}: ${JSON.stringify(motivos(s))}`);
  }
  const morta = traveDe(orq, { T1: 'morta' }, aos31);
  assert.ok(temTrava(morta), 'a dona morta: o executor orquestrador só é órfão assim, e então é');
  assert.ok(motivos(morta).includes('parado há 31 min: sem próxima ação e sem agente vivo'), JSON.stringify(motivos(morta)));
});

test('trava-longa-da-dona-igual (REQ-DNO-1): para cada situação da dona, e com ou sem executor, o painel tem trava se e só se o `proxima` do núcleo diz `parar`', () => {
  assert.deepEqual([...SITUACOES_DA_DONA].sort(), ['minha', 'minha_de_antes', 'morta', 'sem_dono', 'viva'], 'a lista das situações que este teste cobre');
  const esperado = (orquestrador: boolean): Record<SituacaoDona, boolean> => ({ minha: !orquestrador, minha_de_antes: !orquestrador, viva: false, morta: true, sem_dono: false });
  for (const orquestrador of [false, true]) {
    for (const situacao of SITUACOES_DA_DONA) {
      const itens = GASTA_T35(orquestrador ? { executor: 'orquestrador' } : {});
      const donos = { T1: situacao };
      const nucleo = proximaAcaoDoNucleo(P('T1'), D(itens), { slots: 1, percent: null, x: 50, pausado: false, vivos: 0, tokens: null, tetoTokens: null, podePousar: true, ...sinaisDaDonaDoPainel({ donos, agoraMs: AGORA }) });
      const trava = temTrava(traveDe(itens, donos));
      assert.equal(trava, nucleo.tipo === 'parar', `${situacao}${orquestrador ? ' com executor' : ''}: painel ${trava}, núcleo ${nucleo.tipo}`);
      assert.equal(trava, esperado(orquestrador)[situacao], `${situacao}${orquestrador ? ' com executor' : ''}: o que a regra manda`);
    }
  }
});

test('painel-igual-ao-proxima (REQ-DNO-1): a ação do loop do painel, no mesmo diário, é a do núcleo com a dona e a hora, para cada situação; a hora só vai com `donos`', () => {
  const itens = GASTA_T35();
  const ord = D(itens);
  const neutros = { slots: 1, percent: null, x: 50, pausado: false, vivos: 0, tokens: null, tetoTokens: null, podePousar: true, pousoPendente: false };
  for (const situacao of SITUACOES_DA_DONA) {
    const donos = { T1: situacao };
    const painel = acaoDoLoopDoPainel(P('T1'), ord, entrada({ donos, agoraMs: AGORA } as Partial<EntradaPainel>) as never, false);
    const nucleo = proximaAcaoDoNucleo(P('T1'), ord, { ...neutros, slots: 1, donos, agora: new Date(AGORA).toISOString() });
    assert.deepEqual(painel, nucleo, situacao);
  }
  // viva ⇒ espera a dona (nunca `nao_conseguiu`); sem o sinal, a 2.7.2: a retomada gasta para
  assert.deepEqual(acaoDoLoopDoPainel(P('T1'), ord, entrada({ donos: { T1: 'viva' } } as Partial<EntradaPainel>) as never, false), { tipo: 'esperar', motivo: 'dono_vivo' });
  assert.equal(acaoDoLoopDoPainel(P('T1'), ord, entrada() as never, false).tipo, 'parar');
  // a hora (`agora`, ISO do relógio da entrada) vai junto de `donos`, e só com ele
  assert.deepEqual(sinaisDaDonaDoPainel({ donos: { T1: 'viva' }, agoraMs: AGORA }), { donos: { T1: 'viva' }, agora: new Date(AGORA).toISOString() });
  assert.deepEqual(sinaisDaDonaDoPainel({ agoraMs: AGORA }), {}, 'sem donos nenhum sinal');
  assert.deepEqual(sinaisDaDonaDoPainel({ donos: {}, agoraMs: Number.NaN }), { donos: {} }, 'relógio ilegível: sem hora');
});

test('goldens-iguais (T35): com a dona saudável (minha) ou sem task em voo, o estado do painel é o mesmo de antes da T35, campo a campo, com e sem `donos`', () => {
  const casos: [string, Item[], Record<string, SituacaoDona>][] = [
    ['sem nada em voo', ciclo('T1', 0, 5), {}],
    ['em voo, dona minha, retomada não gasta', [ini(0, 'T1', 'implementador', { dono: DONA_T35 })], { T1: 'minha' }],
    ['em voo, dona minha de antes', [ini(0, 'T1', 'implementador', { dono: DONA_T35 })], { T1: 'minha_de_antes' }],
  ];
  for (const [nome, itens, donos] of casos) {
    const antes = projNovo(P('T1'), D(itens));
    const depois = projNovo(P('T1'), D(itens), { donos } as Partial<EntradaPainel>);
    assert.deepEqual(depois, antes, nome);
    assert.equal(desenho(depois), desenho(antes), `${nome}: o desenho`);
  }
});

// ── GM-33 T31 r1 (#97, REQ-MIU-1, emenda 3): o aviso "casado só pelo título" sai no `painel.mjs estado` (o `medir` o traz, mas o mod descarta a saída dele) ───────────
// MUTAÇÃO T31h: o `estado` não leva o aviso (prSoPeloTitulo) ⇒ `aviso-so-pelo-titulo-chega-ao-estado` cai.
const PAINEL_MJS = join(AQUI, '..', 'scripts', 'painel.mjs');
const GH_ENC = join(AQUI, 'fixtures', 'gh-encerramento');
const GIT_ENV = { ...process.env, HOME: tmpdir(), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' };
const gitT = (cwd: string, ...a: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'user.useConfigOnly=true', ...a], { cwd, encoding: 'utf8', env: GIT_ENV }).trim();
function repoT31(branch: string, plano?: { entrega: string }, config = '{}'): string {
  const d = join(raizSegura(realpathSync(mkdtempSync(join(tmpdir(), 'painel t31 ')))), 'r');
  mkdirSync(d, { recursive: true });
  gitT(d, 'init', '-q', '-b', 'main');
  writeFileSync(join(d, 'harness.config.json'), `${config}\n`);
  gitT(d, 'add', 'harness.config.json');
  gitT(d, 'commit', '-q', '-m', 'onboarding');
  gitT(d, 'checkout', '-q', '-b', branch);
  if (plano !== undefined) {
    const dir = join(d, '.harness', 'entregas', plano.entrega);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'plano.json'), JSON.stringify(plano));
    const ts = (m: number): string => new Date(Date.parse('2026-11-10T10:00:00.000Z') + m * 60_000).toISOString();
    const evs: Array<[string, unknown]> = [['task.iniciada', { task: 'T1', papel: 'implementador' }], ['task.concluida', { task: 'T1' }], ['task.iniciada', { task: 'T1', papel: 'revisor' }], ['review.veredito', { task: 'T1', veredito: 'APROVADO', rodada: 1, major: 0, blocker: 0 }], ['task.integrada', { task: 'T1' }]];
    evs.forEach(([tipo, dados], i) => { const r = append(dir, 'loop', { ts: ts(i), autor: 't@t', sessao: 'loop', agente: 'orquestrador', tipo: tipo as TipoEvento, dados }); assert.ok(r.ok, `preparo ${tipo}`); });
  }
  return d;
}
function painelT31(d: string, args: string[], extraEnv: Record<string, string> = {}) {
  const e: Record<string, string | undefined> = { ...process.env, GIT_OPTIONAL_LOCKS: '0', PATH: `${GH_ENC}:${process.env.PATH}` };
  for (const k of Object.keys(e)) if (k.startsWith('GABARITO_') || k === 'CLAUDE_PROJECT_DIR') delete e[k];
  const r = spawnSync(process.execPath, [PAINEL_MJS, ...args, '--agentes'], { cwd: d, input: JSON.stringify({ session_id: 'sessao-1', agentes: [] }), encoding: 'utf8', env: { ...e, ...extraEnv }, timeout: 60_000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return JSON.parse(r.stdout);
}
const avisosTitulo = (d: string): string[] => (painelT31(d, ['estado']).avisos as string[]).filter((a) => /casado só pelo título/.test(a));
const AVISO_16 = 'PR #16 da entrega GM-13 casado só pelo título: não publica a entrega; para confirmar, rode /gabarito-mestre:encerrar GM-13 16';

test('aviso-so-pelo-titulo-chega-ao-estado (#97, T31h): o #16 (ID só no título, head next) medido pelo `medir` aparece nos avisos do `estado`, em 2 leituras, sem o medir de novo', () => {
  const d = repoT31('enabler/GM-13-dois-zero');
  assert.equal(painelT31(d, ['medir']).ok, true);
  assert.deepEqual(avisosTitulo(d), [AVISO_16], 'leitura 1');
  assert.deepEqual(avisosTitulo(d), [AVISO_16], 'leitura 2: sem estado gasto');
});

test('aviso-so-pelo-titulo-nao-chega-com-head: o PR da branch da entrega encerra pelo head e o estado não traz o aviso', () => {
  const d = repoT31('enabler/GM-13-dois-zero');
  const head = [{ number: 31, state: 'MERGED', baseRefName: 'main', headRefName: 'enabler/GM-13-dois-zero', title: 'sem o id', mergedAt: '2026-11-12T08:00:00Z' }];
  assert.equal(painelT31(d, ['medir'], { GH_PRS_EXTRA: JSON.stringify(head) }).ok, true);
  assert.deepEqual(avisosTitulo(d), []);
});

test('aviso-so-pelo-titulo-head-na-next (#97, T31k): PR por head na next (#70) não cala o aviso do PR só de título na main (#71) no `estado`; head na main cala', () => {
  const headNext = { number: 70, state: 'MERGED', baseRefName: 'next', headRefName: 'enabler/GM-13-dois-zero', title: 'sem o id', mergedAt: '2026-11-12T08:00:00Z' };
  const titulo = { number: 71, state: 'MERGED', baseRefName: 'main', headRefName: 'next', title: 'release(GM-13): 2.0.1 (next → main)', mergedAt: '2026-11-13T08:00:00Z' };
  const d = repoT31('enabler/GM-13-dois-zero');
  assert.equal(painelT31(d, ['medir'], { GH_PRS_EXTRA: JSON.stringify([headNext, titulo]) }).ok, true);
  assert.deepEqual(avisosTitulo(d), ['PR #71 da entrega GM-13 casado só pelo título: não publica a entrega; para confirmar, rode /gabarito-mestre:encerrar GM-13 71']);
  const c = repoT31('enabler/GM-13-dois-zero');
  assert.equal(painelT31(c, ['medir'], { GH_PRS_EXTRA: JSON.stringify([{ ...headNext, baseRefName: 'main' }, titulo]) }).ok, true);
  assert.deepEqual(avisosTitulo(c), [], 'controle: head na main cala');
});

test('aviso-so-pelo-titulo-nao-chega-com-plano-aberto: com task aberta o aviso próprio do plano aberto fala e o do título não repete', () => {
  const plano = { entrega: 'GM-13', tasks: ['T1', 'T2'].map((id) => ({ id, deps: [], arquivos: [`src/${id}.txt`], reqs: ['REQ-A-1'], titulo: `Task ${id}` })) };
  const d = repoT31('enabler/GM-13-dois-zero', plano);
  assert.equal(painelT31(d, ['medir']).ok, true);
  const av = painelT31(d, ['estado']).avisos as string[];
  assert.deepEqual(av.filter((a) => /casado só pelo título/.test(a)), []);
  assert.equal(av.filter((a) => /mergeado não encerra a GM-13: tasks abertas T2/.test(a)).length, 1, 'o aviso do plano aberto existe (controle)');
});

// ── GM-33 T31 c2 r1 (#97, REQ-MIU-1): o head só cala o aviso se PUBLICA (a mesma regra de `prs()`: base da entrega e mergeado depois da última reabertura) ───────────
// MUTAÇÃO T31l: o head mergeado ANTES da reabertura ainda cala o aviso ⇒ `aviso-so-pelo-titulo-head-antes-da-reabertura` cai. MUTAÇÃO T31m: o `estado` ignora a base da config ⇒ `aviso-so-pelo-titulo-base-da-config` cai.
const HOOK_DONO = join(AQUI, '..', 'scripts', 'comando-dono.mjs');
function reabrirT31(d: string, id: string): void {
  const e: Record<string, string | undefined> = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', HOME: tmpdir() };
  for (const k of Object.keys(e)) if (k.startsWith('GABARITO_') || k === 'CLAUDE_PROJECT_DIR') delete e[k];
  const entrada = { session_id: 'S-dono', cwd: d, hook_event_name: 'UserPromptExpansion', command_name: 'gabarito-mestre:reabrir-entrega', command_args: id, command_source: 'plugin' };
  const r = spawnSync(process.execPath, [HOOK_DONO], { input: JSON.stringify(entrada), encoding: 'utf8', cwd: d, env: e, timeout: 60_000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.notEqual(JSON.parse(r.stdout || '{}').decision, 'block', r.stdout);
}
const semearHead = (d: string, numero: number, base: string, mergeado_em: string): void => {
  const dir = join(d, '.harness', 'entregas', 'GM-13');
  mkdirSync(dir, { recursive: true });
  const r = append(dir, 'loop', { ts: '2026-11-12T09:00:00.000Z', autor: 't@t', sessao: 'loop', agente: 'orquestrador', tipo: 'fato.medido' as TipoEvento, dados: { chave: 'pr', fonte: 'gh', valor: { numero, estado: 'mergeado', base, via: 'head', branch: 'enabler/GM-13-dois-zero', mergeado_em } } });
  assert.ok(r.ok, 'preparo do head');
};
const HEAD70 = { number: 70, state: 'MERGED', baseRefName: 'main', headRefName: 'enabler/GM-13-dois-zero', title: 'sem o id', mergedAt: '2026-11-12T08:00:00Z' };
const TITULO72 = { number: 72, state: 'MERGED', baseRefName: 'main', headRefName: 'next', title: 'release(GM-13): 2.0.2 (next → main)', mergedAt: '2030-01-01T00:00:00Z' };
const PLANO_T31 = { entrega: 'GM-13', tasks: [{ id: 'T1', deps: [], arquivos: ['src/T1.txt'], reqs: ['REQ-A-1'], titulo: 'Task T1' }] };
const AVISO_72 = 'PR #72 da entrega GM-13 casado só pelo título: não publica a entrega; para confirmar, rode /gabarito-mestre:encerrar GM-13 72';

test('aviso-so-pelo-titulo-head-antes-da-reabertura (#97, T31l): o head #70 publicou, o dono reabriu, o #72 sobe só pelo título: o head anterior à reabertura não cala o aviso do #72 (com e sem entrega.encerrada); sem reabertura o head cala', () => {
  for (const comEncerrada of [true, false]) {
    const d = repoT31('enabler/GM-13-dois-zero', PLANO_T31);
    if (comEncerrada) assert.equal(painelT31(d, ['medir'], { GH_PRS_EXTRA: JSON.stringify([HEAD70]) }).ok, true);
    else semearHead(d, 70, 'main', '2026-11-12T08:00:00Z');
    reabrirT31(d, 'GM-13');
    assert.equal(painelT31(d, ['medir'], { GH_PRS_EXTRA: JSON.stringify([HEAD70, TITULO72]) }).ok, true);
    assert.deepEqual(avisosTitulo(d), [AVISO_72], `${comEncerrada}: reaberta, o head antigo não publica nem cala o aviso do #72`);
  }
  const c = repoT31('enabler/GM-13-dois-zero', PLANO_T31); // controle: sem reabertura o head cala o #72
  assert.equal(painelT31(c, ['medir'], { GH_PRS_EXTRA: JSON.stringify([HEAD70, TITULO72]) }).ok, true);
  assert.deepEqual(avisosTitulo(c), [], 'controle sem reabertura');
  const n = repoT31('enabler/GM-13-dois-zero', PLANO_T31); // head NOVO, depois da reabertura: publica e cala
  semearHead(n, 70, 'main', '2026-11-12T08:00:00Z');
  reabrirT31(n, 'GM-13');
  assert.equal(painelT31(n, ['medir'], { GH_PRS_EXTRA: JSON.stringify([HEAD70, TITULO72, { ...HEAD70, number: 73, mergedAt: '2030-02-01T00:00:00Z' }]) }).ok, true);
  assert.deepEqual(avisosTitulo(n), [], 'head posterior à reabertura cala');
});

test('aviso-so-pelo-titulo-base-da-config (#97, T31m): com entrega.base next na config, o head na next cala o aviso no `estado`; o head na main não', () => {
  const cfg = JSON.stringify({ entrega: { base: 'next' } });
  const titulo = { number: 71, state: 'MERGED', baseRefName: 'next', headRefName: 'dev', title: 'release(GM-13): x', mergedAt: '2026-11-13T08:00:00Z' };
  const a = repoT31('enabler/GM-13-dois-zero', undefined, cfg);
  semearHead(a, 70, 'next', '2026-11-12T08:00:00Z'); // o `medir` encerraria; o `estado` lê o diário como está
  const doMedir = (m: { avisos?: string[] }): string[] => (m.avisos ?? []).filter((x) => /casado só pelo título/.test(x));
  const ma = painelT31(a, ['medir'], { GH_PRS_EXTRA: JSON.stringify([titulo]) });
  assert.equal(ma.ok, true);
  assert.deepEqual(doMedir(ma), [], 'medir, head na next, base next: cala');
  assert.deepEqual(avisosTitulo(a), [], 'estado, head na next, base next: cala');
  const b = repoT31('enabler/GM-13-dois-zero', undefined, cfg);
  semearHead(b, 70, 'main', '2026-11-12T08:00:00Z');
  const mb = painelT31(b, ['medir'], { GH_PRS_EXTRA: JSON.stringify([titulo]) });
  assert.equal(mb.ok, true);
  assert.equal(doMedir(mb).length, 1, 'medir, head na main, base next: não cala');
  assert.equal(avisosTitulo(b).length, 1, 'estado, head na main, base next: não cala');
});

// ---------------------------------------------------------------- GM-35 T8 (REQ-REL-1): `relogioVaiAssumir`, a regra única do Stop e do painel
// Cada cláusula tem o caso que cai quando ela sai, com todas as outras valendo. Mutações: gates/test/mutacoes/gm35-t8.json.

type EntradaAssume = Parameters<typeof relogioVaiAssumir>[0];
/** Tudo vale: a ação é despachar, o diário não tem task, parada nem espera da entrega, a fila foi lida e está sem item do orquestrador, a leitura própria é fresca, sem pouso, abaixo do teto, sem dúvida só do dono nem base alta em parar, ainda não pedida. */
const ASSUME_OK = (): Record<string, unknown> => ({
  acao: { tipo: 'despachar', itens: [] }, eventos: D([e(0, 'ci.resultado', { verde: true })]), fila: [], medicao: med(20), pousoPendente: false, noTeto: false, jaPedida: false, duvidaAberta: false, baseAltaParada: false,
});
/** Objeto que responde a `every` e `some` sem ser lista: só a checagem de lista o recusa. */
const FALSA_LISTA = { every: () => true, some: () => false };
const assume = (troca: Record<string, unknown>): boolean => relogioVaiAssumir({ ...ASSUME_OK(), ...troca } as EntradaAssume);

test('assume-regra-vale: com todas as condições a regra vale; o diário sem task e sem parada, com outros eventos, não a tira', () => {
  assert.equal(assume({}), true);
  assert.equal(assume({ eventos: [] }), true, 'diário vazio');
  assert.equal(assume({ eventos: D([e(0, 'guarda.ask' as TipoEvento, { alvo: 'x' }), e(1, 'ci.resultado', { verde: true }), e(2, 'aprendizado.nada', { motivo: 'm' })]) }), true);
});

test('assume-so-despachar: cada ação do núcleo que não é despachar tira a regra; ação ausente ou torta também', () => {
  for (const tipo of ['integrar', 'resolver', 'aprender', 'parar', 'pousar', 'esperar', 'retomar', 'continuar', 'assumir', 'concluir']) {
    assert.equal(assume({ acao: { tipo } }), false, tipo);
  }
  for (const acao of [null, undefined, 'despachar', 7, [], {}, { tipo: 1 }]) assert.equal(assume({ acao }), false, JSON.stringify(acao));
});

test('assume-sem-task-iniciada: task.iniciada ou task.assumida no diário tira a regra, de qualquer task e sessão; o diário ilegível também', () => {
  assert.equal(assume({ eventos: D([ini(0, 'T1')]) }), false, 'task.iniciada');
  assert.equal(assume({ eventos: D([e(0, 'ci.resultado', { verde: true }), ini(1, 'T9', 'revisor', {}), e(2, 'ci.resultado', { verde: true })]) }), false, 'task.iniciada de qualquer papel, no meio do diário');
  assert.equal(assume({ eventos: D([e(0, 'task.assumida' as TipoEvento, { task: 'T1' }, 's2')]) }), false, 'task.assumida de outra sessão');
  for (const eventos of [null, undefined, 'x', 7, {}, [null], [3], ['task.iniciada'], FALSA_LISTA]) assert.equal(assume({ eventos }), false, JSON.stringify(eventos));
});

test('assume-sem-loop-parar: um loop.parar no diário tira a regra, de qualquer motivo e sessão', () => {
  assert.equal(assume({ eventos: D([parar(0)]) }), false);
  assert.equal(assume({ eventos: D([parar(0, 'ci_vermelho', {}, 's7')]) }), false);
  assert.equal(assume({ eventos: D([e(0, 'ci.resultado', { verde: true }), parar(1, 'teto_rodadas', { task: 'T1' })]) }), false);
});

test('assume-fila: item do orquestrador ou da Sombra tira a regra, também o que aguarda; mensagem e item do dono não; fila não lida pede', () => {
  const item = (extra: Record<string, unknown>) => ({ id: 's:1', tipo: 'duvida', responsavel: 'orquestrador', tasks: [], ...extra });
  assert.equal(assume({ fila: [item({})] }), false, 'orquestrador');
  assert.equal(assume({ fila: [item({ responsavel: 'sombra' })] }), false, 'sombra');
  assert.equal(assume({ fila: [item({ aguardando: true })] }), false, 'orquestrador que aguarda ainda é item da fila');
  assert.equal(assume({ fila: [item({ responsavel: 'dono' }), item({})] }), false, 'um dono e um orquestrador');
  assert.equal(assume({ fila: [item({ tipo: 'mensagem' })] }), true, 'mensagem não é item que espera (a regra do comFila)');
  assert.equal(assume({ fila: [item({ responsavel: 'dono' })] }), true, 'a dúvida só do dono não tira: a resposta dele acorda a sessão');
  assert.equal(assume({ fila: [] }), true);
  for (const fila of [undefined, null, 'x', 7, {}, [null], [3], ['orquestrador'], FALSA_LISTA]) assert.equal(assume({ fila }), false, `fila não lida: ${JSON.stringify(fila)}`);
});

test('assume-leitura-propria: sem leitura própria fresca do mod a regra não vale; 120 s ainda é fresca', () => {
  const com = (leitura: Record<string, unknown>, sessaoAtual: string | null = 'S1') => ({ x: 50, agoraMs: AGORA, sessaoAtual, leituras: [{ sessao: 'S1', percent: 20, fonte: 'mod', emMs: AGORA - 10_000, ...leitura }] });
  assert.equal(assume({ medicao: com({}) }), true);
  assert.equal(assume({ medicao: com({ emMs: AGORA - 120_000 }) }), true, 'no limite exato: 120 s');
  assert.equal(assume({ medicao: com({ emMs: AGORA - 120_001 }) }), false, 'velha por 1 ms');
  assert.equal(assume({ medicao: com({ fonte: 'status' }) }), false, 'fonte que não é o mod');
  assert.equal(assume({ medicao: com({}, 'S9') }), false, 'a leitura é de outra sessão');
  assert.equal(assume({ medicao: com({}, null) }), false, 'sessão desconhecida');
  assert.equal(assume({ medicao: { x: 50, agoraMs: AGORA, sessaoAtual: 'S1', leituras: [] } }), false, 'sem leitura');
  for (const medicao of [undefined, null, 'x', 7]) assert.equal(assume({ medicao }), false, JSON.stringify(medicao));
});

test('assume-pouso-ou-teto-regra: pouso pendente ou contexto no teto tira a regra; só `false` vale, ausente ou torto pede', () => {
  assert.equal(assume({ pousoPendente: true }), false);
  assert.equal(assume({ noTeto: true }), false);
  assert.equal(assume({ pousoPendente: true, noTeto: true }), false);
  for (const v of [undefined, null, 0, 'false']) {
    assert.equal(assume({ pousoPendente: v }), false, `pousoPendente ${JSON.stringify(v)}`);
    assert.equal(assume({ noTeto: v }), false, `noTeto ${JSON.stringify(v)}`);
  }
});

test('assume-ja-pedida-regra: a ação já pedida sem progresso tira a regra; só `false` vale, ausente ou torto pede', () => {
  assert.equal(assume({ jaPedida: true }), false);
  for (const v of [undefined, null, 0, 'false']) assert.equal(assume({ jaPedida: v }), false, JSON.stringify(v));
});

test('assume-sem-espera-da-entrega: espera.declarada sem task tira a regra, vigente, vencida ou torta; a espera de uma task, não', () => {
  const espera = (t: number, dados: unknown) => e(t, 'espera.declarada' as TipoEvento, dados);
  const da = { motivo: 'recurso', ref: 'banco:db', ate: iso(500), renovacao: 0 };
  assert.equal(assume({ eventos: D([espera(0, da)]) }), false, 'da entrega, o prazo adiante do diário');
  assert.equal(assume({ eventos: D([e(0, 'ci.resultado', { verde: true }), espera(1, { ...da, ate: iso(-500) })]) }), false, 'da entrega, vencida: pede, mesmo que um Stop novo pudesse voltar a bloquear');
  assert.equal(assume({ eventos: D([espera(0, { motivo: 'x' })]) }), false, 'declaração torta é da entrega, na dúvida pede');
  for (const dados of [null, undefined, 'x', 7, []]) assert.equal(assume({ eventos: D([espera(0, dados)]) }), false, `dados ${JSON.stringify(dados)}`);
  assert.equal(assume({ eventos: D([espera(0, { ...da, task: 'T2' })]) }), true, 'a espera da T2 cobre só a T2: o resto do plano segue bloqueando o Stop');
  assert.equal(assume({ eventos: D([e(0, 'espera.encerrada' as TipoEvento, { motivo: 'recurso' })]) }), true, 'só a declaração conta');
});

test('assume-duvida-e-base-alta-regra: dúvida só do dono ou base alta em parar tira a regra (o Stop só avisa); só `false` vale, ausente ou torto pede', () => {
  assert.equal(assume({ duvidaAberta: true }), false);
  assert.equal(assume({ baseAltaParada: true }), false);
  for (const v of [undefined, null, 0, 'false']) {
    assert.equal(assume({ duvidaAberta: v }), false, `duvidaAberta ${JSON.stringify(v)}`);
    assert.equal(assume({ baseAltaParada: v }), false, `baseAltaParada ${JSON.stringify(v)}`);
  }
});

test('assume-duvida-so-do-dono: a regra que o Stop e o painel usam para a dúvida aberta SEM task; a que cita task (a fila a segura) não conta', () => {
  const duvida = (t: number, sessao = 's1') => e(t, 'nota', { tipo: 'duvida', texto: 'qual a regra?', opcoes: ['sim', 'não'] }, sessao);
  const eventos = D([duvida(0)]);
  assert.equal(duvidaSoDoDono(eventos, []), true, 'dúvida sem task');
  assert.equal(duvidaSoDoDono(eventos, [{ id: 's1:1', tipo: 'duvida', responsavel: 'dono', tasks: ['T2'] }]), false, 'a fila a deu a uma task');
  assert.equal(duvidaSoDoDono(eventos, [{ id: 's1:1', tipo: 'duvida', responsavel: 'dono', tasks: [] }]), true, 'item da fila sem task não a segura');
  assert.equal(duvidaSoDoDono(eventos, [{ id: 's1:9', tipo: 'duvida', responsavel: 'dono', tasks: ['T2'] }]), true, 'outro item com task');
  assert.equal(duvidaSoDoDono(D([e(0, 'ci.resultado', { verde: true })]), []), false, 'sem dúvida');
  assert.equal(duvidaSoDoDono(D([e(0, 'nota', { tipo: 'assunto', texto: 'x' })]), []), false, 'a pergunta que não é dúvida (gatilho a) não conta');
  assert.equal(duvidaSoDoDono(D([duvida(0), e(1, 'dono.resposta' as TipoEvento, { pergunta: 's1:1', opcao: 0, rotulo: 'sim' })]), []), false, 'dúvida já respondida');
  for (const x of [undefined, null, 'x', 7, {}]) assert.equal(duvidaSoDoDono(x as never, x as never), false, `entrada torta ${JSON.stringify(x)}`);
});

/** O painel com o loop `ausente`, onboarding, nada iniciado e a cena de `ASSUME_OK`: `troca` muda o que o caso quer mudar. `acaoJaPedida` é a função do contador do Stop: aqui sempre "não pedida". */
const painelAssume = (troca: Record<string, unknown> = {}, itens: Item[] = []): EstadoPainel =>
  projNovo(P('T1', 'T2'), D(itens), { agoraMs: AGORA, onboarding: true, loopDinamico: 'ausente', medicaoPouso: med(20), fila: [], acaoJaPedida: () => false, ...troca } as Partial<EntradaPainel>);
/** O `loop.parar` com a pendência de aprendizado dele fechada: sem ela a ação do núcleo é `aprender`, não `despachar`. */
const PARADA_FECHADA: Item[] = [parar(0, 'sem_progresso'), e(1, 'aprendizado.nada', { gatilho: { sessao: 's1', seq: 1 }, motivo: 'teste' }, 'ap')];
/** Qualquer dos dois pedidos do painel: "ligar o loop automático" ou, com o pouso pendente, "ligar o loop automático antes de limpar a conversa". */
const pedeLoop =(s: EstadoPainel): boolean => motivos(s).some((m) => m === MOTIVO_LIGAR_LOOP || m === MOTIVO_LIGAR_ANTES_DO_CLEAR);

test('assume-despachar (painel): onboarding, 1ª task por despachar, leitura própria fresca e sinal ausente ⇒ o painel não pede o /loop; sem a regra ele pede', () => {
  assert.equal(pedeLoop(painelAssume()), false, JSON.stringify(motivos(painelAssume())));
  assert.ok(!desenho(painelAssume()).includes('ligar o loop automático'));
  // controle: o sinal que já não está armado e a regra que não vale são o pedido de sempre
  assert.equal(pedeLoop(painelAssume({ fila: undefined })), true, 'fila não lida');
});

test('assume-regra-no-painel: cada cláusula da regra tira o silêncio do painel (e o pedido do /loop volta)', () => {
  const pede = (troca: Record<string, unknown>, itens: Item[] = []): boolean => pedeLoop(painelAssume(troca, itens));
  assert.equal(pede({ medicaoPouso: undefined }), true, 'sem leitura');
  assert.equal(pede({ medicaoPouso: med(20, 'S9') }), true, 'leitura de outra sessão');
  assert.equal(pede({ medicaoPouso: { ...med(20), leituras: [{ sessao: 'S1', percent: 20, fonte: 'mod', emMs: AGORA - 121_000 }] } }), true, 'leitura velha');
  assert.equal(pede({ fila: undefined }), true, 'fila não lida');
  assert.equal(pede({ fila: [{ id: 's:1', tipo: 'duvida', responsavel: 'orquestrador', tasks: [] }] }), true, 'item do orquestrador');
  assert.equal(pede({ fila: [{ id: 's:1', tipo: 'duvida', responsavel: 'sombra', tasks: [] }] }), true, 'item da Sombra');
  assert.equal(pede({ fila: [{ id: 's:1', tipo: 'duvida', responsavel: 'dono', tasks: [] }] }), false, 'a dúvida só do dono não tira o silêncio');
  assert.equal(pede({}, PARADA_FECHADA), true, 'loop.parar');
  assert.equal(pede({ acaoJaPedida: () => true }), true, 'já pedida');
  assert.equal(pede({ acaoJaPedida: () => undefined }), true, 'o contador do Stop ilegível');
  assert.equal(pede({ acaoJaPedida: undefined }), true, 'o contador do Stop não lido');
  assert.equal(pede({}, [e(0, 'nota', { tipo: 'duvida', texto: 'qual a regra?', opcoes: ['sim', 'não'] })]), true, 'dúvida só do dono, pelo diário');
  assert.equal(pede({ fila: [{ id: 's1:1', tipo: 'duvida', responsavel: 'dono', tasks: ['T2'] }] }, [e(0, 'nota', { tipo: 'duvida', texto: 'qual a regra?', opcoes: ['sim', 'não'] })]), false, 'a dúvida que cita task não tira o silêncio');
  assert.equal(pede({ baseAlta: 'a base é alta demais' }), true, 'base alta em parar');
  assert.equal(pede({ baseAlta: null }), false, 'sem base alta em parar');
  assert.equal(pede({}, [e(0, 'espera.declarada' as TipoEvento, { motivo: 'recurso', ref: 'banco:db', ate: iso(500), renovacao: 0 })]), true, 'espera da entrega vigente');
  assert.equal(pede({}, [e(0, 'espera.declarada' as TipoEvento, { motivo: 'recurso', ref: 'banco:db', ate: iso(-500), renovacao: 0 })]), true, 'espera da entrega vencida');
  assert.equal(pede({}, [e(0, 'espera.declarada' as TipoEvento, { motivo: 'recurso', ref: 'banco:db', ate: iso(500), renovacao: 0, task: 'T2' })]), false, 'espera de uma task');
  assert.equal(pede({ medicaoPouso: med(62) }), true, 'no teto');
  assert.equal(pede({ pousoPendente: true }), true, 'pouso pendente do mod');
  assert.equal(pede({}, [...FRONTEIRA, pouso(5, 'S1')]), true, 'pouso pendente no diário (e task iniciada)');
  assert.equal(pede({}, FRONTEIRA), true, 'depois do iniciar');
  assert.equal(pede({}, [e(0, 'task.assumida' as TipoEvento, { task: 'T1' })]), true, 'task.assumida');
  assert.equal(pede({ loopDinamico: 'armado' }), false, 'armado: nenhum dos dois pede');
});

test('assume-resolver (painel): a dúvida técnica aberta antes da 1ª task vem como item do orquestrador na fila ⇒ o painel pede o /loop', () => {
  const duvida = { id: 'loop:1', tipo: 'duvida', responsavel: 'orquestrador', tasks: [], texto: 'a coluna é nula?' };
  assert.equal(pedeLoop(painelAssume({ fila: [duvida] })), true);
  assert.equal(pedeLoop(painelAssume({ fila: [] })), false);
});

test('assume-parado (painel): loop.parar antes da 1ª task ⇒ o painel pede o /loop; sem ele, não', () => {
  assert.equal(pedeLoop(painelAssume({}, PARADA_FECHADA)), true, 'a ação do núcleo segue despachar: a pendência de aprendizado da parada está fechada');
  assert.equal(pedeLoop(painelAssume({}, [])), false);
});

test('assume-depois-do-iniciar (painel): task iniciada e sinal não armado ⇒ o painel pede o /loop (a ação segue despachar a T2)', () => {
  const s = painelAssume({}, FRONTEIRA);
  assert.equal(pedeLoop(s), true, JSON.stringify(motivos(s)));
  assert.equal(pedeLoop(painelAssume({}, [])), false, 'controle: sem task iniciada ele cala');
});

test('assume-pouso-ou-teto (painel): pouso pendente ou contexto no teto ⇒ o painel segue como hoje (pede o /loop)', () => {
  assert.equal(pedeLoop(painelAssume({ medicaoPouso: med(62) })), true);
  assert.equal(pedeLoop(painelAssume({ pousoPendente: true })), true);
});

test('assume-ja-pedida (painel): a ação já pedida sem progresso ⇒ o painel pede o /loop; só `false` cala; a função do contador recebe a ação do núcleo e uma que lança pede', () => {
  assert.equal(pedeLoop(painelAssume({ acaoJaPedida: () => true })), true);
  assert.equal(pedeLoop(painelAssume({ acaoJaPedida: () => undefined })), true);
  assert.equal(pedeLoop(painelAssume({ acaoJaPedida: () => 'false' })), true, 'só false de verdade vale');
  assert.equal(pedeLoop(painelAssume({ acaoJaPedida: () => { throw new Error('boom'); } })), true, 'a leitura que lança pede, nunca derruba o painel');
  assert.equal(pedeLoop(painelAssume({ acaoJaPedida: undefined })), true);
  assert.equal(pedeLoop(painelAssume({ acaoJaPedida: () => false })), false);
  const recebidas: unknown[] = [];
  assert.equal(pedeLoop(painelAssume({ acaoJaPedida: (a: unknown) => { recebidas.push(a); return false; } })), false);
  assert.equal((recebidas[0] as { tipo?: string })?.tipo, 'despachar', 'a função recebe a ação do núcleo que o painel calculou');
});

test('assume-sem-onboarding-integrar-pousar (painel): a regra só cala o despachar: com integrar ou pousar o painel segue pedindo o /loop, e com onboarding ausente não pede nunca', () => {
  // T1 aprovada e não integrada: a ação é integrar (e há task iniciada); o pedido de sempre
  assert.equal(pedeLoop(painelAssume({}, [ini(0, 'T1'), con(1, 'T1'), ini(2, 'T1', 'revisor'), ver(3, 'T1', true)])), true);
  assert.equal(pedeLoop(painelAssume({ onboarding: false })), false);
});

test('assume-nunca-lanca: entrada que não é objeto ou com leitura que lança pede, nunca lança', () => {
  for (const x of [undefined, null, 'x', 7, []]) assert.equal(relogioVaiAssumir(x as EntradaAssume), false, JSON.stringify(x));
  const hostil = new Proxy({}, { get() { throw new Error('boom'); } });
  assert.equal(assume({ eventos: hostil }), false);
  assert.equal(assume({ fila: hostil }), false);
  assert.equal(relogioVaiAssumir(hostil as EntradaAssume), false);
});
