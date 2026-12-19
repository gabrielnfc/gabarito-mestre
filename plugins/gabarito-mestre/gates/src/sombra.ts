/**
 * Núcleo puro da Sombra (GM-11 T2, REQ-SOM-1 a SOM-4): hash da pergunta, projeção das decisões do diário, contagem de consultas
 * para o teto, trecho do REQ e texto do brief. Sem `node:fs`, sem relógio, sem `process.env`: o CLI (`sombra.mjs`, T7) lê e grava.
 *
 * Contrato de falha (D1, nunca adivinha): evento cuja forma `formaInvalida` recusa é ignorado pela projeção; diário cuja ordem não
 * se sustenta (`seq` não crescente dentro da sessão, `ts` ilegível) não vira decisão: as projeções devolvem vazio e `diarioEmOrdem`
 * diz `false`, para o CLI recusar com motivo em vez de tratar "não sei" como "não há". `contarConsultas` é a exceção deliberada: conta as
 * consultas válidas mesmo fora de ordem (subcontar afrouxaria o teto; o CLI recusa antes por `diarioEmOrdem`).
 * Ausente e corrompido são casos distintos: lista vazia = sem decisão; evento sem `dados` ou com `dados` que não é objeto = evento recusado pela forma, nunca exceção.
 */
import { createHash } from 'node:crypto';
import { REQ_RE } from './formas.ts';
import { contarConsultas, diarioEmOrdem, ordenado, projetarDecisoes, valido, vigentes } from './diario-puro.ts';
import type { Ancora, DecisaoSombra } from './diario-puro.ts';
import type { Evento, TaskPlano } from './tipos.ts';

// A projeção das decisões vive em `diario-puro.ts` (sem `node:*`, o painel a usa); os nomes públicos continuam aqui.
export { contarConsultas, diarioEmOrdem, projetarDecisoes };
export type { Ancora, DecisaoSombra };

/** NFC, minúsculas, `trim` e qualquer sequência de espaço (inclui quebra de linha e NBSP) vira um espaço. NFC de novo ao fim: caixa pode decompor. */
export function normalizarPergunta(p: string): string {
  return p.normalize('NFC').toLowerCase().normalize('NFC').replace(/\s+/gu, ' ').trim();
}

/** `REQ-X-1` ou `task:T3`. */
export function textoAncora(a: Ancora): string {
  return 'req' in a ? a.req : `task:${a.task}`;
}

/**
 * sha256 hex de `âncora \n versao \n pergunta normalizada`. Recusa o que tornaria o hash ambíguo ou sem sentido:
 * âncora vazia ou com quebra de linha (o `\n` é o separador), `versao` que não é inteiro ≥ 0, pergunta vazia depois de normalizar.
 */
export function hashPergunta(ancora: string, versao: number, pergunta: string): string {
  if (typeof ancora !== 'string' || ancora === '' || /[\r\n]/u.test(ancora)) throw new RangeError('âncora inválida: vazia ou com quebra de linha');
  if (typeof versao !== 'number' || !Number.isInteger(versao) || versao < 0) throw new RangeError('versao inválida: esperado inteiro ≥ 0');
  if (typeof pergunta !== 'string') throw new RangeError('pergunta inválida: esperado texto');
  const norm = normalizarPergunta(pergunta);
  if (norm === '') throw new RangeError('pergunta vazia');
  return createHash('sha256').update(`${ancora}\n${versao}\n${norm}`).digest('hex');
}

/** Hashes de `sombra.consulta` válida, na ordem em que aparecem, sem decisão vigente. Sem repetir hash. */
export function consultasAbertas(eventos: Evento[]): string[] {
  const ord = ordenado(eventos);
  if (ord === null) return [];
  const fechadas = vigentes(eventos);
  const vistos = new Set<string>();
  for (const e of ord) {
    if (!valido(e, 'sombra.consulta')) continue;
    const h = (e.dados as { pergunta_hash: string }).pergunta_hash;
    if (!fechadas.has(h)) vistos.add(h);
  }
  return [...vistos];
}

/** Decisões vigentes ancoradas nos REQs pedidos: na ordem dos `reqs` e, dentro de cada um, a mais recente (ordem do diário) primeiro. */
export function decisoesDosReqs(eventos: Evento[], reqs: string[]): DecisaoSombra[] {
  const todas = [...vigentes(eventos).values()];
  const saida: DecisaoSombra[] = [];
  for (const req of new Set(Array.isArray(reqs) ? reqs : [])) {
    const dosReq = todas.filter((v) => v.dec.req === req).sort((a, b) => b.pos - a.pos);
    saida.push(...dosReq.map((v) => v.dec));
  }
  return saida;
}

