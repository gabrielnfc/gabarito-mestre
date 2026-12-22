/**
 * Dez `EstadoPainel` fixos e nomeados (E4, T1) para os testes de render (T4 a T6) e os goldens (T12). Dado, não projeção: cada um é montado à mão
 * no formato que `projetarPainel` (T2) produz, com o pacote Terra Média. `base()` devolve um objeto novo a cada chamada (nenhum estado compartilha referência).
 * Nomes de pessoa são os do pacote de fábrica Terra Média (T3 cria o JSON); o líder é GANDALF e o sábio, ELROND.
 */

import { colunas } from '../../src/painel-largura.ts';
import type { EstadoComTopo } from '../../src/painel-texto.ts';
import type { Acao, AgentePainel, CorTema, EstadoPainel, EstadoTask, GlifoTask, MotivoParar, TaskPainel } from '../../src/tipos.ts';

export const NOMES_ESTADOS = [
  'vazio', 'em-voo-7-12', 'emenda-aberta', 'pausado', 'parou-teto', 'parou-diario', 'concluir-release', 'deploy-devolvido', 'spec-aguardando', 'sem-limites-sem-uso',
] as const;
export type NomeEstado = (typeof NOMES_ESTADOS)[number];

const GLIFO_FIXO: Partial<Record<EstadoTask, GlifoTask>> = { integrada: '✓', pendente: '○', no_teto: '✗' };

/** `●` com agente vivo, `◐` aguardando outro papel (B3); os estados fixos ignoram `vivo`. */
function task(id: string, estado: EstadoTask, extra: Partial<TaskPainel> & { vivo?: boolean } = {}): TaskPainel {
  const { vivo = true, ...resto } = extra;
  return { id, titulo: `Task ${id}`, estado, glifo: GLIFO_FIXO[estado] ?? (vivo ? '●' : '◐'), deps: [], ...resto };
}

function tasksDe(feitas: number, total: number, emVoo: TaskPainel[] = [], fila: TaskPainel[] = []): TaskPainel[] {
  const integradas = Array.from({ length: feitas }, (_, i) => task(`T${i + 1}`, 'integrada'));
  const resto = [...emVoo, ...fila];
  if (feitas + resto.length !== total) throw new Error(`fixture incoerente: ${feitas} + ${resto.length} ≠ ${total}`);
  return [...integradas, ...resto];
}

function planoDe(tasks: TaskPainel[], extra: Partial<EstadoPainel['plano']> = {}): EstadoPainel['plano'] {
  const feitas = tasks.filter((t) => t.estado === 'integrada').length;
  const total = tasks.length;
  return { tasks, feitas, total, pct: total === 0 ? 0 : Math.round((feitas / total) * 100), eta: null, rodadaMedia: null, medianaS: null, ...extra };
}

const ACOES_TETO = (t: string): Acao[] => [
  { rotulo: 'aprovar', comando: `/gabarito-mestre:liberar ${t}` },
  { rotulo: 'recusar: deixe a task parada e emende a spec', comando: null },
];

function base(): EstadoPainel {
  return {
    id: 'GM-12', titulo: 'E4 Painel', pacote: 'Terra Média',
    plano: planoDe([]),
    equipe: {
      lider: { nome: 'GANDALF', modelo: 'opus', ctx: 36, x: 50, tok: 412_000, h5: 42, d7: 18, narrativa: 'esperando o loop' },
      agentes: [], vivos: 0, revisoresAguardando: [],
      sombra: { nome: 'ELROND', modelo: 'opus', decisoes: 0, ultima: null },
    },
    parado: false, parar: null, depende: [], atencao: [], historico: [], ocultos: 0,
    rodape: { ci: { verde: null, execucoesHoje: 0 }, prod: { leituras: 0, alteracoes: 0 }, politica: 'continua' },
    notificacao: null, qualidade: { rodadaMedia: null, mortas: null },
  };
}

