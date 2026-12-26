/**
 * Testes do painel em 5 blocos (GM-14 T17; REQ-GLB-1, REQ-DEP-1, REQ-LNG-1; FIEL-3 b, FIEL-4, FIEL-5, FIEL-6 b, FIEL-7, FIEL-10..13, N17 b).
 * Estado novo = `projetarPainel(plano | null, eventos, entrada & { fatos })`; render = `renderPainel` (um renderizador só, `ludico` pelo preset).
 * P9: os estados saem de `projetarPainel` real, que chama `trilhaDe`, `perguntasAbertas` e `dependeDe` reais (sem stub).
 * Mutações: .superpowers/sdd/2026-11-11-proxima/task-17-mut.json.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dependeDeVoce, projetarPainel, renderPainel, TABELA_PARAR, umaLinhaDe } from '../src/painel.ts';
import { ESTADOS as ESTADOS_T18, TOPO_T18 } from './painel-fixtures/estados.ts';
import { fraseHistorico, historicoDe, paraTexto } from '../src/painel-texto.ts';
import { PAPEL_EXECUTIVO } from '../src/painel-executivo.ts';
import { orcamentoDe } from '../src/orcamento.ts';
import { renderBlocos, renderEsquadrao } from '../src/painel-esquadrao.ts';
import { integrandoDe } from '../src/painel-equipe.ts';
import { linhaTecnica } from '../src/origem.ts';
import { MOTIVOS_PARAR } from '../src/formas.ts';
import { filaDe } from '../src/fila.ts';
import { linhasDaFaixa } from '../../mod/painel.mjs';
import { colunas } from '../src/painel-largura.ts';
import type { FatosTrilha } from '../src/trilha.ts';
import type { AgenteVivo, EntradaPainel, EstadoPainel, Evento, MotivoParar, OpcoesRender, Plano, TipoEvento } from '../src/tipos.ts';

const T0 = Date.parse('2026-11-11T12:00:00Z');
const iso = (min: number): string => new Date(T0 + min * 60_000).toISOString();
const AGORA = T0 + 3 * 3_600_000;

type Item = { t: number; tipo: TipoEvento; dados?: unknown; sessao?: string; agente?: string };
const e = (t: number, tipo: TipoEvento, dados: unknown = {}, sessao = 's1', agente = 'orquestrador'): Item => ({ t, tipo, dados, sessao, agente });
function D(itens: Item[]): Evento[] {
  const seqs = new Map<string, number>();
  return [...itens].map((x, i) => ({ x, i })).sort((a, b) => a.x.t - b.x.t || a.i - b.i).map(({ x }) => {
    const sessao = x.sessao ?? 's1';
    const seq = (seqs.get(sessao) ?? 0) + 1;
    seqs.set(sessao, seq);
    return { seq, ts: iso(x.t), autor: 't', sessao, agente: x.agente ?? 'orquestrador', tipo: x.tipo, dados: x.dados, hash_anterior: null } as unknown as Evento;
  });
}
const ini = (t: number, task: string, papel = 'implementador') => e(t, 'task.iniciada', { task, papel });
const con = (t: number, task: string) => e(t, 'task.concluida', { task });
const ver = (t: number, task: string, ok: boolean, rodada = 1, major = 0) => e(t, 'review.veredito', { task, veredito: ok ? 'APROVADO' : 'REPROVADO', rodada, major, blocker: 0 });
const integ = (t: number, task: string, extra: Record<string, unknown> = {}) => e(t, 'task.integrada', { task, ...extra });
const ciclo = (task: string, a: number): Item[] => [ini(a, task), con(a + 1, task), ini(a + 2, task, 'revisor'), ver(a + 5, task, true), integ(a + 6, task)];
const noTeto = (task: string, a: number): Item[] => [
  ini(a, task), con(a + 1, task), ini(a + 2, task, 'revisor'), ver(a + 3, task, false, 1, 1),
  ini(a + 4, task, 'correcao'), con(a + 5, task), ini(a + 6, task, 'revisor'), ver(a + 7, task, false, 2, 1),
];
const DEC = (t: number, resposta: string, task = 'T3') => e(t, 'decisao.sombra', { pergunta_hash: 'a'.repeat(64), task, resposta, arquivo: 'sombra.md', pergunta_enviesada: false, fontes: ['spec:1'] });
/** GM-15 T35 (r.13): pendência/ideia do orquestrador não entra no DEPENDE; os testes de pendência/ideia usam autoria `dono` (`agente` explícito). */
const nota = (t: number, tipo: string, texto: string, extra: Record<string, unknown> = {}, sessao = 's1', agente = 'dono') => e(t, 'nota', { tipo, texto, ...extra }, sessao, agente);

const ID_PADRAO = '[A-Z]+-\\d+';
const IDS = ['T1', 'T2', 'T3', 'T4', 'T5', 'T6'];
const P = (...ids: string[]): Plano => ({ entrega: 'GM-14', tasks: ids.map((id) => ({ id, deps: [], arquivos: [] })) });
const PACOTE = { nome: 'Terra Média', lider: 'GANDALF', sabio: 'ELROND', nomes: ['ARAGORN', 'LEGOLAS', 'GIMLI', 'FRODO', 'SAM', 'MERRY', 'PIPPIN', 'BOROMIR'] };
const fatos = (extra: Partial<FatosTrilha> = {}): FatosTrilha => ({
  branch: 'enabler/GM-14-clareza', idPadrao: ID_PADRAO, specs: [], plano: { tasks: IDS }, ledger: false, gh: 'ok', ultimas: [], sessao: 's1', ...extra,
});
type Entrada = EntradaPainel & { fatos?: FatosTrilha; fontesFalhas?: string[]; pousoPendente?: boolean; desatualizadoS?: number | null; fora?: boolean; ultima?: { id: string; estado: string | null } | null };
const entrada = (extra: Partial<Entrada> = {}): Entrada => ({
  decisaoEntrega: null, pausado: false, contexto: { percent: 40, tokens: null, window: null }, limites: { h5: null, d7: null }, x: 50, agentes: [],
  pacote: PACOTE, notificacao: null, agoraMs: AGORA, fuso: 'UTC', titulo: null, politica: { politica: 'continua', dias: null },
  entregaId: 'GM-14', modeloSessao: null, specSha: null, tetoSombra: 26, fatos: fatos(), ...extra,
} as Entrada);
const proj = (plano: Plano | null, itens: Item[] | null, extra: Partial<Entrada> = {}): EstadoPainel =>
  projetarPainel(plano, itens === null ? null : D(itens), entrada(extra) as EntradaPainel & { fatos: FatosTrilha });
const vivo = (description: string, status = 'running', type = 'general-purpose'): AgenteVivo => ({ id: `a-${description}`, type, description, status, uso: null });
/** GM-15 T29 (D-G1b): o desenho é o do E4. `cru` = as linhas desenhadas; `linhas` = sem os separadores `─` e sem o rótulo do preset à direita do cabeçalho (layout, não regra). */
const SEP = /^─+$/;
const semRotulo = (l: string): string => l.replace(/ {2,}(esquadrão( · .*)?|executivo)$/, '');
const cru = (s: EstadoPainel, o: Partial<OpcoesRender> = {}): string[] =>
  paraTexto(renderPainel(s, { preset: 'esquadrao', tema: 'mono', narracao: true, largura: 200, ...o }), 'mono').split('\n').filter((l) => l !== '');
const linhas = (s: EstadoPainel, o: Partial<OpcoesRender> = {}): string[] => cru(s, o).filter((l) => !SEP.test(l)).map(semRotulo);
const texto = (s: EstadoPainel, o: Partial<OpcoesRender> = {}): string => linhas(s, o).join('\n');
/** Igualdade módulo as trocas do E4 com pouca altura (mesma informação): barra de largura diferente, contexto com o nome do líder, item com o `◆` do rótulo. */
const norm = (x: string): string => x.replace(/[█░]+/g, '#').replace(/^(│ {2}|\S+ )ctx /, 'ctx ').replace(/^◆ (?!ATENÇÃO|DEPENDE)/, '  ');
/** Linhas do RECENTE no desenho do E4 (histórico `hh:mm <glifo> …`; hora sem leitura = "?"). */
const ehRecente = (x: string): boolean => /^(\d\d:\d\d|\?) [✓✗●○?] /.test(x);
/** Itens do topo (DEPENDE): PAROU, `depende de você: …` e os itens recuados; sem o rótulo `◆ DEPENDE DE VOCÊ` (desenho) e sem continuações. */
const itensTopo = (xs: string[]): string[] => {
  const fimTopo = xs.findIndex((x, i) => i > 0 && /^(PLANO|FASE|EQUIPE|última entrega|◆ ATENÇÃO)/.test(x) || ehRecente(x));
  return xs.slice(1, fimTopo < 0 ? xs.length : fimTopo).filter((x) => !/^◆ DEPENDE DE VOCÊ|^    /.test(x));
};
/**
 * Prioridade de corte (D-P8) de cada linha do desenho, pelo padrão do E4: 1 topo · 2 cabeçalho, PLANO/FASE, última entrega · 3 orquestrador
 * (ctx), agentes, linha-resumo, FIEL-4 · 4 ATENÇÃO · 5 RECENTE · 6 o que só o E4 tinha (tasks, fila, faixa, limites, rótulos, nome do líder, narração, rodapé).
 */
const prioDe = (x: string): number => {
  if (/^(GABARITO|PLANO|FASE|última entrega)/.test(x)) return 2;
  if (/^◆ DEPENDE DE VOCÊ|^EQUIPE {2,}|^\S+ {2}orquestra|^│ {1,2}(5h|7d|▸)|^SEGUNDO PLANO|^segundo plano:|^CI ●|^ {2}[●○◐✓✗?] |^[●○◐✓✗?] T|^○ /.test(x)) return 6;
  if (/^│ {2}ctx |^\S+ ctx |^[├└]─? [●○]|^ {2}\d+ agentes:|^EQUIPE · /.test(x)) return 3;
  if (/^ {2}◦ /.test(x)) return 7; // SEGUNDO PLANO (GM-15 T33, g.11): a 1ª a encolher
  if (/^◆ ATENÇÃO|^ {11}\S/.test(x)) return 4;
  if (ehRecente(x)) return 5;
  return 1;
};

/** Execução: T1..T3 integradas, T4 implementando, T5 em revisão, T6 pendente. */
const EXECUCAO: Item[] = [...ciclo('T1', 0), ...ciclo('T2', 10), ...ciclo('T3', 20), ini(40, 'T4'), ini(41, 'T5'), con(42, 'T5'), ini(43, 'T5', 'revisor')];
const RECENTES: Item[] = [
  ...ciclo('T1', 0), ...ciclo('T2', 10),
  ini(30, 'T3'), con(31, 'T3'), ini(32, 'T3', 'revisor'), ver(33, 'T3', false, 1, 2),
  DEC(34, 'seguir com a T3'),
  e(35, 'loop.pausa', { estado: 'pausado' }), e(36, 'loop.pausa', { estado: 'retomado' }),
];

// ───────────────────────────── orçamento e prioridade (REQ-GLB-1, Review Focus 1)

test('orcamento-1-parou-vence-pergunta: com PAROU e pergunta aberta e 1 linha, o topo é o PAROU e a pergunta vai a (+1)', () => {
  const s = proj(P(...IDS), [...noTeto('T1', 0), e(20, 'loop.parar', { motivo: 'teto_rodadas', task: 'T1' }), nota(21, 'duvida', 'qual caminho seguir?', { opcoes: ['este', 'aquele'] })]);
  assert.ok(s.parar !== null);
  assert.equal(s.pergunta?.texto, 'qual caminho seguir?');
  const l = linhas(s, { orcamento: 1 });
  assert.equal(l.length, 1);
  assert.match(l[0], /^■ PAROU \d\d:\d\d · teto de rodadas de review em T1/);
  assert.match(l[0], /\(\+\d+\)$/, 'o que não coube vira (+N), nunca some em silêncio');
  const n = Number(/\(\+(\d+)\)$/.exec(l[0])?.[1]);
  const todas = itensTopo(linhas(s));
  assert.ok(n >= 1 && n === todas.length - 1, `(+${n}) = itens do topo que não couberam (${todas.length - 1})`);
  // com 2 linhas a pergunta entra logo depois do PAROU (o rótulo `◆ DEPENDE DE VOCÊ` sai antes e o item leva o `◆`)
  const l2 = linhas(s, { orcamento: 2 });
  assert.match(l2[1], /^◆ qual caminho seguir\?/);
});

test('mais-n-so-se-nao-cabe: lista do topo que cabe inteira não ganha (+N); que não cabe, ganha', () => {
  const s = proj(P(...IDS), [nota(1, 'pendencia', 'renovar o certificado'), nota(2, 'pendencia', 'pagar a conta')]);
  const todas = linhas(s);
  assert.ok(todas.some((x) => /renovar o certificado/.test(x)) && todas.some((x) => /pagar a conta/.test(x)));
  for (const orc of [5, 9, 40]) assert.ok(linhas(s, { orcamento: orc }).every((x) => !/\(\+\d+\)/.test(x)), `orçamento ${orc}: cabe, sem (+N)`);
  const curto = linhas(s, { orcamento: 1 });
  assert.equal(curto.length, 1);
  assert.match(curto[0], /^◆ renovar o certificado.*\(\+1\)$/);
});

test('prioridades-por-h-e-maxrows: 9 pares de H × maxRows ⇒ ≤ orçamento, topo presente, blocos de cima antes dos de baixo, 0 "N more"', () => {
  const s = proj(P(...IDS), [...EXECUCAO, ...RECENTES.slice(-3), nota(50, 'pendencia', 'renovar o certificado')], {
    agentes: [vivo('T4 implementador'), vivo('T5 revisor')],
  });
  const pares: [number | undefined, number][] = [[50, 20], [40, 15], [24, 7], [20, 5], [50, 50], [24, 24], [20, 20], [24, 6], [50, 19]];
  const cheio = linhas(s);
  for (const [h, maxRows] of pares) {
    const orc = orcamentoDe(h, maxRows);
    const bruto = cru(s, { orcamento: orc });
    const l = linhas(s, { orcamento: orc });
    assert.ok(bruto.length <= orc, `H ${h} maxRows ${maxRows}: ${bruto.length} > ${orc}`);
    assert.ok(bruto.length >= Math.min(orc, cheio.length), `H ${h} maxRows ${maxRows}: sobrou linha vazia`);
    assert.ok(l.some((x) => /renovar o certificado/.test(x)), `H ${h}: topo sumiu`);
    assert.ok(l.every((x) => !/\bmore\b/.test(x)), 'sem "N more"');
    const maxPrio = Math.max(...l.map(prioDe));
    const presentes = new Set(l);
    // trocas do E4 (mesma informação): o item do topo leva o `◆` do rótulo; a linha do contexto leva o nome do líder
    const normais = new Set(l.map(norm));
    const presente = (x: string): boolean => presentes.has(x) || normais.has(norm(x));
    // exceção declarada (emenda 37, 2ª ao D-P8): com a decisão da Sombra, o AGORA encolhe para a linha-resumo `N agentes:` antes de o RECENTE sair
    const resumido = l.some((x) => /^  \d+ agentes:/.test(x));
    // GM-15 T36: a linha "N decisões da Sombra desde a sua última resposta" é informativa e cede antes da reserva do `decidiu:` (reserva-vence-atencao)
    for (const x of cheio) if (prioDe(x) < maxPrio && !(resumido && /^[├└]/.test(x)) && !/da Sombra desde a sua última resposta/.test(x)) assert.ok(presente(x) || /\(\+\d+\)/.test(l.join('\n')), `H ${h}: "${x}" (prio ${prioDe(x)}) saiu antes de prio ${maxPrio}`);
  }
});

test('blocos-na-ordem-e-vazios-somem: cabeçalho · DEPENDE · PLANO · EQUIPE · ATENÇÃO · histórico (desenho do E4); bloco sem conteúdo não ocupa linha', () => {
  const cheio = proj(P(...IDS), [...EXECUCAO, e(60, 'ci.resultado', { verde: false, alvo: 'main' })], { agentes: [vivo('T4 implementador')] });
  const l = linhas(cheio);
  const rotulos = l.map((x) => (ehRecente(x) ? 'RECENTE' : /^(GABARITO|(?:nada )?depende de você|◆ DEPENDE DE VOCÊ|PLANO|FASE|EQUIPE|◆ ATENÇÃO|CI ●)/.exec(x)?.[1]?.replace(/^nada /, ''))).filter((x) => x !== undefined)
    .filter((x, i, xs) => i === 0 || xs[i - 1] !== x);
  assert.deepEqual(rotulos, ['GABARITO', 'depende de você', 'PLANO', 'EQUIPE', '◆ ATENÇÃO', 'RECENTE', 'CI ●']);
  // separadores do E4 entre as seções, nunca 2 colados
  const c = cru(cheio);
  assert.ok(c.some((x) => SEP.test(x)) && c.every((x, i) => !(SEP.test(x) && SEP.test(c[i + 1] ?? ''))), c.join('\n'));
  const semAtencao = linhas(proj(P(...IDS), [...ciclo('T1', 0)], { agentes: [] }));
  assert.ok(semAtencao.every((x) => !/ATENÇÃO/.test(x)), 'ATENÇÃO vazio some');
  const semRecente = linhas(proj(P(...IDS), [ini(0, 'T1')], { agentes: [vivo('T1 implementador')] }));
  assert.ok(semRecente.every((x) => !ehRecente(x)), 'RECENTE vazio some');
  assert.ok(l.every((x) => !/\bT[123] integrada\b|^\s*✓ T[123]\b/.test(x)), 'task integrada não é listada');
  assert.ok(l.some((x) => /^  ✓ 3 integradas/.test(x)), 'a faixa do E4 diz quantas, sem listar');
});

// ───────────────────────────── RECENTE (FIEL-10 d, D-P9)

test('recente-5-lateral-2-acima e recente-so-resultados: só aprovou/reprovou/integrou/travou/decisão/pausa, mais novo no topo, com origem', () => {
  const s = proj(P(...IDS), RECENTES);
  const lat = linhas(s, { local: 'lateral' });
  const rec = (xs: string[]) => xs.filter(ehRecente);
  const r5 = rec(lat);
  assert.equal(r5.length, 5);
  assert.match(r5[0], /pausa \(você\)$/, 'mais novo no topo; retomar do dono também é "pausa (você)"');
  assert.match(r5[1], /pausa \(você\)$/);
  assert.match(r5[2], /ELROND decidiu: seguir com a T3 \(anotado pelo orquestrador\)$/);
  assert.match(r5[3], /reprovou T3 · 2 achados \(automático\)$/);
  assert.match(r5[4], /integrou T2 \(automático\)$/);
  const tudo = lat.join('\n');
  assert.doesNotMatch(tudo, /despachou|iniciou|entregou/, 'despachou/iniciou/entregou fora');
  const r2 = rec(linhas(s, { local: 'acima' }));
  assert.equal(r2.length, 2);
  assert.match(r2[0], /pausa \(você\)$/);
  assert.match(r2[1], /pausa \(você\)$/);
  assert.equal(rec(linhas(s)).length, 5, 'local ausente = lateral');
});

test('recente-encolhe-primeiro-acima: com pouco orçamento o RECENTE sai antes do AGORA e do ATENÇÃO', () => {
  const s = proj(P(...IDS), [...EXECUCAO, e(60, 'ci.resultado', { verde: false, alvo: 'main' })], { agentes: [vivo('T4 implementador')] });
  const cheio = linhas(s, { local: 'acima' });
  // no desenho do E4 as linhas que só ele tinha (prio 6: tasks, limites, rodapé…) saem antes; o que sobra = blocos 1–4 sem o RECENTE
  const semRecente = cheio.filter((x) => !ehRecente(x) && prioDe(x) < 5);
  assert.ok(cheio.some(ehRecente) && cheio.some((x) => /^◆ ATENÇÃO/.test(x)), 'premissa: há RECENTE e ATENÇÃO');
  const l = linhas(s, { local: 'acima', orcamento: semRecente.length });
  assert.deepEqual(l.map(norm), semRecente.map(norm)); // `norm`: o contexto do líder leva o nome quando a linha do nome sai (troca do E4)
});

// ───────────────────────────── PRONTO / FASE (FIEL-10 b)

test('pronto-pinta-so-integradas: aprovada esperando não pinta; integrada não é listada', () => {
  const s = proj(P(...IDS), [...ciclo('T1', 0), ini(10, 'T2'), con(11, 'T2'), ini(12, 'T2', 'revisor'), ver(13, 'T2', true)]);
  assert.deepEqual(s.pronto, { integradas: 1, total: 6, previsao: null });
  const l = linhas(s).find((x) => /^PLANO/.test(x)) as string;
  assert.match(l, /^PLANO   ▰{4}▱{17}  17%  1\/6 tasks +ETA \?: n insuficiente$/, 'barra do E4 (21) pinta só a integrada: 1/6 ≈ 4 de 21; a ETA sem base diz por quê (g.9)');
  assert.match(linhas(s, { largura: 80 }).find((x) => /^PLANO/.test(x)) as string, /1\/6 tasks$/, 'abaixo de 100 colunas fica só o "?" (sem o motivo)');
  assert.ok(linhas(s).some((x) => /^  ◐ T2 +aprovada/.test(x)), 'a aprovada esperando aparece na fila do E4, sem pintar');
});

test('previsao-so-com-base: previsão só com ≥ 3 integradas nesta entrega, dita com a base', () => {
  const dois = proj(P(...IDS), [...ciclo('T1', 0), ...ciclo('T2', 10)]);
  assert.equal(dois.pronto?.previsao, null);
  assert.doesNotMatch(texto(dois), /previsão/);
  const tres = proj(P(...IDS), [...ciclo('T1', 0), ...ciclo('T2', 10), ...ciclo('T3', 20)]);
  assert.equal(tres.pronto?.previsao?.base, 3);
  // h.2 (GM-15 T30): faixa (sem fechamento medido, abre em "?") e a base da mesma conta: caminho, min por task, rodada, fechamento
  assert.match(texto(tres), /^PLANO   ▰+▱+  50%  3\/6 tasks +previsão \d\d:\d\d–\? · caminho 1 task · 6 min por task · 1,0 rodada · fechamento não medido$/m);
});

test('fase-fora-de-entrega: sem plano, a linha FASE mostra n de 7, barra só de ✓, progresso e a trilha', () => {
  const spec = { caminho: 'docs/superpowers/specs/x.md', pbi: 'GM-14', sha256: 'a'.repeat(64), secoes: 6, titulo: 'Clareza' };
  const s = proj(null, [e(1, 'fato.medido', { chave: 'branch', fonte: 'git', valor: { nome: 'enabler/GM-14-clareza' } })], { fatos: fatos({ plano: null, specs: [spec] }) });
  assert.equal(s.modo, 'entrega');
  assert.equal(s.pronto, null);
  const l = linhas(s).find((x) => /^FASE/.test(x)) as string;
  assert.equal(l, 'FASE 3 de 7 ▰▰▱▱▱▱▱ · spec com 6 seções · falta aprovar · ✓ ideia › ✓ spec › ● aprovação › ○ plano › ○ execução › ○ PR › ○ uso');
  assert.ok(linhas(s).every((x) => !/^PLANO/.test(x)), 'em-loop-sem-linha-de-trilha: FASE e PLANO nunca juntos');
  const exec = proj(P(...IDS), EXECUCAO);
  assert.ok(linhas(exec).every((x) => !/^FASE/.test(x)), 'em execução a linha PRONTO, não a FASE');
});

test('uma-linha-sem-entrega-em-curso e fora-de-um-projeto', () => {
  const sem = proj(null, [], { fatos: fatos({ branch: 'main', plano: null }), ultima: { id: 'GM-13', estado: 'publicada' } });
  assert.deepEqual(linhas(sem), ['GABARITO · sem entrega em curso · última: GM-13 (publicada)']);
  const nenhuma = proj(null, [], { fatos: fatos({ branch: 'main', plano: null }) });
  assert.deepEqual(linhas(nenhuma), ['GABARITO · sem entrega em curso']);
  const fora = proj(null, [], { fatos: fatos({ branch: null, plano: null }), fora: true });
  assert.equal(fora.modo, 'fora');
  assert.deepEqual(linhas(fora), ['GABARITO · fora de um projeto']);
  // sem entrega MAS com pendência: não é uma linha, o topo aparece
  const comPendencia = proj(null, [nota(1, 'pendencia', 'renovar o certificado')], { fatos: fatos({ branch: 'main', plano: null }) });
  assert.match(texto(comPendencia), /^◆ DEPENDE DE VOCÊ {2}1 item\n {2}renovar o certificado \[feito\]$/m);
  assert.equal(comPendencia.modo, 'projeto');
});

// ───────────────────────────── DEPENDE (REQ-DEP-1, FIEL-13)

test('nada-so-com-todas-as-fontes: fixture 18:40 com T12 no limite ⇒ item (5), nunca "nada"; fonte que falhou ⇒ "?"', () => {
  const s = proj(P('T11', 'T12', 'T13'), noTeto('T12', 0), { fatos: fatos({ plano: { tasks: ['T11', 'T12', 'T13'] } }) });
  const t = texto(s);
  assert.match(t, /^◆ DEPENDE DE VOCÊ {2}1 item\n {2}decidir a T12: chegou ao limite de revisões \[liberar mais uma rodada\]$/m);
  assert.doesNotMatch(t, /nada depende de você/);
  const falhou = proj(P(...IDS), [], { fontesFalhas: ['o GitHub'] });
  assert.match(texto(falhou), /depende de você: \? \(não consegui ler o GitHub\)/);
  assert.doesNotMatch(texto(falhou), /nada/);
  const ilegivel = proj(P(...IDS), null);
  assert.match(texto(ilegivel), /não consegui ler o diário/);
  const tudoOk = proj(P(...IDS), []);
  assert.match(texto(tudoOk), /^nada depende de você$/m);
});

test('limpar-no-depende: pouso pendente ⇒ "limpar a conversa" com o botão, sem o comando no texto', () => {
  const s = proj(P(...IDS), [], { pousoPendente: true });
  const t = texto(s);
  assert.match(t, /^◆ DEPENDE DE VOCÊ {2}1 item\n {2}limpar a conversa \[limpar\]$/m);
  assert.doesNotMatch(t, /\/clear/);
  assert.deepEqual(s.depende.find((i) => i.motivo === 'limpar a conversa')?.acoes, [{ rotulo: 'limpar', comando: '/clear' }]);
});

test('desatualizado-atencao-e-nunca-nada: passou de 180 s ⇒ ATENÇÃO e o topo nunca diz "nada"', () => {
  const s = proj(P(...IDS), [], { desatualizadoS: 600 });
  const t = texto(s);
  assert.match(t, /^◆ ATENÇÃO {2}painel sem ler o diário há 10 min$/m);
  assert.doesNotMatch(t, /nada depende de você/);
  assert.match(t, /depende de você: \?/);
  const dentro = proj(P(...IDS), [], { desatualizadoS: 180 });
  assert.match(texto(dentro), /nada depende de você/);
  assert.doesNotMatch(texto(dentro), /ATENÇÃO/);
});

test('pergunta-real-pelo-projetar (P9): nota de dúvida vira pergunta no topo; resposta à outra pergunta não fecha; a que cita o id fecha', () => {
  const base = [nota(1, 'duvida', 'qual caminho seguir?', { opcoes: ['este', 'aquele'] }), nota(2, 'duvida', 'e a cor?', { opcoes: ['azul', 'verde'] })];
  const s = proj(P(...IDS), base);
  assert.equal(s.pergunta?.id, 's1:1');
  assert.equal(s.perguntasMais, 1);
  assert.match(texto(s), /^◆ DEPENDE DE VOCÊ {2}2 itens\n {2}qual caminho seguir\? · 1 este · 2 aquele\n {2}mais 1 pergunta aberta$/m);
  assert.doesNotMatch(texto(s), /nada depende de você/, 'com pergunta aberta o topo não diz "nada"');
  const outra = proj(P(...IDS), [...base, e(3, 'dono.resposta', { pergunta: 's1:2', opcao: 1, rotulo: 'azul' }, 'dono')]);
  assert.equal(outra.pergunta?.id, 's1:1', 'resposta a s1:2 não fecha s1:1');
  assert.equal(outra.perguntasMais, 0);
  const fechada = proj(P(...IDS), [...base, e(3, 'dono.resposta', { pergunta: 's1:1', opcao: 2, rotulo: 'aquele' }, 'dono')]);
  assert.equal(fechada.pergunta?.id, 's1:2');
});

const MOTIVOS = Object.keys(TABELA_PARAR) as MotivoParar[];
const recenteDe = (itens: Item[], extra: Partial<Entrada> = {}): string[] => {
  return linhas(proj(P(...IDS), itens, { agentes: null, ...extra }), { local: 'lateral' }).filter(ehRecente);
};

test('recente-origem-da-pausa (emenda 4): pausa e retomada do dono são "pausa (você)", nunca "(automático)"', () => {
  for (const estado of ['pausado', 'retomado']) {
    const r = recenteDe([e(1, 'loop.pausa', { estado })]).join('\n');
    assert.match(r, /\d\d:\d\d \S pausa \(você\)$/m, estado);
    assert.doesNotMatch(r, /pausa[^\n]*\(automático\)/, `${estado}: pausa nunca automática`);
    assert.doesNotMatch(r, /loop pausado|loop retomado/, estado);
  }
});

test('recente-travou-em-palavras-automatico: cada MotivoParar vira "travou: <palavras> (automático)", nunca técnico', () => {
  for (const motivo of MOTIVOS) {
    const r = recenteDe([e(1, 'loop.parar', { motivo, task: 'T1' })]).filter((x) => /travou/.test(x));
    assert.equal(r.length, 1, motivo);
    assert.match(r[0], /\d\d:\d\d \S travou: .+ \(automático\)$/, motivo);
    assert.ok(!linhaTecnica(r[0]), `${motivo}: "${r[0]}"`);
    assert.doesNotMatch(r[0], new RegExp(motivo), `${motivo}: motivo cru`);
    assert.doesNotMatch(r[0], /\(você\)/, motivo);
  }
});