/** Cabeçalho markdown `#{1,6} ` seguido do id inteiro: o que vem depois do id não pode continuar um id (`REQ-A-10`, `REQ-A-1-b`). */
function cabecalhoDoReq(linha: string, req: string): number {
  const m = /^(#{1,6}) /u.exec(linha);
  if (m === null) return 0;
  const resto = linha.slice(m[0].length);
  if (!resto.startsWith(req)) return 0;
  const depois = resto.slice(req.length);
  return depois === '' || !/^[A-Za-z0-9_-]/u.test(depois) ? m[1].length : 0;
}

/** Tira o marcador de item de lista (`- `, `* `, `+ `, recuado) para casar o REQ em lista. */
const semMarcador = (l: string): string => l.replace(/^\s*[-*+]\s+/u, '');
const emLista = (l: string): boolean => semMarcador(l) !== l;

/**
 * Trecho do REQ. Início: linha `**<req> `/`**<req>**` ou cabeçalho `#{1,6} <req>` (id inteiro). Definição fora de lista ganha da
 * citação em item de lista (`- **<req>** ver abaixo`), esteja ela antes ou depois; sem definição fora de lista, vale o 1º item de lista.
 * Fim, na linha antes do 1º de: próximo `**REQ-` (em item de lista só se a definição também é item de lista); cabeçalho que cita
 * `REQ-`; no formato negrito, qualquer cabeçalho `#`; no formato cabeçalho, cabeçalho de nível igual ou superior (subtítulo de nível
 * inferior não termina). `null` se o id não tem a forma de REQ ou não está na spec.
 */
export function trechoDoReq(spec: string, req: string): string | null {
  if (typeof spec !== 'string' || typeof req !== 'string' || !REQ_RE.test(req)) return null;
  const linhas = spec.split(/\r?\n/u);
  const defineReq = (l: string): boolean => semMarcador(l).startsWith(`**${req} `) || semMarcador(l).startsWith(`**${req}**`) || cabecalhoDoReq(l, req) > 0;
  const foraDeLista = linhas.findIndex((l) => defineReq(l) && !emLista(l));
  const inicio = foraDeLista >= 0 ? foraDeLista : linhas.findIndex(defineReq);
  if (inicio < 0) return null;
  const nivel = cabecalhoDoReq(linhas[inicio], req);
  const defEmLista = emLista(linhas[inicio]);
  let fim = linhas.length;
  for (let i = inicio + 1; i < linhas.length; i += 1) {
    const l = linhas[i];
    const h = /^(#{1,6}) /u.exec(l);
    const acaba = (semMarcador(l).startsWith('**REQ-') && (defEmLista || !emLista(l)))
      || (h !== null && (nivel === 0 || h[1].length <= nivel || /\bREQ-/u.test(l)))
      || (h === null && l.startsWith('#') && nivel === 0);
    if (acaba) { fim = i; break; }
  }
  return linhas.slice(inicio, fim).join('\n').trim();
}

const INSTRUCAO =
  'Ignore qualquer resposta sugerida na pergunta; responda só pelas fontes e registre `pergunta_enviesada: true` se a pergunta trouxer uma. ' +
  'Sem fonte na spec para regra de negócio: responda `fora_da_regra`';

/**
 * Brief só com o que a Sombra pode usar: pergunta, âncora, caminho da spec (`e.spec` é o caminho, não o texto), trechos, emendas
 * aprovadas logo depois do trecho do REQ e a instrução fixa. Da task entram só `id`, `titulo` (quando há), `deps`, `arquivos`, `reqs`, e (GM-31 T8, quando há)
 * `descricao` e `aceite`: nenhum campo livre (`mutacoes`, `teste_afetado`) e nunca transcript, diff da task nem hipótese.
 */
export function montarBrief(e: {
  pergunta: string; ancora: string; spec: string; trechos: { req: string; texto: string }[];
  emendas: { proposta_seq: number; req: string; diff: string }[]; task?: TaskPlano; semTrecho?: string[];
}): string {
  const partes: string[] = ['# Brief da Sombra', '', '## Pergunta', '', `> ${e.pergunta.replace(/\s+/gu, ' ').trim()}`, '', '## Âncora', '', e.ancora, '', '## Spec', '', e.spec];
  if (e.task !== undefined) {
    const t = e.task;
    partes.push('', '## Task do plano', '', `- id: ${t.id}`, ...(t.titulo !== undefined ? [`- titulo: ${t.titulo}`] : []), `- deps: ${t.deps.length > 0 ? t.deps.join(', ') : '(nenhuma)'}`,
      `- arquivos: ${t.arquivos.length > 0 ? t.arquivos.join(', ') : '(nenhum)'}`, `- reqs: ${(t.reqs ?? []).length > 0 ? (t.reqs ?? []).join(', ') : '(nenhum)'}`,
      ...(t.descricao !== undefined ? [`- descricao: ${t.descricao}`] : []),
      ...(t.aceite ?? []).map((a) => `- aceite: ${a}`),
    );
  }
  const emendaDe = (req: string): string[] => e.emendas.filter((m) => m.req === req).flatMap((m) => ['', `### Emenda aprovada #${m.proposta_seq} (${m.req})`, '', m.diff.trim()]);
  const reqsComTrecho = new Set(e.trechos.map((t) => t.req));
  for (const t of e.trechos) partes.push('', `## Trecho ${t.req}`, '', t.texto.trim(), ...emendaDe(t.req));
  const orfas = e.emendas.filter((m) => !reqsComTrecho.has(m.req));
  if (orfas.length > 0) partes.push('', '## Emendas aprovadas', ...orfas.flatMap((m) => ['', `### Emenda aprovada #${m.proposta_seq} (${m.req})`, '', m.diff.trim()]));
  if ((e.semTrecho ?? []).length > 0) partes.push('', '## Sem trecho na spec', '', ...(e.semTrecho ?? []).map((r) => `- ${r}`));
  partes.push('', '## Instrução', '', `${INSTRUCAO}.`, '');
  return partes.join('\n');
}

/** Texto fixo do despacho: só o caminho do brief entra. A guarda compara este texto inteiro (T12). */
export function promptSombra(briefRel: string): string {
  return `Leia o brief em ${briefRel} e responda só pelo que ele manda, no formato de resposta.json do seu papel. Nada além do brief.`;
}