function agente(nome: string, papel: AgentePainel['papel'], taskId: string, estadoTask: EstadoTask, extra: Partial<AgentePainel> = {}): AgentePainel {
  return { nome, papel, task: taskId, estadoTask, modelo: 'sonnet', ctxPct: 31, ctxTok: 62_000, tok: 118_000, desdeS: 540, cor: 'claude', vivo: true, ...extra };
}

function parou(motivo: MotivoParar, texto: string, acoes: Acao[], emVoo: string[], alteracoes: number): NonNullable<EstadoPainel['parar']> {
  return { motivo, texto, acoes, hora: '14:07', chave: 'parar:s1:7', emVoo, alteracoes };
}

function emVoo712(): EstadoPainel {
  const e = base();
  const tasks = tasksDe(7, 12, [
    task('T8', 'implementando', { nome: 'GIMLI', papel: 'implementador', modelo: 'sonnet', desdeS: 540 }),
    task('T9', 'em_revisao', { nome: 'LEGOLAS', papel: 'revisor', modelo: 'opus', desdeS: 210 }),
    task('T10', 'concluida', { vivo: false }),
  ], [
    task('T11', 'pendente', { deps: ['T8'] }),
    task('T12', 'pendente', { deps: ['T9', 'T10'] }),
  ]);
  e.plano = planoDe(tasks, { eta: { hora: '17:42', restanteS: 4_320, maisMenosS: 540, n: 7 }, rodadaMedia: 1.4, medianaS: 1_080 });
  e.equipe.agentes = [
    agente('GIMLI', 'implementador', 'T8', 'implementando', { desdeS: 540 }),
    agente('LEGOLAS', 'revisor', 'T9', 'em_revisao', { modelo: 'opus', ctxPct: 18, ctxTok: 36_000, tok: 54_000, desdeS: 210, cor: 'suggestion' }),
  ];
  e.equipe.vivos = 2;
  e.equipe.revisoresAguardando = [{ nome: null, task: 'T10', mutacoesHoje: 14, mortasHoje: 14 }];
  e.equipe.sombra = { nome: 'ELROND', modelo: 'opus', decisoes: 3, ultima: { seq: 41, resposta: 'seguir com a forma opcional', fonte: 'spec:164' } };
  e.atencao = ['T9 na 2ª rodada de review', 'loop segue em T8 T9 T10'];
  e.historico = [
    { glifo: '✓', texto: 'LEGOLAS aprovou T7 · 18 min', hora: '14:02', cor: 'success' },
    { glifo: '▶', texto: 'despachou LEGOLAS em T9', hora: '13:58', cor: 'success' },
    { glifo: '◆', texto: 'ELROND decidiu #41 · seguir com a forma opcional', hora: '13:40', cor: 'planMode' },
  ];
  e.ocultos = 9;
  e.rodape = { ci: { verde: true, execucoesHoje: 4 }, prod: { leituras: 2, alteracoes: 0 }, politica: 'janela [seg ter qua qui sex]' };
  e.qualidade = { rodadaMedia: 1.4, mortas: 61 };
  return e;
}

function emendaAberta(): EstadoPainel {
  const e = emVoo712();
  e.depende = [{
    nivel: 'dono', motivo: 'emenda #3 em REQ-PNL-5 aguarda você',
    acoes: [{ rotulo: 'aprovar', comando: '/gabarito-mestre:emenda aprovar 3' }, { rotulo: 'rejeitar', comando: '/gabarito-mestre:emenda rejeitar 3' }],
  }];
  return e;
}

function pausado(): EstadoPainel {
  const e = emVoo712();
  e.parado = true;
  e.depende = [{ nivel: 'dono', motivo: 'loop pausado', acoes: [{ rotulo: 'retomar', comando: '/gabarito retomar' }] }];
  e.equipe.lider.narrativa = 'pausado, nada novo é despachado';
  return e;
}