test('recente-motivo-fora-de-MotivoParar-nunca-cru (r3, O4): "o loop travou", sem o motivo, sem técnico', () => {
  const r = recenteDe([e(1, 'loop.parar', { motivo: 'motivo_inventado_xyz', task: 'T1' })]).filter((x) => /travou/.test(x));
  assert.equal(r.length, 1);
  assert.match(r[0], /\d\d:\d\d \S o loop travou \(automático\)$/);
  assert.doesNotMatch(r[0], /motivo_inventado|inventado|xyz/);
  assert.ok(!linhaTecnica(r[0]), r[0]);
});

test('id-de-entrega-natural-se-nao-casa: true_force em `ultima` e em e.id vai por nomeNatural; GM-13 fica cru', () => {
  const ult = (id: string) => texto(proj(null, [], { fatos: fatos({ branch: 'main', plano: null }), ultima: { id, estado: 'publicada' } }));
  assert.equal(ult('true_force'), 'GABARITO · sem entrega em curso · última: true force (publicada)');
  assert.ok(!linhaTecnica(ult('true_force')));
  assert.equal(ult('GM-13'), 'GABARITO · sem entrega em curso · última: GM-13 (publicada)');
  const base = proj(P(...IDS), [], { titulo: null });
  const cabecalho = linhas({ ...base, id: 'true_force' })[0];
  assert.equal(cabecalho, 'GABARITO · true force');
  assert.ok(!linhaTecnica(cabecalho));
  assert.equal(linhas({ ...base, id: 'GM-14' })[0], 'GABARITO · GM-14');
});

test('pergunta-b-pela-sessao-do-fato: fatos.sessao abre a (b) com a opção GM-13 crua no render (R-X6)', () => {
  const s = proj(null, [nota(1, 'desvio', 'usar o painel novo')], { fatos: fatos({ branch: 'main', plano: null, ultimas: [{ id: 'GM-13', data: iso(-60) }] }) }); // ideia não ancora (b) desde a T13b
  assert.equal(s.pergunta?.gatilho, 'b');
  assert.ok(s.pergunta?.opcoes?.some((o) => /GM-13/.test(JSON.stringify(o))), 'opção GM-13 crua no estado');
  assert.match(texto(s), /GM-13/);
  assert.doesNotMatch(texto(s), /GM 13/);
});

test('pergunta-ideia-pelo-perguntasAbertas-real (r3, T13b): opção única "visto", render natural e sem linha técnica', () => {
  const s = proj(P(...IDS), [nota(1, 'ideia', 'usar o painel novo'), nota(2, 'ideia', 'true_force no meu_app.config')]);
  assert.equal(s.pergunta, null, 'a ideia não é pergunta aberta: é o item (4) do "depende de você"');
  const l = linhas(s);
  const q = l.filter((x) => /ideias? viram? a próxima/.test(x));
  assert.deepEqual(q, ['  decidir se as 2 ideias viram a próxima entrega [visto]'], `a ideia sai 1 vez só (item (4)):\n${l.join('\n')}`);
  for (const x of l) assert.ok(!linhaTecnica(x), `técnica: "${x}"`);
  for (const preset of ['esquadrao', 'executivo'] as const) for (const largura of [20, 40, 80, 120]) for (const x of linhas(s, { preset, largura })) {
    assert.ok(!linhaTecnica(x), `técnica ${preset} ${largura}: "${x}"`);
    assert.ok(colunas(x) <= largura, `passou da largura ${preset} ${largura}: "${x}"`);
  }
});

test('ideia-so-no-depende (r2): spec por aprovar + ideia => "aprovar a spec" antes, ideia 1x; orçamento 2 não manda a spec para (+N); dúvida vence a ideia', () => {
  const spec = { caminho: 'docs/superpowers/specs/x.md', pbi: 'GM-14', sha256: 'a'.repeat(64), secoes: 6, titulo: 'Clareza' };
  const f = fatos({ plano: null, specs: [spec] });
  const branch = e(1, 'fato.medido', { chave: 'branch', fonte: 'git', valor: { nome: 'enabler/GM-14-clareza' } });
  const s = proj(null, [branch, nota(2, 'ideia', 'usar o painel novo')], { fatos: f });
  const l = linhas(s);
  const iSpec = l.findIndex((x) => /aprovar a spec da GM-14/.test(x));
  const iIdeia = l.findIndex((x) => /ideia vira a próxima/.test(x));
  assert.ok(iSpec >= 0 && iIdeia > iSpec, `spec antes da ideia:\n${l.join('\n')}`);
  assert.equal(l.filter((x) => /ideia vira a próxima/.test(x)).length, 1, l.join('\n'));
  const curto = linhas(s, { orcamento: 2 });
  assert.ok(curto.some((x) => /aprovar a spec da GM-14/.test(x)), `"aprovar a spec" não cai para (+N):\n${curto.join('\n')}`);
  const comDuvida = proj(P(...IDS), [nota(1, 'ideia', 'usar o painel novo'), nota(2, 'duvida', 'qual caminho seguir?', { opcoes: ['este', 'aquele'] })]);
  const ld = linhas(comDuvida);
  const iD = ld.findIndex((x) => /qual caminho seguir/.test(x));
  const iI = ld.findIndex((x) => /ideia vira a próxima/.test(x));
  assert.ok(iD >= 0 && (iI < 0 || iD < iI), `dúvida antes da ideia:\n${ld.join('\n')}`);
  assert.equal(comDuvida.pergunta?.gatilho, 'd');
});

test('id-de-entrega-intacto: o ID cru aparece no cabeçalho e na pergunta (b), nunca naturalizado', () => {
  const s = proj(null, [e(1, 'fato.medido', { chave: 'agente', fonte: 'mod', valor: { id: 'x', papel: 'implementador', estado: 'running' } })],
    { fatos: fatos({ branch: 'main', plano: null, ultimas: [{ id: 'GM-13', data: iso(-60) }] }) });
  const t = texto(s);
  assert.match(t, /GM-13/);
  assert.doesNotMatch(t, /GM 13/);
  const comId = proj(P(...IDS), [], { titulo: 'GM-14 — Clareza' });
  assert.match(texto(comId), /^GABARITO · GM-14 Clareza$/m);
  assert.match(texto(proj(P(...IDS), [], { titulo: 'gm-14 — Clareza' })), /^GABARITO · GM-14 Clareza$/m, 'prefixo sem diferenciar caixa');
});

// ───────────────────────────── cabeçalho (FIEL-5 a, D-P14)

test('titulo-uma-vez-sem-marcacao: sem o prefixo do ID, sem crase, ** nem _ de ênfase', () => {
  for (const [titulo, esperado] of [
    ['GM-14 — Clareza para quem usa', 'GABARITO · GM-14 Clareza para quem usa'],
    ['GM-14: Clareza', 'GABARITO · GM-14 Clareza'],
    ['GM-14 - Clareza', 'GABARITO · GM-14 Clareza'],
    ['GM-14 – Clareza', 'GABARITO · GM-14 Clareza'],
    ['**Clareza** com `painel` e _ênfase_', 'GABARITO · GM-14 Clareza com painel e ênfase'],
    ['GM-14', 'GABARITO · GM-14'],
  ] as const) {
    const l = linhas(proj(P(...IDS), [], { titulo }));
    assert.equal(l[0], esperado, titulo);
    assert.equal((l.join('\n').match(/GM-14/g) ?? []).length, 1, `${titulo}: ID uma vez`);
  }
});

test('titulo-tira-o-id-cru-antes-de-naturalizar (r3): o prefixo é comparado com e.id CRU; o ID natural aparece uma vez', () => {
  const cab = (id: string, titulo: string) => linhas({ ...proj(P(...IDS), [], { titulo: null }), id, titulo })[0];
  for (const sep of ['—', '–', '-', ':']) {
    assert.equal(cab('true_force', `true_force ${sep} painel novo`), 'GABARITO · true force painel novo', `separador ${sep}`);
  }
  assert.equal(cab('true_force', 'true_force: painel novo'), 'GABARITO · true force painel novo');
  assert.equal(cab('true_force', 'true_force'), 'GABARITO · true force');
  assert.equal(cab('minha_entrega', 'minha_entrega'), 'GABARITO · minha entrega');
  assert.equal(cab('minha_entrega', '**minha_entrega** — `painel`'), 'GABARITO · minha entrega painel');
  assert.equal(cab('GM-14', 'GM-14 — Clareza'), 'GABARITO · GM-14 Clareza');
});

// ───────────────────────────── AGORA (FIEL-3 b, FIEL-4, FIEL-11 a)

test('orquestrador-primeira-linha-do-agora: contexto e hora de pousar; contexto ausente é "?", nunca 0', () => {
  const s = proj(P(...IDS), [ini(0, 'T1')], { agentes: [vivo('T1 implementador')], contexto: { percent: 55, tokens: null, window: null } });
  const l = linhas(s);
  // desenho do E4: rótulo EQUIPE, o líder e, logo abaixo, a linha do contexto com a barra
  const i = l.findIndex((x) => /^EQUIPE/.test(x));
  assert.equal(l[i + 1], 'GANDALF  orquestra');
  assert.equal(l[i + 2], `│  ctx ${'█'.repeat(16)}${'░'.repeat(13)} 55% · pouso em 50% · hora de pousar   tok ? (sem medição)`);
  assert.equal(l[i + 3], '│  7d ? (sem medição)', 'g.10 (D-G7): sem five_hour o campo 5h some (nunca "5h ?"); o 7d segue, com o motivo');
  assert.ok(l.every((x) => !/5h/.test(x)), '5h omitido');
  assert.ok(l.some((x) => /^├─ ● ARAGORN  T1  ctx \? \(sem medição\)  \d+(m|h\d\d)  implementando \(registrado\)$/.test(x)), l.join('\n'));
  assert.ok(l.some((x) => /^└─ ○ ELROND$/.test(x)), 'g.8: a Sombra é o último └ da EQUIPE, sem decisão só o nome');
  const semCtx = linhas(proj(P(...IDS), [], { contexto: { percent: null, tokens: null, window: null } }));
  assert.ok(semCtx.includes('│  ctx ? (sem medição) · pouso em 50%   tok ? (sem medição)'), 'sem medição: "?" com o motivo (g.9) no lugar da barra, nunca barra vazia nem 0');
  assert.ok(semCtx.every((x) => !/ctx [█░]|ctx 0%|hora de pousar/.test(x)));
  const abaixo = linhas(proj(P(...IDS), [], { contexto: { percent: 49, tokens: null, window: null } }));
  assert.ok(abaixo.includes(`│  ctx ${'█'.repeat(14)}${'░'.repeat(15)} 49% · pouso em 50%   tok ? (sem medição)`), abaixo.join('\n'));
});

test('cli-sem-agentes-sem-nomes-nem-traco: sem --agentes, 1 linha no AGORA e nenhum nome sorteado', () => {
  const s = proj(P(...IDS), [...RECENTES, ini(50, 'T4')], { agentes: null });
  const t = texto(s);
  assert.match(t, /^EQUIPE · agentes e contexto: medidos só no painel da sessão$/m);
  // a seção da equipe é 1 linha só: nenhum ctx, tok, 5h/7d, narração, árvore nem nome na fila
  assert.equal(t.split('\n').filter((x) => /^EQUIPE|^\S+ {2}orquestra|^│|^[├└]/.test(x)).length, 1);
  assert.doesNotMatch(t, /GANDALF|ELROND|ARAGORN|LEGOLAS|agentes —|ctx|tok|5h|7d|vivos?\b/);
  assert.match(t, /Sombra decidiu: seguir com a T3/);
  const comAgentes = texto(proj(P(...IDS), [...RECENTES, ini(50, 'T4')], { agentes: [vivo('T4 implementador')] }));
  assert.match(comAgentes, /ELROND decidiu/, 'cli-com-agentes-igual-ao-mod: com --agentes os nomes voltam');
});

test('descricao-tecnica-higienizada e vivo-sem-task-mostra-descricao', () => {
  const s = proj(P(...IDS), [ini(0, 'T1')], { agentes: [vivo('Rascunho spec-brief.md com node'), vivo('Explorar o repositório'), vivo('T1 implementador')] });
  const l = linhas(s);
  assert.ok(l.includes('├─ ● LEGOLAS  agente fora do loop  ctx ? (sem medição)        Rascunho … com … (registrado)'), l.join('\n')); // todo vivo tem nome (FIEL-3 d): o par da T1 fica com o 1º, os sem task com os livres
  assert.ok(l.includes('├─ ● GIMLI    agente fora do loop  ctx ? (sem medição)        Explorar o repositório (registrado)'), l.join('\n'));
  assert.ok(l.some((x) => /^├─ ● ARAGORN  T1                   ctx \? \(sem medição\)  \d+(m|h\d\d)  implementando \(registrado\)$/.test(x)), l.join('\n'));
  assert.equal(s.agora?.agentes?.length, 3, 'vivos-igual-linhas-de-agente');
  assert.equal(l.filter((x) => /^[├└]─ ● /.test(x)).length, 3);
  assert.ok(l.includes('└─ ○ ELROND'), 'a Sombra fecha a árvore (g.8) e não conta como agente vivo');
  assert.ok(l.some((x) => /^EQUIPE +agentes 3 vivos$/.test(x)), 'N vivos = linhas de agente');
});

test('em-voo-sem-agente-vai-a-atencao: task em voo sem agente vivo ⇒ ATENÇÃO, nunca linha no AGORA', () => {
  const s = proj(P(...IDS), [ini(0, 'T1'), ini(1, 'T2'), con(2, 'T2'), ini(3, 'T2', 'revisor')], { agentes: [vivo('T2 revisor')] });
  const t = texto(s);
  assert.match(t, /^◆ ATENÇÃO {2}T1 sem agente trabalhando$/m);
  assert.ok(t.split('\n').every((x) => !/^[├└]─? .* T1 /.test(x)), 'T1 não vira linha de agente na árvore');
  assert.doesNotMatch(t, /◌/);
  assert.doesNotMatch(texto(proj(P(...IDS), [ini(0, 'T1')], { agentes: null })), /sem agente trabalhando/, 'sem mod não se sabe: nada no ATENÇÃO');
});

// ───────────────────────────── Sombra (FIEL-7)

