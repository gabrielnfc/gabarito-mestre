/**
 * Painel (E4, GM-12): núcleo puro. `projetarPainel(plano, eventos, entrada)` ⇒ `EstadoPainel` (T2) e o despacho do render por preset (T1).
 * Puro: relógio só por `entrada.agoraMs`, fuso só por `entrada.fuso` (via `painel-hora`); sem `fs`, `process` nem `Date.now()`.
 * O fecho de imports não tem `node:*` (o mod carrega o `dist/`): o cronômetro das durações e a contagem de consultas da Sombra vêm de
 * `diario-puro.ts`, a MESMA implementação que `diario.ts` e `sombra.ts` reexportam (sem cópia); o teste `duracoes-igual-ao-diario` prova a fiação.
 * Decisões: `.superpowers/sdd/2026-11-09-e4-painel/sombra-p1a.md` §0 (D-A a D-C) e "Task 2".
 */

import { pontaDaSpec, projetarEmendas, rotuloDaAncora, shaAceito } from './emenda.ts';
import { cmp, contarConsultas, duracoes, EM_TRABALHO, mediana, projetarDecisoes } from './diario-puro.ts';
import { dependeDe, loopDesligado, loteDoDono, viradaDoDono } from './depende.ts';
import { origemDe } from './origem.ts';
import { emendaDaDuvida } from './fila.ts';
import type { ItemFila } from './fila.ts';
import { loteRecomendadas, perguntasAbertas } from './perguntas.ts';
import type { Pergunta } from './perguntas.ts';
import { leituraPropria, noTeto, pousoPendente, xDe, type Medicao } from './pouso-pendente.ts';
import { pedidoDeClear } from './pouso.ts';
import { encerramentoDe, trilhaDe } from './trilha.ts';
import type { FatosTrilha, Trilha } from './trilha.ts';
import { esperasVigentes, estadoDe, estadosPorTask, ordenar, proximaAcao, sombraDecideOTeto, tasksInvalidas, TIPOS_DE_PROGRESSO, TIPOS_DE_TASK } from './loop.ts';
import type { EstadoTask, SituacaoDona } from './loop.ts';
import { formaInvalida } from './formas.ts';
import { comProjetoAcima, renderBlocos, renderEsquadrao } from './painel-esquadrao.ts';
import { historicoDe } from './painel-texto.ts';
import type { EsperaDoPainel, PausaDoPainel } from './painel-texto.ts';
import { renderExecutivo } from './painel-executivo.ts';
import { cortar } from './painel-largura.ts';
import { chaveDoPar, higienizarDescricao, integrandoDe, nomesPorPapel, projetarEquipe, resolverAtivos, rotuloDoShell } from './painel-equipe.ts';
import type { AtivosDaEquipe } from './painel-equipe.ts';
import { dataCivil, fusoValido, horaLocal } from './painel-hora.ts';
import type { Acao, AcaoLoop, AgenteAgora, EntradaPainel, Entregue, EstadoPainel, Evento, GlifoTask, ItemDepende, ItemRecente, Linha, MotivoParar, OpcoesRender, Papel, PapelPainel, Plano, Proxima, QuemPainel, Sinais, TaskPainel } from './tipos.ts';

/** Despacha para o render do preset. Preset desconhecido não vira sucesso: lança (quem chama é o CLI, que já validou a flag). */
export function renderPainel(e: EstadoPainel, o: OpcoesRender): Linha[] {
  // GM-14 T17: estado novo (projetado com `fatos`) ⇒ um renderizador só, os 5 blocos; o executivo é o mesmo sem lúdico (FIEL-12)
  if (e !== null && typeof e === 'object' && e.modo !== undefined && (o?.preset === 'esquadrao' || o?.preset === 'executivo')) {
    const l = linhaEntregue(e, o);
    return l !== null ? comProjetoAcima(e, typeof o?.largura === 'number' && Number.isFinite(o.largura) && o.largura >= 1 ? Math.floor(o.largura) : 80, [l]) : renderBlocos(e, o);
  }
  if (o.preset === 'esquadrao') return renderEsquadrao(e, o);
  if (o.preset === 'executivo') return renderExecutivo(e, o);
  throw new RangeError(`preset desconhecido: ${String(o.preset)} (esquadrao | executivo)`);
}

/**
 * GM-15 T8 (REQ-ENT-1 d i): com a entrega encerrada e nada vivo nem pendente além dela, o painel é 1 linha: "<ID> entregue (versão X.Y.Z)" e a próxima
 * (o botão "seguir" vive em `estado.proxima.acoes`). Agente vivo ou item que não é da entrega (fonte que falhou) ⇒ `null` e os blocos de sempre.
 */
function linhaEntregue(e: EstadoPainel, o: OpcoesRender): Linha | null {
  const ent = e.entregue;
  if (ent === null || ent === undefined || typeof ent.id !== 'string' || !ID_ENTREGUE.test(ent.id)) return null;
  const p = e.proxima;
  const daProxima = p !== null && p !== undefined && typeof p.texto === 'string' ? motivoDaProxima(p.texto) : null;
  // r1 MAJOR-2: o que não é da entrega e ficou no estado (pergunta, ATENÇÃO do `_sem-id`; no DEPENDE o PAROU, o /clear da sessão, fonte que falhou) ⇒ os blocos
  if ((e.agora?.agentes?.length ?? 0) > 0 || (e.agora?.segundoPlano?.length ?? 0) > 0 || ehObj(e.pergunta)
    || (Array.isArray(e.atencao) && e.atencao.length > 0)
    || (Array.isArray(e.depende) && e.depende.some((i) => i?.motivo !== NADA && i?.motivo !== daProxima))) return null;
  const w = typeof o?.largura === 'number' && Number.isFinite(o.largura) && o.largura >= 1 ? Math.floor(o.largura) : 80;
  const versao = typeof ent.versao === 'string' && VERSAO_RE.test(ent.versao) ? ` (versão ${ent.versao})` : '';
  const prox = p === null || p === undefined || typeof p.texto !== 'string' || p.texto === '' ? ''
    : p.tipo === 'nenhuma' ? ` · ${p.texto}` : ` · próxima: ${p.texto}`;
  // com o botão "seguir" a linha é item do dono (`◆ `): é a marca que o mod lê para pôr nela os botões do 1º item do DEPENDE (o da próxima)
  const comBotao = daProxima !== null && Array.isArray(p?.acoes) && p.acoes.length > 0 && Array.isArray(e.depende) && e.depende.some((i) => i?.motivo === daProxima);
  return [{ texto: cortar(`${comBotao ? '◆ ' : ''}GABARITO · ${ent.id} entregue${versao}${prox}`, w), cor: comBotao ? 'warning' : 'inactive' }];
}
/** GM-15 T36 (emenda 25 m.4): o motivo do "?" da spec quando o dono reverteu emenda já aplicada (o texto segue no arquivo). */
export const motivoSpecDivergente = (seq: number): string => `texto da emenda ${seq} revertida ainda na spec`;
const IDX_SPEC = 1; // a célula "spec" da trilha (`trilha.ts`, IDX.spec)
export function comSpecDivergente(trilha: Trilha, eventos: Evento[]): Trilha {
  if (!trilha.identificada || trilha.marcas[IDX_SPEC] !== '✓') return trilha;
  const d = pontaDaSpec(eventos).divergente;
  if (d === null) return trilha;
  const marcas = [...trilha.marcas];
  const motivos = [...trilha.motivos];
  marcas[IDX_SPEC] = '?';
  motivos[IDX_SPEC] = motivoSpecDivergente(d.seq);
  return { ...trilha, marcas, motivos };
}

/** GM-15 T8 (review r1 MAJOR-1): o item do DEPENDE que leva o botão "seguir" da próxima entrega. Não é item da entrega encerrada: é a oferta da próxima. */
export const motivoDaProxima = (texto: string): string => `próxima entrega: ${texto}`;
const ID_ENTREGUE = /^[A-Za-z0-9-]{1,40}$/;
/** X.Y.Z com pré-release opcional, a MESMA forma que `formas.ts` (SEMVER_RE) aceita no `entrega.encerrada`: a versão aparece inteira ou não aparece. */
const VERSAO_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

/**
 * GM-15 T8 (REQ-ENT-1 c, d): a entrega `id` com `entrega.encerrada` vigente (regra única `encerramentoDe`) ⇒ `{id, versao}`; senão `null`. `versao` = a do
 * encerramento INTEIRA (pré-release incluída, sem o `v`: "v2.1.0-alpha.2" ⇒ "2.1.0-alpha.2", nunca "2.1.0"); sem ela, `null` (r1 MAJOR-3): o `fato.medido
 * release` é o último release do repo, sem amarra ao PR nem ao `mergeado_em`, então não diz a versão desta entrega. Puro, nunca lança.
 */