function parouTeto(): EstadoPainel {
  const e = emVoo712();
  const p = parou('teto_rodadas', 'teto de rodadas de review em T9', ACOES_TETO('T9'), ['T8'], 0);
  e.parado = true;
  e.parar = p;
  e.depende = [{ nivel: 'parar', motivo: p.texto, acoes: p.acoes }];
  e.notificacao = { hora: '14:07' };
  e.historico = [{ glifo: '■', texto: 'PAROU · teto de rodadas de review em T9', hora: '14:07', cor: 'error' }, ...e.historico];
  return e;
}

function parouDiario(): EstadoPainel {
  const e = base();
  const acoes: Acao[] = [{ rotulo: 'confira o diário; nada segue até ele ser válido', comando: null }];
  const p = parou('diario_invalido', 'diário fora da tabela de transições', acoes, [], 2);
  // 4 de 6 = 66,67 %: com 67 o arredondamento é por `round`, não por `floor`
  e.plano = planoDe(tasksDe(4, 6, [task('T5', 'implementando', { nome: 'GIMLI', papel: 'implementador', desdeS: 90 })], [task('T6', 'pendente', { deps: ['T5'] })]));
  e.parado = true;
  e.parar = p;
  e.depende = [{ nivel: 'parar', motivo: p.texto, acoes }];
  e.notificacao = null; // sem mod a linha é omitida (spec REQ-PNL-3)
  e.rodape.prod = { leituras: 1, alteracoes: 2 };
  return e;
}

function concluirRelease(): EstadoPainel {
  const e = base();
  e.plano = planoDe(tasksDe(12, 12), { eta: { hora: '18:20', restanteS: 0, maisMenosS: 0, n: 12 }, rodadaMedia: 1.3, medianaS: 1_020 });
  e.depende = [{ nivel: 'dono', motivo: 'merge da release para main', acoes: [{ rotulo: 'faça o merge da release', comando: null }] }];
  e.rodape = { ci: { verde: true, execucoesHoje: 6 }, prod: { leituras: 3, alteracoes: 0 }, politica: 'continua' };
  e.qualidade = { rodadaMedia: 1.3, mortas: 118 };
  e.historico = [{ glifo: '✓', texto: 'T12 integrada · 9 mutações mortas', hora: '18:19', cor: 'success' }];
  return e;
}

function deployDevolvido(): EstadoPainel {
  const e = concluirRelease();
  e.depende = [{
    nivel: 'dono', motivo: 'deploy devolvido ao dono: executar negado no modo auto',
    acoes: [{ rotulo: 'subir a entrega', comando: 'node <plugin>/gates/scripts/entrega.mjs executar --entrega GM-12' }],
  }];
  e.historico = [{ glifo: '◆', texto: 'deploy devolvido ao dono · executar negado no modo auto', hora: '18:21', cor: 'warning' }, ...e.historico];
  return e;
}

function specAguardando(): EstadoPainel {
  const e = base();
  e.plano = planoDe(tasksDe(0, 3, [], [task('T1', 'pendente'), task('T2', 'pendente', { deps: ['T1'] }), task('T3', 'pendente', { deps: ['T2'] })]));
  e.depende = [{ nivel: 'dono', motivo: 'spec aguardando aprovação', acoes: [{ rotulo: 'aprovar a spec', comando: '/gabarito-mestre:aprovar' }] }];
  return e;
}

function semLimitesSemUso(): EstadoPainel {
  const e = emVoo712();
  e.equipe.lider = { ...e.equipe.lider, modelo: null, ctx: null, tok: null, h5: null, d7: null };
  e.equipe.agentes = e.equipe.agentes.map((a) => ({ ...a, modelo: null, ctxPct: null, ctxTok: null, tok: null }));
  e.equipe.sombra = { ...e.equipe.sombra, modelo: null };
  e.rodape.ci = { verde: null, execucoesHoje: 0 };
  e.plano.eta = null;
  e.plano.rodadaMedia = null; // o mesmo valor nos dois campos (painel.ts:504/516)
  e.qualidade = { rodadaMedia: null, mortas: null };
  return e;
}

