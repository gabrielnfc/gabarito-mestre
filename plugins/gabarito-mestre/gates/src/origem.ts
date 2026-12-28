/**
 * Origem de cada fato, normalização de nomes e regex técnica (GM-14, REQ-LNG-1). Núcleo puro: sem I/O, sem relógio.
 * Consumidores: `perguntas`/`trilha`/painel (T12, T17) pelo `dist/origem.js`. Decisões que valem aqui:
 *  - A tabela de origem é FECHADA por tipo explícito (não por prefixo): tipo novo ou inventado ⇒ `null`, nunca `(automático)`.
 *  - ID de entrega (`GM-14`) NUNCA passa por `nomeNatural` (DP-4): o ID cru não casa a regex técnica e `nomeNatural` o estragaria.
 *  - Tudo é total e falha fechada: entrada malformada ⇒ `null` (origem) ou `true` (linha técnica), nunca lança.
 */
import type { Evento } from './tipos.ts';
import { formaInvalida, MOTIVOS_PARAR, TIPOS_EVENTO } from './formas.ts';

export const REGEX_TECNICA: RegExp = /[`]|--|\/[a-z]|\bnode\b|\.(json|mjs|md)\b|[a-z]+_[a-z_]+|[a-z]+\.[a-z]+\b/;

const AUTOMATICO = '(automático)';
const ORQUESTRADOR = '(anotado pelo orquestrador)';
const VOCE = '(você)';
/** GM-14 T36 (FIEL-15, furo 8): a liberação da Sombra não é do dono nem automática. */
const SOMBRA = '(Sombra)';

/** `(automático)`: `fato.medido`, `task.*`, `review.veredito`, `ci.resultado`, `entrega.*`, `sessao.*` (os tipos do contrato, um a um). */
const AUTOMATICOS: ReadonlySet<string> = new Set([
  'fato.medido', 'review.veredito', 'ci.resultado',
  'task.iniciada', 'task.concluida', 'task.integrada', 'task.reaberta', 'task.bloqueada',
  'entrega.inicio', 'entrega.smoke', 'entrega.rollback', 'entrega.fim', 'entrega.agendada', 'entrega.devolvida',
  'sessao.inicio', 'sessao.pouso', 'sessao.pouso.tentativa', 'sessao.retomada',
  // GM-15 (T1): o encerramento é medido pelo `medir` e o uso da autonomia é gravado pela guarda; ninguém os escreve à mão.
  'entrega.encerrada', 'guarda.autonomia_usada',
  // GM-26 T1: o `despacho.negado` e o `contexto.base_alta` saem do CLI e do mod, sem ninguém escrever à mão.
  'despacho.negado', 'contexto.base_alta',
  // GM-31 T1: a operação, a Sombra e o contexto do subagent que falham ou estouram são medidos pelo CLI e pelo hook; ninguém os escreve à mão.
  'operacao.falhou', 'sombra.falhou', 'subagent.contexto',
  // GM-27 T4: a medição de cada mutação sai do gate e do `mutar`, sem ninguém escrever à mão.
  'mutacao.medida',
  // GM-32 T20: o aviso da sessão e a limpeza confirmada saem do mod, sem ninguém escrever à mão
  'aviso.sessao', 'sessao.limpa',
  // GM-28 T1 (REQ-FLX-2): as categorias do achado saem do veredito da task, gravadas pelo CLI junto dele; ninguém as escreve à mão.
  'review.categorias',
]);

/** GM-28 T1 (REQ-REG-7): o veredito do review da entrega é anotado pelo orquestrador (o comando não prova quem fez o review: essa ligação é do REQ-REG-11). */
const ORQUESTRADOR_GM28: ReadonlySet<string> = new Set(['veredito.entrega']);

/** GM-31 T1: os tipos de fila e vaga cujo registro diz `orquestrador`. */
const ORQUESTRADOR_GM31: ReadonlySet<string> = new Set([
  'duvida.aberta', 'fila.resolvida', 'vaga.registrada', 'vaga.recuperada', 'vaga.assumida', 'vaga.aberta', 'vaga.fechada',
  // GM-27 T4 (REQ-GRD-3): a pausa do orquestrador é tipo novo (o `loop.pausa` segue do dono); a dona assumida, a espera, as mutações e o recurso limpo saem do CLI do orquestrador
  'task.assumida', 'espera.declarada', 'espera.encerrada', 'pausa.declarada', 'mutacoes.gravadas', 'recurso.limpo',
  // GM-32 T20: a pergunta ao dono e o recibo saem do CLI do orquestrador
  'pergunta.dono', 'recibo.gravado',
]);

/** Tabela fechada de origem; `dono.mensagem` e tipo fora dela ⇒ `null` (não aparecem). */
export function origemDe(ev: Evento): string | null {
  if (ev === null || typeof ev !== 'object') return null;
  const tipo = ev.tipo as unknown;
  if (typeof tipo !== 'string') return null;
  const dados = ev.dados as unknown;
  if (tipo === 'task.reaberta') {
    const origem = dados !== null && typeof dados === 'object' ? (dados as Record<string, unknown>).origem : undefined;
    return origem === 'dono' ? VOCE : origem === 'sombra' ? SOMBRA : AUTOMATICO;
  }
  // GM-15 (T1): só o comando humano grava `entrega.reaberta`; `task.fora` é do dono ou da Sombra, e outra origem (ou dados ilegíveis) não aparece.
  if (tipo === 'entrega.reaberta') return VOCE;
  if (tipo === 'pr.parcial') return VOCE; // GM-23 T14: só o comando do dono grava
  if (tipo === 'task.fora') {
    const origem = dados !== null && typeof dados === 'object' ? (dados as Record<string, unknown>).origem : undefined;
    return origem === 'dono' ? VOCE : origem === 'sombra' ? SOMBRA : null;
  }
  // GM-18 (REQ-ENC-1 iii): `entrega.encerrada` com `via: 'dono'` é do comando humano; qualquer outro `via` (ou dados ilegíveis) segue automático.
  if (tipo === 'entrega.encerrada') {
    return dados !== null && typeof dados === 'object' && (dados as Record<string, unknown>).via === 'dono' ? VOCE : AUTOMATICO;
  }
  if (AUTOMATICOS.has(tipo)) return AUTOMATICO;
  // GM-26 T1: `conversa.decidida` é gravada pelo orquestrador (`loop.mjs decidido`).
  if (tipo === 'nota' || tipo === 'decisao.sombra' || tipo === 'spec.aplicada' || tipo === 'conversa.decidida') return ORQUESTRADOR;
  // GM-31 T1 (D14): a fila e a vaga são gravadas pelo orquestrador (CLI), nunca pelo dono; a recategorização é da Sombra; `fila.consultada` não aparece.
  if (ORQUESTRADOR_GM31.has(tipo)) return ORQUESTRADOR;
  if (ORQUESTRADOR_GM28.has(tipo)) return ORQUESTRADOR;
  if (tipo === 'duvida.recategorizada') return SOMBRA;
  if (tipo === 'spec.aprovada') return VOCE;
  if (tipo === 'dono.resposta') {
    // Só a forma por opção tem rótulo; digitada (`{sha256, chars}`) e qualquer forma inválida não têm origem exibível (falha fechada).
    if (formaInvalida('dono.resposta', dados) !== null) return null;
    const rotulo = (dados as Record<string, unknown>).rotulo;
    return typeof rotulo === 'string' ? `(você respondeu: ${rotulo})` : null;
  }
  return null;
}

const escapar = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Tipo de `TipoEvento` ou `MotivoParar` como palavra inteira (letras, dígitos e `_` não encostam), em qualquer caixa (`Smoke`, `NOTA`). */
const PALAVRA_DE_TIPO: RegExp = new RegExp(`(?<![\\p{L}\\p{N}_])(?:${[...new Set<string>([...TIPOS_EVENTO, ...MOTIVOS_PARAR])].map(escapar).join('|')})(?![\\p{L}\\p{N}_])`, 'iu');

/**
 * Identificador com ponto e camelCase (`loop.tetoTokens`): a regex literal não pega (`\b` falha entre `o` e `T`, medido), o plano exige `true`.
 * Complemento de `linhaTecnica`, sem mexer no literal; consistente com `nomeNatural`, que já troca todo ponto antes de letra.
 */
const PONTO_ENTRE_LETRAS: RegExp = /[A-Za-z]\.[A-Za-z]/;

/** `true` se a linha não é linguagem natural: casa `REGEX_TECNICA`, tem ponto entre letras ou contém tipo de evento/motivo de parada como palavra. Não-texto ⇒ `true`. */
export function linhaTecnica(texto: string): boolean {
  if (typeof texto !== 'string') return true;
  return REGEX_TECNICA.test(texto) || PONTO_ENTRE_LETRAS.test(texto) || PALAVRA_DE_TIPO.test(texto);
}

/** Nome de projeto legível: `_` e `-` ⇒ espaço; `.` ⇒ espaço só antes de letra (preserva `2.1.0`, DP-4); espaços colapsados e aparados. Não use em ID de entrega. */
export function nomeNatural(nome: string): string {
  if (typeof nome !== 'string') return '';
  return nome.replace(/[_-]/g, ' ').replace(/\.(?=[A-Za-z])/g, ' ').replace(/\s+/g, ' ').trim();
}

/** `'gabarito-mestre--v2.0.0'` ⇒ `'2.0.0'`: o 1º `X.Y.Z` que não faz parte de número com mais partes; sem ele ⇒ `null`. */
export function tagNatural(tag: string): string | null {
  if (typeof tag !== 'string') return null;
  const m = /(?<![0-9.])(\d+\.\d+\.\d+)(?!\d|\.\d)/.exec(tag);
  return m === null ? null : m[1];
}