export function entregueDe(eventos: Evento[] | null, id: string | null): Entregue | null {
  if (typeof id !== 'string' || !ID_ENTREGUE.test(id) || !Array.isArray(eventos)) return null;
  const enc = encerramentoDe(eventos, id);
  if (!enc.encerrada || enc.primeira === null) return null;
  const v = typeof enc.primeira.versao === 'string' ? enc.primeira.versao.trim().replace(/^v/, '') : '';
  return { id, versao: VERSAO_RE.test(v) ? v : null };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Tabela do PAROU (REQ-PNL-3, B7): texto e ações fixos por motivo, só comandos que existem. `<task>` é preenchido na projeção.

const MARCA_TASK = '<task>';
/**
 * A tabela da REQ-PNL-3, reescrita em linguagem natural (GM-14 T17, REQ-LNG-1): texto e rótulo sem comando, sem marca técnica e sem palavra que é
 * tipo de evento ou motivo de parada; o comando só vive em `Acao.comando` (o botão). `<task>` só em `teto_rodadas`.
 */
export const TABELA_PARAR: Record<MotivoParar, { texto: string; acoes: Acao[] }> = {
  teto_rodadas: {
    texto: `teto de rodadas de review em ${MARCA_TASK}`,
    acoes: [{ rotulo: 'aprovar', comando: `/gabarito-mestre:liberar ${MARCA_TASK}` }, { rotulo: 'recusar: deixe a task parada e emende a spec', comando: null }],
  },
  ci_vermelho: { texto: 'CI vermelho 2× depois da última integração', acoes: [{ rotulo: 'veja o CI, corrija ou peça a correção, e diga ao loop para seguir', comando: null }] },
  teto_tokens: { texto: 'teto de tokens da entrega', acoes: [{ rotulo: 'aumente o teto de tokens nas configurações ou encerre a entrega', comando: null }] },
  sem_pouso: { texto: 'o pouso automático falhou', acoes: [{ rotulo: 'digite uma mensagem para retomar pelo diário', comando: null }] },
  sem_progresso: { texto: '3 paradas sem progresso', acoes: [{ rotulo: 'leia o diário e diga ao loop o que fazer', comando: null }] },
  diario_invalido: { texto: 'diário fora da tabela de transições', acoes: [{ rotulo: 'confira o diário; nada segue até ele ser válido', comando: null }] },
  nao_conseguiu: { texto: 'sem próxima ação e sem agente vivo', acoes: [{ rotulo: 'leia o diário e diga ao loop o que fazer', comando: null }] },
  smoke: { texto: 'a verificação em produção falhou e a versão anterior voltou', acoes: [{ rotulo: 'confira produção e a causa antes de nova entrega', comando: null }] },
  rollback: { texto: 'a volta à versão anterior falhou: produção em estado desconhecido', acoes: [{ rotulo: 'aja em produção agora', comando: null }] },
  janela_ausente: { texto: 'entrega exige produção sem janela ou comandos', acoes: [{ rotulo: 'declare a janela e os comandos de entrega na configuração de origem', comando: null }] },
  // GM-23 T5 (REQ-TETO-4, S17, MINOR 1 da Sombra): a regra de segurança barrou o agente; não é agente morto e o dono não tem comando aqui (o orquestrador assume a parte barrada)
  bloqueio_guarda: { texto: 'uma regra de segurança barrou o agente desta tarefa', acoes: [{ rotulo: 'se barrou a correção, a decisão é do dono: reescrever o comando, adiar ou cortar a tarefa; se barrou a implementação, o orquestrador assume a parte barrada', comando: null }] },
};

const ehMotivo = (x: unknown): x is MotivoParar => typeof x === 'string' && Object.hasOwn(TABELA_PARAR, x);

/**
 * Linha da tabela já com a task. O comando só é montado com `task` que o chamador provou ser id do plano; sem task, a ação de liberar
 * vira instrução sem comando (nunca `<task>` literal nem texto do diário num comando).
 */
function linhaDaTabela(motivo: MotivoParar, task: string | null): { texto: string; acoes: Acao[] } {
  const { texto, acoes } = TABELA_PARAR[motivo];
  if (motivo !== 'teto_rodadas') return { texto, acoes: acoes.map((a) => ({ ...a })) };
  if (task === null) {
    return {
      texto: texto.replace(` em ${MARCA_TASK}`, ''),
      acoes: acoes.map((a, i) => (i === 0 ? { rotulo: 'liberar: task não identificada; leia o diário', comando: null } : { ...a })),
    };
  }
  return {
    texto: texto.replace(MARCA_TASK, task),
    acoes: acoes.map((a) => ({ rotulo: a.rotulo, comando: a.comando === null ? null : a.comando.replace(MARCA_TASK, task) })),
  };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Utilitários

const ehObj = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === 'object' && !Array.isArray(x);
const dadosDe = (ev: unknown): Record<string, unknown> => (ehObj(ev) && ehObj(ev.dados) ? ev.dados : {});
const tipoDe = (ev: unknown): string | null => (ehObj(ev) && typeof ev.tipo === 'string' ? ev.tipo : null);
const msDe = (ev: unknown): number => (ehObj(ev) && typeof ev.ts === 'string' ? Date.parse(ev.ts) : Number.NaN);
const DIAS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'];
const EM_VOO: readonly EstadoTask[] = ['implementando', 'em_revisao', 'corrigindo'];
const PAPEL_DO_ESTADO: Partial<Record<EstadoTask, Papel>> = { implementando: 'implementador', corrigindo: 'correcao', em_revisao: 'revisor' };
const SEGUNDA_RODADA: readonly EstadoTask[] = ['reprovada', 'corrigindo', 'concluida', 'em_revisao'];
const TIPOS_TASK: ReadonlySet<string> = new Set(TIPOS_DE_TASK);
/** Fim do Parar vigente: o progresso do loop e o início de uma entrega (sombra-p1a.md, "Parar vigente"). `jaParou` não serve: `sessao.inicio` o apaga. */
const LIMPA_PARAR: ReadonlySet<string> = new Set([...TIPOS_DE_PROGRESSO.filter((t) => t !== 'aprendizado' && t !== 'aprendizado.nada'), 'entrega.inicio']);
const SINAIS_NEUTROS: Sinais = { slots: 0, percent: null, x: 50, pausado: false, vivos: 0, tokens: null, tetoTokens: null, podePousar: false };

/**
 * GM-23 T9 (REQ-PLN-2, #58, S19, emenda 9): a contenda de uma task com tasks de OUTRAS entregas (`serial_com: ["<ENTREGA>:<task>"]`). A regra ÚNICA, pura (sem disco):
 * `loop.mjs proxima`, o hook Stop e o painel a usam; quem lê os diários alheios (só leitura) é o adaptador de cada um e entrega `LeituraOutra`.
 * Task `task.iniciada` sem `task.integrada` nem `task.fora` depois ⇒ em voo (espera); diário ILEGÍVEL (ou fora de ordem) ⇒ falha fechada (espera);
 * diário AUSENTE ⇒ despacha, com aviso para conferir o id (S19). Nunca iniciada, integrada ou fora ⇒ livre.
 */
export type LeituraOutra = { ausente: true } | { ilegivel: string } | { eventos: Evento[] };
export type LeiturasOutras = Record<string, LeituraOutra>;

/** As entregas citadas em `serial_com` pelas tasks do plano (as que o adaptador precisa ler), sem repetição. */
export function entregasEmContenda(plano: Plano): string[] {
  const ents = new Set<string>();
  for (const t of plano.tasks) for (const ref of t.serial_com ?? []) ents.add(ref.split(':')[0]);
  return [...ents];
}

export function contendaDeTask(t: { id: string; serial_com?: string[] }, leituras: LeiturasOutras): { espera: string[]; avisos: string[] } {
  const espera: string[] = [];
  const avisos: string[] = [];
  const ordenados = new Map<string, LeituraOutra>();
  const ler = (ent: string): LeituraOutra => {
    let r = ordenados.get(ent);
    if (r === undefined) {
      const bruta = leituras[ent] ?? { ausente: true as const };
      if ('eventos' in bruta) {
        const ord = ordenar(bruta.eventos);
        r = ord.ok ? { eventos: ord.eventos } : { ilegivel: 'diário fora de ordem' };
      } else r = bruta;
      ordenados.set(ent, r);
    }
    return r;
  };
  for (const ref of t.serial_com ?? []) {
    const [ent, outra] = ref.split(':');
    const d = ler(ent);
    if ('ausente' in d) { avisos.push(`serial_com: entrega ${ent} sem diário; confira o id`); continue; }
    if ('ilegivel' in d) {
      espera.push(`o diário de ${ent} está ilegível (${d.ilegivel}); a ${t.id} não despacha até ele ser corrigido`);
      avisos.push(`serial_com: diário de ${ent} ilegível (${d.ilegivel}); ${t.id} não despacha`);
      continue;
    }
    // A regra única de estado (`estadosPorTask`, a da tabela de transições): iniciada e ainda sem integrar nem fora = qualquer estado fora de pendente/integrada/adiada/cortada.
    const est = estadosPorTask([outra], d.eventos, true);
    const e1 = est.ok ? est.estados.get(outra) : undefined;
    if (!est.ok || e1 === undefined) {
      espera.push(`o diário de ${ent} está ilegível (${est.ok ? `task ${outra} com evento fora da tabela` : 'diário fora da tabela de transições'}); a ${t.id} não despacha até ele ser corrigido`);
      avisos.push(`serial_com: diário de ${ent} ilegível (evento fora da tabela); ${t.id} não despacha`);
      continue;
    }
    if (!['pendente', 'integrada', 'adiada', 'cortada'].includes(e1.estado)) {
      espera.push(`a ${t.id} é serial com ${ref}, iniciada e ainda sem integrar na entrega ${ent}; espere ela integrar`);
      avisos.push(`serial_com: ${ref} em voo`);
    }
  }
  return { espera, avisos };
}

/** `despachar` sem as tasks em contenda com outra entrega (só o início da task, papel `implementador`); os avisos vão para `aviso`. Sem nenhuma que sobre, `esperar contenda_externa`. */
export function tirarContendaExterna(plano: Plano, acao: AcaoLoop, leituras: LeiturasOutras, aviso: string[]): AcaoLoop {
  if (acao.tipo !== 'despachar') return acao;
  const itens: { task: string; papel: Papel }[] = [];
  for (const i of acao.itens) {
    const t = plano.tasks.find((x) => x.id === i.task);
    if (i.papel !== 'implementador' || !Array.isArray(t?.serial_com)) { itens.push(i); continue; }
    const r = contendaDeTask(t, leituras);
    for (const a of r.avisos) if (!aviso.includes(a)) aviso.push(a);
    if (r.espera.length === 0) itens.push(i);
  }
  if (itens.length === acao.itens.length) return acao;
  return itens.length === 0 ? { tipo: 'esperar', motivo: 'contenda_externa' } : { ...acao, itens };
}

/**
 * GM-23 review final r1 MAJOR-1 (emenda 9, REQ-PLN-2): a regra ÚNICA de `proxima`, Stop e painel. Os filtros de despacho saem ANTES do corte de slots: calcula
 * a ação sem corte (capacidade = nº de tasks), aplica `filtro` (o `proxima` passa o de não executáveis, REQ-MIG-1 da GM-21; o Stop e o painel não o têm na fonte),
 * tira as seguradas por `serial_com` e só então corta aos slots reais (`sinais.slots - sinais.vivos`). Cortar antes perderia a task livre atrás da filtrada
 * (`esperar` com task despachável: a parada falsa M28). Sem `leituras` (o mod sem adaptador) a contenda não se aplica.
 * Quando a ação real não é `despachar` (inclusive `esperar sem slot livre`), ela vale como está: os filtros só tiram itens de um despacho.
 */
export function acaoDespachavel(plano: Plano, eventos: Parameters<typeof proximaAcao>[1], sinais: Parameters<typeof proximaAcao>[2], leituras: LeiturasOutras | undefined, aviso: string[], filtro?: (acao: AcaoLoop) => AcaoLoop): AcaoLoop {
  const real = proximaAcao(plano, eventos, sinais);
  if (real.tipo !== 'despachar' || (leituras === undefined && filtro === undefined)) return real;
  const cheia = proximaAcao(plano, eventos, { ...sinais, slots: sinais.vivos + plano.tasks.length });
  const filtrada = filtro === undefined ? cheia : filtro(cheia);
  const semCorte = leituras === undefined ? filtrada : tirarContendaExterna(plano, filtrada, leituras, aviso);
  if (semCorte.tipo !== 'despachar') return semCorte;
  return { ...semCorte, itens: semCorte.itens.slice(0, Math.max(0, sinais.slots - sinais.vivos)) };
}

const taskDe = (ev: unknown): string | null => {
  const t = dadosDe(ev).task;
  return typeof t === 'string' ? t : null;
};

/** Quantil por interpolação linear, tipo 7 (`pos = (n − 1)·q`). `xs` ordenado e não vazio. */
function quantil(xs: number[], q: number): number {
  const pos = (xs.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.min(lo + 1, xs.length - 1);
  return xs[lo] + (pos - lo) * (xs[hi] - xs[lo]);
}

/**
 * `p`: o maior nº de tasks simultaneamente em `EM_TRABALHO` (inclui `concluida`, o mesmo conjunto do cronômetro) ao varrer os eventos de task
 * por `(ts, sessao, seq)`; o estado de cada task só sai de `estadoDe`. Task cuja sequência `estadoDe` recusa não conta. Mínimo 1.
 */
function paralelismo(eventos: Evento[]): number {
  const alvo = eventos.filter((ev) => ehObj(ev) && TIPOS_TASK.has(String(ev.tipo)) && taskDe(ev) !== null && Number.isFinite(msDe(ev)));
  alvo.sort((a, b) => msDe(a) - msDe(b) || cmp(String(a.sessao), String(b.sessao)) || Number(a.seq) - Number(b.seq));
  const filas = new Map<string, Evento[]>();
  const trabalhando = new Set<string>();
  let pico = 1;
  for (const ev of alvo) {
    const id = taskDe(ev) as string;
    const fila = filas.get(id) ?? [];
    fila.push(ev);
    filas.set(id, fila);
    const r = estadoDe(fila);
    if (!('invalido' in r) && EM_TRABALHO.has(r.estado)) trabalhando.add(id);
    else trabalhando.delete(id);
    pico = Math.max(pico, trabalhando.size);
  }
  return pico;
}

/**
 * Ocupação (GM-15 T30, D-G2): da 1ª task iniciada até `agoraMs`, a fração do relógio com ao menos uma task em `EM_TRABALHO`. O tempo parado (noite,
 * `loop.parar`, espera do dono) é o que faz a previsão pelo tempo de trabalho errar para menos; o restante é dividido por esta fração (piso 0,1).
 * `null` sem o que medir (menos de 1 min de relógio ou diário sem task).
 */
export function ocupacaoDe(eventos: Evento[], agoraMs: number): number | null {
  const alvo = eventos.filter((ev) => ehObj(ev) && TIPOS_TASK.has(String(ev.tipo)) && taskDe(ev) !== null && Number.isFinite(msDe(ev)) && msDe(ev) <= agoraMs);
  alvo.sort((a, b) => msDe(a) - msDe(b) || cmp(String(a.sessao), String(b.sessao)) || Number(a.seq) - Number(b.seq));
  if (alvo.length === 0) return null;
  const filas = new Map<string, Evento[]>();
  const trabalhando = new Set<string>();
  let ativo = 0;
  let desde: number | null = null;
  const inicio = msDe(alvo[0]);
  for (const ev of alvo) {
    const id = taskDe(ev) as string;
    const fila = filas.get(id) ?? [];
    fila.push(ev);
    filas.set(id, fila);
    const r = estadoDe(fila);
    if (!('invalido' in r) && EM_TRABALHO.has(r.estado)) trabalhando.add(id);
    else trabalhando.delete(id);
    const t = msDe(ev);
    if (trabalhando.size > 0 && desde === null) desde = t;
    else if (trabalhando.size === 0 && desde !== null) { ativo += t - desde; desde = null; }
  }
  if (desde !== null) ativo += Math.max(0, agoraMs - desde);
  const total = agoraMs - inicio;
  if (!(total >= 60_000)) return null;
  return Math.min(1, Math.max(0.1, ativo / total));
}

/**
 * ETA (REQ-PNL-1, D5): restante = mediana × ⌈restantes ÷ p⌉; ± = (Q3 − Q1)/2 × ⌈restantes ÷ p⌉ sobre as durações (quartis tipo 7, sem desvio-padrão).
 * n < 3 ⇒ `null` (antes de `restantes = 0`). `restantes ≤ 0` ou não finito ⇒ 0 e 0. A hora nunca fica antes de `agoraMs`. O render arredonda para minutos.
 */
export function etaDe(eventos: Evento[], restantes: number, agoraMs: number, fuso: string, integradas?: ReadonlySet<string>): EstadoPainel['plano']['eta'] {
  // GM-15 T33 (g.13): com `integradas`, a conta usa só as durações das tasks integradas (a aprovada que ainda não integrou é de quem vai integrar, não amostra); o
  // paralelismo segue medido sobre todos os eventos (o que de fato rodou junto)
  const ds = duracoes(eventos.filter(ehObj).filter((ev) => integradas === undefined || !TIPOS_TASK.has(String(ev.tipo)) || integradas.has(String(taskDe(ev)))));
  if (ds.length < 3) return null;
  const falta = Number.isFinite(restantes) && restantes > 0 ? restantes : 0;
  const ondas = Math.ceil(falta / paralelismo(eventos));
  const ordenadas = [...ds].sort((a, b) => a - b);
  const restanteS = mediana(ds) * ondas;
  const maisMenosS = ((quantil(ordenadas, 0.75) - quantil(ordenadas, 0.25)) / 2) * ondas;
  return { hora: horaLocal(agoraMs + restanteS * 1000, agoraMs, fuso), restanteS, maisMenosS, n: ds.length };
}

/**
 * Previsão exata (GM-15 T30, D-G2, REQ-HIG-1 h): caminho crítico do plano com o tempo medido de cada etapa (implementação, revisão, integração),
 * crédito do que já rodou e faixa P25-P75. Tudo sai do MESMO vetor, o das tasks integradas (g.13/g.14); o fechamento (h.1) soma depois do caminho.
 */
export type Etapas = { impl: number[]; rev: number[]; integ: number[] };
export type PrevisaoExata = NonNullable<EstadoPainel['plano']['eta']> & {
  /** h.2: a base da conta (`pronto.previsao.conta`), a mesma dos números (nada recalculado no render). `fechamentoS` `null` = não medido. */
  conta: { caminho: number; minPorTask: number; rodadas: number | null; fechamentoS: number | null; ocupacao: number; ritmoMin: number | null };
  /** `ate` `'?'` = fechamento não medido: a faixa não tem ponta de cima honesta. */
  faixa: { de: string; ate: string };
  motivo: string | null;
};
type EstadoParaPrever = { estado: EstadoTask; ultimo: Evento };

/** Etapas das tasks integradas: iniciada → concluída (implementação), concluída → aprovada (revisão com correções), aprovada → integrada. Segundos. */
export function etapasDe(eventos: Evento[], integradas: ReadonlySet<string>): Etapas {
  const porTask = new Map<string, Evento[]>();
  for (const ev of eventos) {
    const id = taskDe(ev);
    if (id === null || !integradas.has(id) || !TIPOS_TASK.has(String(ev.tipo)) || !Number.isFinite(msDe(ev))) continue;
    const f = porTask.get(id) ?? [];
    f.push(ev);
    porTask.set(id, f);
  }
  const saida: Etapas = { impl: [], rev: [], integ: [] };
  for (const f of porTask.values()) {
    f.sort((a, b) => msDe(a) - msDe(b) || cmp(String(a.sessao), String(b.sessao)) || Number(a.seq) - Number(b.seq));
    let ini = f.map((ev) => tipoDe(ev)).lastIndexOf('task.reaberta') + 1; // a última reabertura recomeça o relógio
    const sub = f.slice(ini);
    const t0 = sub.find((ev) => tipoDe(ev) === 'task.iniciada');
    const integ = [...sub].reverse().find((ev) => tipoDe(ev) === 'task.integrada');
    if (t0 === undefined || integ === undefined) continue;
    const conc = sub.find((ev) => tipoDe(ev) === 'task.concluida' && msDe(ev) >= msDe(t0));
    const apr = [...sub].reverse().find((ev) => tipoDe(ev) === 'review.veredito' && dadosDe(ev).veredito === 'APROVADO' && msDe(ev) <= msDe(integ));
    if (conc === undefined || apr === undefined) continue;
    const a = msDe(t0), b = msDe(conc), c = msDe(apr), d = msDe(integ);
    if (!(a <= b && b <= c && c <= d)) continue;
    saida.impl.push((b - a) / 1000);
    saida.rev.push((c - b) / 1000);
    saida.integ.push((d - c) / 1000);
    ini = 0;
  }
  return saida;
}

/** Um ciclo de relógio com noite dentro: a janela do ritmo. */
const DIA_MS = 24 * 3_600_000;

/**
 * Relógio por task integrada no ÚLTIMO CICLO DE 24 h até `agoraMs` (uma noite e as esperas dentro): 24 h ÷ integradas na janela. Com menos de 24 h
 * de história, a janela começa na 1ª `task.iniciada`. Nenhuma integrada na janela ⇒ da 1ª iniciada até agora ÷ todas. `null` sem integrada.
 * Replay da GM-14 (2026-11-16): a conta da entrega inteira pesava a rajada do 1º dia e errava 29,1 % contra o término real; a do último dia, 25 %.
 */
export function ritmoDe(eventos: Evento[], integradas: ReadonlySet<string>, agoraMs: number): number | null {
  let ini = Number.NaN;
  for (const ev of eventos) if (tipoDe(ev) === 'task.iniciada' && msDe(ev) <= agoraMs && !(msDe(ev) >= ini)) ini = msDe(ev);
  if (integradas.size === 0 || !(agoraMs > ini)) return null;
  const desde = Math.max(ini, agoraMs - DIA_MS);
  const na = new Set<string>();
  for (const ev of eventos) {
    const t = msDe(ev);
    const id = taskDe(ev);
    if (tipoDe(ev) === 'task.integrada' && id !== null && integradas.has(id) && t > desde && t <= agoraMs) na.add(id);
  }
  return na.size === 0 ? (agoraMs - ini) / 1000 / integradas.size : (agoraMs - desde) / 1000 / na.size;
}

/**
 * h.1: segundos da última `task.integrada` ao primeiro `entrega.encerrada` depois dela; o fim é o `mergeado_em` (o merge na main, T4) quando válido,
 * senão o `ts` do evento (o `medir` pode gravar dias depois do merge). `null` sem os dois (nunca palpite).
 */
export function fechamentoDe(eventos: Evento[]): number | null {
  let ultima = Number.NaN;
  for (const ev of eventos) if (tipoDe(ev) === 'task.integrada' && !(msDe(ev) <= ultima)) ultima = msDe(ev);
  if (!Number.isFinite(ultima)) return null;
  const fimDe = (ev: Evento): number => {
    const m = dadosDe(ev).mergeado_em;
    const t = typeof m === 'string' ? Date.parse(m) : Number.NaN;
    return Number.isFinite(t) ? t : msDe(ev);
  };
  const fim = eventos.filter((ev) => tipoDe(ev) === 'entrega.encerrada').map(fimDe).filter((t) => Number.isFinite(t) && t >= ultima).sort((a, b) => a - b)[0];
  return fim === undefined ? null : (fim - ultima) / 1000;
}

/** h.1, a fonte do painel: mediana de `fechamentoDe` nas OUTRAS entregas do repo (a `atual` fica fora); nenhuma medida ⇒ `null`. */
export function fechamentoDasAnteriores(diarios: ReadonlyArray<{ id: string; eventos: Evento[] }>, atual: string | null): number | null {
  const fs = diarios.filter((d) => d.id !== atual).map((d) => fechamentoDe(d.eventos)).filter((x): x is number => x !== null);
  return fs.length === 0 ? null : mediana(fs);
}

/**
 * Emenda 3 (fallback): as etapas das OUTRAS entregas do repo, juntas (cada uma com as suas integradas); a `atual` fica fora. A previsão usa
 * quando a entrega corrente ainda não mediu 3 tasks.
 */
export function etapasDasAnteriores(diarios: ReadonlyArray<{ id: string; eventos: Evento[] }>, atual: string | null): Etapas {
  const saida: Etapas = { impl: [], rev: [], integ: [] };
  for (const d of diarios) {
    if (d.id === atual || !Array.isArray(d.eventos)) continue;
    const ints = new Set<string>();
    for (const ev of d.eventos) { const id = taskDe(ev); if (tipoDe(ev) === 'task.integrada' && id !== null) ints.add(id); }
    const et = etapasDe(d.eventos, ints);
    saida.impl.push(...et.impl); saida.rev.push(...et.rev); saida.integ.push(...et.integ);
  }
  return saida;
}

/**
 * Emenda 3 (fallback, r2 MAJOR 1): o ritmo (s de relógio por task integrada) das OUTRAS entregas do repo, juntas: soma, em cada uma, da 1ª
 * `task.iniciada` à última `task.integrada`, ÷ o total de tasks integradas. A `atual` fica fora; nenhuma integrada ⇒ `null` (a previsão vira "?").
 * Replay GM-14 (2026-11-16): sem ele o ponto do fallback (caminho ÷ ocupação) errava 78,5 a 79,8 %; com ele, 2,4 a 2,8 % (anterior = a própria GM-14).
 */
export function ritmoDasAnteriores(diarios: ReadonlyArray<{ id: string; eventos: Evento[] }>, atual: string | null): number | null {
  let relogio = 0, tasks = 0;
  for (const d of diarios) {
    if (d.id === atual || !Array.isArray(d.eventos)) continue;
    let ini = Number.NaN, fim = Number.NaN;
    const ints = new Set<string>();
    for (const ev of d.eventos) {
      const t = msDe(ev), id = taskDe(ev);
      if (!Number.isFinite(t)) continue;
      if (tipoDe(ev) === 'task.iniciada' && !(t >= ini)) ini = t;
      if (tipoDe(ev) === 'task.integrada' && id !== null) { ints.add(id); if (!(t <= fim)) fim = t; }
    }
    if (ints.size === 0 || !(fim > ini)) continue;
    relogio += (fim - ini) / 1000;
    tasks += ints.size;
  }
  return tasks === 0 ? null : relogio / tasks;
}

/** Tempo que falta para a task, com crédito do que já rodou na etapa atual (piso 0). `q` escolhe a medida da etapa (mediana ou quartil). */
function faltaDaTask(est: EstadoParaPrever | undefined, agoraMs: number, e: { impl: number; rev: number; integ: number }): number {
  if (est === undefined || est.estado === 'pendente' || est.estado === 'reprovada' || est.estado === 'no_teto') return e.impl + e.rev + e.integ;
  const gasto = Math.max(0, (agoraMs - msDe(est.ultimo)) / 1000);
  switch (est.estado) {
    case 'implementando': return Math.max(0, e.impl - gasto) + e.rev + e.integ;
    case 'concluida': case 'em_revisao': case 'corrigindo': return Math.max(0, e.rev - gasto) + e.integ;
    case 'aprovada': return Math.max(0, e.integ - gasto);
    default: return 0; // integrada, adiada, cortada
  }
}

/** Escalonamento por lista, `p` vagas, a task de maior cauda primeiro (caminho crítico). Devolve o término (s) e o nº de tasks da cadeia crítica. */
function escalonar(deps: Map<string, string[]>, falta: Map<string, number>, p: number): { fim: number; cadeia: number } {
  const abertas = [...falta.keys()].filter((id) => (falta.get(id) as number) > 0);
  const aberta = new Set(abertas);
  const filhos = new Map<string, string[]>();
  for (const id of abertas) for (const d of deps.get(id) ?? []) if (aberta.has(d)) filhos.set(d, [...(filhos.get(d) ?? []), id]);
  const cauda = new Map<string, { s: number; n: number }>();
  const visitando = new Set<string>();
  const caudaDe = (id: string): { s: number; n: number } => {
    const c = cauda.get(id);
    if (c !== undefined) return c;
    if (visitando.has(id)) return { s: 0, n: 0 }; // ciclo: não segue
    visitando.add(id);
    let melhor = { s: 0, n: 0 };
    for (const f of filhos.get(id) ?? []) { const x = caudaDe(f); if (x.s > melhor.s) melhor = x; }
    visitando.delete(id);
    const r = { s: (falta.get(id) as number) + melhor.s, n: 1 + melhor.n };
    cauda.set(id, r);
    return r;
  };
  for (const id of abertas) caudaDe(id);
  const fimDe = new Map<string, number>();
  const vagas = new Array<number>(Math.max(1, p)).fill(0);
  const restantes = new Set(abertas);
  let fim = 0;
  while (restantes.size > 0) {
    const prontas = [...restantes].filter((id) => (deps.get(id) ?? []).every((d) => !aberta.has(d) || fimDe.has(d)));
    const pool = prontas.length > 0 ? prontas : [...restantes]; // ciclo no plano: segue sem travar
    pool.sort((a, b) => (cauda.get(b) as { s: number }).s - (cauda.get(a) as { s: number }).s || cmp(a, b));
    const id = pool[0];
    const k = vagas.indexOf(Math.min(...vagas));
    const prontoEm = Math.max(0, ...(deps.get(id) ?? []).map((d) => fimDe.get(d) ?? 0));
    const termina = Math.max(vagas[k], prontoEm) + (falta.get(id) as number);
    vagas[k] = termina;
    fimDe.set(id, termina);
    restantes.delete(id);
    fim = Math.max(fim, termina);
  }
  const cadeia = abertas.length === 0 ? 0 : Math.max(...abertas.map((id) => (cauda.get(id) as { n: number }).n));
  return { fim, cadeia };
}

/**
 * Previsão exata. `null` sem etapa medida em ≥ 3 tasks integradas. O ponto é a mediana de cada etapa; a faixa usa o quartil 1 e o 3 de cada etapa.
 * `fechamentoS` `null` ⇒ a conta fecha no caminho crítico, a faixa abre em `'?'` e o motivo diz por quê (h.1).
 */
export function previsaoExata(
  plano: Plano, eventos: Evento[], estados: ReadonlyMap<string, EstadoParaPrever>, integradas: ReadonlySet<string>,
  agoraMs: number, fuso: string, fechamentoS: number | null, rodadas: number | null, anteriores: Etapas | null = null, ritmoAnteriores: number | null = null,
): PrevisaoExata | null {
  const daqui = etapasDe(eventos, integradas);
  // Emenda 3: menos de 3 medidas aqui ⇒ as etapas E o ritmo das entregas anteriores do repo (o ritmo desta, de 0 a 2 integradas, não sustenta conta).
  // Sem ritmo medido nas anteriores o ponto seria só caminho ÷ ocupação (erro ~79 % no replay, r2 MAJOR 1): nenhuma previsão, o painel mostra "?" (D-P13)
  const rAnt = typeof ritmoAnteriores === 'number' && Number.isFinite(ritmoAnteriores) && ritmoAnteriores > 0 ? ritmoAnteriores : null;
  const fallback = daqui.impl.length < 3 && anteriores !== null && Array.isArray(anteriores.impl) && anteriores.impl.length >= 3 && rAnt !== null;
  // as 1 ou 2 tasks já medidas aqui somam às anteriores (r2 MINOR 4), não se descartam
  const et: Etapas = fallback ? { impl: [...(anteriores as Etapas).impl, ...daqui.impl], rev: [...(anteriores as Etapas).rev, ...daqui.rev], integ: [...(anteriores as Etapas).integ, ...daqui.integ] } : daqui;
  if (et.impl.length < 3) return null;
  const med = (xs: number[]): number => mediana(xs);
  const q = (xs: number[], x: number): number => quantil([...xs].sort((a, b) => a - b), x);
  const medidas = { impl: med(et.impl), rev: med(et.rev), integ: med(et.integ) };
  const lo = { impl: q(et.impl, 0.25), rev: q(et.rev, 0.25), integ: q(et.integ, 0.25) };
  const hi = { impl: q(et.impl, 0.75), rev: q(et.rev, 0.75), integ: q(et.integ, 0.75) };
  const deps = new Map(plano.tasks.map((t) => [t.id, [...t.deps]]));
  const fazer = (e: { impl: number; rev: number; integ: number }): { fim: number; cadeia: number } =>
    escalonar(deps, new Map(plano.tasks.map((t) => [t.id, faltaDaTask(estados.get(t.id), agoraMs, e)])), paralelismo(eventos));
  const oc = ocupacaoDe(eventos, agoraMs) ?? 1;
  const meio = fazer(medidas);
  const f = fechamentoS !== null && Number.isFinite(fechamentoS) && fechamentoS >= 0 ? fechamentoS : null;
  const soma = f ?? 0;
  // o caminho crítico é o piso; o ritmo medido (relógio por task integrada, com as paradas dentro) é o que ele não vê. O ponto é o maior dos dois.
  const abertas = plano.tasks.filter((t) => faltaDaTask(estados.get(t.id), agoraMs, medidas) > 0).length;
  const ritmo = fallback ? rAnt : ritmoDe(eventos, integradas, agoraMs);
  const piso = meio.fim / oc;
  const pontoS = Math.max(piso, ritmo === null ? 0 : ritmo * abertas);
  // a faixa é a do ponto: a razão P25 ÷ mediana e P75 ÷ mediana do caminho aplicada a ELE (ritmo ou caminho), então o ponto fica dentro dela
  // e nunca vira a ponta (r1 MINOR 6). Com o caminho no ponto, dá o mesmo que P25 ÷ ocupação e P75 ÷ ocupação.
  const razao = (x: number): number => (meio.fim > 0 ? x / meio.fim : 1);
  const baixo = pontoS * Math.min(1, razao(fazer(lo).fim)) + soma;
  const alto = pontoS * Math.max(1, razao(fazer(hi).fim)) + soma;
  const restanteS = pontoS + soma;
  const hora = (s: number): string => horaLocal(agoraMs + s * 1000, agoraMs, fuso);
  const porTaskS = medidas.impl + medidas.rev + medidas.integ;
  return {
    hora: hora(restanteS), restanteS, maisMenosS: (alto - baixo) / 2, n: et.impl.length,
    conta: { caminho: meio.cadeia, minPorTask: Math.round(porTaskS / 60), rodadas, fechamentoS: f, ocupacao: oc, ritmoMin: ritmo === null ? null : Math.round(ritmo / 60) },
    faixa: { de: hora(baixo), ate: f === null ? '?' : hora(alto) },
    motivo: [fallback ? `etapas das entregas anteriores: ${daqui.impl.length} de 3 integradas nesta` : null, f === null ? 'fechamento não medido: sem entrega anterior com registro' : null]
      .filter((x) => x !== null).join('; ') || null,
  };
}

/** `pronto.previsao`: a exata quando medida (hora, base, faixa e motivo da mesma conta); senão a antiga, com a base = o `n` dela. */
function previsaoDoPronto(legado: EstadoPainel): NonNullable<NonNullable<EstadoPainel['pronto']>['previsao']> {
  const x = PREVISAO_DO_ESTADO.get(legado) ?? null;
  const eta = legado.plano.eta as NonNullable<EstadoPainel['plano']['eta']>;
  if (x === null) return { hora: eta.hora, base: eta.n };
  const exata = { hora: x.hora, base: x.n, faixa: x.faixa, conta: x.conta, motivo: x.motivo, restanteS: x.restanteS, maisMenosS: x.maisMenosS };
  return exata;
}

/**
 * A previsão exata de cada estado legado, ao lado do estado (sem mudar a forma de `plano.eta`, que a conta antiga D5 segue ocupando).
 * `projetarNovo` a lê para `pronto.previsao`: hora, base e faixa saem da mesma conta (g.14, h.2).
 */
const PREVISAO_DO_ESTADO = new WeakMap<object, PrevisaoExata | null>();

function previsaoDo(plano: Plano, ord: Evento[], c: Calculo, integradas: ReadonlySet<string>, agora: number, fuso: string, rodadas: number | null, entrada: EntradaPainel): PrevisaoExata | null {
  const dado: unknown = entrada.fechamentoS; // tipo declarado; o valor ainda pode vir de fora do contrato
  const fechamento = typeof dado === 'number' && Number.isFinite(dado) && dado >= 0 ? dado : fechamentoDe(ord);
  const ant: unknown = entrada.etapasAnteriores;
  const ok = (xs: unknown): xs is number[] => Array.isArray(xs) && xs.every((x) => typeof x === 'number' && Number.isFinite(x) && x >= 0);
  const anteriores = ant !== null && typeof ant === 'object' && ok((ant as Etapas).impl) && ok((ant as Etapas).rev) && ok((ant as Etapas).integ)
    && (ant as Etapas).impl.length === (ant as Etapas).rev.length && (ant as Etapas).rev.length === (ant as Etapas).integ.length ? (ant as Etapas) : null;
  const r: unknown = entrada.ritmoAnterioresS;
  return previsaoExata(plano, ord, c.estados, integradas, agora, fuso, fechamento, rodadas, anteriores, typeof r === 'number' ? r : null);
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Projeção

type Calculo = {
  plano: Plano;
  entrada: EntradaPainel;
  fuso: string;
  /** Lista do diário como veio (vazia se ilegível); contagens varrem sem ordenar. */
  lista: Evento[];
  /** `ordenar` do loop, ou `null` (ilegível ou fora de ordem). */
  ord: Evento[] | null;
  /** O critério do loop: ordena e `proximaAcao` não devolve `diario_invalido`. */
  valido: boolean;
  estados: Map<string, { estado: EstadoTask; rodada: number; ultimo: Evento; modelo?: string }>;
  parar: NonNullable<EstadoPainel['parar']> | null;
  /** GM-32 T18: a pausa que vale (`entrada.pausado`) com quem, motivo e idade; `null` sem pausa. */
  pausa: PausaDoPainel | null;
  /** GM-32 T18: as esperas declaradas que valem agora, pelo prazo mais próximo; vazio sem nenhuma. */
  esperas: EsperaDoPainel[];
  /** GM-32 T18 r1: a pausa ou a espera escondeu o `loop.parar` antigo; a parada do núcleo, se houver, só aparece pela trava longa. */
  semLoopParar: boolean;
  emVoo: string[];
  prod: { leituras: number; alteracoes: number };
};

function tentarOrdenar(lista: Evento[]): Evento[] | null {
  try {
    const o = ordenar(lista);
    return o.ok ? o.eventos : null;
  } catch {
    return null;
  }
}

/** Mesma régua do loop (cláusula (1) de `proximaAcao`, loop.ts:243): sinais neutros, a cláusula não depende deles. */
function conteudoValido(plano: Plano, lista: Evento[]): boolean {
  try {
    const a = proximaAcao(plano, lista, SINAIS_NEUTROS);
    return !(a.tipo === 'parar' && a.motivo === 'diario_invalido');
  } catch {
    return false;
  }
}

function maiorTs(lista: Evento[]): number | null {
  let m: number | null = null;
  for (const ev of lista) {
    const t = msDe(ev);
    if (Number.isFinite(t) && (m === null || t > m)) m = t;
  }
  return m;
}

/** Estado de cada task do plano pelo diário ordenado; a que `estadoDe` recusa fica de fora. */
function estadosDe(plano: Plano, ord: Evento[] | null): Calculo['estados'] {
  const saida: Calculo['estados'] = new Map();
  if (ord === null) return saida;
  const filas = new Map<string, Evento[]>(plano.tasks.map((t) => [t.id, []]));
  for (const ev of ord) {
    if (!TIPOS_TASK.has(ev.tipo)) continue;
    const t = taskDe(ev);
    if (t !== null) filas.get(t)?.push(ev);
  }
  for (const [id, fila] of filas) {
    const r = estadoDe(fila);
    if ('invalido' in r) continue;
    const iniciadas = fila.filter((ev) => ev.tipo === 'task.iniciada');
    const modelo = dadosDe(iniciadas[iniciadas.length - 1]).modelo;
    saida.set(id, { estado: r.estado, rodada: r.rodada, ultimo: fila[fila.length - 1], ...(typeof modelo === 'string' && modelo !== '' ? { modelo } : {}) });
  }
  return saida;
}

/** `loop.parar` vigente: o último, sem `LIMPA_PARAR` depois dele. `chave`/`hora` vêm do 1º `loop.parar` da sequência (o mod regrava depois de cada evento). */
function pararVigente(ord: Evento[]): { ultimo: Evento; primeiro: Evento } | null {
  let u = -1;
  for (let i = ord.length - 1; i >= 0; i--) {
    if (LIMPA_PARAR.has(ord[i].tipo)) return null;
    if (ord[i].tipo === 'loop.parar') {
      u = i;
      break;
    }
  }
  if (u < 0) return null;
  let p = u;
  for (let i = u - 1; i >= 0; i--) {
    if (LIMPA_PARAR.has(ord[i].tipo)) break;
    if (ord[i].tipo === 'loop.parar') p = i;
  }
  return { ultimo: ord[u], primeiro: ord[p] };
}

function calcularParar(c: { plano: Plano; entrada: EntradaPainel; fuso: string; lista: Evento[]; ord: Evento[] | null; valido: boolean; estados: Calculo['estados']; semLoopParar?: boolean }): Calculo['parar'] {
  const { plano, entrada, fuso, lista, ord, valido, estados, semLoopParar } = c;
  const agora = entrada.agoraMs;
  const horaDe = (ms: number | null): string => (ms === null ? '--:--' : horaLocal(ms, agora, fuso));
  const noTeto = plano.tasks.find((t) => estados.get(t.id)?.estado === 'no_teto')?.id ?? null;
  const montar = (motivo: MotivoParar, chave: string, hora: string, taskDoDiario: unknown) => {
    const task = typeof taskDoDiario === 'string' && plano.tasks.some((t) => t.id === taskDoDiario) ? taskDoDiario : noTeto;
    // GM-15 T36 r1 (MAJOR-2): teto que a Sombra decide (flag ligada e sem freio, a regra única `sombraDecideOTeto` do `proxima` e do lote) não é item do dono: sem PAROU de teto
    if (motivo === 'teto_rodadas' && task !== null && ord !== null && sombraDecideOTeto(plano, ord, task, entrada.configLote?.liberaTeto)) return null;
    const { texto, acoes } = linhaDaTabela(motivo, task);
    return { motivo, texto, acoes, hora, chave, emVoo: [], alteracoes: 0 };
  };
  // 1. diário não válido
  if (!valido) return montar('diario_invalido', 'computado:diario_invalido', horaDe(maiorTs(lista)), null);
  // 2. loop.parar vigente
  const v = ord === null || semLoopParar === true ? null : pararVigente(ord);
  if (v !== null) {
    const dados = ehObj(v.ultimo.dados) ? v.ultimo.dados : null;
    const motivo: MotivoParar = dados !== null && ehMotivo(dados.motivo) ? dados.motivo : 'diario_invalido';
    return montar(motivo, `parar:${v.primeiro.sessao}:${v.primeiro.seq}`, horaDe(msDe(v.primeiro)), dados?.task);
  }
  // 3. decisão de entrega
  const d = entrada.decisaoEntrega;
  if (ehObj(d) && d.tipo === 'parar') {
    const motivo: MotivoParar = ehMotivo(d.motivo) ? d.motivo : 'diario_invalido';
    return montar(motivo, `computado:entrega:${String(d.motivo)}`, horaDe(maiorTs(lista)), null);
  }
  return null;
}

/** `producao.acesso`/`operacao.destrutiva`/`entrega.inicio` e o CI, varridos sem ordenar. */
function contarRodape(lista: Evento[], ord: Evento[] | null, agoraMs: number, fuso: string): { prod: { leituras: number; alteracoes: number }; ci: { verde: boolean | null; execucoesHoje: number } } {
  let leituras = 0;
  let alteracoes = 0;
  for (const ev of lista) {
    const tipo = tipoDe(ev);
    const d = dadosDe(ev);
    if (tipo === 'producao.acesso' && d.ambiente === 'prod') {
      if (d.acao === 'leitura') leituras += 1;
      else if (d.acao === 'escrita' || d.acao === 'execucao') alteracoes += 1;
    } else if (tipo === 'operacao.destrutiva' && d.ambiente === 'prod') alteracoes += 1;
    else if (tipo === 'entrega.inicio') alteracoes += 1;
  }
  const hoje = dataCivil(agoraMs, fuso);
  let execucoesHoje = 0;
  let verde: boolean | null = null;
  for (const ev of ord ?? lista) {
    if (tipoDe(ev) !== 'ci.resultado' || typeof dadosDe(ev).verde !== 'boolean') continue;
    verde = dadosDe(ev).verde as boolean;
    const dia = dataCivil(msDe(ev), fuso);
    if (hoje !== '' && dia === hoje) execucoesHoje += 1;
  }
  return { prod: { leituras, alteracoes }, ci: { verde, execucoesHoje } };
}

/** Vermelhos consecutivos do loop (loop.ts:162-167): `homolog` exato fica de fora; `verde` não booleano não conta. */
function ciVermelhos(ord: Evento[]): number {
  let n = 0;
  for (const ev of ord) {
    if (ev.tipo !== 'ci.resultado') continue;
    const d = dadosDe(ev);
    if (typeof d.verde !== 'boolean' || d.alvo === 'homolog') continue;
    n = d.verde ? 0 : n + 1;
  }
  return n;
}

/**
 * Glifo da task. O "vivo" e o casamento são os de `painel-equipe` (`resolverAtivos`), os mesmos do AGORA e do ATENÇÃO (FIEL-3 a): `●` só com ativo
 * casado no papel do estado; task `pendente` com ativo casado (qualquer papel) aparece em curso (`●`), nunca fila.
 */
function glifoDe(t: { id: string; estado: EstadoTask }, quem: AtivosDaEquipe | null): GlifoTask {
  switch (t.estado) {
    case 'integrada': return '✓';
    case 'pendente': return quem?.ativos?.some((x) => x.casamento.task === t.id) === true ? '●' : '○';
    case 'no_teto': return '✗';
    case 'concluida': case 'reprovada': case 'aprovada': return '◐'; // esperam outro papel por definição
    default: {
      if (quem === null || quem.ativos === null) return '●'; // sem mod não há como saber: nunca finge ausência
      const papel = PAPEL_DO_ESTADO[t.estado];
      return papel !== undefined && quem.cobertos.has(`${t.id}:${papel}`) ? '●' : '◐';
    }
  }
}

/** Motivo da devolução cortado para o topo: controle vira espaço (como o diário), no máximo 60 caracteres e `…`. */
function limparMotivo(m: string): string {
  // eslint-disable-next-line no-control-regex
  return m.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim();
}
function cortarMotivo(m: string): string {
  const limpo = limparMotivo(m);
  const cps = [...limpo];
  return cps.length <= 60 ? limpo : `${cps.slice(0, 59).join('')}…`;
}

/** `ts` no formato do diário (ISO 8601 com fuso): o único `em` de pausa que vira instante (`Date.parse` aceita muito mais, até `"1"`). */
const INSTANTE_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

/**
 * GM-32 T18 (REQ-GRD-3): a pausa que vale, com quem a pôs, o motivo e há quanto tempo. `entrada.pausado` (a existência de `.harness/PAUSAR`) é o que pausa; `entrada.pausa` (o
 * que o CLI leu do arquivo: `autor`, `motivo`, `em`) só descreve. Só `autor: 'orquestrador'` exato é dele; ausente, ilegível ou qualquer outro valor é do DONO (falha fechada: quem
 * não se sabe quem pausou, só o dono retoma). `inicioMs` = o instante de `em`, ou `NaN` sem ele: sem saber desde quando vale, nada é escondido por ela.
 */
function pausaDoPainel(entrada: EntradaPainel): { pausa: PausaDoPainel; inicioMs: number } | null {
  if (entrada.pausado !== true) return null;
  const p = (entrada as EntradaPainel & { pausa?: unknown }).pausa;
  const o: Record<string, unknown> = ehObj(p) ? p : {};
  const motivo = typeof o.motivo === 'string' ? cortarMotivo(o.motivo) : '';
  const em = typeof o.em === 'string' && INSTANTE_RE.test(o.em) ? o.em : null;
  return {
    pausa: { autor: o.autor === 'orquestrador' ? 'orquestrador' : 'dono', motivo: motivo === '' ? null : motivo, idade: idadeDe(em, entrada.agoraMs) },
    inicioMs: em === null ? Number.NaN : Date.parse(em),
  };
}

/**
 * GM-32 T18 (REQ-ESP-1): as esperas declaradas que valem em `agoraMs` (`esperasVigentes` do núcleo, a MESMA regra do Stop e do `proxima`), pelo prazo mais próximo, com o prazo na hora local.
 * `inicioMs` = o `ts` da declaração mais recente entre elas. Relógio ilegível ou diário que não ordena ⇒ nenhuma.
 */
function esperasDoPainel(ord: Evento[] | null, entrada: EntradaPainel, fuso: string): { esperas: EsperaDoPainel[]; inicioMs: number } {
  const nenhuma = { esperas: [] as EsperaDoPainel[], inicioMs: Number.NaN };
  if (ord === null || typeof entrada.agoraMs !== 'number' || !Number.isFinite(entrada.agoraMs)) return nenhuma;
  let vigentes: ReturnType<typeof esperasVigentes>;
  try { vigentes = esperasVigentes(ord, new Date(entrada.agoraMs).toISOString()); } catch { return nenhuma; }
  if (vigentes.length === 0) return nenhuma;
  const ate = (v: { ate: string }): number => Date.parse(v.ate);
  const ordem = [...vigentes].sort((a, b) => ate(a) - ate(b) || a.motivo.localeCompare(b.motivo) || a.ref.localeCompare(b.ref) || (a.task ?? '').localeCompare(b.task ?? ''));
  let inicioMs = Number.NEGATIVE_INFINITY;
  for (const ev of ord) {
    if (ev.tipo !== 'espera.declarada') continue;
    const d = dadosDe(ev);
    if (vigentes.some((v) => v.motivo === d.motivo && v.ref === d.ref && v.ate === d.ate && v.task === d.task) && msDe(ev) > inicioMs) inicioMs = msDe(ev);
  }
  return {
    esperas: ordem.map((v) => ({ motivo: v.motivo, ref: v.ref, ate: horaLocal(ate(v), entrada.agoraMs, fuso), ...(v.task === undefined ? {} : { task: v.task }) })),
    inicioMs: Number.isFinite(inicioMs) ? inicioMs : Number.NaN,
  };
}

function calcular(plano: Plano, eventos: Evento[] | null, entrada: EntradaPainel): Calculo {
  const fuso = fusoValido(entrada.fuso);
  const lista: Evento[] = Array.isArray(eventos) ? eventos : [];
  const ord = Array.isArray(eventos) ? tentarOrdenar(lista) : null;
  // GM-15 T9 (REQ-ENT-2): sem plano legível não há tabela de tasks contra a qual julgar o diário; vale a ordem (o PAROU do diário é do diário, não do plano)
  const valido = ord !== null && (planoInvalidoDe(entrada) !== null || conteudoValido(plano, lista));
  const estados = estadosDe(plano, ord);
  const base = { plano, entrada, fuso, lista, ord, valido, estados };
  // GM-32 T18 (REQ-GRD-3, REQ-ESP-1): pausa e espera valem mais que o `loop.parar` que veio antes delas. Só o `loop.parar` do diário (passo 2 de `calcularParar`) e só quando o PAROU que se
  // mostraria (o 1º da sequência vigente, o da hora que ele traz) é anterior ao início da pausa ou da espera mais nova; sem instante legível ele fica (nunca por palpite).
  const p18 = pausaDoPainel(entrada);
  const e18 = esperasDoPainel(ord, entrada, fuso);
  // A parada do NÚCLEO segue valendo (a trava longa e `proximaAcao` não leem pausa nem espera): esconde-se só o evento antigo, nunca calar o que o núcleo ainda manda parar. O passo 1 (diário
  // inválido) e o 3 (decisão de entrega) seguem: o `loop.parar` antigo é pulado, não o PAROU computado.
  const v18 = ord === null ? null : pararVigente(ord);
  const inicio18 = Math.max(...[p18?.inicioMs ?? Number.NaN, e18.inicioMs].filter((x) => Number.isFinite(x)), Number.NEGATIVE_INFINITY);
  const semLoopParar = v18 !== null && Number.isFinite(inicio18) && msDe(v18.primeiro) < inicio18;
  const parar = calcularParar({ ...base, semLoopParar });
  const emVoo = plano.tasks.filter((t) => EM_VOO.includes(estados.get(t.id)?.estado as EstadoTask)).map((t) => t.id);
  const { prod } = contarRodape(lista, ord, entrada.agoraMs, fuso);
  if (parar !== null) {
    parar.emVoo = emVoo;
    parar.alteracoes = prod.alteracoes;
  }
  return { ...base, parar, pausa: p18?.pausa ?? null, esperas: e18.esperas, semLoopParar, emVoo, prod };
}

/** REQ-ENT-2: `adiada`/`cortada` são terminais fora do alvo (o mesmo `FORA` do núcleo, loop.ts). */
const FORA_DO_ALVO: readonly EstadoTask[] = ['adiada', 'cortada'];
const foraDoAlvo = (r: { estado: EstadoTask } | undefined): boolean => r !== undefined && FORA_DO_ALVO.includes(r.estado);
/** As tasks do alvo: as do plano que não estão fora (o denominador do PRONTO, do % e da ETA). */
const alvoDe = (plano: Plano, estados: Calculo['estados']): Plano['tasks'] => plano.tasks.filter((t) => !foraDoAlvo(estados.get(t.id)));

/** GM-15 T9: o motivo do `plano.json` inválido, 1 linha sem controle, no máximo 120 caracteres; ausente ou vazio ⇒ `null`. */
function planoInvalidoDe(entrada: EntradaPainel): string | null {
  const m = (entrada as { planoInvalido?: unknown })?.planoInvalido;
  if (typeof m !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  const limpo = m.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (limpo === '') return null;
  const cps = [...limpo];
  return cps.length <= 120 ? limpo : `${cps.slice(0, 119).join('')}…`;
}

function montarDepende(c: Calculo): ItemDepende[] {
  const { entrada, lista, ord, parar } = c;
  const itens: ItemDepende[] = [];
  if (parar !== null) itens.push({ nivel: 'parar', motivo: parar.texto, acoes: parar.acoes });
  // spec aguardando: o sha atual não é o último aceito (regra única `shaAceito`: última aprovação ou fim da cadeia de emendas aplicadas)
  if (entrada.specSha !== null && entrada.specSha !== undefined) {
    const aprovada = shaAceito(lista, entrada.specSha);
    if (!aprovada) itens.push({ nivel: 'dono', motivo: 'spec aguardando aprovação', acoes: [{ rotulo: 'aprovar a spec', comando: '/gabarito-mestre:aprovar' }] });
  }
  // `projetarEmendas` ordena por conta própria e, com o diário fora de ordem, não devolve nenhuma aberta (falha fechada: o PAROU cobre).
  const abertas = projetarEmendas(lista).abertas;
  for (const p of abertas.slice(0, 3)) {
    itens.push({
      nivel: 'dono', motivo: `emenda #${p.seq} em ${rotuloDaAncora(p)}`,
      acoes: [{ rotulo: 'aprovar', comando: `/gabarito-mestre:emenda aprovar ${p.seq}` }, { rotulo: 'rejeitar', comando: `/gabarito-mestre:emenda rejeitar ${p.seq}` }],
    });
  }
  if (abertas.length > 3) itens.push({ nivel: 'dono', motivo: `e mais ${abertas.length - 3} emenda(s) aberta(s)`, acoes: [] });
  // GM-15 T25 (REQ-HIG-1 D; aprendizado 585): reabertura gravada com origem inválida afeta só a task dela: "?" nomeando a task e a causa, nunca um número inventado.
  const CAUSA_DA_TASK: Record<string, string> = { 'origem inválida': 'origem inválida', 'de inválido': 'o campo de volta inválido' };
  for (const [id, causa] of tasksInvalidas(c.plano, lista)) itens.push({ nivel: 'dono', motivo: `depende de você: ? (${id}: a reabertura gravada tem ${CAUSA_DA_TASK[causa] ?? causa})`, acoes: [] });
  // GM-32 T18 (REQ-GRD-3): só a pausa do dono (e a sem autor, e a que não se lê) pede algo ao dono; a do orquestrador é só o PAUSADO
  if (c.pausa !== null && c.pausa.autor === 'dono') itens.push({ nivel: 'dono', motivo: 'loop pausado', acoes: [{ rotulo: 'retomar', comando: '/gabarito retomar' }] });
  if (ord !== null) {
    let devolvida = -1;
    let inicio = -1;
    ord.forEach((ev, i) => {
      if (ev.tipo === 'entrega.devolvida' && formaInvalida('entrega.devolvida', ev.dados) === null) devolvida = i;
      else if (ev.tipo === 'entrega.inicio') inicio = i;
    });
    if (devolvida > inicio) {
      itens.push({
        nivel: 'dono', motivo: `deploy devolvido ao dono: ${cortarMotivo(String(dadosDe(ord[devolvida]).motivo))}`,
        acoes: [{ rotulo: 'executar', comando: `node <plugin>/gates/scripts/entrega.mjs executar --entrega ${entrada.entregaId}` }],
      });
    }
  }
  const d = entrada.decisaoEntrega;
  if (ehObj(d) && d.tipo === 'release_pr') itens.push({ nivel: 'dono', motivo: `merge da release para ${d.base}`, acoes: [{ rotulo: 'faça o merge da release', comando: null }] });
  return itens;
}

/**
 * Itens de "depende de você" na ordem fixa: Parar, spec, emendas, pausa, devolvida, release. `subir`, `agendar`, `esperar` e `entregue` nunca acendem.
 * GM-14 T17: com `fatos`, é o `depende` do estado novo, que passa por `dependeDe` (REQ-DEP-1) com estes itens como base.
 */
export function dependeDeVoce(plano: Plano, eventos: Evento[] | null, entrada: EntradaNova): ItemDepende[] {
  if (ehObj(entrada?.fatos)) return projetarPainel(plano, eventos, entrada).depende;
  return montarDepende(calcular(plano, eventos, entrada));
}

function montarAtencao(c: Calculo): string[] {
  const { plano, entrada, ord, lista, estados, emVoo } = c;
  const atencao: string[] = [];
  const citadas = new Set<string>();
  if (ord !== null) {
    for (const t of plano.tasks) {
      const r = estados.get(t.id);
      if (r !== undefined && r.rodada === 1 && SEGUNDA_RODADA.includes(r.estado)) {
        atencao.push(`${t.id} na 2ª rodada de review`);
        citadas.add(t.id);
      }
    }
    if (ciVermelhos(ord) === 1) atencao.push('CI vermelho 1× depois do último verde');
  }
  // GM-15 T36 (emenda 22 l.5): o teto de consultas à Sombra saiu; nenhuma linha de atenção por quantidade de consultas.
  const soltas = emVoo.filter((id) => !citadas.has(id));
  if (atencao.length > 0 && soltas.length > 0) atencao.push(`loop segue em ${soltas.join(' ')}`);
  // GM-15 T36 (emenda 24 m.3): "decide agora, dono confere depois": 1 linha com N (some com 0); a lista e o comando de reverter vêm de `painel.mjs texto --sombra`. Não entra no DEPENDE.
  const n = decisoesDaSombra(ord).length;
  if (n > 0) atencao.push(`${n} ${n === 1 ? 'decisão' : 'decisões'} da Sombra desde a sua última resposta`);
  return atencao;
}

export type DecisaoDaSombra = { id: string; frase: string };

/** Evento que o dono fez: resposta, comando de task, aprovação de spec ou julgamento de emenda com origem `dono` (a origem de `origemDe` mais o julgamento de emenda, que ela não classifica). */
function eventoDoDono(ev: Evento): boolean {
  const o = origemDe(ev);
  if (o === '(você)' || (typeof o === 'string' && o.startsWith('(você respondeu'))) return true;
  return (ev.tipo === 'spec.emendada' || ev.tipo === 'emenda.rejeitada') && dadosDe(ev).origem === 'dono';
}

const LIMPO_RE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029`]/gu;
const limpo = (t: unknown, max: number): string => Array.from(String(t).replace(LIMPO_RE, ' ').replace(/\s+/g, ' ').trim()).slice(0, max).join('');

/**
 * A regra ÚNICA do "desde a sua última resposta" (GM-15 T36, emenda 24 m.3): as `decisao.sombra` (forma válida) e as `task.reaberta` de origem `sombra` DEPOIS do último evento do
 * dono (`eventoDoDono`), na ordem do diário. N da linha do painel = `.length`; `painel.mjs texto --sombra` lista cada uma: 1 linha com a âncora e o comando de reverter
 * (liberação: `/gabarito-mestre:adiar|cortar <task>`; decisão sobre REQ com emenda julgada pela Sombra: `/gabarito-mestre:emenda aprovar|rejeitar <seq>`; a palavra final é do dono).
 * Diário que não ordena ⇒ `[]`. Nunca lança.
 */
export function decisoesDaSombra(eventos: Evento[] | null): DecisaoDaSombra[] {
  try {
    if (!Array.isArray(eventos)) return [];
    const ord = ordenar(eventos);
    if (!ord.ok) return [];
    const evs = ord.eventos;
    const ultimo = evs.findLastIndex(eventoDoDono);
    const est = projetarEmendas(evs);
    // r1 MINOR-4: a emenda a que a decisão SE REFERE = o 1º julgamento da Sombra (spec.emendada|emenda.rejeitada, origem sombra) de emenda do mesmo REQ que vem DEPOIS dela no diário e
    // antes da próxima decisão da Sombra sobre o mesmo REQ; a que não julgou emenda nenhuma não leva comando (nunca a emenda de outra decisão).
    const reqDaProposta = new Map<number, string>([...est.abertas, ...est.aprovadas, ...est.rejeitadas].map((p) => [p.seq, rotuloDaAncora(p)]));
    const rotuloDe = (d: Record<string, unknown>): string | null => (typeof d.req === 'string' ? d.req : typeof d.task === 'string' ? rotuloDaAncora({ task: d.task }) : null);
    const julgouEmenda = (i: number, req: string): number | null => {
      for (let j = i + 1; j < evs.length; j++) {
        const x = evs[j];
        if (x.tipo === 'decisao.sombra' && formaInvalida(x.tipo, x.dados) === null && rotuloDe(dadosDe(x)) === req) return null;
        if ((x.tipo === 'spec.emendada' || x.tipo === 'emenda.rejeitada') && formaInvalida(x.tipo, x.dados) === null && dadosDe(x).origem === 'sombra') {
          const seq = dadosDe(x).proposta_seq;
          if (typeof seq === 'number' && reqDaProposta.get(seq) === req) return seq;
        }
      }
      return null;
    };
    const saida: DecisaoDaSombra[] = [];
    evs.forEach((ev, i) => {
      if (i <= ultimo) return;
      const d = dadosDe(ev);
      if (ev.tipo === 'task.reaberta' && d.origem === 'sombra' && typeof d.task === 'string') {
        const t = limpo(d.task, 40);
        saida.push({ id: `${ev.sessao}:${ev.seq}`, frase: `a Sombra liberou a ${t} — reverter: /gabarito-mestre:adiar ${t} ou /gabarito-mestre:cortar ${t}` });
      } else if (ev.tipo === 'decisao.sombra' && formaInvalida(ev.tipo, ev.dados) === null) {
        const req = typeof d.req === 'string' ? limpo(d.req, 40) : null;
        const ancora = req !== null ? req : `a ${limpo(d.task, 40)}`;
        const rotulo = rotuloDe(d);
        const seq = rotulo !== null ? julgouEmenda(i, rotulo) : null;
        const reverter = seq === null ? 'nada a reverter (só uma resposta)' : `reverter: /gabarito-mestre:emenda aprovar ${seq} ou /gabarito-mestre:emenda rejeitar ${seq}`;
        saida.push({ id: `${ev.sessao}:${ev.seq}`, frase: `a Sombra decidiu sobre ${ancora}: ${limpo(d.resposta, 60)} — ${reverter}` });
      }
    });
    return saida;
  } catch { return []; }
}

/** `A`, `A e B`, `A, B e C`. */
function listaE(xs: string[]): string {
  return xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} e ${xs[xs.length - 1]}`;
}

/**
 * Narrativa do líder (tabela N, 1ª linha que casar): Parar ▸ pausa ▸ tasks em voo (na ordem do último `task.iniciada` de cada uma, mais as que aguardam
 * revisão) ▸ todas integradas ▸ aguarda o próximo despacho. Texto fixo, só com ids do plano.
 */
function narrativaDo(c: Calculo, feitas: number): string {
  const { plano, entrada, ord, estados, emVoo, parar } = c;
  if (parar !== null) {
    const v = parar.emVoo;
    return `parado · ${v.length === 0 ? 'nada continua' : v.length === 1 ? `${v[0]} continua` : `${v.join(' ')} continuam`}`;
  }
  if (entrada.pausado === true) return 'pausado, nada novo é despachado';
  // GM-15 T33 (g.15): a narração cita só os despachos da ÚLTIMA janela (o mesmo minuto do despacho mais recente) e o shell de fundo que integra ("integrando T16")
  const integrando = integrandoDe((entrada as EntradaPainel & { segundoPlano?: unknown }).segundoPlano);
  const sufixoInt = integrando.length > 0 ? ` · integrando ${listaE(integrando)}` : '';
  if (emVoo.length > 0) {
    const ultimo = new Map<string, number>();
    const quando = new Map<string, number>();
    (ord ?? []).forEach((ev, i) => {
      if (ev.tipo === 'task.iniciada') {
        const t = taskDe(ev);
        if (t !== null) { ultimo.set(t, i); quando.set(t, msDe(ev)); }
      }
    });
    const minuto = (id: string): number => Math.floor((quando.get(id) ?? Number.NaN) / 60_000);
    const todos = [...emVoo].sort((a, b) => (ultimo.get(a) ?? 0) - (ultimo.get(b) ?? 0));
    const fim = minuto(todos[todos.length - 1]);
    const janela = todos.filter((id) => !Number.isFinite(fim) || minuto(id) === fim);
    const ids = janela.length > 0 ? janela : todos;
    const quem = ids.length === 1 ? ids[0] : ids.length === 2 ? `${ids[0]} e ${ids[1]} em paralelo` : `${ids[0]}, ${ids[1]} e mais ${ids.length - 2} em paralelo`;
    const aguardam = plano.tasks.filter((t) => estados.get(t.id)?.estado === 'concluida').map((t) => t.id);
    return `despachou ${quem}${sufixoInt}${aguardam.length > 0 ? ` · aguarda revisão de ${listaE(aguardam)}` : ''}`;
  }
  if (integrando.length > 0) return `integrando ${listaE(integrando)}`;
  const alvo = alvoDe(plano, estados).length;
  if (alvo > 0 && feitas === alvo) return 'todas as tasks integradas';
  return 'aguarda o próximo despacho';
}

/**
 * Projeta o estado do painel. `eventos === null`: diário ilegível ou cadeia quebrada (PAROU `diario_invalido`); `[]`: pasta ausente (estado vazio).
 * Determinística: a ordem de chegada entre sessões não muda nada; o painel não reordena `seq` dentro da sessão (como o loop).
 * T2b (fiação): `TaskPainel.nome`/`papel` por `nomesPorPapel` (T3), `historico`/`ocultos` por `historicoDe` (T4, com o texto real de `TABELA_PARAR`) e
 * `equipe.lider.narrativa` pela tabela N (sombra-p1a.md, "Tabela N").
 */
export function projetarPainel(planoOuNulo: Plano | null, eventos: Evento[] | null, entradaBruta: EntradaNova): EstadoPainel {
  const entrada = comLimiteDoPouso(entradaBruta);
  const plano: Plano = planoOuNulo !== null && typeof planoOuNulo === 'object' ? planoOuNulo : { entrega: '', tasks: [] };
  const legado = projetarLegado(plano, eventos, entrada);
  if (!ehObj(entrada?.fatos)) return legado;
  return projetarNovo(planoOuNulo !== null && typeof planoOuNulo === 'object' ? plano : null, eventos, entrada as EntradaNova & { fatos: FatosTrilha }, legado);
}

/**
 * GM-26 T9 (REQ-TOK-1): com a leitura própria fresca (a de `medicaoDoPouso`, já com o `x` e o `percent` do limite em tokens), o painel desenha o contexto por ELA e não pelo `x` do ambiente: o `x` da
 * entrada passa a ser o do limite (`xDe`, a mesma comparação de `noTeto`); leitura `aguardando` (o mod ainda mede o 1º turno) é "medindo": o contexto da entrada vira `null`, nunca 0 %.
 * Sem leitura própria fresca nada muda (a entrada segue como veio). Pura.
 */
function comLimiteDoPouso(entrada: EntradaNova): EntradaNova {
  const med = entrada?.medicaoPouso;
  const propria = leituraPropria(med);
  if (propria === null || med === undefined) return entrada;
  const x = xDe(propria, med);
  return propria.aguardando === true ? { ...entrada, x, contexto: { ...entrada.contexto, percent: null } } : { ...entrada, x };
}

function projetarLegado(plano: Plano, eventos: Evento[] | null, entrada: EntradaPainel): EstadoPainel {
  const c = calcular(plano, eventos, entrada);
  const { fuso, estados, ord, lista, valido } = c;
  const quem = resolverAtivos(plano, lista, entrada);
  const agora = entrada.agoraMs;
  const nomes = nomesPorPapel(lista, entrada.pacote);

  const tasks: TaskPainel[] = [];
  for (const t of plano.tasks) {
    const r = estados.get(t.id);
    if (r === undefined || foraDoAlvo(r)) continue; // REQ-ENT-2: a task fora não é item do alvo (nem fila, nem em voo)
    const ms = msDe(r.ultimo);
    const desdeS = Number.isFinite(agora) && Number.isFinite(ms) ? Math.max(0, Math.floor((agora - ms) / 1000)) : undefined;
    const papel = PAPEL_DO_ESTADO[r.estado];
    // GM-20 REQ-EXE-2: a task que o orquestrador executa tem o orquestrador como dono (o nome do par segue intocado em `nomesPorPapel`)
    const nome = quem.orquestrador.has(t.id) ? 'orquestrador' : papel === undefined ? undefined : nomes.get(chaveDoPar(t.id, papel));
    tasks.push({
      id: t.id,
      ...(typeof t.titulo === 'string' ? { titulo: t.titulo } : {}),
      estado: r.estado,
      glifo: glifoDe({ id: t.id, estado: r.estado }, quem),
      ...(papel !== undefined ? { papel } : {}),
      ...(nome !== undefined ? { nome } : {}),
      ...(r.modelo !== undefined ? { modelo: r.modelo } : {}),
      ...(desdeS !== undefined && r.estado !== 'pendente' && r.estado !== 'integrada' ? { desdeS } : {}),
      deps: [...t.deps],
    });
  }
  const feitas = tasks.filter((t) => t.estado === 'integrada').length;
  const total = alvoDe(plano, estados).length; // REQ-ENT-2: adiada e cortada saem do denominador
  const integradas = [...estados.values()].filter((r) => r.estado === 'integrada');
  const rodadaMedia = integradas.length === 0 ? null : Math.round((integradas.reduce((s, r) => s + r.rodada, 0) / integradas.length) * 10) / 10;
  // g.13: a mediana e a ETA saem do MESMO vetor, o das integradas
  const idsIntegradas = new Set([...estados].filter(([, r]) => r.estado === 'integrada').map(([id]) => id));
  const medidas = ord === null ? [] : duracoes(ord.filter((ev) => !TIPOS_TASK.has(String(ev.tipo)) || idsIntegradas.has(String(taskDe(ev)))));
  let mortas: number | null = null;
  for (const ev of lista) {
    if (tipoDe(ev) !== 'task.integrada') continue;
    const m = dadosDe(ev).mutacoes;
    // `total: 0` = o gate não mediu mutação nenhuma (loop.mjs grava `{total: 0, mortas: 0}` sem `mutacoes`): ausente, nunca "0 mortas"
    if (ehObj(m) && formaInvalida('task.integrada', ev.dados) === null && (m.total as number) > 0) mortas = (mortas ?? 0) + (m.mortas as number);
  }
  const rod = contarRodape(lista, ord, agora, fuso);
  const dias = entrada.politica?.dias;
  const politica = `${entrada.politica?.politica}${Array.isArray(dias) ? ` [${dias.map((d) => DIAS[d] ?? String(d)).join(' ')}]` : ''}`;
  const notif = entrada.notificacao;
  // a notificação é o resultado da transição para o Parar (REQ-PNL-12): `ts` anterior ao PAROU vigente é de um Parar antigo e não aparece sob o atual
  const vigente = ord === null ? null : pararVigente(ord);
  const inicioParar = vigente === null ? Number.NaN : msDe(vigente.primeiro);
  const notifTs = ehObj(notif) && typeof notif.ts === 'string' ? Date.parse(notif.ts) : Number.NaN;
  const notificacao: EstadoPainel['notificacao'] =
    ehObj(notif) && 'ts' in notif
      ? Number.isFinite(inicioParar) && Number.isFinite(notifTs) && notifTs < inicioParar ? null : { hora: horaLocal(notifTs, agora, fuso) }
      : ehObj(notif) && typeof notif.motivo === 'string' ? { motivo: notif.motivo } : null;
  const titulo = typeof entrada.titulo === 'string' && entrada.titulo.trim() !== '' ? entrada.titulo : null;
  // histórico: agente vivo casado ⇒ nome do par (`subagent:<id>` é o `agente` que a guarda grava); o texto do PAROU é o da TABELA_PARAR, com a task só se for do plano
  const porAgente = new Map<string, string>();
  for (const x of quem.ativos ?? []) if (x.id !== '') porAgente.set(`subagent:${x.id}`, x.nome); // o mesmo nome que a equipe mostra (FIEL-3 d)
  const textoParar = (motivo: string, task: string | null): string | null =>
    ehMotivo(motivo) ? linhaDaTabela(motivo, task !== null && plano.tasks.some((t) => t.id === task) ? task : null).texto : null;
  const hist = ord === null
    ? { itens: [], ocultos: 0 }
    : historicoDe(lista, { nomes, lider: entrada.pacote.lider, sabio: entrada.pacote.sabio, porAgente, fuso, agoraMs: agora, textoParar });
  const equipe = projetarEquipe(plano, lista, entrada);
  equipe.lider.narrativa = narrativaDo(c, feitas);

  const estado: EstadoPainel = {
    id: plano.entrega,
    titulo,
    pacote: entrada.pacote.nome,
    plano: {
      tasks, feitas, total, pct: total === 0 ? 0 : Math.round((feitas / total) * 100),
      eta: valido ? etaDe(ord as Evento[], total - feitas, agora, fuso, idsIntegradas) : null,
      rodadaMedia,
      medianaS: medidas.length >= 3 ? mediana(medidas) : null,
    },
    equipe,
    parado: c.parar !== null || entrada.pausado === true,
    parar: c.parar,
    // GM-32 T18: só com pausa ou espera valendo; sem elas o estado não leva o campo (o desenho é o de antes)
    ...(c.pausa === null ? {} : { pausa: c.pausa }),
    ...(c.esperas.length === 0 ? {} : { esperas: c.esperas }),
    depende: montarDepende(c),
    atencao: montarAtencao(c),
    historico: hist.itens,
    ocultos: hist.ocultos,
    rodape: { ci: rod.ci, prod: rod.prod, politica },
    notificacao,
    qualidade: { rodadaMedia, mortas },
  };
  PREVISAO_DO_ESTADO.set(estado, valido ? previsaoDo(plano, ord as Evento[], c, idsIntegradas, agora, fuso, rodadaMedia, entrada) : null);
  return estado;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// GM-14 T17: estado dos 5 blocos (REQ-GLB-1, REQ-DEP-1, REQ-LNG-1; FIEL-3 b, FIEL-4, FIEL-6 b, FIEL-7, FIEL-10..13, N17 b).

/**
 * O que o CLI (T18) e o mod (T20) passam além da E4. Tudo opcional: ausente = não medido, nunca "ok".
 * `fontesFalhas`: nomes naturais das fontes que não leram ("o GitHub"); `desatualizadoS`: segundos desde a última leitura do diário pelo mod;
 * `ultima`: a última entrega e o estado em palavras (o núcleo não lê pastas); `fora`: fora de um repositório git.
 */
export type EntradaNova = EntradaPainel & {
  fatos?: FatosTrilha; fontesFalhas?: string[]; pousoPendente?: boolean; onboarding?: boolean; desatualizadoS?: number | null; fora?: boolean;
  /**
   * GM-35 T8 (REQ-REL-1): a função ÚNICA que lê o contador do Stop (`stop-contador.json`) e diz se ele já pediu a ação (`acaoJaPedidaPeloStop`, de `stop-loop.mjs`, a mesma que o Stop chama): recebe a ação do núcleo que o painel calculou e devolve
   * `true` (o Stop já a pediu sem progresso desde então: mesma contagem de progresso e a chave da mesma ação), `false` (leu o contador e não pediu) ou `undefined` (contador ilegível: não se sabe).
   * Ausente, que lança ou que devolve outra coisa que `false` ⇒ a regra `relogioVaiAssumir` não vale e o painel pede o /loop, como antes.
   */
  acaoJaPedida?: (acao: AcaoLoop) => boolean | undefined;
  ultima?: { id: string; estado: string | null } | null;
  /** GM-15 T33 (emenda 5): a medição do pouso, a MESMA do `loop.mjs proxima` (`medicaoDoPouso`): a leitura própria da sessão que pergunta, fresca até 120 s. Ausente ⇒ regra sem mod. */
  medicaoPouso?: Medicao;
  /** GM-26 T9 (REQ-POU-1): o motivo da base alta em `parar` (`textoBaseAlta`, o mesmo do `proxima`), já em texto; o ATENÇÃO o mostra em 1 linha. Ausente ou vazio ⇒ nada. */
  baseAlta?: string | null;
  /** GM-23 T9 (emenda 9): os diários das entregas citadas em `serial_com` (o adaptador lê; a regra é `acaoDespachavel`). Ausente ⇒ a contenda não se aplica (o mod). */
  leiturasOutras?: LeiturasOutras;
  /**
   * GM-27 T35 (REQ-DNO-1, REQ-DNO-2): a situação da dona de cada task em voo (task ⇒ situação), a MESMA conta do `proxima` e do Stop (`situacoesDasDonas` de `loop-dono.mjs`).
   * Ausente ⇒ o núcleo age como antes da 2.8.0 (o que as outras camadas sem leitura de processos fazem).
   */
  donos?: Record<string, SituacaoDona>;
  /** GM-15 T8 (REQ-ENT-1 d): a entrega encerrada que o painel mostra (de `entregueDe`) e a próxima (de `proximaEntrega`). Ausente ⇒ nenhuma. */
  entregue?: Entregue | null;
  proxima?: Proxima | null;
  /** GM-15 T8 (review r1 MAJOR-2): `false` = a entregue é só a "última conhecida" e o diário projetado é outro (`_sem-id`): nada dele some. Ausente ⇒ `true`. */
  entregueDoDiario?: boolean;
  /**
   * GM-15 T19 (REQ-POU-4): o sinal do loop automático da sessão do painel (`.harness/contexto/loop-dinamico.<sessao>.json` da T17, lido por `painel.mjs` com o
   * leitor do mod e o frescor do Stop): `armado` | `ausente`. Só `armado` é ligado (a régua do Stop, `loopDesligado`): ausente ou `null` (sem sessão, sem arquivo, `nao_conferivel`, velho, de outra sessão) é desligado; `undefined` = não medido.
   */
  loopDinamico?: 'armado' | 'ausente' | null;
  /**
   * GM-31 T11 (REQ-FIL-1): os itens da fila do orquestrador (`filaDaRaiz` de `loop.mjs`, a mesma conta do `proxima` e do Stop). Ausente, vazia ou torta ⇒ a fila não aparece.
   * O painel só conta: os itens do orquestrador e da Sombra (N); o que é do dono já vem como pergunta aberta ou item do "depende de você" (M).
   */
  fila?: ItemFila[];
  /**
   * GM-32 T18 (REQ-GRD-3): o que o CLI leu de `.harness/PAUSAR` (`lerPausa` da guarda): `autor`, `motivo`, `em`. Só descreve a pausa que `pausado` já declarou; ausente, torto ou ilegível ⇒ PAUSADO do dono, sem motivo.
   */
  pausa?: { autor?: unknown; motivo?: unknown; em?: unknown } | null;
};

/**
 * GM-31 T11: "há 2 h" para a pergunta que vem da fila (o `desde` é o `ts` do evento que a abriu). Relógio só por `agoraMs` (o da entrada); relógio atrás do evento
 * vale "há menos de 1 min". `desde` ou relógio ilegível ⇒ `null`: sem idade, nunca "há NaN".
 */
export function idadeDe(desde: unknown, agoraMs: unknown): string | null {
  if (typeof desde !== 'string' || typeof agoraMs !== 'number' || !Number.isFinite(agoraMs)) return null;
  const ms = Date.parse(desde);
  if (!Number.isFinite(ms)) return null;
  const min = Math.floor((agoraMs - ms) / 60_000);
  if (min < 1) return 'há menos de 1 min'; // inclui o relógio atrás do evento (diferença negativa)
  if (min < 60) return `há ${min} min`;
  const h = Math.floor(min / 60);
  return h < 24 ? `há ${h} h` : `há ${Math.floor(h / 24)} d`;
}

/**
 * GM-31 T11 (REQ-FIL-1): as duas contagens da linha `fila do orquestrador: N · só você decide: M`. N = itens da fila que o orquestrador trata (dele e da Sombra); M = itens do
 * "depende de você" (sem a linha de situação, `nada depende de você`, e sem o que o PAROU já traz) mais as perguntas abertas, sem contar duas vezes o item que é os dois
 * (a nota antiga "Emenda N", sem `desde`, e o item `decidir a emenda N`). `null` sem item na fila (ausente, vazia, torta) ou com soma 0: o estado e o desenho são os de antes. Nunca lança.
 */
export function filaDoPainel(fila: unknown, depende: ItemDepende[], abertas: Pergunta[], parar: unknown): { orquestrador: number; dono: number } | null {
  try {
    const itensDaFila = (Array.isArray(fila) ? fila : []).filter((i) => ehObj(i) && (i.responsavel === 'orquestrador' || i.responsavel === 'sombra' || i.responsavel === 'dono'));
    if (itensDaFila.length === 0) return null; // sem item na fila o painel é o de antes, ainda que haja pergunta ou item do dono por outro caminho
    const orquestrador = itensDaFila.filter((i) => i.responsavel !== 'dono').length;
    const itens = depende.filter((i) => i.motivo !== NADA && !/^depende de você:/.test(i.motivo) && !(parar !== null && i.nivel === 'parar'));
    // só a nota antiga (sem `desde`) é o mesmo item da emenda; a dúvida da fila que começa com "Emenda N" é outra pergunta
    const jaNoDepende = (q: Pergunta): boolean => { const n = q.desde === undefined ? emendaDaDuvida(q.texto) : null; return n !== null && itens.some((i) => i.motivo === `decidir a emenda ${n}`); };
    const dono = itens.length + abertas.filter((q) => !jaNoDepende(q)).length;
    return orquestrador + dono > 0 ? { orquestrador, dono } : null;
  } catch { return null; }
}

/**
 * GM-27 T35 (REQ-DNO-1, REQ-DNO-2): os sinais da dona que o painel passa ao núcleo, como o `proxima`, o Stop e o mod: `donos` e a hora (`agora`, ISO a partir do relógio da entrada).
 * Sem `donos` na entrada não há sinal nenhum (nem a hora): o núcleo age como antes da 2.8.0.
 */
export function sinaisDaDonaDoPainel(entrada: { donos?: Record<string, SituacaoDona>; agoraMs?: number }): { donos?: Record<string, SituacaoDona>; agora?: string } {
  if (entrada.donos === undefined) return {};
  return { donos: entrada.donos, ...(typeof entrada.agoraMs === 'number' && Number.isFinite(entrada.agoraMs) ? { agora: new Date(entrada.agoraMs).toISOString() } : {}) };
}

/**
 * GM-35 T8 (REQ-REL-1): a regra ÚNICA de "o relógio vai assumir o /loop", do Stop (`stop-loop.mjs`, `acrescentarAvisos`) e do painel (`ligarLoop`): nenhum dos dois pede o `/loop` ao dono quando ela vale.
 * Com o mod e nenhuma task iniciada o relógio cala (não há dona), e a sessão que despacha a 1ª task é acordada pelo relógio depois do `iniciar`: pedir o `/loop` antes disso é pedido a mais.
 * Vale quando TODAS as condições valem; qualquer dado ausente, torto ou ilegível ⇒ `false` (pede, como antes), e a regra nunca lança:
 *   1. `acao.tipo` é `despachar` (a ação do núcleo antes da fila: o pedido do `/loop` do Stop e do painel é por ela);
 *   2. o diário (`eventos`, lista legível) não tem `task.iniciada` nem `task.assumida`: depois do `iniciar` quem acorda é o relógio, e o sinal que falta é do relógio que ainda não falou (até 60 s);
 *   3. o diário não tem `loop.parar`: o dono parou o loop (ou o Stop o parou) e antes da 1ª task o relógio não acorda ninguém;
 *   4. `fila` foi lida (lista) e nenhum item dela espera o orquestrador ou a Sombra (a conta do `comFila`: `tipo` que não é `mensagem`, `responsavel` orquestrador ou sombra, aguardando ou não): `resolver` precisa do `/loop`;
 *   5. `medicao` tem a leitura PRÓPRIA e fresca do mod (`leituraPropria`): sem ela não se sabe que o relógio existe nesta sessão;
 *   6. `pousoPendente` e `noTeto` são `false` (os dois sabidos): com pouso ou no teto o pedido é o de sempre;
 *   7. `jaPedida` é `false`: o Stop ainda não pediu essa ação sem progresso (o contador dele); já pedida e sem o relógio ter acordado ninguém, os dois pedem o `/loop`.
 *   8. o diário não tem `espera.declarada` da ENTREGA (sem `task`), vigente ou vencida: sob a espera o Stop não bloqueia (nada acorda a sessão), e vencida o `proxima` diz despachar sem relógio que fale: os dois pedem. A espera de uma `task` cobre só ela.
 *   9. `duvidaAberta` é `false`: a dúvida só do dono (sem task, `duvidaSoDoDono`) cala o bloqueio do Stop (ele só avisa); a resposta do dono chega num turno que nada garante.
 *  10. `baseAltaParada` é `false`: com a base alta em `parar` e nenhum item que a corrija o Stop só avisa, sem bloquear.
 * A regra vale só onde o Stop BLOQUEIA pela ação (é o `block` que mantém a sessão trabalhando até o `iniciar`, e depois dele o relógio): onde ele não bloqueia ninguém acorda a sessão e os dois pedem o `/loop`.
 * Limite: entre o `iniciar` e a 1ª volta do relógio que fala (até 60 s) a regra já não vale e o Stop ainda pode pedir o `/loop`. A leitura própria do mod nasce no fim do turno e a cada `proxima`:
 * no 1º Stop de uma sessão que não rodou `proxima` ela falta, e os dois pedem como antes.
 */
export function relogioVaiAssumir(e: {
  acao?: unknown; eventos?: unknown; fila?: unknown; medicao?: Medicao | undefined; pousoPendente?: unknown; noTeto?: unknown; jaPedida?: unknown; duvidaAberta?: unknown; baseAltaParada?: unknown;
}): boolean {
  try {
    if (e?.acao?.tipo !== 'despachar') return false; // `e` ou `acao` que não é objeto: `tipo` não é `despachar` (null e Proxy hostil lançam: o catch devolve `false`)
    if (!Array.isArray(e.eventos) || !e.eventos.every(ehObj)) return false;
    if (e.eventos.some((ev) => ev.tipo === 'task.iniciada' || ev.tipo === 'task.assumida' || ev.tipo === 'loop.parar')) return false;
    // espera da ENTREGA (sem `task`), vigente ou vencida: a declaração torta (sem `dados` objeto ou com `task` que não é texto) também, na dúvida pede
    if (e.eventos.some((ev) => ev.tipo === 'espera.declarada' && !(ehObj(ev.dados) && typeof ev.dados.task === 'string'))) return false;
    if (!Array.isArray(e.fila) || !e.fila.every(ehObj)) return false;
    if (e.fila.some((i) => i.tipo !== 'mensagem' && (i.responsavel === 'orquestrador' || i.responsavel === 'sombra'))) return false;
    if (leituraPropria(e.medicao) === null) return false; // `medicao` torta lança em `leituraPropria`: o catch devolve `false`
    return e.pousoPendente === false && e.noTeto === false && e.jaPedida === false && e.duvidaAberta === false && e.baseAltaParada === false;
  } catch { return false; }
}

/**
 * GM-35 T8 (REQ-REL-1, MAJOR 2 da r1): há dúvida do dono aberta SEM task? É a regra única do Stop (`stop-loop.mjs`, `duvidaAberta`) e do painel: a `perguntasAbertas` de gatilho `d` cujo id nenhum item da fila
 * (`tasks` não vazia) segura (a que cita task segura a task dela e não cala o resto). `eventos` que não é lista ou que lança ⇒ `false` (nunca esconde o bloqueio do Stop).
 */
export function duvidaSoDoDono(eventos: unknown, fila: unknown): boolean {
  try {
    if (!Array.isArray(eventos)) return false;
    const comTask = new Set((Array.isArray(fila) ? fila : []).filter((i) => ehObj(i) && Array.isArray(i.tasks) && i.tasks.length > 0).map((i) => (i as { id?: unknown }).id));
    return perguntasAbertas(eventos as Evento[], {} as Trilha, {}).some((p) => p.gatilho === 'd' && !comTask.has(p.id));
  } catch { return false; }
}

/**
 * GM-27 T35: a ação do loop que o painel vê (a regra de `acaoDespachavel`, a mesma do `proxima`), com a dona de cada task em voo.
 * GM-35 T8: `slots` (padrão: todas as tasks, o que o painel mostra); o Stop despacha 1 item por vez (`slots: 1`), e é essa a ação cuja chave está no contador dele.
 */
export function acaoDoLoopDoPainel(plano: Plano, ord: Evento[], entrada: EntradaNova, pousoPendente: boolean, slots: number = Math.max(1, plano.tasks.length)): AcaoLoop {
  return acaoDespachavel(plano, ord, { ...SINAIS_NEUTROS, ...sinaisDaDonaDoPainel(entrada), slots, podePousar: true, pousoPendente }, entrada.leiturasOutras, []);
}

/** GM-15 T19 (REQ-AUT-2 c): `parar` há mais que isto é trava longa (o mesmo limite do hook Stop, `stop-loop.mjs` `TRAVA_LONGA_MS`). */
export const TRAVA_LONGA_MS = 30 * 60_000;

/**
 * GM-32 T45 c2r1 (falha segura): sob espera ou pausa do orquestrador, todo `loop.parar` vigente (sem progresso depois) segue no DEPENDE e no ATENÇÃO, qualquer motivo. Só some o que o painel PROVA curado:
 * a ação que ele recalcula (`proximaAcao` com `SINAIS_NEUTROS`) não é `parar` E o motivo está nesta lista, a dos motivos cuja cura o painel enxerga por inteiro com sinais neutros.
 * Medido (sonda T45c2): `ci_vermelho` é o (4) do núcleo, antes de tudo que difere dos sinais reais (tokens, política, contexto, pouso): não ser `parar` é a cura. Fora, por medida: `teto_rodadas` (a pendência de
 * aprendizado, `aprender`, vem antes e não é cura), `bloqueio_guarda` (`integrar` outra task vem antes), `nao_conseguiu` (ramo de contexto, loop.ts:616), `sem_pouso`, `teto_tokens` e `janela_ausente` (sinais zerados).
 */
const CURA_VISTA_PELO_PAINEL: readonly string[] = ['ci_vermelho'];

/**
 * GM-15 T19 (REQ-AUT-2 c): a trava longa. Trava = o PAROU do diário (`c.parar`) ou, sem ele, `proximaAcao` em `parar` (a mesma régua do Stop: slots 1, sem
 * agente vivo). Não é trava: diário inválido (o PAROU já diz), pouso pendente (o pedido de /clear diz), agente vivo, integração em segundo plano, pausa (exceto a que escondeu o `loop.parar` antigo: T18 r1, a parada do núcleo segue valendo).
 * Início = o último evento de progresso (`TIPOS_DE_PROGRESSO`) ou o 1º `loop.parar` da sequência vigente, o mais novo: o mod regrava o `loop.parar` a cada
 * evento e o relógio não recomeça por isso. Puro; `null` até `TRAVA_LONGA_MS` inclusive.
 */
function travaLonga(plano: Plano, c: Calculo, entrada: EntradaNova, ocupado: boolean, pousoPedido: boolean): { minutos: number; motivo: MotivoParar; task: string | null; soGravada: boolean } | null {
  const { ord } = c;
  // GM-32 T18 r2: quando a pausa ou a espera escondeu o `loop.parar` (e com ele o PAROU) a parada do núcleo aparece em qualquer idade do `loop.parar`, sem esperar a trava longa; o resto vale o limiar de sempre
  const escondida = c.semLoopParar;
  // GM-32 T18 c2r1: com a parada escondida, agente vivo de outra task ou integração em 2º plano (`ocupado`) não a cala: a parada do núcleo vale; sem nada escondido o `ocupado` cala a trava, como sempre
  if ((ocupado && !escondida) || pousoPedido || ord === null || !c.valido || plano.tasks.length === 0) return null;
  let motivo: MotivoParar | null = null;
  let task: string | null = null;
  let soGravada = false;
  if (c.parar !== null) motivo = c.parar.motivo;
  else {
    let a: ReturnType<typeof proximaAcao>;
    try { a = proximaAcao(plano, ord, { ...SINAIS_NEUTROS, ...sinaisDaDonaDoPainel(entrada), slots: 1, podePousar: true }); } catch { return null; }
    if (a.tipo === 'parar') {
      motivo = ehMotivo(a.motivo) ? a.motivo : null;
      task = typeof a.task === 'string' && plano.tasks.some((t) => t.id === a.task) ? a.task : null;
    } else {
      // GM-32 T45 (REQ-GRD-3, REQ-ESP-1) c2r1: o painel não recalcula o `loop.parar` gravado (sinais neutros); escondido pela espera ou pela pausa do orquestrador ele segue no DEPENDE e no ATENÇÃO (sem o rótulo PAROU)
      // até a pausa do dono, o progresso (o `pararVigente` já o dá por limpo) ou a cura que o painel vê (`CURA_VISTA_PELO_PAINEL`). A pausa do dono o esconde, como na T18.
      const vig = escondida && c.pausa?.autor !== 'dono' ? pararVigente(ord) : null;
      const d = vig !== null && ehObj(vig.ultimo.dados) ? vig.ultimo.dados : null;
      if (d === null || (typeof d.motivo === 'string' && CURA_VISTA_PELO_PAINEL.includes(d.motivo))) return null;
      motivo = ehMotivo(d.motivo) ? d.motivo : null;
      task = typeof d.task === 'string' && plano.tasks.some((t) => t.id === d.task) ? d.task : null;
      soGravada = true;
    }
  }
  if (motivo === null || motivo === 'diario_invalido') return null;
  // GM-15 T36 r1 (MAJOR-2): a Sombra decide o teto (regra única `sombraDecideOTeto`): esperar por ela não é trava do dono
  if (motivo === 'teto_rodadas') {
    const alvo = task ?? plano.tasks.find((t) => estadoDe(ord.filter((e) => TIPOS_DE_TASK.includes(e.tipo) && dadosDe(e).task === t.id)).estado === 'no_teto')?.id ?? null;
    if (alvo !== null && sombraDecideOTeto(plano, ord, alvo, entrada.configLote?.liberaTeto)) return null;
  }
  let inicio = Number.NEGATIVE_INFINITY;
  for (const ev of ord) if (TIPOS_DE_PROGRESSO.includes(ev.tipo) && msDe(ev) > inicio) inicio = msDe(ev);
  const v = pararVigente(ord);
  if (v !== null && msDe(v.primeiro) > inicio) inicio = msDe(v.primeiro);
  const idade = entrada.agoraMs - inicio;
  if (escondida) return { minutos: Number.isFinite(idade) ? Math.max(0, Math.floor(idade / 60_000)) : 0, motivo, task, soGravada };
  // sem nada escondido a pausa segue calando a trava (o PAROU, se houver, já está na tela)
  if (entrada.pausado === true || !Number.isFinite(idade) || idade <= TRAVA_LONGA_MS) return null;
  return { minutos: Math.floor(idade / 60_000), motivo, task, soGravada };
}

/** FIEL-13 b: limite de "desatualizado" (180 s provisório = 3 × o relógio do mod, até o valor do S15). */
export const LIMITE_DESATUALIZADO_S = 180;
const NADA = 'nada depende de você'; // D-G12 (r.13): o mesmo texto de `dependeDe`
const DESATUALIZADO = 'depende de você: ? (o painel está sem ler o diário)';
const ACAO_DO_PAPEL: Record<Papel, string> = { implementador: 'implementando', revisor: 'revisando', correcao: 'corrigindo' };
const finitoNaoNeg = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);

/** RECENTE (FIEL-10 d, D-P9): só resultados. `quem` antes do texto (o executivo troca por papel); origem da tabela de `origemDe`. */
function recenteDe(ord: Evento[] | null, plano: Plano, entrada: EntradaPainel, nomes: Map<string, string>, comNomes: boolean, fuso: string,
  textoParar: (motivo: string, task: string | null) => string | null): { itens: ItemRecente[]; decisao: ItemRecente | null } {
  if (ord === null) return { itens: [], decisao: null };
  const itens: ItemRecente[] = [];
  let ultimaDecisao: ItemRecente | null = null; // a decisão da Sombra mais recente, mesmo fora dos 5 do RECENTE (reserva do T42, emenda 32)
  const hora = (ev: Evento): string => horaLocal(Date.parse(ev.ts), entrada.agoraMs, fuso);
  const nome = (n: string | null | undefined): string | null => (comNomes && typeof n === 'string' && n !== '' ? n : null);
  // Emenda 4 (REQ-LNG-1): `loop.pausa` é gravado pelo comando do dono (pausar ou retomar) ⇒ `(você)`; `loop.parar` é do loop ⇒ `(automático)`
  const AUTO = '(automático)';
  const VOCE = '(você)';
  for (const ev of ord) {
    const d = dadosDe(ev);
    const task = taskDe(ev);
    const origem = origemDe(ev);
    let item: Omit<ItemRecente, 'hora' | 'origem'> | null = null;
    if (ev.tipo === 'review.veredito' && formaInvalida(ev.tipo, ev.dados) === null && task !== null) {
      const quem: QuemPainel = { nome: nome(nomes.get(chaveDoPar(task, 'revisor'))), papel: 'revisor' };
      if (d.veredito === 'APROVADO') item = { glifo: '✓', cor: 'success', quem, texto: `aprovou ${task}` };
      else if (d.veredito === 'REPROVADO') {
        const n = (Number(d.major) || 0) + (Number(d.blocker) || 0);
        item = { glifo: '✗', cor: 'warning', quem, texto: `reprovou ${task} · ${n} ${n === 1 ? 'achado' : 'achados'}` };
      }
    } else if (ev.tipo === 'task.integrada' && task !== null) {
      item = { glifo: '✓', cor: 'success', quem: null, texto: `integrou ${task}${d.ja_na_base === true ? ' (já estava na base)' : ''}` };
    } else if (ev.tipo === 'loop.parar') {
      const t = typeof d.motivo === 'string' ? textoParar(d.motivo, task) : null;
      item = { glifo: '✗', cor: 'error', quem: null, texto: t === null ? 'o loop travou' : `travou: ${t}` };
    } else if (ev.tipo === 'decisao.sombra' && formaInvalida(ev.tipo, ev.dados) === null) {
      item = { glifo: '●', cor: 'planMode', quem: { nome: nome(entrada.pacote?.sabio), papel: 'sombra' }, texto: `decidiu: ${String(d.resposta).trim()}` };
    } else if (ev.tipo === 'spec.aprovada' && formaInvalida(ev.tipo, ev.dados) === null) {
      item = { glifo: '✓', cor: 'success', quem: null, texto: 'spec aprovada' };
    } else if (ev.tipo === 'task.reaberta' && d.origem === 'dono' && task !== null) {
      item = { glifo: '●', cor: 'success', quem: null, texto: `${task} liberada para mais uma rodada` };
    } else if (ev.tipo === 'task.reaberta' && d.origem === 'sombra' && task !== null) {
      // GM-14 T36 (FIEL-15 c): origem `(Sombra)` vem de `origemDe`
      item = { glifo: '●', cor: 'success', quem: null, texto: `a Sombra liberou a ${task}` };
    } else if (ev.tipo === 'dono.resposta' && origem !== null) {
      item = { glifo: '●', cor: 'success', quem: null, texto: 'pergunta respondida' };
    } else if (ev.tipo === 'loop.pausa' && (d.estado === 'pausado' || d.estado === 'retomado')) {
      item = { glifo: '○', cor: 'inactive', quem: null, texto: 'pausa' };
    }
    if (item === null) continue;
    const o = origem ?? (ev.tipo === 'loop.parar' ? AUTO : ev.tipo === 'loop.pausa' ? VOCE : null);
    if (o === null) continue;
    const feito = { ...item, hora: hora(ev), origem: o };
    if (ev.tipo === 'decisao.sombra') ultimaDecisao = feito;
    itens.push(feito);
  }
  void plano;
  return { itens: itens.reverse().slice(0, 5), decisao: ultimaDecisao };
}

/**
 * "Uma linha" do modo projeto (FIEL-10 e): a ÚNICA regra. Só no modo `projeto` e sem nada pedindo o dono (PAROU, pergunta, "depende de você" que não
 * seja "nada") nem trabalhando (agente vivo); `ultima` = a da entrada (id e estado) ou, sem ela, a conhecida da trilha (estado `null`).
 * `projetarNovo` a chama com os campos que acabou de calcular; `painel.mjs` (entrega publicada, plano só fora da apresentação) a chama com o estado projetado
 * do cálculo com o plano e o `modo` da apresentação: os campos são os mesmos (`estado.parar` é `c.parar`; `agora.agentes` é `agentes`).
 */
export function umaLinhaDe(
  e: { modo: EstadoPainel['modo']; parar: unknown; pergunta: unknown; depende: Array<{ motivo: string }>; agora: { agentes: unknown[] | null }; trilha: { ultimaConhecida: string | null }; entregue?: unknown; pausa?: unknown; esperas?: unknown },
  ultimaDaEntrada: unknown,
): { ultima: { id: string; estado: string | null } | null } | null {
  // GM-32 T18: a pausa (a do orquestrador não deixa item no `depende`) e a espera declarada também são o que o painel tem a dizer
  const pendente = e.parar !== null || e.pergunta !== null || (e.agora.agentes?.length ?? 0) > 0 || e.depende.some((i) => i.motivo !== NADA) || ehObj(e.pausa) || (Array.isArray(e.esperas) && e.esperas.length > 0);
  if (e.modo !== 'projeto' || pendente || ehObj(e.entregue)) return null; // GM-15 T8: com a entrega encerrada a linha é a de entregue
  const u = ehObj(ultimaDaEntrada) ? ultimaDaEntrada : null;
  const ultima = u !== null && typeof u.id === 'string' ? { id: u.id, estado: typeof u.estado === 'string' ? u.estado : null }
    : typeof e.trilha.ultimaConhecida === 'string' ? { id: e.trilha.ultimaConhecida, estado: null } : null;
  return { ultima };
}

function projetarNovo(plano: Plano | null, eventos: Evento[] | null, entrada: EntradaNova & { fatos: FatosTrilha }, legado: EstadoPainel): EstadoPainel {
  const p: Plano = plano ?? { entrega: '', tasks: [] };
  const c = calcular(p, eventos, entrada);
  const { lista, ord, estados, fuso } = c;
  const fatos = entrada.fatos;
  const comNomes = entrada.agentes !== null; // FIEL-4: sem dados da sessão, nenhum nome sorteado
  const nomes = nomesPorPapel(lista, entrada.pacote);

  // fontes e diário
  const fontes: string[] = (Array.isArray(entrada.fontesFalhas) ? entrada.fontesFalhas : []).filter((f): f is string => typeof f === 'string');
  if (eventos === null && !fontes.includes('o diário')) fontes.push('o diário');
  const desat = finitoNaoNeg(entrada.desatualizadoS);
  const velho = desat !== null && desat > LIMITE_DESATUALIZADO_S;

  // GM-15 T8 (REQ-ENT-1 d ii): com a entrega encerrada, os itens dela saem do topo (PAROU, pergunta, DEPENDE), do ATENÇÃO e do PRONTO
  const entregue: Entregue | null = ehObj(entrada.entregue) && typeof entrada.entregue.id === 'string' ? { id: entrada.entregue.id, versao: typeof entrada.entregue.versao === 'string' ? entrada.entregue.versao : null } : null;
  const proxima: Proxima | null = entregue !== null && ehObj(entrada.proxima) ? entrada.proxima : null;
  // (d)(ii) tira só os itens DA entrega: só some o que é do diário projetado quando ele é o da entregue (r1 MAJOR-2); a última conhecida não zera o `_sem-id`
  const zera = entregue !== null && entrada.entregueDoDiario !== false;

  // trilha, perguntas e "depende de você" pelas funções únicas (T3, T12, T13)
  // GM-15 T36 (emenda 25 m.4): emenda aplicada e revertida pelo dono ⇒ a spec aparece com "?" e o motivo (REQ-ENT-2), nunca um ✓ que finja coerência; fora do DEPENDE
  const trilha = comSpecDivergente(trilhaDe(fatos, lista), lista);
  // GM-33 T30 r1 (emenda 18): `fatos.auxiliar` é a leitura da marca de sessão auxiliar sobre TODOS os diários (feita por quem os leu); aqui só é repassada
  const auxiliar = (fatos as FatosTrilha & { auxiliar?: unknown }).auxiliar;
  const abertas = zera ? [] : perguntasAbertas(lista, trilha, { sessao: typeof fatos.sessao === 'string' ? fatos.sessao : null, ...(Array.isArray(fatos.ultimas) ? { ultimas: fatos.ultimas } : {}), ...(typeof auxiliar === 'boolean' ? { auxiliar } : {}) })
    .filter((q) => q.gatilho !== 'pendencia' && q.gatilho !== 'ideia'); // pendência (3) e ideia (4) são itens de `dependeDe`, com o botão "feito"/"visto"
  const primeira = abertas[0] ?? null;
  // GM-31 T11 (REQ-FIL-1): a pergunta da fila traz `desde`; a idade sai dele e do relógio da entrada. A que não vem da fila (sem `desde`) fica como era.
  const pergunta: Pergunta | null = primeira === null || primeira.desde === undefined ? primeira
    : { ...primeira, idade: idadeDe(primeira.desde, entrada.agoraMs) } as Pergunta;
  // GM-15 T35 (r.12, r.9): o pedido de /clear da regra única `pedidoDeClear`: sem medição não há pedido; adiado ("agora não") some do painel até +10 p.p.
  const clear = pedidoDeClear(eventos, entrada.onboarding === true, entrada.medicaoPouso);
  const [sessaoPouso, seqPouso] = clear.id === null ? [null, null] : [clear.id.slice(0, clear.id.lastIndexOf(':')), Number(clear.id.slice(clear.id.lastIndexOf(':') + 1))];
  const pousoDe: ReturnType<typeof pousoPendente> = clear.pendente && !clear.adiado ? { pendente: true, sessao: sessaoPouso, seq: seqPouso } : { pendente: false, sessao: null, seq: null };
  // GM-15 T19 (REQ-POU-3, REQ-POU-4): o sinal do loop da sessão, o contexto alto sem pouso desta sessão e o "ligar o loop", com a régua do Stop
  // régua única (`loopDesligado`, a do Stop): `undefined` = não medido; qualquer valor que não seja `armado` é desligado
  const loopDinamico = entrada.loopDinamico === undefined ? undefined : entrada.loopDinamico === 'armado' ? 'armado' : entrada.loopDinamico === 'ausente' ? 'ausente' : null;
  const comLoop = plano !== null && p.tasks.length > 0 && !zera && c.valido && entrada.onboarding === true;
  let acaoLoop: ReturnType<typeof proximaAcao> | null = null;
  if (comLoop && ord !== null) {
    try {
      // emenda 9: a task segurada por `serial_com` não é a próxima (`acaoDespachavel`, a mesma regra do `proxima` e do Stop)
      acaoLoop = acaoDoLoopDoPainel(p, ord, entrada, clear.pendente);
    } catch { acaoLoop = null; }
  }
  const med = entrada.medicaoPouso;
  const alto = med !== undefined && noTeto(med);
  const propria = leituraPropria(med);
  // "sem `sessao.pouso` da sessão": com a leitura própria em X ou acima, o pouso da fronteira atual já é o pedido de /clear (`pedidoDeClear`, regra única):
  // pedido aberto (adiado ou não) ⇒ o aviso de contexto não sai, o DEPENDE mostra o pedido
  const contextoAlto = comLoop && loopDinamico === 'armado' && alto && propria !== null && !clear.pendente && acaoLoop !== null && acaoLoop.tipo !== 'concluir'
    ? { percent: propria.percent, x: xDe(propria, med as Medicao) } : null;
  // GM-35 T8 (REQ-REL-1): a MESMA regra do Stop (`relogioVaiAssumir`): com o mod, nenhuma task iniciada e a 1ª por despachar, o relógio acorda a sessão depois do `iniciar` e o painel não pede o /loop.
  // O painel dá a fila, o diário, a medição, o pouso e a base alta que já tem, e a função do contador do Stop (`acaoJaPedida`, a mesma que o Stop chama) com a ação do núcleo; fila ou diário não lidos e contador não passado ⇒ pede, como antes.
  // A ação que o contador do Stop guarda é a do Stop (1 item por vez, `slots: 1`), não a do painel (todas as tasks): a chave da `despachar` é a dos itens.
  let jaPedida: boolean | undefined;
  try {
    jaPedida = typeof entrada.acaoJaPedida === 'function' && acaoLoop !== null && ord !== null
      ? entrada.acaoJaPedida(acaoLoop.tipo === 'despachar' ? acaoDoLoopDoPainel(p, ord, entrada, clear.pendente, 1) : acaoLoop)
      : undefined;
  } catch { jaPedida = undefined; }
  const relogioAssume = relogioVaiAssumir({
    acao: acaoLoop, eventos, fila: entrada.fila, medicao: med, pousoPendente: clear.pendente, noTeto: alto, jaPedida, duvidaAberta: duvidaSoDoDono(eventos, entrada.fila), baseAltaParada: typeof entrada.baseAlta === 'string',
  });
  const ligarLoop = comLoop && loopDesligado(loopDinamico) && (clear.pendente || alto || (acaoLoop !== null && ['despachar', 'integrar', 'pousar'].includes(acaoLoop.tipo))) && !relogioAssume;
  const extrasLoop = { loop: loopDinamico, contexto: contextoAlto, ligarLoop };
  // o pedido de /clear é da sessão, não da entrega: entra nos dois ramos (r1 MAJOR-2)
  const pedidoClear = entrada.pousoPendente === true ? { pendente: true, id: null, ...extrasLoop } : { pendente: pousoDe.pendente, id: clear.id, ...extrasLoop };
  // GM-15 T13 (REQ-AUT-1): o lote do dono, o mesmo de `proxima` (mesma função e mesma config de origin); sem `configLote` (o mod) fica o DEPENDE de antes.
  // GM-20 review final r1 MAJOR-1 (D-G47): com a entrega encerrada, do lote só sobrevive o lembrete da virada (REQ-ENT-1 d ii), pela regra de `loteDoDono` (`viradaDoDono`).
  const comLote = entrada.configLote !== undefined;
  let depende = zera
    ? dependeDe(null as unknown as typeof trilha, [], [], { falhou: fontes }, pedidoClear, { branch: null, idPadrao: fatos.idPadrao }, comLote ? viradaDoDono(plano, lista, entrada.configLote!) : undefined)
    : dependeDe(trilha, lista, legado.depende, { falhou: fontes }, pedidoClear,
      { branch: typeof fatos.branch === 'string' ? fatos.branch : null, idPadrao: fatos.idPadrao },
      comLote ? loteDoDono(plano, lista, entrada.configLote!) : undefined, entrada.configLote?.autonomiaEntrega);
  // GM-15 T8 (review r1 MAJOR-1): a próxima com botão vira item do DEPENDE (o mod já desenha os botões dos itens); nunca é item da encerrada
  if (entregue !== null && proxima !== null && Array.isArray(proxima.acoes) && proxima.acoes.length > 0) {
    depende = [...depende.filter((i) => i.motivo !== NADA), { nivel: 'dono', motivo: motivoDaProxima(proxima.texto), acoes: proxima.acoes.map((a) => ({ ...a })) }];
  }
  if (pergunta !== null) depende = depende.filter((i) => i.motivo !== NADA);
  if (velho) depende = depende.map((i) => (i.motivo === NADA ? { ...i, motivo: DESATUALIZADO } : i));

  // AGORA: só ativos, pelo casamento e pelo "ativo" de `painel-equipe` (FIEL-3 a, FIEL-6): as mesmas linhas da equipe, do glifo e do ATENÇÃO
  const equipeAtiva = resolverAtivos(p, lista, entrada);
  const ativos = equipeAtiva.ativos;
  const desdeIni = (task: string, papel: Papel): number | null => {
    let ms = Number.NaN;
    for (const ev of ord ?? []) if (ev.tipo === 'task.iniciada' && taskDe(ev) === task && chaveDoPar(task, String(dadosDe(ev).papel)) === chaveDoPar(task, papel)) ms = msDe(ev);
    return Number.isFinite(ms) ? Math.max(0, Math.floor((entrada.agoraMs - ms) / 1000)) : null;
  };
  const agentes: AgenteAgora[] | null = ativos === null ? null : ativos.map((x) => {
    const a = x.agente;
    const c = x.casamento;
    const nome = comNomes ? x.nome : null;
    const util = higienizarDescricao(a.description);
    // FIEL-11 b: 1) o que o mod viu agora (`acoes`); 2) plano B, o que está registrado, marcado "(registrado)"; sem fonte ⇒ `null` ("?")
    const aoVivo = ehObj(entrada.acoes) && ehObj(entrada.acoes[x.id]) && typeof entrada.acoes[x.id].texto === 'string' ? higienizarDescricao(entrada.acoes[x.id].texto) : null;
    if (c.task === null || c.papel === null) {
      const visto = finitoNaoNeg(a.vistoEm);
      return { quem: { nome, papel: c.papelExibido ?? 'implementador' }, task: null, acao: aoVivo ?? (util === null ? null : `${util} (registrado)`),
        desdeS: visto === null ? null : Math.max(0, Math.floor((entrada.agoraMs - visto) / 1000)) };
    }
    // a `description` casada que é só "<task> <papel>" não diz o que faz: o papel em palavras (último fato registrado)
    const soPapel = util !== null && /^\S+ (implementador|revisor|correcao)$/.test(util);
    const registrado = util === null || soPapel ? `${ACAO_DO_PAPEL[c.papel]} (registrado)` : `${util} (registrado)`;
    return { quem: { nome, papel: c.papelExibido ?? c.papel }, task: c.task, acao: aoVivo ?? registrado, desdeS: desdeIni(c.task, c.papel) };
  });
  // segundo plano (FIEL-11 c, GM-15 T33 g.11/D-G8): seção própria, 1 linha por shell: `acao` = tipo (rotuloDoShell: Integrando/Teste/Aguardando/Comando), `task` = a que o
  // comando ou a descrição provam (senão a do agente dono), `quem` = quem disparou (a sessão principal ou o agente); sem prova de task ⇒ `null` (nunca palpite)
  const donoDe = new Map((ativos ?? []).map((x) => [x.id, x]));
  const segundoPlano: AgenteAgora[] = ativos === null || !Array.isArray(entrada.segundoPlano) ? [] : entrada.segundoPlano.filter((b) => ehObj(b) && typeof b.id === 'string').map((b) => {
    const r = rotuloDoShell(b);
    const d = b.dono === 'orquestrador' ? undefined : donoDe.get(b.dono);
    const quem: QuemPainel = b.dono === 'orquestrador' ? { nome: null, papel: 'orquestrador' }
      : d === undefined ? { nome: null, papel: 'implementador' } : { nome: comNomes ? d.nome : null, papel: d.casamento.papelExibido ?? d.casamento.papel ?? 'implementador' };
    return { quem, task: r.task ?? d?.casamento.task ?? null, acao: r.tipo, desdeS: Number.isFinite(b.desde) ? Math.max(0, Math.floor((entrada.agoraMs - b.desde) / 1000)) : null };
  });

  // GM-15 T19 (REQ-AUT-2 c): parado há mais de 30 min ⇒ "parado há N min: <motivo>"; o comando fica só no botão. Com o PAROU (que já traz a hora e os
  // botões, e cuja linha é fixa: REQ-PNL-3), 1 linha no ATENÇÃO; com o teto (o item que já tem o botão de liberar), o motivo daquele item; senão, item novo
  // no topo com as ações da tabela do PAROU
  let travaNoParou: string | null = null;
  const trava = zera ? null : travaLonga(p, c, entrada, (ativos?.length ?? 0) > 0 || integrandoDe((entrada as EntradaPainel & { segundoPlano?: unknown }).segundoPlano).length > 0, clear.pendente);
  if (trava !== null) {
    const prefixo = `parado há ${trava.minutos} min: `;
    if (c.parar !== null) travaNoParou = `${prefixo}${c.parar.texto}`;
    else {
      const linha = linhaDaTabela(trava.motivo, trava.task);
      const liberar = trava.task === null ? null : `/gabarito-mestre:liberar ${trava.task}`;
      const k = liberar === null ? -1 : depende.findIndex((i) => i.acoes.some((a) => a.comando === liberar));
      depende = k >= 0
        ? depende.map((i, j) => (j === k ? { ...i, motivo: `${prefixo}${linha.texto}` } : i))
        : [{ nivel: 'dono', motivo: `${prefixo}${linha.texto}`, acoes: linha.acoes }, ...depende.filter((i) => i.motivo !== NADA)];
      // GM-32 T45: o `loop.parar` gravado escondido do PAROU vai também ao ATENÇÃO (sem o PAROU, a linha de lá é a única que traz há quanto tempo)
      if (trava.soGravada && c.semLoopParar) travaNoParou = `${prefixo}${linha.texto}`;
    }
  }

  // ATENÇÃO (FIEL-10 c): só travado ou com problema
  const atencao: string[] = [];
  // GM-20 REQ-EXE-2 (D-G44, "sempre visível"): o desvio do orquestrador aparece com e sem o mod, enquanto a cobertura vale (a inteira, como o "1 por vez" do CLI); o motivo vai inteiro (spec:189), quebrado pela largura
  for (const [t, motivo] of equipeAtiva.desvio) atencao.push(`${t} com o orquestrador: ${limparMotivo(motivo)}`);
  if (ativos !== null) {
    for (const t of equipeAtiva.esperando) atencao.push(`${t} sem agente trabalhando`);
    const d = equipeAtiva.desconhecidos;
    if (d > 0) atencao.push(`${d} ${d === 1 ? 'agente' : 'agentes'} com estado desconhecido`);
  }
  if (legado.rodape.ci.verde === false) atencao.push('CI vermelho na última execução');
  const alt = c.prod.alteracoes;
  if (alt > 0) atencao.push(`produção alterada ${alt} ${alt === 1 ? 'vez' : 'vezes'} nesta entrega`);
  const semRegistro = contarConsultas(lista) - projetarDecisoes(lista).size;
  const sombraAtiva = (ativos ?? []).some((x) => x.casamento.papelExibido === 'sombra');
  if (semRegistro > 0 && !sombraAtiva) atencao.push(`${semRegistro} ${semRegistro === 1 ? 'consulta' : 'consultas'} à Sombra sem decisão registrada`);
  // GM-15 T36 (emenda 24 m.3): a mesma linha do legado (`montarAtencao`), pela mesma função `decisoesDaSombra`; some com 0
  const nDec = decisoesDaSombra(lista).length;
  if (nDec > 0) atencao.push(`${nDec} ${nDec === 1 ? 'decisão' : 'decisões'} da Sombra desde a sua última resposta`);
  if (travaNoParou !== null) atencao.unshift(travaNoParou);
  // GM-26 T9 (REQ-POU-1): a base alta em `parar`: task nova espera; 1 linha com o motivo (o texto de `textoBaseAlta`, o mesmo do `proxima`)
  if (typeof entrada.baseAlta === 'string' && entrada.baseAlta !== '') atencao.unshift(`contexto: ${entrada.baseAlta}`);
  if (zera) atencao.length = 0; // M8a: nada da entrega encerrada (consultas à Sombra, CI, produção, task sem agente) fica no ATENÇÃO
  if (velho) atencao.push(`painel sem ler o diário há ${Math.floor((desat as number) / 60)} min`);

  // PRONTO (com plano) ou FASE (sem plano)
  const feitas = legado.plano.feitas;
  const total = legado.plano.total; // REQ-ENT-2: o alvo (sem as tasks fora), o mesmo do legado
  const invalido = planoInvalidoDe(entrada);
  const pronto = !zera && plano !== null && total > 0
    ? { integradas: feitas, total, previsao: feitas < total && (PREVISAO_DO_ESTADO.get(legado) ?? null) !== null ? previsaoDoPronto(legado)
      : feitas >= 3 && feitas < total && legado.plano.eta !== null ? previsaoDoPronto(legado) : null }
    : null;
  const nAtivos = agentes?.length ?? 0;
  const sufixo: string[] = [];
  if (trilha.fase !== 5) {
    if (nAtivos > 0) sufixo.push(`${nAtivos} ${nAtivos === 1 ? 'agente trabalhando' : 'agentes trabalhando'}: ${(agentes?.[0]?.acao ?? '?').replace(/ \(registrado\)$/, '')}`);
    if (projetarEmendas(lista).abertas.length > 0) sufixo.push('emenda aguardando você');
  }
  // GM-15 T9 (REQ-ENT-2): plano.json inválido ⇒ "?" com o motivo, nunca o plano velho nem uma fase que finja saber
  const fase = pronto !== null ? null : invalido !== null ? {
    numero: null, marcas: [...trilha.marcas], motivo: `plano inválido: ${invalido}`, progresso: trilha.progresso, sufixo,
  } : {
    numero: trilha.fase, marcas: [...trilha.marcas], motivo: trilha.motivos.find((m) => typeof m === 'string') ?? null, progresso: trilha.progresso, sufixo,
  };

  // GM-31 T11 (REQ-FIL-1): as duas filas, sobre o `depende` e as perguntas que o painel vai desenhar; com a entrega encerrada nada dela fica
  const filaDaEntrega = zera ? null : filaDoPainel(entrada.fila, depende, abertas, c.parar);

  // modo e "uma linha" (FIEL-10 e)
  const modo: EstadoPainel['modo'] = entrada.fora === true ? 'fora' : plano !== null || trilha.identificada ? 'entrega' : 'projeto';
  const umaLinha = umaLinhaDe({ modo, parar: c.parar, pergunta, depende, agora: { agentes }, trilha, entregue, pausa: c.pausa, esperas: c.esperas }, entrada.ultima);

  const pct = finitoNaoNeg(entrada.contexto?.percent);
  const textoParar = (motivo: string, task: string | null): string | null =>
    ehMotivo(motivo) ? linhaDaTabela(motivo, task !== null && p.tasks.some((t) => t.id === task) ? task : null).texto : null;

  // `pousoPendente {pendente, sessao, seq}` no estado (FIEL-14 d): a `chavePouso` do mod lê o `seq` do último `sessao.pouso` (pouso novo ⇒ chave nova ⇒ push novo).
  const rec = recenteDe(ord, p, entrada, nomes, comNomes, fuso, textoParar);
  const estado: EstadoPainel & { pousoPendente: ReturnType<typeof pousoPendente>; decisaoSombra: ItemRecente | null; recomendadas: number } = {
    ...legado,
    pousoPendente: pousoDe,
    recomendadas: loteRecomendadas(abertas).length, // GM-15 T35 (r.16): o botão "aprovar recomendadas (N)" do mod
    ...(filaDaEntrega === null ? {} : { fila: filaDaEntrega }), // GM-31 T11: só com soma > 0
    id: plano !== null ? p.entrega : (trilha.entrega ?? ''),
    modo, trilha, pergunta, perguntasMais: Math.max(0, abertas.length - 1), umaLinha, pronto, fase,
    depende, atencao, entregue, proxima,
    ...(zera ? { parar: null, parado: false } : {}),
    agora: {
      orquestrador: {
        nome: comNomes ? entrada.pacote?.lider ?? null : null, contexto: pct, estimado: false,
        // GM-26 T9: com leitura própria fresca, "hora de pousar" é a MESMA comparação do `proxima` (`noTeto`, % exata contra o `x` do limite); sem ela, o `percent` do mod contra o `x`
        pousar: propria !== null ? alto : pct !== null && pct >= entrada.x,
        ...(propria?.aguardando === true ? { medindo: true } : {}),
      },
      agentes, segundoPlano,
    },
    recente: rec.itens,
    decisaoSombra: rec.decisao, // T42: o render reserva 1 linha dela quando o corte tiraria o RECENTE inteiro
    desatualizadoS: desat,
    fontesFalhas: fontes,
  };
  if (zera) delete (estado as { esperas?: unknown }).esperas; // GM-32 T18: a espera é da entrega; a encerrada não deixa nada no painel (a pausa é do loop, e fica)
  return estado;
}