export const ESTADOS: Record<NomeEstado, EstadoPainel> = {
  'vazio': base(),
  'em-voo-7-12': emVoo712(),
  'emenda-aberta': emendaAberta(),
  'pausado': pausado(),
  'parou-teto': parouTeto(),
  'parou-diario': parouDiario(),
  'concluir-release': concluirRelease(),
  'deploy-devolvido': deployDevolvido(),
  'spec-aguardando': specAguardando(),
  'sem-limites-sem-uso': semLimitesSemUso(),
};

// ───────────────────────────── extras (T4c, D-R5) ─────────────────────────────
// Fora dos 10 acima: a propriedade de T12 fixa esses 10 (spec:224). Cada extra cobre um caso de borda que os render (T5, T6) precisam provar.

export const NOMES_EXTRAS = [
  'sem-mod', 'sem-agente', 'sem-task', 'pct-so-tokens', 'eta-outro-dia', 'no-teto', 'titulos-hostis', 'numeros-corrompidos', 'historico-cheio', 'zeros',
] as const;
export type NomeExtra = (typeof NOMES_EXTRAS)[number];

function semMod(): EstadoPainel {
  const e = emVoo712();
  e.equipe.agentes = [];
  e.equipe.vivos = null;
  return e;
}

/** T8 `implementando` sem agente de papel compatível: `◌ sem agente` (glifo `◐`, `vivo: false`). */
function semAgente(): EstadoPainel {
  const e = base();
  e.plano = planoDe(tasksDe(0, 2, [task('T8', 'implementando', { nome: 'GIMLI', papel: 'implementador', desdeS: 300, vivo: false })], [task('T9', 'pendente', { deps: ['T8'] })]));
  e.equipe.agentes = [agente('GIMLI', 'implementador', 'T8', 'implementando', { vivo: false, ctxPct: null, ctxTok: null, tok: null, desdeS: 300 })];
  e.equipe.vivos = 0;
  return e;
}

/** Vivo que não casa com task do plano: `nome`, `papel` e `task` ausentes (o render escreve `sem task`). */
function semTask(): EstadoPainel {
  const e = emVoo712();
  e.equipe.agentes.push({ nome: null, papel: null, estadoTask: null, modelo: 'sonnet', ctxPct: 12, ctxTok: 24_000, tok: 30_000, desdeS: null, cor: 'inactive', vivo: true });
  e.equipe.vivos = 3;
  return e;
}

/** Só tokens do contexto: sem janela conhecida o `%` é `null` e o render desenha `88k` sem barra. */
function pctSoTokens(): EstadoPainel {
  const e = emVoo712();
  e.equipe.agentes = e.equipe.agentes.map((a) => ({ ...a, ctxPct: null, ctxTok: 88_000 }));
  return e;
}

function etaOutroDia(): EstadoPainel {
  const e = emVoo712();
  e.plano.eta = { hora: '10/11 09:00', restanteS: 54_000, maisMenosS: 540, n: 7 };
  return e;
}

function noTeto(): EstadoPainel {
  const e = emVoo712();
  e.plano.tasks = e.plano.tasks.map((t) => (t.id === 'T9' ? task('T9', 'no_teto') : t));
  e.equipe.agentes = e.equipe.agentes.filter((a) => a.task !== 'T9');
  e.equipe.vivos = 1;
  return e;
}

/** Título de 40 colunas com CJK, emoji ZWJ e sequência de escape; id de 10 caracteres. */
function titulosHostis(): EstadoPainel {
  const e = emVoo712();
  const cru = '漢字漢字👨\u200d👩\u200d👧\x1b[2J';
  const titulo = cru + 'x'.repeat(40 - colunas(cru));
  e.id = 'GM-12-ABCD';
  e.titulo = titulo;
  e.plano.tasks = e.plano.tasks.map((t) => ({ ...t, titulo }));
  return e;
}