test('sombra-decisao-no-recente, sombra-consulta-sem-registro-na-atencao e sem-linha-fixa-da-sombra', () => {
  const consulta = (t: number) => e(t, 'sombra.consulta', { pergunta_hash: 'a'.repeat(64), task: 'T1' });
  const s = proj(P(...IDS), [consulta(1), consulta(2), DEC(3, 'sim', 'T1')]);
  const t = texto(s);
  assert.match(t, /^\d\d:\d\d ● ELROND decidiu: sim \(anotado pelo orquestrador\)$/m);
  assert.match(t, /^◆ ATENÇÃO {2}1 consulta à Sombra sem decisão registrada · 1 decisão da Sombra desde a sua última resposta$/m); // GM-15 T36 (r1 MINOR-5): a decisão do fixture ainda não teve resposta do dono; sem corte por altura aqui, a linha tem de aparecer
  // g.8 (emenda 11, revoga a D-P4 só neste ponto): a Sombra é o último └ da EQUIPE: nome, "aconselha", nº de decisões e a última #seq resposta (fonte)
  assert.match(t, /^└─ ○ ELROND {2}aconselha {2}1 decisão · #3 sim \(spec:1\)$/m, 'a Sombra fecha a árvore, com a contagem e a última decisão');
  assert.ok(t.split('\n').filter((x) => /^[├└]─? [●○] ELROND/.test(x)).length === 1, '1 linha só da Sombra');
  const semDecisao = texto(proj(P(...IDS), [consulta(1)]));
  assert.match(semDecisao, /^└─ ○ ELROND$/m, 'sem decisão só o nome');
  assert.doesNotMatch(semDecisao, /aconselha|\d+ decis(ão|ões)\b/);
  const semConsulta = texto(proj(P(...IDS), [consulta(1), DEC(3, 'sim', 'T1')]));
  assert.doesNotMatch(semConsulta, /consulta/);
});

// ───────────────────────────── progresso fora da execução (N17 b)

test('progresso-spec-com-revisor-vivo, progresso-emenda-aberta e progresso-execucao-sem-sufixo', () => {
  const spec = { caminho: 'docs/superpowers/specs/x.md', pbi: 'GM-14', sha256: 'a'.repeat(64), secoes: 6, titulo: 'Clareza' };
  const f = fatos({ plano: null, specs: [spec] });
  const comRevisor = proj(null, [], { fatos: f, agentes: [vivo('revisar a spec da entrega', 'running', 'gabarito-mestre:gabarito-revisor')] });
  assert.match(linhas(comRevisor).find((x) => /^FASE/.test(x)) as string, /falta aprovar · 1 agente trabalhando: revisar a spec da entrega ·/);
  const emenda = e(1, 'emenda.proposta', { req: 'REQ-DEP-1', diff: 'd', fato: 'f', alternativa: 'a', evidencia: 'e', causa: 'tecnica', arquivos: ['docs/x.md'] }, 'emendas');
  const comEmenda = proj(null, [emenda], { fatos: f });
  assert.match(linhas(comEmenda).find((x) => /^FASE/.test(x)) as string, /· emenda aguardando você ·/);
  const exec = proj(P(...IDS), EXECUCAO, { agentes: [vivo('T4 implementador')] });
  assert.ok(linhas(exec).every((x) => !/\d+ agentes? trabalhando|emenda aguardando/.test(x)), 'em execução, sem sufixo');
  // fase de execução pela trilha (sem plano no estado): a linha FASE aparece e não ganha sufixo
  const aprovada = e(1, 'spec.aprovada', { spec: spec.caminho, sha256: spec.sha256 });
  const naExecucao = proj(null, [aprovada, emenda], { fatos: fatos({ specs: [spec], plano: { tasks: IDS } }), agentes: [vivo('Explorar o repositório')] });
  const fase = linhas(naExecucao).find((x) => /^FASE/.test(x)) as string;
  assert.match(fase, /^FASE 5 de 7 /);
  assert.doesNotMatch(fase, /agente trabalhando|emenda aguardando/);
});

// ───────────────────────────── executivo = o mesmo render (FIEL-12)

test('executivo-igual-esquadrao-menos-nomes e executivo-papeis-da-tabela', () => {
  const s = proj(P(...IDS), [...RECENTES, ini(50, 'T4'), ini(51, 'T5'), con(52, 'T5'), ini(53, 'T5', 'revisor')],
    { agentes: [vivo('T4 implementador'), vivo('T5 revisor')] });
  // o alinhamento das colunas do E4 acompanha o tamanho do nome: compara-se com os espaços de alinhamento colapsados (layout, não texto)
  const colapsa = (x: string): string => x.replace(/ {2,}/g, ' ');
  const esq = colapsa(texto(s, { preset: 'esquadrao' }));
  const exe = colapsa(texto(s, { preset: 'executivo' }));
  assert.match(cru(s, { preset: 'esquadrao' })[0], / esquadrão · terra média$/);
  assert.match(cru(s, { preset: 'executivo' })[0], / executivo$/, 'o rótulo do preset (o pacote é lúdico) é a única outra troca');
  // troca cada nome temático pelo papel do próprio estado (quem do AGORA e do RECENTE, orquestrador e Sombra)
  const pares = new Map<string, string>([['GANDALF', 'Orquestrador'], ['ELROND', 'Conselheiro']]);
  for (const q of [...(s.agora?.agentes ?? []).map((a) => a.quem), ...(s.recente ?? []).map((r) => r.quem)]) if (q?.nome) pares.set(q.nome, PAPEL_EXECUTIVO[q.papel]);
  assert.ok(pares.size >= 4, 'o estado tem nomes de ao menos 2 papéis além do orquestrador e da Sombra');
  let trocado = esq;
  for (const [nome, papel] of pares) trocado = trocado.split(nome).join(papel);
  assert.equal(trocado, exe);
  assert.notEqual(esq, exe, 'o esquadrão tem nomes');
  assert.deepEqual(PAPEL_EXECUTIVO, {
    orquestrador: 'Orquestrador', implementador: 'Implementador', correcao: 'Implementador', spike: 'Implementador',
    revisor: 'Revisor', sombra: 'Conselheiro', teste: 'Teste',
  });
  assert.match(exe, /^Orquestrador orquestra$/m);
  assert.match(exe, /^├─ ● Implementador T4 ctx \? \(sem medição\) \d+(m|h\d\d) implementando \(registrado\)$/m);
  assert.match(exe, /^├─ ● Revisor T5 ctx \? \(sem medição\) \d+(m|h\d\d) revisando \(registrado\)$/m);
  assert.match(exe, /^└─ ○ Conselheiro aconselha 1 decisão · #\d+ seguir com a T3 \(spec:1\)$/m, 'a Sombra no executivo é o Conselheiro (g.8, nos 2 presets)');
  assert.match(exe, /^ ● T4 implementando Implementador /m, 'o nome na fila do E4 também vira papel');
});

// ───────────────────────────── histórico com origem (REQ-LNG-1) e FIEL-5 b

test('historico-com-origem: cada item do histórico traz a origem da tabela fechada', () => {
  const evs = D([...ciclo('T1', 0), e(10, 'spec.aprovada', { spec: 'docs/x.md', sha256: 'a'.repeat(64) }), DEC(11, 'sim', 'T1')]);
  const h = historicoDe(evs, { nomes: new Map(), lider: 'G', sabio: 'E', porAgente: new Map(), fuso: 'UTC', agoraMs: AGORA, textoParar: () => null });
  assert.deepEqual(h.itens.map((i) => i.origem), ['(anotado pelo orquestrador)', '(você)', '(automático)', '(automático)', '(automático)', '(automático)']);
});

test('historico-push-desconhecido-sem-permitido: ambiente desconhecido não diz "permitido"', () => {
  const ctx = { nomes: new Map(), lider: 'GANDALF', sabio: 'ELROND', porAgente: new Map(), fuso: 'UTC', agoraMs: AGORA, textoParar: () => null };
  const ev = (ambiente: unknown) => ({ seq: 1, ts: iso(0), autor: 't', sessao: 's', agente: 'orquestrador', tipo: 'producao.acesso', dados: { ambiente, acao: 'escrita', alvo: 'origin' }, hash_anterior: null }) as unknown as Evento;
  assert.equal(fraseHistorico(ev('desconhecido'), ctx)?.texto, 'GANDALF alterou origin (não consegui conferir se é produção)');
  assert.equal(fraseHistorico(ev(undefined), ctx)?.texto, 'GANDALF alterou origin (não consegui conferir se é produção)');
  assert.equal(fraseHistorico(ev('prod'), ctx)?.texto, 'GANDALF alterou PRODUÇÃO · origin · permitido');
});

// ───────────────────────────── PAROU em verbo, comando só no botão (M-T17a)

test('parou-sem-comando-no-texto: TABELA_PARAR sem comando, sem palavra-tipo e sem marca técnica; comando só em acoes', () => {
  for (const [motivo, linha] of Object.entries(TABELA_PARAR)) {
    assert.ok(!linhaTecnica(linha.texto), `${motivo}: "${linha.texto}"`);
    for (const a of linha.acoes) assert.ok(!linhaTecnica(a.rotulo.replace('<task>', 'T1')), `${motivo}: rótulo "${a.rotulo}"`);
  }
  const s = proj(P(...IDS), [...noTeto('T1', 0), e(20, 'loop.parar', { motivo: 'teto_rodadas', task: 'T1' })]);
  const l = linhas(s)[1];
  assert.match(l, /^■ PAROU \d\d:\d\d · teto de rodadas de review em T1 \[aprovar\] · recusar: deixe a task parada e emende a spec$/);
  assert.equal(s.parar?.acoes[0].comando, '/gabarito-mestre:liberar T1');
});

test('corte-nunca-cria-palavra-tecnica: cortar "notariado" em "nota…" casaria a palavra-tipo; o corte recua', () => {
  const s = proj(P(...IDS), [], { titulo: 'notariado grande' });
  for (let w = 18; w <= 30; w++) {
    const l = linhas(s, { largura: w })[0];
    assert.ok(!linhaTecnica(l), `${w}: "${l}"`);
  }
  assert.equal(linhas(s, { largura: 22 })[0], 'GABARITO · GM-14 not…');
});

test('marca-sem-entrega: sem entrega identificada o cabeçalho diz exatamente "GABARITO · entrega não identificada" (spec:53), nos dois presets e sem título', () => {
  const base = proj(P(...IDS), [], { titulo: 'GM-14 — Clareza' });
  const sem = { ...base, id: '' } as EstadoPainel;
  for (const preset of ['executivo', 'esquadrao'] as const) {
    const l = renderPainel(sem, { largura: 80, preset } as OpcoesRender).map((x) => x.map((s) => s.texto).join(''));
    assert.equal(semRotulo(l[0]), 'GABARITO · entrega não identificada', preset);
    assert.ok(!l.join('\n').includes('sem entrega identificada'));
  }
});

test('ultima-entrega-conhecida: sem entrega, a 1ª linha fora do topo é exatamente "última entrega conhecida: <ID>" (spec:53), nos dois presets; com entrega ou sem ultimaConhecida não aparece', () => {
  const base = proj(P(...IDS), [], { titulo: 'GM-14 — Clareza' });
  const trilha = { ...(base.trilha as object), ultimaConhecida: 'GM-12' } as EstadoPainel['trilha'];
  const sem = { ...base, id: '', trilha } as EstadoPainel;
  for (const preset of ['executivo', 'esquadrao'] as const) {
    const l = renderPainel(sem, { largura: 80, preset } as OpcoesRender).map((x) => x.map((s) => s.texto).join(''));
    assert.equal(semRotulo(l[0]), 'GABARITO · entrega não identificada', preset);
    assert.ok(l.includes('última entrega conhecida: GM-12'), `${preset}: ${JSON.stringify(l)}`);
    assert.equal(l.indexOf('última entrega conhecida: GM-12'), l.findIndex((x) => !/^(depende de você|nada depende de você|◆ DEPENDE DE VOCÊ|  |■ PAROU)/.test(x) && x !== l[0]), preset);
    const nula = renderPainel({ ...sem, trilha: { ...(trilha as object), ultimaConhecida: null } } as EstadoPainel, { largura: 80, preset } as OpcoesRender).map((x) => x.map((s) => s.texto).join(''));
    assert.ok(!nula.join('\n').includes('última entrega conhecida'), `${preset}: sem dado, sem linha`);
    const com = renderPainel({ ...base, trilha } as EstadoPainel, { largura: 80, preset } as OpcoesRender).map((x) => x.map((s) => s.texto).join(''));
    assert.ok(!com.join('\n').includes('última entrega conhecida'), `${preset}: com entrega identificada, sem a linha`);
  }
});

test('topo-nunca-cortado: o PAROU longo a 80 colunas quebra em linhas, com o motivo inteiro, nenhuma passa de 80 nem termina em "…" (REQ-GLB-1)', () => {
  const motivo = 'deixe a task parada e emende a spec antes de qualquer nova rodada de review, para não repetir o mesmo achado';
  const base = proj(P(...IDS), [], {});
  const s = { ...base, parar: { hora: '2026-11-12T12:25:00.000Z', texto: `teto de rodadas de review em T2 · recusar: ${motivo}`, acoes: [{ rotulo: 'aprovar', comando: 'x' }] } } as unknown as EstadoPainel;
  for (const preset of ['executivo', 'esquadrao'] as const) {
    const l = renderPainel(s, { largura: 80, preset } as OpcoesRender).map((x) => x.map((t) => t.texto).join(''));
    const topo = l.filter((x, i) => i >= 1 && i < l.findIndex((y) => SEP.test(y)));
    assert.ok(topo.length >= 2, preset);
    assert.ok(topo.every((x) => colunas(x) <= 80 && !x.endsWith('…')), `${preset}: ${JSON.stringify(topo)}`);
    assert.ok(topo.join(' ').replace(/ +/g, ' ').includes(`recusar: ${motivo} [aprovar]`), preset);
  }
});

// T37 r3: (+N) do topo conta ITENS escondidos, nunca linhas quebradas; a continuação fica com o item (REQ-GLB-1, spec:47; D15)
const topoMedido = (parar: unknown, depende: { motivo: string }[], o: Record<string, unknown>): string[] => {
  const est: any = { modo: 'loop', id: 'GM-14', titulo: 'x', parar, pergunta: null, depende: depende.map((d) => ({ ...d, acoes: [{ rotulo: 'aprovar', comando: 'y' }], nivel: 'x' })), pronto: { integradas: 1, total: 3, previsao: null }, agora: null, atencao: [], recente: [], trilha: {} };
  return renderBlocos(est, { largura: 80, preset: 'executivo', ...o } as any).map((x: any) => x.map((t: any) => t.texto).join(''));
};
const PAROU_LONGO = { hora: '12:25', texto: 'teto de rodadas de review em T2', acoes: [{ rotulo: 'aprovar', comando: 'x' }, { rotulo: 'recusar: deixe a task parada e emende a spec', comando: null }] };
const MOTIVO_LONGO = `decidir a emenda ${'muito '.repeat(14)}longa`;

test('topo-mais-por-item: (+N) conta itens escondidos, não linhas quebradas', () => {
  const sem = topoMedido(PAROU_LONGO, [{ motivo: 'decidir a emenda 1' }, { motivo: 'decidir a emenda 2' }], {});
  assert.ok(sem.length >= 4 && !sem.join('\n').includes('(+'), JSON.stringify(sem)); // PAROU em 2 linhas, nada escondido
  const o3 = topoMedido(PAROU_LONGO, [{ motivo: 'decidir a emenda 1' }, { motivo: 'decidir a emenda 2' }, { motivo: 'decidir a emenda 3' }], { orcamento: 3 });
  assert.equal(o3.length, 3, JSON.stringify(o3));
  assert.ok(o3[2].startsWith('◆ decidir a emenda 1'), o3[2]);
  assert.ok(o3[2].endsWith(' (+2)'), `2 itens escondidos, não ${o3[2]}`);
  assert.ok(o3.every((x) => colunas(x) <= 80));
  const o2 = topoMedido(PAROU_LONGO, [{ motivo: 'decidir a emenda 1' }], { orcamento: 2 });
  assert.equal(o2.length, 2, JSON.stringify(o2));
  assert.ok(o2[1].endsWith(' (+1)') && o2.join(' ').replace(/ +/g, ' ').includes('recusar: deixe a task parada e emende a spec'), JSON.stringify(o2)); // PAROU inteiro; 1 item escondido (por linha daria +2)
  assert.ok(o2[0].startsWith('■ PAROU 12:25'));
});

test('topo-item-inteiro: um item que não cabe inteiro sai inteiro, sem sobrar meia continuação', () => {
  const o = topoMedido(PAROU_LONGO, [{ motivo: MOTIVO_LONGO }, { motivo: 'decidir a emenda 2' }], { orcamento: 3 });
  assert.equal(o.length, 2, JSON.stringify(o));
  assert.ok(!o.join('\n').includes('decidir a emenda'), 'o item 2 quebrado não entra pela metade');
  assert.ok(o[1].endsWith(' (+2)') && colunas(o[1]) <= 80, o[1]);
  const tres = topoMedido(PAROU_LONGO, [{ motivo: `decidir a emenda ${'muito '.repeat(35)}longa` }], { orcamento: 4 });
  assert.equal(tres.length, 2, `item de 3 linhas com 2 vagas sai inteiro: ${JSON.stringify(tres)}`);
  assert.ok(tres[1].endsWith(' (+1)'), tres[1]);
  const cabe = topoMedido({ ...PAROU_LONGO, acoes: [] }, [{ motivo: 'decidir a emenda 1' }, { motivo: 'decidir a emenda 2' }], { orcamento: 1 });
  assert.equal(cabe.length, 1, JSON.stringify(cabe));
  assert.ok(cabe[0].startsWith('■ PAROU 12:25') && cabe[0].endsWith(' (+2)'), cabe[0]);
});

test('topo-1o-item-maior-que-o-orcamento (LIMITE, aguarda decisão): D15 vence; mostra só as linhas do orçamento, a última termina em "…" e não inventa (+N)', () => {
  const o = topoMedido(PAROU_LONGO, [], { orcamento: 1 });
  assert.equal(o.length, 1, JSON.stringify(o));
  assert.ok(o[0].startsWith('■ PAROU 12:25') && o[0].endsWith('…') && colunas(o[0]) <= 80 && !o[0].includes('(+'), o[0]);
  const c = topoMedido(PAROU_LONGO, [{ motivo: 'decidir a emenda 1' }], { orcamento: 1 });
  assert.equal(c.length, 1, JSON.stringify(c));
  assert.ok(c[0].endsWith('… (+1)') && !c[0].includes('……') && colunas(c[0]) <= 80, c[0]);
  // reticência única, linha inteira (com " (+N)") nunca passa da largura
  const tres = topoMedido({ ...PAROU_LONGO, texto: `lon${'g'.repeat(200)}`, acoes: [] }, [{ motivo: 'decidir a emenda 1' }], { orcamento: 2 });
  assert.ok(tres.every((l) => !l.includes('……') && colunas(l) <= 80) && tres[tres.length - 1].endsWith('… (+1)'), JSON.stringify(tres));
  const est: any = { modo: 'loop', id: 'GM-14', titulo: 'x', parar: PAROU_LONGO, pergunta: null, depende: [{ motivo: 'decidir a emenda 1', acoes: [{ rotulo: 'aprovar', comando: 'y' }], nivel: 'x' }], pronto: { integradas: 1, total: 3, previsao: null }, agora: null, atencao: [], recente: [], trilha: {} };
  const l20 = renderBlocos(est, { largura: 20, preset: 'executivo', orcamento: 1 } as any).map((x: any) => x.map((t: any) => t.texto).join(''));
  assert.ok(l20.every((l: string) => !l.includes('……') && colunas(l) <= 20) && l20[0].endsWith('… (+1)'), JSON.stringify(l20));
});

test('topo-ultimo-item-inteiro-perde-o-fim-para-o-(+N) (LIMITE declarado, D15 vence)', () => {
  const o = topoMedido({ ...PAROU_LONGO, texto: 'x'.repeat(60), acoes: [{ rotulo: 'aprovar', comando: 'x' }] }, [{ motivo: 'decidir a emenda 1' }], { orcamento: 1 });
  assert.equal(o.length, 1, JSON.stringify(o));
  assert.ok(o[0].endsWith('… (+1)') && !o[0].includes('……') && colunas(o[0]) <= 80 && !o[0].includes('[aprovar]'), o[0]);
});

test('topo-palavra-maior-que-a-largura: é partida em linhas, sem "…" e sem perder caractere (REQ-GLB-1)', () => {
  const palavra = 'x'.repeat(107);
  const o = topoMedido({ ...PAROU_LONGO, texto: `p${palavra}`, acoes: [] }, [], {});
  const topo = o.slice(1, o.findIndex((x) => SEP.test(x)));
  assert.ok(topo.length >= 2 && topo.every((x) => colunas(x) <= 80 && !x.includes('…')), JSON.stringify(topo));
  assert.equal(topo.join('').replace(/[^x]/g, '').length, 107, JSON.stringify(topo));
});

// T37 r4: linha truncada com EXATAMENTE `cabe` colunas (ramo colunas(l) === cabe em painel-esquadrao.ts).
test('T37: linha truncada que ocupa exatamente a largura mantém uma reticência só e não passa da largura', () => {
  const est = (texto: string, nd: number): EstadoPainel => ({
    modo: 'loop', id: 'GM-14', titulo: 'x', parar: { hora: '12:25', texto, acoes: [] }, pergunta: null,
    depende: Array.from({ length: nd }, () => ({ motivo: 'outro', acoes: [], nivel: 'x' })),
    pronto: { integradas: 1, total: 3, previsao: null }, agora: null, atencao: [], recente: [], trilha: {},
  }) as unknown as EstadoPainel;
  const rende = (e: EstadoPainel, orcamento: number): string[] =>
    renderBlocos(e, { largura: 20, preset: 'executivo', orcamento } as OpcoesRender).map((x) => x.map((s) => s.texto).join(''));
  // sem "(+N)": a linha cortada tinha exatamente 20 colunas (cabe); abre mão de 1 coluna para a "…" caber e ser única
  const sem = rende(est(`a ${'b'.repeat(200)}`, 0), 2);
  assert.deepEqual(sem, ['■ PAROU 12:25 · a', `    ${'b'.repeat(14)}…`]);
  // com "(+N)": mesma largura exata (cabe = 20 - 5 colunas do " (+1)" incluído); termina em "…" antes do "(+1)", sem "……"
  // (GM-15 T29: o `■ ` do E4 alarga o PAROU em 2; sem o "a " a 1ª linha volta a ter exatamente `cabe` = 15 colunas, "■ PAROU 12:25 ·")
  const com = rende(est(`${'b'.repeat(200)}`, 1), 1);
  assert.equal(colunas('■ PAROU 12:25 ·'), 15, 'premissa: a linha truncada tem exatamente cabe colunas');
  assert.deepEqual(com, ['■ PAROU… (+1)']); // a hora (número) nunca é cortada: recua inteira (cortarLinha)
  for (const ls of [sem, com]) assert.ok(ls.every((l) => colunas(l) <= 20 && !l.includes('……')), JSON.stringify(ls));
  assert.ok(sem[sem.length - 1].endsWith('…') && com[0].replace(/ \(\+\d+\)$/, '').endsWith('…'));
});

// ───────────────────────────── T42 (emenda 32): a decisão da Sombra fica reservada quando o corte tiraria o RECENTE inteiro

/** Render a 80 (padrão) sem separadores e sem o rótulo do preset; com orçamento, confere antes que o desenho INTEIRO (com os separadores do E4) não passa dele (D15). */
const cabe = (s: EstadoPainel, o: Partial<OpcoesRender>): string[] => {
  const c = cru(s, { largura: 80, ...o });
  if (o.orcamento !== undefined) assert.ok(c.length <= o.orcamento, `D15: ${c.length} linhas > orçamento ${o.orcamento}: ${c.join('|')}`);
  return c.filter((l) => !SEP.test(l)).map(semRotulo);
};
const eRec = (xs: string[]): boolean => xs.some(ehRecente);
const ehDecidiu = (x: string): boolean => /ELROND decidiu: seguir com a T3 \(anotado pelo orquestrador\)$/.test(x);
const noVoo = (itens: Item[]): EstadoPainel => proj(P(...IDS), [...EXECUCAO, ...itens, e(60, 'ci.resultado', { verde: false, alvo: 'main' })], { agentes: [vivo('T4 implementador')] });
/** Linhas dos blocos 1–3 (prioridade ≤ 3: topo, cabeçalho, PLANO/FASE, contexto do líder e agentes) de um estado: o piso que a reserva nunca fura. */
const blocos123 = (s: EstadoPainel, local: 'lateral' | 'acima'): string[] => cabe(s, { local }).filter((x) => prioDe(x) <= 3);
/** `xs` contém `x` módulo as trocas do E4 com pouca altura (`norm`). */
const tem = (xs: string[], x: string): boolean => xs.map(norm).includes(norm(x));

for (const local of ['lateral', 'acima'] as const) {
  test(`decisao-sombra-reservada-80x24-${local}: orçamento que tiraria o RECENTE inteiro mantém 1 linha "decidiu:" e os blocos 1–3`, () => {
    const s = noVoo([DEC(50, 'seguir com a T3')]);
    const b123 = blocos123(s, local);
    const sem = cabe(proj(P(...IDS), [...EXECUCAO, e(60, 'ci.resultado', { verde: false, alvo: 'main' })], { agentes: [vivo('T4 implementador')] }), { local, orcamento: b123.length + 1 });
    assert.ok(!eRec(sem) && !sem.some(ehDecidiu), 'sem decisão, o orçamento b123+1 corta o RECENTE (premissa)');
    const l = cabe(s, { local, orcamento: b123.length + 1 });
    assert.ok(l.length <= b123.length + 1, 'nunca passa do orçamento');
    assert.equal(l.filter(ehDecidiu).length, 1, `1 linha da decisão: ${l.join('|')}`);
    for (const x of b123) assert.ok(tem(l, x), `bloco 1–3 presente: "${x}"`);
    assert.ok(l.every((x) => colunas(x) <= 80));
  });
}

test('decisao-sombra-reservada: a mais recente vence e a origem fica quando o texto é cortado', () => {
  const s = noVoo([DEC(50, 'primeira resposta'), DEC(52, 'segunda resposta que é bem longa para estourar a largura de quarenta colunas')]);
  const orc = blocos123(s, 'lateral').length + 1;
  const l = cabe(s, { local: 'lateral', orcamento: orc, largura: 80 });
  const d = l.filter((x) => /decidiu:/.test(x));
  assert.equal(d.length, 1);
  assert.match(d[0], /segunda resposta/);
  assert.match(d[0], /…/);
  assert.match(d[0], /\(anotado pelo orquestrador\)$/);
  assert.ok(colunas(d[0]) <= 80);
  const estreita = cabe(s, { local: 'lateral', orcamento: orc, largura: 44 }).filter((x) => /decidiu:/.test(x));
  assert.equal(estreita.length, 1, 'em 44 colunas o texto vence a origem, e a linha ainda aparece');
  assert.ok(colunas(estreita[0]) <= 44);
});

test('sem-decisao-sem-reserva: sem decisao.sombra o corte é o de hoje (nenhuma linha "decidiu:", RECENTE some)', () => {
  const s = noVoo([e(50, 'loop.pausa', { estado: 'pausado' })]);
  const orc = blocos123(s, 'lateral').length + 1;
  const l = cabe(s, { local: 'lateral', orcamento: orc });
  assert.ok(!eRec(l), 'RECENTE inteiro cortado como hoje');
  assert.equal(l.length, orc, 'o orçamento sobra para o ATENÇÃO, não para uma reserva');
  assert.ok(l.some((x) => /^◆ ATENÇÃO/.test(x)));
  assert.ok(!l.some((x) => /decidiu:/.test(x)));
});

test('reserva-cede-sem-espaco: orçamento menor que blocos 1–3 + 1 ⇒ blocos 1–3 vencem e a reserva sai', () => {
  const s = noVoo([DEC(50, 'seguir com a T3')]);
  const b123 = blocos123(s, 'lateral');
  const l = cabe(s, { local: 'lateral', orcamento: b123.length });
  assert.deepEqual(l.map(norm), b123.map(norm));
  assert.ok(!l.some((x) => /decidiu:/.test(x)));
});

test('reserva-vence-atencao: com ATENÇÃO e decisão, no orçamento b123+1 a linha "decidiu:" fica e o ATENÇÃO sai antes dela', () => {
  const s = noVoo([DEC(50, 'seguir com a T3')]);
  const b123 = blocos123(s, 'lateral');
  assert.ok(cabe(s, { local: 'lateral' }).some((x) => /^◆ ATENÇÃO/.test(x)), 'premissa: há ATENÇÃO');
  const l = cabe(s, { local: 'lateral', orcamento: b123.length + 1 });
  assert.equal(l.filter(ehDecidiu).length, 1);
  assert.ok(!l.some((x) => /^◆ ATENÇÃO/.test(x)), 'ATENÇÃO saiu antes da reserva');
  const maior = cabe(s, { local: 'lateral', orcamento: 200 });
  assert.ok(maior.some((x) => /^◆ ATENÇÃO/.test(x)) && maior.some(ehDecidiu), 'sem aperto, ATENÇÃO e RECENTE aparecem normais');
});

test('reserva-quando-recente-cortado-so-em-parte: se alguma linha do RECENTE sobrevive não há reserva extra (sem duplicar a decisão)', () => {
  const s = noVoo([DEC(50, 'seguir com a T3')]);
  const l = cabe(s, { local: 'lateral', orcamento: 200 });
  assert.equal(l.filter(ehDecidiu).length, 1);
});

// ───────────────────────────── T42 (emenda 37): AGORA compacta em 1 linha-resumo quando a reserva da Sombra não cabe

/** ESTADO DO ROTEIRO do A1 (pontos.json, msgs 3–52): DEPENDE com 2 itens (2 linhas). Nunca um estado inventado: os motivos vêm do arquivo. */
const PONTOS = JSON.parse(readFileSync(new URL('./e2e/conversa-2026-11-11/pontos.json', import.meta.url), 'utf8')) as { pontos: { msg: number; esperado: { depende: string[] } }[] };
const DEPENDE_ROTEIRO = PONTOS.pontos.find((x) => x.msg === 3)!.esperado.depende;
const doRoteiro = (s: EstadoPainel): EstadoPainel => ({ ...s, depende: DEPENDE_ROTEIRO.map((motivo) => ({ motivo, acoes: [], nivel: 'dono' })) }) as EstadoPainel;
const VIVOS = ['T4 implementador', 'T5 revisor', 'T6 implementador'];
const roteiro = (n: number, itens: Item[] = [DEC(50, 'seguir com a T3')], extra: Partial<Entrada> = {}): EstadoPainel =>
  doRoteiro(proj(P(...IDS), [...EXECUCAO, ini(44, 'T6'), ...itens], { agentes: VIVOS.slice(0, n).map((d) => vivo(d)), ...extra }));
/** 80x24 acima do input: 7 linhas + 1 da linha da Sombra (g.8, GM-15 T33), que é do bloco 3 e fecha a árvore (antes de a Sombra ter linha fixa eram 7). */
const ORC_80X24 = orcamentoDe(24, 12);
const ORC_ACIMA = ORC_80X24 + 1;
const ehSombraLinha = (x: string): boolean => /^└─ ○ /.test(x);
/** Linhas do AGORA no desenho do E4: contexto do líder, árvore dos agentes e linha-resumo (prioridade 3). */
const linhasAgora = (l: string[]): string[] => l.filter((x) => prioDe(x) === 3 && !ehSombraLinha(x));
/** Linhas dos blocos 1–2 (prioridade ≤ 2): topo, cabeçalho, PLANO/FASE. */
const blocos12 = (l: string[]): string[] => l.filter((x) => prioDe(x) <= 2);
const resumoDe = (l: string[]): string[] => l.filter((x) => /^  \d+ agentes:/.test(x));

test('roteiro-premissa: DEPENDE do roteiro tem 2 itens e orcamentoDe(24, 12) = 7', () => {
  assert.equal(DEPENDE_ROTEIRO.length, 2);
  assert.equal(ORC_80X24, 7);
  assert.equal(ORC_ACIMA, 8, 'a Sombra fixa pede +1 linha');
});

for (const n of [2, 3]) {
  test(`reserva-com-agora-compacto-acima-80x24-roteiro: ${n} vivos ⇒ "decidiu:" presente e AGORA em 2 linhas (orquestrador + "${n} agentes:")`, () => {
    const s = roteiro(n);
    const cheio = cabe(s, { local: 'acima', orcamento: 200 });
    assert.ok(cheio.length > ORC_ACIMA && resumoDe(cheio).length === 0, 'premissa: sem aperto cada agente tem a sua linha');
    const l = cabe(s, { local: 'acima', orcamento: ORC_ACIMA });
    assert.ok(l.length <= ORC_ACIMA, l.join('|'));
    assert.equal(l.filter(ehDecidiu).length, 1, `a decisão da Sombra fica: ${l.join('|')}`);
    const agora = linhasAgora(l);
    assert.equal(agora.length, 2, agora.join('|'));
    assert.match(agora[0], /^GANDALF ctx █+░+ 40% · pouso em 50%   tok \?$/, 'sem a linha do nome, o contexto leva o nome (troca do E4); a 80 colunas o "?" fica sem o motivo (g.9)');
    assert.match(agora[1], new RegExp(`^  ${n} agentes: .*T4`));
    for (const x of DEPENDE_ROTEIRO) assert.ok(l.some((y) => y.includes(x)), `DEPENDE presente: ${x}`);
    assert.ok(l.some((x) => /^PLANO|^FASE/.test(x)) && l[0].startsWith('GABARITO'));
    assert.ok(l.every((x) => colunas(x) <= 80));
  });
}

test('linha-resumo: rótulo (nome temático) e task de cada agente; N = vivos; o segundo plano (seção própria, g.11) não entra na linha nem conta em N', () => {
  const s = roteiro(3, [DEC(50, 'seguir com a T3')], { segundoPlano: [{ id: 'bg1', dono: 'orquestrador', texto: 'npm test', desde: AGORA - 30_000 }] });
  assert.equal(s.agora?.segundoPlano.length, 1, 'premissa: 1 linha de segundo plano');
  assert.equal(s.agora?.segundoPlano[0].acao, 'Teste', 'e o painel o rotulou pelo comando (npm test ⇒ Teste)');
  const [r] = resumoDe(cabe(s, { local: 'acima', orcamento: ORC_ACIMA }));
  assert.ok(r !== undefined, 'compactou');
  assert.match(r, /^  3 agentes: /, 'N conta só agentes');
  const nomes = (s.agora?.agentes ?? []).map((a) => `${a.quem.nome} ${a.task}`);
  assert.equal(nomes.length, 3);
  for (const x of nomes) assert.ok(r.includes(x), `"${x}" na linha-resumo: ${r}`);
  assert.doesNotMatch(r, /Teste|npm test/, 'o segundo plano não é item da linha-resumo: a EQUIPE só tem agentes (D-G8)');
  assert.ok(!/implementando|revisando|\d+ ?s\b|lendo/.test(r), 'ação e tempo saem');
});

test('linha-resumo-truncada: "…" no fim, cabe em w, N segue = todos os vivos, itens visíveis inteiros', () => {
  const s = roteiro(3);
  const todos = (s.agora?.agentes ?? []).map((a) => `${a.quem.nome} ${a.task}`);
  const completo = resumoDe(cabe(s, { local: 'acima', orcamento: ORC_ACIMA }))[0];
  assert.ok(!completo.endsWith('…'), 'em 80 colunas cabem os 3');
  const w = colunas(`  3 agentes: ${todos[0]} · ${todos[1]}`) + 2; // cabe 2 itens e o " …", não o 3º
  // a largura estreita quebra o DEPENDE em mais linhas: o menor orçamento em que a decisão ainda cabe compactando
  const orc = Array.from({ length: 30 }, (_, i) => i + 5).find((o) => resumoDe(cabe(s, { local: 'acima', orcamento: o, largura: w })).length === 1);
  assert.ok(orc !== undefined, 'em algum orçamento o AGORA compacta');
  const l = cabe(s, { local: 'acima', orcamento: orc, largura: w });
  const [r] = resumoDe(l);
  assert.ok(r !== undefined && colunas(r) <= w, `${r}`);
  assert.ok(r.endsWith(' …'), r);
  assert.match(r, /^  3 agentes: /, 'N = vivos, mesmo com 1 escondido pelo "…"');
  assert.ok(r.includes(todos[0]) && r.includes(todos[1]) && !r.includes(todos[2]), r);
  assert.equal(l.filter((x) => /decidiu:/.test(x)).length, 1);
});

test('sem-compactar-quando-cabe: com a reserva cabendo (180×50 sem corte, lateral com folga, orçamento b123+1) cada agente tem a sua linha', () => {
  const s = roteiro(3);
  for (const o of [{ local: 'lateral' as const, largura: 180 }, { local: 'lateral' as const, largura: 80, orcamento: 14 }, { local: 'acima' as const, largura: 80, orcamento: 14 }]) {
    const l = cabe(s, o);
    assert.equal(resumoDe(l).length, 0, `${JSON.stringify(o)}: ${l.join('|')}`);
    assert.equal(l.filter((x) => /^[├└]─ ● \S+ +T\d /.test(x)).length, 3, '1 linha por agente');
  }
  // reserva cabendo SEM compactar: RECENTE cortado inteiro, blocos 1–3 completos (orquestrador + 3 agentes) + a reserva
  const pleno = cabe(s, { local: 'acima', orcamento: 200 });
  const b123 = pleno.filter((x) => prioDe(x) <= 3).length;
  const l = cabe(s, { local: 'acima', orcamento: b123 + 1 });
  assert.equal(resumoDe(l).length, 0, l.join('|'));
  assert.equal(l.filter(ehDecidiu).length, 1);
  assert.equal(l.filter((x) => /^[├└]─ ● \S+ +T\d /.test(x)).length, 3);
});

test('reserva-cabe-sem-compactar-com-atencao: ATENÇÃO ocupa a linha do RECENTE, a reserva a toma e o AGORA fica com 1 linha por agente (D-P8 + emenda 32)', () => {
  const s = roteiro(3, [DEC(50, 'seguir com a T3'), e(60, 'ci.resultado', { verde: false, alvo: 'main' })]);
  const pleno = cabe(s, { local: 'acima', orcamento: 200 });
  const b123 = pleno.filter((x) => prioDe(x) <= 3).length;
  assert.ok(pleno.findIndex((x) => /^◆ ATENÇÃO/.test(x)) >= 0 && pleno.findIndex((x) => /^◆ ATENÇÃO/.test(x)) < pleno.findIndex(ehRecente), 'premissa: o ATENÇÃO vem antes do RECENTE');
  const l = cabe(s, { local: 'acima', orcamento: b123 + 1 });
  assert.equal(l.filter(ehDecidiu).length, 1, l.join('|'));
  assert.equal(resumoDe(l).length, 0, l.join('|'));
  assert.equal(l.filter((x) => /^[├└]─ ● \S+ +T\d /.test(x)).length, 3, '1 linha por agente');
});

test('decisao-com-folga-nao-duplica: reserva entra uma vez só mesmo com linha sobrando depois de compactar', () => {
  const s = roteiro(3);
  const l = cabe(s, { local: 'acima', orcamento: ORC_ACIMA + 1 });
  assert.equal(l.filter(ehDecidiu).length, 1, l.join('|'));
});

test('sem-decisao-nunca-compacta: sem decisao.sombra o AGORA não vira linha-resumo, mesmo apertado', () => {
  for (const n of [2, 3]) {
    const s = roteiro(n, [e(50, 'loop.pausa', { estado: 'pausado' })]);
    for (const orc of [ORC_ACIMA, 6, 5, 4]) {
      const l = cabe(s, { local: 'acima', orcamento: orc });
      assert.equal(resumoDe(l).length, 0, `n=${n} orc=${orc}: ${l.join('|')}`);
      assert.ok(!l.some((x) => /decidiu:/.test(x)));
    }
  }
});

test('reserva-cede-mesmo-compactado: blocos 1–2 + 2 linhas de AGORA + reserva > orçamento ⇒ a reserva cede e o AGORA fica como hoje', () => {
  const s = roteiro(3);
  const b12 = blocos12(cabe(s, { local: 'acima', orcamento: 200 })).length;
  assert.equal(b12, 4, 'blocos 1–2 do roteiro: GABARITO + 2 itens do DEPENDE + PLANO (o rótulo `◆ DEPENDE DE VOCÊ` do E4 é desenho, sai antes)');
  const limiar = b12 + 2 + 1 + 1; // = 8: cabe compactado (blocos 1–2, contexto, linha-resumo, a Sombra fixa e a reserva)
  const cabeLa = cabe(s, { local: 'acima', orcamento: limiar });
  assert.equal(cabeLa.filter(ehDecidiu).length, 1);
  assert.equal(resumoDe(cabeLa).length, 1);
  const cede = cabe(s, { local: 'acima', orcamento: limiar - 1 });
  assert.ok(!cede.some((x) => /decidiu:/.test(x)), cede.join('|'));
  assert.equal(resumoDe(cede).length, 0, 'compactar não ajudou: o AGORA fica com 1 linha por agente');
  assert.equal(cede.length, limiar - 1);
  assert.ok(cede.some((x) => /ctx /.test(x) && prioDe(x) === 3) && cede.some((x) => /^PLANO/.test(x)));
});

for (const n of [2, 3]) {
  test(`decisao-nao-ultima-acima-80x24-roteiro: decisão seguida de loop.pausa, ${n} vivos ⇒ "decidiu:" presente (compactar só vale com a decisão à vista)`, () => {
    const s = roteiro(n, [DEC(50, 'seguir com a T3'), e(55, 'loop.pausa', { estado: 'pausado' })]);
    const l = cabe(s, { local: 'acima', orcamento: ORC_ACIMA });
    assert.ok(l.length <= ORC_ACIMA, l.join('|'));
    assert.equal(l.filter(ehDecidiu).length, 1, `a decisão da Sombra fica: ${l.join('|')}`);
  });
}

test('reserva-compacta-uma-vez: 1 vivo sem segundo plano não ganha linha-resumo (não economiza linha)', () => {
  const s = roteiro(1);
  const l = cabe(s, { local: 'acima', orcamento: 5 });
  assert.equal(resumoDe(l).length, 0, l.join('|'));
});

test('linha-resumo-executivo-igual-esquadrao-menos-nomes: o executivo usa o papel, o esquadrão o nome temático (FIEL-12)', () => {
  const s = roteiro(3);
  const esq = resumoDe(cabe(s, { local: 'acima', orcamento: ORC_ACIMA, preset: 'esquadrao' }))[0];
  const exe = resumoDe(cabe(s, { local: 'acima', orcamento: ORC_ACIMA, preset: 'executivo' }))[0];
  assert.ok(esq !== undefined && exe !== undefined);
  let trocado = esq;
  for (const a of s.agora?.agentes ?? []) trocado = trocado.split(a.quem.nome as string).join(PAPEL_EXECUTIVO[a.quem.papel]);
  assert.equal(trocado, exe);
  assert.notEqual(esq, exe);
  assert.match(exe, /^  3 agentes: Implementador T4 · Revisor T5 · Implementador T6$/);
});

// ───────────────────────────── T42 (r4, MAJOR da r1): a decisão da Sombra fica em toda célula, também com o RECENTE cortado em parte

test('reserva-varredura-decisao-visivel-em-toda-celula: decisão + 0/1/2 eventos × 1–3 vivos × orçamento 7–12 × lateral/acima × com/sem ATENÇÃO, largura 80', () => {
  const seguintes: [string, Item[]][] = [
    ['0 eventos', []],
    ['pausa', [e(55, 'loop.pausa', { estado: 'pausado' })]],
    ['pausa+retoma', [e(55, 'loop.pausa', { estado: 'pausado' }), e(56, 'loop.pausa', { estado: 'retomado' })]],
  ];
  let casos = 0;
  let comPiso = 0;
  for (const [nome, depois] of seguintes) for (const n of [1, 2, 3]) for (const local of ['lateral', 'acima'] as const) for (const atencao of [false, true]) {
    const base = roteiro(n, [DEC(50, 'seguir com a T3'), ...depois]);
    const s = atencao ? ({ ...base, atencao: ['task em voo sem agente'] } as EstadoPainel) : base;
    const cheio = cabe(s, { local, orcamento: 200 });
    const b12 = blocos12(cheio).length;
    assert.ok(b12 > 0, `premissa: AGORA no render cheio (${nome}/${n}/${local})`);
    for (let orc = 7; orc <= 12; orc++) {
      casos++;
      const l = cabe(s, { local, orcamento: orc });
      const rotulo = `${nome} n=${n} ${local} atencao=${atencao} orc=${orc}`;
      assert.ok(l.length <= orc, `${rotulo}: passou do orçamento: ${l.join('|')}`);
      assert.ok(l.filter(ehDecidiu).length <= 1, `${rotulo}: decisão duplicada: ${l.join('|')}`);
      assert.deepEqual(blocos12(l).map(norm), blocos12(cheio).map(norm), `${rotulo}: blocos 1–2 intactos`);
      // a reserva só existe com corte por ORÇAMENTO no RECENTE (ciclo 3, emenda 32); sem corte, a decisão além do teto do local não aparece
      const corte = JSON.stringify(l.filter(ehRecente)) !== JSON.stringify(cheio.filter(ehRecente));
      if (orc >= b12 + 2 + 1 + 1 /* + a Sombra fixa (g.8) */ && corte) {
        comPiso++;
        assert.equal(l.filter(ehDecidiu).length, 1, `${rotulo}: a decisão da Sombra some: ${l.join('|')}`);
        assert.ok(l.some((x) => /ctx /.test(x) && prioDe(x) === 3), `${rotulo}: sem AGORA (bloco 3): ${l.join('|')}`);
        // a linha que cede à reserva é a ÚLTIMA do RECENTE: sobrando alguma pausa, é a mais nova (12:56 em pausa+retoma)
        const pausas = l.filter((x) => /\d\d:\d\d ○ pausa/.test(x));
        if (nome === 'pausa+retoma' && pausas.length > 0) assert.match(pausas[0], /12:56/, `${rotulo}: a pausa que sobra é a mais nova: ${l.join('|')}`);
      }
    }
  }
  assert.ok(casos >= 3 * 3 * 2 * 2 * 6 && comPiso > 20, `a varredura viu ${casos} casos (${comPiso} acima do piso)`);
});

test('reserva-parcial-toma-a-ultima-linha-do-recente: decisão + pausa, lateral, 2 vivos, orçamento 9 — 1 linha de RECENTE sobra e é a decisão, sem aumentar o total', () => {
  const s = roteiro(2, [DEC(50, 'seguir com a T3'), e(55, 'loop.pausa', { estado: 'pausado' })]);
  const l7 = cabe(s, { local: 'lateral', orcamento: 8 }); // 7 do GM-14 + 1 da Sombra fixa (g.8)
  for (const orc of [9, 10]) {
    const l = cabe(s, { local: 'lateral', orcamento: orc });
    assert.equal(l.filter(ehDecidiu).length, 1, l.join('|'));
    assert.ok(l.length <= orc);
  }
  assert.equal(l7.filter(ehDecidiu).length, 1, l7.join('|'));
});

// ───────────────────────────── T42 (ciclo 3, emenda 32): a reserva só existe com corte por ORÇAMENTO no RECENTE e toma o lugar da última linha, nunca soma

const ehRec = ehRecente;
const eventosApos = (k: number): Item[] => Array.from({ length: k }, (_, i) => e(55 + i, 'loop.pausa', { estado: i % 2 === 0 ? 'pausado' : 'retomado' }));

test('reserva-varredura-teto-e-corte: decisão + 0–6 eventos × 1–3 vivos × orçamento 7–40 × lateral/acima × com/sem ATENÇÃO × largura 80/180', () => {
  let casos = 0;
  let comCorte = 0;
  let semCorte = 0;
  for (const k of [0, 1, 2, 3, 4, 5, 6]) for (const n of [1, 2, 3]) for (const local of ['lateral', 'acima'] as const) for (const atencao of [false, true]) for (const largura of [80, 180]) {
    const base = roteiro(n, [DEC(50, 'seguir com a T3'), ...eventosApos(k)]);
    const s = atencao ? ({ ...base, atencao: ['task em voo sem agente'] } as EstadoPainel) : base;
    const cheio = cabe(s, { local, orcamento: 200, largura });
    const b12 = blocos12(cheio).length;
    const teto = local === 'acima' ? 2 : 5;
    assert.ok(b12 > 0 && cheio.filter(ehRec).length <= teto, `premissa: render cheio respeita o teto (k=${k} n=${n} ${local} w=${largura})`);
    for (let orc = 7; orc <= 40; orc++) {
      casos++;
      const l = cabe(s, { local, orcamento: orc, largura });
      const rotulo = `k=${k} n=${n} ${local} atencao=${atencao} w=${largura} orc=${orc}`;
      assert.ok(l.length <= orc, `${rotulo}: passou do orçamento: ${l.join('|')}`);
      assert.ok(l.filter(ehRec).length <= teto, `${rotulo}: RECENTE acima do teto ${teto}: ${l.join('|')}`);
      assert.ok(l.filter(ehDecidiu).length <= 1, `${rotulo}: decisão duplicada: ${l.join('|')}`);
      assert.deepEqual(blocos12(l).map(norm), blocos12(cheio).map(norm), `${rotulo}: blocos 1–2 intactos`);
      const corte = JSON.stringify(l.filter(ehRec)) !== JSON.stringify(cheio.filter(ehRec));
      if (!corte) {
        semCorte++;
        // sem corte por orçamento: o RECENTE normal, com o seu teto — a decisão só aparece se estava entre as linhas do teto
        assert.equal(l.filter(ehDecidiu).length, cheio.filter(ehDecidiu).length, `${rotulo}: reserva sem corte por orçamento: ${l.join('|')}`);
      } else {
        comCorte++;
        if (orc >= b12 + 2 + 1 + 1 /* + a Sombra fixa (g.8) */) assert.equal(l.filter(ehDecidiu).length, 1, `${rotulo}: corte por orçamento e a decisão some: ${l.join('|')}`);
      }
    }
  }
  assert.ok(casos === 7 * 3 * 2 * 2 * 2 * 34 && comCorte > 300 && semCorte > 300, `a varredura viu ${casos} casos (${comCorte} com corte, ${semCorte} sem)`);
});

test('reserva-sem-corte-nao-soma: largura 180, orçamento 40 — decisão seguida de 2 eventos (acima) tem 2 linhas de RECENTE, seguida de 5 (lateral) tem 5', () => {
  const acima = cabe(roteiro(2, [DEC(50, 'seguir com a T3'), ...eventosApos(2)]), { local: 'acima', orcamento: 40, largura: 180 });
  assert.equal(acima.filter(ehRec).length, 2, acima.join('|'));
  const lateral = cabe(roteiro(2, [DEC(50, 'seguir com a T3'), ...eventosApos(5)]), { local: 'lateral', orcamento: 40, largura: 180 });
  assert.equal(lateral.filter(ehRec).length, 5, lateral.join('|'));
  assert.ok(!lateral.some(ehDecidiu), 'decisão antiga além do teto: comportamento normal do RECENTE, sem reserva');
});

test('reserva-reconhece-decisao-por-campos: estado serializado (cópia do item) com a decisão entre as sobras não ganha 2ª linha "decidiu:"', () => {
  const s0 = roteiro(2, [e(40, 'loop.pausa', { estado: 'pausado' }), e(41, 'loop.pausa', { estado: 'retomado' }), e(42, 'loop.pausa', { estado: 'pausado' }), DEC(50, 'seguir com a T3')]);
  const s = JSON.parse(JSON.stringify(s0)) as EstadoPainel;
  let visto = 0;
  for (let orc = 7; orc <= 14; orc++) {
    const l = cabe(s, { local: 'lateral', orcamento: orc });
    assert.ok(l.filter(ehDecidiu).length <= 1, `orc=${orc}: ${l.join('|')}`);
    if (l.filter(ehDecidiu).length === 1 && l.filter(ehRec).length >= 2) visto++;
  }
  assert.ok(visto > 0, 'premissa: há orçamento com corte parcial e a decisão entre as sobras');
});

// ───────────────────────────── GM-15 T29 (D-G1b, D-G1c): a cara do E4 com a regra do painel novo e a validação que o E4 não tinha

/** Estado rico, do projetar real: 3 integradas, T4 implementando (com uso medido), T5 em revisão, T6–T8 na fila, pendência, CI vermelho, decisão da Sombra. */
const IDS8 = ['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8'];
const P8: Plano = { entrega: 'GM-14', tasks: IDS8.map((id, i) => ({ id, titulo: `Tarefa ${id} do painel`, deps: i === 5 ? ['T5'] : [], arquivos: [] })) };
const rico = (extra: Partial<Entrada> = {}): EstadoPainel => {
  const s = proj(P8, [...EXECUCAO, nota(45, 'pendencia', 'renovar o certificado'), DEC(50, 'seguir com a T3'), e(60, 'ci.resultado', { verde: false, alvo: 'main' })], {
    agentes: [{ ...vivo('T4 implementador'), uso: { contexto: 60_000, tok: 90_000, modelo: 'claude-sonnet' } }, vivo('T5 revisor')],
    contexto: { percent: 55, tokens: 120_000, window: 200_000 }, limites: { h5: 30, d7: 70 }, modeloSessao: 'claude-sonnet', titulo: 'GM-14 — Clareza para quem usa',
    fatos: fatos({ plano: { tasks: IDS8 } }), ...extra,
  });
  return { ...s, equipe: { ...s.equipe, lider: { ...s.equipe.lider, tok: 732_000 } } }; // tok do líder vem de custo.medicao; o estado é dado
};
const segs = (l: { texto: string; cor?: string }[]): string => l.map((x) => x.texto).join('');
const desenho = (s: EstadoPainel, o: Partial<OpcoesRender>, velho = false): { texto: string; cor?: string }[][] =>
  (velho ? renderEsquadrao(s, { preset: 'esquadrao', tema: 'mono', narracao: true, largura: 120, ...o } as OpcoesRender)
    : renderPainel(s, { preset: 'esquadrao', tema: 'mono', narracao: true, largura: 120, ...o } as OpcoesRender)) as { texto: string; cor?: string }[][];
/** Classe estrutural de cada linha do desenho do E4 (a mesma para o render novo e o `renderEsquadrao` de referência). */
const classe = (x: string): string => {
  if (SEP.test(x)) return 'sep';
  if (/^GABARITO/.test(x)) return 'cabeçalho';
  if (/^◆ DEPENDE DE VOCÊ/.test(x)) return 'depende';
  if (/^PLANO/.test(x)) return 'plano';
  if (/^ {2}✓ /.test(x)) return 'faixa';
  if (/^ {2}[●◐✗] T/.test(x)) return 'task';
  if (/^ {2}○ /.test(x)) return 'fila';
  if (/^EQUIPE/.test(x)) return 'equipe';
  if (/^\S+ {2}orquestra/.test(x)) return 'líder';
  if (/^│ {2}ctx /.test(x)) return 'ctx';
  if (/^│ {2}(5h|7d) /.test(x)) return 'limites';
  if (/^│ {2}[▶▸] /.test(x)) return 'narração';
  if (/^[├└]─ ○ \S+( {2}aconselha.*)?$/.test(x)) return 'sombra-fixa'; // sem decisão (g.8) só o nome
  if (/^[├└]─ ◐ /.test(x)) return 'revisor-aguarda';
  if (/^[├└]─ [●◌] /.test(x)) return 'agente';
  if (/^◆ ATENÇÃO/.test(x)) return 'atenção';
  if (/^(\d\d:\d\d|\?) \S /.test(x)) return 'histórico';
  if (/^CI ●/.test(x)) return 'rodapé';
  return 'item';
};
const estrutura = (xs: string[]): string[] => xs.map(classe).filter((c, i, cs) => i === 0 || cs[i - 1] !== c);

for (const largura of [120, 80]) {
  test(`layout-e4-snapshot-${largura}: mesmo estado, render novo × renderEsquadrao (2.0.0): mesmas seções na mesma ordem; diferenças só as da regra nova`, () => {
    const s = rico();
    const novo = desenho(s, { largura }).map(segs);
    const velho = desenho(s, { largura }, true).map(segs);
    // diferenças que a regra nova manda (cada uma, uma só): FIEL-6 c sem "revisor aguarda" falso (a Sombra voltou a ter a linha fixa de `renderEsquadrao`, g.8)
    const esperado = estrutura(velho).filter((c) => c !== 'revisor-aguarda');
    // GM-15 T36: a 80 colunas a linha nova de ATENÇÃO ("N decisões da Sombra desde a sua última resposta") quebra em continuação alinhada; o E4 não a tem
    assert.deepEqual(estrutura(novo.filter((x) => !/^ +1 decisão da Sombra desde a sua última resposta$/.test(x))), esperado, `novo:\n${novo.join('\n')}\n\nE4:\n${velho.join('\n')}`);
    assert.ok(novo.every((x) => colunas(x) <= largura), 'nenhuma linha passa da largura');
    // campo a campo: cada dado do E4 está no novo (mutação que tira qualquer um morre)
    const t = novo.join('\n');
    assert.match(novo[0], /^GABARITO · GM-14 Clareza para quem usa +esquadrão · terra média$/, 'cabeçalho com o preset à direita; título uma vez (o E4 dizia "GM-14 GM-14")');
    assert.equal((novo[0].match(/GM-14/g) ?? []).length, 1);
    assert.match(t, /^◆ DEPENDE DE VOCÊ {2}1 item\n {2}renovar o certificado \[feito\]$/m, 'DEPENDE');
    // h.2 (GM-15 T30): em >= 100 col a faixa e a base que cabe ao lado da barra cheia do E4 (em 120 saem a rodada e o "min por task"); abaixo, só a faixa
    const prev = largura >= 100 ? 'previsão \\d\\d:\\d\\d–\\? · caminho 2 tasks · fechamento não medido' : 'previsão \\d\\d:\\d\\d–\\?';
    assert.match(t, new RegExp(`^PLANO {3}▰+▱+ {2}38% {2}3\\/8 tasks +${prev}$`, 'm'), 'PLANO com barra, %, k/N tasks e o status à direita');
    assert.match(t, /^ {2}✓ 3 integradas · 1\.0 rodada média · mediana \d+ min$/m, 'faixa das integradas');
    assert.match(t, /^ {2}● T4 {2}(Tarefa T4 do painel {2})?implementando {2}\S+ +\d+(m|h\d\d)$/m, 'task em voo com estado, nome e tempo');
    assert.match(t, /^ {2}○ T6 {2}(Tarefa T6 do painel {2})?fila · depende de T5$/m, 'fila com a dependência aberta');
    assert.match(t, /^ {2}○ T7–T8 {2}fila$/m, 'resto da fila');
    assert.match(t, /^EQUIPE +agentes 2 vivos$/m);
    assert.match(t, /^GANDALF {2}orquestra · sonnet$/m);
    assert.match(t, /^│ {2}ctx █+░+ 55% · pouso em 50% · hora de pousar {3}tok 732k$/m, 'barra de contexto, pouso, hora de pousar e tokens do líder');
    assert.match(t, /^│ {2}5h █{3}░{7} 30% {3}7d █{7}░{3} 70%$/m, 'barras de 10 dos limites 5h e 7d');
    assert.match(t, /^│ {2}▸ \S/m, 'narração');
    assert.match(t, /^├─ ● \S+ · sonnet +T4 +ctx █{3}░{7} 30% +60k · \d+(m|h\d\d) +implementando( \(registrado\)| \(regis.*…)$/m, 'agente com barra de contexto, tokens, tempo e o que faz (cortado no fim, nunca no número)');
    assert.match(t, largura === 120 ? /^├─ ● \S+ +T5 +ctx \? \(sem medição\) +\d+(m|h\d\d) +revisando \(registrado\)$/m : /^├─ ● \S+ +T5 +ctx \? +\d+(m|h\d\d) +revisando \(regis/m,
      'agente sem medição: "?", nunca barra vazia; o motivo (g.9) só a partir de 100 colunas');
    assert.match(t, /^└─ ○ ELROND {2}aconselha {2}1 decisão · #\d+ seguir com a T3 \(spec:1\)$/m, 'g.8: a Sombra é o último └ da EQUIPE (nome, aconselha, nº de decisões, última #seq resposta (fonte))');
    assert.ok(novo.every((x) => !/^[├└]─ [●○] \S+ +(Teste|Integrando|Comando|Aguardando)/.test(x)), 'g.11: shell de fundo nunca na árvore da EQUIPE');
    // GM-15 T36 (r1 MINOR-5): a linha da Sombra SEMPRE aparece (sem corte por altura neste fixture): inteira a 120 colunas, em continuação alinhada a 80
    assert.match(t, largura === 120 ? /^◆ ATENÇÃO {2}CI vermelho na última execução · 1 decisão da Sombra desde a sua última resposta$/m : /^◆ ATENÇÃO {2}CI vermelho na última execução/m);
    assert.ok(novo.some((x) => /1 decisão da Sombra desde a sua última resposta$/.test(x)), 'a linha "N decisões da Sombra" aparece');
    assert.match(t, /^\d\d:\d\d ● ELROND decidiu: seguir com a T3 \(anotado pelo orquestrador\)$/m, 'histórico com origem');
    assert.match(t, /^CI ● vermelho {3}PROD leu 0 · alterou 0 {3}política continua$/m, 'rodapé');
    if (largura === 120) {
      // barras idênticas às do E4 (mesma largura, mesmos glifos)
      const barras = (xs: string[]): string[] => xs.flatMap((x) => x.match(/[▰▱]{5,}|[█░]{10,}/g) ?? []);
      for (const b of barras(velho.filter((x) => /^(PLANO|│ {2}ctx|│ {2}5h)/.test(x)))) assert.ok(barras(novo).includes(b), `barra do E4 "${b}" no novo`);
    }
  });
}

test('cores-paridade-e4: segmento a segmento (texto → cor) igual ao renderEsquadrao nas linhas equivalentes; mono sem cor', () => {
  const s = rico();
  const novo = desenho(s, {});
  const velho = desenho(s, {}, true);
  const linha = (xs: { texto: string; cor?: string }[][], re: RegExp) => xs.find((l) => re.test(segs(l))) as { texto: string; cor?: string }[];
  const cor = (l: { texto: string; cor?: string }[], re: RegExp): string | undefined => l.find((x) => re.test(x.texto))?.cor;
  // barras: ctx do líder, limites, plano, agente
  for (const [re, glifos] of [[/^│ {2}ctx/, [/^█+$/, /^░+$/]], [/^│ {2}5h/, [/^█+$/, /^░+$/]], [/^PLANO/, [/^▰+$/, /^▱+$/]]] as [RegExp, RegExp[]][]) {
    for (const g of glifos) assert.equal(cor(linha(novo, re), g), cor(linha(velho, re), g), `${re} ${g}`);
  }
  assert.equal(cor(linha(novo, /^│ {2}ctx/), /^│$/), 'inactive');
  assert.equal(cor(linha(novo, /^│ {2}ctx/), /pouso em/), cor(linha(velho, /^│ {2}ctx/), /pouso em/));
  // fila: glifo e estado pela cor do estado; nome pela cor do agente
  for (const re of [/^ {2}● T4/, /^ {2}● T5/]) {
    const a = linha(novo, re);
    const b = linha(velho, re);
    for (const g of [/^●$/, /implementando|em revisão/]) assert.equal(cor(a, g), cor(b, g), `${re} ${g}`);
    const nome = b.find((x) => /^[A-Z]{3,} *$/.test(x.texto));
    assert.ok(nome !== undefined && nome.cor !== undefined, 'premissa: o E4 pinta o nome');
    assert.equal(cor(a, new RegExp(`^${nome.texto.trim()} *$`)), nome.cor, `${re}: cor do agente na fila`);
  }
  // árvore: glifo pela cor do estado da task, nome pela cor do agente, barra
  const agN = linha(novo, /^├─ ● /);
  const agV = linha(velho, /^├─ ● /);
  for (const g of [/^●$/, /^[A-Z]{3,} *$/, /^█+$/, /^├─ $/]) assert.equal(cor(agN, g), cor(agV, g), `agente ${g}`);
  assert.ok(cor(agN, /^[A-Z]{3,} *$/) !== undefined, 'o agente tem cor própria (corDoNome do E4)');
  // faixa, CI, histórico
  assert.equal(cor(linha(novo, /^ {2}✓/), /^✓$/), cor(linha(velho, /^ {2}✓/), /^✓$/));
  assert.equal(cor(linha(novo, /^CI/), /^●$/), 'warning');
  assert.equal(cor(linha(novo, /^CI/), /^●$/), cor(linha(velho, /^CI/), /^●$/));
  assert.equal(cor(linha(novo, /^◆ ATENÇÃO/), /^◆ ATENÇÃO$/), 'warning');
  assert.equal(cor(linha(novo, /^\d\d:\d\d ● ELROND/), /^\d\d:\d\d $/), 'inactive');
  // mono: sem SGR; color: com
  assert.doesNotMatch(paraTexto(renderPainel(s, { preset: 'esquadrao', tema: 'mono', narracao: true, largura: 120 }), 'mono'), /\x1b\[/);
  assert.match(paraTexto(renderPainel(s, { preset: 'esquadrao', tema: 'color', narracao: true, largura: 120 }), 'color'), /\x1b\[/);
});

/** Painel real da 2.0.0 a 89 colunas, colado pelo dono (D-G1c, .claude-tmp/gm15/painel-referencia-dono.txt): a cara a reproduzir, com os erros que NÃO voltam. */
const REFERENCIA_DONO = `GABARITO · GM-14 GM-14 — Clareza para quem usa                       esquadrão · hogwarts
◆ DEPENDE DE VOCÊ  1 item
  loop pausado  /gabarito retomar
─────────────────────────────────────────────────────────────────────────────────────────
PLANO   ▰▱▱▱▱▱▱▱▱▱▱▱▱▱▱▱▱▱▱▱▱  3%  1/31 tasks                                loop pausado
  ✓ T1   integrada · 1.0 rodada média · mediana 55 min
  ◐ T0   Spikes pré-construção                 aprovada           1h19
  ◐ T1b  Contratos do painel fiel              aguarda revisão    36m
  ◐ T2   Orçamento e prioridade de linhas      aprovada           6m
  ◐ T3   Trilha, fase e progresso              aguarda revisão    36m
  ◐ T4   Origem, normalização e regex técnica  aprovada           44m
  ◐ T5   Linha de ferramenta natural           aguarda revisão    36m
  ◐ T6   \`loop.mjs anotar\`                     aprovada           16m
  ◐ T7   Onboarding em linguagem simples       aprovada           35m
  ◐ T8   Herança da 1.x, coleta                reprovada          5m
  ◐ T9   Oferta do modo foco                   aprovada           17m
  ◐ T10  Instalador ignora \`_onboarding/\`      aprovada           11m
  ◐ T12  Perguntas abertas                     aguarda revisão    5m
  ◐ T27  Dono só barra pousar e concluir       aprovada           13m
  ○ T11  \`painel.mjs medir\`                    fila · depende de T3
  ○ 16 tasks  fila
─────────────────────────────────────────────────────────────────────────────────────────
EQUIPE                                                                    agentes 0 vivos
MINERVA  orquestra · opus
│  ctx ███████░░░░░░░░░░░░░░░░░░░░░░ 23% · pouso em 50%   tok 732k
│  7d ███░░░░░░░ 34%
│  ▶ pausado, nada novo é despachado
├─ ◐ revisor aguarda T1b
├─ ◐ revisor aguarda T3
├─ ◐ revisor aguarda T5
├─ ◐ HARRY  revisa aguarda T12
└─ ○ DUMBLEDORE  aconselha  2 decisões · #51 MAJOR-A: entrega identificada pela ponte di…
─────────────────────────────────────────────────────────────────────────────────────────
◆ ATENÇÃO  T8 na 2ª rodada de review · T12 na 2ª rodada de review
─────────────────────────────────────────────────────────────────────────────────────────
18:03 ▶ despachou DRACO em T12
18:03 ▶ despachou SNAPE em T2
18:05 ✓ SNAPE aprovou T2 · 2 min
18:05 ✗ GINNY reprovou T8 · 1 achado
CI ● —   PROD leu 0 · alterou 0   política sob_demanda                       ▼ 60 eventos`;

test('referencia-do-dono-2-0-0 (D-G1c): estado equivalente ao painel real de 89 col tem a mesma estrutura, sem os erros que não podem voltar', () => {
  const ref = REFERENCIA_DONO.split('\n').filter((l) => l !== '');
  // erros da referência (regra nova): agentes falsos "revisor aguarda" saem; o título não repete o ID; nada de "—"; a linha fixa da Sombra voltou (g.8)
  const esperado = estrutura(ref).filter((c) => c !== 'revisor-aguarda');
  const IDSR = ['T0', 'T1', 'T1b', 'T2', 'T3', 'T11', 'T13', 'T14'];
  const s = proj({ entrega: 'GM-14', tasks: IDSR.map((id) => ({ id, titulo: `Tarefa ${id}`, deps: id === 'T11' ? ['T3'] : [], arquivos: [] })) },
    [...ciclo('T1', 0), ini(10, 'T0'), con(11, 'T0'), ini(12, 'T1b'), con(13, 'T1b'), ini(14, 'T2'), con(15, 'T2'), ini(16, 'T3'), con(17, 'T3'), nota(20, 'pendencia', 'retomar o loop'), e(30, 'ci.resultado', { verde: false, alvo: 'main' })],
    { agentes: [], limites: { h5: null, d7: 34 }, titulo: 'GM-14 — Clareza para quem usa', politica: { politica: 'sob_demanda', dias: null }, fatos: fatos({ plano: { tasks: IDSR } }) });
  const l = cru(s, { largura: 89 });
  assert.deepEqual(estrutura(l), esperado, `novo:\n${l.join('\n')}\n\nreferência:\n${ref.join('\n')}`);
  const t = l.join('\n');
  assert.match(l[0], /^GABARITO · GM-14 Clareza para quem usa +esquadrão · terra média$/);
  assert.doesNotMatch(t, /GM-14 GM-14|aguarda T|revisa aguarda|—|rodada de review/, 'erros da 2.0.0 que não voltam');
  assert.match(t, /^│ {2}7d █{3}░{7} 34%$/m, 'g.10 (D-G7): sem five_hour o campo 5h é omitido (nunca "5h ?"), o 7d medido segue');
  assert.doesNotMatch(t, /5h/, 'nenhum "5h ?"');
  assert.match(t, /^ {2}◐ T0 .* entregue/m, 'concluída se diz "entregue" (FIEL-8)');
  assert.ok(l.every((x) => colunas(x) <= 89));
});

const EMOJI_RE = /[\p{Extended_Pictographic}\uFE0F]/u;
test('largura-glifos-validacao-nova: 120/100/80/60/44 sem linha maior que a largura, sem quebra, sem glifo que vire emoji, nos dois presets e em 5 estados', () => {
  const estados: [string, EstadoPainel][] = [
    ['rico', rico()],
    ['parou', proj(P(...IDS), [...noTeto('T1', 0), e(20, 'loop.parar', { motivo: 'teto_rodadas', task: 'T1' })], { agentes: [vivo('T2 implementador')] })],
    ['sem-agentes', rico({ agentes: null })],
    ['vazio', proj(P(...IDS), [])],
    ['segundo-plano', rico({ segundoPlano: [{ id: 'b', dono: 'orquestrador', texto: 'npm test ⚠️ 🚀 com emoji', desde: AGORA - 60_000 }] })],
  ];
  for (const [nome, s] of estados) for (const preset of ['esquadrao', 'executivo'] as const) for (const largura of [120, 100, 80, 60, 44]) {
    const l = cru(s, { preset, largura });
    for (const x of l) {
      assert.ok(colunas(x) <= largura, `${nome} ${preset} ${largura}: passou da largura: "${x}"`);
      assert.ok(!x.includes('\n') && !EMOJI_RE.test(x), `${nome} ${preset} ${largura}: glifo emoji ou quebra: "${x}"`);
      assert.ok(!linhaTecnica(x) || /^│/.test(x) === false, `${nome}: técnica "${x}"`);
    }
    assert.ok(!l.some((x) => /▶/.test(x)), '▶ do E4 é pictográfico: a narração usa ▸');
  }
});

test('hora-de-pousar-nunca-cortada: 80, 60 e 44 colunas, com e sem a linha do nome (orçamento), contexto estimado incluso', () => {
  for (const largura of [80, 72, 60, 50, 44]) for (const orcamento of [undefined, 9, 7]) {
    const s = rico();
    const l = cru(s, { largura, ...(orcamento === undefined ? {} : { orcamento }) });
    const ctx = l.find((x) => /ctx .*55%/.test(x));
    assert.ok(ctx !== undefined && / · hora de pousar/.test(ctx), `${largura}/${orcamento}: ${l.join('|')}`);
    const est = { ...s, agora: { ...s.agora!, orquestrador: { ...s.agora!.orquestrador, estimado: true } } } as EstadoPainel;
    const le = cru(est, { largura });
    assert.ok(le.some((x) => /ctx .*~55%( \(estimado\))? .*· hora de pousar/.test(x) && colunas(x) <= largura), `${largura} estimado: ${le.join('|')}`);
    if (largura >= 60) assert.ok(le.some((x) => /~55% \(estimado\)/.test(x)), `${largura}: o "(estimado)" só cede abaixo de 60`);
  }
});

test('hora-de-pousar-nunca-cortada-estreito-e-nome-longo (review T29 r1): abaixo de 44 e com líder de nome longo, o nome e a barra cedem antes', () => {
  for (const lider of ['GANDALF', 'GANDALFOOOOOOOOOOLONGO']) for (const largura of [80, 60, 44, 43, 36, 30, 24, 20]) for (const orcamento of [undefined, 7]) for (const estimado of [false, true]) {
    const s0 = rico({ pacote: { ...PACOTE, lider } });
    const s = estimado ? ({ ...s0, agora: { ...s0.agora!, orquestrador: { ...s0.agora!.orquestrador, estimado: true } } } as EstadoPainel) : s0;
    const l = cru(s, { largura, ...(orcamento === undefined ? {} : { orcamento }) });
    const ctx = l.filter((x) => /pous/.test(x));
    const rot = `${lider} ${largura}/${orcamento}/${estimado}: ${l.join('|')}`;
    assert.equal(ctx.length, 1, rot);
    // o número cede só quando nem ele cabe ao lado do aviso (20 colunas com "~55%")
    assert.match(ctx[0], largura >= 24 ? /~?55%( \(estimado\))?( · pouso em \d+%)? · hora de pousar( {3}tok \S+)?$/ : /(^|~?55% · )hora de pousar$/, rot);
    assert.ok(colunas(ctx[0]) <= largura, rot);
    // o nome cede encurtando ("…") antes de sair: a 30 colunas ainda se lê o começo do líder
    if (largura >= 30 && !ctx[0].startsWith('│')) assert.match(ctx[0], /^GAN/, rot);
  }
});

test('atencao-agrupada-nada-some (review T29 r1): N avisos que não cabem numa linha vão às linhas seguintes; todos aparecem, inteiros, a 120, 80 e 44', () => {
  const avisos = ['primeiro aviso de atenção da fila', 'segundo aviso de atenção da fila', 'terceiro aviso de atenção da fila', 'quarto aviso de atenção da fila',
    'quinto aviso de atenção da fila', 'sexto aviso de atenção da fila', 'sétimo aviso de atenção da fila'];
  const s = { ...rico(), atencao: avisos } as EstadoPainel;
  for (const largura of [120, 80, 44]) {
    const l = cru(s, { largura });
    const i0 = l.findIndex((x) => /^◆ (ATENÇÃO {2})?primeiro aviso/.test(x));
    assert.ok(i0 >= 0, `${largura}: ${l.join('|')}`);
    const bloco: string[] = [l[i0]];
    for (let i = i0 + 1; i < l.length && /^ {2,}\S/.test(l[i]); i++) bloco.push(l[i]);
    assert.ok(bloco.length >= 2, `${largura}: os 7 avisos não cabem numa linha: ${bloco.join('|')}`);
    const itens = bloco.map((x, k) => (k === 0 ? x.replace(/^◆ (ATENÇÃO {2})?/, '') : x.trim())).flatMap((x) => x.split(' · '));
    assert.deepEqual(itens, avisos, `${largura}: todos, inteiros e na ordem: ${bloco.join('|')}`);
    assert.ok(bloco.every((x) => colunas(x) <= largura), `${largura}: ${bloco.join('|')}`);
    assert.equal(l.filter((x) => /^◆ ATENÇÃO/.test(x)).length, largura >= 60 ? 1 : 0, `${largura}: um rótulo só`);
  }
});

test('ausente-corrompido-zero-distintos: ausente e corrompido viram "?" (nunca 0 nem "—"); 0 medido é 0', () => {
  const base = rico();
  const base_ = (v: unknown, campo: 'h5' | 'd7' | 'tok'): EstadoPainel => ({ ...base, equipe: { ...base.equipe, lider: { ...base.equipe.lider, [campo]: v } } } as EstadoPainel);
  const comLider = (v: unknown, campo: 'h5' | 'd7' | 'tok'): string => cru({ ...base, equipe: { ...base.equipe, lider: { ...base.equipe.lider, [campo]: v } } } as EstadoPainel).join('\n');
  for (const v of [null, undefined, Number.NaN, -1, Number.POSITIVE_INFINITY, '30']) {
    // g.10 (D-G7): 5h ausente ou corrompido é OMITIDO (exceção à D-P13 só para este campo); 7d e tok seguem "?" e, a partir de 100 colunas, dizem por quê (g.9)
    assert.match(comLider(v, 'h5'), /^│ {2}7d █/m, `5h ${String(v)}`);
    assert.doesNotMatch(comLider(v, 'h5'), /5h/, `5h ${String(v)}: nunca "5h ?"`);
    assert.match(comLider(v, 'd7'), / {3}7d \? \(sem medição\)$/m, `7d ${String(v)}`);
    assert.match(comLider(v, 'tok'), /tok \? \(sem medição\)$/m, `tok ${String(v)}`);
    assert.match(cru(base_(v, 'tok'), { largura: 80 }).join('\n'), /tok \?$/m, `tok ${String(v)} a 80 colunas: só o "?"`);
  }
  assert.match(comLider(0, 'h5'), /^│ {2}5h ░{10} 0% /m, '0 medido é barra vazia com 0%');
  assert.match(comLider(0, 'tok'), /tok 0$/m);
  const orq = (v: unknown): string => cru({ ...base, agora: { ...base.agora!, orquestrador: { ...base.agora!.orquestrador, contexto: v } } } as EstadoPainel).join('\n');
  for (const v of [null, Number.NaN, -5, '55']) {
    assert.match(orq(v), /^│ {2}ctx \? \(sem medição\) · pouso em 50% {3}tok 732k$/m, `ctx ${String(v)}`);
    assert.doesNotMatch(orq(v), /hora de pousar/);
  }
  assert.match(orq(0), /^│ {2}ctx ░+ 0% · pouso em 50%/m);
  const agente = (v: unknown): string => cru({ ...base, equipe: { ...base.equipe, agentes: base.equipe.agentes.map((a) => (a.task === 'T4' ? { ...a, ctxPct: v, ctxTok: v } : a)) } } as EstadoPainel).join('\n');
  for (const v of [null, Number.NaN, -1]) assert.match(agente(v), /^├─ ● \S+ · sonnet +T4 +ctx \? /m, `agente ${String(v)}`);
  assert.match(agente(0), /^├─ ● \S+ · sonnet +T4 +ctx ░{10} 0% +0 · /m);
  const rod = (v: unknown): string => cru({ ...base, rodape: { ...base.rodape, prod: { leituras: v, alteracoes: v }, ci: { verde: null, execucoesHoje: 0 } } } as EstadoPainel).join('\n');
  assert.match(rod(Number.NaN), /^CI ● \? \(CI não acompanhada por este painel\) {3}PROD leu \? \(diário sem leitura\) · alterou \? \(diário sem leitura\) {3}política/m, 'g.9: cada "?" do rodapé diz por quê');
  assert.match(rod(0), /^CI ● \? \(CI não acompanhada por este painel\) {3}PROD leu 0 · alterou 0/m);
  const pr = (v: unknown): string => cru({ ...base, pronto: { ...base.pronto!, integradas: v } } as EstadoPainel).join('\n');
  assert.match(pr(Number.NaN), /^PLANO {3}\? {2}\?\/8 tasks/m, 'sem número, "?" no lugar da barra');
  assert.match(pr(0), /^PLANO {3}▱+ {2}0% {2}0\/8 tasks/m);
  for (const x of [rico(), base].flatMap((s) => cru(s))) assert.ok(!x.includes('—') || /^GABARITO/.test(x), `"—" no lugar de "?": ${x}`);
});

test('fiel4-sem-agentes-em-toda-largura: sem --agentes nenhuma linha de ctx, tok, 5h/7d, árvore ou nome sorteado', () => {
  const s = rico({ agentes: null });
  for (const largura of [120, 80, 60, 50, 40]) for (const preset of ['esquadrao', 'executivo'] as const) {
    const t = cru(s, { largura, preset }).join('\n');
    assert.match(t, /^EQUIPE · agentes e contexto/m, `${largura} ${preset}`);
    assert.doesNotMatch(t, /ctx|tok |5h|7d|^[├└]|GANDALF|ARAGORN|LEGOLAS|GIMLI|orquestra\b|▸/m, `${largura} ${preset}:\n${t}`);
  }
});

test('arvore-cede-texto-antes-de-numero: a 60 colunas a linha do agente cede o modelo e o tempo para a ação aparecer; ctx e tokens nunca são cortados', () => {
  const s = rico();
  const linha = (largura: number): string => cru(s, { largura }).find((x) => /^├─ ● .* T4 /.test(x)) as string;
  assert.match(linha(120), /· sonnet .* 30% +60k · \d+(m|h\d\d) {2}implementando \(registrado\)$/);
  const l60 = linha(60);
  assert.ok(colunas(l60) <= 60, l60);
  assert.match(l60, /ctx █{3}░{7} 30% {2}60k {2}implementa/, `nível do E4: sem modelo e sem tempo, a ação à vista: ${l60}`);
  assert.doesNotMatch(l60, /sonnet/);
});

// ───────────────────────────── GM-15 T33 (emenda 11, g.8–g.11; D-G7, D-G8): Sombra na EQUIPE, "?" com motivo, 5h omitido, SEGUNDO PLANO

const SHELLS = [
  { id: 'b1', dono: 'orquestrador', texto: 'integrar T16', desde: AGORA - 300_000, comando: 'node gates/scripts/loop.mjs integrar T16' },
  { id: 'b2', dono: 'orquestrador', texto: 'rodar a suíte', desde: AGORA - 90_000, comando: 'bash plugins/gabarito-mestre/scripts/test/mod-test.sh' },
  { id: 'b3', dono: 'a-T4 implementador', texto: 'esperar o arquivo', desde: AGORA - 45_000, comando: 'until grep -q pronto saida.txt; do sleep 5; done' },
  { id: 'b4', dono: 'orquestrador', texto: 'listar', desde: AGORA - 12_000, comando: 'ls -la' },
] as unknown as NonNullable<EntradaPainel['segundoPlano']>;
const comShells = (extra: Partial<Entrada> = {}): EstadoPainel => proj(P(...IDS), [...EXECUCAO, DEC(50, 'seguir com a T3')], { agentes: [vivo('T4 implementador'), vivo('T5 revisor')], segundoPlano: SHELLS, ...extra });
const arvore = (l: string[]): string[] => l.filter((x) => /^[├└]─? /.test(x));
const secaoSegundoPlano = (l: string[]): string[] => { const i = l.findIndex((x) => /^SEGUNDO PLANO/.test(x)); return i < 0 ? [] : l.slice(i + 1).filter((x, k, xs) => xs.slice(0, k + 1).every((y) => /^ {2}◦ /.test(y))); };

test('shell-nunca-na-equipe: nenhum shell de fundo (integrando, teste, aguardando, comando) vira linha da árvore da EQUIPE (D-G8)', () => {
  const s = comShells();
  assert.equal(s.agora?.agentes?.length, 2, 'agora.agentes só tem os agentes');
  assert.equal(s.agora?.segundoPlano.length, 4, 'o shell vive em agora.segundoPlano');
  for (const largura of [200, 120, 80, 60, 44]) for (const preset of ['esquadrao', 'executivo'] as const) {
    const l = linhas(s, { largura, preset });
    const t = arvore(l);
    assert.equal(t.length, 3, `${largura} ${preset}: 2 agentes + a Sombra: ${t.join('|')}`);
    assert.equal(t.filter((x) => /^[├└]─? ● /.test(x)).length, 2, `${largura} ${preset}: só os 2 agentes: ${t.join('|')}`);
    assert.ok(t.every((x) => !/Integrando|Aguardando|Comando|\bTeste\b/.test(x)), `${largura} ${preset}: shell na árvore: ${t.join('|')}`);
    assert.match(l.find((x) => /^EQUIPE/.test(x)) ?? 'EQUIPE agentes 2 vivos', /2 vivos$|^EQUIPE$/, 'N vivos não conta o shell');
  }
});

test('subagente-nunca-no-segundo-plano: o SEGUNDO PLANO lista só shell; agente vivo (implementador, revisor) nunca é linha da seção, só aparece como QUEM disparou', () => {
  const l = linhas(comShells(), { largura: 200 });
  const sec = secaoSegundoPlano(l);
  assert.equal(sec.length, 4, `4 shells, 1 linha cada: ${sec.join('|')}`);
  assert.ok(sec.every((x) => /^ {2}◦ (Integrando|Teste|Aguardando|Comando)\b/.test(x)), `só tipos de shell: ${sec.join('|')}`);
  assert.equal(sec.filter((x) => /^ {2}◦ (ARAGORN|GIMLI|Implementador|Revisor)/.test(x)).length, 0, 'nenhum agente como linha');
  assert.equal(sec.filter((x) => x.includes('ARAGORN')).length, 1, 'o agente dono do shell b3 aparece só como quem o disparou');
  const so = linhas(proj(P(...IDS), [...EXECUCAO], { agentes: [vivo('T4 implementador'), vivo('T5 revisor')], segundoPlano: [] }), { largura: 200 });
  assert.equal(secaoSegundoPlano(so).length, 0, '2 agentes e 0 shell ⇒ seção nenhuma (agente não é shell)');
});

test('segundo-plano-1-linha-80col: 1 linha por shell com tipo · task · quem disparou · tempo, e nenhuma passa de 80 colunas; ordem DEPENDE · PLANO · EQUIPE · SEGUNDO PLANO · ATENÇÃO · RECENTE · rodapé', () => {
  const l = linhas(comShells({ fatos: fatos() }), { largura: 80 });
  const cab = l.findIndex((x) => /^SEGUNDO PLANO/.test(x));
  assert.ok(cab > 0, l.join('\n'));
  assert.match(l[cab], /^SEGUNDO PLANO +1 integrando · 1 teste · 1 aguardando · 1 comando$/, 'cabeçalho com a contagem por tipo');
  const sec = secaoSegundoPlano(l);
  assert.equal(sec.length, 4);
  assert.match(sec[0], /^ {2}◦ Integrando T16 · GANDALF · 5m$/, 'integrar T16: task provada pelo comando, quem = a sessão principal, tempo');
  assert.match(sec[1], /^ {2}◦ Teste · GANDALF · 1m$/, 'mod-test.sh ⇒ Teste; sem task provada não inventa task');
  assert.match(sec[2], /^ {2}◦ Aguardando T4 · ARAGORN · 0m$/, 'laço until ⇒ Aguardando; a task e o nome são os do agente que o disparou');
  assert.match(sec[3], /^ {2}◦ Comando · GANDALF · 0m$/, 'o resto ⇒ Comando');
  assert.ok(l.every((x) => colunas(x) <= 80), 'nada passa de 80 colunas');
  // ordem das seções (D-G8)
  const marcas = l.map((x, i) => [i, /^depende de você|^nada depende de você|^◆ DEPENDE/.test(x) ? 'DEPENDE' : /^PLANO/.test(x) ? 'PLANO' : /^EQUIPE/.test(x) ? 'EQUIPE' : /^SEGUNDO PLANO/.test(x) ? 'SEGUNDO' : /^◆ ATENÇÃO/.test(x) ? 'ATENÇÃO' : ehRecente(x) ? 'RECENTE' : /^CI ●/.test(x) ? 'RODAPÉ' : ''] as const).filter(([, m]) => m !== '').map(([, m]) => m)
    .filter((m, i, ms) => i === 0 || ms[i - 1] !== m);
  assert.deepEqual(marcas.filter((m) => m !== 'ATENÇÃO'), ['DEPENDE', 'PLANO', 'EQUIPE', 'SEGUNDO', 'RECENTE', 'RODAPÉ']); // GM-15 T36: o fixture tem decisão da Sombra sem resposta do dono ⇒ a linha de ATENÇÃO existe
  // o separador do E4 vai entre a EQUIPE e o SEGUNDO PLANO (seção própria, não continuação da árvore) e entre ele e o que vem depois
  const c = cru(comShells(), { largura: 80 });
  const ic = c.findIndex((x) => /^SEGUNDO PLANO/.test(x));
  assert.ok(SEP.test(c[ic - 1]), `separador antes do SEGUNDO PLANO: ${c.join('|')}`);
  assert.ok(SEP.test(c[ic + 5]), `separador depois das 4 linhas de shell: ${c.join('|')}`);
  // a Sombra segue como último └ da EQUIPE, antes da seção
  assert.ok(l.findIndex((x) => /^└─ ○ /.test(x)) < cab, 'a Sombra fecha a EQUIPE antes do SEGUNDO PLANO');
});

test('segundo-plano-estreito-resumo: abaixo de 60 colunas a seção é 1 linha-resumo "segundo plano: 1 integrando · 1 teste · …"', () => {
  for (const largura of [59, 50, 44]) {
    const l = linhas(comShells(), { largura });
    const r = l.filter((x) => /^segundo plano:/.test(x));
    assert.deepEqual(r, ['segundo plano: 1 integrando · 1 teste · 1 aguardando · 1 comando'].map((x) => (colunas(x) <= largura ? x : r[0])), `${largura}`);
    assert.equal(r.length, 1);
    assert.ok(l.every((x) => !/^ {2}◦ /.test(x)), 'sem 1 linha por shell');
    assert.ok(l.every((x) => colunas(x) <= largura));
  }
});

test('segundo-plano-e-a-1a-a-encolher: com o orçamento apertando, o SEGUNDO PLANO cai antes de tudo (prioridade 7; o resumo da seção, 6,9) e o resto fica', () => {
  const s = comShells();
  const cheio = cabe(s, { local: 'lateral', orcamento: 200, largura: 100 });
  const dosShells = cheio.filter((x) => /^ {2}◦ /.test(x));
  const resto = cheio.filter((x) => !/^ {2}◦ /.test(x) && !/^SEGUNDO PLANO/.test(x));
  assert.equal(dosShells.length, 4);
  // sem o SEGUNDO PLANO o desenho cabe em `resto.length` linhas (mais os separadores sobrando); cortando de 1 em 1 só sai shell até o resumo e depois nada do resto antes dele
  let ultimoComShell = 0;
  for (let orc = cru(s, { largura: 100, local: 'lateral' }).length; orc >= 9; orc--) {
    const l = cabe(s, { local: 'lateral', orcamento: orc, largura: 100 });
    const nShells = l.filter((x) => /^ {2}◦ /.test(x)).length;
    if (nShells > 0) ultimoComShell = orc;
    if (nShells < 4) for (const x of resto) assert.ok(l.map(norm).includes(norm(x)) || prioDe(x) >= 5, `orc ${orc}: "${x}" (prio ${prioDe(x)}) saiu antes do segundo plano`);
  }
  assert.ok(ultimoComShell > 0);
  const apertado = cabe(s, { local: 'lateral', orcamento: resto.length + 1, largura: 100 });
  assert.ok(apertado.every((x) => !/^ {2}◦ /.test(x)), 'sem folga, as linhas de shell são as primeiras a sair');
});

test('segundo-plano-vazio-some: sem shell de fundo não há cabeçalho, linha-resumo nem separador sobrando', () => {
  for (const largura of [200, 100, 80, 60, 44]) {
    const s = proj(P(...IDS), [...EXECUCAO, DEC(50, 'seguir com a T3')], { agentes: [vivo('T4 implementador')], segundoPlano: [] });
    const c = cru(s, { largura });
    assert.ok(c.every((x) => !/SEGUNDO PLANO|segundo plano|^ {2}◦ /.test(x)), `${largura}: ${c.join('|')}`);
    assert.ok(c.every((x, i) => !(SEP.test(x) && SEP.test(c[i + 1] ?? ''))), 'nunca 2 separadores colados');
    const sem = proj(P(...IDS), [...EXECUCAO], { agentes: [vivo('T4 implementador')] });
    assert.ok(cru(sem, { largura }).every((x) => !/SEGUNDO PLANO|segundo plano/.test(x)), 'campo ausente também some');
  }
});

test('sombra-ultimo-na-equipe (g.8): a Sombra é o último └ da árvore, nos 2 presets: nome, aconselha, modelo, decisões, última #seq resposta (fonte); estreito nome + #seq; sem decisão só o nome', () => {
  const s = comShells();
  for (const [preset, nome] of [['esquadrao', 'ELROND'], ['executivo', 'Conselheiro']] as const) {
    const t = arvore(linhas(s, { largura: 200, preset }));
    assert.equal(t.length, 3, `2 agentes + a Sombra: ${t.join('|')}`);
    assert.match(t[2], new RegExp(`^└─ ○ ${nome} {2}aconselha(?: · \\S+)? {2}1 decisão · #\\d+ seguir com a T3 \\(spec:1\\)$`), t[2]);
    assert.ok(t.slice(0, 2).every((x) => /^├─ ● /.test(x)), 'os agentes ficam com ├─; só a Sombra fecha');
  }
  const estreito = arvore(linhas(s, { largura: 50 }));
  assert.match(estreito[estreito.length - 1], /^└ ○ ELROND #\d+$/, 'estreito: nome + #seq');
  const sem = arvore(linhas(proj(P(...IDS), [...EXECUCAO], { agentes: [vivo('T4 implementador')] }), { largura: 200 }));
  assert.equal(sem[sem.length - 1], '└─ ○ ELROND', 'sem decisão só o nome');
  assert.ok(sem.slice(0, -1).every((x) => /^├─ /.test(x)) || sem.length === 2);
  // 2 decisões: o contador pluraliza
  const dois = arvore(linhas(proj(P(...IDS), [...EXECUCAO, DEC(50, 'a'), e(51, 'decisao.sombra', { pergunta_hash: 'b'.repeat(64), task: 'T3', resposta: 'b', arquivo: 'sombra.md', pergunta_enviesada: false, fontes: ['spec:1'] })], { agentes: [vivo('T4 implementador')] }), { largura: 200 }));
  assert.match(dois[dois.length - 1], /2 decisões · #\d+ b \(spec:1\)$/);
});

test('limite-5h-ausente-omite e limite-5h-presente-mostra (D-G7, g.10): sem five_hour só o 7d; com five_hour os dois', () => {
  const sem = linhas(proj(P(...IDS), [], { limites: { h5: null, d7: 70 } }), { largura: 200 });
  assert.ok(sem.includes('│  7d ███████░░░ 70%'), sem.join('\n'));
  assert.ok(sem.every((x) => !/5h/.test(x)), 'nunca "5h ?"');
  const com = linhas(proj(P(...IDS), [], { limites: { h5: 30, d7: 70 } }), { largura: 200 });
  assert.ok(com.includes('│  5h ███░░░░░░░ 30%   7d ███████░░░ 70%'), com.join('\n'));
  for (const largura of [80, 60, 44]) {
    assert.ok(linhas(proj(P(...IDS), [], { limites: { h5: null, d7: 70 } }), { largura }).every((x) => !/5h/.test(x)), `${largura}: omitido também no estreito`);
    assert.ok(linhas(proj(P(...IDS), [], { limites: { h5: 30, d7: 70 } }), { largura }).some((x) => /5h .*30%/.test(x) && /7d/.test(x)), `${largura}: presente aparece`);
  }
});

test('interrogacao-com-motivo (g.9): a partir de 100 colunas todo "?" diz por que falta; abaixo de 100 fica só o "?"', () => {
  const s = proj(P(...IDS), [...EXECUCAO], { agentes: [vivo('T4 implementador')], contexto: { percent: null, tokens: null, window: null }, limites: { h5: null, d7: null } });
  const largo = linhas(s, { largura: 100 }).join('\n');
  assert.match(largo, /ctx \? \(sem medição\)/);
  assert.match(largo, /tok \? \(sem medição\)/);
  assert.match(largo, /7d \? \(sem medição\)/);
  assert.match(largo, /^CI ● \? \(CI não acompanhada por este painel\) {3}PROD leu 0 · alterou 0/m);
  assert.match(largo, /^PLANO .*3\/6 tasks.*$/m);
  const estreito = linhas(s, { largura: 99 }).join('\n');
  assert.doesNotMatch(estreito, /sem medição|CI não acompanhada|n insuficiente|diário sem leitura|sem fonte/, '99 colunas: só o "?"');
  assert.match(estreito, /ctx \?/);
  // ETA sem base (menos de 3 integradas) diz por quê a partir de 100 colunas
  const eta = proj(P(...IDS), [...ciclo('T1', 0)], {});
  assert.match(linhas(eta, { largura: 100 }).find((x) => /^PLANO/.test(x)) as string, /ETA \?: n insuficiente$/);
  assert.doesNotMatch(linhas(eta, { largura: 99 }).find((x) => /^PLANO/.test(x)) as string, /ETA|insuficiente/);
  // CI em execução (rodape.ci.pendente) ⇒ "CI pendente"
  const base = rico();
  const pend = cru({ ...base, rodape: { ...base.rodape, ci: { verde: null, execucoesHoje: 0, pendente: true } } } as EstadoPainel, { largura: 120 }).join('\n');
  assert.match(pend, /^CI ● \? \(CI pendente\)/m);
});

// ---- GM-15 T35 (D-G11 a, D-G12 5, r.8): botões por item no DEPENDE, até 5 + "mais N"; "agora não" e o lote na pergunta ----
test('depende-botoes-por-item (r.8): 3 itens ⇒ 3 linhas com os próprios botões; 7 ⇒ 5 + "mais 2" com o botão de ver todos; expandido ⇒ os 7', async () => {
  const mod = await import('../../mod/painel.mjs' as string);
  const pend = (n: number): Item[] => Array.from({ length: n }, (_, i) => nota(i + 1, 'pendencia', `tarefa número ${i + 1}`));
  const desenhar = (s: EstadoPainel) => {
    const linhasM = mod.linhasDaPane(mod.estadoParaDesenho(s), { preset: 'esquadrao', tema: 'mono' }, 120, {});
    const mapa: Map<number, { rotulo: string; comando: string }[]> = mod.botoesPorLinha(s, null, linhasM);
    const textoDe = (i: number) => linhasM[i].map((x: { texto: string }) => x.texto).join('');
    return [...mapa].map(([i, b]) => `${textoDe(i).trim()} | ${b.map((x) => `${x.rotulo}=${x.comando}`).join(' ')}`);
  };
  const tres = proj(P(...IDS), pend(3));
  assert.deepEqual(desenhar(mod.dependeVisivel(tres, false)), [1, 2, 3].map((n) => `tarefa número ${n} | feito=/gabarito-mestre:responder s1:${n} 1`));
  const sete = proj(P(...IDS), pend(7));
  const vis = desenhar(mod.dependeVisivel(sete, false));
  assert.equal(vis.length, 6);
  assert.deepEqual(vis.slice(0, 5), [1, 2, 3, 4, 5].map((n) => `tarefa número ${n} | feito=/gabarito-mestre:responder s1:${n} 1`));
  assert.equal(vis[5], 'mais 2 itens | ver todos=/gabarito painel depende');
  assert.equal(desenhar(mod.dependeVisivel(sete, true)).length, 7);
  // o texto do item não repete o botão: "[feito]" sai do desenho de todos os itens com botão
  const linhasM = mod.linhasDaPane(mod.estadoParaDesenho(mod.dependeVisivel(sete, false)), { preset: 'esquadrao', tema: 'mono' }, 120, {});
  assert.equal(linhasM.map((l: { texto: string }[]) => l.map((x) => x.texto).join('')).some((t: string) => /\[feito\]/.test(t)), false);
});

test('agora-nao-e-lote-na-pergunta (r.14, r.16): a pergunta aberta ganha "agora não" e, com recomendada, "aprovar recomendadas (N)"', async () => {
  const mod = await import('../../mod/painel.mjs' as string);
  const s = proj(P(...IDS), [nota(1, 'duvida', 'Emenda 13: aprovar?', { opcoes: ['aprovar (recomendado)', 'rejeitar'] }, 's1', 'orquestrador'),
    nota(2, 'duvida', 'Meta?', { opcoes: ['manter', 'trocar (recomendado)'] }, 's1', 'orquestrador')]);
  const b = mod.botoesDoTopo(s, null).map((x: { rotulo: string; comando: string }) => `${x.rotulo}=${x.comando}`);
  assert.deepEqual(b, [
    '1 aprovar (recomendado)=/gabarito-mestre:responder s1:1 1', '2 rejeitar=/gabarito-mestre:responder s1:1 2',
    'agora não=/gabarito-mestre:responder s1:1 agora', 'aprovar recomendadas (2)=/gabarito-mestre:responder lote',
  ]);
});

// ---- GM-31 T11 (REQ-FIL-1): as duas filas no painel; a pergunta do dono com idade e motivo. Mutações: test/mutacoes/gm31-t11.json (T11a a T11c). ----
/** A fila que o CLI passa ao painel (`filaDaRaiz`): o núcleo real sobre o mesmo diário, nunca itens montados à mão. */
const filaDoDiario = (itens: Item[], c: Record<string, unknown> = {}) => filaDe(P(...IDS), D(itens), { liberaTeto: false, julgaEmendas: false, vivos: 0, sessao: null, ...c });
const projComFila = (itens: Item[], extra: Partial<Entrada> = {}, c: Record<string, unknown> = {}): EstadoPainel => proj(P(...IDS), itens, { fila: filaDoDiario(itens, c), ...extra } as Partial<Entrada>);
const duvidaAberta = (t: number, texto: string, categoria: string, opcoes: string[] = ['sim', 'não'], task?: string) => e(t, 'duvida.aberta', { texto, categoria, opcoes, ...(task === undefined ? {} : { task }) });
const LINHA_FILA = /^fila do orquestrador: (\d+) · só você decide: (\d+)$/m;
const linhaFila = (s: EstadoPainel): string | null => texto(s).match(LINHA_FILA)?.[0] ?? null;
const EMENDA = e(5, 'emenda.proposta', { req: 'REQ-DEP-1', diff: 'd', fato: 'f', alternativa: 'a', evidencia: 'e', causa: 'tecnica', arquivos: ['docs/x.md'] }, 'emendas');

test('painel-fila-contagens (REQ-FIL-1): N = itens da Sombra e do orquestrador; M = itens do "depende de você" mais perguntas abertas; a linha só com soma > 0', () => {
  const itens = [
    duvidaAberta(1, 'qual biblioteca de datas?', 'tecnica', ['a', 'b'], 'T3'), // da Sombra
    e(2, 'operacao.falhou', { comando: 'loop.mjs integrar T2', motivo: 'conflito', task: 'T2' }), // do orquestrador
    duvidaAberta(3, 'pagar o plano maior?', 'custo'), // do dono: pergunta aberta
    EMENDA, // do dono: item do depende
  ];
  const s = projComFila(itens);
  assert.deepEqual((s as unknown as { fila: unknown }).fila, { orquestrador: 2, dono: 2 });
  assert.equal(linhaFila(s), 'fila do orquestrador: 2 · só você decide: 2');
  assert.match(texto(s), /decidir a emenda 1/, 'a emenda é item do "depende de você"');
  assert.equal(s.pergunta?.texto, 'pagar o plano maior?');
  // só o orquestrador com trabalho: a linha aparece com M = 0
  const soOrq = projComFila([e(2, 'operacao.falhou', { comando: 'loop.mjs integrar T2', motivo: 'conflito', task: 'T2' })]);
  assert.equal(linhaFila(soOrq), 'fila do orquestrador: 1 · só você decide: 0');
  // só o dono: N = 0 e a linha aparece
  const soDono = projComFila([duvidaAberta(3, 'pagar o plano maior?', 'custo')]);
  assert.equal(linhaFila(soDono), 'fila do orquestrador: 0 · só você decide: 1');
  // nada nas duas: sem linha e sem o campo
  const nada = projComFila([]);
  assert.equal(linhaFila(nada), null);
  assert.equal(Object.hasOwn(nada, 'fila'), false, 'soma 0: o estado não leva o campo');
  // o preset executivo desenha a mesma linha
  assert.match(linhas(s, { preset: 'executivo' }).join('\n'), LINHA_FILA);
  assert.equal(linhas(s, { preset: 'executivo' }).filter((l) => LINHA_FILA.test(l)).length, 1);
});

test('painel-fila-contagens: o item que está no "depende de você" e também é pergunta aberta conta 1 vez em M', () => {
  const itens = [EMENDA, nota(6, 'duvida', 'Emenda 1: aprovar a mudança?', { opcoes: ['aprovar (recomendado)', 'rejeitar'] }, 's1', 'orquestrador')];
  const s = proj(P(...IDS), itens, { fila: filaDoDiario(itens) } as Partial<Entrada>);
  assert.match(s.depende.map((i) => i.motivo).join('|'), /decidir a emenda 1/, 'está no depende');
  assert.equal(s.pergunta?.texto, 'Emenda 1: aprovar a mudança?', 'e é pergunta aberta');
  assert.equal(linhaFila(s), 'fila do orquestrador: 0 · só você decide: 1', 'o mesmo item, 1 vez');
  // pergunta e item de outra emenda são 2 itens
  const outra = [EMENDA, nota(6, 'duvida', 'Emenda 2: aprovar a mudança?', { opcoes: ['aprovar', 'rejeitar'] }, 's1', 'orquestrador')];
  assert.equal(linhaFila(proj(P(...IDS), outra, { fila: filaDoDiario(outra) } as Partial<Entrada>)), 'fila do orquestrador: 0 · só você decide: 2');
  // o PAROU não é "item do dono": com ele e sem mais nada, M conta só o que o topo conta
  const comParar = [...ciclo('T1', 1), ...noTeto('T2', 10), e(30, 'loop.parar', { motivo: 'teto_rodadas', task: 'T2' })];
  const parado = proj(P(...IDS), comParar, { fila: filaDoDiario(comParar) } as Partial<Entrada>);
  assert.equal(filaDoDiario(comParar).length, 1, 'o teto é item do dono da fila');
  assert.notEqual(parado.parar, null);
  assert.equal(linhaFila(parado), null, 'o PAROU já traz o item: não conta em M');
});

test('painel-item-do-dono-com-idade: a pergunta mostra as opções, o "(recomendado)" e a idade (relógio relativo ao evento)', () => {
  const itens = [duvidaAberta(60, 'pagar o plano maior?', 'custo', ['sim (recomendado)', 'não'])];
  const desde = Date.parse(iso(60));
  const em = (ms: number) => projComFila(itens, { agoraMs: desde + ms });
  const h2 = em(2 * 3_600_000 + 59_000);
  assert.equal((h2.pergunta as unknown as { idade: string }).idade, 'há 2 h');
  assert.match(texto(h2), /^ {2}pagar o plano maior\? · 1 sim \(recomendado\) · 2 não \(há 2 h\)$/m);
  assert.equal((em(45 * 60_000).pergunta as unknown as { idade: string }).idade, 'há 45 min');
  assert.equal((em(3 * 86_400_000 + 5 * 3_600_000).pergunta as unknown as { idade: string }).idade, 'há 3 d');
  assert.equal((em(30_000).pergunta as unknown as { idade: string }).idade, 'há menos de 1 min');
  assert.equal((em(-5 * 60_000).pergunta as unknown as { idade: string }).idade, 'há menos de 1 min', 'relógio atrás do evento nunca fica negativo');
  assert.match(texto(em(45 * 60_000)), /2 não \(há 45 min\)$/m);
  // pergunta que não vem da fila não tem `desde`: sem idade, sem parênteses
  const velha = proj(P(...IDS), [nota(1, 'duvida', 'qual caminho seguir?', { opcoes: ['este', 'aquele'] })]);
  assert.equal(Object.hasOwn(velha.pergunta as object, 'idade'), false);
  assert.match(texto(velha), /^ {2}qual caminho seguir\? · 1 este · 2 aquele$/m);
});

test('painel-fora-da-regra-mostra-motivo: o item que a Sombra devolveu mostra por que é do dono; os outros motivos não escrevem nada a mais', () => {
  const H1 = 'a'.repeat(64);
  const H2 = 'b'.repeat(64);
  const consulta = (t: number, h: string) => e(t, 'fila.consultada', { item: 's1:1', pergunta_hash: h });
  const fora = [duvidaAberta(1, 'qual o limite?', 'tecnica', ['10', '20'], 'T3'), consulta(2, H1),
    e(3, 'decisao.sombra', { pergunta_hash: H1, task: 'T3', resposta: 'a spec não diz', arquivo: 'sombra.md', pergunta_enviesada: false, fora_da_regra: true })];
  const s = projComFila(fora, { agoraMs: Date.parse(iso(1)) + 2 * 3_600_000 }); // a idade é a da dúvida (t = 1), não a da decisão
  assert.equal((s.pergunta as unknown as { motivo: string }).motivo, 'fora_da_regra');
  assert.match(texto(s), /^ {2}qual o limite\? · 1 10 · 2 20 \(há 2 h · a Sombra não achou a regra na spec\)$/m);
  assert.equal(linhaFila(s), 'fila do orquestrador: 0 · só você decide: 1');
  const falhou = [duvidaAberta(1, 'qual o limite?', 'tecnica', ['10', '20'], 'T3'), consulta(2, H1), e(3, 'sombra.falhou', { pergunta_hash: H1, motivo: 'sem resposta' }), consulta(4, H2), e(5, 'sombra.falhou', { pergunta_hash: H2, motivo: 'sem resposta' })];
  const f = projComFila(falhou, { agoraMs: Date.parse(iso(1)) + 10 * 60_000 }); // idem: a dúvida, não a última falha
  assert.match(texto(f), /^ {2}qual o limite\? · 1 10 · 2 20 \(há 10 min · a Sombra não respondeu 2 vezes\)$/m);
  // categoria do dono e operação que a Sombra não destravou: idade, sem frase da Sombra
  const custo = projComFila([duvidaAberta(1, 'pagar?', 'custo')], { agoraMs: Date.parse(iso(1)) + 3_600_000 });
  assert.match(texto(custo), /^ {2}pagar\? · 1 sim · 2 não \(há 1 h\)$/m);
  assert.doesNotMatch(texto(custo), /Sombra/);
});

test('painel-sombra-decide-nao-conta-no-dono: o que a Sombra ainda decide conta na fila do orquestrador e nunca em "só você decide"', () => {
  // dúvida técnica com a Sombra, teto com `libera_teto` ligada (a Sombra decide) e emenda com `julga_emendas` ligada
  const itens = [duvidaAberta(1, 'qual biblioteca?', 'tecnica', ['a', 'b'], 'T3'), ...noTeto('T5', 10), EMENDA];
  const configLote = { liberaTeto: true, julgaEmendas: true, autonomiaEntrega: true, base: 'main' }; // a do CLI: a Sombra decide o teto e a emenda
  const s = projComFila(itens, { configLote } as Partial<Entrada>, { liberaTeto: true, julgaEmendas: true });
  const fila = filaDoDiario(itens, { liberaTeto: true, julgaEmendas: true });
  assert.deepEqual(fila.map((i) => i.responsavel).sort(), ['sombra', 'sombra', 'sombra'], 'a fila real: as 3 são da Sombra');
  assert.equal(s.pergunta, null, 'a dúvida técnica não aparece ao dono');
  assert.deepEqual((s as unknown as { fila: unknown }).fila, { orquestrador: 3, dono: 0 });
  assert.equal(linhaFila(s), 'fila do orquestrador: 3 · só você decide: 0');
});

test('painel-sem-fila-igual: sem fila (ausente, vazia, torta) o estado e o desenho são os de antes, linha por linha', () => {
  const itens = [...ciclo('T1', 1), nota(20, 'duvida', 'qual caminho seguir?', { opcoes: ['este', 'aquele'] })];
  const sem = proj(P(...IDS), itens);
  for (const fila of [[], null, 'torta', [null, 7, {}], [{ responsavel: 'ninguem' }]]) {
    const com = proj(P(...IDS), itens, { fila } as unknown as Partial<Entrada>);
    assert.deepEqual(com, sem, `fila ${JSON.stringify(fila)}`);
    assert.deepEqual(cru(com), cru(sem));
    assert.deepEqual(cru(com, { preset: 'executivo' }), cru(sem, { preset: 'executivo' }));
  }
  assert.doesNotMatch(texto(sem), /fila do orquestrador/);
  assert.equal(Object.hasOwn(sem.pergunta as object, 'idade'), false, 'a pergunta sem `desde` não leva idade');
});

// ---- GM-31 T11 r1 (REQ-FIL-1, REQ-DEP-1 da GM-14): a linha das filas só informa; M não mente com PAROU; a dedução olha só a nota antiga. Mutações: T11j a T11p ----
const OPERACAO = e(2, 'operacao.falhou', { comando: 'loop.mjs integrar T2', motivo: 'conflito', task: 'T2' });
const eLinhaFila = (l: string): boolean => /fila do orquestrador:/.test(l);
const semOCampo = (s: EstadoPainel): EstadoPainel => { const c = { ...(s as object) } as Record<string, unknown>; delete c.fila; return c as unknown as EstadoPainel; };
const doMod = (s: EstadoPainel, h: number, maxRows = 7): string[] => linhasDaFaixa(s, {}, { largura: 120, h, maxRows }).map((l: Array<{ texto: string }>) => l.map((x) => x.texto).join(''));
// a operação é da T3: eventos posteriores da mesma task (os da T2 no teto) provariam a da T2 e a tirariam da fila
const OPERACAO_T3 = e(31, 'operacao.falhou', { comando: 'loop.mjs integrar T3', motivo: 'conflito', task: 'T3' });
const COM_PAROU = [...ciclo('T1', 1), ...noTeto('T2', 10), e(30, 'loop.parar', { motivo: 'teto_rodadas', task: 'T2' }), OPERACAO_T3];
/** Os dois casos do review: 2 itens do dono com a fila, e só o PAROU com 1 operação na fila. */
const casosDaLinha = (): Array<[string, EstadoPainel]> => [
  ['2 itens', projComFila([duvidaAberta(3, 'pagar o plano maior?', 'custo'), EMENDA, OPERACAO])],
  ['só PAROU', proj(P(...IDS), COM_PAROU, { fila: filaDoDiario(COM_PAROU) } as Partial<Entrada>)],
];

test('painel-fila-so-informa (REQ-DEP-1): cortada pela altura a linha não soma em (+N), não tira cabeçalho nem PLANO; fora ela, a saída é a de antes (alturas 1 a 4, os dois presets)', () => {
  for (const [nome, s] of casosDaLinha()) {
    assert.ok(cru(s).some(eLinhaFila), `${nome}: sem corte a linha aparece`);
    assert.ok(cru(s, { preset: 'executivo' }).some(eLinhaFila), `${nome}: no executivo também`);
    const sem = semOCampo(s);
    for (const preset of ['esquadrao', 'executivo'] as const) for (const chave of ['altura', 'orcamento'] as const) for (let h = 1; h <= 4; h++) {
      const com = cru(s, { preset, [chave]: h });
      const antes = cru(sem, { preset, [chave]: h });
      assert.deepEqual(com.filter((l) => !eLinhaFila(l)), antes, `${nome} ${preset} ${chave}=${h}`);
      assert.ok(com.length <= h, `${nome} ${preset} ${chave}=${h}: nunca passa do orçamento`);
    }
  }
});

test('painel-fila-so-informa: no mod (linhasDaFaixa, h 10 e 16) a saída fora a linha é a de antes; com altura de sobra a linha chega ao mod', () => {
  for (const [nome, s] of casosDaLinha()) {
    for (const h of [10, 16]) assert.deepEqual(doMod(s, h).filter((l) => !eLinhaFila(l)), doMod(semOCampo(s), h), `${nome} mod h=${h}`);
    assert.ok(doMod(s, 200, 20).some(eLinhaFila), `${nome}: o mod desenha a linha quando cabe`);
  }
});

test('painel-fila-com-parou: com o PAROU na tela e M = 0 a linha diz só a fila do orquestrador; a conta de M não muda e sem o PAROU o 0 não é mentira', () => {
  const comParar = proj(P(...IDS), COM_PAROU, { fila: filaDoDiario(COM_PAROU) } as Partial<Entrada>);
  assert.notEqual(comParar.parar, null);
  assert.deepEqual((comParar as unknown as { fila: unknown }).fila, { orquestrador: 1, dono: 0 }, 'a conta de M é a de antes');
  for (const preset of ['esquadrao', 'executivo'] as const) {
    const t = texto(comParar, { preset });
    assert.match(t, /^fila do orquestrador: 1$/m, preset);
    assert.doesNotMatch(t, /só você decide/, preset);
  }
  // com M > 0 as duas contagens aparecem, ainda com o PAROU
  const maisUm = [...COM_PAROU, duvidaAberta(40, 'pagar o plano maior?', 'custo')];
  const dono = proj(P(...IDS), maisUm, { fila: filaDoDiario(maisUm) } as Partial<Entrada>);
  assert.notEqual(dono.parar, null);
  assert.equal(linhaFila(dono), 'fila do orquestrador: 1 · só você decide: 1');
  // a mesma T2 no teto sem o PAROU: o teto é item do dono e M = 1
  const semParar = [...ciclo('T1', 1), ...noTeto('T2', 10), OPERACAO_T3];
  const livre = proj(P(...IDS), semParar, { fila: filaDoDiario(semParar) } as Partial<Entrada>);
  assert.equal(livre.parar, null);
  assert.equal(linhaFila(livre), 'fila do orquestrador: 1 · só você decide: 1');
});

test('painel-fila-dedup-so-da-nota-antiga: a dúvida da fila que começa com "Emenda 1" e a emenda 1 são 2 itens do dono; a nota antiga com o mesmo texto é 1', () => {
  const custo = [EMENDA, duvidaAberta(6, 'Emenda 1 vai custar mais: pagar?', 'custo')];
  const s = proj(P(...IDS), custo, { fila: filaDoDiario(custo) } as Partial<Entrada>);
  assert.match(s.depende.map((i) => i.motivo).join('|'), /decidir a emenda 1/);
  assert.equal(s.pergunta?.texto, 'Emenda 1 vai custar mais: pagar?');
  assert.equal(linhaFila(s), 'fila do orquestrador: 0 · só você decide: 2');
  // a nota antiga (sem `desde`) com a fila de outro item: continua contada 1 vez
  const velha = [EMENDA, nota(6, 'duvida', 'Emenda 1: aprovar a mudança?', { opcoes: ['aprovar', 'rejeitar'] }, 's1', 'orquestrador'), OPERACAO];
  assert.equal(linhaFila(proj(P(...IDS), velha, { fila: filaDoDiario(velha) } as Partial<Entrada>)), 'fila do orquestrador: 1 · só você decide: 1');
});

test('painel-fila-entrega-encerrada: com a entrega encerrada e item na fila o estado não leva a fila e o desenho não tem a linha', () => {
  const itens = [...ciclo('T1', 1), OPERACAO];
  const aberta = proj(P(...IDS), itens, { fila: filaDoDiario(itens) } as Partial<Entrada>);
  assert.equal(linhaFila(aberta), 'fila do orquestrador: 1 · só você decide: 0', 'controle: aberta, a linha existe');
  const encerrada = proj(P(...IDS), itens, { fila: filaDoDiario(itens), entregue: { id: 'GM-14', versao: null }, proxima: { tipo: 'nenhuma', texto: 'nenhuma próxima anotada', acoes: [] } } as unknown as Partial<Entrada>);
  assert.equal(Object.hasOwn(encerrada, 'fila'), false);
  assert.doesNotMatch(cru(encerrada).join('\n'), /fila do orquestrador/);
});

test('painel-fila-situacao-fora-de-m: a linha `depende de você: ? (não consegui ler ...)` é situação, não item do dono: não entra em M', () => {
  const itens = [OPERACAO];
  const s = proj(P(...IDS), itens, { fila: filaDoDiario(itens), fontesFalhas: ['o GitHub'] } as Partial<Entrada>);
  assert.match(s.depende.map((i) => i.motivo).join('|'), /depende de você: \? \(não consegui ler o GitHub\)/, 'a linha de situação está no depende');
  assert.deepEqual((s as unknown as { fila: unknown }).fila, { orquestrador: 1, dono: 0 });
  assert.equal(linhaFila(s), 'fila do orquestrador: 1 · só você decide: 0');
});

// ---- GM-31 T11 r2 (REQ-FIL-1, REQ-GLB-1 da GM-14:47): a linha das filas cede ao que é dos blocos 1 a 4 e à reserva da decisão da Sombra; só tira lugar do RECENTE e dos detalhes. Mutações: T11t a T11w ----
/** Um cenário: o estado SEM o campo `fila` e o COM; `parar`/`atencao`/decisão dizem o que a saída sem corte tem de trazer (a prova não passa vazia). */
type Cenario = { nome: string; sem: EstadoPainel; com: EstadoPainel; parar: boolean; atencao: boolean; decisao: boolean; vivos: number };
const PAROU_DO_PAINEL = { motivo: 'teto_rodadas', texto: 'teto de rodadas de review em T2', acoes: [], hora: iso(30), chave: 'k', emVoo: [], alteracoes: 0 };
const cenario = (nome: string, o: { n: number; itens: Item[]; parar: boolean; atencao: boolean; dono: boolean; fila: number }): Cenario => {
  let s = roteiro(o.n, o.itens);
  if (!o.dono) s = { ...s, depende: [] } as EstadoPainel;
  if (o.parar) s = { ...s, parar: PAROU_DO_PAINEL } as EstadoPainel;
  if (o.atencao) s = { ...s, atencao: ['task em voo sem agente'] } as EstadoPainel;
  return { nome, sem: s, com: { ...s, fila: { orquestrador: o.fila, dono: 0 } } as EstadoPainel, parar: o.parar, atencao: o.atencao, decisao: o.itens.some((x) => x.tipo === 'decisao.sombra'), vivos: o.n };
};
const MAIS_NOVOS = [e(55, 'loop.pausa', { estado: 'pausado' })];
const CENARIOS: Cenario[] = [
  cenario('tudo junto, 1 na fila', { n: 2, itens: [DEC(50, 'seguir com a T3'), ...MAIS_NOVOS], parar: true, atencao: true, dono: true, fila: 1 }),
  cenario('tudo junto, 2 na fila', { n: 2, itens: [DEC(50, 'seguir com a T3'), ...MAIS_NOVOS], parar: true, atencao: true, dono: true, fila: 2 }),
  cenario('só PAROU', { n: 2, itens: [DEC(50, 'seguir com a T3'), ...MAIS_NOVOS], parar: true, atencao: true, dono: false, fila: 1 }),
  cenario('só itens do dono', { n: 2, itens: [DEC(50, 'seguir com a T3'), ...MAIS_NOVOS], parar: false, atencao: true, dono: true, fila: 1 }),
  cenario('sem decisão da Sombra', { n: 2, itens: [...MAIS_NOVOS], parar: true, atencao: true, dono: true, fila: 1 }),
  cenario('sem ATENÇÃO', { n: 2, itens: [DEC(50, 'seguir com a T3'), ...MAIS_NOVOS], parar: true, atencao: false, dono: true, fila: 1 }),
  cenario('a decisão é a única linha do RECENTE a sobrar', { n: 2, itens: [DEC(50, 'seguir com a T3')], parar: false, atencao: true, dono: true, fila: 1 }),
];
const LARGURAS = [40, 80, 120];
type Via = { nome: string; roda: (s: EstadoPainel, n: number) => string[] };
/** As vias: os 2 presets do render (orçamento direto) e o mod (`linhasDaFaixa`; h e maxRows que dão o orçamento N, conferido por `orcamentoDe`). */
const vias = (largura: number): Via[] => [
  { nome: `esquadrao ${largura}`, roda: (s, n) => cru(s, { preset: 'esquadrao', largura, orcamento: n, local: 'acima' }) },
  { nome: `executivo ${largura}`, roda: (s, n) => cru(s, { preset: 'executivo', largura, orcamento: n, local: 'acima' }) },
];
const viaMod: Via = {
  nome: 'mod 120',
  roda: (s, n) => {
    const h = 2 * (n + 5) + (n % 2); // orcamentoDe(h, 99) = n
    assert.equal(orcamentoDe(h, 99), n, 'premissa: h e maxRows dão o orçamento pedido');
    return doMod(s, h, 99);
  },
};
const maisN = (xs: string[]): string[] => xs.flatMap((x) => x.match(/\(\+\d+\)/g) ?? []);
const temDecisao = (xs: string[]): boolean => xs.some((x) => /decidiu:/.test(x));
const temAtencao = (xs: string[]): boolean => xs.some((x) => /voo sem agente/.test(x));
const nVivos = (xs: string[]): number => xs.filter((x) => /^[├└]─ ● \S+ +T\d /.test(x)).length;
/** As linhas da fila (1, ou 2 quando quebra): as que a saída COM traz e a SEM não, sem corte. */
const daFila = (via: Via, c: Cenario, folga: number): Set<string> => { const sem = via.roda(c.sem, folga); return new Set(via.roda(c.com, folga).filter((x) => !sem.includes(x))); };

for (const c of CENARIOS) for (const largura of LARGURAS) test(`painel-fila-cede-aos-blocos-1-a-4 (REQ-GLB-1) [${c.nome} · ${largura} colunas]: P1 a P4 e P6 em todo orçamento, nos 2 presets`, () => {
  for (const via of vias(largura)) {
    const sempre = via.roda(c.sem, 300);
    const fila = daFila(via, c, 300);
    assert.ok(fila.size >= 1 && fila.size <= 2, `${via.nome}: a linha das filas tem 1 ou 2 linhas`);
    // premissa: sem corte o cenário tem mesmo a decisão, o ATENÇÃO e os 2 vivos (a prova não passa vazia); a 40 colunas a árvore e o texto cortam, então só o que não depende da largura
    if (largura >= 80) {
      assert.equal(temDecisao(sempre), c.decisao, `${via.nome}: premissa da decisão`);
      assert.equal(nVivos(sempre), c.vivos, `${via.nome}: premissa dos 2 vivos`);
      assert.equal(temAtencao(sempre), c.atencao, `${via.nome}: premissa do ATENÇÃO`);
    }
    assert.ok(via.roda(c.com, 300).some(eLinhaFila), `${via.nome}: premissa: sem corte a linha das filas aparece`);
    for (let n = 1; n <= sempre.length + 1; n++) {
      const rotulo = `${c.nome} ${via.nome} N=${n}`;
      const sem = via.roda(c.sem, n);
      const com = via.roda(c.com, n);
      const k = com.filter((x) => fila.has(x)).length;
      assert.ok(com.length <= n, `${rotulo}: P1 passou do orçamento: ${com.join('|')}`);
      if (k === 0) assert.deepEqual(com, sem, `${rotulo}: P2 sem a linha a saída é a de sem fila`);
      else assert.deepEqual(com.filter((x) => !fila.has(x)).map(norm), via.roda(c.sem, n - k).map(norm), `${rotulo}: P3 tirada a linha, a saída é a de sem fila em N-${k}`);
      for (const x of sem.filter((l) => !SEP.test(l) && (prioDe(l) <= 4 || /decidiu:/.test(l)))) assert.ok(tem(com, x) || com.map(norm).includes(norm(x)) || com.some((y) => semRotulo(y) === semRotulo(x)), `${rotulo}: P4 "${x}" saiu por causa da linha das filas: ${com.join('|')}`);
      assert.deepEqual(maisN(com), maisN(sem), `${rotulo}: P6 o (+N) é o mesmo`);
    }
  }
});

for (const c of CENARIOS) test(`painel-fila-cede-aos-blocos-1-a-4 [${c.nome} · mod]: as mesmas propriedades em linhasDaFaixa (orçamento de orcamentoDe)`, () => {
  const sempre = viaMod.roda(c.sem, 40);
  assert.ok(viaMod.roda(c.com, 40).some(eLinhaFila), 'premissa: com altura de sobra o mod desenha a linha');
  assert.equal(temDecisao(sempre), c.decisao, 'premissa da decisão');
  assert.equal(temAtencao(sempre), c.atencao, 'premissa do ATENÇÃO');
  const fila = daFila(viaMod, c, 40);
  assert.ok(fila.size >= 1, 'a linha das filas no mod');
  for (let n = 1; n <= sempre.length + 1; n++) {
    const rotulo = `${c.nome} mod N=${n}`;
    const sem = viaMod.roda(c.sem, n);
    const com = viaMod.roda(c.com, n);
    const k = com.filter((x) => fila.has(x)).length;
    assert.ok(com.length <= n, `${rotulo}: P1`);
    if (k === 0) assert.deepEqual(com, sem, `${rotulo}: P2`);
    else assert.deepEqual(com.filter((x) => !fila.has(x)).map(norm), viaMod.roda(c.sem, n - k).map(norm), `${rotulo}: P3 em N-${k}`);
    for (const x of sem.filter((l) => !SEP.test(l) && (prioDe(l) <= 4 || /decidiu:/.test(l)))) assert.ok(com.map(norm).includes(norm(x)) || com.some((y) => semRotulo(y) === semRotulo(x)), `${rotulo}: P4 "${x}" saiu por causa da linha das filas`);
    assert.deepEqual(maisN(com), maisN(sem), `${rotulo}: P6`);
  }
});

test('painel-fila-presenca (P5): com RECENTE e espaço para os blocos 1 a 4 e a decisão, a linha das filas aparece e quem cede é o RECENTE ou um detalhe', () => {
  let casos = 0;
  for (const c of CENARIOS) for (const largura of [80, 120]) for (const via of vias(largura)) {
    const sempre = via.roda(c.sem, 300);
    const recente = sempre.filter(ehRecente);
    assert.ok(recente.length > 0, `${c.nome} ${via.nome}: premissa: há RECENTE`);
    // o menor orçamento em que a saída sem fila já traz todo o bloco 1 a 4 (e a decisão, quando há): dali em diante sobra lugar só para o que é do RECENTE e dos detalhes
    const alvo = sempre.filter((l) => !SEP.test(l) && (prioDe(l) <= 4 || /decidiu:/.test(l)));
    let n = 1;
    while (n < sempre.length && !alvo.every((x) => tem(via.roda(c.sem, n), x))) n++;
    const com = via.roda(c.com, n + 1);
    assert.ok(com.some(eLinhaFila), `${c.nome} ${via.nome} N=${n + 1}: a linha das filas aparece quando sobra 1 lugar: ${com.join('|')}`);
    const perdeu = via.roda(c.sem, n + 1).filter((x) => !com.map(norm).includes(norm(x)));
    assert.ok(perdeu.length > 0 && perdeu.every((x) => prioDe(x) >= 5), `${c.nome} ${via.nome}: quem cede é o RECENTE ou um detalhe: ${perdeu.join('|')}`);
    casos++;
  }
  assert.equal(casos, CENARIOS.length * 4);
});

test('painel-fila-atencao-fica (MINOR da r2): só com o PAROU e 1 operação na fila (o caso do review), o ATENÇÃO aparece em toda altura em que aparece sem a fila; com a fila no mod também', () => {
  const com = casosDaLinha()[1][1];
  const sem = semOCampo(com);
  const ehAtencao = (x: string): boolean => /^◆ ATENÇÃO {2}parado há \d+ min/.test(x);
  let alturas = 0;
  for (const via of [...vias(120), viaMod]) for (let n = 1; n <= 20; n++) {
    if (!via.roda(sem, n).some(ehAtencao)) continue;
    alturas++;
    assert.ok(via.roda(com, n).some(ehAtencao), `${via.nome} N=${n}: o ATENÇÃO saiu por causa da linha das filas`);
  }
  assert.ok(alturas >= 3 * 10, `premissa: o ATENÇÃO aparece sem a fila em várias alturas (${alturas})`);
  assert.ok(vias(120)[0].roda(sem, 6).some(ehAtencao), 'premissa: o ATENÇÃO do review (altura 6) existe sem a fila');
});

// ---- GM-32 T18 (REQ-GRD-3, REQ-ESP-1): PAUSADO e AGUARDANDO no topo; só a pausa do dono vai a "depende de você". Mutações: test/mutacoes/gm32-t18.json (T18a a T18c) ----
/** A pausa como o CLI a entrega à projeção (`lerPausa` da guarda: autor, motivo, `em`). `em` = 10 min antes de AGORA. */
const PAUSA_EM = iso(170);
const daPausa = (autor: unknown, motivo: unknown = 'esperando o CI', em: unknown = PAUSA_EM): Partial<Entrada> => ({ pausado: true, pausa: { autor, motivo, em } }) as unknown as Partial<Entrada>;
const espera = (t: number, ate: number, motivo = 'recurso', ref = 'banco:piloto4', extra: Record<string, unknown> = {}) => e(t, 'espera.declarada', { motivo, ref, ate: iso(ate), renovacao: 0, ...extra });
const ehPausado = (l: string): boolean => /^‖ PAUSADO/.test(l);
const ehAguardando = (l: string): boolean => /^◷ AGUARDANDO/.test(l);
const ehParou = (l: string): boolean => /PAROU/.test(l);
/** O PAROU de T2 (teto) gravado em t = 30, muito antes da pausa (t = 170) e da espera (t = 160). */
const ANTES = [...ciclo('T1', 1), ...noTeto('T2', 10), e(30, 'loop.parar', { motivo: 'teto_rodadas', task: 'T2' })];
/** Progresso depois do PAROU o encerra; um `loop.parar` novo, em t = 175, é posterior à pausa e à espera. */
const POSTERIOR = [...ANTES, ...ciclo('T3', 100), e(175, 'loop.parar', { motivo: 'teto_rodadas', task: 'T2' })];
const PRESETS_T18 = ['esquadrao', 'executivo'] as const;

test('pausado-nunca-parou (REQ-GRD-3): sob pausa o PAROU anterior a ela não aparece, o painel diz PAUSADO nos 2 presets; o PAROU posterior continua, depois do PAUSADO', () => {
  assert.notEqual(proj(P(...IDS), ANTES).parar, null, 'premissa: sem pausa o PAROU de t = 30 aparece');
  const s = proj(P(...IDS), ANTES, daPausa('dono'));
  assert.equal(s.parar, null, 'o PAROU anterior à pausa some');
  assert.deepEqual((s as unknown as { pausa: unknown }).pausa, { autor: 'dono', motivo: 'esperando o CI', idade: 'há 10 min' });
  assert.equal(s.parado, true);
  assert.equal(s.equipe.lider.narrativa, 'pausado, nada novo é despachado', 'a narrativa não diz "parado"');
  for (const preset of PRESETS_T18) {
    const l = cru(s, { preset });
    assert.equal(l.filter(ehPausado).length, 1, `${preset}: 1 linha PAUSADO`);
    assert.ok(!l.some(ehParou), `${preset}: nenhuma linha PAROU: ${l.join('|')}`);
    assert.ok(!l.some((x) => /parado ·/.test(x)), `${preset}: nada de "parado"`);
  }
  // o PAROU gravado DEPOIS da pausa vale: aparece, abaixo do PAUSADO
  const p = proj(P(...IDS), POSTERIOR, daPausa('dono'));
  assert.notEqual(p.parar, null, 'posterior à pausa: continua');
  for (const preset of PRESETS_T18) {
    const l = cru(p, { preset });
    assert.ok(l.findIndex(ehPausado) >= 0 && l.findIndex(ehParou) > l.findIndex(ehPausado), `${preset}: PAUSADO antes do PAROU: ${l.join('|')}`);
  }
  // sem como saber desde quando a pausa vale (`em` ilegível ou ausente) o PAROU fica: nunca esconde por palpite
  for (const em of ['ontem', null, 42, '', '2099', '9']) {
    const q = proj(P(...IDS), ANTES, daPausa('dono', 'esperando o CI', em));
    assert.notEqual(q.parar, null, `em ${JSON.stringify(em)}: o PAROU não some sem saber a hora da pausa`);
    assert.equal((q as unknown as { pausa: { idade: unknown } }).pausa.idade, null, `em ${JSON.stringify(em)}: sem idade`);
  }
  // o PAROU computado (diário inválido, decisão de entrega) não é "loop.parar anterior": a pausa não o esconde
  const inval = proj(P(...IDS), [e(1, 'task.iniciada', { task: 'T9', papel: 'implementador' })], daPausa('dono'));
  assert.equal(inval.parar?.motivo, 'diario_invalido');
});

test('pausa-do-orquestrador-nao-e-do-dono (REQ-GRD-3): só a pausa do dono, a sem autor e a que não se lê vão a "depende de você"; a do orquestrador é só PAUSADO', () => {
  const ehPausaNoDepende = (s: EstadoPainel): boolean => s.depende.some((i) => i.motivo === 'loop pausado');
  const itens = [...ciclo('T1', 1)];
  const orq = proj(P(...IDS), itens, daPausa('orquestrador', 'aguardando a Sombra'));
  assert.equal(ehPausaNoDepende(orq), false, 'a pausa do orquestrador fora de "depende de você"');
  assert.equal((orq as unknown as { pausa: { autor: string } }).pausa.autor, 'orquestrador');
  assert.ok(orq.depende.every((i) => i.nivel !== 'dono' || i.motivo === 'nada depende de você') || orq.depende.length === 0, JSON.stringify(orq.depende));
  for (const preset of PRESETS_T18) {
    const t = linhas(orq, { preset }).join('\n');
    assert.match(t, /^‖ PAUSADO · orquestrador · aguardando a Sombra · há 10 min$/m, preset);
    assert.doesNotMatch(t, /DEPENDE DE VOCÊ|retomar/, `${preset}: o orquestrador não pede nada ao dono`);
  }
  // do dono: item com o botão `retomar`, e o PAUSADO diz "você"
  const dono = proj(P(...IDS), itens, daPausa('dono', 'pausado pelo dono'));
  const item = dono.depende.find((i) => i.motivo === 'loop pausado');
  assert.deepEqual(item?.acoes, [{ rotulo: 'retomar', comando: '/gabarito retomar' }]);
  assert.equal(item?.nivel, 'dono');
  for (const preset of PRESETS_T18) assert.match(linhas(dono, { preset }).join('\n'), /^‖ PAUSADO · você · pausado pelo dono · há 10 min$/m, preset);
  // sem autor, autor que não é dos dois, pausa que não é objeto, ou nenhuma leitura: do dono
  for (const extra of [daPausa(undefined), daPausa('Orquestrador'), daPausa(7), daPausa(null, null, null), { pausado: true }, { pausado: true, pausa: null }, { pausado: true, pausa: 'torta' }, { pausado: true, pausa: [] }] as Partial<Entrada>[]) {
    const s = proj(P(...IDS), itens, extra);
    assert.equal(ehPausaNoDepende(s), true, `do dono: ${JSON.stringify((extra as { pausa?: unknown }).pausa)}`);
    assert.equal((s as unknown as { pausa: { autor: string } }).pausa.autor, 'dono');
  }
  // a mesma regra na projeção sem `fatos` (o legado, `dependeDeVoce`)
  const legado = (extra: Partial<Entrada>) => dependeDeVoce(P(...IDS), D(itens), entrada({ ...extra, fatos: undefined }));
  assert.equal(legado(daPausa('orquestrador')).some((i) => i.motivo === 'loop pausado'), false);
  assert.equal(legado(daPausa('dono')).some((i) => i.motivo === 'loop pausado'), true);
  assert.equal(legado({ pausado: true }).some((i) => i.motivo === 'loop pausado'), true);
  // `pausa` sem `pausado`: a existência do arquivo é o que pausa; sem ela nada muda
  const so = proj(P(...IDS), itens, { pausado: false, pausa: { autor: 'dono', motivo: 'x', em: PAUSA_EM } } as unknown as Partial<Entrada>);
  assert.equal(Object.hasOwn(so, 'pausa'), false);
  assert.equal(so.parado, false);
});

test('pausa-ilegivel-vira-pausado-do-dono (Falha de REQ-GRD-3): pausa que não se lê é PAUSADO, do dono, sem motivo inventado e sem idade', () => {
  const s = proj(P(...IDS), [...ciclo('T1', 1)], { pausado: true });
  assert.deepEqual((s as unknown as { pausa: unknown }).pausa, { autor: 'dono', motivo: null, idade: null });
  for (const preset of PRESETS_T18) {
    const l = linhas(s, { preset });
    assert.ok(l.includes('‖ PAUSADO · você'), `${preset}: ${l.join('|')}`);
  }
  // motivo que não é texto, vazio, ou com controle e quebra de linha: sem motivo / numa linha só
  for (const motivo of [42, '', '   ', {}, null]) assert.equal((proj(P(...IDS), [], daPausa('dono', motivo)) as unknown as { pausa: { motivo: unknown } }).pausa.motivo, null, JSON.stringify(motivo));
  const longo = proj(P(...IDS), [], daPausa('orquestrador', `linha 1\nlinha 2 ${'x'.repeat(200)}`)) as unknown as { pausa: { motivo: string } };
  assert.ok(!/\n/.test(longo.pausa.motivo) && [...longo.pausa.motivo].length <= 60, longo.pausa.motivo);
});

test('pausa-nao-cala-a-parada-do-nucleo (REQ-GRD-3, REQ-ESP-1, T18 r1): cada parada que o núcleo manda (ci_vermelho, teto_rodadas, nao_conseguiu, bloqueio_guarda) segue no painel sob pausa do orquestrador, pausa do dono, espera e as duas juntas; o loop.parar antigo some', () => {
  /** A trava longa ("parado há N min: <texto da parada>") com o texto da parada de `motivo`, no ATENÇÃO (com o PAROU na tela) ou no DEPENDE (sem ele). */
  const temTrava = (s: EstadoPainel, motivo: MotivoParar): boolean => [...s.atencao, ...s.depende.map((i) => i.motivo)].some((x) => x.startsWith('parado há ') && x.includes(`min: ${TABELA_PARAR[motivo].texto.replace('<task>', 'T2')}`));
  // o teto de rodadas com pendência de aprendizado aberta é `aprender` no núcleo; o que o painel mostra é o item "decidir a T2" do DEPENDE, que a pausa também não toca
  const temTeto = (s: EstadoPainel): boolean => s.depende.some((i) => /^decidir a T2: .*limite de revisões/.test(i.motivo));
  const paradas: [MotivoParar, Item[], Plano][] = [
    ['ci_vermelho', [...ciclo('T1', 1), e(10, 'ci.resultado', { verde: false, alvo: 'main' }), e(11, 'ci.resultado', { verde: false, alvo: 'main' }), e(30, 'loop.parar', { motivo: 'ci_vermelho' })], P(...IDS)],
    ['teto_rodadas', ANTES, P('T1', 'T2')], // com T3 a T6 por fazer o núcleo despacha e não manda parar
    ['nao_conseguiu', [e(2, 'task.fora', { task: 'T1', como: 'cortada', motivo: 'm', origem: 'dono' }), e(30, 'loop.parar', { motivo: 'sem_progresso', stops: 3 })], P('T1')],
    ['bloqueio_guarda', [ini(1, 'T1'), e(2, 'task.bloqueada', { task: 'T1', negacao: 'a guarda barrou o comando' }), e(30, 'loop.parar', { motivo: 'sem_progresso', stops: 3 })], P('T1')],
  ];
  const estados: [string, Partial<Entrada>, Item[]][] = [
    ['pausa do orquestrador', daPausa('orquestrador', 'aguardando a Sombra'), []],
    ['pausa do dono', daPausa('dono'), []],
    ['espera', {}, [espera(100, 200)]],
    ['pausa e espera', daPausa('dono'), [espera(100, 200)]],
  ];
  for (const [motivo, itens, plano] of paradas) {
    const aparece = (x: EstadoPainel): boolean => temTrava(x, motivo) || (motivo === 'teto_rodadas' && temTeto(x));
    assert.notEqual(proj(plano, itens).parar, null, `${motivo}: premissa, sem pausa nem espera o PAROU do loop.parar antigo aparece`);
    for (const [nome, extra, esperas] of estados) {
      const s = proj(plano, [...itens, ...esperas], extra);
      assert.equal(s.parar, null, `${motivo} sob ${nome}: o loop.parar antigo some`);
      assert.ok(aparece(s), `${motivo} sob ${nome}: a parada do núcleo segue no painel: ATENÇÃO ${s.atencao.join('|')} DEPENDE ${s.depende.map((i) => i.motivo).join('|')}`);
      if (extra.pausado !== true) continue;
      for (const preset of PRESETS_T18) assert.match(texto(s, { preset }), /^‖ PAUSADO/m, `${motivo} sob ${nome} (${preset}): o PAUSADO também`);
    }
  }
  // a pausa não esconde a parada que o núcleo não manda mais: sem o CI vermelho (o verde veio depois) o `loop.parar` antigo some e nada fica
  const curado = proj(P(...IDS), [...ciclo('T1', 1), e(10, 'ci.resultado', { verde: false, alvo: 'main' }), e(11, 'ci.resultado', { verde: false, alvo: 'main' }), e(12, 'ci.resultado', { verde: true, alvo: 'main' }), e(30, 'loop.parar', { motivo: 'ci_vermelho' })], daPausa('orquestrador'));
  assert.equal(curado.parar, null);
  assert.ok(!temTrava(curado, 'ci_vermelho'), 'núcleo sem parada: nada de trava');
});

test('pausa-nao-cala-a-parada-do-nucleo-em-nenhuma-idade (REQ-GRD-3, REQ-ESP-1, T18 r2): cada parada do núcleo sob cada estado que esconde, com o loop.parar a 11, 30, 31 e 150 min: aparece sem o rótulo PAROU, dos dois lados do limiar de 30 min', () => {
  const temTrava = (s: EstadoPainel, motivo: MotivoParar, min: number): boolean => [...s.atencao, ...s.depende.map((i) => i.motivo)].includes(`parado há ${min} min: ${TABELA_PARAR[motivo].texto.replace('<task>', 'T2')}`);
  const temTeto = (s: EstadoPainel): boolean => s.depende.some((i) => /^decidir a T2: .*limite de revisões/.test(i.motivo));
  // o `loop.parar` é o último evento do diário antes da pausa (t = 170) e da espera (t = 170); AGORA é t = 180
  const paradas = (tp: number): [MotivoParar, Item[], Plano][] => [
    ['ci_vermelho', [...ciclo('T1', 1), e(10, 'ci.resultado', { verde: false, alvo: 'main' }), e(11, 'ci.resultado', { verde: false, alvo: 'main' }), e(tp, 'loop.parar', { motivo: 'ci_vermelho' })], P(...IDS)],
    ['teto_rodadas', [...ciclo('T1', 1), ...noTeto('T2', 10), e(tp, 'loop.parar', { motivo: 'teto_rodadas', task: 'T2' })], P('T1', 'T2')],
    ['nao_conseguiu', [e(2, 'task.fora', { task: 'T1', como: 'cortada', motivo: 'm', origem: 'dono' }), e(tp, 'loop.parar', { motivo: 'sem_progresso', stops: 3 })], P('T1')],
    ['bloqueio_guarda', [ini(1, 'T1'), e(2, 'task.bloqueada', { task: 'T1', negacao: 'a guarda barrou o comando' }), e(tp, 'loop.parar', { motivo: 'sem_progresso', stops: 3 })], P('T1')],
  ];
  const estados: [string, Partial<Entrada>, Item[]][] = [
    ['pausa do orquestrador', daPausa('orquestrador', 'aguardando a Sombra'), []],
    ['pausa do dono', daPausa('dono'), []],
    ['espera', {}, [espera(170, 200)]],
  ];
  for (const tp of [169, 150, 149, 30]) {
    const min = 180 - tp;
    for (const [motivo, itens, plano] of paradas(tp)) {
      assert.notEqual(proj(plano, itens).parar, null, `${motivo}: premissa, sem pausa nem espera o PAROU aparece`);
      for (const [nome, extra, esperas] of estados) {
        const s = proj(plano, [...itens, ...esperas], extra);
        const onde = `${motivo} sob ${nome} com o loop.parar há ${min} min`;
        assert.equal(s.parar, null, `${onde}: o loop.parar antigo some`);
        assert.ok(temTrava(s, motivo, min) || (motivo === 'teto_rodadas' && temTeto(s)), `${onde}: a parada do núcleo segue: ATENÇÃO ${s.atencao.join('|')} DEPENDE ${s.depende.map((i) => i.motivo).join('|')}`);
        for (const preset of PRESETS_T18) assert.ok(!/PAROU/.test(texto(s, { preset })), `${onde} (${preset}): sem o rótulo PAROU`);
      }
    }
  }
  // os dois lados do limiar de 30 min: 30 min (t = 150, ainda dentro da janela) e 31 min (t = 149) têm a mesma linha sob a pausa
  const ci = paradas(150)[0];
  assert.ok(temTrava(proj(ci[2], ci[1], daPausa('orquestrador')), 'ci_vermelho', 30), '30 min');
  const ci31 = paradas(149)[0];
  assert.ok(temTrava(proj(ci31[2], ci31[1], daPausa('orquestrador')), 'ci_vermelho', 31), '31 min');
});

test('pausa-nao-cala-a-parada-do-nucleo-com-agente-vivo (REQ-GRD-3, REQ-ESP-1, T18 c2r1): agente vivo de outra task ou integração em 2º plano não cala a parada do núcleo sob pausa do orquestrador, pausa do dono e espera; sem nada escondido o `ocupado` segue calando a trava', () => {
  const temTrava = (s: EstadoPainel, motivo: MotivoParar): boolean => [...s.atencao, ...s.depende.map((i) => i.motivo)].some((x) => /^parado há \d+ min: /.test(x) && x.includes(TABELA_PARAR[motivo].texto.replace('<task>', 'T1')));
  const umaTrava = (s: EstadoPainel): boolean => [...s.atencao, ...s.depende.map((i) => i.motivo)].some((x) => /^parado há \d+ min: /.test(x));
  const ocupacoes: [string, Partial<Entrada>][] = [
    ['agente vivo de T2', { agentes: [vivo('T2 implementador')] }],
    ['integração de T2 em 2º plano', { segundoPlano: [{ id: 'bg', dono: 'orquestrador', texto: 'integrar T2', desde: AGORA - 60_000 }] }],
    ['agente vivo e integração', { agentes: [vivo('T2 implementador')], segundoPlano: [{ id: 'bg', dono: 'orquestrador', texto: 'integrar T2', desde: AGORA - 60_000 }] }],
  ];
  // o loop.parar é de t = 165 (15 min antes de AGORA = 180): abaixo da trava longa; T2 está em voo
  // `tp` = minuto do loop.parar, `ti` = minuto em que T2 entra em voo; o controle usa o loop.parar velho (t = 20, 160 min: além da trava longa), onde só o `ocupado` o cala
  const paradas = (tp: number, ti: number): [MotivoParar, Item[]][] => [
    ['bloqueio_guarda', [ini(1, 'T1'), e(2, 'task.bloqueada', { task: 'T1', negacao: 'a guarda barrou o comando' }), ini(ti, 'T2'), e(tp, 'loop.parar', { motivo: 'sem_progresso', stops: 3 })]],
    ['ci_vermelho', [...ciclo('T1', 1), e(10, 'ci.resultado', { verde: false, alvo: 'main' }), e(11, 'ci.resultado', { verde: false, alvo: 'main' }), ini(ti, 'T2'), e(tp, 'loop.parar', { motivo: 'ci_vermelho' })]],
    // sem task em voo: o núcleo só diz `nao_conseguiu` quando nada está em curso, e o ocupado é o agente (ou a integração) que não é de task do plano
    ['nao_conseguiu', [e(2, 'task.fora', { task: 'T1', como: 'cortada', motivo: 'm', origem: 'dono' }), e(tp, 'loop.parar', { motivo: 'sem_progresso', stops: 3 })]],
  ];
  const estados: [string, Partial<Entrada>, Item[]][] = [
    ['pausa do orquestrador', daPausa('orquestrador', 'aguardando a Sombra'), []],
    ['pausa do dono', daPausa('dono'), []],
    ['espera', {}, [espera(170, 200)]],
  ];
  for (const [nomeO, ocup] of ocupacoes) {
    if (nomeO.includes('integração')) assert.deepEqual(integrandoDe((ocup as { segundoPlano?: unknown }).segundoPlano), ['T2'], 'premissa: o painel lê a integração');
    for (const [motivo, itens] of paradas(165, 100)) {
      const planoP = motivo === 'nao_conseguiu' ? P('T1') : P('T1', 'T2');
      // controle: sem nada escondido o `ocupado` cala a trava (como na base) e o PAROU é o que fica
      const velho = paradas(20, 10).find(([m]) => m === motivo)![1];
      assert.ok(umaTrava(proj(planoP, velho)), `${motivo}: premissa, sem ocupado e com o loop.parar velho a trava longa aparece`);
      const livre = proj(planoP, velho, ocup);
      assert.ok(!temTrava(livre, motivo), `${motivo} com ${nomeO}, sem pausa nem espera: o ocupado segue calando a trava`);
      assert.equal(umaTrava(livre), false, `${motivo} com ${nomeO}: sem trava`);
      for (const [nome, extra, esperas] of estados) {
        const onde = `${motivo} com ${nomeO} sob ${nome}`;
        const s = proj(planoP, [...itens, ...esperas], { ...extra, ...ocup });
        assert.equal(s.parar, null, `${onde}: o loop.parar antigo some`);
        assert.ok(temTrava(s, motivo), `${onde}: a parada do núcleo segue: ATENÇÃO ${s.atencao.join('|')} DEPENDE ${s.depende.map((i) => i.motivo).join('|')}`);
        for (const preset of PRESETS_T18) assert.ok(!/PAROU/.test(texto(s, { preset })), `${onde} (${preset}): sem o rótulo PAROU`);
      }
    }
  }
});

test('pausa-so-esconde-o-loop-parar-antigo (REQ-GRD-3, T18 r1): o PAROU computado (diário inválido) e o da decisão de entrega seguem sob pausa e espera, mesmo com loop.parar antigo no diário', () => {
  const antigo = e(30, 'loop.parar', { motivo: 'teto_rodadas', task: 'T2' });
  // diário inválido (a task T9 não está no plano) + loop.parar antigo: o passo 1 vence, a pausa e a espera não o escondem
  const invalido = [e(1, 'task.iniciada', { task: 'T9', papel: 'implementador' }), antigo];
  assert.equal(proj(P(...IDS), invalido).parar?.motivo, 'diario_invalido', 'premissa: sem pausa o PAROU é o do diário inválido');
  for (const [nome, extra, esperas] of [['pausa do dono', daPausa('dono'), []], ['pausa do orquestrador', daPausa('orquestrador'), []], ['espera', {}, [espera(160, 200)]]] as [string, Partial<Entrada>, Item[]][]) {
    const s = proj(P(...IDS), [...invalido, ...esperas], extra);
    assert.equal(s.parar?.motivo, 'diario_invalido', `diário inválido + loop.parar antigo sob ${nome}`);
    assert.match(s.parar?.chave ?? '', /^computado:diario_invalido/);
  }
  // decisão de entrega `parar` + loop.parar antigo: o loop.parar some, a decisão de entrega aparece (o passo 3)
  const decisao = { decisaoEntrega: { tipo: 'parar', motivo: 'janela_ausente' } } as unknown as Partial<Entrada>;
  const itens = [...ciclo('T1', 1), antigo];
  assert.equal(proj(P(...IDS), itens, decisao).parar?.motivo, 'teto_rodadas', 'premissa: sem pausa o loop.parar vem antes da decisão de entrega');
  for (const [nome, extra, esperas] of [['pausa do dono', daPausa('dono'), []], ['pausa do orquestrador', daPausa('orquestrador'), []], ['espera', {}, [espera(160, 200)]]] as [string, Partial<Entrada>, Item[]][]) {
    const s = proj(P(...IDS), [...itens, ...esperas], { ...decisao, ...extra });
    assert.equal(s.parar?.motivo, 'janela_ausente', `decisão de entrega + loop.parar antigo sob ${nome}`);
    assert.equal(s.parar?.chave, 'computado:entrega:janela_ausente', nome);
  }
});

test('espera-mais-nova-decide (REQ-ESP-1, T18 r1): o início é o da espera vigente MAIS NOVA; um loop.parar entre duas esperas some', () => {
  const entre = [...ciclo('T1', 1), e(120, 'loop.parar', { motivo: 'sem_progresso' })];
  // a 1ª espera (t = 100) é anterior ao loop.parar (t = 120); a 2ª (t = 140) é posterior: o loop.parar é anterior à espera mais nova
  assert.equal(proj(P(...IDS), [...entre, espera(100, 200)]).parar?.motivo, 'sem_progresso', 'só a espera mais antiga: o loop.parar é posterior a ela e fica');
  for (const ordem of [[espera(100, 200, 'recurso', 'a'), espera(140, 210, 'dependencia', 'b')], [espera(140, 210, 'dependencia', 'b'), espera(100, 200, 'recurso', 'a')]]) {
    const s = proj(P(...IDS), [...entre, ...ordem]);
    assert.equal((s as unknown as { esperas: unknown[] }).esperas.length, 2);
    assert.equal(s.parar, null, 'o loop.parar de t = 120 é anterior à espera mais nova (t = 140): sem o rótulo PAROU');
    // T45 (review final, achado 1): o sem_progresso é gravado só pelo Stop e o núcleo não o recomputa; calar o PAROU não pode calar a parada: ela segue no DEPENDE e no ATENÇÃO
    assert.ok(temSemProgresso(s), `sem_progresso sob espera: ATENÇÃO ${s.atencao.join('|')} DEPENDE ${s.depende.map((i) => i.motivo).join('|')}`);
  }
});

/** T45: a trava longa do `sem_progresso` ("parado há N min: 3 paradas sem progresso") no ATENÇÃO ou no DEPENDE. */
const temSemProgresso = (s: EstadoPainel, min?: number): boolean => [...s.atencao, ...s.depende.map((i) => i.motivo)].some((x) => (min === undefined ? /^parado há \d+ min: / : new RegExp(`^parado há ${min} min: `)).test(x) && x.includes(TABELA_PARAR.sem_progresso.texto));

test('sem-progresso-sob-espera-e-pausa (REQ-GRD-3, REQ-ESP-1, T45): o loop.parar sem_progresso segue no DEPENDE e no ATENÇÃO sob espera e pausa do orquestrador, com AGUARDANDO e PAUSADO visíveis e sem PAROU; pausa do dono e progresso posterior o limpam', () => {
  const parada = [...ciclo('T1', 1), e(120, 'loop.parar', { motivo: 'sem_progresso', stops: 3 })];
  assert.equal(proj(P(...IDS), parada).parar?.motivo, 'sem_progresso', 'premissa: sem nada o PAROU do loop.parar aparece');
  // espera posterior: AGUARDANDO visível, a parada em depende de você e na atenção, sem PAROU (aceite 1)
  const sob = proj(P(...IDS), [...parada, espera(140, 200)]);
  assert.equal(sob.parar, null, 'espera: sem PAROU');
  assert.ok(sob.atencao.some((x) => /^parado há 60 min: /.test(x) && x.includes('3 paradas sem progresso')), `ATENÇÃO ${sob.atencao.join('|')}`);
  assert.ok(sob.depende.some((i) => i.nivel === 'parar' || /^parado há 60 min: /.test(i.motivo)), `DEPENDE ${sob.depende.map((i) => i.motivo).join('|')}`);
  assert.ok(temSemProgresso(sob, 60), 'espera: 60 min desde o loop.parar');
  for (const preset of PRESETS_T18) {
    assert.match(texto(sob, { preset }), /^◷ AGUARDANDO · recurso/m, `espera (${preset}): AGUARDANDO segue`);
    assert.ok(!/PAROU/.test(texto(sob, { preset })), `espera (${preset}): sem PAROU`);
    assert.match(texto(sob, { preset }), /parado há 60 min/, `espera (${preset}): a parada aparece no texto`);
  }
  // pausa do orquestrador posterior: PAUSADO visível, nunca PAROU (aceite 2, ressalva da Sombra); a pausa dele não vai ao "depende de você" como pausa
  const orq = proj(P(...IDS), parada, daPausa('orquestrador', 'aguardando a Sombra'));
  assert.equal(orq.parar, null, 'pausa do orquestrador: sem PAROU');
  assert.ok(temSemProgresso(orq, 60), `pausa do orquestrador: ATENÇÃO ${orq.atencao.join('|')} DEPENDE ${orq.depende.map((i) => i.motivo).join('|')}`);
  assert.ok(!orq.depende.some((i) => i.motivo === 'loop pausado'), 'a pausa do orquestrador não é item do dono');
  for (const preset of PRESETS_T18) {
    assert.match(texto(orq, { preset }), /^‖ PAUSADO · orquestrador/m, `pausa do orquestrador (${preset}): PAUSADO segue`);
    assert.ok(!/PAROU/.test(texto(orq, { preset })), `pausa do orquestrador (${preset}): sem PAROU`);
  }
  // as duas juntas (orquestrador e espera): a parada segue
  assert.ok(temSemProgresso(proj(P(...IDS), [...parada, espera(140, 200)], daPausa('orquestrador'))), 'pausa do orquestrador e espera');
  // pausa do dono posterior: o comportamento da T18, a parada some e o dono vê só o "loop pausado" (aceite 3); também com espera junto
  for (const esperas of [[], [espera(140, 200)]]) {
    const dono = proj(P(...IDS), [...parada, ...esperas], daPausa('dono'));
    assert.equal(dono.parar, null, 'pausa do dono: sem PAROU');
    assert.equal(temSemProgresso(dono), false, `pausa do dono (${esperas.length} espera): a parada some, como na T18: ${dono.atencao.join('|')} ${dono.depende.map((i) => i.motivo).join('|')}`);
    assert.ok(dono.depende.some((i) => i.motivo === 'loop pausado'));
  }
  // pausa sem autor legível é do dono (falha fechada)
  assert.equal(temSemProgresso(proj(P(...IDS), parada, daPausa(undefined))), false, 'pausa sem autor: do dono');
  // progresso depois da parada a limpa, com e sem espera, e com a pausa do orquestrador (aceite 4)
  const progressos: [string, Item[]][] = [
    ['ciclo completo (task.concluida, review.veredito, task.integrada)', ciclo('T2', 122)],
    ['task.concluida', [ini(122, 'T2'), con(124, 'T2')]],
    ['review.veredito', [ini(122, 'T2'), con(123, 'T2'), ini(124, 'T2', 'revisor'), ver(127, 'T2', true)]],
  ];
  for (const [nome, prog] of progressos) {
    for (const [onde, extra, esperas] of [['sem nada', {}, []], ['espera', {}, [espera(140, 200)]], ['pausa do orquestrador', daPausa('orquestrador'), []]] as [string, Partial<Entrada>, Item[]][]) {
      const s = proj(P(...IDS), [...parada, ...prog, ...esperas], extra);
      assert.equal(s.parar, null, `${nome} sob ${onde}: a parada foi limpa`);
      assert.equal(temSemProgresso(s), false, `${nome} sob ${onde}: sem a trava de sem_progresso: ${s.atencao.join('|')} ${s.depende.map((i) => i.motivo).join('|')}`);
    }
  }
  // o outro lado da hora: a parada é de agora há 5 min (dentro da janela de 30): sob espera ela aparece igual, sem esperar a trava longa
  assert.ok(temSemProgresso(proj(P(...IDS), [...ciclo('T1', 1), e(165, 'loop.parar', { motivo: 'sem_progresso', stops: 3 }), espera(170, 200)]), 15), 'loop.parar há 15 min sob espera');
});

test('parada-gravada-sob-espera-e-pausa (REQ-GRD-3, REQ-ESP-1, T45 c2r1): todo loop.parar gravado (todo motivo, menos ci_vermelho e diario_invalido) segue no DEPENDE e no ATENÇÃO sob espera e pausa do orquestrador; a parada que o núcleo manda de novo fica só no DEPENDE', () => {
  const trava = (s: EstadoPainel, motivo: MotivoParar, onde: string[]): boolean => onde.some((x) => /^parado há 60 min: /.test(x) && x.includes(TABELA_PARAR[motivo].texto.split(' em <task>')[0]));
  for (const motivo of MOTIVOS_PARAR.filter((m) => m !== 'ci_vermelho' && m !== 'diario_invalido')) {
    const parada = [...ciclo('T1', 1), e(120, 'loop.parar', { motivo })];
    assert.equal(proj(P(...IDS), parada).parar?.motivo, motivo, `${motivo}: premissa, sem nada o PAROU aparece`);
    const cenarios: [string, Partial<Entrada>, Item[], RegExp][] = [
      ['espera', {}, [espera(140, 200)], /^◷ AGUARDANDO · recurso/m],
      ['pausa do orquestrador', daPausa('orquestrador', 'aguardando a Sombra'), [], /^‖ PAUSADO · orquestrador/m],
    ];
    for (const [nome, extra, esperas, faixa] of cenarios) {
      const s = proj(P(...IDS), [...parada, ...esperas], extra);
      assert.equal(s.parar, null, `${motivo} sob ${nome}: sem o rótulo PAROU`);
      assert.ok(trava(s, motivo, s.atencao), `${motivo} sob ${nome}: no ATENÇÃO: ${s.atencao.join('|')}`);
      assert.ok(trava(s, motivo, s.depende.map((i) => i.motivo)), `${motivo} sob ${nome}: no DEPENDE: ${s.depende.map((i) => i.motivo).join('|')}`);
      for (const preset of PRESETS_T18) {
        assert.match(texto(s, { preset }), faixa, `${motivo} sob ${nome} (${preset}): a faixa do topo segue`);
        assert.ok(!/PAROU/.test(texto(s, { preset })), `${motivo} sob ${nome} (${preset}): sem PAROU`);
      }
      // progresso depois da parada a limpa
      const limpa = proj(P(...IDS), [...parada, ...ciclo('T2', 122), ...esperas], extra);
      assert.equal(trava(limpa, motivo, [...limpa.atencao, ...limpa.depende.map((i) => i.motivo)]), false, `${motivo} sob ${nome}: progresso limpa`);
    }
    // pausa do dono: o comportamento da T18, a parada some
    const dono = proj(P(...IDS), parada, daPausa('dono'));
    assert.equal(trava(dono, motivo, [...dono.atencao, ...dono.depende.map((i) => i.motivo)]), false, `${motivo} sob pausa do dono: some`);
  }
  // a parada que o núcleo manda de novo (o painel a recalcula) escondida fica só no DEPENDE, sem duplicar o ATENÇÃO
  const recalculaveis: [MotivoParar, Item[], Plano][] = [
    ['ci_vermelho', [...ciclo('T1', 1), e(10, 'ci.resultado', { verde: false, alvo: 'main' }), e(11, 'ci.resultado', { verde: false, alvo: 'main' }), e(30, 'loop.parar', { motivo: 'ci_vermelho' })], P(...IDS)],
    ['nao_conseguiu', [e(2, 'task.fora', { task: 'T1', como: 'cortada', motivo: 'm', origem: 'dono' }), e(30, 'loop.parar', { motivo: 'sem_progresso', stops: 3 })], P('T1')],
    ['bloqueio_guarda', [ini(1, 'T1'), e(2, 'task.bloqueada', { task: 'T1', negacao: 'a guarda barrou o comando' }), e(30, 'loop.parar', { motivo: 'sem_progresso', stops: 3 })], P('T1')],
    // teto_rodadas: a T18 (pausa-nao-cala-a-parada-do-nucleo) já o prova pelo texto próprio do teto
  ];
  for (const [motivo, itens, plano] of recalculaveis) {
    for (const [nome, extra, esperas] of [['pausa do orquestrador', daPausa('orquestrador'), []], ['espera', {}, [espera(100, 200)]]] as [string, Partial<Entrada>, Item[]][]) {
      const s = proj(plano, [...itens, ...esperas], extra);
      assert.ok(s.depende.some((i) => i.motivo.startsWith('parado há ') && i.motivo.includes(TABELA_PARAR[motivo].texto)), `${motivo} sob ${nome}: premissa, a parada do núcleo segue no DEPENDE`);
      assert.deepEqual(s.atencao.filter((x) => x.startsWith('parado há ')), [], `${motivo} sob ${nome}: a parada recalculável escondida não vai ao ATENÇÃO: ${s.atencao.join('|')}`);
    }
  }
});

test('particao-dos-motivos-de-parar (REQ-GRD-3, REQ-ESP-1, T45 c2r1): todo motivo fora da lista positiva (CURA_VISTA_PELO_PAINEL) segue visível sob espera e pausa do orquestrador; os da lista só somem quando o painel os vê curados; o ramo de contexto do nao_conseguiu segue visível; o último loop.parar da sequência é o que vale', () => {
  const POSITIVA: MotivoParar[] = ['ci_vermelho'];
  const sob = (motivo: MotivoParar, itens: Item[] = ciclo('T1', 1), plano: Plano = P(...IDS)): EstadoPainel[] => {
    const parada = [...itens, e(120, 'loop.parar', { motivo })];
    return [proj(plano, [...parada, espera(140, 200)]), proj(plano, parada, daPausa('orquestrador', 'aguardando a Sombra'))];
  };
  const rot = (motivo: MotivoParar): string => TABELA_PARAR[motivo].texto.split(' em <task>')[0];
  const trava = (s: EstadoPainel, motivo: MotivoParar): boolean => s.depende.some((i) => /^parado há \d+ min: /.test(i.motivo) && i.motivo.includes(rot(motivo)));
  for (const motivo of MOTIVOS_PARAR.filter((m) => !POSITIVA.includes(m) && m !== 'diario_invalido')) {
    for (const s of sob(motivo)) {
      assert.equal(s.parar, null, `${motivo}: sem PAROU`);
      assert.ok(trava(s, motivo), `${motivo}: no DEPENDE (fora da lista positiva, visível)`);
      assert.ok(s.atencao.some((x) => /^parado há \d+ min: /.test(x) && x.includes(rot(motivo))), `${motivo}: no ATENÇÃO`);
    }
  }
  // o diario_invalido gravado sobre diário válido não vira linha de trava (o PAROU de diário inválido é outro caminho)
  for (const s of sob('diario_invalido')) assert.deepEqual([...s.atencao, ...s.depende.map((i) => i.motivo)].filter((x) => /^parado há /.test(x)), [], 'diario_invalido: nenhuma linha de trava');
  // lista positiva: ci_vermelho some só com a cura que o painel vê (o núcleo deixa de mandar parar); sem a cura o núcleo manda parar e a parada segue
  const vermelhos = [...ciclo('T1', 1), e(10, 'ci.resultado', { verde: false, alvo: 'main' }), e(11, 'ci.resultado', { verde: false, alvo: 'main' })];
  for (const s of sob('ci_vermelho', vermelhos)) assert.ok(trava(s, 'ci_vermelho'), `ci_vermelho sem cura: segue (o núcleo manda parar): ${s.depende.map((i) => i.motivo).join('|')}`);
  for (const s of sob('ci_vermelho', [...vermelhos, e(12, 'ci.resultado', { verde: true, alvo: 'main' })])) {
    assert.equal(s.parar, null);
    assert.equal(trava(s, 'ci_vermelho'), false, 'ci_vermelho com a cura vista pelo painel: some');
    assert.deepEqual(s.atencao.filter((x) => /^parado há /.test(x)), []);
  }
  // o ramo de contexto do nao_conseguiu (loop.ts:616, task minha em voo com a retomada gasta e contexto >= x): o painel não o recalcula (percent nulo) e ele segue visível
  const gasta = [e(1, 'task.iniciada', { task: 'T1', papel: 'implementador' }), e(2, 'task.reaberta', { task: 'T1', origem: 'retomada' }), e(3, 'task.iniciada', { task: 'T1', papel: 'implementador' }), e(120, 'loop.parar', { motivo: 'nao_conseguiu', task: 'T1' })];
  for (const [nome, extra, esperas] of [['espera de T2', {}, [espera(140, 200, 'recurso', 'r', { task: 'T2' })]], ['pausa do orquestrador', daPausa('orquestrador'), []], ['pausa do orquestrador e contexto 80', { ...daPausa('orquestrador'), contexto: { percent: 80, tokens: null, window: null } }, []]] as [string, Partial<Entrada>, Item[]][]) {
    const s = proj(P('T1', 'T2'), [...gasta, ...esperas], extra);
    assert.equal(s.parar, null, `nao_conseguiu (contexto) sob ${nome}: sem PAROU`);
    assert.ok(trava(s, 'nao_conseguiu'), `nao_conseguiu (contexto) sob ${nome}: segue no DEPENDE: ${s.depende.map((i) => i.motivo).join('|')}`);
    assert.ok(s.atencao.some((x) => /^parado há \d+ min: /.test(x) && x.includes(rot('nao_conseguiu'))), `nao_conseguiu (contexto) sob ${nome}: no ATENÇÃO`);
  }
  // a task do loop.parar gravado vai à linha (o botão de liberar o teto é o dela)
  for (const s of [proj(P(...IDS), [...ciclo('T1', 1), e(120, 'loop.parar', { motivo: 'teto_rodadas', task: 'T3' }), espera(140, 200)])]) {
    assert.ok(s.depende.some((i) => /^parado há \d+ min: /.test(i.motivo) && i.acoes.some((a) => a.comando === '/gabarito-mestre:liberar T3')), `teto gravado com task T3: ${JSON.stringify(s.depende)}`);
  }
  // o mod regrava o loop.parar a cada evento: vale o ÚLTIMO da sequência vigente (o 1º só dá a hora)
  const seq = (primeiro: MotivoParar, ultimo: MotivoParar): EstadoPainel => proj(P(...IDS), [...vermelhos, e(12, 'ci.resultado', { verde: true, alvo: 'main' }), e(100, 'loop.parar', { motivo: primeiro }), e(110, 'loop.parar', { motivo: ultimo }), espera(140, 200)]);
  assert.ok(trava(seq('ci_vermelho', 'sem_progresso'), 'sem_progresso'), 'o último (sem_progresso) vale: visível, mesmo com o 1º curado');
  assert.equal(trava(seq('sem_progresso', 'ci_vermelho'), 'sem_progresso'), false, 'o último (ci_vermelho curado) vale: some, mesmo com o 1º visível');
  assert.deepEqual(seq('sem_progresso', 'ci_vermelho').depende.filter((i) => /^parado há /.test(i.motivo)), [], 'o último curado: nenhuma linha de trava');
});

test('aguardando-com-prazo (REQ-ESP-1): a espera vigente mostra motivo, ref e a hora do prazo, nos 2 presets; não é PAROU, não é pausa e não vai ao "depende de você"', () => {
  const s = proj(P(...IDS), [...ciclo('T1', 1), espera(160, 200)]);
  assert.deepEqual((s as unknown as { esperas: unknown }).esperas, [{ motivo: 'recurso', ref: 'banco:piloto4', ate: '15:20' }]);
  assert.equal(s.parado, false, 'espera não é parada');
  assert.equal(s.parar, null);
  assert.equal(Object.hasOwn(s, 'pausa'), false);
  assert.ok(s.depende.every((i) => !/aguard|espera/i.test(i.motivo)));
  for (const preset of PRESETS_T18) assert.match(linhas(s, { preset }).join('\n'), /^◷ AGUARDANDO · recurso · banco:piloto4 · até 15:20$/m, preset);
  // a hora é a local do fuso, e `dd/mm hh:mm` quando o prazo cai em outro dia
  const fuso = proj(P(...IDS), [...ciclo('T1', 1), espera(160, 200)], { fuso: 'America/Sao_Paulo' } as Partial<Entrada>);
  assert.match(texto(fuso), /^◷ AGUARDANDO · recurso · banco:piloto4 · até 12:20$/m);
  const amanha = proj(P(...IDS), [...ciclo('T1', 1), espera(700, 760)], { agoraMs: T0 + 710 * 60_000 });
  assert.match(texto(amanha), /^◷ AGUARDANDO · recurso · banco:piloto4 · até 12\/11 00:40$/m, 'outro dia: com a data');
  // os 4 motivos em palavras, e a task quando a espera é de uma
  const rotulos: [string, string][] = [['recurso', 'recurso'], ['dependencia', 'dependência'], ['coordenacao', 'coordenação'], ['suite_longa', 'suíte longa']];
  for (const [motivo, palavra] of rotulos) assert.match(texto(proj(P(...IDS), [espera(160, 200, motivo, 'x1')])), new RegExp(`^◷ AGUARDANDO · ${palavra} · x1 · até 15:20$`, 'm'), motivo);
  assert.match(texto(proj(P(...IDS), [espera(160, 200, 'recurso', 'banco:piloto4', { task: 'T2' })])), /^◷ AGUARDANDO · recurso · banco:piloto4 \(T2\) · até 15:20$/m);
  // várias vigentes: pelo prazo mais próximo, até 3 linhas e o resto numa linha de contagem
  const varias = proj(P(...IDS), [espera(160, 230, 'recurso', 'c', { task: 'T5' }), espera(161, 190, 'recurso', 'a', { task: 'T1' }), espera(162, 200, 'recurso', 'b', { task: 'T2' }), espera(163, 210, 'recurso', 'd', { task: 'T3' }), espera(164, 220, 'recurso', 'e', { task: 'T4' })]);
  const lv = linhas(varias).filter((x) => ehAguardando(x) || /^mais \d+ esperas?/.test(x));
  assert.deepEqual(lv.map((x) => x.replace(/ · até.*/, '')), ['◷ AGUARDANDO · recurso · a (T1)', '◷ AGUARDANDO · recurso · b (T2)', '◷ AGUARDANDO · recurso · d (T3)', 'mais 2 esperas']);
  // o PAROU anterior à espera não aparece enquanto ela vale; o posterior, sim
  const comParar = proj(P(...IDS), [...ANTES, espera(160, 200)]);
  assert.equal(comParar.parar, null, 'PAROU de t = 30 é anterior à espera de t = 160');
  assert.ok(cru(comParar).some(ehAguardando) && !cru(comParar).some(ehParou));
  // a espera nunca cala a parada do NÚCLEO (T17): com o CI vermelho 2 vezes o núcleo manda parar; o `loop.parar` antigo some sob a espera, mas a trava longa ("parado há N min") segue no ATENÇÃO
  const ciVermelho = [...ciclo('T1', 1), e(10, 'ci.resultado', { verde: false, alvo: 'main' }), e(11, 'ci.resultado', { verde: false, alvo: 'main' }), e(30, 'loop.parar', { motivo: 'ci_vermelho' })];
  const trava = (s: EstadoPainel): boolean => s.atencao.some((x) => /^parado há \d+ min/.test(x)) || s.depende.some((i) => /^parado há \d+ min/.test(i.motivo)); // com o PAROU na tela a trava vai ao ATENÇÃO; sem ele, vira item do topo
  assert.ok(trava(proj(P(...IDS), ciVermelho)), 'premissa: sem a espera a trava longa aparece');
  // a declaração conta como progresso (T17): a espera é de t = 100, 80 min antes de AGORA, então a trava (> 30 min) ainda cabe
  const comEspera = proj(P(...IDS), [...ciVermelho, espera(100, 200)]);
  assert.equal(comEspera.parar, null, 'o loop.parar antigo some sob a espera');
  assert.ok(trava(comEspera), `a espera não cala a parada do núcleo: ${comEspera.atencao.join('|')}`);
  assert.notEqual(proj(P(...IDS), [...POSTERIOR, espera(160, 200)]).parar, null, 'PAROU de t = 175 é posterior: aparece');
  // a ordem do topo: PAUSADO, AGUARDANDO, PAROU
  const tudo = proj(P(...IDS), [...POSTERIOR, espera(160, 200)], daPausa('dono'));
  for (const preset of PRESETS_T18) {
    const l = cru(tudo, { preset });
    const [a, b, c] = [l.findIndex(ehPausado), l.findIndex(ehAguardando), l.findIndex(ehParou)];
    assert.ok(a >= 0 && b > a && c > b, `${preset}: PAUSADO ${a} < AGUARDANDO ${b} < PAROU ${c}`);
  }
});

test('vencida-some (REQ-ESP-1): a espera vencida, encerrada ou torta não aparece; o PAROU que ela escondia volta quando ela vence', () => {
  const itens = [...ANTES, espera(160, 200)];
  const vigente = proj(P(...IDS), itens, { agoraMs: T0 + 199 * 60_000 });
  assert.equal((vigente as unknown as { esperas: unknown[] }).esperas.length, 1);
  assert.equal(vigente.parar, null);
  for (const min of [200, 201, 400]) {
    const s = proj(P(...IDS), itens, { agoraMs: T0 + min * 60_000 });
    assert.equal(Object.hasOwn(s, 'esperas'), false, `agora = minuto ${min}: vencida (o prazo exato já venceu)`);
    assert.ok(!cru(s).some(ehAguardando));
    assert.notEqual(s.parar, null, `minuto ${min}: sem a espera o PAROU antigo volta`);
    assert.ok(cru(s).some(ehParou));
  }
  const encerrada = proj(P(...IDS), [...itens, e(180, 'espera.encerrada', { motivo: 'recurso' })]);
  assert.equal(Object.hasOwn(encerrada, 'esperas'), false);
  assert.notEqual(encerrada.parar, null);
  // encerrar outra chave não encerra esta
  assert.equal((proj(P(...IDS), [...itens, e(180, 'espera.encerrada', { motivo: 'recurso', task: 'T2' })]) as unknown as { esperas: unknown[] }).esperas.length, 1);
  // torta: prazo além de 4 h do evento, ou antes dele, ou motivo fora do conjunto: ignorada, sem AGUARDANDO
  for (const torta of [espera(160, 160 + 241), espera(160, 150), espera(160, 200, 'banco'), e(160, 'espera.declarada', { motivo: 'recurso', ref: 'x', ate: 'amanhã', renovacao: 0 })]) {
    const s = proj(P(...IDS), [...ciclo('T1', 1), torta]);
    assert.equal(Object.hasOwn(s, 'esperas'), false, JSON.stringify(torta.dados));
    assert.ok(!cru(s).some(ehAguardando));
  }
  // relógio ilegível: nenhuma espera (nunca "vigente" por falta de relógio)
  assert.equal(Object.hasOwn(proj(P(...IDS), itens, { agoraMs: Number.NaN }), 'esperas'), false);
  // a espera da entrega encerrada não fica no painel
  const enc = proj(P(...IDS), [...ciclo('T1', 1), espera(160, 200)], { entregue: { id: 'GM-14', versao: null }, proxima: { tipo: 'nenhuma', texto: 'nenhuma próxima anotada', acoes: [] } } as unknown as Partial<Entrada>);
  assert.equal(Object.hasOwn(enc, 'esperas'), false);
});

// altura a altura: as linhas novas (PAUSADO, AGUARDANDO) ficam no topo, que o orçamento corta por ordem; tiram lugar do resto só pela prioridade (P1 a P4 do aprendizado da T11)
const tudoJunto = (comNovas: boolean): EstadoPainel => {
  const base = [DEC(50, 'seguir com a T3'), e(176, 'loop.parar', { motivo: 'sem_progresso' })];
  const extra = comNovas ? [espera(160, 200), espera(161, 210, 'dependencia', 'T9 integrar')] : [];
  const s = roteiro(2, [...base, ...extra], comNovas ? daPausa('dono', 'esperando o CI') : {});
  return { ...s, atencao: ['task em voo sem agente'] } as EstadoPainel;
};
const sobraT18 = (via: Via, s: EstadoPainel): string[] => via.roda(s, via.nome.startsWith('mod') ? 40 : 300);
const semMais = (l: string): string => l.replace(/ \(\+\d+\)$/, '');
const novaT18 = (l: string): boolean => ehPausado(l) || ehAguardando(l);
const somaMais = (xs: string[]): number => maisN(xs).reduce((n, x) => n + Number(/\d+/.exec(x)?.[0] ?? 0), 0);
/** Linha do topo (prioridade 1): PAROU, itens do DEPENDE e continuações; as linhas novas também. */
const doTopo = (l: string): boolean => !SEP.test(l) && prioDe(l) === 1;
/**
 * As propriedades de UMA altura `n`: `a` = a saída com as linhas novas, `b` = a de sem elas em `n - k` (k = as novas que ficaram). P1 nunca passa de `n`; o PAUSADO fica em toda altura e o AGUARDANDO
 * a partir de 2; P3a o que NÃO é do topo (cabeçalho, PLANO, agentes, ATENÇÃO, decisão, RECENTE) é igual à saída sem as novas em `n - k`; P3b o topo não ganha linha que a saída sem elas não teria;
 * P3c o topo que cedeu (o item que não cabe inteiro sai inteiro) cede declarado, no `(+N)`, nunca em silêncio.
 */
function propriedadesT18(rotulo: string, n: number, a: string[], semEm: (m: number) => string[]): number {
  const k = a.filter(novaT18).length;
  const b = n - k >= 1 ? semEm(n - k) : [];
  assert.ok(a.length <= n, `${rotulo}: P1 passou do orçamento: ${a.join('|')}`);
  assert.ok(a.some(ehPausado), `${rotulo}: o PAUSADO fica em toda altura`);
  if (n >= 2) assert.ok(a.some(ehAguardando), `${rotulo}: o AGUARDANDO fica a partir de 2 linhas`);
  const fora = (xs: string[]): string[] => xs.filter((x) => !SEP.test(x) && !doTopo(x)).map(semMais).map(norm);
  assert.deepEqual(fora(a), fora(b), `${rotulo}: P3a só as ${k} linhas novas tiraram lugar do que não é do topo`);
  const topoA = a.filter((x) => doTopo(x) && !novaT18(x)).map(semMais).map(norm);
  const topoB = b.filter(doTopo).map(semMais).map(norm);
  for (const x of topoA) assert.ok(topoB.includes(x), `${rotulo}: P3b o topo ganhou "${x}"`);
  if (topoB.some((x) => !topoA.includes(x))) assert.ok(somaMais(a) > somaMais(b), `${rotulo}: P3c o topo cedeu em silêncio (+N ${somaMais(a)} ≤ ${somaMais(b)})`);
  return k;
}

test('altura-a-altura (REQ-GLB-1): com tudo na tela (PAUSADO, 2 AGUARDANDO, PAROU, DEPENDE, decisão da Sombra, ATENÇÃO, agentes, RECENTE), de 1 linha até sobrar, as linhas novas só tiram lugar pela prioridade e nada some quando há lugar', () => {
  const com = tudoJunto(true);
  const sem = tudoJunto(false);
  let alturas = 0;
  let comResto = 0;
  for (const largura of [80, 120]) for (const via of vias(largura)) {
    const cheio = sobraT18(via, com);
    const semCheio = sobraT18(via, sem);
    assert.equal(cheio.filter(novaT18).length, 3, `${via.nome}: premissa: PAUSADO e 2 AGUARDANDO na tela`);
    assert.ok(cheio.some(ehParou) && temDecisao(cheio) && temAtencao(cheio) && nVivos(cheio) === 2 && cheio.some(ehRecente), `${via.nome}: premissa: o resto está todo na tela: ${cheio.join('|')}`);
    for (let n = 1; n <= cheio.length + 2; n++) {
      const a = via.roda(com, n);
      propriedadesT18(`${via.nome} N=${n}`, n, a, (m) => via.roda(sem, m));
      // com lugar sobrando nada some: toda linha de sem está em com
      if (n >= cheio.length) for (const x of semCheio) assert.ok(a.map(semMais).map(norm).includes(norm(semMais(x))), `${via.nome} N=${n}: "${x}" sumiu com lugar de sobra`);
      if (a.some((x) => !SEP.test(x) && !doTopo(x))) comResto++;
      alturas++;
    }
  }
  assert.ok(alturas >= 2 * 2 * 15, `premissa: muitas alturas provadas (${alturas})`);
  assert.ok(comResto >= 2 * 2 * 8, `premissa: em muitas alturas há linha de fora do topo para o P3a provar (${comResto})`);
});

test('altura-a-altura [mod]: o mesmo em linhasDaFaixa (orçamento de orcamentoDe)', () => {
  const com = tudoJunto(true);
  const sem = tudoJunto(false);
  const cheio = sobraT18(viaMod, com);
  assert.equal(cheio.filter(novaT18).length, 3, `premissa: ${cheio.join('|')}`);
  assert.ok(cheio.some(ehParou) && temDecisao(cheio) && temAtencao(cheio) && nVivos(cheio) === 2, `premissa: o resto está todo na tela: ${cheio.join('|')}`);
  for (let n = 1; n <= cheio.length + 2; n++) propriedadesT18(`mod N=${n}`, n, viaMod.roda(com, n), (m) => viaMod.roda(sem, m));
});

test('pausado-nao-vira-uma-linha (REQ-GRD-3, REQ-ESP-1): sem entrega em curso, a pausa (até a do orquestrador, que não deixa item no "depende de você") e a espera mantêm o painel inteiro; sem elas é a linha única de antes', () => {
  const semEntrega = { fatos: fatos({ branch: 'main', plano: null }) } as Partial<Entrada>;
  const livre = proj(null, [], semEntrega);
  assert.equal(livre.modo, 'projeto', 'premissa: sem plano nem trilha');
  assert.notEqual(livre.umaLinha, null, 'premissa: sem nada a dizer, a linha única');
  for (const [nome, extra] of [['pausa do orquestrador', daPausa('orquestrador', 'x')], ['pausa do dono', daPausa('dono')]] as const) {
    const s = proj(null, [], { ...semEntrega, ...extra });
    assert.equal(s.modo, 'projeto', nome);
    assert.equal(s.umaLinha, null, nome);
    for (const preset of PRESETS_T18) assert.ok(cru(s, { preset }).some(ehPausado), `${nome} ${preset}: ${cru(s, { preset }).join('|')}`);
  }
  // a mesma regra única sobre o estado projetado (painel.mjs usa `umaLinhaDe` sobre ele na entrega publicada)
  const base = { modo: 'projeto' as const, parar: null, pergunta: null, depende: [], agora: { agentes: [] }, trilha: { ultimaConhecida: null } };
  assert.notEqual(umaLinhaDe(base, undefined), null);
  assert.equal(umaLinhaDe({ ...base, pausa: { autor: 'orquestrador', motivo: null, idade: null } }, undefined), null);
  assert.equal(umaLinhaDe({ ...base, esperas: [{ motivo: 'recurso', ref: 'x', ate: '15:20' }] }, undefined), null);
  assert.notEqual(umaLinhaDe({ ...base, esperas: [] }, undefined), null, 'sem espera nenhuma, a linha única');
});

test('fixtures-da-pausa-e-da-espera-espelham-a-projecao: os estados fixos PAUSADO e AGUARDANDO têm as chaves exatas que a projeção real produz, e desenham a linha do mesmo texto', () => {
  const real = proj(P(...IDS), [...ciclo('T1', 1), espera(160, 200)], daPausa('orquestrador', 'esperando a Sombra')) as unknown as { pausa: object; esperas: object[] };
  const fixoP = (TOPO_T18['pausado-orquestrador'] as unknown as { pausa: object }).pausa;
  const fixoE = (TOPO_T18['aguardando'] as unknown as { esperas: object[] }).esperas;
  assert.deepEqual(Object.keys(fixoP).sort(), Object.keys(real.pausa).sort());
  assert.deepEqual(Object.keys(fixoE[0]).sort(), Object.keys(real.esperas[0]).sort());
  assert.ok(cru(TOPO_T18['pausado-orquestrador'], { largura: 100 }).includes('‖ PAUSADO · orquestrador · esperando a Sombra · há 12 min'));
  assert.ok(cru(TOPO_T18['aguardando'], { preset: 'executivo', largura: 100 }).includes('◷ AGUARDANDO · suíte longa · gates (T9) · até 15:30'));
  assert.ok(!(ESTADOS_T18['pausado'].depende.length === 0), 'o fixo da pausa do dono segue com o item `loop pausado` (a pausa sem autor)');
});

test('goldens-iguais (REQ-GRD-3, REQ-ESP-1): sem pausa nem espera o estado não leva campo novo e o desenho é o de antes, byte a byte, nas larguras dos goldens e nos 2 presets', () => {
  const itens = [...EXECUCAO, ...RECENTES.slice(-3), nota(50, 'pendencia', 'renovar o certificado')];
  const sem = proj(P(...IDS), itens, { agentes: [vivo('T4 implementador'), vivo('T5 revisor')] });
  assert.equal(Object.hasOwn(sem, 'pausa'), false);
  assert.equal(Object.hasOwn(sem, 'esperas'), false);
  // campos vazios explícitos (pausa nula, nenhuma espera) não mudam nada
  const vazio = { ...sem, pausa: undefined, esperas: [] } as unknown as EstadoPainel;
  for (const preset of PRESETS_T18) for (const largura of [44, 60, 72, 80, 120]) for (const orcamento of [undefined, 3, 7, 12]) {
    const o = { preset, largura, ...(orcamento === undefined ? {} : { orcamento }) };
    assert.deepEqual(cru(vazio, o), cru(sem, o), `${preset} ${largura} ${orcamento}`);
  }
  // uma entrega que nunca foi pausada nem esperou: o diário com `loop.pausa` antigo (comando do dono) não vira PAUSADO
  const antigo = proj(P(...IDS), [...itens, e(60, 'loop.pausa', { estado: 'pausado' }), e(61, 'loop.pausa', { estado: 'retomado' })]);
  assert.equal(Object.hasOwn(antigo, 'pausa'), false);
  assert.ok(!cru(antigo).some(novaT18));
  // os goldens do projeto: o estado fixo `em-voo-7-12` desenha o texto gravado (a leitura do arquivo, não do render)
  for (const preset of PRESETS_T18) for (const largura of [44, 60, 72, 80]) {
    const golden = readFileSync(new URL(`./painel-golden/${preset}-${largura}.txt`, import.meta.url), 'utf8');
    assert.equal(`${paraTexto(renderPainel(ESTADOS_T18['em-voo-7-12'], { preset, tema: 'mono', narracao: true, largura }), 'mono')}\n`, golden, `${preset}-${largura}`);
  }
});