function numerosCorrompidos(): EstadoPainel {
  const e = emVoo712();
  e.equipe.agentes[0] = { ...e.equipe.agentes[0], ctxPct: NaN, tok: -1, desdeS: Infinity };
  e.plano.pct = NaN;
  return e;
}

function historicoCheio(): EstadoPainel {
  const e = emVoo712();
  const glifos: [string, CorTema][] = [['✓', 'success'], ['▶', 'success'], ['◆', 'planMode'], ['■', 'error'], ['●', 'warning']];
  e.historico = Array.from({ length: 20 }, (_, i) => {
    const [glifo, cor] = glifos[i % glifos.length];
    const minutos = 14 * 60 + 2 - i * 3;
    const hora = i === 19 ? '08/11 23:50' : `${String(Math.floor(minutos / 60)).padStart(2, '0')}:${String(minutos % 60).padStart(2, '0')}`;
    return { glifo, texto: `evento ${i + 1} do histórico`, hora, cor };
  });
  e.ocultos = 5;
  return e;
}

/** Zero é zero, nunca ausente: o render escreve `0`, não omite nem escreve `—`. */
function zeros(): EstadoPainel {
  const e = emVoo712();
  e.equipe.lider = { ...e.equipe.lider, h5: 0, tok: 0 };
  e.equipe.agentes = e.equipe.agentes.map((a) => ({ ...a, tok: 0 }));
  e.equipe.revisoresAguardando = [{ nome: null, task: 'T10', mutacoesHoje: 0, mortasHoje: 0 }];
  e.rodape.ci = { verde: true, execucoesHoje: 0 };
  // a projeção real grava o MESMO valor nos dois (painel.ts:504/516): plano.rodadaMedia e qualidade.rodadaMedia nunca diferem
  e.plano.rodadaMedia = 1;
  e.qualidade = { rodadaMedia: 1, mortas: 0 };
  return e;
}

/**
 * GM-32 T18 (REQ-GRD-3): a pausa do ORQUESTRADOR como `projetarPainel` a produz: `pausa` com quem, motivo e idade, e nenhum item `loop pausado` em "depende de você".
 * (O fixo `pausado` segue sendo a pausa sem autor, do dono, no formato de antes.)
 */
function pausadoOrquestrador(): EstadoPainel {
  const e: EstadoComTopo = emVoo712();
  e.pausa = { autor: 'orquestrador', motivo: 'esperando a Sombra', idade: 'há 12 min' };
  e.parado = true;
  e.equipe.lider.narrativa = 'pausado, nada novo é despachado';
  return e;
}

/** GM-32 T18 (REQ-ESP-1): duas esperas declaradas vigentes, como `projetarPainel` as produz (pelo prazo mais próximo, prazo em hora local). */
function aguardando(): EstadoPainel {
  const e: EstadoComTopo = emVoo712();
  e.esperas = [{ motivo: 'recurso', ref: 'banco:piloto4', ate: '15:20' }, { motivo: 'suite_longa', ref: 'gates', ate: '15:30', task: 'T9' }];
  return e;
}

export const EXTRAS: Record<NomeExtra, EstadoPainel> = {


  'sem-mod': semMod(),
  'sem-agente': semAgente(),
  'sem-task': semTask(),
  'pct-so-tokens': pctSoTokens(),
  'eta-outro-dia': etaOutroDia(),
  'no-teto': noTeto(),
  'titulos-hostis': titulosHostis(),
  'numeros-corrompidos': numerosCorrompidos(),
  'historico-cheio': historicoCheio(),
  'zeros': zeros(),
};

/** GM-32 T18: estados fixos do topo novo, fora de `EXTRAS` (o teste de `painel-formato` fixa os 10 extras, em ordem). */
export const TOPO_T18: Record<'pausado-orquestrador' | 'aguardando', EstadoPainel> = {
  'pausado-orquestrador': pausadoOrquestrador(),
  'aguardando': aguardando(),
};
